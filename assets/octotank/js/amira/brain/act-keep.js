import { pastSpot } from './brain-act-core.js';

// Failed carries return done:'failed' rather than unreachable so play value isn't discounted.

export function _keep(job, dt) {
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
      // Defer tip check while flying because flight controls attitude.
      if (!this._flying() && this._tipped()) { this._stopTrip(true); if (this._dropCarry(job, e)) this.stats.putDowns++; return this._fail(job, 1, 'tipping'); }
      const d = this._denPoint(), p = this._pointOf(e, this._p);
      if (Math.hypot(p[0] - d[0], p[2] - d[2]) <= k.setR) { this._stopTrip(true); return this._phase(job, 'set'); }
      const s = this._travel(job, job.home, null, k.homeMax);
      if (s === 'arrived' && !job.past) { job.past = true; job.home = pastSpot(d, p, k); return; }
      if (s === 'arrived') { this._stopTrip(true); return this._phase(job, 'set'); }
      if (s === 'unreachable' || s === 'blocked' || s === 'gone') { if (this._dropCarry(job, e)) this.stats.putDowns++; return this._report(job, { done: 'failed' }, `home ${s}`); }
      return;
    }
    case 'set': {
      if (this._flying()) { job.at = this.time; return; }
      if (!job.letGo) { this._dropCarry(job, e); job.letGo = true; job.rest = null; job.still = 0; }
      // Require 0.5 s < 1 cm/s; gaps > 1.5·dt reset count instead of averaging.
      const p = this._pointOf(e, this._q), r = job.rest ??= [NaN, NaN, NaN], gap = this.time - (job.restAt ?? -Infinity);
      job.still = gap < dt * 1.5 && Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]) < 0.01 * gap ? job.still + gap : 0;
      r[0] = p[0]; r[1] = p[1]; r[2] = p[2]; job.restAt = this.time;
      if (job.still < 0.5) return;
      if (!this.host.denHas(job.target)) { job.letGo = false; return this._fail(job, 1, 'rolled away'); }
      const was = !!this.brain.know.things.get(job.target)?.kept;
      this.watches.set(job.target, { id: job.target, p: [p[0], p[1], p[2]], still: job.still, waited: 0, until: Infinity, changed: !was, by: job.id });
      this.stats.keeps++;
      return this._report(job, { done: 'success' }, was ? 'brought back' : 'kept');
    }
  }
}

/* Tracks carryJob by identity; preserves existing mid-flight stow for e. */
export function _stow(job, e, a) {
  const C = this.loco.carryMode, cur = C.job[a];
  for (const b of job.arms) if (b !== a) this._release(b);
  if (!(cur?.kind === 'stow' && cur.toy === e) && !C.stow(a, { force: true })) { if (this._letGoOf(e)) this.stats.putDowns++; return this._fail(job, 1, 'no stow'); }
  if (this.setDown?.e === e) this.setDown = null;
  // Carry owns the arm from here; clear coordinator tracking.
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

export function _dropCarry(job, e) {
  const C = this.loco.carryMode, own = !!job.carryJob && C?.job[job.carry] === job.carryJob;
  if (own) C.letGo(job.carry);
  job.carryJob = null;
  return this._letGoOf(e) || own;
}

export function _survival(dt) {
  for (const W of this.watches.values()) this._survive(W, dt);
}

export function _survive(W, dt) {
  const g = this.brain.goal;
  if (g?.phase === 'go' && g.target === W.id && g.id !== W.by) return end.call(this, W, 'used');
  const k = this.knobs, e = this._entryOf(W.id), p = e ? this._pointOf(e, this._q) : null;
  const d = p ? Math.hypot(p[0] - W.p[0], p[1] - W.p[1], p[2] - W.p[2]) : Infinity;
  const home = !!p && this.host.denHas(W.id);
  if (W.until === Infinity && home) {
    // Settle at < 1 cm/s for 0.5 s, or timeout after 3 × settleFor.
    W.still = d < 0.01 * dt ? W.still + dt : 0;
    W.p[0] = p[0]; W.p[1] = p[1]; W.p[2] = p[2];
    if (W.still < 0.5 && (W.waited += dt) < k.settleFor * 3) return;
    W.until = this.time + k.survive;
    return;
  }
  const fell = !home || d > k.stayR;
  if (!fell && this.time < W.until) return;
  end.call(this, W, fell ? 'fell' : 'survived');
}

function end(W, how) {
  this.watches.delete(W.id);
  this.stats[how]++;
  this.brain.report({ result: { id: `keep:${W.id}`, survived: how === 'survived', used: how === 'used', changed: W.changed } });
}

/* Updates stash berths: kept den items and survival watches, excluding an active target until its keep releases it. */
export function _stash() {
  const S = this.arms.stash, out = this._stashed ??= [];
  if (!S) return;
  out.length = 0;
  if (this._on && this.keepOn) {
    const g = this.brain.goal?.phase === 'go' ? this.brain.goal : null, J = this.job, K = this.brain.know.things;
    const busy = g && !(J?.id === g.id && J.kind === 'keep' && J.letGo) ? g.target : null;
    for (const [id, i] of this.host.toyAt) if (id !== busy && (this.watches.has(id) || (J?.letGo && J.target === id) || (K.get(id)?.kept && this.host.denHas(id)))) out.push(this.toys[i]);
  }
  S.set(out);
}
