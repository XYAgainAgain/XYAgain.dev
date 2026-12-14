import { JET_KNOBS, PULSE_KNOBS, jetSpeed, swimSpeed, jetThrust, swimThrust, courseNormal, steerAlpha, yawPitchAlpha, steerAccel, domeCancel, adrift, stopDistance, rayHit, smoothstep, clamp, PumpTune, refillOpen } from './loco-jet-core.js';
import { register, until } from '../../diag/scenarios.js';
import { installHop } from './loco-hop.js';
import { installSwim } from './loco-swim.js';
import { installContact } from './loco-contact.js';
import { installReach } from './loco-reach.js';
import { installGo } from './loco-go.js';
import { PulseEngine } from './pulse-engine.js';
import { ASSIST_KNOBS } from './contact-core.js';
import { SWIM_ARM_KNOBS, Wake, pumpAxis, pumpPhase } from '../arms/arm-plant-core.js';
import { GRAVITY } from '../../config.js';
import { seedFromUrl } from '../../../../pond/js/rng.js';
import { section } from '../../diag/panel.js';

/* Her jets: mantle-first at 45 cm/s to 1 m/s with her arms trailing, and the slower head-first swim. Thrust is one uniform acceleration on every
   skin vertex (no torque, no tearing), steered by a force-free turn of her mantle onto the course; she holds the locomotion controller off while it
   runs, then sinks on spread arms and owes an oxygen debt. Ticks as a listener after the gait and before the mantle steps. */

const FLOOR_COS = 0.7, UP = [0, 1, 0], JET_GOALS = new Set(['trail', 'spread', 'tuck', 'stream', 'flat']);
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

  /* Arm a leaves the arms the jet owns for a stroke of the swim's crew; take(a) has it back. */
  lend(a) { if (!this.owned[a]) return false; this._letGo(a); return true; }

  take(a) {
    if (this.phase === 'off' || this.owned[a] || (this.arms.claim && !this.arms.claim(a, 'mode'))) return false;
    this.owned[a] = 1;
    this._arm(a, this.phase === 'thrust' || this.coasting ? this._armMode() : this.kind === 'swim' && !this.guide ? 'tuck' : 'spread');
    this._carry(a);
    return true;
  }

  // The swim's crew, while it may stroke.
  _crew() { const R = this.loco.reachMode; return R?.on ? R : null; }

  /* This tick's swim thrust again with share `lift` of the guide's lift, the difference added to her. */
  liftCrew(lift) {
    const s = this._lift, m = this.mantle, n = m.shell.count;
    if (!s || s.at !== this.loco.time || !(lift < 1)) return;
    const b = swimThrust(this._d, this.v, s.vw, s.drag, s.sink, this._swk, s.gate, s.ramp * lift, this._a3b ??= [0, 0, 0], s.pull, s.level);
    const x = b[0] - s.a3[0], y = b[1] - s.a3[1], z = b[2] - s.a3[2], T = this._liftT ??= new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { T[i * 3] = x; T[i * 3 + 1] = y; T[i * 3 + 2] = z; }
    m.addAccel(T, this._raw ??= { neutral: false });
  }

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

  _claimArms() {
    const A = this.arms;
    for (let a = 0; a < A.arms.length; a++) {
      const was = this.owned[a];
      this.owned[a] = 0;
      this._shed(a, true);
      // A gripping arm keeps its prize, as does one tasting a toy it meant; everything else trails (or tucks, for the swim).
      const ep = A.episodes?.[a];
      if (ep?.h || (this._meant(ep) && this._wakes()) || A.owner?.[a] === 'held' || (A.claim && !A.claim(a, 'mode'))) {
        // A burst from the last one's glide: an arm it had and can't take again sheds the jet's goal here, not at landing.
        if (was && this.k.swimArms) this._letGo(a);
        continue;
      }
      this.owned[a] = 1;
      this._arm(a, this._armMode());
    }
  }

  /* Whether the jet has arm a this tick. A grip taken after the launch hands the arm to 'held' (Arms._grip); with the swim
     arms in use, the jet lets it go to the grip's program, and takes back an arm nothing holds. */
  _owns(a) {
    if (!this.owned[a]) return false;
    const A = this.arms, o = A.owner?.[a];
    if (!this._wakes() || !o || o === 'mode' || (o === 'idle' && A.claim?.(a, 'mode'))) return true;
    this._letGo(a);
    return false;
  }

  /* With the swim arms in use, a toy caught by a touch goes at the launch (one reached for or carried stays), and an arm
     the jet has keeps none: a toy towed at arm's length tugs her body every squeeze. */
  _shed(a, launch) {
    const A = this.arms, ep = A.episodes?.[a];
    if (!ep || !this._wakes() || typeof A.dropToy !== 'function') return;
    if (launch ? !this._meant(ep) : this.owned[a]) A.dropToy(a, 'swim');
  }

  _meant(ep) { return !!ep && !!(ep.meant || ep.commanded || ep.stowed); }

  _letGo(a) {
    const A = this.arms, g = A.arms[a].goal;
    if (g && JET_GOALS.has(g.kind)) A.arms[a].idle(!this.guide);
    A.unclaim?.(a, 'mode');
    if (A.carried) A.carried[a] = 0;
    this.owned[a] = 0;
  }

  /* With swim arms on, a jet's arms stream and a swim's trail flat along her wake; off, they trail and tuck. A hop keeps
     the trail its guide aims. */
  _wakes() { return !!this.k.swimArms && !this.guide?.trail; }

  _armMode() { return this.kind === 'swim' ? (this._wakes() ? 'flat' : 'tuck') : this._wakes() ? 'stream' : 'trail'; }

  /* The state the arms' swim goals read: her course for her travel, since her centroid's velocity swings with every squeeze,
     shell wobble, and turn in a tight den; her up; the room a swim's guide knows; the arms' pump with the pulse; the wake. */
  _wakeTick(dt) {
    const s = this._src, k = this.k, c = this.c, d = this.guide?.wakeDir?.() ?? this._d, l = Math.hypot(d[0], d[1], d[2]);
    if (!this._wakeOn) { this.wake.clear(); s.S = 0; s.tuck = null; this._wakeOn = true; }
    // A jump no swim makes in a tick (a teleport, a reset that skipped her locomotion) would join both places in the wake.
    else if (Math.hypot(c[0] - s.c[0], c[1] - s.c[1], c[2] - s.c[2]) > k.wakeJump) { this.wake.clear(); s.S = 0; s.tuck = 0; s.cut++; }
    // Holding station, her wake's clock stops, so her arms keep lying along the cleared route instead of sagging onto her bob.
    const held = d !== this._d;
    if (!held) this._wakeT += dt;
    s.S += this.speed * dt; s.spd = this.speed;
    if (l > 1e-9) { s.v[0] = d[0] / l; s.v[1] = d[1] / l; s.v[2] = d[2] / l; } else { s.v[0] = this.dir[0]; s.v[1] = this.dir[1]; s.v[2] = this.dir[2]; }
    s.c[0] = c[0]; s.c[1] = c[1]; s.c[2] = c[2];
    this.mantle.up(s.up);
    this.mantle.bodyFrame?.(this._bf ??= { f: s.fwd });
    s.room = this.guide?.room ? clamp(this.guide.room(c), 0, 1) : 1;
    if (!held) this.wake.push(c, this._wakeT);
    this.wake.update(c, this._wakeT, k.wakeLag, s.v);
    const sdf = this.arms.sdf;
    if (sdf) { sdf.unfocus?.(); this.wake.measure(c, this._roomFn ??= (x, y, z) => this.arms.sdf.distance(x, y, z, this._rn ??= [0, 0, 0])); }
    // Thrust, and a stroke the tail carries: the clock stops with them, and a coast would hold the last squeeze's bend.
    const pump = (this.phase === 'thrust' || this._tailStroke()) && this.pulsing && k.armPump ? clamp(k.pumpAmp, 0, 1) : 0, ph = this.clock.phase - k.pumpLag;
    const roomy = pump && k.pumpRoom > 0 ? clamp((this.wake.roomAt(0.3) - k.pumpRoom) / k.pumpRoom, 0, 1) : 1, size = pump * k.pumpAngle * s.room * roomy;
    s.flare = pump ? size * (refillOpen(ph, k.pumpClose) - 0.5) : 0;
    if (pump && (k.pumpTune || k.pumpStagger > 0)) this._tuneArms(size, ph);
    else this._pumpDrop();
    // Each arm counts as far as it strokes: its rod quiets on rock.
    let n = 0;
    if (pump) for (let a = 0; a < 8; a++) { const g = this.arms.arms[a]?.goal; if (this.owned[a] && g?.src === s && (g.kind === 'stream' || g.kind === 'flat')) n += this.arms.rods?.[a]?._pq ?? 1; }
    this._web = pump ? k.webShare * (n / 8) * s.room * roomy : 0;
  }

  /* Each owned arm's share of the pump: its learner's gain and lead on the shared stroke, and what that arm made of the last command. */
  _tuneArms(size, ph) {
    const A = this.arms, s = this._src, k = this.k, F = (s.flares ??= new Float64Array(8)), T = (this._tunes ??= []), n = this._pumpN ??= [0, 0, 0];
    for (let a = 0; a < 8; a++) {
      const arm = A.arms[a], g = arm?.goal, t = (T[a] ??= new PumpTune());
      if (!this.owned[a] || g?.src !== s || !(g.kind === 'stream' || g.kind === 'flat')) { t.reset(); F[a] = s.flare; continue; }
      if (!k.pumpTune) { t.drop(); F[a] = size * (refillOpen(ph - pumpPhase(a, k, this.clock.hz), k.pumpClose) - 0.5); continue; }
      F[a] = t.gain * size * (refillOpen(ph + t.lead - pumpPhase(a, k, this.clock.hz), k.pumpClose) - 0.5);
      const c = pumpAxis(arm, n);
      t.sample(this.clock.squeezes, ph, c, c ? this._armSwing(a, n) : NaN, k);
    }
    // One pulse of one arm is a noisy reading, so each arm's transfer leans on the pool of every arm's fit by pumpPool.
    const p = clamp(k.pumpPool ?? 0, 0, 1);
    if (!(p > 0) || !k.pumpTune) return;
    let re = 0, im = 0, den = 0;
    for (const t of T) if (t?.H) { re += t.H[0]; im += t.H[1]; den += t.H[2]; }
    if (!(den > 0)) return;
    for (const t of T) if (t?.H) t.apply((1 - p) * (t.H[0] / t.H[2]) + (p * re) / den, (1 - p) * (t.H[1] / t.H[2]) + (p * im) / den, k);
  }

  /* Arm a's rod against its intent chain at half its length, turned about n (rad): continuous across her travel, NaN past 2.5 rad. */
  _armSwing(a, n) {
    const arm = this.arms.arms[a], X = this.arms.bodies?.[a]?.X, I = arm?.X;
    if (!X || !I) return NaN;
    const i = 3 * Math.round((arm.n - 1) / 2), rx = X[i] - X[0], ry = X[i + 1] - X[1], rz = X[i + 2] - X[2], ix = I[i] - I[0], iy = I[i + 1] - I[1], iz = I[i + 2] - I[2];
    const sn = (iy * rz - iz * ry) * n[0] + (iz * rx - ix * rz) * n[1] + (ix * ry - iy * rx) * n[2], th = Math.atan2(sn, ix * rx + iy * ry + iz * rz);
    return Math.abs(th) <= 2.5 ? th : NaN;
  }

  _pumpDrop() {
    this._src.flares = null;
    if (this._tunes) for (const t of this._tunes) t?.drop();
  }

  /* Set or refresh arm a's goal through the arms' wrappers; without them the arm is left to its own program. */
  _arm(a, kind) {
    const A = this.arms, arm = A.arms[a], g = arm.goal;
    if (kind === 'trail') {
      // A hop's arms stream behind along its own bearing, lifted off the sand, not down the slope of a climbing launch.
      const hop = !!this.guide?.trail, v = hop ? this.guide.trail(this._tv ??= [0, 0, 0]) : this.speed > 0.1 ? this._unitV() : this.axisThrust();
      const spread = hop ? this.guide.spread : this.k.jetSpread;
      if (g?.kind === 'trail') { g.v[0] = v[0]; g.v[1] = v[1]; g.v[2] = v[2]; if (hop) g.spread = spread; return; }
      if (typeof A.trail === 'function') A.trail(a, v, spread, this.k.trailStiff, this.k.trailTip);
    } else if (kind === 'spread' && this.guide) {
      // A hop's parachute: each arm's own aim, refreshed every tick as she nears the target.
      const aim = this.guide.aim(a, A.arms[a], this._p);
      if (g?.kind === 'spread' && g.aim) { g.aim[0] = aim[0]; g.aim[1] = aim[1]; g.aim[2] = aim[2]; return; }
      if (typeof A.spread === 'function') A.spread(a, this.guide.down, aim);
    } else if (kind === 'spread') {
      if (g?.kind !== 'spread' && typeof A.spread === 'function') A.spread(a, this.k.spreadDown);
    } else if (kind === 'tuck') {
      if (g?.kind !== 'tuck' && typeof A.tuck === 'function') A.tuck(a);
    } else if (kind === 'stream' || kind === 'flat') {
      if ((g?.kind !== kind || g.src !== this._src) && typeof A[kind] === 'function') A[kind](a, this._src);
    }
  }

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

  // An arm that caught a toy on the way stays two-way: its grip's reaction is hers to feel.
  _carry(a) { if (this.arms.carried && !this.arms.episodes?.[a]?.h) this.arms.carried[a] = 1; }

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

const r3 = (v) => +(+v).toFixed(3);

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

/* The jet check: from the floor, a full-urgency jet. The mantle leads, six or more arm tips trail 0.2 m behind the
   crown at some point while she thrusts or coasts, it stops by its debt or short of a wall, a second jet soon after is refused, and she lands and plants within
   10 s. Variant 'wall' jets straight into the back glass at 1 m/s with no stop, for the stability bar alone. */
export async function jetScenario(ctx, { dir = null, urgency = 1, variant = null, settle = 1 } = {}) {
  const { loco, arms: A, mantle: m } = ctx, jet = loco.jetMode;
  if (!jet) return { passed: false, failed: 'no jet installed' };
  await until(loco, () => false, settle);
  const wall = variant === 'wall';
  let course = dir, run = null;
  if (wall) course = [0, 0, -1];
  else if (!course) ({ dir: course, run } = longestCourse(A.sdf, m.ring().c));
  const w = { ticks: 0, lead: 0, leadTicks: 0, trailAtPeak: 0, trailMax: 0, peak: 0, p: [0, 0, 0] };
  const watch = (what) => {
    if (what !== 'thrust' && what !== 'coast') return;
    const v = jet.v, sp = jet.speed, thrust = what === 'thrust';
    w.ticks++;
    if (thrust && sp > 0.05) {
      w.leadTicks++;
      const a = jet.axis;
      if ((a[0] * v[0] + a[1] * v[1] + a[2] * v[2]) / sp > 0.8) w.lead++;
    }
    // Arm tips behind the crown along the travel by 0.2 m or more.
    const c = m.ring().c;
    let behind = 0;
    const backs = [];
    if (sp > 0.05) for (let s = 0; s < A.arms.length; s++) {
      const arm = A.arms[s], X = A.bodies[s].X, i = (arm.n - 1) * 3, back = -((X[i] - c[0]) * v[0] + (X[i + 1] - c[1]) * v[1] + (X[i + 2] - c[2]) * v[2]) / sp;
      backs.push(`${arm.goal?.kind ?? '-'}:${r3(arm.w)}:${r3(back)}`);
      if (back >= 0.2) behind++;
    }
    w.trailMax = Math.max(w.trailMax, behind);
    if (thrust && sp >= w.peak) { w.peak = sp; w.trailAtPeak = behind; w.arms = backs; }
  };
  jet.listeners.add(watch);
  try {
    const started = jet.start({ dir: course, urgency, speed: wall ? 1 : null, reason: 'scenario', stopAtWalls: !wall });
    if (started !== true) return { passed: false, failed: `refused: ${started}` };
    await until(loco, () => jet.phase !== 'thrust', 20);
    const last = { ...jet.last };
    await until(loco, () => false, 1);
    const second = jet.start({ dir: course, urgency, reason: 'scenario' });
    if (second === true) jet.stop('second');
    let landT = 0;
    await until(loco, () => { landT += 1 / 60; return jet.phase === 'off'; }, 15);
    const planted = await until(loco, () => loco.state.stations + loco.state.planted > 0 || jet.last.stations > 0, 1);
    const out = {
      variant, course: course.map(r3), run: run === null ? null : r3(run), ...last, landed: jet.last.landed, landT: r3(landT + 1), stations: jet.last.stations ?? 0,
      leadShare: r3(w.lead / Math.max(1, w.leadTicks)), trailAtPeak: w.trailAtPeak, armsAtPeak: w.arms, trailMax: w.trailMax, secondRefused: second !== true, second: second === true ? 'started' : second,
      planted, debt: r3(jet.debt.debt),
    };
    if (wall) { out.passed = null; return out; }
    out.passed = out.peak >= 0.45 && out.peak <= 1.0 && out.leadShare >= 0.8 && out.trailMax >= 6 && (out.ended === 'spent' || out.ended === 'wall')
      && out.secondRefused && out.landed && out.landT <= 10 && planted;
    return out;
  } finally {
    jet.listeners.delete(watch);
    if (jet.phase === 'thrust') jet.stop('scenario over');
  }
}

/* J: up into the water column off the front glass, or at the last clicked point, all the way into whatever is there.
   A key, not a scenario: a scenario's teardown would stand her down mid-flight and lock out the next press. */
export function jetPress(jet) {
  const to = jet.lastClick;
  const r = jet.start({ ...(to ? { to } : { dir: [0, 1, -0.15] }), urgency: 1, reason: 'key', stopAtWalls: 'touch' });
  if (r === true) jet.lastClick = null;
  return r;
}

const jetLabel = (jet) => (jet.phase === 'thrust' ? 'Jet: thrusting' : jet.debt.ready ? 'Jet' : jet.debt.debt > jet.k.jetReady ? 'Jet: winded' : 'Jet: resting');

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
  const loc = section('loco'), k = jet.k;
  loc.add({ key: 'j', name: 'Jet', label: () => jetLabel(jet), run: () => jetPress(jet) });
  // Octopus pulse timing is unmeasured, so every dial here is design.
  loc.add({ name: 'Visible lift', label: () => (k.pulseLift ? 'Swim lift: squeezes and arm strokes carry her weight' : 'Swim lift: one steady unseen push'), run: () => { k.pulseLift = !k.pulseLift; } });
  loc.add({ name: 'Pulse', label: () => `Jets and swims: ${k.pulse ? 'pulse and glide' : 'one constant push'}${jet.phase !== 'off' && jet.pulseAsk !== !!k.pulse ? ' from the next launch' : ''}`, run: () => { k.pulse = !k.pulse; } });
  loc.add({ type: 'range', name: 'Pulse rate', values: [0.6, 0.9, 1.2, 1.5, 2], get: () => k.pulseHz, set: (v) => { k.pulseHz = v; }, label: () => `Pulse ${k.pulseHz} Hz at least (no source)` });
  loc.add({ type: 'range', name: 'Squeeze share', values: [0.25, 0.35, 0.5], get: () => k.pulseShare, set: (v) => { k.pulseShare = v; }, label: () => `Squeeze ${Math.round(k.pulseShare * 100)}% of a pulse (no source)` });
  loc.add({ type: 'range', name: 'Squeeze show', values: [1, 2, 3], get: () => k.pulseShow, set: (v) => { k.pulseShow = v; }, label: () => `Squeeze drawn ${k.pulseShow}× its real depth` });
  loc.add({ type: 'range', name: 'Refill swell', values: [0, 0.5, 1], get: () => k.pulseSwell, set: (v) => { k.pulseSwell = v; }, label: () => `Refill swell ${k.pulseSwell} (no source)` });
  loc.add({ name: 'Swim arms', label: () => (k.swimArms ? 'Swim arms: in her wake' : 'Swim arms: trail and tuck'), run: () => { k.swimArms = !k.swimArms; } });
  loc.add({ type: 'range', name: 'Jet arm bundle', values: [0, 0.25, 0.5, 0.75, 1], get: () => k.bundle, set: (v) => { k.bundle = v; }, label: () => `Jet arms: ${k.bundle === 0 ? 'tight bundle' : k.bundle === 1 ? 'spread wide' : `bundle ${k.bundle}`}` });
  loc.add({ type: 'range', name: 'Wake lag', values: [1, 2, 5, 8], get: () => k.wakeLag, set: (v) => { k.wakeLag = v; }, label: () => `Arms follow ${k.wakeLag} s of her path (design)` });
  loc.add({ type: 'range', name: 'Arm variety', values: [0, 0.5, 1, 1.5], get: () => k.armVary, set: (v) => { k.armVary = v; }, label: () => (k.armVary ? `Trailing arms vary: ${k.armVary} (design)` : 'Trailing arms all alike') });
  loc.add({ type: 'range', name: 'Trunk bow', values: [0, 0.08, 0.16, 0.24], get: () => (k.proxVary > 0 ? k.varyBow : 0), set: (v) => { k.varyBow = v; if (v > 0 && !(k.proxVary > 0)) k.proxVary = 1; }, label: () => (k.varyBow && k.proxVary > 0 ? `Trailing arms bow apart near the body: ${k.varyBow} (design)` : 'Trailing arms straight near the body') });
  loc.add({ type: 'range', name: 'Launch tuck', values: [0, 0.15, 0.3, 0.45], get: () => k.swimEase, set: (v) => { k.swimEase = v; }, label: () => (k.swimEase ? `Arms open out of a tuck over ${Math.round(k.swimEase * 100)} cm of path (design)` : 'Arms take the swim pose at launch') });
  loc.add({ type: 'range', name: 'Arm undulation', values: [0, 0.01, 0.02, 0.04], get: () => k.undulate, set: (v) => { k.undulate = v; }, label: () => `Swim arm wave ${Math.round(k.undulate * 100)} cm (a candidate)` });
  loc.add({ name: 'Arm pump', label: () => (k.armPump ? 'Arms pump with the pulse' : 'Arms hold through the pulse'), run: () => { k.armPump = !k.armPump; } });
  loc.add({ type: 'range', name: 'Arm pump size', values: [0.25, 0.5, 0.75, 1], get: () => k.pumpAmp, set: (v) => { k.pumpAmp = v; }, label: () => `Arm pump size ${k.pumpAmp} (design)` });
  loc.add({ name: 'Arm pump stroke', label: () => (k.pumpBend || k.pumpStagger || k.pumpTouch ? 'Arm pump: curled, staggered, quiet on rock' : 'Arm pump: base swing only'), run: () => { const on = !(k.pumpBend || k.pumpStagger || k.pumpTouch); k.pumpBend = on ? SWIM_ARM_KNOBS.pumpBend : 0; k.pumpStagger = on ? SWIM_ARM_KNOBS.pumpStagger : 0; k.pumpTip = on ? SWIM_ARM_KNOBS.pumpTip : k.armTip; k.pumpTouch = on ? SWIM_ARM_KNOBS.pumpTouch : 0; } });
  loc.add({ type: 'range', name: 'Arm pump curl', values: [0, 0.5, 1, 1.5], get: () => k.pumpBend, set: (v) => { k.pumpBend = v; }, label: () => (k.pumpBend ? `Arm pump curls down the arm ${k.pumpBend}× the base's swing (design)` : 'Arm pump swings the base only') });
  loc.add({ type: 'range', name: 'Arm pump lag', values: [-0.1, 0, 0.1, 0.2], get: () => k.pumpLag, set: (v) => { k.pumpLag = v; }, label: () => `Arm pump ${k.pumpLag < 0 ? 'leads' : 'trails'} the mantle by ${Math.abs(k.pumpLag)} of a pulse` });
  loc.add({ type: 'range', name: 'Jet assist', values: [0, 1, 2], get: () => k.assist, set: (v) => { k.assist = v; }, label: () => `Jet assist: ${['off', 'gaps and stalls', 'gaps, stalls, and climbs'][k.assist] ?? k.assist}` });
  loc.add({ name: 'Assist when calm', label: () => (k.assistCalm ? 'Assist when calm: never mantle-first' : 'Assist when calm: off'), run: () => { k.assistCalm = k.assistCalm ? 0 : 1; } });
  loc.add({ type: 'range', name: 'Arm pump close', values: [0.29, 0.33, 0.36, 0.4], get: () => k.pumpClose, set: (v) => { k.pumpClose = v; }, label: () => `Arms close over ${k.pumpClose} of a pulse (Kazakidi et al. 2015 at 0.4)` });
  register('jetCheck', { label: 'Jet check', run: jetScenario });
  installHop(loco, jet);
  installSwim(loco, jet, { seed: opts.seed ?? seedFromUrl() });
  installContact(loco, jet);
  installReach(loco, jet);
  installGo(loco, jet);
  return jet;
}
