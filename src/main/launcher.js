// Starts games and tracks play sessions by watching the process list.
// Every game of the library is watched, so a game started from Steam, a desktop shortcut or
// anywhere else is counted too, not only the ones launched from Shallow.
const { spawn, execFile } = require('child_process');
const path = require('path');
const { EventEmitter } = require('events');
const { listExes, SKIP_EXES } = require('./scanner');

const POLL_MS = 5000; // while a game is running
const IDLE_POLL_MS = 10000; // nothing running: watch for games started outside Shallow
const MISSES_TO_END = 2; // absent from 2 polls in a row = closed (games often restart their own process)
const SLEEP_GAP_MS = 120000; // no poll for that long: the PC was asleep, don't count that time
const PERSIST_MS = 60000; // running sessions are written to disk this often (crash, PC turned off)
const GRACE_MS = 60000; // launchers/UAC prompts can take a while before the game shows up
const STORE_GRACE_MS = 180000; // launchers may log in, update or sync saves before starting the game
const RELAUNCH_MS = 15000; // a game still not seen after that can be launched again (it may have failed to start)
// Helpers that keep running outside the game itself: they must not count as "playing".
const GENERIC = /^(launcher|unins\d*|unitycrashhandler(32|64)?|crashhandler|crs-.*|qtwebengineprocess|steam|cefprocess|.*setup|.*redist.*|riotclient\w*|upc|ubisoftconnect|eadesktop|ealauncher|battle\.net|easyanticheat\w*|eaanticheat\w*|vgc)\.exe$/i;

// Common programs some games ship in their folder: seeing them running doesn't mean the game is.
const SHARED = /^(python\w*|java|javaw|node|electron|ffmpeg|ffprobe|msedgewebview2|7za?|curl|wget|git|adb|cmd|powershell|conhost|explorer|rundll32|chrome|firefox|discord\w*|obs\d*|crashpad_handler)\.exe$/i;

// Not the game itself: helpers, crash reporters, shared runtimes. Hades II ships crashpad_handler.exe,
// which Discord, Electron apps… keep running all the time: counting it kept the game "running" forever.
function isHelper(name) {
  return GENERIC.test(name) || SHARED.test(name) || SKIP_EXES.test(name.replace(/\.exe$/i, ''));
}

function parseArgs(str) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(str || ''))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out;
}

// Process names that belong to a game: its exe, plus the other exes found in its folder by the scan
// (a launcher stub often starts the real game, e.g. Game.exe -> Game-Win64-Shipping.exe).
function imagesOf(game) {
  const set = new Set((game.images || []).map((n) => n.toLowerCase()));
  if (game.exe) set.add(path.win32.basename(game.exe).toLowerCase());
  return set;
}

// What to look for to know this game is running: its own exes without the helpers, plus its main exe
// whatever its name (the exe the user picked is the game, even if it is called java.exe).
function ownImages(game, extra = []) {
  const set = new Set([...imagesOf(game), ...extra].filter((n) => !isHelper(n)));
  if (game.exe) set.add(path.win32.basename(game.exe).toLowerCase());
  return set;
}

function runningImages() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve(null);
      const set = new Set();
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^"([^"]+)"/);
        if (m) set.add(m[1].toLowerCase());
      }
      resolve(set);
    });
  });
}

class Launcher extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map(); // id -> { start, lastSeen, images, grace, seen, misses, auto }
    this.index = new Map(); // process name -> game id (only names that belong to a single game)
    this.timer = null;
    this.polling = false;
    this.lastPoll = 0;
    this.persistedAt = 0;
  }

  // Called after each scan: which process names mean "this game is running".
  setGames(games) {
    const owners = new Map();
    for (const g of games)
      for (const img of imagesOf(g)) {
        if (isHelper(img)) continue;
        if (!owners.has(img)) owners.set(img, new Set());
        owners.get(img).add(g.id);
      }
    // A name shared by two games (game.exe, an emulator copied in several folders…) can't tell them apart.
    this.index = new Map([...owners].filter(([, ids]) => ids.size === 1).map(([img, ids]) => [img, [...ids][0]]));
    this.gameImages = new Map(games.map((g) => [g.id, ownImages(g)]));
    for (const [id, s] of this.sessions) if (this.gameImages.has(id)) for (const img of this.gameImages.get(id)) s.images.add(img);
    if (!this.timer && !this.polling && !this.closed) this._schedule(1000);
  }

  _schedule(ms = this.sessions.size ? POLL_MS : IDLE_POLL_MS) {
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => this._poll(), ms);
  }

  // "En cours" only once the game's process has been seen, not as soon as it was asked to start.
  isRunning(id) {
    const s = this.sessions.get(id);
    return !!(s && s.seen);
  }

  // Asked to start, the game hasn't shown up yet.
  isLaunching(id) {
    const s = this.sessions.get(id);
    return !!(s && !s.seen);
  }

  runningIds() {
    return [...this.sessions.keys()];
  }

  launch(game) {
    const s = this.sessions.get(game.id);
    // Still waiting for a launch that may have failed: a new click starts it again (not on a double click).
    if (s && (s.seen || Date.now() - s.start < RELAUNCH_MS)) return { ok: true, already: true, launching: !s.seen };
    if (s) this.sessions.delete(game.id);
    // Store games go through their launcher (it handles login, updates, DRM and overlays),
    // unless the user picked an exe by hand.
    const viaLauncher = !(game.custom && game.custom.exe);
    const fromStore = game.source && game.source !== 'local';
    if (viaLauncher && game.launchUri) return this._track(game, this._openUri(game.launchUri), STORE_GRACE_MS);
    if (viaLauncher && game.launchExe) {
      // e.g. Riot: RiotClientServices.exe --launch-product=valorant --launch-patchline=live
      this._spawn(game.id, game.launchExe, parseArgs(game.launchArgs), path.dirname(game.launchExe));
      return this._track(game, { ok: true }, STORE_GRACE_MS);
    }
    this._spawn(game.id, game.exe, parseArgs(game.args), path.dirname(game.exe));
    return this._track(game, { ok: true }, fromStore ? STORE_GRACE_MS : GRACE_MS);
  }

  _spawn(id, exe, args, cwd) {
    try {
      const child = spawn(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', (err) => {
        // Elevation required (or similar): let the shell handle it, which shows the UAC prompt.
        if (err.code === 'EACCES' || err.errno === -4048 || /740/.test(String(err.message))) this._shellStart(exe, args, cwd);
        else this.emit('error', id, err.message);
      });
      child.unref();
    } catch (err) {
      this._shellStart(exe, args, cwd);
    }
  }

  _track(game, res, grace) {
    const images = ownImages(game, listExes(game.folder).map((e) => e.name.toLowerCase()));
    this._begin(game.id, images, grace, Date.now(), false);
    this._schedule(POLL_MS);
    return res;
  }

  _begin(id, images, grace, now, auto) {
    this.sessions.set(id, { start: now, lastSeen: now, images: new Set(images), grace, seen: auto, misses: 0, auto });
    this.emit('started', id, { auto });
  }

  _end(id, s, cancelled = false) {
    this.sessions.delete(id);
    const seconds = Math.max(0, Math.round((s.lastSeen - s.start) / 1000));
    this.emit('stopped', id, seconds, s.start, { auto: s.auto, seen: s.seen, cancelled });
  }

  // Sessions in progress, as saved on disk: { id: { start, lastSeen } }.
  snapshot() {
    const out = {};
    for (const [id, s] of this.sessions) if (s.seen) out[id] = { start: s.start, lastSeen: s.lastSeen };
    return out;
  }

  _persist(now) {
    this.persistedAt = now;
    this.emit('persist', this.snapshot());
  }

  // Shallow is quitting: close the sessions now (a game still running is picked up again on next start).
  finishAll() {
    this.closed = true;
    clearTimeout(this.timer);
    this.timer = null;
    for (const [id, s] of this.sessions) if (s.seen) this._end(id, s);
    this.sessions.clear();
    this._persist(Date.now());
  }

  _openUri(uri) {
    // Xbox/Microsoft Store apps: shell:AppsFolder\<family>!<app> only opens through Explorer.
    if (uri.startsWith('shell:')) spawn('explorer.exe', [uri], { detached: true, stdio: 'ignore' }).unref();
    // No cmd.exe here: it would mangle the "%3A" and "&" of Epic URIs.
    else spawn('rundll32.exe', ['url.dll,FileProtocolHandler', uri], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return { ok: true };
  }

  _shellStart(exe, args, cwd) {
    const quoted = args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
    spawn('cmd.exe', ['/d', '/c', `start "" /D "${cwd}" "${exe}" ${quoted}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
    }).unref();
  }

  async _poll() {
    if (this.polling || this.closed) return;
    this.polling = true;
    try {
      const images = await runningImages();
      if (!images || this.closed) return;
      const now = Date.now();
      const asleep = this.lastPoll && now - this.lastPoll > SLEEP_GAP_MS;
      this.lastPoll = now;
      let changed = false;

      // A copy: ending then restarting a session inside the loop would otherwise visit it again.
      for (const [id, s] of [...this.sessions]) {
        const alive = [...s.images].some((img) => images.has(img));
        if (asleep && s.seen) {
          // The PC was asleep (or hibernating): the session stops where we last saw the game,
          // and a new one starts if it is still open after waking up.
          this._end(id, s);
          if (alive) this._begin(id, s.images, 0, now, true);
          changed = true;
        } else if (alive) {
          s.lastSeen = now;
          s.misses = 0;
          if (!s.seen) {
            s.seen = true;
            changed = true;
            this.emit('seen', id);
          }
        } else if (s.seen ? ++s.misses >= MISSES_TO_END : now - s.start > s.grace) {
          // The grace period only covers the game not having started yet: once we've seen it
          // running, it disappearing (for two polls in a row) means it was closed.
          this._end(id, s);
          changed = true;
        }
      }

      // Games started outside Shallow (Steam, Epic, a desktop shortcut…).
      for (const img of images) {
        const id = this.index.get(img);
        if (id && !this.sessions.has(id)) {
          this._begin(id, this.gameImages.get(id) || [img], 0, now, true);
          changed = true;
        }
      }

      if (changed || (this.sessions.size && now - this.persistedAt >= PERSIST_MS)) this._persist(now);
    } finally {
      this.polling = false;
      this._schedule();
    }
  }

  stop(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (!s.seen) return this._end(id, s, true); // nothing to kill yet: just stop waiting for it
    for (const img of s.images) execFile('taskkill', ['/IM', img, '/T', '/F'], { windowsHide: true }, () => {});
  }
}

module.exports = { Launcher, parseArgs, imagesOf, isHelper };
