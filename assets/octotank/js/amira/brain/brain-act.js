import { ACT_KNOBS, goCall, goOutcome, rankArms, farSide, VisitGrid, ringSpots, floorSpots, pickTexture, span, inspectOutcome, playOutcome, playedOutcome, inspectedOutcome, pastSpot, pickBeat, swipePoint } from './brain-act-core.js';
import { denCenter } from './brain-host-core.js';
import { chooseEye, eyeTurn, wrap } from '../attention.js';
import { isRunning } from '../../diag/scenarios.js';
import { clearOfRock, bodyReach } from '../../tank/rock-clear.js';
import { reachable, TRAVEL_KNOBS } from '../locomotion/loco-travel-core.js';
import { extent } from '../locomotion/loco-carry-core.js';
import { TANK } from '../../config.js';
import { EYE } from '../body/mantle-core.js';
import { FEEL_KNOBS, feelPath, holdNeed, pinTo, followTo } from '../arms/arm-feel-core.js';
import { lookStation, pausePull } from '../locomotion/loco-hover-core.js';

const LOWER = -2;   // mine[] for the arm setting a looked-at thing back down between goals
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';

/* The brain's goal as her body's work (Thinking Tank Section 10): one loco.go to get there, arms through the claim
   tiers within reach, progress from what they touch and hold. Under the brain it is also the aimless option's texture. */

const LOG = 200;
const DONE = 'done';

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
    this.trip = null;           // { job, h, entry, t0 }: the loco.go under way
    this.handoff = null;        // a brain desire left running while a click waits to land
    this.mine = new Float64Array(this.n);   // the goal id whose step gave each arm its goal, 0 for none
    this.req = new Array(this.n).fill(null);       // the arm goal that request set
    this.reqOn = new Array(this.n).fill(null);     // the thing it was for
    this.reqTier = new Array(this.n).fill(null);   // the claim it took
    this.ask = new Array(this.n).fill(null);       // the request's identity, carried by its goal and any resumed reach
    this.fails = new Map();     // goal id → failed tactics, kept across a stand-down
    this.engaged = null;
    this.held = null;           // why she stands down, or null
    this.yieldUntil = -Infinity;
    this.plucked = null;        // { id, arm, at, snack }: a snail on its way to her mouth
    this.snack = null;          // { id, arm, at }: a free arm sent for food a busy arm brushed
    this.pushes = new Map();    // toy id → { p0, last, done }: a run of touches on it, and whether it moved under them
    this.log = [];
    this.stats = { goals: 0, trips: 0, arrivals: 0, unreachable: 0, yields: 0, inspections: 0, plays: 0, meals: 0, snacks: 0, rests: 0,
      patrols: 0, legs: 0, zooms: 0, zoomLegs: 0, zoomSwims: 0, zoomHops: 0, zoomMisses: 0, zoomBreaths: 0, aimlessS: 0, thumbS: 0, textures: {}, standDowns: 0, commands: 0, pushes: 0, failedTactics: 0, putDowns: 0, unsupported: 0, releaseLate: 0,
      keeps: 0, stows: 0, drops: 0, survived: 0, fell: 0, beats: 0, turns: 0, taps: 0, shifts: 0, noShift: 0, pivots: 0,
      wraps: 0, flatFeels: 0, feelHolds: 0, liftFails: 0, feelSegs: 0, pauses: 0, hoverLooks: 0 };
    this.pull = 0; this.paused = null; this.hoverLook = null; this._pauseTrip = null; this._pauseD = null; this._pausedIds = new Set();
    this._pullOn = null; this._pullGoal = null;
    this.turn = null;           // { cmd, at, job }: the heading this coordinator commanded, until her body has turned onto it
    this.turnEnd = null;        // { job, at }: when the last one ended
    this.mealAt = -Infinity;
    this.snackEye = null;       // the plucked snail's grip point, which her eyes follow to her mouth
    // Favorites and collecting (?keep=0 leaves them out): measured outcomes, the keep goal's body work, the survival check.
    this.keepOn = !!host.knobs?.keep;
    this.watches = new Map();   // placed thing id → its survival check
    this.setDown = null;        // { e, at }: a thing carried through a switch, put down once she lands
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
      // A reset moves her and the things, so the arms a goal set aside go back in; an ordinary stand-down keeps them.
      this._listen.reset = (why) => { this._standDown(why ?? 'reset'); this.blockedOn?.clear(); this.host.tally?.arms?.clear(); };
      loco.listeners.add(this._listen);
    }
  }

  attachSnails(snails) { this.snails = snails; }

  /* Where she stands, for the patrol's visit grid. */
  visited(c) { this.grid.visit(c[0], c[2], this.time); }

  /* Failed tactics on goal id, which the host reports in place of the raw blocked count while the coordinator runs. */
  failedFor(id) { return this.job?.id === id ? this.job.failed : this.fails.get(id) ?? 0; }

  tick(dt) {
    if (!(dt > 0)) return;
    this.time += dt;
    const k = this.knobs, L = this.loco;
    if (!L) return;
    if (L.wander) L.wander.led = !!k.on;
    // Switched off live: she stands down once, and wander, her energy, and clicks go back to locomotion's own.
    if (!!k.on !== this._on) {
      this._on = !!k.on;
      if (!this._on) { this._standDown('off'); this._endDesire(this.handoff, 'switched'); this.handoff = null; this.held = null; }
    }
    if (!this._on) return;
    this._turning();
    this._landedSetDown();
    this._pushes();
    this._survival(dt);
    const why = this._hold();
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
    // A meal ends its goal inside _food; the next tick switches.
    if (!job || (B.goal?.phase === 'go' ? B.goal.id : 0) !== job.id) return;
    // Before the pauses below, so a spell never pays for flying once she is down.
    if (job.kind === 'zoom') this._engage(this._flying() ? 'swim' : null);
    // A report the core never took (a paused brain) restarts the job.
    if (job.phase === DONE) { if (this._in(job) > 3) this._switch(g); return; }
    // A blocked reach on this goal's target fails the step under way once, however many of its arms report it.
    const own = this.host.tally?.goal === job.id, T = own ? this.host.failed : 0, live = job.sent && !this._recoiled(job);
    if (k.playFix && own && this.host.tally.arms?.size) this._blockArms(job, live);
    if (T > job.tallied) { job.tallied = T; if (live) this._fail(job, 1, 'blocked'); }
    // A recoil pauses the step: its clock stops, and a reach the reflex took is sent again, not failed.
    if (this._recoiling(job)) { this._pause(job, dt); job.recoilAt = this.time; return; }
    // A step that tips her lets go before she rolls, and she stays one-armed with that thing: tipDrop from how she
    // stood when it went out, or past tipY.
    if (job.sent && job.arms.length && (this._tipped() || this._up[1] < job.up0 - this.knobs.tipDrop)) {
      job.tight = true;
      if (this.lowering?.e === this._entryOf(job.target)) this._endLower(true);
      this._letGoOf(this._entryOf(job.target));
      this._fail(job, 1, 'tipping');
    }
    // A snack she is bringing to her mouth, and a moment after it, still her arm work where she stands.
    if (k.marks && job.kind !== 'eat' && !this.trip && (this.plucked || this.time - this.mealAt < k.snackPause)) { this._pause(job, dt); return; }
    if (job.phase !== DONE) this._run(job, dt);
  }

  /* A paused step's clocks stop: the step's, a feel's, the eye hold's, and a zoom's linger. */
  _pause(job, dt) {
    job.at += dt;
    if (job.feel) { job.feel.at += dt; job.feel.touch += dt; }
    if (job.eye && job.eye.held != null) job.eye.held += dt;
    if (job.kind === 'zoom' && job.restUntil != null) job.restUntil += dt;
  }

  /* Why the brain's goals can't move her: wander off (scenarios and the rest soak turn it off), a paused brain, a scenario,
     a click's trip and the linger after it, another system's trip, or a probe's hold. */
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
    // A jet holds her body for its flight; only a hold with no jet behind it is a probe's.
    if (L.hold && !L.holdBy && (!this.jet || this.jet.phase === 'off')) return 'held';
    return null;
  }

  /* The job starts over once she is free, keeping its failed tactics. */
  _standDown(why) {
    this.held = why;
    this.stats.standDowns++;
    this._stopTrip(why === 'command' ? 'handoff' : true);
    // A click or another caller's trip waits for her landing; a reset, a scenario, a probe, or the brain going off can't.
    const hard = why !== 'command' && why !== 'after a command' && why !== 'another trip';
    if (hard) { this._landedSetDown(true); this.watches.clear(); }
    if (this.job) { this._putDown(this._entryOf(this.job.target), hard); this._unlook(this.job); }
    this._endHoverLook();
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
      // A thing held up to her eye comes back down before she lets go of it, never dropped from there.
      if (old.eye) this._lowerFrom(old);
      // She puts down what the old goal had her holding before the new goal's first step.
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
    // Play on the thing she was just looking over starts from the grip she has.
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
      case 'shelter': return this._rest(job, dt);
      case 'patrol': return this._patrol(job, dt);
      case 'zoom': return this._zoom(job);
      case 'aimless': return this._aimless(job, dt);
      case 'keep': if (this.keepOn && this.loco.carryMode) return this._keep(job); return this._unsupported(job);
      default: return this._unsupported(job);
    }
  }

  // Getting there

  /* 'going', 'arrived', 'unreachable', 'gone', 'wait' (interrupted, going again soon), or 'blocked' (interrupted too
     often). A trip to a thing ends within reach of it, never mid-jet. */
  _travel(job, target, urgency = null, max = this.knobs.tripMax) {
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
  _stopTrip(stop) {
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
  _endDesire(d, why) { if (d && this.loco.desire === d) this.loco._finish(false, why); }

  // Inspect

  _inspect(job, dt) {
    const k = this.knobs, e = this._entryOf(job.target);
    if (!e) return this._report(job, { unreachable: true }, 'no such thing');
    const keeps = this.lowering?.e === e;
    if (k.gentle) this._letOthersGo(e);
    switch (job.phase) {
      case 'go': return this._approach(job, e, 'look');
      case 'hover': return this._hovering(job, e, dt);
      case 'side': return this._side(job, e);
      case 'look': if (this._looked(job, e)) this._phase(job, 'test'); return;
      case 'test': {
        // After the first tap, one that misses just moves her on to the handling.
        if (k.careful && job.taps > 0 && job.sent && !this._touchingAny(job, e) && (!this._armsOn(job, e) || this._in(job) >= k.touchWait)) return this._phase(job, 'handle');
        const r = this._touchStep(job, e, 'attend', k.careful ? k.tapHold : k.testHold, this._arms(job), this._manner(job));
        if (r !== 'touched') return;
        if (!k.careful) return this._phase(job, 'handle');
        job.taps = (job.taps ?? 0) + 1; this.stats.taps++;
        return this._phase(job, 'tapped');
      }
      // A testing tap lifts off before the next goes, so each reads as a separate touch.
      case 'tapped': {
        // A tap that took hold lets go before its arm lifts off, or the lift drags the thing.
        if (k.gentle) for (const a of job.arms) if (this.arms.episodes[a]?.toy === e) this.arms.dropToy(a, 'a tap only');
        if (this._armsOn(job, e) && this._in(job) < 2) return;
        this._freeArms(job.id);
        return this._phase(job, job.taps >= k.taps ? 'handle' : 'test');
      }
      case 'handle': {
        if (k.gentle) return this._lookOver(job, e, dt);
        this._track(job, e);
        const touching = this._touchingAny(job, e);
        if (touching) { job.handled += dt; this._engage('inspect'); this._boutTouch(job, e); }
        if (!job.feature && job.handled >= k.featureAt) { job.feature = true; this.brain.observe(job.target, 'feature', e.kind ?? 'shape'); }
        const explored = this._explored(job.target);
        if ((explored && job.handled >= k.handleMin) || job.handled >= k.handleMax) return this._phase(job, 'release');
        if (job.sent && this._armsOn(job, e)) return;
        if (job.sent) this._boutEnd(job, e);
        if (job.bouts >= k.bouts) return this._phase(job, 'release');
        // A handling bout that never touched counts as a blocked step; an ended one that did hands over to the next bout.
        if (job.sent && job.boutTouched === 0 && !this._recoiled(job)) return this._fail(job, 1, 'lost it');
        if (!this._sendStep(job, e, 'held', k.handleHold, 1, null, this._manner(job))) return;
        this._boutStart(job);
        job.bouts++; job.boutTouched = 0;
        return;
      }
      case 'release': {
        if (!job.letGo) { this._boutEnd(job, e); if (!keeps) this._letGoOf(e); this._freeArms(job.id); job.letGo = true; this._engage(null); }
        if (!keeps && this._anyOn(e)) { if (this._in(job) < k.letGoWait) return; this.stats.releaseLate++; }
        this.stats.inspections++;
        const outcome = this.keepOn ? inspectedOutcome({ nets: job.nets, arms: job.used.size, failed: job.failed, feature: job.feature, handled: job.handled }, k)
          : inspectOutcome({ moved: job.moved > k.pushBy, feature: job.feature, handled: job.handled }, k);
        return this._report(job, { done: 'success', outcome }, 'inspected');
      }
    }
  }

  // Play

  _play(job, dt) {
    const k = this.knobs, e = this._entryOf(job.target);
    if (!e) return this._report(job, { unreachable: true }, 'no such thing');
    this._track(job, e);
    // Her play runs from the first bout that touched the toy, the rests between bouts included.
    this._engage(job.played && (job.phase === 'bout' || job.phase === 'rest' || job.phase === 'beat' || job.phase === 'gap' || job.phase === 'shift') ? 'play' : null);
    switch (job.phase) {
      case 'go': if (k.beats && this._peeling(job.lastArm) && this._in(job) < k.peelWait) return; return this._approach(job, e, 'look');
      case 'hover': return this._hovering(job, e, dt);
      case 'side': return this._side(job, e);
      case 'look': if (this._looked(job, e)) this._phase(job, this._handPhase(job)); return;
      case 'beat': return this._beat(job, e, dt);
      case 'reach': if (this._peeling(job.lastArm) && this._in(job) < k.peelWait) return; return this._reachMove(job, e);
      case 'gap': return this._gap(job, e);
      case 'shift': return this._shift(job);
      case 'bout': {
        if (this._dist(e) > k.nearR + 0.2 && !this._armsOn(job, e)) { this._freeArms(job.id); return this._phase(job, 'go'); }
        if (!job.sent) {
          if (this._sendStep(job, e, 'held', span(this.rng, k.playBout), this._arms(job), job.lastArm)) { if (!this.keepOn) job.playFrom ??= this.time; this._boutStart(job); }
          job.boutTouched = 0;
          return;
        }
        // With keep on, her play runs from her first touch of the toy, not from the first reach sent.
        if (this._touchingAny(job, e)) { job.handled += dt; job.played = true; if (this.keepOn) job.playFrom ??= this.time; this._boutTouch(job, e); }
        if (this._armsOn(job, e)) {
          if (job.boutTouched === 0 && this._in(job) >= k.touchWait) this._fail(job, 1, 'no touch');
          return;
        }
        this._boutEnd(job, e);
        if (job.boutTouched === 0) { if (this._recoiled(job)) { job.sent = false; return; } return this._fail(job, 1, 'no touch'); }
        // Reported as it accrues: a game switched past its floor teaches her opinion too.
        if (this.keepOn) this.brain.report({ goal: job.id, outcome: this._played(job) });
        job.lastArm = job.arms[0] ?? null;
        this._freeArms(job.id);
        job.sent = false;
        if (this.time - job.playFrom >= job.playFor) return this._phase(job, 'release');
        job.restUntil = this.time + span(this.rng, k.playRest);
        return this._phase(job, 'rest');
      }
      case 'rest': if (this.time >= job.restUntil) this._phase(job, 'bout'); return;
      case 'release': {
        if (!job.letGo) { this._boutEnd(job, e); this._letGoOf(e); this._freeArms(job.id); job.letGo = true; this._engage(null); }
        if (this._anyOn(e)) { if (this._in(job) < k.letGoWait) return; this.stats.releaseLate++; }
        this.stats.plays++;
        return this._report(job, { done: 'success', outcome: this.keepOn ? this._played(job) : playOutcome(job.moved) }, 'played');
      }
    }
  }

  _played(job) { return playedOutcome({ nets: job.nets, arms: job.used.size, failed: job.failed, catches: job.catches }, this.knobs); }

  /* One beat with the arm that didn't take the last: a lift grips a light toy, raises it, and lets it fall; a pull draws
     it toward her; a tap pats it; a swipe crosses it. A beat that misses is followed by a tap. */
  _beat(job, e, dt) {
    const k = this.knobs, A = this.arms;
    if (this._dist(e) > k.nearR + 0.2 && !this._armsOn(job, e)) { this._dropBeat(job); job.lastArm = job.arms[0] ?? job.lastArm; this._freeArms(job.id); return this._phase(job, 'go'); }
    if (!job.sent) {
      job.beat = job.miss ? 'tap' : pickBeat(this.beatRng, job.beat ?? null, this.host.carryable(job.target), this.host.weightOf(job.target) > k.pullMax);
      const grip = job.beat === 'lift' || job.beat === 'pull';
      if (!this._sendStep(job, e, 'held', grip ? k.gripWait : 1, 1, job.lastArm, this._feelReach(job, grip), job.beat === 'swipe' ? (a, o) => this._swipe(job, a, e, o) : null)) return;
      job.moving = false; job.boutTouched = 0; job.beatP0 = this._pointOf(e, job.beatP0 ?? [0, 0, 0]); job.feel = null; job.grab = null;
      this.stats.beats++;
      this._note(job, 'beat', job.beat);
      if (!this.keepOn) job.playFrom ??= this.time;
      this._boutStart(job);
      return;
    }
    if (this._touchingAny(job, e)) { job.handled += dt; job.played = true; if (this.keepOn) job.playFrom ??= this.time; this._boutTouch(job, e); }
    const a = job.arms[0], ep = A.episodes[a], grip = job.beat === 'lift' || job.beat === 'pull';
    // A grab to play takes more than a fingertip: a short wrap first, and one that never holds leaves the beat a tap.
    if (grip && !job.moving && k.feel && !job.grab && ep?.h && ep.toy === e) {
      const f = this._feel(job, e, a, FEEL_KNOBS.playSegs, FEEL_KNOBS.playMax);
      if (f === 'hold' || f === 'failed') job.grab = f;
    }
    if (grip && !job.moving && ep?.h && ep.toy === e && (!k.feel || job.grab === 'hold' || job.grab === 'skip')) {
      // From where the arm holds it, not the toy's center, so the reach starts where its seals already are.
      const G = A.gripPos, p = this._p, c = this.pose.center;
      p[0] = G[a * 3]; p[1] = G[a * 3 + 1]; p[2] = G[a * 3 + 2];
      if (job.beat === 'lift') p[1] += k.liftBy;
      else { const dx = c[0] - p[0], dz = c[2] - p[2], l = Math.max(1e-6, Math.hypot(dx, dz)); p[0] += (dx / l) * k.pullBy; p[2] += (dz / l) * k.pullBy; p[1] += 0.03; }
      // Out of a solid on the side the grip comes from; a pull with no room tries a lift, and a lift with none fails.
      if (k.playFix) {
        const from = [G[a * 3], G[a * 3 + 1], G[a * 3 + 2]];
        let ok = A.clearAim?.(a, p, undefined, from);
        if (ok === false && job.beat === 'pull') { p[0] = from[0]; p[1] = from[1] + k.liftBy; p[2] = from[2]; ok = A.clearAim(a, p, undefined, from); }
        if (ok === false) return this._fail(job, 1, 'no room to move it');
      }
      this._raise(a, -1);
      if (A.reach(a, p, { speed: k.moveSpeed, hold: 0.4 })) {
        this._mark(a, job.id, 'held', e); job.moving = true;
        // A grab that held first restarts the beat clock.
        if (job.feel) job.at = this.time;
      }
    }
    const on = this.mine[a] === job.id && !!A.arms[a]?.goal && this._ours(a, A.arms[a].goal);
    const feeling = !!job.feel && !job.grab && !job.moving;
    if (on && this._in(job) < k.beatMax && !(grip && !job.moving && !feeling && this._in(job) >= k.gripWait)) return;
    // A tap can take a grip too, and a grip left on the toy loads its seals through the gap's turn or trip.
    if (A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
    this._boutEnd(job, e);
    if (k.frustrate && !(!job.boutTouched && this._recoiled(job)) && this._frustrated(job, e)) return;
    if (!job.boutTouched) {
      if (this._recoiled(job)) { job.sent = false; return; }
      // Two misses running are one failed tactic: a beat is play, and one that misses only sends the next.
      if (job.miss && job.beat !== 'swipe' && !k.frustrate) { job.miss = false; return this._fail(job, 1, 'no touch'); }
      job.miss = true;
    } else {
      job.miss = false;
      if (this.keepOn) this.brain.report({ goal: job.id, outcome: this._played(job) });
    }
    job.lastArm = a ?? job.lastArm;
    this._freeArms(job.id);
    job.sent = false;
    if (this.time - job.playFrom >= job.playFor) return this._phase(job, 'release');
    job.gapUntil = this.time + span(this.beatRng, k.beatGap);
    job.shiftIn = (job.shiftIn ?? Math.round(span(this.beatRng, k.shiftEvery))) - 1;
    return this._phase(job, 'gap');
  }

  /* Between beats: a toy that got out of reach is followed; every few beats she moves round to another side of it; one
     she has come to face away from is turned to. */
  _gap(job, e) {
    const k = this.knobs;
    if (this._dist(e) > k.nearR + 0.05) return this._phase(job, 'go');
    if (this.time < job.gapUntil || (this._peeling(job.lastArm) && this._in(job) < k.peelWait)) return;
    if (job.shiftIn <= 0) {
      job.shiftIn = Math.round(span(this.beatRng, k.shiftEvery));
      const p = this._pointOf(e, this._p), c = this.pose.center, from = Math.atan2(c[2] - p[2], c[0] - p[0]), side = this.beatRng.next() < 0.5 ? 1 : -1;
      job.spot = null;
      for (const th of [0.8, -0.8, 1.2, -1.2]) {
        const q = [p[0] + k.shiftR * Math.cos(from + th * side), 0, p[2] + k.shiftR * Math.sin(from + th * side)];
        if (this._open(q)) { job.spot = q; break; }
      }
      if (job.spot) { this.stats.shifts++; return this._phase(job, 'shift'); }
      this.stats.noShift++;
      // With rock too close for a floor spot round it, she pivots over it instead.
      if (k.pivot > 0 && this._command(job, wrap(this.pose.yaw + side * k.pivot), 'pivot')) { this.stats.pivots++; return; }
    }
    if (this._stepTurn(job, e, k.gapTurnFrom)) return;
    return this._phase(job, 'beat');
  }

  _shift(job) {
    const s = this._travel(job, job.spot, this.loco.knobs.wanderUrgency ?? 0.25);
    if (s === 'going' || s === 'wait') return;
    job.spot = null; job.yields = 0;
    return this._phase(job, 'gap');
  }

  /* Arm a swipes past the toy, across where it lies. A reach whose target lies in a solid moves on at once
     (arm-blocked.js), so the swipe turns to the other side or rises, else it is a tap. */
  _swipe(job, a, e, opts) {
    const A = this.arms, r = extent(e.kind, e.size) / 2, p = this._pointOf(e, this._p), side = this.beatRng.next() < 0.5 ? 1 : -1;
    this.mantle.rootWorld(a, this._root);
    for (const [sd, up] of [[side, 0.7], [-side, 0.7], [side, 1.5]]) {
      const q = swipePoint(this._root, p, r, this.knobs.swipePast, p[1] + r * up, sd);
      if (A.sdf && !(A.sdf.distance(q[0], q[1], q[2], this._q) > 0.01)) continue;
      return A.reach(a, q, opts);
    }
    job.beat = 'tap';
    return A.reachToy(a, e, { ...opts, hold: 1 });
  }


  // A bout is measured from her first touch of the thing to her arms coming off it, never across a rest or a reach on
  // its way (?keep=0 measures nothing).

  _boutStart(job) { if (this.keepOn) { job.boutOn = true; job.boutP = null; } }

  /* A first touch catchBy or more from where her last bat left the thing is a catch. */
  _boutTouch(job, e) {
    if (!job.boutOn || job.boutP) return;
    const q = job.boutP = this._pointOf(e, [0, 0, 0]), b = job.batAt;
    if (b && Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) >= this.knobs.catchBy) job.catches++;
    job.batAt = null;
  }

  /* A bout that touched leaves its net shift for the outcome; one that moved the thing catchBy or more is a bat. */
  _boutEnd(job, e) {
    if (!job.boutOn) return;
    job.boutOn = false;
    const p = job.boutP;
    if (!p || !e) return;
    const q = this._pointOf(e, [0, 0, 0]), net = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    job.nets.push(net);
    job.batAt = net >= this.knobs.catchBy ? q : null;
  }

  // Eat: the plucking and the meal are _food's.

  _eat(job) {
    const k = this.knobs, e = this._entryOf(job.target);
    if (!e) return this._report(job, { unreachable: true }, 'no such snail');
    switch (job.phase) {
      case 'go': return this._approach(job, e, 'look');
      case 'side': return this._side(job, e);
      case 'look': {
        if (!job.looked) { this._pointOf(e, this._p); job.look = [...this._p]; this.pose.attend(job.look); job.looked = true; }
        if (this._in(job) >= Math.min(1, k.lookWait) || !this.pose.turning) { this._unlook(job); this._phase(job, 'test'); }
        return;
      }
      case 'test': {
        if (this.plucked?.id === job.target) { job.touched = true; return this._phase(job, 'mouth'); }
        this._touchStep(job, e, 'held', 3, this._arms(job));
        return;
      }
      case 'mouth': {
        // _food eats it at her mouth (the brain's ate() ends the goal), or puts it back when the grip slips or the fetch stalls.
        if (this.plucked?.id !== job.target) { this._freeArms(job.id); this._fail(job, 1, 'slipped'); }
        return;
      }
    }
  }

  // Grip, stow, carry home, and set down beside the den (Section 14), judged by her grip and where the thing lies. A carry
  // that fails puts it down and ends failed: unreachable discounts play on the thing as well.

  _keep(job) {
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
  _stow(job, e, a) {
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

  _gripOn(e) {
    const A = this.arms;
    for (let a = 0; a < this.n; a++) if (A.episodes[a]?.h && A.episodes[a].toy === e && a !== this.lowering?.a) return a;
    return -1;
  }

  _carrying(job, e) {
    const j = this.loco.carryMode?.job[job.carry], ep = this.arms.episodes[job.carry];
    return !!j && j === job.carryJob && j.toy === e && !!ep?.h && ep.toy === e;
  }

  /* Ends this keep's carry job, then any other grip on e; true if anything was let go. */
  _dropCarry(job, e) {
    const C = this.loco.carryMode, own = !!job.carryJob && C?.job[job.carry] === job.carryJob;
    if (own) C.letGo(job.carry);
    job.carryJob = null;
    return this._letGoOf(e) || own;
  }

  _flying() { return !!this.jet && this.jet.phase !== 'off'; }

  _carryArm(e) {
    const C = this.loco?.carryMode;
    if (C && e) for (let a = 0; a < this.n; a++) if (C.job[a]?.toy === e) return a;
    return -1;
  }

  /* Lets go of e: at once on the floor or when `now`, but a thing she carries in a swim or hop stays held until she lands.
     true if something was let go, false if nothing held it, 'later' when it waits for the landing. */
  _putDown(e, now = false) {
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
  _landedSetDown(now = false) {
    const S = this.setDown;
    if (!S) return;
    if (!now && this._flying() && this._carryArm(S.e) >= 0 && this.time - S.at < this.knobs.landWait) return;
    this.setDown = null;
    if (this._letGoOf(S.e)) this.stats.putDowns++;
  }

  /* Section 11's survival check, one per placed thing, from where it comes to rest: one at her den and within stayR
     of that spot `survive` s later counts; one that leaves the den or that spot first fell. */
  _survival(dt) {
    for (const W of this.watches.values()) this._survive(W, dt);
  }

  _survive(W, dt) {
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

  // Rest and shelter: in her den, the host's curl and the den's dig take over.

  _rest(job, dt) {
    const k = this.knobs, H = this.host;
    if (job.phase === 'go' || job.phase === 'bed') {
      if (job.phase === 'go' && H.inDen && !this.trip) return this._phase(job, 'in');
      const s = this._travel(job, job.phase === 'bed' ? job.spot : this._denPoint());
      if (s === 'arrived') return this._phase(job, 'in');
      if (s === 'unreachable' || s === 'blocked') return this._report(job, job.phase === 'bed' ? { done: 'failed' } : { unreachable: true }, `den ${s}`);
      return;
    }
    if (!job.snug && this.den?.state === 'snug') { job.snug = true; this.stats.rests++; this._note(job, 'snug', null); }
    // In her den but over rock, where no bowl can be dug: once to the nearest open sand in it, then she gives up.
    const D = this.den;
    if (D && !job.snug && D.state !== 'settle' && D.state !== 'snug' && this._in(job) > k.settleWait) {
      job.spot = job.bed ? null : this._bedSpot();
      if (!job.spot) return this._report(job, { done: 'failed' }, 'no sand to settle on');
      job.bed = true;
      return this._phase(job, 'bed');
    }
    job.out = H.inDen ? 0 : (job.out ?? 0) + dt;
    if (job.out > k.restOut) return this._phase(job, 'go');
    if (job.kind === 'shelter' && this._in(job) >= k.shelterFor) this._report(job, { done: 'success' }, 'sheltered');
  }

  /* The open floor nearest her den's center, within its reach, or null. */
  _bedSpot() {
    const c = this._denPoint(), r = this.host.knobs.denReach;
    for (let i = 1; i <= 4; i++) {
      for (let j = 0; j < 8; j++) {
        const th = (j / 8) * 2 * Math.PI, p = [c[0] + (r * i / 4) * Math.cos(th), 0, c[2] + (r * i / 4) * Math.sin(th)];
        if (this._open(p)) return p;
      }
    }
    return null;
  }

  _denPoint() {
    const H = this.host, c = denCenter(H.site, this.den?.dens, H.knobs.denReach);
    return [c[0], 0, c[1]];
  }

  // Patrol

  _patrol(job) {
    const k = this.knobs;
    switch (job.phase) {
      case 'pick': {
        const c = this.pose.center, spots = ringSpots(c, this.rng, k.patrolNear, k.patrolFar, 12).filter((p) => this._open(p));
        const p = this.grid.pick(spots, this.time);
        if (!p) return this._report(job, { done: 'failed' }, 'nowhere to patrol');
        job.spot = p;
        return this._phase(job, 'leg');
      }
      case 'leg': {
        const s = this._travel(job, job.spot);
        if (s === 'arrived') { this.stats.legs++; job.dwellUntil = this.time + span(this.rng, k.patrolDwell); return this._phase(job, 'dwell'); }
        if (s === 'unreachable' || s === 'blocked' || s === 'gone') {
          job.yields = 0;
          if (++job.misses >= 3) return this._report(job, { done: 'failed' }, 'patrol blocked');
          return this._phase(job, 'pick');
        }
        return;
      }
      case 'dwell': {
        if (this.time < job.dwellUntil) return;
        if (++job.leg >= job.legs) { this.stats.patrols++; return this._report(job, { done: 'success' }, 'patrolled'); }
        return this._phase(job, 'pick');
      }
    }
  }

  // Zoomies: legs to far spots she hasn't stood in lately, each a swim or a hop; the brain ends the spell.

  _zoom(job) {
    const k = this.knobs;
    switch (job.phase) {
      case 'pick': {
        if (this.time < (job.retryAt ?? 0)) return;
        const c = this.pose.center, p = this.grid.pick(floorSpots(this.rng, TANK, 32).filter((q) => Math.hypot(q[0] - c[0], q[2] - c[2]) >= k.zoomNear && this._open(q)), this.time);
        if (!p) return this._zoomMiss(job, 'nowhere to zoom');
        job.spot = p;
        return this._phase(job, 'leg');
      }
      case 'leg': {
        const s = this._travel(job, job.spot);
        if (s === 'going' || s === 'wait') return;
        // Out of breath she lands where she is and waits for it, not a miss.
        if (s === 'unreachable' && /breath|winded|heart/.test(this.loco.goLast?.reason ?? '') && this.jet) {
          this.stats.zoomBreaths++;
          const D = this.jet.debt;
          job.restUntil = this.time + Math.max(1, (D.debt - D.k.jetReady) * D.k.jetRecover);
          return this._phase(job, 'land');
        }
        if (s !== 'arrived') return this._zoomMiss(job, `leg ${s}`);
        const pick = this.loco.goLast?.pick ?? '';
        job.leg++; job.misses = 0; job.yields = 0;
        this.stats.zoomLegs++; if (job.leg === 1) this.stats.zooms++;
        if (pick.startsWith('swim')) this.stats.zoomSwims++; else if (pick.startsWith('hop')) this.stats.zoomHops++;
        job.restUntil = this.time + span(this.rng, k.zoomRest);
        return this._phase(job, 'land');
      }
      case 'land': if (this.time >= job.restUntil && !this._flying()) this._phase(job, 'pick'); return;
    }
  }

  _zoomMiss(job, why) {
    this.stats.zoomMisses++;
    job.yields = 0;
    if (++job.misses < this.knobs.zoomMisses) { job.retryAt = this.time + this.knobs.retryWait; return this._phase(job, 'pick'); }
    return this._report(job, { done: job.leg ? 'success' : 'failed' }, why);
  }

  // Aimless

  _aimless(job, dt) {
    const k = this.knobs;
    this.stats.aimlessS += dt;
    if (k.gentle) this._letOthersGo(null, job.id);
    if (this.time >= job.until && !this.trip) return this._report(job, { done: 'success' }, 'drifted');
    if (job.phase === 'texture' || this.time >= job.texUntil) {
      this._freeArms(job.id); this._stopTrip(true); this._engage(null);
      job.tex = pickTexture(this.rng, job.tex);
      job.texUntil = this.time + span(this.rng, k.textureFor);
      job.sent = false; job.spot = null;
      this.stats.textures[job.tex] = (this.stats.textures[job.tex] ?? 0) + 1;
      return this._phase(job, job.tex);
    }
    switch (job.phase) {
      case 'near': {
        if (job.sent) return;
        if (!job.spot) {
          const c = this.pose.center, spots = ringSpots(c, this.rng, k.nearHop[0], k.nearHop[1], 8).filter((p) => this._open(p));
          if (!spots.length) { job.texUntil = this.time; return; }
          job.spot = spots[0];
        }
        const s = this._travel(job, job.spot, this.loco.knobs.wanderUrgency ?? 0.25);
        if (s !== 'going' && s !== 'wait') { job.sent = true; job.texUntil = Math.min(job.texUntil, this.time + 2); }
        return;
      }
      case 'touch': {
        if (job.sent) return;
        job.sent = true;
        const c = this.pose.center;
        let p = null;
        for (let i = 0; i < (k.gentle && k.toyClear > 0 ? 6 : 1) && !p; i++) {
          const th = this.rng.next() * 2 * Math.PI, q = [c[0] + k.touchOut * Math.cos(th), 0.02, c[2] + k.touchOut * Math.sin(th)];
          if (!(k.gentle && k.toyClear > 0) || !this._nearToy(q, k.toyClear)) p = q;
        }
        if (!p) return;
        const a = this._best(p, 'attend', 1)[0];
        if (a === undefined || !this.arms.claim(a, 'attend')) return;
        if (!this.arms.reach(a, p, { hold: 1.5 })) { this.arms.unclaim(a, 'attend'); return; }
        this._mark(a, job.id, 'attend', null);
        return;
      }
      case 'self': return this._thumb(job, dt);
      case 'curl': {
        if (job.sent) return;
        job.sent = true;
        const a = this._best(this.pose.center, 'attend', 1)[0];
        if (a === undefined || !this.arms.claim(a, 'attend')) return;
        if (this.arms.tuck(a, 1)) this._mark(a, job.id, 'attend', null); else this.arms.unclaim(a, 'attend');
        return;
      }
    }
  }

  /* Self-play: one free arm's tip goes to its neighbor's middle; only the time they touch counts as thumb-wrestling. */
  _thumb(job, dt) {
    const A = this.arms;
    if (!job.sent) {
      job.sent = true;
      const free = this._best(this.pose.center, 'attend', this.n, false);
      const a = free.find((i) => free.includes((i + 1) % this.n));
      if (a === undefined) { job.texUntil = this.time; return; }
      job.pair = [a, (a + 1) % this.n];
      if (!A.claim(a, 'attend')) { job.texUntil = this.time; return; }
      if (!A.reach(a, this._mid(job.pair[1], this._q), { hold: 3 })) { A.unclaim(a, 'attend'); job.texUntil = this.time; return; }
      this._mark(a, job.id, 'attend', null);
    }
    const [a, b] = job.pair ?? [];
    if (a === undefined) return;
    const g = A.arms[a].goal;
    if (g && g === this.req[a]) { const t = g.target; this._mid(b, this._q); t[0] = this._q[0]; t[1] = this._q[1]; t[2] = this._q[2]; }
    else if (g) { this._forget(a); job.pair = null; job.texUntil = this.time; return; }
    else if (this.mine[a] === job.id && this._in(job) > 1 && A.claim(a, 'attend')) {
      if (A.reach(a, this._mid(b, this._q), { hold: 3 })) this._mark(a, job.id, 'attend', null); else A.unclaim(a, 'attend');
    }
    let touching = false;
    for (const o of A.tastes) if (o.arm === a && o.thing === 'self') { touching = true; break; }
    this._engage(touching ? 'thumb' : null);
    if (touching) this.stats.thumbS += dt;
  }

  _mid(b, out) {
    const X = this.arms.bodies[b].X, m = Math.floor(this.arms.bodies[b].n / 2) * 3;
    out[0] = X[m]; out[1] = X[m + 1]; out[2] = X[m + 2];
    return out;
  }

  _unsupported(job) {
    if (this._in(job) < 1) return;
    this.stats.unsupported++;
    this._report(job, { done: 'unsupported' }, `no body work for ${job.kind} yet`);
  }

  // Shared steps

  /* Unreachable ends the goal; a trip lost to interruptions too often ends it blocked. Out of her sight, she heads for
     where she last saw the thing; at that spot without it, the goal ends and the sighting is forgotten. */
  _approach(job, e, next) {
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

  /* True once she sets off to hold station beside a thing no way reaches, to look, then let go into the parachute. The goal
     still ends out of reach. */
  _hoverLookAt(job, e) {
    const S = this.loco.swimMode;
    // Perched, a launch waits on her anchors; she looks from the perch instead.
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

  _hovering(job, e, dt) {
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

  /* Returns whether the brain's look has held on `id` for its attention hold, or left it after holding. */
  _looking(H, id, dt) {
    const on = this.brain.look === id;
    if (on) H.seen += dt;
    return H.seen >= this.brain.T.attention.hold || (!on && H.seen > 0);
  }

  _endHoverLook() {
    const H = this.hoverLook, P = this.paused, S = this.loco.swimMode;
    this.hoverLook = null; this.paused = null;
    if (H && S?.trip?.station?.tag === H) S.release('let go');
    if (P && S?.trip === P.trip && S.trip?.hold) S.release('looked');
  }

  /* A pause builds from the novelty of what her eyes hold while she swims. A zoom leg, a look's own hold, and her goal's
     target never pause her. */
  _pauses(dt) {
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
    // A redirect changes the trip's desire in place, which starts a new trip here.
    if (this._pauseTrip !== T || this._pauseD !== T.d) { this._pauseTrip = T; this._pauseD = T.d; this._pausedIds.clear(); this.pull = 0; this._pullOn = null; }
    const id = B.look, th = id ? B.know.things.get(id) : null, mine = id === B.goal?.target, goal = B.goal?.id ?? null;
    // The pull belongs to the thing that built it: another thing in her eye, or another goal, starts it over.
    if (goal !== this._pullGoal || (id && id !== this._pullOn)) { this.pull = 0; this._pullOn = id; this._pullGoal = goal; }
    const nov = th && !mine && !this._pausedIds.has(id) && this.host.sees(id) && this._entryOf(id) ? th.novelty ?? 0 : 0;
    this.pull = pausePull(this.pull, nov, dt, S.knobs);
    // A full pull waits for room: she stops at the first spot her body fits, while the thing still holds her.
    if (this.pull < 1) return;
    if (S.pause({ look: this._pointOf(this._entryOf(id), [0, 0, 0]), why: `look at ${id}` }) !== true) return;
    this.paused = { id, trip: T, seen: 0 };
    this._pausedIds.add(id);
    this.pull = 0;
    this.stats.pauses++;
    this._note(this.job, 'pause', `to look at ${id}`);
  }

  /* A thing whose body is lost leaves her knowledge; the core ends the goal on it once. */
  _retire(job) {
    job.phase = DONE;
    this._note(job, 'gone', job.target);
    this.host.gone(job.target);
  }

  /* The other-side tactic: the floor past the thing, then a fresh look and touch; a side she can't get to is a failure.
     Against rock or glass there is no other side, and two bracing arms there tip her, so she puts down and tries one arm. */
  _side(job, e) {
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

  /* Her eye leads her arm: the brain's look settled on a toy, or lookWait gone by; a turn this look began runs first. */
  _looked(job, e) {
    if (this._stepTurn(job, e)) return false;
    const i = this.host.toyAt.get(job.target);
    if (i !== undefined && this.attention?.lookingAt(i)) return true;
    return this._in(job) >= this.knobs.lookWait;
  }

  /* A reach that must touch: sent once, then 'going', 'touched', or a failure after touchWait (recoil pauses the clock). */
  _touchStep(job, e, tier, hold, n, opts = null) {
    if (!job.sent) { this._sendStep(job, e, tier, hold, n, null, opts); job.boutTouched = 0; if (!job.sent) return 'none'; }
    if (this._touchingAny(job, e)) return 'touched';
    if (!this._armsOn(job, e) && this._recoiled(job)) { job.sent = false; return 'going'; }
    if (this._in(job) >= this.knobs.touchWait || !this._armsOn(job, e)) { this._fail(job, 1, 'no touch'); return 'failed'; }
    return 'going';
  }

  /* True once an arm is sent; no arm free for armWait, or a body still tipped that long, is a failed tactic. `how(a, opts)`
     sends arm a some other way than a reach for e. */
  _sendStep(job, e, tier, hold, n, avoid = null, opts = null, how = null) {
    const A = this.arms, tipped = this._tipped();
    job.arms = [];
    if (!tipped) {
      this._pointOf(e, this._p);
      const skip = this.knobs.playFix && job.blocked?.size ? job.blocked : null;
      let picks = this._best(this._p, tier, n + (avoid === null ? 0 : 1), true, e, skip);
      // Only arms that failed blocked here could go: sending one again is no new tactic.
      if (!picks.length && skip && this._best(this._p, tier, 1, true, e).length) { job.noArm = null; this._fail(job, 1, 'every arm blocked'); return false; }
      if (avoid !== null && picks.length > n) picks = picks.filter((a) => a !== avoid);
      let unclear = 0;
      for (const a of picks.slice(0, n)) {
        if (!A.claim(a, tier)) continue;
        A.aimMiss = false;
        if (!(how ? how(a, { ...opts, hold }) : A.reachToy(a, e, { ...opts, hold }))) { if (A.aimMiss) unclear++; A.unclaim(a, tier); continue; }
        this._mark(a, job.id, tier, e);
        job.arms.push(a);
      }
      // No target by the thing clears the furniture: the step fails at once, never as a wait for a free arm.
      if (!job.arms.length && unclear && this.knobs.playFix) { job.noArm = null; this._fail(job, 1, 'no clear way to it'); return false; }
    }
    job.sent = job.arms.length > 0;
    job.at = this.time;
    if (job.sent) { job.noArm = null; job.up0 = this._up[1]; return true; }
    // Arms still busy just after a landing come free within a moment.
    job.noArm ??= this.time;
    if (this.time - job.noArm >= this.knobs.armWait) { job.noArm = null; this._fail(job, 1, tipped ? 'tipped' : 'no free arm'); }
    return false;
  }

  _tipped() { return this.mantle.up(this._up)[1] < this.knobs.tipY; }

  /* Arms ranked for point p at `tier`; `near` false skips the reach limit (self-play). An arm holding `own` stays a candidate,
     and none in `skip` is one. */
  _best(p, tier, n, near = true, own = null, skip = null) {
    const A = this.arms, L = this.loco, P = this.pose, cs = this._cands, R = A.reflexes;
    for (let a = 0; a < this.n; a++) {
      const c = cs[a], g = A.arms[a].goal, ep = A.episodes[a];
      this.mantle.rootWorld(a, c.root);
      c.owner = A.owner[a]; c.anchored = A.anchorCount[a] > 0;
      c.calm = !R?.state?.[a] || R.state[a] === 'calm';
      c.free = (!g || (this.mine[a] > 0 && this._ours(a, g)) || g.kind === 'gesture') && (!ep || (own && ep.toy === own)) && (L.task?.[a] ?? null) === null && a !== L.breakArm;
      if (skip?.has(a)) c.free = false;
    }
    const eyes = P.eyeCenters(), ek = P.eyeKnobs, eye = eyes[chooseEye(P.yaw, eyes, p, ek.eyeAhead, ek.favor)];
    const k = near ? this.knobs : { ...this.knobs, reachR: Infinity };
    return rankArms(cs, p, eye, P.center, tier, k).slice(0, n).map((r) => r.i);
  }

  _phase(job, phase) {
    // A heading command never rides into a trip.
    if ((phase === 'go' || phase === 'shift') && this.turn?.job === job.id) this._clearTurn();
    job.phase = phase; job.at = this.time; job.sent = false; job.noArm = null; job.turned = 0;
    this._note(job, phase, null);
  }

  /* A failed tactic (Section 10): the far side first, then a put-down and two arms; the core ends the episode at endAfter. */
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
    // Three failures that never once touched the thing mean she can't reach it, which the brain discounts for a while.
    if (job.failed >= E.endAfter) { if (!job.touched && job.target) this._report(job, { unreachable: true, looked: true }, 'never touched'); else job.phase = 'end'; return; }
    if (job.failed >= E.putDownAfter) {
      if (this._letGoOf(this._entryOf(job.target))) this.stats.putDowns++;
      job.phase = job.kind === 'play' ? this._handPhase(job) : job.kind === 'keep' ? 'go' : 'test';
      return;
    }
    job.spot = null;
    job.phase = 'side';
  }

  /* Arms that failed blocked on a goal sit out its sends to its end, through a restart of its job; one blocked while the
     step stood paused or unsent sits out nothing. The tally's arms are taken either way. */
  _blockArms(job, keep) {
    const S = this.host.tally.arms;
    if (keep) {
      const M = this.blockedOn ??= new Map();
      if (!job.blocked) M.set(job.id, job.blocked = new Set());
      for (const a of S) job.blocked.add(a);
    }
    S.clear();
  }

  /* The phase her arms start the thing's work in once she is there. */
  _handPhase(job) { return job.kind === 'play' ? (this.knobs.beats ? 'beat' : 'bout') : job.kind === 'keep' ? 'grip' : 'test'; }

  /* An inspection's reach goes slow, a play beat's brisk, and every one brisk while she is grumpy (a lift or pull's
     second reach keeps moveSpeed). */
  _manner(job) {
    const k = this.knobs;
    if ((k.marks && this.brain.word.word === 'grumpy') || (k.beats && job.kind === 'play')) return { speed: k.brisk };
    if (k.careful && job.kind === 'inspect') return { speed: k.slow };
    return null;
  }

  /* Standing, only a commanded heading turns her body (locomotion.js); a look alone moves her eyes. A thing turnMin or
     more off her looking eye and `from` m or more away flat gets one; true if a turn began. */
  _turnTo(job, e, from = this.knobs.turnFrom) {
    const k = this.knobs, P = this.pose;
    if (!k.turnTo) return false;
    this._pointOf(e, this._p);
    if (Math.hypot(this._p[0] - P.center[0], this._p[2] - P.center[2]) < from) return false;
    const eyes = P.eyeCenters(), ek = P.eyeKnobs, eye = chooseEye(P.yaw, eyes, this._p, ek.eyeAhead, ek.favor);
    const turn = eyeTurn(P.yaw, eye, eyes[eye], this._p, ek.eyeAhead);
    return Math.abs(turn) >= k.turnMin && this._command(job, wrap(P.yaw + Math.sign(turn) * Math.min(Math.abs(turn), k.turnStep)), 'turn');
  }

  /* Commands heading `yaw` for this job; never over another caller's command, in flight, or off the level. */
  _command(job, yaw, why) {
    const P = this.pose;
    if (!this.knobs.turnTo || this.turn || Number.isFinite(P.command) || this._flying() || this.mantle.up(this._up)[1] < 0.7) return false;
    P.command = yaw;
    this.turn = { cmd: yaw, at: this.time, job: job.id };
    this.stats.turns++;
    this._note(job, why, wrap(yaw - P.yaw).toFixed(2));
    return true;
  }

  /* The command stands until her body has faced it for turnDwell, or turnMax if she never gets there, and is dropped
     when another caller has set one. */
  _turning() {
    const T = this.turn, P = this.pose, k = this.knobs;
    if (!T) return;
    if (P.command !== T.cmd) { this.turn = null; return; }
    if (T.reached == null && Math.abs(wrap(P.yaw - T.cmd)) < 0.15) T.reached = this.time;
    if (T.reached != null ? this.time - T.reached >= k.turnDwell : this.time - T.at > k.turnMax) this._clearTurn();
  }

  _clearTurn() {
    if (this.turn && this.pose.command === this.turn.cmd) this.pose.command = null;
    if (this.turn) this.turnEnd = { job: this.turn.job, at: this.time };
    this.turn = null;
  }

  /* A turn of this job's runs, or its stations still hold her arms (they linger a moment after it): an arm sent then
     comes from the far side and misses. */
  _turnHolds(job) {
    if (this.turn?.job === job.id) return true;
    const E = this.turnEnd;
    return !!E && E.job === job.id && this.time - E.at < this.knobs.turnSettle && (this.loco.state?.stations ?? 0) > 0;
  }

  /* A turn in steps of turnStep, each on fresh stations once the last let go; true while one runs or holds her arms. */
  _stepTurn(job, e, from) {
    if (this._turnHolds(job)) return true;
    if ((job.turned ||= 0) >= this.knobs.turnSteps) return false;
    job.turned++;
    if (this._turnTo(job, e, from)) return true;
    job.turned = this.knobs.turnSteps;
    return false;
  }

  /* Whether arm a still has seals on a toy, peeling or not. */
  _peeling(a) {
    const st = a == null ? null : this.arms.seals?.[a];
    return !!st && st.toy.some((t, j) => t && st.kind[j]);
  }

  _dropBeat(job) {
    const A = this.arms, a = job.arms[0], e = this._entryOf(job.target);
    if (a != null && e && A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
  }

  /* A snack stops the beat under way: its arm lets go and comes off, and the next beat waits for the snack pause. */
  _stopBeat(job) {
    this._dropBeat(job);
    job.lastArm = job.arms[0] ?? job.lastArm;
    this._boutEnd(job, this._entryOf(job.target));
    this._freeArms(job.id);
    job.moving = false;
    this._phase(job, 'gap');
    job.gapUntil = this.time;
  }

  /* An inspection's handling under `gentle`: a thing she could carry is gripped, held up to her left eye, and turned a
     little, then kept in her grip for whatever comes next; one she couldn't is felt where it lies. */
  _lookOver(job, e, dt) {
    const k = this.knobs, A = this.arms, lift = this.host.carryable(job.target) && job.lift !== false;
    this._track(job, e);
    if (this._touchingAny(job, e)) { job.handled += dt; this._engage('inspect'); this._boutTouch(job, e); }
    if (!job.feature && job.handled >= k.featureAt) { job.feature = true; this.brain.observe(job.target, 'feature', e.kind ?? 'shape'); }
    if (!job.sent) {
      if (job.bouts >= k.bouts || (this._explored(job.target) && job.handled >= k.handleMin) || job.handled >= k.handleMax) return this._phase(job, 'release');
      if (!this._sendStep(job, e, lift ? 'held' : 'attend', lift ? k.gripWait + k.stageMax : k.handleHold, 1, null, this._feelReach(job, lift))) return;
      this._boutStart(job);
      job.bouts++; job.boutTouched = 0; job.eye = null; job.feel = null;
      return;
    }
    const a = job.arms[0], E = job.eye;
    if (!E) {
      if (lift && k.feel) {
        const f = this._feel(job, e, a, FEEL_KNOBS.segs, FEEL_KNOBS.feelMax);
        if (f === 'hold') return this._eyeStage(job, e, a);
        if (f === 'wait') return;
        // A wrap that never held: she leaves it lying and feels it where it is, with a fresh bout.
        if (f === 'failed') { this._boutEnd(job, e); if (A.episodes[a]?.toy === e) A.dropToy(a, 'felt where it lies'); this._freeArms(job.id); job.sent = false; job.feel = null; job.lift = false; return; }
      } else if (lift && A.episodes[a]?.h && A.episodes[a].toy === e) return this._eyeStage(job, e, a);
      if (this._armsOn(job, e) && this._in(job) < (lift ? k.gripWait : k.handleHold + 1)) return;
      this._boutEnd(job, e);
      if (job.boutTouched === 0 && !this._recoiled(job)) return this._fail(job, 1, 'lost it');
      this._freeArms(job.id);
      job.sent = false;
      return;
    }
    if (A.episodes[E.a]?.toy !== e) { job.eye = null; this._boutEnd(job, e); this._freeArms(job.id); job.sent = false; return; }
    if (E.coil) return this._coilLift(job, e, E, dt);
    const g = A.arms[E.a].goal;
    if (g && this._ours(E.a, g) && this.time - E.at < k.stageMax) return;
    if (E.stage === 'up') return this._eyeStage(job, e, E.a);
    // Not yet known well enough: she looks it over again before she is done with it.
    if (!(this._explored(job.target) && job.handled >= k.handleMin) && job.handled < k.handleMax) { E.stage = 'start'; return this._eyeStage(job, e, E.a); }
    this._boutEnd(job, e);
    this._lowerFrom(job);
    return this._phase(job, 'release');
  }

  /* The eye hold's reaches: up beside her left eye, then across its view by eyeTwist. */
  _eyeStage(job, e, a) {
    const k = this.knobs, A = this.arms, P = this.pose;
    let E = job.eye;
    if (!E) {
      const G = A.gripPos, eye = P.eyeCenters()[EYE.left], c = P.center;
      const dx = eye[0] - c[0], dz = eye[2] - c[2], l = Math.max(1e-6, Math.hypot(dx, dz));
      E = job.eye = { a, stage: 'start', at: this.time, p0: [G[a * 3], G[a * 3 + 1], G[a * 3 + 2]],
        q: [eye[0] + (dx / l) * k.eyeOut, eye[1] + 0.01, eye[2] + (dz / l) * k.eyeOut], side: [-dz / l, 0, dx / l] };
      // No room by her eye: she lifts it where she holds it, and with no room there either the step fails.
      if (k.playFix && A.clearAim?.(a, E.q, undefined, E.p0) === false) {
        E.q[0] = E.p0[0]; E.q[1] = E.p0[1] + k.liftBy; E.q[2] = E.p0[2];
        if (!A.clearAim(a, E.q, undefined, E.p0)) { job.eye = null; return this._fail(job, 1, 'no room to lift it'); }
      }
      this._note(job, 'to her eye', job.target);
      // A coil that holds lifts the thing in it, so every sealed segment shares the load the whole way up.
      const F = job.feel;
      if (k.feel && F?.goal && A.arms[a].goal === F.goal) {
        const p = this._pointOf(e, [0, 0, 0]), to = [E.q[0] - p[0], E.q[1] - p[1], E.q[2] - p[2]], l = Math.hypot(to[0], to[1], to[2]), M = FEEL_KNOBS.liftMax;
        if (l > M) for (let i = 0; i < 3; i++) to[i] *= M / l;
        Object.assign(E, { coil: true, stage: 'up', c0: p, q0: this._turnOf(e, [0, 0, 0, 1]), off: [0, 0, 0], to, held: null, turns: 0, lead0: F.goal.pts.slice(0, F.lead * 3) });
        A.keepGrip(a);
        return;
      }
    }
    this._raise(a, -1);
    const up = E.stage === 'start', q = up ? E.q : [E.q[0] + E.side[0] * k.eyeTwist, E.q[1], E.q[2] + E.side[2] * k.eyeTwist];
    // A twist with no room holds it where it is.
    if (!up && k.playFix && A.clearAim?.(a, q, undefined, E.q) === false) { q[0] = E.q[0]; q[1] = E.q[1]; q[2] = E.q[2]; }
    E.stage = up ? 'up' : 'turn'; E.at = this.time;
    // A reach drops the arm's toy tracking, and with it the taste hold's stretch, so the grip is kept by hand.
    A.keepGrip(a);
    if (A.reach(a, q, { speed: k.slow, hold: up ? k.eyeHold : 1 })) this._mark(a, job.id, 'held', e);
  }

  /* The coil carries the thing up toward her left eye, turns it across her view until she knows it, and sets it back down
     where it lay, the arm still wrapped; a coil the arm loses goes on as the eye hold's reaches. */
  _coilLift(job, e, E, dt) {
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
  _coilStep(F, E, want, dt) {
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
  _feel(job, e, a, want, max) {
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
  _raise(a, from) {
    const arm = this.arms.arms[a], R = arm.limRaise;
    if (from < 0 && !this._raised?.[a]) return;
    // A fetch holding the arm writes its folds here, so they stay.
    if (from >= 0 || arm.goal?.kind !== 'fetch') for (let j = 0; j < arm.n; j++) R[j] = from >= 0 && j >= from ? FEEL_KNOBS.raise : 0;
    arm._raised = true;
    (this._raised ??= new Uint8Array(this.n))[a] = from >= 0 ? 1 : 0;
  }

  /* Arm a's most distal segment touching e inside the coil's zone, or -1. */
  _distalTouch(a, e) {
    const A = this.arms, S = A.S, arm = A.arms[a], from = FEEL_KNOBS.zone * arm.length;
    for (let i = S - 1; i >= 0 && arm.arc0[i + 1] >= from; i--) if (A.touchKind[a * S + i] === 2 && A.touchEntry[a * S + i] === e) return i;
    return -1;
  }

  /* The coil's path from arm a's most distal touch on e, or the arm's touching shape when no coil fits; null off e. */
  _wrapAround(a, e) {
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
  _asItLies(a, e) {
    const A = this.arms, S = A.S, arm = A.arms[a];
    let j = -1, cover = 0;
    for (let i = 0; i < S; i++) if (A.touchKind[a * S + i] === 2 && A.touchEntry[a * S + i] === e) { j = i; cover++; }
    if (j < 0) return null;
    const count = arm.n - 1, pts = Float64Array.from(arm.X.subarray(3, arm.n * 3)), nrm = new Float64Array(count * 3), g = (a * S + j) * 3;
    for (let i = 0; i < count; i++) nrm.set(A.touchN.subarray(g, g + 3), i * 3);
    return { path: { pts, nrm, count }, cover, mid: Math.min(j, count - 1), from: j, lead: j, lies: true };
  }

  /* The reach's manner, meeting the thing out along the arm when it is to wrap it. */
  _feelReach(job, wrap) {
    const m = this._manner(job);
    return wrap && this.knobs.feel ? { ...m, contactArc: FEEL_KNOBS.arc } : m;
  }

  _sealedOn(a, e) {
    const A = this.arms, S = A.S, bank = A.banks[a];
    let n = 0;
    for (let j = 0; j < S; j++) if (A.touchKind[a * S + j] === 2 && A.touchEntry[a * S + j] === e && bank.segSealed[j] > 0) n++;
    return n;
  }

  /* The thing in job's eye hold goes to a lowering, which waits for the next goal unless told otherwise. */
  _lowerFrom(job) {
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
  _lower(dt) {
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

  _endLower(drop) {
    const L = this.lowering;
    if (!L) return;
    this.lowering = null;
    if (drop && this.arms.episodes[L.a]?.toy === L.e) this.arms.dropToy(L.a, 'put down');
    if (this.mine[L.a] === LOWER) this._release(L.a);
  }

  /* Play's first beat is a lift from the grip the look left her. */
  _carryIn(job, L) {
    this.lowering = null;
    this._mark(L.a, job.id, 'held', L.e);
    Object.assign(job, { phase: 'beat', at: this.time, sent: true, arms: [L.a], beat: 'lift', moving: false, boutTouched: 0, turned: 0, feel: null, grab: 'skip' });
    job.beatP0 = this._pointOf(L.e, [0, 0, 0]);
    if (!this.keepOn) job.playFrom ??= this.time;
    this._boutStart(job);
    this.stats.beats++; this.stats.carries = (this.stats.carries ?? 0) + 1;
    this._note(job, 'beat', 'lift, from the look');
  }

  /* A beat that missed the toy, or gripped it without moving it moveBy (wedged), builds frustration; one that moved it
     eases it, any other touch a little. True when the job's course changed. */
  _frustrated(job, e) {
    const k = this.knobs, q = this._pointOf(e, this._tq ??= [0, 0, 0]), p = job.beatP0;
    const moved = p ? Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) : 0;
    const f = job.frust ?? 0, grip = job.beat === 'lift' || job.beat === 'pull';
    job.frust = !job.boutTouched ? f + k.frustStep : moved >= k.moveBy ? f * k.frustEase : grip ? f + k.frustTouch : f * k.frustTap;
    if (job.frust < 1) return false;
    job.lastArm = job.arms[0] ?? job.lastArm;
    this._freeArms(job.id);
    this._unreached(job);
    return true;
  }

  /* Frustration at the limit, or a refused approach: the one move to get at it if she hasn't made it, else the goal ends. */
  _unreached(job) {
    if (job.reachTried) { this._note(job, 'frustrated', 'gives up'); return this._giveUp(job); }
    job.reachTried = true; job.frust = 1 - 2 * this.knobs.frustStep; job.spot = null; job.yields = 0; job.retryAt = 0;
    this._note(job, 'frustrated', 'one move to reach it');
    this._phase(job, 'reach');
  }

  _giveUp(job) {
    if (!job.touched) return this._report(job, { unreachable: true, looked: true }, 'frustrated');
    return this._report(job, { failed: Math.max(job.failed + 1, this.brain.T.episode.endAfter), outcome: this._played(job) }, 'frustrated');
  }

  /* The one move: one trip round the toy to open floor moveR from it, the far side first. A climb toward a toy up on
     rock tips her, so with no open floor round it, or a trip that doesn't get there, the goal ends. */
  _reachMove(job, e) {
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

  /* Arms not sent for this goal (or goal `also`) let go of a toy they gripped on touch (toy `e`, any toy for null).
     Snails stay, for her snacks. */
  _letOthersGo(e, also = 0) {
    const A = this.arms, C = this.loco?.carryMode;
    for (let a = 0; a < this.n; a++) {
      const ep = A.episodes[a];
      if (!ep?.h || ep.toy?.snail || (e && ep.toy !== e) || (this.mine[a] && this.mine[a] !== also) || C?.job?.[a] || ep.toy === this.setDown?.e) continue;
      A.dropToy(a, 'not hers to hold');
      this.stats.letGo = (this.stats.letGo ?? 0) + 1;
    }
  }

  /* Whether a toy lies within r of point p, flat, past its own half-size. */
  _nearToy(p, r) {
    for (const id of this.host.toyAt.keys()) {
      const e = this._entryOf(id), q = e && this._pointOf(e, this._tq ??= [0, 0, 0]);
      if (q && Math.hypot(q[0] - p[0], q[2] - p[2]) < r + extent(e.kind, e.size) / 2) return true;
    }
    return false;
  }

  /* Arms a touch step sends: two after the put-down, except where two have tipped her or would. */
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

  // Food: any snail an arm grips is plucked and eaten at her mouth when she is on an eat goal for it or not full; food a
  // busy arm brushes goes to a free arm (Section 10).

  _food() {
    const S = this.snails, A = this.arms, k = this.knobs, B = this.brain;
    if (!S) return;
    const g = B.goal, hungry = B.meters.fullness < k.snackBelow;
    if (!this.plucked) {
      for (let a = 0; a < this.n; a++) {
        const ep = A.episodes[a], s = ep?.h ? ep.toy?.snail : null;
        if (!s || s.plucked) continue;
        const meal = g?.kind === 'eat' && g.target === s.id;
        if (!meal && !hungry) continue;
        const was = A.owner[a];
        if (!A.claim(a, 'held')) continue;
        if (!S.pluck(s.id, a)) { if (was !== 'held') A.unclaim(a, 'held'); continue; }
        this.plucked = { id: s.id, arm: a, at: this.time, snack: !meal, job: this.job?.id ?? 0 };
        if (this.snack?.id === s.id) this._endSnack(a);
        if (k.marks && !meal && this.job?.kind === 'play' && this.job.phase === 'beat') this._stopBeat(this.job);
        this._note(this.job, 'plucked', s.id);
        break;
      }
    }
    const P = this.plucked;
    if (P) {
      const ep = A.episodes[P.arm], s = S.get(P.id);
      if (!s || !ep?.h || ep.toy !== s.entry) return this._dropPluck('slipped');
      const G = A.gripPos, M = A._mouth, a = P.arm;
      const d = Math.hypot(G[a * 3] - M[0], G[a * 3 + 1] - M[1], G[a * 3 + 2] - M[2]);
      if (k.marks) this._watchSnack(a);
      if (d <= k.mouthR) {
        const id = P.id;
        this.plucked = null;
        this.mealAt = this.time;
        this._unwatchSnack();
        // ate() before eat(): eat()'s gone() marks the snail gone, and ate() pays nothing for a gone thing.
        B.ate(id);
        S.eat(id);
        A.unclaim(a, 'held');
        this._forget(a);
        this.stats[P.snack ? 'snacks' : 'meals']++;
        this._note(this.job, P.snack ? 'snack' : 'ate', `${id}, ${d.toFixed(3)} m from her mouth`);
      } else if (this.time - P.at >= k.mouthWait) {
        this._note(this.job, 'fetch stalled', `${P.id}, ${d.toFixed(3)} m from her mouth`);
        this._dropPluck('stalled');
      }
      return;
    }
    if (this.snack) {
      const s = S.get(this.snack.id);
      if (!s || this.time - this.snack.at > k.touchWait) this._endSnack();
      return;
    }
    if (!hungry) return;
    for (const o of A.tastes) {
      if (o.taste !== 'food' || !A.episodes[o.arm]?.h) continue;
      const s = S.get(o.thing);
      if (!s?.entry || s.plucked || A.episodes[o.arm].toy === s.entry) continue;
      this._pointOf(s.entry, this._p);
      const b = this._best(this._p, 'held', 1)[0];
      if (b === undefined || !A.claim(b, 'held')) return;
      if (!A.reachToy(b, s.entry, { hold: 3 })) { A.unclaim(b, 'held'); return; }
      this._mark(b, this.job?.id ?? -1, 'held', s.entry);
      this.snack = { id: s.id, arm: b, at: this.time };
      this._note(this.job, 'snack reach', s.id);
      return;
    }
  }

  /* Her eyes follow the snail in her grip to her mouth; a turn of ours keeps them on its target. */
  _watchSnack(a) {
    const q = this.snackEye ??= [0, 0, 0], G = this.arms.gripPos;
    q[0] = G[a * 3]; q[1] = G[a * 3 + 1]; q[2] = G[a * 3 + 2];
    if (!this.turn && this.pose.focus?.point !== q) this.pose.attend(q);
  }

  _unwatchSnack() { if (this.snackEye && this.pose.focus?.point === this.snackEye) this.pose.attend(null); }

  /* The snack's arm comes off its reach unless it is `keep` (the arm that plucked it), or something has taken it since. */
  _endSnack(keep = -1) {
    const N = this.snack;
    this.snack = null;
    if (!N || N.arm === keep) return;
    const on = this.reqOn[N.arm];
    if (on && (on.thingId ?? on.snail?.id) === N.id) this._release(N.arm);
  }

  /* The fetch, the grip, and the claim end together, then the snail goes back to its spot. */
  _dropPluck(why) {
    const P = this.plucked, A = this.arms;
    if (!P) return;
    this.plucked = null;
    this._unwatchSnack();
    const a = P.arm, e = this.snails?.get(P.id)?.entry;
    if (A.arms[a].goal?.kind === 'fetch' && (A.owner[a] === 'held' || A.owner[a] === 'idle')) A.arms[a].moveOn();
    if (e && A.episodes[a]?.toy === e) A.dropToy(a, 'put down');
    A.unclaim(a, 'held');
    this._forget(a);
    this.snails?.unpluck(P.id);
    if (this.job) this._note(this.job, 'unplucked', `${P.id}, ${why}`);
  }

  // Waking for a click (Ruling 5): asleep, a disturbance strong enough to wake her grumpily; resting at all, a moment.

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

  /* Release hook for a held goal: her arms let go of its target, and true once none holds it. A thing she carries in
     flight is put down after the landing, and the release is answered then. */
  _released(R) {
    if (!this.knobs.on) return true;
    const e = this._entryOf(R.target), r = this._putDown(e);
    this._freeArms(R.id);
    return r !== 'later' && (!e || !this._anyOn(e));
  }

  // What her arms are doing

  /* A toy that moves more than pushBy under one run of touches is observed pushed, which reveals it movable. */
  _pushes() {
    const A = this.arms, H = this.host, now = this.time, k = this.knobs;
    for (const o of A.tastes) {
      const i = H.toyAt.get(o.thing);
      if (i === undefined) continue;
      this._pointOf(this.toys[i], this._p);
      let b = this.pushes.get(o.thing);
      if (!b || now - b.last > k.boutGap) { b = { p0: [...this._p], last: now, done: false }; this.pushes.set(o.thing, b); }
      b.last = now;
      if (!b.done && Math.hypot(this._p[0] - b.p0[0], this._p[1] - b.p0[1], this._p[2] - b.p0[2]) > k.pushBy) {
        b.done = true;
        this.stats.pushes++;
        this.brain.observe(o.thing, 'push', true);
      }
    }
  }

  /* How far the thing has moved while she works it, summed, at most 5 cm a tick. */
  _track(job, e) {
    this._pointOf(e, this._p);
    if (job.last) job.moved += Math.min(0.05, Math.hypot(this._p[0] - job.last[0], this._p[1] - job.last[1], this._p[2] - job.last[2]));
    else job.last = [0, 0, 0];
    job.last[0] = this._p[0]; job.last[1] = this._p[1]; job.last[2] = this._p[2];
  }

  _recoiling(job) {
    const R = this.arms.reflexes?.state;
    if (!R) return false;
    for (const a of job.arms) if (R[a] && R[a] !== 'calm') return true;
    return false;
  }

  _recoiled(job) { return this.time - (job.recoilAt ?? -Infinity) < 1.5; }

  _touchingAny(job, e) {
    for (const a of job.arms) if (this._touching(a, e)) { job.boutTouched = (job.boutTouched ?? 0) + 1; job.touched = true; if (this.keepOn) job.used.add(a); return true; }
    return false;
  }

  _touching(a, e) {
    const A = this.arms, S = A.S;
    if (A.episodes[a]?.toy === e) return true;
    for (let j = 0; j < S; j++) if (A.touchKind[a * S + j] === 2 && A.touchEntry[a * S + j] === e) return true;
    return false;
  }

  /* Whether any of the job's arms still has its reach or hold on e. */
  _armsOn(job, e) {
    const A = this.arms;
    for (const a of job.arms) {
      const g = A.arms[a].goal;
      if (this.mine[a] === job.id && g && (g.kind === 'reach' || g.kind === 'hold' || g.kind === 'fetch' || g.kind === 'wrap') && (A.track[a] === e || A.episodes[a]?.toy === e)) return true;
    }
    return false;
  }

  _anyOn(e) {
    const A = this.arms;
    if (!e) return false;
    for (let a = 0; a < this.n; a++) if (A.episodes[a]?.toy === e || A.track[a] === e) return true;
    return false;
  }

  /* Every grip on e let go (a carry ended first), but the lowering's, which only _endLower ends; true if any was. */
  _letGoOf(e) {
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

  /* The arms this coordinator sent (for goal `id`, or all) come off their goals and lose their claims. */
  _freeArms(id = 0) {
    for (let a = 0; a < this.n; a++) {
      if (!this.mine[a] || (id && this.mine[a] !== id)) continue;
      if (this.plucked?.arm === a || this.lowering?.a === a) continue;
      this._release(a);
    }
  }

  /* Only a request still the coordinator's is cancelled, by its identity: a reach a recoil saved is never resumed, and
     an arm something stronger took since keeps its new goal and claim. */
  _release(a) {
    this._raise(a, -1);
    const A = this.arms, g = A.arms[a].goal, t = this.reqTier[a], R = A.reflexes, ep = A.episodes[a];
    // A feel's episode outlasts its taste only while she feels; with no grip it goes back to ending on its hold.
    if (this._felt?.[a]) { this._felt[a] = 0; if (ep && !ep.h) ep.commanded = false; }
    if (this.ask[a] && R?.stash?.[a]?.request === this.ask[a]) R.stash[a] = null;
    if (g && this._ours(a, g)) A.arms[a].moveOn();
    if (t && A.owner[a] === t && (!g || this._ours(a, g))) A.unclaim(a, t);
    this._forget(a);
  }

  /* The reflex resumes a flinched reach at idle; its claim comes back here, so a stroke can't take the arm mid-step. */
  _reclaim() {
    const A = this.arms;
    for (let a = 0; a < this.n; a++) {
      const t = this.reqTier[a], g = A.arms[a].goal;
      if (t && t !== 'idle' && A.owner[a] === 'idle' && g && g !== this.req[a] && this._ours(a, g)) A.claim(a, t);
    }
  }

  /* The goal the request set, or the reflex's resumed reach carrying its request, at the request's claim or none. */
  _ours(a, g) {
    if (g === this.req[a]) return true;
    const o = this.arms.owner[a];
    return !!this.ask[a] && g.request === this.ask[a] && (o === 'idle' || o === this.reqTier[a]);
  }

  /* `request` marks the arm goal as the coordinator's: the reflex outranks it at held, and a resumed reach keeps it. */
  _mark(a, id, tier, on) {
    const g = this.arms.arms[a].goal, ask = { flinch: true };
    if (g) g.request = ask;
    this.mine[a] = id; this.req[a] = g; this.reqOn[a] = on; this.reqTier[a] = tier; this.ask[a] = ask;
  }

  _forget(a) { this.mine[a] = 0; this.req[a] = null; this.reqOn[a] = null; this.reqTier[a] = null; this.ask[a] = null; }

  _unlook(job) { if (job.look && this.pose.focus?.point === job.look) this.pose.attend(null); job.look = null; }

  // Things and places

  _entryOf(id) {
    if (typeof id !== 'string') return null;
    const i = this.host.toyAt.get(id);
    if (i !== undefined) return this.toys[i];
    return this.snails?.get(id)?.entry ?? null;
  }

  /* The floor under p when it lies low enough to be on the floor, else p; one array, rewritten each call. */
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

  /* A floor spot inside the tank, clear of rock for her body, and one she can get to. */
  _open(p) {
    const reach = this._reach ??= bodyReach(this.mantle);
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

  /* One line for the readout: the goal's step, and what she stands down for. */
  describe() {
    const j = this.job;
    if (!this.knobs.on) return 'off';
    if (this.held) return `standing down: ${this.held}`;
    if (!j) return 'no goal';
    const arms = j.arms?.length ? `  arms ${j.arms.join(',')}` : '', fail = j.failed ? `  failed ${j.failed}` : '';
    return `${j.key} ${j.phase}${j.phase === 'beat' && j.beat ? ` ${j.beat}` : ''}${arms}${fail}${this.engaged ? `  ${this.engaged}` : ''}${this.turn ? '  turning' : ''}`;
  }
}
