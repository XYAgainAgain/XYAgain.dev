import {
  LOCO_KNOBS, ROLE, ROLE_NAMES, lerp, clamp, wrap, springTarget, strokeRate, ellMax, segAtArc, flatDir, footTarget, usefulness,
  wantPushers, crowd, hazard, fires, releaseReason, surfaceMode, capFor, arrivedPlace, arrivedEpisode, stallStep, yawTerm, toneAccel,
  pickCrew, suspendStep, strokeWait, curiosity, breakAllowed, feetTurn,
} from './locomotion-core.js';
import { steerAccel, swimSpeed } from './loco-jet-core.js';
import { CONTACT_KNOBS, assistNeed, gapAhead, strokeWork, mantlePaid } from './contact-core.js';
import { TRAVEL_KNOBS } from './loco-travel-core.js';
import { STANCE_KNOBS, hzGains } from './stance-core.js';
import { section } from '../../diag/panel.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { installLiving } from './loco-living.js';
import { installRest } from './loco-rest.js';
import { newRigid } from '../arms/rod-coupler-core.js';

/* Her locomotion: a desire (a target and an urgency) solved by her arms alone. Each arm runs its own stroke machine on
   its own seeded clock; a planted arm drives its skin patch with one spring along its own line, pushing on the floor.
   Ticks after the pose and before the mantle, reading the arms one tick stale. */

const WINDOW = 1800;
const { idle: IDLE, seek: SEEK, planted: PLANTED, recover: RECOVER, station: STATION, busy: BUSY, cool: COOL } = ROLE;
const ANCHOR = 1, FEEL = 2;
// A pool arm's word for its suckers in Arms.assigned: INTENT none; an arm left without a word resolves to touch.
export const QUIET = Object.freeze({ intent: 0 });
// A feeler keeps its place on her leading side until another arm leads by this much more.
const FEELER_KEEP = 0.25;

/* The floor push: a foot near the body behind the travel, a rest length that grows, a release at full extension.
   Other modes (the climb's pull) register beside it with the same five calls, plus optional hooks: choose, release,
   travel, arrived, finish, holdStation, cap (a planted arm's cap), and describe (the Gait line while a mode holds her). */
export const PUSH = {
  name: 'push',
  usefulness: (loco, a, n) => usefulness(n, loco.dFlat, loco.knobs.pairWeights[a] ?? 1, loco.lat, loco.knobs.steer),
  seek(loco, a, root, n, out) {
    const k = loco.knobs, arm = loco.arms.arms[a], nrm = loco._n3;
    const f = footTarget(root, n, loco.dFlat, k, out, loco.arms.sdf?.distance ?? null, nrm);
    if (!f) return null;
    const r = arm.rad0[segAtArc(arm.arc0, k.footArc) + 1] ?? arm.rad0[0];
    for (let i = 0; i < 3; i++) out[i] += nrm[i] * r * (1 - k.footPress);
    return { contactArc: k.footArc / arm.length };
  },
  accept(loco, a, o) {
    const k = loco.knobs, arm = loco.arms.arms[a], mid = arm.arc0[o.seg] + arm.len0[o.seg] / 2;
    if (!(Math.abs(mid - k.footArc) <= k.footTol)) return false;
    // Any furniture face will do, the floor or a wall she's backed against, as long as the foot lies behind her: its line
    // to the root must point along the travel.
    const p = loco.mantle.rootWorld(a, loco._p3), ux = p[0] - o.p[0], uy = p[1] - o.p[1], uz = p[2] - o.p[2], l = Math.hypot(ux, uy, uz);
    return l > 1e-6 && (ux * loco.dFlat[0] + uz * loco.dFlat[2]) / l >= k.helpMin;
  },
  rate: (loco, a, u) => strokeRate(loco.vWant, u),
  max: (loco, a) => ellMax(loco.arms.arms[a].len0, loco.arms.arms[a].lamMax, loco.anchorSeg[a], loco.knobs.extend),
};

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

  _arms(dt) {
    const k = this.knobs, m = this.mantle, A = this.arms, d = this.desire, st = this.state, pose = this.pose;
    m.wetIdle = !d && !Number.isFinite(pose.command);
    const widen = this.phase >= 1, helpMin = widen ? k.helpMin / 2 : k.helpMin, urgency = d ? d.urgency : 0;
    let active = 0;
    for (let a = 0; a < this.n; a++) if (this.role[a] === SEEK || this.role[a] === PLANTED) active++;
    const want = wantPushers(urgency, k), crowdF = crowd(active, want, k.crowdFall);
    const up = m.up(this._f3), level = up[1] > 0.7;
    const eYaw = level ? wrap(pose.yawCmd - pose.yaw) : 0;
    const band = pose.knobs?.deadband ?? 0.3, turning = Math.abs(eYaw) > band * 0.3;
    // Standing, she turns only when told to (pose.command), on stations planted from the arms sealed on the floor;
    // attention and the idle drift leave the turning to her eyes, which keeps a resting body still.
    this._calmT = turning && (!k.stationCalmCmd || Number.isFinite(pose.command)) ? 0 : this._calmT + dt;
    if (!d && level && Number.isFinite(pose.command) && Math.abs(eYaw) > band * 0.3 && this.canPlant) { if (this.anchorDown() > 0) this.stanceOn = false; }
    // The stance: with nowhere to go and nothing planted, each patch holds where she settled, until a stroke plants.
    if ((d ? st.planted > 0 : st.stations > 0) || this.perching) this.stanceOn = false;
    else if (!this.stanceOn && !d && !this.flipped && this.settleT >= k.stanceSettle) {
      for (let a = 0; a < this.n; a++) m.rootWorld(a, this._p3), this.stanceP.set(this._p3, a * 3);
      this.stanceOn = true;
      this._yield = k.restBrace && this._braceBore;
    }
    // A stance formed out of a brace takes on the weight her bracing arms bore, and lets it down as they would.
    if (!this.stanceOn) this._yield = false;
    else if (this._yield && k.restBrace && k.stanceYield > 0) this._yieldStance(dt);
    if (k.recruit) { this._modeTasks(); this._recruit(d, helpMin); }
    let planted = 0, seeking = 0, stations = 0;
    // Only a commanded turn, on the stations it planted for the job, still turns her through their springs.
    const onFeet = k.feetCouple && (!!d || !Number.isFinite(pose.command));
    const ride = d?.source === 'squeeze' || !!this.modes.get('squeeze')?.carries?.(this, d);
    const perchHold = this.perching && this.perchHold && k.stanceFrame && !!m.armFrame;
    const rm = this.rightMode, righting = !!rm && (rm.on || rm.fadeT < rm.k.rightFade);
    if (righting) this._stood = false; else if (this.stanceOn) this._stood = true;
    // At rest with no stance and nothing to turn her, her arms brace her; an eye's turn with no command never moves her body.
    const brace = k.restBrace && !!A.restBrace && this._canBrace() && !d && !this.stanceOn && !this.perching && !righting && !this.flipped && !Number.isFinite(pose.command) && !(st.stations > 0);
    if (!k.restBrace) this._braceBore = false;
    const still = k.restBrace ? this._braceRoles(brace, dt) : false;
    for (let a = 0; a < this.n; a++) {
      const arm = A.arms[a], g = arm.goal, mine = !!g && g.loco === this;
      let role = this.role[a];
      this.roleT[a] += dt;
      if (g && !mine) {
        if (role !== BUSY) { if (role === PLANTED || role === STATION) st.releases.taken++; this._set(a, BUSY); }
      } else if (A.episodes?.[a]?.h) {
        // A grip outranks a stroke: whatever this arm was doing for her gait, it lets go.
        if (role !== BUSY) { if (mine) this._release(a, 'taken'); this._set(a, BUSY); }
      } else if (role === BUSY) this._set(a, IDLE);
      else if ((role === SEEK || role === PLANTED || role === STATION) && !mine) {
        st.releases.taken++;
        this._set(a, role === SEEK ? COOL : RECOVER);
      }
      role = this.role[a];
      if (role === IDLE && this.perching) { /* the perch mode plants her feet */ }
      else if (role === IDLE) {
        if (!k.recruit) this._idle(a, dt, d, helpMin, crowdF, widen);
        else { this._ready(a, dt, d, helpMin, active); if (this.role[a] === SEEK) active++; }
      }
      else if (role === SEEK) this._seek(a, d);
      else if (role === PLANTED) this._planted(a, dt, d, helpMin);
      else if (role === STATION) this._station(a, d, dt, turning);
      else if (role === RECOVER) {
        const arm2 = A.arms[a], top = Math.max(0, this.anchorSeg[a]);
        let rested = true;
        for (let j = 0; j <= top; j++) if (arm2.lam[j] > 1 + k.recoverTol) { rested = false; break; }
        if ((rested && !this._fading(a)) || this.roleT[a] >= k.recoverMax) this._set(a, IDLE);
      } else if (role === COOL && this.roleT[a] >= k.seekCool) this._set(a, IDLE);
      role = this.role[a];
      const part = brace ? this._braceArm(a, role, still) : 0;
      const springy = role === PLANTED || role === STATION, fading = this._fading(a);
      m.armMode[a] = springy ? 1 : 0;
      if (springy) {
        let cap = role === STATION ? (turning ? Math.max(k.stationN, k.turnCap) : k.stationN) : capFor(urgency, this.holdF[a], k);
        for (const mo of this._modeList) cap = mo.cap?.(this, a, cap) ?? cap;
        this._spring(a, onFeet ? 0 : eYaw, cap);
        this._fadeCap[a] = role === PLANTED ? cap : 0;
        if (role === PLANTED) planted++; else stations++;
      } else if (fading) {
        m.armMode[a] = 1;
        this._spring(a, 0, this._fadeCap[a] * (1 - this.roleT[a] / k.strokeFade));
      } else if (this.stanceOn) {
        m.armMode[a] = 1;
        m.armTarget[a * 3] = this.stanceP[a * 3]; m.armTarget[a * 3 + 1] = this.stanceP[a * 3 + 1]; m.armTarget[a * 3 + 2] = this.stanceP[a * 3 + 2];
        m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
        m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
        m.armCap[a] = k.stanceN;
        if (k.stanceFrame && m.armFrame) m.armFrame[a] = 1;
      } else if (turning && A.coupling && k.turnFreeCoupled > 0 && Number.isFinite(pose.command) && role !== BUSY && !A.episodes?.[a]?.h) {
        // A commanded turn, sharing her arms' solve: every free arm's base pushes along it too, or their drag holds her back.
        const p = m.rootWorld(a, this._p3), y = yawTerm(p[0] - this.c[0], p[2] - this.c[2], eYaw, k, this._f3);
        m.armMode[a] = 1;
        m.armTarget[a * 3] = p[0] + y[0]; m.armTarget[a * 3 + 1] = p[1]; m.armTarget[a * 3 + 2] = p[2] + y[2];
        m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
        m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
        m.armCap[a] = Math.max(k.stationN, k.turnCap) * k.turnFreeCoupled;
      } else m.armCap[a] = Infinity;
      // The stance's frame needs all eight arms, so the hold overrides a station's spring too.
      if (perchHold) {
        m.armMode[a] = 1;
        m.armTarget[a * 3] = this.stanceP[a * 3]; m.armTarget[a * 3 + 1] = this.stanceP[a * 3 + 1]; m.armTarget[a * 3 + 2] = this.stanceP[a * 3 + 2];
        m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
        m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
        m.armCap[a] = k.stanceN; m.armFrame[a] = 1;
      }
      if (role === SEEK) seeking++;
      // An arm swinging to its next hold, and in a turn or a squeeze every arm nothing else holds, rides her (Arms.carried):
      // their swing, drag, and contact fight the motion her springs make.
      if (A.carried && role !== BUSY && !A.episodes?.[a]?.h && (role === SEEK || (turning && !brace) || ride)) A.carried[a] = 1;
      // A free arm's push back through the shared solve rocks her whole body while nothing holds her. Gripping arms, and every arm
      // before a stance forms after a landing, a roll, or a stand-down (she settles on them), stay two-way.
      if (k.restRide && this._stood && A.carried && !d && !this.stanceOn && !this.perching && !righting && role !== BUSY && !A.episodes?.[a]?.h && part !== ANCHOR) A.carried[a] = 1;
      if (part === ANCHOR) A.restBrace[a] = this.braceHeld[a] ? 2 : 1;
      else if (part === FEEL && A.carried) A.carried[a] = 1;
      st.roles[a] = fading ? 'fade' : springy || !this.stanceOn ? ROLE_NAMES[role] : 'stance';
    }
    st.planted = planted; st.seeking = seeking; st.stations = stations;
    if ((this.stanceOn && k.stanceFrame && m.armFrame) || perchHold) this._stanceGains();
    if (onFeet && planted + stations > 0 && eYaw) this._turnOnFeet(eYaw);
    if (k.recruit) { this._breaks(d, turning); this._lives(d); }
  }

  /* Her stillness and the rest brace's parts, each tick restBrace is on: a brace starting makes the braceFeelers free arms nearest her
     heading feelers and every other braceable arm an anchor until it ends. True while she is still enough for an anchor to hold. */
  _braceRoles(on, dt) {
    const k = this.knobs, m = this.mantle, w = m.rigidState(this._braceRigid ??= newRigid()).w, f = 1 - Math.exp(-dt / Math.max(1e-3, k.braceTau));
    this._stillV += (Math.hypot(this.v[0], this.v[1], this.v[2]) - this._stillV) * f;
    this._stillW += (Math.hypot(w[0], w[1], w[2]) - this._stillW) * f;
    if (!on) { this.braceRole.fill(0); this.braceHeld.fill(0); this._braceT = NaN; this._braceBore = false; return false; }
    const A = this.arms, R = this.braceRole;
    if (!(Math.abs(this.time - dt - this._braceT) < 1e-6)) {
      const hx = Math.cos(this.pose.yaw), hz = Math.sin(this.pose.yaw), rank = this._braceRank ??= [], lead = this._braceLead ??= new Float64Array(this.n);
      this.braceHeld.fill(0);
      this._braceBore = false;
      rank.length = 0;
      for (let a = 0; a < this.n; a++) {
        R[a] = A.braceable(a) ? ANCHOR : 0;
        if (!R[a] || A.arms[a].goal || A.episodes?.[a]?.h || !(this.role[a] === IDLE || this.role[a] === COOL)) continue;
        const rf = m.rootFrame(a, this._rf), nl = Math.hypot(rf.n[0], rf.n[2]);
        lead[a] = nl > 1e-6 ? (rf.n[0] * hx + rf.n[2] * hz) / nl : -1;
        rank.push(a);
      }
      rank.sort((x, y) => lead[y] - lead[x] || x - y);
      for (let i = 0; i < Math.min(Math.round(k.braceFeelers), rank.length); i++) R[rank[i]] = FEEL;
    }
    this._braceT = this.time;
    // Last tick's solve: an anchor joined two-way with its hold on bore her, so a stance after it has weight to take over.
    for (let a = 0; a < this.n && !this._braceBore; a++) this._braceBore = R[a] === ANCHOR && !!A.joined?.[a] && !A.oneWay?.[a] && A.rods?.[a]?.braceW > 0;
    return this._stillV < k.braceSpeed && this._stillW < k.braceSpin;
  }

  _canBrace() {
    for (let a = 0; a < this.n; a++) if (this.arms.braceable?.(a)) return true;
    return false;
  }

  /* Arm a's part in the rest brace this tick: its role while it is free of every program, else 0. An anchor holds its shape
     once she is still and keeps holding it while it stays free; working, it lets go, and starts over when it is free again. */
  _braceArm(a, role, still) {
    const A = this.arms, H = this.braceHeld, R = this.braceRole[a], grip = !!A.episodes?.[a]?.h;
    // A grip alone makes the role BUSY, so an anchor holding something with no program sending it is still free here.
    const part = !A.arms[a].goal && (grip ? R === ANCHOR && this.knobs.braceGrips : role === IDLE || role === COOL) ? R : 0;
    if (part !== ANCHOR) H[a] = 0;
    else if (still) H[a] = 1;
    return part;
  }

  /* The stance's points sink together by her bases' mean lift, never rise: what her arms bore passes to what is under her. */
  _yieldStance(dt) {
    const P = this.stanceP;
    let e = 0;
    for (let a = 0; a < this.n; a++) e += P[a * 3 + 1] - this.mantle.rootWorld(a, this._p3)[1];
    if (!(e > 0)) return;
    const s = (e / this.n) * (1 - Math.exp(-dt / this.knobs.stanceYield));
    for (let a = 0; a < this.n; a++) P[a * 3 + 1] -= s;
  }

  _stanceGains() {
    const k = this.knobs, s = this._stance, t = hzGains(k.stanceHz, this._gT ??= { k: 0, d: 0 }), l = hzGains(k.stanceTiltHz, this._gL ??= { k: 0, d: 0 });
    s.kT = s.kY = t.k; s.dT = s.dY = t.d; s.kL = l.k; s.dL = l.d; s.holdN = k.stanceHoldN;
    this.mantle.stance = s;
  }

  /* Her heading as a couple on her whole body with a foot down: through one foot's spring the same push is a sideways shove
     as well as a turn, and with almost no grip on the floor that shove is what slides her. */
  _turnOnFeet(eYaw) {
    const m = this.mantle, n = m.shell.count, a = this._alpha ??= [0, 0, 0], R = this._feetAcc ??= new Float32Array(n * 3);
    a[1] = -feetTurn(eYaw, this.pose.yawRate, -m.rigidState().w[1], this.knobs);
    steerAccel(m.positions, m.vertexMass, n, a, R);
    m.addAccel(R, { neutral: 'force' });
  }

  /* Whether a stroke that just let go still eases its spring off her: dropped at once, each let-go steps her body by the arm's whole cap.
     Righting wants her free of every hold, and an arm another program or a grip has taken is no longer hers to pull with. */
  _fading(a) {
    const k = this.knobs, g = this.arms.arms[a].goal;
    return this.role[a] === RECOVER && k.strokeFade > 0 && this.roleT[a] < k.strokeFade && this._fadeCap[a] > 0 && !this.flipped
      && (!g || g.loco === this) && !this.arms.episodes?.[a]?.h;
  }

  /* Sleepy: resting, held in her den, or for sleepyWake after a rest of sleepyLong or more, as she wakes. */
  _sleepTick() {
    const k = this.knobs, rest = !!this.arms.resting || !!this.holdBy;
    if (rest) { if (!(this._restAt === this._restAt)) this._restAt = this.time; }
    else if (this._restAt === this._restAt) {
      if (this.time - this._restAt >= k.sleepyLong) this._wakeUntil = this.time + k.sleepyWake;
      this._restAt = NaN;
    }
    this.sleepy = rest || this.time < this._wakeUntil;
  }

  /* What each pool arm means with its suckers and how much life it keeps: while she travels, feelers on her leading side at touch,
     the rest low on initiative, turned off her travel and the crew, quiet on the floor (on a climb their touch helps her hang). */
  _lives(d) {
    const k = this.knobs, A = this.arms, n = this.n, F = this.feeler, out = A.assigned, rank = this._rank ??= [], lead = this._leadS ??= new Float64Array(n);
    const pool = (a) => this.task[a] === null && !A.arms[a].goal && (A.owner?.[a] ?? 'idle') === 'idle' && (this.role[a] === IDLE || this.role[a] === RECOVER || this.role[a] === COOL);
    // The leading arms (outward bearing along the travel) feel ahead, a feeler keeping its place by FEELER_KEEP.
    const want = d && !this.sleepy ? Math.max(0, Math.round(k.feelers)) : 0, hang = !!d && this._climbing(d);
    rank.length = 0;
    for (let a = 0; a < n; a++) if (want && pool(a)) { lead[a] = this._lead(a) + (F[a] ? FEELER_KEEP : 0); rank.push(a); }
    rank.sort((x, y) => lead[y] - lead[x] || x - y);
    F.fill(0);
    for (let i = 0; i < Math.min(want, rank.length); i++) F[rank[i]] = 1;
    for (let a = 0; a < n; a++) {
      const arm = A.arms[a], quiet = !!d && !F[a] && pool(a), still = k.restQuiet && !!A.resting && pool(a);
      // Only its own words: anything else written into assigned (a fixture's job) stands.
      if (out && (out[a] === null || out[a] === QUIET)) out[a] = A.owner?.[a] === 'reflex' || ((quiet || still) && !hang) ? QUIET : null;
      this._life(arm, quiet ? Math.max(0.05, k.restInitiative) : 1);
      arm.avoid = quiet ? this._avoid(a) : null;
    }
  }

  /* The curiosity break: an assigned arm's fresh touch, scored by its curiosity, earns one within breakAllowed's limits; the arm
     suspends its task, reaches and tastes the thing at touch, and resumes after. */
  _breaks(d, turning) {
    const k = this.knobs, A = this.arms;
    if (this.breakArm >= 0) {
      const a = this.breakArm, arm = A.arms[a], b = this.breakLog[this.breakLog.length - 1], P = this._breakP, r = arm.frame.p;
      b.ticks++; b.alongSum += this.state.along; b.plantedSum += this.state.planted;
      // Out of reach once she has carried it past the arm's length, or past its start distance when it began farther than that.
      const far = Math.hypot(P[0] - r[0], P[1] - r[1], P[2] - r[2]) > Math.max(arm.length, b.d0) + 0.1;
      const grip = !!A.episodes?.[a]?.h, taken = this._breakTaken(a, b);
      const why = !d ? 'desire ended' : this.time - b.t0 >= k.breakMax ? 'breakMax' : far ? 'out of reach' : grip ? 'gripped' : taken ? 'taken' : b.goal && !arm.goal ? 'tasted' : null;
      if (!why) { if (!b.goal) { arm.wanderPick[0] = P[0]; arm.wanderPick[1] = P[1]; arm.wanderPick[2] = P[2]; arm.wanderAt = Math.max(arm.wanderAt, arm.time + 1); } return; }
      this._breakEnd(why);
      return;
    }
    if (!d || !(k.breakRate > 0) || !A.tastes) return;
    while (this._breakRecent.length && this.time - this._breakRecent[0] >= 60) this._breakRecent.shift();
    for (const o of A.tastes) {
      const a = o.arm;
      if (!o.fresh || this.task[a] === null || this.suspT[a] === this.suspT[a] || this.flipped) continue;
      const score = curiosity(o.taste, this._novelty(o), k.curiosityWeight);
      if (!breakAllowed({ score, recent: this._breakRecent, now: this.time, lastHold: this._lastHold(a), turnStation: this.role[a] === STATION && turning }, k)) continue;
      if (this._breakStart(a, o, score, d)) return;
    }
  }

  /* Whether something else has the break's arm: another goal, a grip, a reflex, a hold, or a whole-body mode. */
  _breakTaken(a, b) {
    const A = this.arms, goal = A.arms[a].goal, owner = A.owner?.[a];
    return (!!goal && !(b?.goal && goal === b.goal)) || !!A.episodes?.[a]?.h || owner === 'reflex' || owner === 'held' || owner === 'mode';
  }

  /* Ends the break under way, however it ends: only its own reach is let go, and its task resumes if the break still holds it. */
  _breakEnd(why) {
    const a = this.breakArm;
    if (a < 0) return;
    const A = this.arms, arm = A.arms[a], b = this.breakLog[this.breakLog.length - 1], taken = this._breakTaken(a, b);
    if (b?.goal && arm.goal === b.goal) arm.idle();
    if (!taken) arm.moveOn();
    if (b && b.t1 === null) { b.t1 = this.time; b.why = why; }
    this.breakArm = -1;
    if (this.task[a] !== null && this.suspBy[a] === 'break') {
      this.suspT[a] = NaN; this.suspBy[a] = null; this.assignStats.resumed++;
      this.strokeAt[a] = this.time + strokeWait(this.rng[a].next(), this.knobs.recruitJitter);
      A.records?.assign?.(a, this.task[a], 'resumed');
    }
  }

  /* The touch's novelty as it was tasted: the familiarity record already counts this tick's touch. */
  _novelty(o) {
    const A = this.arms, fam = A.familiar, g = o.arm * A.S + o.seg;
    const key = A.touchKind?.[g] === 3 ? 'self' : A.touchEntry?.[g] ?? A.touchTaste?.[g], e = fam?.m?.get(key);
    return e ? Math.pow(0.5, Math.max(0, e.s - this._dt) / Math.max(1e-3, A.suckerKnobs?.familiarTime ?? 40)) : 1;
  }

  /* Arm a is the hold she can't spare: anything the slot holds her by, or a wall hold with no spare beyond minWallHolds. */
  _lastHold(a) {
    if (this.task[a] === 'squeeze') return true;
    const role = this.role[a];
    if (!(role === PLANTED || role === STATION) || this.anchorN[a * 3 + 1] > this.knobs.floorCos) return false;
    const pull = this.modes.get('pull');
    return !pull || pull.walls - 1 < this.knobs.minWallHolds;
  }

  /* Its stroke lets go (a planted foot through the voluntary peel) and it reaches the touched point briefly, a reach keeping any toy
     it meets a discovery rather than a grip. No claim: whatever would take the arm skips one on a break. */
  _breakStart(a, o, score, d) {
    const A = this.arms, arm = A.arms[a], role = this.role[a], owner = A.owner?.[a] ?? 'idle';
    if (!(owner === 'idle' || owner === 'stroke') || A.episodes?.[a]?.h || (arm.goal && arm.goal.loco !== this)) return false;
    const planted = role === PLANTED || role === STATION;
    if (role === SEEK || planted) this._release(a, 'curious');
    else if (arm.goal) arm.idle();
    const P = this._breakP ??= [0, 0, 0];
    for (let i = 0; i < 3; i++) P[i] = arm.wander[i] = arm.wanderPick[i] = o.point[i];
    arm.wanderAt = arm.time + 1;
    let goal = null;
    if (this.knobs.breakHold > 0) {
      const g = o.arm * A.S + o.seg, N = A.touchN, face = [P[0] - N[g * 3] * 0.05, P[1] - N[g * 3 + 1] * 0.05, P[2] - N[g * 3 + 2] * 0.05];
      if (A.reach(a, P, { face, speed: arm.knobs.reachSpeed, hold: this.knobs.breakHold })) goal = arm.goal;
    }
    this.breakArm = a;
    this.suspT[a] = this.time; this.suspBy[a] = 'break'; this.assignStats.suspended++;
    this._breakRecent.push(this.time);
    const r = arm.frame.p, d0 = Math.hypot(P[0] - r[0], P[1] - r[1], P[2] - r[2]);
    this.breakLog.push({ arm: a, taste: o.taste, score, task: this.task[a], role: ROLE_NAMES[role], planted, t0: this.time, t1: null, why: null, d0, goal, urgency: d.urgency, ticks: 0, alongSum: 0, plantedSum: 0 });
    if (this.breakLog.length > 500) this.breakLog.shift();
    A.records?.assign?.(a, this.task[a], `break: ${o.taste}`);
    return true;
  }

  /* A desire up a wall, or her hanging on one. */
  _climbing(d) { return (d.kind === 'place' && d.point[1] > 0.05) || !!this.modes.get('pull')?.steep; }

  /* How far arm a's outward bearing points along her travel (−1 to 1). */
  _lead(a) {
    const rf = this.mantle.rootFrame(a, this._rf), nl = Math.hypot(rf.n[0], rf.n[2]);
    return nl > 1e-6 ? (rf.n[0] * this.dFlat[0] + rf.n[2] * this.dFlat[2]) / nl : 0;
  }

  /* What arm a's wander should turn from: her travel, and the crew's arms near it, as one direction at most 1 long. */
  _avoid(a) {
    const V = this._avoidV[a], A = this.arms, p = this.mantle.rootWorld(a, this._p3);
    V[0] = this.dFlat[0] * 0.7; V[1] = 0; V[2] = this.dFlat[2] * 0.7;
    for (let b = 0; b < this.n; b++) {
      if (b === a || this.task[b] === null) continue;
      const X = A.bodies[b].X, i = Math.round(0.6 * (A.bodies[b].n - 1)) * 3;
      const dx = X[i] - p[0], dy = X[i + 1] - p[1], dz = X[i + 2] - p[2], l = Math.hypot(dx, dy, dz), w = 0.5 * clamp(1 - l / 0.3, 0, 1);
      if (w > 0 && l > 1e-6) { V[0] += (dx / l) * w; V[1] += (dy / l) * w; V[2] += (dz / l) * w; }
    }
    const l = Math.hypot(V[0], V[1], V[2]);
    if (l > 1) { V[0] /= l; V[1] /= l; V[2] /= l; }
    return V;
  }

  /* Each tick starts with no word on any arm's suckers; _lives says it again if the controller runs this tick, so a mode
     holding her body (a jet, her den) never inherits a quiet arm from before it. */
  _quietOff() {
    const out = this.arms.assigned;
    if (out) for (let a = 0; a < this.n; a++) if (out[a] === QUIET) out[a] = null;
  }

  /* Sets an arm's wander rate; on a rise, a pick that low initiative put off past wanderMax comes due within it. */
  _life(arm, ini) {
    if (ini > arm.initiative && arm.wanderAt > arm.time + arm.knobs.wanderMax) arm.wanderAt = arm.time + arm.knobs.wanderMax;
    arm.initiative = ini;
  }

  /* The recruiter switched off live. */
  _recruitOff() {
    this._recruitWas = false;
    this._poolOff('recruit off');
  }

  /* Every assignment ends, a break with them, and every arm gets its own life back; only the recruiter's own quiet words are cleared. */
  _poolOff(why) {
    const out = this.arms.assigned;
    for (let a = 0; a < this.n; a++) this._unassign(a, why);
    this._breakEnd(why);
    for (let a = 0; a < this.n; a++) {
      const arm = this.arms.arms[a];
      this.feeler[a] = 0;
      this._life(arm, 1); arm.avoid = null;
      if (out?.[a] === QUIET) out[a] = null;
    }
  }

  /* Any role outside a stroke gives the arm's claim back, however the stroke ended; the assignment outlives it, and an
     arm back from a stroke draws its wait before the next. */
  _set(a, role) {
    this.role[a] = role; this.roleT[a] = 0;
    if (role === STATION && this.knobs.stationCalmZero) this._calmT = 0;
    if (role !== RECOVER) this._fadeCap[a] = 0;
    if (role !== SEEK && role !== PLANTED && role !== STATION) this.arms.unclaim?.(a, 'stroke');
    if (role === IDLE && this.knobs.recruit && this.task[a] === 'stroke') this.strokeAt[a] = this.time + strokeWait(this.rng[a].next(), this.knobs.recruitJitter);
  }

  /* Gives arm a a task, or (null) returns it to the pool; each counts as one change, recorded with its reason. */
  _assign(a, task, why) {
    const was = this.task[a];
    if (was === task && !(this.suspT[a] === this.suspT[a])) return;
    this.task[a] = task; this.taskSince[a] = this.time; this.taskWhy[a] = why;
    this.suspT[a] = NaN; this.suspBy[a] = null;
    if (was !== task) { this.assignStats.changes[a]++; this.assignStats.why[why] = (this.assignStats.why[why] ?? 0) + 1; }
    if (task === 'stroke') this.strokeAt[a] = this.time + strokeWait(this.rng[a].next(), this.knobs.recruitJitter);
    this.arms.records?.assign?.(a, task, why);
  }

  _unassign(a, why) { if (this.task[a] !== null) this._assign(a, null, why); }

  /* Whether arm a may answer a mode's request (the squeeze's sends, the climb's holds): with the recruiter on, a pool or crew arm or
     one already on that task, never one suspended or on a break. The mode keeps its own picker; this only says who is free. */
  freeFor(a, task) {
    if (!this.knobs.recruit) return true;
    if (this.suspT[a] === this.suspT[a] || a === this.breakArm) return false;
    const t = this.task[a];
    return t === null || t === 'stroke' || t === task;
  }

  /* A mode's request granted. A quiet word _lives wrote earlier this tick goes with it: the mode's goal speaks now. */
  grant(a, task, why) {
    if (!this.knobs.recruit) return;
    this._assign(a, task, why);
    if (this.arms.assigned?.[a] === QUIET) this.arms.assigned[a] = null;
  }

  /* Each tick, before anything moves: an assigned stroke arm something stronger now holds (a reflex, a grip, a whole-body mode,
     the righting, anything else's goal) is suspended, and resumes if let go within resumeWindow; past it, back to the pool. */
  _interrupts() {
    const k = this.knobs, A = this.arms, now = this.time, m = this.mantle;
    const whole = this.hold ? 'hold' : this.flipped ? 'righting' : this.pose.rigid || m.drive !== 'force' || !k.enabled ? 'off' : null;
    for (let a = 0; a < this.n; a++) {
      if (this.task[a] !== 'stroke' || a === this.breakArm) continue;
      const owner = A.owner?.[a], g = A.arms[a].goal;
      const by = whole ?? (A.episodes?.[a]?.h ? 'grip' : owner === 'reflex' || owner === 'held' || owner === 'mode' ? owner : g && g.loco !== this ? 'taken' : null);
      const act = suspendStep(this.suspT[a], !!by, now, k.resumeWindow);
      if (act === 'suspend') { this.suspT[a] = now; this.suspBy[a] = by; this.assignStats.suspended++; A.records?.assign?.(a, 'stroke', `suspended: ${by}`); }
      else if (act === 'resume') {
        this.suspT[a] = NaN; this.suspBy[a] = null; this.assignStats.resumed++;
        this.strokeAt[a] = now + strokeWait(this.rng[a].next(), k.recruitJitter);
        A.records?.assign?.(a, 'stroke', 'resumed');
      } else if (act === 'expire') { this.assignStats.expired++; this._unassign(a, 'expired'); }
    }
  }

  /* The tasks a mode holds an arm for follow its role: a station is the climb's hold, the slot's, or a turn's; a stroke the
     squeeze sends is the squeeze's. When the role ends, so does the task. */
  _modeTasks() {
    const sq = this.modes.get('squeeze'), pull = this.modes.get('pull'), threading = !!sq?.active && this.desire === sq.desire;
    for (let a = 0; a < this.n; a++) {
      if (a === this.breakArm) continue;
      const role = this.role[a], t = this.task[a];
      const g = this.arms.arms[a].goal;
      const own = role === STATION ? (threading ? 'squeeze' : pull?.made?.[a] ? 'hold' : 'station')
        : (role === SEEK || role === PLANTED) && sq && this.strokeMode[a] === sq ? 'squeeze'
        : role === IDLE && t === 'hold' && g?.loco === this ? 'hold' : null;
      if (own) { if (t !== own) this._assign(a, own, 'mode'); }
      else if (t === 'station' || t === 'hold' || t === 'squeeze') this._unassign(a, 'released');
    }
  }

  /* How much arm a would help the stroke its mode chooses for it now. */
  _use(a) {
    const rf = this.mantle.rootFrame(a, this._rf), n = this._nf, nl = Math.hypot(rf.n[0], rf.n[2]);
    if (!(nl > 1e-6)) return -Infinity;
    n[0] = rf.n[0] / nl; n[1] = 0; n[2] = rf.n[2] / nl;
    let mode = this.modes.get('push');
    for (const m of this._modeList) mode = m.choose?.(this, a, n, mode) ?? mode;
    return mode.usefulness(this, a, n);
  }

  /* Every recruitEvery while a desire runs, the crew for wantPushers pushing at once, incumbents first. On the floor a member
     recovering from a stroke keeps its seat beside the want; on a climb the idle arms are the climb's reserve for its holds. */
  _recruit(d, helpMin) {
    const k = this.knobs, A = this.arms, n = this.n;
    if (!d) return;
    if (this.time - this._recruitAt < k.recruitEvery) return;
    this._recruitAt = this.time;
    const S = this._score, E = this._elig, Q = this._seat;
    let resting = 0;
    for (let a = 0; a < n; a++) {
      S[a] = -Infinity; E[a] = 0; Q[a] = 0;
      const t = this.task[a], role = this.role[a], g = A.arms[a].goal;
      if ((t !== null && t !== 'stroke') || a === this.breakArm) continue;
      // Suspended, it keeps its assignment but no seat; the crew is backfilled meanwhile.
      if (t === 'stroke' && this.suspT[a] === this.suspT[a]) continue;
      const stroking = (role === SEEK || role === PLANTED) && !!g && g.loco === this;
      if (t === 'stroke') {
        Q[a] = stroking || this.time - this.taskSince[a] < k.tenureMin ? 2 : 1;
        if (role === RECOVER || role === COOL) resting++;
      }
      if (!stroking && (g || A.episodes?.[a]?.h || !(role === IDLE || role === COOL || role === RECOVER))) continue;
      S[a] = this._use(a);
      // An incumbent keeps helping down to keepBonus under helpMin, so a bearing hovering at the edge doesn't flicker.
      E[a] = S[a] >= helpMin - (Q[a] ? k.keepBonus : 0) ? 1 : 0;
    }
    const climbing = this._climbing(d);
    // An incumbent kept by the margin but under helpMin can't stroke, so any newcomer that can takes its seat.
    const able = this._able ??= new Uint8Array(n);
    for (let a = 0; a < n; a++) able[a] = S[a] >= helpMin ? 1 : 0;
    const crew = pickCrew(S, E, Q, wantPushers(d.urgency, k) + (climbing ? 0 : resting), k.keepBonus, this._crew, able);
    const first = this._recruitD !== d;
    this._recruitD = d;
    for (let a = 0; a < n; a++) {
      const on = crew.includes(a);
      if (on && this.task[a] !== 'stroke') this._assign(a, 'stroke', first ? 'start' : 'recruit');
      else if (!on && this.task[a] === 'stroke' && !(this.suspT[a] === this.suspT[a])) this._unassign(a, E[a] ? 'outscored' : 'unhelpful');
    }
  }

  /* An idle arm under the recruiter: only an assigned one strokes, once its wait is up, strokeStagger has passed since any
     stroke began, and fewer than the want are seeking or planted. With nowhere to go it may still hold her as a station. */
  _ready(a, dt, d, helpMin, active) {
    const k = this.knobs, A = this.arms;
    if (!this.canPlant || this.flipped) return;
    if (!d) return this._idle(a, dt, d, helpMin, 1, false);
    if (this.strokesHeld) return;
    if (this.task[a] !== 'stroke' || this.suspT[a] === this.suspT[a] || A.arms[a].goal) return;
    if (this.time < this.strokeAt[a] || this.time < this._lastStroke + k.strokeStagger || active >= wantPushers(d.urgency, k)) return;
    const rf = this.mantle.rootFrame(a, this._rf), n = this._nf, nl = Math.hypot(rf.n[0], rf.n[2]);
    if (!(nl > 1e-6)) return;
    n[0] = rf.n[0] / nl; n[1] = 0; n[2] = rf.n[2] / nl;
    let mode = this.modes.get('push');
    for (const m of this._modeList) mode = m.choose?.(this, a, n, mode) ?? mode;
    if (!(mode.usefulness(this, a, n) >= helpMin)) return;
    const foot = this._t3, opts = mode.seek(this, a, rf.p, n, foot);
    if (!opts) { this._set(a, COOL); return; }
    if (A.claim && !A.claim(a, 'stroke')) return;
    const arm = A.arms[a], speed = lerp(arm.knobs.reachSpeed, arm.knobs.bendSpeedMax, d.urgency);
    if (!A.reach(a, foot, { ...opts, speed, hold: k.seekMax + 1 })) { this._set(a, COOL); return; }
    arm.goal.loco = this;
    this.strokeMode[a] = mode;
    this._set(a, SEEK);
    this._lastStroke = this.time;
  }

  _idle(a, dt, d, helpMin, crowdF, widen) {
    const k = this.knobs, A = this.arms;
    if (!this.canPlant || this.flipped) return;
    if (!d) {
      // Settled: an idle arm sealed on the furniture may hold her where she is.
      if (this.state.stations >= k.stations || !(A.anchorCount?.[a] > 0) || !fires(this.rng[a], k.stationRate, dt)) return;
      const o = A.anchorList[a][0];
      if (this._plant(a, o)) { this.ell[a] = this.chord[a]; this._set(a, STATION); this.state.stations++; }
      return;
    }
    if (this.strokesHeld) return;
    const rf = this.mantle.rootFrame(a, this._rf), n = this._nf, nl = Math.hypot(rf.n[0], rf.n[2]);
    if (!(nl > 1e-6)) return;
    n[0] = rf.n[0] / nl; n[1] = 0; n[2] = rf.n[2] / nl;
    let mode = this.modes.get('push');
    for (const m of this._modeList) mode = m.choose?.(this, a, n, mode) ?? mode;
    const use = mode.usefulness(this, a, n);
    if (!(use >= helpMin) || !fires(this.rng[a], hazard(d.urgency, use, crowdF, k, widen), dt)) return;
    const foot = this._t3, opts = mode.seek(this, a, rf.p, n, foot);
    if (!opts) { this._set(a, COOL); return; }
    // A stroke never takes an arm a stronger owner holds.
    if (A.claim && !A.claim(a, 'stroke')) return;
    const arm = A.arms[a];
    const speed = lerp(arm.knobs.reachSpeed, arm.knobs.bendSpeedMax, d.urgency);
    if (!A.reach(a, foot, { ...opts, speed, hold: k.seekMax + 1 })) { this._set(a, COOL); return; }
    arm.goal.loco = this;
    this.strokeMode[a] = mode;
    this._set(a, SEEK);
  }

  _seek(a, d) {
    const A = this.arms, k = this.knobs, mode = this.strokeMode[a];
    if (!d) return this._release(a, 'done');
    const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
    for (let i = 0; i < cnt; i++) {
      const o = list[i];
      if (!mode.accept(this, a, o) || !this._plant(a, o)) continue;
      this.ell[a] = this.chord[a];
      this.max[a] = mode.max(this, a);
      this._set(a, PLANTED);
      return;
    }
    if (this.roleT[a] > k.seekMax) { A.arms[a].idle(); this._set(a, COOL); }
  }

  _plant(a, o) {
    const A = this.arms;
    if (!this.canPlant || this.flipped || (A.claim && !A.claim(a, 'stroke'))) return false;
    if (!A.plant(a, o)) { if (this.role[a] !== SEEK) A.unclaim?.(a, 'stroke'); return false; }
    const g = A.arms[a].goal;
    if (g) g.loco = this;
    for (let i = 0; i < 3; i++) { this.anchorP[a * 3 + i] = o.p[i]; this.anchorN[a * 3 + i] = o.n[i]; }
    this.anchorSeg[a] = o.seg;
    this.anchorEntry[a] = A.touchEntry?.[a * A.S + o.seg] ?? null;
    this.anchorTaste[a] = o.taste ?? null;
    this.holdF[a] = o.force ?? 0;
    this.lostT[a] = 0; this.slipT[a] = 0;
    this.chord[a] = this._chordNow(a);
    // A plant made after _lives (a listener's top-up or dab) must not keep a pool arm's quiet word through this step.
    if (this.knobs.recruit && A.assigned?.[a] === QUIET) A.assigned[a] = null;
    return true;
  }

  _chordNow(a) {
    const p = this.mantle.rootWorld(a, this._p3);
    return Math.hypot(p[0] - this.anchorP[a * 3], p[1] - this.anchorP[a * 3 + 1], p[2] - this.anchorP[a * 3 + 2]);
  }

  /* The anchor's segment and its two neighbors: lost only when none of them has a sealed sucker for anchorGrace. */
  _anchorHold(a, dt) {
    const A = this.arms, list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0, s = this.anchorSeg[a];
    let f = 0;
    for (let i = 0; i < cnt; i++) if (Math.abs(list[i].seg - s) <= 1) f += list[i].force;
    if (f > 0) { this.holdF[a] = f; this.lostT[a] = 0; } else this.lostT[a] += dt;
  }

  _planted(a, dt, d, helpMin) {
    const k = this.knobs, mode = this.strokeMode[a];
    this._anchorHold(a, dt);
    const p = this.mantle.rootWorld(a, this._p3), A = this._y3;
    for (let i = 0; i < 3; i++) A[i] = this.anchorP[a * 3 + i];
    const u = this._u3, c = springTarget(p, A, this.ell[a], this._t3, u, this._anchorN(a));
    this.chord[a] = c;
    if (!d) return this._release(a, 'done');
    const rate = mode.rate(this, a, u);
    this.rate[a] = rate;
    this.ell[a] = clamp(this.ell[a] + rate * dt, 0.02, c + k.leadMax);
    const along = u[0] * this.dFlat[0] + u[1] * this.dFlat[1] + u[2] * this.dFlat[2];
    const W = this._why;
    W.ell = this.ell[a]; W.max = this.max[a]; W.chord = c; W.along = along; W.helpMin = helpMin; W.lostT = this.lostT[a];
    W.grace = k.anchorGrace; W.t = this.roleT[a]; W.tMax = k.strokeMax;
    let why = mode.release ? mode.release(this, a, c) : releaseReason(W);
    // Under loads a floor push lets its foot go short of the pop when strokeSpan asks; a climb's or squeeze's holds keep their own rules.
    if (!why && k.recruit && k.strokeSpan > 0 && mode === PUSH && this.arms.rodKnobs?.seals && this.arms.sealAnat?.[a] >= k.strokeSpan) why = 'span';
    if (why) return this._release(a, why);
    const st = this.state;
    if (this.anchorN[a * 3 + 1] > k.floorCos) {
      st.floorT += dt;
      if (rate > 0) { st.pushT += dt; st.pairPushT[Math.min(a, this.n - 1 - a)] += dt; }
    }
    if (rate < 0) st.pullT += dt;
  }

  _station(a, d, dt, turning) {
    const k = this.knobs;
    this._anchorHold(a, dt);
    this._firm(a, dt);
    this.chord[a] = this._chordNow(a);
    for (const m of this._modeList) if (m.spent?.(this, a)) return this._release(a, 'span');
    for (const m of this._modeList) if (m.holdStation?.(this, a)) return this.lostT[a] > k.anchorGrace ? this._release(a, 'lost') : undefined;
    // Turning, a station's line gives way and only its tangential term pulls; at rest it holds its length.
    if (turning) this.ell[a] = this.chord[a];
    // With somewhere to go a station passes no force (its rest length is the chord) and soon lets go.
    if (d) { this.ell[a] = this.chord[a]; if (this.roleT[a] > 0.3) this._release(a, 'done'); return; }
    if (this.lostT[a] > k.anchorGrace) return this._release(a, 'lost');
    if (this.roleT[a] > k.stationMax || (this._calmT > k.stationLinger && (k.stationCalmCmd ? !Number.isFinite(this.pose.command) : !this.pose.command))) return this._release(a, 'done');
    if (this.anchorN[a * 3 + 1] > k.floorCos) this.state.floorT += dt;
  }

  /* A firm station seals its foot on purpose (arms.js holds those suckers hard), so the flicker can't lose it; what
     can is the arm's point there sliding off the anchor, which counts toward anchorGrace as a lost seal does. */
  _firm(a, dt) {
    const k = this.knobs, g = this.arms.arms[a].goal;
    if (g?.loco === this && g.kind === 'plant') g.firm = !!k.stationFirm;
    if (!k.stationFirm) return;
    const X = this.arms.bodies?.[a]?.X, o = (this.anchorSeg[a] + 1) * 3, P = this.anchorP, i = a * 3;
    const slip = X && o >= 3 ? Math.hypot(X[o] - P[i], X[o + 1] - P[i + 1], X[o + 2] - P[i + 2]) : 0;
    if (slip > k.stationSlip) { this.slipT[a] += dt; this.lostT[a] = Math.max(this.lostT[a], this.slipT[a]); } else this.slipT[a] = 0;
  }

  _anchorN(a) { const n = this._n3; n[0] = this.anchorN[a * 3]; n[1] = this.anchorN[a * 3 + 1]; n[2] = this.anchorN[a * 3 + 2]; return n; }

  /* The root target A + u·ℓ*, plus the heading's tangential term, into the mantle with this arm's cap. */
  _spring(a, eYaw, cap) {
    const m = this.mantle, k = this.knobs, p = m.rootWorld(a, this._p3), A = this._y3;
    for (let i = 0; i < 3; i++) A[i] = this.anchorP[a * 3 + i];
    const out = this._t3, u = this._u3;
    springTarget(p, A, this.ell[a], out, u, this._anchorN(a));
    if (eYaw) {
      const y = yawTerm(p[0] - this.c[0], p[2] - this.c[2], eYaw, k, this._f3);
      out[0] += y[0]; out[2] += y[2];
    }
    m.armTarget[a * 3] = out[0]; m.armTarget[a * 3 + 1] = out[1]; m.armTarget[a * 3 + 2] = out[2];
    m.armAxis[a * 3] = u[0]; m.armAxis[a * 3 + 1] = u[1]; m.armAxis[a * 3 + 2] = u[2];
    // A stroke's target runs along the line at the rest length's rate; a station's stands still.
    const r = this.role[a] === PLANTED ? this.rate[a] : 0;
    m.armVel[a * 3] = u[0] * r; m.armVel[a * 3 + 1] = u[1] * r; m.armVel[a * 3 + 2] = u[2] * r;
    m.armCap[a] = Math.max(0, cap);
  }

  _release(a, why) {
    const A = this.arms, role = this.role[a], st = this.state;
    if (role === PLANTED) {
      st.strokes++;
      if (st.strokeDur.length < 2000) st.strokeDur.push(+this.roleT[a].toFixed(3));
    }
    if (why in st.releases) st.releases[why]++;
    const arm = A.arms[a];
    if (arm.goal?.loco === this) {
      if (arm.goal.kind === 'plant' && this.canPlant) A.unplant(a);
      else arm.idle();
    }
    this.mantle.armMode[a] = 0;
    this._set(a, role === SEEK ? COOL : role === STATION ? IDLE : RECOVER);
  }

  /* Whether the crawl may pulse this tick: the shortfall a squeeze may cover (m/s), 0 for none, or null when it mustn't (off, held, righting,
     perching, threading a slot, another's breath hold, out of breath, calm and mantle-first, or steep with no haul). Sets the course and target speed. */
  _assistNeed() {
    const k = this.knobs, E = this.pulseEngine, m = this.mantle, d = this.desire, as = this.assist;
    if (!E || !d || !(k.assist > 0) || !k.hybrid || !k.pulse || this.hold || !this._live || this.flipped || this.perching || this.arms.lead || this.modes.get('squeeze')?.active) return null;
    if (m.breathHold && m.breathHold !== E.hold) return null;
    const tr = this.wander?.travel, calm = !tr || tr.spell() === 'calm';
    if (E.debt.jetting || !(E.debt.debt < (tr?.knobs ?? TRAVEL_KNOBS).breathLimit)) return null;
    const pull = this.modes.get('pull'), steep = !!pull?.pullOn, D = steep ? this.d3 : this.dFlat, dir = as.dir;
    dir[0] = D[0]; dir[1] = D[1]; dir[2] = D[2];
    if (calm) {
      // Calm spells never jet mantle-first: a squeeze pushes her along her mantle axis that way.
      const ax = k.assistCalm > 0 ? m.mantleAxis(as.axis) : null;
      if (!ax || ax[0] * dir[0] + ax[1] * dir[1] + ax[2] * dir[2] >= k.assistMantle) return null;
    }
    const S = this.swimMode, cap = S ? (calm ? S.knobs.speedCalm : S.speedAt(tr.energy.value)) : swimSpeed(d.urgency, k);
    as.vT = Math.min(lerp(k.speedCalm, k.speedHurried, d.urgency), cap);
    // On a steep travel her pulls carry her and the climb holds her between them (a hang pins its stations): a squeeze joins a haul
    // and stops the tick it ends, mid-squeeze or not.
    if (steep && !(k.assistHaul && this._hauling(pull))) { as.why = null; return null; }
    // A gap is a floor crawl's: a steep course reaches open water whenever it rises toward a wall.
    const dist = this.arms.sdf?.distance, gap = !steep && !!dist && gapAhead(this.c, dir, dist, k.assistAhead, (this.contact?.knobs ?? CONTACT_KNOBS).snap, as.n3);
    const need = assistNeed(this.stall.ema, as.vT, this.phase, gap, steep, k);
    as.why = !(need > 0) ? null : this.phase >= 1 ? 'stall' : gap ? 'gap' : 'climb';
    return need;
  }

  _hauling(pull) {
    for (let a = 0; a < this.n; a++) if (this.role[a] === PLANTED && this.strokeMode[a] === pull) return true;
    return false;
  }

  /* The mantle covers what the arms don't: after assistWait of shortfall, a spell of squeezes along her travel, each sized as it
     begins; the spell ends once a squeeze plans nothing, at once when it mustn't run. Her heading and dome are the crawl's. */
  _assistTick(dt) {
    const as = this.assist, E = this.pulseEngine;
    if (!E || !(this.knobs.assist > 0)) return this._assistEnd('off');
    const need = this._assistNeed(), tipped = as.read && as.moved !== this.mantle.moved;
    this._massVel(dt);
    // A Tip is no motion of hers: a spell under way ends with it.
    if (tipped) this._assistEnd('moved');
    if (!as.on) {
      as.wait = need > 0 ? as.wait + dt : 0;
      if (!(as.wait >= this.knobs.assistWait)) return;
      E.startAssist();
      as.on = true; as.wait = 0;
      const S = as.stats;
      S.spells++; S.firstT ??= this.time;
      as.sqE = 0; as.armE = 0; as.paid = 0;
    }
    if (need === null) return this._assistEnd('gate');
    const k = this.knobs, m = this.mantle, S = as.stats, dir = as.dir, v = as.v;
    E.need = need; E.capV = as.vT;
    E.readPosture(dir, v, Math.hypot(v[0], v[1], v[2]), m.mantleAxis(as.axis));
    const n0 = E.clock.squeezes, a = E.assist(dt, this.time, v, as.vT, dir);
    S.ticks++; if (as.why) S.why[as.why] += dt;
    if (E.clock.squeezes !== n0 && E.clock.dv > 0) { S.squeezes++; S.dv += E.clock.dv; S.firstSqT ??= this.time; }
    if (a > 0) {
      const n = m.shell.count, A = as.acc ??= new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { A[i * 3] = dir[0] * a; A[i * 3 + 1] = dir[1] * a; A[i * 3 + 2] = dir[2] * a; }
      m.addAccel(A, { neutral: false });
      S.pushT += dt;
    }
    // Breath pays for the mantle's share of the meters she makes along her travel, at the swim's price; the planted strokes pay the rest.
    const on = as.on8, f = 1 - Math.exp(-dt);
    for (let i = 0; i < this.n; i++) on[i] = this.role[i] === PLANTED ? 1 : 0;
    as.sqE += (a - as.sqE) * f; as.armE += ((m.armForces ? strokeWork(m.armForces, on, dir, m.knobs.mass) : 0) - as.armE) * f;
    as.paid = as.sqE > 0 ? mantlePaid(as.sqE, as.armE) : 0;
    E.debt.add(Math.max(0, v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2]) * dt * as.paid, k.swimDebt);
    if (!(need > 0) && !(E.clock.dv > 0)) this._assistEnd('done');
  }

  /* Her mass centroid's velocity into assist.v, as the jet reads hers: her crown swings with every stroke. A tick she didn't live
     through (a hold, a rigid spell) or a Tip starts it over. */
  _massVel(dt) {
    const as = this.assist, m = this.mantle, P = m.positions, w = m.vertexMass, o = m.origin, c = as.c;
    let M = 0, x = 0, y = 0, z = 0;
    for (let i = 0, n = m.shell.count; i < n; i++) { M += w[i]; x += w[i] * P[i * 3]; y += w[i] * P[i * 3 + 1]; z += w[i] * P[i * 3 + 2]; }
    x = x / M + o[0]; y = y / M + o[1]; z = z / M + o[2];
    const fresh = as.read && as.moved === m.moved && Math.abs(this.time - dt - as.tick) < 1e-6;
    as.v[0] = fresh ? (x - c[0]) / dt : 0; as.v[1] = fresh ? (y - c[1]) / dt : 0; as.v[2] = fresh ? (z - c[2]) / dt : 0;
    c[0] = x; c[1] = y; c[2] = z;
    as.read = true; as.moved = m.moved; as.tick = this.time;
  }

  _assistEnd(why) {
    const as = this.assist;
    if (!as?.on) { if (as) as.wait = 0; return; }
    as.on = false; as.wait = 0; as.why = null;
    as.stats.ends[why] = (as.stats.ends[why] ?? 0) + 1;
    this.pulseEngine?.endAssist();
  }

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

  /* The righting takes her on a tick the gait pinned every base for the perch hold: kept holds get their springs back, the rest go free. */
  unpinPerch() {
    // The gait's test for the hold, so with ?stance=0 nothing was pinned and nothing changes.
    if (!(this.perching && this.perchHold && this.knobs.stanceFrame && this.mantle.armFrame)) return;
    const m = this.mantle, k = this.knobs;
    this.perchHold = false;
    for (let a = 0; a < this.n; a++) {
      const role = this.role[a];
      m.armFrame[a] = 0;
      if (role === STATION || role === PLANTED) {
        let cap = role === STATION ? k.stationN : capFor(this.desire?.urgency ?? 0, this.holdF[a], k);
        for (const mo of this._modeList) cap = mo.cap?.(this, a, cap) ?? cap;
        this._spring(a, 0, cap);
      } else { m.armMode[a] = 0; m.armCap[a] = Infinity; }
    }
  }

  /* Hold arm a on one of its anchors ({ seg, p, n, force, taste }) as a station; false if the arm can't be had. */
  plantStation(a, anchor) {
    if (!anchor || this.role[a] !== IDLE || !this._plant(a, anchor)) return false;
    this.ell[a] = this.chord[a];
    this._set(a, STATION);
    this.state.stations++;
    return true;
  }

  /* Plant every arm already sealed on the furniture as a station, up to max; for a turn on the spot. */
  anchorDown(max = this.knobs.stations) {
    let n = 0;
    for (let a = 0; a < this.n && this.state.stations + n < max; a++) {
      if (this.role[a] !== IDLE || !(this.arms.anchorCount?.[a] > 0) || this.arms.arms[a].goal) continue;
      const list = this.arms.anchorList[a];
      let o = null;
      for (let i = 0; i < this.arms.anchorCount[a]; i++) if (list[i].n[1] > this.knobs.floorCos) { o = list[i]; break; }
      if (o && this._plant(a, o)) { this.ell[a] = this.chord[a]; this._set(a, STATION); n++; }
    }
    this.state.stations += n;
    return n;
  }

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
