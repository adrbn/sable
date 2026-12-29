// Sable en mouvement : des grains qui quittent les zones qui vibrent et s'arrêtent sur les lignes calmes.
import { percentile } from './engine.js';

export const GRID = 72;
const MANY = 14000;
const grains = Float32Array.from({ length: MANY * 2 }, () => Math.random());

/** Fait avancer les grains de `steps` pas sur la plaque F (GRID × GRID). */
export function sift(F, steps) {
  const at = (x, y) => {
    const X = Math.max(0, Math.min(GRID - 1.001, x)), Y = Math.max(0, Math.min(GRID - 1.001, y)), i = X | 0, j = Y | 0, a = X - i, b = Y - j, o = j * GRID + i;
    return (F[o] * (1 - a) + F[o + 1] * a) * (1 - b) + (F[o + GRID] * (1 - a) + F[o + GRID + 1] * a) * b;
  };
  const rest = percentile(F, 0.17); // sous ce seuil la plaque est calme : le grain n'y fait que frémir
  for (let s = 0; s < steps; s++) for (let i = 0; i < grains.length; i += 2) {
    const x = grains[i] * (GRID - 1), y = grains[i + 1] * (GRID - 1), v = Math.min(1.5, at(x, y));
    if (v < rest) { for (const q of [i, i + 1]) grains[q] = Math.max(0, Math.min(1, grains[q] + (Math.random() - 0.5) * 0.008)); continue; }
    const gx = at(x + 1, y) - at(x - 1, y), gy = at(x, y + 1) - at(x, y - 1), len = Math.hypot(gx, gy) || 1, k = 0.016 * v;
    const X = grains[i] - (gx / len) * k + (Math.random() - 0.5) * 0.035 * v, Y = grains[i + 1] - (gy / len) * k + (Math.random() - 0.5) * 0.035 * v;
    grains[i] = X < 0 || X > 1 ? Math.random() : X; grains[i + 1] = Y < 0 || Y > 1 ? Math.random() : Y;
  }
}

/** Dessine la plaque dans un carré de côté `side`, dont le coin est en (x, y). */
export function drawPlate(g, x, y, side) {
  const m = side * 0.027, dot = side / 300, span = side - 2 * m - dot;
  g.fillStyle = '#000'; g.fillRect(x, y, side, side);
  g.fillStyle = '#e9dcc0';
  for (let i = 0; i < grains.length; i += 2) g.fillRect(x + m + (1 - grains[i + 1]) * span, y + m + grains[i] * span, dot, dot);
}
