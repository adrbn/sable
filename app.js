import * as E from './engine.js';
import { GRID, sift, drawPlate } from './plate.js';
import { skin } from './skin.js';
import { canFilm, film } from './video.js';
import { decode as readInk, named, readable, tune, BEAT } from './read.js';
import { read as readDots } from './dots.js';
import { hunt } from './find.js';
import * as vault from './vault.js';

const $ = (id) => document.getElementById(id);
const STORE = 'sable.v1', KEEP = 40, WINDOW = 20;
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** @type {{id:string, song:{title:string,by:string,q:string}, win:number[], tiles:object[], p:object}} */
let doc = null;
let sound = null; // { an, url } : absent quand on rouvre un motif sans recharger son audio
let past = [], picked = -1, lit = -1, art = null, server = false, saver = null, job = 0;
let full = ''; // '', 'art' (dessin) ou 'sand' (plaque) : ce qui occupe tout l'écran
let step = 'son', fresh = false; // étape affichée ; `fresh` : dessin neuf, à révéler forme après forme

/* ---------- Réglages ---------- */

const pct = (v) => Math.round(v * 100);
const CONTROLS = {
  p1: [
    { key: 'layout', label: 'Disposition', opts: { colonne: 'Colonne', ligne: 'Ligne', cercle: 'Cercle', spirale: 'Spirale', grille: 'Grille' } },
    { key: 'relief', label: 'Relief', min: 0, max: 1, step: 0.05, show: pct },
    { key: 'weld', label: 'Motifs entre eux', opts: { true: 'Soudés', false: 'Séparés' } },
  ],
  p2: [
    { key: 'plaque', label: 'Plaque', opts: { arrangee: 'Arrangée', fidele: 'Fidèle' } },
    { key: 'count', label: 'Nombre', min: 3, max: 48, step: 1, show: String, repick: true },
    { key: 'tilt', label: 'Graves ↔ voix', min: -1.2, max: 1.2, step: 0.1, show: (v) => (v > 0 ? '+' : '') + Math.round(v * 10) },
    { key: 'detail', label: 'Finesse', min: 0.6, max: 1.6, step: 0.05, show: pct },
    { key: 'symmetry', label: 'Symétrie', opts: { mixte: 'Mixte', centre: 'Étoile', croix: 'Croix', miroir: 'Miroir', diagonale: 'Diagonale', libre: 'Libre' } },
  ],
  p3: [
    { key: 'ink', label: 'Couleur', opts: { noir: 'Noir', stencil: 'Violet stencil', negatif: 'Négatif' } },
    { key: 'weight', label: 'Épaisseur', min: 0.16, max: 0.6, step: 0.01, show: pct },
    { key: 'fine', label: 'Trait minimal', min: 0.3, max: 1.2, step: 0.1, show: (v) => `${v.toFixed(1).replace('.', ',')} mm` },
    { key: 'grain', label: 'Grain', min: 0, max: 1, step: 0.05, show: pct },
    { key: 'gap', label: 'Écart (séparés)', min: 0, max: 0.3, step: 0.02, show: pct },
  ],
  p4: [{ key: 'cm', label: 'Taille', min: 4, max: 80, step: 0.5, show: (v) => `${String(v).replace('.', ',')} cm` }],
};
/** Les six propositions de départ, à des tailles qui restent lisibles sur la peau. */
const IDEAS = [
  { name: 'Cercle', layout: 'cercle', count: 14, cm: 9 }, { name: 'Petit', layout: 'cercle', count: 6, cm: 6 }, { name: 'Ligne', layout: 'ligne', count: 7, cm: 13 },
  { name: 'Colonne', layout: 'colonne', count: 11, cm: 20 }, { name: 'Spirale', layout: 'spirale', count: 16, cm: 14 }, { name: 'Grille', layout: 'grille', count: 9, cm: 11 },
];

for (const [panel, list] of Object.entries(CONTROLS)) {
  $(panel).innerHTML = list.map((c) => (c.opts
    ? `<fieldset class="set"><legend>${c.label}</legend><div class="opts">${Object.entries(c.opts).map(([v, l]) => `<label><input type="radio" name="${c.key}" id="${c.key}-${v}" value="${v}">${l}</label>`).join('')}</div></fieldset>`
    : `<label class="sl" for="${c.key}">${c.label}<input type="range" id="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}"><output id="${c.key}-v"></output></label>`)).join('');
  for (const c of list) {
    if (c.opts) {
      $(panel).querySelectorAll(`[name=${c.key}]`).forEach((r) => r.addEventListener('change', () => {
        change({ p: { ...doc.p, [c.key]: c.key === 'weld' ? r.value === 'true' : r.value } });
      }));
    } else {
      let from = null;
      $(c.key).addEventListener('input', () => {
        from ??= doc;
        const p = { ...doc.p, [c.key]: Number($(c.key).value) };
        doc = c.repick && sound ? { ...doc, p, tiles: choose(doc.win, p), pool: null } : { ...doc, p };
        if (c.repick) select(-1);
        $(c.key + '-v').textContent = c.show(p[c.key]);
        draw();
      });
      $(c.key).addEventListener('change', () => { if (from) remember(from); from = null; save(); plan(); });
    }
  }
}

function syncControls() {
  for (const c of Object.values(CONTROLS).flat()) {
    if (c.opts) { const r = $(`${c.key}-${doc.p[c.key]}`); if (r) r.checked = true; } else { $(c.key).value = doc.p[c.key]; $(c.key + '-v').textContent = c.show(doc.p[c.key]); }
  }
  for (const id of ['hook', 'all', 'again', 'snap', 'toggle', 'fsplay', 'hearall', 'other', 'hear']) $(id).disabled = !sound;
  $('count').disabled = !sound;
  const real = doc.p.plaque === 'fidele'; // la plaque fidèle ne se règle pas : ni finesse, ni symétrie choisies
  $('detail').disabled = $('symmetry-mixte').closest('fieldset').disabled = real;
  $('undo').disabled = !past.length;
  $('scannable').textContent = doc.p.code ? 'Retirer les points' : 'Rendre scannable par tous';
}

/* ---------- État ---------- */

function remember(d) { past = [...past.slice(-49), d]; $('undo').disabled = false; }

function change(patch) {
  if (patch.tiles && !patch.tiles.length) { wave(); return tell('Aucune forme trouvée à cet endroit.', { hide: 4000 }); }
  remember(doc);
  doc = { ...doc, ...(patch.tiles && { pool: null }), ...patch };
  refresh();
}

function refresh() { syncControls(); draw(); wave(); save(); plan(); }

/* ---------- Étapes ---------- */

const STEPS = ['son', 'dessin', 'peau'];
function go(to) {
  step = to;
  bell?.pause();
  select(-1);
  STEPS.forEach((k, i) => {
    const b = $('steps').children[i];
    $('s-' + k).hidden = k !== to;
    b.classList.toggle('past', i < STEPS.indexOf(to));
    if (k === to) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  if (!doc) return;
  if (to === 'son') fitSand();
  if (to === 'peau') paint();
  if (to === 'dessin') { fresh = false; plan(); }
}
for (const b of document.querySelectorAll('[data-go]')) b.onclick = () => { go(b.dataset.go); $('steps').children[STEPS.indexOf(step)].focus(); };

/* ---------- Six propositions ---------- */

let planned = '', planner = 0;
/** Dessine les vignettes l'une après l'autre, seulement quand le son ou l'encre a changé. */
function plan() {
  for (const [i, b] of [...$('plan').children].entries()) b.setAttribute('aria-pressed', IDEAS[i].layout === doc.p.layout && IDEAS[i].count === doc.p.count);
  const { layout, count, cm, ...rest } = doc.p, key = JSON.stringify([doc.id, sound ? 0 : (doc.pool || doc.tiles).map((x) => x.t), doc.win, doc.skip, rest]);
  if (step !== 'dessin' || key === planned) return;
  clearTimeout(planner);
  planned = key;
  const from = doc, next = (i) => {
    if (i >= IDEAS.length || planned !== key) return;
    const { name, ...idea } = IDEAS[i], p = { ...from.p, ...idea }, svg = $('plan').children[i].querySelector('svg');
    const a = E.compose(cast(from, p), { ...p, quick: true });
    svg.setAttribute('viewBox', a.box.map((v) => v * 100).join(' '));
    svg.firstChild.setAttribute('d', E.toPath(a.loops));
    planner = setTimeout(next, 0, i + 1);
  };
  planner = setTimeout(next, 250, 0);
}
/** Les formes d'une proposition. Sans le son, on répartit celles du dessin ouvert (`pool` les garde toutes). */
function cast(d, p) {
  if (sound) return choose(d.win, p, d.skip && { skip: d.skip });
  const all = d.pool || d.tiles, n = Math.min(p.count, all.length);
  return Array.from({ length: n }, (_, i) => all[Math.round((i * (all.length - 1)) / Math.max(1, n - 1))]);
}
$('plan').innerHTML = IDEAS.map((v) => `<button aria-pressed="false"><svg aria-hidden="true"><path/></svg>${v.name}<small>${v.cm} cm</small></button>`).join('');
[...$('plan').children].forEach((b, i) => {
  b.onclick = () => {
    if (b.getAttribute('aria-pressed') === 'true') return;
    const { name, ...idea } = IDEAS[i], p = { ...doc.p, ...idea };
    select(-1);
    change({ p, tiles: cast(doc, p), pool: sound ? null : doc.pool || doc.tiles });
  };
});
$('tune').onclick = () => {
  const on = $('panel').hidden;
  $('panel').hidden = !on;
  document.body.classList.toggle('tuning', on);
  $('tune').setAttribute('aria-expanded', on);
  $('tune').textContent = on ? 'Terminé' : 'Ajuster';
};

const choose = (win, p, more) => E.pick(sound.an, win[0], win[1], p.count, p, more);

function library() {
  try { const l = JSON.parse(localStorage.getItem(STORE)); return Array.isArray(l) ? l.filter((d) => d?.tiles?.length && d.p && d.song) : []; } catch { return []; }
}
let unsaved = null;
function flush() {
  clearTimeout(saver);
  const d = unsaved;
  unsaved = null;
  if (!d) return;
  try { localStorage.setItem(STORE, JSON.stringify([{ ...d, at: Date.now() }, ...library().filter((o) => o.id !== d.id)].slice(0, KEEP))); }
  catch { tell('Plus de place pour enregistrer. Supprime des motifs dans « Mes motifs ».', { hide: 6000 }); }
}
function save() {
  if (unsaved && unsaved.id !== doc.id) flush();
  clearTimeout(saver);
  unsaved = doc.id === 'demo' ? null : doc;
  saver = setTimeout(flush, 400);
}
addEventListener('pagehide', flush);

/* ---------- Dessin ---------- */

let queued = false;
function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; paint(); });
}

function paint() {
  art = E.compose(doc.tiles, doc.p);
  const [x, y, w, h] = art.box.map((v) => v * 100), d = E.toPath(art.loops), svg = $('art');
  const poly = (z) => z.map(([a, b]) => `${(a * 100).toFixed(1)},${(b * 100).toFixed(1)}`).join(' ');
  svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  svg.innerHTML = `<clipPath id="sel"><polygon></polygon></clipPath><defs><path id="ink" d="${d}"/></defs><use href="#ink" fill="${E.INKS[doc.p.ink][0]}"/><use href="#ink" class="hot" clip-path="url(#sel)"/>` +
    art.zones.map((z, i) => `<polygon class="z" data-i="${i}" points="${poly(z)}" tabindex="0" role="button" aria-label="Motif ${i + 1}, à ${clock(doc.tiles[i].t)}"/>`).join('') +
    (fresh ? art.zones.map((z, i) => `<polygon class="veil" points="${poly(z)}" style="animation-delay:${200 + i * 90}ms"/>`).join('') : '');
  if (step === 'dessin') fresh = false;
  $('stage').classList.toggle('neg', doc.p.ink === 'negatif');
  size();
  mark();
  if (step === 'peau') { onSkin.draw(); dims(); }
}

/** Colore le motif choisi, ou celui qu'on entend. */
function mark() {
  const i = picked >= 0 ? picked : lit, src = $('art').querySelector(`.z[data-i="${i}"]`);
  $('art').querySelector('#sel polygon')?.setAttribute('points', src?.getAttribute('points') || '');
}

let big = false;
function size() {
  const svg = $('art'), [, , w, h] = art.box;
  svg.style.width = big ? `${Math.max(w * 150, 200)}px` : '';
  svg.style.height = big ? `${h * 150}px` : '';
  $('zoom').textContent = big ? 'Ajuster' : 'Agrandir';
}
$('zoom').onclick = () => { big = !big; size(); };

function select(i) {
  picked = i;
  $('edit').hidden = i < 0;
  if (art) mark();
  const z = $('art').querySelector(`.z[data-i="${i}"]`)?.getBoundingClientRect(), s = $('stage').getBoundingClientRect();
  $('edit').classList.toggle('up', !!z && (z.top + z.bottom) / 2 > (s.top + s.bottom) / 2);
}
const hit = (e) => { const z = e.target.closest?.('.z'); return z ? Number(z.dataset.i) : -1; };
$('art').addEventListener('click', (e) => select(hit(e) === picked ? -1 : hit(e)));
$('art').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(hit(e)); } });

$('close').onclick = () => select(-1);
$('hear').onclick = () => { const { t } = doc.tiles[picked]; play(Math.max(0, t - 0.15), t + 1); };
$('drop').onclick = () => {
  if (doc.tiles.length < 2) return;
  const tiles = doc.tiles.filter((_, i) => i !== picked);
  select(-1);
  change({ tiles });
};
let tried = { key: '', times: [] };
$('other').onclick = () => {
  const i = picked, a = i ? doc.tiles[i - 1].t : doc.win[0], b = doc.tiles[i + 1]?.t ?? Math.max(doc.win[1], doc.tiles[i].t);
  const key = [doc.id, i, a, b].join();
  if (tried.key !== key) tried = { key, times: [] };
  tried = { key, times: [...tried.times, doc.tiles[i].t] };
  const get = (skip) => E.pick(sound.an, a, b, 1, doc.p, { near: [doc.tiles[i].pk], skip: [a, b, ...skip] })[0];
  let tile = get(tried.times);
  if (!tile) { tried = { key, times: [doc.tiles[i].t] }; tile = get(tried.times); }
  if (!tile) return tell('Pas d\'autre forme entre les deux motifs voisins.', { hide: 3000 });
  change({ tiles: doc.tiles.map((t, j) => (j === i ? tile : t)) });
};
$('undo').onclick = () => {
  const d = past.at(-1);
  if (!d) return;
  past = past.slice(0, -1);
  doc = d;
  select(-1);
  refresh();
};

/* ---------- Passage et onde ---------- */

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function wave() {
  const c = $('wave'), dpr = Math.min(3, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
  if (!W) return;
  c.width = W * dpr; c.height = H * dpr;
  const g = c.getContext('2d'), D = sound?.an.duration || Math.max(doc.win[1], 1), X = (t) => (t / D) * W, [a, b] = doc.win;
  g.scale(dpr, dpr);
  g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#ded9ce'; g.fillRect(X(a), 0, Math.max(3, X(b) - X(a)), H);
  if (sound) {
    const { rms, frames } = sound.an, n = Math.floor(W / 3), bars = Array.from({ length: n }, (_, i) => {
      let m = 0;
      for (let f = Math.floor((i / n) * frames); f <= Math.min(frames - 1, ((i + 1) / n) * frames); f++) m = Math.max(m, rms[f]);
      return m;
    }), max = Math.max(...bars, 1e-6);
    bars.forEach((v, i) => {
      const t = (i / n) * D, h = Math.max(1, (v / max) * (H - 16));
      g.fillStyle = t >= a && t <= b ? '#0b0b0c' : '#a9a497';
      g.fillRect(i * 3, (H - 8 - h) / 2 + 1, 2, h);
    });
  }
  g.fillStyle = '#4a35d6';
  for (const t of doc.tiles) g.fillRect(X(t.t) - 1, H - 6, 2, 6);
  g.fillStyle = '#0b0b0c';
  g.fillRect(X(a), 0, 3, H); g.fillRect(X(b) - 3, 0, 3, H);
  if (sound) { g.fillStyle = '#4a35d6'; g.fillRect(X($('audio').currentTime), 0, 1.5, H); }
  c.setAttribute('aria-valuemax', Math.round(D)); c.setAttribute('aria-valuenow', Math.round(a)); c.setAttribute('aria-valuetext', `de ${clock(a)} à ${clock(b)}`);
  $('by').textContent = [`${clock(a)} à ${clock(b)}`, doc.song.by].filter(Boolean).join(' · ');
}
new ResizeObserver(() => doc && wave()).observe($('wave'));

const clampWin = (a, b) => { const D = sound.an.duration, len = Math.min(D, Math.max(2, b - a)), s = Math.max(0, Math.min(D - len, a)); return [s, s + len]; };
function setWin(win) { select(-1); change({ win, skip: null, tiles: choose(win, doc.p) }); }

let grab = null;
$('wave').addEventListener('pointerdown', (e) => {
  if (!sound) return;
  const r = e.currentTarget.getBoundingClientRect(), k = sound.an.duration / r.width, x = e.clientX - r.left, [a, b] = doc.win;
  const da = Math.abs(x - a / k), db = Math.abs(x - b / k), near = Math.min(18, Math.max(6, (b - a) / k / 3));
  const mode = Math.min(da, db) < near ? (da < db ? 'a' : 'b') : x * k > a && x * k < b ? 'move' : 'jump';
  e.currentTarget.setPointerCapture(e.pointerId);
  const from = doc;
  if (mode === 'jump') doc = { ...doc, win: clampWin(x * k - (b - a) / 2, x * k + (b - a) / 2) };
  grab = { mode: mode === 'jump' ? 'move' : mode, x, k, win: doc.win, from, left: r.left };
  wave();
});
$('wave').addEventListener('pointermove', (e) => {
  if (!grab) return;
  const d = (e.clientX - grab.left - grab.x) * grab.k, [a, b] = grab.win, D = sound.an.duration;
  const win = grab.mode === 'move' ? clampWin(a + d, b + d) : grab.mode === 'a' ? [Math.max(0, Math.min(b - 2, a + d)), b] : [a, Math.min(D, Math.max(a + 2, b + d))];
  doc = { ...doc, win };
  wave();
});
const drop = () => {
  if (!grab) return;
  const { win } = doc, { from } = grab;
  grab = null;
  doc = from;
  if (win[0] !== from.win[0] || win[1] !== from.win[1]) setWin(win); else wave();
};
$('wave').addEventListener('pointerup', drop);
$('wave').addEventListener('pointercancel', drop);
$('wave').addEventListener('keydown', (e) => {
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (d && sound) { e.preventDefault(); setWin(clampWin(doc.win[0] + d, doc.win[1] + d)); }
});

const hookWin = (an) => { const s = E.findHook(an, WINDOW); return [s, Math.min(an.duration, s + WINDOW)]; };
$('hook').onclick = () => setWin(hookWin(sound.an));
$('all').onclick = () => setWin([0, sound.an.duration]);
$('again').onclick = () => { select(-1); fresh = true; const skip = doc.tiles.map((t) => t.t); change({ skip, tiles: choose(doc.win, doc.p, { skip }) }); };
$('snap').onclick = () => {
  const f = E.frameAt(sound.an, $('audio').currentTime), t = Math.round(E.timeOf(f) * 1000) / 1000;
  if (doc.tiles.some((x) => Math.abs(x.t - t) < 0.05)) return tell('Cette forme est déjà dans le motif.', { hide: 2500 });
  const loud = sound.an.rms.reduce((m, v) => Math.max(m, v), 1e-9), pk = E.peaksAt(sound.an, f);
  if (!pk.length) return tell('Pas de son à cet endroit.', { hide: 2500 });
  const tiles = [...doc.tiles, { t, v: Math.min(1, sound.an.rms[f] / loud), pk }].sort((a, b) => a.t - b.t);
  change({ tiles, win: [Math.min(doc.win[0], t), Math.max(doc.win[1], t)] });
  tell('Forme ajoutée au dessin.', { hide: 2000 });
};

/* ---------- Lecture et plaque ---------- */

const audio = $('audio');
let stopAt = 0, looped = true, raf = 0;
function play(from, to, loop = false) {
  audio.currentTime = from; stopAt = to; looped = loop;
  audio.play().catch(() => tell('Le navigateur a bloqué la lecture. Touche encore le bouton.', { hide: 3000 }));
}
$('toggle').onclick = $('hearall').onclick = () => {
  if (!audio.paused) return audio.pause();
  const [a, b] = doc.win, t = audio.currentTime;
  play(t >= a && t < b - 0.2 ? t : a, b, true);
};
audio.addEventListener('play', () => { picto(true); unwind(); raf = requestAnimationFrame(tick); });
audio.addEventListener('pause', () => { picto(false); lit = -1; mark(); });
audio.addEventListener('ended', () => { if (looped) play(doc.win[0], doc.win[1], true); });
function picto(on) {
  for (const el of document.querySelectorAll('.picto')) el.setAttribute('d', on ? 'M7 5h4v14H7zM14 5h4v14h-4z' : 'M8 5v14l11-7z');
  for (const id of ['toggle', 'fsplay', 'hearall']) $(id).setAttribute('aria-label', on ? 'Pause' : 'Écouter le passage');
  wake();
}

let calm = 0;
/** `raf` est une image à venir, ou un minuteur quand les animations sont réduites. */
const unwind = () => { cancelAnimationFrame(raf); clearTimeout(raf); };
const notes = (t) => (sound ? E.peaksAt(sound.an, E.frameAt(sound.an, t)) : (doc.tiles.findLast((x) => x.t <= t) || doc.tiles[0]).pk);
function tick() {
  const t = audio.currentTime;
  if (!audio.paused && sound) {
    calm = 0;
    if (looped ? !grab && (t >= doc.win[1] || t < doc.win[0] - 0.3) : t >= stopAt) { if (looped) audio.currentTime = doc.win[0]; else audio.pause(); }
    let now = -1;
    doc.tiles.forEach((x, i) => { if (x.t <= t + 0.05) now = i; });
    if (now !== lit) { lit = now; mark(); }
    if (!grab) wave();
  } else calm++;
  const pk = step === 'son' ? notes(t) : [];
  if (pk.length) { sift(E.plate(pk, doc.p, GRID), still.matches ? 30 : 2); drawPlate($('sand').getContext('2d'), 0, 0, $('sand').width); }
  if ((!audio.paused && !still.matches) || (calm > 0 && calm < 40)) raf = requestAnimationFrame(tick);
  else if (!audio.paused) raf = setTimeout(tick, 500);
}

/* ---------- Plein écran ---------- */

// L'iPhone n'ouvre pas une page en vrai plein écran : on couvre tout en CSS, et on demande le vrai là où il existe.
let hush = 0, opener = null, back = 'son';
function wake() {
  clearTimeout(hush);
  document.body.classList.remove('quiet');
  if (full && !audio.paused) hush = setTimeout(() => document.body.classList.add('quiet'), 2500);
}
function show(what) {
  if (what && !full) { opener = document.activeElement; back = step; document.documentElement.requestFullscreen?.().catch(() => {}); }
  if (!what && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  full = what;
  go(what === 'art' ? 'dessin' : what === 'sand' ? 'son' : back);
  for (const k of ['art', 'sand']) document.body.classList.toggle('fs-' + k, full === k);
  $('fs').hidden = !full;
  for (const el of document.querySelectorAll('header,#steps,.top,.do')) el.inert = !!full;
  $('fsswap').textContent = full === 'sand' ? 'Voir le dessin' : 'Voir la plaque';
  fitSand();
  if (full && !$('fs').contains(document.activeElement)) $('fsend').focus();
  if (!full) opener?.focus();
  wake();
}
function fitSand() {
  const { clientWidth: w, clientHeight: h } = $('plaque'), css = Math.floor(Math.min(w, h)), c = $('sand');
  if (!css) return;
  const side = Math.min(1400, Math.round(css * Math.min(3, devicePixelRatio || 1)));
  if (c.width !== side) Object.assign(c, { width: side, height: side });
  c.style.width = c.style.height = css + 'px';
  if (doc && audio.paused) { calm = 1; unwind(); raf = requestAnimationFrame(tick); }
}
new ResizeObserver(fitSand).observe($('plaque'));
$('full').onclick = () => show('art');
$('plaque').onclick = () => { if (!full) show('sand'); };
$('fsswap').onclick = () => show(full === 'sand' ? 'art' : 'sand');
$('fsend').onclick = () => show('');
$('fsplay').onclick = $('toggle').onclick;
for (const e of ['pointerdown', 'pointermove', 'keydown']) addEventListener(e, () => full && wake());
addEventListener('keydown', (e) => { if (e.key === 'Escape' && full) show(''); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && full) show(''); });

/* ---------- Charger un son ---------- */

function tell(text, { hide = 0, bar = false } = {}) {
  const box = $('say');
  clearTimeout(tell.t);
  box.hidden = !text;
  box.textContent = text || '';
  if (bar) box.append(document.createElement('i'));
  if (hide) tell.t = setTimeout(() => { box.hidden = true; }, hide);
}

async function decode(buf) {
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const a = await new C(1, 1, E.SR).decodeAudioData(buf), out = new Float32Array(a.length);
  for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / a.numberOfChannels; }
  return out;
}

async function listen(blob, me) {
  let pcm;
  try { pcm = await decode(await blob.arrayBuffer()); }
  catch { throw new Error('Ce fichier n\'a pas de son lisible. Essaie un MP3, M4A ou WAV.'); }
  if (pcm.length < E.SR) throw new Error('Ce son est trop court : il faut au moins une seconde.');
  if (me !== job) return null;
  tell('J\'écoute le morceau…', { bar: true });
  const an = await E.analyse(pcm, (k) => { const b = $('say').querySelector('i'); if (b && me === job) b.style.transform = `scaleX(${k})`; });
  if (me !== job) return null;
  // Avant de toucher au dessin ouvert : un fichier muet ne doit rien lui enlever.
  if (!E.pick(an, ...hookWin(an), 1, E.DEFAULTS).length) throw new Error('Ce son est silencieux : aucune forme à dessiner.');
  if (sound) URL.revokeObjectURL(sound.url);
  audio.pause();
  const url = URL.createObjectURL(blob);
  audio.src = url;
  return { an, url };
}

/** Nouveau motif à partir d'un son, ou simple rechargement du son d'un motif rouvert. */
async function start(blob, song, me, id = '') {
  const s = await listen(blob, me);
  if (!s) return;
  sound = s;
  if (id !== doc?.id || !id) {
    const { name, ...idea } = IDEAS[0], p = doc && doc.id !== 'demo' ? doc.p : { ...E.DEFAULTS, ...idea }, win = hookWin(s.an), tiles = choose(win, p);
    past = [];
    if (frame) endRead();
    doc = { id: song.demo ? 'demo' : crypto.randomUUID(), song, win, tiles, p };
    go(song.demo ? 'son' : 'dessin');
    fresh = true;
  }
  if (doc.id !== 'demo' && blob.size < 40e6) vault.put(doc.id, blob).catch(() => {}); // sans place ou sans droit : le lien ou le fichier serviront
  audio.currentTime = doc.win[0];
  open();
  tell('');
}
/** Rend son audio à un motif enregistré : copie gardée sur l'appareil, sinon le lien d'origine. */
const revive = (d) => guard(async (me) => {
  const blob = await vault.get(d.id).catch(() => null);
  if (me !== job) return;
  if (blob) await start(blob, d.song, me, d.id);
  else if (server && d.song.q) await fromLink(d.song.q, d.id);
  else tell('Motif rouvert sans son. Réimporte le fichier pour changer le passage.', { hide: 5000 });
});

function open() {
  select(-1); lit = -1; calm = 1;
  $('title').textContent = doc.song.title;
  refresh();
  unwind();
  raf = requestAnimationFrame(tick);
}

async function guard(run) {
  const me = ++job;
  $('go').disabled = true;
  try { await run(me); } catch (e) { if (me === job) tell(e.message || 'Quelque chose a échoué.', { hide: 25000 }); }
  if (me === job) $('go').disabled = false;
}

const ask = (path) => fetch('api/' + path, { headers: { 'X-Sable': '1' } });
const ready = ask('ping').then((r) => r.ok && r.json()).then((j) => !!j?.sable).catch(() => false);
async function api(path) {
  let r;
  try { r = await ask(path); } catch { throw new Error('Le serveur ne répond pas. Vérifie que Tailscale est actif.'); }
  if (r.ok) return r;
  throw new Error((await r.json().catch(() => ({}))).error || 'Le serveur a refusé ce lien.');
}

const fromLink = (q, id) => guard(async (me) => {
  tell('Je cherche le morceau…');
  const s = await (await api('resolve?q=' + encodeURIComponent(q))).json();
  if (me !== job) return;
  tell(`Je récupère « ${s.title} »…`);
  const blob = await (await api('audio?id=' + encodeURIComponent(s.id))).blob();
  if (me === job) await start(blob, { title: s.title, by: s.by, q }, me, id);
});

const fromFile = (f) => guard(async (me) => {
  if (f.size > 200e6) throw new Error('Ce fichier est trop lourd : 200 Mo au maximum.');
  tell('J\'ouvre le fichier…');
  await start(f, { title: f.name.replace(/\.[^.]+$/, ''), by: '', q: '' }, me);
});

$('bylink').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  $('q').blur();
  if (q) fromLink(q);
});
$('pickfile').onclick = () => $('file').click();
$('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) fromFile(f); };
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) fromFile(f); });

/* ---------- Onglets, fenêtres ---------- */

const tabs = [...$('tabs').children];
tabs.forEach((t, i) => {
  t.onclick = () => tabs.forEach((o) => { o.setAttribute('aria-selected', o === t); $(o.getAttribute('aria-controls')).classList.toggle('on', o === t); });
  t.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { const n = tabs[(i + d + 3) % 3]; n.focus(); n.click(); } };
});
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if ((e.target === d && d.id !== 'film') || e.target.closest('[data-close]')) d.close(); });

$('mine').onclick = () => {
  flush();
  const all = library();
  $('none').hidden = all.length > 0;
  $('list').replaceChildren(...all.map((d) => {
    const row = document.createElement('div'), b = document.createElement('button'), x = document.createElement('button');
    const text = document.createElement('span'), small = document.createElement('small');
    b.className = 'open'; x.className = 'del'; x.textContent = 'Supprimer';
    text.textContent = d.song.title; small.textContent = `${d.tiles.length} motifs · ${new Date(d.at).toLocaleDateString('fr-FR')}`;
    text.append(small);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 't');
    b.append(svg, text); row.append(b, x);
    setTimeout(() => {
      const a = E.compose(d.tiles, { ...d.p, quick: true }), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.setAttribute('viewBox', a.box.map((v) => v * 100).join(' '));
      path.setAttribute('d', E.toPath(a.loops)); path.setAttribute('fill', '#0b0b0c');
      svg.append(path);
    });
    b.onclick = () => { $('lib').close(); reopen(d); };
    x.onclick = () => {
      try { localStorage.setItem(STORE, JSON.stringify(library().filter((o) => o.id !== d.id))); } catch { return; }
      vault.prune(library().map((o) => o.id)).catch(() => {});
      row.remove();
      $('none').hidden = $('list').children.length > 0;
    };
    return row;
  }));
  $('lib').showModal();
};

function reopen({ at, ...d }) {
  if (d.id === doc?.id) return;
  job++;
  audio.pause();
  if (sound) URL.revokeObjectURL(sound.url);
  sound = null; past = [];
  if (frame) endRead();
  doc = { ...d, p: { ...E.DEFAULTS, ...d.p } };
  go('dessin');
  fresh = true;
  open();
  $('go').disabled = false;
  revive(d);
}

/* ---------- Export ---------- */

const SPACED = 3.8; // écart entre deux points du collier, en mm : en dessous, ils se toucheraient avec le temps
const ROUND_ARM = 92; // largeur, en mm, au-delà de laquelle une photo de bras perd les bords du dessin

function dims() {
  const s = E.realSize(art.box, doc.p.cm), f = (v) => (v / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const n = E.sheets(s.w, s.h).count, lines = art.least / (E.AIR * doc.p.fine), need = E.busy(doc.tiles, doc.p), dots = SPACED / (art.gap || SPACED), better = Math.ceil(doc.p.cm * Math.max(need / lines, dots));
  $('dims').textContent = `Le dessin fera ${f(s.w)} × ${f(s.h)} cm, avec des traits d'au moins ${doc.p.fine.toFixed(1).replace('.', ',')} mm. PDF : la fiche et ${n} feuille${n > 1 ? 's' : ''} A4.`;
  const small = lines < need || dots > 1, wide = doc.p.code && Math.min(s.w, s.h) > ROUND_ARM;
  $('tight').hidden = $('snug').hidden = !small && !wide;
  $('tight').textContent = $('snug').textContent = !small ? 'Plus de 9 cm de large : sur un bras, les points des bords partent sur les côtés et le scan peut rater. Sur le dos ou le torse, ça passe.' : `Trop petit : ${lines < need ? `certains motifs font ${Math.round(art.least)} mm et perdent leur détail` : 'les points se toucheraient'}. ${better <= 80 ? `Vise ${better} cm, ou choisis moins de motifs.` : 'Choisis moins de motifs.'}`;
}
for (const b of document.querySelectorAll('[data-export]')) b.onclick = () => { paint(); $('real').value = doc.p.cm; dims(); $('exp').showModal(); };
$('real').oninput = () => {
  const v = Number($('real').value);
  if (v >= 4 && v <= 80) { doc = { ...doc, p: { ...doc.p, cm: v } }; syncControls(); paint(); dims(); save(); }
};

function png(art, clear) {
  const { k, w, h } = E.realSize(art.box, doc.p.cm), m = 5, [ink, paper] = E.INKS[doc.p.ink];
  // 300 points par pouce, sans dépasser la taille de canevas acceptée par l'iPhone.
  const dpmm = Math.min(300 / 25.4, Math.sqrt(16e6 / ((w + 2 * m) * (h + 2 * m))), 8000 / (Math.max(w, h) + 2 * m));
  const c = Object.assign(document.createElement('canvas'), { width: Math.floor((w + 2 * m) * dpmm), height: Math.floor((h + 2 * m) * dpmm) }), g = c.getContext('2d');
  if (!clear) { g.fillStyle = paper; g.fillRect(0, 0, c.width, c.height); }
  g.fillStyle = ink;
  g.fill(new Path2D(E.toPath(art.loops, k * dpmm, -art.box[0] + m / k, -art.box[1] + m / k)));
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Image trop grande pour cet appareil. Réduis la longueur.'))), 'image/png'));
}

const KINDS = { png: 'image/png', svg: 'image/svg+xml', pdf: 'application/pdf' };
async function deliver(kind) {
  const clear = $('clear').checked, flip = $('flip').checked, out = flip ? E.mirror(art) : art;
  const note = { count: doc.tiles.length, passage: doc.win.map(clock).join(' à '), flip };
  await hand(kind === 'png' ? await png(out, clear) : new Blob([kind === 'svg' ? E.toSVG(out, doc.p, 5, !clear) : E.toPDF(out, doc.p, note)], { type: KINDS[kind] }), kind);
}
/** Remet un fichier : partage sur téléphone, téléchargement ailleurs. */
async function hand(blob, ext, tag = '') {
  const name = `sable-${doc.song.title.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'motif'}${tag}.${ext}`;
  if (window.claude?.use) {
    const dl = await window.claude.use('downloads');
    if (!dl) throw new Error('L\'export est bloqué dans cette vue de Claude. Ouvre l\'artefact en plein écran sur claude.ai.');
    await dl.save({ filename: name, data: blob });
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
for (const b of document.querySelectorAll('[data-as]')) {
  b.onclick = async () => {
    b.disabled = true;
    try { await deliver(b.dataset.as); } catch (e) { $('exp').close(); tell(e.message || 'L\'export a échoué.', { hide: 7000 }); }
    b.disabled = false;
  };
}

/* ---------- Vidéo ---------- */

let reel = null, shot = '';
async function record() {
  const box = $('film'), bar = box.querySelector('i');
  audio.pause();
  if (full) show('');
  $('exp').close();
  $('shot').hidden = $('keepfilm').hidden = true;
  $('reel').hidden = bar.hidden = false;
  $('unfilm').textContent = 'Annuler';
  box.showModal();
  try {
    await document.fonts.ready;
    reel = film($('reel'), { tiles: doc.tiles, p: doc.p, win: doc.win, peaksAt: notes }, (k, left) => {
      bar.style.transform = `scaleX(${k})`;
      const s = `Garde cette page ouverte : encore ${Math.ceil(left)} s`;
      if ($('left').textContent !== s) $('left').textContent = s;
    });
    const blob = await reel.done;
    if (!blob) return;
    shot = URL.createObjectURL(blob);
    $('shot').src = shot;
    $('shot').play().catch(() => {});
    $('shot').hidden = $('keepfilm').hidden = false;
    $('reel').hidden = bar.hidden = true;
    $('left').textContent = 'Sans musique : ajoute la chanson depuis Instagram ou TikTok.';
    $('unfilm').textContent = 'Fermer';
    $('keepfilm').onclick = () => hand(blob, blob.type.includes('mp4') ? 'mp4' : 'webm').catch((e) => { $('left').textContent = e.message; });
  } catch (e) { box.close(); tell(e.message || 'La vidéo a échoué.', { hide: 7000 }); }
}
$('film').addEventListener('close', () => { reel?.stop(); reel = null; $('shot').removeAttribute('src'); if (shot) URL.revokeObjectURL(shot); shot = ''; });
$('unfilm').onclick = () => $('film').close();
document.addEventListener('visibilitychange', () => { if (document.hidden && reel && !shot) { $('film').close(); tell('La vidéo s\'est arrêtée quand tu as quitté la page. Relance-la.', { hide: 8000 }); } });
$('tofilm').onclick = $('fsfilm').onclick = record;
$('tofilm').hidden = $('fsfilm').hidden = !canFilm();

/* ---------- Peau ---------- */

const onSkin = skin($('skin'), {
  read: () => frame || ({ path: E.toPath(art.loops), box: art.box, k: E.realSize(art.box, doc.p.cm).k, ink: E.INKS[doc.p.ink][0], cm: doc.p.cm }),
  size: (cm) => (frame ? aim({ cm }) : change({ p: { ...doc.p, cm: Math.round(cm * 2) / 2 } })),
  changed: () => { if (frame) sized(onSkin.size()); const cm = Math.round(onSkin.size() * 2) / 2, a = onSkin.angle(); $('cm').value = cm; $('cm-v').textContent = CONTROLS.p4[0].show(cm); $('turn').value = a; $('turn-v').textContent = `${a}°`; },
});
$('turn').oninput = () => { onSkin.turn(Number($('turn').value)); $('turn-v').textContent = `${$('turn').value}°`; };
function skinUI() {
  const m = onSkin.measuring, has = onSkin.photo;
  $('measure').hidden = !m; $('place').hidden = m; $('shots').hidden = $('prepare').hidden = m; $('hint').hidden = has;
  $('regauge').hidden = $('keepshot').hidden = !has;
  $('pickphoto').textContent = has ? 'Changer' : 'Prendre ma photo';
}
$('pickphoto').onclick = () => $('photofile').click();
$('photofile').onchange = async () => {
  const f = $('photofile').files[0];
  $('photofile').value = '';
  if (!f) return;
  if (frame) endRead();
  try { await onSkin.load(f); } catch (e) { tell(e.message, { hide: 6000 }); }
  skinUI();
};
$('regauge').onclick = () => { onSkin.gaugeOn(); skinUI(); };
$('skip').onclick = () => { onSkin.gaugeOff(); skinUI(); };
$('gauged').onclick = () => {
  const cm = Number($('known').value);
  if (!(cm >= 1 && cm <= 100)) return tell('Écris une longueur entre 1 et 100 cm.', { hide: 4000 });
  if (!onSkin.gaugeOff(cm)) return tell('Écarte les deux points avant de valider.', { hide: 4000 });
  skinUI();
};
$('keepshot').onclick = () => onSkin.picture().then((b) => hand(b, 'jpg', '-essai')).catch((e) => tell(e.message, { hide: 6000 }));

/* ---------- Relire un tatouage ---------- */

// Un dessin relisible : plaque fidèle, motifs séparés et tous de la même taille, assez grands pour que l'aigu reste net.
$('p2').insertAdjacentHTML('beforeend', '<button id="legible">Rendre relisible</button><p class="dim">Fidèle : une plaque d\'acier de 40 cm simulée sans retouche, une note par motif. Relisible : Sable pourra retrouver ces notes sur une photo du tatouage.</p>');
$('legible').onclick = () => {
  const p = { ...doc.p, plaque: 'fidele', weld: false, relief: 0, gap: E.DEFAULTS.gap, weight: E.DEFAULTS.weight }, lines = E.compose(doc.tiles, p).least / (E.AIR * p.fine);
  const cm = Math.max(p.cm, Math.ceil((p.cm * E.busy(doc.tiles, p)) / lines));
  if (cm > 80) return tell(`Il faudrait ${cm} cm pour rester relisible. Choisis moins de motifs.`, { hide: 6000 });
  change({ p: { ...p, cm } });
  tell(`Dessin relisible, à ${String(doc.p.cm).replace('.', ',')} cm. Une fois tatoué, ouvre Peau puis « Scanner un tatouage ».`, { hide: 6000 });
};

let frame = null, bell = null, quest = null; // gabarit posé sur la photo ; son des notes ou de la chanson ; recherche en cours
/** Gabarit : un cadre par motif, plus épais pour le premier. */
function aim(patch) {
  const g = { layout: doc.p.layout, count: doc.tiles.length, cm: 12, ...frame, ...patch };
  const spots = E.place(Array.from({ length: g.count }, () => ({ v: 1 })), { ...E.DEFAULTS, layout: g.layout, weld: false, relief: 0 });
  const square = ({ x, y, a, s }, half) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [x + (u * Math.cos(a) - v * Math.sin(a)) * half * s, y + (u * Math.sin(a) + v * Math.cos(a)) * half * s]);
  const edge = spots.flatMap((o) => square(o, 0.6)), xs = edge.map((q) => q[0]), ys = edge.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), box = [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
  frame = { ...g, spots, box, ink: '#4a35d6', k: (g.cm * 10) / Math.max(box[2], box[3]), path: E.toPath(spots.flatMap((o, i) => [square(o, i ? 0.53 : 0.6), square(o, 0.5).reverse()])) };
  $('gn').max = Math.max(48, g.count); $('gn').value = g.count; $('gn-v').textContent = g.count; sized(g.cm);
  $('gl').querySelector(`[value=${g.layout}]`).checked = true;
  onSkin.draw();
}
function unring() { if (bell) { bell.ontimeupdate = bell.onpause = null; bell.pause(); URL.revokeObjectURL(bell.src); } bell = null; $('ring').hidden = true; $('heard').textContent = ''; }
function endRead() { quest?.abort(); unring(); frame = null; $('s-peau').classList.remove('reading', 'seeking', 'known'); $('turn').value = 0; $('turn-v').textContent = '0°'; onSkin.clear(); syncControls(); skinUI(); }
function sized(cm) { $('gs').value = cm; } // pas de centimètres : une photo n'a pas d'échelle
$('gl').innerHTML = Object.entries(CONTROLS.p1[0].opts).map(([v, l]) => `<label><input type="radio" name="gl" value="${v}">${l}</label>`).join('');
$('gl').onchange = (e) => { unring(); aim({ layout: e.target.value }); };
$('gn').oninput = () => { unring(); aim({ count: Number($('gn').value) }); };
$('gs').oninput = () => aim({ cm: Number($('gs').value) });
$('reread').onclick = $('scan').onclick = () => $('inkfile').click();
$('unread').onclick = $('kshut').onclick = endRead;
$('kno').onclick = () => { unring(); onSkin.trace(); $('s-peau').classList.remove('known'); };
$('inkfile').onchange = async () => {
  const f = $('inkfile').files[0];
  $('inkfile').value = '';
  if (!f) return;
  try { await onSkin.load(f); } catch (e) { return tell(e.message, { hide: 6000 }); }
  go('peau');
  onSkin.gaugeOff();
  $('s-peau').classList.add('reading');
  $('turn').value = 0; $('turn-v').textContent = '0°';
  $('s-peau').classList.remove('known');
  unring(); aim({ cm: 13 }); skinUI();
  await recognise();
};
/** La photo en niveaux d'encre : 1 = noir. */
function inked({ canvas }) {
  const { width: w, height: h } = canvas, d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  return { a: Float32Array.from({ length: w * h }, (_, i) => 1 - (d[4 * i] * 0.3 + d[4 * i + 1] * 0.59 + d[4 * i + 2] * 0.11) / 255), w, h };
}
/** D'abord les points, lisibles par tous. Sinon, les motifs enregistrés sur cet appareil. */
async function recognise() {
  flush();
  quest?.abort();
  const { signal } = quest = new AbortController(), all = library(), place = $('s-peau').classList;
  const found = (spots, d, code) => { $('heard').textContent = ''; onSkin.trace(spots); place.remove('seeking'); place.add('known'); return present(d, code, signal); };
  place.add('seeking');
  $('heard').textContent = 'Je cherche les points de la chanson…';
  await new Promise((r) => setTimeout(r, 60)); // laisse le message s'afficher avant le calcul
  if (signal.aborted) return;
  const photo = inked(onSkin.map()), hit = readDots(photo);
  if (hit) return found(hit.dots.map((o) => ({ ...o, a: 0, s: hit.step * 0.9 })), all.find((d) => d.p.code === hit.id), hit.id);
  const say = (n) => { if (!signal.aborted) $('heard').textContent = `Pas de points. Je compare à tes motifs : ${n} sur ${all.length}…`; };
  if (all.length) say(0);
  const got = all.length ? await hunt(photo, all, say, signal) : null;
  if (signal.aborted) return;
  if (got) return found(got.spots, all[got.n], all[got.n].p.code);
  place.remove('seeking');
  $('heard').textContent = 'Je ne reconnais pas ce tatouage. Reprends la photo de plus près et bien en face, sans ombre ni reflet. S\'il est « relisible », pose les cadres pour lire ses notes.';
}

/* ---------- La vraie chanson ---------- */

const apple = async (path, q) => (await (await fetch(`https://itunes.apple.com/${path}?` + new URLSearchParams(q))).json()).results.filter((s) => Number.isInteger(s.trackId) && s.trackName);
/** song.link ouvre le morceau dans Spotify, Apple Music, Deezer, YouTube… */
const linkOf = (code, q = '') => (code ? `https://song.link/i/${code}` : /https?:\/\/\S+/.test(q) ? 'https://song.link/' + q.match(/https?:\/\/\S+/)[0] : '');
/** @param d motif enregistré ici, ou rien si on scanne le tatouage de quelqu'un d'autre */
async function present(d, code, signal) {
  const link = linkOf(code, d?.song.q), hear = $('khear'), name = $('kname');
  $('klink').hidden = !link; if (link) $('klink').href = link;
  hear.hidden = hear.disabled = true;
  name.textContent = d ? `C'est « ${d.song.title} ». Dessin enregistré à ${String(d.p.cm).replace('.', ',')} cm.` : 'Chanson trouvée.';
  if (!d) {
    let song, off = false;
    for (const country of ['FR', 'US']) song ||= (await apple('lookup', { id: code, country }).catch(() => { off = true; return []; }))[0];
    if (signal.aborted) return;
    if (song) name.textContent = `C'est « ${song.trackName} » de ${song.artistName}.`;
    else if (!off) { name.textContent = 'Points lus, mais Apple ne connaît pas ce numéro. Reprends la photo de plus près et bien en face.'; $('klink').hidden = true; }
    return;
  }
  let blob = await vault.get(d.id).catch(() => null);
  if (!blob && server && d.song.q && !signal.aborted) {
    hear.hidden = false; hear.textContent = 'Je récupère la chanson…';
    try { blob = await (await api('audio?id=' + encodeURIComponent((await (await api('resolve?q=' + encodeURIComponent(d.song.q))).json()).id))).blob(); } catch { blob = null; }
  }
  if (signal.aborted || !$('s-peau').classList.contains('known')) return;
  hear.hidden = !blob;
  if (!blob) { if (!link) name.textContent += ' Le son n\'est plus sur cet appareil : réimporte le fichier.'; return; }
  hear.disabled = false; hear.textContent = 'Écouter la chanson';
  bell = new Audio(URL.createObjectURL(blob));
  bell.onloadedmetadata = (e) => { e.target.currentTime = d.win[0]; };
  bell.ontimeupdate = (e) => { const t = e.target.currentTime; onSkin.light(t > d.win[1] + 1 ? -1 : d.tiles.findLastIndex((x) => x.t <= t + 0.05)); };
  bell.onplay = () => { hear.textContent = 'Pause'; };
  bell.onpause = () => { hear.textContent = 'Écouter la chanson'; };
}
$('khear').onclick = () => {
  if (!bell.paused) return bell.pause();
  audio.pause();
  bell.play().catch(() => tell('Le son n\'a pas pu démarrer. Touche encore « Écouter la chanson ».', { hide: 4000 }));
};

/* ---------- Rendre scannable ---------- */

$('scannable').hidden = !!window.claude; // Claude bloque la recherche chez Apple
$('scannable').onclick = () => {
  if (doc.p.code) return change({ p: { ...doc.p, code: 0 } });
  $('kq').value = doc.id === 'demo' ? '' : `${doc.song.title} ${doc.song.by}`.trim();
  $('picks').textContent = '';
  $('tie').showModal();
};
$('seek').onsubmit = async (e) => {
  e.preventDefault();
  const term = $('kq').value.trim();
  if (!term) return;
  $('kq').blur();
  $('picks').textContent = 'Je cherche…';
  let list;
  try { list = await apple('search', { term, entity: 'song', limit: 5, country: 'FR' }); } catch { $('picks').textContent = 'La recherche ne répond pas. Vérifie ta connexion, puis réessaie.'; return; }
  if (!list.length) { $('picks').textContent = 'Aucun titre trouvé. Écris le titre et l\'artiste.'; return; }
  $('picks').replaceChildren(...list.map((s) => {
    const b = document.createElement('button'), by = document.createElement('small');
    b.textContent = s.trackName; by.textContent = [s.artistName, s.collectionName].filter(Boolean).join(' · '); b.append(by);
    b.onclick = () => { $('tie').close(); engrave(s); };
    return b;
  }));
};
/** Ajoute les points, et agrandit le dessin s'ils seraient trop serrés. */
function engrave({ trackId, trackName }) {
  let p = { ...doc.p, code: trackId };
  for (let gap = 0; (gap = E.compose(doc.tiles, p).gap) < SPACED && p.cm < 80;) p = { ...p, cm: Math.max(p.cm + 0.5, Math.ceil((2 * p.cm * SPACED) / gap) / 2) };
  const grown = p.cm > doc.p.cm;
  change({ p });
  tell(`Points de « ${trackName} » ajoutés.${grown ? ` Dessin agrandi à ${String(p.cm).replace('.', ',')} cm pour les espacer.` : ''}`, { hide: 6000 });
}
$('decode').onclick = async () => {
  unring();
  $('decode').disabled = true; $('heard').textContent = 'Je compare chaque motif aux figures de la plaque…';
  await new Promise((r) => setTimeout(r, 60)); // laisse le message s'afficher avant le calcul
  $('decode').disabled = false;
  if (!frame) return; // fermé entre-temps
  const { canvas, s, a, to } = onSkin.map();
  const got = readInk(inked({ canvas }), frame.spots.map((o) => { const [x, y] = to(o.x, o.y); return { x, y, a: a + o.a, s: s * o.s }; }));
  const sure = got.filter((g) => g.sure).length;
  if (!readable(got)) { $('heard').textContent = 'Je ne reconnais pas ces motifs. Vérifie le nombre et la position des cadres. Le dessin doit avoir été fait avec « Rendre relisible ».'; return; }
  $('heard').innerHTML = got.map((g) => `<span>${named(g.midi)}${g.sure ? '' : ' ?'}</span>`).join(' ') + (sure < got.length ? '<small>« ? » : note incertaine</small>' : '');
  bell = new Audio(URL.createObjectURL(new Blob([E.toWAV(tune(got.map((g) => g.midi), E.SR))], { type: 'audio/wav' })));
  const mark = (n) => [...$('heard').querySelectorAll('span')].forEach((q, i) => q.classList.toggle('on', i === n));
  bell.ontimeupdate = (e) => mark(Math.floor(e.target.currentTime / BEAT)); bell.onended = () => mark(-1);
  $('ring').hidden = false;
};
$('ring').onclick = () => { audio.pause(); bell.currentTime = 0; bell.play().catch(() => tell('Le son n\'a pas pu démarrer. Touche encore « Écouter les notes ».', { hide: 4000 })); };

/* ---------- Démarrage ---------- */

$('about').onclick = () => $('info').showModal();
if (location.hostname.endsWith('github.io')) {
  $('legal').hidden = false;
  $('legal').textContent = 'Site personnel et gratuit, sans vente. Hébergeur : GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis.';
}

async function boot() {
  vault.prune(library().map((o) => o.id)).catch(() => {});
  const pcm = E.demoSong(), demo = () => guard((me) => start(new Blob([E.toWAV(pcm)], { type: 'audio/wav' }), { title: 'Exemple', by: 'Ajoute ta chanson', q: '', demo: true }, me));
  const last = library()[0], u = new URLSearchParams(location.search).get('u');
  if (last && !u) { doc = { ...last, p: { ...E.DEFAULTS, ...last.p } }; delete doc.at; go('dessin'); open(); } else await demo();
  const before = job;
  server = await ready;
  if (!window.claude && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  $('bylink').hidden = !server;
  $('nolink').hidden = server;
  $('pickfile').classList.toggle('main', !server);
  if (server) $('data').textContent = 'Un lien passe par ton serveur, qui récupère le son. Le reste ne quitte pas ton appareil : fichiers, photos et dessins. Pour les points, le titre cherché ou le numéro scanné est envoyé à Apple. La police d\'écriture vient de Google Fonts, qui reçoit ton adresse IP.';
  if (job !== before) return; // on a déjà lancé autre chose entre-temps
  if (u && server) { $('q').value = u; history.replaceState(null, '', location.pathname); fromLink(u); }
  else if (last && !u) revive(last);
}
boot();
