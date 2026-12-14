/* Moves p out along the nearest surface's normal until it lies r clear of every solid in `sdf` (distance(x, y, z, n)).
   False leaves p as it came: a bad point or radius, no normal, or a corner PASSES can't clear. n is scratch. */
const PASSES = 4, EPS = 1e-6;   // m, so a push landing exactly on r reads as clear
const STEP = 0.002, WALK = 64;  // m and steps: the walk back out of a solid toward `from`

const fin = (v) => Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);

/* `from` (the reach's origin, or null): a point inside a solid whose nearest face looks away from it leaves the way the
   reach came in, so a thin wall is never crossed. */
export function clearOf(sdf, p, r, n, from = null) {
  if (!fin(p) || !(r > 0) || !Number.isFinite(r)) return false;
  const x0 = p[0], y0 = p[1], z0 = p[2];
  let d = sdf.distance(x0, y0, z0, n);
  if (Number.isNaN(d)) return false;
  if (d >= r - EPS) return true;
  if (d < 0 && from && fin(from) && n[0] * (from[0] - x0) + n[1] * (from[1] - y0) + n[2] * (from[2] - z0) < 0) {
    const L = Math.hypot(from[0] - x0, from[1] - y0, from[2] - z0), ux = (from[0] - x0) / L, uy = (from[1] - y0) / L, uz = (from[2] - z0) / L;
    let s = 0;
    for (let i = 0; i < WALK && d < 0 && s < L; i++) {
      s = Math.min(L, s + Math.max(-d, STEP));
      d = sdf.distance(x0 + ux * s, y0 + uy * s, z0 + uz * s, n);
    }
    if (!(d >= 0)) return false;
    p[0] = x0 + ux * s; p[1] = y0 + uy * s; p[2] = z0 + uz * s;
  }
  for (let i = 0; i < PASSES; i++) {
    const l = Math.hypot(n[0], n[1], n[2]);
    if (!(l > 1e-9)) break;
    const k = (r - d) / l;
    p[0] += n[0] * k; p[1] += n[1] * k; p[2] += n[2] * k;
    d = sdf.distance(p[0], p[1], p[2], n);
    if (Number.isNaN(d)) break;
    if (d >= r - EPS) return true;
  }
  p[0] = x0; p[1] = y0; p[2] = z0;
  return false;
}
