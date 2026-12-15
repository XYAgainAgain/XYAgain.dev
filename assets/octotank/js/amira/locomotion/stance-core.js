
export const STANCE_KNOBS = {
  stanceFrame: true,      // False pins each root independently in world space.
  stanceHz: 2,            // Hz, critically damped
  stanceTiltHz: 1,        // Hz; 0 leaves tilt to the dome
  stanceHoldN: 6,         // N; torque cap is force × ring radius
};

const MOVE_MAX = 0.05;                   // m
const TURN_MAX = 0.5;                    // sin θ
const TIP_OFF = Math.cos(Math.PI / 3);   // cos of the tilt off the stance's up past which the hold lets go
const FLAT = 0.1;                        // Newell normal magnitude/sum of squared radii
const AXES = ['f', 'u', 's'];

/* Flat xyz in ring order as in Mantle.ring; `out.ok` marks a usable normal.
f points to the midpoint of the first and last points, and s = f × u. */
export function ringFrame(Q, n, out, up = null) {
  const c = out.c, f = out.f, u = out.u, s = out.s;
  let cx = 0, cy = 0, cz = 0;
  for (let k = 0; k < n; k++) { cx += Q[3 * k]; cy += Q[3 * k + 1]; cz += Q[3 * k + 2]; }
  cx /= n; cy /= n; cz /= n;
  let dx = 0, dy = 0, dz = 0, rr = 0;
  for (let k = 0; k < n; k++) {
    const a = 3 * k, b = 3 * ((k + 1) % n);
    const ax = Q[a] - cx, ay = Q[a + 1] - cy, az = Q[a + 2] - cz, bx = Q[b] - cx, by = Q[b + 1] - cy, bz = Q[b + 2] - cz;
    dx += ay * bz - az * by; dy += az * bx - ax * bz; dz += ax * by - ay * bx;
    rr += ax * ax + ay * ay + az * az;
  }
  const dl = Math.hypot(dx, dy, dz);
  out.ok = dl > FLAT * rr && dl > 1e-12 && !(up && -(dx * up[0] + dy * up[1] + dz * up[2]) <= 0);
  if (out.ok || (!up && dl > 1e-12)) { u[0] = -dx / dl; u[1] = -dy / dl; u[2] = -dz / dl; }
  else if (up) { u[0] = up[0]; u[1] = up[1]; u[2] = up[2]; }
  else { u[0] = 0; u[1] = 1; u[2] = 0; }
  const z = 3 * (n - 1);
  let fx = (Q[0] + Q[z]) / 2 - cx, fy = (Q[1] + Q[z + 1]) / 2 - cy, fz = (Q[2] + Q[z + 2]) / 2 - cz;
  let along = fx * u[0] + fy * u[1] + fz * u[2];
  fx -= along * u[0]; fy -= along * u[1]; fz -= along * u[2];
  let fl = Math.hypot(fx, fy, fz);
  if (!(fl > 1e-9)) {
    fx = Math.abs(u[0]) < 0.9 ? 1 : 0; fy = 0; fz = 1 - fx;
    along = fx * u[0] + fz * u[2];
    fx -= along * u[0]; fy -= along * u[1]; fz -= along * u[2];
    fl = Math.hypot(fx, fy, fz);
  }
  f[0] = fx / fl; f[1] = fy / fl; f[2] = fz / fl;
  s[0] = f[1] * u[2] - f[2] * u[1]; s[1] = f[2] * u[0] - f[0] * u[2]; s[2] = f[0] * u[1] - f[1] * u[0];
  c[0] = cx; c[1] = cy; c[2] = cz;
  return out;
}

export function newFrame() { return { c: [0, 0, 0], f: [1, 0, 0], u: [0, 1, 0], s: [0, 0, 1], ok: true }; }

export function ringOffsets(Q, n, fr, O) {
  const { c, f, u, s } = fr;
  for (let k = 0; k < n; k++) {
    const x = Q[3 * k] - c[0], y = Q[3 * k + 1] - c[1], z = Q[3 * k + 2] - c[2];
    O[3 * k] = x * f[0] + y * f[1] + z * f[2];
    O[3 * k + 1] = x * u[0] + y * u[1] + z * u[2];
    O[3 * k + 2] = x * s[0] + y * s[1] + z * s[2];
  }
  return O;
}

export function ringFit(P, n, O, out, up = null) {
  ringFrame(P, n, out, up);
  const { c, f, s } = out;
  let A = 0, B = 0;
  for (let k = 0; k < n; k++) {
    const x0 = P[3 * k] - c[0], y0 = P[3 * k + 1] - c[1], z0 = P[3 * k + 2] - c[2];
    const x = x0 * f[0] + y0 * f[1] + z0 * f[2], z = x0 * s[0] + y0 * s[1] + z0 * s[2];
    A += z * O[3 * k] - x * O[3 * k + 2]; B += x * O[3 * k] + z * O[3 * k + 2];
  }
  if (A === 0 && B === 0) return out;
  const phi = Math.atan2(A, B), cs = Math.cos(phi), sn = Math.sin(phi);
  for (let i = 0; i < 3; i++) { const fi = f[i], si = s[i]; f[i] = fi * cs + si * sn; s[i] = si * cs - fi * sn; }
  return out;
}

export function ringPoint(fr, O, k, out) {
  const { c, f, u, s } = fr, x = O[3 * k], y = O[3 * k + 1], z = O[3 * k + 2];
  for (let i = 0; i < 3; i++) out[i] = c[i] + f[i] * x + u[i] * y + s[i] * z;
  return out;
}

/* `w` is least-squares spin about the mean point. */
export function ringMotion(P, V, n, out) {
  const v = out.v, w = out.w;
  let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
  for (let k = 0; k < n; k++) {
    cx += P[3 * k]; cy += P[3 * k + 1]; cz += P[3 * k + 2]; vx += V[3 * k]; vy += V[3 * k + 1]; vz += V[3 * k + 2];
  }
  cx /= n; cy /= n; cz /= n; vx /= n; vy /= n; vz /= n;
  let lx = 0, ly = 0, lz = 0, xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
  for (let k = 0; k < n; k++) {
    const rx = P[3 * k] - cx, ry = P[3 * k + 1] - cy, rz = P[3 * k + 2] - cz, ux = V[3 * k] - vx, uy = V[3 * k + 1] - vy, uz = V[3 * k + 2] - vz;
    lx += ry * uz - rz * uy; ly += rz * ux - rx * uz; lz += rx * uy - ry * ux;
    xx += rx * rx; yy += ry * ry; zz += rz * rz; xy += rx * ry; xz += rx * rz; yz += ry * rz;
  }
  v[0] = vx; v[1] = vy; v[2] = vz;
  solveInertia(yy + zz, -xy, -xz, xx + zz, -yz, xx + yy, lx, ly, lz, w);
  return out;
}

function solveInertia(a, b, c, d, e, f, lx, ly, lz, out) {
  const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-30)) { out[0] = out[1] = out[2] = 0; return out; }
  const E = a * f - c * c, F = b * c - a * e, G = a * d - b * b;
  out[0] = (A * lx + B * ly + C * lz) / det;
  out[1] = (B * lx + E * ly + F * lz) / det;
  out[2] = (C * lx + F * ly + G * lz) / det;
  return out;
}

/* `out.e` is axis × sin θ; `out.tip` is the dot product of the up axes. */
export function turnError(fr, f0, out) {
  const e = out.e;
  e[0] = e[1] = e[2] = 0;
  for (const k of AXES) {
    const a = fr[k], b = f0[k];
    e[0] += (a[1] * b[2] - a[2] * b[1]) / 2; e[1] += (a[2] * b[0] - a[0] * b[2]) / 2; e[2] += (a[0] * b[1] - a[1] * b[0]) / 2;
  }
  out.cos = (dot(fr.f, f0.f) + dot(fr.u, f0.u) + dot(fr.s, f0.s) - 1) / 2;
  out.tip = dot(fr.u, f0.u);
  return out;
}

function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/* Implicit step with k in 1/s² and d in 1/s. */
export function pdStep(v, e, k, d, dt) { return (v + dt * k * e) / (1 + dt * d + dt * dt * k) - v; }

/* `dx` is fixed in the moving frame, so co-moving bodies retain velocity. */
export function movingSpring(v, vr, dx, k, d, dt) { return vr + (v - vr + dt * k * dx) / (1 + dt * d + dt * dt * k); }

export function hzGains(hz, out = { k: 0, d: 0 }) {
  const w = hz > 0 ? 2 * Math.PI * hz : 0;
  out.k = w * w; out.d = 2 * w;
  return out;
}

/* `off` is mass center minus ring center. Caps apply at the mass center. */
export function anchorStep(s, g, dt, out) {
  const dv = out.dv, dw = out.dw;
  dv[0] = dv[1] = dv[2] = dw[0] = dw[1] = dw[2] = 0;
  if (!(s.turn.tip > TIP_OFF)) return out;
  let ex = s.c0[0] - s.c[0], ey = s.c0[1] - s.c[1], ez = s.c0[2] - s.c[2];
  const el = Math.hypot(ex, ey, ez);
  if (el > MOVE_MAX) { const q = MOVE_MAX / el; ex *= q; ey *= q; ez *= q; }
  dv[0] = pdStep(s.vr[0], ex, g.kT, g.dT, dt); dv[1] = pdStep(s.vr[1], ey, g.kT, g.dT, dt); dv[2] = pdStep(s.vr[2], ez, g.kT, g.dT, dt);
  cap(dv, (Math.hypot(dv[0], dv[1], dv[2]) * s.M) / dt, g.capN);
  const e = s.turn.e, l = Math.hypot(e[0], e[1], e[2]), q = l > TURN_MAX ? TURN_MAX / l : 1;
  dw[0] = pdStep(s.w[0], e[0] * q, g.kL, g.dL, dt);
  dw[1] = pdStep(s.w[1], e[1] * q, g.kY, g.dY, dt);
  dw[2] = pdStep(s.w[2], e[2] * q, g.kL, g.dL, dt);
  const I = s.I, tx = I[0] * dw[0] + I[1] * dw[1] + I[2] * dw[2], ty = I[3] * dw[0] + I[4] * dw[1] + I[5] * dw[2], tz = I[6] * dw[0] + I[7] * dw[1] + I[8] * dw[2];
  cap(dw, Math.hypot(tx, ty, tz) / dt, g.capNm);
  // Apply the ring-center rotation to the offset mass center too.
  const o = s.off ?? ZERO, mx = dv[0] + dw[1] * o[2] - dw[2] * o[1], my = dv[1] + dw[2] * o[0] - dw[0] * o[2], mz = dv[2] + dw[0] * o[1] - dw[1] * o[0];
  const F = (Math.hypot(mx, my, mz) * s.M) / dt;
  if (F > g.capN) { const q = g.capN / F; for (let i = 0; i < 3; i++) { dv[i] *= q; dw[i] *= q; } }
  return out;
}

const ZERO = [0, 0, 0];

function cap(v, now, most) {
  if (!(most > 0)) { v[0] = v[1] = v[2] = 0; return; }
  if (now > most) { const q = most / now; v[0] *= q; v[1] *= q; v[2] *= q; }
}

/* Negate both impulses about the mass center; `Ii` is row-major inverse inertia. */
export function undoImpulse(J, L, M, Ii, dv, dw) {
  for (let i = 0; i < 3; i++) dv[i] = -J[i] / M;
  for (let i = 0; i < 3; i++) dw[i] = -(Ii[3 * i] * L[0] + Ii[3 * i + 1] * L[1] + Ii[3 * i + 2] * L[2]);
  return dv;
}
