import { chooseEye, eyeTurn, wrap } from '../attention.js';
import { lookStation, pausePull } from '../locomotion/loco-hover-core.js';

/* Returns true when a look station launches beside an unreachable target. The goal still ends unreachable. */
export function _hoverLookAt(job, e) {
  const S = this.loco.swimMode;
  // Perched launches stall on anchors; look from perch instead.
  if (!S?.on || !S.knobs.hover || job.hovered || this.hoverLook || this.loco.perching || !S.ensure()) return false;
  job.hovered = true;
  const p = this._pointOf(e, [0, 0, 0]), q = lookStation(p, this.pose.center, S.space, S.clearances().clear, S.surfaceY() - S.body.girth - S.knobs.margin, S.knobs);
  const H = { job: job.id, id: job.target, held: false, seen: 0 };
  if (!q || S.hover(q, { look: p, why: `look at ${job.target}`, tag: H }) !== true || S.trip?.station?.tag !== H) return false;
  this.hoverLook = H;
  this.stats.hoverLooks++;
  this._note(job, 'hover', `to look at ${job.target}`);
  this._phase(job, 'hover');
  return true;
}

export function _hovering(job, e, dt) {
  const H = this.hoverLook, S = this.loco.swimMode, T = S?.trip;
  if (!H || H.job !== job.id) return this._report(job, { unreachable: true, looked: true }, 'out of reach');
  if (T?.station?.tag === H && T.hold) {
    H.held = true;
    if (T.hold.look) this._pointOf(e, T.hold.look);
    if (this._looking(H, job.target, dt)) S.release('looked');
  }
  if (this._flying()) return;
  this._endHoverLook();
  return this._report(job, { unreachable: true, looked: true }, H.held ? 'looked at from midwater' : 'out of reach');
}

export function _looking(H, id, dt) {
  const on = this.brain.look === id;
  if (on) H.seen += dt;
  return H.seen >= this.brain.T.attention.hold || (!on && H.seen > 0);
}

export function _endHoverLook() {
  const H = this.hoverLook, P = this.paused, S = this.loco.swimMode;
  this.hoverLook = null; this.paused = null;
  if (H && S?.trip?.station?.tag === H) S.release('let go');
  if (P && S?.trip === P.trip && S.trip?.hold) S.release('looked');
}

/* Builds mid-swim pause pull from novel non-goal sights (skipped during zoom or hoverLook). */
export function _pauses(dt) {
  const S = this.loco.swimMode, J = this.jet, B = this.brain;
  const T = S?.trip, swimming = !!S?.on && !!S.knobs.hover && !!J && J.phase === 'thrust' && J.guide === S.guide && !!T && !T.failed && !T.station;
  if (!swimming || this.job?.kind === 'zoom' || this.hoverLook) {
    if (this.paused && T === this.paused.trip && T?.hold) S.release('looked');
    this.pull = 0; this.paused = null; this._pullOn = null;
    return;
  }
  if (T.hold) {
    const P = this.paused;
    if (P?.trip === T) {
      const e = this._entryOf(P.id);
      if (e && T.hold.look) this._pointOf(e, T.hold.look);
      if (!e || this._looking(P, P.id, dt)) S.release('looked');
    }
    return;
  }
  this.paused = null;
  // Redirects mutate T.d in place, starting a new pause trip.
  if (this._pauseTrip !== T || this._pauseD !== T.d) { this._pauseTrip = T; this._pauseD = T.d; this._pausedIds.clear(); this.pull = 0; this._pullOn = null; }
  const id = B.look, th = id ? B.know.things.get(id) : null, mine = id === B.goal?.target, goal = B.goal?.id ?? null;
  if (goal !== this._pullGoal || (id && id !== this._pullOn)) { this.pull = 0; this._pullOn = id; this._pullGoal = goal; }
  const nov = th && !mine && !this._pausedIds.has(id) && this.host.sees(id) && this._entryOf(id) ? th.novelty ?? 0 : 0;
  this.pull = pausePull(this.pull, nov, dt, S.knobs);
  if (this.pull < 1) return;
  if (S.pause({ look: this._pointOf(this._entryOf(id), [0, 0, 0]), why: `look at ${id}` }) !== true) return;
  this.paused = { id, trip: T, seen: 0 };
  this._pausedIds.add(id);
  this.pull = 0;
  this.stats.pauses++;
  this._note(this.job, 'pause', `to look at ${id}`);
}

/* The arm waits for the eye to settle or lookWait to expire, and for any turn this look started. */
export function _looked(job, e) {
  if (this._stepTurn(job, e)) return false;
  const i = this.host.toyAt.get(job.target);
  if (i !== undefined && this.attention?.lookingAt(i)) return true;
  return this._in(job) >= this.knobs.lookWait;
}

/* Commands body yaw toward e if ≥ `from` m away and ≥ turnMin off-eye. */
export function _turnTo(job, e, from = this.knobs.turnFrom) {
  const k = this.knobs, P = this.pose;
  if (!k.turnTo) return false;
  this._pointOf(e, this._p);
  if (Math.hypot(this._p[0] - P.center[0], this._p[2] - P.center[2]) < from) return false;
  const eyes = P.eyeCenters(), ek = P.eyeKnobs, eye = chooseEye(P.yaw, eyes, this._p, ek.eyeAhead, ek.favor);
  const turn = eyeTurn(P.yaw, eye, eyes[eye], this._p, ek.eyeAhead);
  return Math.abs(turn) >= k.turnMin && this._command(job, wrap(P.yaw + Math.sign(turn) * Math.min(Math.abs(turn), k.turnStep)), 'turn');
}

export function _command(job, yaw, why) {
  const P = this.pose;
  if (!this.knobs.turnTo || this.turn || Number.isFinite(P.command) || this._flying() || this.mantle.up(this._up)[1] < 0.7) return false;
  P.command = yaw;
  this.turn = { cmd: yaw, at: this.time, job: job.id };
  this.stats.turns++;
  this._note(job, why, wrap(yaw - P.yaw).toFixed(2));
  return true;
}

export function _turning() {
  const T = this.turn, P = this.pose, k = this.knobs;
  if (!T) return;
  if (P.command !== T.cmd) { this.turn = null; return; }
  if (T.reached == null && Math.abs(wrap(P.yaw - T.cmd)) < 0.15) T.reached = this.time;
  if (T.reached != null ? this.time - T.reached >= k.turnDwell : this.time - T.at > k.turnMax) this._clearTurn();
}

export function _clearTurn() {
  if (this.turn && this.pose.command === this.turn.cmd) this.pose.command = null;
  if (this.turn) this.turnEnd = { job: this.turn.job, at: this.time };
  this.turn = null;
}

/* True while job's turn or its lingering stations hold her arms. */
export function _turnHolds(job) {
  if (this.turn?.job === job.id) return true;
  const E = this.turnEnd;
  return !!E && E.job === job.id && this.time - E.at < this.knobs.turnSettle && (this.loco.state?.stations ?? 0) > 0;
}

export function _stepTurn(job, e, from) {
  if (this._turnHolds(job)) return true;
  if ((job.turned ||= 0) >= this.knobs.turnSteps) return false;
  job.turned++;
  if (this._turnTo(job, e, from)) return true;
  job.turned = this.knobs.turnSteps;
  return false;
}

export function _unlook(job) { if (job.look && this.pose.focus?.point === job.look) this.pose.attend(null); job.look = null; }
