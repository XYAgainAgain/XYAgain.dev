import { claimWins } from '../locomotion/loco-carry-core.js';
import { wrap, FRONT_ARMS } from '../attention.js';

export const ACT_KNOBS = {
  on: true,
  nearR: 0.42,          // m; reachAndGrip stops at 0.45
  reachR: 0.7,          // m; arms are 0.65 m
  lookWait: 1.5,        // s
  touchWait: 6,         // s
  armWait: 2,           // s
  testHold: 1.5,        // s
  handleHold: 9,        // s; core explores kind after 6 s
  handleMin: 3,         // s
  handleMax: 16,        // s
  bouts: 3,
  featureAt: 2.5,       // s
  letGoWait: 2,         // s
  sideStep: 0.3,        // m
  pushBy: 0.03,         // m
  boutGap: 1,           // s
  playMin: 45,          // s; matches core play floor
  playSpread: 60,
  playBout: [3, 6],     // s
  playRest: [1, 3],     // s
  patrolLegs: [2, 4],
  patrolDwell: [2, 5],  // s
  patrolNear: 0.4,      // m
  patrolFar: 1.3,
  cell: 0.25,           // m grid cell
  aimlessFor: [20, 60], // s
  textureFor: [4, 10],  // s
  nearHop: [0.2, 0.5],  // m
  touchOut: 0.35,       // m
  mouthR: 0.1,          // m; fetches settle 8–9 cm out
  mouthWait: 8,         // s
  snackBelow: 0.85,     // fullness threshold
  afterCommand: 12,     // s
  tripMax: 30,          // s
  resight: 1,           // s
  floorY: 0.15,         // m; below this, trip targets floor
  retries: 5,
  retryWait: 1,         // s
  wakeLag: 1.5,         // s
  commandWake: 0.6,     // wake disturbance (> dream 0.35)
  restOut: 3,           // s
  settleWait: 8,        // s
  shelterFor: 60,       // s hidden after a scare
  lazeFor: [90, 240],   // s dozing in shade
  tuckWait: 0.8,        // s to land
  tuckR: 0.05,          // m
  tuckedR: 0.12,        // m; with no trip on, she lies down this near the den, or a spot if in shade
  tuckMax: 12,          // s
  tucks: 3,
  joltPull: 0.7,        // s near arms stay pulled in
  joltLook: 2.5,        // s
  joltArms: 3,
  shyOut: 0.2,          // m more between her and the front glass after a scare there
  nookPeer: 1.2,        // s
  nookR: 0.035,         // m from tip to each place felt
  nookStep: 5,          // s at most on each; a slow reach takes 2–5
  nookMax: 30,          // s
  nookIn: 0.03,         // m past the mouth that counts as inside
  nookFelt: 1.5,        // s inside to count
  lineW: 0.25,          // m/rad off eye line
  backBias: 0.15,       // m back-pair penalty
  anchorW: 0.12,        // m anchored-arm penalty
  tipY: 0.4,            // min up.y (~66° tilt)
  tipDrop: 0.25,        // max up.y drop since send
  moveFull: 0.1,        // m for full varied-handling score
  catchBy: 0.05,        // m displacement between bouts
  homeMax: 90,          // s; loaded crawl ~3–7 cm/s
  setR: 0.28,           // m from den center
  pastBy: 0.18,         // m past den center
  settleFor: 1.5,       // s (max 3× before survival starts)
  survive: 60,          // s
  stayR: 0.1,           // m
  landWait: 30,         // s; matches loco.go jetWait
  turnTo: false,
  turnMin: 0.5,         // rad
  turnFrom: 0.3,        // m; closer toys lie among her arms
  gapTurnFrom: 0,       // m
  turnMax: 4,           // s
  turnDwell: 1.2,       // s; > stationLinger (1 s)
  turnStep: 0.4,        // rad; larger turns pop stations
  turnSteps: 4,
  turnSettle: 2.5,      // s maximum wait for locomotion’s lingering stations to release
  beats: true,
  beatGap: [0.4, 1.2],  // s
  beatMax: 5,           // s
  swipePast: 0.12,      // m
  swipeTurn: 0.6,       // rad
  liftBy: 0.15,         // m
  pullBy: 0.15,         // m
  moveSpeed: 0.5,       // m/s
  peelWait: 1,          // s
  pullMax: 1,           // N in water
  gripWait: 2.5,        // s
  shiftEvery: [2, 4],   // beats
  shiftR: 0.32,         // m
  pivot: 0,             // rad; 0.7 fails ~1/3 more tactics
  careful: true,
  gentle: true,
  eyeOut: 0.07,         // m from left eye
  eyeHold: 2.5,         // s
  eyeTwist: 0.03,       // m
  stageMax: 5,          // s
  toyClear: 0,          // m
  frustrate: true,
  frustStep: 0.34,      // per missed beat (1 = limit)
  frustTouch: 0.12,     // per wedged grip
  frustTap: 0.75,       // decay multiplier on tap/swipe
  frustEase: 0.5,       // decay multiplier on move
  moveBy: 0.03,         // m
  moveR: 0.32,          // m
  playFix: true,
  taps: 2,
  tapHold: 1,           // s
  slow: 0.2,            // m/s
  brisk: 0.5,           // m/s; matches arm-core bendSpeedMax
  marks: true,
  snackPause: 1.5,      // s
  zoomNear: 0.7,        // m at least; a floor trip under swimFloorMin never swims
  zoomRest: [0.4, 1.4], // s
  zoomMisses: 3,
  feel: true,
  visitR: 0.45,         // m
  visitOut: 0.32,       // m beside her
  visitTrip: 15,        // s
  visitFor: [20, 50],   // s
  visitMin: 8,          // s; matches floors.other in brain-tuning-core.js
  visitMoved: 0.5,      // m Julia moves for full variety
  visitTouchAt: 6,      // s
};

// ?legible=0
export const LEGIBLE_OFF = { turnTo: false, beats: false, careful: false, marks: false, gentle: false, frustrate: false, feel: false };

// [kind, liftableWeight, unliftableWeight]
export const BEATS = [['lift', 3, 0], ['pull', 1, 2], ['tap', 2, 2], ['swipe', 1, 1]];

export function pickBeat(rng, last = null, liftable = true, heavy = false) {
  const list = BEATS.map(([n, a, b]) => [n, liftable ? a : b]).filter(([n, w]) => w > 0 && n !== last && !(heavy && n === 'pull')), total = list.reduce((s, [, w]) => s + w, 0);
  let u = rng.next() * total;
  for (const [n, w] of list) { u -= w; if (u <= 0) return n; }
  return list[list.length - 1][0];
}

export function swipePoint(root, p, r, past, y, side = 1, turn = ACT_KNOBS.swipeTurn) {
  let dx = p[0] - root[0], dz = p[2] - root[2];
  const l = Math.hypot(dx, dz);
  if (!(l > 1e-6)) { dx = 1; dz = 0; } else { dx /= l; dz /= l; }
  const c = Math.cos(turn * side), s = Math.sin(turn * side), d = r + past;
  return [p[0] + (c * dx - s * dz) * d, y, p[2] + (s * dx + c * dz) * d];
}

export const PURPOSE = { inspect: 'approach', play: 'approach', keep: 'approach', company: 'approach', arrange: 'approach', improve: 'approach',
  eat: 'fetch', rest: 'approach', shelter: 'retreat', nook: 'approach', patrol: 'patrol', zoom: 'approach', aimless: 'approach' };
const WAYS = { zoom: ['swim', 'hop'] };

export function goCall(goal, k = ACT_KNOBS, urgency = null) {
  const lazy = goal?.kind === 'shelter' && goal.why && goal.why !== 'lane';
  const call = { purpose: lazy ? 'approach' : PURPOSE[goal?.kind] ?? 'approach', urgency: Number.isFinite(urgency) ? urgency : Number.isFinite(goal?.urgency) ? goal.urgency : 0.3, source: 'brain' };
  if (WAYS[goal?.kind]) call.ways = WAYS[goal.kind];
  return call;
}

const UNREACHABLE = new Set(['no way there', 'no target', 'no top', 'perching off', 'stall']);
const ARRIVED = new Set(['within reach', 'home']);

/* Returns 'going' | 'arrived' | 'unreachable' | 'gone' (lost target) | 'yield' (retry after interruption). */
export function goOutcome(h) {
  if (typeof h === 'string') return UNREACHABLE.has(h) ? 'unreachable' : 'yield';
  if (!h) return 'yield';
  if (h.pending ?? (!h.arrived && h.failed == null)) return 'going';
  if (h.arrived || ARRIVED.has(h.failed)) return 'arrived';
  if (h.failed === 'lost target') return 'gone';
  return UNREACHABLE.has(h.failed) ? 'unreachable' : 'yield';
}

export function rankArms(cands, p, eye, crown, tier, k = ACT_KNOBS, T) {
  const line = Math.atan2(p[2] - eye[2], p[0] - eye[0]), out = [];
  for (const c of cands) {
    if (!c.calm || !c.free || !claimWins(c.owner ?? 'idle', tier, T)) continue;
    const d = Math.hypot(c.root[0] - p[0], c.root[1] - p[1], c.root[2] - p[2]);
    if (!(d <= k.reachR)) continue;
    const off = Math.abs(wrap(Math.atan2(c.root[2] - crown[2], c.root[0] - crown[0]) - line));
    out.push({ i: c.i, score: d + k.lineW * off + (FRONT_ARMS.includes(c.i) ? 0 : k.backBias) + (c.anchored ? k.anchorW : 0) });
  }
  return out.sort((a, b) => a.score - b.score || a.i - b.i);
}

export function tactic(failed) { return failed <= 0 ? 'reach' : failed === 1 ? 'side' : failed === 2 ? 'brace' : 'end'; }

export function farSide(crown, p, step) {
  const dx = p[0] - crown[0], dz = p[2] - crown[2], l = Math.hypot(dx, dz);
  if (!(l > 1e-6)) return [p[0] + step, 0, p[2]];
  return [p[0] + (dx / l) * step, 0, p[2] + (dz / l) * step];
}

export class VisitGrid {
  constructor(cell = ACT_KNOBS.cell) { this.cell = cell; this.m = new Map(); }

  key(x, z) { return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`; }

  visit(x, z, t) { if (Number.isFinite(x + z)) this.m.set(this.key(x, z), t); }

  age(x, z, t) { const v = this.m.get(this.key(x, z)); return v === undefined ? Infinity : t - v; }

  /* Returns the least recently visited candidate, first on a tie, or null for an empty list. */
  pick(cands, t) {
    let best = null, age = -1;
    for (const p of cands) { const a = this.age(p[0], p[2], t); if (a > age) { age = a; best = p; } }
    return best;
  }
}

export function ringSpots(c, rng, near, far, n = 12) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const th = rng.next() * 2 * Math.PI, r = near + (far - near) * rng.next();
    out.push([c[0] + r * Math.cos(th), 0, c[2] + r * Math.sin(th)]);
  }
  return out;
}

export function floorSpots(rng, tank, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push([(rng.next() - 0.5) * tank.w, 0, (rng.next() - 0.5) * tank.d]);
  return out;
}

export const TEXTURES = [['still', 2], ['near', 2], ['touch', 2], ['self', 2], ['curl', 1]];

export function pickTexture(rng, last = null) {
  const list = TEXTURES.filter(([n]) => n !== last), total = list.reduce((s, [, w]) => s + w, 0);
  let u = rng.next() * total;
  for (const [n, w] of list) { u -= w; if (u <= 0) return n; }
  return list[list.length - 1][0];
}

export const span = (rng, [lo, hi]) => lo + (hi - lo) * rng.next();

export function inspectOutcome({ moved = false, feature = false, handled = 0 }, k = ACT_KNOBS) {
  return { varied: Math.min(1, 0.3 + (moved ? 0.25 : 0) + (feature ? 0.15 : 0)), completed: handled >= k.handleMin ? 1 : 0 };
}

export function playOutcome(moved) { return { varied: Math.min(0.9, 0.3 + 1.5 * Math.max(0, moved)) }; }

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export function handling({ nets = [], arms = 0, failed = 0 } = {}, k = ACT_KNOBS) {
  let move = 0;
  for (const n of nets) move += clamp01(n / k.moveFull);
  return { move: nets.length ? move / nets.length : 0, spread: clamp01((arms - 1) / 3), obstruction: clamp01((failed - 1) / 2) };
}

export function playedOutcome(h, k = ACT_KNOBS) {
  const p = handling(h, k);
  return { varied: 0.7 * p.move + 0.3 * p.spread, completed: clamp01((h.catches ?? 0) / 2), obstruction: p.obstruction };
}

export function inspectedOutcome(h, k = ACT_KNOBS) {
  const p = handling(h, k);
  return { varied: 0.3 + 0.25 * p.move + (h.feature ? 0.15 : 0), completed: (h.handled ?? 0) >= k.handleMin ? 1 : 0, obstruction: p.obstruction };
}

export function pastSpot(den, thing, k = ACT_KNOBS) {
  const dx = den[0] - thing[0], dz = den[2] - thing[2], l = Math.hypot(dx, dz);
  return l > 1e-6 ? [den[0] + (dx / l) * k.pastBy, 0, den[2] + (dz / l) * k.pastBy] : [den[0] + k.pastBy, 0, den[2]];
}
