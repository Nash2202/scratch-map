'use strict';
/* The map engine: draws the scratch map on one canvas and turns touches into taps, pans, zooms and scratches.
   It knows nothing about saving. app.js hands it a status for each country and a list of pins.

   World space is 1000 units wide (Gall stereographic, true shapes at 45 degrees) and repeats sideways.
   screen = (world - view) * k + centre of the uncovered part of the canvas. */
const W = 1000,
  KY = (W * Math.SQRT2 * (1 + Math.SQRT1_2)) / (2 * Math.PI);
const X = (lng) => ((lng + 180) / 360) * W;
const Y = (lat) => -KY * Math.tan((Math.max(-89.9, Math.min(89, lat)) * Math.PI) / 360);
const LNG = (x) => ((((x / W) % 1) + 1) % 1) * 360 - 180;
const LAT = (y) => (-Math.atan(y / KY) * 360) / Math.PI;
const TOP = Y(84.5),
  BOTTOM = Y(-87);

const PALETTE = {
  light: {
    sea: '#11606d',
    line: 'rgba(255,255,255,.08)',
    shade: '#0a434d',
    foil: ['#b98a36', '#e4bf66', '#fbebb8', '#dcb158', '#c59a40', '#efd48a', '#cfa24a'],
    edge: 'rgba(96,66,14,.5)',
    state: 'rgba(96,66,14,.28)',
    foilInk: '#49330b',
    ghost: '#5b4212',
    halo: 'rgba(251,235,184,.95)',
    want: '#d81b66',
    plan: '#1f49d6',
    scratchEdge: 'rgba(255,255,255,.7)',
    pin: '#ffffff',
    pinInk: '#10282d',
  },
  dark: {
    sea: '#092a31',
    line: 'rgba(255,255,255,.05)',
    shade: '#041a1f',
    foil: ['#84601f', '#b8923f', '#dcc27c', '#aa8234', '#8f6b26', '#c6a357', '#997430'],
    edge: 'rgba(38,26,4,.6)',
    state: 'rgba(38,26,4,.35)',
    foilInk: '#241803',
    ghost: '#2e2006',
    halo: 'rgba(214,186,112,.95)',
    want: '#e23a7e',
    plan: '#2c57e6',
    scratchEdge: 'rgba(255,255,255,.55)',
    pin: '#ffffff',
    pinInk: '#10282d',
  },
};
// What is printed under the foil: one hue per continent, shades so that neighbours differ.
const PRINT = {
  EU: ['#7860df', '#8a55d8', '#6a4fd0', '#9b6be6'],
  AS: ['#e6533a', '#ee6a45', '#d1402f', '#f0784f'],
  AF: ['#1c9a6c', '#2aaa62', '#128460', '#45b27a'],
  NA: ['#3a82e6', '#2f97e8', '#2b69d0', '#4f9cf0'],
  SA: ['#8ebc30', '#a5c83c', '#79a826', '#b7d357'],
  OC: ['#cc4a9a', '#d95fa0', '#b53a8c', '#e077b4'],
  AN: ['#dcecf2', '#dcecf2', '#dcecf2', '#dcecf2'],
};
const DARK_TEXT = new Set(['SA', 'AN']);
const INSIDE = new Set(['VA', 'SM', 'MC', 'LI', 'AD', 'LU', 'MT', 'BH']); // too tucked in to mark on a world view

function makeMap(cv, on) {
  const ctx = cv.getContext('2d'),
    hit = document.createElement('canvas').getContext('2d');
  const scratchCv = document.createElement('canvas'),
    sx = scratchCv.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion:reduce)');
  const units = [],
    byId = new Map(),
    partial = new Map(),
    flakes = [];
  let states = null,
    hiReady = false,
    pal = PALETTE.light,
    dpr = 1,
    cw = 1,
    ch = 1;
  let pad = { t: 0, r: 0, b: 0, l: 0 },
    padTo = pad,
    V = { x: X(12), y: Y(28), k: 1 };
  let pins = [],
    places = {},
    selected = null,
    scratchOn = false,
    tex = {},
    sprites = {};
  let need = true,
    moving = 0,
    laidOut = null,
    laidAt = 0,
    anim = null,
    padAnim = null;

  /* ---------- loading shapes ---------- */
  // Three levels of detail: "lo" for the first paint and the world view, "mid" and "hi" from the detailed file.
  function addShapes(topo, meta, lod) {
    const [ax, ay] = topo.transform.scale,
      [tx, ty] = topo.transform.translate;
    const arcs = topo.arcs.map((a) => {
      let x = 0,
        y = 0;
      return a.map((p) => [X((x += p[0]) * ax + tx), Y((y += p[1]) * ay + ty)]);
    });
    if (lod === 'hi')
      build(
        topo,
        arcs.map((a) => thin(a, 0.11)),
        meta,
        'mid',
      );
    build(topo, arcs, meta, lod);
  }
  function thin(a, tol) {
    // Douglas-Peucker on one shared border, so neighbours stay joined
    if (a.length < 4) return a;
    const keep = new Uint8Array(a.length),
      todo = [[0, a.length - 1]];
    keep[0] = keep[a.length - 1] = 1;
    while (todo.length) {
      const [i, j] = todo.pop(),
        [ax, ay] = a[i],
        dx = a[j][0] - ax,
        dy = a[j][1] - ay,
        len = dx * dx + dy * dy;
      let far = 0,
        at = 0;
      for (let q = i + 1; q < j; q++) {
        const px = a[q][0] - ax,
          py = a[q][1] - ay,
          t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0,
          d = Math.hypot(px - t * dx, py - t * dy);
        if (d > far) {
          far = d;
          at = q;
        }
      }
      if (far > tol) {
        keep[at] = 1;
        todo.push([i, at], [at, j]);
      }
    }
    return a.filter((p, i) => keep[i]);
  }
  function build(topo, arcs, meta, lod) {
    const users = {};
    for (const g of Object.values(topo.objects)[0].geometries) {
      const id = g.id,
        polys = !g.arcs ? [] : g.type === 'Polygon' ? [g.arcs] : g.arcs;
      const fill = new Path2D(),
        edge = id === 'AQ' ? new Path2D() : fill;
      let box = [1e9, 1e9, -1e9, -1e9],
        main = null,
        best = 0;
      for (const poly of polys)
        poly.forEach((ring, hole) => {
          const pts = [];
          for (const i of ring) {
            const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i];
            for (let j = pts.length ? 1 : 0; j < a.length; j++) pts.push(a[j]);
            if (lod === 'lo') (users[i < 0 ? ~i : i] ??= new Set()).add(id);
          }
          if (id === 'AQ')
            for (const p of pts)
              if (p[0] < 0.5) p[0] = -0.4;
              else if (p[0] > 999.5) p[0] = 1000.4; // overlap at the date line, so no seam shows
          let area = 0,
            b = [1e9, 1e9, -1e9, -1e9];
          pts.forEach(([x, y], j) => {
            j ? fill.lineTo(x, y) : fill.moveTo(x, y);
            const [px, py] = pts[j ? j - 1 : pts.length - 1];
            area += px * y - x * py;
            // Antarctica is cut along the date line and the pole: leave those cuts unstroked
            if (edge !== fill)
              j && !((x < 0.5 && px < 0.5) || (x > 999.5 && px > 999.5) || (y > 370 && py > 370)) ? edge.lineTo(x, y) : edge.moveTo(x, y);
            b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
          });
          fill.closePath();
          if (edge === fill) edge.closePath();
          if (!hole) {
            box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
            if (Math.abs(area) > best) {
              best = Math.abs(area);
              main = b;
            }
          }
        });
      let u = byId.get(id);
      if (!u) {
        const m = meta[id] || {};
        u = {
          id,
          name: m.name || '',
          c: m.c || 'AN',
          un: m.un,
          lx: m.lng == null ? 0 : X(m.lng),
          ly: m.lng == null ? 0 : Y(m.lat),
          inert: !meta[id],
          near: new Set(),
        };
        byId.set(id, u);
        units.push(u);
      }
      u[lod] = { fill, edge };
      if (lod !== 'mid') {
        u.box = box;
        u.main = main || box;
      }
      u.size = Math.max(u.main[2] - u.main[0], u.main[3] - u.main[1]);
    }
    if (lod === 'lo') {
      for (const s of Object.values(users)) if (s.size > 1) for (const a of s) for (const b of s) if (a !== b) byId.get(a).near.add(b);
      for (const u of [...units].sort((a, b) => b.near.size - a.near.size)) {
        const used = new Set([...u.near].map((i) => byId.get(i).tint));
        u.tint = [0, 1, 2, 3].find((t) => !used.has(t)) ?? 0;
      }
    } else if (lod === 'hi') hiReady = true;
    laidOut = null;
    draw();
  }
  function addStates(topo) {
    const [ax, ay] = topo.transform.scale,
      [tx, ty] = topo.transform.translate;
    states = new Path2D();
    for (const a of topo.arcs) {
      let x = 0,
        y = 0;
      a.forEach((p, i) => {
        x += p[0];
        y += p[1];
        states[i ? 'lineTo' : 'moveTo'](X(x * ax + tx), Y(y * ay + ty));
      });
    }
    draw();
  }

  /* ---------- foil textures and pin pictures ---------- */
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  function buildTextures() {
    const n = canvas(192, 192),
      c = n.getContext('2d');
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = rnd() > 0.5 ? `rgba(255,248,214,${rnd() * 0.16})` : `rgba(70,44,4,${rnd() * 0.13})`;
      c.fillRect(rnd() * 192, rnd() * 192, 1 + rnd() * 5, 1);
    }
    const dots = canvas(12, 12),
      d = dots.getContext('2d');
    d.fillStyle = pal.want;
    for (const [x, y] of [
      [3, 3],
      [9, 9],
    ]) {
      d.beginPath();
      d.arc(x, y, 2.35, 0, 7);
      d.fill();
    }
    const bars = canvas(12, 12),
      b = bars.getContext('2d');
    b.strokeStyle = pal.plan;
    b.lineWidth = 4;
    for (const o of [-12, 0, 12]) {
      b.beginPath();
      b.moveTo(o - 3, 15);
      b.lineTo(o + 15, -3);
      b.stroke();
    }
    tex = { noise: ctx.createPattern(n, 'repeat'), want: ctx.createPattern(dots, 'repeat'), plan: ctx.createPattern(bars, 'repeat') };
    sprites = {};
    for (const s of ['been', 'want', 'plan'])
      for (const kind of ['city', 'sight']) {
        const z = 3,
          p = canvas(30 * z, 38 * z),
          g = p.getContext('2d');
        g.scale(z, z);
        g.fillStyle = 'rgba(0,0,0,.28)';
        g.beginPath();
        g.ellipse(15, 35, 6, 2, 0, 0, 7);
        g.fill();
        const body = new Path2D('M15 35C11 27.500 3.500 22.500 3.500 14A11.500 11.500 0 0 1 26.500 14C26.500 22.500 19 27.500 15 35Z');
        g.fillStyle = s === 'been' ? pal.pin : pal[s];
        g.fill(body);
        g.lineWidth = 1.6;
        g.strokeStyle = s === 'been' ? pal.pinInk : '#fff';
        g.stroke(body);
        g.fillStyle = s === 'been' ? pal.pinInk : '#fff';
        if (kind === 'city') {
          g.beginPath();
          g.arc(15, 14, 4.3, 0, 7);
          g.fill();
        } else
          g.fill(
            new Path2D(
              'M15 6.200L17.350 11.300L22.900 11.950L18.800 15.750L19.900 21.250L15 18.500L10.100 21.250L11.200 15.750L7.100 11.950L12.650 11.300Z',
            ),
          );
        sprites[s + kind] = p;
      }
  }

  /* ---------- view helpers ---------- */
  const cx = () => (pad.l + cw - pad.r) / 2,
    cy = () => (pad.t + ch - pad.b) / 2;
  const areaW = () => Math.max(60, cw - pad.l - pad.r),
    areaH = () => Math.max(60, ch - pad.t - pad.b);
  const kMin = () => areaW() / W,
    kMax = 900;
  const wrap = (d) => (((d % W) + W * 1.5) % W) - W / 2;
  const toWorld = (px, py) => [V.x + (px - cx()) / V.k, V.y + (py - cy()) / V.k];
  const toScreen = (wx, wy) => [cx() + wrap(wx - V.x) * V.k, cy() + (wy - V.y) * V.k];
  function clamp() {
    V.k = Math.max(kMin(), Math.min(kMax, V.k));
    V.x = ((V.x % W) + W) % W;
    const half = areaH() / 2 / V.k,
      lo = TOP + half,
      hi = BOTTOM - half;
    V.y = lo > hi ? (TOP + BOTTOM) / 2 : Math.max(lo, Math.min(hi, V.y));
  }
  function zoomAt(px, py, f) {
    const [wx, wy] = toWorld(px, py);
    V.k *= f;
    V.k = Math.max(kMin(), Math.min(kMax, V.k));
    V.x = wx - (px - cx()) / V.k;
    V.y = wy - (py - cy()) / V.k;
    clamp();
    draw();
  }
  function fly(to, ms = 650) {
    if (calm.matches) ms = 0;
    const a = { ...V },
      dx = wrap(to.x - a.x),
      k1 = Math.max(kMin(), Math.min(kMax, to.k ?? a.k));
    if (!ms) {
      V = { x: to.x, y: to.y, k: k1 };
      clamp();
      laidOut = null;
      return draw();
    }
    // pull back a little on long hops so the eye can follow
    const hop = (Math.hypot(dx, to.y - a.y) * Math.min(a.k, k1)) / areaW(),
      dip = Math.min(1.1, Math.max(0, hop - 0.9) * 0.35);
    const t0 = performance.now();
    anim = (now) => {
      const t = Math.min(1, (now - t0) / ms),
        e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      V = { x: a.x + dx * e, y: a.y + (to.y - a.y) * e, k: a.k * (k1 / a.k) ** e * Math.exp(-dip * Math.sin(Math.PI * t)) };
      clamp();
      if (t >= 1) {
        anim = null;
        laidOut = null;
      }
      return true;
    };
    draw();
  }
  function fitBox(b, ms, most = 260) {
    const w = Math.max(b[2] - b[0], 0.02),
      h = Math.max(b[3] - b[1], 0.02),
      p = padTo;
    fly({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, k: Math.min(most, ((cw - p.l - p.r) * 0.72) / w, ((ch - p.t - p.b) * 0.72) / h) }, ms);
  }
  const homeView = () => ({ x: X(14), y: (Y(80) + Y(-57)) / 2, k: Math.max(kMin(), Math.min(areaH() / 575, kMin() * 2.3)) });

  /* ---------- drawing ---------- */
  function draw() {
    if (need) return;
    need = true;
    requestAnimationFrame(frame);
  }
  function frame(now) {
    need = false;
    let more = false;
    if (padAnim) more = padAnim(now);
    if (anim) more = anim(now) || !!anim || more;
    for (const [id, s] of partial)
      if (s.step) {
        more = true;
        if (s.step(now)) {
          partial.delete(id);
          laidOut = null;
        }
      }
    if (flakes.length) {
      more = true;
      for (let i = flakes.length; i--;) {
        const f = flakes[i];
        f.vy += 0.32;
        f.x += f.vx;
        f.y += f.vy;
        f.a += f.s;
        if ((f.life -= 0.022) <= 0) flakes.splice(i, 1);
      }
    }
    if (!laidOut || ((moving || anim) && now - laidAt > 240)) {
      layout();
      laidAt = now;
    }
    paint(ctx, cw, ch, dpr, V, cx(), cy(), true);
    if (more) draw();
  }
  function paint(c, w, h, r, v, ox, oy, live) {
    const { k } = v,
      slow = live && (moving || anim),
      lod = !hiReady || k < (slow ? 2.2 : 1.2) ? 'lo' : k < (slow ? 11 : 5) ? 'mid' : 'hi';
    const x0 = v.x - ox / k,
      x1 = x0 + w / k,
      y0 = v.y - oy / k,
      y1 = y0 + h / k;
    c.setTransform(r, 0, 0, r, 0, 0);
    c.fillStyle = pal.sea;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = pal.line;
    c.lineWidth = 1;
    c.beginPath();
    const step = k > 40 ? 1 : k > 12 ? 5 : k > 3 ? 10 : 30;
    if (k < 160) {
      for (let g = Math.ceil(((x0 / W) * 360 - 180) / step) * step; X(g) < x1; g += step) {
        const s = Math.round((X(g) - x0) * k) + 0.5;
        c.moveTo(s, 0);
        c.lineTo(s, h);
      }
      for (let a = -80; a <= 80; a += step) {
        const s = Math.round((Y(a) - y0) * k) + 0.5;
        if (s > 0 && s < h) {
          c.moveTo(0, s);
          c.lineTo(w, s);
        }
      }
      c.stroke();
    }
    const q = 2 ** Math.floor(Math.log2(k)),
      m = new DOMMatrix([1 / q, 0, 0, 1 / q, 0, 0]);
    for (const t of Object.values(tex)) t.setTransform(m);
    for (let o = Math.floor(x0 / W) * W - W; o < x1; o += W) {
      const vis = units.filter((u) => u[lod] && u.box[2] + o > x0 && u.box[0] + o < x1 && u.box[3] > y0 && u.box[1] < y1);
      if (!vis.length) continue;
      const T = (g = c, dy = 0) => g.setTransform(k * r, 0, 0, k * r, (o - x0) * k * r, (-y0 * k + dy) * r);
      const sheen = c.createLinearGradient(x0 - o, y0, x0 - o + w / k, y0 + (h * 0.8) / k);
      pal.foil.forEach((f, i) => sheen.addColorStop(i / (pal.foil.length - 1), f));
      T(c, Math.min(3, 1 + k * 0.35));
      c.fillStyle = pal.shade;
      for (const u of vis) c.fill(u[lod].fill);
      T();
      const plain = [],
        done = [],
        stamped = [],
        half = [];
      for (const u of vis) {
        const s = on.status(u.id);
        partial.has(u.id) && live ? half.push(u) : s === 'been' ? done.push(u) : s ? stamped.push(u) : plain.push(u);
      }
      const foil = (g, list, gs = sheen) => {
        g.fillStyle = gs;
        for (const u of list) g.fill(u[lod].fill);
        g.fillStyle = tex.noise;
        for (const u of list) g.fill(u[lod].fill);
      };
      foil(c, plain);
      foil(c, stamped);
      for (const u of stamped) {
        c.fillStyle = tex[on.status(u.id)];
        c.fill(u[lod].fill);
      }
      for (const u of done) {
        c.fillStyle = PRINT[u.c][u.tint];
        c.fill(u[lod].fill);
      }
      for (const u of half) {
        const s = partial.get(u.id);
        c.fillStyle = PRINT[u.c][u.tint];
        c.fill(u[lod].fill);
        sx.setTransform(1, 0, 0, 1, 0, 0);
        sx.clearRect(0, 0, scratchCv.width, scratchCv.height);
        T(sx);
        foil(sx, [u]);
        if (s.stamp) {
          sx.fillStyle = tex[s.stamp];
          sx.fill(u[lod].fill);
        }
        sx.globalCompositeOperation = 'destination-out';
        sx.lineCap = sx.lineJoin = 'round';
        sx.strokeStyle = sx.fillStyle = '#000';
        for (const l of s.lines) {
          sx.lineWidth = l.r * 1.75;
          sx.beginPath();
          l.pts.forEach((p, i) => sx[i ? 'lineTo' : 'moveTo'](p[0], p[1]));
          if (l.pts.length === 1) sx.lineTo(l.pts[0][0] + 0.001, l.pts[0][1]);
          sx.stroke();
          sx.beginPath();
          for (const p of l.pts)
            for (let i = 2; i < p.length; i += 3) {
              sx.moveTo(p[i], p[i + 1]);
              sx.arc(p[i], p[i + 1], p[i + 2], 0, 7);
            }
          sx.fill();
        }
        sx.globalCompositeOperation = 'source-over';
        c.save();
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = s.alpha ?? 1;
        c.drawImage(scratchCv, 0, 0);
        c.restore();
      }
      if (states && k > 2.6) {
        c.strokeStyle = pal.state;
        c.lineWidth = 0.8 / k;
        c.stroke(states);
      }
      c.lineJoin = 'round';
      c.lineWidth = Math.min(1.1, 0.45 + k * 0.12) / k;
      c.strokeStyle = pal.edge;
      for (const u of plain) c.stroke(u[lod].edge);
      for (const u of half) c.stroke(u[lod].edge);
      c.strokeStyle = pal.scratchEdge;
      for (const u of done) c.stroke(u[lod].edge);
      c.lineWidth = Math.min(2.2, 0.8 + k * 0.3) / k;
      for (const u of stamped) {
        c.strokeStyle = pal[on.status(u.id)];
        c.stroke(u[lod].edge);
      }
      const s = live && selected && byId.get(selected);
      if (s && s[lod]) {
        c.strokeStyle = '#fff';
        c.lineWidth = 3 / k;
        c.stroke(s[lod].edge);
        c.strokeStyle = pal.pinInk;
        c.lineWidth = 1.2 / k;
        c.stroke(s[lod].edge);
      }
    }
    c.setTransform(r, 0, 0, r, 0, 0);
    if (live && laidOut) overlay(c);
    else if (!live)
      for (const p of pins) {
        const px = (p.x - x0) * k;
        dot(c, ((px % (W * k)) + W * k) % (W * k), (p.y - y0) * k, p, 1.5);
      }
    if (live)
      for (const f of flakes) {
        c.save();
        c.globalAlpha = Math.min(1, f.life * 2);
        c.translate(f.x, f.y);
        c.rotate(f.a);
        c.fillStyle = f.c;
        c.fillRect(-f.z, -f.z * 0.6, f.z * 2, f.z * 1.2);
        c.restore();
      }
  }
  function dot(c, x, y, p, z = 1) {
    c.beginPath();
    c.arc(x, y, 3.7 * z, 0, 7);
    c.fillStyle = p.s === 'been' ? '#fff' : pal[p.s];
    c.fill();
    c.lineWidth = 1.3 * z;
    c.strokeStyle = p.s === 'been' ? pal.pinInk : '#fff';
    c.stroke();
  }
  const text = (c, s, x, y, ink, halo, w = 3) => {
    if (halo) {
      c.lineWidth = w;
      c.lineJoin = 'round';
      c.strokeStyle = halo;
      c.strokeText(s, x, y);
    }
    c.fillStyle = ink;
    c.fillText(s, x, y);
  };
  const FONT = '"Barlow Condensed","Arial Narrow",sans-serif';
  function overlay(c) {
    const at = (o) => toScreen(o.x, o.y),
      off = ([x, y]) => x < -40 || y < -40 || x > cw + 40 || y > ch + 40;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const d of laidOut.discs) {
      const p = at(d);
      if (off(p)) continue;
      const s = on.status(d.u.id);
      c.beginPath();
      c.arc(p[0], p[1], d.r, 0, 7);
      c.fillStyle = s === 'been' ? PRINT[d.u.c][d.u.tint] : s ? pal[s] : pal.foil[1];
      c.fill();
      c.lineWidth = selected === d.u.id ? 2.5 : 1.2;
      c.strokeStyle = s || selected === d.u.id ? '#fff' : pal.foilInk;
      c.stroke();
    }
    for (const l of laidOut.names) {
      const p = at(l);
      if (off(p)) continue;
      c.font = l.font;
      l.rows.forEach((t, i) => text(c, t, p[0] + l.dx, p[1] + l.dy + (i - (l.rows.length - 1) / 2) * l.lh, l.ink, l.halo));
    }
    c.textAlign = 'left';
    for (const g of laidOut.ghosts) {
      const p = at(g);
      if (off(p)) continue;
      c.beginPath();
      if (g.star) star(c, p[0], p[1], 4.6);
      else c.arc(p[0], p[1], 2.6, 0, 7);
      c.fillStyle = g.ink;
      c.fill();
      c.font = '500 13px ' + FONT;
      text(c, g.t, p[0] + 7, p[1] + 0.5, g.ink, g.halo, 2.5);
    }
    const z = V.k < 1.1 ? 0 : Math.min(1, 0.52 + Math.log2(V.k) * 0.11);
    for (const p of pins) {
      const s = at(p);
      if (off(s)) continue;
      const big = selected === p.key;
      if (!z && !big) dot(c, s[0], s[1], p);
      else {
        c.globalAlpha = p.key === 'new' ? 0.72 : 1;
        const w = 30 * (big ? 1.25 : z),
          h = 38 * (big ? 1.25 : z);
        c.drawImage(sprites[p.s + p.k], s[0] - w / 2, s[1] - h * 0.92, w, h);
        c.globalAlpha = 1;
      }
    }
    for (const l of laidOut.tags) {
      const p = at(l);
      if (off(p)) continue;
      c.font = '600 14px ' + FONT;
      text(c, l.t, p[0] + l.dx, p[1] + l.dy, l.ink, l.halo, 3.5);
    }
  }
  function star(c, x, y, r) {
    for (let i = 0; i < 10; i++) {
      const a = Math.PI * (i / 5 - 0.5),
        q = i % 2 ? r * 0.45 : r;
      c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q, y + Math.sin(a) * q);
    }
    c.closePath();
  }

  /* ---------- choosing which labels fit ---------- */
  function look(u) {
    const s = on.status(u.id);
    return s === 'been' ? (DARK_TEXT.has(u.c) ? ['#16301a', ''] : ['#ffffff', '']) : [pal.foilInk, s ? pal.halo : ''];
  }
  const ground = (wx, wy) => {
    const x = ((wx % W) + W) % W,
      lod = hiReady ? 'mid' : 'lo';
    for (const u of units)
      if (u[lod] && wy > u.box[1] && wy < u.box[3])
        for (const o of [0, W]) if (x + o > u.box[0] && x + o < u.box[2] && hit.isPointInPath(u[lod].fill, x + o, wy)) return u;
    return null;
  };
  function inkFor(a, b, y) {
    // plain ink if the whole label sits on one kind of ground, else white edged in sea
    let first = null;
    for (const t of [0.03, 0.5, 0.97]) {
      const u = ground(...toWorld(a + (b - a) * t, y)),
        l = u && look(u);
      if (!l || (first && (first[0] !== l[0] || first[1] !== l[1]))) return ['#ffffff', pal.sea];
      first = l;
    }
    return first;
  }
  function layout() {
    const boxes = [],
      free = (a, b, c, d) => {
        for (const r of boxes) if (a < r[2] && c > r[0] && b < r[3] && d > r[1]) return false;
        return true;
      };
    const take = (a, b, c, d) => {
      if (!free(a, b, c, d)) return false;
      boxes.push([a, b, c, d]);
      return true;
    };
    const seen = ([x, y], m = 0) => x > -m && y > pad.t - m && x < cw + m && y < ch - pad.b + m;
    const L = (laidOut = { discs: [], names: [], ghosts: [], tags: [], k: V.k }),
      k = V.k,
      z = k < 1.1 ? 0.3 : Math.min(1, 0.52 + Math.log2(k) * 0.11);
    const shown = pins.map((p) => [p, toScreen(p.x, p.y)]).filter(([, s]) => seen(s, 20));
    for (const [, s] of shown) boxes.push([s[0] - 11 * z, s[1] - 32 * z, s[0] + 11 * z, s[1] + 2]);
    if (k > 2.2)
      for (const [p, s] of shown) {
        ctx.font = '600 14px ' + FONT;
        const w = ctx.measureText(p.n).width,
          h = 38 * z;
        for (const [dx, dy] of [
          [13 * z + 3, -h * 0.55],
          [-13 * z - 3 - w, -h * 0.55],
          [-w / 2, 9],
        ])
          if (take(s[0] + dx - 1, s[1] + dy - 8, s[0] + dx + w + 1, s[1] + dy + 8)) {
            const [ink, halo] = inkFor(s[0] + dx, s[0] + dx + w, s[1] + dy);
            L.tags.push({ x: p.x, y: p.y, dx, dy, t: p.n, ink, halo });
            break;
          }
      }
    const order = [...units].filter((u) => !u.inert).sort((a, b) => !!on.status(b.id) - !!on.status(a.id) || b.size - a.size);
    for (const u of order) {
      const s = toScreen(u.lx, u.ly),
        px = u.size * k,
        s0 = on.status(u.id);
      if (!seen(s, 60)) continue;
      if (px < 11 && (s0 || k > 2.4 || (u.un && !INSIDE.has(u.id) && (k > 1.6 || !u.near.size)))) {
        const r = k < 1.5 ? 4 : px < 5 ? 5 : 6;
        if (take(s[0] - r - 1, s[1] - r - 1, s[0] + r + 1, s[1] + r + 1)) L.discs.push({ x: u.lx, y: u.ly, u, r });
      }
    }
    for (const u of order) {
      const s = toScreen(u.lx, u.ly);
      if (!seen(s, 40)) continue;
      const w = (u.main[2] - u.main[0]) * k,
        h = (u.main[3] - u.main[1]) * k,
        d = L.discs.find((d) => d.u === u),
        z = Math.max(12, Math.min(19, 10 + Math.sqrt(w * h) / 28));
      ctx.font = `600 ${z}px ${FONT}`;
      let rows = [u.name],
        tw = ctx.measureText(u.name).width;
      if (d) {
        if (k < 5) continue;
        if (take(s[0] + d.r + 2, s[1] - 8, s[0] + d.r + 6 + tw, s[1] + 8))
          L.names.push({ x: u.lx, y: u.ly, dx: d.r + 5 + tw / 2, dy: 0, rows, lh: z, font: ctx.font, ink: '#ffffff', halo: pal.sea });
        continue;
      }
      if (tw > w * 0.92 && u.name.includes(' ')) {
        const p = u.name.split(' ');
        let best = null;
        for (let i = 1; i < p.length; i++) {
          const r = [p.slice(0, i).join(' '), p.slice(i).join(' ')],
            m = Math.max(...r.map((t) => ctx.measureText(t).width));
          if (!best || m < best[0]) best = [m, r];
        }
        [tw, rows] = best;
      }
      const lh = z * 0.98,
        th = rows.length * lh;
      if (tw > w * 1.02 || th > h * 0.95) continue;
      for (const dy of [0, -h * 0.16, h * 0.16])
        if (take(s[0] - tw / 2 - 2, s[1] + dy - th / 2, s[0] + tw / 2 + 2, s[1] + dy + th / 2)) {
          const [ink, halo] = inkFor(s[0] - tw / 2, s[0] + tw / 2, s[1] + dy);
          L.names.push({ x: u.lx, y: u.ly, dx: 0, dy, rows, lh, font: ctx.font, ink, halo });
          break;
        }
    }
    // places not pinned yet, so there is something to tap when you zoom in
    if (k > 3.2) {
      const have = new Set(pins.map((p) => p.cc + p.n));
      let left = 46;
      ctx.font = '500 13px ' + FONT;
      const [ax, ay] = toWorld(0, 0),
        [bx, by] = toWorld(cw, ch);
      const near = units.filter(
        (u) => places[u.id] && u.box[3] > ay && u.box[1] < by && [-W, 0, W].some((o) => u.box[2] + o > ax && u.box[0] + o < bx),
      );
      const depth = k > 60 ? 400 : k > 25 ? 60 : k > 12 ? 24 : k > 6 ? 9 : 4,
        many = Math.min(depth, 400);
      for (let i = 0; i < many && left > 0; i++)
        for (const u of near) {
          const g = places[u.id][i];
          if (!g || left <= 0 || u.size * k < 44 || have.has(u.id + g.n) || (g.star && k < 9)) continue;
          const s = toScreen(g.x, g.y);
          if (!seen(s)) continue;
          const w = ctx.measureText(g.n).width;
          if (take(s[0] - 5, s[1] - 8, s[0] + 9 + w, s[1] + 8)) {
            const [ink, halo] = inkFor(s[0], s[0] + 7 + w, s[1]);
            L.ghosts.push({ x: g.x, y: g.y, t: g.n, star: g.star, place: g, w, ink: ink === pal.foilInk ? pal.ghost : ink, halo });
            left--;
          }
        }
    }
  }

  /* ---------- finding what was touched ---------- */
  function unitAtWorld(wx, wy) {
    const x = ((wx % W) + W) % W,
      lod = hiReady ? 'hi' : 'lo';
    let got = null;
    for (const u of units) {
      if (u.inert || !u[lod] || wy < u.box[1] || wy > u.box[3]) continue;
      for (const o of [0, W])
        if (x + o >= u.box[0] && x + o <= u.box[2] && hit.isPointInPath(u[lod].fill, x + o, wy) && (!got || u.size < got.size)) got = u;
    }
    return got;
  }
  function unitAt(px, py, reach = 16) {
    if (laidOut)
      for (const d of laidOut.discs) {
        const s = toScreen(d.x, d.y);
        if (Math.hypot(s[0] - px, s[1] - py) < d.r + 7) return d.u;
      }
    let u = unitAtWorld(...toWorld(px, py));
    if (u) return u;
    for (const r of [reach / 2, reach])
      for (let a = 0; a < 6.28; a += 0.785) if ((u = unitAtWorld(...toWorld(px + Math.cos(a) * r, py + Math.sin(a) * r)))) return u;
    return null;
  }
  function countryOf(lng, lat) {
    // the country a coordinate belongs to, or the closest within about 400 km
    const x = X(lng),
      y = Y(lat);
    let u = unitAtWorld(x, y);
    if (u) return u.id;
    for (let r = 0.15; r < 11; r *= 1.35)
      for (let a = 0; a < 6.28; a += 0.39) if ((u = unitAtWorld(x + Math.cos(a) * r, y + Math.sin(a) * r))) return u.id;
    return 'SEA';
  }

  /* ---------- scratching ---------- */
  function begin(u) {
    let s = partial.get(u.id);
    if (!s || s.step) {
      // sample points inside the shape, to know how much has been rubbed off
      const lod = hiReady ? 'hi' : 'lo',
        [a, b, c, d] = u.main,
        pts = [],
        n = 17;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const x = a + ((c - a) * (i + 0.5)) / n,
            y = b + ((d - b) * (j + 0.5)) / n;
          if (hit.isPointInPath(u[lod].fill, x, y)) pts.push([x, y]);
        }
      if (!pts.length) pts.push([u.lx, u.ly]);
      s = { lines: [], pts, hit: 0, stamp: on.status(u.id) === 'been' ? '' : on.status(u.id) };
      partial.set(u.id, s);
    }
    return s;
  }
  function rub(s, l, x, y) {
    const last = l.pts.at(-1),
      p = [x, y],
      r = l.r;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * 6.28,
        d = r * (0.7 + Math.random() * 0.35);
      p.push(x + Math.cos(a) * d, y + Math.sin(a) * d, r * (0.08 + Math.random() * 0.2));
    }
    l.pts.push(p);
    const [ax, ay] = last || p,
      dx = x - ax,
      dy = y - ay,
      len = dx * dx + dy * dy || 1;
    s.pts = s.pts.filter((q) => {
      const t = Math.max(0, Math.min(1, ((q[0] - ax) * dx + (q[1] - ay) * dy) / len));
      if (Math.hypot(q[0] - ax - t * dx, q[1] - ay - t * dy) < r) {
        s.hit++;
        return false;
      }
      return true;
    });
    if (!calm.matches && flakes.length < 160) {
      const [px, py] = toScreen(x, y);
      for (let i = 0; i < 2; i++)
        flakes.push({
          x: px + (Math.random() - 0.5) * 20,
          y: py,
          vx: (Math.random() - 0.5) * 3,
          vy: -Math.random() * 2.5,
          a: Math.random() * 6,
          s: (Math.random() - 0.5) * 0.4,
          z: 1.2 + Math.random() * 2.4,
          life: 0.8 + Math.random() * 0.3,
          c: pal.foil[1 + ((i + flakes.length) % 5)],
        });
    }
    return s.hit / (s.hit + s.pts.length);
  }
  function finish(id) {
    // the rest of the foil lifts away
    const s = partial.get(id);
    if (!s) return;
    if (calm.matches) {
      partial.delete(id);
      laidOut = null;
      return draw();
    }
    const t0 = performance.now();
    s.step = (now) => {
      s.alpha = Math.max(0, 1 - (now - t0) / 380);
      return s.alpha <= 0;
    };
    draw();
  }
  function reveal(id, stamp) {
    // scratch a whole country off by itself
    const u = byId.get(id);
    if (!u || calm.matches || !u.main) return void ((laidOut = null), draw());
    const [a, b, c, d] = u.main,
      w = c - a,
      h = d - b,
      k = V.k;
    if (Math.max(w, h) * k < 6) return void ((laidOut = null), draw());
    partial.delete(id);
    const s = begin(u);
    s.stamp = stamp === 'been' ? '' : stamp || '';
    const rows = Math.max(3, Math.min(8, Math.round((h * k) / 34))),
      r = (Math.max(h, w * 0.4) / rows) * 0.72,
      path = [];
    for (let i = 0; i <= rows; i++) path.push([i % 2 ? c + r * 0.2 : a - r * 0.2, b + (h * (i + 0.1)) / (rows + 0.2)]);
    const l = { r, pts: [] },
      steps = 34,
      t0 = performance.now();
    s.lines.push(l);
    let done = 0;
    s.step = (now) => {
      const t = Math.min(1, (now - t0) / 620);
      while (done < t * steps) {
        const q = (done / steps) * rows,
          i = Math.min(rows - 1, Math.floor(q)),
          f = q - i;
        rub(s, l, path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f);
        done++;
      }
      if (t >= 1) {
        const t1 = performance.now();
        s.step = (n) => {
          s.alpha = Math.max(0, 1 - (n - t1) / 260);
          return s.alpha <= 0;
        };
      }
      return false;
    };
    laidOut = null;
    draw();
  }

  /* ---------- touch, mouse, keys ---------- */
  const P = new Map();
  let g = null,
    glide = null;
  const at = (e) => {
    const b = cv.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  cv.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {}
    const [x, y] = at(e);
    P.set(e.pointerId, { x, y });
    anim = null;
    glide = null;
    on.touch?.();
    if (P.size === 1) {
      g = { x, y, t: performance.now(), sx: x, sy: y, vx: 0, vy: 0, last: performance.now() };
      if (scratchOn) {
        const u = unitAt(x, y, 10);
        if (u && on.status(u.id) !== 'been') {
          const s = begin(u),
            [wx, wy] = toWorld(x, y);
          g.scratch = { u, s, l: { r: 18 / V.k, pts: [] } };
          s.lines.push(g.scratch.l);
          progress(rub(s, g.scratch.l, wx, wy));
        }
      } else
        g.hold = setTimeout(() => {
          if (g && !g.moved && P.size === 1) {
            g.held = true;
            on.hold(...((w) => [LNG(w[0]), LAT(w[1])])(toWorld(g.sx, g.sy)));
          }
        }, 520);
    } else if (P.size === 2) {
      clearTimeout(g?.hold);
      const [a, b] = [...P.values()];
      g = { pinch: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, moved: true };
    }
    moving = 1;
    draw();
  });
  function progress(f) {
    const s = g.scratch;
    if (!s || s.done) return;
    if (f > 0.64 || s.u.size * V.k < 30) {
      s.done = true;
      on.scratched(s.u.id);
      finish(s.u.id);
    }
    draw();
  }
  cv.addEventListener('pointermove', (e) => {
    const p = P.get(e.pointerId);
    if (!p || !g) return;
    const [x, y] = at(e),
      dx = x - p.x,
      dy = y - p.y;
    p.x = x;
    p.y = y;
    if (P.size === 1 && !g.pinch) {
      if (g.scratch) {
        if (!g.scratch.done) {
          const [wx, wy] = toWorld(x, y);
          g.moved = true;
          progress(rub(g.scratch.s, g.scratch.l, wx, wy));
        }
        return;
      }
      if (!g.moved && Math.hypot(x - g.sx, y - g.sy) < 7) return;
      if (!g.moved) {
        g.moved = true;
        clearTimeout(g.hold);
      }
      if (g.held) return;
      const now = performance.now(),
        dt = Math.max(1, now - g.last);
      g.last = now;
      g.vx = g.vx * 0.6 + (dx / dt) * 0.4;
      g.vy = g.vy * 0.6 + (dy / dt) * 0.4;
      V.x -= dx / V.k;
      V.y -= dy / V.k;
      clamp();
      draw();
    } else if (P.size === 2 && g.pinch) {
      const [a, b] = [...P.values()],
        d = Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mx = (a.x + b.x) / 2,
        my = (a.y + b.y) / 2;
      V.x -= (mx - g.mx) / V.k;
      V.y -= (my - g.my) / V.k;
      g.mx = mx;
      g.my = my;
      const f = d / g.pinch;
      g.pinch = d;
      zoomAt(mx, my, f);
    }
  });
  let lastTap = 0;
  const up = (e) => {
    if (!P.delete(e.pointerId) || !g) return;
    clearTimeout(g.hold);
    if (P.size) {
      g = { x: 0, moved: true, sx: 0, sy: 0, vx: 0, vy: 0, last: performance.now() };
      return;
    }
    const was = g,
      now = performance.now();
    g = null;
    moving = 0;
    if (was.scratch) {
      if (!was.scratch.done && was.moved) on.rubbing?.(was.scratch.u.id);
    } else if (!was.moved && !was.held && e.type === 'pointerup' && now - was.t < 500) {
      if (now - lastTap < 300) {
        lastTap = 0;
        const [wx, wy] = toWorld(was.sx, was.sy);
        return fly({ x: V.x + wrap(wx - V.x) * 0.55, y: V.y + (wy - V.y) * 0.55, k: V.k * 2.2 }, 260);
      }
      lastTap = now;
      tap(was.sx, was.sy);
    } else if (was.moved && !was.pinch && now - was.last < 60 && Math.hypot(was.vx, was.vy) > 0.15 && !calm.matches) {
      let { vx, vy } = was,
        t = now;
      glide = anim = (n) => {
        if (glide !== anim) return false;
        const dt = Math.min(40, n - t);
        t = n;
        V.x -= (vx * dt) / V.k;
        V.y -= (vy * dt) / V.k;
        const f = 0.994 ** dt;
        vx *= f;
        vy *= f;
        clamp();
        if (Math.hypot(vx, vy) < 0.02) {
          anim = null;
          laidOut = null;
          on.moved?.();
        }
        return true;
      };
    }
    laidOut = null;
    on.moved?.();
    draw();
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  function tap(x, y) {
    const close = pins
      .map((p) => {
        const s = toScreen(p.x, p.y),
          z = V.k < 1.1 ? 0 : 13;
        return [Math.hypot(s[0] - x, s[1] - z - y), p];
      })
      .filter((a) => a[0] < 20)
      .sort((a, b) => a[0] - b[0]);
    if (close.length && V.k > 0.9) {
      const tight = close.filter((a) => a[0] < close[0][0] + 9).map((a) => a[1]);
      return on.tapPins(tight);
    }
    if (laidOut)
      for (const q of laidOut.ghosts) {
        const s = toScreen(q.x, q.y);
        if (x > s[0] - 13 && x < s[0] + q.w + 12 && Math.abs(y - s[1]) < 13) return on.tapPlace(q.place);
      }
    const u = unitAt(x, y);
    on.tapUnit(u ? u.id : null, LNG(toWorld(x, y)[0]), LAT(toWorld(x, y)[1]));
  }
  let wheelEnd;
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      anim = null;
      const [x, y] = at(e);
      moving = 1;
      zoomAt(x, y, Math.exp(-e.deltaY * (e.deltaMode ? 24 : 1) * (e.ctrlKey ? 0.01 : 0.0018)));
      clearTimeout(wheelEnd);
      wheelEnd = setTimeout(() => {
        moving = 0;
        laidOut = null;
        on.moved?.();
        draw();
      }, 130);
    },
    { passive: false },
  );
  cv.addEventListener('keydown', (e) => {
    const s = 80 / V.k,
      m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
    if (m) {
      e.preventDefault();
      fly({ x: V.x + m[0], y: V.y + m[1] }, 160);
    } else if (e.key === '+' || e.key === '=') fly({ ...V, k: V.k * 1.6 }, 180);
    else if (e.key === '-') fly({ ...V, k: V.k / 1.6 }, 180);
    else if (e.key === 'Enter') tap(cx(), cy());
  });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());

  /* ---------- size and theme ---------- */
  function resize() {
    const b = cv.getBoundingClientRect();
    if (!b.width || !b.height) return;
    dpr = Math.min(2, devicePixelRatio || 1);
    cw = b.width;
    ch = b.height;
    cv.width = scratchCv.width = Math.round(cw * dpr);
    cv.height = scratchCv.height = Math.round(ch * dpr);
    clamp();
    laidOut = null;
    need = true;
    frame(performance.now());
  }
  const sizer = new ResizeObserver(resize);
  sizer.observe(cv);
  function theme(dark) {
    pal = PALETTE[dark ? 'dark' : 'light'];
    buildTextures();
    laidOut = null;
    draw();
  }
  theme(false);
  need = false;
  document.fonts
    ?.load('600 14px "Barlow Condensed"')
    .then(() => {
      laidOut = null;
      draw();
    })
    .catch(() => {});

  return {
    addShapes,
    addStates,
    theme,
    zoomAt,
    fly,
    reveal,
    finish,
    countryOf,
    refresh() {
      laidOut = null;
      draw();
    },
    setPins(list) {
      pins = list.sort((a, b) => a.y - b.y);
      laidOut = null;
      draw();
    },
    setPlaces(p) {
      places = p;
      laidOut = null;
      draw();
    },
    setPad(p, ms = 0) {
      // the covered edges change: slide what was in the middle to the new middle
      const a = { ...pad },
        b = (padTo = { ...pad, ...p });
      if (!ms || calm.matches) {
        pad = b;
        padAnim = null;
        clamp();
        laidOut = null;
        draw();
        return on.moved?.();
      }
      const t0 = performance.now();
      padAnim = (now) => {
        const t = Math.min(1, (now - t0) / ms),
          e = 1 - (1 - t) ** 3;
        pad = {};
        for (const i in b) pad[i] = a[i] + (b[i] - a[i]) * e;
        if (!anim) clamp();
        if (t < 1) return true;
        pad = b;
        padAnim = null;
        laidOut = null;
        on.moved?.();
        return true;
      };
      draw();
    },
    select(id) {
      selected = id;
      draw();
    },
    forget(id) {
      partial.delete(id);
      draw();
    },
    set scratch(v) {
      scratchOn = v;
      cv.classList.toggle('coin', v);
    },
    zoom(f) {
      fly({ ...V, k: V.k * f }, 220);
    },
    world(ms) {
      fly({ x: X(11), y: (TOP + BOTTOM) / 2, k: kMin() }, ms);
    },
    home(ms) {
      fly(homeView(), ms);
    },
    goUnit(id, ms) {
      const u = byId.get(id);
      if (u) fitBox(u.size > 0.6 ? u.main : u.box, ms, u.size < 0.12 ? kMax : 120);
    },
    show(id) {
      // move only if it is tiny or hidden
      const u = byId.get(id);
      if (!u) return;
      const b = u.size > 0.6 ? u.main : u.box,
        k = V.k,
        w = (b[2] - b[0]) * k,
        h = (b[3] - b[1]) * k,
        aw = cw - padTo.l - padTo.r,
        ah = ch - padTo.t - padTo.b;
      if (w > aw || h > ah) return;
      if (
        Math.max(w, h) < 52 ||
        Math.abs(wrap((b[0] + b[2]) / 2 - V.x) * k) + w * 0.4 > aw / 2 ||
        Math.abs(((b[1] + b[3]) / 2 - V.y) * k) + h * 0.4 > ah / 2
      )
        this.goUnit(id);
    },
    goPoint(lng, lat, k, ms) {
      fly({ x: X(lng), y: Y(lat), k: Math.max(V.k, k) }, ms);
    },
    goPoints(list, ms) {
      let b = [1e9, 1e9, -1e9, -1e9];
      for (const [g, a] of list) {
        const x = X(g),
          y = Y(a);
        b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
      }
      if (list.length) fitBox(b, ms, 14);
    },
    centre() {
      return { lng: LNG(V.x), lat: LAT(V.y) };
    },
    focus() {
      return [cx(), cy()];
    },
    view(v) {
      if (v) {
        V = { ...V, ...v };
        clamp();
        laidOut = null;
        draw();
      }
      return { ...V };
    },
    picture(w, h) {
      const c = canvas(w, h),
        g = c.getContext('2d');
      paint(g, w, h, 1, { x: X(11), y: (TOP + BOTTOM) / 2, k: w / W }, w / 2, h / 2, false);
      return c;
    },
  };
}
