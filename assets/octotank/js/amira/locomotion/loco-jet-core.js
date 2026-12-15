
export const JET_KNOBS = {
  jetUrgency: 0.85,
  vJetMin: 0.45,          // m/s (45.3 cm/s mean in A. aculeatus, Huffard 2006)
  vJetMax: 1.0,           // m/s (70.1 cm/s in A. aculeatus, Huffard 2006, and 100 cm/s in O. vulgaris, Wells 1990)
  jetKv: 6,               // 1/s
  jetMaxN: 5.3,           // N. About 6 m/s² at 0.89 kg
  jetMeters: 3,           // m per full oxygen debt
  jetRecover: 30,         // s. Recovery after a jet is unmeasured
  jetReady: 0.5,          // Fraction of full oxygen debt
  jetRest: 3,             // s before another jet may start
  jetMaxT: 6,             // s
  jetHz: 1.5,             // Hz. Pulse rate and depth are unmeasured in octopus
  jetDepth: 0.06,
  jetSpread: 0.35,        // rad
  trailStiff: 1,          // Fraction of stiffBehind
  trailTip: 0.1,
  jetStop: 0.15,          // m of clearance in addition to jetCoast × coast distance
  jetCoast: 0.5,
  jetTouch: 0.01,         // m at 'touch' cutoff
  jetAlign0: 0.3,         // cos at thrust onset; jetAlign1 at full thrust
  jetAlign1: 0.8,
  alignK: 30,             // 1/s²; alignD is 1/s
  alignD: 8,
  jetDome: 0.2,           // Fraction of righting retained so the mantle can steer level
  spreadDown: 0.5,        // rad below level
  spreadSpeed: 0.2,       // m/s
  landGap: 0.1,           // m from crown to floor, when under landSpeed (m/s)
  landSpeed: 0.12,
  landMax: 10,            // s
  adriftR: 0.2,           // m clear of everything, with no anchor, for adriftT s
  adriftT: 1.5,
  swimMin: 0.05,          // m/s (10.8 cm/s mean and 20.2 cm/s max, Huffard 2006)
  swimMax: 0.2,
  swimDist: 0.6,          // m
  swimDebt: 0.3,          // Fraction of jet debt/m
  swimDepth: 0.03,
};

/* Squid inform the pulse and glide model. Octopus timing and drag are unmeasured. */
export const PULSE_KNOBS = {
  pulse: true,
  pulseHz: 1.2,           // Hz, the minimum rate; 0.6–2 on the dial
  pulseShare: 0.35,       // Fraction of the cycle
  pulseSwell: 1,          // Fraction of squeeze travel beyond rest
  pulseStroke: 0.08,      // Fraction of body volume (one-quarter of a one-third cavity)
  funnelR: 0.0045,        // m. Mirrors siphonTip in body-parts.js
  pulseStart: 1.4,        // Pulse equivalents of breathStart and breathFull
  pulseFull: 0.6,
  pulseShow: 1,           // Visual scale. 1 is real size
  pulseAccelMax: 6,       // m/s²: jetMaxN over 0.89 kg
  pulseExtraMax: 0.5,     // m/s². Correction from the preceding coast
  cdJet: 0.4,             // Mantle-first drag coefficient; cdSwim is head-first
  cdSwim: 0.6,
  entrainAlong: 0.2,      // Fraction of body mass. Broadside uses the mantle's addedMass
  dragLin: 0.05,          // 1/s
  rho: 1025,              // kg/m³, seawater
  pulseLift: true,
  webShare: 0.3,          // Fraction of cycle lift at full arm stroke
  liftHoldV: 0.05,        // m/s
};

export const FEW_KNOBS = {
  fewHaste: 2,
  fewOverlap: 0.15,       // s
  dabTime: 0.6,           // s
  dabTilt: 0.25,          // rad
  dabSeek: 1.2,           // s
  hopMinT: 0.2,           // s
};

export function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

export class OxygenDebt {
  constructor(k = JET_KNOBS) { this.k = k; this.debt = 0; this.restT = Infinity; this.jetting = false; }
  get ready() { return !this.jetting && this.debt <= this.k.jetReady && this.restT >= this.k.jetRest; }
  get spent() { return this.debt >= 1; }
  start() {
    if (!this.ready) return false;
    this.jetting = true;
    return true;
  }
  /* `cost` scales debt per meter relative to a jet. */
  add(meters, cost = 1) {
    if (Number.isFinite(meters) && meters > 0) this.debt = Math.min(1, this.debt + (meters * cost) / this.k.jetMeters);
    return this.spent;
  }
  owe(x) {
    if (Number.isFinite(x) && x > 0) this.debt = Math.min(1, this.debt + x);
    return this.spent;
  }
  end() { if (this.jetting) { this.jetting = false; this.restT = 0; } }
  tick(dt) {
    if (!(dt > 0) || this.jetting) return;
    this.debt = Math.max(0, this.debt - dt / this.k.jetRecover);
    this.restT += dt;
  }
}

export function jetSpeed(urgency, k = JET_KNOBS) {
  const u = clamp((urgency - k.jetUrgency) / Math.max(1e-6, 1 - k.jetUrgency), 0, 1);
  return k.vJetMin + (k.vJetMax - k.vJetMin) * u;
}

export function swimSpeed(urgency, k = JET_KNOBS) { return k.swimMin + (k.swimMax - k.swimMin) * clamp(urgency, 0, 1); }

/* Returns N. M is in kg and drag is in 1/s. */
export function jetThrust(M, drag, vJet, vAlong, k = JET_KNOBS) {
  const F = M * k.jetKv * (vJet - (Number.isFinite(vAlong) ? vAlong : 0)) + M * drag * vJet;
  return Number.isFinite(F) ? clamp(F, 0, k.jetMaxN) : 0;
}

/* Returns m/s². `d` is unit length, `side` is 1/s, and `sink` is net weight/kg.
`pull` is m/s² or null. `level` keeps only the steer's level part off courseNormal(d). */
export function swimThrust(d, v, vWant, drag, sink, { kv, side, aMax }, gate = 1, lift = 1, out = [0, 0, 0], pull = null, level = false) {
  const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2], fwd = Math.max(0, kv * (vWant - along) + drag * vWant) * gate, sg = side * gate;
  out[0] = d[0] * fwd - sg * (v[0] - along * d[0]);
  out[1] = d[1] * fwd - sg * (v[1] - along * d[1]) + sink * lift;
  out[2] = d[2] * fwd - sg * (v[2] - along * d[2]);
  if (pull) { out[0] += pull[0] * gate; out[1] += pull[1] * gate; out[2] += pull[2] * gate; }
  if (level) {
    const n = courseNormal(d, _n), e = out[0] * n[0] + out[1] * n[1] + out[2] * n[2];
    out[0] -= e * n[0]; out[2] -= e * n[2]; out[1] = 0;
  }
  const l = Math.hypot(out[0], out[1], out[2]);
  if (!Number.isFinite(l)) { out[0] = 0; out[1] = 0; out[2] = 0; }
  else if (l > aMax) { const f = aMax / l; out[0] *= f; out[1] *= f; out[2] *= f; }
  return out;
}

const _n = [0, 0, 0];

/* Upward unit normal in the course's vertical plane, or zero for a vertical course. */
export function courseNormal(d, out = [0, 0, 0]) {
  const x = -d[1] * d[0], y = 1 - d[1] * d[1], z = -d[1] * d[2], l = Math.hypot(x, y, z);
  if (!(l > 1e-4)) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return out;
}

/* Returns m/s². A is in m² and Meff includes entrained water in kg. */
export function waterDrag(v, Cd, A, Meff, k = PULSE_KNOBS) {
  const s = Math.max(0, v);
  const a = (0.5 * k.rho * Cd * A * s * s) / Math.max(1e-6, Meff) + k.dragLin * s;
  return Number.isFinite(a) ? a : 0;
}

/* `along` and `side` are fractions of body mass for end-on and broadside travel. */
export function entrained(a, dir, along, side) {
  const c = a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2];
  return along + (side - along) * clamp(1 - c * c, 0, 1);
}

/* m². Exact for a convex shell, as hidden folds can count twice. */
export function frontalArea(P, faces, d) {
  let s = 0;
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f] * 3, b = faces[f + 1] * 3, c = faces[f + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    s += Math.abs((uy * vz - uz * vy) * d[0] + (uz * vx - ux * vz) * d[1] + (ux * vy - uy * vx) * d[2]);
  }
  return s / 4;
}

/* Undo Jolt's per-step soft-body velocity factor, 1 − c × dt. */
export function dampBack(c, dt) { return c > 0 && dt > 0 && c * dt < 1 ? c / (1 - c * dt) : 0; }

/* Returns Δv in m/s. Centers the coast around `vWant` and adds drag during the squeeze. */
export function pulseImpulse(v, vWant, drag, period, share, vMax = Infinity) {
  const c = clamp(share, 0.05, 0.95), top = Math.min(vWant + ((1 - c) * Math.max(0, drag(vWant)) * period) / 2, vMax);
  const dv = top - v + c * period * Math.max(0, drag((Math.max(0, v) + top) / 2));
  return Number.isFinite(dv) ? Math.max(0, dv) : 0;
}

/* Squeeze impulse is ρV²/(A × t). Raise frequency when the stroke volume caps V. */
export function pulseRate(F, vol, k = PULSE_KNOBS) {
  const A = Math.PI * k.funnelR * k.funnelR, flux = Math.sqrt(Math.max(0, F) * A * clamp(k.pulseShare, 0.05, 0.95) / k.rho), Vmax = k.pulseStroke * vol;
  const hz = Math.max(k.pulseHz, Vmax > 0 ? flux / Vmax : 0);
  return Number.isFinite(hz) ? clamp(hz, 0.1, 10) : k.pulseHz;
}

/* J in N·s, period in s, and vol in m³. */
export function strokeDepth(J, period, vol, k = PULSE_KNOBS) {
  const A = Math.PI * k.funnelR * k.funnelR, t = clamp(k.pulseShare, 0.05, 0.95) * period, V = Math.sqrt(Math.max(0, J) * A * t / k.rho);
  const d = Math.min(V, k.pulseStroke * vol) / Math.max(1e-9, vol * (0.5 + 0.5 * clamp(k.pulseSwell, 0, 1)));
  return Number.isFinite(d) ? d : 0;
}

/* Phase wraps. Opening is 1 at squeeze start and 0 at squeeze end. */
export function refillOpen(p, share) {
  const c = clamp(share, 0.05, 0.95), q = p - Math.floor(p);
  return q < c ? (1 + Math.cos((Math.PI * q) / c)) / 2 : (1 - Math.cos((Math.PI * (q - c)) / (1 - c))) / 2;
}

/* Invert the measured transfer at the pulse frequency to compensate for arm lag. */
export class PumpTune {
  constructor() { this.reset(); }
  reset() { this.gain = 1; this.lead = 0; this.H = null; this.drop(); }
  drop() { this.q = -1; this._clear(); }
  _clear() { this.cr = this.ci = this.cs = this.yr = this.yi = this.ys = this.er = this.ei = 0; this.n = 0; }
  /* `q` is the pulse count. Command `c` and measured swing `y` are in rad. */
  sample(q, phase, c, y, k) {
    if (q !== this.q) { if (this.n >= 20) this._learn(k); this._clear(); this.q = q; }
    if (!Number.isFinite(y) || !Number.isFinite(c)) return;
    const t = 2 * Math.PI * phase, co = Math.cos(t), si = Math.sin(t);
    this.cr += c * co; this.ci -= c * si; this.cs += c; this.yr += y * co; this.yi -= y * si; this.ys += y; this.er += co; this.ei -= si; this.n++;
  }
  _learn(k) {
    const n = this.n, mc = this.cs / n, my = this.ys / n;
    const cr = this.cr - mc * this.er, ci = this.ci - mc * this.ei, yr = this.yr - my * this.er, yi = this.yi - my * this.ei, cm = cr * cr + ci * ci;
    if (!(cm > 1e-8)) return;
    // Weighted least squares gives quiet pulses less influence.
    const a = clamp(k.pumpLearn, 0, 1), H = (this.H ??= [0, 0, 0]);
    H[0] = H[0] * (1 - a) + yr * cr + yi * ci; H[1] = H[1] * (1 - a) + yi * cr - yr * ci; H[2] = H[2] * (1 - a) + cm;
    this.apply(H[0] / H[2], H[1] / H[2], k);
  }
  apply(re, im, k) {
    const m = Math.hypot(re, im), lag = -Math.atan2(im, re) / (2 * Math.PI);
    this.gain = m > 0 ? clamp(1 / m, 1, k.pumpGainMax) : k.pumpGainMax;
    this.lead = clamp(lag, 0, k.pumpLeadMax);
  }
}

/* Phase [0, pulseShare) squeezes and the rest refills. */
export class PulseClock {
  constructor(k = PULSE_KNOBS) { this.k = k; this.reset(); }

  /* Start at rest volume, or at the end of refill for an immediate escape squeeze. */
  reset(now = false) {
    const c = clamp(this.k.pulseShare, 0.05, 0.95), e0 = this._e0();
    this.phase = now ? 1 - 1e-9 : c + (1 - c) * (Math.acos(clamp(1 - 1 / (1 - e0), -1, 1)) / Math.PI);
    this.hz = this.k.pulseHz; this.dv = 0; this.depth = 0; this.squeezes = 0;
    this.dvY = 0; this.dvW = 0; this.outY = 0; this.outW = 0;
    this.nY = [0, 0, 0]; this.nW = [0, 0, 0]; this.dG = [0, 0, 0];
  }

  _e0() { return 0.5 - 0.5 * clamp(this.k.pulseSwell, 0, 1); }

  _win(a, b) {
    const c = clamp(this.k.pulseShare, 0.05, 0.95);
    a = clamp(a, 0, c); b = clamp(b, 0, c);
    return (Math.cos((Math.PI * a) / c) - Math.cos((Math.PI * b) / c)) / 2;
  }

  _winArm(a, b) {
    const c = clamp(this.k.pumpClose ?? 0.4, 0.05, 0.95);
    a = clamp(a, 0, c); b = clamp(b, 0, c);
    return (Math.cos((Math.PI * a) / c) - Math.cos((Math.PI * b) / c)) / 2;
  }

  /* Returns forward Δv (m/s), writes squeeze lift to outY, and writes delayed arm lift to outW. */
  tick(dt, plan, planW = null) {
    if (!(dt > 0)) return 0;
    const p0 = this.phase;
    let p1 = p0 + dt * this.hz, out = 0, y = 0, wrap = false;
    if (p1 >= 1) {
      const w0 = this._win(this.phase, 1);
      out += this.dv * w0; y += this.dvY * w0;
      this.squeezes++;
      const hz = this.hz, dv = plan ? plan(this) : 0;
      this.dv = Number.isFinite(dv) ? Math.max(0, dv) : 0;
      if (!(this.dvY >= 0)) this.dvY = 0;
      // Run time after rollover at the new squeeze rate.
      p1 = Math.min(this.hz === hz ? p1 - 1 : ((p1 - 1) / hz) * this.hz, 0.999);
      const w1 = this._win(0, p1);
      out += this.dv * w1; y += this.dvY * w1;
      wrap = true;
    } else { const w = this._win(this.phase, p1); out = this.dv * w; y = this.dvY * w; }
    this.phase = p1;
    this.outY = y;
    let wy = 0;
    if (planW || this.dvW > 0) {
      const a0 = p0 - (this.k.pumpLag ?? 0), a = a0 - Math.floor(a0), b = a + (wrap ? p1 + 1 : p1) - p0;
      if (b >= 1) {
        wy += this.dvW * this._winArm(a, 1);
        const w = planW ? planW(this) : 0;
        this.dvW = w > 0 ? w : 0;
        wy += this.dvW * this._winArm(0, b - 1);
      } else wy = this.dvW * this._winArm(a, b);
    }
    this.outW = wy;
    return out;
  }

  get squeezing() { return this.phase < clamp(this.k.pulseShare, 0.05, 0.95); }

  get stroking() {
    const a = this.phase - (this.k.pumpLag ?? 0);
    return this.dvW > 0 && a - Math.floor(a) < clamp(this.k.pumpClose ?? 0.4, 0.05, 0.95);
  }

  /* 0 fully drawn in, 1 fully squeezed out. */
  get exhale() {
    const c = clamp(this.k.pulseShare, 0.05, 0.95), e0 = this._e0(), p = this.phase;
    if (p < c) return e0 + (1 - e0) * (1 - Math.cos((Math.PI * p) / c)) / 2;
    return 1 - (1 - e0) * (1 - Math.cos((Math.PI * (p - c)) / (1 - c))) / 2;
  }

  /* Funnel outflow fraction, 0–1. */
  get outflow() {
    const c = clamp(this.k.pulseShare, 0.05, 0.95);
    return this.phase < c ? Math.sin((Math.PI * this.phase) / c) : 0;
  }
}

/* Returns rad/s². Damping leaves spin about the unit axis alone. */
export function steerAlpha(a, d, w, k, out) {
  let x = a[1] * d[2] - a[2] * d[1], y = a[2] * d[0] - a[0] * d[2], z = a[0] * d[1] - a[1] * d[0];
  const s = Math.hypot(x, y, z), c = a[0] * d[0] + a[1] * d[1] + a[2] * d[2], th = Math.atan2(s, c);
  if (s > 1e-9) { x /= s; y /= s; z /= s; }
  else if (c < 0) {
    // Choose a perpendicular turn axis when opposite vectors give a zero cross product.
    x = Math.abs(a[1]) < 0.9 ? -a[2] : 0; y = Math.abs(a[1]) < 0.9 ? 0 : a[2]; z = Math.abs(a[1]) < 0.9 ? a[0] : -a[1];
    const l = Math.hypot(x, y, z) || 1;
    x /= l; y /= l; z /= l;
  } else { x = 0; y = 0; z = 0; }
  const wa = w[0] * a[0] + w[1] * a[1] + w[2] * a[2];
  out[0] = k.alignK * th * x - k.alignD * (w[0] - wa * a[0]);
  out[1] = k.alignK * th * y - k.alignD * (w[1] - wa * a[1]);
  out[2] = k.alignK * th * z - k.alignD * (w[2] - wa * a[2]);
  return out;
}

/* Separate yaw from pitch so equal pitches stay level through a turn. */
export function yawPitchAlpha(a, d, w, k, out) {
  const fa = Math.hypot(a[0], a[2]), fd = Math.hypot(d[0], d[2]);
  if (!(fa > 1e-6) || !(fd > 1e-6)) return steerAlpha(a, d, w, k, out);
  let yaw = Math.atan2(d[0], d[2]) - Math.atan2(a[0], a[2]);
  if (yaw > Math.PI) yaw -= 2 * Math.PI; else if (yaw < -Math.PI) yaw += 2 * Math.PI;
  const pitch = Math.atan2(d[1], fd) - Math.atan2(a[1], fa), rx = -a[2] / fa, rz = a[0] / fa;
  const wa = w[0] * a[0] + w[1] * a[1] + w[2] * a[2];
  out[0] = k.alignK * pitch * rx - k.alignD * (w[0] - wa * a[0]);
  out[1] = k.alignK * yaw - k.alignD * (w[1] - wa * a[1]);
  out[2] = k.alignK * pitch * rz - k.alignD * (w[2] - wa * a[2]);
  return out;
}

/* Use the mass centroid so the steering acceleration applies zero net force. */
export function steerAccel(P, m, n, alpha, out) {
  let M = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) { const w = m[i]; M += w; cx += w * P[i * 3]; cy += w * P[i * 3 + 1]; cz += w * P[i * 3 + 2]; }
  if (!(M > 0)) { out.fill(0, 0, n * 3); return out; }
  cx /= M; cy /= M; cz /= M;
  const ax = alpha[0], ay = alpha[1], az = alpha[2];
  for (let i = 0; i < n; i++) {
    const rx = P[i * 3] - cx, ry = P[i * 3 + 1] - cy, rz = P[i * 3 + 2] - cz;
    out[i * 3] = ay * rz - az * ry; out[i * 3 + 1] = az * rx - ax * rz; out[i * 3 + 2] = ax * ry - ay * rx;
  }
  return out;
}

/* Mutates vertical acceleration. The righting dome has zero net force. */
export function domeCancel(dome, righting, keep, acc) {
  const g = -(1 - clamp(keep, 0, 1)) * righting;
  if (!g) return acc;
  for (let i = 0; i < dome.length; i++) acc[i * 3 + 1] += g * dome[i];
  return acc;
}

export function adrift(st, dist, anchors, dt, k = JET_KNOBS) {
  st.t = anchors === 0 && Number.isFinite(dist) && dist > k.adriftR ? st.t + dt : 0;
  return st.t >= k.adriftT;
}

export function stopDistance(v, drag, k = JET_KNOBS) { return k.jetStop + k.jetCoast * Math.max(0, v) / Math.max(1e-3, drag); }

/* Traces along unit `d`. Returns hit distance or Infinity for no hit. */
export function rayHit(distance, p, d, range, skin = 0.004, nrm = [0, 0, 0]) {
  let s = 0;
  for (let it = 0; it < 64 && s <= range; it++) {
    const r = distance(p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s, nrm);
    if (!Number.isFinite(r)) return Infinity;
    if (r <= skin) return s;
    s += Math.max(r, 0.004);
  }
  return Infinity;
}

const VOLUNTARY = new Set(['full', 'blocked', 'help', 'long']);

/* Delay voluntary release until the partner has planted for fewOverlap seconds. */
export function overlapHolds(why, partnerPlantedT, k = FEW_KNOBS) {
  return VOLUNTARY.has(why) && !(partnerPlantedT >= k.fewOverlap);
}
