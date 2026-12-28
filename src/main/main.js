const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Library, importKey } = require('./library');
const { STORES, refreshInstalledPrograms } = require('./stores');
const { Launcher } = require('./launcher');
const { fetchArt, steamSearch, sameEpisode, garbled, cleanDescription, steamDescriptions, wikipediaDescription } = require('./metadata');
const { buildExport, parseExport } = require('./transfer');
const { tr, lang, setLang, pickLang } = require('../renderer/i18n');

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// Dev/test runs can point at another data folder so they never touch the real library.
const dataDir = process.argv.find((a) => a.startsWith('--data-dir='));
if (dataDir) app.setPath('userData', path.resolve(dataDir.slice(11)));

// One Shallow at a time: two instances would overwrite each other's library.json.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

let win;
let library;
const launcher = new Launcher();

const send = (channel, ...args) => win && !win.isDestroyed() && win.webContents.send(channel, ...args);

// Last window size/position; opens maximized by default.
function savedWindowState() {
  const ws = library.settings.window || { maximized: true };
  const b = ws.bounds;
  const onScreen =
    b &&
    screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y);
  return { maximized: ws.maximized !== false, bounds: onScreen ? b : { width: 1440, height: 900 } };
}

function createWindow() {
  const ws = savedWindowState();
  win = new BrowserWindow({
    ...ws.bounds,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    backgroundColor: '#07080c',
    show: false,
    title: 'Shallow',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => (ws.maximized ? win.maximize() : win.show()));
  win.on('close', () => {
    // Full screen (mode manette) is not a window state to restore: reopen maximized instead.
    library.updateSettings({ window: { maximized: win.isMaximized() || win.isFullScreen(), bounds: win.getNormalBounds() } });
    library.saveNow();
  });
  win.on('maximize', () => send('window:state', true));
  win.on('unmaximize', () => send('window:state', false));

  // Dev helper: `electron . --screenshot=out.png` saves a capture once the UI settled.
  const shot = process.argv.find((a) => a.startsWith('--screenshot='));
  if (shot) {
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const script = process.argv.find((a) => a.startsWith('--eval='));
        if (script) {
          await win.webContents.executeJavaScript(script.slice(7)).catch(() => {});
          await new Promise((r) => setTimeout(r, 1500));
        }
        const img = await win.webContents.capturePage();
        fs.writeFileSync(shot.split('=')[1], img.toPNG());
        if (!process.argv.includes('--keep-open')) app.quit();
      }, Number((process.argv.find((a) => a.startsWith('--delay=')) || '=6000').split('=')[1]))
    );
  }
}

// --- Art downloading queue ------------------------------------------------

const artQueue = [];
let artActive = 0;

function queueArt(id, opts = {}, front = false) {
  if (artQueue.some((j) => j.id === id)) return;
  front ? artQueue.unshift({ id, opts }) : artQueue.push({ id, opts });
  pumpArt();
}

function pumpArt() {
  while (artActive < 3 && artQueue.length) {
    const { id, opts: queued } = artQueue.shift();
    const g = library.get(id);
    if (!g) continue;
    // Store games know exactly which app they are: no need to guess from the name.
    let opts = queued;
    if (!opts.appid && g.source === 'steam') opts = { ...opts, appid: Number(g.id.slice(6)) || g.steamAppId, steamName: g.name };
    if (g.source === 'epic') opts = { ...opts, epicNamespace: g.epicNamespace, epicItemId: g.epicItemId };
    // Other launchers give the exact title: only accept a close Steam match. Riot games aren't on Steam at all.
    if (g.source && !['local', 'steam', 'epic'].includes(g.source)) opts = { ...opts, strict: true, skipSteam: g.source === 'riot' };
    if (g.source === 'riot') opts = { ...opts, riotProduct: ((g.launchArgs || '').match(/--launch-product=(\S+)/) || [])[1] };
    artActive++;
    send('art:progress', { id, pending: artQueue.length + artActive });
    library.update(id, { artTriedAt: Date.now() });
    fetchArt(g.name, g.id, library.artDir, opts)
      .then((art) => {
        const patch = { artFetched: true, ...(art || {}) };
        // A successful fetch replaces the whole set: drop a background/logo the new source doesn't have.
        if (art) for (const k of ['hero', 'logo']) if (!(k in art)) patch[k] = null;
        // Keep pictures the user picked by hand unless they explicitly asked for new ones.
        if (!opts.force && g.custom && g.custom.cover) delete patch.cover;
        if (!opts.force && g.custom && g.custom.hero) delete patch.hero;
        if (opts.force) g.custom = { ...g.custom, cover: false, hero: false };
        const updated = library.update(id, patch);
        send('game:updated', decorate(updated));
      })
      .catch(() => library.update(id, { artFetched: true }))
      .finally(() => {
        artActive--;
        send('art:progress', { id, pending: artQueue.length + artActive });
        pumpArt();
      });
  }
}

function decorate(g) {
  return g && { ...g, running: launcher.isRunning(g.id), launching: launcher.isLaunching(g.id) };
}

function allGames() {
  return library.list().map(decorate);
}

const ART_RETRY_MS = 6 * 3600 * 1000;
// Bump when image sources improve: games still missing art are retried right away.
const ART_VERSION = 4;

// Images to (re)download: never fetched, a file vanished from disk, or something is still missing
// (retried every few hours, sources get new art and the network may have failed).
function needsArt(g, sourcesChanged) {
  if (!g.artFetched) return true;
  const gone = (p) => p && !fs.existsSync(p);
  if (gone(g.cover) || gone(g.hero) || gone(g.logo)) return true;
  // Art of another episode ("GTA VI" got GTA V's): fetch the right one, unless the user picked it.
  if (g.steamName && !sameEpisode(g.name, g.steamName) && !(g.custom && g.custom.cover)) return true;
  const incomplete = !g.cover || !g.hero;
  return incomplete && !(g.custom && g.custom.cover && g.custom.hero) && (sourcesChanged || Date.now() - (g.artTriedAt || 0) > ART_RETRY_MS);
}

// Reads the installed-programs list (slow) off the main thread first, then scans.
async function rescan() {
  await refreshInstalledPrograms();
  library.rescan();
  launcher.setGames(library.list());
  const sourcesChanged = library.settings.artVersion !== ART_VERSION;
  for (const g of library.list()) if (needsArt(g, sourcesChanged)) queueArt(g.id);
  queueImportedArt();
  if (sourcesChanged) library.updateSettings({ artVersion: ART_VERSION });
  repairDescriptions().then(translateDescriptions);
  return allGames();
}

// Imported games whose Steam match was picked by hand on the other PC: fetch the art of that match.
function queueImportedArt() {
  for (const a of library.takePendingArt()) {
    const i = artQueue.findIndex((j) => j.id === a.id);
    if (i >= 0) artQueue.splice(i, 1);
    queueArt(a.id, { appid: a.appid, steamName: a.steamName }, true);
  }
}

// Descriptions saved with "?" instead of accents (Epic cache): replace them, one game at a time.
const descTried = new Set();
async function repairDescriptions() {
  for (const g of library.list()) {
    if (!garbled(g.description) || descTried.has(g.id)) continue;
    descTried.add(g.id);
    const description = await cleanDescription(g.steamName || g.name).catch(() => null);
    if (description === null || !library.get(g.id)) continue;
    send('game:updated', decorate(library.update(g.id, { description, descLang: lang() })));
  }
}

const systemLang = () => app.getPreferredSystemLanguages()[0] || app.getLocale();

function applyLanguage() {
  setLang(pickLang(library.settings.language, systemLang()));
}

// Descriptions downloaded in the other language (French before there was a choice): fetch them again
// in the current one. A text that can't be found is kept as it is and tried again at the next start.
const translateTried = new Set();
async function translateDescriptions() {
  const l = lang();
  const todo = library.list().filter((g) => g.description && (g.descLang || 'fr') !== l && !translateTried.has(`${l}:${g.id}`));
  if (!todo.length) return;
  for (const g of todo) translateTried.add(`${l}:${g.id}`);
  const store = (g, description) => {
    // The language was changed again, or the game removed, in the meantime.
    if (!description || lang() !== l || !library.get(g.id)) return;
    send('game:updated', decorate(library.update(g.id, { description, descLang: l })));
  };
  const steam = todo.filter((g) => g.steamAppId);
  const texts = await steamDescriptions(steam.map((g) => g.steamAppId), l);
  for (const g of steam) store(g, texts.get(g.steamAppId));
  // Not on Steam, or no store text of their own there (demos).
  for (const g of todo.filter((x) => !texts.get(x.steamAppId))) {
    if (lang() !== l) break;
    const name = g.steamName || g.name;
    store(g, g.coverSource === 'wikipedia' ? await wikipediaDescription(name, l) : await cleanDescription(name, l).catch(() => ''));
  }
  // Switched back before some answers came in: those games may be tried again.
  if (lang() !== l) for (const g of todo) translateTried.delete(`${l}:${g.id}`);
}

// The renderer reports an image that failed to display: fetch it again, once per run.
const brokenReported = new Set();

// --- IPC ------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('library:get', () => ({
    games: allGames(),
    settings: library.settings,
    sessions: library.sessions,
    version: app.getVersion(),
    systemLang: systemLang(),
    stores: STORES.map(({ id, label }) => ({ id, label, setting: importKey(id) })),
  }));
  ipcMain.handle('session:update', (_e, id, patch) => library.updateSession(id, patch));
  ipcMain.handle('library:rescan', () => rescan());
  ipcMain.handle('game:update', (_e, id, patch) => {
    const g = decorate(library.update(id, patch));
    if (patch && 'exe' in patch) launcher.setGames(library.list());
    return g;
  });

  ipcMain.handle('game:launch', (_e, id, opts = {}) => {
    const g = library.get(id);
    if (!g) return { ok: false, error: tr('Jeu introuvable') };
    const viaLauncher = !(g.custom && g.custom.exe);
    const target = viaLauncher && g.launchUri ? null : viaLauncher && g.launchExe ? g.launchExe : g.exe;
    if (target !== null && !fs.existsSync(target)) return { ok: false, error: tr('Exécutable introuvable :\n{path}', { path: target }) };
    const res = launcher.launch(g);
    library.update(id, { lastPlayed: Date.now() });
    // In mode manette the full-screen window stays behind the game, like a console home screen:
    // minimizing a full-screen window is what produced the glitchy transition.
    if (library.settings.minimizeOnLaunch && !res.already && !opts.keepWindow) setTimeout(() => win && win.minimize(), 1200);
    return res;
  });
  ipcMain.handle('game:stop', (_e, id) => launcher.stop(id));
  ipcMain.handle('game:openFolder', (_e, id) => {
    const g = library.get(id);
    if (g) g.exe && fs.existsSync(g.exe) ? shell.showItemInFolder(g.exe) : shell.openPath(g.folder);
  });
  ipcMain.handle('game:refetchArt', (_e, id, opts) => queueArt(id, { ...opts, force: true }, true));
  ipcMain.handle('game:artBroken', (_e, id) => {
    if (brokenReported.has(id) || !library.get(id)) return;
    brokenReported.add(id);
    queueArt(id, {}, true);
  });

  ipcMain.handle('game:pickImage', async (_e, id, kind) => {
    const res = await dialog.showOpenDialog(win, {
      title: tr(kind === 'hero' ? 'Choisir l’image de fond' : 'Choisir une cover'),
      filters: [{ name: tr('Images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    fs.mkdirSync(library.artDir, { recursive: true });
    const src = res.filePaths[0];
    const dest = path.join(library.artDir, `custom-${id}-${kind}-${Date.now()}${path.extname(src)}`);
    fs.copyFileSync(src, dest);
    const g = library.get(id);
    return decorate(library.update(id, { [kind]: dest, custom: { ...g.custom, [kind]: true } }));
  });

  ipcMain.handle('game:pickExe', async (_e, id) => {
    const g = id && library.get(id);
    const res = await dialog.showOpenDialog(win, {
      title: tr('Choisir l’exécutable du jeu'),
      defaultPath: g ? path.dirname(g.exe) : library.settings.roots[0],
      filters: [{ name: tr('Programmes'), extensions: ['exe', 'bat', 'cmd', 'lnk', 'url'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('game:addManual', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: tr('Ajouter un jeu'),
      filters: [{ name: tr('Programmes'), extensions: ['exe'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const g = library.addManual(res.filePaths[0]);
    launcher.setGames(library.list());
    queueArt(g.id, {}, true);
    return decorate(g);
  });

  ipcMain.handle('steam:search', (_e, term) => steamSearch(term).catch(() => []));

  ipcMain.handle('settings:update', (_e, patch) => {
    const settings = library.updateSettings(patch);
    if ('language' in patch) {
      applyLanguage();
      translateDescriptions();
    }
    return settings;
  });
  ipcMain.handle('settings:pickRoot', async () => {
    const res = await dialog.showOpenDialog(win, { title: tr('Ajouter un dossier de jeux'), properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });
  ipcMain.handle('data:export', async () => {
    const day = new Date().toLocaleDateString('sv-SE'); // 2026-12-13
    const res = await dialog.showSaveDialog(win, {
      title: tr('Exporter les données de Shallow'),
      defaultPath: path.join(app.getPath('documents'), `${tr('Shallow-sauvegarde')}-${day}.shallow`),
      filters: [{ name: tr('Sauvegarde Shallow'), extensions: ['shallow'] }],
    });
    if (res.canceled || !res.filePath) return null;
    library.saveNow();
    const data = buildExport(library, app.getVersion());
    fs.writeFileSync(res.filePath, JSON.stringify(data));
    return { file: res.filePath, games: data.games.length, sessions: data.sessions.length };
  });
  ipcMain.handle('data:import', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: tr('Importer une sauvegarde Shallow'),
      defaultPath: app.getPath('documents'),
      filters: [{ name: tr('Sauvegarde Shallow'), extensions: ['shallow', 'json'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    let data;
    try {
      data = parseExport(fs.readFileSync(res.filePaths[0], 'utf8'));
    } catch (err) {
      return { error: err.message };
    }
    const { matched, waiting } = library.importData(data);
    applyLanguage();
    // The imported settings may add game folders and launchers: scan with them.
    const games = await rescan();
    const still = new Set(library.pending.map((p) => p.id));
    const pending = waiting.filter((id) => still.has(id)).length;
    return { found: matched + waiting.length - pending, pending, games, settings: library.settings, sessions: library.sessions };
  });
  ipcMain.handle('settings:refetchAll', () => {
    for (const g of library.list()) queueArt(g.id, { force: true });
  });

  ipcMain.on('window:minimize', () => win.minimize());
  ipcMain.on('window:maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.on('window:close', () => win.close());
  ipcMain.on('window:fullscreen', (_e, on) => win.setFullScreen(!!on));
}

launcher.on('started', (id) => send('game:updated', decorate(library.get(id))));
launcher.on('seen', (id) => send('game:updated', decorate(library.get(id))));
// Adds a finished session to the game's play time and to the history.
function recordSession(id, seconds, start) {
  const g = library.get(id);
  if (!g) return null;
  const updated = library.update(id, { playtime: (g.playtime || 0) + seconds, lastPlayed: start + seconds * 1000 });
  // Sessions under a minute are usually a crash or a launcher closing itself.
  const session = seconds >= 60 ? library.addSession(id, start, seconds) : null;
  return { updated, session };
}

launcher.on('stopped', (id, seconds, start, { auto, seen, cancelled } = {}) => {
  if (!seen) {
    // The game never showed up (failed to start, launch cancelled): no session, just clear "Lancement…".
    const g = library.get(id);
    if (!g) return;
    send('game:updated', decorate(g));
    if (cancelled) return;
    send('toast', { type: 'error', title: tr('Le jeu ne s’est pas lancé'), text: tr('{game} n’a pas été détecté. Tu peux le relancer.', { game: (g.custom && g.custom.name) || !g.steamName || g.partialMatch ? g.name : g.steamName }) });
    if (win && !win.isDestroyed() && win.isMinimized() && !launcher.runningIds().length) win.restore();
    return;
  }
  const rec = recordSession(id, seconds, start);
  if (!rec) return;
  send('game:updated', decorate(rec.updated));
  send('session:ended', { id, seconds, session: rec.session });
  if (!win || win.isDestroyed() || auto) return; // a game started outside Shallow: leave the window alone
  if (win.isMinimized() && !launcher.runningIds().length) win.restore();
  else if (win.isFullScreen()) win.focus(); // back to mode manette after Alt+F4 / quitting the game
});
launcher.on('persist', (running) => library.setRunning(running));
launcher.on('error', (id, message) => send('toast', { type: 'error', text: tr('Impossible de lancer le jeu : {error}', { error: message }) }));

app.whenReady().then(() => {
  if (!primary) return;
  library = new Library(app.getPath('userData'));
  applyLanguage();
  // Sessions left open by a crash or a PC turned off while playing: keep the time until the last check.
  for (const [id, s] of Object.entries(library.running)) {
    const seconds = Math.round((s.lastSeen - s.start) / 1000);
    if (seconds > 0) recordSession(id, seconds, s.start);
  }
  library.setRunning({});
  launcher.setGames(library.list()); // watch right away, the scan refreshes it a few seconds later

  // media://local/<encoded absolute path> — only serves images referenced by the library.
  protocol.handle('media', async (req) => {
    const file = decodeURIComponent(new URL(req.url).pathname.slice(1));
    const allowed = library.list().some((g) => [g.cover, g.hero, g.logo].includes(file));
    if (!allowed || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    // CORS header so the renderer can read pixels (dominant colour of covers).
    return new Response(res.body, {
      headers: { 'Content-Type': res.headers.get('content-type') || 'image/jpeg', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=31536000' },
    });
  });

  registerIpc();
  createWindow();
  win.webContents.once('did-finish-load', async () => {
    if (library.restoredFrom)
      send('toast', { title: tr('Bibliothèque restaurée'), text: tr('Ton fichier de données était revenu à une ancienne version : la copie de secours la plus récente a été remise.') });
    send('library:changed', await rescan());
  });
});

app.on('before-quit', () => {
  if (!library) return;
  launcher.finishAll(); // a game still open is picked up again when Shallow restarts
  library.saveNow();
});
app.on('window-all-closed', () => app.quit());
