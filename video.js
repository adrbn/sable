// Film vertical 9:16, sans musique : la plaque joue le passage, chaque forme s'imprime sur une bande, puis le dessin entier apparaît.
import * as E from './engine.js';
import { GRID, sift, drawPlate } from './plate.js';

const W = 1080, H = 1920, LONGEST = 20, END = 4;
const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const PLATE = { x: 90, y: 230, side: 900 }, TAPE = { y: 1190, h: 290 }, SHEET = { w: 880, h: 1120, y: 880 };

const kind = () => (window.MediaRecorder && HTMLCanvasElement.prototype.captureStream ? TYPES.find((t) => MediaRecorder.isTypeSupported(t)) : '');
export const canFilm = () => !!kind();

const ease = (t) => 1 - (1 - Math.max(0, Math.min(1, t))) ** 4;

/** Prépare un dessin à poser image par image : seules les `n` premières formes sont visibles. */
function stamp(tiles, p, room) {
  const art = E.compose(tiles, p), [x, y, w, h] = art.box, k = room(w, h), ink = new Path2D(E.toPath(art.loops, k, -x - w / 2, -y - h / 2));
  const at = ([a, b]) => [(a - x - w / 2) * k, (b - y - h / 2) * k];
  const zones = art.zones.map((z) => z.map(at));
  return {
    mid: zones.map((z) => (z[0][0] + z[2][0]) / 2),
    draw(g, color, n) {
      if (n < 1) return;
      g.save();
      if (n < zones.length) {
        const clip = new Path2D();
        for (const z of zones.slice(0, n)) { // zone un peu élargie : les bras d'une forme dépassent sur sa voisine
          const cx = (z[0][0] + z[2][0]) / 2, cy = (z[0][1] + z[2][1]) / 2;
          z.forEach(([a, b], i) => clip[i ? 'lineTo' : 'moveTo'](cx + (a - cx) * 1.12, cy + (b - cy) * 1.12));
          clip.closePath();
        }
        g.clip(clip);
      }
      g.fillStyle = color; g.fill(ink);
      g.restore();
    },
  };
}

/**
 * Filme en direct dans `canvas`. `peaksAt(t)` donne les notes à l'instant t du morceau.
 * Rend { done, stop } : `done` donne le fichier, ou null si on a arrêté.
 */
export function film(canvas, { tiles, p, win, peaksAt }, onProgress) {
  Object.assign(canvas, { width: W, height: H });
  const g = canvas.getContext('2d', { alpha: false }), [ink, paper] = E.INKS[p.ink === 'negatif' ? 'noir' : p.ink];
  const span = win[1] - win[0], speed = Math.max(1, span / LONGEST), playing = span / speed, total = playing + END;
  const tape = stamp(tiles, { ...p, layout: 'ligne', weld: false, relief: 0.25, cm: tiles.length * 3 }, () => TAPE.h * 0.82);
  const whole = stamp(tiles, p, (w, h) => Math.min(SHEET.w / w, SHEET.h / h));
  let slide = -tape.mid[0], raf = 0, last = 0;

  function frame(t) {
    const s = win[0] + Math.min(playing, t) * speed, n = tiles.filter((x) => x.t <= s + 0.05).length, open = ease((t - playing) / 0.7);
    if (open < 1) {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      const pk = peaksAt(s);
      if (pk.length) sift(E.plate(pk, p, GRID), 2);
      drawPlate(g, PLATE.x, PLATE.y, PLATE.side);
    }
    const top = TAPE.y * (1 - open), high = TAPE.h + (H - TAPE.h) * open;
    g.fillStyle = paper; g.fillRect(0, top, W, high);
    if (open < 1) {
      slide += (-(tape.mid[Math.max(0, n - 1)] ?? 0) - slide) * (1 - Math.exp(-(t - last) * 9));
      g.save(); g.globalAlpha = 1 - open; g.translate(W / 2 + slide, TAPE.y + TAPE.h / 2); tape.draw(g, ink, n); g.restore();
    }
    if (open > 0) { g.save(); g.translate(W / 2, SHEET.y); whole.draw(g, ink, Math.ceil(((t - playing - 0.35) / 1.1) * tiles.length)); g.restore(); }
    g.fillStyle = open > 0.5 ? ink : '#a8a294'; g.font = "650 40px 'Hanken Grotesk', system-ui, sans-serif"; g.textAlign = 'center'; g.fillText('Sable', W / 2, 1568);
    last = t;
  }

  frame(0);
  const type = kind(), rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
  let cut = false;
  const done = new Promise((ok, no) => {
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.onerror = () => no(new Error('Cet appareil n\'a pas réussi à créer la vidéo.'));
    rec.onstop = () => ok(cut ? null : new Blob(parts, { type: type.split(';')[0] }));
  });
  const stop = () => { cut = true; cancelAnimationFrame(raf); if (rec.state !== 'inactive') rec.stop(); };
  rec.start(500);
  const t0 = performance.now();
  const loop = () => {
    const t = (performance.now() - t0) / 1000;
    frame(Math.min(t, total));
    onProgress(Math.min(1, t / total), Math.max(0, total - t));
    if (t < total) raf = requestAnimationFrame(loop); else rec.stop();
  };
  raf = requestAnimationFrame(loop);
  return { done, stop };
}
