import { SLIDERS, personalize, lineTable } from './brain-tuning-core.js';
import { freshMeters, driftDeltas, updateLines, pastRedLine, liftStep, pressures, clamp01 } from './brain-needs-core.js';
import { MoodPile, readMood, MoodDisplay, MoodWord } from './brain-mood-core.js';
import { scoreCandidate, Selector, Wants, travelFactor, recencyFactor, unreachableFactor, windowFactor, restBenefits, shelterBenefits, motiveOf } from './brain-choice-core.js';
import { BrainClock } from './brain-clock-core.js';
import { Authority, SharedRecord } from './brain-authority-core.js';
import { TasteReader, TouchBouts, Spotlight, KnockSense, ScareGate } from './brain-senses-core.js';
import { Knowledge } from './brain-knowledge-core.js';
import { RestLadder } from './brain-rest-core.js';
import { encounterOutcome, cleanOutcome, SkillBook } from './brain-learning-core.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';

/* Amira's brain, THREE-free; host feeds evidence, steps with epoch ms, and reads goal/mood/meters. */

const SENSE = 0.25, METER = 1;
const GAP = 300;      // s; longer delta treated as pause
const CATCHUP = 172800; // max meter-tick steps in gap catch-up (2 days)
const MEMORY = 600;   // s out-of-sight candidate retention
const REOPEN = 0.3;   // m of horizontal movement by the meal or the body to reopen a refusal
const RETRY = 60;     // s between hard-line meal retries when organicRetry is off
const RELUCTANCE = 45; // s refusal reluctance decay tau
const HUNGER_PUSH = 0.25; // hunger push at hard line (rises to 1.25 at 0)
const SIGHT_MAX = 128, OBS_MAX = 64;
const finiteFrom0 = (x) => (Number.isFinite(x) && x >= 0 ? x : null);
const smoothstep = (a, b, x) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const idOf = (x) => (typeof x === 'string' ? x : Number.isFinite(x) ? String(x) : null);

export class Brain {
  constructor({ now = NaN, seed = 1, sliders = SLIDERS, tuning = null, tab = 'local', record = null, evidence = true, start = null, zoom = true } = {}) {
    const T = this.T = tuning ?? personalize(sliders);
    // Opinion learning requires contact, and the play floor starts at that contact.
    this.evidence = !!evidence;
    this.zoom = !!zoom;
    this.rows = lineTable(T);
    this.clock = new BrainClock(now, T);
    const t = this.clock.t;
    this.record = record ?? new SharedRecord({ ...freshMeters(T), ...start });
    this.auth = new Authority(this.record, { tab });
    this.flags = updateLines(this.record.meters, {}, T, this.rows);
    this.pile = new MoodPile(T); this.display = new MoodDisplay(T); this.word = new MoodWord(T);
    this.wants = new Wants(T); this.selector = new Selector(T);
    this.know = new Knowledge(T); this.bouts = new TouchBouts(T); this.reader = new TasteReader();
    this.spot = new Spotlight(T); this.knocks = new KnockSense(T); this.scares = new ScareGate(T); this.rest = new RestLadder(T);
    this.skills = new SkillBook(T);
    this.rng = { draw: createRng(deriveSeed(seed, 7001)), look: createRng(deriveSeed(seed, 7013)), roll: createRng(deriveSeed(seed, 7027)) };
    this.world = { seen: [], log: null, contacts: [], at: { kind: 'open', den: null, settled: false }, den: null, shelter: null, nooks: [],
      patrol: 0.8, projects: [], julia: null, palm: null, exposedUntil: -Infinity, pos: null };
    this.spots = new Map();   // cell key → last visit time (s)
    this._cell = null; this.patrolBudget = T.offers.patrol.stimulation;
    this.body = { goal: 0, crawl: 0, engaged: null, displaying: false, released: true };
    this.goal = null; this._pending = null; this._goalSeq = 0; this.release = null; this._obs = [];
    this.look = null; this.startle = null; this._shyUntil = -Infinity; this._noRefuge = { shelter: -Infinity, rest: -Infinity }; this.woken = null; this.paused = false;
    this.keepCommit = false;   // shift goal timers forward across pauses
    this.organicRetry = true;  // retry refused meals via fading reluctance instead of fixed timer
    this.frights = true;       // false: nothing scares her
    this.feltPos = true;       // update thing position from touch unless seen same tick
    this.lastNoxious = -Infinity; this.lastResult = -Infinity;
    this._urgentLook = null; this._palmAt = null; this._scored = [];
    this._conditions(t); this._mood(t); this.display.snap(this.moodNow);
    this._birth(t);
  }

  _birth(t) {
    this._lookSince = t; this._pruneAt = t; this._displayAt = t; this._bornAt = t;
    if (!Number.isFinite(this.rest.lastWake)) this.rest.lastWake = t;
    if (this._palmAt !== null) this._palmAt = t;
    this.next = { sense: t, meters: t + METER, review: t };
    this._lastSense = t; this._lastMeters = t;
  }

  get born() { return this.clock.started; }

  get t() { return this.clock.t; }
  get meters() { return this.record.meters; }
  get lift() { return this.record.lift; }
  get reasons() { return [...this.pile.items.values()]; }

  see(list) {
    const out = [];
    for (const s of Array.isArray(list) ? list : []) {
      const id = idOf(s?.id);
      if (id === null) continue;
      out.push({ ...s, id, kind: s.kind == null ? id : String(s.kind), dist: finiteFrom0(s.dist), eta: finiteFrom0(s.eta),
        moving: Number.isFinite(s.moving) ? clamp01(s.moving) : 0 });
      if (out.length >= SIGHT_MAX) break;
    }
    this.world.seen = out;
  }
  // The log producer changes generation only when it restarts its sequence numbers.
  touch(log, contacts = [], generation) {
    this.world.log = log; this.world.contacts = Array.isArray(contacts) ? contacts : []; this.world.logGen = generation;
  }
  /* `shelter` = { id, dist, pull } is the nearest shade, `nooks` = [{ id, dist }]. */
  places({ den, shelter, nooks, patrol, projects } = {}) {
    const W = this.world;
    if (den !== undefined) W.den = den;
    if (shelter !== undefined) W.shelter = shelter;
    if (nooks !== undefined) W.nooks = nooks;
    if (Number.isFinite(patrol)) W.patrol = patrol;
    if (projects !== undefined) W.projects = Array.isArray(projects) ? projects : [];
  }
  company({ julia, palm } = {}) {
    const W = this.world;
    if (julia !== undefined) W.julia = julia;
    if (palm !== undefined) {
      if (palm && !W.palm) this._palmAt = this.t;
      if (!palm) this._palmAt = null;
      W.palm = palm;
    }
  }
  at(place) { this.world.at = { kind: 'open', den: null, settled: false, ...place }; }
  /* [x, y, z] or [x, z] in m. */
  visited(pos) { this.world.pos = Array.isArray(pos) && pos.every(Number.isFinite) && pos.length >= 2 ? [...pos] : null; }
  /* Queued until next sensory tick after sight so same-frame sightings resolve first. */
  observe(thing, type, value = null) {
    const id = idOf(thing);
    if (id === null || this.paused) return;
    this._obs.push([id, type, value]);
    if (this._obs.length > OBS_MAX) this._obs.shift();
  }
  _observe(id, type, value, t) {
    const th = this.know.things.get(id);
    if (!th) return;
    if (type === 'feature') this.auth.meter('stimulation', this.T.gains.feature, 'feature', t, `feature:${id}:${value ?? ''}`);
    if (this.know.observe(th.kind, type, value)) this._learned(th, t);
  }
  gone(thing) {
    const id = idOf(thing);
    if (id === null) return;
    this.know.forgetThing(id); this.wants.dropTarget(id);
    if (this._pending?.cand.target === id) {
      this._pending = null; this.selector.clear();
      if (this.goal?.phase === 'release') this.goal.next = null;
      this.next.review = Math.min(this.next.review, this.t);
    }
    if (this.goal?.phase === 'go' && this.goal.target === id) this._end('vanished', this.t);
  }

  knock(visitor = 'visitor', { near = true } = {}) {
    if (!this.born) return null;
    const t = this.t, k = this.knocks.knock(t, visitor), K = this.T.knock;
    if (near) this.world.exposedUntil = t + this.T.comfort.exposedFor;
    if (this.rest.asleep) {
      if (this.rest.disturb(t, k.storm ? K.stormStrength : k.wake, true)) { this._woken(t); this.startle = { at: t, strength: k.strength, flinch: true, from: 'glass' }; }
    } else {
      this.rest.calmSince = t;
      const share = K.first > 0 && !this.pile.has('safeAfterRetreat') ? k.strength / K.first : 0;
      if (share > 0) this.pile.add('firstKnock', visitor, t, { points: this.T.reasons.firstKnock.points * share });
      this.auth.meter('comfort', -this.knocks.allow(t, K.comfort * share), 'knock', t);
      this.startle = { at: t, strength: k.strength, flinch: this._absorbed(), from: 'glass' };
      this._urgentLook = 'glass';
    }
    if (k.storm) {
      this.pile.add('rudeKnocking', visitor, t);
      this.auth.meter('comfort', -this.knocks.allow(t, K.stormComfort), 'storm', t);
      if (!this.rest.asleep) this._scare(t, 'glass');
    }
    this._mood(t);
    return k;
  }

  /* `scare` names what frightened her; without it, a disturbance only wakes her. */
  disturb(strength, { near = true, knockLike = false, scare = null } = {}) {
    if (!this.born) return;
    const t = this.t;
    if (near) this.world.exposedUntil = t + this.T.comfort.exposedFor;
    if (this.rest.disturb(t, strength, knockLike)) this._woken(t);
    if (scare && !this.rest.asleep) this._scare(t, scare);
  }

  get spooked() { return this.pile.has('spooked'); }
  get glassShy() { return this.t < this._shyUntil; }

  _scare(t, from) {
    if (!this.frights || !this.scares.take(t)) return;
    this.rest.rouse(t);
    this.pile.add('spooked', from, t);
    if (from === 'glass') this._shyUntil = t + this.T.scare.shy;
    this.startle = { at: t, strength: 1, flinch: true, from };
    this.next.review = Math.min(this.next.review, t);
    this._mood(t);
  }

  _calmed(t) {
    if (!this.spooked) return;
    this.pile.remove('spooked');
    this.pile.add('safeAfterRetreat', 'shade', t);
    this._mood(t);
  }

  ate(id) {
    const thing = idOf(id), t = this.t, th = this.know.things.get(thing);
    if (!th || th.gone || this.paused || !this.born) return 0;
    const k = this.know.kind(th.kind), F = this.T.offers.food, offer = F[th.kind] ?? F.other;
    k.props.edible = true;
    const once = !!offer?.fullness && this.auth.once(`meal:${thing}`, t), got = once ? this.auth.meter('fullness', offer.fullness, 'meal', t) : 0;
    if (once && offer.stimulation) this.auth.meter('stimulation', offer.stimulation, 'meal', t);
    if (k.opinion >= 0) this.pile.add('ateLiked', th.kind, t);
    if (this.goal?.phase === 'go' && this.goal.target === thing) this._end('success', t);
    this.know.forgetThing(thing); this.wants.dropTarget(thing);
    return got;
  }

  /* Body summary (ignored if paused); crawl 0–1, jets/swims/haulOuts are counts since last report. */
  report(s = {}) {
    if (this.paused || !this.born) return;
    const t = this.t, b = this.body;
    if ('crawl' in s) b.crawl = Number.isFinite(s.crawl) ? clamp01(s.crawl) : 0;
    if ('engaged' in s) b.engaged = typeof s.engaged === 'string' ? s.engaged : null;
    if ('displaying' in s) b.displaying = !!s.displaying;
    if (Number.isFinite(s.goal)) b.goal = s.goal;
    if (s.jets > 0) this.auth.meter('energy', this.T.energy.jet * s.jets, 'jet', t);
    if (s.swims > 0) this.auth.meter('energy', this.T.energy.swim * s.swims, 'swim', t);
    if (s.haulOuts > 0) this.auth.meter('energy', this.T.energy.haulOut * s.haulOuts, 'haulOut', t);
    if (s.result) this._result(s.result, t);
    const letGo = s.released === true || s.aborted === true;
    if (this.release && s.goal === this.release.id && letGo) {
      this.release = null;
      if (this.goal?.phase === 'release') this._startPending(t);
      else this._pending = null;
    } else if (this.goal?.phase === 'go' && s.goal === this.goal.id && s.released !== undefined) b.released = letGo;
    const g = this.goal;
    if (!g || g.phase !== 'go' || s.goal !== g.id) return;
    if (s.engaged === 'play') g.playFrom ??= t;
    if (s.outcome) g.outcome = cleanOutcome(s.outcome) ?? g.outcome;
    if (s.failed > g.failed) {
      g.failed = s.failed;
      const E = this.T.episode;
      if (g.failed >= E.endAfter) { this.pile.add('failedEpisode', g.target, t); g.outcome = { ...g.outcome, obstruction: 1 }; this._end('failed', t); return; }
      if (g.failed >= E.putDownAfter) { this.pile.add('blockedTwice', g.target, t); this.next.review = Math.min(this.next.review, t); }
    }
    if (s.lost) { const th = this.know.things.get(g.target); if (th) th.lost = true; }
    if (s.unreachable) {
      const th = this.know.things.get(g.target);
      if (th) {
        if (!this.organicRetry && this.know.kind(th.kind).props.edible && !(unreachableFactor(t - th.unreachableAt, this.T) < 1)) th.refusals = 0;
        th.unreachableAt = t; th.refusedPos = th.pos && [...th.pos]; th.refusedFrom = this.world.pos && [...this.world.pos];
        // A refusal counts toward giving up only after a look at the thing.
        if (th.heldLook || s.looked) { th.heldLook = false; th.refusals = (th.refusals ?? 0) + 1; }
      }
      this._end('unreachable', t); return;
    }
    if (s.done) this._end(s.done, t);
  }

  pause() { this.paused = true; }

  resume(nowMs) {
    this.paused = false;
    this.reader.skip(this.world.log, this.world.logGen);
    const born = this.born, dt = this.clock.advance(nowMs);
    if (!born) { if (this.born) this._birth(this.t); return; }
    if (dt > 0) this._gap(this.t, dt);
  }

  /* Advances display on fixed internal ticks for host-step invariance. */
  step(nowMs) {
    if (this.paused) return this;
    const born = this.born, dt = this.clock.advance(nowMs), t = this.t;
    if (!born) { if (this.born) this._birth(t); return this; }
    if (!(dt > 0)) return this;
    if (dt > GAP) { this._gap(t, dt); return this; }
    for (;;) {
      const n = this.next, due = Math.min(n.sense, n.meters, n.review);
      if (due > t) break;
      this.display.step(this.moodNow, due - this._displayAt); this._displayAt = due;
      if (n.sense === due) { this._sense(due); n.sense = due + SENSE; }
      else if (n.meters === due) { this._meters(due); n.meters = due + METER; }
      else { this._review(due); n.review = due + this.T.choice.review; }
    }
    return this;
  }

  _gap(t, dt) {
    const m = this.record.meters;
    this.reader.skip(this.world.log, this.world.logGen);
    this._catchUp(t);
    this.auth.lift(liftStep(this.record.lift, dt, null, this.T), 'drift', t);
    this.know.age(dt / 86400, t, this._kept());
    this.pile.expire(t); this.wants.expire(t, this.rest.asleep);
    if (dt > GAP) this.pile.clearLocal();
    this.bouts.open.clear(); this.spot.look = null; this.look = null; this.startle = null; this._urgentLook = null;
    if (this.release) this.release.since += dt;
    if (this.keepCommit) this._shiftCommit(dt);
    updateLines(m, this.flags, this.T, this.rows); this._conditions(t); this._mood(t); this.display.snap(this.moodNow);
    this.word.update(this.pile, t, this.rest.asleep);
    this.next = { sense: t, meters: t + METER, review: t };
    this._lastSense = t; this._lastMeters = t; this._displayAt = t;
  }

  _hungerWins(th, t) {
    const line = this.T.lines.find((l) => l.id === 'foodFirst')?.at ?? 0.25;
    const push = HUNGER_PUSH + Math.max(0, line - this.meters.fullness) / Math.max(1e-6, line);
    return push >= Math.max(1, th.refusals ?? 1) * Math.exp(-(t - th.unreachableAt) / RELUCTANCE);
  }

  _shiftCommit(dt) {
    const S = this.selector.goal, g = this.goal;
    if (S) { S.since += dt; S.floor += dt; }
    if (g?.phase === 'go') { g.since += dt; if (g.playFrom != null) g.playFrom += dt; }
  }

  /* Piecewise drift across rest-ladder transitions on meter ticks, matching continuous runs up to CATCHUP steps. */
  _catchUp(t) {
    const T = this.T, R = T.rest, L = this.rest, m = this.record.meters, base = this._lastMeters;
    const tick = (x) => base + Math.ceil((x - base) / METER - 1e-9) * METER;
    let from = base;
    for (let i = 0; i < CATCHUP && from < t; i++) {
      const g = this.goal?.phase === 'go' ? this.goal : null, W = this.world.at;
      const resting = this._lying(g), s = L.state;
      const redLine = !!(this.flags.restNow || this.flags.exhausted);
      const due = s === 'quiet' || s === 'active' ? L.nextActive
        : s === 'awake' ? (resting ? from : Infinity)
        : s === 'curled' ? (resting ? Math.max(L.since, L.calmSince) + R.curlToHalf : from)
        : s === 'stirring' ? (resting ? from : L.since + R.stir)
        : !resting ? from : W.kind !== 'den' ? Infinity : Math.max(L.since + R.halfToFull, L.calmSince + R.calmFor, redLine ? -Infinity : L.lastWake + R.awakeBetween);
      const at = tick(due), to = Math.min(t, Math.max(from, at));
      this._driftTo(from, to);
      from = to;
      if (to < at) break;
      updateLines(m, this.flags, T, this.rows);
      const before = L.state;
      L.step(to, { resting, willing: W.kind === 'den' && (!!this.flags.sleepy || !!g?.nap), comfortOk: m.comfort >= T.gates.sleep.comfort,
        energy: m.energy, redLine: !!(this.flags.restNow || this.flags.exhausted), hour: this.clock.wallAt(to).hour });
      if (before === 'active' && L.state === 'awake' && g?.kind === 'rest') this._end('success', to, false);
      // Advance one tick if gate unmet or time rounded short.
      if (L.state === before) { const on = Math.min(t, from + METER); this._driftTo(from, on); from = on; }
    }
    this._driftTo(from, t);
  }

  // Shade is good for a doze; full sleep needs the den.
  _lying(g) {
    const at = this.world.at;
    return !!at.settled && ((g?.kind === 'rest' && at.kind === 'den') || (g?.kind === 'shelter' && at.kind === 'shelter'));
  }

  _driftTo(from, to) {
    if (!(to > from)) return;
    const d = driftDeltas(this.record.meters, to - from, this._driftState(to), this.T);
    for (const k in d) this.auth.meter(k, d[k], 'drift', to);
  }

  _driftState(t) {
    const at = this.world.at, C = this.T.comfort.targets;
    let target = at.kind === 'den' ? C.den : at.kind === 'shelter' ? C.shelter : C.ordinary;
    if (at.kind === 'open' && t < this.world.exposedUntil) target = C.exposed;
    return { sleep: this.rest.sleep, crawl: this.body.crawl, target, displaying: this.body.displaying };
  }

  _awakeEnough() { const s = this.rest.state; return s === 'awake' || s === 'curled'; }
  _absorbed() { return (!!this.goal && this.goal.kind !== 'aimless') || this.rest.state !== 'awake'; }

  _sense(t) {
    const dt = t - this._lastSense, W = this.world, K = this.know;
    this._lastSense = t;
    const view = [];
    for (const s of W.seen) {
      if (!s.visible) continue;
      const { thing, first, rose } = K.see(t, s), k = K.kind(thing.kind);
      thing.lost = false;
      if (thing.refusedPos && this._reopens(thing)) { thing.unreachableAt = -Infinity; thing.refusals = 0; thing.refusedPos = null; }
      // Self-caused movement neither clears play recency nor offers a revisit.
      if (rose) { thing.mine = this._handling(thing, t) || W.contacts.some((c) => c?.thing === thing.id); if (!thing.mine) thing.moved = true; }
      view.push({ id: s.id, visible: true, dist: thing.dist, moving: s.moving, changed: !!s.changed, seenBefore: k.explored });
      if (thing.kept) this._stray(thing, !!s.atDen, t);
      if (first && !k.explored && k.contact === 0) {
        this.pile.add('newThing', s.id, t);
        this.wants.offer([{ kind: 'inspect', target: s.id, matches: ['inspect'], strength: 2 }], s.id, t);
        this._urgentLook = s.id;
        this.next.review = Math.min(this.next.review, t);
      } else if (s.changed && !first && !thing.mine) {
        this.wants.offer([{ kind: 'revisit', target: s.id, matches: ['play', 'inspect'], strength: 1.5 }], `moved:${s.id}`, t);
      }
    }
    const obs = this._obs;
    this._obs = [];
    for (const [id, type, value] of obs) this._observe(id, type, value, t);
    const { fresh } = this.reader.read(W.log, W.logGen), events = [];
    this.bouts.update(t, dt, fresh, W.contacts, events);
    for (const e of events) this._touchEvent(e, t);
    const look = this.spot.review(t, view, { target: this.goal?.target ?? null, urgent: this._urgentLook }, this.rng.look.next());
    this._urgentLook = null;
    if (look !== this.look) { this._lookSince = t; this._lookHeld = null; }
    this.look = look;
    if (look && t - this._lookSince >= this.T.attention.hold) {
      const th = K.things.get(look);
      if (th && this._lookHeld !== look) { this._lookHeld = look; th.heldLook = true; }
      if (th && !th.looked) { th.looked = true; if (K.observe(th.kind, 'look')) this._learned(th, t); }
      if (th) this._sawMoved(th, t);
    }
    this._spot(t);
    this._mood(t);
  }

  _touchEvent(e, t) {
    const b = e.bout, K = this.know;
    if (typeof b.thing !== 'string') return;
    const made = !K.things.has(b.thing);
    if (made) K.see(t, { id: b.thing, kind: b.kind ?? b.thing });
    const th = K.things.get(b.thing);
    const touchedAt = th.touchedAt;
    if (this.feltPos && e.type !== 'close' && b.feltAt === t && b.fn > 0 && (made || th.seenAt !== t)) {
      const p = th.pos ??= [0, 0, 0];
      p[0] = b.fs[0] / b.fn; p[1] = b.fs[1] / b.fn; p[2] = b.fs[2] / b.fn;
    }
    th.novelty = Number.isFinite(b.novelty) ? clamp01(b.novelty) : 1; th.touchedAt = t;
    if (e.type === 'open') {
      const G = this.T.gains, C = this.T.comfort;
      th.refusals = 0;
      if (this.goal?.phase === 'go' && this.goal.target === b.thing) this.goal.touched = true;
      this._sawMoved(th, t);
      if (!e.first && this._awakeEnough() && this._stale(touchedAt, t) && this._toy(th)) this.auth.meter('stimulation', G.stale, 'stale', t);
      if (K.bout(th.kind)) this._learned(th, t);
      const taste = b.taste === 'food' || b.taste === 'noxious' ? b.taste : 'plain';
      if (K.observe(th.kind, 'taste', taste)) this._learned(th, t);
      if (e.first) this.auth.meter('stimulation', G.firstTouch, 'firstTouch', t, `first:${b.thing}`);
      else if (t - th.comfortAt >= C.touchEvery) { th.comfortAt = t; this.auth.meter('comfort', C.touch, 'touch', t); }
      if (b.taste === 'noxious') this._noxious(th, e.entry?.severity, t);
      else if (b.thing !== 'self' && this.bouts.pull(b.taste, b.novelty) >= this.T.touch.investigate) {
        this.wants.offer([{ kind: 'investigate', target: b.thing, matches: ['inspect', 'play'], strength: 1 }], `touch:${b.thing}`, t);
      }
    } else if (e.type === 'hold') {
      if (K.handle(th.kind, e.dt, t)) this._learned(th, t);
      const g = this.goal?.phase === 'go' ? this.goal : null, G = this.T.gains;
      if (g?.kind === 'inspect' && g.target === b.thing) this._payGoal(g, G.inspectCap, G.inspectPerMin * th.novelty * e.dt / 60, t);
    }
  }

  _keepResting(th, t) {
    const K = this.T.attract.keep;
    return ((th.keepFails ?? 0) >= K.tries && t - th.keepFailAt < K.backoff) || (th.homes ?? []).filter((at) => t - at < K.backoff).length >= K.tries;
  }

  _stray(th, atDen, t) {
    const K = this.T.attract.keep;
    if (atDen) { th.strayAt = null; th.strayNoticed = false; return; }
    th.strayAt ??= t;
    if (t - th.strayAt >= K.strayForget) { th.kept = false; th.strayAt = null; th.strayNoticed = false; return; }
    if (!th.strayNoticed && t - th.strayAt >= K.strayGrace && !this._keepResting(th, t)) {
      th.strayNoticed = true;
      this.wants.offer([{ kind: 'keep', target: th.id, matches: ['keep'], strength: 1.5 }], `stray:${th.id}`, t);
    }
  }

  _reopens(th) {
    if (!this.know.kind(th.kind).props.edible) return false;
    const a = th.refusedPos, b = th.pos, me = this.world.pos, was = th.refusedFrom;
    const far = (p, q) => Math.hypot(p[0] - q[0], p[p.length - 1] - q[q.length - 1]) > REOPEN;
    return (!!b && far(a, b)) || (!!me && !!was && far(me, was));
  }

  _toy(th) { const k = this.know.kind(th.kind); return !k.instinct && !k.props.edible; }

  _sawMoved(th, t) {
    if (!th.moved || !this._awakeEnough()) return;
    th.moved = false;
    if (this._toy(th) && !this._handling(th, t)) this.auth.meter('stimulation', this.T.gains.moved, 'moved', t);
  }

  _handling(th, t) {
    const g = this.goal?.phase === 'go' ? this.goal : null;
    return t - th.touchedAt <= this.T.gains.movedSelf || (g?.target === th.id && (g.kind === 'play' || g.kind === 'inspect' || g.kind === 'keep'));
  }

  _spot(t) {
    const p = this.world.pos, G = this.T.gains;
    if (!p) return;
    const c = G.spotCell, key = `${Math.floor(p[0] / c)},${Math.floor(p[p.length - 1] / c)}`;
    // Unvisited cells count from load time.
    const since = t - (this.spots.get(key) ?? this._bornAt), entered = key !== this._cell;
    this._cell = key;
    this.spots.delete(key); this.spots.set(key, t);
    if (this.spots.size > G.spotMax) this.spots.delete(this.spots.keys().next().value);
    if (!this._awakeEnough()) return;
    if (since >= G.spotAfter) this.auth.meter('stimulation', G.spot, 'spot', t);
    const g = this.goal?.phase === 'go' && this.goal.kind === 'patrol' ? this.goal : null;
    if (g && entered && since >= G.patrolFresh) this._payGround(g, this.T.offers.patrol.stimulation, G.patrolCell, t);
  }

  // Patrols and nooks share one budget for exploring.
  _payGround(g, cap, amount, t) {
    if (!(this.patrolBudget > 0)) return;
    const before = g.stimPaid;
    this._payGoal(g, cap, Math.min(amount, this.patrolBudget), t);
    this.patrolBudget -= g.stimPaid - before;
  }

  _stale(touchedAt, t) { return Number.isFinite(touchedAt) && t - touchedAt >= this.T.gains.staleAfter; }

  _payGoal(g, cap, amount, t) {
    if (g.stimPaid < cap) g.stimPaid += this.auth.meter('stimulation', Math.min(cap - g.stimPaid, amount), g.kind, t);
  }

  _noxious(th, severity, t) {
    const N = this.T.noxious, s = Number.isFinite(severity) ? clamp01(severity) : 0.7, severe = s >= N.severeAt;
    this.lastNoxious = t;
    this.know.kind(th.kind).props.noxious = true;
    this.know.caution(th.id, t);
    this.pile.add(severe ? 'noxiousSevere' : 'noxiousMild', th.id, t);
    this.auth.meter('comfort', -(severe ? Math.max(N.mild, N.severe * s) : N.mild), 'noxious', t);
    this.know.encounter(th.kind, encounterOutcome({ noxious: s }, this.T));
    this.wants.dropTarget(th.id);
    this._urgentLook = th.id;
    this._mood(t);
    if (this.goal?.phase === 'go' && this.goal.target === th.id) this._end('failed', t);
  }

  _learned(th, t) {
    this.pile.add('learned', th.id, t);
    this.wants.offer([{ kind: 'follow', target: th.id, matches: ['play', 'inspect'], strength: 1.5 }], `learned:${th.id}`, t);
    this.know.rollEarly(th.kind, this.rng.roll.next());
  }

  _result(r, t) {
    const G = this.T.gains;
    if (!r.survived || !r.changed || t - this.lastResult < G.resultEvery) return;
    this.lastResult = t;
    this.auth.meter('expression', G.result, 'result', t, r.id ? `result:${r.id}:${t}` : null);
    this.pile.add('workStayed', r.id ?? 'work', t);
    this.wants.offer([{ kind: 'improve', matches: ['improve', 'arrange'], strength: 1 }], 'inspired', t);
  }

  _meters(t) {
    const e = t - this._lastMeters, m = this.record.meters, T = this.T, b = this.body;
    this._lastMeters = t;
    if (!(e > 0)) return;
    const d = driftDeltas(m, e, this._driftState(t), T);
    for (const k in d) this.auth.meter(k, d[k], 'drift', t);
    const G = T.gains, g = this.goal?.phase === 'go' ? this.goal : null, engaged = this._awakeEnough() ? b.engaged : null;
    if (engaged === 'play' && g?.kind === 'play') {
      this.auth.meter('fun', G.playPerMin * e / 60, 'play', t);
      const novelty = this.know.things.get(g.target)?.novelty ?? 0;
      this._payGoal(g, T.offers.play.stimulation, G.playStimPerMin * novelty * e / 60, t);
    }
    this.patrolBudget = Math.min(T.offers.patrol.stimulation, this.patrolBudget + T.offers.patrol.stimulation * e / G.patrolRefill);
    if (engaged === 'thumb') this.auth.meter('fun', G.thumbPerMin * e / 60, 'thumb', t);
    if (engaged === 'swim' && g?.kind === 'zoom') {
      g.funPaid += this.auth.meter('fun', G.zoomPerMin * e / 60, 'zoomFun', t);
      this._payGoal(g, T.offers.zoom.stimulation, G.zoomStimPerMin * e / 60, t);
    }
    if (engaged === 'nook' && g?.kind === 'nook') this._payGround(g, T.offers.nook.stimulation, G.nookPerMin * e / 60, t);
    if (engaged === 'work') this.auth.meter('expression', G.workPerMin * e / 60, 'work', t);
    const company = engaged === 'company' ? (g?.target === 'julia' ? 'julia' : 'visitor') : null;
    this.auth.lift(liftStep(this.record.lift, e, company, T), 'drift', t);
    updateLines(m, this.flags, T, this.rows);
    this.pile.expire(t);
    this.wants.expire(t, this.rest.asleep);
    this.know.age(e / 86400, t, this._kept());
    this._conditions(t);
    const den = this.world.at.kind === 'den', resting = this._lying(g), before = this.rest.state;
    if (resting && den && t - this.scares.at >= T.scare.calm) this._calmed(t);
    if (resting && den && !g.settled) { g.settled = true; this.auth.meter('comfort', T.comfort.settle, 'settle', t, `settle:${g.id}`); }
    this.rest.step(t, {
      resting, willing: den && (!!this.flags.sleepy || !!g?.nap), comfortOk: m.comfort >= T.gates.sleep.comfort,
      energy: m.energy, redLine: !!(this.flags.restNow || this.flags.exhausted), hour: this.clock.wallAt(t).hour,
    });
    if (before === 'active' && this.rest.state === 'awake' && this.goal?.kind === 'rest') this._end('success', t);
    if (before === 'stirring' && this.rest.state === 'awake' && this._pending && !this.goal) this._startPending(t);
    this._mood(t);
    this.word.update(this.pile, t, this.rest.asleep);
    this.skills.age(e);
    if (t - this._pruneAt >= 60) {
      this._pruneAt = t; this.knocks.prune(t); this.auth.prune(t);
      for (const [key, at] of this.spots) if (t - at >= T.gains.spotAfter) this.spots.delete(key);
      for (const id of this.bouts.ever) if (!this.know.things.has(id)) this.bouts.ever.delete(id);
    }
  }

  _conditions(t) {
    const f = this.flags, P = this.pile, R = this.T.reasons;
    P.setCondition('peckish', !!f.peckish, t, f.foodFirst ? R.peckish.hard : R.peckish.points);
    P.setCondition('sleepy', !!f.sleepy, t, f.restNow || f.exhausted ? R.sleepy.hard : R.sleepy.points);
    P.setCondition('lowComfort', !!f.lowComfort, t);
    P.setCondition('restless', !!(f.restlessStim || f.restlessFun), t);
    P.setCondition('content', !!f.content, t);
    const at = this.world.at;
    P.setCondition('settled', at.kind !== 'open' && !!at.settled && this.rest.state !== 'awake' && !this.spooked, t);
    if (f.project) this.wants.offer([{ kind: 'project', matches: ['arrange', 'improve'], project: true, strength: 1 }], 'project', t);
    if (f.restlessStim) this.wants.offer([{ kind: 'different', matches: ['patrol', 'inspect'], strength: 0.5 }], 'restless', t);
  }

  _mood(t) {
    this.moodNow = readMood(this.pile, { noxiousRecent: t - this.lastNoxious <= this.T.mood.threatNoxious, redLine: pastRedLine(this.flags, this.rows) });
  }

  _woken(t) {
    this.pile.add('wokenFull', 'wake', t);
    this.woken = this.rest.woken; this.rest.woken = null;
    if (this.goal?.kind === 'rest') this._end('woken', t);
    this._mood(t);
  }

  _candidates(t) {
    const T = this.T, A = T.attract, m = this.record.meters, K = this.know, W = this.world, out = [];
    const threat = this.moodNow.threat, target = this.goal?.target ?? this._pending?.cand?.target ?? null;
    // Recency starts at completion so an active goal never discounts itself.
    const doing = this.goal?.phase === 'go' ? this.goal.key : null;
    const playOk = m.comfort > T.gates.play.comfort && m.energy > T.gates.play.energy && !threat;
    const seen = new Map();
    for (const s of W.seen) if (s.visible) seen.set(s.id, s);
    for (const th of K.things.values()) {
      if (th.gone || K.cautious(th.id, t)) continue;
      const s = seen.get(th.id);
      if (!s && th.id !== target && (th.lost || t - th.seenAt > MEMORY)) continue;
      const k = K.kind(th.kind);
      if (k.props.noxious) continue;
      const dist = s?.dist ?? th.dist, travel = travelFactor(dist, T), unr = unreachableFactor(t - th.unreachableAt, T);
      const inspecting = this.goal?.kind === 'inspect' && this.goal.target === th.id;
      if ((!k.explored && s && !((th.refusals ?? 0) >= T.inspect.observations)) || inspecting) {
        const move = clamp01(s?.moving ?? 0), direct = th.novelty * (A.novelty.lo + (A.novelty.hi - A.novelty.lo) * move);
        out.push({ key: `inspect:${th.id}`, kind: 'inspect', family: 'explore', target: th.id, direct, travel, unreachable: unr,
          commit: 'inspect', tier: 'attend', fresh: k.contact === 0 && !th.pulled });
      }
      const retry = !!this.flags.foodFirst && (this.organicRetry ? this._hungerWins(th, t) : t - th.unreachableAt >= RETRY);
      const refused = (this.organicRetry || unr < 1) && (th.refusals ?? 0) >= T.inspect.observations && !retry;
      const offer = k.props.edible && !refused ? T.offers.food[th.kind] ?? T.offers.food.other : null;
      if (offer) out.push({ key: `eat:${th.id}`, kind: 'eat', family: 'eat', target: th.id, benefits: offer, opinion: k.opinion, travel,
        unreachable: unr, retry, commit: 'manipulate', tier: 'attend', urgency: T.urgency.food, eta: s?.eta ?? (Number.isFinite(dist) ? dist / T.choice.foodSpeed : Infinity) });
      if (k.explored && k.playReady && k.props.movable && !k.props.edible) {
        const r = K.sinceDone(th.id, 'play', t), G = T.gains;
        const extra = (th.moved ? G.moved : 0) + (this._stale(th.touchedAt, t) ? G.stale : 0);
        const benefits = extra ? { ...T.offers.play, stimulation: T.offers.play.stimulation + extra } : T.offers.play;
        out.push({ key: `play:${th.id}`, kind: 'play', family: 'play', target: th.id, benefits, opinion: k.opinion, travel,
          effort: s?.effort ?? 1, recency: (th.changed && !th.mine) || doing === `play:${th.id}` ? 1 : recencyFactor(r.since, r.enjoyed, T), unreachable: unr,
          gated: !playOk, commit: 'play', tier: 'attend' });
        // An active keep goal retains its candidate when a carried toy leaves sight.
        const keeping = doing === `keep:${th.id}`;
        if ((s?.carryable || keeping) && !(s?.atDen && !keeping) && (K.favorite(th.kind) || th.kept) && !this._keepResting(th, t)) {
          const r = K.sinceDone(th.id, 'keep', t);
          out.push({ key: `keep:${th.id}`, kind: 'keep', family: 'keep', target: th.id, benefits: T.offers.keep, direct: clamp01(k.opinion),
            travel, recency: keeping ? 1 : recencyFactor(r.since, false, T), unreachable: unr, commit: 'manipulate', tier: 'held' });
        }
      }
    }
    const den = W.den;
    if (den?.id && den.usable !== false) {
      const at = W.at, settled = at.kind === 'den' && at.den === den.id && !!at.settled;
      const nap = m.comfort > T.gates.nap.comfort && t - this.rest.lastWake >= A.nap.sinceSleep;
      out.push({ key: `rest:${den.id}`, kind: 'rest', family: 'rest', target: den.id, benefits: restBenefits(m, T, { settle: !settled }),
        direct: nap ? A.nap.base + A.nap.warmth * clamp01(den.warmth ?? 0.5) : 0, nap, travel: travelFactor(den.dist, T),
        effort: 1, boost: this.rest.restBoost(t), commit: 'other', tier: 'attend' });
    }
    const S = W.shelter;
    if (S?.id) {
      const key = `shelter:${S.id}`, r = K.sinceDone(S.id, 'shelter', t);
      out.push({ key, kind: 'shelter', family: 'rest', target: S.id, benefits: shelterBenefits(m, T), direct: this.flags.sleepy ? 0 : A.shade * (S.pull ?? 1) * Math.min(1, (1 - m.energy) / A.rested),
        travel: travelFactor(S.dist, T), recency: doing === key ? 1 : windowFactor(r.since, T.adjust.shade), commit: 'laze', tier: 'attend' });
    }
    const lately = windowFactor(K.sinceDone('nook', 'nook', t).since, T.adjust.nooks);
    let nook = null;
    if (!threat) for (const n of W.nooks) {
      const key = `nook:${n.id}`, on = doing === key, travel = travelFactor(n.dist, T), recency = on ? 1 : lately * windowFactor(K.sinceDone(n.id, 'nook', t).since, T.adjust.nook);
      if (on || !nook || (doing !== nook.key && travel * recency > nook.travel * nook.recency)) nook = { key, kind: 'nook', family: 'explore', target: n.id, benefits: T.offers.nook, direct: A.nook, travel, recency, commit: 'nook', tier: 'attend' };
    }
    if (nook) out.push(nook);
    out.push({ key: 'patrol', kind: 'patrol', family: 'explore', target: null, benefits: T.offers.patrol, travel: travelFactor(W.patrol, T), commit: 'other', tier: 'attend' });
    const Z = T.zoom, vigor = this.zoom ? smoothstep(Z.from, Z.to, m.energy) : 0;
    if (vigor > 0) {
      const r = K.sinceDone('zoom', 'zoom', t), D = this.display;
      const bored = clamp01((Z.bored[0] - Math.min(m.fun, m.stimulation)) / (Z.bored[0] - Z.bored[1]));
      const mood = Math.max(clamp01((D.valence - Z.pleased[0]) / (Z.pleased[1] - Z.pleased[0])), clamp01((D.arousal - T.mood.background[1]) / Z.excited));
      const play = mood * clamp01((1 - m.fun) / Z.room);
      out.push({ key: 'zoom', kind: 'zoom', family: 'play', target: null, benefits: T.offers.zoom, vigor, gated: !playOk, direct: Z.pull * Math.max(bored, play),
        recency: doing === 'zoom' ? 1 : windowFactor(r.since, T.adjust.zoom), urgency: T.urgency.zoom, commit: 'play', tier: 'attend' });
    }
    const freshWork = t - this.lastResult >= T.gains.resultEvery;
    for (const p of W.projects) {
      if (typeof p?.id !== 'string' || !(p.pieces ?? []).every((id) => { const th = K.things.get(id); return th && !th.gone && K.kind(th.kind).explored; })) continue;
      const r = K.sinceDone(p.id, 'arrange', t);
      out.push({ key: `create:${p.id}`, kind: freshWork ? 'arrange' : 'improve', family: 'create', target: p.id,
        benefits: freshWork ? T.offers.arrange : T.offers.improve, travel: travelFactor(p.dist, T), effort: p.effort ?? 0.85,
        recency: doing === `create:${p.id}` ? 1 : recencyFactor(r.since, r.enjoyed, T), commit: 'create', tier: 'held' });
    }
    const social = this._awakeEnough() && m.comfort > T.gates.company.comfort && m.energy > T.gates.company.energy && !threat;
    if (social && W.julia?.within) {
      out.push({ key: 'company:julia', kind: 'company', family: 'company', target: 'julia', direct: A.company * (1 + this.record.lift),
        opinion: K.kind('julia').opinion, opinionWeight: T.adjust.juliaOpinion, travel: travelFactor(W.julia.dist, T),
        recency: windowFactor(K.sinceDone('julia', 'company', t).since, T.adjust.company), commit: 'other', tier: 'attend' });
    }
    if (social && W.palm && this._palmAt !== null && t - this._palmAt >= T.lift.palmHold) {
      out.push({ key: 'company:glass', kind: 'company', family: 'company', target: 'glass', direct: A.company * (1 + this.record.lift),
        travel: travelFactor(W.palm.dist, T), recency: windowFactor(K.sinceDone('glass', 'company', t).since, T.adjust.company),
        commit: 'other', tier: 'attend' });
    }
    out.push({ key: 'aimless', kind: 'aimless', family: 'aimless', target: null, direct: T.choice.aimless, commit: 'other', tier: 'idle' });
    for (const c of out) c.want = c.kind !== 'aimless' && this.wants.matches(c.kind, c.target);
    return out;
  }

  _lane(scored, t) {
    const f = this.flags, T = this.T, pick = (kind) => scored.find((s) => s.cand.kind === kind);
    const rest = pick('rest'), tired = f.exhausted || f.restNow;
    // The urgent lane leaves unreachable meals to the lottery to avoid retrying at every review.
    const meals = scored.filter((s) => s.cand.kind === 'eat' && (!(s.cand.unreachable < 1) || s.cand.retry) && (!tired || s.cand.eta <= T.choice.bothUrgentEat));
    const food = (this.goal?.kind === 'eat' && meals.find((s) => s.key === this.goal.key)) || meals[0];
    if (f.foodFirst && food) return food.key;
    if (f.exhausted && (rest ?? pick('shelter'))) return (rest ?? pick('shelter')).key;
    const g = this.goal?.phase === 'go' && this.selector.goal?.key === this.goal.key ? this.selector.goal : null;
    if (f.restNow && rest && !(g && g.cand.tier === 'held' && t < g.floor)) return rest.key;
    if ((this.moodNow.points.alarmed ?? 0) >= T.mood.threatAlarm) return ['shelter', 'rest'].map((k) => (t - this._noRefuge[k] >= T.scare.retry ? pick(k) : null)).find(Boolean)?.key ?? null;
    return null;
  }

  _score(t) {
    const D = this.display, md = { valence: D.valence, arousal: D.arousal, dominance: D.dominance, points: this.moodNow.points };
    const ctx = { meters: this.record.meters, pressures: pressures(this.record.meters, this.flags, this.T, this.rows), mood: md, rhythm: this.clock.rhythmAt(t) };
    this._scored = this._candidates(t).map((c) => {
      const s = scoreCandidate(c, ctx, this.T);
      if (c.boost > 1) s.score *= c.boost;
      return s;
    }).sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
    return this._scored;
  }

  // While release is pending, only an urgent lane may start a goal, using free arms only.
  _releasing(t) {
    const R = this.release, scored = this._score(t), lane = this._lane(scored, t);
    R.overdue = t - R.since >= this.T.choice.releaseMax;
    if (lane && this.goal?.key !== lane) {
      const e = scored.find((s) => s.key === lane);
      if (this.goal?.phase === 'go') this._end('switched', t, false);
      this._pending = null; R.urgent = true; R.goal.next = lane;
      this.selector.set(e, t, 'lane');
      this._start({ key: e.key, cand: e.cand, score: e.score, why: 'lane' }, t);
    } else if (!this.goal) {
      this.goal = R.goal;
    }
  }

  // Queued goals are revalidated against current evidence before publication.
  _startPending(t) {
    const p = this._pending;
    this._pending = null; this.goal = null;
    const c = p && this._candidates(t).find((x) => x.key === p.key);
    if (c) { this._start({ ...p, cand: c }, t); return; }
    this.selector.clear();
    this.next.review = Math.min(this.next.review, t);
  }

  _kept() {
    const keep = new Set([this.goal?.target, this._pending?.cand.target, this.release?.goal.target]);
    for (const p of this.world.projects) for (const id of p?.pieces ?? []) keep.add(id);
    return keep;
  }

  _review(t) {
    if (this.rest.asleep) return;
    if (this.release) { this._releasing(t); return; }
    if (!this.goal) {
      const s = this.rest.state;
      if (this._pending && s !== 'half' && s !== 'stirring') this._startPending(t);
      else if (!this._pending) this.selector.clear();
    }
    let scored = this._score(t);
    // Wait for landing so ending zoom doesn't cancel an active swim.
    const z = this.goal?.phase === 'go' && this.goal.kind === 'zoom' ? this.goal : null, zs = z && scored.find((s) => s.key === 'zoom')?.score;
    // Baseline from first in-spell score (start score is recency-discounted).
    if (z && z.score0 === null) z.score0 = zs ?? 0;
    else if (z && this.body.engaged !== 'swim' && !(zs >= this.T.zoom.fade * z.score0)) {
      this._end('success', t, false);
      scored = this._score(t);
    }
    const fresh = new Set(scored.filter((s) => s.cand.fresh).map((s) => s.key));
    const cur = this.goal;
    const flying = cur?.kind === 'zoom' && this.body.engaged === 'swim';
    const r = this.selector.review(t, scored, this.rng.draw.next(), { lane: this._lane(scored, t), bypassFloor: fresh, protect: cur?.kind === 'eat' || cur?.why === 'lane' || flying });
    const pick = this.selector.goal;
    if (r.action === 'keep' || r.action === 'none' || !pick) {
      if (cur && pick?.key === cur.key) { cur.score = pick.score; if (scored.find((s) => s.key === cur.key)?.cand.nap) cur.nap = true; }
      return;
    }
    if (cur?.key === pick.key) return;
    if (cur) this._end('switched', t, false);
    const next = { key: pick.key, cand: pick.cand, score: pick.score, why: r.why };
    if (cur && cur.tier === 'held' && !this.body.released) {
      this._pending = next; this.goal = { ...cur, phase: 'release', next: pick.key };
      this.release = { id: cur.id, key: cur.key, target: cur.target, goal: this.goal, since: t, overdue: false, urgent: false };
      return;
    }
    const rs = this.rest.state;
    if ((rs === 'half' || rs === 'stirring') && pick.cand.kind !== 'rest') { this._pending = next; this.goal = null; return; }
    this._pending = null;
    this._start(next, t);
  }

  _start(sel, t) {
    const c = sel.cand, T = this.T;
    const urgency = sel.why === 'lane' && c.kind === 'shelter' ? T.urgency.retreat : c.urgency ?? T.urgency.ordinary;
    this.goal = { id: ++this._goalSeq, key: c.key, kind: c.kind, family: c.family, target: c.target ?? null, tier: c.tier ?? 'attend',
      urgency, nap: !!c.nap, commit: c.commit ?? 'other', phase: 'go', since: t, why: sel.why ?? 'choose', motive: this._motive(sel),
      score: sel.score, score0: null, stimPaid: 0, funPaid: 0, failed: 0, outcome: null };
    this.body.released = this.goal.tier !== 'held';
    // Bypass selector floor on first pull only.
    if (c.kind === 'inspect') { const th = this.know.things.get(c.target); if (th) th.pulled = true; }
  }

  /* Snapshot at goal start; explain() re-reads live scores. */
  _motive(sel) {
    const c = sel.cand, e = this._scored.find((s) => s.key === sel.key) ?? { cand: c, parts: {}, direct: 0, bonus: 0 };
    const want = this.wants.list.find((w) => w.matches.includes(c.kind) && (w.target === null || w.target === c.target))?.kind ?? null;
    const moving = this.world.seen.find((s) => s.id === c.target)?.moving ?? 0;
    return motiveOf(e, { meters: this.record.meters, flags: this.flags, lane: sel.why === 'lane', want, fresh: !!c.fresh, moving: moving >= 0.5 }, this.T);
  }

  _end(how, t, rechoose = true) {
    const g = this.goal;
    if (!g || g.phase !== 'go') return;
    this.goal = null;
    const T = this.T, th = g.target ? this.know.things.get(g.target) : null;
    const floor = T.choice.floors[g.commit] ?? T.choice.floors[g.kind] ?? T.choice.floors.other;
    const handled = g.kind === 'inspect' || g.kind === 'play';
    const long = this.evidence && g.kind === 'play' ? t - g.playFrom >= floor : t - g.since >= floor;
    const felt = !this.evidence || !handled || !!g.touched;
    // Keeping teaches no handling opinion.
    if (g.kind === 'keep') this._keepEnd(g, th, how, t);
    else if (g.outcome && (th || g.target === 'julia') && felt && (g.kind !== 'play' || long)) {
      const kind = th?.kind ?? g.target, o = encounterOutcome(g.outcome, T), enjoyed = o >= this.know.baseline;
      this.know.encounter(kind, o, kind === 'julia');
      this.know.finished(g.target, g.kind === 'improve' ? 'arrange' : g.kind, t, enjoyed);
      if (g.kind === 'play' && enjoyed) this.pile.add('enjoyedPlay', g.target, t);
    } else if (g.kind === 'play' || g.kind === 'arrange' || g.kind === 'improve') {
      this.know.finished(g.target, g.kind === 'improve' ? 'arrange' : g.kind, t, false);
    }
    if (g.kind === 'company' || g.kind === 'shelter') this.know.finished(g.target, g.kind, t, false);
    // A nook she left for something new, before feeling inside, is still worth going back to.
    if (g.kind === 'nook' && (how !== 'switched' || g.stimPaid > 0)) for (const id of [g.target, 'nook']) this.know.finished(id, 'nook', t, false);
    if (g.kind === 'shelter' && how === 'success') this._calmed(t);
    else if (g.kind in this._noRefuge && (how === 'unreachable' || how === 'failed' || how === 'blocked')) this._noRefuge[g.kind] = t;
    if (g.kind === 'zoom') { this.know.finished('zoom', 'zoom', t, g.funPaid > 0); if (g.funPaid > 0) this.pile.add('enjoyedPlay', 'zoom', t); }
    if (how === 'success') {
      this.wants.drop(g.kind, g.target);
      if (g.kind === 'company') {
        this.pile.add('company', g.target, t);
        if (g.target === 'glass') this.auth.lift(this.record.lift + T.lift.palm, 'palm', t);
      }
    }
    if (this.selector.goal?.key === g.key) this.selector.clear();
    if (rechoose) this.next.review = Math.min(this.next.review, t);
  }

  _keepEnd(g, th, how, t) {
    this.know.finished(g.target, 'keep', t, how === 'success');
    if (!th) return;
    if (how !== 'success') { if (how === 'failed' || how === 'unreachable' || how === 'blocked') { th.keepFails = (th.keepFails ?? 0) + 1; th.keepFailAt = t; } return; }
    th.kept = true; th.keptAt ??= t; th.strayAt = null; th.strayNoticed = false; th.keepFails = 0; th.atDen = true;
    (th.homes ??= []).push(t);
    if (th.homes.length > this.T.attract.keep.tries) th.homes.shift();
    if (this.auth.meter('comfort', this.T.offers.keep.comfort, 'keep', t, `keep:${g.target}`)) this.pile.add('keptFavorite', g.target, t);
  }

  explain() {
    const g = this.goal, top = this._scored.find((s) => s.key === g?.key) ?? null, R = this.release;
    return structuredClone({
      release: R && { id: R.id, key: R.key, target: R.target, next: R.goal.next ?? null, since: R.since, overdue: R.overdue, urgent: R.urgent },
      goal: g, chain: top && { opportunity: top.key, benefits: top.parts, tilt: top.tilt, attraction: top.direct, want: top.bonus, adjust: top.adj, score: top.score },
      runnersUp: this._scored.filter((s) => s.key !== g?.key).slice(0, 2).map((s) => ({ key: s.key, score: s.score })),
      why: g?.motive ?? null, verdict: this.selector.last?.why ?? null, step: { ...this.body }, mood: { ...this.moodNow }, word: this.word.word, rest: this.rest.state,
    });
  }

  /* { arousal: 0–1 above background, effort: 0–1 }. */
  breath() {
    const bg = this.T.mood.background[1];
    return { arousal: Math.max(0, (this.display.arousal - bg) / (1 - bg)), effort: this.body.crawl };
  }
}
