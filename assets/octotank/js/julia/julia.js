import { LAYERS } from '../config.js';
import { createRng, deriveSeed } from '../../../pond/js/rng.js';
import { JuliaMind, SHAPE, jetShape, wrap } from './julia-core.js';

export const JULIA_BODY_KNOBS = {
  mass: 0.8,          // kg: about 0.55 of her and 0.25 of water she drags along
  dry: 0.55,          // kg
  keel: 0.019,        // N·m per rad: 0.55 kg hung 3.4 mm under its buoyancy
  drag: [0.0195, 0.0046, 0.0031], // Cd × area, m²: side on, up and down, edge on
  creepDrag: 0.05,    // N per m/s, for speeds too low for the square law
  spin: [0.0055, 0.006, 0.008],   // N·m per rad/s: pitch, yaw, roll
  push: 0.5,          // N at most, averaged over a pulse
  gain: 1.5,          // 1/s
  turn: 0.02,         // N·m at most
  hold: 0.6,          // N a tentacle hold bears
  holdK: 14,          // N/m
  slack: 0.06,        // m of stretch before it lets go
};

const RHO = 1025, HALF = Math.SQRT1_2;

/* A neutral shell that hangs from its buoyancy and moves by pulsed jets. */
export class Julia {
  constructor(phys, { rock = null, seed = 1, waterline = 0.9, den = null, hide = null, knobs = {}, mind = {} } = {}) {
    this.phys = phys;
    this.knobs = { ...JULIA_BODY_KNOBS, ...knobs };
    this.rng = createRng(deriveSeed(seed, 91));
    this.mind = new JuliaMind({ rock, rng: createRng(deriveSeed(seed, 90)), waterline, den, hide, knobs: mind });
    this.waterline = waterline;
    const { r, half } = SHAPE, volume = Math.PI * r * r * 2 * half, at = this.mind.start();
    // The cylinder's axle is its local Y and hers is X.
    this.entry = phys.addRigid('cylinder', [half, r], at, { rot: [0, 0, -HALF, HALF], layer: LAYERS.TOYS, friction: 0.35, restitution: 0.1, density: this.knobs.mass / volume });
    Object.assign(this.entry, { tag: 'julia', taste: 'slick', thing: 'julia', thingKind: 'julia', water: { weightInWater: 0 } });
    phys.bodies.SetGravityFactor(this.entry.id, 0);
    this.p = [...at]; this.v = [0, 0, 0]; this.q = [0, 0, 0, 1]; this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.phase = 0; this.hz = 1; this.kick = 1; this.jet = 0; this.breath = 0; this.tuck = 0; this.reach = 0;
    this.arms = null; this.amira = null; this.slot = -1; this.pushed = false;
    this.flow = [0, 0, 0]; this.F = [0, 0, 0]; this.T = [0, 0, 0]; this.mean = [0, 0, 0];
  }

  /* Her tankmate's arms and middle, so she feels a push and keeps her distance. */
  meet(arms, pose) { this.arms = arms; this.amira = pose; }

  _read() {
    const b = this.entry.body, p = b.GetPosition();
    this.p[0] = p.GetX(); this.p[1] = p.GetY(); this.p[2] = p.GetZ();
    const v = this.phys.bodies.GetLinearVelocity(this.entry.id);
    this.v[0] = v.GetX(); this.v[1] = v.GetY(); this.v[2] = v.GetZ();
    const r = b.GetRotation(), x = r.GetX(), y = r.GetY(), z = r.GetZ(), w = r.GetW();
    // Undo the cylinder's quarter turn about Z.
    const q = this.q;
    q[0] = HALF * (x + y); q[1] = HALF * (y - x); q[2] = HALF * (z + w); q[3] = HALF * (w - z);
    const f = this.turn(0, 0, 1), s = this.turn(1, 0, 0);
    this.yaw = Math.atan2(f[0], f[2]); this.pitch = Math.asin(Math.max(-1, Math.min(1, f[1]))); this.roll = Math.asin(Math.max(-1, Math.min(1, s[1])));
  }

  /* Her local direction in the world. */
  turn(x, y, z) {
    const [a, b, c, w] = this.q, tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
    return [x + w * tx + b * tz - c * ty, y + w * ty + c * tx - a * tz, z + w * tz + a * ty - b * tx];
  }

  tick(dt) {
    if (this.entry.removed) return;
    const { phys, knobs: k, mind, F, T } = this;
    this._read();
    const c = this.amira?.center, want = mind.tick(dt, { p: this.p, yaw: this.yaw, amira: c ?? null }), hold = !!want.anchor;
    this._pulse(dt, want, hold);
    F[0] = F[1] = F[2] = T[0] = T[1] = T[2] = 0;
    this._water();
    const side = this.turn(1, 0, 0), up = this.turn(0, 1, 0), lead = this.turn(0, 0, 1);
    // Buoyancy sits above her weight, so tipping swings her back upright.
    T[0] -= k.keel * up[2]; T[2] += k.keel * up[0];
    if (hold) this._hang(want.anchor, dt);
    else this._jet(want, dt);
    const push = this.jet, err = wrap(want.yaw - this.yaw), w = phys.bodies.GetAngularVelocity(this.entry.id), wx = w.GetX(), wy = w.GetY(), wz = w.GetZ();
    T[1] += Math.max(-k.turn, Math.min(k.turn, 0.012 * err - 0.004 * wy)) * (hold ? 0.6 : push);
    for (const [axis, d] of [[side, k.spin[0]], [up, k.spin[1]], [lead, k.spin[2]]]) {
      const s = -(wx * axis[0] + wy * axis[1] + wz * axis[2]) * d;
      T[0] += s * axis[0]; T[1] += s * axis[1]; T[2] += s * axis[2];
    }
    phys.impulseAt(this.entry, F[0] * dt, F[1] * dt, F[2] * dt, this.p[0], this.p[1], this.p[2]);
    phys.tmp.v.Set(T[0] * dt, T[1] * dt, T[2] * dt);
    phys.bodies.AddAngularImpulse(this.entry.id, phys.tmp.v);
    this.reach += (want.reach - this.reach) * Math.min(1, dt / 0.8);
    this.tuck += (want.tuck - this.tuck) * Math.min(1, dt / (want.tuck > this.tuck ? 0.08 : 0.8));
  }

  /* Call right after the arms tick: eating a snail reorders and clears their pushes. */
  feel() {
    const A = this.arms;
    this.pushed = false;
    if (!A?.toyImpulse) return;
    if (A.loose?.[this.slot] !== this.entry) this.slot = A.loose?.indexOf(this.entry) ?? -1;
    if (this.slot < 0) return;
    let x = 0, y = 0, z = 0;
    for (let a = 0; a < A.arms.length; a++) { const o = 3 * (a * A.loose.length + this.slot); x += A.toyImpulse[o]; y += A.toyImpulse[o + 1]; z += A.toyImpulse[o + 2]; }
    if (x || y || z) { this.pushed = true; this.mind.touched(x, y, z, this.p); }
  }

  // One clock pumps water for breathing and for jets.
  _pulse(dt, want, hold) {
    const m = this.mind.knobs, still = hold || (want.hurry === 0 && Math.hypot(...want.v) < 0.005), hz = still ? 0.7 : m.pulseSlow + (m.pulseFast - m.pulseSlow) * Math.max(want.hurry, Math.hypot(...want.v) / m.flee);
    this.phase += dt * this.hz;
    if (this.phase >= 1) { this.phase -= 1; this.kick = 1 + this.rng.range(-m.vary, m.vary); this.hz = hz * (1 + this.rng.range(-m.vary, m.vary) * 0.6); }
    this.jet = jetShape(this.phase, m.duty) * this.kick;
    this.breath = Math.sin(2 * Math.PI * this.phase);
    this.still = still;
  }

  _water() {
    const k = this.knobs, { p, v, flow, F } = this;
    flow[0] = flow[1] = flow[2] = 0;
    this.arms?.ambient?.(p[0], p[1], p[2], flow);
    const u = [v[0] - flow[0], v[1] - flow[1], v[2] - flow[2]], speed = Math.hypot(...u);
    // Share of her above the water.
    const dry = Math.max(0, Math.min(1, (p[1] + SHAPE.r - this.waterline) / (2 * SHAPE.r))), wet = 1 - dry;
    const axes = [this.turn(1, 0, 0), this.turn(0, 1, 0), this.turn(0, 0, 1)];
    for (let a = 0; a < 3; a++) {
      const A = axes[a], s = u[0] * A[0] + u[1] * A[1] + u[2] * A[2], f = -s * wet * (0.5 * RHO * k.drag[a] * speed + k.creepDrag);
      F[0] += f * A[0]; F[1] += f * A[1]; F[2] += f * A[2];
    }
    F[1] -= dry * k.dry * 9.81;
  }

  // The jet leaves below her center, so each push also tips her nose up.
  _jet(want, dt) {
    const k = this.knobs, { F, T, v, mean, flow } = this, w = want.v, lag = Math.min(1, dt * 1.5);
    const f = [0, 0, 0], speed = Math.hypot(...w);
    for (let a = 0; a < 3; a++) {
      mean[a] += (v[a] - mean[a]) * lag;
      f[a] = k.mass * k.gain * (w[a] - mean[a]) + w[a] * (0.5 * RHO * (a === 1 ? k.drag[1] : k.drag[2]) * speed + k.creepDrag) - (this.still ? 0 : flow[a] * k.creepDrag);
    }
    const l = Math.hypot(...f), s = (l > k.push ? k.push / l : 1) * this.jet;
    for (let a = 0; a < 3; a++) { f[a] *= s; F[a] += f[a]; }
    const lead = this.turn(0, 0, 1), side = this.turn(1, 0, 0), nose = SHAPE.funnel * (f[0] * lead[0] + f[1] * lead[1] + f[2] * lead[2]);
    T[0] += side[0] * nose; T[1] += side[1] * nose; T[2] += side[2] * nose;
  }

  // Tentacles are a soft tether from their tips to the wall, and a hard enough pull breaks it.
  _hang(anchor, dt) {
    const k = this.knobs, { F, T, p, v } = this, r = this.turn(...SHAPE.tips), d = [anchor[0] - p[0] - r[0], anchor[1] - p[1] - r[1], anchor[2] - p[2] - r[2]], gap = Math.hypot(...d);
    if (gap > k.slack) { this.mind.slipped(); return; }
    this.mean.fill(0);
    const f = d.map((e, a) => k.holdK * e - 2.4 * v[a]), l = Math.hypot(...f), s = l > k.hold ? k.hold / l : 1;
    for (let a = 0; a < 3; a++) { f[a] *= s; F[a] += f[a]; }
    T[0] += 0.25 * (r[1] * f[2] - r[2] * f[1]); T[2] += 0.25 * (r[0] * f[1] - r[1] * f[0]);
    const side = this.turn(1, 0, 0), b = -0.0006 * this.breath;
    T[0] += side[0] * b; T[2] += side[2] * b;
  }

  startle() {
    const s = this.turn(0, 0, 1), j = 0.05;
    this.phys.impulseAt(this.entry, s[0] * j, 0, s[2] * j, ...this.p);
    this.mind.touched(s[0] * j, 0, s[2] * j, this.p);
  }
}
