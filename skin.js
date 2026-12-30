// Étape Peau : pose le dessin sur un avant-bras dessiné à l'échelle, ou sur ta photo. Rien ne quitte l'appareil.
const ARM = { w: 200, h: 240, mm: 1 }; // l'avant-bras dessiné est en millimètres
const LIMITS = [4, 80];

/**
 * @param svg  zone de dessin
 * @param read () => ({ path, box, k, ink, cm }) : tracé (100 unités par motif), cadre, mm par motif, couleur, taille
 * @param size (cm) => void : nouvelle taille choisie avec deux doigts
 */
export function skin(svg, { read, size, changed }) {
  const arm = svg.querySelector('#arm'), photo = svg.querySelector('#photo'), tattoo = svg.querySelector('#tattoo'), gauge = svg.querySelector('#gauge'), rings = svg.querySelector('#rings');
  let pic = null, at = { x: ARM.w / 2, y: 84, a: 0 }, ends = null, zoom = 1, view = null, found = false;
  const now = () => pic || ARM;

  /** Le bras dessiné, élargi pour que le dessin tienne toujours en entier dans la vue. */
  function frame({ box, k }) {
    const a = (at.a * Math.PI) / 180, c = Math.abs(Math.cos(a)), d = Math.abs(Math.sin(a)), u = (box[2] * c + box[3] * d) * k * zoom / 2 + 8, v = (box[2] * d + box[3] * c) * k * zoom / 2 + 8;
    const x = Math.min(0, at.x - u), y = Math.min(0, at.y - v);
    return [x, y, Math.max(ARM.w, at.x + u) - x, Math.max(ARM.h, at.y + v) - y];
  }

  function draw() {
    const { path, box, k, ink } = read(), { w, h, mm } = now(), s = (k * mm * zoom) / 100, light = ink === '#ffffff';
    if (pic) view = [0, 0, w, h]; else if (!hold || !view) view = frame({ box, k }); // fixe tant qu'un doigt est posé
    svg.setAttribute('viewBox', view.join(' '));
    arm.style.display = pic ? 'none' : ''; photo.style.display = pic ? '' : 'none'; gauge.style.display = ends ? '' : 'none';
    tattoo.style.display = ends || found ? 'none' : '';
    tattoo.style.mixBlendMode = light ? 'normal' : 'multiply';
    tattoo.setAttribute('transform', `translate(${at.x} ${at.y}) rotate(${at.a}) scale(${s}) translate(${-(box[0] + box[2] / 2) * 100} ${-(box[1] + box[3] / 2) * 100})`);
    tattoo.querySelector('path').setAttribute('d', path);
    tattoo.querySelector('path').setAttribute('fill', ink === '#0b0b0c' ? '#1d1b22' : ink);
    // Zone de prise plus large que l'encre, pour attraper le dessin au doigt.
    const grip = tattoo.querySelector('rect');
    ['x', 'y', 'width', 'height'].forEach((n, i) => grip.setAttribute(n, box[i] * 100));
    if (ends) {
      const [a, b] = ends, r = w * 0.035, line = gauge.querySelector('line'), dots = gauge.querySelectorAll('circle');
      line.setAttribute('x1', a[0]); line.setAttribute('y1', a[1]); line.setAttribute('x2', b[0]); line.setAttribute('y2', b[1]); line.setAttribute('stroke-width', w * 0.006);
      [a, b].forEach(([x, y], i) => { dots[i].setAttribute('cx', x); dots[i].setAttribute('cy', y); dots[i].setAttribute('r', r); dots[i].setAttribute('stroke-width', w * 0.006); });
    }
  }

  /* ---- Doigts : un pour déplacer, deux pour tourner et agrandir ---- */
  const touch = new Map();
  let hold = null;
  const spot = (e) => { const m = svg.getScreenCTM().inverse(); return [e.clientX * m.a + m.e, e.clientY * m.d + m.f]; };
  const pair = () => { const [a, b] = [...touch.values()]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, d: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, a: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI }; };
  const grab = () => { hold = touch.size > 1 ? { ...pair(), at, zoom } : { p: [...touch.values()][0], at, zoom }; };
  const keep = (x, y) => [Math.max(0, Math.min(now().w, x)), Math.max(0, Math.min(now().h, y))];
  const commit = () => {
    if (zoom === 1) return;
    const cm = Math.max(LIMITS[0], Math.min(LIMITS[1], read().cm * zoom));
    zoom = 1;
    size(cm);
  };
  svg.addEventListener('pointerdown', (e) => {
    const q = spot(e);
    if (found || (!ends && touch.size > 1)) return;
    svg.setPointerCapture(e.pointerId);
    if (ends) { const d = ends.map(([x, y]) => Math.hypot(x - q[0], y - q[1])); hold = { end: d[0] < d[1] ? 0 : 1 }; return; }
    touch.set(e.pointerId, q); grab();
  });
  svg.addEventListener('pointermove', (e) => {
    const q = spot(e);
    if (ends) { if (hold?.end !== undefined) { ends = ends.map((o, i) => (i === hold.end ? keep(...q) : o)); draw(); } return; }
    if (!touch.has(e.pointerId)) return;
    touch.set(e.pointerId, q);
    if (touch.size > 1) {
      const t = pair(), [x, y] = keep(hold.at.x + t.x - hold.x, hold.at.y + t.y - hold.y), base = read().cm;
      at = { x, y, a: hold.at.a + t.a - hold.a };
      zoom = Math.max(LIMITS[0] / base, Math.min(LIMITS[1] / base, (hold.zoom * t.d) / hold.d));
    } else { const [x, y] = keep(hold.at.x + q[0] - hold.p[0], hold.at.y + q[1] - hold.p[1]); at = { ...at, x, y }; }
    draw(); changed();
  });
  const lift = (e) => { if (ends) { hold = null; return; } if (!touch.delete(e.pointerId)) return; if (touch.size) grab(); else { hold = null; commit(); draw(); } };
  svg.addEventListener('pointerup', lift);
  svg.addEventListener('pointercancel', lift);
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || ends || found) return;
    e.preventDefault();
    const [x, y] = keep(at.x + d[0] * now().w * 0.01, at.y + d[1] * now().w * 0.01);
    at = { ...at, x, y }; draw();
  });

  /** Charge une photo, réduite à 1600 points : assez net, et léger pour le téléphone. */
  async function load(file) {
    trace();
    const url = URL.createObjectURL(file), img = new Image();
    img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error('Cette photo ne s\'ouvre pas. Essaie un JPEG ou un PNG.'); }
    const f = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * f), h = Math.round(img.naturalHeight * f);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(url);
    pic = { w, h, mm: w / 160, canvas: c };
    photo.setAttribute('href', c.toDataURL('image/jpeg', 0.9)); photo.setAttribute('width', w); photo.setAttribute('height', h);
    at = { x: w / 2, y: h / 2, a: 0 };
    gaugeOn();
  }
  function gaugeOn() { ends = [[now().w * 0.25, now().h / 2], [now().w * 0.75, now().h / 2]]; hold = null; touch.clear(); draw(); }
  /** L'écart entre les deux points mesure `cm` en vrai. */
  function gaugeOff(cm) {
    if (!cm) { ends = null; draw(); return true; } // sans repère : on garde l'échelle précédente
    const d = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]);
    if (d < now().w * 0.02) return false;
    pic = { ...pic, mm: d / (cm * 10) };
    at = { x: (ends[0][0] + ends[1][0]) / 2, y: (ends[0][1] + ends[1][1]) / 2, a: at.a };
    ends = null; draw();
    return true;
  }

  /** L'essai en image, à montrer ou à envoyer. */
  function picture() {
    const { path, box, k, ink } = read(), c = Object.assign(document.createElement('canvas'), { width: pic.w, height: pic.h }), g = c.getContext('2d'), s = (k * pic.mm) / 100;
    g.drawImage(pic.canvas, 0, 0);
    if (ink !== '#ffffff') g.globalCompositeOperation = 'multiply';
    g.globalAlpha = 0.9; g.translate(at.x, at.y); g.rotate((at.a * Math.PI) / 180); g.scale(s, s); g.translate(-(box[0] + box[2] / 2) * 100, -(box[1] + box[3] / 2) * 100);
    g.fillStyle = ink === '#0b0b0c' ? '#1d1b22' : ink; g.fill(new Path2D(path));
    return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('L\'image n\'a pas pu être créée.'))), 'image/jpeg', 0.92));
  }

  /** Où tombe un point du dessin (en côtés de motif) sur la photo. */
  function map() {
    const { box, k } = read(), s = k * pic.mm, a = (at.a * Math.PI) / 180, c = Math.cos(a) * s, d = Math.sin(a) * s;
    return { canvas: pic.canvas, s, a, to: (x, y) => { const u = x - box[0] - box[2] / 2, v = y - box[1] - box[3] / 2; return [at.x + u * c - v * d, at.y + u * d + v * c]; } };
  }
  /** Entoure les motifs reconnus sur la photo. Sans argument : les enlève. */
  function trace(spots = []) {
    found = spots.length > 0;
    rings.innerHTML = spots.map(({ x, y, a, s }) => `<rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.08}" stroke-width="${s * 0.05}" transform="translate(${x} ${y}) rotate(${(a * 180) / Math.PI})"/>`).join('');
    draw();
  }
  function clear() { rings.innerHTML = ''; found = false; pic = null; ends = null; at = { x: ARM.w / 2, y: 84, a: 0 }; draw(); }

  return {
    draw, load, map, clear, trace, gaugeOn, gaugeOff, picture,
    turn: (a) => { at = { ...at, a }; draw(); },
    angle: () => Math.round((((at.a + 180) % 360) + 360) % 360 - 180),
    light: (i) => [...rings.children].forEach((r, n) => r.classList.toggle('on', n === i)),
    size: () => read().cm * zoom,
    get photo() { return !!pic; }, get measuring() { return !!ends; },
  };
}
