/* Drawing between physics ticks: each drawn piece keeps the last two ticks' states and shows a blend, one tick late. */

export const TELEPORT = 0.1;   // m in one tick past which a piece snaps

/* The blend weight from the physics accumulator: 0 draws the previous tick, 1 the latest. */
export function tickAlpha(acc, dt) {
  const a = acc / dt;
  return a > 0 ? (a < 1 ? a : 1) : 0;
}

/* 'shift' after exactly one tick, 'snap' (both states onto the new one) when anything else moved her; null for no capture. */
export function captureMode({ ticks, first = false, paused = false, forced = false, acted = false }) {
  if (first || forced || acted || paused || ticks > 1) return 'snap';
  return ticks === 1 ? 'shift' : null;
}

/* The farthest any of the first `count` xyz points moved from a to b; a turn in place shows here, not in the centroid. */
export function maxShift(a, b, count) {
  let m = 0;
  for (let i = 0; i < count * 3; i += 3) {
    const d = (b[i] - a[i]) ** 2 + (b[i + 1] - a[i + 1]) ** 2 + (b[i + 2] - a[i + 2]) ** 2;
    if (d > m) m = d;
  }
  return Math.sqrt(m);
}

/* Shortest-arc slerp of xyzw quaternions a → b into out (offsets ao, bo, oo); falls back to a normalized lerp when close. */
export function slerpQuat(out, oo, a, ao, b, bo, t) {
  let bx = b[bo], by = b[bo + 1], bz = b[bo + 2], bw = b[bo + 3];
  const ax = a[ao], ay = a[ao + 1], az = a[ao + 2], aw = a[ao + 3];
  let cos = ax * bx + ay * by + az * bz + aw * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let wa = 1 - t, wb = t;
  if (cos < 0.9995) {
    const th = Math.acos(cos), s = Math.sin(th);
    wa = Math.sin(wa * th) / s; wb = Math.sin(t * th) / s;
  }
  let x = ax * wa + bx * wb, y = ay * wa + by * wb, z = az * wa + bz * wb, w = aw * wa + bw * wb;
  const l = Math.hypot(x, y, z, w) || 1;
  out[oo] = x / l; out[oo + 1] = y / l; out[oo + 2] = z / l; out[oo + 3] = w / l;
  return out;
}
