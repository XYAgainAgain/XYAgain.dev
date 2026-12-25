import { ACT_KNOBS, VisitGrid, span } from './brain-act-core.js';
import { isRunning } from '../../diag/scenarios.js';
import { clearOfRock, bodyReach } from '../../tank/rock-clear.js';
import { reachable, TRAVEL_KNOBS } from '../locomotion/loco-travel-core.js';
import { TANK } from '../../config.js';
import { LOWER, _carryArm, _putDown, _landedSetDown, _lowerFrom, _lower, _endLower, _released, _letGoOf } from './act-release.js';
import { _hoverLookAt, _hovering, _looking, _endHoverLook, _pauses, _looked, _turnTo, _command, _turning, _clearTurn, _turnHolds, _stepTurn, _unlook } from './act-attention.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { _rest, _bedSpot, _denPoint, _patrol, _zoom, _zoomMiss, _aimless, _thumb, _mid, _nearToy } from './act-roam.js';
import { _eat, _food, _watchSnack, _unwatchSnack, _endSnack, _dropPluck } from './act-food.js';
import { _inspect, _lookOver, _eyeStage } from './act-inspect.js';
import { _coilLift, _coilStep, _feel, _raise, _distalTouch, _wrapAround, _asItLies, _feelReach, _sealedOn } from './act-feel.js';
import { _play, _played, _beat, _gap, _shift, _swipe, _boutStart, _boutTouch, _boutEnd, _dropBeat, _stopBeat, _carryIn, _frustrated, _unreached, _giveUp } from './act-play.js';
import { _keep, _stow, _gripOn, _carrying, _dropCarry, _survival, _survive, _stash } from './act-keep.js';
import { _touchStep, _sendStep, _best, _blockArms, _peeling, _letOthersGo, _pushes, _track, _recoiling, _recoiled, _touchingAny, _touching, _armsOn, _anyOn, _freeArms, _release, _reclaim, _ours, _mark, _forget } from './act-arms.js';
import { _company, _visitSpot, _visitTouch, _visitEnd } from './act-company.js';
import { _shelter, _nextShade, _startles, _unflinch, _endJolt } from './act-shade.js';
import { _nook, _nookArm, _nookEnd } from './act-nook.js';
import { DONE, _travel, _stopTrip, _endDesire, _approach, _retire, _side, _reachMove } from './act-travel.js';


const LOG = 200;

export class BrainAct {
  constructor(host, { seed = 1, knobs = {} } = {}) {
    const { arms, loco, pose, attention, den, jet, toys, mantle } = host;
    Object.assign(this, { host, arms, loco, pose, attention, den, jet, toys, mantle });
    this.brain = host.brain;
    this.knobs = { ...ACT_KNOBS, ...knobs };
    this.rng = createRng(deriveSeed(seed, 7213));
    this.beatRng = createRng(deriveSeed(seed, 7229));
    this.grid = new VisitGrid(this.knobs.cell);
    this.n = arms.arms.length;
    this.snails = null;
    this.time = 0;
    this.job = null;
    this.trip = null;           // { job, h, entry, t0 }
    this.handoff = null;        // brain desire kept while click lands
    this.mine = new Float64Array(this.n);   // goal id owning each arm, 0 for none
    this.req = new Array(this.n).fill(null);
    this.reqOn = new Array(this.n).fill(null);
    this.reqTier = new Array(this.n).fill(null);
    this.ask = new Array(this.n).fill(null);       // request id, carried across resumed reaches
    this.fails = new Map();     // goal id → failed tactics, kept across stand-downs
    this.engaged = null;
    this.held = null;
    this.yieldUntil = -Infinity;
    this.plucked = null;        // { id, arm, at, snack }
    this.snack = null;          // { id, arm, at }
    this.pushes = new Map();    // toy id → { p0, last, done }
    this.log = [];
    this.stats = { goals: 0, trips: 0, arrivals: 0, unreachable: 0, yields: 0, inspections: 0, plays: 0, meals: 0, snacks: 0, rests: 0,
      patrols: 0, legs: 0, zooms: 0, zoomLegs: 0, zoomSwims: 0, zoomHops: 0, zoomMisses: 0, zoomBreaths: 0, aimlessS: 0, thumbS: 0, textures: {}, standDowns: 0, commands: 0, pushes: 0, failedTactics: 0, putDowns: 0, unsupported: 0, releaseLate: 0,
      keeps: 0, stows: 0, drops: 0, survived: 0, fell: 0, used: 0, beats: 0, turns: 0, taps: 0, shifts: 0, noShift: 0, pivots: 0,
      wraps: 0, flatFeels: 0, feelHolds: 0, liftFails: 0, feelSegs: 0, pauses: 0, hoverLooks: 0, visits: 0, dozes: 0, retreats: 0, startles: 0, nooks: 0 };
    this.pull = 0; this.paused = null; this.hoverLook = null; this._pauseTrip = null; this._pauseD = null; this._pausedIds = new Set();
    this._pullOn = null; this._pullGoal = null;
    this.turn = null;           // { cmd, at, job }
    this.turnEnd = null;        // { job, at }
    this.mealAt = -Infinity;
    this.snackEye = null;
    this.keepOn = !!host.knobs?.keep;
    this.watches = new Map();
    this.setDown = null;        // { e, at }
    this._cmd = false;
    this._wake = { call: -Infinity, start: 0, lying: false };
    this._reach = null;
    this._p = [0, 0, 0]; this._q = [0, 0, 0]; this._seen = [0, 0, 0]; this._root = [0, 0, 0]; this._up = [0, 0, 0];
    this._cands = Array.from({ length: this.n }, (_, i) => ({ i, root: [0, 0, 0], anchored: false, owner: 'idle', calm: true, free: true }));
    this._on = !!this.knobs.on;
    host.onRelease = (R) => this._released(R);
    if (loco) {
      const energy = loco.getEnergy;
      loco.getEnergy = () => {
        if (!this.knobs.on) return energy ? energy() : 0.5;
        const e = this.brain.meters.energy;
        return Number.isFinite(e) ? Math.min(1, Math.max(0, e)) : 0.5;
      };
      loco.beforeCommand = () => !!this.knobs.on && this._wakeFor();
      this._listen = () => {};
      // Reset clears aside arms; stand-down keeps them.
      this._listen.reset = (why) => { this._standDown(why ?? 'reset'); this.blockedOn?.clear(); this.host.tally?.arms?.clear(); };
      loco.listeners.add(this._listen);
    }
  }

  attachSnails(snails) { this.snails = snails; }

  visited(c) { this.grid.visit(c[0], c[2], this.time); }

  /* Overrides host's raw blocked count while coordinator runs. */
  failedFor(id) { return this.job?.id === id ? this.job.failed : this.fails.get(id) ?? 0; }

  tick(dt) {
    if (!(dt > 0)) return;
    this.time += dt;
    const k = this.knobs, L = this.loco;
    if (!L) return;
    if (L.wander) L.wander.led = !!k.on;
    if (!!k.on !== this._on) {
      this._on = !!k.on;
      if (!this._on) { this._standDown('off'); this._endDesire(this.handoff, 'switched'); this.handoff = null; this.held = null; }
    }
    this._stash();
    if (!this._on) return;
    this._turning();
    this._landedSetDown();
    this._pushes();
    this._survival(dt);
    const why = this._hold();
    this._startles(why);
    if (this.handoff && why !== 'command') { this._endDesire(this.handoff, 'switched'); this.handoff = null; }
    if (why) { if (why !== this.held) this._standDown(why); return; }
    this.held = null;
    this._reclaim();
    const B = this.brain, g = B.goal?.phase === 'go' ? B.goal : null;
    if ((this.job?.id ?? 0) !== (g?.id ?? 0)) this._switch(g);
    this._pauses(dt);
    this._lower(dt);
    this._food();
    const job = this.job;
    // _food may end the goal; next tick switches.
    if (!job || (B.goal?.phase === 'go' ? B.goal.id : 0) !== job.id) return;
    // Before pauses below so landing clears swim engagement.
    if (job.kind === 'zoom') this._engage(this._flying() ? 'swim' : null);
    // Restart if core missed report (paused brain).
    if (job.phase === DONE) { if (this._in(job) > 3) this._switch(g); return; }
    // Blocked reaches on the same target fail the step once, even when several arms report them.
    const own = this.host.tally?.goal === job.id, T = own ? this.host.failed : 0, live = job.sent && !this._recoiled(job);
    if (k.playFix && own && this.host.tally.arms?.size) this._blockArms(job, live);
    if (T > job.tallied) { job.tallied = T; if (live) this._fail(job, 1, 'blocked'); }
    // A reflex pauses the step clock and retries any reach it took over.
    if (this._recoiling(job)) { this._pause(job, dt); job.recoilAt = this.time; return; }
    if (job.sent && job.arms.length && (this._tipped() || this._up[1] < job.up0 - this.knobs.tipDrop)) {
      job.tight = true;
      if (this.lowering?.e === this._entryOf(job.target)) this._endLower(true);
      this._letGoOf(this._entryOf(job.target));
      this._fail(job, 1, 'tipping');
    }
    if (k.marks && job.kind !== 'eat' && !this.trip && (this.plucked || this.time - this.mealAt < k.snackPause)) { this._pause(job, dt); return; }
    if (job.phase !== DONE) this._run(job, dt);
  }

  _pause(job, dt) {
    job.at += dt;
    if (job.feel) { job.feel.at += dt; job.feel.touch += dt; }
    if (job.eye && job.eye.held != null) job.eye.held += dt;
    if (job.kind === 'zoom' && job.restUntil != null) job.restUntil += dt;
  }

  _hold() {
    const L = this.loco, cmd = !!L.goMode?.queued?.command || L.desire?.source === 'click';
    if (cmd && !this._cmd) this.stats.commands++;
    if (this._cmd && !cmd) this.yieldUntil = this.time + this.knobs.afterCommand;
    this._cmd = cmd;
    if (!L.knobs.wander) return 'wander off';
    if (this.brain.paused) return 'paused';
    if (isRunning()) return 'scenario';
    if (cmd) return 'command';
    if (this.time < this.yieldUntil) return 'after a command';
    if (L.desire && L.desire.source !== 'brain') return 'another trip';
    // An unowned hold is a probe hold only while the jet is off.
    if (L.hold && !L.holdBy && (!this.jet || this.jet.phase === 'off')) return 'held';
    return null;
  }

  _standDown(why) {
    this.held = why;
    this.stats.standDowns++;
    this._stopTrip(why === 'command' ? 'handoff' : true);
    // A click or another trip defers set-down until landing; a hard stand-down puts down immediately.
    const hard = why !== 'command' && why !== 'after a command' && why !== 'another trip';
    if (hard) { this._landedSetDown(true); this.watches.clear(); }
    if (this.job) { this._putDown(this._entryOf(this.job.target), hard); this._unlook(this.job); }
    this._endHoverLook();
    this._endJolt();
    this._dropPluck(why);
    this._endLower(true);
    this._clearTurn();
    this._freeArms();
    this.snack = null;
    this._engage(null);
    if (this.job) this._note(this.job, 'stood down', why);
    this.job = null;
  }

  _switch(g) {
    const old = this.job;
    const P = this.plucked;
    if (P && g?.kind === 'eat' && g.target === P.id) { P.job = g.id; P.snack = false; }
    else if (P) this._dropPluck('switched');
    if (old) {
      // An eye-held toy comes down before release.
      if (old.eye) this._lowerFrom(old);
      if (old.phase !== DONE && this._entryOf(old.target) !== this.lowering?.e && this._putDown(this._entryOf(old.target)) === true) this.stats.putDowns++;
      this._unlook(old);
      this._clearTurn();
      this._freeArms();
      this._stopTrip(true);
      this._endHoverLook();
      this._engage(null);
    }
    for (const id of this.fails.keys()) if (id !== g?.id) this.fails.delete(id);
    for (const id of this.blockedOn?.keys() ?? []) if (id !== g?.id) this.blockedOn.delete(id);
    this.job = g ? this._newJob(g) : null;
    if (g) { this.stats.goals++; this._note(this.job, 'start', g.motive ? `${g.why}: ${g.motive}` : g.why); }
    const L = this.lowering;
    if (!L) return;
    // Play can inherit the grip from inspection of the same toy.
    const ep = this.arms.episodes[L.a], live = !!ep?.h && ep.toy === L.e && this.mine[L.a] === LOWER && this.arms.owner[L.a] === 'held';
    if (!live) this._endLower(true);
    else if (!L.coil && g?.kind === 'play' && this.knobs.beats && this._entryOf(g.target) === L.e) this._carryIn(this.job, L);
    else L.wait = false;
  }

  _newJob(g) {
    const now = this.time, k = this.knobs, H = this.host;
    const job = { id: g.id, key: g.key, kind: g.kind, target: g.target, goal: g, phase: 'go', at: now, t0: now,
      failed: this.fails.get(g.id) ?? 0, tallied: H.tally?.goal === g.id ? H.failed : 0,
      yields: 0, retryAt: 0, arms: [], bouts: 0, handled: 0, lost: 0, moved: 0, feature: false, sent: false, last: null,
      nets: [], used: new Set(), catches: 0, boutOn: false, boutP: null, batAt: null, blocked: this.blockedOn?.get(g.id) ?? null };
    if (g.kind === 'patrol') { job.legs = Math.round(span(this.rng, k.patrolLegs)); job.leg = 0; job.misses = 0; job.phase = 'pick'; }
    if (g.kind === 'shelter') job.misses = 0;
    if (g.kind === 'zoom') { job.leg = 0; job.misses = 0; job.phase = 'pick'; }
    if (g.kind === 'aimless') { job.until = now + span(this.rng, k.aimlessFor); job.phase = 'texture'; job.tex = null; }
    if (g.kind === 'play') job.playFor = k.playMin + k.playSpread * this.rng.next();
    return job;
  }

  _run(job, dt) {
    switch (job.kind) {
      case 'inspect': return this._inspect(job, dt);
      case 'play': return this._play(job, dt);
      case 'eat': return this._eat(job, dt);
      case 'rest': return this._rest(job, dt);
      case 'shelter': if (this.host.shade) return this._shelter(job, dt); return this._unsupported(job);
      case 'nook': return this._nook(job, dt);
      case 'patrol': return this._patrol(job, dt);
      case 'zoom': return this._zoom(job);
      case 'aimless': return this._aimless(job, dt);
      case 'keep': if (this.keepOn && this.loco.carryMode) return this._keep(job, dt); return this._unsupported(job);
      case 'company': if (job.target === 'julia') return this._company(job, dt); return this._unsupported(job);
      default: return this._unsupported(job);
    }
  }

  _travel(job, target, urgency = null, max = this.knobs.tripMax, arriveR = null) { return _travel.call(this, job, target, urgency, max, arriveR); }
  _stopTrip(stop) { return _stopTrip.call(this, stop); }
  _endDesire(d, why) { return _endDesire.call(this, d, why); }

  _inspect(job, dt) { return _inspect.call(this, job, dt); }

  _play(job, dt) { return _play.call(this, job, dt); }
  _played(job) { return _played.call(this, job); }
  _beat(job, e, dt) { return _beat.call(this, job, e, dt); }
  _gap(job, e) { return _gap.call(this, job, e); }
  _shift(job) { return _shift.call(this, job); }
  _swipe(job, a, e, opts) { return _swipe.call(this, job, a, e, opts); }
  _boutStart(job) { return _boutStart.call(this, job); }
  _boutTouch(job, e) { return _boutTouch.call(this, job, e); }
  _boutEnd(job, e) { return _boutEnd.call(this, job, e); }

  _eat(job) { return _eat.call(this, job); }

  _keep(job, dt) { return _keep.call(this, job, dt); }
  _stow(job, e, a) { return _stow.call(this, job, e, a); }
  _gripOn(e) { return _gripOn.call(this, e); }
  _carrying(job, e) { return _carrying.call(this, job, e); }
  _dropCarry(job, e) { return _dropCarry.call(this, job, e); }

  _flying() { return !!this.jet && this.jet.phase !== 'off'; }

  _carryArm(e) { return _carryArm.call(this, e); }
  _putDown(e, now = false) { return _putDown.call(this, e, now); }
  _landedSetDown(now = false) { return _landedSetDown.call(this, now); }

  _survival(dt) { return _survival.call(this, dt); }
  _survive(W, dt) { return _survive.call(this, W, dt); }
  _stash() { return _stash.call(this); }

  _rest(job, dt) { return _rest.call(this, job, dt); }
  _bedSpot() { return _bedSpot.call(this); }
  _denPoint() { return _denPoint.call(this); }
  _patrol(job) { return _patrol.call(this, job); }
  _zoom(job) { return _zoom.call(this, job); }
  _zoomMiss(job, why) { return _zoomMiss.call(this, job, why); }
  _aimless(job, dt) { return _aimless.call(this, job, dt); }
  _thumb(job, dt) { return _thumb.call(this, job, dt); }
  _mid(b, out) { return _mid.call(this, b, out); }

  _company(job, dt) { return _company.call(this, job, dt); }
  _visitSpot(e) { return _visitSpot.call(this, e); }
  _visitTouch(job, e) { return _visitTouch.call(this, job, e); }
  _visitEnd(job, e, why) { return _visitEnd.call(this, job, e, why); }

  _shelter(job, dt) { return _shelter.call(this, job, dt); }
  _nextShade(job, why) { return _nextShade.call(this, job, why); }
  _startles(why) { return _startles.call(this, why); }
  _unflinch() { return _unflinch.call(this); }
  _endJolt() { return _endJolt.call(this); }
  _nook(job, dt) { return _nook.call(this, job, dt); }
  _nookArm(job, n) { return _nookArm.call(this, job, n); }
  _nookEnd(job, n, why) { return _nookEnd.call(this, job, n, why); }

  _unsupported(job) {
    if (this._in(job) < 1) return;
    this.stats.unsupported++;
    this._report(job, { done: 'unsupported' }, `no body work for ${job.kind} yet`);
  }

  _approach(job, e, next) { return _approach.call(this, job, e, next); }

  _hoverLookAt(job, e) { return _hoverLookAt.call(this, job, e); }
  _hovering(job, e, dt) { return _hovering.call(this, job, e, dt); }
  _looking(H, id, dt) { return _looking.call(this, H, id, dt); }
  _endHoverLook() { return _endHoverLook.call(this); }
  _pauses(dt) { return _pauses.call(this, dt); }

  _retire(job) { return _retire.call(this, job); }
  _side(job, e) { return _side.call(this, job, e); }

  _looked(job, e) { return _looked.call(this, job, e); }

  _touchStep(job, e, tier, hold, n, opts = null) { return _touchStep.call(this, job, e, tier, hold, n, opts); }
  _sendStep(job, e, tier, hold, n, avoid = null, opts = null, how = null) { return _sendStep.call(this, job, e, tier, hold, n, avoid, opts, how); }

  _tipped() { return this.mantle.up(this._up)[1] < this.knobs.tipY; }

  _best(p, tier, n, near = true, own = null, skip = null) { return _best.call(this, p, tier, n, near, own, skip); }

  _phase(job, phase) {
    if ((phase === 'go' || phase === 'shift') && this.turn?.job === job.id) this._clearTurn();
    job.phase = phase; job.at = this.time; job.sent = false; job.noArm = null; job.turned = 0;
    this._note(job, phase, null);
  }

  _fail(job, n, why) {
    job.failed += n;
    this.fails.set(job.id, job.failed);
    this.stats.failedTactics += n;
    this._note(job, 'failed', `${why} (${job.failed})`);
    if (this.knobs.beats && job.kind === 'play') this._dropBeat(job);
    if (job.eye) { this._lowerFrom(job); if (this.lowering) this.lowering.wait = false; }
    if (this.turn?.job === job.id) this._clearTurn();
    this._freeArms(job.id);
    job.sent = false; job.at = this.time; job.noArm = null;
    const E = this.brain.T.episode;
    if (job.failed >= E.endAfter) { if (!job.touched && job.target) this._report(job, { unreachable: true, looked: true }, 'never touched'); else job.phase = 'end'; return; }
    if (job.failed >= E.putDownAfter) {
      if (this._letGoOf(this._entryOf(job.target))) this.stats.putDowns++;
      job.phase = job.kind === 'play' ? this._handPhase(job) : job.kind === 'keep' ? 'go' : 'test';
      return;
    }
    job.spot = null;
    job.phase = 'side';
  }

  _blockArms(job, keep) { return _blockArms.call(this, job, keep); }

  _handPhase(job) { return job.kind === 'play' ? (this.knobs.beats ? 'beat' : 'bout') : job.kind === 'keep' ? 'grip' : 'test'; }

  _manner(job) {
    const k = this.knobs;
    if ((k.marks && this.brain.word.word === 'grumpy') || (k.beats && job.kind === 'play')) return { speed: k.brisk };
    if (k.careful && job.kind === 'inspect') return { speed: k.slow };
    return null;
  }

  _turnTo(job, e, from = this.knobs.turnFrom) { return _turnTo.call(this, job, e, from); }
  _command(job, yaw, why) { return _command.call(this, job, yaw, why); }
  _turning() { return _turning.call(this); }
  _clearTurn() { return _clearTurn.call(this); }
  _turnHolds(job) { return _turnHolds.call(this, job); }
  _stepTurn(job, e, from) { return _stepTurn.call(this, job, e, from); }

  _peeling(a) { return _peeling.call(this, a); }

  _dropBeat(job) { return _dropBeat.call(this, job); }
  _stopBeat(job) { return _stopBeat.call(this, job); }

  _lookOver(job, e, dt) { return _lookOver.call(this, job, e, dt); }
  _eyeStage(job, e, a) { return _eyeStage.call(this, job, e, a); }

  _coilLift(job, e, E, dt) { return _coilLift.call(this, job, e, E, dt); }
  _coilStep(F, E, want, dt) { return _coilStep.call(this, F, E, want, dt); }
  _feel(job, e, a, want, max) { return _feel.call(this, job, e, a, want, max); }
  _raise(a, from) { return _raise.call(this, a, from); }
  _distalTouch(a, e) { return _distalTouch.call(this, a, e); }
  _wrapAround(a, e) { return _wrapAround.call(this, a, e); }
  _asItLies(a, e) { return _asItLies.call(this, a, e); }
  _feelReach(job, wrap) { return _feelReach.call(this, job, wrap); }
  _sealedOn(a, e) { return _sealedOn.call(this, a, e); }

  _lowerFrom(job) { return _lowerFrom.call(this, job); }
  _lower(dt) { return _lower.call(this, dt); }
  _endLower(drop) { return _endLower.call(this, drop); }

  _carryIn(job, L) { return _carryIn.call(this, job, L); }
  _frustrated(job, e) { return _frustrated.call(this, job, e); }
  _unreached(job) { return _unreached.call(this, job); }
  _giveUp(job) { return _giveUp.call(this, job); }

  _reachMove(job, e) { return _reachMove.call(this, job, e); }

  _letOthersGo(e, also = 0) { return _letOthersGo.call(this, e, also); }

  _nearToy(p, r) { return _nearToy.call(this, p, r); }

  _arms(job) { return !job.tight && job.failed >= this.brain.T.episode.putDownAfter ? 2 : 1; }

  _report(job, s, why) {
    job.phase = DONE;
    this._note(job, s.done ?? (s.unreachable ? 'unreachable' : 'report'), why);
    this.brain.report({ goal: job.id, ...s });
  }

  _engage(x) {
    if (x === this.engaged) return;
    this.engaged = x;
    this.brain.report({ goal: this.job?.id ?? 0, engaged: x });
  }

  _food() { return _food.call(this); }
  _watchSnack(a) { return _watchSnack.call(this, a); }
  _unwatchSnack() { return _unwatchSnack.call(this); }
  _endSnack(keep = -1) { return _endSnack.call(this, keep); }
  _dropPluck(why) { return _dropPluck.call(this, why); }


  _wakeFor() {
    const now = this.time, R = this.brain.rest, w = this._wake;
    if (now - w.call > 0.5) {
      w.start = now;
      w.lying = R.state !== 'awake' || this.host.restWish;
      if (R.asleep) this.brain.disturb(this.knobs.commandWake, { near: true });
    }
    w.call = now;
    return w.lying && now - w.start < this.knobs.wakeLag;
  }

  _released(R) { return _released.call(this, R); }

  _pushes() { return _pushes.call(this); }
  _track(job, e) { return _track.call(this, job, e); }
  _recoiling(job) { return _recoiling.call(this, job); }
  _recoiled(job) { return _recoiled.call(this, job); }
  _touchingAny(job, e) { return _touchingAny.call(this, job, e); }
  _touching(a, e) { return _touching.call(this, a, e); }
  _armsOn(job, e) { return _armsOn.call(this, job, e); }
  _anyOn(e) { return _anyOn.call(this, e); }

  _letGoOf(e) { return _letGoOf.call(this, e); }

  _freeArms(id = 0) { return _freeArms.call(this, id); }
  _release(a) { return _release.call(this, a); }
  _reclaim() { return _reclaim.call(this); }
  _ours(a, g) { return _ours.call(this, a, g); }
  _mark(a, id, tier, on) { return _mark.call(this, a, id, tier, on); }
  _forget(a) { return _forget.call(this, a); }

  _unlook(job) { return _unlook.call(this, job); }


  _entryOf(id) {
    if (typeof id !== 'string') return null;
    const i = this.host.toyAt.get(id);
    if (i !== undefined) return this.toys[i];
    if (id === 'julia') return this.host.julia?.entry ?? null;
    return this.snails?.get(id)?.entry ?? null;
  }

  /* Returns shared scratch array; overwritten each call. */
  _floorUnder(p) {
    const q = this._seen;
    q[0] = p[0]; q[1] = p[1] <= this.knobs.floorY ? 0 : p[1]; q[2] = p[2];
    return q;
  }

  _from(p) { const c = this.pose.center; return Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]); }

  _pointOf(e, out) {
    const p = e.body.GetPosition();
    out[0] = p.GetX(); out[1] = p.GetY(); out[2] = p.GetZ();
    return out;
  }

  _turnOf(e, out) {
    const r = e.body.GetRotation();
    out[0] = r.GetX(); out[1] = r.GetY(); out[2] = r.GetZ(); out[3] = r.GetW();
    return out;
  }

  _dist(e) {
    const c = this.pose.center;
    this._pointOf(e, this._p);
    return Math.hypot(this._p[0] - c[0], this._p[1] - c[1], this._p[2] - c[2]);
  }

  _explored(id) {
    const th = this.brain.know.things.get(id);
    return !!th && this.brain.know.kind(th.kind).explored;
  }

  _open(p) {
    const reach = this._reach ??= bodyReach(this.mantle);
    if (this.brain.glassShy && p[2] > TANK.d / 2 - reach - this.knobs.shyOut) return false;
    return Math.abs(p[0]) < TANK.w / 2 - reach && Math.abs(p[2]) < TANK.d / 2 - reach && reachable(p, TANK, this.loco.wander?.travel?.knobs ?? TRAVEL_KNOBS)
      && clearOfRock(this.arms.phys, p, reach);
  }

  _in(job) { return this.time - job.at; }

  _note(job, step, why) {
    const rec = { t: +this.brain.t.toFixed(2), sim: +this.time.toFixed(2), goal: job?.id ?? 0, key: job?.key ?? null, step, why: why ?? null };
    this.log.push(rec);
    if (this.log.length > LOG) this.log.shift();
    this.last = rec;
  }

  describe() {
    const j = this.job;
    if (!this.knobs.on) return 'off';
    if (this.held) return `standing down: ${this.held}`;
    if (!j) return 'no goal';
    const arms = j.arms?.length ? `  arms ${j.arms.join(',')}` : '', fail = j.failed ? `  failed ${j.failed}` : '';
    return `${j.key} ${j.phase}${j.phase === 'beat' && j.beat ? ` ${j.beat}` : ''}${arms}${fail}${this.engaged ? `  ${this.engaged}` : ''}${this.turn ? '  turning' : ''}`;
  }
}
