
/* 0–1 smoothstep weight from restW ∈ [from, to]. */
export function gatherWeight(restW, from = 0.3, to = 0.9) {
  if (!(restW > from)) return 0;
  if (!(to > from) || restW >= to) return 1;
  const t = (restW - from) / (to - from);
  return t * t * (3 - 2 * t);
}

/* Extracts rod bends (ku, kv) from element quats q (xyzw) and root g in jointQuat's frame. */
export function liveBends(q, g, twist, n, out) {
  for (let j = 0; j < n; j++) {
    const a = 4 * (j - 1), b = 4 * j;
    const ax = j ? q[a] : g[0], ay = j ? q[a + 1] : g[1], az = j ? q[a + 2] : g[2], aw = j ? q[a + 3] : g[3];
    const bx = q[b], by = q[b + 1], bz = q[b + 2], bw = q[b + 3];
    const rx = aw * bx - ax * bw - ay * bz + az * by, ry = aw * by + ax * bz - ay * bw - az * bx, rz = aw * bz - ax * by + ay * bx - az * bw, rw = aw * bw + ax * bx + ay * by + az * bz;
    const dz = 1 - 2 * (rx * rx + ry * ry), dx = 2 * (rx * rz + rw * ry), dy = 2 * (ry * rz - rw * rx), h = Math.sqrt(dx * dx + dy * dy);
    if (!(h > 1e-9)) { out[2 * j] = 0; out[2 * j + 1] = 0; continue; }
    const phi = Math.atan2(h, dz), roll = j && twist ? twist[j - 1] : 0, c = Math.cos(roll), s = Math.sin(roll);
    out[2 * j] = phi * (dx * c + dy * s) / h; out[2 * j + 1] = phi * (dy * c - dx * s) / h;
  }
  return out;
}

export function relaxBends(R, L, lim, f, n) {
  for (let j = 0; j < n; j++) {
    let u = L[2 * j], v = L[2 * j + 1];
    if (lim) { const m = Math.sqrt(u * u + v * v); if (m > lim[j]) { u *= lim[j] / m; v *= lim[j] / m; } }
    R[2 * j] += (u - R[2 * j]) * f; R[2 * j + 1] += (v - R[2 * j + 1]) * f;
  }
  return R;
}

/* Gesture ride state s holds its last weight w while k fades over `fade` s after a program takes over. */
export function rideStep(s, goal, w, dt, fade) {
  if (goal?.kind === 'gesture' && goal.D) { s.g = goal; s.k = 1; s.w = w; s.t = -1; }
  else if (s.g && !goal && s.t < 0) { s.w = w; if (!(w > 1e-3)) s.g = null; }
  else if (s.g) {
    s.t = Math.max(0, s.t) + dt;
    const u = fade > 0 ? Math.min(1, s.t / fade) : 1;
    s.k = 1 - u * u * (3 - 2 * u);
    if (!(s.k > 0)) s.g = null;
  }
  if (!s.g) { s.k = 0; s.w = 0; s.t = -1; }
  return s;
}

/* Enforces min sucker-side curl floor[j] on L; skips joints adjacent to `blocked` contacts. */
export function curlFloor(L, cu, cv, floor, n, blocked = null) {
  for (let j = 0; j < n; j++) {
    if (blocked && (blocked[j] || blocked[j + 1])) continue;
    const p = L[2 * j] * cu + L[2 * j + 1] * cv, e = floor[j] - p;
    if (e > 0) { L[2 * j] += e * cu; L[2 * j + 1] += e * cv; }
  }
  return L;
}

/* R stays fixed while a gesture rides because the live bends already include its offset. */
export function gatherRest(B, R, L, lim, f, gw, d, w, n) {
  if (!d) { relaxBends(R, L, lim, f, n); return blendBends(B, R, gw, B); }
  const s = Math.min(1, Math.max(0, gw));
  for (let i = 0; i < 2 * n; i++) B[i] += (R[i] + d[i] * w - B[i]) * s;
  return B;
}

/* Re-expresses bends S from twist frame `from` to `to` (out may alias S). */
export function rollBends(S, from, to, n, out) {
  out[0] = S[0]; out[1] = S[1];
  for (let j = 1; j < n; j++) {
    const t = from[j - 1] - to[j - 1], c = Math.cos(t), s = Math.sin(t), u = S[2 * j], v = S[2 * j + 1];
    out[2 * j] = u * c - v * s; out[2 * j + 1] = u * s + v * c;
  }
  return out;
}

export function blendBends(a, b, w, out) {
  if (!(w > 0)) { if (out !== a) out.set(a); return out; }
  if (w >= 1) { if (out !== b) out.set(b); return out; }
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * w;
  return out;
}
