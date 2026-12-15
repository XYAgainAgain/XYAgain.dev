
export const LOCO_KNOBS = {
  enabled: true,
  wander: true,
  speedCalm: 0.05,        // m/s; measured crawl means 7.3 and 9 cm/s
  speedHurried: 0.19,     // m/s; measured crawl peak 21.3 cm/s
  arriveR: 0.08,          // m
  wallStandoff: 0.06,     // m the crown stays off a wall; added to arriveR for a place up a wall
  capCalm: 2.7,           // N per planted arm; 1.77× the 0.5 kg caps for 0.89 kg
  capHurried: 8.9,        // N per planted arm
  capHaul: 14,
  anchorSafety: 0.6,
  helpMin: 0.25,
  toneK: 0,               // 1/s²
  yawGain: 4,
  yawMax: 0.05,           // m; cap scales the measured 0.2 N/cm at 0.5 kg to body mass
  // Uncommanded yaw uses a whole-body couple.
  feetCouple: true,
  feetGain: 1,            // 1/s
  feetRate: 1,            // rad/s
  feetEase: 0.2,          // s
  feetAccel: 4,           // rad/s²
  stallShare: 0.2,
  stallT: 1.5,            // s
  stallPull: 4,           // s
  stallGiveUp: 10,        // s
  stallTau: 0.3,          // s
  footArc: 0.18,          // m from the arm base
  footBias: 0.3,
  footTol: 0.08,          // m along the arm
  footPress: 0.5,         // Share of local radius pressed into the surface.
  seekMax: 2.5,           // s
  seekCool: 0.8,          // s
  hazardBase: 5,          // 1/s
  steer: 1,
  pushersCalm: 3,
  pushersHurried: 4,
  crowdFall: 0.25,
  extend: 0.95,
  leadMax: 0.06,          // m of spring lead allowed before it winds up against a blockage
  anchorGrace: 0.3,       // s without a sealed segment
  strokeMax: 8,           // s
  recoverCalm: 0.5,       // Stretch ratio/s
  recoverHurried: 1.0,
  recoverMax: 2.5,        // s
  recoverTol: 0.03,
  floorCos: 0.7,
  climbSin: 0.42,
  stationN: 0.9,          // N
  stations: 3,
  stationRate: 0,         // 1/s
  stationMax: 30,         // s
  stationLinger: 1,       // s after the turn
  stationCalmCmd: true,
  stationCalmZero: true,
  stationFirm: true,      // Firm feet persist until slip.
  stationSlip: 0.25,      // m from the original anchor
  stanceN: 2.7,           // N per patch
  stanceSpeed: 0.01,      // m/s
  stanceSettle: 0.5,      // s
  restRide: true,         // Free arms follow the body one-way before stance.
  restBrace: true,        // Bracing arms drape, then hold shape two-way once settled.
  braceFeelers: 1,
  braceGrips: true,       // Uncommanded grips keep bracing.
  braceSpeed: 0.01,       // m/s
  braceSpin: 0.15,        // rad/s
  braceTau: 0.3,          // s
  stanceYield: 1,         // s to relax into support; 0 pins the brace
  turnCap: 2.7,           // N per station
  turnFreeCoupled: 0.5,
  pairWeights: [0.3, 0.5, 1.0, 0.9, 0.9, 1.0, 0.5, 0.3],   // per arm
  wanderMin: 8,           // s
  wanderMax: 20,
  wanderUrgency: 0.25,
  dwellMin: 3,            // s
  dwellMax: 8,
  glassShare: 0.3,
  glassLo: 0.1,           // m
  glassHi: 0.6,
  recruit: true,
  recruitEvery: 0.25,     // s
  keepBonus: 0.2,
  tenureMin: 1,           // s
  resumeWindow: 2,        // s
  strokeStagger: 0.15,    // s
  recruitJitter: 0.05,    // s, exponential mean
  restInitiative: 0.4,    // Share of the usual wander rate; reach is independent.
  feelers: 1,
  curiosityWeight: { food: 1, toy: 0.9, slick: 0.9, rock: 0.8, spoiled: 0.5, glass: 0.2, floor: 0.2, sand: 0.2, wall: 0.2, lid: 0.2, self: 0, noxious: 0 },
  breakSalience: 0.6,     // novelty × curiosityWeight
  breakMax: 3,            // s
  breakRate: 2,           // breaks/min
  breakHold: 0.5,         // s; 0 keeps the idle aim
  strokeSpan: 1.45,       // Root-to-foot stretch ratio; 0 leaves release to the pop.
  strokeFade: 0.2,        // s; 0 cuts the spring in one tick
  restQuiet: true,
  sleepyLong: 20,         // s
  sleepyWake: 60,         // s
};

export const ROLE = { idle: 0, seek: 1, planted: 2, recover: 3, station: 4, busy: 5, cool: 6 };
export const ROLE_NAMES = ['idle', 'seek', 'planted', 'recover', 'station', 'busy', 'cool'];

export function lerp(a, b, t) { return a + (b - a) * t; }
export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
export function wrap(a) { return a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI)); }

/* Writes the target and unit line into `out` and `u`, returns chord length. */
export function springTarget(p, A, ell, out, u, n = null) {
  let ux = p[0] - A[0], uy = p[1] - A[1], uz = p[2] - A[2];
  const c = Math.hypot(ux, uy, uz);
  if (c > 1e-9 && Number.isFinite(c)) { ux /= c; uy /= c; uz /= c; }
  else if (n && Math.hypot(n[0], n[1], n[2]) > 1e-9) { const l = Math.hypot(n[0], n[1], n[2]); ux = n[0] / l; uy = n[1] / l; uz = n[2] / l; }
  else { ux = 0; uy = 1; uz = 0; }
  u[0] = ux; u[1] = uy; u[2] = uz;
  out[0] = A[0] + ux * ell; out[1] = A[1] + uy * ell; out[2] = A[2] + uz * ell;
  return Number.isFinite(c) ? c : 0;
}

/* Positive pushes off the hold; negative pulls toward it. */
export function strokeRate(v, u) { return v[0] * u[0] + v[1] * u[1] + v[2] * u[2]; }

export function ellMax(len0, lamMax, seg, extend = LOCO_KNOBS.extend) {
  let s = 0;
  for (let j = 0; j <= seg && j < len0.length; j++) s += len0[j] * lamMax[j];
  return extend * s;
}

export function segAtArc(arc0, s) {
  let j = 0;
  while (j < arc0.length - 2 && s >= arc0[j + 1]) j++;
  return j;
}

/* Returns horizontal distance and writes unit direction to `d`, zero if degenerate. */
export function flatDir(c, t, d) {
  const dx = t[0] - c[0], dz = t[2] - c[2], l = Math.hypot(dx, dz);
  if (l > 1e-6 && Number.isFinite(l)) { d[0] = dx / l; d[1] = 0; d[2] = dz / l; return l; }
  d[0] = 0; d[1] = 0; d[2] = 0;
  return Number.isFinite(l) ? l : 0;
}

/* `distance(x, y, z, normalOut)` supplies signed distance and an outward unit normal. */
export function footTarget(root, n, d, k, out, distance = null, nrm = [0, 1, 0]) {
  let fx = n[0] - k.footBias * d[0], fz = n[2] - k.footBias * d[2];
  const l = Math.hypot(fx, fz);
  if (!(l > 1e-6)) return null;
  fx /= l; fz /= l;
  out[0] = root[0] + fx * k.footArc; out[1] = root[1]; out[2] = root[2] + fz * k.footArc;
  if (distance) {
    for (let it = 0; it < 3; it++) {
      const s = distance(out[0], out[1], out[2], nrm);
      if (!Number.isFinite(s)) return null;
      if (Math.abs(s) < 1e-5) break;
      out[0] -= nrm[0] * s; out[1] -= nrm[1] * s; out[2] -= nrm[2] * s;
    }
  }
  return Number.isFinite(out[0] + out[1] + out[2]) ? out : null;
}

/* Sideways drift favors arms that push against it (Levy et al. 2015). */
export function usefulness(n, d, w = 1, lat = null, steer = 0) {
  const base = -(n[0] * d[0] + n[2] * d[2]);
  return w * (lat ? base + steer * (n[0] * lat[0] + n[2] * lat[2]) : base);
}

export function wantPushers(urgency, k = LOCO_KNOBS) { return Math.round(lerp(k.pushersCalm, k.pushersHurried, clamp(urgency, 0, 1))); }

export function crowd(active, want, fall = LOCO_KNOBS.crowdFall) { return active < want ? 1 : Math.pow(fall, active - want + 1); }

/* Returns a stroke-start rate in 1/s. */
export function hazard(urgency, use, crowdF, k = LOCO_KNOBS, widen = false) {
  const h = k.hazardBase * clamp(urgency, 0, 1) * Math.max(0, use) * crowdF;
  return widen ? 2 * h : h;
}

/* `rng.next()` is uniform on [0, 1). */
export function fires(rng, h, dt) { return h > 0 && rng.next() < 1 - Math.exp(-h * dt); }

/* Seat 2 is locked; lowering `want` alone does not evict seat 1. */
export function pickCrew(score, eligible, seat, want, keepBonus, out = [], able = null) {
  out.length = 0;
  const fresh = [], ok = (a) => eligible[a] && Number.isFinite(score[a]);
  for (let a = 0; a < score.length; a++) {
    if (seat[a] === 2 || (seat[a] === 1 && ok(a))) out.push(a);
    else if (seat[a] === 0 && ok(a)) fresh.push(a);
  }
  fresh.sort((x, y) => score[y] - score[x] || x - y);
  let f = 0;
  while (out.length < want && f < fresh.length) out.push(fresh[f++]);
  while (f < fresh.length) {
    let w = -1;
    for (const a of out) if (seat[a] === 1 && (w < 0 || score[a] < score[w] || (score[a] === score[w] && a > w))) w = a;
    if (w < 0 || !(score[fresh[f]] > score[w] + (able && !able[w] ? 0 : keepBonus))) break;
    out[out.indexOf(w)] = fresh[f++];
  }
  return out.sort((x, y) => x - y);
}

/* `suspendedAt` is NaN while the assignment runs. */
export function suspendStep(suspendedAt, held, now, window) {
  if (!(suspendedAt === suspendedAt)) return held ? 'suspend' : 'keep';
  if (now - suspendedAt > window) return 'expire';
  return held ? 'wait' : 'resume';
}

export function curiosity(taste, novelty, weights = LOCO_KNOBS.curiosityWeight) {
  return (weights?.[taste] ?? 0) * clamp(Number.isFinite(novelty) ? novelty : 0, 0, 1);
}

/* `recent` holds break start times in seconds. */
export function breakAllowed({ score, active = false, recent = [], now = 0, lastHold = false, turnStation = false }, k = LOCO_KNOBS) {
  if (!(score >= k.breakSalience) || active || lastHold || turnStation || !(k.breakMax > 0)) return false;
  let n = 0;
  for (const t of recent) if (now - t < 60) n++;
  return n < k.breakRate;
}

/* Exponential wait from uniform `u` in [0, 1). */
export function strokeWait(u, mean) { return mean > 0 ? mean * -Math.log1p(-Math.min(u, 1 - 1e-12)) : 0; }

/* `along` is u · d, positive for a push. Null keeps the stroke. */
export function releaseReason({ ell, max, chord, along, helpMin, lostT, grace, t, tMax }) {
  if (lostT > grace) return 'lost';
  if (ell >= max) return 'full';
  if (chord >= max) return 'blocked';
  if (along < helpMin) return 'help';
  if (t > tMax) return 'long';
  return null;
}

export function surfaceMode(n, d, k = LOCO_KNOBS) {
  return n[1] > k.floorCos && Math.abs(d[1]) < k.climbSin ? 'push' : 'pull';
}

export function capFor(urgency, anchorForce, k = LOCO_KNOBS) {
  return Math.min(lerp(k.capCalm, k.capHurried, clamp(urgency, 0, 1)), k.anchorSafety * Math.max(0, anchorForce));
}

export function arrivedPlace(c, t, r, flat = true) {
  const dx = t[0] - c[0], dy = flat ? 0 : t[1] - c[1], dz = t[2] - c[2];
  return Math.hypot(dx, dy, dz) <= r;
}

/* Match object identity because toys share a taste tag. */
export function arrivedEpisode(episodes, entry) {
  if (!entry) return -1;
  for (let a = 0; a < episodes.length; a++) if (episodes[a] && episodes[a].toy === entry) return a;
  return -1;
}

export function arrivedFurniture(entries, count, entry) {
  if (!entry) return -1;
  for (let i = 0; i < count; i++) if (entries[i] === entry) return i;
  return -1;
}

/* Returns 0 moving, 1 widen, 2 try pulling, or 3 give up. */
export function stallStep(st, along, want, dt, k = LOCO_KNOBS) {
  if (!(want > 0) || !(dt > 0)) { st.t = 0; return 0; }
  st.ema += ((Number.isFinite(along) ? along : 0) - st.ema) * (1 - Math.exp(-dt / Math.max(1e-3, k.stallTau)));
  st.t = st.ema < k.stallShare * want ? st.t + dt : 0;
  return st.t >= k.stallGiveUp ? 3 : st.t >= k.stallPull ? 2 : st.t >= k.stallT ? 1 : 0;
}

/* Positive yaw turns from +x toward +z. */
export function yawTerm(rx, rz, eYaw, k, out) {
  const r = Math.hypot(rx, rz);
  out[0] = 0; out[1] = 0; out[2] = 0;
  if (!(r > 1e-6) || !Number.isFinite(eYaw)) return out;
  const m = clamp(k.yawGain * eYaw * r, -k.yawMax, k.yawMax);
  out[0] = (-rz / r) * m; out[2] = (rx / r) * m;
  return out;
}

/* Returns rad/s². */
export function feetTurn(eYaw, poseRate, rate, k) {
  const want = clamp(poseRate + k.feetGain * eYaw, -k.feetRate, k.feetRate);
  return clamp((want - rate) / Math.max(1e-3, k.feetEase), -k.feetAccel, k.feetAccel);
}

/* Caller neutralizes the raw acceleration. */
export function toneAccel(P, origin, rest, c0, c, F, driven, drivenArm, armMode, K, out) {
  out.fill(0);
  if (!(K > 0)) return out;
  const f = F.f, u = F.u, s = F.s;
  for (let d = 0; d < driven.length; d++) {
    if (armMode[drivenArm[d]] !== 0) continue;
    const i = driven[d] * 3, ox = rest[i] - c0[0], oy = rest[i + 1] - c0[1], oz = rest[i + 2] - c0[2];
    const tx = c[0] + ox * f[0] + oy * u[0] + oz * s[0], ty = c[1] + ox * f[1] + oy * u[1] + oz * s[1], tz = c[2] + ox * f[2] + oy * u[2] + oz * s[2];
    out[i] = K * (tx - P[i] - origin[0]); out[i + 1] = K * (ty - P[i + 1] - origin[1]); out[i + 2] = K * (tz - P[i + 2] - origin[2]);
  }
  return out;
}

/* Radians off the body axis, or NaN without a direction. */
export function crawlAngle(v, front) {
  const sp = Math.hypot(v[0], v[2]), fl = Math.hypot(front[0], front[2]);
  if (!(sp > 1e-6 && fl > 1e-6)) return NaN;
  return wrap(Math.atan2(v[2], v[0]) - Math.atan2(front[2], front[0]));
}
