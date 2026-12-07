import { layout, palette, fullName } from './layout.js';
import { draw, svg, canopyArt, bandArt, cardArt, summaryArt } from './art.js';
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const intersects = (a, b) => a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3];
const edgeItem = (e) => ({
  t: 'path',
  d: e.d,
  stroke: ['stem', 'spouse'].includes(e.kind)
    ? palette.spouse
    : e.kind === 'sibling'
      ? palette.accent
      : palette.branch,
  dash: e.kind === 'sibling' ? [5, 4] : e.kind === 'other' ? [2, 4] : undefined,
  width: e.kind === 'parent' ? 2.25 : 1.8
});
export function blobData(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}
const toData = async (path) =>
  path.startsWith('data:') ? path : blobData(await (await fetch(path)).blob());
export function download(blob, name) {
  if (window.familyReunionAndroid) return window.familyReunionAndroid.saveFile(blob, name);
  const url = URL.createObjectURL(blob),
    link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export class Tree {
  constructor(canvas, mini, events) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mini = mini;
    this.events = events;
    this.imageCache = new Map();
    this.stamps = new Map();
    this.pointers = new Map();
    this.settings = { bands: true, canopies: true, photos: true };
    this.z = 1;
    this.x = 0;
    this.y = 0;
    this.selected = null;
    this.imageRevision = 0;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = this.local(e);
        this.zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.045 : 0.0017)), p.x, p.y);
      },
      { passive: false }
    );
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => {
      this.pointers.delete(e.pointerId);
      this.origin = null;
    });
    canvas.addEventListener('keydown', (e) => {
      if (!this.scene) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const list = this.scene.cards,
          cur = list.findIndex((c) => c.p.id === this.selected);
        const dir = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1;
        if (list.length) {
          const next = list[(cur + dir + list.length) % list.length];
          this.events.person(next.p.id);
          this.center(next.p.id, false);
        }
      } else if (e.key === '+' || e.key === '=') this.zoom(1.22);
      else if (e.key === '-') this.zoom(1 / 1.22);
      else if (e.key === 'Home') {
        e.preventDefault();
        this.fit();
      } else if (
        e.key === ' ' &&
        this.selected &&
        this.scene.byId.get(this.selected)?.hasChildren
      ) {
        e.preventDefault();
        this.events.fold(this.selected);
      }
    });
    mini.addEventListener('pointerdown', (e) => {
      if (!this.mapGeom) return;
      const r = mini.getBoundingClientRect();
      const g = this.mapGeom;
      this.x = this.width / 2 - ((e.clientX - r.left - g.ox) / g.scale) * this.z;
      this.y = this.height / 2 - ((e.clientY - r.top - g.oy) / g.scale) * this.z;
      this.request();
    });
    document.fonts.ready.then(() => {
      this.stamps.clear();
      this.overview = null;
      this.request();
    });
  }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const w = this.width,
      h = this.height;
    this.width = r.width;
    this.height = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    if (this.fitted || !w) this.fit();
    else {
      this.x += (r.width - w) / 2;
      this.y += (r.height - h) / 2;
      this.request();
    }
    this.buildMini();
  }
  load(data, options, reset = true) {
    this.scene = layout(data, options);
    this.data = data;
    this.opts = options;
    this.stamps.clear();
    this.overview = null;
    this.layers = {
      bands: this.scene.bands.map((b, i) => bandArt(b, this.scene.w, i)),
      canopies: this.scene.canopies.map(canopyArt),
      edges: this.scene.edges.map((e) => ({ ...e, item: edgeItem(e) })),
      summaries: this.scene.summaries.map(summaryArt)
    };
    this.buildMini();
    if (reset) this.fit();
    else this.request();
  }
  fit() {
    if (!this.scene || !this.width) return;
    const pad = this.width < 520 ? 12 : 22;
    this.z = clamp(
      Math.min((this.width - pad * 2) / this.scene.w, (this.height - 35) / this.scene.h),
      0.005,
      1.44
    );
    this.minZoom = Math.min(0.125, this.z * 0.55);
    this.x = (this.width - this.scene.w * this.z) / 2;
    this.y = (this.height - this.scene.h * this.z) / 2;
    this.fitted = true;
    this.request();
  }
  zoom(f, x = this.width / 2, y = this.height / 2) {
    if (!this.scene) return;
    const next = clamp(this.z * f, this.minZoom || 0.02, 3.5);
    this.x = x - ((x - this.x) * next) / this.z;
    this.y = y - ((y - this.y) * next) / this.z;
    this.z = next;
    this.fitted = false;
    this.request();
  }
  center(id, readable = true) {
    const c = this.scene?.byId.get(id);
    if (!c) return;
    if (readable) this.z = Math.max(this.z, 0.96);
    this.x = this.width / 2 - (c.x + c.w / 2) * this.z;
    this.y = this.height / 2 - (c.y + c.h / 2) * this.z;
    this.fitted = false;
    this.request();
  }
  request() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.paint();
      });
  }
  select(id) {
    if (id !== this.selected) this.overview = null;
    this.selected = id;
    this.request();
  }
  local(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  down(e) {
    if (e.button !== 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    const pos = this.local(e);
    this.pointers.set(e.pointerId, pos);
    this.origin = { ...pos };
    this.dragged = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.dragged = true;
    }
  }
  move(e) {
    const pos = this.local(e),
      old = this.pointers.get(e.pointerId);
    if (!old) {
      const hit = this.hit(pos);
      this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      this.canvas.title = hit?.label || 'Drag to pan. Scroll or pinch to zoom.';
      return;
    }
    this.pointers.set(e.pointerId, pos);
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()],
        dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.zoom(dist / Math.max(1, this.pinch), this.pinchMid.x, this.pinchMid.y);
      this.x += mid.x - this.pinchMid.x;
      this.y += mid.y - this.pinchMid.y;
      this.pinch = dist;
      this.pinchMid = mid;
      return;
    }
    if (this.origin && Math.hypot(pos.x - this.origin.x, pos.y - this.origin.y) > 3)
      this.dragged = true;
    if (this.dragged) {
      this.x += pos.x - old.x;
      this.y += pos.y - old.y;
      this.fitted = false;
      this.canvas.style.cursor = 'grabbing';
      this.request();
    }
  }
  up(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const pos = this.local(e);
    this.pointers.delete(e.pointerId);
    if (!this.dragged && this.origin) {
      const hit = this.hit(pos);
      if (hit) this.events[hit.type](hit.id);
    }
    if (!this.pointers.size) {
      this.origin = null;
      this.canvas.style.cursor = 'grab';
    } else {
      this.origin = null;
      this.dragged = true;
    }
  }
  hit(pos) {
    if (!this.scene) return null;
    const x = (pos.x - this.x) / this.z,
      y = (pos.y - this.y) / this.z;
    for (const c of this.scene.cards) {
      const lx = x - c.x,
        ly = y - c.y;
      if (
        c.hasChildren &&
        ((lx >= c.w - 32 && lx <= c.w - 4 && ly >= -12 && ly <= 12) ||
          (c.hiddenCount > 0 && ly >= -36 && ly <= -9 && lx > 32 && lx < c.w - 32))
      )
        return {
          type: 'fold',
          id: c.p.id,
          label: c.hiddenCount ? 'Expand branch' : 'Collapse descendants'
        };
      if (lx >= 0 && lx <= c.w && ly >= 0 && ly <= c.h)
        return { type: 'person', id: c.p.id, label: fullName(c.p) };
    }
    const contains = (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    const group =
      this.scene.summaries.find(contains) ||
      (this.settings.canopies && this.scene.canopies.find(contains));
    return group
      ? { type: 'family', id: group.id, label: 'Open ' + (group.name || group.g?.name) }
      : null;
  }
  image(src) {
    if (!src || this.imageCache.has(src)) return;
    const img = new Image();
    this.imageCache.set(src, img);
    img.onload = () => {
      this.imageRevision++;
      this.request();
    };
    img.src = src;
  }
  stamp(c, scale = this.z * this.dpr) {
    const quality = scale < 0.45 ? 0.5 : scale < 1 ? 1 : scale < 1.85 ? 1.75 : 2.5;
    const src = this.settings.photos ? c.p.photo : null;
    this.image(src);
    const ready = !!this.imageCache.get(src)?.naturalWidth;
    const key = [c.p.id, quality, this.selected === c.p.id, !!src, ready, c.hiddenCount].join('/');
    let stamp = this.stamps.get(key);
    if (stamp) return stamp;
    if (this.stamps.size > Math.max(500, this.scene.cards.length * 3 + 5)) this.stamps.clear();
    stamp = document.createElement('canvas');
    const w = c.w + 10,
      h = c.h + 44;
    stamp.width = Math.ceil(w * quality);
    stamp.height = Math.ceil(h * quality);
    const ctx = stamp.getContext('2d');
    ctx.scale(quality, quality);
    ctx.translate(4, 36);
    draw(ctx, cardArt(c, this.selected === c.p.id, this.settings.photos), this.imageCache);
    this.stamps.set(key, stamp);
    return stamp;
  }
  paint() {
    if (!this.scene || !this.width) return;
    const ctx = this.ctx,
      d = this.dpr;
    const bounds = [
      -this.x / this.z,
      -this.y / this.z,
      (this.width - this.x) / this.z,
      (this.height - this.y) / this.z
    ];
    const scene = this.scene;
    const scale = Math.min(
      1.75,
      Math.max(0.005, Math.min(this.width / scene.w, this.height / scene.h)) * this.dpr * 1.8,
      3000 / scene.w,
      2600 / scene.h,
      Math.sqrt(4_000_000 / (scene.w * scene.h))
    );
    if (scene.cards.length >= 130 && this.z * this.dpr <= scale * 1.12) {
      const key = [
        this.selected,
        this.imageRevision,
        this.settings.photos,
        this.settings.canopies,
        this.settings.bands,
        scale
      ].join('/');
      if (this.overview?.key !== key) {
        const bitmap = document.createElement('canvas');
        bitmap.width = Math.max(1, Math.ceil(scene.w * scale));
        bitmap.height = Math.max(1, Math.ceil(scene.h * scale));
        const target = bitmap.getContext('2d');
        target.scale(scale, scale);
        this.paintRegion(target, [0, 0, scene.w, scene.h], scale, true);
        this.overview = { key, bitmap, scale };
      }
      const cached = this.overview;
      if (this.visibleLayer !== cached.bitmap) {
        this.visibleLayer?.remove();
        const layer = cached.bitmap;
        layer.setAttribute('aria-hidden', 'true');
        Object.assign(layer.style, {
          position: 'absolute',
          top: '0',
          left: '0',
          pointerEvents: 'none',
          width: layer.width + 'px',
          height: layer.height + 'px',
          transformOrigin: '0 0',
          willChange: 'transform',
          backfaceVisibility: 'hidden'
        });
        this.canvas.after(layer);
        this.visibleLayer = layer;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      // Keep the rasterized overview in its own compositor layer during gestures.
      this.visibleLayer.style.transform =
        'translate3d(' + this.x + 'px,' + this.y + 'px,0) scale(' + this.z / cached.scale + ')';
    } else {
      if (this.visibleLayer) {
        this.visibleLayer.remove();
        this.visibleLayer = null;
      }
      ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.translate(this.x, this.y);
      ctx.scale(this.z, this.z);
      this.paintRegion(ctx, bounds, this.z * this.dpr);
    }
    const zoomPercent = Math.round(this.z * 100);
    if (zoomPercent !== this.lastPercent) {
      this.lastPercent = zoomPercent;
      this.events.zoom(zoomPercent);
    }
    this.paintMini(bounds);
  }
  paintRegion(ctx, bounds, scale, direct = false) {
    if (this.settings.bands)
      this.scene.bands.forEach((b, i) => {
        if (b.y + b.h >= bounds[1] && b.y <= bounds[3])
          draw(ctx, this.layers.bands[i], this.imageCache);
      });
    if (this.settings.canopies)
      this.scene.canopies.forEach((c, i) => {
        if (intersects([c.x, c.y, c.x + c.w, c.y + c.h], bounds)) {
          this.image(c.crest);
          draw(ctx, this.layers.canopies[i], this.imageCache);
        }
      });
    for (const e of this.layers.edges)
      if (intersects(e.box, bounds)) draw(ctx, [e.item], this.imageCache);
    for (const s of this.layers.summaries) draw(ctx, s, this.imageCache);
    for (const c of this.scene.cards) {
      if (!intersects([c.x - 4, c.y - 36, c.x + c.w + 5, c.y + c.h + 8], bounds)) continue;
      if (direct) {
        if (this.settings.photos) this.image(c.p.photo);
        ctx.save();
        ctx.translate(c.x, c.y);
        draw(ctx, cardArt(c, this.selected === c.p.id, this.settings.photos), this.imageCache);
        ctx.restore();
      } else {
        ctx.drawImage(this.stamp(c, scale), c.x - 4, c.y - 36, c.w + 10, c.h + 44);
      }
    }
  }
  buildMini() {
    if (!this.scene) return;
    const w = 104,
      h = 55,
      p = 5,
      s = Math.min((w - 2 * p) / this.scene.w, (h - 2 * p) / this.scene.h);
    const ox = (w - this.scene.w * s) / 2,
      oy = (h - this.scene.h * s) / 2;
    this.mapGeom = { w, h, scale: s, ox, oy };
    this.mini.width = w * 2;
    this.mini.height = h * 2;
    const img = document.createElement('canvas');
    img.width = w * 2;
    img.height = h * 2;
    const c = img.getContext('2d');
    c.scale(2, 2);
    c.translate(ox, oy);
    c.scale(s, s);
    for (const g of this.scene.canopies) {
      c.fillStyle = g.tones[0];
      c.fillRect(g.x, g.y, g.w, g.h);
    }
    c.lineWidth = 1 / s;
    c.strokeStyle = '#B7BAAE';
    for (const e of this.scene.edges) c.stroke(new Path2D(e.d));
    c.fillStyle = '#94A58C';
    for (const n of this.scene.cards) c.fillRect(n.x, n.y, n.w, n.h);
    this.mapImage = img;
    this.lastMiniRect = null;
  }
  paintMini(bounds) {
    if (!this.mapImage || !this.mini.offsetWidth) return;
    const { w, h, scale, ox, oy } = this.mapGeom,
      c = this.mini.getContext('2d');
    const x = clamp(ox + bounds[0] * scale, 1, w - 2),
      y = clamp(oy + bounds[1] * scale, 1, h - 2);
    const right = clamp(ox + bounds[2] * scale, 1, w - 1),
      bottom = clamp(oy + bounds[3] * scale, 1, h - 1);
    const key = [x, y, right, bottom].map((v) => Math.round(v * 2)).join('/');
    if (this.lastMiniRect === key) return;
    this.lastMiniRect = key;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.clearRect(0, 0, w, h);
    c.drawImage(this.mapImage, 0, 0, w, h);
    c.strokeStyle = '#788E70';
    c.lineWidth = 1;
    c.strokeRect(x, y, Math.max(1, right - x), Math.max(1, bottom - y));
  }
  async export(format, title) {
    const sc = this.scene,
      layers = this.layers,
      selected = this.selected,
      { bands, canopies, photos } = this.settings;
    if (!sc) throw Error('Open a tree first.');
    const uris = new Set();
    if (photos) for (const c of sc.cards) if (c.p.photo) uris.add(c.p.photo);
    if (canopies) for (const c of sc.canopies) if (c.crest) uris.add(c.crest);
    const images = new Map(await Promise.all([...uris].map(async (u) => [u, await toData(u)])));
    const [sans, serif] = await Promise.all(
      ['dmsans', 'baskervville'].map((n) => toData('assets/' + n + '.woff2'))
    );
    const pieces = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
        sc.w +
        '" height="' +
        sc.h +
        '" viewBox="0 0 ' +
        sc.w +
        ' ' +
        sc.h +
        '"><defs><style>@font-face{font-family:"DM Sans";src:url(' +
        sans +
        ')}@font-face{font-family:Baskervville;src:url(' +
        serif +
        ')}</style><clipPath id="roundClip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath><clipPath id="squareClip" clipPathUnits="objectBoundingBox"><rect width="1" height="1"/></clipPath><pattern id="grain" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".65" fill="#D4CDBE"/></pattern></defs><rect width="100%" height="100%" fill="' +
        palette.canvas +
        '"/><rect width="100%" height="100%" fill="url(#grain)"/>'
    ];
    if (bands) for (const a of layers.bands) pieces.push(svg(a, images));
    if (canopies) for (const a of layers.canopies) pieces.push(svg(a, images));
    pieces.push(
      svg(
        layers.edges.map((e) => e.item),
        images
      )
    );
    for (const a of layers.summaries) pieces.push(svg(a, images));
    for (const c of sc.cards)
      pieces.push(
        '<g transform="translate(' +
          c.x +
          ' ' +
          c.y +
          ')">' +
          svg(cardArt(c, selected === c.p.id, photos), images) +
          '</g>'
      );
    pieces.push('</svg>');
    const blob = new Blob(pieces, { type: 'image/svg+xml;charset=utf-8' });
    const name = title.replace(/[^\p{L}\p{N}-]+/gu, '-') + '-tree';
    if (format === 'svg') {
      await download(blob, name + '.svg');
      return;
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = Math.min(
        2.5,
        12000 / sc.w,
        12000 / sc.h,
        Math.sqrt(32_000_000 / (sc.w * sc.h))
      );
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sc.w * scale));
      canvas.height = Math.max(1, Math.round(sc.h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = await new Promise((resolve, reject) =>
        canvas.toBlob(
          (v) => (v ? resolve(v) : reject(Error('PNG image is too large. Use SVG for this tree.'))),
          'image/png'
        )
      );
      await download(png, name + '.png');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
