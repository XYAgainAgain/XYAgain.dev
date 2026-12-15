import { GRAVITY } from '../config.js';
import { WATER_KNOBS, joltLinearDrag, joltAngularDrag, joltRollingDrag, worldHalfHeight, submergedShare, wetOffset, toLocal } from './buoyancy-core.js';

const WINDOW = 1800;

export class Water {
  constructor(phys, toys, { enabled = true, knobs = {} } = {}) {
    const J = phys.Jolt, k = this.knobs = { ...WATER_KNOBS, ...knobs };
    this.phys = phys;
    this.enabled = enabled;
    this.toys = toys.filter((t) => t.water && t.motion === 'dynamic');
    this.tmp = { surf: new J.RVec3(0, k.surfaceY, 0), up: new J.Vec3(0, 1, 0), flow: new J.Vec3(0, 0, 0), g: new J.Vec3(0, GRAVITY, 0) };
    this.u = [0, 0, 0];
    this.w = [0, 0, 0];
    this.floorNormal = [0, 1, 0];
    this.ms = new Float32Array(WINDOW);
    this.count = 0;
    this.onTint = null;
  }

  tick(dt) {
    if (!this.enabled) return;
    const t0 = performance.now(), k = this.knobs, B = this.phys.bodies, u = this.u, w = this.w, T = this.tmp;
    T.surf.Set(0, k.surfaceY, 0);
    for (const toy of this.toys) {
      if (!B.IsActive(toy.id)) continue;
      // Jolt reuses one temp buffer across getters; copy components immediately.
      const v = B.GetLinearVelocity(toy.id), vx = v.GetX(), vy = v.GetY(), vz = v.GetZ();
      const a = B.GetAngularVelocity(toy.id), ax = a.GetX(), ay = a.GetY(), az = a.GetZ();
      const q = toy.body.GetRotation(), qx = q.GetX(), qy = q.GetY(), qz = q.GetZ(), qw = q.GetW();
      const p = toy.body.GetPosition(), px = p.GetX(), py = p.GetY(), pz = p.GetZ();
      const W = toy.water, half = worldHalfHeight(toy.kind, toy.size, qx, qy, qz, qw);
      // Evaluate flow at center of buoyancy (v + ω × r).
      const ry = wetOffset(py, k.surfaceY, half), fx = vx - az * ry, fz = vz + ax * ry, speed = Math.hypot(fx, vy, fz);
      let lin = 0, ang = 0;
      if (speed > 1e-6) {
        toLocal(qx, qy, qz, qw, -fx / speed, -vy / speed, -fz / speed, u);
        // Scale drag by submerged share since Jolt uses the full bounding box.
        lin = joltLinearDrag(toy.kind, toy.size, W.volume, u[0], u[1], u[2], speed) * k.linearDrag * submergedShare(py, k.surfaceY, half);
      }
      if (ax || ay || az) {
        toLocal(qx, qy, qz, qw, ax, ay, az, w);
        ang = joltAngularDrag(toy.kind, toy.size, W.volume, W.mass, w[0], w[1], w[2]) * k.angularDrag;
        // Add rolling resistance within 4 mm of floor (Jolt allows slight sink).
        const floorGap = this.phys.terrain ? this.phys.terrain.distance(px, py - half, pz, this.floorNormal) : py - half - k.floorY;
        if (floorGap < 0.004) ang += joltRollingDrag(toy.kind, toy.size, W.mass, Math.hypot(ax, ay, az), W.weightInWater, half, k.rolling);
      }
      B.ApplyBuoyancyImpulse(toy.id, T.surf, T.up, W.buoyancy, Number.isFinite(lin) ? lin : 0, Number.isFinite(ang) ? ang : 0, T.flow, T.g, dt);
    }
    this.ms[this.count++ % WINDOW] = performance.now() - t0;
  }

  setTint(on) {
    this.knobs.tint = !!on;
    this.onTint?.(this.knobs.tint);
  }

  stats() {
    const n = Math.min(this.count, WINDOW);
    if (!n) return { n: 0, mean: 0, p95: 0, max: 0 };
    const s = Array.from(this.ms.subarray(0, n)).sort((x, y) => x - y);
    return { n, mean: s.reduce((x, y) => x + y, 0) / n, p95: s[Math.min(n - 1, Math.floor(n * 0.95))], max: s[n - 1] };
  }

  resetStats() { this.count = 0; }

  report() {
    return this.toys.map((t, i) => ({
      i, kind: t.kind, material: t.water.material, rho: t.water.rho, mass: +t.water.mass.toFixed(4), volume: +t.water.volume.toExponential(3),
      weightAir: +(t.water.mass * -GRAVITY).toFixed(4), weightWater: +t.water.weightInWater.toFixed(4), buoyancy: +t.water.buoyancy.toFixed(4),
    }));
  }

  destroy() {
    for (const o of Object.values(this.tmp)) this.phys.Jolt.destroy(o);
    this.tmp = {};
    this.toys = [];
  }
}
