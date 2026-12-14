import { FEEL_KNOBS } from '../arms/arm-feel-core.js';

/* Each function runs with the BrainAct as this. */

export const LOWER = -2;   // mine[] for the arm setting a looked-at thing back down between goals

export function _carryArm(e) {
  const C = this.loco?.carryMode;
  if (C && e) for (let a = 0; a < this.n; a++) if (C.job[a]?.toy === e) return a;
  return -1;
}

/* Lets go of e: at once on the floor or when `now`, but a thing she carries in a swim or hop stays held until she lands.
   true if something was let go, false if nothing held it, 'later' when it waits for the landing. */
export function _putDown(e, now = false) {
  if (!e) return false;
  if (!now && this.keepOn && this._flying() && this._carryArm(e) >= 0) {
    if (this.setDown && this.setDown.e !== e) this._landedSetDown(true);
    this.setDown ??= { e, at: this.time };
    return 'later';
  }
  if (this.setDown?.e === e) this.setDown = null;
  return this._letGoOf(e);
}

/* The thing held through a switch goes down once she lands, its carry ends, landWait runs out, or `now`. */
export function _landedSetDown(now = false) {
  const S = this.setDown;
  if (!S) return;
  if (!now && this._flying() && this._carryArm(S.e) >= 0 && this.time - S.at < this.knobs.landWait) return;
  this.setDown = null;
  if (this._letGoOf(S.e)) this.stats.putDowns++;
}

/* The thing in job's eye hold goes to a lowering, which waits for the next goal unless told otherwise. */
export function _lowerFrom(job) {
  const E = job.eye, e = this._entryOf(job.target);
  job.eye = null;
  const ep = E && e && this.arms.episodes[E.a];
  if (!ep?.h || ep.toy !== e) return;
  this._endLower(true);
  // A coil sets its thing down in the coil; a tip reach would unwind it and drop the thing.
  const coil = E.coil && job.feel?.goal && this.arms.arms[E.a].goal === job.feel.goal ? { F: job.feel, E } : null;
  this.lowering = { a: E.a, e, to: [E.p0[0], E.p0[1] + 0.01, E.p0[2]], coil, wait: true, sent: false, at: this.time, up0: this.mantle.up(this._up)[1] };
  this.mine[E.a] = LOWER;
}

/* Each tick: a lowering no longer waiting reaches its thing back down where she picked it up, then lets go. A tip lets
   go at once, and a snack pauses it as it does a step. */
export function _lower(dt) {
  const L = this.lowering, A = this.arms, k = this.knobs, ep = L && A.episodes[L.a];
  if (!L) return;
  if (!(ep?.h && ep.toy === L.e) || this._tipped() || this._up[1] < L.up0 - k.tipDrop) return this._endLower(true);
  if (L.wait) return;
  if (k.marks && (this.plucked || this.time - this.mealAt < k.snackPause)) { L.at += dt; return; }
  if (L.coil) {
    if (A.arms[L.a].goal !== L.coil.F.goal) return this._endLower(true);
    A.keepGrip(L.a);
    if (this._coilStep(L.coil.F, L.coil.E, [0, FEEL_KNOBS.setDown, 0], dt)) this._endLower(true);
    return;
  }
  if (!L.sent) { L.sent = true; L.at = this.time; if (A.reach(L.a, L.to, { speed: k.slow, hold: 0.3 })) this._mark(L.a, LOWER, 'held', L.e); }
  const g = A.arms[L.a].goal;
  if (g && this._ours(L.a, g) && this.time - L.at < k.stageMax) return;
  this._endLower(true);
}

export function _endLower(drop) {
  const L = this.lowering;
  if (!L) return;
  this.lowering = null;
  if (drop && this.arms.episodes[L.a]?.toy === L.e) this.arms.dropToy(L.a, 'put down');
  if (this.mine[L.a] === LOWER) this._release(L.a);
}

/* Release hook for a held goal: her arms let go of its target, and true once none holds it. A thing she carries in
   flight is put down after the landing, and the release is answered then. */
export function _released(R) {
  if (!this.knobs.on) return true;
  const e = this._entryOf(R.target), r = this._putDown(e);
  this._freeArms(R.id);
  return r !== 'later' && (!e || !this._anyOn(e));
}

/* Every grip on e let go (a carry ended first), but the lowering's, which only _endLower ends; true if any was. */
export function _letGoOf(e) {
  const A = this.arms, C = this.loco?.carryMode;
  if (!e) return false;
  let n = 0;
  for (let a = 0; a < this.n; a++) {
    if (A.episodes[a]?.toy !== e || (a === this.lowering?.a && e === this.lowering.e)) continue;
    if (C?.job[a]) C.letGo(a); else A.dropToy(a, 'put down');
    n++;
  }
  return n > 0;
}
