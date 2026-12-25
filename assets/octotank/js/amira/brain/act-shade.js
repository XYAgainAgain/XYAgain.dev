import { TANK } from '../../config.js';
import { span } from './brain-act-core.js';

const FLINCH = -3;   // mine[] tag

/* Out to the shade, in under it, then a doze there, or a hide until she calms down. */
export function _shelter(job, dt) {
  const k = this.knobs, S = this.host.shade, c = this.pose.center, spooked = this.brain.spooked;
  if (spooked && !job.spooked) {
    job.spooked = true; job.stayFor = null; job.stayed = 0;
    if (job.phase === 'go' || !S.hides(job.spot)) { this._stopTrip(true); job.spot = null; job.lying = false; job.tucks = 0; this._phase(job, 'go'); }
  }
  const hurry = spooked ? this.brain.T.urgency.retreat : null;
  if (job.phase === 'go') {
    job.spot ??= S.pick(spooked);
    if (!job.spot) return this._report(job, { unreachable: true }, 'nowhere dark');
    if (!this.trip && (job.spot.den || S.dim) && Math.hypot(c[0] - job.spot.p[0], c[2] - job.spot.p[2]) < k.tuckedR) return this._phase(job, 'lie');
    const s = this._travel(job, job.spot.door, hurry);
    if (s === 'arrived') return this._phase(job, 'tuck');
    if (s === 'unreachable' || s === 'blocked') return this._nextShade(job, `shade ${s}`);
    return;
  }
  if (this._flying()) return;
  const p = job.spot.p;
  if (job.phase === 'tuck') {
    // Trips end short of a spot, and a swim coasts past it, so a slow crawl finishes the job.
    if (!this.trip && this._in(job) < k.tuckWait) return;
    if (this.trip || Math.hypot(c[0] - p[0], c[2] - p[2]) > k.tuckR) {
      const s = this._travel(job, p, hurry, k.tuckMax, k.tuckR);
      if (s === 'going' || s === 'wait') return;
    }
    return this._phase(job, 'lie');
  }
  job.lying = true;
  job.out = (job.spot.den ? this.host.inDen : S.dim) ? 0 : (job.out ?? 0) + dt;
  if (job.out > k.restOut) {
    job.lying = false; job.out = 0;
    job.tucks = (job.tucks ?? 0) + 1;
    return job.tucks < k.tucks ? this._phase(job, job.spot.den ? 'go' : 'tuck') : this._nextShade(job, 'no fit');
  }
  job.stayed = (job.stayed ?? 0) + dt;
  job.stayFor ??= spooked ? k.shelterFor : span(this.rng, k.lazeFor);
  if (job.stayed < job.stayFor) return;
  if (spooked) this.stats.retreats++; else this.stats.dozes++;
  return this._report(job, { done: 'success' }, spooked ? 'calm again' : 'a doze in the shade');
}

export function _nextShade(job, why) {
  if (!job.spot.den) this.host.shade.refuse(job.spot);
  if (job.spot.den || ++job.misses >= 3) return this._report(job, { unreachable: true }, why);
  this._note(job, 'next shade', why);
  job.spot = null; job.yields = 0; job.tucks = 0;
  return this._phase(job, 'go');
}

/* A start turns her eyes to it, and one she didn't see coming pulls her near arms in first. */
export function _startles(why) {
  const S = this.brain.startle, k = this.knobs;
  if (this.jolt && this.time >= this.jolt.ease) this._unflinch();
  if (this.jolt && this.time >= this.jolt.until) this._endJolt();
  if (!S || S === this._sawStart) return;
  this._sawStart = S;
  if (why === 'scenario' || why === 'paused' || why === 'wander off') return;
  this._endJolt();
  const c = this.pose.center, e = this._entryOf(S.from), hw = TANK.w / 2, A = this.arms;
  const point = e ? this._pointOf(e, [0, 0, 0]) : [Math.max(-hw, Math.min(hw, c[0])), Math.max(0.1, c[1]), TANK.d / 2];
  const J = this.jolt = { point, arms: [], ease: this.time + k.joltPull, until: this.time + k.joltLook };
  this.stats.startles++;
  this._note(this.job, 'startled', S.from);
  if (!this._flying()) this.pose.attend(point);
  if (this.attention) this.attention.noticed = this.attention.time;
  if (!S.flinch || this._tipped()) return;
  for (const a of this._best(point, 'attend', k.joltArms, false)) {
    if (!A.claim(a, 'attend')) continue;
    if (A.tuck(a, 1)) { this._mark(a, FLINCH, 'attend', null); J.arms.push(a); } else A.unclaim(a, 'attend');
  }
}

export function _unflinch() {
  const arms = this.jolt.arms;
  this.jolt.arms = [];
  for (const a of arms) if (this.mine[a] === FLINCH) this._release(a);
}

export function _endJolt() {
  if (!this.jolt) return;
  this._unflinch();
  if (this.pose.focus?.point === this.jolt.point) this.pose.attend(null);
  this.jolt = null;
}
