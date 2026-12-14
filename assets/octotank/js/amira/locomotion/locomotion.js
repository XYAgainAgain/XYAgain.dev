import { LOCO_KNOBS, ROLE_NAMES, lerp, clamp, flatDir, arrivedPlace, arrivedEpisode, stallStep, toneAccel } from './locomotion-core.js';
import './loco-jet-core.js';
import './contact-core.js';
import './loco-travel-core.js';
import { STANCE_KNOBS } from './stance-core.js';
import { section } from '../../diag/panel.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { installLiving } from './loco-living.js';
import { installRest } from './loco-rest.js';
import '../arms/rod-coupler-core.js';
import {
  IDLE, SEEK, PLANTED, BUSY, _sleepTick, _lives, _breaks, _breakTaken, _breakEnd, _novelty, _lastHold,
  _breakStart, _lead, _avoid, _quietOff, _life, _recruitOff, _poolOff, _assign, _unassign, freeFor, grant,
  _interrupts, _modeTasks, _use, _recruit, _ready,
} from './loco-recruit.js';
import {
  PUSH, _set, _idle, _seek, _plant, _chordNow, _anchorHold, _planted, _station, _firm, _anchorN, _spring, _release,
  plantStation, anchorDown,
} from './loco-stroke.js';
import {
  _braceRoles, _canBrace, _braceArm, _yieldStance, _stanceGains, _turnOnFeet, _fading, unpinPerch,
} from './loco-stance.js';
import { _assistNeed, _hauling, _assistTick, _massVel, _assistEnd } from './loco-assist.js';
import { _arms } from './loco-gait.js';

export { QUIET } from './loco-recruit.js';
export { PUSH };

/* Her locomotion: a desire (a target and an urgency) solved by her arms alone. Each arm runs its own stroke machine on
   its own seeded clock; a planted arm drives its skin patch with one spring along its own line, pushing on the floor.
   Ticks after the pose and before the mantle, reading the arms one tick stale. */

const WINDOW = 1800;

export class Locomotion {
  constructor({ mantle, arms, pose, attention = null, toys = [] }, { seed = 1, knobs = {} } = {}) {
    this.mantle = mantle;
    this.arms = arms;
    this.pose = pose;
    this.attention = attention;
    this.toys = toys;
    this.knobs = { ...LOCO_KNOBS, ...STANCE_KNOBS, ...knobs };
    this.knobs.pairWeights = [...this.knobs.pairWeights];
    // The climb's and squeeze's hold rule weighs her as built, whichever installs first.
    if (typeof mantle.weightInWater === 'function') this.knobs.weightN ??= mantle.weightInWater(true);
    const n = this.n = mantle.roots.length;
    this.modes = new Map([['push', PUSH]]);
    this._modeList = [PUSH];
    this._why = { ell: 0, max: 0, chord: 0, along: 0, helpMin: 0, lostT: 0, grace: 0, t: 0, tMax: 0 };
    this.rng = Array.from({ length: n }, (_, a) => createRng(deriveSeed(seed, 5501 + a)));
    this.role = new Uint8Array(n);
    this.roleT = new Float64Array(n);
    this._fadeCap = new Float64Array(n);   // a stroke's cap as it lets go, while its spring fades
    this.strokeMode = new Array(n).fill(PUSH);
    this.ell = new Float64Array(n);
    this.chord = new Float64Array(n);
    this.max = new Float64Array(n);
    this.rate = new Float64Array(n);
    this.lostT = new Float64Array(n);
    this.slipT = new Float64Array(n);
    this.holdF = new Float64Array(n);
    this.anchorP = new Float64Array(n * 3);
    this.anchorN = new Float64Array(n * 3);
    this.anchorSeg = new Int32Array(n).fill(-1);
    this.anchorEntry = new Array(n).fill(null);
    this.anchorTaste = new Array(n).fill(null);
    this.desire = null;
    this.hold = false;        // a probe holds the mantle's arm modes; the controller keeps its hands off them
    this.holdBy = null;       // a hold that gives way to a jet (the den's settle), by its release(why)
    this.flipped = false;     // the righting reflex has her: nothing plants and the stance stays off until she is over
    this.perching = false;    // the perch mode has her: no stance, and no stroke starts while she lets go of a perch
    this.routing = false;     // a routed trip's waypoint stands in the travel, so she can't arrive there
    this.strokesHeld = false; // no new stroke starts: a command waits for the ones under way
    this.time = 0;
    this.c = [0, 0, 0]; this._cPrev = [0, 0, 0]; this._started = false;
    this.v = [0, 0, 0];
    this.dFlat = [0, 0, 0]; this.d3 = [0, 0, 0]; this.vWant = [0, 0, 0];
    this.travel = [0, 0, 0];
    this.lat = [0, 0, 0];     // her sideways velocity across the travel, over the wanted speed
    this.stall = { t: 0, ema: 0 };
    this.phase = 0;
    this.listeners = new Set();
    this.stanceP = new Float64Array(n * 3);
    this.stanceOn = false;
    this._stood = false;
    this._stance = { P: this.stanceP, kT: 0, dT: 0, kY: 0, dY: 0, kL: 0, dL: 0, holdN: 0 };
    this.perchHold = false;   // the perch mode's hold: every arm, stations and wraps too, stands at its stanceP
    this.settleT = 0;
    this._calmT = 0;
    this.wander = null;
    this._live = false;
    this._recoverBase = null;
    this._rf = { p: [0, 0, 0], n: [0, 0, 0], t: [0, 0, 0] };
    this._bf = { f: [1, 0, 0], u: [0, 1, 0], s: [0, 0, 1] };
    this._p3 = [0, 0, 0]; this._u3 = [0, 0, 0]; this._t3 = [0, 0, 0]; this._y3 = [0, 0, 0]; this._n3 = [0, 1, 0]; this._f3 = [0, 0, 0];
    this._nf = [0, 0, 0];
    this._toneAcc = null;
    // The rest crown's center, which the tone's rest offsets hang from.
    const R = mantle.roots, P = mantle.shell.positions;
    this._c0 = [0, 0, 0];
    for (const i of R) for (let a = 0; a < 3; a++) this._c0[a] += P[i * 3 + a] / R.length;
    this.msBuf = new Float32Array(WINDOW);
    this.msCount = 0;
    this.ms = 0;
    this.state = {
      mode: 'idle', desire: null, arrived: false, failed: null, speed: 0, along: 0, roles: Array.from({ length: n }, () => 'idle'),
      planted: 0, seeking: 0, stations: 0, pushT: 0, pullT: 0, floorT: 0, pairPushT: new Float64Array(4), stallT: 0, strokes: 0,
      strokeDur: [], releases: { full: 0, blocked: 0, help: 0, lost: 0, long: 0, done: 0, taken: 0, span: 0 }, note: '',
    };
    // Delegation, under knobs.recruit: each arm's task ('stroke', 'station', 'hold', 'squeeze', or null), since when and why,
    // and while something stronger holds it, since when (NaN while it runs) and by what.
    this.knobs.curiosityWeight = { ...this.knobs.curiosityWeight };
    this.task = new Array(n).fill(null);
    this.taskSince = new Float64Array(n);
    this.taskWhy = new Array(n).fill(null);
    this.suspT = new Float64Array(n).fill(NaN);
    this.suspBy = new Array(n).fill(null);
    this.strokeAt = new Float64Array(n);
    this._lastStroke = -Infinity;
    this._recruitAt = -Infinity;
    this._score = new Float64Array(n); this._elig = new Uint8Array(n); this._seat = new Uint8Array(n); this._crew = [];
    this.assignStats = { changes: new Float64Array(n), suspended: 0, resumed: 0, expired: 0, why: {} };
    this.feeler = new Uint8Array(n);
    // The rest brace: each arm's part in it (ANCHOR or FEEL, kept until the brace ends) and whether it has taken hold.
    this.braceRole = new Uint8Array(n);
    this.braceHeld = new Uint8Array(n);
    this._braceT = NaN; this._stillV = 1; this._stillW = 1; this._yield = false; this._braceBore = false;
    this.sleepy = false;
    this._restAt = NaN; this._wakeUntil = -Infinity; this._recruitWas = false;
    this._avoidV = Array.from({ length: n }, () => [0, 0, 0]);
    // The curiosity break under way (its arm, or -1), and every break granted: arm, taste, score, start, end, and its cost.
    this.breakArm = -1; this._breakP = [0, 0, 0]; this._breakRecent = [];
    this.breakLog = [];
    this._dt = 0;
    // The crawl's assist: its spell, course, and a session tally.
    this.assist = { on: false, wait: 0, why: null, vT: 0, dir: [0, 0, 0], axis: [0, 1, 0], on8: new Uint8Array(n), acc: null, n3: [0, 0, 0], c: [0, 0, 0], v: [0, 0, 0], read: false, moved: 0, tick: 0, sqE: 0, armE: 0, paid: 0,
      stats: { spells: 0, squeezes: 0, pushT: 0, dv: 0, firstT: null, firstSqT: null, ticks: 0, why: { stall: 0, gap: 0, climb: 0 }, ends: {} } };
    if (attention) attention.taken = (a) => !!this.knobs.recruit && (this.task[a] !== null || a === this.breakArm);
    const loc = section('loco'), k = this.knobs;
    loc.add({ name: 'Stance', label: () => (k.stanceFrame ? 'Stance: as a body' : 'Stance: eight pins'), run: () => { k.stanceFrame = !k.stanceFrame; } });
    loc.add({ type: 'range', name: 'Stance tilt hold', values: [0, 0.5, 1, 2], get: () => k.stanceTiltHz, set: (v) => { k.stanceTiltHz = v; }, label: () => (k.stanceTiltHz > 0 ? `Stance tilt hold ${k.stanceTiltHz} Hz` : 'Stance tilt hold: off') });
    loc.add({ name: 'Station calm', label: () => (k.stationCalmCmd ? 'Stations at rest: only a commanded turn keeps them' : 'Stations at rest: any turn keeps them'), run: () => { k.stationCalmCmd = k.stationCalmZero = !k.stationCalmCmd; } });
    loc.add({ type: 'range', name: 'Stance hold', values: [1, 3, 6, 12], get: () => k.stanceHoldN, set: (v) => { k.stanceHoldN = v; }, label: () => `Stance hold ${k.stanceHoldN} N` });
    loc.add({ name: 'Rest brace', label: () => (k.restBrace ? 'Rest brace: on' : 'Rest brace: off'), run: () => { k.restBrace = !k.restBrace; } });
    loc.add({ type: 'range', name: 'Stance yield', values: [0, 0.5, 1, 2, 4], get: () => k.stanceYield, set: (v) => { k.stanceYield = v; }, label: () => (k.stanceYield > 0 ? `Stance yield ${k.stanceYield} s` : 'Stance yield: off') });
    installLiving(this, { seed });
    installRest(this);
  }

  /* A mode beside the push (the climb's pull): an object with the same calls as PUSH. */
  registerMode(name, mode) { this.modes.set(name, mode); this._modeList = [...this.modes.values()]; }

  get canPlant() { return typeof this.arms.plant === 'function' && typeof this.arms.unplant === 'function'; }

  /* Want a place ([x, y, z] or {x, y, z}), a toy (entry or index), or a piece of furniture. Urgency 0–1 sets speed,
     caps, recruitment, and recovery. Returns the desire, whose `done` resolves with how it ended. */
  want(target, { urgency = 0.3, arriveR = null, source = 'call' } = {}) {
    const t = this._resolve(target);
    if (!t) return null;
    if (this.desire) this._finish(false, 'replaced');
    let resolve;
    const done = new Promise((r) => { resolve = r; });
    const u = clamp(Number.isFinite(urgency) ? urgency : 0.3, 0, 1);
    const d = { ...t, urgency: u, arriveR: Number.isFinite(arriveR) && arriveR > 0 ? arriveR : this.knobs.arriveR, source, t0: this.time, done, resolve, arrived: false, failed: null };
    this.desire = d;
    this._recruitAt = -Infinity;
    this.stall.t = 0; this.stall.ema = 0;
    this.state.arrived = false; this.state.failed = null;
    this._recoverBase ??= this.arms.knobs.recoverRate;
    const att = this.attention;
    if (!(att && (att.toy >= 0 || att.reach))) this.pose.attend(d.point);
    return d;
  }

  stop(why = 'stopped') {
    if (this.knobs.go) this.goMode?.cancel(why);
    if (this.desire) this._finish(false, why);
  }

  /* A clean slate between scenarios: the desire stops, the arms forget their stings and seal history, every listener
     with a reset (a carry) drops what it holds, and the recruiter's assignments and break end. */
  reset(why = 'reset') {
    this.stop(why); this._assistEnd?.(why); this.arms.resetHistory?.(); for (const f of this.listeners) f.reset?.(why);
    if (this.knobs?.recruit) this._poolOff(why);
    this._fadeCap.fill(0);
    // The stance starts over from where she lies: a held one re-anchors there, so her arms aren't freed for a settle.
    if (this.knobs?.stanceFrame) {
      this.settleT = 0;
      this.mantle.stanceReset?.();
      if (this.stanceOn) for (let a = 0; a < this.n; a++) this.stanceP.set(this.mantle.rootWorld(a, this._p3), a * 3);
    }
    this._stood = this.stanceOn;
    // The brace starts over too: new parts, and every anchor drapes again before it holds.
    this.braceRole?.fill(0); this.braceHeld?.fill(0); this._braceT = NaN; this._braceBore = false;
  }

  _resolve(target) {
    if (typeof target === 'number') target = this.toys[target];
    if (target == null) return null;
    if (Array.isArray(target) || ArrayBuffer.isView(target)) {
      const p = [+target[0], +target[1], +target[2]];
      return p.every(Number.isFinite) ? { kind: 'place', entry: null, point: p, fixed: [...p] } : null;
    }
    if (target.body && target.tag) {
      const kind = target.tag === 'toy' ? 'toy' : 'furniture', point = [0, 0, 0];
      this._entryPoint(target, point);
      return point.every(Number.isFinite) ? { kind, entry: target, point, fixed: null } : null;
    }
    if (Number.isFinite(target.x + target.y + target.z)) return this._resolve([target.x, target.y, target.z]);
    return null;
  }

  /* NaN for a removed body, which ends a desire on it as a lost target. */
  _entryPoint(e, out) {
    if (e.removed) { out[0] = out[1] = out[2] = NaN; return out; }
    if (e.motion === 'static') { out[0] = e.pos[0]; out[1] = e.pos[1]; out[2] = e.pos[2]; return out; }
    const p = e.body.GetPosition();
    out[0] = p.GetX(); out[1] = p.GetY(); out[2] = p.GetZ();
    return out;
  }

  _finish(arrived, failed) {
    const d = this.desire;
    if (!d) return;
    this.desire = null;
    for (const m of this._modeList) m.finish?.(this, arrived);
    d.arrived = arrived; d.failed = failed;
    this.state.arrived = arrived; this.state.failed = failed;
    if (this.pose.focus?.point === d.point) this.pose.attend(null);
    for (let a = 0; a < this.n; a++) if (this.role[a] === PLANTED || this.role[a] === SEEK) this._release(a, 'done');
    if (this.knobs.recruit) for (let a = 0; a < this.n; a++) if (this.task[a] === 'stroke') this._unassign(a, 'done');
    // A break and an assist spell end with their desire, before a replacement desire can inherit them.
    this._breakEnd('desire ended');
    this._assistEnd?.('desire ended');
    if (this._recoverBase !== null) { this.arms.knobs.recoverRate = this._recoverBase; this._recoverBase = null; }
    const result = { arrived, failed, t: +(this.time - d.t0).toFixed(3), source: d.source };
    if (this.knobs.go && d.goFinish) {
      const finish = d.goFinish;
      d.goFinish = null;
      finish(result);
    }
    d.resolve(result);
  }

  tick(dt) {
    const t0 = performance.now();
    this._tick(dt);
    this.ms = performance.now() - t0;
    if (dt > 0) this.msBuf[this.msCount++ % WINDOW] = this.ms;
    if (dt > 0) for (const f of this.listeners) f(dt);
    // After the listeners, so a righting, a jet, or a climb's pin started this tick stops the squeeze before the mantle takes it.
    if (this._assistLive) this._assistTick(dt);
    this.arms.underway = !!this.desire && !this.hold;
  }

  _tick(dt) {
    this._assistLive = false;
    this.routing = false;
    if (!(dt > 0)) return;
    this.time += dt;
    this._dt = dt;
    const k = this.knobs, m = this.mantle, st = this.state;
    m.wetIdle = false;
    // Only a body going somewhere grips the floor: a resting arm keeps its shape and its wiggle, and a jet or a held rest has no use for it.
    this.arms.travelling = !!this.desire && !this.hold;
    if (k.recruit) { this._recruitWas = true; this._sleepTick(); this._interrupts(); this._quietOff(); }
    else if (this._recruitWas) this._recruitOff();
    if (this.hold) { this._yield = false; this._braceBore = false; this._assistEnd('held'); m.wetIdle = !!this.holdBy && !this.desire; st.mode = 'held'; this._started = false; this._fadeCap.fill(0); return; }
    if (this.pose.rigid || m.drive !== 'force') {
      if (this._live) this._standDown(2);
      this._live = false;
      this._braceBore = false;
      st.mode = this.pose.path ? 'rigid (path)' : 'rigid';
      return;
    }
    if (!k.enabled) {
      if (this._live) this._standDown(0);
      m.armMode.fill(0);
      this._live = false;
      this._braceBore = false;
      st.mode = 'off';
      return;
    }
    this._live = true;
    this._readBody(dt);
    this.wander?.tick(dt);
    this._desire(dt);
    this._arms(dt);
    this._tone();
    this._assistLive = true;
    st.mode = this.desire ? 'crawl' : st.stations ? 'station' : 'idle';
  }

  /* Off the body: everything planted lets go and the patches go back to the posture (2) or loose (0). */
  _standDown(mode) {
    this._assistEnd('stand down');
    for (let a = 0; a < this.n; a++) if (this.role[a] !== IDLE && this.role[a] !== BUSY) this._release(a, 'done');
    this.role.fill(IDLE);
    this._fadeCap.fill(0);
    this.mantle.armMode.fill(mode);
    this.mantle.armFrame?.fill(0);
    this._started = false;
    this.stanceOn = false;
    this._stood = false;
  }

  _readBody(dt) {
    const m = this.mantle, c = m.ring().c, P = this._cPrev;
    for (let i = 0; i < 3; i++) this.c[i] = c[i];
    if (this._started) for (let i = 0; i < 3; i++) this.v[i] = (c[i] - P[i]) / dt;
    else this.v.fill(0);
    for (let i = 0; i < 3; i++) P[i] = c[i];
    this._started = true;
    this.state.speed += (Math.hypot(this.v[0], this.v[2]) - this.state.speed) * (1 - Math.exp(-dt / 0.3));
    this.settleT = Math.hypot(this.v[0], this.v[1], this.v[2]) < this.knobs.stanceSpeed ? this.settleT + dt : 0;
  }

  _desire(dt) {
    const d = this.desire, k = this.knobs, st = this.state;
    this.vWant.fill(0); this.dFlat.fill(0); this.d3.fill(0);
    this.phase = 0;
    if (!d) { st.stallT = 0; return; }
    if (d.entry) this._entryPoint(d.entry, d.point);
    if (!d.point.every(Number.isFinite)) return this._finish(false, 'lost target');
    if (!this.c.every(Number.isFinite)) return this._finish(false, 'lost body');
    const wall = d.kind === 'place' && d.point[1] > 0.05, climb = this.modes.has('pull');
    // Up a wall with no climb registered, she goes to the floor below it and stops a standoff short.
    const T = this.travel;
    T[0] = d.point[0]; T[1] = wall && !climb ? 0 : d.point[1]; T[2] = d.point[2];
    // A mode may set a waypoint instead (the squeeze climbs to a slot before the target behind its panel).
    for (const m of this._modeList) m.route?.(this, d, T);
    const flat = flatDir(this.c, T, this.dFlat);
    if (this._arrived(d, T, flat, wall && climb)) return this._finish(true, null);
    const dx = T[0] - this.c[0], dy = T[1] - this.c[1], dz = T[2] - this.c[2], l = Math.hypot(dx, dy, dz);
    if (l > 1e-6) { this.d3[0] = dx / l; this.d3[1] = dy / l; this.d3[2] = dz / l; }
    const sp = lerp(k.speedCalm, k.speedHurried, d.urgency);
    for (let i = 0; i < 3; i++) this.vWant[i] = this.dFlat[i] * sp;
    st.along = this.v[0] * this.dFlat[0] + this.v[2] * this.dFlat[2];
    for (const m of this._modeList) { const al = m.travel?.(this, sp); if (Number.isFinite(al)) st.along = al; }
    // Smoothed like the stall's speed, so one jolt doesn't swing the choice of pushers.
    const f = 1 - Math.exp(-dt / Math.max(1e-3, k.stallTau));
    this.lat[0] += ((this.v[0] - st.along * this.dFlat[0]) / sp - this.lat[0]) * f;
    this.lat[2] += ((this.v[2] - st.along * this.dFlat[2]) / sp - this.lat[2]) * f;
    this.phase = stallStep(this.stall, st.along, sp, dt, k);
    st.stallT = this.stall.t;
    if (this.phase >= 2) this.modes.get('pull')?.onStall?.(this);
    if (this.phase === 3) return this._finish(false, 'stall');
    this.arms.knobs.recoverRate = lerp(k.recoverCalm, k.recoverHurried, d.urgency);
  }

  _arrived(d, T, flat, wall) {
    const k = this.knobs, A = this.arms;
    // A thing arrives only when a sucker tastes that very thing: a taste episode on it, or any segment's sucker side
    // touching it. Never by nearness; one she can't reach runs into the stall's give-up instead.
    if (d.kind === 'toy' || d.kind === 'furniture') return arrivedEpisode(A.episodes ?? [], d.entry) >= 0 || this._touching(d.entry);
    if (this.routing) return false;
    if (k.go && d.goPerch) return this.perchMode?.arriveAt(d.goPerch, this.mantle.centroid(this._p3), d.arriveR) ?? false;
    for (const m of this._modeList) { const r = m.arrived?.(this, d, T); if (r !== undefined) return r; }
    const up = d.point[1] > 0.05;
    return arrivedPlace(this.c, T, d.arriveR + (up && !wall ? k.wallStandoff : 0), !wall);
  }

  _touching(entry) {
    const K = this.arms.touchKind, E = this.arms.touchEntry;
    if (!entry || !K || !E) return false;
    for (let g = 0; g < K.length; g++) if (K[g] && E[g] === entry) return true;
    return false;
  }

  _arms(dt) { return _arms.call(this, dt); }

  _braceRoles(on, dt) { return _braceRoles.call(this, on, dt); }

  _canBrace() { return _canBrace.call(this); }

  _braceArm(a, role, still) { return _braceArm.call(this, a, role, still); }

  _yieldStance(dt) { return _yieldStance.call(this, dt); }

  _stanceGains() { return _stanceGains.call(this); }

  _turnOnFeet(eYaw) { return _turnOnFeet.call(this, eYaw); }

  _fading(a) { return _fading.call(this, a); }

  _sleepTick() { return _sleepTick.call(this); }

  _lives(d) { return _lives.call(this, d); }

  _breaks(d, turning) { return _breaks.call(this, d, turning); }

  _breakTaken(a, b) { return _breakTaken.call(this, a, b); }

  _breakEnd(why) { return _breakEnd.call(this, why); }

  _novelty(o) { return _novelty.call(this, o); }

  _lastHold(a) { return _lastHold.call(this, a); }

  _breakStart(a, o, score, d) { return _breakStart.call(this, a, o, score, d); }

  /* A desire up a wall, or her hanging on one. */
  _climbing(d) { return (d.kind === 'place' && d.point[1] > 0.05) || !!this.modes.get('pull')?.steep; }

  _lead(a) { return _lead.call(this, a); }

  _avoid(a) { return _avoid.call(this, a); }

  _quietOff() { return _quietOff.call(this); }

  _life(arm, ini) { return _life.call(this, arm, ini); }

  _recruitOff() { return _recruitOff.call(this); }

  _poolOff(why) { return _poolOff.call(this, why); }

  _set(a, role) { return _set.call(this, a, role); }

  _assign(a, task, why) { return _assign.call(this, a, task, why); }

  _unassign(a, why) { return _unassign.call(this, a, why); }

  freeFor(a, task) { return freeFor.call(this, a, task); }

  grant(a, task, why) { return grant.call(this, a, task, why); }

  _interrupts() { return _interrupts.call(this); }

  _modeTasks() { return _modeTasks.call(this); }

  _use(a) { return _use.call(this, a); }

  _recruit(d, helpMin) { return _recruit.call(this, d, helpMin); }

  _ready(a, dt, d, helpMin, active) { return _ready.call(this, a, dt, d, helpMin, active); }

  _idle(a, dt, d, helpMin, crowdF, widen) { return _idle.call(this, a, dt, d, helpMin, crowdF, widen); }

  _seek(a, d) { return _seek.call(this, a, d); }

  _plant(a, o) { return _plant.call(this, a, o); }

  _chordNow(a) { return _chordNow.call(this, a); }

  _anchorHold(a, dt) { return _anchorHold.call(this, a, dt); }

  _planted(a, dt, d, helpMin) { return _planted.call(this, a, dt, d, helpMin); }

  _station(a, d, dt, turning) { return _station.call(this, a, d, dt, turning); }

  _firm(a, dt) { return _firm.call(this, a, dt); }

  _anchorN(a) { return _anchorN.call(this, a); }

  _spring(a, eYaw, cap) { return _spring.call(this, a, eYaw, cap); }

  _release(a, why) { return _release.call(this, a, why); }

  _assistNeed() { return _assistNeed.call(this); }

  _hauling(pull) { return _hauling.call(this, pull); }

  _assistTick(dt) { return _assistTick.call(this, dt); }

  _massVel(dt) { return _massVel.call(this, dt); }

  _assistEnd(why) { return _assistEnd.call(this, why); }

  /* Tone: free patches pulled toward their rest shape in her live body frame, momentum-neutral. */
  _tone() {
    const k = this.knobs, m = this.mantle;
    if (!(k.toneK > 0)) return;
    const acc = this._toneAcc ??= new Float32Array(m.shell.count * 3);
    toneAccel(m.positions, m.origin, m.shell.positions, this._c0, m.ring().c, m.bodyFrame(this._bf), m.driven, m.drivenArm, m.armMode, k.toneK, acc);
    m.addAccel(acc, { neutral: 'both' });
  }

  /* Let go of everything and leave the patches loose (0) or on the posture (2): for a mode that takes the whole body. */
  standDown(mode = 0) { this._standDown(mode); this._live = false; }

  unpinPerch() { return unpinPerch.call(this); }

  plantStation(a, anchor) { return plantStation.call(this, a, anchor); }

  anchorDown(max = this.knobs.stations) { return anchorDown.call(this, max); }

  stats() {
    const n = Math.min(this.msCount, WINDOW);
    if (!n) return { n: 0, mean: 0, p95: 0, max: 0 };
    const s = Array.from(this.msBuf.subarray(0, n)).sort((x, y) => x - y);
    return { n, mean: s.reduce((x, y) => x + y, 0) / n, p95: s[Math.min(n - 1, Math.floor(n * 0.95))], max: s[n - 1] };
  }

  resetStats() { this.msCount = 0; }

  /* The panel's Assign line: per arm its task (or pool, feeler, break) and why, what holds it if suspended, its role, and
     under loads its suckers' intent (– none, t touch, F firm); then the breaks this minute. */
  describeAssign() {
    if (!this.knobs.recruit) return 'off: each idle arm strokes on its own hazard';
    const A = this.arms, I = ['–', 't', 'F'], seals = !!A.rodKnobs?.seals, now = this.time;
    const each = Array.from({ length: this.n }, (_, a) => {
      const brk = a === this.breakArm, t = brk ? 'break' : this.task[a] ?? (this.feeler[a] ? 'feeler' : 'pool');
      const why = this.task[a] && !brk && this.taskWhy[a] ? `/${this.taskWhy[a]}` : '', held = !brk && this.suspT[a] === this.suspT[a] ? `(${this.suspBy[a]})` : '';
      return `${a} ${t}${why}${held} ${ROLE_NAMES[this.role[a]]}${seals ? ` ${I[A.sealIntent?.[a] ?? 1]}` : ''}`;
    });
    return `${each.join('  ')}   breaks ${this._breakRecent.filter((t) => now - t < 60).length} this minute`;
  }

  /* One line for the panel. */
  describe() {
    const st = this.state, d = this.desire;
    if (st.mode === 'held') for (const mo of this._modeList) { const t = mo.describe?.(this); if (t) return t; }
    if (st.mode === 'off' || st.mode === 'held' || st.mode.startsWith('rigid')) return st.mode;
    const arms = st.roles.map((r, a) => (r === 'planted' ? a : -1)).filter((a) => a >= 0);
    const what = d ? `${d.source} → ${d.kind === 'toy' ? `toy ${this.toys.indexOf(d.entry)}` : d.kind === 'furniture' ? d.entry.taste : d.point.map((v) => v.toFixed(2)).join(', ')}` : this.wander?.describe() ?? 'idle';
    const move = d ? `  ${(st.speed * 100).toFixed(1)} cm/s, urgency ${d.urgency.toFixed(2)}${st.stallT > 0.5 ? `, stalled ${st.stallT.toFixed(1)} s` : ''}` : '';
    const note = (this.canPlant ? '' : '  (no plant support yet)') + (this.flipped ? `  ${this.rightMode?.describe?.() ?? 'righting'}` : '');
    return `${what}${move}  planted ${arms.join(',') || '–'}${st.seeking ? `  seeking ${st.seeking}` : ''}${st.stations ? `  stations ${st.stations}` : ''}${st.failed && !d ? `  last: ${st.failed}` : ''}${note}`;
  }
}

/* A loose or fixed thing's reach from its center, so wander skips one she is already beside. */
export function sizeOf(e) {
  if (!e?.size) return 0;
  return e.kind === 'box' ? Math.max(e.size[0], e.size[1], e.size[2]) : e.kind === 'sphere' ? e.size[0] : e.size[0] + e.size[1];
}
