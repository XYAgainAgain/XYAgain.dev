/* Goals past the reach, THREE-free, which arm-core.js dispatches to: the plant (a foot held still while her body moves
   on it, its length following the chord so planted suckers never slide), the jet's three, and the recoil. */

import { REFLEX_KNOBS, recoilTime } from './reflex-core.js';

function finite3(p) { return !!p && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]); }

/* A plant goal on segment seg at surface point p with outward normal n, or null if any of it is junk. */
export function makePlant(arm, p, n, seg) {
  const S = arm.n - 1, nl = finite3(n) ? Math.hypot(n[0], n[1], n[2]) : 0;
  if (!finite3(p) || !(nl > 1e-9) || !Number.isInteger(seg) || seg < 0 || seg >= S) return null;
  const nx = n[0] / nl, ny = n[1] / nl, nz = n[2] / nl;
  return {
    kind: 'plant', t: 0, seg, point: [p[0], p[1], p[2]], normal: [nx, ny, nz], target: [0, 0, 0],
    // A point under the surface, so turning the sucker side toward it turns it into the surface.
    face: [p[0] - nx * 0.05, p[1] - ny * 0.05, p[2] - nz * 0.05], lamTo: seg, e: 0, init: false, span0: 0, c0: 0,
  };
}

/* Stretch from the root to the anchor's segment so the chain spans `chord`: lam = 1 + e·w on the reach's ramp (the
   base stretches most), each within stretchMin and its lamMax. Below stretchMin all over, the slack goes into the
   bends. Writes lamGoal for segments 0..seg and returns e. */
export function plantStretch(arm, chord, seg = arm.goal?.seg ?? 0) {
  const k = arm.knobs, len0 = arm.len0, arc0 = arm.arc0, lamMax = arm.lamMax, G = arm.lamGoal;
  const S = arm.n - 1, top = Math.max(0, Math.min(S - 1, seg)), end = arc0[top + 1] || 1e-9;
  const span = (e) => {
    let s = 0;
    for (let j = 0; j <= top; j++) {
      const w = 1 - k.stretchFall * (arc0[j] + len0[j] / 2) / end;
      s += len0[j] * Math.max(k.stretchMin, Math.min(lamMax[j], 1 + e * w));
    }
    return s;
  };
  // The span grows with e (each clamp is monotone), so bisect between all-shortened and all-stretched.
  let lo = -2, hi = 2 * Math.max(1, k.stretchMax ?? 2), e;
  const c = Number.isFinite(chord) ? chord : span(0);
  if (c <= span(lo)) e = lo;
  else if (c >= span(hi)) e = hi;
  else {
    for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (span(m) < c) lo = m; else hi = m; }
    e = (lo + hi) / 2;
  }
  for (let j = 0; j <= top; j++) {
    const w = 1 - k.stretchFall * (arc0[j] + len0[j] / 2) / end;
    G[j] = Math.max(k.stretchMin, Math.min(lamMax[j], 1 + e * w));
  }
  if (arm.goal?.kind === 'plant') arm.goal.e = e;
  return e;
}

/* Turn the sucker side at point ci toward world point f: one adapter, so the aiming API can change under it. */
export function aimSuckersAt(arm, f, ci, dt) {
  if (typeof arm.aimSuckers === 'function') return arm.aimSuckers(f, ci, dt);
  if (typeof arm._aimSuckers === 'function') return arm._aimSuckers(f, ci, dt);
}

/* The plant's program: the base aimed at the anchor and stiff behind it, the point at the end of the anchor's segment
   placed by FABRIK at full weight at once (the chain already lies there when the seal forms), the length from the
   chord, and the suckers turned into the surface. Past the anchor the arm drapes under contact. Returns the grip weight. */
export function plantTargets(arm, T, K, dt) {
  const g = arm.goal, k = arm.knobs, F = arm.frame, S = arm.n - 1;
  const seg = Math.max(0, Math.min(S - 1, g.seg)), gi = seg + 1, r = arm.rad[seg], X = arm.X, n = g.normal;
  if (!g.init) {
    // The foot is where the end of its segment lies now, dropped onto the surface, so nothing jumps when it plants;
    // and the length keeps the slack it has, changing only as the chord does.
    const qx = X[gi * 3], qy = X[gi * 3 + 1], qz = X[gi * 3 + 2];
    if (Number.isFinite(qx + qy + qz)) {
      const h = (qx - g.point[0]) * n[0] + (qy - g.point[1]) * n[1] + (qz - g.point[2]) * n[2];
      g.point[0] = qx - n[0] * h; g.point[1] = qy - n[1] * h; g.point[2] = qz - n[2] * h;
    }
    let span = 0;
    for (let j = 0; j <= seg; j++) span += arm.len0[j] * arm.lam[j];
    g.span0 = span;
    g.c0 = Math.hypot(g.point[0] + n[0] * r - F.p[0], g.point[1] + n[1] * r - F.p[1], g.point[2] + n[2] * r - F.p[2]);
    g.init = true;
  }
  // On the surface by the segment's own radius, so contact never fights the target; the radius thins as it stretches.
  g.target[0] = g.point[0] + n[0] * r; g.target[1] = g.point[1] + n[1] * r; g.target[2] = g.point[2] + n[2] * r;
  arm.gripAt = gi;
  const dx = g.target[0] - F.p[0], dy = g.target[1] - F.p[1], dz = g.target[2] - F.p[2], D = Math.hypot(dx, dy, dz);
  plantStretch(arm, Math.max(D, g.span0 + D - g.c0), seg);
  if (D > 1e-6 && typeof arm._aim === 'function') arm._aim(dx / D, dy / D, dz / D, 1, T);
  // Past the foot, footCurl of the resting curl toward the suckers replaces the aim's spill, which can stand that part up.
  if (arm.footCurl > 0 && arm.footGoal === g && typeof arm._curl === 'function') for (let j = gi; j < S; j++) { T[j * 2] = 0; T[j * 2 + 1] = 0; arm._curl(j, T, arm.footCurl); }
  for (let j = 0; j < S; j++) K[j] = j <= seg ? k.stiffBehind : k.stiffDrag;
  aimSuckersAt(arm, g.face, gi, dt);
  arm.w = 1;
  arm.gw = 1;
  return 1;
}

/* The jet's arm goals: trailing behind a jet, spread like a parachute as she sinks after one, and tucked under her (the
   swim, a bound arm). None of them grips; the base aims, the rest lags. */

function unit3(x, y, z, out, fx = 0, fy = -1, fz = 0) {
  const l = Math.hypot(x, y, z);
  if (l > 1e-9 && Number.isFinite(l)) { out[0] = x / l; out[1] = y / l; out[2] = z / l; }
  else { out[0] = fx; out[1] = fy; out[2] = fz; }
  return out;
}

/* Where a trailing arm's base points: straight back along −v, turned `spread` radians toward the root's own outward
   direction d, so the crown opens a little instead of bunching into one rope. */
export function trailDir(d, v, spread, out) {
  const b = unit3(-v[0], -v[1], -v[2], out);
  const bx = b[0], by = b[1], bz = b[2], c = d[0] * bx + d[1] * by + d[2] * bz;
  let ox = d[0] - c * bx, oy = d[1] - c * by, oz = d[2] - c * bz, ol = Math.hypot(ox, oy, oz);
  if (!(ol > 1e-6)) {
    // A root pointing straight back has no outward side of its own; any perpendicular will do.
    ox = Math.abs(by) < 0.9 ? -bz : 0; oy = Math.abs(by) < 0.9 ? 0 : bz; oz = Math.abs(by) < 0.9 ? bx : -by;
    ol = Math.hypot(ox, oy, oz) || 1;
  }
  const cs = Math.cos(spread), sn = Math.sin(spread);
  return unit3(bx * cs + (ox / ol) * sn, by * cs + (oy / ol) * sn, bz * cs + (oz / ol) * sn, out);
}

/* The parachute: out along the root's flat bearing and `down` radians below level, in world terms, since she sinks. */
export function spreadDir(d, down, out) {
  const l = Math.hypot(d[0], d[2]);
  if (!(l > 1e-6)) { out[0] = 0; out[1] = -1; out[2] = 0; return out; }
  const c = Math.cos(down), s = Math.sin(down);
  out[0] = (d[0] / l) * c; out[1] = -s; out[2] = (d[2] / l) * c;
  return out;
}

/* stiff and tip are shares of stiffBehind for the base and the distal half; a null tip leaves the distal half soft. */
export function makeTrail(v, spread = 0.35, stiff = 0.3, tip = null) {
  return { kind: 'trail', t: 0, v: [v[0], v[1], v[2]], spread, stiff, tip };
}

/* aim, a unit world direction, overrides the bearing-and-down aim; its owner may rewrite it in place each tick. */
export function makeSpread(down = 0.5, aim = null) {
  return { kind: 'spread', t: 0, down, aim: aim ? [aim[0], aim[1], aim[2]] : null };
}

export function makeTuck(curl = 2) {
  return { kind: 'tuck', t: 0, curl };
}

const _dir = [0, 0, 0];

/* Stiff at the base, soft and lagging past `from` of the arm's length, so the tips stream behind. */
function trailingStiffness(arm, K, base, from, tip = arm.knobs.stiffDrag) {
  const S = arm.n - 1, L = arm.length, D = arm.dragGoal;
  for (let j = 0; j < S; j++) {
    const s = (arm.arc0[j] + arm.len0[j] / 2) / L, distal = s >= from;
    K[j] = distal ? tip : base;
    D[j] = distal ? 1 : 0;
  }
}

/* The jet's trailing arms: the base aimed back along the travel, turned out by the goal's spread. */
export function trailTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs;
  trailDir(arm.frame.d, g.v, g.spread, _dir);
  arm._aim(_dir[0], _dir[1], _dir[2], 1, T);
  trailingStiffness(arm, K, k.stiffBehind * g.stiff, 0.5, Number.isFinite(g.tip) ? k.stiffBehind * g.tip : k.stiffDrag);
  return 0;
}

/* After a jet, arms out wide and down while she sinks onto them. */
export function spreadTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs;
  if (g.aim) { _dir[0] = g.aim[0]; _dir[1] = g.aim[1]; _dir[2] = g.aim[2]; } else spreadDir(arm.frame.d, g.down, _dir);
  arm._aim(_dir[0], _dir[1], _dir[2], 1, T);
  trailingStiffness(arm, K, k.stiffBehind * 0.2, 0.6);
  return 0;
}

/* Curled in toward the suckers, under her: the resting curl, held harder. */
export function tuckTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs, S = arm.n - 1;
  for (let j = 0; j < S; j++) { arm._curl(j, T, g.curl); K[j] = k.stiffIdle * 2; }
  return 0;
}

/* The swim's arm goals, by mode: `stream` behind a mantle-first jet, `flat` back and out in the head-first swim. Both follow
   her wake, the path her centroid took, so the arms pass where she passed. Merged onto her locomotion's knobs. */
export const SWIM_ARM_KNOBS = {
  swimArms: true,         // false: a jet's arms trail and a swim's tuck
  bundle: 0.5,            // 0 a tight bundle (Abdopus, Huffard 2006) to 1 spread to the sides (large Octopus, secondhand)
  bundleMax: 1.1,         // rad the bases open from −v at bundle 1
  bundleClose: 0.6,       // share of the knee's offset off the wake the tips close at bundle 0
  knee: 0.5,              // share of the arm's length past which it bends to the wake
  wakeLag: 5,             // s of her path the arms follow, straight on past it (design)
  wakeGap: 0.01,          // m an arm keeps off the rock beside her wake
  wakeJump: 0.1,          // m her centroid moves in one tick that restarts the wake
  flatOut: 0.6,           // rad the head-first swim's forward-facing bases open from −v in open water (design)
  fanMin: 0.25,           // share of flatOut the backward-facing bases open
  flatDown: 0.15,         // rad below her body's plane
  flatClose: 0.6,         // share of the knee's offset the tips close in open water, closeMax in the tightest room
  closeMax: 0.85,
  undulate: 0,            // m at the tip: the head-first swim's passive wave (a candidate, Hanlon et al. 2010)
  undulateWave: 0.25,     // m, fixed along her path, so it runs back along the arms at her speed
  armPump: true,          // the arms open on each refill and close on each squeeze, medusoid jetting (Huffard 2006)
  pumpAmp: 0.5,           // 0–1, the stroke's size (design)
  pumpAngle: 1,           // rad the arms swing about their roots at pumpAmp 1, less where room is tight
  pumpRoom: 0.04,         // m of room around her wake 0.3 m back below which the arms don't swing, full swing at twice it; 0 always swings
  pumpLag: 0,             // share of a pulse the arms trail the mantle by (design)
  pumpClose: 0.4,         // share of a pulse the arms close over: 0.29 (2.5 : 1) to 0.4 (1.5 : 1, Kazakidi et al. 2015)
  pumpPerArm: true,       // each arm spreads off the line of her travel at half its length; false spreads every arm toward its root's side
  pumpAxisCone: 0.09,     // rad off the line of her travel inside which a half-arm chord's spread blends onto its root's side
  pumpTune: true,         // each arm's command learns its gain and lag from each pulse and undoes them (PumpTune)
  pumpGainMax: 1.2,       // the most the command is raised to make up the arms' loss
  pumpLeadMax: 0.3,       // share of a pulse the command may lead by to make up the arms' lag
  pumpLearn: 0.3,         // share of each pulse's reading a learned gain and lag take
  pumpPool: 0.75,         // share of each arm's transfer taken from every arm's pooled fit; 0 fits each arm alone
  pumpBend: 1,            // share of an arm's swing its outer joints add as an even curl, so it opens curved and closes straight (Kazakidi et al. 2015)
  pumpTip: 0.1,           // share of stiffBehind the arm past the knee firms to through each close at pumpAmp 1; armTip or less leaves it soft (design)
  pumpTouch: 0.3,         // s an arm's stroke takes to come back once its rod is off the furniture; while it touches, it doesn't stroke (0: always strokes)
  pumpStagger: 0.06,      // s the most one arm's stroke leads or trails its side's; "rather synchronous", inside 2 frames at 25 Hz (Kazakidi et al. 2015)
  armStiff: 1,            // the bases' stiffness to the knee, a share of stiffBehind
  armTip: 0.1,            // and past it, where the arm trails soft and lagging
  poseTau: 0.12,          // s the posed chain eases toward a new shape over
  turnShare: 0.65,        // share of each joint's limit the posed chain takes: the muscle map makes up to about 0.7 of it
  rootShare: 0.8,         // and of the turn off her body, which the map leaves to the program, as an aim's does
  // A trailing pose per arm, scaled by armVary (0 lays every arm by one rule). No source measures per-arm offsets (design).
  armVary: 1,
  varySeed: 0x41D12A,     // her arms' traits, the same arm alike on every visit
  varyOpen: 0.3,          // ± share of the base's opening
  varyLift: 0.35,         // ± rad the arm rises or dips out of the sheet the others lie in, to the knee
  varyReach: 0.12,        // share of the arm past the knee its path falls short by, at most
  tipSplay: 0.5,          // share of the knee's offset off the wake the tip bends by at most (Mather and Alupay 2016: tips bent and splayed)
  tipFrom: 0.55,          // share of the arm's length the tip's bend starts at
  sway: 0.3,              // share of the knee's offset at the tip: a slow passive wave along her path, in a phase and plane per arm
  swayWave: 0.45,         // m
  varyLag: 0.6,           // share an arm's poseTau runs longer, at most
  tipLag: 2,              // the tip's poseTau over the root's, less one
  varyIn: 0.3,            // m of path from the launch over which the per-arm pose grows in, off the rock she leaves
  varyRoom: 0.08,         // m of room around her wake under which the per-arm offsets fade to none
  varyEffort: 0,          // share the variety shrinks by at vJetMax (no source ties arm form to effort)
  proxVary: 1,            // the near half's own channels, scaled with armVary; 0 leaves the near half to the shared ones
  varyBow: 0.16,          // share of the knee's length an arm's near half bows by at most, mid-way, in a plane per arm (design)
  swimEase: 0.3,          // m of path over which an arm opens from a tuck into the swim pose; 0 takes the pose at once
  swimEaseRoom: 0.03,     // m her wake 0.2–0.3 m back runs into rock at launch for the full tuck; none where it is clear (a den, not a perch)
};

/* Her centroid's recent path, kept every `step` m she moves, and once a tick a table of where she was at every `ds` of path
   back from now: the wake. Distance, not time, sets the keeping, so it holds an arm's length at any speed. */
export class Wake {
  constructor({ cap = 320, step = 0.004, ds = 0.01, reach = 1.2 } = {}) {
    this.cap = cap; this.step = step; this.ds = ds; this.M = Math.ceil(reach / ds);
    this.P = new Float64Array(cap * 3); this.T = new Float64Array(cap);
    this.E = new Float64Array((this.M + 1) * 3);
    this.R = new Float64Array(this.M + 1).fill(10);
    this.ext = [0, -1, 0];
    this.head = 0; this.count = 0; this.length = 0; this._fresh = true;
  }

  clear() { this.count = 0; this.head = 0; this.length = 0; this._fresh = true; this.E.fill(0); this.R.fill(10); }

  _at(k) { return (this.head - 1 - k + 2 * this.cap) % this.cap; }

  /* Keeps c, at time t, once she has moved `step` from the last point kept. */
  push(c, t) {
    if (!finite3(c) || !Number.isFinite(t)) return;
    if (this.count) {
      const j = this._at(0) * 3, P = this.P;
      if (Math.hypot(c[0] - P[j], c[1] - P[j + 1], c[2] - P[j + 2]) < this.step) return;
    }
    const o = this.head * 3;
    this.P[o] = c[0]; this.P[o + 1] = c[1]; this.P[o + 2] = c[2]; this.T[this.head] = t;
    this.head = (this.head + 1) % this.cap;
    this.count = Math.min(this.count + 1, this.cap);
  }

  /* Where she was `lag` s before time `now`, between the points kept; the oldest kept past them. */
  at(lag, now, out) {
    const P = this.P, T = this.T, q = now - lag;
    if (!this.count) { out[0] = out[1] = out[2] = NaN; return out; }
    for (let k = 0; k < this.count; k++) {
      const j = this._at(k);
      if (T[j] > q && k + 1 < this.count) continue;
      const i = k > 0 ? this._at(k - 1) : j, span = T[i] - T[j], f = span > 1e-12 ? clamp01((q - T[j]) / span) : 0;
      for (let a = 0; a < 3; a++) out[a] = P[j * 3 + a] + (P[i * 3 + a] - P[j * 3 + a]) * f;
      return out;
    }
    return out;
  }

  /* The table from c at time t: her path no older than `lag` s, then straight on; dir is her unit travel. */
  update(c, t, lag, dir) {
    const E = this.E, P = this.P, ds = this.ds, M = this.M;
    E[0] = E[1] = E[2] = 0;
    let px = c[0], py = c[1], pz = c[2], s0 = 0, i = 1;
    for (let k = 0; k < this.count && i <= M; k++) {
      const j = this._at(k);
      if (!(t - this.T[j] <= lag)) break;
      const qx = P[j * 3], qy = P[j * 3 + 1], qz = P[j * 3 + 2], L = Math.hypot(qx - px, qy - py, qz - pz);
      if (!(L > 1e-9)) continue;
      for (; i <= M && i * ds <= s0 + L; i++) {
        const f = (i * ds - s0) / L;
        E[i * 3] = px + (qx - px) * f - c[0]; E[i * 3 + 1] = py + (qy - py) * f - c[1]; E[i * 3 + 2] = pz + (qz - pz) * f - c[2];
      }
      s0 += L; px = qx; py = qy; pz = qz;
    }
    this.length = s0;
    const full = i > M, end = full ? M * ds : s0, ex = full ? E[M * 3] : px - c[0], ey = full ? E[M * 3 + 1] : py - c[1], ez = full ? E[M * 3 + 2] : pz - c[2];
    const t3 = _wr;
    // Straight on along the path's oldest stretch, leaning on −dir while it is short (a turn in the den says little of her
    // way), and eased in, since points aging out of the lag would swing it every tick.
    const b = this.back(Math.max(0, end - 0.25), _wq), bl = Math.hypot(ex - b[0], ey - b[1], ez - b[2]), g = bl > 1e-9 ? clamp01((end - 0.1) / 0.2) / bl : 0;
    unit3((ex - b[0]) * g - dir[0] * (1 - g * bl), (ey - b[1]) * g - dir[1] * (1 - g * bl), (ez - b[2]) * g - dir[2] * (1 - g * bl), t3, -dir[0], -dir[1], -dir[2]);
    const x = this.ext, f = this._fresh ? 1 : 0.1;
    this._fresh = false;
    unit3(x[0] + (t3[0] - x[0]) * f, x[1] + (t3[1] - x[1]) * f, x[2] + (t3[2] - x[2]) * f, x, t3[0], t3[1], t3[2]);
    for (; i <= M; i++) { const r = i * ds - s0; E[i * 3] = ex + x[0] * r; E[i * 3 + 1] = ey + x[1] * r; E[i * 3 + 2] = ez + x[2] * r; }
    return this;
  }

  /* The room at every step of the table: distance(x, y, z) at c plus each offset, for roomAt to read. */
  measure(c, distance) {
    const E = this.E, R = this.R;
    for (let i = 0; i <= this.M; i++) { const d = distance(c[0] + E[i * 3], c[1] + E[i * 3 + 1], c[2] + E[i * 3 + 2]); R[i] = Number.isFinite(d) ? d : 10; }
    return this;
  }

  /* The room around her wake at s m of path back, from the last measure; the table's end past it. */
  roomAt(s) {
    const R = this.R, u = Math.min(this.M, Math.max(0, s) / this.ds), i = Math.min(this.M - 1, Math.floor(u)), f = u - i;
    return R[i] + (R[i + 1] - R[i]) * f;
  }

  /* Her offset from c at the last update to where she was s m of path back. */
  back(s, out) {
    const E = this.E, ds = this.ds, M = this.M, u = Math.max(0, s) / ds;
    if (u >= M) { const r = (u - M) * ds, x = this.ext; for (let a = 0; a < 3; a++) out[a] = E[M * 3 + a] + x[a] * r; return out; }
    const i = Math.floor(u), f = u - i;
    for (let a = 0; a < 3; a++) out[a] = E[i * 3 + a] + (E[i * 3 + 3 + a] - E[i * 3 + a]) * f;
    return out;
  }

  /* The way she was moving at s m of path back (unit), over 12 cm of it, wider than her shell's wobble or a den's turn. */
  tangent(s, out) {
    const h = 0.06, a = this.back(Math.max(0, s - h), _wq), b = this.back(Math.max(0, s - h) + 2 * h, _wr);
    return unit3(a[0] - b[0], a[1] - b[1], a[2] - b[2], out, -this.ext[0], -this.ext[1], -this.ext[2]);
  }
}

const _wq = [0, 0, 0], _wr = [0, 0, 0];
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/* A swim goal over src, state its owner refreshes each tick: { wake, c centroid, unit v travel, up, fwd, room 0–1, flare rad the
   pump swings the arms out by, S path so far, cut wake restarts, tuck the launch's tuck gate, k knobs }; null without a usable one. */
function makeSwimGoal(kind, src) {
  if (!src?.wake || !finite3(src.c) || !finite3(src.v) || !finite3(src.up) || !src.k) return null;
  return { kind, t: 0, src, X: null };
}
export const makeStream = (src) => makeSwimGoal('stream', src);
export const makeFlat = (src) => makeSwimGoal('flat', src);

/* The base aim for root p, outward d, into out (side: the way it opens); returns the opening in rad. stream opens toward
   d's own side by the bundle; flat toward the root's side of her body, a little below it, by less where room is tight. */
export function swimBase(flat, d, p, src, out, side = [0, 0, 0]) {
  const k = src.k, v = src.v;
  let th;
  if (!flat) {
    th = clamp01(k.bundle) * k.bundleMax;
    trailDir(d, v, Math.PI / 2, side);
  } else {
    // The root facing forward opens widest and the one facing back least: a side's four arms fan out, never lying as one.
    const fan = clamp01(0.5 + 0.5 * (d[0] * v[0] + d[1] * v[1] + d[2] * v[2])), lo = clamp01(k.fanMin ?? 0);
    th = k.flatOut * clamp01(src.room ?? 1) * (lo + (1 - lo) * fan);
    const c = src.c, U = upAcross(src, _ua), ux = U[0], uy = U[1], uz = U[2];
    // Across her body: up × v, and the root's side of it by where it points, or failing that where it sits.
    const lx = uy * v[2] - uz * v[1], ly = uz * v[0] - ux * v[2], lz = ux * v[1] - uy * v[0], dl = d[0] * lx + d[1] * ly + d[2] * lz;
    const sg = Math.abs(dl) > 0.05 ? Math.sign(dl) : Math.sign((p[0] - c[0]) * lx + (p[1] - c[1]) * ly + (p[2] - c[2]) * lz) || 1;
    const cd = Math.cos(k.flatDown), sd = Math.sin(k.flatDown);
    unit3(sg * lx * cd - ux * sd, sg * ly * cd - uy * sd, sg * lz * cd - uz * sd, side);
  }
  th = Math.max(0, Math.min(1.4, th));
  const c = Math.cos(th), s = Math.sin(th);
  unit3(-v[0] * c + side[0] * s, -v[1] * c + side[1] * s, -v[2] * c + side[2] * s, out);
  return th;
}

/* src.up less its part along the travel v, unit, into out. On a course along her up her forward (src.fwd) stands in,
   then any way across v, so the two sides never fold onto one. */
function upAcross(src, out) {
  const v = src.v;
  if (across(src.up, v, out) || across(src.fwd, v, out) || across(Math.abs(v[0]) < 0.9 ? X_AXIS : Z_AXIS, v, out)) return out;
  out[0] = 0; out[1] = 1; out[2] = 0;
  return out;
}

function across(w, v, out) {
  if (!finite3(w)) return false;
  const wv = w[0] * v[0] + w[1] * v[1] + w[2] * v[2], x = w[0] - wv * v[0], y = w[1] - wv * v[1], z = w[2] - wv * v[2], l = Math.hypot(x, y, z);
  if (!(l > 1e-6)) return false;
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return true;
}
const X_AXIS = [1, 0, 0], Z_AXIS = [0, 0, 1], _ua = [0, 0, 0];

const _b = [0, 0, 0], _e = [0, 0, 0], _o = [0, 0, 0], _x = [0, 0, 0], _t0 = [0, 0, 0], _t3 = [0, 0, 0], _i = [0, 0, 0], _dv = [0, 0, 0], _u = [0, 0, 0];
const _q = [0, 0, 0], _ve = [0, 0, 0], _bq = [0, 0, 0];

/* The share of the per-arm pose a swim goal takes: armVary, grown in over varyIn of path, less varyEffort of it at vJetMax. */
export function swimVary(s) {
  const k = s.k;
  let v = Number.isFinite(k.armVary) ? Math.max(0, k.armVary) : 0;
  if (!(v > 0)) return 0;
  if (k.varyIn > 0) { const u = clamp01((s.S || 0) / k.varyIn); v *= u * u * (3 - 2 * u); }
  if (k.varyEffort > 0) v *= 1 - Math.min(1, k.varyEffort) * clamp01((s.spd ?? 0) / Math.max(1e-6, k.vJetMax ?? 1));
  return v;
}

function cross3(a, b, out) {
  out[0] = a[1] * b[2] - a[2] * b[1]; out[1] = a[2] * b[0] - a[0] * b[2]; out[2] = a[0] * b[1] - a[1] * b[0];
  return out;
}

function mix32(h) {
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B);
  h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35);
  return (h ^ (h >>> 16)) >>> 0;
}

const TRAITS = ['open', 'lift', 'reach', 'tipAng', 'tipAmt', 'phase', 'wave', 'swayAng', 'lag', 'pump', 'bow', 'bowAng'], _traits = new Map();

/* Arm index's traits under seed, each in [−0.75, 0.75]: the values ±0.25 and ±0.75 dealt by a hashed shuffle among the four
   arms of each side (indices 0–3 and 4–7), so a side never has two arms alike and its mean stays at zero. */
export function swimTraits(index, seed) {
  const key = seed >>> 0;
  let all = _traits.get(key);
  if (!all) {
    all = Array.from({ length: 8 }, () => ({}));
    TRAITS.forEach((name, c) => {
      for (let side = 0; side < 2; side++) {
        const vals = [-0.75, -0.25, 0.25, 0.75];
        for (let i = 3; i > 0; i--) {
          const r = mix32(key ^ mix32((c + 1) * 0x9E3779B1 + side * 0x7F4A7C15 + i)) % (i + 1);
          [vals[i], vals[r]] = [vals[r], vals[i]];
        }
        for (let i = 0; i < 4; i++) all[side * 4 + i][name] = vals[i];
      }
    });
    _traits.set(key, all);
  }
  return all[((index % 8) + 8) % 8];
}

/* The chain a swim goal poses, into X (n × 3): a curve along the base aim to the knee, then along her wake closing in on it,
   chased segment by segment with no joint past turnShare of its limit; its offset turns with the path round a bend. */
export function wakePoints(arm, g, X) {
  const s = g.src, k = s.k, W = s.wake, F = arm.frame, R = F.p, c = s.c, v = s.v, n = arm.n, S = n - 1, flat = g.kind === 'flat';
  const vary = swimVary(s), tr = vary > 0 ? swimTraits(arm.index, k.varySeed ?? 0) : null;
  let th = swimBase(flat, F.d, R, s, _b, _e), ct = Math.cos(th), st = Math.sin(th);
  const room = clamp01(s.room ?? 1);
  let L = 0;
  for (let j = 0; j < S; j++) L += arm.len[j];
  const aK = Math.max(0.05, Math.min(0.95, k.knee)) * L;
  const close = flat ? k.flatClose + (k.closeMax - k.flatClose) * (1 - room) : k.bundleClose * (1 - clamp01(k.bundle));
  let reach = 0, tipA = 0, swayA = 0, phase = 0, wave = 1, aT = L, lift = 0, bow = 0;
  const ct0 = ct, st0 = st;
  if (tr) {
    th = Math.max(0, Math.min(1.4, th * (1 + (k.varyOpen ?? 0) * tr.open * vary))); ct = Math.cos(th); st = Math.sin(th);
    cross3(v, _e, _ve);
    lift = Math.sin((k.varyLift ?? 0) * tr.lift * vary);
    reach = (k.varyReach ?? 0) * (tr.reach + 0.75) / 1.5 * vary;
    tipA = (k.tipSplay ?? 0) * aK * st * (0.6 + 0.4 * (tr.tipAmt + 0.75) / 1.5) * vary;
    aT = Math.max(0.05, Math.min(0.95, k.tipFrom ?? 0.55)) * L;
    // A side's four tips bend 60° and 120° off outward, up and down: half out, half in, so the side's outline holds.
    const ta = Math.sign(tr.tipAng) * (Math.abs(tr.tipAng) + 0.25) * (2 * Math.PI / 3);
    _q[0] = _e[0] * Math.cos(ta) + _ve[0] * Math.sin(ta); _q[1] = _e[1] * Math.cos(ta) + _ve[1] * Math.sin(ta); _q[2] = _e[2] * Math.cos(ta) + _ve[2] * Math.sin(ta);
    swayA = (k.sway ?? 0) * aK * st * vary; phase = Math.PI * (tr.phase + 1); wave = Math.max(0.05, (k.swayWave ?? 0.45) * (1 + 0.25 * tr.wave));
    if (k.proxVary > 0 && k.varyBow > 0) {
      // As the tips, so a side's trunks part without widening it.
      bow = k.varyBow * aK * (0.6 + 0.4 * (tr.bow + 0.75) / 1.5) * vary * k.proxVary;
      const ba = Math.sign(tr.bowAng) * (Math.abs(tr.bowAng) + 0.25) * (2 * Math.PI / 3);
      _bq[0] = _e[0] * Math.cos(ba) + _ve[0] * Math.sin(ba); _bq[1] = _e[1] * Math.cos(ba) + _ve[1] * Math.sin(ba); _bq[2] = _e[2] * Math.cos(ba) + _ve[2] * Math.sin(ba);
    }
  }
  // How far behind her centroid the root trails along the travel, and its offset off the wake there.
  const sR = Math.max(0, (c[0] - R[0]) * v[0] + (c[1] - R[1]) * v[1] + (c[2] - R[2]) * v[2]);
  W.back(sR, _x);
  const oRx = R[0] - c[0] - _x[0], oRy = R[1] - c[1] - _x[1], oRz = R[2] - c[2] - _x[2];
  const amp = flat ? k.undulate || 0 : 0;
  upAcross(s, _u);
  // Offsets ride the path's bends from where the root is on it, and only once there is path enough to bend: a few cm of
  // turning in the den would swing them every tick.
  W.tangent(sR, _t0);
  const bendW = clamp01((W.length - 0.1) / 0.2);
  X[0] = R[0]; X[1] = R[1]; X[2] = R[2];
  _dv[0] = F.d[0]; _dv[1] = F.d[1]; _dv[2] = F.d[2];
  let a = 0;
  for (let j = 0; j < S; j++) {
    a += arm.len[j];
    let sa, m = 1, out, fade = 1;
    if (tr) {
      // The per-arm pose fades to the shared one where rock is near her wake, read where the shared pose would sit.
      const sa0 = a <= aK ? sR + a * ct0 : sR + aK * ct0 + (a - aK);
      fade = clamp01((W.roomAt(sa0) - (arm.rad?.[j + 1] ?? 0) - (k.wakeGap ?? 0)) / Math.max(1e-3, k.varyRoom ?? 0.08));
      const cf = ct0 + (ct - ct0) * fade;
      out = Math.min(a, aK) * (st0 + (st - st0) * fade);
      if (a <= aK) sa = sR + a * cf;
      else { const u = (a - aK) / Math.max(1e-6, L - aK); sa = sR + aK * cf + (a - aK) * (1 - reach * fade); m = 1 - close * u * u * (3 - 2 * u); }
    } else {
      out = Math.min(a, aK) * st;
      if (a <= aK) sa = sR + a * ct;
      else { const u = (a - aK) / Math.max(1e-6, L - aK); sa = sR + aK * ct + (a - aK) * (1 - reach); m = 1 - close * u * u * (3 - 2 * u); }
    }
    _o[0] = (oRx + _e[0] * out) * m; _o[1] = (oRy + _e[1] * out) * m; _o[2] = (oRz + _e[2] * out) * m;
    if (amp > 0 && a > aK) {
      const u = (a - aK) / Math.max(1e-6, L - aK), w = amp * u * Math.sin((2 * Math.PI * ((s.S || 0) - sa)) / Math.max(0.01, k.undulateWave));
      _o[0] += _u[0] * w; _o[1] += _u[1] * w; _o[2] += _u[2] * w;
    }
    if (tr) {
      // Out of the sheet by the lift, from her body to the knee and closing past it with the rest of the offset.
      const h = Math.min(a, aK) * lift * m * fade;
      _o[0] += _ve[0] * h; _o[1] += _ve[1] * h; _o[2] += _ve[2] * h;
      if (bow > 0 && a < aK) { const w = bow * Math.sin((Math.PI * a) / aK) * fade; _o[0] += _bq[0] * w; _o[1] += _bq[1] * w; _o[2] += _bq[2] * w; }
      if (a > aT) { const u = (a - aT) / Math.max(1e-6, L - aT), w = tipA * u * u * fade; _o[0] += _q[0] * w; _o[1] += _q[1] * w; _o[2] += _q[2] * w; }
      if (swayA > 0 && a > aK) {
        // Fixed along her path: it runs back along the arm at her speed, and holds when she stops.
        const u = (a - aK) / Math.max(1e-6, L - aK), w = swayA * fade * u * Math.sin((2 * Math.PI * ((s.S || 0) - sa)) / wave + phase), ca = Math.cos(tr.swayAng * 2), sn = Math.sin(tr.swayAng * 2);
        _o[0] += (_ve[0] * ca + _e[0] * sn) * w; _o[1] += (_ve[1] * ca + _e[1] * sn) * w; _o[2] += (_ve[2] * ca + _e[2] * sn) * w;
      }
    }
    turnOffset(_t0, W.tangent(sa, _t3), _u, _o, bendW);
    // Inside the room around her wake there, so the arm passes where she passed; from the knee on, as the base sits on her.
    const ol = Math.hypot(_o[0], _o[1], _o[2]), room0 = Math.max(0, W.roomAt(sa) - (arm.rad?.[j + 1] ?? 0) - (k.wakeGap ?? 0));
    if (ol > room0) { const u = Math.min(1, a / aK), f = 1 - (1 - room0 / ol) * u * u * (3 - 2 * u); _o[0] *= f; _o[1] *= f; _o[2] *= f; }
    W.back(sa, _x);
    _i[0] = c[0] + _x[0] + _o[0]; _i[1] = c[1] + _x[1] + _o[1]; _i[2] = c[2] + _x[2] + _o[2];
    const o = j * 3, lim = (arm.lim?.[j] ?? Math.PI) * ((j === 0 ? k.rootShare : k.turnShare) ?? 1);
    turnToward(_dv, _i[0] - X[o], _i[1] - X[o + 1], _i[2] - X[o + 2], lim, _e);
    X[o + 3] = X[o] + _dv[0] * arm.len[j]; X[o + 4] = X[o + 1] + _dv[1] * arm.len[j]; X[o + 5] = X[o + 2] + _dv[2] * arm.len[j];
  }
  return X;
}

/* The arm pump's swing of a swim goal's arm (rad, its share of src.flares or src.flare), about swingAxis (unit, into n). 0 with none. */
export function pumpAxis(arm, n) {
  const g = arm.goal, s = g && (g.kind === 'stream' || g.kind === 'flat') ? g.src : null, phi = s?.flares?.[arm.index] ?? s?.flare;
  if (!phi || !Number.isFinite(phi)) return 0;
  const w = swingAxis(arm, n);
  return w ? phi * w : 0;
}

/* The axis that spreads a swim goal's arm off the line of her travel at half its length (unit, into n), and the share of the
   swing it takes: 1 for a trailing chord, −1 for a forward one, 0 straight across. Near the line it blends onto the root's side. */
export function swingAxis(arm, n) {
  const g = arm.goal, s = g && (g.kind === 'stream' || g.kind === 'flat') ? g.src : null, X = arm.X;
  if (!s || !X) return 0;
  const v = s.v, i = 3 * Math.round((arm.n - 1) / 2), cx = X[i] - X[0], cy = X[i + 1] - X[1], cz = X[i + 2] - X[2], cl = Math.hypot(cx, cy, cz);
  if (!(cl > 1e-9)) return 0;
  const ax = -(cx * v[0] + cy * v[1] + cz * v[2]), lx = cx + ax * v[0], ly = cy + ax * v[1], lz = cz + ax * v[2], r = Math.hypot(lx, ly, lz);
  let Lx = 0, Ly = 0, Lz = 0;
  const own = s.k.pumpPerArm === false ? 0 : clamp01(r / (cl * Math.sin(Math.max(1e-3, s.k.pumpAxisCone ?? 0.09))));
  if (own > 0) { Lx = (own * lx) / r; Ly = (own * ly) / r; Lz = (own * lz) / r; }
  if (own < 1) {
    swimBase(g.kind === 'flat', arm.frame.d, arm.frame.p, s, _pe, _ps);
    const q = _ps, e = -(q[0] * v[0] + q[1] * v[1] + q[2] * v[2]), sx = q[0] + e * v[0], sy = q[1] + e * v[1], sz = q[2] + e * v[2], sl = Math.hypot(sx, sy, sz);
    if (sl > 1e-9) { Lx += ((1 - own) * sx) / sl; Ly += ((1 - own) * sy) / sl; Lz += ((1 - own) * sz) / sl; }
  }
  // (−v) × L turns the trailing direction toward the side L; a chord ahead of her turns the other way to spread.
  const nx = v[2] * Ly - v[1] * Lz, ny = v[0] * Lz - v[2] * Lx, nz = v[1] * Lx - v[0] * Ly, nl = Math.hypot(nx, ny, nz);
  if (!(nl > 1e-6)) return 0;
  n[0] = nx / nl; n[1] = ny / nl; n[2] = nz / nl;
  return nl * Math.max(-1, Math.min(1, ax / cl / Math.cos(Math.PI / 3)));
}

/* Arm index's stroke phase off its side's, in pulses at hz: one of four steps per side, summing to zero. 0 with no stagger. */
export function pumpPhase(index, k, hz) {
  const s = k.pumpStagger;
  return s > 0 && hz > 0 ? (s * hz * swimTraits(index, k.varySeed ?? 0).pump) / 0.75 : 0;
}

/* That swing as chain X turned about its root, into out. Null when there's no swing. */
export function pumpTurn(arm, X, out) {
  const phi = pumpAxis(arm, _pn), n = arm.n;
  if (!phi) return null;
  const nx = _pn[0], ny = _pn[1], nz = _pn[2];
  const cs = Math.cos(phi), sn = Math.sin(phi), R0 = X[0], R1 = X[1], R2 = X[2];
  out[0] = R0; out[1] = R1; out[2] = R2;
  for (let i = 1; i < n; i++) {
    const px = X[i * 3] - R0, py = X[i * 3 + 1] - R1, pz = X[i * 3 + 2] - R2, np = (nx * px + ny * py + nz * pz) * (1 - cs);
    out[i * 3] = R0 + px * cs + (ny * pz - nz * py) * sn + nx * np;
    out[i * 3 + 1] = R1 + py * cs + (nz * px - nx * pz) * sn + ny * np;
    out[i * 3 + 2] = R2 + pz * cs + (nx * py - ny * px) * sn + nz * np;
  }
  return out;
}
const _pb = [0, 0, 0], _pe = [0, 0, 0], _pn = [0, 0, 0], _ps = [0, 0, 0];

/* Turns offset o by w of the least rotation carrying path way t0 onto t (all unit); a way that doubled back turns about up u. */
function turnOffset(t0, t, u, o, w) {
  const c = t0[0] * t[0] + t0[1] * t[1] + t0[2] * t[2];
  let ax = t0[1] * t[2] - t0[2] * t[1], ay = t0[2] * t[0] - t0[0] * t[2], az = t0[0] * t[1] - t0[1] * t[0];
  const s = Math.hypot(ax, ay, az), phi = Math.atan2(s, c) * w;
  if (!(phi > 1e-9)) return;
  if (s > 1e-6) { ax /= s; ay /= s; az /= s; } else { ax = u[0]; ay = u[1]; az = u[2]; }
  const cs = Math.cos(phi), sn = Math.sin(phi), ao = (ax * o[0] + ay * o[1] + az * o[2]) * (1 - cs);
  const x = o[0] * cs + (ay * o[2] - az * o[1]) * sn + ax * ao, y = o[1] * cs + (az * o[0] - ax * o[2]) * sn + ay * ao, z = o[2] * cs + (ax * o[1] - ay * o[0]) * sn + az * ao;
  o[0] = x; o[1] = y; o[2] = z;
}

/* Turns unit d toward (wx, wy, wz) by at most max rad, in place. Asked to turn nearly all the way round, it goes by side p
   (unit), since which way round is then ill-defined and flips from tick to tick. */
function turnToward(d, wx, wy, wz, max, p) {
  const wl = Math.hypot(wx, wy, wz);
  if (!(wl > 1e-12)) return;
  wx /= wl; wy /= wl; wz /= wl;
  const c = Math.max(-1, Math.min(1, d[0] * wx + d[1] * wy + d[2] * wz));
  if (Math.acos(c) <= max) { d[0] = wx; d[1] = wy; d[2] = wz; return; }
  const pd = p[0] * d[0] + p[1] * d[1] + p[2] * d[2], q = c < -0.5 ? (Math.min(1, (-0.5 - c) / 0.4)) ** 2 : 0;
  let ex = wx - c * d[0] + (p[0] - pd * d[0]) * q, ey = wy - c * d[1] + (p[1] - pd * d[1]) * q, ez = wz - c * d[2] + (p[2] - pd * d[2]) * q, el = Math.hypot(ex, ey, ez);
  if (!(el > 1e-9)) { ex = Math.abs(d[1]) < 0.9 ? -d[2] : 0; ey = Math.abs(d[1]) < 0.9 ? 0 : d[2]; ez = Math.abs(d[1]) < 0.9 ? d[0] : -d[1]; el = Math.hypot(ex, ey, ez) || 1; }
  const cm = Math.cos(max), sm = Math.sin(max);
  unit3(d[0] * cm + (ex / el) * sm, d[1] * cm + (ey / el) * sm, d[2] * cm + (ez / el) * sm, d);
}

/* stream and flat: the wake's chain as the bends' targets, stiff to the knee as a jet's trail is, soft and lagging past it. */
export function swimTargets(arm, T, K) {
  const g = arm.goal, k = g.src.k, ak = arm.knobs, n3 = arm.n * 3, X = (g.X ??= new Float64Array(n3)), R = arm.frame.p;
  // A wake started anew (src.cut) takes its first pose at once.
  if (g.cut !== g.src.cut) { g.cut = g.src.cut; g.eased = false; }
  wakePoints(arm, g, X);
  // Eased toward the new pose as seen from the root, so she carries it at once and a sudden change of it arrives over poseTau.
  const Y = (g.Y ??= new Float64Array(n3)), f = g.eased ? 1 - Math.exp(-(arm._dt || 0) / Math.max(1e-3, k.poseTau ?? 0.12)) : 1;
  if (Number.isFinite(X[n3 - 1] + X[n3 - 2] + X[n3 - 3])) {
    const vary = g.eased ? swimVary(g.src) : 0;
    if (vary > 0) {
      // Each arm eases at a separate pace, and its far part slower, so a turn travels from the root out to the tip.
      const tau = Math.max(1e-3, k.poseTau ?? 0.12) * (1 + (k.varyLag ?? 0) * (swimTraits(arm.index, k.varySeed ?? 0).lag + 0.75) / 1.5 * vary), dt = arm._dt || 0, tl = (k.tipLag ?? 0) * vary, N = arm.n - 1;
      for (let p = 0; p <= N; p++) {
        const u = p / Math.max(1, N), fp = 1 - Math.exp(-dt / (tau * (1 + tl * u * u)));
        for (let i = p * 3; i < p * 3 + 3; i++) { Y[i] += (X[i] - R[i % 3] - Y[i]) * fp; X[i] = R[i % 3] + Y[i]; }
      }
    } else for (let i = 0; i < n3; i++) { Y[i] += (X[i] - R[i % 3] - Y[i]) * f; X[i] = R[i % 3] + Y[i]; }
    g.eased = true;
    arm.bendsFromPoints(X, T);
  }
  trailingStiffness(arm, K, ak.stiffBehind * (k.armStiff ?? 1), Math.max(0.05, Math.min(0.95, k.knee)), ak.stiffBehind * tipShare(arm, g, k));
  const S0 = g.src.S || 0;
  if (k.swimEase > 0 && S0 < k.swimEase && (g.src.tuck ??= tuckGate(g.src.wake, k)) > 0) {
    // Tucked as she leaves, opening into the pose over swimEase of path: spread before her wake exists, the arms meet the rock she sits in.
    const Tt = (g.Tt ??= new Float64Array(T.length)), u = S0 / k.swimEase, w = 1 - (1 - u * u * (3 - 2 * u)) * g.src.tuck, kt = ak.stiffIdle * 2;
    Tt.fill(0);
    for (let j = 0; j < arm.n - 1; j++) {
      arm._curl(j, Tt, 2);
      T[j * 2] = Tt[j * 2] + (T[j * 2] - Tt[j * 2]) * w; T[j * 2 + 1] = Tt[j * 2 + 1] + (T[j * 2 + 1] - Tt[j * 2 + 1]) * w;
      K[j] = kt + (K[j] - kt) * w;
    }
  }
  return 0;
}

/* How tucked a swim's arms leave, 0–1, read once per wake into src.tuck, which its owner clears: by how far the wake straight behind her runs into rock. */
function tuckGate(W, k) {
  const m = (W.roomAt(0.2) + W.roomAt(0.3)) / 2, u = clamp01(-m / Math.max(1e-3, k.swimEaseRoom ?? 0.03));
  return u * u * (3 - 2 * u);
}

/* The share of stiffBehind past the knee: armTip, firmed toward pumpTip while this arm's swing shrinks (its stroke closing). */
function tipShare(arm, g, k) {
  const tip = k.armTip ?? 0.1, s = g.src, phi = s.flares?.[arm.index] ?? s.flare ?? 0;
  if (!(k.pumpTip > tip) || !k.armPump || !phi) { g.pf = phi; g.cw = 0; return tip; }
  const want = phi < g.pf ? 1 : 0, dt = arm._dt || 0;
  g.pf = phi;
  // Eased over a muscle's twitch, so a joint's stiffness never steps from one tick to the next.
  g.cw = (g.cw ?? 0) + (want - (g.cw ?? 0)) * (dt > 0 ? 1 - Math.exp(-dt / 0.05) : 0);
  return tip + (k.pumpTip - tip) * g.cw * Math.min(1, Math.max(0, k.pumpAmp ?? 1));
}

/* The recoil: the arm holds the pose it has, and the joints at and behind a noxious touch bend so the touched segment
   leaves along the touch's outward normal (from the thing into the arm). */

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const share = (v, d) => (Number.isFinite(v) && v >= 0 ? v : d);

function midDot(P, s, nx, ny, nz) {
  const o = s * 3;
  return ((P[o] + P[o + 3]) * nx + (P[o + 1] + P[o + 4]) * ny + (P[o + 2] + P[o + 5]) * nz) / 2;
}

/* A recoil goal off touch { seg, severity in (0, 1], normal, point? }, shaped by REFLEX_KNOBS unless opts overrides
   them (opts.duration, else the recoil law); null on junk. A zero normal falls back to off the solved sucker side. */
export function makeRecoil(arm, touch, opts = {}) {
  const S = arm.n - 1, n = arm.n, seg = touch?.seg, sv = touch?.severity;
  if (!Number.isInteger(seg) || seg < 0 || seg >= S || !(sv > 0) || !Number.isFinite(sv)) return null;
  const k = { ...REFLEX_KNOBS, ...opts }, s = Math.min(1, sv), X = arm.X, N = touch.normal;
  let nl = finite3(N) ? Math.hypot(N[0], N[1], N[2]) : 0, nx, ny, nz;
  if (nl > 1e-9) { nx = N[0] / nl; ny = N[1] / nl; nz = N[2] / nl; }
  else {
    nx = -arm.SK[seg * 3]; ny = -arm.SK[seg * 3 + 1]; nz = -arm.SK[seg * 3 + 2]; nl = Math.hypot(nx, ny, nz);
    if (!(nl > 1e-9)) return null;
    nx /= nl; ny /= nl; nz /= nl;
  }
  // The pose it holds is the chain as it lies, as still() takes it.
  const from = new Float64Array(S * 2);
  if (arm.started && Number.isFinite(X[n * 3 - 1])) { arm.bendsFromPoints(X, from); arm._clampBends(from, null); } else from.set(arm.out);
  if (!from.every(Number.isFinite)) return null;
  // Each joint's bends live in a frame carried down the bent, twisted chain, so the way to bend is read off the pose
  // itself: the gradient of the segment's height along n, its length over the lever being how much a bend there helps.
  const B = Float64Array.from(from), P = new Float64Array(n * 3), delta = new Float64Array(S * 2), lim = arm.lim;
  const lo = Math.max(0, seg - Math.max(1, Math.round(k.smear) || 1) + 1), amp = k.bend * (1 + k.gain * s), eps = 1e-6;
  arm.poseFromBends(B, P, null);
  const mx = (P[seg * 3] + P[seg * 3 + 3]) / 2, my = (P[seg * 3 + 1] + P[seg * 3 + 4]) / 2, mz = (P[seg * 3 + 2] + P[seg * 3 + 5]) / 2;
  for (let j = lo; j <= seg; j++) {
    const lever = Math.hypot(mx - P[j * 3], my - P[j * 3 + 1], mz - P[j * 3 + 2]), gr = [0, 0];
    if (!(lever > 1e-9)) continue;
    for (let c = 0; c < 2; c++) {
      const a = j * 2 + c, b0 = B[a];
      B[a] = b0 + eps; arm.poseFromBends(B, P, null); const up = midDot(P, seg, nx, ny, nz);
      B[a] = b0 - eps; arm.poseFromBends(B, P, null); gr[c] = (up - midDot(P, seg, nx, ny, nz)) / (2 * eps);
      B[a] = b0;
    }
    const du = amp * gr[0] / lever, dv = amp * gr[1] / lever;
    // Kept inside the joint's limit along its own direction: |from + t·delta| = lim for the largest t up to 1.
    const fu = from[j * 2], fv = from[j * 2 + 1], dd = du * du + dv * dv, fd = fu * du + fv * dv, L2 = lim[j] * lim[j];
    if (!(dd > 1e-24) || !Number.isFinite(dd)) continue;
    const tt = Math.max(0, Math.min(1, (-fd + Math.sqrt(Math.max(0, fd * fd - dd * (fu * fu + fv * fv - L2)))) / dd));
    delta[j * 2] = du * tt; delta[j * 2 + 1] = dv * tt;
  }
  // Springs' targets have what contact left in the bends added back each tick, so the held pose is taken without it.
  const base = new Float64Array(S * 2);
  for (let a = 0; a < S * 2; a++) base[a] = from[a] - arm.rest[a];
  const dur = Number.isFinite(opts.duration) && opts.duration > 0 ? opts.duration : recoilTime(s, k);
  const shorten = Math.min(0.5, k.shorten * (1 + k.gain * s));
  return {
    kind: 'recoil', t: 0, seg, lo, severity: s, normal: [nx, ny, nz], point: finite3(touch.point) ? [touch.point[0], touch.point[1], touch.point[2]] : null,
    entry: touch.entry ?? null, duration: dur > 0 ? dur : REFLEX_KNOBS.recoilBase, hold: k.hold >= 0 ? k.hold : REFLEX_KNOBS.hold,
    from, base, delta, lam: Float64Array.from(arm.lam), twist: Float64Array.from(arm.twist),
    stiff: share(k.stiff, REFLEX_KNOBS.stiff), baseStiff: share(k.baseStiff, REFLEX_KNOBS.baseStiff),
    shorten: shorten >= 0 ? shorten : 0, rate: share(k.shortenRate, REFLEX_KNOBS.shortenRate), muscle: k.muscle === 'map' ? 'map' : 'pass',
    pulseIn: Math.max(1e-3, Math.min(1, share(k.shortenIn, REFLEX_KNOBS.shortenIn))), pulseOut: Math.min(0.999, share(k.shortenOut, REFLEX_KNOBS.shortenOut)),
  };
}

/* The held pose plus the flinch, stiff where it bends and before it holding, the part past the touch soft and trailing
   in the water; the flinching part shortens early on and lengthens back, and the twist holds. */
export function recoilTargets(arm, T, K) {
  const g = arm.goal, k = arm.knobs, S = arm.n - 1, G = arm.lamGoal, D = arm.dragGoal, A = g.base, F = g.delta;
  const u = g.duration > 0 ? g.t / g.duration : 1, sh = g.shorten * smooth(0, g.pulseIn, u) * (1 - smooth(g.pulseOut, 1, u));
  for (let j = 0; j < S; j++) {
    const at = j >= g.lo && j <= g.seg;
    T[j * 2] = A[j * 2] + F[j * 2]; T[j * 2 + 1] = A[j * 2 + 1] + F[j * 2 + 1];
    K[j] = at ? k.stiffBehind * g.stiff : j < g.lo ? k.stiffBehind * g.baseStiff : k.stiffDrag;
    D[j] = j > g.seg ? 1 : 0;
    G[j] = at ? Math.max(k.stretchMin, g.lam[j] * (1 - sh)) : g.lam[j];
  }
  arm.twistAim.set(g.twist);
  if (g.t >= g.duration + g.hold) arm._letGo(false);
  return 0;
}
