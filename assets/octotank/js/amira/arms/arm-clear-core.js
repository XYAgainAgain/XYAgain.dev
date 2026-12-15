
export function solidsOf(world) {
  if (!world) return null;
  if (world.solids) return world.solids;
  return typeof world.cut === 'function' ? world : null;
}

export function capLength(X, a, o, max) {
  const dx = X[o] - X[a], dy = X[o + 1] - X[a + 1], dz = X[o + 2] - X[a + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (!(l > max) || !(max >= 0)) return false;
  const f = max / l;
  X[o] = X[a] + dx * f; X[o + 1] = X[a + 1] + dy * f; X[o + 2] = X[a + 2] + dz * f;
  return true;
}

/* Writes the target for o toward last-clear P so an interior cut clears even with both endpoints outside.
   Returns false when the escape normal has too little component across the segment. */
export function sidePush(S, X, a, o, ra, rb, P, cut, nrm, k, reach, tmp, out) {
  const hit = S.segHit, t = S.segT;
  let nx = nrm[0], ny = nrm[1], nz = nrm[2];
  // Use last tick's normal so a segment past center does not push through the far side.
  if (P && hit >= 0 && Number.isFinite(P[a] + P[a + 1] + P[a + 2] + P[o] + P[o + 1] + P[o + 2])) {
    S.depthTo(hit, P[a], P[a + 1], P[a + 2], P[o], P[o + 1], P[o + 2], ra, rb, tmp);
    if (Number.isFinite(tmp[0] + tmp[1] + tmp[2])) { nx = tmp[0]; ny = tmp[1]; nz = tmp[2]; }
  }
  const dx = X[o] - X[a], dy = X[o + 1] - X[a + 1], dz = X[o + 2] - X[a + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (l > 1e-9) {
    const d = (nx * dx + ny * dy + nz * dz) / l;
    nx -= d * dx / l; ny -= d * dy / l; nz -= d * dz / l;
  }
  const m = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (!(m >= k.clearSide)) return false;
  // Leverage: moving o shifts point t by t·s.
  const s = Math.min(reach, (cut + k.clearMargin) / Math.max(k.clearTMin, t)) / m;
  out[0] = X[o] + nx * s; out[1] = X[o + 1] + ny * s; out[2] = X[o + 2] + nz * s;
  return Number.isFinite(out[0] + out[1] + out[2]);
}

/* Writes fallback target inside solid-free ball around a into out; returns free radius. */
export function foldTarget(S, X, a, o, rMax, min, max, out) {
  const free = S.gap(X[a], X[a + 1], X[a + 2], max + rMax) - rMax, len = Math.max(min, Math.min(max, free));
  let dx = X[o] - X[a], dy = X[o + 1] - X[a + 1], dz = X[o + 2] - X[a + 2];
  const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (l > 1e-12) { dx /= l; dy /= l; dz /= l; } else { dx = 0; dy = 1; dz = 0; }
  out[0] = X[a] + dx * len; out[1] = X[a + 1] + dy * len; out[2] = X[a + 2] + dz * len;
  return free;
}
