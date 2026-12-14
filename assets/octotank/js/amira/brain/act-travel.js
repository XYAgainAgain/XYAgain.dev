import { goCall, goOutcome, farSide } from './brain-act-core.js';

/* Each function runs with the BrainAct as this. */

export const DONE = 'done';

/* 'going', 'arrived', 'unreachable', 'gone', 'wait' (interrupted, going again soon), or 'blocked' (interrupted too
   often). A trip to a thing ends within reach of it, never mid-jet. */
export function _travel(job, target, urgency = null, max = this.knobs.tripMax) {
  const k = this.knobs, L = this.loco;
  let T = this.trip;
  if (T && T.job !== job) { this._stopTrip(true); T = null; }
  if (!T) {
    if (this.time < job.retryAt) return 'wait';
    const h = L.go(target, goCall(job.goal, k, urgency));
    this.stats.trips++;
    T = this.trip = { job, h, entry: target?.body ? target : null, t0: this.time };
    job.blind = !T.entry;
    this._note(job, 'go', typeof h === 'string' ? h : h.purpose);
  }
  const h = T.h;
  if (goOutcome(h) === 'going' && T.entry && !T.entry.removed && h.desire && L.desire === h.desire && this.jet?.phase === 'off' && this._dist(T.entry) <= k.nearR) this._endDesire(h.desire, 'within reach');
  let o = goOutcome(h), long = false;
  // A slow climb counts as progress to the stall check, so a trip that drags on is called out of reach here.
  if (o === 'going' && this.time - T.t0 > max) { this._stopTrip(true); o = 'unreachable'; long = true; }
  if (o === 'going') return 'going';
  this.trip = null;
  if (o === 'arrived') { this.stats.arrivals++; this._note(job, 'arrived', `${h.rec?.pick ?? 'there'}${h.failed ? `, ${h.failed}` : ''}`); return 'arrived'; }
  if (o === 'yield') {
    this.stats.yields++;
    if (++job.yields > k.retries) return 'blocked';
    job.retryAt = this.time + k.retryWait;
    return 'wait';
  }
  if (o === 'unreachable') this.stats.unreachable++;
  this._note(job, o, long ? 'too long' : typeof h === 'string' ? h : h.failed);
  return o;
}

/* A queued call is cancelled by identity, so it never launches over another caller's trip. With 'handoff', a launched
   desire keeps running until the click's own trip replaces it. */
export function _stopTrip(stop) {
  const T = this.trip, L = this.loco;
  this.trip = null;
  if (!T || typeof T.h === 'string' || !stop) return;
  if (L.goMode?.queued?.h === T.h) return L.goMode.cancel('switched');
  const d = L.desire && (L.desire === T.h.desire || L.desire === T.h) ? L.desire : null;
  if (!d) return;
  if (stop === 'handoff') this.handoff = d;
  else this._endDesire(d, 'switched');
}

/* Ends desire d only; loco.stop would also drop a call another caller has queued. */
export function _endDesire(d, why) { if (d && this.loco.desire === d) this.loco._finish(false, why); }

/* Unreachable ends the goal; a trip lost to interruptions too often ends it blocked. Out of her sight, she heads for
   where she last saw the thing; at that spot without it, the goal ends and the sighting is forgotten. */
export function _approach(job, e, next) {
  const k = this.knobs, near = k.nearR, seen = this.host.sees(job.target), was = seen ? null : this.brain.know.things.get(job.target)?.pos ?? null;
  // At the remembered spot it is lost only past nearR + 0.2, where play's hand phases give a thing up; nearer, her arms reach it.
  const found = k.playFix ? near + 0.2 : near;
  job.seenAt = seen ? job.seenAt ?? this.time : null;
  if (was && !this._flying() && this._from(was) <= near) {
    this._stopTrip(true);
    return this._dist(e) <= found ? this._phase(job, next) : this._report(job, { done: 'failed', lost: true }, 'not where she saw it');
  }
  const T = this.trip?.job === job ? this.trip : null;
  if (!T && this._dist(e) <= near) return this._phase(job, next);
  // A blind trip has no entry. Sight lost turns her at once, sight held for resight turns her back to the thing, and
  // the approach keeps one clock across both for tripMax.
  const swap = T && (was ? !!T.entry : !T.entry && job.seenAt !== null && this.time - job.seenAt >= k.resight) ? T.t0 : null;
  if (swap !== null) this._stopTrip(true);
  const s = this._travel(job, was ? this._floorUnder(was) : e);
  if (swap !== null && this.trip) this.trip.t0 = swap;
  if (s === 'arrived') {
    if (job.blind && this._dist(e) > found) return this._report(job, { done: 'failed', lost: true }, 'not where she saw it');
    return this._phase(job, next);
  }
  // Every go leads with a look at the thing, so a refusal counts toward giving up however fast it comes. A blind trip that
  // fails with the thing out of her arms' reach leaves its spot forgotten until she sees it.
  if (s === 'unreachable') {
    if (!job.blind && (job.kind === 'inspect' || job.kind === 'play') && this._hoverLookAt(job, e)) return;
    if (job.kind === 'play' && k.frustrate && !job.blind) return this._unreached(job);
    return this._report(job, { unreachable: true, looked: true, lost: !!job.blind && (!k.playFix || this._dist(e) > found) }, 'out of reach');
  }
  if (s === 'blocked') return this._report(job, { done: 'blocked', lost: !!job.blind && (!k.playFix || this._dist(e) > found) }, 'interrupted');
  if (s === 'gone') return this._retire(job);
}

/* A thing whose body is lost leaves her knowledge; the core ends the goal on it once. */
export function _retire(job) {
  job.phase = DONE;
  this._note(job, 'gone', job.target);
  this.host.gone(job.target);
}

/* The other-side tactic: the floor past the thing, then a fresh look and touch; a side she can't get to is a failure.
   Against rock or glass there is no other side, and two bracing arms there tip her, so she puts down and tries one arm. */
export function _side(job, e) {
  const c = this.pose.center;
  if (!job.spot) {
    this._pointOf(e, this._p);
    const p = farSide(c, this._p, this.knobs.sideStep);
    if (!this._open(p)) {
      job.tight = true;
      if (this._letGoOf(e)) this.stats.putDowns++;
      this._note(job, 'no far side', 'one arm');
      return this._phase(job, this._handPhase(job));
    }
    job.spot = p; job.sideFrom = [c[0], c[2]];
  }
  const s = this._travel(job, job.spot);
  // Close to the thing, only real movement counts as reaching the other side.
  const moved = Math.hypot(c[0] - job.sideFrom[0], c[2] - job.sideFrom[1]) >= this.knobs.sideStep / 2;
  if (s === 'arrived' || (s === 'going' && moved && this._dist(e) <= this.knobs.nearR * 0.6)) { this._stopTrip(true); job.spot = null; return this._phase(job, 'look'); }
  if (s === 'gone') return this._retire(job);
  if (s === 'unreachable' || s === 'blocked') { job.spot = null; return this._fail(job, 1, 'far side out of reach'); }
}

/* The one move: one trip round the toy to open floor moveR from it, the far side first. A climb toward a toy up on
   rock tips her, so with no open floor round it, or a trip that doesn't get there, the goal ends. */
export function _reachMove(job, e) {
  if (!job.spot) {
    const p = this._pointOf(e, [0, 0, 0]), c = this.pose.center, from = Math.atan2(c[2] - p[2], c[0] - p[0]), R = this.knobs.moveR;
    for (const th of [Math.PI, 2.2, -2.2, 1.4, -1.4]) {
      const q = [p[0] + R * Math.cos(from + th), 0, p[2] + R * Math.sin(from + th)];
      if (this._open(q)) { job.spot = q; break; }
    }
    if (!job.spot) { this._note(job, 'frustrated', 'no way round'); return this._giveUp(job); }
  }
  const s = this._travel(job, job.spot);
  if (s === 'going') return;
  job.spot = null;
  if (s === 'arrived') return this._phase(job, 'look');
  if (s === 'gone') return this._retire(job);
  this._note(job, 'frustrated', `move ${s === 'wait' ? 'interrupted' : s}`);
  return this._giveUp(job);
}
