import { JET_KNOBS, PULSE_KNOBS, jetSpeed, swimSpeed, jetThrust, swimThrust, courseNormal, steerAlpha, yawPitchAlpha, steerAccel, domeCancel, adrift, stopDistance, rayHit, smoothstep, clamp } from './loco-jet-core.js';
import '../../diag/scenarios.js';
import { installHop } from './loco-hop.js';
import { installSwim } from './loco-swim.js';
import { installContact } from './loco-contact.js';
import { installReach } from './loco-reach.js';
import { installGo } from './loco-go.js';
import { PulseEngine } from './pulse-engine.js';
import { ASSIST_KNOBS } from './contact-core.js';
import { SWIM_ARM_KNOBS, Wake } from '../arms/arm-plant-core.js';
import { GRAVITY } from '../../config.js';
import { seedFromUrl } from '../../../../pond/js/rng.js';
import { JET_GOALS, lend, take, _crew, liftCrew, _claimArms, _owns, _shed, _meant, _letGo, _wakes, _armMode, _wakeTick, _tuneArms, _armSwing, _pumpDrop, _arm, _carry } from './loco-jet-arms.js';
import { installJetDiag, makeJetScenario } from '../../diag/jet-diag.js';

export { jetPress } from '../../diag/jet-diag.js';

/* Her jets: mantle-first at 45 cm/s to 1 m/s with her arms trailing, and the slower head-first swim. Thrust is one uniform acceleration on every
   skin vertex (no torque, no tearing), steered by a force-free turn of her mantle onto the course; she holds the locomotion controller off while it
   runs, then sinks on spread arms and owes an oxygen debt. Ticks as a listener after the gait and before the mantle steps. */

const FLOOR_COS = 0.7, UP = [0, 1, 0];
const TAIL_PLAN = (ck) => { ck.dvY = 0; ck.depth = 0; return 0; };

export class Jet {
  constructor(loco, { parts = null } = {}) {
    this.loco = loco;
    this.mantle = loco.mantle;
    this.arms = loco.arms;
    for (const key in JET_KNOBS) loco.knobs[key] ??= JET_KNOBS[key];
    for (const key in PULSE_KNOBS) loco.knobs[key] ??= PULSE_KNOBS[key];
    for (const key in SWIM_ARM_KNOBS) loco.knobs[key] ??= SWIM_ARM_KNOBS[key];
    for (const key in ASSIST_KNOBS) loco.knobs[key] ??= ASSIST_KNOBS[key];
    this.k = loco.knobs;
    // The wake her swimming arms follow, and the state their goals read, refreshed each tick of a jet or swim.
    this.wake = new Wake();
    this._src = { wake: this.wake, c: [0, 0, 0], v: [0, 0, -1], up: [0, 1, 0], fwd: [1, 0, 0], room: 1, flare: 0, S: 0, cut: 0, k: this.k };
    this._wakeT = 0; this._wakeOn = false;
    // Squeezes and coasts on one clock with the mantle's visible stroke; hops keep their single push.
    this.engine = new PulseEngine(this.mantle, this.k, { parts });
    this.pulsing = false;
    this.pulseAsk = false;     // the Pulse switch as this jet launched; a flip mid-jet waits for the next launch
    this.phase = 'off';        // 'thrust', 'glide', or 'off'
    this.kind = 'jet';         // or 'swim', head-first
    this.reason = '';
    this.dir = [0, 0, -1];     // the course, unit, or read from `to` each tick
    this.to = null;
    this.vWant = 0;
    this.stopAtWalls = true;
    this.meters = Infinity;    // the thrust's length, when one is asked for
    this.guide = null;         // a hop's flight plan (loco-hop.js), or null for a plain jet
    this.heartStopped = false;
    this.t = 0;
    this.owned = new Uint8Array(loco.n);
    this.coasting = false;
    this.lastClick = null;
    this.adriftClock = { t: 0 };
    const n = this.mantle.shell.count;
    this._thrust = new Float32Array(n * 3);
    this._turn = new Float32Array(n * 3);
    this.c = [0, 0, 0]; this._cPrev = [0, 0, 0]; this.v = [0, 0, 0]; this.speed = 0;
    this.axis = [0, 1, 0]; this._axisPrev = [0, 1, 0]; this.w = [0, 0, 0]; this.apex = [0, 0, 0];
    this._alpha = [0, 0, 0]; this._d = [0, 0, 0]; this._n = [0, 0, 0]; this._p = [0, 0, 0];
    this._read = false;
    this.last = null;          // how the last jet went, for scenarios and the panel
    this.listeners = new Set();
    this._listen = (dt) => this._tick(dt);
    this._listen.reset = () => this.reset();
    loco.listeners.add(this._listen);
  }

  /* A scenario's setup or teardown: any jet in flight ends where she is. The oxygen debt stays owed. */
  reset() {
    if (this._tunes) for (const t of this._tunes) t?.reset();
    if (this.phase === 'thrust') this._endThrust('reset');
    if (this.phase !== 'off') this._land(false);
    this.adriftClock.t = 0;
  }

  get busy() { return this.phase !== 'off'; }

  get debt() { return this.engine.debt; }
  get clock() { return this.engine.clock; }
  get paid() { return this.engine.paid; }
  get siphonDir() { return this.engine.siphonDir; }
  get parts() { return this.engine.parts; }
  set parts(p) { this.engine.parts = p; }
  // loco-squeeze.js hands its breath hold back to a thrusting jet's.
  get _hold() { return this.phase === 'thrust' ? this.engine.hold : null; }

  lend(a) { return lend.call(this, a); }

  take(a) { return take.call(this, a); }

  _crew() { return _crew.call(this); }

  liftCrew(lift) { return liftCrew.call(this, lift); }

  /* The course she flies this tick: the thrust's steering course, the glide's travel, or null once the glide is under 2 cm/s. */
  get course() {
    if (this.phase === 'thrust') return this._d;
    if (this.phase !== 'glide' || !(this.speed > 0.02)) return null;
    const o = this._cv ??= [0, 0, 0];
    o[0] = this.v[0] / this.speed; o[1] = this.v[1] / this.speed; o[2] = this.v[2] / this.speed;
    return o;
  }

  /* A jet (or with kind 'swim', the head-first swim) along dir, or toward point `to`. speed overrides urgency's. Thrust
     ends short of a surface ahead so she coasts up to it (stopAtWalls true), on reaching it ('touch'), or never (false);
     with `meters`, also once she has thrust that far. A hop's `guide` (loco-hop.js) steers the course, her pose, and the trailing
     arms, ends the thrust, aims the parachute, and says when she has landed. Returns true, or why not. */
  start({ dir = null, to = null, speed = null, urgency = 1, reason = 'command', kind = 'jet', stopAtWalls = true, meters = Infinity, guide = null } = {}) {
    const L = this.loco, k = this.k, m = this.mantle;
    // Her glide's hold and a den's settle both give way to a fresh jet, once her heart allows; any other hold is a probe's.
    if (this.phase === 'thrust') return 'already moving';
    if (L.hold && this.phase !== 'glide' && !L.holdBy) return 'held by a probe';
    if (this.arms.lead) return 'the scripted squeeze has the arms';
    if (!k.enabled || L.pose.rigid || m.drive !== 'force') return 'no soft drive';
    if (kind === 'jet' && !this.debt.ready) return this.debt.debt > k.jetReady ? 'oxygen debt' : 'resting';
    this._body(0);
    const c = this.c, d = this._d;
    if (guide) guide.course(c, d);
    else if (to && [0, 1, 2].every((i) => Number.isFinite(+to[i]))) { d[0] = to[0] - c[0]; d[1] = to[1] - c[1]; d[2] = to[2] - c[2]; }
    else if (dir && [0, 1, 2].every((i) => Number.isFinite(+dir[i]))) { d[0] = +dir[0]; d[1] = +dir[1]; d[2] = +dir[2]; }
    else return 'no course';
    const l = Math.hypot(d[0], d[1], d[2]);
    if (!(l > 1e-6)) return 'no course';
    for (let i = 0; i < 3; i++) this.dir[i] = d[i] / l;
    this.to = to && !guide ? [+to[0], +to[1], +to[2]] : null;
    this.guide = guide;
    this.kind = kind === 'swim' ? 'swim' : 'jet';
    const u = clamp(Number.isFinite(urgency) ? urgency : 1, 0, 1);
    this.vWant = Number.isFinite(speed) && speed > 0 ? Math.min(speed, k.vJetMax) : this.kind === 'jet' ? jetSpeed(u, k) : swimSpeed(u, k);
    if (this.kind === 'jet') this.debt.start();
    this.reason = reason;
    this.stopAtWalls = stopAtWalls === 'touch' ? 'touch' : stopAtWalls !== false;
    this.meters = Number.isFinite(meters) && meters > 0 ? meters : Infinity;
    // The crawl stands down: strokes and stations let go, the stance lets go, every patch is left free.
    L.holdBy?.release('jet');
    L.standDown(0);
    L.hold = true;
    if (this._tunes) for (const t of this._tunes) t?.reset();
    if (this._wakes()) { this._wakeOn = false; this._wakeTick(0); }
    this._claimArms();
    this._tailEnd();
    this.engine.holdBreath();
    this.engine.kind = this.kind;
    this.pulseAsk = !!k.pulse;
    this.pulsing = this.pulseAsk && (!guide || !!guide.vector);
    // A jet squeezes the whole mantle, not the resting breath's front half; _endThrust puts it back.
    if (this.pulsing) this.engine.begin(this.kind);
    this.phase = 'thrust';
    this.t = 0;
    this.last = { kind: this.kind, reason, v: +this.vWant.toFixed(3), from: c.map((x) => +x.toFixed(3)), peak: 0, meters: 0, thrustT: 0, ended: null, glideT: 0, landed: false };
    this._emit('start');
    return true;
  }

  /* Away from a point: a startle this urgent jets, a gentler one crawls off. */
  startle(point, strength = 1) {
    const L = this.loco, c = L.mantle.ring().c, s = clamp(Number.isFinite(strength) ? strength : 1, 0, 1);
    let fx = c[0] - point[0], fz = c[2] - point[2];
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-6) { fx /= fl; fz /= fl; } else { fx = 0; fz = -1; }
    if (s >= this.k.jetUrgency) {
      const r = this.start({ dir: [fx, 0.3, fz], urgency: s, reason: 'startle' });
      if (r === true) return 'jet';
    }
    L.want([c[0] + fx * 0.4, 0, c[2] + fz * 0.4], { urgency: s, source: 'startle' });
    return 'crawl';
  }

  /* End the jet now; the glide and landing follow. */
  stop(why = 'stopped') { if (this.phase === 'thrust') this._endThrust(why); }

  _claimArms() { return _claimArms.call(this); }

  _owns(a) { return _owns.call(this, a); }

  _shed(a, launch) { return _shed.call(this, a, launch); }

  _meant(ep) { return _meant.call(this, ep); }

  _letGo(a) { return _letGo.call(this, a); }

  _wakes() { return _wakes.call(this); }

  _armMode() { return _armMode.call(this); }

  _wakeTick(dt) { return _wakeTick.call(this, dt); }

  _tuneArms(size, ph) { return _tuneArms.call(this, size, ph); }

  _armSwing(a, n) { return _armSwing.call(this, a, n); }

  _pumpDrop() { return _pumpDrop.call(this); }

  _arm(a, kind) { return _arm.call(this, a, kind); }

  _unitV() { const s = this.speed || 1; this._p[0] = this.v[0] / s; this._p[1] = this.v[1] / s; this._p[2] = this.v[2] / s; return this._p; }

  /* The way the thrust pushes her: head toward mantle for a jet, the reverse for the swim. */
  axisThrust(out = this._n) {
    const s = this.kind === 'swim' ? -1 : 1;
    out[0] = this.axis[0] * s; out[1] = this.axis[1] * s; out[2] = this.axis[2] * s;
    return out;
  }

  /* Her mass centroid and its velocity, the mantle axis and its swing rate, and the vertex leading along the thrust. */
  _body(dt) {
    const m = this.mantle, P = m.positions, o = m.origin, w = m.vertexMass, n = m.shell.count, c = this.c;
    let M = 0, x = 0, y = 0, z = 0;
    for (let i = 0; i < n; i++) { M += w[i]; x += w[i] * P[i * 3]; y += w[i] * P[i * 3 + 1]; z += w[i] * P[i * 3 + 2]; }
    c[0] = x / M + o[0]; c[1] = y / M + o[1]; c[2] = z / M + o[2];
    const a = m.mantleAxis(this.axis), ap = this._axisPrev;
    if (this._read && dt > 0) {
      for (let i = 0; i < 3; i++) this.v[i] = (c[i] - this._cPrev[i]) / dt;
      // The axis's swing: ω = a_prev × a / dt, smoothed over the breathing pulses' jitter.
      const f = 1 - Math.exp(-dt / 0.05);
      const wx = (ap[1] * a[2] - ap[2] * a[1]) / dt, wy = (ap[2] * a[0] - ap[0] * a[2]) / dt, wz = (ap[0] * a[1] - ap[1] * a[0]) / dt;
      this.w[0] += (wx - this.w[0]) * f; this.w[1] += (wy - this.w[1]) * f; this.w[2] += (wz - this.w[2]) * f;
    } else { this.v.fill(0); this.w.fill(0); }
    this.speed = Math.hypot(this.v[0], this.v[1], this.v[2]);
    for (let i = 0; i < 3; i++) { this._cPrev[i] = c[i]; ap[i] = a[i]; }
    this._read = true;
    const t = this.axisThrust();
    let best = -Infinity, bi = 0;
    for (let i = 0; i < n; i++) { const s = P[i * 3] * t[0] + P[i * 3 + 1] * t[1] + P[i * 3 + 2] * t[2]; if (s > best) { best = s; bi = i; } }
    this.apex[0] = P[bi * 3] + o[0]; this.apex[1] = P[bi * 3 + 1] + o[1]; this.apex[2] = P[bi * 3 + 2] + o[2];
  }

  _tick(dt) {
    if (!(dt > 0)) return;
    const L = this.loco;
    // A hold owes its breath outright: none comes back while she holds station.
    if (!(this.phase === 'thrust' && this.guide?.holding)) this.debt.tick(dt);
    if (L.desire?.source === 'click') this.lastClick = [...L.desire.point];
    if (this.phase === 'off') { this._read = false; return this._watchAdrift(dt); }
    this.t += dt;
    this._body(dt);
    if (this._wakes()) this._wakeTick(dt); else this._wakeOn = false;
    if (this.phase === 'thrust') this._thrustTick(dt);
    else this._glideTick(dt);
  }

  /* Adrift with somewhere to go: swim to a near target when calm, jet otherwise. */
  _watchAdrift(dt) {
    const L = this.loco, d = L.desire, A = this.arms, k = this.k;
    if (!d || L.hold || L.state.mode !== 'crawl') { this.adriftClock.t = 0; return; }
    let anchors = 0;
    for (let a = 0; a < L.n; a++) anchors += A.anchorCount?.[a] ?? 0;
    const sdf = A.sdf;
    if (!sdf) return;
    sdf.unfocus?.();
    const c = L.mantle.ring().c, dist = sdf.distance(c[0], c[1], c[2], this._n);
    if (!adrift(this.adriftClock, dist, anchors, dt, k)) return;
    this.adriftClock.t = 0;
    // A routed crawl's straight line meets rock: only its swim route may fly her, and with none she keeps crawling the route.
    const trip = L.tripMode, S = L.swimMode;
    if (trip?.on && trip.d === d && trip.plan && !trip.plan.done) {
      const tr = L.wander?.travel, o = S?.offer(d, tr?.active ? tr.energy.value : d.urgency);
      if (o?.plan) S.start(o.plan, { speed: o.speed, reason: 'adrift', d });
      return;
    }
    const far = Math.hypot(d.point[0] - c[0], d.point[1] - c[1], d.point[2] - c[2]);
    // In a calm spell she swims however far it is: calm, she never leaps to get somewhere.
    const kind = (far <= k.swimDist && d.urgency < k.jetUrgency) || L.wander?.travel?.calm ? 'swim' : 'jet';
    this.start({ to: d.point, urgency: d.urgency, reason: 'adrift', kind });
  }

  _thrustTick(dt) {
    const k = this.k, m = this.mantle, L = this.last, M = m.knobs.mass, drag = m.knobs.damping, n = m.shell.count;
    const d = this._d;
    if (this.guide) {
      const l = this.guide.course(this.c, d, this.v), why = this.guide.cut(this.c, this.v);
      // Cut before this tick's thrust: the tail lifts this tick too, so the squeeze's push has no gap.
      if (why) { this._endThrust(why); if (this._tail) this._tailTick(dt); return; }
      if (!(Math.hypot(d[0], d[1], d[2]) > 0.5) || !Number.isFinite(l)) return this._endThrust('no course');
    } else if (this.to) {
      d[0] = this.to[0] - this.c[0]; d[1] = this.to[1] - this.c[1]; d[2] = this.to[2] - this.c[2];
      const l = Math.hypot(d[0], d[1], d[2]);
      if (l <= this.loco.knobs.arriveR) return this._endThrust('arrived');
      for (let i = 0; i < 3; i++) d[i] /= l;
    } else for (let i = 0; i < 3; i++) d[i] = this.dir[i];
    const t = this.axisThrust();
    // A hop holds her body pitched under its climb (s) so she leads mantle-first, the funnel aimed down the course (u).
    const s = this.guide?.pose ? this.guide.pose(d, this._s ??= [0, 0, 0]) : d, u = s === d ? t : d;
    const along = this.v[0] * u[0] + this.v[1] * u[1] + this.v[2] * u[2];
    // Thrust waits until the funnel's push points near enough the course, so she turns before she goes.
    const ramp = this.guide?.ramp > 0 ? smoothstep(0, this.guide.ramp, this.t) : 1;
    const gate = smoothstep(this.guide?.align0 ?? k.jetAlign0, this.guide?.align1 ?? k.jetAlign1, t[0] * s[0] + t[1] * s[1] + t[2] * s[2]) * ramp;
    const T = this._thrust, P = this.pulsing, E = this.engine;
    if (P) E.readPosture(u, this.v, this.speed, this.axis);
    if (this.guide?.vector) {
      // A swim holds her weight up through every turn, not only once she points along the course; pulsing, only the
      // squeezes push her along it, while the side damping and the track spring stay on.
      const sw = this.guide.knobs, sk = this._swk ??= {}, vw = this.vWant * (this.guide.slow?.(this.c) ?? 1);
      sk.kv = P ? 0 : k.jetKv; sk.side = sw.sideKv; sk.aMax = sw.accelMax;
      // Full lift here; the crew takes its holds' share (liftCrew) once it has checked this tick's strokes.
      const C = this._crew(), sink = -GRAVITY * m.knobs.gravityFactor, pull = this.guide.pull?.(this._pull ??= [0, 0, 0], this.c, this.v, d, dt) ?? null;
      E.armPlan = C ? C.armPlan : 0;
      // Pulsing, the squeezes and strokes alone carry her weight and her height off the route.
      const lifts = P && !!k.pulseLift;
      const a3 = swimThrust(d, this.v, P ? 0 : vw, P ? 0 : drag, lifts ? 0 : sink, sk, gate, ramp, this._a3 ??= [0, 0, 0], pull, lifts);
      E.lift = lifts ? this._liftIn(d, sink * ramp * (C ? C.lift : 1)) : null;
      if (this.loco.reachMode) {
        const s = this._lift ??= { a3: [0, 0, 0] };
        s.at = this.loco.time; s.vw = P ? 0 : vw; s.drag = P ? 0 : drag; s.sink = lifts ? 0 : sink; s.gate = gate; s.ramp = ramp; s.pull = pull; s.level = lifts;
        s.a3[0] = a3[0]; s.a3[1] = a3[1]; s.a3[2] = a3[2];
      }
      if (P) {
        const a = this._squeeze(dt, vw, d, gate);
        if (lifts) {
          // Her weight's shares push along the course and normal each squeeze or stroke was planned on, so a turn mid-squeeze keeps them.
          const ck = this.clock, g = E.gA, f = a - g, y = E.liftA, w = E.webA, G = ck.dG, Y = ck.nY, W = ck.nW;
          for (let i = 0; i < 3; i++) a3[i] += d[i] * f + G[i] * g + Y[i] * y + W[i] * w;
        } else { a3[0] += d[0] * a; a3[1] += d[1] * a; a3[2] += d[2] * a; }
        E.brakeAt = E.squeezeTop(vw);
      }
      for (let i = 0; i < n; i++) { T[i * 3] = a3[0]; T[i * 3 + 1] = a3[1]; T[i * 3 + 2] = a3[2]; }
    } else {
      E.brakeAt = Infinity; E.lift = null;
      const a = P ? this._squeeze(dt, this.vWant, u, gate) : (jetThrust(M, drag, this.vWant, along, k) * gate) / M;
      for (let i = 0; i < n; i++) { T[i * 3] = u[0] * a; T[i * 3 + 1] = u[1] * a; T[i * 3 + 2] = u[2] * a; }
    }
    // A hold bearing her keeps Jolt's linear damping on; mirrors coastDrag in loco-push-core.js. Lifting on the way, her speed
    // across the course is the pulses' bob, which the flare leaves alone; holding station, any drift is hers to brake.
    if (P && !this.guide?.supported) E.waterDrag(T, dt, this.v, this.speed, E.lift && !this.guide.holding ? Math.max(0, along) : this.speed);
    m.addAccel(T, { neutral: false });
    const R = this._turn;
    const al = (this.guide?.yawFirst ? yawPitchAlpha : steerAlpha)(t, s, this.w, k, this._alpha);
    // A swim also turns her belly-down about the course, or a turn at launch can roll her over the top.
    if (this.guide?.upright > 0) {
      const ar = steerAlpha(m.up(this._up ??= [0, 0, 0]), UP, this.w, k, this._alphaUp ??= [0, 0, 0]);
      for (let i = 0; i < 3; i++) al[i] += ar[i] * this.guide.upright;
    }
    steerAccel(m.positions, m.vertexMass, n, al, R);
    domeCancel(m.dome, m.knobs.righting, this.guide?.dome ?? k.jetDome, R);
    m.addAccel(R, { neutral: 'force' });
    E.show(P, gate, this.t, this.kind);
    this.heartStopped = this.kind === 'jet';
    E.aim(E.lift ? E.pushDir(u) : u);
    const step = this.speed * dt;
    L.meters += step; L.thrustT += dt; L.peak = Math.max(L.peak, this.speed);
    // Breath pays for the squeezes alone: what the crew's strokes carry costs none, and a hold owes by the second.
    const spent = this.guide?.holding ? this.debt.spent : this.debt.add(this._crew() ? step * this.paid : step, this.kind === 'jet' ? 1 : k.swimDebt);
    // The arms it owns trail under its control and ride her like a stroke's (Arms.carried), so the thrust is sized for her alone.
    for (let a = 0; a < this.owned.length; a++) { this._shed(a, false); if (this._owns(a)) { this._arm(a, this._armMode()); this._carry(a); } }
    this._emit('thrust', dt);
    if (spent) return this._endThrust('spent');
    // A hop missing its aim by more than arriveR would otherwise thrust on across the tank.
    if (L.meters >= this.meters) return this._endThrust('planned');
    if (this.t >= (this.guide?.maxT ?? k.jetMaxT)) return this._endThrust('time');
    if (this.stopAtWalls && this.arms.sdf) {
      this.arms.sdf.unfocus?.();
      // Along the course, not her velocity: the launch's first ticks can point her motion into the floor she leaves.
      const stop = this.stopAtWalls === 'touch' ? k.jetTouch : stopDistance(this.speed, drag, k);
      if (rayHit(this.arms.sdf.distance, this.apex, d, stop + 0.05) <= stop) return this._endThrust('wall');
    }
  }

  _carry(a) { return _carry.call(this, a); }

  _squeeze(dt, vWant, dir, gate) { return this.engine.squeeze(dt, this.t, this.v, vWant, dir, gate, this._crew()); }

  /* For course d and her weight per kg g (m/s²): that weight along d and across it on courseNormal, and her speed and the guide's
     wanted speed (liftAim, m/s up) across it. */
  _liftIn(d, g) {
    const v = this.v, L = this._liftArgs ??= { g: 0, gAlong: 0, vy: 0, vyT: 0, web: 0, n: [0, 0, 0] }, n = courseNormal(d, L.n), cap = this.k.liftHoldV;
    L.gAlong = g * d[1]; L.g = g * n[1];
    L.vy = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    L.vyT = clamp((this.guide?.liftAim?.(this.c) ?? 0) * n[1], -cap, cap);
    L.web = this._wakes() ? this._web ?? 0 : 0;
    return L;
  }

  /* The squeeze and the arms' stroke in flight at the cut, run out on their half sines into the glide: the travel share along the
     course as it ended, her weight's shares on the course and normals they were planned on. */
  _tailTick(dt) {
    const E = this.engine, ck = this.clock, D = this._tail.d, T = this._thrust, c = this.mantle.shell.count, cap = this.k.pulseAccelMax, gs = E._gShare;
    const s = Math.min(cap, ck.tick(dt, TAIL_PLAN) / dt), f = s * (1 - gs) * this._tail.gate, g = s * gs;
    const y = E.liftA = Math.min(cap, ck.outY / dt), w = E.webA = Math.min(cap, ck.outW / dt), G = ck.dG, Y = ck.nY, W = ck.nW;
    const x = D[0] * f + G[0] * g + Y[0] * y, yy = D[1] * f + G[1] * g + Y[1] * y, z = D[2] * f + G[2] * g + Y[2] * y;
    for (let i = 0; i < c; i++) { T[i * 3] = x + W[0] * w; T[i * 3 + 1] = yy + W[1] * w; T[i * 3 + 2] = z + W[2] * w; }
    this.mantle.addAccel(T, { neutral: false });
    E.show(true, 1, this.t, this.kind);
    // The funnel aims against the squeeze's push alone; the web's is the arms'.
    const l = Math.hypot(x, yy, z), u = this._tu ??= [0, 0, 0];
    if (l > 1e-9) { u[0] = x / l; u[1] = yy / l; u[2] = z / l; E.aim(u); }
    if (!this._tailLive()) this._tailEnd();
  }

  _tailLive() { const ck = this.clock; return (ck.squeezing && ck.dv + ck.dvY > 0) || ck.stroking; }

  _tailStroke() { return !!this._tail && this.clock.stroking; }

  _tailEnd() {
    if (!this._tail) return;
    const E = this.engine;
    this._tail = null; E.liftA = 0; E.webA = 0;
    this._src.flare = 0; this._pumpDrop(); this._web = 0;
    E.endBreath(); E.aim(null); E.releaseBreath();
  }

  _endThrust(why) {
    const E = this.engine, ck = this.clock;
    // A lifting swim's squeeze and stroke finish into the glide, so no push of hers stops mid-stroke; her arms open into the
    // parachute once their close is done.
    const d = this._d;
    this._tail = E.lift && this._tailLive() ? { d: [d[0], d[1], d[2]], gate: E._gate } : null;
    // The pump stops with the thrust unless the tail carries a stroke, before any arm reads the source again.
    if (!this._tailStroke()) { this._src.flare = 0; this._pumpDrop(); this._web = 0; }
    E.lift = null; E.liftA = 0; E.webA = 0;
    if (!this._tail) E.endBreath();
    if (this.pulsing) this.last.squeezes = this.clock.squeezes;
    this.last.ended = why;
    this.last.peak = +this.last.peak.toFixed(3); this.last.meters = +this.last.meters.toFixed(3); this.last.thrustT = +this.last.thrustT.toFixed(3);
    this.debt.end();
    this.heartStopped = false;
    if (!this._tail) { E.aim(null); E.releaseBreath(); }
    this.phase = 'glide';
    this.t = 0;
    this.coasting = this.kind === 'jet';
    this._emit('end');
  }

  /* Sinking after a jet on spread arms: landed once an arm holds the floor, or the crown rests near it, or at landMax. */
  _glideTick(dt) {
    const k = this.k, A = this.arms, L = this.loco;
    this.last.glideT += dt;
    if (this._tail) this._tailTick(dt);
    // Coasting fast or finishing a tail stroke, the arms keep trailing; then they open into the parachute.
    if (this.coasting && this.speed < (this.guide ? this.guide.paraSpeed : k.spreadSpeed)) this.coasting = false;
    for (let a = 0; a < this.owned.length; a++) {
      if (this.coasting) this._shed(a, false);
      if (this._owns(a)) { this._arm(a, this.kind === 'swim' && !this.guide ? 'tuck' : this.coasting || this._tailStroke() ? this._armMode() : 'spread'); this._carry(a); }
    }
    if (this.coasting) this._emit('coast', dt);
    // A hop's parachute turns her belly-down with the thrust's own steering, so a launch pitched mantle-first lands upright.
    if (this.guide?.right > 0) {
      const m = this.mantle, n = m.shell.count, R = this._turn, al = steerAlpha(m.up(this._up ??= [0, 0, 0]), UP, this.w, k, this._alpha);
      for (let i = 0; i < 3; i++) al[i] *= this.guide.right;
      steerAccel(m.positions, m.vertexMass, n, al, R);
      m.addAccel(R, { neutral: 'force' });
    }
    // A routed swim's touchdown aim: a uniform push, as the thrust's, from the funnel and the parachute's drag.
    const da = this.guide?.drift?.(this.c, this.v, this._da ??= [0, 0, 0]);
    if (da) {
      const T = this._thrust, n = this.mantle.shell.count;
      for (let i = 0; i < n; i++) { T[i * 3] = da[0]; T[i * 3 + 1] = da[1]; T[i * 3 + 2] = da[2]; }
      this.mantle.addAccel(T, { neutral: false });
    }
    let floorHold = false;
    for (let a = 0; a < L.n && !floorHold; a++) {
      const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
      for (let i = 0; i < cnt; i++) if (list[i].n[1] > FLOOR_COS) { floorHold = true; break; }
    }
    let near = false;
    if (A.sdf) {
      A.sdf.unfocus?.();
      const c = L.mantle.ring().c, nrm = this._n, dist = A.sdf.distance(c[0], c[1], c[2], nrm);
      near = dist <= k.landGap && nrm[1] > FLOOR_COS;
    }
    // A hop sinks all the way onto its spread arms: one tip sealed while she still hangs high leaves her standing on them.
    const down = this.guide?.touchdown ? this.guide.touchdown(near) : this.guide?.landNear ? near : floorHold || near;
    // A guide that names the landing (a swim onto a top) scores it by its touchdown, not by any floor hold.
    if ((down && this.speed < k.landSpeed) || this.t >= (this.guide?.landMax ?? k.landMax)) this._land(this.guide?.landed ? this.guide.landed(down, floorHold || near) : floorHold || near);
  }

  _land(onFloor) {
    this._tailEnd();
    const A = this.arms, L = this.loco;
    for (let a = 0; a < this.owned.length; a++) {
      if (!this.owned[a]) continue;
      const g = A.arms[a].goal;
      // A hop's arms forget the parachute's reach: idling around where it left them props her up on them like stilts.
      if (g && JET_GOALS.has(g.kind)) A.arms[a].idle(!this.guide);
      A.unclaim?.(a, 'mode');
      if (A.carried) A.carried[a] = 0;
    }
    this.owned.fill(0);
    this.phase = 'off';
    this.pulsing = false;
    L.hold = false;
    const plants = L.canPlant && (!this.guide || this.guide.plant), feet = L.reachMode?.land(!!onFloor && plants) ?? 0;
    // Arms sealed on the floor as she settles become stations, so she lands planted; a hop's guide may decline.
    const stations = feet + (plants ? L.anchorDown() : 0);
    Object.assign(this.last, { landed: !!onFloor, glideT: +this.last.glideT.toFixed(3), stations });
    this._emit('land');
    this.guide = null;
  }

  _emit(what, dt = 0) { for (const f of this.listeners) f(what, this, dt); }

  describe() {
    if (this.phase === 'off') return this.debt.debt > 0.01 ? `debt ${this.debt.debt.toFixed(2)}${this.debt.ready ? '' : ', resting'}` : '';
    return `${this.kind} ${this.phase} (${this.reason})  ${(this.speed * 100).toFixed(0)} cm/s  debt ${this.debt.debt.toFixed(2)}${this.heartStopped ? '  heart stopped' : ''}`;
  }

  destroy() {
    if (this.phase !== 'off') { if (this.phase === 'thrust') this._endThrust('destroyed'); this._land(false); }
    this.loco.listeners.delete(this._listen);
  }
}

/* The bearing with the longest clear run from c, rising `rise` per unit across the floor: room to reach speed and stop. */
export function longestCourse(sdf, c, rise = 0.3, bearings = 24) {
  let best = null, bestL = -1;
  const nrm = [0, 0, 0];
  sdf.unfocus?.();
  for (let i = 0; i < bearings; i++) {
    const th = (i / bearings) * 2 * Math.PI, d = [Math.cos(th), rise, Math.sin(th)], l = Math.hypot(...d);
    for (let a = 0; a < 3; a++) d[a] /= l;
    const run = rayHit(sdf.distance, [c[0], c[1] + 0.04, c[2]], d, 2, 0.05, nrm);
    const len = Number.isFinite(run) ? run : 2;
    if (len > bestL) { bestL = len; best = d; }
  }
  return { dir: best, run: bestL };
}

export const jetScenario = makeJetScenario(longestCourse);

/* Install on a Locomotion: loco.jet(opts), loco.startle(point, strength), loco.heartStopped, the hops, and the scenarios. */
export function installJet(loco, opts = {}) {
  const jet = new Jet(loco, opts);
  loco.jetMode = jet;
  // The crawl's assist squeezes run on the jet's engine, between jets.
  loco.pulseEngine = jet.engine;
  // Registered for its Gait line while it holds her; it has none of a stroke mode's hooks, so it is never chosen.
  loco.registerMode('jet', jet);
  loco.jet = (o) => jet.start(o);
  loco.startle = (p, s) => jet.startle(p, s);
  Object.defineProperty(loco, 'heartStopped', { get: () => jet.heartStopped, configurable: true });
  installJetDiag(jet, jetScenario);
  installHop(loco, jet);
  installSwim(loco, jet, { seed: opts.seed ?? seedFromUrl() });
  installContact(loco, jet);
  installReach(loco, jet);
  installGo(loco, jet);
  return jet;
}
