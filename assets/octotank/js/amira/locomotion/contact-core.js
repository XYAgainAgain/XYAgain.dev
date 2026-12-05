import { CLIMB_KNOBS } from './loco-climb-core.js';
import { LOCO_KNOBS } from './locomotion-core.js';

/* Contact without THREE or Jolt: along a 3D course, which arms have a spot to pull on ahead or push on behind, snapped
   onto the nearest surface. loco-contact.js runs it on her body. */

export const CONTACT_KNOBS = {
  on: true,
  helpCos: 0.5,                     // a spot's line from its root lies within 60° of the course, ahead or behind (design)
  pullReach: CLIMB_KNOBS.reachAhead, // m from the root a pull reaches (the climb's reach, design)
  pushReach: 0.25,                  // m from the root a push reaches (design)
  snap: 0.12,                       // m a spot may move onto the surface (design)
  surfTol: 0.001,                   // m off the surface a snapped spot may still read
  pullMix: 0.5,                     // a pull's line: bearing × pullMix + course; a push's: bearing − course × pushMix (design)
  pushMix: 0.6,
  reachSlack: 0.02,                 // m past its reach a snapped spot may lie
  bearCos: -1,                      // the least cosine between a spot's line and the arm's outward bearing; 0 refuses spots across her body
  clear: true,                      // the line from root to spot must not pass through a surface; the first one it meets is the spot
  lift: 0.005,                      // m off the surface the line ends, on the axis of an arm lying there (loco-contact.js sets her arm's radius)
  clearTol: 0.005,                  // m the line may dip into a surface
  clearStep: 0.01,                  // m, the line march's smallest step
  hitMin: 0.5,                      // share of the reach a surface met on the line must lie out to stand for the spot (design)
  jump: 0.05,                       // m a spot may move in a tick and keep its age
};

export const NONE = 0, PULL = 1, PUSH = 2;

/* Arm root `root` with outward bearing `out`: a pull spot ahead along unit `course` or a push spot behind, the one its
   bearing faces tried first, written to spot.p with its outward normal in spot.n; null when neither helps. */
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

/* Newton steps onto the nearest surface, at most `max` m in all; the last reading, taken where p ends, must lie within
   tol of it (overlapping solids can leave p buried), and its normal is n. */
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

// Keep `qx * t / len` as written, not t times 1/len: hit.p below and the page hashes round it this way.
function lineAt(distance, root, qx, qy, qz, len, t) { return distance(root[0] + qx * t / len, root[1] + qy * t / len, root[2] + qz * t / len, _q); }

/* Sphere-traced from root to spot p lifted along its normal n: false where the line dips over clearTol into a surface or
   the lifted end, an arm's axis there, lies in one; where it first met one goes to hit (t, m from the root, and p). */
export function clearLine(root, p, n, distance, k = CONTACT_KNOBS, hit = _hit) {
  const qx = p[0] + n[0] * k.lift - root[0], qy = p[1] + n[1] * k.lift - root[1], qz = p[2] + n[2] * k.lift - root[2];
  const len = Math.hypot(qx, qy, qz);
  hit.t = NaN;
  if (!(len > 0)) return true;
  let t = 0, out = 0;
  for (let it = 0; it < 64; it++) {
    const d = lineAt(distance, root, qx, qy, qz, len, t);
    if (!(d >= (t >= len ? 0 : -k.clearTol))) {
      // Bisected from the last sample fully outside, so a dip within clearTol before it can't put the hit inside.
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

/* Every arm's spot along her course, kept between ticks: kind, point, outward normal, and how long it has stood (s). */
export class ContactReading {
  constructor(n, knobs = {}) {
    this.n = n;
    this.knobs = { ...CONTACT_KNOBS, ...knobs };
    this.kind = new Uint8Array(n);
    this.spot = new Float64Array(n * 3);
    this.normal = new Float64Array(n * 3);
    this.age = new Float64Array(n);
    this.course = [0, 0, 0];
    this.has = false;   // a course this tick
    this.pull = 0; this.push = 0; this.wall = 0; this.share = 0;
    this._s = { p: [0, 0, 0], n: [0, 0, 0], kind: NONE };
    this._r = [0, 0, 0]; this._b = [0, 0, 0];
  }

  clear() {
    this.kind.fill(NONE); this.age.fill(0);
    this.has = false; this.pull = 0; this.push = 0; this.wall = 0; this.share = 0;
  }

  /* One tick along unit `course` (null: none). root(a, p, b) writes arm a's root to p and its outward bearing to b. */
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

/* The planted arms' push along unit `course` per unit mass (m/s²): the sum of forces[a·3..] (N) over the arms `on` marks. */
export function strokeWork(forces, on, course, mass) {
  let f = 0;
  for (let a = 0; a < on.length; a++) if (on[a]) f += forces[a * 3] * course[0] + forces[a * 3 + 1] * course[1] + forces[a * 3 + 2] * course[2];
  const w = f / mass;
  return Number.isFinite(w) ? w : 0;
}

/* The share of her weight the swim's lift still bears: none once the holds bear `safety` × her in-water weight (N). */
export function liftShare(holdN, weightN, safety) {
  const s = holdN / Math.max(1e-6, safety * weightN);
  return Number.isFinite(s) ? Math.min(1, Math.max(0, 1 - s)) : 1;
}

/* The mantle's share of the work along her course, from the squeezes' and the arms' smoothed pushes (m/s²); all of it with neither. */
export function mantlePaid(squeeze, arms) {
  const s = Math.max(0, squeeze), a = Math.max(0, arms);
  return s + a > 1e-9 ? s / (s + a) : 1;
}

/* A planted stroke's engagement, 0–1: rising over one peel from its plant (t s ago) and falling over the last peel before the
   soonest release it can see coming, tLeft s away, so its push neither starts nor stops in one tick. */
export function strokeEase(t, tLeft, peel) {
  if (!(peel > 0)) return 1;
  return Math.min(t > 0 ? Math.min(1, t / peel) : 0, tLeft > 0 ? Math.min(1, tLeft / peel) : 0);
}

/* The crawl's jet assist. Every number is design; assist and assistCalm are taste calls. */
export const ASSIST_KNOBS = {
  assist: 0,              // ?assist=1: 0 off, 1 gaps and stalls, 2 also climbs whose pulls run slow
  assistCalm: 1,          // in a calm spell: 0 none, 1 never mantle-first, never past the calm swim speed
  assistSlow: 0.6,        // a climb runs slow under this share of the pace
  assistMantle: 0.5,      // cos with her mantle axis past which a calm push is mantle-first
  assistWait: 0.3,        // s a shortfall must stand before a spell of squeezes starts
  assistHaul: true,       // on a steep travel, a squeeze only while a pull hauls her; false, never on one
  assistAhead: CLIMB_KNOBS.reachAhead,   // m ahead along her crawl a surface must lie within snap of, or it is a gap
};

/* Whether nothing lies within snap (m) of the point `ahead` m from c along unit dir: a drop or open water where her arms would
   reach next. distance(x, y, z, n) is the world's; n is scratch. */
export function gapAhead(c, dir, distance, ahead, snap, n = [0, 0, 0]) {
  const s = distance(c[0] + dir[0] * ahead, c[1] + dir[1] * ahead, c[2] + dir[2] * ahead, n);
  return Number.isFinite(s) ? s > snap : true;
}

/* The shortfall (m/s) under pace vWant a crawl's squeeze may cover at her speed `along` on the travel, else 0: stalled (phase 1 or
   more), with no spot ahead (gapAhead), or, with assist 2, on a steep travel under assistSlow of the pace. */
export function assistNeed(along, vWant, phase, gapAhead, steep, k = ASSIST_KNOBS) {
  if (!(k.assist > 0) || !(vWant > 0)) return 0;
  const v = Number.isFinite(along) ? along : 0, short = vWant - Math.max(0, v);
  if (!(short > 0)) return 0;
  if (phase >= 1 || gapAhead) return short;
  return k.assist >= 2 && steep && v < k.assistSlow * vWant ? short : 0;
}
