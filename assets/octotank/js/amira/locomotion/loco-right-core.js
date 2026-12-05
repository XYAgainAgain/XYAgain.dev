/* Righting herself, engine-free: whether she is on her back, which way she rolls over, and how hard her arms pull.
   A real octopus rights itself with its arms in seconds; no hold ever keeps one on its back. */

export const RIGHT_KNOBS = {
  rightOn: true,
  rightDot: 0.17,         // her up below this against the support's normal (past about 100°) counts as on her back
  rightDone: 0.85,        // and above this (under about 30°) she is the right way up again
  rightNear: 0.12,        // m: her body's center this near a surface means something holds her up, not open water
  rightAfter: 0.25,       // s on her back before the reflex takes over, so a tumble in passing is left alone
  rightN: 1.2,            // N each arm base on the side she leans to pulls down with at first; 0 leaves it to the dome alone
  rightFarCoupled: 0.5,   // sharing her arms' solve, the share of that pull her far side's bases push along the roll with; 0 leaves them be
  rightReach: 0.04,       // m out past each of those arm bases to the floor point it pulls toward, mostly down, so she rolls
  rightLevel: 0.1,        // how far below level her up must dip before that reach turns back against her lean
  rightRamp: 3,           // s over which that pull doubles while she stays over
  rightSwap: 3,           // s without her coming any further up before the arms try rolling her another way
  rightHigh: 0.3,         // m: only with her body's center under this, so a hang up the glass, mantle below her arms, is no flip
  rightHang: 0.5,         // how far below level (about 30°) her up may dip on the glass and still read as hanging
  rightStill: 1.5,        // s lying still the right way up, leaning on something, before the reflex lets her be
  rightMax: 12,           // s the reflex tries at most before it rests
  rightRest: 4,           // s it rests after giving up
  rightFix: true,         // judge by world up and her body axis, with something under her back; false is the support-normal latch
  rightRise: 0.3,         // /s her up's y climbing faster than this over rightAfter means she is rolling back unaided
  rightLetGo: 0.1,        // s between the holds she lets go on the side she rolls away from; those toward the roll stay
  rightFade: 0.4,         // s over which the arms' pull eases off after the reflex ends
};

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/* Her up against the normal of what she lies on or holds: 1 upright on it, −1 flat on her back against it. */
export function supportDot(up, support) {
  const l = Math.hypot(support[0], support[1], support[2]);
  return l > 1e-9 ? dot3(up, support) / l : up[1];
}

/* Wall holds that don't mean a flip. Her up clearly above level they make a lean; with nothing under her body she hangs down to
   rightHang below level, or past it on two holds the right way round; with the floor under her, only at a wall's foot. */
export function clinging(steep, walls, upY, dot, lying, k = RIGHT_KNOBS) {
  if (!(walls >= 1)) return false;
  if (upY > k.rightDot) return true;
  // Past rightHang below level with nothing under her, only the two-hold hang the right way round holds; less lets go and rights.
  if (!lying) return upY > -k.rightHang || (walls >= 2 && dot >= -k.rightDot);
  // At a wall's foot, the floor under her body: off it by her crown (steep) on two holds, her up not turned into them and
  // dipping no more than rightHang.
  return !!steep && walls >= 2 && upY > -k.rightHang && dot >= -k.rightDot;
}

/* The latch's next state, never on while she clings. `hang`: she hangs from the walls the right way round; `lying`: something solid
   lies under her body, and while it does a rock flank by her crown reading as upright never ends the latch. */
export function flipped(was, dot, upY, near, hang, lying, k = RIGHT_KNOBS, cling = false) {
  if (!Number.isFinite(dot) || cling) return false;
  if (upY >= k.rightDone) return false;
  if (was) return lying || dot < k.rightDone;
  return near && (dot < -k.rightDot || (!hang && upY < -k.rightDot));
}

/* The unit normal out of her crown ring's top side, from the roots' positions in P (flat xyz). */
export function ringUp(P, roots, out = [0, 1, 0]) {
  const m = roots.length;
  let cx = 0, cy = 0, cz = 0, x = 0, y = 0, z = 0;
  for (const i of roots) { cx += P[i * 3]; cy += P[i * 3 + 1]; cz += P[i * 3 + 2]; }
  cx /= m; cy /= m; cz /= m;
  for (let k = 0; k < m; k++) {
    const a = roots[k] * 3, b = roots[(k + 1) % m] * 3;
    const ax = P[a] - cx, ay = P[a + 1] - cy, az = P[a + 2] - cz, bx = P[b] - cx, by = P[b + 1] - cy, bz = P[b + 2] - cz;
    x -= ay * bz - az * by; y -= az * bx - ax * bz; z -= ax * by - ay * bx;
  }
  const l = Math.hypot(x, y, z);
  if (l > 1e-12) { out[0] = x / l; out[1] = y / l; out[2] = z / l; }
  return out;
}

/* Her whole shell's best-fit rotation from rest R to live P (n vertices), updating the unit quaternion q [x, y, z, w] in
   place from its last value (Müller et al. 2016). A crumpling crown ring swings its normal; this barely moves. */
export function fitRotation(P, R, n, q, iters = 8) {
  let px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0;
  for (let i = 0; i < n * 3; i += 3) { px += P[i]; py += P[i + 1]; pz += P[i + 2]; rx += R[i]; ry += R[i + 1]; rz += R[i + 2]; }
  px /= n; py /= n; pz /= n; rx /= n; ry /= n; rz /= n;
  // A[r][c] = Σ (live − its centroid)[r] (rest − its centroid)[c], row-major.
  const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n * 3; i += 3) {
    const a = P[i] - px, b = P[i + 1] - py, c = P[i + 2] - pz, d = R[i] - rx, e = R[i + 1] - ry, f = R[i + 2] - rz;
    A[0] += a * d; A[1] += a * e; A[2] += a * f; A[3] += b * d; A[4] += b * e; A[5] += b * f; A[6] += c * d; A[7] += c * e; A[8] += c * f;
  }
  for (let it = 0; it < iters; it++) {
    const [x, y, z, w] = q;
    const M = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
    let ox = 0, oy = 0, oz = 0, s = 0;
    for (let j = 0; j < 3; j++) {
      const r0 = M[j], r1 = M[3 + j], r2 = M[6 + j], a0 = A[j], a1 = A[3 + j], a2 = A[6 + j];
      ox += r1 * a2 - r2 * a1; oy += r2 * a0 - r0 * a2; oz += r0 * a1 - r1 * a0; s += r0 * a0 + r1 * a1 + r2 * a2;
    }
    const inv = 1 / (Math.abs(s) + 1e-9);
    ox *= inv; oy *= inv; oz *= inv;
    const ang = Math.hypot(ox, oy, oz);
    if (!(ang > 1e-9)) break;
    const h = Math.sin(ang / 2) / ang, dx = ox * h, dy = oy * h, dz = oz * h, dw = Math.cos(ang / 2);
    const nx = dw * x + dx * w + dy * z - dz * y, ny = dw * y - dx * z + dy * w + dz * x, nz = dw * z + dx * y - dy * x + dz * w, nw = dw * w - dx * x - dy * y - dz * z;
    const l = Math.hypot(nx, ny, nz, nw);
    q[0] = nx / l; q[1] = ny / l; q[2] = nz / l; q[3] = nw / l;
  }
  return q;
}

/* v turned by the unit quaternion q [x, y, z, w]. */
export function quatApply(q, v, out = [0, 0, 0]) {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  out[0] = v[0] + w * tx + y * tz - z * ty; out[1] = v[1] + w * ty + z * tx - x * tz; out[2] = v[2] + w * tz + x * ty - y * tx;
  return out;
}

/* The latch judged by world up. It starts and waits through rightAfter only on her back with something under her back
   (`back`), and once it has taken over (`phase` 'right') holds until she is up past rightDone. */
export function backLatch(phase, upY, near, back, hang, k = RIGHT_KNOBS, cling = false) {
  if (!Number.isFinite(upY) || cling || upY >= k.rightDone) return false;
  if (phase === 'right') return true;
  if (!near || hang || !(upY < -k.rightDot)) return false;
  return !!back;
}

/* Whether her up's y, going y0 → y1 over span s, climbs fast enough that she is rolling back over by herself. */
export function rollingUp(y0, y1, span, k = RIGHT_KNOBS) { return span > 0 && (y1 - y0) / span > k.rightRise; }

/* Turns a toward b by the share t of the arc between them, about axis (both unit, across it). A normalized sum would
   cancel and flip when they oppose; `arc` ([angle]) keeps the angle unwrapped tick to tick, so the turn never jumps. */
function arcTo(a, b, axis, t, arc, out) {
  const px = axis[1] * a[2] - axis[2] * a[1], py = axis[2] * a[0] - axis[0] * a[2], pz = axis[0] * a[1] - axis[1] * a[0];
  let phi = Math.atan2(b[0] * px + b[1] * py + b[2] * pz, b[0] * a[0] + b[1] * a[1] + b[2] * a[2]);
  const last = arc?.[0];
  if (Number.isFinite(last)) phi += 2 * Math.PI * Math.round((last - phi) / (2 * Math.PI));
  if (arc) arc[0] = phi;
  const c = Math.cos(t * phi), sn = Math.sin(t * phi);
  out[0] = c * a[0] + sn * px; out[1] = c * a[1] + sn * py; out[2] = c * a[2] + sn * pz;
  return out;
}

/* u's part across the unit axis, unit, or false when u lies along it. */
function across(u, axis, out) {
  const d = u[0] * axis[0] + u[1] * axis[1] + u[2] * axis[2];
  const x = u[0] - d * axis[0], y = u[1] - d * axis[1], z = u[2] - d * axis[2], n = Math.hypot(x, y, z);
  if (!(n > 1e-9)) return false;
  out[0] = x / n; out[1] = y / n; out[2] = z / n;
  return true;
}

const Y = [0, 1, 0], _a = [0, 0, 0], _b = [0, 0, 0], _l = [0, 0, 0];

/* Turns from `lean` to `side` across axis as the lean's length l falls under 0.15, `side` alone when there is no lean. */
function leanToSide(lean, l, side, axis, arc, out) {
  const hasSide = across(side, axis, _b);
  if (!(l > 1e-9) || !across(lean, axis, _a)) {
    if (hasSide) { out[0] = _b[0]; out[1] = _b[1]; out[2] = _b[2]; return out; }
    if (!across([1, 0, 0], axis, out)) across([0, 0, 1], axis, out);
    return out;
  }
  const t = hasSide && l < 0.15 ? 1 - l / 0.15 : 0;
  if (t > 0) return arcTo(_a, _b, axis, t, arc, out);
  if (arc) arc[0] = NaN;
  out[0] = _a[0]; out[1] = _a[1]; out[2] = _a[2];
  return out;
}

/* Downhill across her crown ring, in its plane: its lower half pulls her over, so no flip of sign as she rocks past level.
   With no downhill to read, flat on her back, it turns toward `side`, her right. */
export function rollDir(up, side, out = [0, 0, 0], arc = null) {
  _l[0] = up[1] * up[0]; _l[1] = up[1] * up[1] - 1; _l[2] = up[1] * up[2];
  return leanToSide(_l, Math.hypot(_l[0], _l[1], _l[2]), side, up, arc, out);
}

/* The ways to try in turn when one makes no headway: the short way, either side of it, then the long way round. */
export const ROLL_TURNS = [0, Math.PI / 2, -Math.PI / 2, Math.PI];

/* dir, lying across axis, turned by angle a about it in place: about her up, π pulls the upper half instead. */
export function turnDir(dir, a, axis = [0, 1, 0]) {
  const c = Math.cos(a), s = Math.sin(a), x = dir[0], y = dir[1], z = dir[2];
  const cx = axis[1] * z - axis[2] * y, cy = axis[2] * x - axis[0] * z, cz = axis[0] * y - axis[1] * x;
  dir[0] = c * x - s * cx; dir[1] = c * y - s * cy; dir[2] = c * z - s * cz;
  return dir;
}

/* Which way the level reach goes, ±1: against her lean on her back, with it from level up, and between, the last one
   holds. Flipping at level itself, every pull swapped each tick she rocked across it, and the patch drive bucked. */
export function rollSense(upY, last = 0, k = RIGHT_KNOBS) {
  return upY >= 0 ? 1 : upY < -k.rightLevel || !last ? -1 : last;
}

/* The level way the bases reach to the floor, unit: along her lean by sense, turning toward `side` as she lies flat. */
export function rollReach(up, side, sense, out = [0, 0, 0], arc = null) {
  _l[0] = sense * up[0]; _l[1] = 0; _l[2] = sense * up[2];
  return leanToSide(_l, Math.hypot(_l[0], _l[2]), side, Y, arc, out);
}

/* Whether arm base p lies on the half of her crown ring toward dir, the half whose arms pull her over. */
export function nearSide(p, c, dir) { return (p[0] - c[0]) * dir[0] + (p[1] - c[1]) * dir[1] + (p[2] - c[2]) * dir[2] > 0; }

/* The arms' pull t s into the latch: rightN once the reflex takes over, doubling over rightRamp. */
export function rightPull(t, k = RIGHT_KNOBS) {
  const u = k.rightRamp > 0 ? (t - k.rightAfter) / k.rightRamp : 1;
  return t < k.rightAfter ? 0 : k.rightN * (1 + Math.max(0, Math.min(1, u)));
}
