import { CLIMB_KNOBS } from './loco-climb-core.js';
import { LOCO_KNOBS } from './locomotion-core.js';

/* THREE-free contact spots along a 3D course; driven by loco-contact.js. */

export const CONTACT_KNOBS = {
  on: true,
  helpCos: 0.5,                     // min cosine to the course for pulls or its reverse for pushes
  pullReach: CLIMB_KNOBS.reachAhead, // m
  pushReach: 0.25,                  // m
  snap: 0.12,                       // m
  surfTol: 0.001,                   // m
  pullMix: 0.5,                     // pull line: bearing × pullMix + course; push line: bearing − course × pushMix
  pushMix: 0.6,
  reachSlack: 0.02,                 // m
  bearCos: -1,                      // min cos to arm bearing
  clear: true,
  lift: 0.005,                      // m off surface; loco-contact.js sets arm radius
  clearTol: 0.005,                  // m
  clearStep: 0.01,                  // m
  hitMin: 0.5,                      // min fraction of the reach for a surface met on the line to stand as the spot
  jump: 0.05,                       // m
};

export const NONE = 0, PULL = 1, PUSH = 2;

/* Writes pull/push spot { p, n, kind } for unit course, or returns null. */
export function armSpot(root, out, course, distance, k = CONTACT_KNOBS, spot = { p: [0, 0, 0], n: [0, 0, 0], kind: NONE }) {
  spot.kind = NONE;
  const first = out[0] * course[0] + out[1] * course[1] + out[2] * course[2] >= 0 ? PULL : PUSH;
  for (let i = 0; i < 2; i++) {
    const kind = i === 0 ? first : PULL + PUSH - first, pull = kind === PULL, r = pull ? k.pullReach : k.pushReach, wb = pull ? k.pullMix : 1, wc = pull ? 1 : -k.pushMix;
    const x = out[0] * wb + course[0] * wc, y = out[1] * wb + course[1] * wc, z = out[2] * wb + course[2] * wc, l = Math.hypot(x, y, z);
    if (!(l > 1e-6)) continue;
    const p = spot.p;
    p[0] = root[0] + x / l * r; p[1] = root[1] + y / l * r; p[2] = root[2] + z / l * r;
    if (!snapOn(p, distance, spot.n, k.snap)) continue;
    const ux = p[0] - root[0], uy = p[1] - root[1], uz = p[2] - root[2], u = Math.hypot(ux, uy, uz);
    if (!(u > 1e-6) || u > r + k.reachSlack) continue;
    const cs = (ux * course[0] + uy * course[1] + uz * course[2]) / u;
    if (pull ? cs < k.helpCos : cs > -k.helpCos) continue;
    if ((ux * out[0] + uy * out[1] + uz * out[2]) / u < k.bearCos) continue;
    if (k.clear && !clearLine(root, p, spot.n, distance, k, _hit)) {
      if (!(_hit.t >= k.hitMin * r)) continue;
      p[0] = _hit.p[0]; p[1] = _hit.p[1]; p[2] = _hit.p[2];
      if (!snapOn(p, distance, spot.n, k.clearTol, k.surfTol)) continue;
    }
    spot.kind = kind;
    return spot;
  }
  return null;
}

function snapOn(p, distance, n, max, tol = CONTACT_KNOBS.surfTol) {
  let moved = 0;
  for (let it = 0; it <= 4; it++) {
    const s = distance(p[0], p[1], p[2], n);
    if (!Number.isFinite(s)) return false;
    if (Math.abs(s) <= 1e-4 || it === 4) return Math.abs(s) <= tol && moved <= max;
    p[0] -= n[0] * s; p[1] -= n[1] * s; p[2] -= n[2] * s;
    moved += Math.abs(s);
  }
  return false;
}

const _q = [0, 0, 0], _hit = { t: 0, p: [0, 0, 0] };

// Keep qx * t / len (not t * (1 / len)) so rounding matches hit.p and page hashes.
function lineAt(distance, root, qx, qy, qz, len, t) { return distance(root[0] + qx * t / len, root[1] + qy * t / len, root[2] + qz * t / len, _q); }

/* False if ray dips > clearTol or lifted end lies in surface; writes first hit { t, p }. */
export function clearLine(root, p, n, distance, k = CONTACT_KNOBS, hit = _hit) {
  const qx = p[0] + n[0] * k.lift - root[0], qy = p[1] + n[1] * k.lift - root[1], qz = p[2] + n[2] * k.lift - root[2];
  const len = Math.hypot(qx, qy, qz);
  hit.t = NaN;
  if (!(len > 0)) return true;
  let t = 0, out = 0;
  for (let it = 0; it < 64; it++) {
    const d = lineAt(distance, root, qx, qy, qz, len, t);
    if (!(d >= (t >= len ? 0 : -k.clearTol))) {
      // Bisect from last outside sample so prior dips don't pull hit inside.
      let a = out, b = t;
      for (let j = 0; j < 12 && b > 0; j++) { const m = (a + b) / 2; if (lineAt(distance, root, qx, qy, qz, len, m) >= 0) a = m; else b = m; }
      hit.t = a;
      hit.p[0] = root[0] + qx * a / len; hit.p[1] = root[1] + qy * a / len; hit.p[2] = root[2] + qz * a / len;
      return false;
    }
    if (t >= len) return true;
    if (d >= 0) out = t;
    t = Math.min(len, t + Math.max(d, k.clearStep));
  }
  return true;
}

export class ContactReading {
  constructor(n, knobs = {}) {
    this.n = n;
    this.knobs = { ...CONTACT_KNOBS, ...knobs };
    this.kind = new Uint8Array(n);
    this.spot = new Float64Array(n * 3);
    this.normal = new Float64Array(n * 3);
    this.age = new Float64Array(n);
    this.course = [0, 0, 0];
    this.has = false;
    this.pull = 0; this.push = 0; this.wall = 0; this.share = 0;
    this._s = { p: [0, 0, 0], n: [0, 0, 0], kind: NONE };
    this._r = [0, 0, 0]; this._b = [0, 0, 0];
  }

  clear() {
    this.kind.fill(NONE); this.age.fill(0);
    this.has = false; this.pull = 0; this.push = 0; this.wall = 0; this.share = 0;
  }

  /* course must be unit or null; root(a, p, b) writes root pos p and bearing b. */
  read(dt, root, course, distance) {
    if (!course || !distance) return this.clear();
    const k = this.knobs, K = this.kind, S = this.spot, N = this.normal, s = this._s, r = this._r, b = this._b;
    this.course[0] = course[0]; this.course[1] = course[1]; this.course[2] = course[2];
    this.has = true;
    let pull = 0, push = 0, wall = 0;
    for (let a = 0; a < this.n; a++) {
      root(a, r, b);
      const o = a * 3, was = K[a];
      if (!armSpot(r, b, course, distance, k, s)) { K[a] = NONE; this.age[a] = 0; continue; }
      const moved = Math.hypot(s.p[0] - S[o], s.p[1] - S[o + 1], s.p[2] - S[o + 2]);
      this.age[a] = was === s.kind && moved <= k.jump ? this.age[a] + dt : 0;
      K[a] = s.kind;
      S[o] = s.p[0]; S[o + 1] = s.p[1]; S[o + 2] = s.p[2];
      N[o] = s.n[0]; N[o + 1] = s.n[1]; N[o + 2] = s.n[2];
      if (s.kind === PULL) pull++; else push++;
      if (s.n[1] <= LOCO_KNOBS.floorCos) wall++;
    }
    this.pull = pull; this.push = push; this.wall = wall; this.share = (pull + push) / this.n;
  }
}

/* m/s² along unit course from forces (N). */
export function strokeWork(forces, on, course, mass) {
  let f = 0;
  for (let a = 0; a < on.length; a++) if (on[a]) f += forces[a * 3] * course[0] + forces[a * 3 + 1] * course[1] + forces[a * 3 + 2] * course[2];
  const w = f / mass;
  return Number.isFinite(w) ? w : 0;
}

/* 0–1 swim lift share remaining; holdN and weightN in N. */
export function liftShare(holdN, weightN, safety) {
  const s = holdN / Math.max(1e-6, safety * weightN);
  return Number.isFinite(s) ? Math.min(1, Math.max(0, 1 - s)) : 1;
}

/* 0–1 mantle share of push (m/s²); 1 when both are 0. */
export function mantlePaid(squeeze, arms) {
  const s = Math.max(0, squeeze), a = Math.max(0, arms);
  return s + a > 1e-9 ? s / (s + a) : 1;
}

/* 0–1; ramps over peel (s) after plant and before release. */
export function strokeEase(t, tLeft, peel) {
  if (!(peel > 0)) return 1;
  return Math.min(t > 0 ? Math.min(1, t / peel) : 0, tLeft > 0 ? Math.min(1, tLeft / peel) : 0);
}

export const ASSIST_KNOBS = {
  assist: 0,              // 0 off, 1 gaps/stalls, 2 + slow climbs
  assistCalm: 1,          // in calm spell: 0 off, 1 no mantle-first, cap at calm swim speed
  assistSlow: 0.6,
  assistMantle: 0.5,      // min cos with mantle axis treated as mantle-first
  assistWait: 0.3,        // s
  assistHaul: true,
  assistAhead: CLIMB_KNOBS.reachAhead,   // m
};

/* True when no surface lies within snap (m) at c + dir × ahead (m). */
export function gapAhead(c, dir, distance, ahead, snap, n = [0, 0, 0]) {
  const s = distance(c[0] + dir[0] * ahead, c[1] + dir[1] * ahead, c[2] + dir[2] * ahead, n);
  return Number.isFinite(s) ? s > snap : true;
}

/* m/s shortfall covered by assist squeeze, or 0. */
export function assistNeed(along, vWant, phase, gapAhead, steep, k = ASSIST_KNOBS) {
  if (!(k.assist > 0) || !(vWant > 0)) return 0;
  const v = Number.isFinite(along) ? along : 0, short = vWant - Math.max(0, v);
  if (!(short > 0)) return 0;
  if (phase >= 1 || gapAhead) return short;
  return k.assist >= 2 && steep && v < k.assistSlow * vWant ? short : 0;
}
