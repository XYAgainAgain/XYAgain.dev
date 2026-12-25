import { sampleVolume, ROCK_LIGHT_KNOBS } from '../../tank/rock-light-core.js';

export const SHADE_KNOBS = {
  lamp: 0.6,            // the lamp's share of a brightness; open water has the rest
  lift: 0.02,           // m off the rock; closer, the baked light blends with the rock's dark cells
  dark: 0.4,            // brightness a shady spot stays under
  eyeY: 0.1, eyeOut: 0.06,   // m from the floor and from her middle to her eyes
  floorY: 0.05,         // m; mirrors clearOfRock in rock-clear.js
  tuck: 0.75,           // share of her body's reach that a shady spot must clear
  doorClear: 1.1,       // share of it clear in front, where a trip can end
  doorFar: 0.4,         // m
  step: 0.03,           // m
  apart: 0.3,           // m between shady spots
  spots: 6,
};

export const NOOK_KNOBS = {
  dark: 0.2,            // brightness inside
  room: [0.018, 0.05],  // m clear inside: an arm fits, her body doesn't
  way: 0.015,           // m clear along the straight way in
  mouth: 0.065,         // m clear where the nook opens
  deep: [0.06, 0.25],   // m from mouth to end
  out: [0.34, 0.5],     // m from her middle to the end; nearer, her tip shoots past it
  top: 0.4,             // m
  step: 0.03,           // m
  apart: 0.2,           // m between nooks
  nooks: 8,
};

/* The baked rock light as she sees it: one brightness, 0–1. */
export class LightSense {
  constructor(light, field, knobs = {}) {
    Object.assign(this, { light, field });
    this.knobs = { ...SHADE_KNOBS, ...knobs };
    this._n = [0, 0, 0];
  }

  clear(x, y, z) { return this.field.distance(x, y, z, this._n); }

  at(x, y, z) {
    const { light, knobs: k, _n: n } = this, out = Math.max(0, k.lift - this.clear(x, y, z));
    x += n[0] * out; y += n[1] * out; z += n[2] * out;
    return k.lamp * sampleVolume(light, x, y, z, 0) + (1 - k.lamp) * Math.min(1, ROCK_LIGHT_KNOBS.reach * sampleVolume(light, x, y, z, 1));
  }

  /* What her eyes would get with her middle over floor x, z, whichever way she faces. */
  floor(x, z) {
    const { eyeY: y, eyeOut: r } = this.knobs;
    return (this.at(x + r, y, z) + this.at(x - r, y, z) + this.at(x, y, z + r) + this.at(x, y, z - r)) / 4;
  }
}

function* grid(lo, hi, step) { for (let v = lo; v <= hi + 1e-9; v += step) yield v; }

const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const inside = (b, x, z) => !!b && x >= b.x[0] && x <= b.x[1] && z >= b.z[0] && z <= b.z[1];

/* The best items first, none within `apart` of a better one. */
function thin(list, apart, most, dist) {
  const out = [];
  for (const s of list.sort((a, b) => b.score - a.score)) {
    if (out.every((o) => dist(o.p, s.p) >= apart)) out.push(s);
    if (out.length >= most) break;
  }
  return out;
}

/* Shady floor her body fits on, [{ p, door, bright }]. `door` is open floor in front, or `p` when that is open itself. `reach` is her body's, m; spots inside the `den` bounds are left out. */
export function shadySpots(sense, tank, reach, den = null) {
  const k = sense.knobs, y = k.floorY + reach * k.tuck, need = reach * k.tuck, open = reach * k.doorClear, list = [], doors = [];
  const hw = tank.w / 2 - need, hd = tank.d / 2 - need;
  for (const x of grid(-hw, hw, k.step)) for (const z of grid(-hd, hd, k.step)) {
    const room = sense.clear(x, y, z), wall = Math.min(tank.w / 2 - Math.abs(x), tank.d / 2 - Math.abs(z));
    if (room < need) continue;
    if (room >= open && wall >= open) doors.push([x, 0, z]);
    if (inside(den, x, z)) continue;
    const bright = sense.floor(x, z);
    if (bright <= k.dark) list.push({ p: [x, 0, z], bright, room, score: -bright + 2 * Math.min(room, open) });
  }
  const way = (a, b) => { const n = Math.ceil(flat(a, b) / 0.02); for (let i = 1; i < n; i++) if (sense.clear(a[0] + (b[0] - a[0]) * i / n, y, a[2] + (b[2] - a[2]) * i / n) < need * 0.95) return false; return true; };
  const spots = thin(list, k.apart, Infinity, flat).map((s) => {
    const door = s.room >= open ? s.p : doors.filter((d) => flat(d, s.p) <= k.doorFar && !inside(den, d[0], d[2])).sort((a, b) => flat(a, s.p) - flat(b, s.p)).find((d) => way(d, s.p));
    return door ? { p: s.p, door, bright: s.bright } : null;
  });
  return spots.filter(Boolean).slice(0, k.spots);
}

/* Dark pockets in the rock an arm fits into, [{ p, mouth, stand, deep }]: the far end, where it opens, and where she stands. */
export function findNooks(sense, tank, reach, den = null, knobs = {}) {
  const k = { ...NOOK_KNOBS, ...knobs }, s = sense.knobs, crown = s.floorY + reach * 0.7, open = reach * 1.05, stands = [], list = [];
  const hw = tank.w / 2 - open, hd = tank.d / 2 - open;
  for (const x of grid(-hw, hw, 0.05)) for (const z of grid(-hd, hd, 0.05)) if (!inside(den, x, z) && sense.clear(x, s.floorY + reach, z) >= open) stands.push([x, crown, z]);
  for (const x of grid(-tank.w / 2 + 0.03, tank.w / 2 - 0.03, k.step)) for (const z of grid(-tank.d / 2 + 0.03, tank.d / 2 - 0.03, k.step)) for (const y of grid(s.floorY + 0.02, k.top, k.step)) {
    const room = sense.clear(x, y, z);
    if (room < k.room[0] || room > k.room[1] || inside(den, x, z) || sense.at(x, y, z) > k.dark) continue;
    let best = null;
    for (const c of stands) {
      const dx = c[0] - x, dy = c[1] - y, dz = c[2] - z, l = Math.hypot(dx, dy, dz);
      if (l < k.out[0] || l > k.out[1]) continue;
      let mouth = 0;
      for (let d = 0.01; d < l; d += 0.01) {
        const r = sense.clear(x + dx * d / l, y + dy * d / l, z + dz * d / l);
        if (r < k.way || (!mouth && d > k.deep[1])) { mouth = -1; break; }
        if (!mouth && r >= k.mouth) mouth = d;
      }
      if (mouth >= k.deep[0] && (!best || mouth > best.deep)) best = { p: [x, y, z], mouth: [x + dx * mouth / l, y + dy * mouth / l, z + dz * mouth / l], stand: [c[0], 0, c[2]], deep: mouth, score: mouth };
    }
    if (best) list.push(best);
  }
  return thin(list, k.apart, k.nooks, (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).map(({ score, ...n }) => n);
}
