// Blends between the last two physics ticks (one tick behind).

export const TELEPORT = 0.1;   // m per tick; snap threshold

export function tickAlpha(acc, dt) {
  const a = acc / dt;
  return a > 0 ? (a < 1 ? a : 1) : 0;
}

export function captureMode({ ticks, first = false, paused = false, forced = false, acted = false }) {
  if (first || forced || acted || paused || ticks > 1) return 'snap';
  return ticks === 1 ? 'shift' : null;
}

// Max vertex shift over first `count` xyz points (catches turns in place).
export function maxShift(a, b, count) {
  let m = 0;
  for (let i = 0; i < count * 3; i += 3) {
    const d = (b[i] - a[i]) ** 2 + (b[i + 1] - a[i + 1]) ** 2 + (b[i + 2] - a[i + 2]) ** 2;
    if (d > m) m = d;
  }
  return Math.sqrt(m);
}

// Shortest-arc xyzw quaternion slerp.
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
