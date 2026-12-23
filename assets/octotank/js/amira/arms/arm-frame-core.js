/* Segment j frame at fraction f: writes { m, e1, e2 (sucker side), e3 } to out. */
export function segFrame(arm, j, f, out) {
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

/* Sucker i of layout L, on the skin as drawn: a rod's collision radius is capped near the root. Null on a collapsed segment. */
export function suckerAt(arm, L, i, frame, out) {
  const j = L.seg[i], f = Math.max(0, Math.min(1, (L.arc[i] - arm.arc0[j]) / arm.len0[j])), F = segFrame(arm, j, f, frame);
  if (!F) return null;
  const R = arm.drawRad ?? arm.rad, r = R[j] + (R[j + 1] - R[j]) * f, side = L.row[i] ? 0.4 : -0.4;
  for (let c = 0; c < 3; c++) out[c] = F.m[c] + F.e2[c] * r * 0.9 + F.e3[c] * r * side;
  return out;
}
