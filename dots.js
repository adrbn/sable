// Collier de points autour du dessin : il porte le numéro de la chanson, pour que n'importe qui la retrouve sur une photo.
// Toujours 64 points. Gros = 1, petit = 0. Le code BCH (64, 36) répare plusieurs points mal lus ou cachés.
const N = 64, K = 36, ID = 32; // 32 bits de numéro, 4 bits à zéro qui servent de contrôle
const G = 0o1033500423; // polynôme générateur du BCH (63, 36), 5 erreurs réparables
const MASK = [0x9d3a6c17, 0x52e8b3c6]; // casse les suites de points égaux, et les rotations qui ressembleraient à un autre code
const veil = Array.from({ length: N }, (_, i) => (MASK[i >> 5] >>> (31 - (i & 31))) & 1);

/** Lignes du code : un bit de donnée, ses 27 bits de contrôle, puis la parité. */
const ROWS = Array.from({ length: K }, (_, i) => {
  const row = new Uint8Array(N), rest = new Uint8Array(63);
  row[i] = rest[i] = 1;
  for (let j = i; j < K; j++) if (rest[j]) for (let b = 0; b <= 27; b++) rest[j + b] ^= Math.floor(G / 2 ** (27 - b)) & 1;
  for (let j = K; j < 63; j++) row[j] = rest[j];
  row[63] = row.reduce((s, v) => s ^ v, 0);
  return row;
});

/** @param {number} id numéro Apple du titre @returns {number[]} 64 bits, dans le sens des aiguilles d'une montre */
export function encode(id) {
  if (!Number.isInteger(id) || id < 1 || id >= 2 ** ID) throw new Error('Numéro de chanson invalide.');
  const out = [...veil];
  for (let i = 0; i < ID; i++) if (Math.floor(id / 2 ** (ID - 1 - i)) % 2) for (let j = 0; j < N; j++) out[j] ^= ROWS[i][j];
  return out;
}

const choose = (n, t) => { let s = 1, c = 1; for (let i = 1; i <= t; i++) { c = (c * (n - i + 1)) / i; s += c; } return s; };
/**
 * Retrouve le numéro, même si le premier point est inconnu ou la photo en miroir.
 * @param {number[]} soft 64 valeurs : positif = gros, négatif = petit, 0 = point caché
 * @returns {{id: number, odds: number}} numéro, ou 0 ; odds : log2 du nombre de colliers au hasard qui passeraient aussi bien
 */
export function decode(soft) {
  let best = { odds: 0, id: 0 };
  const seen = soft.filter((v) => v !== 0).length;
  for (let r = 0; r < 2 * N; r++) {
    const v = Array.from({ length: N }, (_, i) => soft[(((r < N ? i : -i) + r) % N + N) % N] * (veil[i] ? -1 : 1));
    // Les points les plus nets servent de base, les autres s'en déduisent ; on essaie ensuite un ou deux points faux dans la base.
    const order = v.map((_, i) => i).sort((a, b) => Math.abs(v[b]) - Math.abs(v[a])), rows = ROWS.map((q) => q.slice()), pivots = [];
    for (const c of order) {
      const n = pivots.length, at = rows.findIndex((q, i) => i >= n && q[c]);
      if (at < 0) continue;
      [rows[n], rows[at]] = [rows[at], rows[n]];
      rows.forEach((q, i) => { if (i !== n && q[c]) for (let j = 0; j < N; j++) q[j] ^= rows[n][j]; });
      pivots.push(c);
      if (pivots.length === K) break;
    }
    const base = new Uint8Array(N);
    pivots.forEach((c, i) => { if (v[c] > 0) for (let j = 0; j < N; j++) base[j] ^= rows[i][j]; });
    const none = new Uint8Array(N);
    for (let a = -1; a < K; a++) for (let b = a; b < (a < 0 ? 0 : K); b++) {
      const p = a < 0 ? none : rows[a], q = a < 0 || b === a ? none : rows[b];
      let wrong = 0;
      for (let j = 0; j < N && wrong < 6; j++) if (v[j] && (base[j] ^ p[j] ^ q[j]) !== (v[j] > 0 ? 1 : 0)) wrong++;
      if (wrong > 5) continue;
      const odds = Math.log2(choose(seen, wrong)) + ID + 7 - seen;
      if (odds >= best.odds) continue;
      const bit = (j) => base[j] ^ p[j] ^ q[j];
      if (bit(32) || bit(33) || bit(34) || bit(35)) continue;
      let id = 0;
      for (let j = 0; j < ID; j++) id = id * 2 + bit(j);
      if (id) best = { odds, id };
    }
  }
  return best;
}

/* ---------- Dessiner le collier ---------- */

const ROUND = ['cercle', 'spirale'], BIG = 1.7; // place réservée au plus gros point, en mm
const bend = ({ layout, cm }) => (layout === 'grille' ? Math.max(12, 1.5 * cm) : 12); // rayon des coins, en mm : assez doux pour qu'on suive les points
const away = (p) => (ROUND.includes(p.layout) ? 4.5 : 3 + 0.293 * bend(p)); // du dessin au centre des points ; l'arrondi rapproche les coins
/** Taille du dessin seul, quand le collier compte dans la taille demandée. */
export const within = (p) => Math.max(1, p.cm - (2 * (away(p) + BIG)) / 10);

/** Ajoute le collier. `gap` : écart entre deux points, en mm : sous 3,6 mm ils finiraient par se toucher. */
export function collar(art, p) {
  const { layout, cm, code } = p;
  const [x, y, w, h] = art.box, cx = x + w / 2, cy = y + h / 2, far = away(p), round = ROUND.includes(layout);
  const half = round ? Math.max(...art.loops.flat().map(([a, b]) => Math.hypot(a - cx, b - cy))) : Math.max(w, h) / 2, k = (cm * 10 - 2 * (far + BIG)) / (2 * half);
  const [W, H] = round ? [half, half].map((v) => v + far / k) : [w, h].map((v) => v / 2 + far / k), r = round ? W : Math.min(W, H, bend(p) / k);
  // Rectangle arrondi, parcouru dans le sens des aiguilles d'une montre depuis le haut ; c'est un cercle quand r vaut tout le côté.
  const sides = [[W - r, 0], [H - r, 1], [W - r, 2], [H - r, 3]], total = 4 * (W - r) + 4 * (H - r) + 2 * Math.PI * r, gap = total / N;
  const at = (s) => {
    let u = s;
    for (const [len, q] of [...sides, sides[0]]) {
      const turn = (q * Math.PI) / 2, spin = (a, b) => [cx + a * Math.cos(turn) - b * Math.sin(turn), cy + a * Math.sin(turn) + b * Math.cos(turn)], [A, B] = q % 2 ? [H, W] : [W, H];
      const from = s === u && q === 0 ? 0 : -len; // la première demi-longueur part du milieu du haut
      if (u <= len - from) return spin(from + u, -B);
      u -= len - from;
      if (u <= (Math.PI / 2) * r) return spin(A - r + r * Math.sin(u / r), -B + r - r * Math.cos(u / r));
      u -= (Math.PI / 2) * r;
    }
    return [cx, cy - H];
  };
  const big = Math.min(BIG, Math.max(1.1, 0.22 * gap * k)) / k;
  const dots = encode(code).map((bit, i) => { const [a, b] = at(i * gap), R = big * (bit ? 1 : 0.45); return Array.from({ length: 24 }, (_, j) => [a + R * Math.cos((j * Math.PI) / 12), b + R * Math.sin((j * Math.PI) / 12)]); });
  const m = (far + BIG) / k, box = round ? [cx - half - m, cy - half - m, 2 * (half + m), 2 * (half + m)] : [x - m, y - m, w + 2 * m, h + 2 * m];
  return { ...art, loops: [...art.loops, ...dots], box, gap: gap * k };
}

/* ---------- Lire le collier sur une photo ---------- */

/** Taches rondes et isolées, de diamètre voisin de `size` pixels ou moins. */
function specks({ a, w, h }, size) {
  const R = Math.round(size), sum = new Float64Array((w + 1) * (h + 1));
  for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) { s += a[j * w + i]; sum[(j + 1) * (w + 1) + i + 1] = sum[j * (w + 1) + i + 1] + s; } }
  const mean = (x, y, q) => { const l = Math.max(0, x - q), t = Math.max(0, y - q), r = Math.min(w, x + q + 1), b = Math.min(h, y + q + 1); return (sum[b * (w + 1) + r] - sum[t * (w + 1) + r] - sum[b * (w + 1) + l] + sum[t * (w + 1) + l]) / ((r - l) * (b - t)); };
  const on = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (mean(i, j, 1) - mean(i, j, R) > 0.035) on[j * w + i] = 1;
  const out = [], pile = new Int32Array(w * h);
  for (let o = 0; o < w * h; o++) {
    if (on[o] !== 1) continue;
    let n = 1, x0 = w, x1 = 0, y0 = h, y1 = 0, sx = 0, sy = 0;
    pile[0] = o; on[o] = 2;
    for (let q = 0; q < n; q++) {
      const p = pile[q], x = p % w, y = (p - x) / w;
      sx += x; sy += y; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (x && on[p - 1] === 1) { on[p - 1] = 2; pile[n++] = p - 1; } if (x < w - 1 && on[p + 1] === 1) { on[p + 1] = 2; pile[n++] = p + 1; }
      if (y && on[p - w] === 1) { on[p - w] = 2; pile[n++] = p - w; } if (y < h - 1 && on[p + w] === 1) { on[p + w] = 2; pile[n++] = p + w; }
    }
    const L = Math.max(x1 - x0, y1 - y0) + 1, S = Math.min(x1 - x0, y1 - y0) + 1;
    if (n < 5 || L > 1.7 * size || L > 3.2 * S || n < 0.45 * L * S) continue;
    // La quantité d'encre ne change pas avec le flou, contrairement au diamètre.
    const x = sx / n, y = sy / n, r = Math.ceil(L / 2 + 2), X = Math.round(x), Y = Math.round(y), rim = [];
    let ink = 0, c = 0;
    for (let v = -r - 2; v <= r + 2; v++) for (let u = -r - 2; u <= r + 2; u++) {
      const d = Math.hypot(u, v), i = X + u, j = Y + v;
      if (i < 0 || j < 0 || i >= w || j >= h || d > r + 2) continue;
      if (d > r) rim.push(a[j * w + i]); else { ink += a[j * w + i]; c++; }
    }
    rim.sort((p, q) => p - q);
    ink -= c * (rim[rim.length >> 1] ?? 0);
    if (ink > 0) out.push({ x, y, m: Math.log(ink) });
  }
  return out;
}

/** Suit les points de proche en proche. Un point caché laisse un trou de deux ou trois pas. */
function follow(near, from, to, max) {
  const chain = [from, to];
  let a = from, b = to, vx = to.x - from.x, vy = to.y - from.y, arc = 0;
  while (chain.length < max) {
    let next = null, hop = 1;
    const c = Math.cos(arc), s = Math.sin(arc), len = Math.hypot(vx, vy);
    let ux = vx * c - vy * s, uy = vx * s + vy * c, px = b.x, py = b.y;
    for (; hop <= 3 && !next; hop++) {
      px += ux; py += uy;
      [ux, uy] = [ux * c - uy * s, ux * s + uy * c];
      let top = 0.42 * len;
      for (const q of near(px, py, top)) { const d = Math.hypot(q.x - px, q.y - py); if (d < top && q !== b && q !== a) { top = d; next = q; } }
    }
    if (!next) return { chain, closed: false };
    hop--;
    for (let i = 1; i < hop; i++) chain.push(null);
    if (next === from) return { chain, closed: true };
    if (chain.includes(next)) return { chain, closed: false };
    const nx = (next.x - b.x) / hop, ny = (next.y - b.y) / hop, turn = Math.atan2(vx * ny - vy * nx, vx * nx + vy * ny);
    arc = Math.max(-0.6, Math.min(0.6, 0.5 * arc + 0.5 * turn));
    const l = 0.5 * len + 0.5 * Math.hypot(nx, ny), z = Math.hypot(nx, ny) || 1;
    vx = (nx / z) * l; vy = (ny / z) * l;
    a = b; b = next; chain.push(next);
  }
  return { chain, closed: false };
}

/** Gros ou petit, par rapport aux voisins : la lumière et la courbure du bras changent lentement. */
function weigh(chain) {
  return chain.map((q, i) => {
    if (!q) return 0;
    const near = [];
    for (let d = -9; d <= 9; d++) { const o = chain[(i + d + chain.length) % chain.length]; if (o) near.push(o.m); }
    near.sort((a, b) => a - b);
    const lo = near[Math.floor(near.length * 0.2)], hi = near[Math.ceil(near.length * 0.8) - 1];
    return Math.max(-1, Math.min(1, (2 * q.m - lo - hi) / (hi - lo + 0.2))) || 1e-6;
  });
}

/**
 * Cherche un collier dans la photo.
 * @param {{a: Float32Array, w: number, h: number}} photo 1 = noir, 0 = blanc
 * @returns {{id: number, dots: {x: number, y: number}[], step: number}|null} numéro, place des points, et écart entre deux points
 */
export function read(photo) {
  for (const size of [12, 20, 34, 56]) {
    const all = specks(photo, size), cell = size * 2, grid = new Map(), key = (i, j) => i * 4096 + j;
    if (all.length < 40 || all.length > 6000) continue;
    for (const q of all) { const c = key(Math.floor(q.x / cell), Math.floor(q.y / cell)); grid.set(c, [...(grid.get(c) || []), q]); }
    const near = (x, y, r) => { const out = []; for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++) out.push(...(grid.get(key(i, j)) || [])); return out; };
    const done = new Set();
    for (const p of all) {
      if (done.has(p)) continue;
      const close = near(p.x, p.y, 4 * cell).filter((q) => q !== p).map((q) => [Math.hypot(q.x - p.x, q.y - p.y), q]).sort((a, b) => a[0] - b[0]).slice(0, 6);
      for (const [, q] of close) {
        let { chain, closed } = follow(near, p, q, N + 3);
        if (!closed) { // le collier fait le tour du bras : on prolonge aussi dans l'autre sens
          const back = follow(near, q, p, N + 3).chain.slice(2).reverse();
          chain = [...back, ...chain];
        }
        if (chain.length < 50 || chain.length > N || (closed && chain.length !== N)) continue;
        chain.forEach((o) => o && done.add(o));
        // Un collier fermé de 64 points n'arrive pas par hasard ; une suite ouverte, si : il lui faut une lecture plus nette.
        const { id, odds } = decode([...weigh(chain), ...Array(N - chain.length).fill(0)]);
        if (id && odds < (closed ? -5 : -10)) { const dots = chain.filter(Boolean); return { id, dots, step: Math.hypot(p.x - q.x, p.y - q.y) }; }
      }
    }
  }
  return null;
}
