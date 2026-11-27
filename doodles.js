// Hand-drawn doodle engine, shared by the pages.
// Draws onto <canvas id="doodles">. Use Doodles.spawn(x, y) for a cluster,
// or Doodles.spawn(x, y, true, size) for a single doodle.
window.Doodles = (() => {
    /* ---------- settings ---------- */
    const DRAW_MS = 1000;   // a whole cluster is drawn within this
    const HOLD_MS = 600;    // how long it stays (after drawing) before fading
    const FADE_MS = 1000;   // how long the fade takes
    const SPREAD  = 1;      // how far a cluster scatters around the click
    const SIZE    = 0.55;   // overall doodle size (1 = original)
    const PALETTE = ['#FF4D6D', '#FFB627', '#2EC4B6', '#3A86FF', '#B15EFF', '#FF7AC6', '#FF7B39', '#9BE15D', '#FFE45E', '#5CE1E6'];
    const BG = '#0b0b0b';
    const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches; // no wobble, gentler timing

    const canvas = document.getElementById('doodles');
    const ctx = canvas.getContext('2d');
    const TAU = Math.PI * 2;
    const R = (a, b) => a + Math.random() * (b - a);
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const hash = (n) => { n = Math.sin(n * 127.1) * 43758.5453; return n - Math.floor(n); };

    /* ---------- crayon texture: a grainy pattern per colour ---------- */
    const grains = {};
    function grain(hex) {
      if (grains[hex]) return grains[hex];
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d'), im = g.createImageData(64, 64);
      const r = parseInt(hex.slice(1, 3), 16), gr = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
      for (let i = 0; i < 4096; i++) {
        const v = Math.random();
        im.data.set([r, gr, b, v < 0.28 ? 0 : v < 0.45 ? 90 : 235], i * 4);
      }
      g.putImageData(im, 0, 0);
      return (grains[hex] = ctx.createPattern(c, 'repeat'));
    }

    /* ---------- geometry helpers ---------- */
    function resample(pts, step = 3) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = out[out.length - 1], b = pts[i];
        const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      }
      return out;
    }
    const angleAt = (p, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
    const place = (p, cx, cy, a) => p.map(([x, y]) => [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]);
    const centre = (p) => p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]);

    function blob(r, wob = 0.2, over = 0) {
      const p = [], ph = R(0, 9);
      for (let t = 0; t <= TAU + over + 0.01; t += 0.16) {
        const m = 1 + Math.sin(t * 3 + ph) * wob + Math.sin(t * 5 - ph) * wob * 0.5 + (t > TAU ? (t - TAU) * 0.12 : 0);
        p.push([Math.cos(t) * r * m, Math.sin(t) * r * m]);
      }
      return p;
    }
    // straight-ish sides that bow a little, like a hand-drawn polygon
    function polygon(corners, bulge = 0.06) {
      const p = [];
      corners.forEach((a, i) => {
        const b = corners[(i + 1) % corners.length], bb = R(-1, 1) * bulge;
        const cx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * bb, cy = (a[1] + b[1]) / 2 + (b[0] - a[0]) * bb;
        for (let t = 0; t < 1; t += 0.08)
          p.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cx + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cy + t * t * b[1]]);
      });
      p.push(p[0]);
      return p;
    }

    /* ---------- shapes (closed) ---------- */
    const SHAPES = {
      circle: (r) => blob(r, 0.05, 0.3),
      blob: (r) => blob(r, 0.22),
      triangle: (r) => polygon([0, 1, 2].map((i) => [Math.cos(i * TAU / 3 - Math.PI / 2) * r * R(0.9, 1.1), Math.sin(i * TAU / 3 - Math.PI / 2) * r * R(0.9, 1.1)])),
      square: (r) => polygon([[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => [x * R(0.75, 0.9) + R(-3, 3), y * R(0.75, 0.9) + R(-3, 3)]), 0.05),
      arch: (r) => { const p = []; for (let t = Math.PI; t <= TAU + 0.01; t += 0.12) p.push([Math.cos(t) * r, Math.sin(t) * r * 1.05 + r * 0.35]); p.push([r * 0.98, r * 0.38], [-r, r * 0.36]); return p; },
      moon: (r) => { const p = []; for (let t = -1.9; t <= 1.9; t += 0.12) p.push([Math.cos(t) * r, Math.sin(t) * r]); for (let t = 1.6; t >= -1.6; t -= 0.12) p.push([Math.cos(t) * r * 0.65 - r * 0.25, Math.sin(t) * r * 0.8]); p.push(p[0]); return p; },
      lens: (r) => { const a = [], b = []; for (let t = 0; t <= 1.001; t += 0.07) { const hw = Math.sin(Math.PI * t) * r * 0.5; a.push([-r + 2 * r * t, -hw]); b.push([-r + 2 * r * t, hw]); } return [...a, ...b.reverse()]; },
      star: (r) => polygon(Array.from({ length: 10 }, (_, i) => { const rr = i % 2 ? r * 0.45 : r; return [Math.cos(i * TAU / 10 - Math.PI / 2) * rr * R(0.9, 1.08), Math.sin(i * TAU / 10 - Math.PI / 2) * rr * R(0.9, 1.08)]; }), 0.03),
      flower: (r) => { const p = [], n = Math.floor(R(5, 8)), ph = R(0, 9); for (let t = 0; t <= TAU + 0.01; t += 0.08) { const m = 0.72 + 0.28 * Math.abs(Math.sin(t * n / 2 + ph)); p.push([Math.cos(t) * r * m, Math.sin(t) * r * m]); } return p; },
    };

    /* ---------- loose marks (open lines) ---------- */
    const MARKS = {
      squiggle: (s) => { const p = [], L = s * 2.6, a = R(5, 9), f = R(0.09, 0.14); for (let x = 0; x <= L; x += 3) p.push([x - L / 2, Math.sin(x * f) * a]); return [p]; },
      zigzag: (s) => { const p = [], n = Math.floor(R(5, 8)), w = s * 0.3, h = s * 0.28; for (let i = 0; i <= n; i++) p.push([i * w - n * w / 2, (i % 2 ? h : -h) * R(0.8, 1.1)]); return [p]; },
      spiral: (s) => { const p = [], turns = R(2, 3); for (let t = 0; t < turns * TAU; t += 0.14) { const k = t / (turns * TAU); p.push([Math.cos(t) * s * 0.8 * k, Math.sin(t) * s * 0.8 * k]); } return [p]; },
      loops: (s) => { const p = [], n = 4, q = s * 0.28; for (let t = 0; t < n * TAU; t += 0.16) p.push([t * q / TAU * 1.7 - n * q * 0.85 + Math.cos(t) * q, Math.sin(t) * q]); return [p]; },
      plus: (s) => { const a = s * 0.45; return [[[-a, R(-2, 2)], [a, R(-2, 2)]], [[R(-2, 2), -a], [R(-2, 2), a]]]; },
      rings: (s) => [1, 2, 3].map((i) => { const r = s * 0.3 * i, g = R(0, TAU), p = []; for (let t = g; t < g + TAU - R(0.4, 1); t += 0.1) p.push([Math.cos(t) * r, Math.sin(t) * r]); return p; }),
      dashes: (s) => Array.from({ length: 5 }, (_, i) => { const a = -0.5 + i * 0.25; return [[Math.cos(a) * s * 0.4, Math.sin(a) * s * 0.4], [Math.cos(a) * s * 0.9, Math.sin(a) * s * 0.9]]; }),
    };

    /* ---------- textures inside shapes ---------- */
    function inside(shape, x, y) {
      let c = false;
      for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
        const [xi, yi] = shape[i], [xj, yj] = shape[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    }
    function rows(shape, ang, gap) {
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      shape.forEach(([x, y]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); });
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rad = Math.hypot(x1 - x0, y1 - y0) / 2, out = [];
      for (let o = -rad; o <= rad; o += gap) {
        const seg = [];
        for (let s = -rad; s <= rad; s += 2) {
          const x = cx + Math.cos(ang) * s - Math.sin(ang) * o, y = cy + Math.sin(ang) * s + Math.cos(ang) * o;
          if (inside(shape, x, y)) seg.push([x, y]);
        }
        if (seg.length > 2) out.push([seg[1], seg[seg.length - 2]]);
      }
      return out;
    }
    function texture(shape, kind) {
      const zigzagFill = (gap) => { const p = []; rows(shape, R(0, 3), gap).forEach((s, i) => p.push(...(i % 2 ? [s[1], s[0]] : s))); return p; };
      if (kind === 'hatch') { const p = zigzagFill(4.2); return p.length > 1 ? [{ pts: p, crayon: true, w: 1.6 }] : []; }
      if (kind === 'scribble') { const p = zigzagFill(2.6); return p.length > 1 ? [{ pts: p, crayon: true, w: 2.2 }] : []; }
      if (kind === 'stripes') return rows(shape, R(0, 3), R(7, 9)).map((s) => ({ pts: s, crayon: false, w: 2.4 }));
      if (kind === 'dots') {
        const c = centre(shape), pts = [];
        for (let tries = 0; pts.length < 14 && tries < 300; tries++) {
          const q = pick(shape), k = R(0, 0.85), x = c[0] + (q[0] - c[0]) * k, y = c[1] + (q[1] - c[1]) * k;
          if (inside(shape, x, y)) pts.push([x, y]);
        }
        return [{ kind: 'dots', pts, r: 2.2 }];
      }
      if (kind === 'inner') { const c = centre(shape); return [{ pts: shape.map(([x, y]) => [c[0] + (x - c[0]) * 0.55, c[1] + (y - c[1]) * 0.55]), crayon: false, w: 2.2 }]; }
      return [];
    }

    /* ---------- one click = one cluster ---------- */
    const clusters = [];
    // single = one doodle on its own (for the line that follows the mouse)
    function spawn(x, y, single = false, sizeMul = 1) {
      const scale = SIZE * Math.min(1.6, Math.max(0.75, Math.min(innerWidth, innerHeight) / 560)); // sized to the screen
      const colours = [...PALETTE].sort(() => Math.random() - 0.5);
      let ci = 0; const next = () => colours[ci++ % colours.length];
      const nShapes = single ? (Math.random() < 0.7 ? 1 : 0) : Math.floor(R(3, 6));
      const nMarks = single ? 1 - nShapes : Math.floor(R(2, 4)), slots = nShapes + nMarks, a0 = R(0, TAU);
      const around = (i, ring) => { const a = a0 + i / slots * TAU + R(-0.35, 0.35), d = ring * SPREAD * R(0.85, 1.2); return [Math.cos(a) * d, Math.sin(a) * d]; };
      const groups = [], used = [];

      for (let i = 0; i < nShapes; i++) {
        let k; do k = pick(Object.keys(SHAPES)); while (used.includes(k)); used.push(k);
        const r = i ? R(15, 24) : R(24, 32);
        const [cx, cy] = i ? around(i, R(55, 85)) : single ? [0, 0] : [R(-10, 10), R(-10, 10)];
        const shape = place(SHAPES[k](r), cx, cy, R(-0.7, 0.7));
        const fill = next(), line = Math.random() < 0.5 ? fill : next(), tex = next(), g = [];
        g.push({ kind: 'wash', pts: shape, c: fill });
        const cut = Math.random() < 0.5 ? Math.floor(shape.length * R(0.75, 0.92)) : shape.length; // some outlines don't quite close
        g.push({ pts: shape.slice(0, cut), c: line, w: R(3, 4.2), crayon: Math.random() < 0.3 });
        texture(shape, pick(['hatch', 'stripes', 'scribble', 'dots', 'inner', 'none', 'hatch'])).forEach((t) => g.push({ ...t, c: tex, isTexture: true }));
        groups.push(g);
      }
      for (let i = 0; i < nMarks; i++) {
        const [cx, cy] = single ? [0, 0] : around(nShapes + i, R(70, 100)), ang = R(0, TAU), c = next(), crayon = Math.random() < 0.5;
        groups.push(pick(Object.values(MARKS))(R(22, 30)).map((p) => ({ pts: place(p, cx, cy, ang), c, w: R(2.6, 3.6), crayon })));
      }

      // schedule: every group starts within the first half of DRAW_MS and finishes by DRAW_MS
      const ops = [];
      groups.forEach((g, gi) => {
        const gStart = gi / groups.length * DRAW_MS * 0.45; let t = gStart;
        g.forEach((o) => {
          o.kind = o.kind || 'line';
          if (o.kind !== 'dots') o.pts = resample(o.pts, o.kind === 'wash' ? 6 : 3);
          o.start = t;
          o.dur = o.kind === 'wash' ? 300 : o.kind === 'dots' ? 160 : o.isTexture ? 260 : Math.min(380, Math.max(140, o.pts.length * 3.5));
          t += o.kind === 'wash' ? 40 : o.dur * 0.6;
          if (o.start + o.dur > DRAW_MS) o.start = Math.max(gStart, DRAW_MS - o.dur);
          ops.push(o);
        });
      });
      const nFlecks = single ? Math.floor(R(0, 3)) : Math.floor(R(5, 10));
      for (let i = 0; i < nFlecks; i++) {
        const a = R(0, TAU), d = single ? R(22, 40) : R(40, 120) * SPREAD;
        ops.push({ kind: 'dots', pts: [[Math.cos(a) * d, Math.sin(a) * d]], c: pick(colours), r: R(1.2, 3), start: DRAW_MS * 0.3 + i / nFlecks * DRAW_MS * 0.55, dur: 120 });
      }

      clusters.push({ single, x, y, rot: R(-0.3, 0.3), sc: R(0.95, 1.15) * scale * sizeMul, ops, born: performance.now(), seed: R(0, 1000), life: DRAW_MS + HOLD_MS });
    }

    /* ---------- drawing ---------- */
    const wobble = (i, f, s, k, a) => STILL ? 0 : (hash(i * 0.37 + f * 13.1 + s + k) - 0.5) * 2 * a;

    function drawLine(o, n, f, s, alpha) {
      const p = o.pts; if (n < 2) return;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';

      if (o.crayon) { // two grainy passes, slightly offset
        ctx.strokeStyle = grain(o.c);
        for (let k = 0; k < 2; k++) {
          ctx.globalAlpha = alpha * 0.9; ctx.lineWidth = o.w * (k ? 0.7 : 1.1);
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = p[i][0] + wobble(i, f, s, 1 + k * 7, 1) + (k ? 0.8 : 0), y = p[i][1] + wobble(i, f, s, 2 + k * 7, 1);
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
        return;
      }

      // brush pen: ink pools at the start, the line swells then thins
      ctx.strokeStyle = o.c; ctx.fillStyle = o.c; ctx.globalAlpha = alpha;
      const total = p.length - 1;
      ctx.beginPath(); ctx.arc(p[0][0], p[0][1], o.w * 0.55, 0, TAU); ctx.fill();
      for (let i = 1; i < n; i++) {
        const t = i / total;
        const pressure = Math.pow(Math.sin(Math.min(1, t * 1.12 + 0.04) * Math.PI), 0.55) * 0.85 + 0.28 + Math.sin(i * 0.27 + s) * 0.12;
        ctx.lineWidth = o.w * 1.3 * pressure;
        ctx.beginPath();
        ctx.moveTo(p[i - 1][0] + wobble(i - 1, f, s, 1, 0.6), p[i - 1][1] + wobble(i - 1, f, s, 2, 0.6));
        ctx.lineTo(p[i][0] + wobble(i, f, s, 1, 0.6), p[i][1] + wobble(i, f, s, 2, 0.6));
        ctx.stroke();
      }
      // dry-brush streaks toward the end of thicker strokes
      if (o.w > 2.5) {
        ctx.strokeStyle = BG; ctx.globalAlpha = alpha * 0.5;
        for (let i = 1; i < n; i++) {
          if (i / total < 0.5 || hash(Math.floor(i / 6) + s) < 0.5) continue;
          const a = angleAt(p, i) + Math.PI / 2, off = (hash(i * 0.11 + s) - 0.5) * o.w * 0.7;
          ctx.lineWidth = o.w * 0.14;
          ctx.beginPath();
          ctx.moveTo(p[i - 1][0] + Math.cos(a) * off, p[i - 1][1] + Math.sin(a) * off);
          ctx.lineTo(p[i][0] + Math.cos(a) * off, p[i][1] + Math.sin(a) * off);
          ctx.stroke();
        }
      }
    }

    // see-through watercolour fill, a little off-register from its outline
    function drawWash(o, k, f, s, alpha) {
      const p = o.pts, c = centre(p), e = 1 - Math.pow(1 - k, 3);
      ctx.save();
      ctx.translate(c[0] + 3, c[1] - 3); ctx.scale(0.55 + 0.45 * e, 0.55 + 0.45 * e); ctx.translate(-c[0], -c[1]);
      ctx.beginPath();
      p.forEach((q, i) => { const x = q[0] + wobble(i, f >> 1, s, 5, 0.9), y = q[1] + wobble(i, f >> 1, s, 6, 0.9); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.fillStyle = o.c; ctx.globalAlpha = alpha * 0.42 * e; ctx.fill();
      ctx.strokeStyle = o.c; ctx.lineWidth = 1.5; ctx.globalAlpha = alpha * 0.4 * e; ctx.stroke();
      ctx.restore();
    }

    function drawDots(o, k, f, s, alpha) {
      const n = Math.ceil(k * o.pts.length);
      ctx.fillStyle = o.c; ctx.globalAlpha = alpha;
      for (let i = 0; i < n; i++) {
        ctx.beginPath();
        ctx.ellipse(o.pts[i][0] + wobble(i, f, s, 3, 0.5), o.pts[i][1], o.r * (1 + hash(i + s) * 0.5), o.r, hash(i) * 3, 0, TAU);
        ctx.fill();
      }
    }

    function frame(now) {
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      const f = Math.floor(now / 120); // lines "boil" about 8 times a second, like hand-drawn animation
      for (let j = clusters.length - 1; j >= 0; j--) {
        const d = clusters[j], age = now - d.born;
        if (age > d.life + FADE_MS) { clusters.splice(j, 1); continue; }
        const fade = age > d.life ? (age - d.life) / FADE_MS : 0, alpha = 1 - fade * fade;
        const pop = Math.min(1, age / 300), s = d.sc * (0.86 + 0.14 * (1 - Math.pow(1 - pop, 3)));
        ctx.save();
        ctx.translate(d.x, d.y); ctx.rotate(d.rot); ctx.scale(s, s);
        for (const o of d.ops) {
          const k = Math.max(0, Math.min(1, (age - o.start) / o.dur));
          if (k <= 0) continue;
          if (o.kind === 'wash') drawWash(o, k, f, d.seed, alpha);
          else if (o.kind === 'dots') drawDots(o, k, f, d.seed, alpha);
          else drawLine(o, Math.floor(k * o.pts.length), f, d.seed, alpha);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    }

    function resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    addEventListener('resize', resize);
    resize();
    requestAnimationFrame(frame);

  return { spawn, clusters, R, pick, STILL, PALETTE };
})();
