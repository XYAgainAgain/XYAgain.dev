import { pastSpot } from './brain-act-core.js';

/* Each function runs with the BrainAct as this. */

// Grip, stow, carry home, and set down beside the den (Section 14), judged by her grip and where the thing lies. A carry
// that fails puts it down and ends failed: unreachable discounts play on the thing as well.

export function _keep(job) {
  const k = this.knobs, e = this._entryOf(job.target), C = this.loco.carryMode;
  if (!e) return this._report(job, { unreachable: true }, 'no such thing');
  switch (job.phase) {
    case 'go': return this._approach(job, e, 'look');
    case 'side': return this._side(job, e);
    case 'look': if (this._looked(job, e)) this._phase(job, 'grip'); return;
    case 'grip': {
      const a = this._gripOn(e);
      if (a >= 0) return this._stow(job, e, a);
      if (!job.sent) { this._sendStep(job, e, 'held', k.handleHold, this._arms(job)); job.boutTouched = 0; return; }
      this._touchingAny(job, e);
      if (this._armsOn(job, e) && this._in(job) < k.touchWait) return;
      if (!this._armsOn(job, e) && this._recoiled(job)) { job.sent = false; return; }
      return this._fail(job, 1, job.boutTouched ? 'no grip' : 'no touch');
    }
    case 'home': {
      if (!this._carrying(job, e)) { this._stopTrip(true); this.stats.drops++; return this._fail(job, 1, 'dropped'); }
      // A load can roll her on the floor; in a swim or hop her attitude is the flight's, so the guard waits for the floor.
      if (!this._flying() && this._tipped()) { this._stopTrip(true); if (this._dropCarry(job, e)) this.stats.putDowns++; return this._fail(job, 1, 'tipping'); }
      // The stowed thing rides wherever her arm holds it, so where it lies decides when she sets it down, not where she is.
      const d = this._denPoint(), p = this._pointOf(e, this._p);
      if (Math.hypot(p[0] - d[0], p[2] - d[2]) <= k.setR) { this._stopTrip(true); return this._phase(job, 'set'); }
      const s = this._travel(job, job.home, null, k.homeMax);
      if (s === 'arrived' && !job.past) { job.past = true; job.home = pastSpot(d, p, k); return; }
      if (s === 'arrived') { this._stopTrip(true); return this._phase(job, 'set'); }
      if (s === 'unreachable' || s === 'blocked' || s === 'gone') { if (this._dropCarry(job, e)) this.stats.putDowns++; return this._report(job, { done: 'failed' }, `home ${s}`); }
      return;
    }
    case 'set': {
      // A set-down called mid-flight waits for the landing.
      if (this._flying()) { job.at = this.time; return; }
      if (!job.letGo) { this._dropCarry(job, e); job.letGo = true; }
      if (this._in(job) < k.settleFor) return;
      if (!this.host.denHas(job.target)) { job.letGo = false; return this._fail(job, 1, 'rolled away'); }
      const was = !!this.brain.know.things.get(job.target)?.kept;
      this.watches.set(job.target, { id: job.target, p: this._pointOf(e, [0, 0, 0]), still: 0, waited: 0, until: Infinity, changed: !was });
      this.stats.keeps++;
      return this._report(job, { done: 'success' }, was ? 'brought back' : 'kept');
    }
  }
}

/* Stows arm a's grip on e in the tick it is found, and holds that carry job by identity: a grip that changed hands
   since is never carried home. A stow that carries e (a keep taken up again mid-flight) stays as it is. */
export function _stow(job, e, a) {
  const C = this.loco.carryMode, cur = C.job[a];
  for (const b of job.arms) if (b !== a) this._release(b);
  if (!(cur?.kind === 'stow' && cur.toy === e) && !C.stow(a, { force: true })) { if (this._letGoOf(e)) this.stats.putDowns++; return this._fail(job, 1, 'no stow'); }
  if (this.setDown?.e === e) this.setDown = null;
  // The stow owns the arm and its claim from here; letting go goes through the carry.
  this._forget(a);
  job.arms = []; job.carry = a; job.carryJob = C.job[a];
  this.stats.stows++;
  job.home = this._denPoint(); job.past = false;
  return this._phase(job, 'home');
}

export function _gripOn(e) {
  const A = this.arms;
  for (let a = 0; a < this.n; a++) if (A.episodes[a]?.h && A.episodes[a].toy === e && a !== this.lowering?.a) return a;
  return -1;
}

export function _carrying(job, e) {
  const j = this.loco.carryMode?.job[job.carry], ep = this.arms.episodes[job.carry];
  return !!j && j === job.carryJob && j.toy === e && !!ep?.h && ep.toy === e;
}

/* Ends this keep's carry job, then any other grip on e; true if anything was let go. */
export function _dropCarry(job, e) {
  const C = this.loco.carryMode, own = !!job.carryJob && C?.job[job.carry] === job.carryJob;
  if (own) C.letGo(job.carry);
  job.carryJob = null;
  return this._letGoOf(e) || own;
}

/* Section 11's survival check, one per placed thing, from where it comes to rest: one at her den and within stayR
   of that spot `survive` s later counts; one that leaves the den or that spot first fell. */
export function _survival(dt) {
  for (const W of this.watches.values()) this._survive(W, dt);
}

export function _survive(W, dt) {
  const k = this.knobs, e = this._entryOf(W.id), p = e ? this._pointOf(e, this._q) : null;
  const d = p ? Math.hypot(p[0] - W.p[0], p[1] - W.p[1], p[2] - W.p[2]) : Infinity;
  const home = !!p && this.host.denHas(W.id);
  if (W.until === Infinity && home) {
    // At rest once it moves under 1 cm/s for half a second; after three settleFor it counts from wherever it is.
    W.still = d < 0.01 * dt ? W.still + dt : 0;
    W.p[0] = p[0]; W.p[1] = p[1]; W.p[2] = p[2];
    if (W.still < 0.5 && (W.waited += dt) < k.settleFor * 3) return;
    W.until = this.time + k.survive;
    return;
  }
  const fell = !home || d > k.stayR;
  if (!fell && this.time < W.until) return;
  this.watches.delete(W.id);
  this.stats[fell ? 'fell' : 'survived']++;
  this.brain.report({ result: { id: `keep:${W.id}`, survived: !fell, changed: W.changed } });
}
