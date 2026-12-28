const $ = (sel) => document.querySelector(sel);

const state = {
  games: new Map(),
  settings: {},
  view: 'all',
  page: null, // full-page view (see pages.js) shown instead of hero + grid
  status: '', // grid filter on game status ('' = all, 'none' = no status)
  source: '', // grid filter on where the game comes from ('' = all, 'local', 'steam', 'epic')
  sessions: [],
  query: '',
  selectedId: null,
  artPending: 0,
};

const VIEWS = [
  { id: 'all', label: 'Bibliothèque', icon: 'library' },
  { id: 'favorites', label: 'Favoris', icon: 'heart' },
  { id: 'recent', label: 'Récemment joués', icon: 'clock' },
  { id: 'new', label: 'Jamais lancés', icon: 'sparkle' },
  { id: 'hidden', label: 'Masqués', icon: 'eyeOff' },
];

const STATUSES = [
  { id: 'backlog', label: 'À faire' },
  { id: 'playing', label: 'Commencé' },
  { id: 'finished', label: 'Terminé' },
  { id: 'abandoned', label: 'Abandonné' },
];
// [id, label] of every game source: your folders, then each launcher (list sent by the main process).
const sources = () => [['local', tr('Mes dossiers')], ...(state.stores || []).map((s) => [s.id, s.label])];
const sourceLabel = (id) => (sources().find(([s]) => s === id) || [])[1];

const statusLabel = (id) => tr((STATUSES.find((s) => s.id === id) || {}).label || '');

const allCollections = () =>
  [...new Set([...state.games.values()].flatMap((g) => g.collections || []))].sort((a, b) => a.localeCompare(b, locale()));

function viewLabel() {
  if (state.view.startsWith('col:')) return state.view.slice(4);
  return tr(VIEWS.find((v) => v.id === state.view).label);
}

const SORTS = [
  { id: 'name', label: 'A–Z' },
  { id: 'recent', label: 'Récents' },
  { id: 'playtime', label: 'Temps de jeu' },
  { id: 'added', label: 'Ajoutés' },
];

const ACCENTS = [
  ['#8b7bff', '#d36bff'],
  ['#4f8cff', '#38d6ff'],
  ['#2fd38a', '#a3f05b'],
  ['#ff7a45', '#ffc23d'],
  ['#ff4f7b', '#ff8f6b'],
  ['#e6e8ef', '#9aa3b8'],
];

// ---------- helpers ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const media = (p) => (p ? `media://local/${encodeURIComponent(p)}` : '');

function title(g) {
  if (g.custom && g.custom.name) return g.name;
  return g.steamName && !g.partialMatch ? g.steamName : g.name;
}

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function fmtPlaytime(sec) {
  if (!sec) return null;
  const min = Math.round(sec / 60); // rounded first: 1 h 59 min 40 s is "2 h", not "1 h 60"
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${Math.max(1, m)} min`;
  if (lang() === 'en') return m ? `${h}h\u00a0${m}m` : `${h}h`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

// "12 h" / "12h"
const fmtHourCount = (n) => (lang() === 'en' ? `${n}h` : `${n} h`);
const fmtDate = (ts, opts) => new Date(ts).toLocaleDateString(locale(), opts);
const fmtTime = (ts) => new Date(ts).toLocaleTimeString(locale(), { hour: lang() === 'en' ? 'numeric' : '2-digit', minute: '2-digit' });

function fmtLastPlayed(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  const today = new Date();
  const days = Math.floor((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days === 0) return tr("Aujourd'hui");
  if (days === 1) return tr('Hier');
  if (days < 7) return tr('Il y a {n} jours', { n: days });
  return fmtDate(ts, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function applyAccent(accent) {
  const pair = ACCENTS.find((p) => p[0] === accent) || ACCENTS[0];
  const root = document.documentElement.style;
  root.setProperty('--accent', pair[0]);
  root.setProperty('--accent-2', pair[1]);
  root.setProperty('--accent-rgb', hexToRgb(pair[0]));
}

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    el.removeAttribute('data-icon');
  });
}

// Average colour of a cover, used for the hover glow.
const glowCache = new Map();
function computeGlow(img, id) {
  if (glowCache.has(id)) return glowCache.get(id);
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 12;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, 12, 12);
    const d = ctx.getImageData(0, 0, 12, 12).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const max = Math.max(d[i], d[i + 1], d[i + 2]);
      const min = Math.min(d[i], d[i + 1], d[i + 2]);
      const w = 1 + (max - min) / 40; // favour saturated pixels
      r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w;
    }
    const rgb = `${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)}`;
    glowCache.set(id, rgb);
    return rgb;
  } catch {
    return null;
  }
}

// ---------- data views ----------

function visibleGames() {
  const q = state.query.trim().toLowerCase();
  let list = [...state.games.values()];
  if (state.view === 'hidden') list = list.filter((g) => g.hidden);
  else list = list.filter((g) => !g.hidden);
  if (state.view === 'favorites') list = list.filter((g) => g.favorite);
  if (state.view === 'recent') list = list.filter((g) => g.lastPlayed);
  if (state.view === 'new') list = list.filter((g) => !g.lastPlayed);
  if (state.view.startsWith('col:')) list = list.filter((g) => (g.collections || []).includes(state.view.slice(4)));
  if (state.source) list = list.filter((g) => (g.source || 'local') === state.source);
  if (state.status) list = list.filter((g) => (state.status === 'none' ? !g.status : g.status === state.status));
  if (q) list = list.filter((g) => title(g).toLowerCase().includes(q) || g.name.toLowerCase().includes(q));

  const sort = state.view === 'recent' ? 'recent' : state.settings.sort;
  const byName = (a, b) => title(a).localeCompare(title(b), locale(), { sensitivity: 'base' });
  list.sort((a, b) => {
    if (sort === 'recent') return (b.lastPlayed || 0) - (a.lastPlayed || 0) || byName(a, b);
    if (sort === 'playtime') return (b.playtime || 0) - (a.playtime || 0) || byName(a, b);
    if (sort === 'added') return (b.addedAt || 0) - (a.addedAt || 0) || byName(a, b);
    return byName(a, b);
  });
  return list;
}

function pickFeatured() {
  const list = [...state.games.values()].filter((g) => !g.hidden);
  const running = list.find((g) => g.running);
  if (running) return running;
  const recent = list.filter((g) => g.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed)[0];
  return recent || list.find((g) => g.favorite && g.hero) || list.find((g) => g.hero) || list[0];
}

// ---------- rendering ----------

function renderNav() {
  const all = [...state.games.values()];
  const counts = {
    all: all.filter((g) => !g.hidden).length,
    favorites: all.filter((g) => g.favorite && !g.hidden).length,
    recent: all.filter((g) => g.lastPlayed && !g.hidden).length,
    new: all.filter((g) => !g.lastPlayed && !g.hidden).length,
    hidden: all.filter((g) => g.hidden).length,
  };
  $('#nav').innerHTML = VIEWS.filter((v) => v.id !== 'hidden' || counts.hidden)
    .map(
      (v) => `<button class="nav-item ${!state.page && state.view === v.id ? 'active' : ''}" data-view="${v.id}">
        ${icon(v.icon)}<span>${tr(v.label)}</span><span class="count">${counts[v.id]}</span></button>`
    )
    .join('');
  $('#navActivity').innerHTML = Object.entries(PAGES)
    .map(([id, p]) => `<button class="nav-item ${state.page === id ? 'active' : ''}" data-page="${id}">${icon(p.icon)}<span>${tr(p.label)}</span></button>`)
    .join('');

  const cols = allCollections();
  $('#colTitle').hidden = !cols.length;
  $('#navCollections').innerHTML = cols
    .map((c) => {
      const n = all.filter((g) => !g.hidden && (g.collections || []).includes(c)).length;
      return `<button class="nav-item ${!state.page && state.view === 'col:' + c ? 'active' : ''}" data-view="col:${esc(c)}">
        ${icon('folder')}<span class="nav-label">${esc(c)}</span><span class="count">${n}</span></button>`;
    })
    .join('');

  const favs = all.filter((g) => g.favorite && !g.hidden).sort((a, b) => title(a).localeCompare(title(b), locale()));
  $('#favList').innerHTML = favs.length
    ? favs
        .map(
          (g) => `<button class="fav-item" data-id="${g.id}" title="${esc(title(g))}">
            ${g.cover ? `<img src="${media(g.cover)}" alt="" loading="lazy">` : '<div class="fav-ph"></div>'}
            <span>${esc(title(g))}</span>${g.running ? '<i class="dot"></i>' : ''}</button>`
        )
        .join('')
    : `<div class="fav-empty">${tr('Clique sur {icon} pour épingler tes jeux préférés ici.', { icon: icon('heart', 'inline') })}</div>`;
  $('#favList').querySelectorAll('.fav-empty .ic').forEach((i) => (i.style.cssText = 'display:inline;width:13px;height:13px;vertical-align:-2px'));

  const total = all.reduce((s, g) => s + (g.playtime || 0), 0);
  const twoWeeks = state.sessions.filter((s) => s.start > Date.now() - 14 * 86400000);
  const last = state.sessions.length && state.games.get(state.sessions[state.sessions.length - 1].game);
  $('#sideStats').innerHTML = `
    <div class="stat"><b>${counts.all}</b><small>${tr('Jeux')}</small></div>
    <div class="stat"><b>${fmtHourCount(Math.round(total / 3600))}</b><small>${tr('Jouées')}</small></div>
    ${
      twoWeeks.length
        ? `<button class="stat wide" data-page="history"><b>${fmtPlaytime(twoWeeks.reduce((t, s) => t + s.seconds, 0))}</b>
            <small>${tr('Ces 2 dernières semaines')}${last ? ` · ${esc(title(last))}` : ''}</small></button>`
        : ''
    }`;
}

let ambientFlip = false;
let lastAmbient = null;
function setAmbient(src) {
  if (src === lastAmbient) return;
  lastAmbient = src;
  const [a, b] = ambientFlip ? ['#ambientA', '#ambientB'] : ['#ambientB', '#ambientA'];
  ambientFlip = !ambientFlip;
  const next = $(a);
  next.style.backgroundImage = src ? `url("${src}")` : 'none';
  next.classList.add('on');
  $(b).classList.remove('on');
}

function renderHero() {
  const g = state.games.get(state.selectedId) || pickFeatured();
  const hero = $('#hero');
  if (!g) {
    hero.innerHTML = '';
    setAmbient(null);
    return;
  }
  state.selectedId = g.id;
  const bg = media(g.hero || g.cover);
  const meta = [
    g.source && g.source !== 'local' && `<span>${brandIcon(g.source)}${esc(sourceLabel(g.source) || g.source)}</span>`,
    // "Riot Games · Riot Games": no need to repeat the launcher when it is also the developer.
    g.developer && g.developer.split(',')[0].trim() !== sourceLabel(g.source) && `<span>${esc(g.developer.split(',')[0])}</span>`,
    g.year && `<span>${g.year}</span>`,
    `<span>${icon('clock')}${fmtPlaytime(g.playtime) || tr('Jamais joué')}</span>`,
    g.lastPlayed && `<span>${icon('gamepad')}${fmtLastPlayed(g.lastPlayed)}</span>`,
  ].filter(Boolean);

  const eyebrow =
    (g.running
      ? `<span class="pill live">${tr('En cours')}</span>`
      : `<span class="pill">${tr(g.launching ? 'Lancement…' : g.lastPlayed ? 'Continuer' : 'À découvrir')}</span>`) +
    (g.status ? `<span class="pill status-${g.status}">${statusLabel(g.status)}</span>` : '');

  hero.innerHTML = `
    <div class="hero-art ${g.hero ? '' : 'blurred'}" style="background-image:url('${bg}')"></div>
    <div class="hero-content" key="${g.id}">
      <div class="hero-eyebrow">${eyebrow}</div>
      ${
        g.logo
          ? `<img class="hero-logo" src="${media(g.logo)}" alt="${esc(title(g))}">`
          : `<h1 class="hero-title">${esc(title(g))}</h1>`
      }
      <div class="hero-meta">${meta.join('<span style="opacity:.35">•</span>')}</div>
      ${goalHtml(g)}
      ${g.description && norm(g.description).replace(/\W/g, '') !== norm(title(g)).replace(/\W/g, '') ? `<p class="hero-desc">${esc(g.description)}</p>` : ''}
      <div class="hero-actions">
        <button class="btn-play ${g.running ? 'running' : ''}" data-act="play">${icon(g.running ? 'gamepad' : 'play')}${tr(g.running ? 'En cours…' : g.launching ? 'Lancement…' : 'Jouer')}</button>
        <button class="btn-icon ${g.favorite ? 'fav-on' : ''}" data-act="fav" title="${tr(g.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris')}">${icon(g.favorite ? 'heartFill' : 'heart')}</button>
        <button class="btn-icon ${g.notes || g.goal || g.goalHours ? 'has-notes' : ''}" data-act="notes" title="${tr('Notes et objectif')}">${icon('note')}</button>
        <button class="btn-icon" data-act="folder" title="${tr('Ouvrir le dossier')}">${icon('folder')}</button>
        <button class="btn-icon" data-act="more" title="${tr('Plus d’options')}">${icon('more')}</button>
      </div>
    </div>
    ${g.cover ? `<div class="hero-cover"><img src="${media(g.cover)}" alt=""></div>` : ''}`;

  const logo = hero.querySelector('.hero-logo');
  if (logo) logo.addEventListener('error', () => (logo.outerHTML = `<h1 class="hero-title">${esc(title(g))}</h1>`), { once: true });

  const art = hero.querySelector('.hero-art');
  const img = new Image();
  img.onload = () => art.classList.add('on');
  img.onerror = () => art.classList.add('on');
  img.src = bg;
  setAmbient(media(g.cover || g.hero));
}

// Goal line under the hero meta: "Objectif · Finir l'histoire  12 h / 40 h".
function goalHtml(g) {
  if (!g.goal && !g.goalHours) return '';
  const hours = (g.playtime || 0) / 3600;
  const pct = g.goalHours ? Math.min(100, (hours / g.goalHours) * 100) : 0;
  const done = g.goalHours && hours >= g.goalHours;
  return `<div class="hero-goal ${done ? 'done' : ''}">
    <div class="hero-goal-line">${icon('target')}<span>${esc(g.goal || tr('Objectif'))}</span>
      ${g.goalHours ? `<b>${fmtHourCount(Math.floor(hours))} / ${fmtHourCount(g.goalHours)}</b>` : ''}</div>
    ${g.goalHours ? `<div class="meter"><i style="width:${pct}%"></i></div>` : ''}
  </div>`;
}

function openNotes(id) {
  const g = state.games.get(id);
  openModal(
    `<div class="modal-head"><h3>${tr('Notes')} · ${esc(title(g))}</h3><button class="close-x" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label>${tr('Objectif')}</label>
        <div class="row">
          <input class="input" id="nGoal" value="${esc(g.goal || '')}" placeholder="${tr('ex : Finir l’histoire, platine, 100 %')}" maxlength="80">
          <div class="hours-input"><input class="input" id="nHours" type="number" min="1" max="9999" value="${g.goalHours || ''}" placeholder="—"><span>${tr('heures')}</span></div>
        </div>
        <div class="hint">${tr('Le temps visé affiche une barre de progression dans la fiche du jeu, calculée avec ton temps de jeu ({time} pour l’instant).', { time: fmtPlaytime(g.playtime) || '0 min' })}</div>
      </div>
      <div class="field" style="margin-bottom:0"><label>${tr('Notes')}</label>
        <textarea class="input textarea" id="nNotes" rows="8" placeholder="${tr('Où tu en es, codes, astuces, choses à ne pas oublier…')}">${esc(g.notes || '')}</textarea>
      </div>
    </div>
    <div class="modal-foot"><button class="btn ghost" data-close>${tr('Annuler')}</button><button class="btn primary" id="nSave">${icon('check')}${tr('Enregistrer')}</button></div>`,
    (root) => {
      root.querySelector('#nSave').onclick = async () => {
        const hours = Math.round(Number(root.querySelector('#nHours').value));
        refreshGame(
          await api.updateGame(id, {
            goal: root.querySelector('#nGoal').value.trim() || null,
            goalHours: hours > 0 ? hours : null,
            notes: root.querySelector('#nNotes').value.trim() || null,
          })
        );
        closeModal();
        toast({ text: tr('Notes enregistrées'), game: g });
      };
      root.querySelector('#nNotes').focus();
    }
  );
}

function cardHtml(g, i) {
  const t = title(g);
  const sub = g.running
    ? `<span style="color:var(--success)">${tr('En cours')}</span>`
    : g.launching
      ? tr('Lancement…')
      : fmtPlaytime(g.playtime)
      ? `${fmtPlaytime(g.playtime)}${g.lastPlayed ? ' · ' + fmtLastPlayed(g.lastPlayed) : ''}`
      : tr('Jamais joué');
  const art = g.cover
    ? `<img src="${media(g.cover)}" alt="" loading="lazy" crossorigin="anonymous">`
    : `<div class="placeholder ${g.artFetched ? '' : 'loading'}" style="--h:${hue(t)}">${icon('gamepad')}${esc(t)}</div>`;
  return `<div class="card ${g.id === state.selectedId ? 'selected' : ''}" data-id="${g.id}" tabindex="0" style="animation-delay:${Math.min(i, 24) * 22}ms${glowCache.has(g.id) ? `;--glow:${glowCache.get(g.id)}` : ''}">
    <div class="card-art">${art}
      ${g.running ? `<span class="card-badge">${tr('En cours')}</span>` : ''}
      <button class="card-fav ${g.favorite ? 'on' : ''}" data-act="fav" title="${tr('Favori')}">${icon(g.favorite ? 'heartFill' : 'heart')}</button>
      <button class="card-play" data-act="play" title="${tr('Jouer')}">${icon('play')}</button>
    </div>
    <div class="card-info"><div class="card-title" title="${esc(t)}">${esc(t)}</div><div class="card-sub">${sub}</div></div>
  </div>`;
}

function renderGrid({ animate = true } = {}) {
  const list = visibleGames();
  const grid = $('#grid');
  grid.innerHTML = list.map(cardHtml).join('');
  if (!animate) grid.querySelectorAll('.card').forEach((c) => (c.style.animation = 'none'));
  grid.querySelectorAll('.card img').forEach((img) => {
    const card = img.closest('.card');
    const setGlow = () => {
      const rgb = computeGlow(img, card.dataset.id);
      if (rgb) card.style.setProperty('--glow', rgb);
    };
    img.complete && img.naturalWidth ? setGlow() : img.addEventListener('load', setGlow, { once: true });
  });

  $('#libTitle').textContent = state.query ? tr('Résultats') : viewLabel();
  $('#libCount').textContent = list.length;
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  if (!list.length) {
    empty.innerHTML = state.query
      ? `${icon('search')}<h3>${tr('Aucun jeu trouvé')}</h3><div>${tr('Rien ne correspond à « {q} ».', { q: esc(state.query) })}</div>`
      : state.view === 'favorites'
        ? `${icon('heart')}<h3>${tr('Pas encore de favoris')}</h3><div>${tr('Survole une cover et clique sur le cœur.')}</div>`
        : `${icon('gamepad')}<h3>${tr('Rien ici pour l’instant')}</h3><div>${tr('Vérifie tes dossiers de jeux dans les paramètres.')}</div>`;
  }
}

function renderSort() {
  $('#sortSeg').innerHTML = SORTS.map(
    (s) => `<button data-sort="${s.id}" class="${state.settings.sort === s.id ? 'active' : ''}">${tr(s.label)}</button>`
  ).join('');
  $('#sortSeg').style.display = state.view === 'recent' ? 'none' : '';
  $('#statusFilter').innerHTML = [['', tr('Tous les statuts')], ...STATUSES.map((s) => [s.id, tr(s.label)]), ['none', tr('Sans statut')]]
    .map(([id, l]) => `<option value="${id}" ${state.status === id ? 'selected' : ''}>${l}</option>`)
    .join('');
  $('#statusFilter').classList.toggle('on', !!state.status);

  // One button per source that has games: a click instead of opening a list.
  const count = {};
  for (const g of state.games.values()) if (!g.hidden) count[g.source || 'local'] = (count[g.source || 'local'] || 0) + 1;
  const present = sources().filter(([id]) => count[id]);
  $('.lib-sources').hidden = present.length < 2;
  $('#sourceSeg').innerHTML = [['', tr('Tout')], ...present]
    .map(
      ([id, l]) => `<button data-source="${id}" class="${state.source === id ? 'active' : ''}">${id ? brandIcon(id) : ''}
        ${l}<span class="seg-count">${id ? count[id] : Object.values(count).reduce((a, b) => a + b, 0)}</span></button>`
    )
    .join('');
}

// Scroll position from which the source buttons stick under the top bar.
function sourcesTop() {
  const scroll = $('#scroll');
  return $('.lib-head').getBoundingClientRect().bottom - scroll.getBoundingClientRect().top + scroll.scrollTop - $('.topbar').offsetHeight;
}

function onScroll() {
  const top = $('#scroll').scrollTop;
  $('.topbar').classList.toggle('solid', top > 40);
  $('.lib-sources').classList.toggle('stuck', top > sourcesTop() + 1);
}

function renderAll(opts) {
  renderNav();
  renderHero();
  renderSort();
  renderGrid(opts);
  renderPage();
}

// Re-render only what one game affects, without replaying grid animations.
function refreshGame(g) {
  state.games.set(g.id, g);
  renderNav();
  if (g.id === state.selectedId) renderHero();
  const card = document.querySelector(`.card[data-id="${g.id}"]`);
  const shouldShow = visibleGames().some((x) => x.id === g.id);
  if (card && shouldShow) {
    const tmp = document.createElement('div');
    tmp.innerHTML = cardHtml(g, 0);
    const fresh = tmp.firstElementChild;
    fresh.style.animation = 'none';
    card.replaceWith(fresh);
    const img = fresh.querySelector('img');
    if (img) img.addEventListener('load', () => { glowCache.delete(g.id); const rgb = computeGlow(img, g.id); if (rgb) fresh.style.setProperty('--glow', rgb); }, { once: true });
  } else if (!!card !== shouldShow) {
    renderGrid({ animate: false });
  }
}

// ---------- actions ----------

function select(id, { scroll = true } = {}) {
  state.selectedId = id;
  document.querySelectorAll('.card.selected').forEach((c) => c.classList.remove('selected'));
  const card = document.querySelector(`.card[data-id="${id}"]`);
  if (card) card.classList.add('selected');
  renderHero();
  if (scroll) $('#scroll').scrollTo({ top: 0, behavior: 'smooth' });
}

async function launch(id) {
  const g = state.games.get(id);
  if (!g) return;
  if (g.running) return toast({ text: tr('{game} est déjà lancé', { game: title(g) }), game: g });
  const res = await api.launch(id);
  if (!res.ok) return toast({ type: 'error', title: tr('Lancement impossible'), text: res.error });
  if (res.already) return toast({ text: tr(res.launching ? '{game} est en train de se lancer…' : '{game} est déjà lancé', { game: title(g) }), game: g });
  toast({ title: tr('Lancement…'), text: title(g), game: g });
}

async function toggleFav(id) {
  const g = state.games.get(id);
  refreshGame(await api.updateGame(id, { favorite: !g.favorite }));
}

async function toggleHidden(id) {
  const g = state.games.get(id);
  const updated = await api.updateGame(id, { hidden: !g.hidden });
  state.games.set(id, updated);
  if (updated.hidden && state.selectedId === id) state.selectedId = null;
  toast({ text: tr(updated.hidden ? '{game} est masqué' : '{game} est de nouveau visible', { game: title(g) }) });
  renderAll({ animate: false });
}

function setView(view) {
  const fromPage = !!state.page;
  state.view = view;
  state.page = null;
  renderNav();
  renderSort();
  renderGrid();
  renderPage();
  if (fromPage) { lastAmbient = null; renderHero(); }
}

function openPage(page) {
  state.page = page;
  renderNav();
  renderPage();
  $('#scroll').scrollTo({ top: 0 });
}

// From a page, jump back to the library with this game in the hero.
function showGame(id) {
  if (!state.games.has(id)) return;
  if (state.games.get(id).hidden) state.view = 'hidden';
  else if (state.view === 'hidden') state.view = 'all';
  setView(state.view);
  select(id);
}

// ---------- context menu ----------

function openMenu(id, x, y) {
  const g = state.games.get(id);
  const menu = $('#menu');
  menu.innerHTML = `
    <div class="menu-head">${esc(title(g))}</div>
    <button data-m="play">${icon('play')}${tr('Jouer')}</button>
    ${g.running ? `<button data-m="stop" class="danger">${icon('stop')}${tr('Forcer l’arrêt')}</button>` : ''}
    ${g.launching ? `<button data-m="stop">${icon('x')}${tr('Annuler le lancement')}</button>` : ''}
    <button data-m="fav">${icon(g.favorite ? 'heartFill' : 'heart')}${tr(g.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris')}</button>
    <hr>
    <div class="menu-label">${tr('Statut')}</div>
    <div class="menu-status">${STATUSES.map((s) => `<button data-status="${s.id}" class="status-${s.id} ${g.status === s.id ? 'on' : ''}">${tr(s.label)}</button>`).join('')}</div>
    <button data-m="collections">${icon('folder')}${tr('Collections…')}</button>
    <button data-m="notes">${icon('note')}${tr('Notes et objectif…')}</button>
    <hr>
    <button data-m="edit">${icon('edit')}${tr('Modifier…')}</button>
    <button data-m="folder">${icon('folder')}${tr('Ouvrir le dossier')}</button>
    <button data-m="art">${icon('refresh')}${tr('Re-télécharger les images')}</button>
    <hr>
    <button data-m="hide">${icon(g.hidden ? 'eye' : 'eyeOff')}${tr(g.hidden ? 'Afficher dans la bibliothèque' : 'Masquer')}</button>`;
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  menu.onclick = async (e) => {
    const st = e.target.closest('[data-status]');
    if (st) {
      closeMenu();
      const status = g.status === st.dataset.status ? null : st.dataset.status;
      return refreshGame(await api.updateGame(id, { status }));
    }
    const b = e.target.closest('[data-m]');
    if (!b) return;
    closeMenu();
    ({
      play: () => launch(id),
      collections: () => openCollections(id),
      notes: () => openNotes(id),
      stop: () => api.stop(id),
      fav: () => toggleFav(id),
      edit: () => openEdit(id),
      folder: () => api.openFolder(id),
      art: () => { api.refetchArt(id); toast({ text: tr('Recherche des images pour {game}…', { game: title(g) }) }); },
      hide: () => toggleHidden(id),
    })[b.dataset.m]();
  };
}

function closeMenu() {
  $('#menu').hidden = true;
}

// ---------- modals ----------

function openModal(html, onMount) {
  const modal = $('#modal');
  $('#modalBody').innerHTML = html;
  modal.hidden = false;
  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest('[data-close]')) closeModal();
  };
  onMount && onMount($('#modalBody'));
}

function closeModal() {
  $('#modal').hidden = true;
  $('#modalBody').innerHTML = '';
}

function openEdit(id) {
  const g = state.games.get(id);
  const candidates = [...new Set([g.exe, ...(g.candidates || [])])];
  openModal(
    `<div class="modal-head"><h3>${tr('Modifier le jeu')}</h3><button class="close-x" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="art-edit">
        <div class="art-thumb" id="eThumb">${g.cover ? `<img src="${media(g.cover)}">` : `<div class="placeholder" style="--h:${hue(title(g))}">${esc(title(g))}</div>`}</div>
        <div class="art-side">
          <div class="field" style="margin:0"><label>${tr('Nom affiché')}</label><input class="input" id="eName" value="${esc(title(g))}"></div>
          <div class="row">
            <button class="btn small" id="eCover">${icon('image')}${tr('Cover locale…')}</button>
            <button class="btn small" id="eHero">${icon('image')}${tr('Fond local…')}</button>
          </div>
          <div class="field" style="margin:4px 0 0"><label>${tr('Chercher les images sur Steam')}</label>
            <div class="row"><input class="input" id="eSteamQ" value="${esc(title(g))}" placeholder="${tr('Nom du jeu sur Steam')}"><button class="btn" id="eSteamGo">${icon('search')}${tr('Chercher')}</button></div>
          </div>
          <div class="steam-results" id="eSteam"></div>
        </div>
      </div>
      <div class="field" style="margin-top:20px"><label>${tr('Exécutable')}</label>
        <div class="row">
          <select class="select" id="eExe">${candidates.map((c) => `<option value="${esc(c)}" ${c === g.exe ? 'selected' : ''}>${esc(c.replace(g.folder, '…'))}</option>`).join('')}</select>
          <button class="btn" id="eBrowse">${icon('folder')}${tr('Parcourir…')}</button>
        </div>
      </div>
      <div class="field"><label>${tr('Arguments de lancement')}</label><input class="input" id="eArgs" value="${esc(g.args || '')}" placeholder="${tr('ex : -windowed -skipintro')}"></div>
    </div>
    <div class="modal-foot"><button class="btn ghost" data-close>${tr('Annuler')}</button><button class="btn primary" id="eSave">${icon('check')}${tr('Enregistrer')}</button></div>`,
    (root) => {
      const steamGo = async () => {
        const box = root.querySelector('#eSteam');
        box.innerHTML = `<div class="row" style="color:var(--muted);font-size:12.5px"><span class="spinner"></span>${tr('Recherche…')}</div>`;
        const results = await api.steamSearch(root.querySelector('#eSteamQ').value);
        box.innerHTML = results.length
          ? results.map((r) => `<button class="steam-result" data-appid="${r.appid}" data-name="${esc(r.name)}"><img src="${esc(r.image)}" alt=""><span>${esc(r.name)}</span></button>`).join('')
          : `<div style="color:var(--muted);font-size:12.5px">${tr('Aucun résultat.')}</div>`;
      };
      root.querySelector('#eSteamGo').onclick = steamGo;
      root.querySelector('#eSteamQ').onkeydown = (e) => e.key === 'Enter' && steamGo();
      root.querySelector('#eSteam').onclick = (e) => {
        const b = e.target.closest('.steam-result');
        if (!b) return;
        api.refetchArt(id, { appid: Number(b.dataset.appid), steamName: b.dataset.name });
        toast({ text: tr('Images de « {name} » en cours de téléchargement…', { name: b.dataset.name }) });
        closeModal();
      };
      root.querySelector('#eCover').onclick = async () => {
        const u = await api.pickImage(id, 'cover');
        if (u) { refreshGame(u); root.querySelector('#eThumb').innerHTML = `<img src="${media(u.cover)}">`; }
      };
      root.querySelector('#eHero').onclick = async () => {
        const u = await api.pickImage(id, 'hero');
        if (u) { refreshGame(u); toast({ text: tr('Image de fond mise à jour') }); }
      };
      root.querySelector('#eBrowse').onclick = async () => {
        const p = await api.pickExe(id);
        if (!p) return;
        const sel = root.querySelector('#eExe');
        sel.insertAdjacentHTML('afterbegin', `<option value="${esc(p)}">${esc(p)}</option>`);
        sel.value = p;
      };
      root.querySelector('#eSave').onclick = async () => {
        const name = root.querySelector('#eName').value.trim();
        const patch = { exe: root.querySelector('#eExe').value, args: root.querySelector('#eArgs').value.trim() };
        if (name && name !== title(g)) patch.name = name;
        refreshGame(await api.updateGame(id, patch));
        closeModal();
        toast({ text: tr('Modifications enregistrées') });
      };
    }
  );
}

function openCollections(id) {
  const g = state.games.get(id);
  const rows = () => {
    const mine = state.games.get(id).collections || [];
    const cols = allCollections();
    return cols.length
      ? cols.map((c) => `<button class="col-row ${mine.includes(c) ? 'on' : ''}" data-col="${esc(c)}"><i class="check">${icon('check')}</i><span>${esc(c)}</span></button>`).join('')
      : `<div class="hint" style="padding:4px 2px">${tr('Aucune collection pour l’instant. Crée la première ci-dessous.')}</div>`;
  };
  openModal(
    `<div class="modal-head"><h3>${tr('Collections')} · ${esc(title(g))}</h3><button class="close-x" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="col-list" id="cList">${rows()}</div>
      <div class="field" style="margin:16px 0 0"><label>${tr('Nouvelle collection')}</label>
        <div class="row"><input class="input" id="cNew" placeholder="${tr('ex : Coop, À finir, Soirée entre potes')}" maxlength="40"><button class="btn" id="cAdd">${icon('plus')}${tr('Créer')}</button></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn primary" data-close>${tr('Terminé|bouton')}</button></div>`,
    (root) => {
      const set = async (cols) => {
        refreshGame(await api.updateGame(id, { collections: cols }));
        root.querySelector('#cList').innerHTML = rows();
      };
      root.querySelector('#cList').onclick = (e) => {
        const b = e.target.closest('[data-col]');
        if (!b) return;
        const mine = state.games.get(id).collections || [];
        const c = b.dataset.col;
        set(mine.includes(c) ? mine.filter((x) => x !== c) : [...mine, c]);
      };
      const add = () => {
        const input = root.querySelector('#cNew');
        const name = input.value.trim();
        if (!name) return;
        const mine = state.games.get(id).collections || [];
        if (!mine.includes(name)) set([...mine, name]);
        input.value = '';
      };
      root.querySelector('#cAdd').onclick = add;
      root.querySelector('#cNew').onkeydown = (e) => e.key === 'Enter' && add();
      root.querySelector('#cNew').focus();
    }
  );
}

// Rename or delete a collection everywhere it is used.
async function editCollection(name, newName) {
  const games = [...state.games.values()].filter((g) => (g.collections || []).includes(name));
  for (const g of games) {
    const cols = g.collections.filter((c) => c !== name);
    if (newName && !cols.includes(newName)) cols.push(newName);
    state.games.set(g.id, await api.updateGame(g.id, { collections: cols }));
  }
  if (state.view === 'col:' + name) state.view = newName ? 'col:' + newName : 'all';
  renderAll({ animate: false });
}

function openCollectionMenu(name, x, y) {
  const menu = $('#menu');
  menu.innerHTML = `<div class="menu-head">${esc(name)}</div>
    <button data-c="rename">${icon('edit')}${tr('Renommer…')}</button>
    <button data-c="delete" class="danger">${icon('trash')}${tr('Supprimer la collection')}</button>`;
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  menu.onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    closeMenu();
    if (b.dataset.c === 'delete') {
      editCollection(name, null);
      return toast({ text: tr('Collection « {name} » supprimée (les jeux restent dans ta bibliothèque)', { name }) });
    }
    openModal(
      `<div class="modal-head"><h3>${tr('Renommer la collection')}</h3><button class="close-x" data-close>${icon('x')}</button></div>
      <div class="modal-body"><input class="input" id="rName" value="${esc(name)}" maxlength="40"></div>
      <div class="modal-foot"><button class="btn ghost" data-close>${tr('Annuler')}</button><button class="btn primary" id="rSave">${icon('check')}${tr('Renommer')}</button></div>`,
      (root) => {
        const save = () => {
          const v = root.querySelector('#rName').value.trim();
          closeModal();
          if (v && v !== name) editCollection(name, v);
        };
        root.querySelector('#rSave').onclick = save;
        root.querySelector('#rName').onkeydown = (e) => e.key === 'Enter' && save();
        root.querySelector('#rName').select();
      }
    );
  };
}

function openSettings() {
  const s = state.settings;
  const rootsHtml = () =>
    (s.roots.length ? s.roots : [])
      .map((r, i) => `<div class="list-row">${icon('folder')}<span>${esc(r)}</span><button data-rm="${i}" title="${tr('Retirer')}">${icon('trash')}</button></div>`)
      .join('') || `<div class="list-row"><span style="color:var(--muted)">${tr('Aucun dossier')}</span></div>`;

  openModal(
    `<div class="modal-head"><h3>${tr('Paramètres')}</h3><button class="close-x" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label>${tr('Langue (Language)')}</label>
        <div class="segmented lang-seg" id="sLang">${[['', tr('Automatique')], ['fr', 'Français'], ['en', 'English']]
          .map(([id, l]) => `<button data-lang="${id}" class="${(s.language || '') === id ? 'active' : ''}">${l}</button>`)
          .join('')}</div>
        <div class="hint">${tr('Automatique suit la langue de Windows.')}</div>
      </div>
      <div class="field"><label>${tr('Dossiers de jeux')}</label>
        <div class="list-box" id="sRoots">${rootsHtml()}</div>
        <div class="row" style="margin-top:8px"><button class="btn small" id="sAddRoot">${icon('plus')}${tr('Ajouter un dossier')}</button><button class="btn small" id="sRescan">${icon('refresh')}${tr('Rescanner')}</button></div>
        <div class="hint">${tr('Chaque sous-dossier est considéré comme un jeu. L’exécutable principal est détecté automatiquement.')}</div>
      </div>
      <div class="field"><label>${tr('Launchers')}</label>
        <div class="toggle-grid">${(state.stores || [])
          .map((st) => {
            const n = [...state.games.values()].filter((g) => g.source === st.id).length;
            return `<label class="toggle"><div><b>${brandIcon(st.id)}${esc(st.label)}</b><small>${n ? trn(n, '{n} jeu importé', '{n} jeux importés') : tr('Aucun jeu détecté')}</small></div>
              <span class="switch"><input type="checkbox" data-store="${st.setting}" ${s[st.setting] !== false ? 'checked' : ''}><i></i></span></label>`;
          })
          .join('')}</div>
        <div class="hint">${tr('Les jeux installés avec ces launchers sont ajoutés automatiquement et se lancent via leur launcher.')}</div>
      </div>
      <div class="field"><label>${tr('Dossiers ignorés')}</label>
        <input class="input" id="sExcluded" value="${esc(s.excluded.join(', '))}" placeholder="${tr('Séparés par des virgules')}">
      </div>
      <div class="field"><label>${tr('Couleur d’accent')}</label>
        <div class="swatches">${ACCENTS.map((p) => `<button class="swatch ${s.accent === p[0] ? 'active' : ''}" data-accent="${p[0]}" style="background:linear-gradient(135deg,${p[0]},${p[1]})"></button>`).join('')}</div>
      </div>
      <div class="field">
        <label class="toggle"><div><b>${tr('Réduire le launcher au lancement d’un jeu')}</b><small>${tr('Il réapparaît automatiquement quand tu quittes le jeu.')}</small></div>
          <span class="switch"><input type="checkbox" id="sMin" ${s.minimizeOnLaunch ? 'checked' : ''}><i></i></span></label>
      </div>
      <div class="field"><label>${tr('Images')}</label>
        <button class="btn small" id="sRefetch">${icon('steam')}${tr('Re-télécharger toutes les covers')}</button>
        <div class="hint">${tr('Les covers, fonds et logos viennent de Steam et du launcher Epic (Wikipédia en secours). Tes images personnalisées sont remplacées.')}</div>
      </div>
      <div class="field"><label>${tr('Sauvegarde et transfert')}</label>
        <div class="row"><button class="btn small" id="sExport">${icon('upload')}${tr('Exporter mes données')}</button><button class="btn small" id="sImport">${icon('download')}${tr('Importer une sauvegarde')}</button></div>
        <div class="hint">${tr('Un seul fichier .shallow avec tes paramètres, favoris, statuts, notes, collections, objectifs, temps de jeu, historique et images perso. Pour changer de PC : exporte ici, puis importe sur l’autre. Les jeux pas encore installés récupèrent leurs données dès qu’ils apparaissent.')}</div>
      </div>
    </div>
    <div class="modal-foot"><span class="app-version">Shallow ${esc(state.version || '')}</span><button class="btn primary" data-close>${tr('Terminé|bouton')}</button></div>`,
    (root) => {
      const save = async (patch) => {
        state.settings = await api.updateSettings(patch);
        Object.assign(s, state.settings);
      };
      root.querySelector('#sRoots').onclick = async (e) => {
        const b = e.target.closest('[data-rm]');
        if (!b) return;
        await save({ roots: s.roots.filter((_, i) => i !== Number(b.dataset.rm)) });
        root.querySelector('#sRoots').innerHTML = rootsHtml();
      };
      root.querySelector('#sAddRoot').onclick = async () => {
        const p = await api.pickRoot();
        if (!p || s.roots.includes(p)) return;
        await save({ roots: [...s.roots, p] });
        root.querySelector('#sRoots').innerHTML = rootsHtml();
      };
      root.querySelector('#sExcluded').onchange = (e) => save({ excluded: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) });
      root.querySelector('#sRescan').onclick = async () => {
        await save({ excluded: root.querySelector('#sExcluded').value.split(',').map((x) => x.trim()).filter(Boolean) });
        setGames(await api.rescan());
        toast({ text: trn(state.games.size, '{n} jeu trouvé', '{n} jeux trouvés') });
      };
      root.querySelector('#sMin').onchange = (e) => save({ minimizeOnLaunch: e.target.checked });
      const storeToggle = (key) => async (e) => {
        await save({ [key]: e.target.checked });
        setGames(await api.rescan());
        toast({ text: trn(state.games.size, '{n} jeu dans la bibliothèque', '{n} jeux dans la bibliothèque') });
      };
      root.querySelectorAll('[data-store]').forEach((input) => (input.onchange = storeToggle(input.dataset.store)));
      root.querySelector('#sLang').onclick = async (e) => {
        const b = e.target.closest('[data-lang]');
        if (!b || b.dataset.lang === (s.language || '')) return;
        await save({ language: b.dataset.lang || null });
        applyLanguage();
        renderAll({ animate: false });
        openSettings(); // same window, in the new language
      };
      root.querySelectorAll('[data-accent]').forEach((b) =>
        (b.onclick = async () => {
          await save({ accent: b.dataset.accent });
          applyAccent(b.dataset.accent);
          root.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('active', x === b));
        })
      );
      root.querySelector('#sExport').onclick = async () => {
        const res = await api.exportData();
        if (res) 
          toast({
            title: tr('Données exportées'),
            text: tr('{games} et {sessions} dans {file}', { games: trn(res.games, '{n} jeu', '{n} jeux'), sessions: trn(res.sessions, '{n} session', '{n} sessions'), file: res.file.split(/[\\/]/).pop() }),
          });
      };
      root.querySelector('#sImport').onclick = async () => {
        const res = await api.importData();
        if (!res) return;
        if (res.error) return toast({ type: 'error', title: tr('Import impossible'), text: res.error });
        state.settings = res.settings;
        state.sessions = res.sessions || [];
        applyLanguage();
        applyAccent(state.settings.accent);
        $('#cardSize').value = state.settings.cardSize;
        document.documentElement.style.setProperty('--card', state.settings.cardSize + 'px');
        closeModal();
        setGames(res.games);
        toast({
          title: tr('Sauvegarde importée'),
          text: trn(res.found, '{n} jeu retrouvé', '{n} jeux retrouvés') + (res.pending ? `, ${tr('{n} en attente d’installation', { n: res.pending })}` : ''),
        });
      };
      root.querySelector('#sRefetch').onclick = () => {
        api.refetchAll();
        toast({ text: tr('Téléchargement des images en cours…') });
      };
    }
  );
}

// ---------- toasts ----------

function toast({ type = 'info', title: t, text, game, action }) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const visual = game && game.cover ? `<img src="${media(game.cover)}" alt="">` : `<div class="t-ic">${icon(type === 'error' ? 'x' : 'sparkle')}</div>`;
  el.innerHTML = `${visual}<div>${t ? `<b>${esc(t)}</b>` : ''}<small>${esc(text)}</small></div>${action ? `<button class="toast-action">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('.toast-action').onclick = () => { action.run(); el.remove(); };
  $('#toasts').appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 300);
  }, type === 'error' ? 6000 : action ? 9000 : 3200);
}

// ---------- events ----------

function setGames(list) {
  state.games = new Map(list.map((g) => [g.id, g]));
  if (state.selectedId && !state.games.has(state.selectedId)) state.selectedId = null;
  renderAll();
}

function bindEvents() {
  $('#nav').onclick = $('#navCollections').onclick = (e) => {
    const b = e.target.closest('[data-view]');
    if (b) setView(b.dataset.view);
  };
  $('#navCollections').oncontextmenu = (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    e.preventDefault();
    openCollectionMenu(b.dataset.view.slice(4), e.clientX, e.clientY);
  };
  $('#statusFilter').onchange = (e) => {
    state.status = e.target.value;
    renderSort();
    renderGrid();
  };
  $('#sourceSeg').onclick = (e) => {
    const b = e.target.closest('[data-source]');
    if (!b || b.dataset.source === state.source) return;
    state.source = b.dataset.source;
    renderSort();
    renderGrid();
    // Changed from further down the list: show the new one from its first game.
    if ($('#scroll').scrollTop > sourcesTop()) $('#scroll').scrollTo({ top: sourcesTop() + 2, behavior: 'instant' });
  };
  document.querySelector('.sidebar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (b) openPage(b.dataset.page);
  });
  $('#page').onclick = (e) => {
    if (recapClick(e) || journalClick(e)) return;
    const b = e.target.closest('[data-id]');
    if (b && !e.target.closest('[data-act]')) showGame(b.dataset.id);
  };
  $('#favList').onclick = (e) => {
    const b = e.target.closest('[data-id]');
    if (b) state.page ? showGame(b.dataset.id) : select(b.dataset.id);
  };
  $('#favList').ondblclick = (e) => {
    const b = e.target.closest('[data-id]');
    if (b) launch(b.dataset.id);
  };

  $('#sortSeg').onclick = async (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    state.settings = await api.updateSettings({ sort: b.dataset.sort });
    renderSort();
    renderGrid();
  };

  const size = $('#cardSize');
  size.oninput = () => document.documentElement.style.setProperty('--card', size.value + 'px');
  size.onchange = () => api.updateSettings({ cardSize: Number(size.value) });

  const search = $('#search');
  search.oninput = () => {
    state.query = search.value;
    if (state.page) return setView(state.view);
    renderGrid({ animate: false });
  };

  const grid = $('#grid');
  grid.onclick = (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'play') return launch(card.dataset.id);
    if (act && act.dataset.act === 'fav') return toggleFav(card.dataset.id);
    select(card.dataset.id);
  };
  grid.ondblclick = (e) => {
    const card = e.target.closest('.card');
    if (card && !e.target.closest('[data-act]')) launch(card.dataset.id);
  };
  grid.oncontextmenu = (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.preventDefault();
    openMenu(card.dataset.id, e.clientX, e.clientY);
  };

  $('#hero').onclick = (e) => {
    const b = e.target.closest('[data-act]');
    const id = state.selectedId;
    if (!b || !id) return;
    if (b.dataset.act === 'play') launch(id);
    if (b.dataset.act === 'fav') toggleFav(id);
    if (b.dataset.act === 'folder') api.openFolder(id);
    if (b.dataset.act === 'notes') openNotes(id);
    if (b.dataset.act === 'more') {
      const r = b.getBoundingClientRect();
      openMenu(id, r.left, r.bottom + 8);
    }
  };

  // An image of the library that fails to display (file gone, corrupt download): show the
  // placeholder right away and ask the main process to fetch the art again.
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (img.tagName !== 'IMG' || !img.src.startsWith('media:')) return;
      const file = decodeURIComponent(new URL(img.src).pathname.slice(1));
      const g = [...state.games.values()].find((x) => [x.cover, x.hero, x.logo].includes(file));
      if (!g) return;
      api.artBroken(g.id);
      if (img.parentElement.matches('.card-art, .bp-card')) img.outerHTML = `<div class="placeholder loading" style="--h:${hue(title(g))}">${icon('gamepad')}${esc(title(g))}</div>`;
    },
    true
  );

  $('#scroll').addEventListener('scroll', onScroll, { passive: true });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#menu') && !e.target.closest('[data-act="more"]')) closeMenu();
  });
  window.addEventListener('blur', closeMenu);

  $('#btnSettings').onclick = openSettings;
  $('#btnAdd').onclick = async () => {
    const g = await api.addManual();
    if (g) {
      state.games.set(g.id, g);
      renderAll({ animate: false });
      select(g.id);
      toast({ text: tr('{game} ajouté à la bibliothèque', { game: title(g) }) });
    }
  };

  $('#winMin').onclick = api.win.minimize;
  $('#winMax').onclick = api.win.maximize;
  $('#winClose').onclick = api.win.close;

  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (e.key === 'Escape') {
      if (!$('#modal').hidden) return closeModal();
      if (!$('#menu').hidden) return closeMenu();
      if (state.query) { search.value = ''; state.query = ''; renderGrid({ animate: false }); }
      search.blur();
      return;
    }
    if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (!typing && e.key === '/')) {
      e.preventDefault();
      search.focus();
      search.select();
      return;
    }
    if (typing || !$('#modal').hidden) {
      if (e.key === 'Enter' && document.activeElement === search) {
        const first = visibleGames()[0];
        if (first) select(first.id);
      }
      return;
    }
    if (!state.page && e.key === 'Enter' && state.selectedId) return launch(state.selectedId);
    if (!state.page && /^Arrow(Left|Right|Up|Down)$/.test(e.key)) {
      e.preventDefault();
      const list = visibleGames();
      if (!list.length) return;
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      let i = list.findIndex((g) => g.id === state.selectedId);
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
      i = i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + step));
      select(list[i].id, { scroll: false });
      document.querySelector(`.card[data-id="${list[i].id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    // Type anywhere to search.
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) search.focus();
  });

  api.onLibraryChanged(setGames);
  api.onGameUpdated((g) => g && refreshGame(g));
  api.onArtProgress(({ pending }) => {
    $('#artProgress').hidden = pending === 0;
    $('#artProgressText').textContent = tr('Téléchargement des covers… {n}', { n: pending });
  });
  api.onSessionEnded(({ id, seconds, session }) => {
    const g = state.games.get(id);
    if (session) {
      state.sessions.push(session);
      renderNav();
      // Don't wipe a journal note being typed.
      if (state.page && !document.activeElement.classList.contains('journal-note')) renderPage();
    }
    if (g)
      toast({
        title: tr('Session terminée'),
        text: `${title(g)} · ${fmtPlaytime(seconds) || tr('moins d’une minute')}`,
        game: g,
        action: session && { label: tr('Ajouter une note'), run: () => noteSession(session.id) },
      });
  });
  api.onToast(toast);
  api.onWindowState((max) => {
    state.maximized = max;
    $('#winMax').title = tr(max ? 'Restaurer' : 'Agrandir');
  });
}

// Language of the settings (or of Windows), applied to the texts written in index.html.
// Everything else is translated when it is rendered.
function applyLanguage() {
  setLang(pickLang(state.settings.language, state.systemLang));
  document.documentElement.lang = lang();
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.dataset.i18n = el.dataset.i18n || el.textContent;
    el.textContent = tr(el.dataset.i18n);
  });
  for (const [attr, key] of [['title', 'i18nTitle'], ['placeholder', 'i18nPlaceholder']]) {
    document.querySelectorAll(`[data-i18n-${attr}]`).forEach((el) => {
      el.dataset[key] = el.dataset[key] || el.getAttribute(attr);
      el.setAttribute(attr, tr(el.dataset[key]));
    });
  }
  if (state.maximized) $('#winMax').title = tr('Restaurer');
}

async function init() {
  hydrateIcons();
  const { games, settings, sessions, version, stores, systemLang } = await api.getLibrary();
  state.systemLang = systemLang;
  state.version = version;
  state.stores = stores || [];
  state.settings = settings;
  state.sessions = sessions || [];
  applyLanguage();
  applyAccent(settings.accent);
  $('#cardSize').value = settings.cardSize;
  document.documentElement.style.setProperty('--card', settings.cardSize + 'px');
  bindEvents();
  bindPalette();
  bindBigPicture();
  setGames(games);
}

// Wait for pages.js / palette.js, loaded after this file.
window.addEventListener('DOMContentLoaded', init);
