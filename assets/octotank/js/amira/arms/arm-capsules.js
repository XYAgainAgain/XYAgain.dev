import { LAYERS } from '../../config.js';
import { RodArm } from './arm-rod.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

export function _build() {
  this.chains = [];
  for (const arm of this.bodies) {
    const segs = [];
    for (let s = 0; s < arm.n - 1; s++) {
      const r = capsuleRadius(arm, s, 1);
      const e = this.phys.addRigid('capsule', [arm.len0[s] / 2, r], [0, -1, 0], { motion: 'kinematic', layer: LAYERS.ARMS, friction: 0.8 });
      e.tag = 'arm';
      // The render mesh is built once from `size`; `scale` is how far the live capsule has grown from it.
      e.scale = [1, 1];
      e.bin = this._bin(1);
      e.gen = arm.restGen;
      segs.push(e);
    }
    this.chains.push(segs);
  }
}

export function _bin(lam) { return Math.round((lam - this.knobs.stretchMin) / this.knobs.capsuleStep); }

/* A capsule sized for segment s of slot a's body at stretch bin b, made once and kept (Jolt capsules can't scale
   unevenly); a rod's thicker drawn radius keys apart from an authored arm's. */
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
      // A new size only once the stretch has moved well past the current bin, so a segment never flickers between two.
      // A rod's segment can be squeezed or pulled past what a program asks for; its capsule stops at a sane size.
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

/* The frame of arm segment j at fraction f along it: point m, direction e1, sucker side squared off it e2, and e3. */
function segFrame(arm, j, f, out) {
  const X = arm.X, p = j * 3, SK = arm.SK, { m, e1, e2, e3 } = out;
  let dx = X[p + 3] - X[p], dy = X[p + 4] - X[p + 1], dz = X[p + 5] - X[p + 2];
  const l = Math.hypot(dx, dy, dz);
  if (!(l > 1e-9)) return null;
  dx /= l; dy /= l; dz /= l;
  m[0] = X[p] + (X[p + 3] - X[p]) * f; m[1] = X[p + 1] + (X[p + 4] - X[p + 1]) * f; m[2] = X[p + 2] + (X[p + 5] - X[p + 2]) * f;
  e1[0] = dx; e1[1] = dy; e1[2] = dz;
  let sx = SK[p], sy = SK[p + 1], sz = SK[p + 2];
  const c = sx * dx + sy * dy + sz * dz;
  sx -= c * dx; sy -= c * dy; sz -= c * dz;
  let sl = Math.hypot(sx, sy, sz);
  if (sl < 1e-6) {
    sx = Math.abs(dy) < 0.9 ? 0 : 1; sy = Math.abs(dy) < 0.9 ? 1 : 0; sz = 0;
    const k = sx * dx + sy * dy;
    sx -= k * dx; sy -= k * dy; sz -= k * dz;
    sl = Math.hypot(sx, sy, sz);
  }
  e2[0] = sx / sl; e2[1] = sy / sl; e2[2] = sz / sl;
  e3[0] = dy * e2[2] - dz * e2[1]; e3[1] = dz * e2[0] - dx * e2[2]; e3[2] = dx * e2[1] - dy * e2[0];
  return out;
}

/* Segment s's capsule radius at stretch lam, thinning as it lengthens; a rod's drawn radii thin first and then meet its
   cap, as its live collision radius does. */
function capsuleRadius(arm, s, lam) {
  const q = Math.sqrt(lam), D = arm.drawRad0;
  return D ? (Math.min(D[s] / q, arm.cap) + Math.min(D[s + 1] / q, arm.cap)) / 2 : (arm.rad0[s] + arm.rad0[s + 1]) / 2 / q;
}

/* Quaternion rotating +Y onto the unit vector d, written into out[o..o+3]. */
export function quatFromY(dx, dy, dz, out, o = 3) {
  // cross(Y, d) = (dz, 0, -dx); w = 1 + dot(Y, d)
  let x = dz, y = 0, z = -dx, w = 1 + dy;
  if (w < 1e-6) { x = 1; y = 0; z = 0; w = 0; }   // d is -Y: a half turn about X
  const l = Math.hypot(x, y, z, w);
  out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l; out[o + 3] = w / l;
  return out;
}

export { segFrame };
