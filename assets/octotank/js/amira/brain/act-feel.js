import { FEEL_KNOBS, feelPath, holdNeed, pinTo, followTo } from '../arms/arm-feel-core.js';

/* Each function runs with the BrainAct as this. */

/* The coil carries the thing up toward her left eye, turns it across her view until she knows it, and sets it back down
   where it lay, the arm still wrapped; a coil the arm loses goes on as the eye hold's reaches. */
export function _coilLift(job, e, E, dt) {
  const k = this.knobs, A = this.arms, F = job.feel, g = F.goal, L = FEEL_KNOBS;
  if (A.arms[E.a].goal !== g) { E.coil = false; E.stage = 'start'; E.at = this.time; return this._eyeStage(job, e, E.a); }
  A.keepGrip(E.a);
  const want = E.stage === 'down' ? [0, L.setDown, 0] : E.stage === 'turn' ? [E.to[0] + E.side[0] * k.eyeTwist, E.to[1], E.to[2] + E.side[2] * k.eyeTwist] : E.to;
  if (this._coilStep(F, E, want, dt)) E.held ??= this.time;
  if (E.held === null) return;
  if (E.stage === 'up' && this.time - E.held >= k.eyeHold) { E.stage = 'turn'; E.held = null; return; }
  if (E.stage === 'turn' && this.time - E.held >= 1) {
    const known = this._explored(job.target) && job.handled >= k.handleMin;
    if (!known && job.handled < k.handleMax && ++E.turns < k.bouts) { E.stage = 'up'; E.held = null; return; }
    E.stage = 'down'; E.held = null; return;
  }
  if (E.stage !== 'down') return;
  this._boutEnd(job, e);
  if (A.episodes[E.a]?.toy === e) A.dropToy(E.a, 'set down');
  this._freeArms(job.id);
  job.eye = null;
  return this._phase(job, 'release');
}

/* Moves a coil's thing toward offset `want` from where it lay, at liftSpeed; true once there. */
export function _coilStep(F, E, want, dt) {
  const g = F.goal, o = E.off, dx = want[0] - o[0], dy = want[1] - o[1], dz = want[2] - o[2], d = Math.hypot(dx, dy, dz), step = FEEL_KNOBS.liftSpeed * dt;
  if (d > step) { o[0] += dx * step / d; o[1] += dy * step / d; o[2] += dz * step / d; }
  else { o[0] = want[0]; o[1] = want[1]; o[2] = want[2]; }
  const c = this._fc ??= [0, 0, 0];
  c[0] = E.c0[0] + o[0]; c[1] = E.c0[1] + o[1]; c[2] = E.c0[2] + o[2];
  followTo(F.pin, g.pts, g.nrm, F.lead, c, E.q0);
  followTo(F.face, g.face, this._fn ??= [0, 0, 0], 0, c, E.q0);
  // The arm up to the coil swings with it; a lead left lying pins the coil in place.
  for (let i = 0; i < F.lead; i++) for (let j = 0; j < 3; j++) g.pts[i * 3 + j] = E.lead0[i * 3 + j] + o[j] * (i + 1) / F.lead;
  return d <= step;
}

/* Arm a coils on around e from its touch, tasting as it goes, until `want` segments (or all the coil covers) seal with a
   grip: 'hold', 'wait', 'failed' after `max` s, or null before a touch it can coil from while the reach still runs. */
export function _feel(job, e, a, want, max) {
  const A = this.arms, F = job.feel;
  if (!F) {
    if (!this._touching(a, e)) return null;
    // A touch nearer the root than the coil's zone waits while the reach is still bringing the arm's outer part on.
    if (this._distalTouch(a, e) < 0 && this._armsOn(job, e) && this._in(job) < this.knobs.gripWait) return null;
    if (A.episodes[a] && A.episodes[a].toy !== e) A.dropToy(a, 'not the one she feels');
    const w = this._wrapAround(a, e);
    job.feel = { a, at: this.time, need: holdNeed(w?.cover ?? 1, want) };
    if (w && A.wrap(a, w.path)) {
      // Its suckers turn into the thing at the coil's middle, not the lead's.
      const g = A.arms[a].goal, m = w.mid * 3, wf = g.k.wrapFace;
      g.k = { ...g.k, wrapMid: FEEL_KNOBS.mid, wrapTip: FEEL_KNOBS.tip };
      this._raise(a, w.from);
      g.mid = w.mid; g.from = w.from; g.face[0] = g.pts[m] - g.nrm[m] * wf; g.face[1] = g.pts[m + 1] - g.nrm[m + 1] * wf; g.face[2] = g.pts[m + 2] - g.nrm[m + 2] * wf;
      this._mark(a, job.id, 'held', e);
      if (w.lies) { this.stats.flatFeels++; this._note(job, 'feel', `as it lies, ${w.cover} segments`); }
      else { this.stats.wraps++; this._note(job, 'wrap', `${w.cover} segments`); }
      const c = this._pointOf(e, [0, 0, 0]), q = this._turnOf(e, [0, 0, 0, 1]);
      Object.assign(job.feel, { goal: g, lead: w.lead, pin: pinTo(g.pts, g.nrm, w.lead, g.count, c, q), face: pinTo(g.face, [0, 1, 0], 0, 1, c, q) });
    }
    else { this.stats.flatFeels++; this._note(job, 'feel', 'no wrap'); }
    A.feel(a, e); (this._felt ??= new Uint8Array(this.n))[a] = 1;
    job.feel.touch = this.time;
    return 'wait';
  }
  // A refusal needs no handling: an ignore wears off inside feelMax, and a recoiling taste's reflex takes the arm.
  A.feel(a, e);
  if (this._touching(a, e)) F.touch = this.time;
  // A feel whose arm was taken or that lost touch gives up now, not at its timeout.
  const lost = (F.goal && A.arms[a].goal !== F.goal && !this._recoiled(job)) || this.time - F.touch > FEEL_KNOBS.lost;
  // The coil rides the thing as it rolls or is nudged, so the arm stays on it.
  if (F.goal && A.arms[a].goal === F.goal) {
    const g = F.goal, c = this._pointOf(e, this._fc ??= [0, 0, 0]), q = this._turnOf(e, this._fr ??= [0, 0, 0, 1]);
    followTo(F.pin, g.pts, g.nrm, F.lead, c, q);
    followTo(F.face, g.face, this._fn ??= [0, 0, 0], 0, c, q);
  }
  // An episode's end frees the claim, so the coordinator reclaims the arm to keep its wrap.
  if (A.owner[a] === 'idle' && this.mine[a] === job.id) A.claim(a, 'held');
  const ep = A.episodes[a], sealed = this._sealedOn(a, e);
  if (!lost && ep?.h && ep.toy === e && sealed >= F.need) { this.stats.feelHolds++; this.stats.feelSegs += sealed; return 'hold'; }
  if (!lost && this.time - F.at < max) return 'wait';
  this._raise(a, -1);
  this.stats.liftFails++;
  this._note(job, 'wrap', `held ${sealed} of ${F.need}`);
  return 'failed';
}

/* Arm a's joints from `from` on may bend to FEEL_KNOBS.raise while it coils; -1 puts them back. */
export function _raise(a, from) {
  const arm = this.arms.arms[a], R = arm.limRaise;
  if (from < 0 && !this._raised?.[a]) return;
  // A fetch holding the arm writes its folds here, so they stay.
  if (from >= 0 || arm.goal?.kind !== 'fetch') for (let j = 0; j < arm.n; j++) R[j] = from >= 0 && j >= from ? FEEL_KNOBS.raise : 0;
  arm._raised = true;
  (this._raised ??= new Uint8Array(this.n))[a] = from >= 0 ? 1 : 0;
}

/* Arm a's most distal segment touching e inside the coil's zone, or -1. */
export function _distalTouch(a, e) {
  const A = this.arms, S = A.S, arm = A.arms[a], from = FEEL_KNOBS.zone * arm.length;
  for (let i = S - 1; i >= 0 && arm.arc0[i + 1] >= from; i--) if (A.touchKind[a * S + i] === 2 && A.touchEntry[a * S + i] === e) return i;
  return -1;
}

/* The coil's path from arm a's most distal touch on e, or the arm's touching shape when no coil fits; null off e. */
export function _wrapAround(a, e) {
  const A = this.arms, S = A.S, arm = A.arms[a], X = A.bodies[a].X, j = this._distalTouch(a, e);
  const li = A.loose.indexOf(e);
  if (li < 0) return null;
  if (j < 0) return this._asItLies(a, e);
  const g = a * S + j, s = [A.touchP[g * 3], A.touchP[g * 3 + 1], A.touchP[g * 3 + 2]], n = [A.touchN[g * 3], A.touchN[g * 3 + 1], A.touchN[g * 3 + 2]];
  const i0 = Math.min(j, arm.n - 2), t = [X[i0 * 3 + 3] - X[i0 * 3], X[i0 * 3 + 4] - X[i0 * 3 + 1], X[i0 * 3 + 5] - X[i0 * 3 + 2]];
  // The lead runs along her arm's intent chain to the touching segment, so the coil starts where the arm meets the thing.
  const lead = arm.X.subarray(3, (i0 + 1) * 3);
  const all = A.allSdf, sdf = A.sdf, q = this._fq ??= [0, 0, 0], at = A._looseAt + li;
  A.world.unfocus();
  // The thing itself and the furniture, never another toy, so the wrap ends where it meets the floor.
  const dist = (x, y, z, out) => { const d = all.distanceTo(at, x, y, z, out), f = sdf.distance(x, y, z, q); if (f < d) { out[0] = q[0]; out[1] = q[1]; out[2] = q[2]; return f; } return d; };
  const r0 = arm.contactRad0 ?? arm.rad0, L = arm.length;
  return feelPath(dist, lead, i0, s, n, t, arm.arc0[i0] + arm.len0[i0] / 2, { length: L, arc0: arm.arc0, lim: arm.lim, rad: (x) => r0[Math.max(0, Math.min(arm.n - 1, Math.round((x / L) * (arm.n - 1))))] })
    ?? this._asItLies(a, e);
}

/* A thing too small or too awkward to coil around: the arm keeps the shape it touches it with, and carries that. */
export function _asItLies(a, e) {
  const A = this.arms, S = A.S, arm = A.arms[a];
  let j = -1, cover = 0;
  for (let i = 0; i < S; i++) if (A.touchKind[a * S + i] === 2 && A.touchEntry[a * S + i] === e) { j = i; cover++; }
  if (j < 0) return null;
  const count = arm.n - 1, pts = Float64Array.from(arm.X.subarray(3, arm.n * 3)), nrm = new Float64Array(count * 3), g = (a * S + j) * 3;
  for (let i = 0; i < count; i++) nrm.set(A.touchN.subarray(g, g + 3), i * 3);
  return { path: { pts, nrm, count }, cover, mid: Math.min(j, count - 1), from: j, lead: j, lies: true };
}

/* The reach's manner, meeting the thing out along the arm when it is to wrap it. */
export function _feelReach(job, wrap) {
  const m = this._manner(job);
  return wrap && this.knobs.feel ? { ...m, contactArc: FEEL_KNOBS.arc } : m;
}

export function _sealedOn(a, e) {
  const A = this.arms, S = A.S, bank = A.banks[a];
  let n = 0;
  for (let j = 0; j < S; j++) if (A.touchKind[a * S + j] === 2 && A.touchEntry[a * S + j] === e && bank.segSealed[j] > 0) n++;
  return n;
}
