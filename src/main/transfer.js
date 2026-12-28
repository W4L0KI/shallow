// Export / import of everything the user set up in Shallow, to move it to another PC (or keep a copy).
// One .shallow file (JSON): settings, favourites, statuses, notes, collections, goals, play time, history
// and the pictures picked by hand. Downloaded covers aren't included: they are fetched again on the other PC.
const fs = require('fs');
const path = require('path');
const { tr } = require('../renderer/i18n');

const FORMAT = 'shallow-export';
const VERSION = 1;
const IMAGE_KINDS = ['cover', 'hero'];
const MIME = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp', '.gif': 'gif' };

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');

// How to find the same game on another PC, most reliable first: the id (same folder, or a launcher id
// such as steam-1145350, the same everywhere), the Steam app, then the folder and the name.
function matchKeys(g) {
  const keys = [`id:${g.id}`];
  if (g.steamAppId && !g.partialMatch) keys.push(`steam:${g.steamAppId}`);
  if (g.folderName) keys.push(`folder:${norm(g.folderName)}`);
  if (g.name) keys.push(`name:${norm(g.name)}`);
  if (g.steamName) keys.push(`name:${norm(g.steamName)}`);
  return [...new Set(keys)];
}

function readImage(file) {
  try {
    const ext = path.extname(file).toLowerCase();
    if (!MIME[ext]) return null;
    return { ext, data: fs.readFileSync(file).toString('base64') };
  } catch {
    return null;
  }
}

function exportGame(g) {
  const custom = g.custom || {};
  const images = {};
  for (const kind of IMAGE_KINDS) if (custom[kind] && g[kind]) images[kind] = readImage(g[kind]);
  return {
    id: g.id,
    keys: matchKeys(g),
    name: g.name,
    favorite: !!g.favorite,
    hidden: !!g.hidden,
    playtime: g.playtime || 0,
    lastPlayed: g.lastPlayed || null,
    addedAt: g.addedAt || null,
    status: g.status || null,
    notes: g.notes || null,
    goal: g.goal || null,
    goalHours: g.goalHours || null,
    collections: g.collections || [],
    customName: custom.name ? g.name : null,
    customExe: custom.exe ? g.exe : null,
    customArgs: custom.args ? g.args : null,
    steamAppId: g.steamAppId || null,
    steamName: g.steamName || null,
    images,
  };
}

function buildExport(library, appVersion) {
  const { artVersion, ...settings } = library.settings;
  return {
    format: FORMAT,
    version: VERSION,
    app: appVersion,
    exportedAt: Date.now(),
    settings,
    games: library.list().map(exportGame),
    // Games of an earlier import not installed here yet: passed on, so nothing gets lost on the way.
    pending: library.pending,
    sessions: library.sessions,
  };
}

function parseExport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(tr('Ce fichier n’est pas une sauvegarde Shallow.'));
  }
  if (!data || data.format !== FORMAT || !Array.isArray(data.games)) throw new Error(tr('Ce fichier n’est pas une sauvegarde Shallow.'));
  if (data.version > VERSION) throw new Error(tr('Cette sauvegarde vient d’une version plus récente de Shallow : mets-le à jour d’abord.'));
  return data;
}

// Puts the imported data on a game of this PC. Play time and dates keep the larger value, so importing
// the same file twice (or into a PC where the game was already played) never counts anything twice.
// Returns a Steam match the user picked by hand on the other PC, for which the art should be fetched.
function applyGame(g, imp, artDir) {
  g.favorite = !!(g.favorite || imp.favorite);
  g.hidden = !!imp.hidden;
  g.playtime = Math.max(g.playtime || 0, imp.playtime || 0);
  g.lastPlayed = Math.max(g.lastPlayed || 0, imp.lastPlayed || 0) || null;
  if (imp.addedAt) g.addedAt = Math.min(g.addedAt || imp.addedAt, imp.addedAt);
  for (const k of ['status', 'notes', 'goal', 'goalHours']) if (imp[k] != null && imp[k] !== '') g[k] = imp[k];
  const cols = [...new Set([...(g.collections || []), ...(imp.collections || [])])];
  if (cols.length) g.collections = cols;
  const custom = { ...g.custom };
  if (imp.customName) {
    g.name = imp.customName;
    custom.name = true;
  }
  // A hand-picked exe only means something if the same path exists on this PC.
  if (imp.customExe && fs.existsSync(imp.customExe)) {
    g.exe = imp.customExe;
    custom.exe = true;
  }
  if (imp.customArgs != null) {
    g.args = imp.customArgs;
    custom.args = true;
  }
  for (const kind of IMAGE_KINDS) {
    const img = imp.images && imp.images[kind];
    if (!img || !MIME[img.ext]) continue;
    try {
      fs.mkdirSync(artDir, { recursive: true });
      const dest = path.join(artDir, `custom-${g.id}-${kind}-${Date.now()}${img.ext}`);
      fs.writeFileSync(dest, Buffer.from(img.data, 'base64'));
      g[kind] = dest;
      custom[kind] = true;
    } catch {}
  }
  g.custom = custom;
  const steamPicked = imp.steamAppId && imp.steamAppId !== g.steamAppId && g.source !== 'steam' && !custom.cover;
  return steamPicked ? { id: g.id, appid: imp.steamAppId, steamName: imp.steamName || imp.name } : null;
}

// Imported games matched to games of this library: [[game, imported]]; the others are returned apart.
function matchGames(games, imported) {
  const index = new Map();
  for (const g of games) for (const k of matchKeys(g)) if (!index.has(k)) index.set(k, g);
  const used = new Set();
  const matched = [];
  const rest = [];
  for (const imp of imported) {
    const g = (imp.keys || []).map((k) => index.get(k)).find((x) => x && !used.has(x.id));
    if (g) {
      used.add(g.id);
      matched.push([g, imp]);
    } else rest.push(imp);
  }
  return { matched, rest };
}

module.exports = { buildExport, parseExport, applyGame, matchGames, FORMAT };
