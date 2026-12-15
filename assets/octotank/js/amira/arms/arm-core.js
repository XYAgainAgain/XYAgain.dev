
import { plantTargets, makePlant, trailTargets, spreadTargets, tuckTargets, makeRecoil, recoilTargets } from './arm-plant-core.js';
import { swimTargets } from './arm-plant-core.js';
import { wrapTargets } from './arm-wrap-core.js';
import { gestureTargets } from './arm-gesture-core.js';
import { MuscleArm, GROUPS } from './muscle-core.js';
import { reachTime, restArm, bendFrame, chainBends, normalize3, fabrik, len3, finite3, len2, roll } from './arm-chain-core.js';
import { focusChain, penAt, projectPoint, travelPoint } from './arm-project-core.js';
import { _push, _curl, _pickAwake, calmReset, _calmStep, _idleTargets } from './arm-idle-core.js';
import { _aim, _solveContact, _reachTargets, _aimSuckers, fetchJoints, _fetchTargets } from './arm-reach-core.js';
import { _swing, _seat, _sweep, _turn, _unfold, finishPass, _feedback } from './arm-finish-core.js';

export { minJerk, lateProfile, lateSpeed, latePeak, reachTime, restArm, armVolume, chainBends, fabrik } from './arm-chain-core.js';
export { makeSdfWorld } from './arm-world-core.js';
export { bodyRadius, BodyEllipsoid, ShellBody, SpatialHash } from './arm-body-core.js';
export { segSegClosest, makeArmContact, separateArms, facing } from './arm-contact-core.js';
export { focusChain, projectPoint, travelPoint } from './arm-project-core.js';

export const ARM_KNOBS = {
  points: 24,
  length: 0.65,          // m (non-front arms)
  frontArms: [0, 7],
  frontScale: 0.92,
  tipLenRatio: 0.45,     // last/first rest length
  rootRadius: 0.014,     // m; 4 mm clear of neighbor roots
  tipRadius: 0.003,
  taperPow: 2,
  bendBase: 0.32,        // rad/joint
  bendTip: 1.1,
  bendPow: 1.5,
  rootBendMax: 1.3,      // rad
  stretchMax: 1.8,       // base max; tapers linearly to 1 at tip
  stretchMin: 0.8,
  stretchTau: 0.12,      // s
  recoverRate: 0.5,      // 1/s
  shortenSpeed: 0.0171,  // m/s across the whole arm below rest length
  twistMax: 0.2,         // rad/segment
  twistAmp: 0.05,
  aimTwistMax: 0.35,     // rad/segment
  aimTau: 0.25,          // s
  aimFrom: 0.05,         // 0–1 arm fraction
  stiffTwist: 30,
  stiffIdle: 40,         // 1/s²
  stiffAhead: 90,
  stiffBehind: 900,
  stiffDrag: 25,
  stiffFetch: 500,
  stiffSlack: 4,
  stiffenTime: 0.35,     // s
  damping: 0.95,         // 0–1 critical damping ratio
  curlBase: 0.03,        // rad/joint
  curlTip: 0.5,          // rad/joint added by tip
  curlPow: 2.2,
  awakeBase: 0.02,       // rad/joint
  awakeTip: 0.3,
  oralShare: 0.12,       // 0–1
  restTau: 1.5,          // s
  restNoise: 0.35,       // 0–1 multiplier at rest
  restAim: 0.3,
  noiseAmp: 0.07,
  noiseHz: 0.11,
  noiseHz2: 0.27,
  noiseWave: 4.5,        // rad
  idleAim: 0.55,         // 0–1
  wanderMin: 3,          // s
  wanderMax: 7,
  wanderCone: 1.0,       // rad
  wanderReach: 0.6,      // 0–1
  wanderSnap: 0.18,      // m
  wanderGap: 0.015,
  wanderTau: 1.6,        // s
  calmIn: 4,             // s
  calmRate: 0.25,
  calmFollow: 3,         // × wanderTau
  calmNoise: 0.35,
  aimShare: 0.7,         // 0–1 of joint limit
  reachSpeed: 0.35,      // m/s
  bendSpeedMax: 0.5,     // m/s
  reachMinDuration: 0.5,
  reachRise: 3,
  reachRiseJitter: 0.8,
  reachStretch: 1.3,
  stretchFall: 0.5,
  contactMin: 0.33,      // 0–1 arm fraction
  contactMax: 0.67,
  reachAmplitude: 0.36,  // rad/joint
  reachWidth: 0.09,      // 0–1 arm fraction
  gripFrom: 0.7,         // 0–1 reach progress
  holdTime: 1.6,
  dragTau: 0.18,         // s
  dragFree: 0.05,        // threshold below which catchUp applies
  weightRise: 0.2,       // s
  release: 0.9,          // s
  fabrikIters: 3,
  fetchGrasp: 0.5,       // 0–1 arm fraction
  fetchDuration: 1.2,
  fetchBase: 0.2,        // rad
  fetchDistalFrom: 0.55, // 0–1 fetch progress
  fetchSmear: 3,         // joints per side
  fetchLimitSlack: 1.15,
  fetchHold: 2.5,
  collideIters: 2,
  finishIters: 3,
  bodySkip: 3,           // root points ramping body radius
  bodyScale: 0.92,
  pin: 2,                // pinned root points
  selfSkip: 3,           // min segment gap for self-contact
  contactMargin: 0.012,  // m
  focusPad: 0.15,        // m
  foldSlack: 0.03,       // fraction a segment is squeezed short before it may fold past the bend limit
  foldJam: 0.85,         // length fraction under which it folds the way the surfaces push
  contactFeedback: 1,    // 0–1
  feedbackRest: 1,       // 0–1 suppressed at rest
  wrapFeedback: false,
  contactRelax: 1,       // s
  sweepStep: 0.5,        // radii between contact checks along a move
  sweepMax: 16,          // max checks/leg
  sweepLegs: 3,          // max stop+slide legs
  sweepUnfold: 0.75,     // length fraction under which the swept solve unfolds a segment
  jumpReset: 0.05,       // m
  stillTol: 2e-5,        // m
  headOn: 0.9,           // min -cos(angle)
  unfoldRate: 1.5,       // rad/s
  catchUp: 0.3,          // rad/s
  muscle: 0,             // 0 authored, 1 muscle map
  reachAct: 0.526,       // 0–1; gives reachAmplitude's bend at mid-arm
  braceMax: 0.4,         // 0–1
  curlAct: 0.62,         // 0–1
  curlActPow: 2.5,
  crowd: 0,              // 0 off, 1 arm-crowd.js
  crowdRange: 0.05,      // m
  crowdSamples: 6,
  crowdFrom: 0.3,
  crowdTau: 1,           // s
  crowdWander: 2,
  crowdAim: 0.6,
  crowdReach: 0.05,      // rad/joint
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function orKnob(v, fallback) { return Number.isFinite(v) ? v : fallback; }

export class Arm {
  constructor(index, knobs, seed = 1) {
    const k = this.knobs = knobs;
    this.index = index;
    const n = this.n = k.points, S = n - 1;
    this.len0 = new Float64Array(S);
    this.rad0 = new Float64Array(n);
    this.arc0 = new Float64Array(n);
    this.len = new Float64Array(S);
    this.rad = new Float64Array(n);         // live radii (volume-conserving)
    this.contactRad0 = null;                // overrides rad0 for contact when set
    this.lam = new Float64Array(S).fill(1);
    this.lamGoal = new Float64Array(S).fill(1);
    this.relaxGoal = new Float64Array(S);   // external stretch offset (owned by Arms)
    this.relaxOn = false;
    this.lamMax = new Float64Array(S);
    this.twist = new Float64Array(S);       // rad
    this.twistV = new Float64Array(S);
    this.twistIdle = new Float64Array(S);
    this.twistAim = new Float64Array(S);
    this.limBase = new Float64Array(n);     // rad per point; [0] is the root turn
    this.limRaise = new Float64Array(n);
    this.lim = new Float64Array(n);
    this.limCos = new Float64Array(n);
    this.limSin = new Float64Array(n);
    this.bend = new Float64Array(S * 2);
    this.vel = new Float64Array(S * 2);
    this.idleT = new Float64Array(S * 2);
    this.goalT = new Float64Array(S * 2);
    this.tgt = new Float64Array(S * 2);
    this.rest = new Float64Array(S * 2);    // contact-induced bend offset
    this.stiffGoal = new Float64Array(S);
    this.dragGoal = new Float64Array(S);    // 0–1 per segment
    this.drag = new Float64Array(S);
    this.actBump = new Float64Array(S);
    this.actIdle = new Float64Array(S);
    this.act = null;                        // muscle-core.js state
    this.mus = null;
    this.gripB = new Float64Array(S * 2);
    this.out = new Float64Array(S * 2);
    this.D = new Float64Array(S * 3);
    this.Dp = new Float64Array(S * 3);
    this.Q = new Float64Array(n * 3);       // last clear chain
    this.SKp = new Float64Array(S * 3);
    this.SK = new Float64Array(S * 3);      // solved sucker-side unit vectors
    this.X = new Float64Array(n * 3);       // solved positions
    this.P = new Float64Array(n * 3);       // previous solved positions
    this.G = new Float64Array(n * 3);       // scratch
    this.frame = { p: [0, 0, 0], d: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], cu: 0, cv: 1 };
    this.rng = mulberry32((seed * 2654435761) ^ ((index + 1) * 0x9E3779B9));
    this.phase = Float64Array.from({ length: 6 }, () => this.rng() * Math.PI * 2);
    this.time = 0;
    this.goal = null;
    this.w = 0;               // 0–1 goal blend weight
    this.gw = 0;              // 0–1 FABRIK grip weight
    this.gripAt = n - 1;
    this.reachB = 0;          // 0–1 by rest arc
    this.contact = 0.5;       // 0–1 rest length
    this.resting = false;
    this.restCurl = 0;        // 0–1 min curl floor (loco-perch.js)
    this.restAsks = null;     // Set<string> of controller rest requests
    this.restW = 0;
    this.restTo = NaN;        // 0–1 override (loco-rest.js); NaN uses resting/restAsks
    this.calm = 0;            // 0–1 target (loco-living.js)
    this.calmW = 0;
    this.awake = [0, 0];
    this.awakePick = [1, 0];
    this.wander = [0, 0, 0];
    this.wanderPick = [0, 0, 0];
    this.wanderAt = 0;
    // arm-crowd.js: |push| ≤ 1; reach=false on driving rods.
    this.crowd = { push: [0, 0, 0], lean: [0, 0, 0], reach: true };
    // Locomotion idle modulation: wander rate 0–1, avoid vector |v| ≤ 1 or null.
    this.initiative = 1;
    this.avoid = null;
    this.started = false;
    this._dt = 0;
    this._t = [0, 0, 0]; this._n = [0, 0, 0];
    this._f = { d: [0, 0, 0], u: [0, 0, 0], v: [0, 0, 0] };
    this._a = [0, 0, 0]; this._b = [0, 0, 0]; this._c = [0, 0, 0];
    this._syncRest(true);
    this._syncLimits();
    this._syncLive();
  }

  get length() { return this._length; }

  _syncRest(force = false) {
    const k = this.knobs, front = Array.isArray(k.frontArms) && k.frontArms.includes(this.index);
    const L = k.length * (front ? k.frontScale : 1);
    if (!force && L === this._length && k.tipLenRatio === this._sr && k.rootRadius === this._srr && k.tipRadius === this._str && k.taperPow === this._stp) return false;
    this._length = L; this._sr = k.tipLenRatio; this._srr = k.rootRadius; this._str = k.tipRadius; this._stp = k.taperPow;
    restArm(this.n, L, k.tipLenRatio, k.rootRadius, k.tipRadius, k.taperPow, this.len0, this.rad0, this.arc0);
    this.restGen = (this.restGen ?? 0) + 1;
    return true;
  }

  _syncLimits() {
    const k = this.knobs, n = this.n, S = n - 1, B = this.limBase, R = this.limRaise, w = this.w;
    const raised = this._raised || (this.goal?.kind === 'fetch');
    if (!raised && k.bendBase === this._lb && k.bendTip === this._lt && k.bendPow === this._lp && k.rootBendMax === this._lr) return;
    this._lb = k.bendBase; this._lt = k.bendTip; this._lp = k.bendPow; this._lr = k.rootBendMax;
    B[0] = k.rootBendMax;
    for (let j = 1; j < n; j++) B[j] = k.bendBase + (k.bendTip - k.bendBase) * Math.pow(Math.min(1, j / Math.max(1, S - 1)), k.bendPow);
    // Scale raised fetch limits by w to avoid snap on release.
    let any = false;
    for (let j = 0; j < n; j++) {
      const l = Math.min(Math.PI, Math.max(B[j], R[j] * w));
      if (R[j] * w > B[j]) any = true;
      this.lim[j] = l; this.limCos[j] = Math.cos(l); this.limSin[j] = Math.sin(l);
    }
    this._raised = any;
    if (!any && this.goal?.kind !== 'fetch') R.fill(0);
  }

  _syncLive() {
    const S = this.n - 1, k = this.knobs;
    for (let j = 0; j < S; j++) {
      this.len[j] = this.len0[j] * this.lam[j];
      this.lamMax[j] = 1 + (k.stretchMax - 1) * Math.max(0, 1 - (this.arc0[j] + this.len0[j] / 2) / this._length);
    }
    const r0 = this.contactRad0 ?? this.rad0;
    for (let i = 0; i < this.n; i++) {
      const a = i > 0 ? this.lam[i - 1] : this.lam[0], b = i < S ? this.lam[i] : this.lam[S - 1];
      this.rad[i] = r0[i] / Math.sqrt(Math.max(0.1, (a + b) / 2));
    }
  }

  bendLimit(j) { return this.lim[j]; }

  /* World vectors (n and t unit): p root, n outward, t ring tangent, o sucker side. */
  setFrame(p, n, t, o) {
    const F = this.frame;
    // Hold last pose on non-finite input.
    this.valid = finite3(p) && finite3(n) && finite3(t) && finite3(o);
    if (!this.valid) return;
    F.p[0] = p[0]; F.p[1] = p[1]; F.p[2] = p[2];
    F.d[0] = n[0]; F.d[1] = n[1]; F.d[2] = n[2];
    normalize3(F.d);
    const dt = t[0] * F.d[0] + t[1] * F.d[1] + t[2] * F.d[2];
    F.u[0] = t[0] - dt * F.d[0]; F.u[1] = t[1] - dt * F.d[1]; F.u[2] = t[2] - dt * F.d[2];
    if (len3(F.u[0], F.u[1], F.u[2]) < 1e-6) {
      const ax = Math.abs(F.d[1]) < 0.9 ? 0 : 1, ay = 1 - ax;
      const c = ax * F.d[0] + ay * F.d[1];
      F.u[0] = ax - c * F.d[0]; F.u[1] = ay - c * F.d[1]; F.u[2] = -c * F.d[2];
    }
    normalize3(F.u, 1, 0, 0);
    F.v[0] = F.d[1] * F.u[2] - F.d[2] * F.u[1];
    F.v[1] = F.d[2] * F.u[0] - F.d[0] * F.u[2];
    F.v[2] = F.d[0] * F.u[1] - F.d[1] * F.u[0];
    let cu = o[0] * F.u[0] + o[1] * F.u[1] + o[2] * F.u[2], cv = o[0] * F.v[0] + o[1] * F.v[1] + o[2] * F.v[2];
    const cl = len2(cu, cv);
    if (cl < 1e-6) { cu = 0; cv = 1; } else { cu /= cl; cv /= cl; }
    F.cu = cu; F.cv = cv;
  }

  idle(stay = true) {
    if (this.goal && this.goal.kind !== 'lead') this._letGo(stay);
  }

  /* Drops goal; `stay` anchors wander near current tip so exploration continues there. */
  _letGo(stay) {
    this._lastKind = this.goal?.kind;
    this.goal = null;
    const k = this.knobs, X = this.X, i = Math.min(this.n - 1, Math.round(k.wanderReach * (this.n - 1)));
    if (stay && Number.isFinite(X[i * 3] + X[i * 3 + 1] + X[i * 3 + 2])) {
      for (let a = 0; a < 3; a++) this.wander[a] = this.wanderPick[a] = X[i * 3 + a];
      this.wanderAt = this.time + k.wanderMin;
    } else this.wanderAt = this.time;
  }

  /* `speed` is peak bend speed in m/s, `contactArc` is a rest-length fraction, and `face` is a world point the suckers aim toward. */
  reach(target, { duration, amplitude, hold, speed, tip = false, face = null, contactArc = null } = {}) {
    if (!finite3(target)) return false;
    const k = this.knobs, F = this.frame;
    // Guard springs against NaN options.
    const rise = Math.max(0.5, k.reachRise + (this.rng() * 2 - 1) * k.reachRiseJitter);
    const v = Math.min(k.bendSpeedMax, Math.max(0.01, orKnob(speed, k.reachSpeed)));
    const D = len3(target[0] - F.p[0], target[1] - F.p[1], target[2] - F.p[2]);
    const T = Math.max(reachTime(D, v, rise, k.reachMinDuration), orKnob(duration, 0));
    this.goal = {
      kind: 'reach', target: [target[0], target[1], target[2]], t: 0, ht: 0, duration: T, rise, tip: !!tip,
      amplitude: orKnob(amplitude, k.reachAmplitude), hold: orKnob(hold, k.holdTime), cArc: 0, e: 0,
      face: finite3(face) ? [face[0], face[1], face[2]] : null,
      cFix: Number.isFinite(contactArc) ? Math.max(0.05, Math.min(1, contactArc)) * this._length : null,
    };
    this.reachB = 0;
    return true;
  }

  plant(p, n, seg) {
    const g = makePlant(this, p, n, seg);
    if (!g) return false;
    this.goal = g;
    this.reachB = 0;
    return true;
  }

  /* Flinch off { seg, severity, normal }; resets springs to current bends to avoid pop. */
  recoil(touch, opts) {
    const g = makeRecoil(this, touch, opts);
    if (!g) return false;
    this.goal = g;
    this.bend.set(g.from); this.vel.fill(0); this.twistV.fill(0);
    this.w = 1; this.gw = 0;
    // Persists past goal end for release fade.
    this._recoilMap = g.muscle === 'map';
    return g;
  }

  /* Fetch `grasp` (0–1 arm length, default last reach contact) to `mouth`. */
  fetch(mouth, { hold, grasp, duration } = {}) {
    if (!finite3(mouth)) return false;
    const k = this.knobs;
    const g = Math.max(0.15, Math.min(1, orKnob(grasp, this.goal?.kind === 'hold' ? this.contact : k.fetchGrasp)));
    this.goal = {
      kind: 'fetch', target: [mouth[0], mouth[1], mouth[2]], t: 0, grasp: g, duration: Math.max(0.2, orKnob(duration, k.fetchDuration)),
      hold: orKnob(hold, k.fetchHold), d0: null, lam0: Float64Array.from(this.lam), J: new Float64Array(9),
    };
    return true;
  }

  setLead(p) {
    if (p && finite3(p)) {
      if (this.goal?.kind !== 'lead') this.goal = { kind: 'lead', target: [0, 0, 0], t: 0 };
      this.goal.target[0] = p[0]; this.goal.target[1] = p[1]; this.goal.target[2] = p[2];
    } else if (this.goal?.kind === 'lead') this._letGo(true);
  }

  /* Lock current solved chain as target at idle stiffness; freezes contact offsets. */
  still() {
    const S = this.n - 1, B = this.bend, Rb = this.rest, bend = new Float64Array(S * 2);
    // Sample solved X, not posed out, so grip/drag lag stops.
    if (this.started && Number.isFinite(this.X[this.n * 3 - 1])) { this.bendsFromPoints(this.X, B); this._clampBends(B, null); } else B.set(this.out);
    for (let a = 0; a < S * 2; a++) bend[a] = B[a] - Rb[a];
    this.goal = { kind: 'still', t: 0, bend, lam: Float64Array.from(this.lam), twist: Float64Array.from(this.twist) };
    this.vel.fill(0); this.twistV.fill(0);
    this.w = 1; this.gw = 0;
    return true;
  }

  get busy() { return !!this.goal; }

  /* True when an active goal overrides idle (gestures ride on top of idle). */
  get _program() { return !!this.goal && this.goal.kind !== 'gesture'; }

  moveOn() {
    if (this.goal && this.goal.kind !== 'lead') this._letGo(false);
    else this.wanderAt = this.time;
  }

  _aim(wx, wy, wz, weight, out) { return _aim.call(this, wx, wy, wz, weight, out); }

  _push(j, out, du, dv, c) { return _push.call(this, j, out, du, dv, c); }

  _curl(j, out, scale) { return _curl.call(this, j, out, scale); }

  _pickAwake() { return _pickAwake.call(this); }

  calmReset() { return calmReset.call(this); }

  _calmStep(dt) { return _calmStep.call(this, dt); }

  _idleTargets(dt, world) { return _idleTargets.call(this, dt, world); }

  /* Writes goalT, stiffGoal, lamGoal, and dragGoal; returns desired grip weight. */
  _goalTargets(dt) {
    const k = this.knobs, S = this.n - 1, g = this.goal, T = this.goalT, K = this.stiffGoal;
    g.t += dt;
    T.fill(0); this.lamGoal.fill(1); this.dragGoal.fill(0); this.actBump.fill(0);
    if (g.kind === 'lead') {
      const dir = this._t, F = this.frame;
      dir[0] = g.target[0] - F.p[0]; dir[1] = g.target[1] - F.p[1]; dir[2] = g.target[2] - F.p[2];
      K.fill(k.stiffBehind * 0.3);
      if (len3(dir[0], dir[1], dir[2]) > 1e-6) { normalize3(dir); this._aim(dir[0], dir[1], dir[2], 1, T); }
      return 0;
    }
    if (g.kind === 'still') {
      T.set(g.bend); this.lamGoal.set(g.lam); this.twistAim.set(g.twist);
      K.fill(k.stiffIdle);
      return 0;
    }
    if (g.kind === 'fetch') return this._fetchTargets(T, K);
    if (g.kind === 'plant') return plantTargets(this, T, K, dt);
    if (g.kind === 'recoil') return recoilTargets(this, T, K);
    if (g.kind === 'trail' || g.kind === 'spread' || g.kind === 'tuck') return (g.kind === 'trail' ? trailTargets : g.kind === 'spread' ? spreadTargets : tuckTargets)(this, T, K);
    if (g.kind === 'stream' || g.kind === 'flat') return swimTargets(this, T, K);
    if (g.kind === 'wrap') return wrapTargets(this, T, K, dt);
    if (g.kind === 'gesture') return gestureTargets(this, T, K, dt);
    return this._reachTargets(T, K, dt);
  }

  _solveContact(g, D) { return _solveContact.call(this, g, D); }

  _reachTargets(T, K, dt) { return _reachTargets.call(this, T, K, dt); }

  _aimSuckers(f, ci, dt) { return _aimSuckers.call(this, f, ci, dt); }

  fetchJoints(grasp = this.goal?.grasp ?? this.knobs.fetchGrasp) { return fetchJoints.call(this, grasp); }

  _fetchTargets(T, K) { return _fetchTargets.call(this, T, K); }

  /* Bends for chain P (P[0] at root) under current twist; leaves joints >= count untouched. */
  bendsFromPoints(P, out, count = this.n - 1, L = null) { return chainBends(this.frame, this.twist, P, out, count, this._f.d, this._a, this._b, L); }

  poseFromBends(B, P, D) {
    const S = this.n - 1, F = this.frame, f = this._f, tw = this.twist, SK = this.SKp;
    const d = f.d, u = this._a, v = this._b;
    d[0] = F.d[0]; d[1] = F.d[1]; d[2] = F.d[2];
    u[0] = F.u[0]; u[1] = F.u[1]; u[2] = F.u[2];
    v[0] = F.v[0]; v[1] = F.v[1]; v[2] = F.v[2];
    P[0] = F.p[0]; P[1] = F.p[1]; P[2] = F.p[2];
    for (let j = 0; j < S; j++) {
      bendFrame(d, u, v, B[j * 2], B[j * 2 + 1]);
      if (D) {
        D[j * 3] = d[0]; D[j * 3 + 1] = d[1]; D[j * 3 + 2] = d[2];
        SK[j * 3] = F.cu * u[0] + F.cv * v[0]; SK[j * 3 + 1] = F.cu * u[1] + F.cv * v[1]; SK[j * 3 + 2] = F.cu * u[2] + F.cv * v[2];
      }
      P[j * 3 + 3] = P[j * 3] + d[0] * this.len[j];
      P[j * 3 + 4] = P[j * 3 + 1] + d[1] * this.len[j];
      P[j * 3 + 5] = P[j * 3 + 2] + d[2] * this.len[j];
      roll(u, v, tw[j]);
    }
  }

  /* Parallel-transports SKp onto solved segments; keeps prior SK beyond ~170° bend. */
  _solveSK() {
    const S = this.n - 1, X = this.X, D = this.D, Sp = this.SKp, SK = this.SK;
    for (let j = 0; j < S; j++) {
      const o = j * 3;
      let xx = X[o + 3] - X[o], xy = X[o + 4] - X[o + 1], xz = X[o + 5] - X[o + 2];
      const xl = len3(xx, xy, xz);
      if (!(xl > 1e-9)) continue;
      xx /= xl; xy /= xl; xz /= xl;
      const dx = D[o], dy = D[o + 1], dz = D[o + 2], c = dx * xx + dy * xy + dz * xz;
      let sx, sy, sz;
      if (c > -0.985) {
        const ax = dy * xz - dz * xy, ay = dz * xx - dx * xz, az = dx * xy - dy * xx;
        const vx = Sp[o], vy = Sp[o + 1], vz = Sp[o + 2], av = (ax * vx + ay * vy + az * vz) / (1 + c);
        sx = vx * c + (ay * vz - az * vy) + ax * av; sy = vy * c + (az * vx - ax * vz) + ay * av; sz = vz * c + (ax * vy - ay * vx) + az * av;
      } else { sx = SK[o]; sy = SK[o + 1]; sz = SK[o + 2]; }
      const k = sx * xx + sy * xy + sz * xz;
      sx -= k * xx; sy -= k * xy; sz -= k * xz;
      const sl = len3(sx, sy, sz);
      if (sl > 1e-9) { SK[o] = sx / sl; SK[o + 1] = sy / sl; SK[o + 2] = sz / sl; }
    }
  }

  suckerSide(j, out = [0, 0, 0]) {
    out[0] = this.SK[j * 3]; out[1] = this.SK[j * 3 + 1]; out[2] = this.SK[j * 3 + 2];
    return out;
  }

  _clampBends(B, V) {
    const S = this.n - 1, lim = this.lim;
    for (let j = 0; j < S; j++) {
      const m = len2(B[j * 2], B[j * 2 + 1]);
      if (m > lim[j]) {
        const f = lim[j] / m;
        B[j * 2] *= f; B[j * 2 + 1] *= f;
        if (V) { V[j * 2] *= f; V[j * 2 + 1] *= f; }
      }
    }
  }

  _muscleArm() {
    if (this._musArm && this._musGen === this.restGen) return this._musArm;
    const S = this.n - 1;
    this._musArm = new MuscleArm({ len: this.len0, rad: this.rad0 });
    this._musGen = this.restGen;
    this.act ??= new Float64Array(GROUPS * S);
    this.mus ??= { lam: new Float64Array(S), bend: new Float64Array(S * 2), twist: new Float64Array(S), bendStiff: new Float64Array(S).fill(1), axialStiff: new Float64Array(S).fill(1) };
    this._mw ??= { bend: new Float64Array(S * 2), lam: new Float64Array(S), twist: new Float64Array(S), brace: new Float64Array(S) };
    this._oral ??= [0, 1];
    return this._musArm;
  }

  /* Converts blended targets to muscle equilibrium; joint 0 stays authored. */
  _muscles() {
    const k = this.knobs, S = this.n - 1, w = this.w, m = this._muscleArm(), W = this._mw, A = this.act, M = this.mus;
    const iT = this.idleT, gT = this.goalT, G = this.lamGoal, Ta = this.twistAim, kb = Math.max(1e-6, k.stiffBehind - k.stiffIdle);
    for (let j = 0; j < S; j++) {
      W.bend[j * 2] = iT[j * 2] + (gT[j * 2] - iT[j * 2]) * w;
      W.bend[j * 2 + 1] = iT[j * 2 + 1] + (gT[j * 2 + 1] - iT[j * 2 + 1]) * w;
      W.lam[j] = Math.max(k.stretchMin, Math.min(this.lamMax[j], 1 + (G[j] - 1) * w));
      W.twist[j] = this.twistIdle[j] * (1 - w) + Ta[j] * w;
      W.brace[j] = k.braceMax * Math.max(0, Math.min(1, (this.stiffGoal[j] - k.stiffIdle) * w / kb));
    }
    this._oral[0] = this.frame.cu; this._oral[1] = this.frame.cv;
    m.allocate(W, this._oral, A);
    // Add reach/idle curl directly to sucker-side longitudinal group (L0).
    for (let j = 0; j < S; j++) A[S + j] = Math.min(1, A[S + j] + this.actBump[j] * w + this.actIdle[j] * (1 - w));
    m.equilibrium(A, this._oral, M);
    // Placed-geometry modes bypass muscle bend caps; muscle map only braces them.
    const kind = this.goal?.kind ?? (w > 1e-3 ? this._lastKind : null);
    if (kind === 'fetch' || kind === 'plant' || kind === 'wrap' || (kind === 'recoil' && !this._recoilMap)) M.bend.set(W.bend);
    // Preserve exact held pose without re-projecting through muscle map.
    else if (kind === 'still') { M.bend.set(W.bend); M.lam.set(W.lam); M.twist.set(W.twist); }
    else { M.bend[0] = W.bend[0]; M.bend[1] = W.bend[1]; }
  }

  _stepStretch(dt) {
    const k = this.knobs, S = this.n - 1, L = this.lam, G = this.lamGoal, w = this.w;
    const f = 1 - Math.exp(-dt / Math.max(1e-3, k.stretchTau));
    const shorten = k.shortenSpeed / Math.max(1e-3, this._length);
    const g = this.goal, plant = g?.kind === 'plant' ? g.lamTo : -1, M = k.muscle ? this.mus.lam : null;
    const rc = g?.kind === 'recoil' ? g : null, R = this.relaxOn ? this.relaxGoal : null;
    // Clear expired owner cap on plant stretch.
    if (plant >= 0 && g.lamCap && g.capLive && !g.capLive()) g.lamCap = null;
    const cap = plant >= 0 ? g.lamCap : null;
    for (let j = 0; j < S; j++) {
      // Apply planted segments outright so anchored suckers do not slide.
      if (j <= plant) { L[j] = Math.max(k.stretchMin, Math.min(this.lamMax[j], R ? G[j] + R[j] : G[j], cap && j < cap.length ? cap[j] : Infinity)); continue; }
      const own = M ? M[j] : 1 + (G[j] - 1) * w, want = Math.max(k.stretchMin, Math.min(this.lamMax[j], R ? own + R[j] : own));
      let d = (want - L[j]) * f;
      // Recoil shortens at its own rate, bypassing shortenSpeed.
      const r = L[j] > 1 ? k.recoverRate : shorten;
      if (d < 0) d = Math.max(d, -(rc && j >= rc.lo && j <= rc.seg ? Math.max(r, rc.rate) : r) * dt);
      L[j] = !this.started ? want : Math.max(k.stretchMin, Math.min(Math.max(this.lamMax[j], L[j]), L[j] + d));
    }
  }

  /* Fades twistAim unless facing, holding still, gesturing, or recoiling (bends depend on rolled frames). */
  _fadeAim(dt) {
    if (this.goal?.face || this.goal?.kind === 'still' || this.goal?.kind === 'recoil' || this.goal?.kind === 'gesture') return;
    const f = Math.exp(-dt / Math.max(1e-3, this.knobs.release)), Ta = this.twistAim;
    for (let j = 0; j < Ta.length; j++) Ta[j] *= f;
  }

  _stepTwist(dt) {
    const k = this.knobs, S = this.n - 1, tw = this.twist, V = this.twistV, w = this.w;
    const kk = k.stiffTwist, c = 2 * k.damping * Math.sqrt(kk);
    const Ta = this.twistAim, lim = Math.max(k.twistMax, k.aimTwistMax * w), M = k.muscle ? this.mus.twist : null;
    for (let j = 0; j < S; j++) {
      const want = M ? M[j] : this.twistIdle[j] * (1 - w) + Ta[j] * w;
      if (!this.started) { tw[j] = want; V[j] = 0; continue; }
      V[j] = (V[j] + dt * kk * (want - tw[j])) / (1 + dt * c + dt * dt * kk);
      tw[j] = Math.max(-lim, Math.min(lim, tw[j] + V[j] * dt));
    }
  }

  _focus(world, pad) { focusChain(this, world, pad); }

  /* Steps programs, springs, pose, and contact sweep; world and body are collide callbacks. */
  step(dt, world, body) {
    const k = this.knobs, S = this.n - 1;
    if (this.valid === false) return;
    if (!(dt >= 0) || !Number.isFinite(dt)) dt = 0;
    this._dt = dt;
    this.time += dt;
    this._syncRest();
    this._syncLimits();
    if (Number.isFinite(this.X[this.n * 3 - 1])) this.P.set(this.X);
    // Large root jump resets swept side memory.
    const Fp = this.frame.p;
    this._jumped = this.started && !(len3(Fp[0] - this.P[0], Fp[1] - this.P[1], Fp[2] - this.P[2]) <= k.jumpReset);
    const restRate = dt / Math.max(1e-3, k.restTau);
    const resting = this.resting || this.restAsks?.size > 0, to = this.restTo;
    if (to >= 0) this.restW = !this.started ? to : this.restW + Math.max(-restRate, Math.min(restRate, to - this.restW));
    else this.restW = !this.started ? (resting ? 1 : 0) : Math.max(0, Math.min(1, this.restW + (resting ? restRate : -restRate)));
    if (this.calm > 0 || this.calmW > 0) this._calmStep(dt);
    this._idleTargets(dt, world);
    let gripWant = 0;
    if (this.goal) gripWant = this._goalTargets(dt);
    else { this.lamGoal.fill(1); this.dragGoal.fill(0); }
    const wantW = this.goal ? (this.goal.kind === 'gesture' ? this.goal.w : 1) : 0;
    const rate = wantW > this.w ? dt / Math.max(1e-3, k.weightRise) : dt / Math.max(1e-3, k.release);
    this.w += Math.max(-rate, Math.min(rate, wantW - this.w));
    const gRate = gripWant > this.gw ? dt / Math.max(1e-3, k.weightRise) : dt / Math.max(1e-3, k.release);
    this.gw += Math.max(-gRate, Math.min(gRate, gripWant - this.gw));
    for (let j = 0; j < S; j++) this.drag[j] = this.goal ? this.dragGoal[j] * this.w : this.drag[j] * Math.max(0, 1 - rate);
    this._fadeAim(dt);
    if (k.muscle) this._muscles();
    this._stepStretch(dt);
    this._stepTwist(dt);
    this._syncLive();
    const w = this.w, T = this.tgt, B = this.bend, V = this.vel, MB = k.muscle ? this.mus.bend : null;
    // Freeze contact offsets on still and recoil; fade them out during fetch.
    const Rb = this.rest, relax = this.goal?.kind === 'still' || this.goal?.kind === 'recoil' ? 1 : Math.exp(-dt / Math.max(1e-3, k.contactRelax)), rw = this.goal?.kind === 'fetch' ? 1 - w : 1;
    for (let j = 0; j < S; j++) {
      Rb[j * 2] *= relax; Rb[j * 2 + 1] *= relax;
      T[j * 2] = (MB ? MB[j * 2] : this.idleT[j * 2] + (this.goalT[j * 2] - this.idleT[j * 2]) * w) + Rb[j * 2] * rw;
      T[j * 2 + 1] = (MB ? MB[j * 2 + 1] : this.idleT[j * 2 + 1] + (this.goalT[j * 2 + 1] - this.idleT[j * 2 + 1]) * w) + Rb[j * 2 + 1] * rw;
    }
    if (!this.started) {
      B.set(T); V.fill(0);
    } else if (dt > 0) {
      for (let j = 0; j < S; j++) {
        const kk = k.stiffIdle + (this.stiffGoal[j] - k.stiffIdle) * w;
        const c = 2 * k.damping * Math.sqrt(kk);
        for (let a = j * 2; a < j * 2 + 2; a++) {
          V[a] = (V[a] + dt * kk * (T[a] - B[a])) / (1 + dt * c + dt * dt * kk);
          B[a] += V[a] * dt;
        }
      }
    }
    this._clampBends(B, V);
    const O = this.out;
    O.set(B);
    const gripping = this.goal && (this.goal.kind === 'reach' || this.goal.kind === 'hold' || this.goal.kind === 'plant');
    if (this.gw > 1e-4 && this.started && (gripping || this._lastGrip)) {
      if (gripping) {
        const G = this.G, tg = this.goal.aim ?? this.goal.target, gi = this.gripAt;
        if (Number.isFinite(this.X[this.n * 3 - 1])) G.set(this.X); else this.poseFromBends(O, G, null);
        G[0] = this.frame.p[0]; G[1] = this.frame.p[1]; G[2] = this.frame.p[2];
        const cone = this._cone ??= { cos: this.limCos, sin: this.limSin, rootLim: 0, root: this.frame.d };
        cone.rootLim = k.rootBendMax;
        fabrik(G, this.len, gi + 1, tg[0], tg[1], tg[2], k.fabrikIters, cone);
        const L = this._lastGrip ??= new Float64Array(S * 2);
        L.set(O);
        this.bendsFromPoints(G, L, gi);
      }
      const src = this._lastGrip, gw = this.gw;
      for (let a = 0; a < S * 2; a++) O[a] += (src[a] - O[a]) * gw;
      this._clampBends(O, null);
    }
    this.poseFromBends(O, this.G, this.D);
    if (this.started) this._focus(world, k.focusPad); else world?.unfocus?.();
    this._hit = this.n;
    (this._was ??= new Uint8Array(this.n)).set(this._touched ??= new Uint8Array(this.n));
    this._folded ??= new Uint8Array(this.n);
    this._touched.fill(0);
    this._sweep(world, body);
    this.Dp.set(this.D);
    this.Q.set(this.X);
    this._solveSK();
    this.started = true;
  }

  _project(i, world, body) { return projectPoint(this, i, world, body); }
  _pen(i, x, y, z, world, body, out) { return penAt(this, i, x, y, z, world, body, out); }
  _travel(i, world, body, x, y, z) { return travelPoint(this, i, world, body, x, y, z); }

  _swing(i, world, body, tx, ty, tz) { return _swing.call(this, i, world, body, tx, ty, tz); }

  _seat(i, x, y, z, widen = 1) { return _seat.call(this, i, x, y, z, widen); }

  _sweep(world, body) { return _sweep.call(this, world, body); }

  _turn(i, dir, world, body) { return _turn.call(this, i, dir, world, body); }

  _unfold(i, world, body) { return _unfold.call(this, i, world, body); }

  finishPass(world, body, last = false, feed = true) { return finishPass.call(this, world, body, last, feed); }

  _feedback(src = null) { return _feedback.call(this, src); }

  finish(world, body) { for (let it = 0; it < this.knobs.finishIters; it++) this.finishPass(world, body, it === this.knobs.finishIters - 1); }

  /* Returns { nan, lenErr (fraction), bend (rad), bendOver (rad), stretchMax, stretchMin, twistMax (rad) }. */
  health() {
    const X = this.X, lim = this.lim;
    let nan = 0, lenErr = 0, bend = 0, over = -Infinity, smax = 0, smin = Infinity, tmax = 0;
    for (let i = 0; i < X.length; i++) if (!Number.isFinite(X[i])) nan++;
    let px = 0, py = 0, pz = 0;
    for (let j = 0; j < this.n - 1; j++) {
      let dx = X[j * 3 + 3] - X[j * 3], dy = X[j * 3 + 4] - X[j * 3 + 1], dz = X[j * 3 + 5] - X[j * 3 + 2];
      const l = len3(dx, dy, dz);
      lenErr = Math.max(lenErr, Math.abs(l - this.len[j]) / this.len[j]);
      if (l > 1e-12) { dx /= l; dy /= l; dz /= l; }
      if (j > 0) {
        const b = Math.acos(Math.max(-1, Math.min(1, dx * px + dy * py + dz * pz)));
        bend = Math.max(bend, b); over = Math.max(over, b - lim[j]);
      }
      px = dx; py = dy; pz = dz;
      smax = Math.max(smax, this.lam[j]); smin = Math.min(smin, this.lam[j]); tmax = Math.max(tmax, Math.abs(this.twist[j]));
    }
    return { nan, lenErr, bend, bendOver: over, stretchMax: smax, stretchMin: smin, twistMax: tmax };
  }
}
