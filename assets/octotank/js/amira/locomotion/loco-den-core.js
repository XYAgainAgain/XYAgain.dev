
export const DEN_KNOBS = {
  on: true,
  radius: 0.075,         // m. Deeper or narrower bowls slump
  depth: 0.025,          // m. Stay below the bed's excavation limit
  digTime: 12,           // s
  minTime: 3,            // s
  maxTime: 18,           // s
  comfy: 0.15,           // Fraction of bowl volume missing
  done: 0.03,            // Fraction of bowl volume missing
  stall: 0.01,           // Minimum gain over stallTime (fraction of bowl volume)
  stallTime: 2,
  rate: 1.4,             // Hz
  tilt: 0.12,            // rad
  twist: 0.07,           // rad
  shimmy: 0.003,         // m
  axisTurn: 6,           // s per rotation of the rocking axis
  ease: 1,               // s
  holdN: 2.7,            // N per arm base. Matches the stance cap
  hunker: 0.003,         // m
  exitTime: 2.5,         // s (0 leaves the exit to crawling)
  exitDist: 1.4,         // Bowl radii. Clears the rim crest
  exitClear: 0.06,       // m. Resting body radius
  exitMin: 0.7,          // Bowl radii. Shorter exits crawl
  bedMax: 0.15,          // m. Matches perchMinY × 0.75 in loco-perch.js
};

/* `free(s)` checks clearance at distance s. `step` is the maximum sample spacing. */
export function exitReach(dist, step, free) {
  const n = Math.max(1, Math.ceil(dist / step));
  for (let i = 1; i <= n; i++) if (!free((dist * i) / n)) return (dist * (i - 1)) / n;
  return dist;
}

/* Unit [x, z] in `out`, or null within `minDist`. */
export function exitWay(cx, cz, px, pz, minDist, out) {
  const dx = px - cx, dz = pz - cz, l = Math.hypot(dx, dz);
  if (!(l > minDist) || !Number.isFinite(l)) return null;
  out[0] = dx / l; out[1] = dz / l;
  return out;
}

/* `at` is distance fraction and `rate` is its derivative per unit u (0–1). */
export function exitEase(u) {
  const v = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return { at: v * v * (3 - 2 * v), rate: 6 * v * (1 - v) };
}

export function exitSpot(ax, az, px, pz, theta, wx, wz, dist, out) {
  const c = Math.cos(theta), s = Math.sin(theta), rx = ax - px, rz = az - pz;
  out[0] = px + rx * c - rz * s + wx * dist;
  out[1] = pz + rx * s + rz * c + wz * dist;
  return out;
}

export function denPlan(missing, total, k = DEN_KNOBS) {
  const left = total > 0 && Number.isFinite(missing) ? Math.max(0, Math.min(1, missing / total)) : 0;
  return { left, light: left <= k.comfy };
}

/* 0 → 1 over `ease` from the start, 1 → 0 over `ease` before `end` (Infinity when unknown). */
export function envelope(t, end, ease) {
  if (!(ease > 0)) return t >= 0 && t <= end ? 1 : 0;
  const a = Math.max(0, Math.min(1, t / ease)), b = Math.max(0, Math.min(1, (end - t) / ease));
  const s = (u) => u * u * (3 - 2 * u);
  return s(a) * s(b);
}

/* Averages one bowl per `digTime` over the rocking cycle. */
export function shovelShare(dt, phi, k = DEN_KNOBS) {
  if (!(dt > 0) || !(k.digTime > 0)) return 0;
  return (dt / k.digTime) * (Math.PI / 2) * Math.abs(Math.sin(phi));
}

/* `phi` is rocking phase, `psi` is axis bearing, and `out` receives [dx, dy, dz]. */
export function wiggleOffset(rx, rz, phi, psi, env, k, out) {
  const s = Math.sin(phi) * env, dx = Math.cos(psi), dz = Math.sin(psi), along = rx * dx + rz * dz;
  const w = Math.sin(phi / 2) * env * k.twist;
  out[0] = -w * rz + k.shimmy * s * dx;
  out[1] = k.tilt * s * along;
  out[2] = w * rx + k.shimmy * s * dz;
  return out;
}
