import { frameQuat } from './arm-rod-core.js';
import { CoupledRod } from './arm-rod-coupled.js';
import { restArm, armVolume } from './arm-core.js';
import { len3, contact, _clear, _clearSeg, _clearLate, _cut, _moveTo, settle, _floorJoints, floorGrip } from './arm-rod-contact.js';
import { _rest, _restBrace, _curlFloor, _pumpRest, _pumpQuiet, _onFurniture, _pumpCurl, _limits, _clampRest, _limitSpring } from './arm-rod-rest.js';

export { ROD_ARM_KNOBS } from './arm-rod-knobs.js';
export { braceShare, braceFactor } from './arm-rod-rest.js';

/* A rod arm's body chain: the intent Arm keeps its programs and its chain, its chain's bends set the rod's rest shape, and the
   rod, with mass, water, and contact of its own, is where the arm is; it reaches the intent only through _feedback. */

/* Her arm numbers that get rod bodies from the ?rods flag: all of them when it is absent or 'all', else the listed ones
   (so 'none', or an empty list, gives none). */
export function rodArms(value, count = 8) {
  if (value == null || value.trim() === 'all') return Array.from({ length: count }, (_, i) => i);
  return [...new Set(value.split(',').map((v) => v.trim()).filter((v) => /^\d$/.test(v) && +v < count).map(Number))];
}

/* The drawn arm's radii at each of arm's points: the canon root on the authored taper to the authored tip. */
export function drawnRadii(arm, k, out = new Float64Array(arm.n)) {
  const ak = arm.knobs, L = arm.length, root = k.rootShare * ak.length;
  for (let i = 0; i < arm.n; i++) out[i] = ak.tipRadius + (root - ak.tipRadius) * Math.pow(Math.max(0, 1 - arm.arc0[i] / L), ak.taperPow);
  return out;
}

/* Arm `index`'s share of all her arms' mass, by drawn volume among `count` canon arms. */
export function armMassShare(index, armKnobs, k, count = 8) {
  const n = armKnobs.points, len = new Float64Array(n - 1), rad = new Float64Array(n), arc = new Float64Array(n), front = armKnobs.frontArms ?? [];
  const vol = (isFront) => {
    restArm(n, armKnobs.length * (isFront ? armKnobs.frontScale : 1), armKnobs.tipLenRatio, k.rootShare * armKnobs.length, armKnobs.tipRadius, armKnobs.taperPow, len, rad, arc);
    return armVolume(len, rad);
  };
  const vf = vol(true), vb = vol(false);
  let total = 0;
  for (let i = 0; i < count; i++) total += front.includes(i) ? vf : vb;
  return (front.includes(index) ? vf : vb) / total;
}

/* A node pushed out of a loose thing by d along unit n over h: the normal impulse j that stops their closing, split by
   the node's 3×3 inverse mass W (at 9i) and the thing's wt, and the node's own share of the push-out into out. */
export function splitPush(W, i, nx, ny, nz, d, h, wt, out) {
  const o = 9 * i, ax = W[o] * nx + W[o + 1] * ny + W[o + 2] * nz, ay = W[o + 3] * nx + W[o + 4] * ny + W[o + 5] * nz, az = W[o + 6] * nx + W[o + 7] * ny + W[o + 8] * nz;
  const den = nx * ax + ny * ay + nz * az + Math.max(0, wt), j = den > 0 && d > 0 && h > 0 ? d / h / den : 0;
  out[0] = ax * j * h; out[1] = ay * j * h; out[2] = az * j * h;
  return j;
}

/* What the rod puts on her through its root, into F and T (N, and N·m about node 0); with `hold`, less what its seals bore and
   their moments, since her patch spring already pulls her to that anchor. False if any of it is not finite. */
export function rootWrench(rod, hold, F, T) {
  const x = rod.x, f = rod.sF, rf = rod.rootForce, rt = rod.rootTorque;
  F[0] = rf[0]; F[1] = rf[1]; F[2] = rf[2]; T[0] = rt[0]; T[1] = rt[1]; T[2] = rt[2];
  // Every node's seal force, not only the sealed ones: a seal that broke inside the step still bore its share of it.
  if (hold) for (let i = 1; i <= rod.n; i++) {
    const o = 3 * i, fx = f[o], fy = f[o + 1], fz = f[o + 2];
    if (fx === 0 && fy === 0 && fz === 0) continue;
    const rx = x[o] - x[0], ry = x[o + 1] - x[1], rz = x[o + 2] - x[2];
    F[0] -= fx; F[1] -= fy; F[2] -= fz;
    T[0] -= ry * fz - rz * fy; T[1] -= rz * fx - rx * fz; T[2] -= rx * fy - ry * fx;
  }
  return Number.isFinite(F[0] + F[1] + F[2] + T[0] + T[1] + T[2]);
}

/* One tick of a reach aimed through its rod: off moves f of the way to the intent chain's grip point (I at o) less the rod's
   (X at o), never past max. Only the rod's own miss is fed back, so a target the program can't reach never winds it up. */
export function aimStep(off, I, X, o, f, max) {
  for (let c = 0; c < 3; c++) { const e = I[o + c] - X[o + c]; if (Number.isFinite(e)) off[c] += f * (e - off[c]); }
  const m = Math.hypot(off[0], off[1], off[2]);
  if (!(m <= max)) { const s = m > 0 && Number.isFinite(m) && max > 0 ? max / m : 0; off[0] *= s; off[1] *= s; off[2] *= s; }
  return off;
}

/* A grip's load L (N on the arm) shared between the two nodes of segment j, fr of the way along it. */
export function spreadLoad(ext, j, fr, L) {
  const f = Math.max(0, Math.min(1, fr)), o = 3 * j;
  for (let c = 0; c < 3; c++) { ext[o + c] += (1 - f) * L[c]; ext[o + 3 + c] += f * L[c]; }
}

export class RodArm {
  /* arm: the intent Arm; k: the rod knobs every rod arm shares; mass: this rod's kg; cap: the most its collision radius
     may be, so a root beside thinner neighbors on her crown never overlaps theirs (the drawn arm keeps the canon girth). */
  constructor(arm, k, mass, { cap = Infinity } = {}) {
    this.intent = arm;
    this.k = k;
    this.mass = mass;
    this.cap = Math.max(arm.knobs.tipRadius, cap);
    const n = this.n = arm.n;
    this.X = new Float64Array(n * 3);     // the body chain as it lies; contact works on it, then hands the change to the rod
    this.P = new Float64Array(n * 3);     // last tick's
    this.Q = new Float64Array(n * 3);     // where it last lay clear, which the swept check starts from
    this.rad = new Float64Array(n);       // collision, live; the drawn radius with the cap
    this.rad0 = new Float64Array(n);
    this.drawRad = new Float64Array(n);   // as drawn, live
    this.drawRad0 = new Float64Array(n);
    this.SK = new Float64Array((n - 1) * 3);
    this.lam = new Float64Array(n - 1).fill(1);
    this.D = null;                         // the view measures the roll from SK
    this.twist = null;
    this.rod = null;
    this.restGen = -1;
    this.stiff = 1;                       // the whole rod's bending, scaled (the bench's limp)
    this.grab = 0;                        // 0–1, how far the arm has firmed for a hold; gripping is set from outside
    this.gripping = false;
    this.coupled = false;                 // in the shared solve's care this tick (Arms sets it)
    this.started = false;
    this._fresh = true;
    this._first = true;
    this._resets = 0;
    this._touched = new Uint8Array(n);
    this._berth = new Float64Array(3 * n); // what berths account for in each node's correction this tick, kept off her bill
    this._hit = n;
    this._n = [0, 0, 0];
    this._q = [0, 0, 0, 1];
    this._f9 = new Float64Array(9);
    this._B = new Float64Array((n - 1) * 2);
    this._Bc = new Float64Array((n - 1) * 2);
    this._L = new Float64Array(n - 1);
    this._Ls = new Float64Array(n - 1);   // each joint's spring stiffness, fading
    this._s3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    this.clearStats = { capped: 0, pushed: 0, reverted: 0, folded: 0 };
    this.gatherW = 0;                     // how far the rest shape has let go of the chain for the relaxed one (arm-gather-core.js)
    this.restBraced = 0;                  // set from outside each tick (Arms.restBrace): 1 drapes on the rod's bends, 2 holds them
    this.travelling = false;              // set from outside each tick (Arms.underway)
    this._sync();
  }

  get knobs() { return this.intent.knobs; }
  get frame() { return this.intent.frame; }
  get valid() { return this.intent.valid; }
  get goal() { return this.intent.goal; }
  get gripAt() { return this.intent.gripAt; }
  get index() { return this.intent.index; }
  get length() { return this.intent.length; }
  get len0() { return this.intent.len0; }
  get arc0() { return this.intent.arc0; }

  /* A new rest geometry on the intent arm (a knob moved) builds the rod afresh along it. */
  _sync() {
    const arm = this.intent;
    if (this.restGen === arm.restGen) return;
    drawnRadii(arm, this.k, this.drawRad0);
    this.drawRad.set(this.drawRad0);
    for (let i = 0; i < this.n; i++) this.rad[i] = this.rad0[i] = Math.min(this.drawRad0[i], this.cap);
    // Its step() is the stock Rod's, so an arm the shared solve leaves out moves exactly as a plain rod would.
    this.rod = new CoupledRod({ len: arm.len0, rad: this.drawRad0, mass: this.mass }, this.k);
    this.restGen = arm.restGen;
    this.started = false;
    this._hold = null;
    this._resets = 0;
  }

  _rest(dt) { return _rest.call(this, dt); }

  get braceW() { return this._hold?.w ?? 0; }

  _restBrace(dt, level, rk) { return _restBrace.call(this, dt, level, rk); }
  _curlFloor(share, base) { return _curlFloor.call(this, share, base); }
  _pumpRest() { return _pumpRest.call(this); }
  _pumpQuiet(dt) { return _pumpQuiet.call(this, dt); }
  _onFurniture(world) { return _onFurniture.call(this, world); }
  _pumpCurl() { return _pumpCurl.call(this); }
  _limits() { return _limits.call(this); }
  _clampRest(B, L) { return _clampRest.call(this, B, L); }
  _limitSpring(B, L, dt, tw) { return _limitSpring.call(this, B, L, dt, tw); }

  /* After the intent arm's step: the root from its frame, the rest shape from its bends, then the rod's own step.
     ambient(x, y, z, out) is the water's velocity. */
  step(dt, ambient) {
    this.prepare(dt, ambient, false);
    this.commit();
  }

  /* step() up to the rod's own step. With join, a started rod skips that step and returns true: the shared solve
     (rod-coupler-core.js) steps it with her body, at the root frame _q built here, and commit() follows. */
  prepare(dt, ambient, join) {
    const arm = this.intent;
    this._joined = false;
    if (arm.valid === false) return false;
    this._sync();
    const rod = this.rod, F = arm.frame, q = frameQuat(F.u, F.v, F.d, this._q);
    // A root that jumped (a reset, a teleport) laid the intent chain afresh; dragged there, the rod would whip.
    if (arm._jumped) { this.started = false; this._ride = null; this._hold = null; }
    this._rest(dt);
    if (!this.started) {
      // On the intent chain as it lies, which its own contact has already laid clear at full length.
      rod.setRoot(F.p, q, true);
      rod.poseFromPoints(arm.X);
      this._fresh = true;
    } else if (dt > 0) {
      if (join) return (this._joined = true);
      rod.setRoot(F.p, q);
      rod.step(dt, ambient);
    }
    return false;
  }

  /* The rest of step() once the rod has stepped, alone or in the shared solve. */
  commit() {
    if (this.intent.valid === false) return;
    const rod = this.rod, resets = rod.resets ?? 0;
    // Either solve starts a non-finite rod over from its rest pose.
    if (resets !== this._resets) { this._resets = resets; this._fresh = true; }
    // A rod laid out afresh may lie inside something; that push-out is a placement, not a shove, so it leaves no speed.
    this._placed = this._fresh;
    if (this.started) this.P.set(this.X);
    this.X.set(rod.x);
    if (!this.started) this.P.set(this.X);
    this.Q.set(this.P);
    this._radii();
    // Arm-on-arm contact reads the sucker side before settle does, so it gets this tick's.
    this._frames();
    this._touched.fill(0);
    this._berth.fill(0);
    this._hit = this.n;
    this._first = true;
    this.started = true;
  }

  contact(world, body, last) { return contact.call(this, world, body, last); }
  _clear(world, body, S) { return _clear.call(this, world, body, S); }
  _clearSeg(i, world, body, S) { return _clearSeg.call(this, i, world, body, S); }
  _clearLate() { return _clearLate.call(this); }
  _cut(S, a, o, ra, rb, out) { return _cut.call(this, S, a, o, ra, rb, out); }
  _moveTo(i, world, body, x, y, z) { return _moveTo.call(this, i, world, body, x, y, z); }
  settle(dt, her, share) { return settle.call(this, dt, her, share); }
  _floorJoints(dt) { return _floorJoints.call(this, dt); }
  floorGrip(sdf, on) { return floorGrip.call(this, sdf, on); }

  _radii() {
    this.rod.radii(this.drawRad);
    // A segment squeezed shorter than girthFloor keeps that girth: contact did the squeezing, and up to 3× its girth (the
    // rod's own floor) would swell back into whatever squeezed it.
    const g = this.k.girthFloor > 0 ? 1 / Math.sqrt(this.k.girthFloor) : Infinity;
    for (let i = 0; i < this.n; i++) {
      this.drawRad[i] = Math.min(this.drawRad[i], this.drawRad0[i] * g);
      this.rad[i] = Math.min(this.drawRad[i], this.cap);
    }
  }

  /* Each segment's live stretch, and its sucker side from the rod's own frame, as poseFromBends lays it on the posed one. */
  _frames() {
    const rod = this.rod, X = this.X, F = this.intent.frame, f = this._f9, SK = this.SK, l0 = this.intent.len0;
    for (let j = 0; j < this.n - 1; j++) {
      const o = j * 3;
      this.lam[j] = len3(X[o + 3] - X[o], X[o + 4] - X[o + 1], X[o + 5] - X[o + 2]) / l0[j];
      rod.frame(j, f);
      const sx = F.cu * f[0] + F.cv * f[3], sy = F.cu * f[1] + F.cv * f[4], sz = F.cu * f[2] + F.cv * f[5], sl = len3(sx, sy, sz);
      if (sl > 1e-9) { SK[o] = sx / sl; SK[o + 1] = sy / sl; SK[o + 2] = sz / sl; }
    }
  }

  /* The contact this chain lay against this tick, as the intent arm's _feedback takes it. */
  get contactHold() { return { X: this.X, touched: this._touched, hit: this._hit }; }

  /* Seat the rod on the intent chain again, at rest. */
  reset() { this.started = false; this._ride = null; this._hold = null; this.rod.gripRate.fill(0); this.rod._gLive = false; }

  /* Ends a gesture's ride at once, without the fade a program taking the arm gets. */
  dropRide() { this._ride = null; }

  /* The same report as Arm.health, measured on the rod: lengths against its rest stretch, bends against the intent's limits. */
  health() {
    const X = this.X, rod = this.rod, lim = this.intent.lim, n = this.n;
    let nan = 0, lenErr = 0, bend = 0, over = -Infinity, smax = 0, smin = Infinity, px = 0, py = 0, pz = 0;
    for (let i = 0; i < X.length; i++) if (!Number.isFinite(X[i])) nan++;
    for (let j = 0; j < n - 1; j++) {
      let dx = X[j * 3 + 3] - X[j * 3], dy = X[j * 3 + 4] - X[j * 3 + 1], dz = X[j * 3 + 5] - X[j * 3 + 2];
      const l = len3(dx, dy, dz), want = rod.len0[j] * rod.lam[j];
      lenErr = Math.max(lenErr, Math.abs(l - want) / want);
      if (l > 1e-12) { dx /= l; dy /= l; dz /= l; }
      if (j > 0) {
        const b = Math.acos(Math.max(-1, Math.min(1, dx * px + dy * py + dz * pz)));
        bend = Math.max(bend, b); over = Math.max(over, b - lim[j]);
      }
      px = dx; py = dy; pz = dz;
      smax = Math.max(smax, this.lam[j]); smin = Math.min(smin, this.lam[j]);
    }
    let tmax = 0;
    for (let j = 0; j < n - 1; j++) tmax = Math.max(tmax, Math.abs(this.intent.twist[j]));
    return { nan, lenErr, bend, bendOver: over, stretchMax: smax, stretchMin: smin, twistMax: tmax };
  }

  /* J of motion in the rod: its nodes' kinetic energy. */
  kinetic() {
    const rod = this.rod, v = rod.v;
    let e = 0;
    for (let i = 0; i <= rod.n; i++) e += 0.5 * rod.mN[i] * (v[3 * i] ** 2 + v[3 * i + 1] ** 2 + v[3 * i + 2] ** 2);
    return e;
  }
}
