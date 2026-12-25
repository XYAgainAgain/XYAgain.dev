import { span } from './brain-act-core.js';

/* One approach, then Amira stays and watches; Julia may leave at any time and is never followed. */
export function _company(job, dt) {
  const k = this.knobs, e = this._entryOf(job.target);
  if (!e || e.removed) return this._report(job, { unreachable: true }, 'nobody there');
  if (!this.brain.world.julia?.within) return this._visitEnd(job, e, 'she left');
  if (job.phase === 'go') {
    if (this._dist(e) <= k.visitR) { this._stopTrip(true); return this._phase(job, 'stay'); }
    job.spot ??= this._visitSpot(e);
    const s = job.spot ? this._travel(job, job.spot, null, k.visitTrip) : 'unreachable';
    // From wherever the trip ends, she can still watch.
    if (s !== 'going' && s !== 'wait') this._phase(job, 'stay');
    return;
  }
  if (this._flying()) return;
  this._track(job, e);
  job.look ??= [0, 0, 0];
  this._pointOf(e, job.look);
  if (!this.turn && !this.jolt && this.pose.focus?.point !== job.look) this.pose.attend(job.look);
  this._engage('company');
  job.stayed = (job.stayed ?? 0) + dt;
  job.stayFor ??= span(this.rng, k.visitFor);
  this._visitTouch(job, e);
  if (job.stayed >= job.stayFor && !job.arms.length) this._visitEnd(job, e, 'a good visit');
}

export function _visitSpot(e) {
  const c = this.pose.center, p = this._pointOf(e, [0, 0, 0]), from = Math.atan2(c[2] - p[2], c[0] - p[0]);
  for (const off of [0, 0.6, -0.6, 1.2, -1.2]) {
    const q = [p[0] + this.knobs.visitOut * Math.cos(from + off), 0, p[2] + this.knobs.visitOut * Math.sin(from + off)];
    if (this._open(q)) return q;
  }
  return null;
}

/* One slow touch per visit, only while Julia is holding still. */
export function _visitTouch(job, e) {
  const k = this.knobs, A = this.arms;
  if (job.arms.length) {
    if (this._touchingAny(job, e)) { job.touched = true; job.feltAt ??= this.time; }
    const felt = job.feltAt != null && this.time - job.feltAt >= k.tapHold;
    if (!felt && !this._tipped() && this.time - job.reachAt < k.touchWait && this._armsOn(job, e)) return;
    for (const a of job.arms) if (A.episodes[a]?.toy === e) A.dropToy(a, 'a touch only');
    this._freeArms(job.id);
    job.arms = [];
    return;
  }
  if (job.reachAt != null || job.stayed < (job.touchAt ?? k.visitTouchAt) || this.host.julia.mind.mode !== 'hold' || this._tipped()) return;
  const [a] = this._best(this._pointOf(e, this._p), 'attend', 1, true, e);
  if (a === undefined || !A.claim(a, 'attend')) return;
  job.touchAt = job.stayed + 1;
  if (!A.reachToy(a, e, { speed: k.slow, hold: k.tapHold })) { A.unclaim(a, 'attend'); return; }
  job.reachAt = this.time;
  this._mark(a, job.id, 'attend', e);
  job.arms = [a];
  this._note(job, 'touch', `arm ${a}`);
}

export function _visitEnd(job, e, why) {
  const k = this.knobs, stayed = job.stayed ?? 0;
  this._stopTrip(true);
  for (const a of job.arms) if (this.arms.episodes[a]?.toy === e) this.arms.dropToy(a, 'a touch only');
  this._freeArms(job.id);
  this._engage(null);
  if (stayed < k.visitMin) return this._report(job, { done: 'left' }, why);
  this.stats.visits++;
  const varied = 0.35 + 0.35 * Math.min(1, job.moved / k.visitMoved) + (job.touched ? 0.15 : 0);
  return this._report(job, { done: 'success', outcome: { varied, completed: 1 } }, why);
}
