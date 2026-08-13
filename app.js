/* =========================================================
   SANCTUM // Mystic Arts Camera
   MediaPipe Hands tracks your fingertip; canvas draws the
   sigils, portals, and effects. The "Eye of Agamotto" trick
   replays real captured frames of you, in reverse — that part
   is a genuine short-term memory buffer, not a fake overlay.
   ========================================================= */

const CONFIG = {
  emberCount: 70,

  // Air-drawing / circle sigil
  circleMinAngle: 5.6,        // radians of cumulative turn required (~320°) to count as a full loop
  circleCloseDist: 46,        // px — how close start/end of the loop must be
  circleMinPoints: 16,
  trailMaxAgeMs: 2600,        // how long a drawn point survives before aging out of the trail
  trailFadeMs: 550,           // how long a rendered trail segment stays glowing
  circleCooldownMs: 900,

  // Palm-held portal
  palmHoldMs: 420,
  palmJitterPx: 34,           // how much the palm may drift and still count as "still"

  // Pinch whip
  whipFadeMs: 380,

  // Fist hold -> time reverse
  fistHoldSeconds: 1.0,
  historyCaptureMs: 100,      // snapshot interval
  historyMaxFrames: 24,       // ~2.4s of buffer
  rewindStepMs: 130,          // playback speed (slightly slower than capture = dramatic)
  rewindMinFrames: 6,

  // Portal visuals
  portalGrowMs: 380,
  portalHoldMs: 1600,
  portalFadeMs: 700,

  pinchThresholdRatio: 0.38,
  fingerExtendRatio: 0.55,
  fingerCurlRatio: 0.18,
};

const els = {
  video: document.getElementById('webcam'),
  fx: document.getElementById('fx'),
  rewind: document.getElementById('rewind'),
  stage: document.getElementById('stage'),
  gate: document.getElementById('permission-gate'),
  gateStatus: document.getElementById('gate-status'),
  startBtn: document.getElementById('start-btn'),
  modeLabel: document.getElementById('mode-label'),
  meterFill: document.getElementById('meter-fill'),
  techItems: Array.from(document.querySelectorAll('#technique-list li')),
};

const ctx = els.fx.getContext('2d');
const rctx = els.rewind.getContext('2d');

function resizeCanvases() {
  [els.fx, els.rewind].forEach((c) => { c.width = window.innerWidth; c.height = window.innerHeight; });
}
window.addEventListener('resize', resizeCanvases);
resizeCanvases();

/* ---------------------------------------------------------
   Ambient embers (small floating sparks, purely atmospheric)
--------------------------------------------------------- */
class Ember {
  constructor() { this.reset(); }
  reset() {
    this.x = Math.random() * els.fx.width;
    this.y = Math.random() * els.fx.height;
    this.vx = (Math.random() - 0.5) * 6;
    this.vy = -4 - Math.random() * 8;
    this.r = 0.6 + Math.random() * 1.6;
    this.hue = 30 + Math.random() * 30;
    this.alpha = 0.15 + Math.random() * 0.35;
  }
}
const embers = Array.from({ length: CONFIG.emberCount }, () => new Ember());

/* ---------------------------------------------------------
   Hand state
--------------------------------------------------------- */
function freshHandState() {
  return {
    seen: false,
    openPalm: false,
    fist: false,
    pinching: false,
    index: { x: 0, y: 0 },
    palm: { x: 0, y: 0 },
    pinch: { x: 0, y: 0 },
    fistHoldStart: null,
    domainArmed: false,
    palmHoldStart: null,
    palmAnchor: null,
    palmArmed: false,
  };
}
const handStates = [freshHandState(), freshHandState()];

let trail = [];          // { x, y, t } — index fingertip path, used for sigil detection
let whipTrail = [];       // { x, y, t } — pinch path, used for the whip effect
let circleCooldownUntil = 0;
let portals = [];         // active portal objects
let currentMode = 'dormant';
let modeFlashTimer = null;

/* Time-reverse buffer */
const historyCanvas = document.createElement('canvas');
historyCanvas.width = 192; historyCanvas.height = 144;
const historyCtx = historyCanvas.getContext('2d');
let frameHistory = [];    // array of small <canvas> snapshots, oldest first
let capturingHistory = false;
let rewinding = false;
let historyTimer = null;

/* ---------------------------------------------------------
   Geometry helpers
--------------------------------------------------------- */
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function classifyHand(lm) {
  const wrist = lm[0];
  const palmSize = dist(wrist, lm[9]) || 0.001;
  const extended = (tip, mcp) => dist(wrist, lm[tip]) > dist(wrist, lm[mcp]) + CONFIG.fingerExtendRatio * palmSize;
  const curled = (tip, mcp) => dist(wrist, lm[tip]) < dist(wrist, lm[mcp]) + CONFIG.fingerCurlRatio * palmSize;

  const openPalm = extended(8, 5) && extended(12, 9) && extended(16, 13) && extended(20, 17);
  const fist = curled(8, 5) && curled(12, 9) && curled(16, 13) && curled(20, 17);
  const pinchDist = dist(lm[4], lm[8]);
  const pinching = pinchDist < CONFIG.pinchThresholdRatio * palmSize;

  const palm = { x: (wrist.x + lm[9].x) / 2, y: (wrist.y + lm[9].y) / 2 };
  const pinch = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
  const index = { x: lm[8].x, y: lm[8].y };

  return { openPalm, fist, pinching, palm, pinch, index };
}

function toCanvas(pt) {
  return { x: els.fx.width - pt.x * els.fx.width, y: pt.y * els.fx.height };
}

/* ---------------------------------------------------------
   MediaPipe wiring
--------------------------------------------------------- */
const hands = new Hands({
  locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`,
});
hands.setOptions({
  maxNumHands: 1,
  modelComplexity: 1,
  minDetectionConfidence: 0.7,
  minTrackingConfidence: 0.6,
});
hands.onResults(onHandResults);

let mpCamera = null;

async function startExperience() {
  try {
    els.gateStatus.textContent = 'Requesting camera…';
    mpCamera = new Camera(els.video, {
      onFrame: async () => { await hands.send({ image: els.video }); },
      width: 960,
      height: 720,
    });
    await mpCamera.start();
    els.gate.style.display = 'none';
    startHistoryCapture();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    els.gateStatus.textContent = 'Camera access was blocked — check your browser permissions and reload.';
  }
}
els.startBtn.addEventListener('click', startExperience);

/* ---------------------------------------------------------
   Time-reverse: capture + playback
--------------------------------------------------------- */
function startHistoryCapture() {
  capturingHistory = true;
  historyTimer = setInterval(() => {
    if (!capturingHistory) return;
    const snap = document.createElement('canvas');
    snap.width = historyCanvas.width;
    snap.height = historyCanvas.height;
    const sctx = snap.getContext('2d');
    sctx.save();
    sctx.translate(snap.width, 0);
    sctx.scale(-1, 1); // mirror to match on-screen view
    sctx.drawImage(els.video, 0, 0, snap.width, snap.height);
    sctx.restore();
    frameHistory.push(snap);
    if (frameHistory.length > CONFIG.historyMaxFrames) frameHistory.shift();
  }, CONFIG.historyCaptureMs);
}

function triggerRewind() {
  if (rewinding || frameHistory.length < CONFIG.rewindMinFrames) return;
  rewinding = true;
  capturingHistory = false;
  els.rewind.classList.add('active');
  flashModeLabel('rewind', frameHistory.length * CONFIG.rewindStepMs + 600);
  shake();

  const sequence = frameHistory.slice().reverse();
  let i = 0;
  const step = () => {
    if (i >= sequence.length) {
      setTimeout(() => {
        els.rewind.classList.remove('active');
        setTimeout(() => {
          rctx.clearRect(0, 0, els.rewind.width, els.rewind.height);
          rewinding = false;
          capturingHistory = true;
        }, 400);
      }, 220);
      return;
    }
    rctx.clearRect(0, 0, els.rewind.width, els.rewind.height);
    rctx.drawImage(sequence[i], 0, 0, els.rewind.width, els.rewind.height);
    // faint green scan flicker for a "temporal" feel
    rctx.fillStyle = `rgba(53,208,127,${0.05 + Math.random() * 0.05})`;
    rctx.fillRect(0, 0, els.rewind.width, els.rewind.height);
    i++;
    setTimeout(step, CONFIG.rewindStepMs);
  };
  step();
}

/* ---------------------------------------------------------
   Per-inference-frame gesture logic
--------------------------------------------------------- */
function onHandResults(results) {
  const now = performance.now();
  const list = results.multiHandLandmarks || [];
  const state = handStates[0];

  if (list.length > 0) {
    const g = classifyHand(list[0]);
    state.seen = true;
    state.openPalm = g.openPalm && !g.pinching;
    state.fist = g.fist;
    state.pinching = g.pinching;
    state.index = toCanvas(g.index);
    state.palm = toCanvas(g.palm);
    state.pinch = toCanvas(g.pinch);

    // --- Air-drawing trail (only while "casting": not pinching, not fist) ---
    if (!state.pinching && !state.fist && now > circleCooldownUntil && !rewinding) {
      trail.push({ x: state.index.x, y: state.index.y, t: now });
    }

    // --- Pinch whip trail ---
    if (state.pinching && !rewinding) {
      whipTrail.push({ x: state.pinch.x, y: state.pinch.y, t: now });
    }

    // --- Palm-held portal ---
    if (state.openPalm && !rewinding) {
      if (!state.palmAnchor || dist(state.palm, state.palmAnchor) > CONFIG.palmJitterPx) {
        state.palmAnchor = { x: state.palm.x, y: state.palm.y };
        state.palmHoldStart = now;
      }
      const held = now - (state.palmHoldStart || now);
      if (held >= CONFIG.palmHoldMs && !state.palmArmed) {
        state.palmArmed = true;
        spawnPortal(state.palm.x, state.palm.y, 'portal-palm');
      }
    } else {
      state.palmAnchor = null;
      state.palmHoldStart = null;
      state.palmArmed = false;
    }

    // --- Fist hold -> rewind ---
    if (state.fist && !rewinding) {
      if (state.fistHoldStart === null) state.fistHoldStart = now;
      const held = (now - state.fistHoldStart) / 1000;
      if (held >= CONFIG.fistHoldSeconds && !state.domainArmed) {
        state.domainArmed = true;
        triggerRewind();
      }
    } else {
      state.fistHoldStart = null;
      state.domainArmed = false;
    }
  } else {
    state.seen = false;
    state.openPalm = false;
    state.fist = false;
    state.pinching = false;
    state.fistHoldStart = null;
    state.domainArmed = false;
    state.palmAnchor = null;
    state.palmHoldStart = null;
    state.palmArmed = false;
  }

  pruneTrail(now);
  detectCircle(now);
}

function pruneTrail(now) {
  trail = trail.filter((p) => now - p.t < CONFIG.trailMaxAgeMs);
  whipTrail = whipTrail.filter((p) => now - p.t < CONFIG.whipFadeMs);
}

function detectCircle(now) {
  if (now < circleCooldownUntil) return;
  if (trail.length < CONFIG.circleMinPoints) return;

  let cx = 0, cy = 0;
  for (const p of trail) { cx += p.x; cy += p.y; }
  cx /= trail.length; cy /= trail.length;

  let cumulative = 0;
  let prevAngle = Math.atan2(trail[0].y - cy, trail[0].x - cx);
  for (let i = 1; i < trail.length; i++) {
    const a = Math.atan2(trail[i].y - cy, trail[i].x - cx);
    let d = a - prevAngle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    cumulative += d;
    prevAngle = a;
  }

  const closed = dist(trail[0], trail[trail.length - 1]) < CONFIG.circleCloseDist;
  if (closed && Math.abs(cumulative) >= CONFIG.circleMinAngle) {
    spawnPortal(cx, cy, 'portal-circle');
    trail = [];
    circleCooldownUntil = now + CONFIG.circleCooldownMs;
  }
}

function sigilProgress() {
  if (trail.length < 4) return 0;
  let cx = 0, cy = 0;
  for (const p of trail) { cx += p.x; cy += p.y; }
  cx /= trail.length; cy /= trail.length;
  let cumulative = 0;
  let prevAngle = Math.atan2(trail[0].y - cy, trail[0].x - cx);
  for (let i = 1; i < trail.length; i++) {
    const a = Math.atan2(trail[i].y - cy, trail[i].x - cx);
    let d = a - prevAngle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    cumulative += d;
    prevAngle = a;
  }
  return Math.min(1, Math.abs(cumulative) / CONFIG.circleMinAngle);
}

/* ---------------------------------------------------------
   Portals
--------------------------------------------------------- */
function spawnPortal(x, y, kind) {
  portals.push({
    x, y, kind,
    born: performance.now(),
    radius: 0,
    maxRadius: kind === 'portal-palm' ? 150 : 120,
    rotation: 0,
  });
  flashModeLabel(kind, CONFIG.portalGrowMs + CONFIG.portalHoldMs + CONFIG.portalFadeMs);
  shake();
}

function drawPortal(p, now) {
  const age = now - p.born;
  let radiusT, alpha;
  const growEnd = CONFIG.portalGrowMs;
  const holdEnd = growEnd + CONFIG.portalHoldMs;
  const fadeEnd = holdEnd + CONFIG.portalFadeMs;

  if (age < growEnd) { radiusT = easeOutBack(age / growEnd); alpha = 1; }
  else if (age < holdEnd) { radiusT = 1; alpha = 1; }
  else if (age < fadeEnd) { radiusT = 1; alpha = 1 - (age - holdEnd) / CONFIG.portalFadeMs; }
  else { return false; }

  const r = Math.max(0, p.maxRadius * radiusT);
  p.rotation += 0.02;

  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);

  // Portal window: mirrored/rotated video feed clipped to the circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r * 0.86, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(p.x, p.y);
  ctx.rotate(Math.PI + p.rotation * 0.5);
  const vw = els.video.videoWidth || 960, vh = els.video.videoHeight || 720;
  const s = (r * 2.1) / Math.min(vw, vh);
  ctx.scale(-s, s); // extra mirror so the portal reads as "another side"
  ctx.drawImage(els.video, -vw / 2, -vh / 2, vw, vh);
  ctx.fillStyle = 'rgba(255,140,40,0.18)';
  ctx.fillRect(-vw, -vh, vw * 2, vh * 2);
  ctx.restore();

  // Rings
  for (let ring = 0; ring < 3; ring++) {
    const ringR = r * (0.88 + ring * 0.16);
    ctx.beginPath();
    ctx.strokeStyle = ring === 1 ? 'rgba(255,178,56,0.9)' : 'rgba(255,106,44,0.55)';
    ctx.lineWidth = ring === 1 ? 3 : 1.4;
    ctx.setLineDash(ring === 0 ? [] : [10, 8]);
    ctx.lineDashOffset = -p.rotation * 60 * (ring % 2 === 0 ? 1 : -1);
    ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Sigil ticks around the outer ring
  const ticks = 16;
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * Math.PI * 2 + p.rotation * 1.4;
    const rr = r * 1.04;
    const x1 = p.x + Math.cos(a) * rr, y1 = p.y + Math.sin(a) * rr;
    const x2 = p.x + Math.cos(a) * (rr + 10), y2 = p.y + Math.sin(a) * (rr + 10);
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(255,217,140,0.7)';
    ctx.lineWidth = 1.4;
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  ctx.shadowBlur = 26;
  ctx.shadowColor = 'rgba(255,140,40,0.8)';
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(255,178,56,0.5)';
  ctx.lineWidth = 1;
  ctx.arc(p.x, p.y, r * 1.1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.shadowBlur = 0;

  ctx.restore();
  return true;
}

function easeOutBack(t) {
  const c1 = 1.4, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/* ---------------------------------------------------------
   Misc fx
--------------------------------------------------------- */
function shake() {
  els.stage.classList.remove('shake');
  void els.stage.offsetWidth;
  els.stage.classList.add('shake');
  setTimeout(() => els.stage.classList.remove('shake'), 320);
}

function flashModeLabel(mode, durationMs) {
  currentMode = mode;
  clearTimeout(modeFlashTimer);
  modeFlashTimer = setTimeout(() => { currentMode = 'idle'; }, durationMs);
}

/* ---------------------------------------------------------
   Render loop
--------------------------------------------------------- */
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const w = els.fx.width, h = els.fx.height;
  ctx.clearRect(0, 0, w, h);

  // Ambient embers
  for (const e of embers) {
    e.x += e.vx * 0.016; e.y += e.vy * 0.016;
    if (e.y < -10) e.reset();
    ctx.beginPath();
    ctx.fillStyle = `hsla(${e.hue}, 95%, 65%, ${e.alpha})`;
    ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Air-drawn casting trail
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1], p1 = trail[i];
      const age = now - p1.t;
      const a = Math.max(0, 1 - age / CONFIG.trailFadeMs);
      if (a <= 0) continue;
      ctx.beginPath();
      ctx.strokeStyle = `rgba(255,178,56,${a})`;
      ctx.lineWidth = 2.5 + a * 2;
      ctx.shadowBlur = 12;
      ctx.shadowColor = 'rgba(255,140,40,0.9)';
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  // Pinch whip
  if (whipTrail.length > 1) {
    for (let i = 1; i < whipTrail.length; i++) {
      const p0 = whipTrail[i - 1], p1 = whipTrail[i];
      const age = now - p1.t;
      const a = Math.max(0, 1 - age / CONFIG.whipFadeMs);
      if (a <= 0) continue;
      const nx = -(p1.y - p0.y), ny = (p1.x - p0.x);
      const nlen = Math.hypot(nx, ny) || 1;
      const off = 3.5;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.strokeStyle = `rgba(255,${dir > 0 ? 140 : 200},${dir > 0 ? 40 : 90},${a})`;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 14;
        ctx.shadowColor = 'rgba(255,150,40,0.9)';
        ctx.moveTo(p0.x + (nx / nlen) * off * dir, p0.y + (ny / nlen) * off * dir);
        ctx.lineTo(p1.x + (nx / nlen) * off * dir, p1.y + (ny / nlen) * off * dir);
        ctx.stroke();
      }
    }
    ctx.shadowBlur = 0;
  }

  // Portals
  portals = portals.filter((p) => drawPortal(p, now));

  // Fingertip glow marker while a hand is visible and casting
  const s = handStates[0];
  if (s.seen && !s.pinching && !s.fist) {
    ctx.beginPath();
    ctx.fillStyle = 'rgba(255,217,140,0.9)';
    ctx.shadowBlur = 16;
    ctx.shadowColor = 'rgba(255,178,56,0.9)';
    ctx.arc(s.index.x, s.index.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  updateHud();
}

/* ---------------------------------------------------------
   HUD
--------------------------------------------------------- */
const MODE_LABELS = {
  dormant: 'DORMANT',
  idle: 'DORMANT',
  cast: 'CASTING',
  'portal-circle': 'SLING RING PORTAL',
  'portal-palm': 'PORTAL OPENED',
  whip: 'WHIPS OF WATOOMB',
  rewind: 'EYE OF AGAMOTTO',
};

function updateHud() {
  const s = handStates[0];
  let resolved = 'dormant';
  if (['portal-circle', 'portal-palm', 'rewind'].includes(currentMode)) resolved = currentMode;
  else if (s.seen && s.pinching) resolved = 'whip';
  else if (s.seen && !s.fist) resolved = 'cast';

  els.modeLabel.textContent = MODE_LABELS[resolved] || MODE_LABELS.dormant;
  els.modeLabel.dataset.active = resolved === 'dormant' ? '' : resolved;

  const pct = rewinding ? 100 : Math.round(sigilProgress() * 100);
  els.meterFill.style.width = `${pct}%`;
  els.meterFill.style.background = rewinding
    ? 'linear-gradient(90deg, #1E9E63, #35D07F)'
    : 'linear-gradient(90deg, #FF6A2C, #FFB238)';

  els.techItems.forEach((li) => {
    li.classList.toggle('tech-live', li.dataset.tech === resolved);
  });
}
