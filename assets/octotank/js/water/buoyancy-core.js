// SI units; capsule and cylinder axes lie along local y (matches physics.js).

// Seawater, 35 PSU at 20 °C (kg/m³, Pa·s).
export const SEAWATER = { rho: 1025, mu: 1.08e-3 };
export const G = 9.81;

export const WATER_KNOBS = {
  surfaceY: 0.95,    // m; leaves headroom under 1.0 m lid
  floaters: 3,
  linearDrag: 1,
  angularDrag: 1,
  rolling: 0.02,     // floor rolling resistance (Jolt has none)
  floorY: 0,
  tint: true,
};

export const MATERIALS = {
  abs: { rho: 1060, label: 'ABS' },
  ps: { rho: 1030, label: 'polystyrene' },
  trimmed: { rho: 1025, label: 'trimmed neutral' },
  nylon: { rho: 1160, label: 'nylon' },
  pmma: { rho: 1190, label: 'acrylic' },
  pc: { rho: 1200, label: 'polycarbonate' },
  pvc: { rho: 1330, label: 'PVC' },
  granite: { rho: 2700, label: 'granite' },
  shell: { rho: 2750, label: 'shell' },
  pp: { rho: 900, label: 'polypropylene' },
  pe: { rho: 950, label: 'polyethylene' },
};

const SINKERS = [['abs', 0.5], ['nylon', 0.15], ['pmma', 0.15], ['pc', 0.1], ['pvc', 0.1]];

// Pass a dedicated `rng` stream so material picks don't shift toy placements.
export function assignMaterials(rng, count, { floaters = 0 } = {}) {
  const heavy = count >= 2 ? Math.round(count / 6) || 1 : 0;
  const neutral = count >= 3 ? Math.round(count / 6) || 1 : 0;
  const floats = Math.max(0, Math.min(count - heavy - neutral, Math.floor(floaters) || 0));
  const list = [];
  for (let i = 0; i < heavy; i++) list.push(i % 2 ? 'shell' : 'granite');
  for (let i = 0; i < neutral; i++) list.push(i % 2 ? 'trimmed' : 'ps');
  for (let i = 0; i < floats; i++) list.push(i % 2 ? 'pe' : 'pp');
  while (list.length < count) {
    let r = rng.next(), pick = SINKERS[0][0];
    for (const [name, w] of SINKERS) { if (r < w) { pick = name; break; } r -= w; }
    list.push(pick);
  }
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function volume(kind, size) {
  if (kind === 'box') return 8 * size[0] * size[1] * size[2];
  if (kind === 'sphere') return (4 / 3) * Math.PI * size[0] ** 3;
  const [h, r] = size;
  return Math.PI * r * r * 2 * h + (kind === 'capsule' ? (4 / 3) * Math.PI * r ** 3 : 0);
}

export function boundsSize(kind, size) {
  if (kind === 'box') return [2 * size[0], 2 * size[1], 2 * size[2]];
  if (kind === 'sphere') return [2 * size[0], 2 * size[0], 2 * size[0]];
  const [h, r] = size;
  return [2 * r, 2 * h + (kind === 'capsule' ? 2 * r : 0), 2 * r];
}

// Bounding-box projected area as Jolt's ApplyBuoyancyImpulse computes it.
export function joltArea(kind, size, ux, uy, uz) {
  const [sx, sy, sz] = boundsSize(kind, size);
  return Math.abs(ux) * sy * sz + Math.abs(uy) * sz * sx + Math.abs(uz) * sx * sy;
}

export const CD = { cube: 1.05, cylinderAxial: 0.85, cylinderCross: 0.68 };

// White's sphere Cd fit (Re ≤ 2×10⁵).
export function sphereCd(re) {
  const r = Math.max(re, 1e-9);
  return 24 / r + 6 / (1 + Math.sqrt(r)) + 0.4;
}

export const equivRadius = (V) => Math.cbrt((3 * V) / (4 * Math.PI));

// Unit flow (ux, uy, uz); uses crossflow independence.
export function dragCdA(kind, size, ux, uy, uz, re) {
  // Add Stokes term so creeping blunt toys settle.
  const visc = 24 / Math.max(re, 1e-9);
  if (kind === 'sphere') return sphereCd(re) * Math.PI * size[0] ** 2;
  if (kind === 'box') {
    const [a, b, c] = size;
    return (CD.cube + visc) * 4 * (b * c * Math.abs(ux) + a * c * Math.abs(uy) + a * b * Math.abs(uz));
  }
  const [h, r] = size, side = Math.sqrt(Math.max(0, 1 - uy * uy));
  const ends = kind === 'capsule' ? sphereCd(re) : CD.cylinderAxial + visc;
  return ends * Math.PI * r * r * (kind === 'capsule' ? 1 : Math.abs(uy)) + (CD.cylinderCross + visc) * 4 * r * h * side;
}

// Scales Cd·A by 1/A_jolt for Jolt's ApplyBuoyancyImpulse.
export function joltLinearDrag(kind, size, V, ux, uy, uz, speed, w = SEAWATER) {
  const re = (w.rho * speed * 2 * equivRadius(V)) / w.mu;
  const a = joltArea(kind, size, ux, uy, uz);
  return a > 0 ? dragCdA(kind, size, ux, uy, uz, re) / a : 0;
}

// Spin torque coeff K = 2T/(ρR⁵ω²): Stokes floor + Dennis et al. fit.
export function spinK(reR) {
  const r = Math.max(reR, 1e-9);
  return Math.max((16 * Math.PI) / r, 6.45 / Math.sqrt(r) + 32.1 / r);
}

// Strip-theory paddle moments ∫|n|³dA per local axis.
export function paddleMoments(kind, size) {
  if (kind === 'sphere') return [0, 0, 0];
  if (kind === 'box') {
    const [a, b, c] = size;
    return [a * (b ** 4 + c ** 4), b * (a ** 4 + c ** 4), c * (a ** 4 + b ** 4)];
  }
  const [h, r] = size, len = h + (kind === 'capsule' ? r : 0);
  return [r * len ** 4, 0, r * len ** 4];
}

// N·m resisting local spin (wx, wy, wz).
export function spinTorque(kind, size, V, wx, wy, wz, w = SEAWATER) {
  const om = Math.hypot(wx, wy, wz);
  if (!(om > 0)) return 0;
  const R = equivRadius(V), reR = (w.rho * om * R * R) / w.mu;
  const skin = 0.5 * spinK(reR) * w.rho * R ** 5 * om * om;
  const [kx, ky, kz] = paddleMoments(kind, size);
  const cd = kind === 'box' ? CD.cube : CD.cylinderCross;
  const paddle = (0.5 * w.rho * cd * (Math.abs(wx) ** 3 * kx + Math.abs(wy) ** 3 * ky + Math.abs(wz) ** 3 * kz)) / om;
  return skin + paddle;
}

// Angular coeff C for Jolt's ΔL = C·l²·m·ω·dt (l = mean bounding side).
export function joltAngularDrag(kind, size, V, mass, wx, wy, wz, w = SEAWATER) {
  const om = Math.hypot(wx, wy, wz);
  if (!(om > 0) || !(mass > 0)) return 0;
  const [sx, sy, sz] = boundsSize(kind, size), l = (sx + sy + sz) / 3;
  return spinTorque(kind, size, V, wx, wy, wz, w) / (l * l * mass * om);
}

export function worldHalfHeight(kind, size, qx, qy, qz, qw) {
  const rx = 2 * (qx * qy + qw * qz), ry = 1 - 2 * (qx * qx + qz * qz), rz = 2 * (qy * qz - qw * qx);
  if (kind === 'sphere') return size[0];
  if (kind === 'box') return size[0] * Math.abs(rx) + size[1] * Math.abs(ry) + size[2] * Math.abs(rz);
  const [h, r] = size;
  return h * Math.abs(ry) + (kind === 'capsule' ? r : r * Math.sqrt(Math.max(0, 1 - ry * ry)));
}

// Extra Jolt angular drag for floor rolling torque c·weight·lever, using weight in water.
export function joltRollingDrag(kind, size, mass, omega, weight, lever, c) {
  if (!(omega > 0) || !(mass > 0) || !(weight > 0) || !(c > 0)) return 0;
  const [sx, sy, sz] = boundsSize(kind, size), l = (sx + sy + sz) / 3;
  return (c * weight * lever) / (l * l * mass * omega);
}

// Jolt buoyancy ratio (ρ_fluid / ρ_body).
export const buoyancyFactor = (rho, w = SEAWATER) => w.rho / rho;

// N downward; negative floats.
export const weightInWater = (rho, V, w = SEAWATER) => (rho - w.rho) * V * G;

// m/s terminal speed along local u (negative rises).
export function terminalVelocity(kind, size, rho, u = [0, 1, 0], w = SEAWATER) {
  const V = volume(kind, size), F = Math.abs(weightInWater(rho, V, w));
  if (F === 0) return 0;
  const d = 2 * equivRadius(V), drag = (v) => 0.5 * w.rho * dragCdA(kind, size, u[0], u[1], u[2], (w.rho * v * d) / w.mu) * v * v;
  let lo = 0, hi = 1;
  while (drag(hi) < F && hi < 1e4) hi *= 2;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (drag(m) < F) lo = m; else hi = m; }
  return Math.sign(rho - w.rho) * (lo + hi) / 2;
}

// 0–1 submerged fraction.
export function submergedShare(y, surfaceY, halfHeight) {
  return Math.max(0, Math.min(1, 0.5 + (surfaceY - y) / (2 * halfHeight)));
}

// m; world-y offset from center of mass to center of buoyancy (0 when fully submerged).
export function wetOffset(y, surfaceY, halfHeight) {
  return (Math.max(-halfHeight, Math.min(halfHeight, surfaceY - y)) - halfHeight) / 2;
}

// Reversed viridis, truncated before dark purple so dense toys stay visible.
export const RAMP = [0xfde725, 0xaddc30, 0x5ec962, 0x28ae80, 0x21918c, 0x2c728e, 0x3b528b];

// Maps density to 0–1 ramp (neutral at 0.25; sqrt spreads plastics).
export function densityT(rho, w = SEAWATER) {
  const s = (rho - w.rho) / rho;
  const t = s >= 0 ? 0.25 + 0.75 * Math.sqrt(s / 0.65) : 0.25 - 0.25 * Math.sqrt(-s / 0.15);
  return Math.max(0, Math.min(1, t));
}

export function rampHex(t) {
  const x = Math.max(0, Math.min(1, t)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i;
  const a = RAMP[i], b = RAMP[i + 1];
  let out = 0;
  for (const sh of [16, 8, 0]) out |= Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f) << sh;
  return out;
}

export function luminance(hex) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((hex >> 16) & 255) + 0.7152 * lin((hex >> 8) & 255) + 0.0722 * lin(hex & 255);
}

// World → body-local via conjugate quaternion.
export function toLocal(qx, qy, qz, qw, vx, vy, vz, out) {
  const cx = -qy * vz + qz * vy, cy = -qz * vx + qx * vz, cz = -qx * vy + qy * vx;
  out[0] = vx + 2 * (qw * cx + (-qy * cz + qz * cy));
  out[1] = vy + 2 * (qw * cy + (-qz * cx + qx * cz));
  out[2] = vz + 2 * (qw * cz + (-qx * cy + qy * cx));
  return out;
}
