
export const PARA_KNOBS = {
  on: true,
  speed: 0.45,            // m/s. Matches JET_KNOBS.vJetMin
  ramp: 0.25,             // s
  apex: 0.15,             // m above launch
  climb: 1.1,             // Rise/run
  sideK: 1.5,
  coastT: 0.4,            // s. 0.34–0.42 from long glides
  sinkV: 0.12,            // m/s
  restH: 0.055,           // m above floor
  cutSlack: 0.03,         // m of approach left to the reaching arms
  overMax: 1.8,           // Multiple of flat distance
  clear: 0.13,            // m. Floor is exempt
  clearEnds: 0.15,        // m skipped at each course end
  apexStep: 0.03,         // m per try, up to apexMax above launch
  apexMax: 0.35,
  lean: 1.0,              // rad below course pitch
  align0: 0.3,            // Cosine at thrust onset
  align1: 0.8,            // Cosine at full thrust
  letGo: true,
  trailLift: 0.2,        // rad above level
  trailSpread: 0.2,       // rad
  paraDown: 0.35,         // rad below level
  paraSpeed: 0.25,        // m/s
  right: 1,               // Fraction of jet steering gain
  landNear: true,         // Require body clearance at touchdown so a high sealed tip cannot end the glide.
  landMax: 4,             // s
  landPlant: false,       // Stations near the roots can pop repeatedly during a turn.
  reachR: 0.4,            // m
  reachShare: 0.65,       // Blend fraction toward the target
  reachCos0: 0.0,         // cos at reach onset; reachCos1 at full reach
  reachCos1: 0.7,
  roam: true,             // Can skip near targets. Uses TRAVEL_KNOBS.hopMin.
  landR: 0.15,            // m
  upright: 0.7,           // Minimum Y of body up
};

/* Merged into the swim knobs. */
export const LAND_KNOBS = {
  land: true,
  aimK: 9,                // 1/s²
  aimMax: 0.4,            // m/s²
  sinkMax: 0.06,          // m/s
  sinkK: 12,              // 1/s
  touchH: 0.08,           // m below centroid
  touchSeals: 3,
  touchSpeed: 0.03,       // m/s
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

function unit(x, y, z, out) {
  const l = Math.hypot(x, y, z);
  if (!(l > 1e-9)) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return out;
}

/* Writes a unit course to `out` and returns flat distance in m. */
export function hopCourse(c, p, top, k = PARA_KNOBS, out = [0, 0, 0], v = null) {
  const dx = p[0] - c[0], dz = p[2] - c[2], flat = Math.hypot(dx, dz);
  const rise = k.climb * clamp((top - c[1]) / Math.max(1e-3, k.apex), 0, 1);
  if (!(flat > 1e-6)) { out[0] = 0; out[1] = rise > 0 ? 1 : 0; out[2] = 0; return 0; }
  const ux = dx / flat, uz = dz / flat;
  let ax = ux, az = uz;
  if (v && k.sideK > 0) {
    const sp = Math.max(0.1, Math.hypot(v[0], v[2])), g = (k.sideK * (v[2] * ux - v[0] * uz)) / sp;
    ax = ux + uz * g; az = uz - ux * g;
    const l = Math.hypot(ax, az);
    ax /= l; az /= l;
  }
  unit(ax, rise, az, out);
  return flat;
}

/* Matches hopCourse's vertical profile. `s` is horizontal distance in m. */
export function courseHeight(y0, top, s, k = PARA_KNOBS) {
  const gap = top - y0, c = Math.max(1e-3, k.climb), a = Math.max(1e-3, k.apex);
  if (!(gap > 0)) return y0;
  const s1 = Math.max(0, (gap - a) / c);
  if (s <= s1) return y0 + c * s;
  return top - Math.min(gap, a) * Math.exp((-c * (s - s1)) / a);
}

/* v in m/s and h in m. Touchdown limits the coast. */
export function coastLength(v, h, k = PARA_KNOBS) {
  if (!(v > 0)) return 0;
  const T = Math.max(0, h - k.restH) / Math.max(1e-3, k.sinkV), tau = Math.max(1e-3, k.coastT);
  return v * tau * (1 - Math.exp(-T / tau));
}

/* Returns 'passed' or 'coast' to cut thrust, or null to continue. */
export function hopCut(c, v, p, o, k = PARA_KNOBS) {
  let hx = p[0] - o[0], hz = p[2] - o[2];
  const hl = Math.hypot(hx, hz);
  if (!(hl > 1e-6)) return 'passed';
  hx /= hl; hz /= hl;
  const left = (p[0] - c[0]) * hx + (p[2] - c[2]) * hz;
  if (left <= 0) return 'passed';
  const along = v[0] * hx + v[2] * hz;
  return left - k.cutSlack <= coastLength(along, c[1] - p[1], k) ? 'coast' : null;
}

/* Preserve vertical courses because they have no pitch plane. */
export function poseDir(d, lean, out = [0, 0, 0]) {
  const f = Math.hypot(d[0], d[2]);
  if (!(f > 1e-6)) { out[0] = d[0]; out[1] = d[1]; out[2] = d[2]; return out; }
  const p = Math.atan2(d[1], f) - lean, c = Math.cos(p);
  out[0] = (d[0] / f) * c; out[1] = Math.sin(p); out[2] = (d[2] / f) * c;
  return out;
}

/* Returns a travel vector. The arms point opposite it. */
export function trailVec(o, p, k = PARA_KNOBS, out = [0, 0, 0]) {
  const dx = p[0] - o[0], dz = p[2] - o[2], l = Math.hypot(dx, dz), c = Math.cos(k.trailLift), s = Math.sin(k.trailLift);
  if (!(l > 1e-6)) { out[0] = 0; out[1] = 1; out[2] = 0; return out; }
  out[0] = (dx / l) * c; out[1] = -s; out[2] = (dz / l) * c;
  return out;
}

/* `bear` is a unit [x, z]. Writes the arm aim and returns blend weight 0–1. */
export function paraAim(rp, d, p, left, bear, k = PARA_KNOBS, out = [0, 0, 0]) {
  const l = Math.hypot(d[0], d[2]), c = Math.cos(k.paraDown), s = Math.sin(k.paraDown);
  let ax, az;
  if (l > 1e-6) { ax = d[0] / l; az = d[2] / l; } else { ax = bear[0]; az = bear[1]; }
  const bx = ax * c, by = -s, bz = az * c;
  const near = 1 - smoothstep(0, Math.max(1e-3, k.reachR), left);
  const face = smoothstep(k.reachCos0, k.reachCos1, ax * bear[0] + az * bear[1]);
  const w = clamp(k.reachShare, 0, 1) * near * face;
  if (!(w > 0)) { out[0] = bx; out[1] = by; out[2] = bz; return 0; }
  const tx = p[0] - rp[0], ty = p[1] - rp[1], tz = p[2] - rp[2], tl = Math.hypot(tx, ty, tz);
  if (!(tl > 1e-6)) { out[0] = bx; out[1] = by; out[2] = bz; return 0; }
  unit(bx + (tx / tl - bx) * w, by + (ty / tl - by) * w, bz + (tz / tl - bz) * w, out);
  return w;
}

/* Writes touchdown acceleration in m/s² and returns predicted lateral miss in m. */
export function landAim(c, v, p, n, damp, k = LAND_KNOBS, out = [0, 0, 0]) {
  const vn = v[0] * n[0] + v[1] * n[1] + v[2] * n[2], rn = (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] + (p[2] - c[2]) * n[2], tau = 1 / Math.max(1e-3, damp);
  let ex = p[0] - c[0] - rn * n[0] - (v[0] - vn * n[0]) * tau, ey = p[1] - c[1] - rn * n[1] - (v[1] - vn * n[1]) * tau, ez = p[2] - c[2] - rn * n[2] - (v[2] - vn * n[2]) * tau;
  const miss = Math.hypot(ex, ey, ez), a = k.aimK * miss, f = a > k.aimMax ? k.aimMax / a : 1;
  ex *= k.aimK * f; ey *= k.aimK * f; ez *= k.aimK * f;
  const brake = clamp(k.sinkK * (-vn - k.sinkMax), 0, 2 * k.aimMax);
  out[0] = ex + n[0] * brake; out[1] = ey + n[1] * brake; out[2] = ez + n[2] * brake;
  return miss;
}

export function dropCourse(c, floorY, k = PARA_KNOBS) {
  return { land: [c[0], floorY + k.restH, c[2]], up: [0, 1, 0], down: k.paraDown };
}

export function scoreLanding(c, p, upY, flippedEver, k = PARA_KNOBS) {
  const err = Math.hypot(c[0] - p[0], c[2] - p[2]);
  const upright = upY > k.upright && !flippedEver;
  return { err, upright, on: err <= k.landR, passed: upright && err <= k.landR };
}

/* `rand()` returns 0–1, `keep` holds [x, z, r] discs, and null means no target fits. */
export function pickTarget(c, rand, { lo = 0.4, hi = 0.8, tank, panelX, panelT, margin = 0.15, keep = [], ok = null, tries = 200 } = {}) {
  const side = panelX == null ? 0 : Math.sign(c[0] - panelX) || -1;
  // Hold the sampled distance across bearings so nearby glass does not bias every hop short.
  let d = lo + rand() * (hi - lo);
  for (let i = 0; i < tries; i++) {
    if (i && i % 20 === 0) d = Math.max(lo, d * 0.93);
    const th = rand() * 2 * Math.PI, x = c[0] + Math.cos(th) * d, z = c[2] + Math.sin(th) * d;
    if (side && (x - panelX) * side < panelT / 2 + margin) continue;
    if (tank.w / 2 - Math.abs(x) < margin || tank.d / 2 - Math.abs(z) < margin) continue;
    if (keep.some(([kx, kz, r]) => Math.hypot(x - kx, z - kz) < r) || (ok && !ok(x, z))) continue;
    return [x, 0, z];
  }
  return null;
}
