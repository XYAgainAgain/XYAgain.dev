/* Points and axes read off the shell. Shared by Mantle and the page's mirror, so the arithmetic order is fixed: replay hashes depend on it. */

export function rootPoint(P, roots, o, r, out) {
  const i = roots[r] * 3;
  out[0] = P[i] + o[0];
  out[1] = P[i + 1] + o[1];
  out[2] = P[i + 2] + o[2];
  return out;
}

/* Writes { c, down }. A collapsed ring keeps the last `down`. */
export function crownRing(P, R, o, out) {
  const m = R.length;
  let cx = 0, cy = 0, cz = 0;
  for (const i of R) { cx += P[i * 3]; cy += P[i * 3 + 1]; cz += P[i * 3 + 2]; }
  cx /= m; cy /= m; cz /= m;
  let dx = 0, dy = 0, dz = 0;
  for (let k = 0; k < m; k++) {
    const a = R[k] * 3, b = R[(k + 1) % m] * 3;
    const ax = P[a] - cx, ay = P[a + 1] - cy, az = P[a + 2] - cz;
    const bx = P[b] - cx, by = P[b + 1] - cy, bz = P[b + 2] - cz;
    dx += ay * bz - az * by; dy += az * bx - ax * bz; dz += ax * by - ay * bx;
  }
  const l = Math.hypot(dx, dy, dz);
  if (Number.isFinite(l) && l > 1e-12) { out.down[0] = dx / l; out.down[1] = dy / l; out.down[2] = dz / l; }
  out.c[0] = cx + o[0]; out.c[1] = cy + o[1]; out.c[2] = cz + o[2];
  return out;
}

/* A degenerate forward keeps `out.f` as passed in. */
export function crownFrame(P, roots, o, ring, out) {
  const f = out.f ?? (out.f = [1, 0, 0]), u = out.u ?? (out.u = [0, 1, 0]), sd = out.s ?? (out.s = [0, 0, 1]);
  const { c, down } = ring, a = roots[0] * 3, b = roots[roots.length - 1] * 3;
  u[0] = -down[0]; u[1] = -down[1]; u[2] = -down[2];
  let fx = (P[a] + P[b]) / 2 + o[0] - c[0], fy = (P[a + 1] + P[b + 1]) / 2 + o[1] - c[1], fz = (P[a + 2] + P[b + 2]) / 2 + o[2] - c[2];
  const along = fx * u[0] + fy * u[1] + fz * u[2];
  fx -= along * u[0]; fy -= along * u[1]; fz -= along * u[2];
  const l = Math.hypot(fx, fy, fz);
  if (l > 1e-9) { f[0] = fx / l; f[1] = fy / l; f[2] = fz / l; }
  sd[0] = f[1] * u[2] - f[2] * u[1]; sd[1] = f[2] * u[0] - f[0] * u[2]; sd[2] = f[0] * u[1] - f[1] * u[0];
  return out;
}

export function meanPoint(P, n, o, out) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < n; i++) { x += P[i * 3]; y += P[i * 3 + 1]; z += P[i * 3 + 2]; }
  out[0] = x / n + o[0]; out[1] = y / n + o[1]; out[2] = z / n + o[2];
  return out;
}
