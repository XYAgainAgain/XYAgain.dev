/* An arm chain's math, THREE-free: reach timing, rest geometry, bends from a chain, FABRIK, and the vector helpers the arm cores share. */

export function minJerk(u) {
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return u * u * u * (10 + u * (-15 + 6 * u));
}

/* The reach's bend position over normalized time: speed ∝ u^a (1 - u), a slow start and a peak late, at a / (a + 1). */
export function lateProfile(u, a) {
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  const ua = Math.pow(u, a + 1);
  return (a + 2) * ua - (a + 1) * ua * u;
}

export function lateSpeed(u, a) {
  if (u <= 0 || u >= 1) return 0;
  return (a + 1) * (a + 2) * Math.pow(u, a) * (1 - u);
}

/* Peak of lateSpeed over its mean, so a bend covering D in T peaks at latePeak(a) · D / T. */
export function latePeak(a) { return (a + 2) * Math.pow(a / (a + 1), a); }

export function reachTime(distance, speed, a, minDuration = 0) {
  return Math.max(minDuration, latePeak(a) * distance / Math.max(1e-6, speed));
}

/* Rest geometry of one arm: segment lengths on the tipLenRatio ramp and radii on the taper, by arc. */
export function restArm(points, length, tipLenRatio, rootRadius, tipRadius, taperPow, len, rad, arc) {
  const S = points - 1;
  let sum = 0;
  for (let j = 0; j < S; j++) { len[j] = 1 + (tipLenRatio - 1) * j / Math.max(1, S - 1); sum += len[j]; }
  arc[0] = 0;
  for (let j = 0; j < S; j++) { len[j] *= length / sum; arc[j + 1] = arc[j] + len[j]; }
  for (let i = 0; i < points; i++) rad[i] = tipRadius + (rootRadius - tipRadius) * Math.pow(Math.max(0, 1 - arc[i] / length), taperPow);
}

/* Volume of a chain of frustums (m³). */
export function armVolume(len, rad) {
  let v = 0;
  for (let j = 0; j < len.length; j++) v += Math.PI * len[j] / 3 * (rad[j] * rad[j] + rad[j] * rad[j + 1] + rad[j + 1] * rad[j + 1]);
  return v;
}

/* Rotate the frame (d, u, v), each a 3-array, by bend (ku, kv): d tips toward ku·u + kv·v by |k| radians. */
function bendFrame(d, u, v, ku, kv) {
  const phi = len2(ku, kv);
  if (phi < 1e-12) return;
  const ex = (ku * u[0] + kv * v[0]) / phi, ey = (ku * u[1] + kv * v[1]) / phi, ez = (ku * u[2] + kv * v[2]) / phi;
  const c = Math.cos(phi), s = Math.sin(phi);
  // u and v split into their e part, which turns with d, and their part along the hinge, which stays.
  const ue = ku / phi, ve = kv / phi;
  const nex = c * ex - s * d[0], ney = c * ey - s * d[1], nez = c * ez - s * d[2];
  d[0] = c * d[0] + s * ex; d[1] = c * d[1] + s * ey; d[2] = c * d[2] + s * ez;
  u[0] += ue * (nex - ex); u[1] += ue * (ney - ey); u[2] += ue * (nez - ez);
  v[0] += ve * (nex - ex); v[1] += ve * (ney - ey); v[2] += ve * (nez - ez);
}

/* The bends that reproduce chain P from root frame F (P[0] at its root) under twists tw, into out for the first `count`
   joints: poseFromBends run backward. d, u, and v are 3-array scratch; L, when given, caps each joint's bend. */
export function chainBends(F, tw, P, out, count, d, u, v, L = null) {
  d[0] = F.d[0]; d[1] = F.d[1]; d[2] = F.d[2];
  u[0] = F.u[0]; u[1] = F.u[1]; u[2] = F.u[2];
  v[0] = F.v[0]; v[1] = F.v[1]; v[2] = F.v[2];
  for (let j = 0; j < count; j++) {
    let qx = P[j * 3 + 3] - P[j * 3], qy = P[j * 3 + 4] - P[j * 3 + 1], qz = P[j * 3 + 5] - P[j * 3 + 2];
    const ql = len3(qx, qy, qz);
    out[j * 2] = 0; out[j * 2 + 1] = 0;
    if (ql >= 1e-12) {
      qx /= ql; qy /= ql; qz /= ql;
      const c = qx * d[0] + qy * d[1] + qz * d[2];
      let ex = qx - c * d[0], ey = qy - c * d[1], ez = qz - c * d[2];
      const el = len3(ex, ey, ez);
      let phi = 0;
      if (el < 1e-12) { if (c <= 0) { ex = u[0]; ey = u[1]; ez = u[2]; phi = Math.PI; } }
      else { ex /= el; ey /= el; ez /= el; phi = Math.atan2(el, c); }
      if (phi > 0) {
        // With limits L each joint turns only as far as it may, so what a fold asks for spills onto the joints after it.
        if (L && phi > L[j]) phi = L[j];
        const ku = phi * (ex * u[0] + ey * u[1] + ez * u[2]), kv = phi * (ex * v[0] + ey * v[1] + ez * v[2]);
        out[j * 2] = ku; out[j * 2 + 1] = kv;
        bendFrame(d, u, v, ku, kv);
      }
    }
    roll(u, v, tw[j]);
  }
  return out;
}

function normalize3(a, fx = 0, fy = 1, fz = 0) {
  const l = len3(a[0], a[1], a[2]);
  if (l < 1e-12 || !Number.isFinite(l)) { a[0] = fx; a[1] = fy; a[2] = fz; return a; }
  a[0] /= l; a[1] /= l; a[2] /= l;
  return a;
}

/* Clamp the unit vector at out[o..o+2] into the cone of half-angle `lim` around unit ref (rx, ry, rz). */
function coneClamp(out, o, rx, ry, rz, cosL, sinL) {
  const c = out[o] * rx + out[o + 1] * ry + out[o + 2] * rz;
  if (c >= cosL) return;
  let ex = out[o] - c * rx, ey = out[o + 1] - c * ry, ez = out[o + 2] - c * rz;
  let l = len3(ex, ey, ez);
  if (l < 1e-9) {
    // Folded straight back: any perpendicular will do.
    ex = Math.abs(ry) < 0.9 ? 0 : 1; ey = Math.abs(ry) < 0.9 ? 1 : 0; ez = 0;
    const k = ex * rx + ey * ry + ez * rz;
    ex -= k * rx; ey -= k * ry; ez -= k * rz;
    l = len3(ex, ey, ez);
  }
  out[o] = cosL * rx + sinL * ex / l;
  out[o + 1] = cosL * ry + sinL * ey / l;
  out[o + 2] = cosL * rz + sinL * ez / l;
}


/* FABRIK on a flat [x, y, z, ...] chain, root pinned. A `cone` keeps each joint in its limit on every pass: one `lim`
   for all, or `cos`/`sin` arrays per point, plus `rootLim` around the direction `root`. */
export function fabrik(pts, lens, n, tx, ty, tz, iters, cone = null) {
  const rx = pts[0], ry = pts[1], rz = pts[2];
  let reach = 0;
  for (let i = 0; i < n - 1; i++) reach += lens[i];
  const dist = len3(tx - rx, ty - ry, tz - rz);
  if (dist >= reach && !cone) {
    // Out of reach: lay the chain straight at it; the result is finite even for a target on the root.
    let dx = tx - rx, dy = ty - ry, dz = tz - rz;
    const l = dist > 1e-12 ? dist : 1;
    if (dist <= 1e-12) { dx = 0; dy = 1; dz = 0; }
    for (let i = 1; i < n; i++) {
      pts[i * 3] = pts[i * 3 - 3] + dx / l * lens[i - 1];
      pts[i * 3 + 1] = pts[i * 3 - 2] + dy / l * lens[i - 1];
      pts[i * 3 + 2] = pts[i * 3 - 1] + dz / l * lens[i - 1];
    }
    return len3(pts[n * 3 - 3] - tx, pts[n * 3 - 2] - ty, pts[n * 3 - 1] - tz);
  }
  const per = cone?.cos ?? null;
  const cL = cone && !per ? Math.cos(cone.lim) : -1, sL = cone && !per ? Math.sin(cone.lim) : 0;
  const cR = cone ? Math.cos(cone.rootLim) : -1, sR = cone ? Math.sin(cone.rootLim) : 0;
  for (let it = 0; it < iters; it++) {
    pts[n * 3 - 3] = tx; pts[n * 3 - 2] = ty; pts[n * 3 - 1] = tz;
    for (let i = n - 2; i >= 0; i--) {
      const j = i + 1;
      placeToward(pts, i, j, lens[i], cone && i + 2 < n ? i + 2 : -1, per ? per[j] : cL, per ? cone.sin[j] : sL);
    }
    pts[0] = rx; pts[1] = ry; pts[2] = rz;
    for (let i = 1; i < n; i++) {
      const j = i - 1;
      if (cone && i === 1) placeAlong(pts, 1, 0, lens[0], cone.root, cR, sR);
      else placeToward(pts, i, j, lens[i - 1], cone && i >= 2 ? i - 2 : -1, per ? per[j] : cL, per ? cone.sin[j] : sL);
    }
  }
  return len3(pts[n * 3 - 3] - tx, pts[n * 3 - 2] - ty, pts[n * 3 - 1] - tz);
}

const _dir = [0, 0, 0];

/* Put point i at distance len from j, toward where it already is; with k >= 0, inside the cone around k → j. */
function placeToward(pts, i, j, len, k, cL, sL) {
  _dir[0] = pts[i * 3] - pts[j * 3]; _dir[1] = pts[i * 3 + 1] - pts[j * 3 + 1]; _dir[2] = pts[i * 3 + 2] - pts[j * 3 + 2];
  let rx = 0, ry = 1, rz = 0;
  if (k >= 0) {
    rx = pts[j * 3] - pts[k * 3]; ry = pts[j * 3 + 1] - pts[k * 3 + 1]; rz = pts[j * 3 + 2] - pts[k * 3 + 2];
    const rl = len3(rx, ry, rz);
    if (rl < 1e-12) k = -1; else { rx /= rl; ry /= rl; rz /= rl; }
  }
  normalize3(_dir, rx, ry, rz);
  if (k >= 0) coneClamp(_dir, 0, rx, ry, rz, cL, sL);
  pts[i * 3] = pts[j * 3] + _dir[0] * len; pts[i * 3 + 1] = pts[j * 3 + 1] + _dir[1] * len; pts[i * 3 + 2] = pts[j * 3 + 2] + _dir[2] * len;
}

function placeAlong(pts, i, j, len, ref, cL, sL) {
  _dir[0] = pts[i * 3] - pts[j * 3]; _dir[1] = pts[i * 3 + 1] - pts[j * 3 + 1]; _dir[2] = pts[i * 3 + 2] - pts[j * 3 + 2];
  normalize3(_dir, ref[0], ref[1], ref[2]);
  coneClamp(_dir, 0, ref[0], ref[1], ref[2], cL, sL);
  pts[i * 3] = pts[j * 3] + _dir[0] * len; pts[i * 3 + 1] = pts[j * 3 + 1] + _dir[1] * len; pts[i * 3 + 2] = pts[j * 3 + 2] + _dir[2] * len;
}

function len3(x, y, z) { return Math.sqrt(x * x + y * y + z * z); }

function finite3(a) { return !!a && Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]); }
function len2(x, y) { return Math.sqrt(x * x + y * y); }

/* Roll the frame's (u, v) about its axis by a. */
function roll(u, v, a) {
  if (a === 0) return;
  const c = Math.cos(a), s = Math.sin(a);
  const ux = u[0] * c + v[0] * s, uy = u[1] * c + v[1] * s, uz = u[2] * c + v[2] * s;
  v[0] = v[0] * c - u[0] * s; v[1] = v[1] * c - u[1] * s; v[2] = v[2] * c - u[2] * s;
  u[0] = ux; u[1] = uy; u[2] = uz;
}

export { bendFrame, normalize3, coneClamp, len3, finite3, len2, roll };
