import { LAYERS } from '../../config.js';
import { RodArm } from './arm-rod.js';

/* Methods bound to Arms via forwarders in arms.js. */

export function _build() {
  this.chains = [];
  for (const arm of this.bodies) {
    const segs = [];
    for (let s = 0; s < arm.n - 1; s++) {
      const r = capsuleRadius(arm, s, 1);
      const e = this.phys.addRigid('capsule', [arm.len0[s] / 2, r], [0, -1, 0], { motion: 'kinematic', layer: LAYERS.ARMS, friction: 0.8 });
      e.tag = 'arm';
      // Scale ratio from initial render mesh `size` as stretch changes.
      e.scale = [1, 1];
      e.bin = this._bin(1);
      e.gen = arm.restGen;
      segs.push(e);
    }
    this.chains.push(segs);
  }
}

export function _bin(lam) { return Math.round((lam - this.knobs.stretchMin) / this.knobs.capsuleStep); }

/* Cached Jolt capsule for (a, s, bin, restGen, isRod); Jolt capsules cannot scale non-uniformly. */
export function _shape(a, s, b, arm) {
  const key = (((a * 64 + s) * 64 + b) * 1024 + (arm.restGen & 1023)) * 2 + (arm instanceof RodArm ? 1 : 0);
  let sh = this.shapes.get(key);
  if (!sh) {
    const lam = this.knobs.stretchMin + b * this.knobs.capsuleStep;
    const r = capsuleRadius(arm, s, lam);
    sh = new this.phys.Jolt.CapsuleShape(Math.max(1e-4, arm.len0[s] * lam / 2), r, null);
    sh.AddRef();
    this.shapes.set(key, sh);
  }
  return sh;
}

export function _place(dt, teleport) {
  const q = this._q, J = this.phys.Jolt, bodies = this.phys.bodies, step = this.knobs.capsuleStep;
  for (let a = 0; a < this.arms.length; a++) {
    const arm = this.bodies[a], X = arm.X, segs = this.chains[a];
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      let dx = X[s * 3 + 3] - X[s * 3], dy = X[s * 3 + 4] - X[s * 3 + 1], dz = X[s * 3 + 5] - X[s * 3 + 2];
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l > 1e-9) { dx /= l; dy /= l; dz /= l; } else { dx = 0; dy = 1; dz = 0; }
      const cx = (X[s * 3] + X[s * 3 + 3]) / 2, cy = (X[s * 3 + 1] + X[s * 3 + 4]) / 2, cz = (X[s * 3 + 2] + X[s * 3 + 5]) / 2;
      if (!Number.isFinite(cx + cy + cz)) continue;
      // Hysteresis avoids bin flicker; clamp rod stretch to [0.5, 2.5].
      const lam = Math.max(0.5, Math.min(2.5, arm.lam[s])), b = this._bin(lam);
      if (seg.gen !== arm.restGen || (b !== seg.bin && Math.abs(lam - (this.knobs.stretchMin + seg.bin * step)) > 0.6 * step)) {
        const rl = this.knobs.stretchMin + b * step;
        bodies.SetShape(seg.id, this._shape(a, s, b, arm), false, J.EActivation_Activate);
        seg.bin = b; seg.gen = arm.restGen;
        const r0 = seg.size[1], h0 = seg.size[0], r = capsuleRadius(arm, s, rl);
        seg.scale[0] = r / r0; seg.scale[1] = (arm.len0[s] * rl / 2 + r) / (h0 + r0);
      }
      quatFromY(dx, dy, dz, q, 0);
      if (teleport || !(dt > 0)) this.phys.teleport(seg, cx, cy, cz, q[0], q[1], q[2], q[3]);
      else this.phys.moveKinematic(seg, cx, cy, cz, q[0], q[1], q[2], q[3], dt);
    }
  }
}

/* Radius at stretch lam (√lam volume thinning; rods clamp to arm.cap). */
function capsuleRadius(arm, s, lam) {
  const q = Math.sqrt(lam), D = arm.drawRad0;
  return D ? (Math.min(D[s] / q, arm.cap) + Math.min(D[s + 1] / q, arm.cap)) / 2 : (arm.rad0[s] + arm.rad0[s + 1]) / 2 / q;
}

/* Quaternion rotating +Y onto unit d, written to out[o..o+3]. */
export function quatFromY(dx, dy, dz, out, o = 3) {
  let x = dz, y = 0, z = -dx, w = 1 + dy;
  if (w < 1e-6) { x = 1; y = 0; z = 0; w = 0; }
  const l = Math.hypot(x, y, z, w);
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
  return out;
}

export { segFrame } from './arm-frame-core.js';
