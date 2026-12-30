// Reconnaît un tatouage : cherche chaque dessin enregistré dans la photo, à toutes les tailles et tous les angles, puis vérifie motif par motif.
import { fourier, compose, DEFAULTS } from './engine.js';
import { stamp, blur, view, scan, settle, WIDE, P } from './read.js';

const G = 128, M = 256, { REV, fft } = fourier(G * G); // photo réduite à G × G points ; dessin de référence à M points
const SIZES = Array.from({ length: 13 }, (_, i) => G * 0.32 * 1.1 ** i);
const TURNS = 128, PEAKS = 2; // angles essayés ; places gardées pour chacun
const MID = 256, MANY = 200, KEEP = 3; // tri intermédiaire : photo à MID points, MANY poses comparées vite, KEEP vérifiées à fond

/** Moyenne par carrés : photo ou dessin w×h → image n×n, `f` points d'origine par point d'arrivée. */
function shrink(a, w, h, n, f) {
  const out = new Float32Array(n * n), sum = new Float64Array((w + 1) * (h + 1)), at = (x, y) => sum[Math.max(0, Math.min(h, Math.round(y))) * (w + 1) + Math.max(0, Math.min(w, Math.round(x)))];
  for (let y = 0; y < h; y++) { let r = 0; for (let x = 0; x < w; x++) { r += a[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + r; } }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out[j * n + i] = (at((i + 1) * f, (j + 1) * f) - at(i * f, (j + 1) * f) - at((i + 1) * f, j * f) + at(i * f, j * f)) / f ** 2;
  return out;
}

/** Retire l'éclairage et égalise le contraste, autour de chaque point. */
function level(a, w, h, r) {
  const n = Math.max(w, h), out = new Float32Array(a.length);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let s = 0, e = 0, c = 0;
    for (let y = Math.max(0, j - r); y <= Math.min(h - 1, j + r); y++) for (let x = Math.max(0, i - r); x <= Math.min(w - 1, i + r); x++) { const v = a[y * n + x]; s += v; e += v * v; c++; }
    out[j * n + i] = (a[j * n + i] - s / c) / Math.sqrt(e / c - (s / c) ** 2 + 4e-4);
  }
  return out;
}

/** Produit de corrélation de deux gabarits à la fois : l'un en partie réelle, l'autre en partie imaginaire. */
function match(F, t, u) {
  const re = new Float64Array(G * G), im = new Float64Array(G * G);
  for (let q = 0; q < G * G; q++) { re[REV[q]] = t[q]; im[REV[q]] = u[q]; }
  fft(re, im);
  const a = new Float64Array(G * G), b = new Float64Array(G * G);
  // photo × conj(gabarit), séparés puis recombinés pour un seul retour.
  for (let q = 0; q < G * G; q++) {
    const o = (G * G - q) % (G * G), tr = (re[q] + re[o]) / 2, ti = (im[q] - im[o]) / 2, ur = (im[q] + im[o]) / 2, ui = (re[o] - re[q]) / 2;
    const x = F.re[q], y = F.im[q], pr = x * tr + y * ti, pi = y * tr - x * ti, qr = x * ur + y * ui, qi = y * ur - x * ui;
    a[REV[q]] = pr - qi; b[REV[q]] = -(pi + qr); // conjugué : l'aller sert aussi de retour
  }
  fft(a, b);
  return [a, b.map((v) => -v)];
}

/** Le dessin vu à une taille et un angle, sans moyenne, de longueur 1, son centre au centre de la grille. */
function pose(small, n, turn) {
  const t = new Float32Array(G * G), c = Math.cos(turn), d = Math.sin(turn), h = (n - 1) / 2;
  let m = 0, k = 0, e = 0;
  const on = [];
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const x = i - G / 2, y = j - G / 2, u = x * c + y * d + h, v = -x * d + y * c + h, p = Math.floor(u), q = Math.floor(v);
    if (p < 0 || q < 0 || p >= n - 1 || q >= n - 1) continue;
    const a = u - p, b = v - q, o = q * n + p, w = (small[o] * (1 - a) + small[o + 1] * a) * (1 - b) + (small[o + n] * (1 - a) + small[o + n + 1] * a) * b;
    t[j * G + i] = w; m += w; k++; on.push(j * G + i);
  }
  for (const q of on) { t[q] -= m / k; e += t[q] ** 2; }
  e = Math.sqrt(e * k) || 1;
  for (const q of on) t[q] /= e;
  return t;
}

/** Prépare la photo une fois pour tous les dessins. */
export function prepare(photo) {
  const f = Math.max(photo.w, photo.h) / G, flat = level(shrink(photo.a, photo.w, photo.h, G, f), Math.min(G, Math.ceil(photo.w / f)), Math.min(G, Math.ceil(photo.h / f)), 10);
  const re = new Float64Array(G * G), im = new Float64Array(G * G);
  for (let q = 0; q < G * G; q++) re[REV[q]] = flat[q];
  fft(re, im);
  return { ...photo, f, re, im, mid: shrink(photo.a, photo.w, photo.h, MID, (f * G) / MID), g: (f * G) / MID };
}

const NUDGE = [-0.16, -0.08, 0, 0.08, 0.16], N = 32;
/** Ressemblance rapide d'un motif : quelques décalages, sans zoom ni angle. */
function glance({ mid, g }, { x, y, a, s }, card) {
  const c = (Math.cos(a) * s) / g / N, d = (Math.sin(a) * s) / g / N, h = (N - 1) / 2, v = new Float32Array(N * N);
  let best = -1;
  for (const dy of NUDGE) for (const dx of NUDGE) {
    let m = 0, e = 0, r = 0;
    for (let j = 0, q = 0; j < N; j++) for (let i = 0; i < N; i++, q++) {
      const u = i - h + dx * N, w = j - h + dy * N, X = Math.floor(x / g + u * c - w * d), Y = Math.floor(y / g + u * d + w * c);
      v[q] = mid[Math.max(0, Math.min(MID - 1, Y)) * MID + Math.max(0, Math.min(MID - 1, X))]; m += v[q];
    }
    m /= N * N;
    for (let q = 0; q < N * N; q++) { e += (v[q] - m) ** 2; r += v[q] * card[q]; }
    best = Math.max(best, r / (Math.sqrt(e) || 1));
  }
  return best;
}
/** La peau est courbe : chaque motif suit l'écart constaté sur ses voisins reconnus. */
function bend(spots, got) {
  const all = settle(spots, got), pairs = all.map((o, i) => [o, got[i]]).filter(([, g]) => g.sure);
  return all.map((o) => {
    let w = 0.05, dx = 0, dy = 0;
    for (const [q, g] of pairs) { const k = Math.exp(-(((q.x - o.x) ** 2 + (q.y - o.y) ** 2) / (2.5 * o.s * o.s))); w += k; dx += k * (g.x - q.x); dy += k * (g.y - q.y); }
    return { ...o, x: o.x + dx / w, y: o.y + dy / w };
  });
}
/** Le tiers des motifs les mieux reconnus suffit : les autres peuvent être sur le côté du bras. */
const third = (list) => list.sort((p, q) => q - p)[Math.floor(list.length / 3)];

/**
 * Cherche un dessin dans la photo.
 * @param {ReturnType<typeof prepare>} photo 1 = noir, 0 = blanc
 * @param {{loops: number[][][], zones: number[][][], box: number[]}} art résultat de `compose`
 * @returns {{score: number, spots: {x: number, y: number, a: number, s: number}[]}} ressemblance (1 = identique) et place de chaque motif sur la photo
 */
export function seek(photo, art) {
  const { box, zones, loops } = art, long = Math.max(box[2], box[3]) * 1.04, mid = [box[0] + box[2] / 2, box[1] + box[3] / 2];
  const big = stamp(loops, M, M, ([x, y]) => [((x - mid[0]) / long + 0.5) * M, ((y - mid[1]) / long + 0.5) * M]);
  const found = [];
  for (const size of SIZES) {
    const n = Math.round(size), small = shrink(big, M, M, n, M / n);
    for (let k = 0; k < TURNS; k += 2) {
      const at = [k, k + 1].map((i) => (i * 2 * Math.PI) / TURNS), maps = match(photo, ...at.map((t) => pose(small, n, t)));
      maps.forEach((m, i) => {
        for (let p = 0; p < PEAKS; p++) {
          let top = -1e9, q = 0;
          for (let o = 0; o < m.length; o++) if (m[o] > top) { top = m[o]; q = o; }
          found.push({ top, a: at[i], s: (n / long) * photo.f, x: (((q % G) + G / 2) % G + 0.5) * photo.f, y: (((Math.floor(q / G) + G / 2) % G) + 0.5) * photo.f });
          for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) m[((Math.floor(q / G) + y + G) % G) * G + ((q % G) + x + G) % G] = -1e9;
        }
      });
    }
  }
  found.sort((p, q) => q.top - p.top);
  const few = [];
  for (const o of found) { if (few.length === MANY) break; if (!few.some((e) => Math.abs(Math.sin((e.a - o.a) / 2)) < 0.06 && Math.abs(Math.log(e.s / o.s)) < 0.12 && Math.hypot(e.x - o.x, e.y - o.y) < 6 * photo.f)) few.push(o); }
  // Chaque motif du dessin, avec ce qui l'entoure, tel qu'il doit apparaître.
  const own = zones.map((z) => { const [a, b, c] = z, x = (a[0] + c[0]) / 2, y = (a[1] + c[1]) / 2; return { x: x - mid[0], y: y - mid[1], a: Math.atan2(b[1] - a[1], b[0] - a[0]), s: Math.hypot(b[0] - a[0], b[1] - a[1]) }; });
  const cards = own.map((o) => { const c = Math.cos(o.a) / o.s, d = Math.sin(o.a) / o.s; return [view(blur(stamp(loops, P, P, ([x, y]) => { const u = x - mid[0] - o.x, v = y - mid[1] - o.y; return [((u * c + v * d) / WIDE + 0.5) * P, ((-u * d + v * c) / WIDE + 0.5) * P]; }), 1), 0, 0, 1, 0)]; });
  const put = ({ x, y, a, s }) => { const c = Math.cos(a) * s, d = Math.sin(a) * s; return own.map((o) => ({ x: x + o.x * c - o.y * d, y: y + o.x * d + o.y * c, a: a + o.a, s: s * o.s })); };
  const first = few.map((o) => ({ ...o, top: third(put(o).map((q, i) => glance(photo, q, cards[i][0]))) })).sort((p, q) => q.top - p.top).slice(0, KEEP);
  let best = { score: -1, spots: [] };
  for (const o of first) {
    let spots = put(o);
    for (let turn = 0; turn < 3; turn++) {
      const got = scan(photo, spots, (n) => cards[n]), score = third(got.map((g) => g.score));
      if (score > best.score) best = { score, all: got.map((g) => g.score), spots: spots.map((q, i) => ({ ...q, x: got[i].x, y: got[i].y })) };
      if (score < 0.33) break; // rien de ressemblant ici : inutile d'insister
      spots = bend(spots, got.map((g) => ({ ...g, sure: g.score > 0.5 })));
    }
  }
  return best;
}

export const SURE = 0.55; // essais sur photos simulées : un autre dessin ou une peau nue restent sous 0,47
/** Photo prête à être comparée à un dessin enregistré. */
export const matcher = (photo) => { const ready = prepare(photo); return (tiles, p) => seek(ready, compose(tiles, { ...DEFAULTS, ...p })); };

/**
 * Compare la photo à chaque dessin, sur plusieurs cœurs, et s'arrête au premier reconnu sans doute possible.
 * @param {{a: Float32Array, w: number, h: number}} photo
 * @param {{tiles: object[], p: object}[]} list
 * @param {(done: number) => void} step
 * @param {AbortSignal} signal
 * @returns {Promise<{n: number, score: number, spots: object[]}|null>}
 */
export async function hunt(photo, list, step, signal) {
  let best = null, done = 0, next = 0;
  const keep = (r) => { step(++done); if (r.score > SURE && !(best?.score >= r.score)) best = r; return best?.score > 0.7 || done === list.length; };
  const crew = [];
  try {
    await new Promise((ok, no) => {
      signal.addEventListener('abort', ok);
      for (let i = Math.min(4, list.length, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)); i > 0; i--) {
        const w = new Worker(new URL('seeker.js', import.meta.url), { type: 'module' }), give = () => { if (next < list.length) w.postMessage({ n: next, tiles: list[next].tiles, p: list[next++].p }); };
        crew.push(w);
        w.onmessage = ({ data }) => { if (keep(data)) ok(); else give(); };
        w.onerror = no;
        w.postMessage({ photo }); give();
      }
    });
  } catch { // pas de calcul en parallèle dans cette vue : un dessin après l'autre
    best = null; done = 0;
    const look = matcher(photo);
    for (let n = 0; n < list.length && !signal.aborted; n++) { await new Promise((r) => setTimeout(r, 30)); if (keep({ n, ...look(list[n].tiles, list[n].p) })) break; }
  } finally { crew.forEach((w) => w.terminate()); }
  return signal.aborted ? null : best;
}
