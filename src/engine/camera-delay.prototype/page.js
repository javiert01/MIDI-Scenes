// PROTOTYPE, throwaway: camera delay for javiert01/MIDI-Scenes#91.
// Four ways a pianist could set the offset D that delays the MIDI-driven visuals
// (and the recorded audio) so Crystals land with the filmed keys, switchable via
// ?variant= and the floating bar. State lives in memory only. Landscape only.
//
// Delay model: every note keeps its MIDI timestamp; the picture at frame time T
// draws Crystals and lit keys as they were at T − D. The camera band is never
// delayed (it is already late). So D is right when a press lights its key in the
// same frame the filmed finger lands.

const $ = (id) => document.getElementById(id);
const VARIANTS = [
  { key: 'A', name: 'Slider by eye' },
  { key: 'B', name: 'Automatic: play one key ten times' },
  { key: 'C', name: 'Automatic, then nudge the slider' },
  { key: 'D', name: 'Pick the frame where the key goes down' },
];

// ---------- notes ----------
const PC_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const isWhite = (n) => [0, 2, 4, 5, 7, 9, 11].includes(((n % 12) + 12) % 12);
const noteName = (n) => `${PC_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
const WHITE_KEYS = [];
for (let n = 21; n <= 108; n++) if (isWhite(n)) WHITE_KEYS.push(n);
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const push = (arr, v, max = 300) => {
  arr.push(v);
  if (arr.length > max) arr.shift();
};

// ---------- state ----------
const W = 1920,
  H = 1080;
const S = {
  variant: new URLSearchParams(location.search).get('variant') ?? 'A',
  density: 1,
  lo: 36, // C2
  hi: 95, // B6
  corners: null, // video px: [backLeft, backRight, frontRight, frontLeft]
  lined: false,
  calibrating: false,
  armedEnd: null,
  delay: 0, // D, ms
  view: 'delayed',
  notes: [], // { n, on, off } in performance.now() ms (the MIDI event's timestamp)
  flash: null,
  midiNames: [],
  isTest: false,
  auto: { running: false, target: null, presses: [], lastOn: 0, est: 'down' },
  pick: { running: false, picks: [], open: false, lastOn: 0 },
  rec: null,
};
if (!VARIANTS.some((v) => v.key === S.variant)) S.variant = 'A';
const flash = (text, ms = 1600) => (S.flash = { text, until: performance.now() + ms });

function geom() {
  const whites = WHITE_KEYS.filter((n) => n >= S.lo && n <= S.hi);
  const N = whites.length;
  const kw = W / N;
  const bh = Math.min(0.4 * H, Math.max(0.15 * H, kw * 6.4 * 1.08));
  return { W, H, N, kw, bh, top: H - bh, whites };
}
const inRange = (n) => n >= S.lo && n <= S.hi;
/** The key's rectangle within the band (band-local px): white full height, black shorter. */
function keyRect(g, n) {
  if (isWhite(n)) return { x: g.whites.indexOf(n) * g.kw, w: g.kw, h: g.bh };
  const i = g.whites.indexOf(n - 1);
  return { x: i * g.kw + (2 / 3) * g.kw, w: 0.6 * g.kw, h: 0.62 * g.bh };
}

// ---------- canvases ----------
const out = $('out');
const ctx = out.getContext('2d');
const recC = document.createElement('canvas'); // the delayed render, when the screen shows the undelayed one
recC.width = W;
recC.height = H;
const recCtx = recC.getContext('2d');
const raw = $('raw');
const rctx = raw.getContext('2d');
const video = document.createElement('video');
video.muted = true;
video.playsInline = true;
let stream = null;
function sizeOut() {
  out.width = W * S.density;
  out.height = H * S.density;
}
sizeOut();
const vw = () => video.videoWidth || 1920;
const vh = () => video.videoHeight || 1080;
const hasVideo = () => video.readyState >= 2 && video.videoWidth > 0;

// ---------- WebGL perspective band (from #87) ----------
const glc = document.createElement('canvas');
const gl = glc.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true });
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
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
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
  let g = 0,
    h = 0;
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
const applyH = (Hm, u, v) => {
  const w = Hm.g * u + Hm.h * v + 1;
  return { x: (Hm.a * u + Hm.b * v + Hm.c) / w, y: (Hm.d * u + Hm.e * v + Hm.f) / w };
};
const defaultCorners = () => [
  { x: 0.08 * vw(), y: 0.35 * vh() },
  { x: 0.92 * vw(), y: 0.35 * vh() },
  { x: 0.92 * vw(), y: 0.75 * vh() },
  { x: 0.08 * vw(), y: 0.75 * vh() },
];

const stats = {
  band: [],
  frame: [],
  ring: [],
  camInt: [],
  camFrames: 0,
  camFps: 0,
  lastCamNow: 0,
  lastFrameT: 0,
  midiLag: [],
};

/** Renders the rectified band into the GL helper canvas, once per page frame. */
function updateGL(g) {
  if (!hasVideo() || !S.corners) return false;
  const t0 = performance.now();
  const d = S.density;
  const w = Math.round(g.W * d),
    h = Math.round(g.bh * d);
  if (glc.width !== w || glc.height !== h) {
    glc.width = w;
    glc.height = h;
  }
  gl.viewport(0, 0, w, h);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  const Hm = squareToQuad(S.corners);
  gl.uniformMatrix3fv(glProg.uH, false, [Hm.a, Hm.d, Hm.g, Hm.b, Hm.e, Hm.h, Hm.c, Hm.f, 1]);
  gl.uniform2f(glProg.uSize, w, h);
  gl.uniform2f(glProg.uVid, vw(), vh());
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  push(stats.band, performance.now() - t0);
  return true;
}

// ---------- drawing one composite at visual time Tv ----------
const SPEED = 0.42; // px per ms, at 1080 high
const LIGHT_MIN_MS = 140; // a staccato note still lights its key this long

function drawCrystals(c, g, Tv) {
  c.save();
  c.beginPath();
  c.rect(0, 0, g.W, g.top);
  c.clip();
  for (const nt of S.notes) {
    if (nt.on > Tv || !inRange(nt.n)) continue;
    let y = 0,
      len;
    if (nt.off !== null && nt.off <= Tv) {
      len = Math.min((nt.off - nt.on) * SPEED, g.top);
      y = (Tv - nt.off) * SPEED;
      if (y >= g.top) continue;
    } else len = Math.max(2, Math.min((Tv - nt.on) * SPEED, g.top));
    const r = keyRect(g, nt.n);
    const w = g.kw * 0.5;
    const x = r.x + r.w / 2 - w / 2;
    const [cr, cg, cb] = x < g.W / 2 ? [170, 85, 255] : [255, 90, 20];
    c.fillStyle = `rgba(${cr},${cg},${cb},0.12)`;
    c.fillRect(x - w * 0.4, y, w * 1.8, len);
    c.fillStyle = `rgba(${cr},${cg},${cb},0.55)`;
    c.fillRect(x, y, w, len);
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.lineWidth = 1.5;
    c.strokeRect(x, y, w, len);
  }
  c.restore();
}

function drawBand(c, g, glOk) {
  c.fillStyle = '#000';
  c.fillRect(0, g.top, g.W, g.bh);
  if (!hasVideo()) {
    c.fillStyle = '#888';
    c.font = `${g.bh * 0.1}px system-ui`;
    c.textAlign = 'center';
    c.fillText('No camera picture yet: press Start camera', g.W / 2, g.top + g.bh / 2);
    c.textAlign = 'start';
    return;
  }
  if (glOk) c.drawImage(glc, 0, g.top, g.W, g.bh);
  else {
    const s = Math.min(g.W / vw(), g.bh / vh());
    c.drawImage(video, (g.W - vw() * s) / 2, g.top + (g.bh - vh() * s) / 2, vw() * s, vh() * s);
  }
  if (!S.lined) {
    const msg = 'Not lined up yet: press Calibrate';
    c.font = `bold ${Math.max(16, g.bh * 0.08)}px system-ui`;
    c.textAlign = 'center';
    const w = c.measureText(msg).width + 40;
    c.fillStyle = 'rgba(0,0,0,0.7)';
    c.fillRect((g.W - w) / 2, g.top + g.bh / 2 - g.bh * 0.09, w, g.bh * 0.15);
    c.fillStyle = '#fde047';
    c.fillText(msg, g.W / 2, g.top + g.bh / 2 + g.bh * 0.02);
    c.textAlign = 'start';
  }
}

const GUIDE = '#ff2bd6';
function drawGuides(c, g) {
  c.save();
  c.translate(0, g.top);
  for (const [style, width] of [
    ['rgba(0,0,0,0.85)', 4],
    [GUIDE, 1.5],
  ]) {
    c.strokeStyle = style;
    c.lineWidth = width;
    for (let i = 1; i < g.N; i++) {
      c.beginPath();
      c.moveTo(i * g.kw, 0);
      c.lineTo(i * g.kw, g.bh);
      c.stroke();
    }
  }
  c.strokeStyle = '#22d3ee';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(0, 1.5);
  c.lineTo(g.W, 1.5);
  c.stroke();
  c.restore();
}

function drawLitKeys(c, g, Tv) {
  c.save();
  c.translate(0, g.top);
  for (const nt of S.notes) {
    if (!inRange(nt.n) || nt.on > Tv) continue;
    const end = Math.max(nt.off ?? Infinity, nt.on + LIGHT_MIN_MS);
    if (Tv >= end) continue;
    const r = keyRect(g, nt.n);
    c.fillStyle = 'rgba(253,224,71,0.22)';
    c.fillRect(r.x, 0, r.w, r.h);
    c.strokeStyle = 'rgba(0,0,0,0.8)';
    c.lineWidth = 6;
    c.strokeRect(r.x + 2, 2, r.w - 4, r.h - 4);
    c.strokeStyle = '#fde047';
    c.lineWidth = 3;
    c.strokeRect(r.x + 2, 2, r.w - 4, r.h - 4);
  }
  c.restore();
}

function render(c, d, g, Tv, glOk, withHud) {
  c.setTransform(1, 0, 0, 1, 0, 0);
  const grad = c.createLinearGradient(0, 0, 0, c.canvas.height);
  grad.addColorStop(0, '#0b1026');
  grad.addColorStop(1, '#1a1033');
  c.fillStyle = grad;
  c.fillRect(0, 0, c.canvas.width, c.canvas.height);
  c.setTransform(d, 0, 0, d, 0, 0);
  drawCrystals(c, g, Tv);
  drawBand(c, g, glOk);
  if (S.calibrating || $('guides').checked) drawGuides(c, g);
  if ($('lightKeys').checked) drawLitKeys(c, g, Tv);
  if (withHud && S.flash && performance.now() < S.flash.until) {
    c.font = `bold ${g.H * 0.03}px system-ui`;
    c.textAlign = 'center';
    c.fillStyle = '#fde047';
    c.fillText(S.flash.text, g.W / 2, g.top - g.H * 0.04);
    c.textAlign = 'start';
  }
}

// ---------- the ring of rectified band frames (for B and D) ----------
// Each camera frame, as first drawn into the page, is copied (downscaled) with
// the page-frame time it appeared at: the same clock the delayed Crystals use.
const RING_N = 40,
  RW = 1920;
const ring = [];
let ringI = 0;
function ringPush(t, g) {
  const t0 = performance.now();
  const RH = Math.round((g.bh * RW) / g.W);
  let e = ring[ringI];
  if (!e || e.c.height !== RH) {
    const c = document.createElement('canvas');
    c.width = RW;
    c.height = RH;
    e = { c, x: c.getContext('2d', { willReadFrequently: true }), t: 0 };
    ring[ringI] = e;
  }
  e.x.drawImage(glc, 0, 0, RW, RH);
  e.t = t;
  ringI = (ringI + 1) % RING_N;
  push(stats.ring, performance.now() - t0);
}
const ringRange = (t0, t1) =>
  ring.filter((e) => e && e.t >= t0 && e.t <= t1).sort((a, b) => a.t - b.t);

// ---------- B / C: automatic measurement ----------
function keyGray(e, g, n) {
  const s = RW / g.W;
  const r = keyRect(g, n);
  const x0 = Math.max(0, Math.floor(r.x * s));
  const w = Math.max(2, Math.round(r.w * s));
  const h = Math.max(2, Math.round(r.h * s));
  const px = e.x.getImageData(x0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++)
    out[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  return out;
}
const mad = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
};

function analysePress(on, n, off) {
  const g = geom();
  // the camera lags, so footage of the release can't show before the note-off:
  // search for the press only in frames drawn before it
  const limit = Math.min(650, off === null ? 650 : off - on + 15);
  if (limit < 60) return { on, n, err: 'press too short: hold each one about half a second' };
  const es = ringRange(on - 100, on + 700);
  if (es.length < 6) return { on, n, err: 'too few camera frames' };
  const grays = es.map((e) => keyGray(e, g, n));
  const trace = es.map((e, k) => ({
    dt: e.t - on,
    motion: k ? mad(grays[k], grays[k - 1]) : 0,
    change: mad(grays[k], grays[0]),
  }));
  let peakK = -1,
    peak = 0;
  trace.forEach((p, k) => {
    if (k && p.dt >= 0 && p.dt <= limit && p.motion > peak) {
      peak = p.motion;
      peakK = k;
    }
  });
  const noise = median(trace.slice(1).map((p) => p.motion));
  if (peakK < 0 || peak < 1.5 || peak < 2.5 * noise)
    return { on, n, trace, err: 'no clear movement on that key' };
  let downK = null;
  for (let k = peakK + 1; k < trace.length && trace[k].dt <= limit + 40; k++)
    if (trace[k].motion < 0.35 * peak) {
      downK = k - 1;
      break;
    }
  const maxC = Math.max(...trace.filter((p) => p.dt >= 0 && p.dt <= limit).map((p) => p.change));
  const onsetK = trace.findIndex((p) => p.dt >= 0 && p.change >= 0.5 * maxC);
  return {
    on,
    n,
    trace,
    est: {
      down: downK === null ? null : trace[downK].dt,
      peak: trace[peakK].dt,
      onset: trace[onsetK].dt,
    },
  };
}

function autoResult() {
  const vals = S.auto.presses
    .filter((p) => !p.err && p.est[S.auto.est] !== null)
    .map((p) => p.est[S.auto.est]);
  return {
    vals,
    D: vals.length ? Math.round(median(vals)) : null,
    min: Math.min(...vals),
    max: Math.max(...vals),
  };
}
function autoOnNote(n, on) {
  const a = S.auto;
  if (!S.lined) return flash('Line up the camera first (Calibrate)');
  if (a.target === null) a.target = n;
  if (n !== a.target) return flash(`Play the same key: ${noteName(a.target)}`);
  if (on - a.lastOn < 900) return flash('A little slower: about once a second');
  a.lastOn = on;
  setTimeout(() => {
    if (!a.running) return;
    const nt = S.notes.findLast((x) => x.n === n && x.on === on);
    a.presses.push(analysePress(on, n, nt?.off ?? null));
    const r = autoResult();
    if (r.vals.length >= 10) {
      a.running = false;
      setDelay(r.D);
      flash(`Camera delay set to ${r.D} ms`, 2500);
    }
    syncAutoUi();
  }, 760);
}
function syncAutoUi() {
  const a = S.auto;
  const r = autoResult();
  const bad = a.presses.filter((p) => p.err);
  let s = a.running
    ? a.target === null
      ? 'Listening: play any one key, firmly.'
      : `Measuring ${noteName(a.target)}: ${r.vals.length} of 10 presses read.`
    : r.D !== null
      ? `Done: ${r.D} ms from ${r.vals.length} presses (spread ${Math.round(r.min)}–${Math.round(r.max)} ms).`
      : 'Not started.';
  if (bad.length) s += ` ${bad.length} press(es) not read: ${bad.at(-1).err}.`;
  $('autoStatus').textContent = s;
  drawTraces();
}
function drawTraces() {
  const cv = $('traces');
  const c = cv.getContext('2d');
  const cw = cv.width,
    ch = cv.height;
  c.fillStyle = '#0e0e10';
  c.fillRect(0, 0, cw, ch);
  const X = (dt) => ((dt + 100) / 800) * cw;
  c.strokeStyle = '#333';
  c.fillStyle = '#777';
  c.font = '18px system-ui';
  for (let dt = -100; dt <= 700; dt += 100) {
    c.beginPath();
    c.moveTo(X(dt), 0);
    c.lineTo(X(dt), ch);
    c.stroke();
    c.fillText(`${dt}`, X(dt) + 3, ch - 6);
  }
  c.strokeStyle = '#fff';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(X(0), 0);
  c.lineTo(X(0), ch);
  c.stroke();
  for (const p of S.auto.presses) {
    if (!p.trace) continue;
    const pk = Math.max(...p.trace.map((q) => q.motion)) || 1;
    c.strokeStyle = p.err ? 'rgba(248,113,113,0.6)' : 'rgba(34,211,238,0.55)';
    c.lineWidth = 2;
    c.beginPath();
    p.trace.forEach((q, i) => {
      const y = ch - 26 - (q.motion / pk) * (ch - 40);
      i ? c.lineTo(X(q.dt), y) : c.moveTo(X(q.dt), y);
    });
    c.stroke();
    const e = p.est?.[S.auto.est];
    if (e != null) {
      c.fillStyle = '#f472b6';
      c.fillRect(X(e) - 2, 4, 4, 10);
    }
  }
  const r = autoResult();
  if (r.D !== null) {
    c.strokeStyle = '#fde047';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(X(r.D), 0);
    c.lineTo(X(r.D), ch);
    c.stroke();
    c.fillStyle = '#fde047';
    c.fillText(`${r.D} ms`, X(r.D) + 4, 34);
  }
}

// ---------- D: pick the frame ----------
// Round 2: a big view of the selected frame beside the one before it, an
// optional "what moved" tint, arrow keys to step, and the automatic reading
// pre-selected as a suggestion for the pianist to confirm or change.
const strip = { es: [], sel: 0, on: 0, n: 0, guess: -1, x0: 0, cropW: 0 };
function pickOnNote(n, on) {
  const p = S.pick;
  if (!S.lined) return flash('Line up the camera first (Calibrate)');
  if (p.open || on - p.lastOn < 900) return;
  p.lastOn = on;
  p.open = true;
  setTimeout(() => openStrip(on, n), 760);
}
function cropInto(e, cv) {
  const g = geom();
  const s = RW / g.W;
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high';
  // strip frames are crops copied at open time; e.ox is where the crop starts
  const sx = strip.x0 * s - (e.ox ?? 0);
  c.drawImage(e.c, sx, 0, strip.cropW * s, e.c.height, 0, 0, cv.width, cv.height);
  return c;
}
function outlineKey(c, cv) {
  const g = geom();
  const r = keyRect(g, strip.n);
  const k = cv.width / strip.cropW;
  c.strokeStyle = 'rgba(253,224,71,0.9)';
  c.lineWidth = Math.max(1.5, k);
  c.strokeRect((r.x - strip.x0) * k, 1, r.w * k, r.h * (cv.height / g.bh) - 2);
}
function selectFrame(i) {
  const es = strip.es;
  strip.sel = Math.max(0, Math.min(es.length - 1, i));
  const cur = es[strip.sel],
    prev = es[strip.sel - 1];
  const big = $('bigCur'),
    bigP = $('bigPrev');
  for (const cv of [big, bigP]) {
    cv.width = Math.round(strip.cropW * (RW / W) * 2);
    cv.height = Math.round(cur.c.height * 2);
  }
  const cc = cropInto(cur, big);
  const pc = bigP.getContext('2d');
  if (prev) cropInto(prev, bigP);
  else {
    pc.fillStyle = '#000';
    pc.fillRect(0, 0, bigP.width, bigP.height);
  }
  if ($('diffTint').checked && prev) {
    const a = cc.getImageData(0, 0, big.width, big.height);
    const b = pc.getImageData(0, 0, big.width, big.height).data;
    const d = a.data;
    for (let j = 0; j < d.length; j += 4) {
      const diff = Math.abs(d[j] - b[j]) + Math.abs(d[j + 1] - b[j + 1]) + Math.abs(d[j + 2] - b[j + 2]);
      if (diff > 45) {
        d[j] = 255;
        d[j + 1] *= 0.35;
        d[j + 2] *= 0.35;
      }
    }
    cc.putImageData(a, 0, 0);
  }
  outlineKey(cc, big);
  outlineKey(pc, bigP);
  const dt = (e) => Math.round(e.t - strip.on);
  $('bigCurLab').textContent = `this frame +${dt(cur)} ms${strip.sel === strip.guess ? ' · suggested' : ''}`;
  $('bigPrevLab').textContent = prev ? `frame before +${dt(prev)} ms` : 'frame before: —';
  [...$('stripCells').children].forEach((el, k) => el.classList.toggle('sel', k === strip.sel));
}
function pickSelected() {
  const dt = Math.round(strip.es[strip.sel].t - strip.on);
  S.pick.picks.push(dt);
  closeStrip();
  if (S.pick.picks.length >= 3) {
    S.pick.running = false;
    setDelay(Math.round(median(S.pick.picks)));
    flash(`Camera delay set to ${S.delay} ms`, 2500);
  }
  syncPickUi();
}
function openStrip(on, n) {
  const g = geom();
  const live = ringRange(on - 40, on + 720);
  if (live.length < 3) {
    S.pick.open = false;
    return flash('Too few camera frames: try again');
  }
  const nt = S.notes.findLast((x) => x.n === n && x.on === on);
  const auto = analysePress(on, n, nt?.off ?? null);
  const guessDt = auto.err ? null : auto.est.down ?? auto.est.peak;
  const r = keyRect(g, n);
  const cropW = 5 * g.kw;
  const x0 = Math.max(0, Math.min(g.W - cropW, r.x + r.w / 2 - cropW / 2));
  // Copy each frame's crop now: the ring keeps refilling while the pianist looks,
  // and its entries are reused (round 2 read later frames and times by mistake).
  const s = RW / g.W;
  const es = live.map((e) => {
    const c = document.createElement('canvas');
    c.width = Math.round(cropW * s);
    c.height = e.c.height;
    c.getContext('2d').drawImage(e.c, -x0 * s, 0);
    return { c, t: e.t, ox: x0 * s };
  });
  Object.assign(strip, {
    es,
    on,
    n,
    cropW,
    x0,
    guess: guessDt === null ? -1 : es.findIndex((e) => Math.round(e.t - on) === Math.round(guessDt)),
  });
  const cells = $('stripCells');
  cells.innerHTML = '';
  es.forEach((e, k) => {
    const div = document.createElement('div');
    div.className = 'cell' + (k === strip.guess ? ' guess' : '');
    const cv = document.createElement('canvas');
    cv.width = Math.round(cropW * (RW / g.W));
    cv.height = e.c.height;
    outlineKey(cropInto(e, cv), cv);
    cv.style.height = '120px';
    div.appendChild(cv);
    const lab = document.createElement('div');
    const dt = Math.round(e.t - on);
    lab.textContent = `${dt >= 0 ? '+' : ''}${dt}${k === strip.guess ? ' ★' : ''}`;
    div.appendChild(lab);
    div.onmouseenter = () => selectFrame(k);
    div.onclick = () => {
      selectFrame(k);
      pickSelected();
    };
    cells.appendChild(div);
  });
  $('stripSub').textContent =
    `${noteName(n)}: ${es.length} camera frames, times since the note-on. ★ = the app's guess${auto.err ? ` (none this time: ${auto.err})` : ''}. ← → step, Enter picks. Pick ${S.pick.picks.length + 1} of 3.`;
  $('strip').classList.add('open');
  selectFrame(strip.guess >= 0 ? strip.guess : 0);
}
function closeStrip() {
  $('strip').classList.remove('open');
  S.pick.open = false;
}
$('stripSkip').onclick = () => {
  closeStrip();
  syncPickUi();
};
$('stripPick').onclick = pickSelected;
$('diffTint').onchange = () => strip.es.length && selectFrame(strip.sel);
function syncPickUi() {
  const p = S.pick;
  $('pickStatus').textContent =
    (p.running
      ? `Play one key once (${p.picks.length} of 3 picked).`
      : p.picks.length
        ? 'Done.'
        : 'Not started.') + (p.picks.length ? ` Picks: ${p.picks.join(', ')} ms.` : '');
}

// ---------- check recording ----------
let ac = null;
function ping(dest, n, when) {
  const o = ac.createOscillator();
  const gn = ac.createGain();
  o.type = 'triangle';
  o.frequency.value = 440 * 2 ** ((n - 69) / 12);
  gn.gain.setValueAtTime(0.0001, when);
  gn.gain.exponentialRampToValueAtTime(0.5, when + 0.004);
  gn.gain.exponentialRampToValueAtTime(0.0001, when + 0.35);
  o.connect(gn).connect(dest);
  o.start(when);
  o.stop(when + 0.4);
}
function recordCheck() {
  if (S.rec) return;
  ac ??= new AudioContext();
  ac.resume();
  const dest = ac.createMediaStreamDestination();
  const src = S.view === 'delayed' ? out : recC;
  const vs = src.captureStream(30);
  const ms = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime =
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m),
    ) ?? '';
  const mr = new MediaRecorder(ms, { mimeType: mime, videoBitsPerSecond: 8e6 });
  const chunks = [];
  mr.ondataavailable = (e) => chunks.push(e.data);
  const D = S.delay,
    view = S.view;
  mr.onstop = () => {
    $('recBadge').style.display = 'none';
    S.rec = null;
    showPlayback(URL.createObjectURL(new Blob(chunks, { type: mime })), D, view);
  };
  S.rec = { mr, dest, D };
  $('recBadge').style.display = 'block';
  mr.start();
  setTimeout(() => mr.stop(), 10000);
}
function showPlayback(url, D, view) {
  const v = $('playVideo');
  v.src = url;
  $('playInfo').textContent = `Delay ${D} ms · screen showed ${view === 'delayed' ? 'the delayed picture' : 'undelayed Crystals'}`;
  // MediaRecorder WebM has no duration: force one so seeking and frame steps work
  v.onloadedmetadata = () => {
    if (v.duration === Infinity) {
      v.currentTime = 1e7;
      v.ontimeupdate = () => {
        v.ontimeupdate = null;
        v.currentTime = 0;
        v.playbackRate = Number($('playRate').value);
      };
    }
  };
  v.playbackRate = Number($('playRate').value);
  $('play').classList.add('open');
}
$('playRate').onchange = () => ($('playVideo').playbackRate = Number($('playRate').value));
$('stepBack').onclick = () => {
  const v = $('playVideo');
  v.pause();
  v.currentTime = Math.max(0, v.currentTime - 1 / 30);
};
$('stepFwd').onclick = () => {
  const v = $('playVideo');
  v.pause();
  v.currentTime += 1 / 30;
};
$('playClose').onclick = () => {
  $('playVideo').pause();
  $('play').classList.remove('open');
};
$('recCheck').onclick = recordCheck;

// ---------- notes in ----------
function noteOn(n, on) {
  if (S.calibrating && S.armedEnd) setEndFromKey(n);
  S.notes.push({ n, on, off: null });
  if (!inRange(n) && !S.calibrating) flash(`${noteName(n)} is outside the Key Range`);
  if (S.rec) {
    const when = ac.currentTime + Math.max(0, (on + S.rec.D - performance.now()) / 1000);
    ping(S.rec.dest, n, when);
  }
  if (S.auto.running && (S.variant === 'B' || S.variant === 'C')) autoOnNote(n, on);
  if (S.pick.running && S.variant === 'D') pickOnNote(n, on);
}
function noteOff(n, t) {
  for (let i = S.notes.length - 1; i >= 0; i--)
    if (S.notes[i].n === n && S.notes[i].off === null) {
      S.notes[i].off = t;
      break;
    }
}
window.__note = (n, on = true) => (on ? noteOn(n, performance.now()) : noteOff(n, performance.now()));
window.__S = S;

// ---------- calibration view (four corners, from #87) ----------
let rawFit = { x: 0, y: 0, s: 1, pipH: 0 };
let drag = null;
let mouse = null;
function sizeRaw() {
  const r = raw.getBoundingClientRect();
  const dpr = devicePixelRatio;
  if (raw.width !== Math.round(r.width * dpr)) raw.width = Math.round(r.width * dpr);
  if (raw.height !== Math.round(r.height * dpr)) raw.height = Math.round(r.height * dpr);
  const pipH = raw.height * 0.22;
  const s = Math.min(raw.width / vw(), (raw.height - pipH - 16 * dpr) / vh());
  rawFit = { x: (raw.width - vw() * s) / 2, y: 8 * dpr, s, pipH };
}
const vidToRaw = (p) => ({ x: rawFit.x + p.x * rawFit.s, y: rawFit.y + p.y * rawFit.s });
const rawToVid = (x, y) => ({ x: (x - rawFit.x) / rawFit.s, y: (y - rawFit.y) / rawFit.s });
function rawPointer(e) {
  const r = raw.getBoundingClientRect();
  return { x: (e.clientX - r.left) * devicePixelRatio, y: (e.clientY - r.top) * devicePixelRatio };
}
function setEndFromKey(n) {
  if (!isWhite(n)) return flash(`${noteName(n)} is a black key: play the white key at the end`);
  const lower = S.armedEnd === 'lo';
  const lo = lower ? n : S.lo,
    hi = lower ? S.hi : n;
  if (WHITE_KEYS.filter((k) => k >= lo && k <= hi).length < 15)
    return flash('That would be under two octaves');
  S.lo = lo;
  S.hi = hi;
  S.armedEnd = null;
  flash(`${lower ? 'Lowest' : 'Highest'} key set to ${noteName(n)}`);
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
  if (!S.corners) S.corners = defaultCorners();
  const g = geom();
  const Hm = squareToQuad(S.corners);
  const b2v = (x, y) => applyH(Hm, x / g.W, y / g.bh);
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
  }
  S.corners.forEach((pt, i) => {
    const q = vidToRaw(pt);
    rctx.fillStyle = i < 2 ? '#22d3ee' : '#f472b6';
    rctx.beginPath();
    rctx.arc(q.x, q.y, 9 * dpr, 0, Math.PI * 2);
    rctx.fill();
    rctx.strokeStyle = '#000';
    rctx.lineWidth = 2 * dpr;
    rctx.stroke();
  });
  if (mouse && drag) {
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
    rctx.restore();
    rctx.strokeStyle = '#fde047';
    rctx.lineWidth = 2 * dpr;
    rctx.beginPath();
    rctx.arc(cx, cy, R, 0, Math.PI * 2);
    rctx.stroke();
  }
  const msg = S.armedEnd
    ? `Now play the key under the ${S.armedEnd === 'lo' ? 'LEFT' : 'RIGHT'} handles · ${noteName(S.lo)}–${noteName(S.hi)}`
    : `Drag each end's handles onto its key, then play that key · ${noteName(S.lo)}–${noteName(S.hi)} (${g.N} white keys)`;
  rctx.font = `bold ${15 * dpr}px system-ui`;
  rctx.textAlign = 'center';
  const w = rctx.measureText(msg).width + 24 * dpr;
  rctx.fillStyle = 'rgba(0,0,0,0.75)';
  rctx.fillRect((raw.width - w) / 2, rawFit.y + 10 * dpr, w, 32 * dpr);
  rctx.fillStyle = '#fde047';
  rctx.fillText(msg, raw.width / 2, rawFit.y + 32 * dpr);
  if (S.flash && performance.now() < S.flash.until) {
    const fw = rctx.measureText(S.flash.text).width + 24 * dpr;
    rctx.fillStyle = 'rgba(0,0,0,0.75)';
    rctx.fillRect((raw.width - fw) / 2, rawFit.y + 48 * dpr, fw, 32 * dpr);
    rctx.fillStyle = '#fff';
    rctx.fillText(S.flash.text, raw.width / 2, rawFit.y + 70 * dpr);
  }
  rctx.textAlign = 'start';
  const strip = g.bh * 1.35;
  const pw = Math.min(raw.width - 16 * dpr, (rawFit.pipH * g.W) / strip);
  const ph = (pw * strip) / g.W;
  rctx.drawImage(
    out,
    0,
    (g.H - strip) * S.density,
    out.width,
    strip * S.density,
    (raw.width - pw) / 2,
    raw.height - ph - 8 * dpr,
    pw,
    ph,
  );
}
raw.addEventListener('pointerdown', (e) => {
  const m = rawPointer(e);
  if (!S.corners) return;
  let best = -1,
    bd = 30 * devicePixelRatio;
  S.corners.forEach((pt, i) => {
    const q = vidToRaw(pt);
    const dd = Math.hypot(q.x - m.x, q.y - m.y);
    if (dd < bd) {
      bd = dd;
      best = i;
    }
  });
  if (best >= 0) {
    S.armedEnd = best === 0 || best === 3 ? 'lo' : 'hi';
    const q = vidToRaw(S.corners[best]);
    drag = { i: best, ox: q.x - m.x, oy: q.y - m.y };
    raw.setPointerCapture(e.pointerId);
  }
});
raw.addEventListener('pointermove', (e) => {
  mouse = rawPointer(e);
  if (drag) S.corners[drag.i] = rawToVid(mouse.x + drag.ox, mouse.y + drag.oy);
});
raw.addEventListener('pointerup', () => (drag = null));
raw.addEventListener('pointerleave', () => (mouse = null));
function setCalibrating(on) {
  S.calibrating = on;
  document.body.classList.toggle('calibrating', on);
}
$('calib').onclick = () => setCalibrating(true);
$('calibDone').onclick = () => {
  if (S.calibrating) S.lined = true;
  setCalibrating(false);
};

// ---------- main loop ----------
let newCamFrame = false;
function frame(t) {
  if (stats.lastFrameT) push(stats.frame, t - stats.lastFrameT);
  stats.lastFrameT = t;
  const g = geom();
  const glOk = updateGL(g);
  const D = S.delay;
  render(ctx, S.density, g, S.view === 'delayed' ? t - D : t, glOk, true);
  if (S.rec && S.view === 'live') render(recCtx, 1, g, t - D, glOk, false);
  if (newCamFrame && glOk && (S.auto.running || S.pick.running)) ringPush(t, g);
  newCamFrame = false;
  if (S.calibrating) drawRaw();
  const keep = t - D - 15000;
  if (S.notes.length > 200) S.notes = S.notes.filter((nt) => nt.off === null || nt.off > keep);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// rVFC runs in the same rendering step, just before rAF: `now` is that frame's time.
function onCamFrame(now) {
  stats.camFrames++;
  if (stats.lastCamNow) push(stats.camInt, now - stats.lastCamNow);
  stats.lastCamNow = now;
  newCamFrame = true;
  rvfc = video.requestVideoFrameCallback(onCamFrame);
}
let rvfc = 0;
function watchCamFrames() {
  if (rvfc) video.cancelVideoFrameCallback(rvfc);
  stats.lastCamNow = 0;
  rvfc = video.requestVideoFrameCallback(onCamFrame);
}
setInterval(() => {
  stats.camFps = stats.camFrames;
  stats.camFrames = 0;
}, 1000);

function hudText() {
  const g = geom();
  const track = stream?.getVideoTracks()[0];
  const st = track?.getSettings() ?? {};
  const r = autoResult();
  return [
    `variant      ${S.variant} (${VARIANTS.find((v) => v.key === S.variant).name})`,
    `camera       ${track?.label ?? '—'}`,
    `settings     ${st.width ?? '—'}×${st.height ?? '—'} @ ${st.frameRate ? st.frameRate.toFixed(1) : '—'} fps`,
    `camera fps   ${stats.camFps} (measured)`,
    `frame gap    median ${pct(stats.camInt, 0.5).toFixed(1)} · p95 ${pct(stats.camInt, 0.95).toFixed(1)} · max ${Math.max(0, ...stats.camInt).toFixed(1)} ms`,
    `key range    ${noteName(S.lo)}–${noteName(S.hi)} (${g.N} white keys) · ${S.lined ? 'lined up' : 'not lined up'}`,
    `delay D      ${S.delay} ms · screen shows ${S.view === 'delayed' ? 'delayed picture' : 'undelayed Crystals'}`,
    `auto         ${r.vals.length ? `${r.D} ms from [${r.vals.map(Math.round).join(', ')}]` : '—'}`,
    `picks        ${S.pick.picks.length ? S.pick.picks.join(', ') : '—'}`,
    `MIDI ts→js   median ${pct(stats.midiLag, 0.5).toFixed(1)} ms · max ${Math.max(0, ...stats.midiLag).toFixed(1)} ms`,
    `band draw    median ${pct(stats.band, 0.5).toFixed(2)} ms · p95 ${pct(stats.band, 0.95).toFixed(2)} ms`,
    `ring copy    median ${pct(stats.ring, 0.5).toFixed(2)} ms (B/D only, while measuring)`,
    `frame        median ${pct(stats.frame, 0.5).toFixed(1)} ms · p95 ${pct(stats.frame, 0.95).toFixed(1)} ms · density ${S.density}`,
    `MIDI inputs  ${S.midiNames.join(', ') || '—'}`,
    `browser      ${navigator.userAgent.match(/(Chrome|Edg|OPR)\/[\d.]+/g)?.join(' ') ?? navigator.userAgent}`,
  ].join('\n');
}
setInterval(() => {
  $('hud').textContent = hudText();
  $('rangeLabel').textContent = `${noteName(S.lo)}–${noteName(S.hi)}${S.lined ? '' : ' · not lined up'}`;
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
/** The fake keyboard's true corners in its 1920×1080 frame (C2–B6). */
const TEST_QUAD = [
  { x: 260, y: 420 },
  { x: 1700, y: 360 },
  { x: 1830, y: 640 },
  { x: 150, y: 700 },
];
/** A fake camera: a keystoned C2–B6 keyboard whose keys go down (with a finger
 * dropping onto them) a simulated lag after each note, at a steady or uneven rate. */
function testPatternStream() {
  const c = document.createElement('canvas');
  c.width = 1920;
  c.height = 1080;
  const x = c.getContext('2d');
  const Hm = squareToQuad(TEST_QUAD);
  const whites = WHITE_KEYS.filter((n) => n >= 36 && n <= 95);
  const quad = (u0, u1, v0, v1) => {
    const pts = [applyH(Hm, u0, v0), applyH(Hm, u1, v0), applyH(Hm, u1, v1), applyH(Hm, u0, v1)];
    x.beginPath();
    pts.forEach((p, i) => (i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)));
    x.closePath();
  };
  const APPROACH = 60;
  const draw = () => {
    const tv = performance.now() - Number($('simLag').value);
    x.fillStyle = '#5b4636';
    x.fillRect(0, 0, 1920, 1080);
    x.fillStyle = '#222';
    quad(-0.02, 1.02, -0.35, 0);
    x.fill();
    const state = new Map(); // note -> 0..1 approach, or 'down'
    for (const nt of S.notes) {
      if (nt.on - APPROACH > tv || (nt.off !== null && nt.off <= tv)) continue;
      state.set(nt.n, tv >= nt.on ? 1 : 1 - (nt.on - tv) / APPROACH);
    }
    whites.forEach((n, i) => {
      quad(i / 35, (i + 1) / 35, 0, 1);
      x.fillStyle = state.get(n) === 1 ? '#c9c2b0' : '#f4f1ea';
      x.fill();
      x.strokeStyle = '#777';
      x.lineWidth = 2;
      x.stroke();
    });
    for (let n = 36; n <= 95; n++)
      if (!isWhite(n)) {
        const i = whites.indexOf(n - 1);
        quad((i + 0.7) / 35, (i + 1.3) / 35, 0, state.get(n) === 1 ? 0.66 : 0.62);
        x.fillStyle = state.get(n) === 1 ? '#000' : '#111';
        x.fill();
      }
    for (const [n, a] of state) {
      const u = isWhite(n) ? (whites.indexOf(n) + 0.5) / 35 : (whites.indexOf(n - 1) + 1) / 35;
      const p = applyH(Hm, u, isWhite(n) ? 0.72 : 0.4);
      const r = 18 * (1.7 - 0.7 * a);
      x.fillStyle = '#d9a07a';
      x.beginPath();
      x.ellipse(p.x, p.y + 40 * (1 - a), r, r * 1.5, 0, 0, Math.PI * 2);
      x.fill();
    }
    x.fillStyle = '#fff';
    x.font = '28px system-ui';
    x.fillText(`test pattern · simulated lag ${$('simLag').value} ms`, 30, 50);
  };
  let alive = true;
  const tick = () => {
    if (!alive) return;
    draw();
    const gap = $('simFps').value === 'uneven' ? 28 + Math.random() * 18 : 1000 / 30;
    setTimeout(tick, gap);
  };
  tick();
  const st = c.captureStream();
  st.getVideoTracks()[0].addEventListener('ended', () => (alive = false));
  st.stopTest = () => (alive = false);
  return st;
}
async function startCamera() {
  stream?.stopTest?.();
  stream?.getTracks().forEach((t) => t.stop());
  stats.camInt.length = 0;
  S.isTest = $('camSel').value === 'test';
  if (S.isTest) {
    stream = testPatternStream();
    video.srcObject = stream;
    await video.play();
    watchCamFrames();
    S.corners = TEST_QUAD.map((p) => ({ ...p }));
    S.lo = 36;
    S.hi = 95;
    S.lined = true;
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
  watchCamFrames();
  await listCameras(stream.getVideoTracks()[0].getSettings().deviceId);
  stats.band.length = 0;
  if (!S.lined) setCalibrating(true);
}
$('camStart').onclick = () =>
  startCamera().catch((e) => alert(`Camera: ${e.name}: ${e.message}`));
$('camSel').onchange = () => stream && startCamera();
navigator.mediaDevices?.addEventListener?.('devicechange', () => listCameras($('camSel').value));

// ---------- MIDI (keeps each event's timestamp) ----------
navigator.requestMIDIAccess?.().then((access) => {
  const hook = () => {
    S.midiNames = [];
    for (const input of access.inputs.values()) {
      S.midiNames.push(input.name);
      input.onmidimessage = (e) => {
        const [st, n, v] = e.data;
        const now = performance.now();
        let ts = e.timeStamp;
        if (!(ts > 0) || Math.abs(now - ts) > 1000) ts = now; // a timestamp on another clock
        push(stats.midiLag, now - ts, 100);
        const type = st & 0xf0;
        if (type === 0x90 && v > 0) noteOn(n, ts);
        else if (type === 0x80 || (type === 0x90 && v === 0)) noteOff(n, ts);
      };
    }
  };
  hook();
  access.onstatechange = hook;
});

// ---------- panel wiring ----------
function setDelay(ms) {
  S.delay = Math.max(0, Math.min(600, Math.round(ms)));
  $('delaySlider').value = S.delay;
  $('delayVal').textContent = S.delay;
  $('delayVal2').textContent = S.delay;
}
$('delaySlider').oninput = () => setDelay(Number($('delaySlider').value));
document.querySelectorAll('[data-nudge]').forEach((b) => {
  b.onclick = () => setDelay(S.delay + Number(b.dataset.nudge));
});
document.querySelectorAll('input[name=view]').forEach((r) => {
  r.onchange = () => (S.view = document.querySelector('input[name=view]:checked').value);
});
$('autoStart').onclick = () => {
  Object.assign(S.auto, { running: true, target: null, presses: [], lastOn: 0 });
  syncAutoUi();
};
$('autoStop').onclick = () => {
  S.auto.running = false;
  syncAutoUi();
};
$('autoEst').onchange = () => {
  S.auto.est = $('autoEst').value;
  const r = autoResult();
  if (r.D !== null && !S.auto.running) setDelay(r.D);
  syncAutoUi();
};
$('pickStart').onclick = () => {
  Object.assign(S.pick, { running: true, picks: [], lastOn: 0 });
  closeStrip();
  syncPickUi();
};
$('pickStop').onclick = () => {
  S.pick.running = false;
  closeStrip();
  syncPickUi();
};
$('density').onchange = () => {
  S.density = Number($('density').value);
  sizeOut();
  stats.band.length = 0;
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
  S.auto.running = false;
  S.pick.running = false;
  closeStrip();
  syncAutoUi();
  syncPickUi();
}
const cycle = (dir) => {
  const i = VARIANTS.findIndex((v) => v.key === S.variant);
  setVariant(VARIANTS[(i + dir + VARIANTS.length) % VARIANTS.length].key);
};
$('prev').onclick = () => cycle(-1);
$('next').onclick = () => cycle(1);
addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if (S.pick.open && $('strip').classList.contains('open')) {
    if (e.key === 'ArrowLeft') selectFrame(strip.sel - 1);
    if (e.key === 'ArrowRight') selectFrame(strip.sel + 1);
    if (e.key === 'Enter') pickSelected();
    e.preventDefault();
    return;
  }
  if (e.key === 'ArrowLeft') cycle(-1);
  if (e.key === 'ArrowRight') cycle(1);
  if ((S.variant === 'A' || S.variant === 'C') && (e.key === '[' || e.key === ']'))
    setDelay(S.delay + (e.key === ']' ? 1 : -1) * (e.shiftKey ? 1 : 5));
  if ((S.variant === 'A' || S.variant === 'C') && (e.key === '{' || e.key === '}'))
    setDelay(S.delay + (e.key === '}' ? 1 : -1));
});

setDelay(0);
setVariant(S.variant);
