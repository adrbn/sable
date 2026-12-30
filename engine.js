// Sable, moteur : son → pics de fréquence → plaque de Chladni → contours vectoriels → mise en page.
// Fonctions pures, sans DOM : testées par test.mjs.

import { collar, within } from './dots.js';

export const SR = 22050;
const FFT = 4096, HOP = 2048, PEAKS = 16;
export const FRAME_S = HOP / SR;

/* ---------- Son ---------- */

/** Transformée de Fourier sur n points (puissance de 2). L'entrée se range dans l'ordre de REV. */
export function fourier(n) {
  const COS = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n));
  const SIN = Float64Array.from({ length: n / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / n));
  const bits = Math.log2(n), REV = Uint16Array.from({ length: n }, (_, i) => {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    return r;
  });
  const fft = (re, im) => {
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * COS[k] + im[b] * SIN[k], ti = im[b] * COS[k] - re[b] * SIN[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  };
  return { REV, fft };
}
const { REV, fft } = fourier(FFT);
const HANN = Float64Array.from({ length: FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));

const LO = Math.floor((55 * FFT) / SR), HI = Math.ceil((4200 * FFT) / SR);

/** Analyse tout le morceau. Rend la main régulièrement pour que l'écran reste fluide. */
export async function analyse(pcm, onProgress = () => {}) {
  const frames = Math.max(1, Math.floor((pcm.length - FFT) / HOP) + 1);
  const an = {
    frames,
    duration: pcm.length / SR,
    rms: new Float32Array(frames),
    chroma: new Float32Array(frames * 12),
    peaks: new Float32Array(frames * PEAKS * 2),
  };
  const re = new Float64Array(FFT), im = new Float64Array(FFT), pow = new Float64Array(HI + 2);
  let last = Date.now();
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < FFT; i++) {
      const s = pcm[f * HOP + REV[i]] || 0;
      re[i] = s * HANN[REV[i]]; im[i] = 0; e += s * s;
    }
    an.rms[f] = Math.sqrt(e / FFT);
    fft(re, im);
    // Lissage dans le temps : une forme se lit sur ~0,3 s, pas sur un clic de batterie.
    for (let b = LO - 1; b <= HI + 1; b++) pow[b] = pow[b] * 0.45 + (re[b] * re[b] + im[b] * im[b]) * 0.55;
    const found = [];
    for (let b = LO; b <= HI; b++) {
      const p = pow[b], hz = (b * SR) / FFT;
      an.chroma[f * 12 + (((Math.round(12 * Math.log2(hz / 440)) % 12) + 12) % 12)] += Math.sqrt(p);
      if (p > pow[b - 1] && p >= pow[b + 1] && p > 1e-7) {
        const d = (0.5 * (pow[b - 1] - pow[b + 1])) / (pow[b - 1] - 2 * p + pow[b + 1] || 1);
        const fr = ((b + d) * SR) / FFT;
        found.push([fr, Math.sqrt(p * fr)]); // √f : compense la pente naturelle de la musique
      }
    }
    found.sort((a, b) => b[1] - a[1]).length = Math.min(found.length, PEAKS);
    found.forEach(([hz, a], i) => { an.peaks[(f * PEAKS + i) * 2] = hz; an.peaks[(f * PEAKS + i) * 2 + 1] = a; });
    let n = 0;
    for (let c = 0; c < 12; c++) n += an.chroma[f * 12 + c] ** 2;
    n = Math.sqrt(n) || 1;
    for (let c = 0; c < 12; c++) an.chroma[f * 12 + c] /= n;
    if (Date.now() - last > 40) { onProgress(f / frames); await new Promise((r) => setTimeout(r)); last = Date.now(); }
  }
  onProgress(1);
  return an;
}

export const frameAt = (an, t) => Math.max(0, Math.min(an.frames - 1, Math.round((t * SR - FFT / 2) / HOP)));
export const timeOf = (f) => (f * HOP + FFT / 2) / SR;

export function peaksAt(an, f) {
  const out = [];
  for (let i = 0; i < PEAKS; i++) {
    const hz = an.peaks[(f * PEAKS + i) * 2];
    if (hz) out.push([Math.round(hz * 10) / 10, an.peaks[(f * PEAKS + i) * 2 + 1]]);
  }
  const max = out[0]?.[1] || 1;
  return out.map(([hz, a]) => [hz, Math.round((a / max) * 1000) / 1000]);
}

/** Cherche le refrain : la fenêtre la plus forte et la plus répétée du morceau. */
export function findHook(an, len) {
  if (an.duration <= len) return 0;
  const B = 5, n = Math.floor(an.frames / B), L = Math.max(1, Math.round(len / (B * FRAME_S)));
  if (n <= L) return 0;
  const ch = new Float32Array(n * 12), en = new Float32Array(n);
  for (let i = 0; i < n; i++) for (let k = 0; k < B; k++) {
    en[i] += an.rms[i * B + k] / B;
    for (let c = 0; c < 12; c++) ch[i * 12 + c] += an.chroma[(i * B + k) * 12 + c] / B;
  }
  const starts = n - L + 1, rep = new Float32Array(starts), loud = new Float32Array(starts);
  for (let s = 0; s < starts; s++) { for (let i = 0; i < L; i++) loud[s] += en[s + i]; }
  for (let lag = L; lag < n; lag++) {
    const sim = new Float32Array(n - lag);
    for (let i = 0; i < sim.length; i++) for (let c = 0; c < 12; c++) sim[i] += ch[i * 12 + c] * ch[(i + lag) * 12 + c];
    let run = 0;
    for (let i = 0; i < sim.length; i++) {
      run += sim[i] - (i >= L ? sim[i - L] : 0);
      if (i >= L - 1) { const s = i - L + 1; rep[s] = Math.max(rep[s], run); rep[s + lag] = Math.max(rep[s + lag], run); }
    }
  }
  const z = (a) => {
    const m = a.reduce((x, y) => x + y, 0) / a.length;
    const d = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) || 1;
    return a.map((x) => (x - m) / d);
  };
  const zr = z(rep), zl = z(loud);
  let best = 0;
  for (let s = 1; s < starts; s++) if (zr[s] + zl[s] > zr[best] + zl[best]) best = s;
  return best * B * FRAME_S;
}

/* ---------- Plaque ---------- */

const M = 16;
const cosTable = new Map();
function cosines(g, pad, M) {
  const key = g + ':' + pad + ':' + M;
  if (!cosTable.has(key)) {
    const t = new Float64Array(g * M);
    for (let i = 0; i < g; i++) for (let m = 0; m < M; m++) t[i * M + m] = Math.cos(m * Math.PI * (-pad + ((1 + 2 * pad) * i) / (g - 1)));
    cosTable.set(key, t);
  }
  return cosTable.get(key);
}

export function driveOf(peaks, symmetry) {
  if (symmetry !== 'mixte') return symmetry;
  const pc = ((Math.round(12 * Math.log2((peaks[0]?.[0] || 440) / 440)) % 12) + 12) % 12;
  return ['croix', 'diagonale', 'centre', 'croix', 'diagonale', 'croix', 'centre', 'diagonale', 'croix', 'miroir', 'diagonale', 'centre'][pc];
}

/**
 * Vibration signée sur une grille g×g (0 = la plaque est immobile, le sable s'y pose).
 * Plaque carrée libre : modes cos(mπx)cos(nπy), f ∝ m²+n², réponse amortie. Chaque note réveille les modes proches de sa hauteur.
 * `most` : nombre maximal de lignes sur la largeur.
 */
function vibration(peaks, { detail = 1, tilt = 0, symmetry = 'centre', voices = 3, plaque }, g, pad, most = 99) {
  if (plaque === 'fidele') return steel(loudest(peaks, tilt), g, pad);
  const kind = driveOf(peaks, symmetry), top = peaks.map(([hz, a]) => [hz, a * (hz / 400) ** tilt]).sort((a, b) => b[1] - a[1]).slice(0, voices);
  const max = top[0]?.[1] || 1, A = new Float64Array(M * M);
  let odd = -1; // en étoile, une seule parité pour toutes les notes : c'est ce qui garde les huit axes
  top.forEach(([hz, a], voice) => {
    // Le grave donne 5 à 6 lignes sur la largeur, l'aigu 8. La deuxième note sonne en harmonique : perles aux croisements, cellules en trèfle.
    const pitch = (5.4 + 2.6 * Math.max(0, Math.min(1, Math.log2(hz / 110) / 4))) * detail, K = Math.max(4.4, Math.min(most, voice === 1 ? pitch * 1.6 : Math.min(9, pitch))) ** 2, c = new Float64Array(M * M), damp = 0.02 * K;
    let n2 = 0;
    if (odd < 0 && kind === 'centre') for (let m = 4, near = 1e9; m < M; m++) for (let n = m - 2; n > 1; n -= 2) { const d = Math.abs(m * m + n * n - K); if (d < near) { near = d; odd = m % 2; } }
    // Seulement les modes qui se croisent en réseau fermé : les autres ne donnent que des lignes parallèles ou des rayons.
    for (let m = 4; m < M; m++) for (let n = 2; n < m; n++) {
      if ((m - n) % 2) continue; // même parité : au moins une symétrie par demi-tour
      if ((m % 2 && kind === 'miroir') || (odd >= 0 && m % 2 !== odd)) continue;
      const d = m * m + n * n - K, flip = kind === 'croix' && m - n > 2 ? -1 : 1;
      const v = (damp ** 2 / (d * d + damp ** 2)) * (kind === 'croix' && m - n === 2 ? 0.1 : 1);
      c[m * M + n] = v; c[n * M + m] = v * flip * (kind === 'miroir' ? 0.5 : kind === 'libre' ? -0.7 : 1);
      n2 += 2 * v * v;
    }
    const w = ((a / max) ** 0.5 * [1, 0.34, 0.22, 0.12, 0.1, 0.1][Math.min(5, voice)]) / Math.sqrt(n2 || 1);
    for (let i = 0; i < c.length; i++) A[i] += c[i] * w;
  });
  return surface(A, M, g, pad);
}

/** Somme des modes A[m·M+n] cos(mπx) cos(nπy) sur la grille. */
function surface(A, M, g, pad) {
  const C = cosines(g, pad, M), rows = new Float64Array(g * M), u = new Float32Array(g * g);
  for (let j = 0; j < g; j++) for (let m = 0; m < M; m++) { let s = 0; for (let n = 0; n < M; n++) s += A[m * M + n] * C[j * M + n]; rows[j * M + m] = s; }
  for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) { let s = 0; for (let m = 0; m < M; m++) s += rows[j * M + m] * C[i * M + m]; u[j * g + i] = s; }
  return u;
}

/** La note que joue une forme : la plus forte de l'instant, en Hz. */
export const loudest = (peaks, tilt = 0) => peaks.reduce((b, [hz, a]) => (a * (hz / 400) ** tilt > b[1] ? [hz, a * (hz / 400) ** tilt] : b), [440, 0])[0];

/**
 * Plaque fidèle : acier de 40 cm de côté et 1 mm d'épaisseur, bords libres, poussée en son centre par une seule note.
 * Réponse forcée : chaque mode pèse 1 / (f_mn² − f² + iηf_mn²), avec f_mn = STEEL (m² + n²). Au centre, seuls les m et n pairs bougent.
 * ponytail: modes en cosinus, l'approximation courante ; une plaque à bords vraiment libres décale un peu les fréquences.
 */
const STEEL = 15, LOSS = 0.02, WIDE = 24;
function steel(hz, g, pad) {
  const re = new Float64Array(WIDE * WIDE), im = new Float64Array(WIDE * WIDE);
  let a = 0, b = 0;
  for (let m = 0; m < WIDE; m += 2) for (let n = 0; n < WIDE; n += 2) {
    const f = STEEL * (m * m + n * n), d = f * f - hz * hz, l = LOSS * f * f, q = ((m ? 2 : 1) * (n ? 2 : 1) * ((m + n) % 4 ? -1 : 1)) / (d * d + l * l), o = m * WIDE + n;
    re[o] = d * q; im[o] = -l * q;
    a += re[o] ** 2 - im[o] ** 2; b += 2 * re[o] * im[o];
  }
  const turn = Math.atan2(b, a) / 2, c = Math.cos(turn), s = Math.sin(turn); // l'instant du cycle où la plaque bouge le plus
  return surface(re.map((v, i) => v * c + im[i] * s), WIDE, g, pad);
}

/** Éloignement des lignes nodales, pour le sable animé et les empreintes. */
export function plate(peaks, opts = {}, g = 64) {
  const u = vibration(peaks, opts, g, 0);
  let e = 0;
  for (const v of u) e += v * v;
  const soft = 0.5 * Math.sqrt(e / u.length) || 1, h = g - 1, out = new Float32Array(g * g);
  for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
    const q = j * g + i, l = i ? q - 1 : q, r = i < g - 1 ? q + 1 : q, t = j ? q - g : q, b = j < g - 1 ? q + g : q;
    const gx = ((u[r] - u[l]) * h) / (r - l || 1), gy = ((u[b] - u[t]) * h * g) / (b - t || 1);
    out[q] = Math.abs(u[q]) / (Math.hypot(gx, gy) * 0.06 + soft);
  }
  return out;
}

export function percentile(a, p) {
  const s = Float32Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/** Empreinte 14×14 d'une forme, pour mesurer si deux motifs se ressemblent. */
export function signature(peaks, opts) {
  const f = plate(peaks, opts, 14), t = percentile(f, 0.38);
  return Uint8Array.from(f, (v) => (v < t ? 1 : 0));
}
export function difference(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += a[i] ^ b[i];
  return d / a.length;
}

const tileAt = (an, f, loud) => ({ t: Math.round(timeOf(f) * 1000) / 1000, v: Math.round(Math.min(1, an.rms[f] / loud) * 100) / 100, pk: peaksAt(an, f) });

/**
 * Choix automatique : garde les formes les plus différentes entre elles, tenues et audibles,
 * réparties dans le passage, dans l'ordre du temps.
 */
export function pick(an, t0, t1, count, opts, more) {
  const { near = [], skip = [] } = more || {};
  const a = frameAt(an, t0), b = Math.max(a, frameAt(an, t1)), n = b - a + 1;
  let loud = 1e-9;
  for (let f = a; f <= b; f++) loud = Math.max(loud, an.rms[f]);
  const sig = [], base = new Float32Array(n);
  for (let i = 0; i < n; i++) sig.push(signature(peaksAt(an, a + i), opts));
  for (let i = 0; i < n; i++) {
    const change = (difference(sig[i], sig[Math.max(0, i - 1)]) + difference(sig[i], sig[Math.min(n - 1, i + 1)])) / 2;
    const v = an.rms[a + i] / loud;
    base[i] = v < 0.03 ? 0 : v ** 0.4 * (1 - Math.min(0.8, change * 1.5));
  }
  const gap = Math.max(1, (n / count) * 0.7), away = new Float32Array(n).fill(1), chosen = [], seen = new Set();
  const push = (s) => { for (let i = 0; i < n; i++) away[i] = Math.min(away[i], 0.04 + difference(sig[i], s)); };
  near.forEach((p) => push(signature(p, opts)));
  skip.forEach((t) => { const f = frameAt(an, t) - a; if (f >= 0 && f < n) base[f] = 0; });
  while (chosen.length < Math.min(count, n)) {
    let best = -1, score = 0;
    for (let i = 0; i < n; i++) {
      let s = base[i] * away[i];
      for (const c of chosen) s *= Math.min(1, Math.abs(c - i) / gap) ** 2;
      if (s > score) { score = s; best = i; }
    }
    if (best < 0) break;
    if (!seen.has(best)) { // une forme pauvre en cellules, ou trop étroite, ne passe que s'il n'y a pas mieux
      seen.add(best);
      const l = sand(tileAt(an, a + best, loud), { ...DEFAULTS, ...opts, quick: true }, 40, 2), ys = l.flat().map((q) => q[1]);
      if (opts.plaque !== 'fidele' && (l.length < 6 || Math.max(...ys) - Math.min(...ys) < 0.68)) { base[best] *= 0.1; continue; }
    }
    chosen.push(best); push(sig[best]);
  }
  return chosen.sort((x, y) => x - y).map((i) => tileAt(an, a + i, loud));
}

/* ---------- Contours ---------- */

/** Marching squares : F > 0 est encré. Retourne des boucles fermées [[x,y],…] en coordonnées de grille. */
export function contours(F, W, H) {
  const next = new Int32Array(2 * W * H).fill(-1);
  const at = (x, y) => (x <= 0 || y <= 0 || x >= W - 1 || y >= H - 1 ? Math.min(-1e-6, F[y * W + x]) : F[y * W + x] || -1e-9);
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
    const k = (a > 0) | ((b > 0) << 1) | ((c > 0) << 2) | ((d > 0) << 3);
    if (!k || k === 15) continue;
    const T = 2 * (y * W + x), L = T + 1, B = 2 * ((y + 1) * W + x), R = 2 * (y * W + x + 1) + 1, mid = a + b + c + d > 0;
    switch (k) {
      case 1: next[T] = L; break; case 14: next[L] = T; break;
      case 2: next[R] = T; break; case 13: next[T] = R; break;
      case 4: next[B] = R; break; case 11: next[R] = B; break;
      case 8: next[L] = B; break; case 7: next[B] = L; break;
      case 3: next[R] = L; break; case 12: next[L] = R; break;
      case 6: next[B] = T; break; case 9: next[T] = B; break;
      case 5: if (mid) { next[T] = R; next[B] = L; } else { next[T] = L; next[B] = R; } break;
      case 10: if (mid) { next[L] = T; next[R] = B; } else { next[R] = T; next[L] = B; } break;
    }
  }
  const point = (e) => {
    const v = e & 1, q = e >> 1, x = q % W, y = (q / W) | 0;
    const p = at(x, y), r = v ? at(x, y + 1) : at(x + 1, y), k = p / (p - r);
    return v ? [x, y + k] : [x + k, y];
  };
  const loops = [];
  for (let s = 0; s < next.length; s++) {
    if (next[s] < 0) continue;
    const loop = [];
    for (let e = s; next[e] >= 0; ) { loop.push(point(e)); const n = next[e]; next[e] = -1; e = n; }
    loops.push(loop);
  }
  return loops;
}

const inside = ([x, y], l) => l.reduce((c, [a, b], i) => { const [u, v] = l[(i + 1) % l.length]; return b > y !== v > y && x < ((u - a) * (y - b)) / (v - b) + a ? !c : c; }, false);
export const area = (p) => p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0) / 2;

/* ---------- Encre ---------- */

// Bruit lu dans une table : même dessin à chaque ouverture, et rapide au téléphone.
const RND = new Float32Array(65536);
for (let i = 0, s = 1; i < RND.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; RND[i] = s / 4294967296 - 0.5; }
function noise(x, y, seed) {
  x += seed * 37.3 + 1000; y += seed * 91.7 + 1000;
  const i = x | 0, j = y | 0, f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  const a = (j & 255) << 8, b = ((j + 1) & 255) << 8, k = i & 255, l = (i + 1) & 255;
  return (RND[a + k] * (1 - u) + RND[a + l] * u) * (1 - v) + (RND[b + k] * (1 - u) + RND[b + l] * u) * v;
}

export const DEFAULTS = {
  layout: 'cercle', count: 14, detail: 1, tilt: 0, symmetry: 'mixte', voices: 3, plaque: 'arrangee',
  weight: 0.34, grain: 0.5, fine: 0.5, weld: true, gap: 0.06, relief: 0.5, ink: 'noir', cm: 25, code: 0,
};

/** Écart entre deux lignes voisines, d'axe en axe, en nombre de traits fins : en dessous, l'encre finirait par se rejoindre. */
export const AIR = 3;
const PAD = 0.12, SPILL = 0.07;
const cache = new Map();

/** Flou en deux passes de moyenne glissante : arrondit les angles et soude ce qui se touche presque. */
function soften(F, W, r) {
  let a = F;
  for (let pass = 0; pass < 4; pass++) {
    const b = new Float32Array(W * W), dx = pass % 2 ? W : 1, dy = pass % 2 ? 1 : W;
    for (let j = 0; j < W; j++) {
      const at = (i) => a[j * dy + Math.max(0, Math.min(W - 1, i)) * dx];
      let s = 0;
      for (let i = -r; i <= r; i++) s += at(i);
      for (let i = 0; i < W; i++) { b[j * dy + i * dx] = s / (2 * r + 1); s += at(i + r + 1) - at(i - r); }
    }
    a = b;
  }
  return a;
}

/** Distance (en cases) à la cellule fermée la plus proche, ou null si le motif n'en a presque pas. */
function fromCells(F, W) {
  const out = new Uint8Array(W * W), D = new Float32Array(W * W).fill(1e6), todo = [0];
  out[0] = 1;
  while (todo.length) {
    const q = todo.pop(), x = q % W;
    for (const o of [x ? q - 1 : -1, x < W - 1 ? q + 1 : -1, q - W, q + W]) if (o >= 0 && o < out.length && !out[o] && F[o] <= 0) { out[o] = 1; todo.push(o); }
  }
  let cells = 0;
  for (let q = 0; q < D.length; q++) if (!out[q] && F[q] <= 0) { D[q] = 0; cells++; }
  if (cells < 0.05 * W * W) return null;
  const relax = (q, o, d) => { if (D[o] + d < D[q]) D[q] = D[o] + d; };
  for (let y = 1; y < W - 1; y++) for (let x = 1; x < W - 1; x++) { const q = y * W + x; relax(q, q - 1, 1); relax(q, q - W, 1); relax(q, q - W - 1, 1.41); relax(q, q - W + 1, 1.41); }
  for (let y = W - 2; y; y--) for (let x = W - 2; x; x--) { const q = y * W + x; relax(q, q + 1, 1); relax(q, q + W, 1); relax(q, q + W + 1, 1.41); relax(q, q + W - 1, 1.41); }
  return D;
}

/**
 * Dépôt de sable d'un motif de `mm` millimètres de côté, tracé avec un trait de `pen` mm. Boucles en « côtés de motif », centrées sur 0.
 * Le sable forme un cordon le long des lignes immobiles et s'entasse aux croisements. On garde le réseau de
 * cellules fermées et de courts bras autour, on arrondit le tout, puis on laisse un peu de poussière.
 */
function sand(tile, p, mm, pen) {
  const n = p.quick ? 60 : Math.round(Math.max(80, Math.min(150, mm / 0.2)));
  const key = [tile.t, tile.pk.slice(0, 6).join(), p.detail, p.tilt, p.symmetry, p.voices, p.plaque, p.weight, p.grain, p.fine, n, Math.round(mm * 4), Math.round(pen * 50)].join('|');
  if (cache.has(key)) return cache.get(key);
  if (cache.size > 600) cache.clear();
  const g = Math.round(n * (1 + 2 * PAD)) + 1, h = (g - 1) / (1 + 2 * PAD), half = pen / mm / 2;
  const u = vibration(tile.pk, p, g, PAD, 1 / (2 * half + ((AIR - 1) * p.fine) / mm)), seed = Math.round(tile.t * 100) % 997;
  let e = 0;
  for (const v of u) e += v * v;
  const heap = 0.42 * p.weight * Math.sqrt(e / u.length), thin = Math.min(1, p.fine / 2 / mm / half);
  const W = Math.round(n * (1 + 2 * SPILL)) + 3, wob = p.grain * 0.15;
  let F = new Float32Array(W * W);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const x = (i - 1) / n - SPILL, y = (j - 1) / n - SPILL;
    const X = (x + PAD + (noise(x * 4, y * 4, seed) + noise(x * 11, y * 11, seed + 5) * 0.4) * wob) * h;
    const Y = (y + PAD + (noise(x * 4, y * 4, seed + 1) + noise(x * 11, y * 11, seed + 6) * 0.4) * wob) * h;
    const a = Math.max(1, Math.min(g - 3, X | 0)), b = Math.max(1, Math.min(g - 3, Y | 0)), dx = X - a, dy = Y - b, o = b * g + a;
    const p0 = u[o], p1 = u[o + 1], p2 = u[o + g], p3 = u[o + g + 1];
    const v = Math.abs((p0 * (1 - dx) + p1 * dx) * (1 - dy) + (p2 * (1 - dx) + p3 * dx) * dy);
    const slope = Math.hypot((p1 - p0) * (1 - dy) + (p3 - p2) * dy, (p2 - p0) * (1 - dx) + (p3 - p1) * dx) * h;
    const lump = Math.max(thin, 1 + p.grain * (2.6 * noise(x * 12, y * 12, seed + 2) + 1.4 * noise(x * 24, y * 24, seed + 7)));
    const edge = Math.min(x, 1 - x, y, 1 - y) + 0.1 * noise(x * 4.3, y * 4.3, seed + 3);
    F[j * W + i] = Math.max(-1.5, Math.min(1.5, 3 * (1 - v / (half * slope * lump + heap * lump + 1e-9)))) - Math.max(0, 0.02 - edge) * 40;
  }
  const real = p.plaque === 'fidele', D = real ? null : fromCells(F, W), r = Math.max(1, Math.round(half * n * 0.4));
  if (D) for (let q = 0; q < F.length; q++) {
    const arm = (2 * half + 0.12 + 0.16 * noise((q % W) / n * 5, ((q / W) | 0) / n * 5, seed + 8)) * n;
    F[q] = Math.max(-1.5, Math.min(F[q], (arm - D[q]) * 0.8));
  }
  F = soften(F, W, r);
  const gritty = Math.max(1.3, (p.fine * n) / mm);
  if (p.grain) for (let q = 0; q < F.length; q++) {
    const i = q % W, j = (q / W) | 0, dust = Math.max(0, noise((i / n) * 5, (j / n) * 5, seed + 9) - 0.12);
    F[q] += p.grain * noise(i / gritty, j / gritty, seed + 4) * (0.5 + 9 * dust);
  }
  // Un trou plus petit que le trait se boucherait dans la peau. On ne garde que ce qui tient au réseau : ni miettes, ni anneaux flottants.
  const all = contours(F, W, W).map((l) => ({ l, s: area(l) / (n * n) })), main = all.reduce((b, o) => (Math.abs(o.s) > Math.abs(b.s) ? o : b), { s: 0 });
  const stray = all.filter((o) => o !== main && o.s * main.s > 0 && !(Math.abs(o.s) > 0.012 && inside(o.l[0], main.l)));
  const kept = all.filter((o) => (real ? Math.abs(o.s) > (1.3 * p.fine / mm) ** 2 : o === main || (!stray.includes(o) && inside(o.l[0], main.l) && Math.abs(o.s) > (1.3 * p.fine / mm) ** 2 && !stray.some((q) => inside(o.l[0], q.l))))).map((o) => o.l);
  // Recentré, plus grande dimension dans le sens de la chaîne : les voisins se touchent toujours.
  const xs = kept.flat().map((q) => q[0]), ys = kept.flat().map((q) => q[1]), lo = (a) => a.reduce((m, v) => Math.min(m, v), 1e9), hi = (a) => a.reduce((m, v) => Math.max(m, v), -1e9);
  const [x0, x1, y0, y1] = [lo(xs), hi(xs), lo(ys), hi(ys)], turn = y1 - y0 > x1 - x0, k = 1.06 / Math.max(x1 - x0, y1 - y0, n * 0.6), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const loops = kept.map((l) => l.map(([x, y]) => (turn ? [(y - cy) * k, (cx - x) * k] : [(x - cx) * k, (y - cy) * k])));
  cache.set(key, loops);
  return loops;
}

/* ---------- Mise en page ---------- */

/** Place chaque motif : centre, angle et côté, en « côtés de motif ». */
export function place(tiles, p) {
  const N = tiles.length, grid = p.layout === 'grille', apart = grid || !p.weld;
  const size = tiles.map((t) => 1 + p.relief * ((tiles.filter((o) => o.v < t.v).length / Math.max(1, N - 1)) * 1.1 - 0.62));
  const step = (a, b) => (a + b) / 2 + (apart ? p.gap * 2 : -0.1 * Math.min(a, b));
  if (grid) {
    const cols = Math.max(1, Math.round(Math.sqrt(N * 0.8))), cell = Math.max(...size) + p.gap * 2;
    return size.map((s, i) => ({ x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell, a: Math.PI / 2, s }));
  }
  const at = [0];
  for (let i = 1; i < N; i++) at.push(at[i - 1] + step(size[i - 1], size[i]));
  if (p.layout === 'ligne') return size.map((s, i) => ({ x: at[i], y: 0, a: 0, s }));
  if (p.layout === 'colonne') return size.map((s, i) => ({ x: 0, y: at[i], a: Math.PI / 2, s }));
  if (p.layout === 'cercle') {
    const total = at[N - 1] + step(size[N - 1], size[0]), R = Math.max(total / (2 * Math.PI), 0.75);
    return size.map((s, i) => { const th = (at[i] / total) * 2 * Math.PI - Math.PI / 2; return { x: Math.cos(th) * R, y: Math.sin(th) * R, a: th + Math.PI / 2, s }; });
  }
  const pitch = (Math.max(...size) + 0.12) / (2 * Math.PI), R0 = 0.95;
  let th = 0, run = 0;
  return size.map((s, i) => {
    for (; run < at[i]; run += 0.02) th += 0.02 / Math.hypot(R0 + pitch * th, pitch);
    const R = R0 + pitch * th;
    return { x: Math.cos(th) * R, y: Math.sin(th) * R, a: th + Math.PI / 2 - Math.atan2(pitch, R), s };
  });
}

/** Lignes qu'un motif doit pouvoir montrer sur sa largeur : 6 suffisent, sauf pour les aigus de la plaque fidèle. */
export const busy = (tiles, p) => (p.plaque === 'fidele' ? Math.max(6, ...tiles.map((t) => Math.sqrt(loudest(t.pk, p.tilt) / STEEL))) : 6);

/** Dessin complet : boucles, zones cliquables, cadre, et côté réel du plus petit motif en mm. */
export function compose(tiles, params) {
  const p = { ...DEFAULTS, ...params };
  if (!tiles.length) return { loops: [], zones: [], box: [0, 0, 1, 1], least: 0 };
  if (p.code) { const art = compose(tiles, { ...p, code: 0, cm: within(p) }); return art.loops.length ? collar(art, p) : art; }
  const spots = place(tiles, p);
  const put = ({ x, y, a, s }) => { const c = Math.cos(a) * s, d = Math.sin(a) * s; return ([u, v]) => [x + u * c - v * d, y + u * d + v * c]; };
  const zones = spots.map((o) => [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(put(o)));
  const xs = zones.flat().map((q) => q[0]), ys = zones.flat().map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const box = [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0], { k } = realSize(box, p.cm);
  const pen = 0.13 * p.weight * k; // presque le même trait partout, quelle que soit la taille du motif
  const loops = spots.flatMap((o, i) => sand(tiles[i], p, k * o.s, Math.max(p.fine, pen * Math.sqrt(o.s))).map((l) => l.map(put(o))));
  if (!loops.length) return { loops, zones, box, least: 0 };
  // La taille annoncée est celle de l'encre, sans la marge vide autour des formes rondes.
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of loops.flat()) { l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); b = Math.max(b, y); }
  const ink = [l, t, r - l, b - t];
  return { loops, zones, box: ink, least: realSize(ink, p.cm).k * Math.min(...spots.map((o) => o.s)) };
}

/** Image miroir, pour les stencils qui se retournent au transfert. */
export const mirror = (art) => ({ ...art, loops: art.loops.map((l) => l.map(([x, y]) => [-x, y])), box: [-art.box[0] - art.box[2], ...art.box.slice(1)] });

/** Les motifs voisins se chevauchent : à remplir en « nonzero », pour que l'encre s'ajoute. */
export function toPath(loops, k = 100, dx = 0, dy = 0) {
  const r = (v) => Math.round(v * 10) / 10;
  return loops.map((l) => 'M' + l.map(([x, y]) => `${r((x + dx) * k)} ${r((y + dy) * k)}`).join('L') + 'Z').join('');
}

/* ---------- Exports ---------- */

/** Retire les points d'une ligne qui n'en écartent aucun de plus de `tol`. */
function thinOut(l, tol) {
  const keep = new Uint8Array(l.length), todo = [[0, l.length - 1]];
  keep[0] = keep[l.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop(), [ax, ay] = l[a], dx = l[b][0] - ax, dy = l[b][1] - ay, len = dx * dx + dy * dy;
    let far = tol, at = 0;
    for (let i = a + 1; i < b; i++) {
      const r = len ? Math.max(0, Math.min(1, ((l[i][0] - ax) * dx + (l[i][1] - ay) * dy) / len)) : 0, d = Math.hypot(l[i][0] - ax - r * dx, l[i][1] - ay - r * dy);
      if (d > far) { far = d; at = i; }
    }
    if (at) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return l.filter((_, i) => keep[i]);
}

/** Contours en courbes de Bézier, à retoucher dans un logiciel de dessin. `tol` : écart permis, dans l'unité de sortie. */
export function toCurves(loops, k = 100, dx = 0, dy = 0, tol = 0.03) {
  const r = (v) => Math.round(v * 100) / 100;
  return loops.map((loop) => {
    const l = loop.map(([x, y]) => [(x + dx) * k, (y + dy) * k]), p = thinOut([...l, l[0]], tol).slice(0, -1), n = p.length;
    if (n < 3) return '';
    // Tangente parallèle à la corde des deux voisins, poignées au tiers du segment : jamais de boucle ni de dépassement.
    const way = p.map((_, i) => { const [a, b] = p[(i + n - 1) % n], [c, d] = p[(i + 1) % n], m = Math.hypot(c - a, d - b) || 1; return [(c - a) / m, (d - b) / m]; });
    return `M${r(p[0][0])} ${r(p[0][1])}` + p.map(([x, y], i) => {
      const j = (i + 1) % n, [X, Y] = p[j], t = Math.hypot(X - x, Y - y) / 3;
      return `C${r(x + way[i][0] * t)} ${r(y + way[i][1] * t)} ${r(X - way[j][0] * t)} ${r(Y - way[j][1] * t)} ${r(X)} ${r(Y)}`;
    }).join('') + 'Z';
  }).join('');
}

export const INKS = { noir: ['#0b0b0c', '#ffffff'], stencil: ['#3f2fb5', '#ffffff'], negatif: ['#ffffff', '#0b0b0c'] };

/** Taille réelle en mm : `cm` est la plus grande dimension du dessin. */
export function realSize(box, cm) {
  const k = (cm * 10) / Math.max(box[2], box[3]);
  return { k, w: box[2] * k, h: box[3] * k };
}

export function toSVG(art, { cm, ink }, margin = 5, background = true) {
  const { k, w, h } = realSize(art.box, cm), W = w + 2 * margin, H = h + 2 * margin, r = (v) => Math.round(v * 100) / 100;
  // Unités internes au dixième de mm, pour garder des coordonnées courtes.
  const d = toCurves(art.loops, k * 10, -art.box[0] + margin / k, -art.box[1] + margin / k, 0.3);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r(W)}mm" height="${r(H)}mm" viewBox="0 0 ${r(W * 10)} ${r(H * 10)}">` +
    (background ? `<rect width="100%" height="100%" fill="${INKS[ink][1]}"/>` : '') +
    `<path fill="${INKS[ink][0]}" d="${d}"/></svg>`;
}

/** Répartition sur des feuilles A4 : 10 mm de marge, 10 mm de recouvrement, 8 mm en bas pour la règle. */
export function sheets(w, h) {
  const fit = (W, H) => {
    const uw = W - 20, uh = H - 28, nx = Math.max(1, Math.ceil((w - 10) / (uw - 10))), ny = Math.max(1, Math.ceil((h - 10) / (uh - 10)));
    return { W, H, uw, uh, nx, ny, count: nx * ny };
  };
  const tall = fit(210, 297), wide = fit(297, 210);
  return wide.count < tall.count ? wide : tall;
}

const comma = (v, d = 1) => v.toFixed(d).replace('.', ',');
/** Texte PDF : ASCII seulement, accents en octal, parenthèses protégées. */
const pdfText = (s) => s.replace(/[()\\]/g, '\\$&').replace(/[^\x00-\x7f]/g, (c) => '\\' + (c.charCodeAt(0) & 255).toString(8).padStart(3, '0'));

/**
 * PDF vectoriel à la taille réelle, sur autant de feuilles A4 qu'il faut, avec repères d'assemblage et règle de contrôle.
 * `note` ({ count, passage, flip }) ajoute en tête la fiche de consignes pour le tatoueur.
 */
export function toPDF(art, { cm, ink, fine }, note) {
  const { k, w, h } = realSize(art.box, cm), S = sheets(w, h), n = (v) => (v * (72 / 25.4)).toFixed(2);
  const rgb = (c) => [1, 3, 5].map((i) => (parseInt(c.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');
  const pen = art.loops.map((l) => l.map(([x, y], i) => `${n((x - art.box[0]) * k)} ${n((art.box[1] - y) * k)} ${i ? 'l' : 'm'}`).join('\n') + '\nh');
  const form = [ink === 'negatif' ? `${rgb(INKS[ink][1])} rg ${n(-5)} ${n(-h - 5)} ${n(w + 10)} ${n(h + 10)} re f` : '', `${rgb(INKS[ink][0])} rg`, ...pen, 'f'].join('\n');
  const left = (S.uw + (S.nx - 1) * (S.uw - 10) - w) / 2, top = (S.uh + (S.ny - 1) * (S.uh - 10) - h) / 2;
  const line = (x, y, X, Y) => `${n(x)} ${n(y)} m ${n(X)} ${n(Y)} l S`, cross = (x, y) => line(x - 3, y, x + 3, y) + ' ' + line(x, y - 3, x, y + 3);
  const text = (x, y, s, size = 8) => `BT /F ${size} Tf ${n(x)} ${n(y)} Td (${pdfText(s)}) Tj ET`;
  const pages = Array.from({ length: S.count }, (_, i) => {
    const c = i % S.nx, r = Math.floor(i / S.nx), marks = [], T = S.H - 10;
    for (const y of [T - 15, T - S.uh + 15]) { if (c) marks.push(cross(15, y)); if (c < S.nx - 1) marks.push(cross(5 + S.uw, y)); }
    for (const x of [25, S.uw - 5]) { if (r) marks.push(cross(x, T - 5)); if (r < S.ny - 1) marks.push(cross(x, T - S.uh + 5)); }
    return [`q ${n(10)} ${n(T - S.uh)} ${n(S.uw)} ${n(S.uh)} re W n 1 0 0 1 ${n(10 + left - c * (S.uw - 10))} ${n(T - top + r * (S.uh - 10))} cm /A Do Q`,
      '0.45 G 0.45 g 0.4 w', ...marks, line(10, 10, 60, 10), line(10, 8.5, 10, 11.5), line(60, 8.5, 60, 11.5),
      text(63, 9, `5 cm : vérifie à la règle. Sinon, réimprime à 100 %.${S.count > 1 ? `   Feuille ${i + 1} sur ${S.count}` : ''}`)].join('\n');
  });
  if (note) {
    // Aperçu réduit dans 170 × 130 mm, puis les mesures et les consignes.
    const z = Math.min(1, 170 / w, 130 / h), x = 20, y = 262, rows = [
      ['Taille réelle', `${comma(w / 10)} x ${comma(h / 10)} cm`],
      ['Trait le plus fin', `${comma(fine)} mm`],
      ['Plus petit motif', `${Math.round(art.least)} mm`],
      ['Motifs', `${note.count}, dans l'ordre du morceau`],
      ...(note.passage ? [['Passage', note.passage]] : []),
      ...(art.gap ? [['Points autour', '64, petits ou gros : ils codent la chanson']] : []),
      ['Sens', note.flip ? 'dessin en miroir' : "dessin à l'endroit"],
    ], ask = [
      `Les ${S.count > 1 ? `${S.count} feuilles suivantes sont` : 'La feuille suivante est'} à la taille réelle. Imprime à 100 %, sans ajuster à la page.`.replace('Les La', 'La'),
      'Vérifie la règle de 5 cm en bas de la feuille avant de faire le stencil.',
      'Tu peux épaissir un trait ou fermer un petit trou. Garde les motifs dans cet ordre : il suit la chanson.',
      ...(art.gap ? ['Garde les 64 points à leur place et à leur taille. Sans eux, la chanson ne se retrouve plus.'] : []),
      'Taille, emplacement et finesse sont à valider ensemble avant de tatouer.',
    ];
    const foot = y - h * z - 14;
    pages.unshift(['0.1 g', text(x, 277, 'Fiche pour le tatoueur', 18), `q ${z.toFixed(5)} 0 0 ${z.toFixed(5)} ${n(x + (170 - w * z) / 2)} ${n(y)} cm /A Do Q`, '0.1 g 0.75 G 0.4 w',
      ...rows.flatMap(([a, b], i) => [line(x, foot - i * 8 + 5.4, 190, foot - i * 8 + 5.4), text(x, foot - i * 8, a, 10), text(x + 50, foot - i * 8, b, 10)]),
      ...ask.map((s, i) => text(x, foot - rows.length * 8 - 6 - i * 6.5, `${i + 1}. ${s}`, 9.5))].join('\n'));
  }
  const stream = (dict, s) => `<<${dict}/Length ${s.length}>>stream\n${s}\nendstream`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${pages.map((_, i) => `${5 + 2 * i} 0 R`).join(' ')}]/Count ${pages.length}>>`,
    stream(`/Type/XObject/Subtype/Form/BBox[${n(-20)} ${n(-h - 20)} ${n(w + 20)} ${n(20)}]/Resources<<>>`, form),
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>',
    ...pages.flatMap((s, i) => [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${note && !i ? `${n(210)} ${n(297)}` : `${n(S.W)} ${n(S.H)}`}]/Contents ${6 + 2 * i} 0 R/Resources<</XObject<</A 3 0 R>>/Font<</F 4 0 R>>>>>>`, stream('', s)])];
  let out = '%PDF-1.4\n';
  const off = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const x = out.length, N = objs.length + 1;
  return out + `xref\n0 ${N}\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${N}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
}

/* ---------- Morceau de démonstration ---------- */

/** Petite pièce originale synthétisée, pour que l'outil s'ouvre avec un vrai son. */
export function demoSong() {
  const beat = 0.5, chords = [[45, 60, 64, 67, 71], [41, 57, 60, 64, 69], [48, 55, 64, 67, 74], [43, 59, 62, 67, 69], [38, 57, 62, 65, 72], [45, 60, 64, 69, 76], [41, 60, 65, 69, 72], [40, 56, 62, 64, 71]];
  const pcm = new Float32Array(Math.ceil(SR * (chords.length * 6 * beat + 1.5)));
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const note = (t, m, len, vol, parts) => {
    const a = Math.floor(t * SR), n = Math.min(pcm.length - a, Math.floor(len * SR));
    for (let i = 0; i < n; i++) {
      const s = i / SR, env = Math.min(1, s / 0.012) * Math.exp((-2.6 * s) / len) * Math.min(1, (n - i) / 900);
      let v = 0;
      parts.forEach((g, h) => { v += g * Math.sin(2 * Math.PI * hz(m) * (h + 1) * s); });
      pcm[a + i] += v * env * vol;
    }
  };
  chords.forEach((c, b) => {
    const t = b * 6 * beat;
    note(t, c[0], 3, 0.3, [1, 0.45, 0.2]);
    [1, 2, 3, 4, 3, 2].forEach((k, i) => note(t + i * beat, c[k] + (b > 3 && i % 2 ? 12 : 0), 1.3, 0.2, [1, 0.35, 0.22, 0.1]));
    note(t + 2 * beat, c[4] + 12, 2, 0.1, [1, 0.1, 0.3]);
  });
  let max = 0;
  for (const v of pcm) max = Math.max(max, Math.abs(v));
  return pcm.map((v) => (v / max) * 0.85);
}

export function toWAV(pcm) {
  const b = new DataView(new ArrayBuffer(44 + pcm.length * 2)), str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, SR, true); b.setUint32(28, SR * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, pcm.length * 2, true);
  pcm.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return b.buffer;
}
