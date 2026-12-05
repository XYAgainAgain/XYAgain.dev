/* The push-off's math, THREE-free: which starts it allows, how hard the holds behind her push, and which drag a coast meets. */

export const PUSH_KNOBS = {
  strokes: 2,             // the push lasts this many squeezes' length (pulseShare/pulseHz each); design, panel dial 1–3
  minHolds: 2,            // arms holding a face that let a start leave it whatever her pose
  wallY: 0.7,             // |normal y| under which an anchor holds a face; mirrors FLOOR_COS in loco-jet.js
  den: false,             // in room under the route's clearance (a den) any two holds push, floor and roof too; off, none do
  denRoof: 0.35,          // m: rock this near overhead makes a den; its shelf sits 0.24–0.27 m over her centroid
  denInto: 0.1,           // cos a floor or roof hold's push may lean into its surface: a stroke along it, not off it
  denFull: false,         // a den push aims for the swim's speed before the room slows it
};

/* Arms holding a face (an anchor whose normal's |y| is under wallY), or with `any` a surface of any slope, each as
   { a, p, n, into } at that anchor: into is how far its push may lean into the surface (cos). */
export function holdList(A, n, out = [], k = PUSH_KNOBS, any = false) {
  out.length = 0;
  for (let a = 0; a < n; a++) {
    const list = A.anchorList?.[a], c = A.anchorCount?.[a] ?? 0;
    let o = null;
    for (let i = 0; i < c && !o; i++) if (Math.abs(list[i].n[1]) < k.wallY) o = list[i];
    if (!o && any && c > 0) o = list[0];
    if (o) out.push({ a, p: [...o.p], n: [...o.n], into: Math.abs(o.n[1]) < k.wallY ? 0 : k.denInto });
  }
  return out;
}

/* Whether the pose test may give way: with minHolds or more arms holding, she leaves a face (or a perch) by pushing off it. */
export function holdsPass(holds, k = PUSH_KNOBS) { return holds >= k.minHolds; }

/* A hold at p on a face with outward normal n pushes her centroid c along unit course d by the share its line to her points
   along d: 0 when the hold is beside or ahead of her, or when d runs into the face past `into` (cos). */
export function pushShare(p, n, c, d, into = 0) {
  if (!(d[0] * n[0] + d[1] * n[1] + d[2] * n[2] > -into)) return 0;
  const x = c[0] - p[0], y = c[1] - p[1], z = c[2] - p[2], l = Math.hypot(x, y, z);
  return l > 1e-6 ? Math.max(0, (x * d[0] + y * d[1] + z * d[2]) / l) : 0;
}

/* The push this tick (m/s²) at time t of a push lasting tau that plans dv: a half-sine stroke whose area is dv, plus what
   the linear damping `lin` (1/s) takes at speed `along`. Never past cap, and nothing once a step of dt would pass vMax. */
export function pushAccel(t, tau, dv, along, lin, cap, vMax = Infinity, dt = 0) {
  if (!(tau > 0) || !(t >= 0) || t > tau || !(cap > 0) || !(along < vMax)) return 0;
  const keep = lin * Math.max(0, along), a = Math.max(0, dv) * (Math.PI / (2 * tau)) * Math.sin((Math.PI * t) / tau) + keep;
  const top = dt > 0 && Number.isFinite(vMax) ? (vMax - along) / dt + keep : Infinity;
  return Number.isFinite(a) ? Math.min(cap, a, top) : 0;
}

/* The drag (m/s²) on her rigid travel at speed s: the posture law `law(s)` when nothing holds her, Jolt's linear damping
   (1/s) once something does. Mirrors the Jet's `supported` branch in loco-jet.js. */
export function coastDrag(s, supported, law, damping) {
  const v = Math.max(0, s);
  return supported ? damping * v : law(v);
}

