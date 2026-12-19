// PROTOTYPE, throwaway: camera lineup calibration for javiert01/MIDI-Scenes#87.
// Three variants of how a pianist lines up the Camera Feed under the Crystals,
// switchable via ?variant= and the floating bar. State lives in memory only.

const $ = (id) => document.getElementById(id);
const VARIANTS = [
  { key: 'A', name: 'Drag four corners (perspective)' },
  { key: 'B', name: 'Slide the picture under the guides' },
  { key: 'C', name: 'Play the end keys, click two corners' },
];

// ---------- notes ----------
const PC_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const isWhite = (n) => [0, 2, 4, 5, 7, 9, 11].includes(((n % 12) + 12) % 12);
const noteName = (n) => `${PC_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
const parseNote = (s) => {
  const m = /^([A-G])(-?\d)$/.exec(s);
  return 12 * (Number(m[2]) + 1) + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
};
const WHITE_KEYS = [];
for (let n = 21; n <= 108; n++) if (isWhite(n)) WHITE_KEYS.push(n);

// ---------- state ----------
const DIMS = { landscape: [1920, 1080], vertical: [1080, 1920] };
const freshVariantState = () => ({
  A: null, // corners in video px: [backLeft, backRight, frontRight, frontLeft]
  B: { tx: 0, ty: 0, sc: null, rot: 0, sy: 1, flip: false, r180: false },
  C: { step: null, P1: null, P2: null, F: null },
});
const S = {
  variant: new URLSearchParams(location.search).get('variant') ?? 'A',
  orient: 'landscape',
  density: 1,
  per: {
    landscape: {
      lo: parseNote('C2'),
      hi: parseNote('B6'),
      bandAuto: true,
      bandPct: 25,
      ...freshVariantState(),
    },
    vertical: {
      lo: parseNote('C3'),
      hi: parseNote('B5'),
      bandAuto: true,
      bandPct: 25,
      ...freshVariantState(),
    },
  },
  calibrating: false,
  held: new Map(), // note -> crystal
  crystals: [],
  flash: null,
  midiNames: [],
};
if (!VARIANTS.some((v) => v.key === S.variant)) S.variant = 'A';
const P = () => S.per[S.orient];

// ---------- geometry (a Key Range of any lowest..highest white key) ----------
function geom() {
  const [W, H] = DIMS[S.orient];
  const p = P();
  const whites = WHITE_KEYS.filter((n) => n >= p.lo && n <= p.hi);
  const N = whites.length;
  const kw = W / N;
  const autoH = Math.min(0.4 * H, Math.max(0.15 * H, kw * 6.4 * 1.08));
  const bh = p.bandAuto ? autoH : (p.bandPct / 100) * H;
  return { W, H, N, kw, bh, top: H - bh, whites, autoPct: (autoH / H) * 100 };
}
function inRange(n) {
  const p = P();
  return n >= p.lo && n <= p.hi;
}
function whiteIndex(g, n) {
  return g.whites.indexOf(n);
}
/** The key's rectangle within the band (band-local y) — white full height, black shorter. */
function keyRect(g, n) {
  if (isWhite(n)) return { x: whiteIndex(g, n) * g.kw, w: g.kw, h: g.bh, white: true };
  const i = whiteIndex(g, n - 1);
  const w = 0.6 * g.kw;
  const x = $('blackLayout').value === 'app' ? i * g.kw + (2 / 3) * g.kw : (i + 1) * g.kw - w / 2;
  return { x, w, h: 0.62 * g.bh, white: false };
}

// ---------- canvases ----------
const out = $('out');
const ctx = out.getContext('2d');
const raw = $('raw');
const rctx = raw.getContext('2d');
const video = document.createElement('video');
video.muted = true;
video.playsInline = true;
let stream = null;

function sizeOut() {
  const [W, H] = DIMS[S.orient];
  out.width = W * S.density;
  out.height = H * S.density;
}
sizeOut();
const vw = () => video.videoWidth || 1920;
const vh = () => video.videoHeight || 1080;
const hasVideo = () => video.readyState >= 2 && video.videoWidth > 0;

// ---------- WebGL helper for perspective (variant A) ----------
const glc = document.createElement('canvas');
const gl = glc.getContext('webgl', { premultipliedAlpha: false });
const glProg = (() => {
  const vs = `attribute vec2 a; void main(){ gl_Position = vec4(a,0.,1.); }`;
  const fs = `precision highp float;
    uniform sampler2D uTex; uniform mat3 uH; uniform vec2 uSize; uniform vec2 uVid;
    void main(){
      vec2 uv = vec2(gl_FragCoord.x/uSize.x, 1.0 - gl_FragCoord.y/uSize.y);
      vec3 p = uH * vec3(uv, 1.0);
      vec2 s = p.xy / p.z / uVid;
      if (s.x < 0. || s.y < 0. || s.x > 1. || s.y > 1.) gl_FragColor = vec4(0.,0.,0.,1.);
      else gl_FragColor = texture2D(uTex, s);
    }`;
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  return {
    uH: gl.getUniformLocation(prog, 'uH'),
    uSize: gl.getUniformLocation(prog, 'uSize'),
    uVid: gl.getUniformLocation(prog, 'uVid'),
  };
})();

/** Homography taking the unit square (0,0)(1,0)(1,1)(0,1) to quad p0..p3 (Heckbert). */
function squareToQuad([p0, p1, p2, p3]) {
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  let g = 0;
  let h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const dx1 = p1.x - p2.x,
      dx2 = p3.x - p2.x,
      dy1 = p1.y - p2.y,
      dy2 = p3.y - p2.y;
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  return {
    a: p1.x - p0.x + g * p1.x,
    b: p3.x - p0.x + h * p3.x,
    c: p0.x,
    d: p1.y - p0.y + g * p1.y,
    e: p3.y - p0.y + h * p3.y,
    f: p0.y,
    g,
    h,
  };
}
const applyH = (H, u, v) => {
  const w = H.g * u + H.h * v + 1;
  return { x: (H.a * u + H.b * v + H.c) / w, y: (H.d * u + H.e * v + H.f) / w };
};

function defaultCorners() {
  const W = vw(),
    Hh = vh();
  return [
    { x: 0.08 * W, y: 0.35 * Hh },
    { x: 0.92 * W, y: 0.35 * Hh },
    { x: 0.92 * W, y: 0.75 * Hh },
    { x: 0.08 * W, y: 0.75 * Hh },
  ];
}

/** Band-local px → video px, as a function, for whichever variant is live (null if uncalibrated). */
function bandToVideo(g) {
  const p = P();
  if (S.variant === 'A') {
    if (!p.A) return null;
    if ($('aRenderer').value === 'gl') {
      const H = squareToQuad(p.A);
      return (x, y) => applyH(H, x / g.W, y / g.bh);
    }
    const M = affineFromA(g, p.A);
    return (x, y) => M.transformPoint(new DOMPoint(x, y));
  }
  if (S.variant === 'B') {
    const M = bTransform(g).inverse();
    return (x, y) => M.transformPoint(new DOMPoint(x, y));
  }
  const M = affineFromC(g, p.C);
  if (!M) return null;
  return (x, y) => M.transformPoint(new DOMPoint(x, y));
}

/** A's 2D fallback: the affine fixed by back-left, back-right and front-left (keystone ignored). */
function affineFromA(g, [bl, br, , fl]) {
  return new DOMMatrix([
    (br.x - bl.x) / g.W,
    (br.y - bl.y) / g.W,
    (fl.x - bl.x) / g.bh,
    (fl.y - bl.y) / g.bh,
    bl.x,
    bl.y,
  ]);
}
/** C: back edge from P1 to P2, key length from the front-edge point's distance to that line. */
function affineFromC(g, c) {
  if (!c.P1 || !c.P2 || !c.F) return null;
  const dx = c.P2.x - c.P1.x,
    dy = c.P2.y - c.P1.y;
  const len = Math.hypot(dx, dy);
  let nx = -dy / len,
    ny = dx / len;
  let L = (c.F.x - c.P1.x) * nx + (c.F.y - c.P1.y) * ny;
  if (L < 0) {
    nx = -nx;
    ny = -ny;
    L = -L;
  }
  return new DOMMatrix([dx / g.W, dy / g.W, (L * nx) / g.bh, (L * ny) / g.bh, c.P1.x, c.P1.y]);
}
/** B: video px → band-local px. */
function bTransform(g) {
  const b = P().B;
  if (b.sc === null) b.sc = g.W / vw();
  return new DOMMatrix()
    .translate(g.W / 2 + b.tx, g.bh / 2 + b.ty)
    .rotate(b.rot + (b.r180 ? 180 : 0))
    .scale(b.sc * (b.flip ? -1 : 1), b.sc * b.sy)
    .translate(-vw() / 2, -vh() / 2);
}

// ---------- drawing the band ----------
const stats = { band: [], frame: [], camFrames: 0, camFps: 0, lastFrameT: 0 };
const push = (arr, v) => {
  arr.push(v);
  if (arr.length > 300) arr.shift();
};
const pct = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

function drawBand(g) {
  const d = S.density;
  const p = P();
  ctx.save();
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, g.top, g.W, g.bh);
  if (!hasVideo()) {
    ctx.fillStyle = '#888';
    ctx.font = `${g.bh * 0.12}px system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText('No camera picture yet: press Start camera', g.W / 2, g.top + g.bh / 2);
    ctx.restore();
    return;
  }
  const t0 = performance.now();
  if (S.variant === 'A' && p.A && $('aRenderer').value === 'gl') {
    const w = Math.round(g.W * d),
      h = Math.round(g.bh * d);
    if (glc.width !== w || glc.height !== h) {
      glc.width = w;
      glc.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    const H = squareToQuad(p.A);
    gl.uniformMatrix3fv(glProg.uH, false, [H.a, H.d, H.g, H.b, H.e, H.h, H.c, H.f, 1]);
    gl.uniform2f(glProg.uSize, w, h);
    gl.uniform2f(glProg.uVid, vw(), vh());
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(glc, 0, g.top, g.W, g.bh);
  } else {
    let M = null; // video px -> band-local px
    if (S.variant === 'A' && p.A) M = affineFromA(g, p.A).inverse();
    else if (S.variant === 'B') M = bTransform(g);
    else if (S.variant === 'C') M = affineFromC(g, p.C)?.inverse() ?? null;
    if (!M) {
      // uncalibrated: show the whole frame, letterboxed, so it doesn't look broken
      const s = Math.min(g.W / vw(), g.bh / vh());
      M = new DOMMatrix().translate((g.W - vw() * s) / 2, (g.bh - vh() * s) / 2).scale(s);
    }
    ctx.beginPath();
    ctx.rect(0, g.top, g.W, g.bh);
    ctx.clip();
    ctx.setTransform(new DOMMatrix().scale(d).translate(0, g.top).multiply(M));
    ctx.drawImage(video, 0, 0);
  }
  push(stats.band, performance.now() - t0);
  const lined = S.variant === 'A' ? p.Adone : S.variant === 'C' ? !!affineFromC(g, p.C) : true;
  if (!lined) {
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const msg = 'Not lined up yet: press Calibrate to fit your real keys under the Crystals';
    ctx.font = `bold ${Math.max(16, g.bh * 0.08)}px system-ui`;
    ctx.textAlign = 'center';
    const w = ctx.measureText(msg).width + 40;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect((g.W - w) / 2, g.top + g.bh / 2 - g.bh * 0.09, w, g.bh * 0.15);
    ctx.fillStyle = '#fde047';
    ctx.fillText(msg, g.W / 2, g.top + g.bh / 2 + g.bh * 0.02);
  }
  ctx.restore();
}

/** Guide colour: magenta over a dark outline, so it reads on white keys and on black ones. */
const GUIDE = '#ff2bd6';
function drawGuides(g) {
  const mode = $('guides').value;
  if (mode === 'off') return;
  ctx.save();
  ctx.setTransform(S.density, 0, 0, S.density, 0, 0);
  ctx.translate(0, g.top);
  if (mode === 'ghost') {
    ctx.globalAlpha = 0.4;
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    for (const n of g.whites) {
      const r = keyRect(g, n);
      ctx.fillRect(r.x, 0, r.w, r.h);
      ctx.strokeRect(r.x, 0, r.w, r.h);
    }
    ctx.fillStyle = '#000';
    for (let n = P().lo; n <= P().hi; n++)
      if (!isWhite(n)) {
        const r = keyRect(g, n);
        ctx.fillRect(r.x, 0, r.w, r.h);
      }
    ctx.globalAlpha = 1;
  } else {
    for (const [style, width] of [
      ['rgba(0,0,0,0.85)', 4],
      [GUIDE, 1.5],
    ]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      for (let i = 1; i < g.N; i++) {
        ctx.beginPath();
        ctx.moveTo(i * g.kw, 0);
        ctx.lineTo(i * g.kw, g.bh);
        ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    for (let n = P().lo; n <= P().hi; n++)
      if (!isWhite(n)) {
        const r = keyRect(g, n);
        ctx.fillRect(r.x, 0, r.w, r.h);
      }
  }
  ctx.fillStyle = '#fde047';
  ctx.font = `bold ${Math.max(12, g.kw * 0.38)}px system-ui`;
  ctx.textAlign = 'center';
  for (const n of g.whites)
    if (n % 12 === 0 || n === P().lo || n === P().hi) {
      ctx.fillText(noteName(n), whiteIndex(g, n) * g.kw + g.kw / 2, g.bh - g.kw * 0.35);
    }
  ctx.strokeStyle = '#22d3ee';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 1.5);
  ctx.lineTo(g.W, 1.5);
  ctx.stroke();
  ctx.restore();
}

function drawLitKeys(g) {
  if (!$('lightKeys').checked) return;
  ctx.save();
  ctx.setTransform(S.density, 0, 0, S.density, 0, 0);
  ctx.translate(0, g.top);
  for (const n of S.held.keys()) {
    if (!inRange(n)) continue;
    const r = keyRect(g, n);
    ctx.fillStyle = r.x + r.w / 2 < g.W / 2 ? 'rgba(170,85,255,0.5)' : 'rgba(255,90,20,0.5)';
    ctx.fillRect(r.x, 0, r.w, r.h);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x, 0, r.w, r.h);
  }
  ctx.restore();
}

// ---------- Crystals (stand-ins: grow from the top while held, fall to the floor) ----------
function noteOn(n) {
  if (S.variant === 'C' && S.calibrating && captureCKey(n)) return;
  if (S.variant === 'A' && S.calibrating && S.armedEnd) setEndFromKey(n);
  if (!inRange(n)) {
    S.flash = {
      text: `${noteName(n)} is outside the Key Range: no Crystal`,
      until: performance.now() + 1500,
    };
    S.held.set(n, null);
    return;
  }
  const g = geom();
  const r = keyRect(g, n);
  const w = g.kw * 0.5;
  const x = $('crystalPos').value === 'app' ? r.x : r.x + r.w / 2 - w / 2;
  const c = {
    n,
    x,
    w,
    y: 0,
    len: 2,
    held: true,
    color: x < g.W / 2 ? [170, 85, 255] : [255, 90, 20],
  };
  S.crystals.push(c);
  S.held.set(n, c);
}
function noteOff(n) {
  const c = S.held.get(n);
  if (c) c.held = false;
  S.held.delete(n);
}
window.__note = (n, on = true) => (on ? noteOn(n) : noteOff(n)); // for poking without a keyboard
window.__S = S;

function drawCrystals(g) {
  const rate = 7 * (g.H / 1080);
  ctx.save();
  ctx.setTransform(S.density, 0, 0, S.density, 0, 0);
  ctx.beginPath();
  ctx.rect(0, 0, g.W, g.top);
  ctx.clip();
  for (const c of S.crystals) {
    if (c.held) c.len = Math.min(c.len + rate, g.top);
    else c.y += rate;
    const [r, gg, b] = c.color;
    ctx.fillStyle = `rgba(${r},${gg},${b},0.12)`;
    ctx.fillRect(c.x - c.w * 0.4, c.y, c.w * 1.8, c.len);
    ctx.fillStyle = `rgba(${r},${gg},${b},0.55)`;
    ctx.fillRect(c.x, c.y, c.w, c.len);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(c.x, c.y, c.w, c.len);
  }
  S.crystals = S.crystals.filter((c) => c.y < g.top);
  ctx.restore();
}

// ---------- the raw-frame calibration view (A and C) ----------
let rawFit = { x: 0, y: 0, s: 1 };
let drag = null; // { kind:'A', i } while dragging a handle
let mouse = null;
function sizeRaw() {
  const r = raw.getBoundingClientRect();
  const dpr = devicePixelRatio;
  if (raw.width !== Math.round(r.width * dpr)) raw.width = Math.round(r.width * dpr);
  if (raw.height !== Math.round(r.height * dpr)) raw.height = Math.round(r.height * dpr);
  const pipH = raw.height * 0.22;
  const availH = raw.height - pipH - 16 * dpr;
  const s = Math.min(raw.width / vw(), availH / vh());
  rawFit = { x: (raw.width - vw() * s) / 2, y: 8 * dpr, s, pipH };
}
const vidToRaw = (p) => ({ x: rawFit.x + p.x * rawFit.s, y: rawFit.y + p.y * rawFit.s });
const rawToVid = (x, y) => ({ x: (x - rawFit.x) / rawFit.s, y: (y - rawFit.y) / rawFit.s });
function rawPointer(e) {
  const r = raw.getBoundingClientRect();
  return { x: (e.clientX - r.left) * devicePixelRatio, y: (e.clientY - r.top) * devicePixelRatio };
}

function setEndFromKey(n) {
  const p = P();
  if (!isWhite(n)) {
    S.flash = {
      text: `${noteName(n)} is a black key: play the white key at the end`,
      until: performance.now() + 1500,
    };
    return;
  }
  const lower = S.armedEnd === 'lo';
  const lo = lower ? n : p.lo,
    hi = lower ? p.hi : n;
  if (WHITE_KEYS.filter((k) => k >= lo && k <= hi).length < 15) {
    S.flash = { text: 'That would be under two octaves', until: performance.now() + 1500 };
    return;
  }
  p.lo = lo;
  p.hi = hi;
  S.armedEnd = null;
  syncRangeUi();
  S.flash = {
    text: `${lower ? 'Lowest' : 'Highest'} key set to ${noteName(n)}`,
    until: performance.now() + 1500,
  };
}

const C_STEPS = {
  lowKey: 'Play the LOWEST white key you can see in full on camera',
  highKey: 'Play the HIGHEST white key you can see in full on camera',
  P1: 'Click the BACK-LEFT corner of the lowest key, where it meets the fallboard',
  P2: 'Click the BACK-RIGHT corner of the highest key, where it meets the fallboard',
  F: 'Click anywhere on the keys’ FRONT edge',
};
function captureCKey(n) {
  const c = P().C;
  if (c.step !== 'lowKey' && c.step !== 'highKey') return false;
  if (!isWhite(n)) {
    S.flash = {
      text: `${noteName(n)} is a black key: play a white one`,
      until: performance.now() + 1500,
    };
    return true;
  }
  if (c.step === 'lowKey') {
    c.lowCaught = n;
    c.step = 'highKey';
  } else {
    const lo = Math.min(c.lowCaught, n),
      hi = Math.max(c.lowCaught, n);
    if (WHITE_KEYS.filter((k) => k >= lo && k <= hi).length < 15) {
      S.flash = {
        text: 'That’s under two octaves: play a higher key',
        until: performance.now() + 2000,
      };
      return true;
    }
    P().lo = lo;
    P().hi = hi;
    syncRangeUi();
    c.step = 'P1';
  }
  return true;
}

function drawRaw() {
  sizeRaw();
  const dpr = devicePixelRatio;
  rctx.setTransform(1, 0, 0, 1, 0, 0);
  rctx.fillStyle = '#0b0b0c';
  rctx.fillRect(0, 0, raw.width, raw.height);
  if (!hasVideo()) {
    rctx.fillStyle = '#aaa';
    rctx.font = `${16 * dpr}px system-ui`;
    rctx.fillText('Start the camera first', 20 * dpr, 40 * dpr);
    return;
  }
  rctx.drawImage(video, rawFit.x, rawFit.y, vw() * rawFit.s, vh() * rawFit.s);
  const g = geom();
  const p = P();

  // predicted key boundaries, projected onto the raw frame
  const b2v = bandToVideo(g);
  if (b2v) {
    for (let i = 0; i <= g.N; i++) {
      const a = vidToRaw(b2v(i * g.kw, 0)),
        z = vidToRaw(b2v(i * g.kw, g.bh));
      const end = i === 0 || i === g.N;
      const octave = i < g.N && g.whites[i] % 12 === 0;
      const wide = end || octave ? 2.5 : 1.5;
      for (const [style, width] of [
        ['rgba(0,0,0,0.85)', wide + 2.5],
        [end ? '#fde047' : GUIDE, wide],
      ]) {
        rctx.strokeStyle = style;
        rctx.lineWidth = width * dpr;
        rctx.beginPath();
        rctx.moveTo(a.x, a.y);
        rctx.lineTo(z.x, z.y);
        rctx.stroke();
      }
      if (octave || i === 0 || i === g.N - 1) {
        const q = vidToRaw(b2v((i + 0.5) * g.kw, g.bh * 0.85));
        rctx.font = `bold ${12 * dpr}px system-ui`;
        rctx.textAlign = 'center';
        rctx.lineWidth = 3 * dpr;
        rctx.strokeStyle = '#000';
        rctx.strokeText(noteName(g.whites[i]), q.x, q.y);
        rctx.fillStyle = '#fde047';
        rctx.fillText(noteName(g.whites[i]), q.x, q.y);
        rctx.textAlign = 'start';
      }
    }
    rctx.strokeStyle = '#22d3ee';
    rctx.lineWidth = 2.5 * dpr;
    rctx.beginPath();
    for (let i = 0; i <= 20; i++) {
      const q = vidToRaw(b2v((i / 20) * g.W, 0));
      i ? rctx.lineTo(q.x, q.y) : rctx.moveTo(q.x, q.y);
    }
    rctx.stroke();
    // held keys, projected
    for (const n of S.held.keys()) {
      if (!inRange(n)) continue;
      const r = keyRect(g, n);
      const pts = [
        [r.x, 0],
        [r.x + r.w, 0],
        [r.x + r.w, r.h],
        [r.x, r.h],
      ].map(([x, y]) => vidToRaw(b2v(x, y)));
      rctx.fillStyle = 'rgba(253,224,71,0.45)';
      rctx.beginPath();
      pts.forEach((q, i) => (i ? rctx.lineTo(q.x, q.y) : rctx.moveTo(q.x, q.y)));
      rctx.fill();
    }
  }

  if (S.variant === 'A') {
    if (!p.A) p.A = defaultCorners();
    const labels = ['back-left', 'back-right', 'front-right', 'front-left'];
    p.A.forEach((pt, i) => {
      const q = vidToRaw(pt);
      rctx.fillStyle = i < 2 ? '#22d3ee' : '#f472b6';
      rctx.beginPath();
      rctx.arc(q.x, q.y, 9 * dpr, 0, Math.PI * 2);
      rctx.fill();
      rctx.strokeStyle = '#000';
      rctx.lineWidth = 2 * dpr;
      rctx.stroke();
      rctx.fillStyle = '#fff';
      rctx.font = `bold ${12 * dpr}px system-ui`;
      const key =
        i === 0 || i === 3 ? `${noteName(p.lo)} left edge` : `${noteName(p.hi)} right edge`;
      rctx.fillText(
        `${labels[i]} · ${key}`,
        q.x +
          (i === 1 || i === 2
            ? -12 * dpr - rctx.measureText(`${labels[i]} · ${key}`).width
            : 12 * dpr),
        q.y + (i < 2 ? -10 : 18) * dpr,
      );
    });
  }
  if (S.variant === 'C') {
    const c = p.C;
    for (const [k, col] of [
      ['P1', '#22d3ee'],
      ['P2', '#22d3ee'],
      ['F', '#f472b6'],
    ]) {
      if (!c[k]) continue;
      const q = vidToRaw(c[k]);
      rctx.fillStyle = col;
      rctx.beginPath();
      rctx.arc(q.x, q.y, 7 * dpr, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  // loupe while dragging or picking
  const picking = S.variant === 'C' && ['P1', 'P2', 'F'].includes(p.C.step);
  if (mouse && (drag || picking)) {
    const R = 70 * dpr,
      Z = 4;
    const v = rawToVid(mouse.x, mouse.y);
    const cx = mouse.x + R + 20 * dpr > raw.width ? mouse.x - R - 20 * dpr : mouse.x + R + 20 * dpr;
    const cy = Math.max(R, mouse.y - R - 20 * dpr);
    rctx.save();
    rctx.beginPath();
    rctx.arc(cx, cy, R, 0, Math.PI * 2);
    rctx.clip();
    const sw = (2 * R) / (rawFit.s * Z);
    rctx.drawImage(video, v.x - sw / 2, v.y - sw / 2, sw, sw, cx - R, cy - R, 2 * R, 2 * R);
    rctx.strokeStyle = '#fde047';
    rctx.lineWidth = 1 * dpr;
    rctx.beginPath();
    rctx.moveTo(cx - R, cy);
    rctx.lineTo(cx + R, cy);
    rctx.moveTo(cx, cy - R);
    rctx.lineTo(cx, cy + R);
    rctx.stroke();
    rctx.restore();
    rctx.strokeStyle = '#fde047';
    rctx.lineWidth = 2 * dpr;
    rctx.beginPath();
    rctx.arc(cx, cy, R, 0, Math.PI * 2);
    rctx.stroke();
  }

  // instruction
  let msg = '';
  if (S.variant === 'A') {
    const g2 = geom();
    msg = S.armedEnd
      ? `Now play the key under the ${S.armedEnd === 'lo' ? 'LEFT' : 'RIGHT'} handles · Key Range ${noteName(p.lo)}–${noteName(p.hi)} (${g2.N} white keys)`
      : `Drag each end's handles onto its key, then play that key · Key Range ${noteName(p.lo)}–${noteName(p.hi)} (${g2.N} white keys)`;
  }
  if (S.variant === 'C')
    msg = C_STEPS[p.C.step] ?? 'Calibrated. Play to check, then press Done (or Calibrate to redo)';
  if (msg) {
    rctx.font = `bold ${15 * dpr}px system-ui`;
    const w = rctx.measureText(msg).width + 24 * dpr;
    rctx.fillStyle = 'rgba(0,0,0,0.75)';
    rctx.fillRect((raw.width - w) / 2, rawFit.y + 10 * dpr, w, 32 * dpr);
    rctx.fillStyle = '#fde047';
    rctx.textAlign = 'center';
    rctx.fillText(msg, raw.width / 2, rawFit.y + 32 * dpr);
    if (S.flash && performance.now() < S.flash.until) {
      const fw = rctx.measureText(S.flash.text).width + 24 * dpr;
      rctx.fillStyle = 'rgba(0,0,0,0.75)';
      rctx.fillRect((raw.width - fw) / 2, rawFit.y + 48 * dpr, fw, 32 * dpr);
      rctx.fillStyle = '#fff';
      rctx.fillText(S.flash.text, raw.width / 2, rawFit.y + 70 * dpr);
    }
    rctx.textAlign = 'start';
  }

  // picture-in-picture of the resulting canvas bottom (the band + a strip of Crystal area)
  const strip = g.bh * 1.35;
  const sy0 = (g.H - strip) * S.density;
  const pw = Math.min(raw.width - 16 * dpr, (rawFit.pipH * g.W) / strip);
  const ph = (pw * strip) / g.W;
  const px = (raw.width - pw) / 2,
    py = raw.height - ph - 8 * dpr;
  rctx.drawImage(out, 0, sy0, out.width, strip * S.density, px, py, pw, ph);
  rctx.strokeStyle = '#555';
  rctx.lineWidth = 1;
  rctx.strokeRect(px, py, pw, ph);
}

raw.addEventListener('pointerdown', (e) => {
  const m = rawPointer(e);
  const p = P();
  if (S.variant === 'A' && p.A) {
    let best = -1,
      bd = 30 * devicePixelRatio;
    p.A.forEach((pt, i) => {
      const q = vidToRaw(pt);
      const dd = Math.hypot(q.x - m.x, q.y - m.y);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    if (best >= 0) {
      S.armedEnd = best === 0 || best === 3 ? 'lo' : 'hi';
      drag = { i: best, ox: vidToRaw(p.A[best]).x - m.x, oy: vidToRaw(p.A[best]).y - m.y };
      raw.setPointerCapture(e.pointerId);
    }
  } else if (S.variant === 'C' && ['P1', 'P2', 'F'].includes(p.C.step)) {
    p.C[p.C.step] = rawToVid(m.x, m.y);
    p.C.step = { P1: 'P2', P2: 'F', F: null }[p.C.step];
  }
});
raw.addEventListener('pointermove', (e) => {
  mouse = rawPointer(e);
  if (drag) P().A[drag.i] = rawToVid(mouse.x + drag.ox, mouse.y + drag.oy);
});
raw.addEventListener('pointerup', () => {
  drag = null;
});
raw.addEventListener('pointerleave', () => {
  mouse = null;
});

// ---------- B: direct manipulation on the output canvas ----------
const outPoint = (e) => {
  const r = out.getBoundingClientRect();
  const [W, H] = DIMS[S.orient];
  return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
};
let bDrag = null;
out.addEventListener('pointerdown', (e) => {
  if (S.variant !== 'B') return;
  const q = outPoint(e);
  if (q.y < geom().top) return;
  bDrag = q;
  out.setPointerCapture(e.pointerId);
});
out.addEventListener('pointermove', (e) => {
  if (!bDrag) return;
  const q = outPoint(e);
  P().B.tx += q.x - bDrag.x;
  P().B.ty += q.y - bDrag.y;
  bDrag = q;
});
out.addEventListener('pointerup', () => {
  bDrag = null;
});
out.addEventListener(
  'wheel',
  (e) => {
    if (S.variant !== 'B') return;
    e.preventDefault();
    const b = P().B;
    if (e.shiftKey) b.rot = Math.max(-20, Math.min(20, b.rot + (e.deltaY || e.deltaX) * 0.01));
    else if (e.altKey) b.sy = Math.max(0.3, Math.min(3, b.sy * Math.exp(-e.deltaY * 0.002)));
    else if (b.sc !== null) b.sc *= Math.exp(-e.deltaY * 0.0015);
    syncBUi();
  },
  { passive: false },
);

// ---------- main loop ----------
function frame(t) {
  if (stats.lastFrameT) push(stats.frame, t - stats.lastFrameT);
  stats.lastFrameT = t;
  const g = geom();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const grad = ctx.createLinearGradient(0, 0, 0, out.height);
  grad.addColorStop(0, '#0b1026');
  grad.addColorStop(1, '#1a1033');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, out.width, out.height);
  drawCrystals(g);
  drawBand(g);
  drawGuides(g);
  drawLitKeys(g);
  if (S.flash && t < S.flash.until) {
    ctx.save();
    ctx.setTransform(S.density, 0, 0, S.density, 0, 0);
    ctx.font = `bold ${g.H * 0.03}px system-ui`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fde047';
    ctx.fillText(S.flash.text, g.W / 2, g.top - g.H * 0.04);
    ctx.restore();
  }
  if (S.calibrating) drawRaw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// camera fps via requestVideoFrameCallback
function countVideoFrames() {
  stats.camFrames++;
  video.requestVideoFrameCallback(countVideoFrames);
}
setInterval(() => {
  stats.camFps = stats.camFrames;
  stats.camFrames = 0;
}, 1000);

function hudText() {
  const g = geom();
  const track = stream?.getVideoTracks()[0];
  const st = track?.getSettings() ?? {};
  const renderer =
    S.variant === 'A' && P().A && $('aRenderer').value === 'gl'
      ? 'WebGL quad → drawImage'
      : '2D drawImage + transform';
  return [
    `variant      ${S.variant} (${VARIANTS.find((v) => v.key === S.variant).name})`,
    `camera       ${track?.label ?? '—'}`,
    `settings     ${st.width ?? '—'}×${st.height ?? '—'} @ ${st.frameRate ? st.frameRate.toFixed(1) : '—'} fps`,
    `camera fps   ${stats.camFps} (measured)`,
    `canvas       ${g.W}×${g.H} @ density ${S.density} · ${S.orient}`,
    `key range    ${noteName(P().lo)}–${noteName(P().hi)} (${g.N} white keys, ${g.kw.toFixed(1)} px each)`,
    `band         ${g.bh.toFixed(0)} px = ${((g.bh / g.H) * 100).toFixed(1)}% (auto ${g.autoPct.toFixed(1)}%)`,
    `renderer     ${renderer}`,
    `band draw    median ${pct(stats.band, 0.5).toFixed(2)} ms · p95 ${pct(stats.band, 0.95).toFixed(2)} ms`,
    `frame        median ${pct(stats.frame, 0.5).toFixed(1)} ms · p95 ${pct(stats.frame, 0.95).toFixed(1)} ms`,
    `MIDI inputs  ${S.midiNames.join(', ') || '—'}`,
    `browser      ${navigator.userAgent.match(/(Chrome|Edg|OPR)\/[\d.]+/g)?.join(' ') ?? navigator.userAgent}`,
  ].join('\n');
}
setInterval(() => {
  $('hud').textContent = hudText();
  $('bandVal').textContent = `${((geom().bh / geom().H) * 100).toFixed(1)}%`;
}, 250);
$('copy').onclick = () => navigator.clipboard.writeText(hudText());

// ---------- camera ----------
async function listCameras(selectId) {
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'videoinput',
  );
  $('camSel').innerHTML =
    devs.map((d) => `<option value="${d.deviceId}">${d.label || 'Camera'}</option>`).join('') +
    '<option value="test">Test pattern (no camera)</option>';
  if (selectId) $('camSel').value = selectId;
}
/** A fake camera: a tilted, keystoned C2–B6 keyboard drawn in perspective, for checking without a camera. */
function testPatternStream() {
  const c = document.createElement('canvas');
  c.width = 1920;
  c.height = 1080;
  const x = c.getContext('2d');
  const H = squareToQuad([
    { x: 260, y: 420 },
    { x: 1700, y: 360 },
    { x: 1830, y: 640 },
    { x: 150, y: 700 },
  ]);
  const whites = WHITE_KEYS.filter((n) => n >= 36 && n <= 95);
  const quad = (u0, u1, v0, v1) => {
    const pts = [applyH(H, u0, v0), applyH(H, u1, v0), applyH(H, u1, v1), applyH(H, u0, v1)];
    x.beginPath();
    pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
    x.closePath();
  };
  const draw = () => {
    x.fillStyle = '#5b4636';
    x.fillRect(0, 0, 1920, 1080);
    x.fillStyle = '#222';
    quad(-0.02, 1.02, -0.35, 0);
    x.fill();
    whites.forEach((n, i) => {
      quad(i / 35, (i + 1) / 35, 0, 1);
      x.fillStyle = '#f4f1ea';
      x.fill();
      x.strokeStyle = '#777';
      x.lineWidth = 2;
      x.stroke();
    });
    for (let n = 36; n <= 95; n++)
      if (!isWhite(n)) {
        const i = whites.indexOf(n - 1);
        quad((i + 0.7) / 35, (i + 1.3) / 35, 0, 0.62);
        x.fillStyle = '#111';
        x.fill();
      }
    x.fillStyle = '#fff';
    x.font = '28px system-ui';
    x.fillText(`test pattern ${new Date().toLocaleTimeString()}`, 30, 50);
  };
  draw();
  setInterval(draw, 1000 / 30);
  return c.captureStream(30);
}

async function startCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  if ($('camSel').value === 'test') {
    stream = testPatternStream();
    video.srcObject = stream;
    await video.play();
    video.requestVideoFrameCallback(countVideoFrames);
    return;
  }
  const deviceId = $('camSel').value || undefined;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    },
  });
  video.srcObject = stream;
  await video.play();
  video.requestVideoFrameCallback(countVideoFrames);
  await listCameras(stream.getVideoTracks()[0].getSettings().deviceId);
  stats.band.length = 0;
}
$('camStart').onclick = () =>
  startCamera()
    .then(() => {
      if (S.variant === 'A' && !P().Adone) setCalibrating(true);
    })
    .catch((e) => alert(`Camera: ${e.name}: ${e.message}`));
$('camSel').onchange = () => stream && startCamera();
navigator.mediaDevices.addEventListener('devicechange', () => listCameras($('camSel').value));

// ---------- MIDI ----------
navigator.requestMIDIAccess?.().then((access) => {
  const hook = () => {
    S.midiNames = [];
    for (const input of access.inputs.values()) {
      S.midiNames.push(input.name);
      input.onmidimessage = ({ data: [st, n, v] }) => {
        const type = st & 0xf0;
        if (type === 0x90 && v > 0) noteOn(n);
        else if (type === 0x80 || (type === 0x90 && v === 0)) noteOff(n);
      };
    }
  };
  hook();
  access.onstatechange = hook;
});

// ---------- panel wiring ----------
const opts = WHITE_KEYS.map((n) => `<option value="${n}">${noteName(n)}</option>`).join('');
$('lo').innerHTML = opts;
$('hi').innerHTML = opts;
function syncRangeUi() {
  $('lo').value = P().lo;
  $('hi').value = P().hi;
  $('bandAuto').checked = P().bandAuto;
  $('bandPct').value = P().bandPct;
  $('bandPct').disabled = P().bandAuto;
}
function syncBUi() {
  const b = P().B;
  $('bRot').value = b.rot;
  $('bRotVal').textContent = `${b.rot.toFixed(1)}°`;
  $('bStretch').value = b.sy;
  $('bStretchVal').textContent = `×${b.sy.toFixed(2)}`;
  $('bFlip').checked = b.flip;
  $('bR180').checked = b.r180;
}
$('preset').onchange = () => {
  if (!$('preset').value) return;
  const [lo, hi] = $('preset').value.split('-').map(parseNote);
  Object.assign(P(), { lo, hi });
  syncRangeUi();
  $('preset').value = '';
};
$('lo').onchange = () => {
  P().lo = Math.min(Number($('lo').value), P().hi - 1);
  syncRangeUi();
};
$('hi').onchange = () => {
  P().hi = Math.max(Number($('hi').value), P().lo + 1);
  syncRangeUi();
};
$('bandAuto').onchange = () => {
  if (!$('bandAuto').checked) P().bandPct = Number(geom().autoPct.toFixed(1));
  P().bandAuto = $('bandAuto').checked;
  syncRangeUi();
};
$('bandPct').oninput = () => {
  P().bandPct = Number($('bandPct').value);
};
$('orient').onchange = () => {
  S.orient = $('orient').value;
  sizeOut();
  syncRangeUi();
  syncBUi();
  S.crystals = [];
};
$('density').onchange = () => {
  S.density = Number($('density').value);
  sizeOut();
  stats.band.length = 0;
};
$('bRot').oninput = () => {
  P().B.rot = Number($('bRot').value);
  syncBUi();
};
$('bStretch').oninput = () => {
  P().B.sy = Number($('bStretch').value);
  syncBUi();
};
$('bFlip').onchange = () => {
  P().B.flip = $('bFlip').checked;
};
$('bR180').onchange = () => {
  P().B.r180 = $('bR180').checked;
};
$('bReset').onclick = () => {
  P().B = freshVariantState().B;
  syncBUi();
};
$('aRenderer').onchange = () => {
  stats.band.length = 0;
};

function setCalibrating(on) {
  if (S.variant === 'B') on = false; // B adjusts in place
  S.calibrating = on;
  document.body.classList.toggle('calibrating', on);
}
$('calib').onclick = () => {
  if (S.variant === 'C') Object.assign(P().C, { step: 'lowKey', P1: null, P2: null, F: null });
  if (S.variant === 'B') {
    $('guides').value = $('guides').value === 'off' ? 'lines' : $('guides').value;
    return;
  }
  setCalibrating(true);
};
$('calibDone').onclick = () => {
  if (S.variant === 'C' && P().C.step) P().C.step = null;
  if (S.variant === 'A' && S.calibrating) P().Adone = true;
  setCalibrating(false);
};

// ---------- variant switcher ----------
function setVariant(key) {
  S.variant = key;
  document.body.dataset.variant = key;
  const v = VARIANTS.find((x) => x.key === key);
  $('vlabel').textContent = `${v.key} (${v.name})`;
  const url = new URL(location.href);
  url.searchParams.set('variant', key);
  history.replaceState(null, '', url);
  out.classList.toggle('grab', key === 'B');
  setCalibrating(false);
  stats.band.length = 0;
}
const cycle = (dir) => {
  const i = VARIANTS.findIndex((v) => v.key === S.variant);
  setVariant(VARIANTS[(i + dir + VARIANTS.length) % VARIANTS.length].key);
};
$('prev').onclick = () => cycle(-1);
$('next').onclick = () => cycle(1);
addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (e.key === 'ArrowLeft') cycle(-1);
  if (e.key === 'ArrowRight') cycle(1);
});

syncRangeUi();
syncBUi();
setVariant(S.variant);
