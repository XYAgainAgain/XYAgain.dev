/* RodArm's rest-shape methods (bends, rest brace, pump, bend limit), called with the RodArm as this; braceShare and braceFactor are plain. */
import { jointQuat } from './arm-rod-core.js';
import { ROD_ARM_KNOBS } from './arm-rod-knobs.js';
import { chainBends } from './arm-core.js';
import { gatherWeight, liveBends, gatherRest, rideStep, curlFloor, blendBends, rollBends } from './arm-gather-core.js';
import { pumpTurn, pumpAxis } from './arm-plant-core.js';

const NO_HOLD = Object.freeze({ on: false, w: 0, seed: false, creep: false, drop: false, tw: null, lam: null });

/* How braced joint j is, 0–1: its program's stiffness above idle as a share of a reach's braced base, the same share
   the muscle map's co-contraction takes (the map itself gives her no stiffening from it). */
export function braceShare(arm, j) {
  const k = arm.knobs, span = k.stiffBehind - k.stiffIdle, s = (arm.stiffGoal[j] - k.stiffIdle) * arm.w / span;
  return span > 0 && s > 0 ? Math.min(1, s) : 0;
}

/* What bracing b (0–1) multiplies the passive stiffness by: a reach on its way out takes reachBrace of it, a grab (0–1) the rest. */
export function braceFactor(b, grab, k) {
  const r = Math.max(0, Math.min(1, k.reachBrace)), g = Math.max(0, Math.min(1, grab));
  return 1 + Math.max(0, k.braceGain) * b * (r + (1 - r) * g);
}

/* The rest shape from the intent chain: its posed bends, the bends of its chain as its own contact laid it, or in
   targets mode its programs' targets with each joint's authored stiffness scaling the rod's bending there. */
export function _rest(dt = 0) {
  const arm = this.intent, rod = this.rod, k = this.k;
  rod.limitScale.fill(1); rod.twistScale.fill(1);
  const kind = arm.goal?.kind, stroke = this.coupled && k.looseStroke && !!arm.goal?.loco;
  const want = this.gripping || ((kind === 'hold' || kind === 'plant') && !stroke) || kind === 'fetch' || kind === 'wrap' ? 1 : 0;
  this.grab = !this.started ? want : this.grab + (want - this.grab) * (dt > 0 ? 1 - Math.exp(-dt / Math.max(1e-3, k.grabTau)) : 0);
  if (k.rest === 'targets') {
    this.gatherW = 0; this._hold = null;
    rod.setRestFromBends(arm.tgt, arm.twist, arm.lam);
    const ak = arm.knobs, ref = k.stiffRef > 0 ? k.stiffRef : ROD_ARM_KNOBS.stiffRef;
    for (let j = 0; j < rod.n; j++) {
      const kk = ak.stiffIdle + (arm.stiffGoal[j] - ak.stiffIdle) * arm.w;
      rod.bendScale[j] = this.stiff * Math.max(0.05, Math.min(20, kk / ref));
      // The bend's bracing is already in the authored stiffness here; only the muscles' axial stiffening is added.
      rod.stretchScale[j] = arm.knobs.muscle && arm.mus ? arm.mus.axialStiff[j] : 1;
    }
  } else {
    const s = this._s3, lim = k.bendLimit ? this._limits() : null;
    const fromChain = k.rest === 'chain' && arm.X.every(Number.isFinite);
    // A wrap's rest is its posed curl, pressed into what it wraps, so the rod squeezes the rock and its suckers seal.
    const C = kind === 'wrap' && k.wrapPress && arm.G.every(Number.isFinite) ? arm.G : arm.X;
    const viaChain = k.pumpAt === 'chain';
    const X = fromChain && viaChain ? pumpTurn(arm, C, this._Xp ??= new Float64Array(arm.X.length)) ?? C : fromChain ? C : null;
    let B = fromChain ? chainBends(arm.frame, arm.twist, X, this._B, this.n - 1, s[0], s[1], s[2], lim) : arm.out;
    if (lim && !fromChain) B = this._clampRest(B, lim);
    if (k.restFollow > 0 && fromChain) {
      const E = this._Be ??= Float64Array.from(B), f = !this.started ? 1 : dt > 0 ? 1 - Math.exp(-dt / k.restFollow) : 0;
      for (let a = 0; a < E.length; a++) B[a] = E[a] += (B[a] - E[a]) * f;
    } else this._Be = null;
    // Resting with nothing to do, the shape lets go of the chain for one creeping onto the rod's own bends (a program, a tuck or
    // a reach, takes it back, and a gesture rides on it); awake, the relaxed shape tracks the chain, so letting go starts with no jump.
    const ride = rideStep(this._ride ??= { g: null, k: 0, w: 0, t: -1 }, k.gatherRide ? arm.goal : null, arm.w, Math.max(0, dt), k.rideFade), rk = ride.k;
    const gw0 = k.gather && fromChain && this.started ? gatherWeight(arm.restW, k.gatherFrom, k.gatherTo) * (rk + (1 - rk) * (1 - arm.w)) : 0, R = this._Br ??= new Float64Array(B.length);
    // A rest brace is the gathered rest seeded from the rod's live bends and creeping on them until it holds: the chain never drives it.
    const level = fromChain && this.started ? this.restBraced : 0;
    const h = level > 0 || this._hold ? this._restBrace(dt, level, rk) : NO_HOLD, held = h.w > 0, gw = Math.max(gw0, h.w), tw = h.tw ?? arm.twist;
    // R holds the bends under the seed tick's twist until the hold lets go; the gathered rest reads them under the chain's.
    if (h.drop) rollBends(R, h.twH, arm.twist, rod.n, R);
    if (gw > 0) {
      const L = ride.g && !held ? null : liveBends(rod.q, rod.qg, tw, rod.n, this._Bl ??= new Float64Array(B.length));
      if (L && !held && arm.restCurl > 0 && !this.gripping && (!arm.goal || arm.goal.kind === 'gesture')) curlFloor(L, arm.frame.cu, arm.frame.cv, this._curlFloor(arm.restCurl, arm.restCurlBase ?? 0), rod.n, this._touched);
      const f = h.seed ? 1 : held && !h.creep ? 0 : dt > 0 ? 1 - Math.exp(-dt / Math.max(1e-3, k.relaxTau)) : 0;
      if (held && !h.on) {
        // Handing back, the chain's bends, the gesture's, and the held ones meet under the blended twist the rest is built with.
        const n = rod.n, D = ride.g?.D ? rollBends(ride.g.D, arm.twist, tw, n, this._Dt ??= new Float64Array(B.length)) : null;
        B = gatherRest(rollBends(B, arm.twist, tw, n, this._Bt ??= new Float64Array(B.length)), rollBends(R, h.twH, tw, n, this._Rt ??= new Float64Array(B.length)), L, lim, f, gw, D, ride.w * rk, n);
      } else gatherRest(B, R, L, lim, f, gw, held && h.on ? null : ride.g?.D ?? null, ride.w * rk, rod.n);
    } else R.set(B);
    this.gatherW = gw0;
    rod.setRestFromBends(B, tw, h.lam ?? arm.lam);
    if (!viaChain) { this._pumpQuiet(dt); this._pumpRest(); }
    // Soft tissue, firmed where the program braces: a braced stretch of arm is braceFactor times stiffer, a relaxed one is
    // the passive tissue (with the muscle map's own small change in muscle mode).
    const M = arm.knobs.muscle ? arm.mus : null, g = this.grab;
    for (let j = 0; j < rod.n; j++) {
      const f = braceFactor(braceShare(arm, j), g, k);
      rod.bendScale[j] = this.stiff * (M ? M.bendStiff[j] : 1) * f; rod.stretchScale[j] = (M ? M.axialStiff[j] : 1) * f;
    }
    if (k.grip > 0 && k.gripSoft < 1) this._floorJoints(dt);
    if (lim && k.limitGain > 0 && this.started) this._limitSpring(B, lim, dt, tw);
    else this._Ls.fill(0);
    if (!viaChain) this._pumpCurl();
  }
}

/* The rest brace, seeded on its first tick, creeping at level 1 and held at 2: weight 1 while on, and let go, it hands back as the gathered rest does, at
   restTau, or at weightRise while a program has the arm or she travels, then drops (no _hold). Its twist and stretch are the seed tick's, blended by the weight. */
export function _restBrace(dt, level, rk) {
  const arm = this.intent, ak = arm.knobs, on = level > 0, h = this._hold ??= { on: false, r: 0, p: 0, w: 0, seed: false, creep: false, drop: false, tw: null, lam: null, twH: null, lamH: null, twB: null, lamB: null };
  h.seed = on && !h.on; h.creep = level === 1;
  if (h.seed) { h.twH = Float64Array.from(arm.twist); h.lamH = Float64Array.from(arm.lam); }
  h.on = on;
  const t = dt > 0 ? dt : 0;
  h.r = on ? 1 : Math.max(0, h.r - t / Math.max(1e-3, ak.restTau));
  h.p = on ? 1 : arm.goal || this.travelling ? Math.max(0, h.p - (1 - rk) * t / Math.max(1e-3, ak.weightRise)) : h.p;
  h.w = on ? 1 : gatherWeight(h.r, this.k.gatherFrom, this.k.gatherTo) * h.p;
  if (!(h.w > 0)) { h.tw = h.lam = null; h.drop = true; this._hold = null; return h; }
  h.tw = blendBends(arm.twist, h.twH, h.w, h.twB ??= new Float64Array(arm.twist.length));
  h.lam = blendBends(arm.lam, h.lamH, h.w, h.lamB ??= new Float64Array(arm.lam.length));
  return h;
}

/* The resting curl per joint (arm-core.js _curl) times share, plus base rad: the least a relaxed shape curls toward the suckers. */
export function _curlFloor(share, base) {
  const ak = this.intent.knobs, n = this.rod.n, F = this._cf ??= new Float64Array(n), S = Math.max(1, this.intent.n - 2);
  for (let j = 0; j < n; j++) F[j] = base + share * (ak.curlBase + ak.curlTip * Math.pow(j / S, ak.curlPow));
  return F;
}

/* The arm pump as a turn of joint 0's rest about the pump's axis: the whole rest shape swings about the root, after the rest's
   easing and limit spring, which would hold a pulse back. */
export function _pumpRest() {
  const n = this._pn ??= [0, 0, 0], phi = pumpAxis(this.intent, n) * (this._pq ?? 1);
  if (!phi) return;
  const F = this.intent.frame, R = this.rod.rest, h = Math.sin(phi / 2), w = Math.cos(phi / 2);
  const ax = h * (n[0] * F.u[0] + n[1] * F.u[1] + n[2] * F.u[2]), ay = h * (n[0] * F.v[0] + n[1] * F.v[1] + n[2] * F.v[2]), az = h * (n[0] * F.d[0] + n[1] * F.d[1] + n[2] * F.d[2]);
  const bx = R[0], by = R[1], bz = R[2], bw = R[3];
  R[0] = w * bx + ax * bw + ay * bz - az * by; R[1] = w * by - ax * bz + ay * bw + az * bx;
  R[2] = w * bz + ax * by - ay * bx + az * bw; R[3] = w * bw - ax * bx - ay * by - az * bz;
}

/* How much of the pump this arm takes, 0–1: it lets go of the stroke over a tenth of pumpTouch while its rod touches the furniture
   (last tick's contact), and takes it back over pumpTouch once clear. */
export function _pumpQuiet(dt) {
  // A rod restarting (a reset, a root jump) has no contact yet.
  if (!this.started) { this._rock = false; this._pq = 1; }
  const T = this.intent.goal?.src?.k?.pumpTouch, q = this._pq ?? 1;
  if (!(T > 0)) { this._pq = 1; return; }
  this._pq = this._rock ? Math.max(0, q - (dt > 0 ? (10 * dt) / T : 0)) : Math.min(1, q + (dt > 0 ? dt / T : 0));
}

/* Whether a node this pass touched lies on the furniture (world.distance: rock, walls, sand), not only on her skin or a toy.
   Only a swim goal's fade reads it. */
export function _onFurniture(world) {
  if (!(this.intent.goal?.src?.k?.pumpTouch > 0) || !world?.distance) return false;
  const X = this.X, t = this._touched, nb = this._fn ??= [0, 0, 0];
  for (let i = 1; i < this.n; i++) if (t[i] && world.distance(X[i * 3], X[i * 3 + 1], X[i * 3 + 2], nb) < 1.5 * this.rad[i]) return true;
  return false;
}

/* The swing carried on past the root as an even curl: each later joint's rest turns about the pump's axis, read in the live
   frame before it, by pumpBend of the swing times the segment's share of the arm. After the limit spring, which would hold it. */
export function _pumpCurl() {
  const arm = this.intent, b = arm.goal?.src?.k?.pumpBend;
  if (!(b > 0)) return;
  const n = this._pn ??= [0, 0, 0], phi = pumpAxis(arm, n) * (this._pq ?? 1), L = arm.arc0[this.n - 1];
  if (!phi || !(L > 0)) return;
  const q = this.rod.q, R = this.rod.rest, S = this.n - 1;
  for (let j = 1; j < S; j++) {
    const a = 4 * (j - 1), qx = -q[a], qy = -q[a + 1], qz = -q[a + 2], qw = q[a + 3];
    const tx = 2 * (qy * n[2] - qz * n[1]), ty = 2 * (qz * n[0] - qx * n[2]), tz = 2 * (qx * n[1] - qy * n[0]);
    const lx = n[0] + qw * tx + qy * tz - qz * ty, ly = n[1] + qw * ty + qz * tx - qx * tz, lz = n[2] + qw * tz + qx * ty - qy * tx;
    const th = (phi * b * arm.len0[j - 1]) / L, h = Math.sin(th / 2), w = Math.cos(th / 2), ax = h * lx, ay = h * ly, az = h * lz, o = 4 * j;
    const bx = R[o], by = R[o + 1], bz = R[o + 2], bw = R[o + 3];
    R[o] = w * bx + ax * bw + ay * bz - az * by; R[o + 1] = w * by - ax * bz + ay * bw + az * bx;
    R[o + 2] = w * bz + ax * by - ay * bx + az * bw; R[o + 3] = w * bw - ax * bx - ay * by - az * bz;
  }
}

/* Each joint's limit this tick: the turn off her body as the intent has it, the rest on the intent's ramp up to limitTip, a fetch's raise kept. */
export function _limits() {
  const arm = this.intent, k = this.k, ak = arm.knobs, S = this.n - 1, L = this._L, tip = k.limitTip;
  L[0] = arm.lim[0];
  for (let j = 1; j < S; j++) L[j] = Math.max(arm.limRaise[j] * arm.w, ak.bendBase + (tip - ak.bendBase) * Math.pow(j / Math.max(1, S - 1), ak.bendPow));
  return L;
}

/* Posed bends walk nothing, so they are cut to the limit joint by joint. */
export function _clampRest(B, L) {
  const out = this._Bc, S = this.n - 1;
  for (let j = 0; j < S; j++) {
    const u = B[j * 2], v = B[j * 2 + 1], m = Math.sqrt(u * u + v * v), f = m > L[j] ? L[j] / m : 1;
    out[j * 2] = u * f; out[j * 2 + 1] = v * f;
  }
  return out;
}

/* A second spring per joint, one-sided, cubic from the soft limit and straight past the limit, folded into the rest-shape spring so both
   solves stay implicit: linearized at the live bend with its true slope, or a stiffness read a tick late chatters every joint in the band. */
export function _limitSpring(B, L, dt = 0, tw = this.intent.twist) {
  const rod = this.rod, k = this.k, q = rod.q, R = rod.rest, soft = k.limitSoft, G = k.limitGain, S = this.n - 1, Ls = this._Ls, fade = k.limitTau > 0 ? (dt > 0 ? Math.exp(-dt / k.limitTau) : 1) : 0;
  for (let j = 1; j < S; j++) {
    const a = 4 * (j - 1), b = 4 * j, ax = q[a], ay = q[a + 1], az = q[a + 2], aw = q[a + 3], bx = q[b], by = q[b + 1], bz = q[b + 2], bw = q[b + 3];
    const rx = aw * bx - ax * bw - ay * bz + az * by, ry = aw * by + ax * bz - ay * bw - az * bx, rz = aw * bz - ax * by + ay * bx - az * bw, rw = aw * bw + ax * bx + ay * by + az * bz;
    const dz = 1 - 2 * (rx * rx + ry * ry), p0 = L[j] * soft;
    if (dz >= Math.cos(p0) && !(Ls[j] > 1e-3)) { Ls[j] = 0; continue; }
    const dx = 2 * (rx * rz + rw * ry), dy = 2 * (ry * rz - rw * rx), h = Math.sqrt(dx * dx + dy * dy);
    if (!(h > 1e-9)) { Ls[j] *= fade; continue; }
    const phi = Math.atan2(h, dz), w = Math.max(1e-6, L[j] - p0), u = Math.max(0, phi - p0) / w;
    // The spring's moment over the joint's stiffness, f, and the slope it's linearized with, t: never under the true slope, or the step overshoots.
    const f = u < 1 ? G * w * u * u * u : G * w * (1 + 3 * (u - 1)), t = Ls[j] = Math.max(3 * G * Math.min(1, u * u), Ls[j] * fade), target = t * phi - f;
    // jointQuat is roll, then bend: the live bend's direction read in the joint's rolled frame.
    const roll = tw[j - 1], c = Math.cos(roll), s = Math.sin(roll), eu = (dx * c + dy * s) / h, ev = (dy * c - dx * s) / h;
    jointQuat((B[j * 2] + target * eu) / (1 + t), (B[j * 2 + 1] + target * ev) / (1 + t), roll, R, 4 * j);
    rod.limitScale[j] = 1 + t; rod.twistScale[j] = 1 + k.limitTwist * t;
  }
}
