// Persistent library (games + settings) stored as JSON in the user data folder.
const fs = require('fs');
const path = require('path');
const { scanRoots, scanFolder, gameId } = require('./scanner');
const { STORES } = require('./stores');
const { applyGame, matchGames } = require('./transfer');

// Setting that turns a launcher's import on/off: importSteam, importEpic, importEa, importUbisoft…
const importKey = (store) => 'import' + store[0].toUpperCase() + store.slice(1);

const DEFAULT_SETTINGS = {
  roots: ['D:\\Games'],
  excluded: ['NovaLauncher', 'build'],
  minimizeOnLaunch: true,
  accent: '#8b7bff',
  cardSize: 190,
  sort: 'name',
  ...Object.fromEntries(STORES.map((s) => [importKey(s.id), true])),
};

// Fields owned by the user: a rescan never overwrites them once set by hand.
const USER_FIELDS = ['name', 'exe', 'args'];

class Library {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'library.json');
    this.artDir = path.join(dir, 'art');
    this.data = { settings: { ...DEFAULT_SETTINGS }, games: {}, sessions: [], running: {}, pending: [] };
    this.restoredFrom = null;
    this.pendingArt = []; // Steam matches picked by hand on another PC: art to fetch with that app
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {}
    // library.json older than a backup (it was replaced by an old copy) or unreadable: use the newest backup.
    const backup = this._newestBackup();
    if (backup && (!raw || (backup.data.savedAt || 0) > (raw.savedAt || 0))) {
      try {
        if (raw) fs.copyFileSync(this.file, path.join(this.dir, 'backups', `library-remplace-${Date.now()}.json`));
      } catch {}
      raw = backup.data;
      this.restoredFrom = backup.name;
    }
    if (raw) {
      this.data.settings = { ...DEFAULT_SETTINGS, ...raw.settings };
      this.data.games = raw.games || {};
      this.data.sessions = raw.sessions || [];
      this.data.running = raw.running || {};
      this.data.pending = raw.pending || [];
      this.data.savedAt = raw.savedAt;
      if (this.restoredFrom) this.saveNow();
      this._dailyBackup();
    }
    this._saveTimer = null;
  }

  // The daily backup saved most recently (by the date stored inside it), or null.
  _newestBackup() {
    const dir = path.join(this.dir, 'backups');
    let best = null;
    try {
      for (const name of fs.readdirSync(dir).filter((f) => /^library-\d{4}-\d{2}-\d{2}\.json$/.test(f))) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
          if (data.savedAt && (!best || data.savedAt > best.data.savedAt)) best = { name, data };
        } catch {}
      }
    } catch {}
    return best;
  }

  // One copy of library.json per day in backups/, the 7 most recent are kept.
  _dailyBackup() {
    try {
      const dir = path.join(this.dir, 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const now = new Date(); // local date: a new backup each calendar day for the user, not each UTC day
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const dest = path.join(dir, `library-${day}.json`);
      if (!fs.existsSync(dest)) fs.copyFileSync(this.file, dest);
      const old = fs.readdirSync(dir).filter((f) => /^library-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(0, -7);
      for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    } catch {}
  }

  save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.saveNow(), 300);
  }

  saveNow() {
    clearTimeout(this._saveTimer);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file + '.tmp';
    this.data.savedAt = Date.now(); // lets the next start detect a library.json replaced by an older copy
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get settings() {
    return this.data.settings;
  }

  list() {
    return Object.values(this.data.games);
  }

  get(id) {
    return this.data.games[id];
  }

  update(id, patch) {
    const g = this.data.games[id];
    if (!g) return null;
    for (const k of USER_FIELDS) if (k in patch && patch[k] !== g[k]) g.custom = { ...g.custom, [k]: true };
    Object.assign(g, patch);
    this.save();
    return g;
  }

  // Play sessions: { id, game, start, seconds, note? }, oldest first.
  get sessions() {
    return this.data.sessions;
  }

  addSession(game, start, seconds) {
    const s = { id: `${start}-${game}`, game, start, seconds };
    this.data.sessions.push(s);
    this.save();
    return s;
  }

  // Sessions still in progress, saved regularly so a crash or a PC turned off doesn't lose them.
  get running() {
    return this.data.running || {};
  }

  setRunning(running) {
    this.data.running = running;
    this.save();
  }

  updateSession(id, patch) {
    const s = this.data.sessions.find((x) => x.id === id);
    if (!s) return null;
    Object.assign(s, patch);
    this.save();
    return s;
  }

  // Imported games not installed on this PC yet: their data is applied as soon as they show up.
  get pending() {
    return this.data.pending || [];
  }

  // Merges a Shallow export (see transfer.js) into this library.
  importData(data) {
    // The library as it was, in case the import isn't what the user wanted (not a daily backup:
    // the name doesn't match, so it is never restored automatically).
    try {
      const dir = path.join(this.dir, 'backups');
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, path.join(dir, `library-avant-import-${Date.now()}.json`));
    } catch {}

    const cur = this.data.settings;
    const imported = data.settings || {};
    // Game folders of the other PC are added only if they exist here (same drive, same path).
    const roots = [...cur.roots];
    for (const r of imported.roots || []) if (!roots.some((x) => x.toLowerCase() === r.toLowerCase()) && fs.existsSync(r)) roots.push(r);
    const excluded = [...new Set([...(cur.excluded || []), ...(imported.excluded || [])])];
    this.data.settings = { ...cur, ...imported, roots, excluded, artVersion: cur.artVersion };

    // History: a session already here (same start and length) isn't added twice.
    const known = new Set(this.data.sessions.map((x) => `${x.start}:${x.seconds}`));
    for (const x of data.sessions || []) {
      if (!x || !x.start || known.has(`${x.start}:${x.seconds}`)) continue;
      known.add(`${x.start}:${x.seconds}`);
      this.data.sessions.push({ ...x });
    }
    this.data.sessions.sort((a, b) => a.start - b.start);

    const { matched, rest } = matchGames(this.list(), [...data.games, ...(data.pending || [])]);
    for (const [g, imp] of matched) this._applyImported(g, imp);
    const pending = new Map(this.pending.map((p) => [p.id, p]));
    for (const p of rest) pending.set(p.id, p);
    this.data.pending = [...pending.values()];
    this.saveNow();
    return { matched: matched.length, waiting: rest.map((p) => p.id) };
  }

  _applyImported(g, imp) {
    const art = applyGame(g, imp, this.artDir);
    if (art) this.pendingArt.push(art);
    // The game has another id here (other folder): its history follows it.
    if (imp.id !== g.id) for (const x of this.data.sessions) if (x.game === imp.id) x.game = g.id;
  }

  _applyPending() {
    if (!this.pending.length) return;
    const { matched, rest } = matchGames(this.list(), this.pending);
    if (!matched.length) return;
    for (const [g, imp] of matched) this._applyImported(g, imp);
    this.data.pending = rest;
  }

  takePendingArt() {
    const list = this.pendingArt;
    this.pendingArt = [];
    return list;
  }

  updateSettings(patch) {
    Object.assign(this.data.settings, patch);
    this.save();
    return this.data.settings;
  }

  _merge(found, extra = {}) {
    const old = this.data.games[found.id];
    if (!old) {
      this.data.games[found.id] = {
        ...found,
        favorite: false,
        hidden: false,
        playtime: 0,
        lastPlayed: null,
        addedAt: Date.now(),
        custom: {},
        ...extra,
      };
      return;
    }
    const custom = old.custom || {};
    for (const [k, v] of Object.entries(found)) {
      if (USER_FIELDS.includes(k) && custom[k]) continue;
      old[k] = v;
    }
    if (custom.exe && !fs.existsSync(old.exe)) old.exe = found.exe; // the hand-picked exe vanished
  }

  rescan() {
    const { roots, excluded } = this.data.settings;
    const importOn = Object.fromEntries(STORES.map((s) => [s.id, this.data.settings[importKey(s.id)] !== false]));
    const found = scanRoots(roots, excluded);
    const folders = new Set(found.map((f) => f.folder.toLowerCase()));
    // A game seen twice (scanned folder, or two launchers sharing a folder) is kept once: local first,
    // then launchers in STORES order.
    for (const store of STORES) {
      if (!importOn[store.id]) continue;
      let games = [];
      try {
        games = store.scan();
      } catch {}
      for (const s of games) {
        if (folders.has(s.folder.toLowerCase())) continue;
        folders.add(s.folder.toLowerCase());
        found.push(s);
      }
    }
    const seen = new Set();
    for (const f of found) {
      this._merge(f);
      seen.add(f.id);
    }
    for (const g of this.list()) {
      // A store game being updated or verified drops out of its launcher's list for a while:
      // keep it (with its favourites, status, notes…) as long as its folder is still there.
      const updating = g.source && g.source !== 'local' && importOn[g.source] && fs.existsSync(g.folder);
      if (g.manual ? !fs.existsSync(g.exe) : !seen.has(g.id) && !updating) delete this.data.games[g.id];
    }
    this._applyPending();
    this.save();
    return this.list();
  }

  // A game picked by hand (exe anywhere on disk).
  addManual(exePath) {
    const folder = path.dirname(exePath);
    const scanned = scanFolder(folder) || {};
    const id = gameId(exePath);
    const name = path.basename(folder).replace(/[._]+/g, ' ').trim();
    this._merge(
      { id, folder, folderName: path.basename(folder), name, exe: exePath, args: '', candidates: scanned.candidates || [exePath], images: scanned.images || [] },
      { manual: true, custom: { exe: true } }
    );
    this._applyPending();
    this.save();
    return this.data.games[id];
  }
}

module.exports = { Library, importKey };
