// Relit les notes d'un tatouage : chaque motif de la photo est comparé aux figures de la plaque fidèle, demi-ton par demi-ton.
import { compose, DEFAULTS } from './engine.js';

const N = 32, LOW = 32, HIGH = 104; // points par côté ; notes MIDI, de 52 à 3322 Hz
// ponytail: les 4 demi-tons au-dessus (jusqu'à 4200 Hz) ne sont pas lus : les ajouter fait passer de 40 à 35 notes justes sur 42. Vues plus fines si une chanson en a besoin.
export const WIDE = 1.6, P = 96; // l'extrait lu autour d'un motif, en côtés de motif et en points
const NAMES = ['do', 'do♯', 'ré', 'ré♯', 'mi', 'fa', 'fa♯', 'sol', 'sol♯', 'la', 'la♯', 'si'];
export const hertz = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const named = (midi) => NAMES[midi % 12] + (Math.floor(midi / 12) - 2); // la3 = 440 Hz

/** Boucles d'encre → image W×H, 1 dans l'encre. `at` place un point du dessin dans l'image. */
export function stamp(loops, W, H, at) {
  const out = new Float32Array(W * H), rows = Array.from({ length: H }, () => []);
  for (const l of loops) {
    const q = l.map(at);
    q.forEach(([a, b], i) => {
      let [c, d] = q[(i + 1) % q.length];
      if (b > d) [a, b, c, d] = [c, d, a, b];
      for (let y = Math.max(0, Math.ceil(b - 0.5)); y < Math.min(H, d - 0.5); y++) rows[y].push(a + ((y + 0.5 - b) / (d - b)) * (c - a));
    });
  }
  rows.forEach((r, y) => { r.sort((a, b) => a - b); for (let i = 0; i + 1 < r.length; i += 2) out.fill(1, y * W + Math.max(0, Math.round(r[i])), y * W + Math.max(0, Math.min(W, Math.round(r[i + 1])))); });
  return out;
}

export function blur(a, r) {
  for (let pass = 0; pass < 4; pass++) {
    const b = new Float32Array(P * P), dx = pass % 2 ? P : 1, dy = pass % 2 ? 1 : P;
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) { let s = 0; for (let k = -r; k <= r; k++) s += a[j * dy + Math.max(0, Math.min(P - 1, i + k)) * dx]; b[j * dy + i * dx] = s / (2 * r + 1); }
    a = b;
  }
  return a;
}

/** Un motif vu avec un petit décalage, zoom et angle, sans sa lumière moyenne ni son ombre, ramené à la longueur 1. */
export function view(a, dx, dy, zoom, turn) {
  const v = new Float32Array(N * N), c = (Math.cos(turn) * zoom * P) / WIDE, s = (Math.sin(turn) * zoom * P) / WIDE, h = (N - 1) / 2;
  let m = 0, gx = 0, gy = 0, e = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i - h) / N, y = (j - h) / N, X = Math.round(P / 2 + x * c - y * s + (dx * P) / WIDE), Y = Math.round(P / 2 + x * s + y * c + (dy * P) / WIDE);
    const w = a[Math.max(0, Math.min(P - 1, Y)) * P + Math.max(0, Math.min(P - 1, X))];
    v[j * N + i] = w; m += w; gx += w * x; gy += w * y;
  }
  const flat = (N * N * (N * N - 1)) / 12 / N ** 2; // Σx² sur la grille
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const q = j * N + i; v[q] -= m / (N * N) + (gx / flat) * ((i - h) / N) + (gy / flat) * ((j - h) / N); e += v[q] ** 2; }
  e = Math.sqrt(e) || 1;
  return v.map((w) => w / e);
}

let shapes = null;
/** Une figure propre par demi-ton, calculée une seule fois. */
function book() {
  const p = { ...DEFAULTS, plaque: 'fidele', layout: 'ligne', relief: 0, grain: 0, cm: 2 };
  shapes ??= Array.from({ length: HIGH - LOW + 1 }, (_, i) => view(blur(stamp(compose([{ t: 1, v: 1, pk: [[hertz(LOW + i), 1]] }], p).loops, P, P, ([x, y]) => [(x / WIDE + 0.5) * P, (y / WIDE + 0.5) * P]), 1), 0, 0, 1, 0));
  return shapes;
}

/** Compare l'emplacement n aux figures `book(n)`, avec de petits écarts de position, de taille et d'angle. */
export function scan(photo, spots, book) {
  return spots.map(({ x, y, a, s }, n) => {
    const all = book(n), c = (Math.cos(a) * s * WIDE) / P, d = (Math.sin(a) * s * WIDE) / P, best = new Float32Array(all.length).fill(-1), fine = 4;
    let peak = { top: -1 };
    let cut = new Float32Array(P * P);
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) for (let k = 0; k < fine * fine; k++) {
      const u = i - P / 2 + ((k % fine) + 0.5) / fine, v = j - P / 2 + (((k / fine) | 0) + 0.5) / fine;
      const X = Math.max(0, Math.min(photo.w - 1, Math.round(x + u * c - v * d))), Y = Math.max(0, Math.min(photo.h - 1, Math.round(y + u * d + v * c)));
      cut[j * P + i] += photo.a[Y * photo.w + X] / (fine * fine);
    }
    cut = blur(cut, 1);
    const look = (dx, dy, zoom, turn) => {
      const v = view(cut, dx, dy, zoom, turn);
      let top = -1;
      all.forEach((t, n) => { let r = 0; for (let q = 0; q < v.length; q++) r += v[q] * t[q]; if (r > best[n]) best[n] = r; if (r > top) top = r; });
      const seen = { dx, dy, top };
      if (top > peak.top) peak = seen;
      return seen;
    };
    // D'abord la position, puis zoom et angle autour des trois meilleures.
    const near = [];
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) near.push(look(dx * 0.05, dy * 0.05, 1, 0));
    near.sort((p, q) => q.top - p.top).slice(0, 3).forEach((o) => { for (const zoom of [0.86, 0.93, 1, 1.07, 1.14]) for (const turn of [-0.12, -0.06, 0, 0.06, 0.12]) for (const [ex, ey] of [[0, 0], [0.025, 0], [-0.025, 0], [0, 0.025], [0, -0.025]]) look(o.dx + ex, o.dy + ey, zoom, turn); });
    const top = best.indexOf(Math.max(...best)), rival = Math.max(...best.filter((_, i) => Math.abs(i - top) > 1));
    const ex = peak.dx * s, ey = peak.dy * s;
    return { midi: LOW + top, sure: best[top] - rival > 0.06, score: best[top], x: x + ex * Math.cos(a) - ey * Math.sin(a), y: y + ex * Math.sin(a) + ey * Math.cos(a) };
  });
}

/** Déplacement, angle et zoom communs qui amènent le gabarit sur les motifs reconnus. */
export function settle(spots, found) {
  const pairs = spots.map((o, i) => [o, found[i]]).filter(([, f]) => f.sure);
  if (pairs.length < 3) return spots;
  const mean = (k, j) => pairs.reduce((t, p) => t + p[j][k], 0) / pairs.length, [mx, my, nx, ny] = [mean('x', 0), mean('y', 0), mean('x', 1), mean('y', 1)];
  let c = 0, d = 0, e = 0;
  for (const [o, f] of pairs) { const x = o.x - mx, y = o.y - my, u = f.x - nx, v = f.y - ny; c += x * u + y * v; d += x * v - y * u; e += x * x + y * y; }
  c /= e; d /= e;
  return spots.map((o) => ({ x: nx + (o.x - mx) * c - (o.y - my) * d, y: ny + (o.x - mx) * d + (o.y - my) * c, a: o.a + Math.atan2(d, c), s: o.s * Math.hypot(c, d) }));
}

/**
 * @param {{a: ArrayLike<number>, w: number, h: number}} photo 1 = noir, 0 = blanc
 * @param {{x: number, y: number, a: number, s: number}[]} spots centre, angle et côté de chaque motif, en points de la photo
 * @returns {{midi: number, sure: boolean, score: number}[]} une note par motif, `sure` si aucune autre figure ne lui ressemble autant
 */
export function decode(photo, spots) {
  const all = () => book(), first = scan(photo, spots, all), again = scan(photo, settle(spots, first), all);
  return first.map((f, i) => { const { midi, sure, score } = again[i].score > f.score ? again[i] : f; return { midi, sure, score }; });
}

/** Faux si l'image n'est sans doute pas un dessin relisible : peau vide et autres images restent sous 0,40, les photos difficiles au-dessus de 0,52. */
export const readable = (got) => got.map((g) => g.score).sort((a, b) => a - b)[got.length >> 1] > 0.45;

/** Seconde où commence chaque note. Le dessin ne garde pas le rythme : elles durent toutes pareil. */
export const BEAT = 0.5;
/** Les notes l'une après l'autre, au son d'une petite cloche. */
export function tune(midis, sr) {
  const out = new Float32Array(Math.ceil((midis.length * BEAT + 1.2) * sr));
  midis.forEach((m, i) => {
    const f = 2 * Math.PI * hertz(m), from = Math.round(i * BEAT * sr);
    for (let q = 0; q < 1.5 * sr && from + q < out.length; q++) {
      const t = q / sr, hit = Math.min(1, t / 0.006);
      out[from + q] += 0.3 * hit * (Math.sin(f * t) * Math.exp(-3.5 * t) + 0.5 * Math.sin(2 * f * t) * Math.exp(-5 * t) + 0.25 * Math.sin(3 * f * t) * Math.exp(-8 * t));
    }
  });
  return out;
}
