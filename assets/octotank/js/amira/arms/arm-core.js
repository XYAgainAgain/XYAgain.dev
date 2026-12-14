/* Amira's arms without THREE or Jolt: a 24-point chain per arm posed from per-joint bends, stretch, and twist. The
   reach, fetch, idle, and contact passes live in the arm-*-core.js files its methods forward to. */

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
  length: 0.65,          // m at rest, root to tip, for every arm but the front pair
  frontArms: [0, 7],
  frontScale: 0.92,      // her first pair runs a little shorter than the rest
  tipLenRatio: 0.45,     // last segment's rest length over the first's
  rootRadius: 0.014,     // fuller than the measured arm scaled to a 1 kg animal (11.5 mm), still 4 mm clear of the next root
  tipRadius: 0.003,
  taperPow: 2,           // radius falls as (1 - s)^taperPow along the arc; arm mass isn't simulated, so this is a look
  bendBase: 0.32,        // rad per joint at the base, loosening toward the tip on a bendPow ramp
  bendTip: 1.1,
  bendPow: 1.5,
  rootBendMax: 1.3,      // rad off the body's outward direction at the root joint
  stretchMax: 1.8,       // longest a base segment gets; the ceiling falls linearly to 1 at the tip
  stretchMin: 0.8,
  stretchTau: 0.12,      // s for a segment's length to follow its program
  recoverRate: 0.5,      // per second, a lengthened segment's way back toward rest
  shortenSpeed: 0.0171,  // m/s over the whole arm, shortening below rest
  twistMax: 0.2,         // rad per segment, either way
  twistAmp: 0.05,
  aimTwistMax: 0.35,     // rad per segment a reach may twist to turn its suckers onto what it reaches for
  aimTau: 0.25,          // s for that twist to take up what it is missing
  aimFrom: 0.05,         // fraction along the arm where that twist starts to ramp in
  stiffTwist: 30,
  stiffIdle: 40,         // 1/s² springs pulling each joint's bend toward its program's target
  stiffAhead: 90,
  stiffBehind: 900,      // behind a reach's bend the arm straightens and stiffens
  stiffDrag: 25,         // past the bend the arm is soft and straightening
  stiffFetch: 500,
  stiffSlack: 4,         // past a fetch's grasp the arm goes limp
  stiffenTime: 0.35,     // s for a reach's base to reach full stiffness
  damping: 0.95,         // fraction of critical
  curlBase: 0.03,        // resting curl toward the sucker side, rad per joint at the root
  curlTip: 0.5,          // added by the tip, on a curlPow ramp
  curlPow: 2.2,
  awakeBase: 0.02,       // awake idle bend, rad per joint, in a direction re-picked with each wander target
  awakeTip: 0.3,
  oralShare: 0.12,       // share of awake bends toward the sucker side
  restTau: 1.5,          // s to settle into or out of rest
  restNoise: 0.35,       // noise and aim left while resting
  restAim: 0.3,
  noiseAmp: 0.07,
  noiseHz: 0.11,
  noiseHz2: 0.27,
  noiseWave: 4.5,        // rad of phase along the arm, so the noise is a slow traveling ripple
  idleAim: 0.55,         // how much of the turn toward the wander target the idle base takes
  wanderMin: 3,          // s between new exploration targets
  wanderMax: 7,
  wanderCone: 1.0,       // rad around the outward direction
  wanderReach: 0.6,      // fraction of the arm's length
  wanderSnap: 0.18,      // m: a target this near a surface is pulled onto it
  wanderGap: 0.015,
  wanderTau: 1.6,        // s, smoothing on the target the base actually follows
  calmIn: 4,             // s for a calm idle (arm.calm, settled at rest) to take hold; it lets go at the restTau pace
  calmRate: 0.25,        // share of its wander rate a calm arm keeps
  calmFollow: 3,         // × wanderTau, the pace a calm arm's aim and awake bend follow a new pick
  calmNoise: 0.35,       // share of the idle ripple a calm arm keeps
  aimShare: 0.7,         // fraction of a joint's limit each aiming joint may take
  reachSpeed: 0.35,      // m/s, the bend's peak speed unless a reach asks for another
  bendSpeedMax: 0.5,     // m/s the bend never passes
  reachMinDuration: 0.5,
  reachRise: 3,          // the speed profile's rise exponent: peak at rise / (rise + 1) of the reach
  reachRiseJitter: 0.8,
  reachStretch: 1.3,     // mean base lengthening a reach prefers before it moves the contact off the middle
  stretchFall: 0.5,      // share of the base's lengthening lost by the contact point (the base stretches most)
  contactMin: 0.33,      // the part of the arm a reach delivers to its target, as a fraction of its length
  contactMax: 0.67,
  reachAmplitude: 0.36,  // rad per joint at the traveling bend's peak
  reachWidth: 0.09,      // of the arm's length
  gripFrom: 0.7,         // reach progress where FABRIK starts placing the contact point
  holdTime: 1.6,
  dragTau: 0.18,         // s the trailing part of the arm lags behind its pose
  dragFree: 0.05,        // drag under this no longer counts, so contact's catch-up limit is back as a reach's drag fades
  weightRise: 0.2,       // s for a program's weight to come up
  release: 0.9,          // s for it to fade back to idle
  fabrikIters: 3,
  fetchGrasp: 0.5,       // grasp point, as a fraction of the length, when a fetch isn't told one
  fetchDuration: 1.2,
  fetchBase: 0.2,        // rad the base joint closes and opens again over the fetch
  fetchDistalFrom: 0.55, // fetch progress where the joint nearest the food starts to turn
  fetchSmear: 3,         // joints either side a pseudo-joint's fold spreads over
  fetchLimitSlack: 1.15, // a fold's joints may bend this much past their share of it
  fetchHold: 2.5,
  collideIters: 2,
  finishIters: 3,
  bodySkip: 3,           // points at each root whose radius ramps in for the body test (they grow out of her skin)
  bodyScale: 0.92,
  pin: 2,                // points at each root that arm-on-arm contact never moves
  selfSkip: 3,           // segments of one arm closer than this along the chain never touch
  contactMargin: 0.012,  // m: a pair this near is watched for crossing
  focusPad: 0.15,        // m around an arm's last chain where its contact looks for solids; more than a point moves in a tick
  foldSlack: 0.03,       // a segment squeezed shorter by this fraction may fold past the bend limit to keep its length
  foldJam: 0.85,         // and one squeezed under this share of its length folds the way the surfaces push
  contactFeedback: 1,    // share of the contact-solved shape the bends take where contact moved the arm
  feedbackRest: 1,       // how much of that a resting arm gives up, so its curl keeps pressing into what it wraps
  wrapFeedback: false,   // true: a wrap takes feedback like any arm, so contact bends its curl open
  contactRelax: 1,       // s for what contact left in the bends to fade, so an arm leans back into its program's shape
  sweepStep: 0.5,        // a point's move is checked for contact every this many of its radii
  sweepMax: 16,          // checks per leg of a move at most; a longer one finishes next tick
  sweepLegs: 3,          // a stop and a slide along the surface it met make one leg
  sweepUnfold: 0.75,     // in the swept solve, only a segment squeezed under this share of its length is unfolded
  jumpReset: 0.05,       // m a root may move in one tick before the arm is seated afresh, as on its first tick
  stillTol: 2e-5,        // m a point may move in a finishing pass and still skip its contact check
  headOn: 0.9,           // a contact normal this square against a segment meets it head-on
  unfoldRate: 1.5,       // rad/s a fold contact forced past a joint's limit straightens at once contact lets go
  catchUp: 0.3,          // rad/s a segment may turn toward its pose beyond the pose's own turn, once contact lets it go
  muscle: 0,             // 1: the programs' bends, stretch, and twist go through the muscle map and come back as what it can make
  reachAct: 0.526,       // sucker-side longitudinal activation at a reach's traveling bend; reachAmplitude's bend at mid-arm
  braceMax: 0.4,         // co-contraction where a program stiffens the arm all the way, as behind a reach's bend
  curlAct: 0.62,         // sucker-side activation at the tip of a resting curl in muscle mode, rising from the base on curlActPow
  curlActPow: 2.5,
  crowd: 0,              // 1: each arm feels the other arms' bodies near it (arm-crowd.js) and its programs steer off the crowded side
  crowdRange: 0.05,      // m of clearance under which another arm crowds a sample; its push rises as (1 - gap/range)²
  crowdSamples: 6,       // points per arm that feel the crowd, evenly spaced from crowdFrom of the way out to the tip
  crowdFrom: 0.3,
  crowdTau: 1,           // s the idle lean follows the push over; it fades out while a program holds the arm
  crowdWander: 2,        // a wander or awake pick into the crowd mirrors toward the open side by this × the lean, at most all the way
  crowdAim: 0.6,         // share of the wander distance a full lean moves the target the idle aim follows
  crowdReach: 0.05,      // rad per joint past a reach's contact point a full push bends the trailing arm off the crowd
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

/* One arm. Programs set a bend per joint (in the arm's own transported frame), a stretch and a twist per segment;
   springs relax them, the chain is integrated out from the root frame, then made to touch, not clip. */
export class Arm {
  constructor(index, knobs, seed = 1) {
    const k = this.knobs = knobs;
    this.index = index;
    const n = this.n = k.points, S = n - 1;
    this.len0 = new Float64Array(S);        // rest segment lengths
    this.rad0 = new Float64Array(n);        // rest radii
    this.arc0 = new Float64Array(n);        // rest arc length at each point
    this.len = new Float64Array(S);         // live, after stretch
    this.rad = new Float64Array(n);         // live: a segment thins as it lengthens, keeping its volume
    this.contactRad0 = null;                // rest radii its contact uses instead of rad0 (a coupled rod's girth)
    this.lam = new Float64Array(S).fill(1); // stretch per segment
    this.lamGoal = new Float64Array(S).fill(1);
    this.relaxGoal = new Float64Array(S);   // drag relax's lengthening on top of every program's (Arms writes it)
    this.relaxOn = false;
    this.lamMax = new Float64Array(S);
    this.twist = new Float64Array(S);       // rad, the frame's roll after each segment
    this.twistV = new Float64Array(S);
    this.twistIdle = new Float64Array(S);
    this.twistAim = new Float64Array(S);    // what a reach adds to turn its suckers onto what it reaches for
    this.limBase = new Float64Array(n);     // bend limit of the joint at each point from the knobs; [0] is the root turn
    this.limRaise = new Float64Array(n);    // a fetch's pseudo-joints fold past it
    this.lim = new Float64Array(n);         // the limit in force this tick
    this.limCos = new Float64Array(n);
    this.limSin = new Float64Array(n);
    this.bend = new Float64Array(S * 2);
    this.vel = new Float64Array(S * 2);
    this.idleT = new Float64Array(S * 2);
    this.goalT = new Float64Array(S * 2);
    this.tgt = new Float64Array(S * 2);
    this.rest = new Float64Array(S * 2);    // where contact left the bends, added to every program's targets and relaxing
    this.stiffGoal = new Float64Array(S);
    this.dragGoal = new Float64Array(S);    // per segment: how much of it trails behind its pose
    this.drag = new Float64Array(S);
    this.actBump = new Float64Array(S);     // in muscle mode, a reach's bend as the sucker side's activation per segment
    this.actIdle = new Float64Array(S);     // and a resting curl's
    this.act = null;                        // in muscle mode, the activations (muscle-core.js) and what they make
    this.mus = null;
    this.gripB = new Float64Array(S * 2);
    this.out = new Float64Array(S * 2);
    this.D = new Float64Array(S * 3);       // posed segment directions
    this.Dp = new Float64Array(S * 3);      // last tick's posed segment directions
    this.Q = new Float64Array(n * 3);       // the chain as it last lay clear of every solid, where a finishing pass slides from
    this.SKp = new Float64Array(S * 3);     // posed sucker side per segment
    this.SK = new Float64Array(S * 3);      // the sucker side of the solved chain: SKp carried onto each solved segment
    this.X = new Float64Array(n * 3);       // the solved chain the capsules follow
    this.P = new Float64Array(n * 3);       // last tick's solved chain
    this.G = new Float64Array(n * 3);       // scratch chain for FABRIK and fetch
    this.frame = { p: [0, 0, 0], d: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], cu: 0, cv: 1 };
    this.rng = mulberry32((seed * 2654435761) ^ ((index + 1) * 0x9E3779B9));
    this.phase = Float64Array.from({ length: 6 }, () => this.rng() * Math.PI * 2);
    this.time = 0;
    this.goal = null;         // { kind: 'reach' | 'hold' | 'fetch' | 'lead', target, t, ... }
    this.w = 0;               // goal weight against idle, blended in bend space
    this.gw = 0;              // FABRIK grip weight
    this.gripAt = n - 1;      // the point FABRIK places on the target
    this.reachB = 0;          // where the traveling bend is, 0 at the root to 1 at the tip, by rest arc
    this.contact = 0.5;       // the last reach's contact point, as a fraction of the rest length
    this.resting = false;
    this.restCurl = 0;        // a share of the resting curl its gathered rest keeps at least (loco-perch.js: arms held close on a perch)
    this.restAsks = null;     // controllers asking it to rest apart from `resting` (a Set of names); either one rests it
    this.restW = 0;
    this.restTo = NaN;        // 0–1, the rest weight loco-rest.js asks for, over `resting` and restAsks; NaN leaves them be
    this.calm = 0;            // 0–1, how calm its awake idle is told to be (loco-living.js); calmW follows it
    this.calmW = 0;
    this.awake = [0, 0];      // the awake idle bend's direction in the root frame, smoothed
    this.awakePick = [1, 0];
    this.wander = [0, 0, 0];
    this.wanderPick = [0, 0, 0];
    this.wanderAt = 0;
    // World push off the other arms' bodies near this one (arm-crowd.js, |push| ≤ 1), the idle program's smoothed lean on it,
    // and whether a reach may steer too (not over a driving rod, whose grip point any bend can move).
    this.crowd = { push: [0, 0, 0], lean: [0, 0, 0], reach: true };
    // Her locomotion's say over an arm it leaves free while she travels: the share of its wander rate it keeps, and a world
    // direction (|v| ≤ 1) its new wander picks mirror away from. 1 and null leave the idle as it always was.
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

  /* Rest geometry follows the knobs live; a change rebuilds it in place. */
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
    // The raise fades with the program's weight, so letting go of a fetch never snaps a fold to the plain limit.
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

  /* The bend limit of the joint at point j (j = 0 is the turn off her body). */
  bendLimit(j) { return this.lim[j]; }

  /* Root position p, outward direction n, ring tangent t, and the sucker side o (all world, n and t unit). */
  setFrame(p, n, t, o) {
    const F = this.frame;
    // A frame from a body gone non-finite would poison the chain; the arm holds its last pose until it recovers.
    this.valid = finite3(p) && finite3(n) && finite3(t) && finite3(o);
    if (!this.valid) return;
    F.p[0] = p[0]; F.p[1] = p[1]; F.p[2] = p[2];
    F.d[0] = n[0]; F.d[1] = n[1]; F.d[2] = n[2];
    normalize3(F.d);
    const dt = t[0] * F.d[0] + t[1] * F.d[1] + t[2] * F.d[2];
    F.u[0] = t[0] - dt * F.d[0]; F.u[1] = t[1] - dt * F.d[1]; F.u[2] = t[2] - dt * F.d[2];
    if (len3(F.u[0], F.u[1], F.u[2]) < 1e-6) {
      // t parallel to n: any perpendicular keeps the frame valid.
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

  /* A program letting go. With `stay`, exploring carries on around where the arm ended up for a wander interval,
     so a reached-for spot keeps her interest (and her heading) instead of the arm swinging back to an old pick. */
  _letGo(stay) {
    this._lastKind = this.goal?.kind;
    this.goal = null;
    const k = this.knobs, X = this.X, i = Math.min(this.n - 1, Math.round(k.wanderReach * (this.n - 1)));
    if (stay && Number.isFinite(X[i * 3] + X[i * 3 + 1] + X[i * 3 + 2])) {
      for (let a = 0; a < 3; a++) this.wander[a] = this.wanderPick[a] = X[i * 3 + a];
      this.wanderAt = this.time + k.wanderMin;
    } else this.wanderAt = this.time;
  }

  /* Send the bend out to a target. The middle of the arm arrives on it unless `tip` asks for a tip grip (rims,
     handles, small things); `speed` is the bend's peak in m/s, and the duration follows from the distance. `face` is
     a world point (a toy's center) the suckers turn toward where the arm meets it. */
  reach(target, { duration, amplitude, hold, speed, tip = false, face = null, contactArc = null } = {}) {
    if (!finite3(target)) return false;
    const k = this.knobs, F = this.frame;
    // A NaN option would poison the bend springs for good, so each falls back to its knob.
    const rise = Math.max(0.5, k.reachRise + (this.rng() * 2 - 1) * k.reachRiseJitter);
    const v = Math.min(k.bendSpeedMax, Math.max(0.01, orKnob(speed, k.reachSpeed)));
    const D = len3(target[0] - F.p[0], target[1] - F.p[1], target[2] - F.p[2]);
    const T = Math.max(reachTime(D, v, rise, k.reachMinDuration), orKnob(duration, 0));
    this.goal = {
      kind: 'reach', target: [target[0], target[1], target[2]], t: 0, ht: 0, duration: T, rise, tip: !!tip,
      amplitude: orKnob(amplitude, k.reachAmplitude), hold: orKnob(hold, k.holdTime), cArc: 0, e: 0,
      face: finite3(face) ? [face[0], face[1], face[2]] : null,
      // A contact pinned at this fraction of the arm (a foot near the body) instead of the middle third.
      cFix: Number.isFinite(contactArc) ? Math.max(0.05, Math.min(1, contactArc)) * this._length : null,
    };
    this.reachB = 0;
    return true;
  }

  /* Hold segment seg still at surface point p (outward normal n) while the root moves: arm-plant-core.js. */
  plant(p, n, seg) {
    const g = makePlant(this, p, n, seg);
    if (!g) return false;
    this.goal = g;
    this.reachB = 0;
    return true;
  }

  /* Flinch off a noxious touch { seg, severity, normal } (arm-plant-core.js), replacing whatever goal the arm had. As in
     still(), the springs start from the chain as it lies, so a grip's blend dropped at once never pops the pose. */
  recoil(touch, opts) {
    const g = makeRecoil(this, touch, opts);
    if (!g) return false;
    this.goal = g;
    this.bend.set(g.from); this.vel.fill(0); this.twistV.fill(0);
    this.w = 1; this.gw = 0;
    // Outlives the goal, so the recoil's fade keeps the muscle-map choice it was made with.
    this._recoilMap = g.muscle === 'map';
    return g;
  }

  /* Bring what the arm grasped at `grasp` (fraction of its length; default where the last reach touched) to the
     mouth. Only ever started from outside: an arm never decides to fetch on its own. */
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

  /* Hold the pose the arm has now, at idle stiffness: the chain's bends, stretch, and twist become the targets at full weight,
     the springs stop where they are, and what contact left in the bends is frozen, so only what touches the arm moves it. */
  still() {
    const S = this.n - 1, B = this.bend, Rb = this.rest, bend = new Float64Array(S * 2);
    // The chain as it lies, not the pose: a grip's blend or a dragged segment's lag would otherwise keep closing on it.
    if (this.started && Number.isFinite(this.X[this.n * 3 - 1])) { this.bendsFromPoints(this.X, B); this._clampBends(B, null); } else B.set(this.out);
    for (let a = 0; a < S * 2; a++) bend[a] = B[a] - Rb[a];
    this.goal = { kind: 'still', t: 0, bend, lam: Float64Array.from(this.lam), twist: Float64Array.from(this.twist) };
    this.vel.fill(0); this.twistV.fill(0);
    this.w = 1; this.gw = 0;
    return true;
  }

  get busy() { return !!this.goal; }

  /* A goal that takes the arm off its idle life; a gesture rides on it. */
  get _program() { return !!this.goal && this.goal.kind !== 'gesture'; }

  /* A touch that's done: a reach or hold lets go and the arm looks elsewhere; an exploring arm picks a new spot now. */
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

  /* The goal program's target bends, stiffness, lengths, and drag; returns the grip weight it wants. */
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

  /* The bends that reproduce chain P from this arm's root frame (P[0] is assumed at the root), under the arm's
     current twist; joints from `count` on are left as they are. */
  bendsFromPoints(P, out, count = this.n - 1, L = null) { return chainBends(this.frame, this.twist, P, out, count, this._f.d, this._a, this._b, L); }

  /* Integrate bends B outward from the root frame into points P and segment directions D, with each segment's
     twist rolling the frame the next joint bends in. */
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

  /* Carry each segment's posed sucker side onto its solved direction by the smallest rotation between them, so
     everything that asks where the suckers face (touch, seals, taste, the view) reads the chain as it lies, keeping
     the program's twist. Past about 170° off its pose the turn has no clear axis; the segment keeps its last side. */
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
        // Rodrigues with the unnormalized axis a = d × x: v' = v c + a × v + a (a · v) / (1 + c).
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

  /* The sucker side of segment j on the solved chain, a world unit vector. */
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

  /* The muscle map on this arm's rest geometry, rebuilt when that changes. */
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

  /* Muscle mode: the programs' blended bends, stretch, and twist become activations and come back as what the muscles
     can make, braced wherever a program stiffens the arm; joint 0, the turn off her body, stays the program's. */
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
    // A reach's bend and a resting curl ride on top as the sucker-side longitudinal (group L0) contracting.
    for (let j = 0; j < S; j++) A[S + j] = Math.min(1, A[S + j] + this.actBump[j] * w + this.actIdle[j] * (1 - w));
    m.equilibrium(A, this._oral, M);
    // A fetch's folds, a plant's held foot, a wrap's curl, and a recoil's flinch are placed geometry, past what the map lets a joint bend;
    // they keep their bends, fading out with their weight, and the map only braces them (a recoil may ask for the map).
    const kind = this.goal?.kind ?? (w > 1e-3 ? this._lastKind : null);
    if (kind === 'fetch' || kind === 'plant' || kind === 'wrap' || (kind === 'recoil' && !this._recoilMap)) M.bend.set(W.bend);
    // A held pose is the one the muscles already made; the map's nearest pose to it would drift the arm off.
    else if (kind === 'still') { M.bend.set(W.bend); M.lam.set(W.lam); M.twist.set(W.twist); }
    else { M.bend[0] = W.bend[0]; M.bend[1] = W.bend[1]; }
  }

  /* Lengths follow their program (in muscle mode, what the muscles make of it) but come back slowly: a lengthened segment recovers at recoverRate, and going
     below rest is muscle shortening, which runs at shortenSpeed over the whole arm. */
  _stepStretch(dt) {
    const k = this.knobs, S = this.n - 1, L = this.lam, G = this.lamGoal, w = this.w;
    const f = 1 - Math.exp(-dt / Math.max(1e-3, k.stretchTau));
    const shorten = k.shortenSpeed / Math.max(1e-3, this._length);
    const g = this.goal, plant = g?.kind === 'plant' ? g.lamTo : -1, M = k.muscle ? this.mus.lam : null;
    const rc = g?.kind === 'recoil' ? g : null, R = this.relaxOn ? this.relaxGoal : null;
    // An owner's cap on a plant (the climb's stretch hold) bounds the final command, drag relax included, while its owner holds it.
    if (plant >= 0 && g.lamCap && g.capLive && !g.capLive()) g.lamCap = null;
    const cap = plant >= 0 ? g.lamCap : null;
    for (let j = 0; j < S; j++) {
      // A plant's length is the geometry's, set outright, or its anchored suckers would slide.
      if (j <= plant) { L[j] = Math.max(k.stretchMin, Math.min(this.lamMax[j], R ? G[j] + R[j] : G[j], cap && j < cap.length ? cap[j] : Infinity)); continue; }
      const own = M ? M[j] : 1 + (G[j] - 1) * w, want = Math.max(k.stretchMin, Math.min(this.lamMax[j], R ? own + R[j] : own));
      let d = (want - L[j]) * f;
      // A recoil's flinching segments shorten at its own pace, which a reflex needs and a program's shortening never would.
      const r = L[j] > 1 ? k.recoverRate : shorten;
      if (d < 0) d = Math.max(d, -(rc && j >= rc.lo && j <= rc.seg ? Math.max(r, rc.rate) : r) * dt);
      L[j] = !this.started ? want : Math.max(k.stretchMin, Math.min(Math.max(this.lamMax[j], L[j]), L[j] + d));
    }
  }

  /* The aim fades with the program, unless the program faces something or holds still (a recoil holds its twist, since
     its held bends live in frames the twist rolls); with none it relaxes away on its own. */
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

  /* Programs, relaxation, the grip, the pose, then the contact sweep. world and body are collide callbacks. */
  step(dt, world, body) {
    const k = this.knobs, S = this.n - 1;
    if (this.valid === false) return;
    if (!(dt >= 0) || !Number.isFinite(dt)) dt = 0;
    this._dt = dt;
    this.time += dt;
    this._syncRest();
    this._syncLimits();
    if (Number.isFinite(this.X[this.n * 3 - 1])) this.P.set(this.X);
    // A root that jumped farther than any move (a reset, a teleport) has no side to keep: seated from the pose afresh.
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
    // A gesture's weight is its envelope; every other program comes in whole.
    const wantW = this.goal ? (this.goal.kind === 'gesture' ? this.goal.w : 1) : 0;
    const rate = wantW > this.w ? dt / Math.max(1e-3, k.weightRise) : dt / Math.max(1e-3, k.release);
    this.w += Math.max(-rate, Math.min(rate, wantW - this.w));
    const gRate = gripWant > this.gw ? dt / Math.max(1e-3, k.weightRise) : dt / Math.max(1e-3, k.release);
    this.gw += Math.max(-gRate, Math.min(gRate, gripWant - this.gw));
    // Drag follows its program in, and fades with the program's weight on the way out.
    for (let j = 0; j < S; j++) this.drag[j] = this.goal ? this.dragGoal[j] * this.w : this.drag[j] * Math.max(0, 1 - rate);
    this._fadeAim(dt);
    if (k.muscle) this._muscles();
    this._stepStretch(dt);
    this._stepTwist(dt);
    this._syncLive();
    const w = this.w, T = this.tgt, B = this.bend, V = this.vel, MB = k.muscle ? this.mus.bend : null;
    // A held pose (still, a recoil) keeps what contact bent into it; a fetch places the grasp at her mouth exactly,
    // where what contact left in the bends would hold it short.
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
        // Implicit spring-damper: stable at any stiffness the knobs allow.
        for (let a = j * 2; a < j * 2 + 2; a++) {
          V[a] = (V[a] + dt * kk * (T[a] - B[a])) / (1 + dt * c + dt * dt * kk);
          B[a] += V[a] * dt;
        }
      }
    }
    this._clampBends(B, V);
    const O = this.out;
    O.set(B);
    // The grip: FABRIK on the chain up to the contact point, warm-started from the last solved chain, read back as
    // bends and blended in bend space. Once the grip's goal is gone, it fades on its last answer.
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
    // The new pose lies within one tick's travel of the last solved chain (or anywhere, before the first).
    if (this.started) this._focus(world, k.focusPad); else world?.unfocus?.();
    this._hit = this.n;
    (this._was ??= new Uint8Array(this.n)).set(this._touched ??= new Uint8Array(this.n));
    this._folded ??= new Uint8Array(this.n);
    this._touched.fill(0);
    this._sweep(world, body);
    // Next tick measures the pose's own turn from this one.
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

  /* NaN count, worst length error against the live lengths (fraction), worst bend (rad), how far any joint
     bends past its own limit (rad), and the stretch and twist extremes. */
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
