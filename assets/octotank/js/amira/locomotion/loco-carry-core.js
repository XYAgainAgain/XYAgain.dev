
export const CARRY_KNOBS = {
  webCarryMax: 0.06,      // m, max extent under web
  stowStand: 0,           // fraction of toy radius below mouth
  stowOut: 0.5,           // fraction of toy radius past crown ring edge
  stowSlack: 0.03,        // m
  stowReset: 0.25,        // s
  refetchTime: 0.4,       // s
  wedgeN: 20,             // N
  wedgeGap: 0.005,        // m
  wedgeDot: -0.5,         // max normal dot to count as pinching
  floorGap: 0.005,        // m
  floorCos: 0.7,          // min up normal
  floorMu: 0.55,          // √(0.5 × 0.6) Jolt geometric mean
  bodyWeight: 0.7,        // N in water; Carry overrides from mantle
  bodyToll: 0.17,         // N
  bodyMass: 1.77,         // kg
  verticalCos: 0.5,       // min |up| to treat pull as lift
  feelGrips: true,
  feelCap: 1.5,           // N
  feelTau: 0.1,           // s
  feelBrace: true,
  haulDone: 0.12,         // m
  haulMax: 15,            // s
  haulMin: 0.02,          // m
  haulLead: 0.04,         // m
  reelHold: 3,            // s
};

export const CLAIM_TIERS = { idle: 0, attend: 1, stroke: 2, reflex: 3, mode: 4, held: 5 };

export function claimWins(owner, tier, T = CLAIM_TIERS) {
  if (!(tier in T)) return false;
  return T[tier] >= (T[owner] ?? 0);
}

export function settleOwner(owner, busy) {
  return busy || owner === 'mode' ? owner : 'idle';
}

/* q: [x, y, z, w]; writes rotated v into out. */
export function rotate(q, v, out, inv = false) {
  const x = inv ? -q[0] : q[0], y = inv ? -q[1] : q[1], z = inv ? -q[2] : q[2], w = q[3];
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  out[0] = v[0] + w * tx + (y * tz - z * ty);
  out[1] = v[1] + w * ty + (z * tx - x * tz);
  out[2] = v[2] + w * tz + (x * ty - y * tx);
  return out;
}

/* Support distance along unit d; capsule/cylinder size is [halfHeight, r] along local y. */
export function supportDist(kind, size, q, d, tmp = [0, 0, 0]) {
  const l = rotate(q, d, tmp, true);
  if (kind === 'sphere') return size[0];
  if (kind === 'box') return Math.abs(l[0]) * size[0] + Math.abs(l[1]) * size[1] + Math.abs(l[2]) * size[2];
  const ay = Math.abs(l[1]);
  if (kind === 'capsule') return size[1] + size[0] * ay;
  return size[1] * Math.sqrt(Math.max(0, 1 - ay * ay)) + size[0] * ay;
}

export function extent(kind, size) {
  if (kind === 'sphere') return 2 * size[0];
  if (kind === 'box') return 2 * Math.max(size[0], size[1], size[2]);
  if (kind === 'capsule') return 2 * (size[0] + size[1]);
  return 2 * Math.max(size[0], size[1]);
}

export function isSmall(kind, size, k = CARRY_KNOBS) { return extent(kind, size) < k.webCarryMax; }

const DIRS = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
  if (!x && !y && !z) continue;
  const l = Math.hypot(x, y, z);
  DIRS.push([x / l, y / l, z / l]);
}

/* Probes 26 directions; wedged when two opposing contacts have normal dot < wedgeDot. */
export function isWedged(center, kind, size, q, distance, k = CARRY_KNOBS, normals = null) {
  const found = normals ?? [], nrm = [0, 0, 0], tmp = [0, 0, 0];
  found.length = 0;
  for (const d of DIRS) {
    const r = supportDist(kind, size, q, d, tmp);
    const dist = distance(center[0] + d[0] * r, center[1] + d[1] * r, center[2] + d[2] * r, nrm);
    if (!(dist <= k.wedgeGap) || !Number.isFinite(nrm[0] + nrm[1] + nrm[2])) continue;
    // A grazing probe does not count as a pinch surface.
    if (nrm[0] * d[0] + nrm[1] * d[1] + nrm[2] * d[2] > -0.3) continue;
    for (const m of found) if (m[0] * nrm[0] + m[1] * nrm[1] + m[2] * nrm[2] < k.wedgeDot) return true;
    found.push([nrm[0], nrm[1], nrm[2]]);
  }
  return false;
}

export function onFloor(center, kind, size, q, distance, k = CARRY_KNOBS) {
  const down = [0, -1, 0], nrm = [0, 0, 0], r = supportDist(kind, size, q, down);
  const dist = distance(center[0], center[1] - r, center[2], nrm);
  return dist <= k.floorGap && nrm[1] > k.floorCos;
}

export function objectHold({ wedged = false, resting = false, weightInWater = 0 } = {}, k = CARRY_KNOBS) {
  if (wedged) return k.wedgeN;
  return resting ? k.floorMu * Math.max(0, weightInWater) : 0;
}

/* Returns { who: 'object' | 'body', why }; anchor in N, up = |pull · up|. */
export function whoMovesInWater({
  anchor = 0, wedged = false, resting = false, weightInWater = 0, up = 0, bodyOnFloor = true, objectMass = 0,
} = {}, k = CARRY_KNOBS) {
  const hold = objectHold({ wedged, resting, weightInWater }, k);
  if (anchor > 0 || wedged) {
    if (anchor > hold) return { who: 'object', why: 'anchored' };
    return { who: 'body', why: wedged ? 'wedged' : 'held harder' };
  }
  if (up > k.verticalCos) return weightInWater < k.bodyWeight ? { who: 'object', why: 'lighter' } : { who: 'body', why: 'heavier' };
  const tollO = resting ? k.floorMu * Math.max(0, weightInWater) : 0, tollB = bodyOnFloor ? k.bodyToll : 0;
  if (tollO !== tollB) return tollO < tollB ? { who: 'object', why: 'toll' } : { who: 'body', why: 'toll' };
  return objectMass <= k.bodyMass ? { who: 'object', why: 'mass' } : { who: 'body', why: 'mass' };
}

export function toLocalPoint(p, c, q, out) {
  const v = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  return rotate(q, v, out, true);
}

export function toWorldPoint(o, c, q, out) {
  rotate(q, o, out);
  out[0] += c[0]; out[1] += c[1]; out[2] += c[2];
  return out;
}

/* Clamps rest length within haulLead of chord so pinned body can't wind up spring. */
export function haulStep(ell, chord, speed, dt, k = CARRY_KNOBS) {
  const next = ell - Math.max(0, speed) * dt;
  return Math.min(Math.max(next, chord - k.haulLead, k.haulMin), Math.max(chord, k.haulMin));
}
