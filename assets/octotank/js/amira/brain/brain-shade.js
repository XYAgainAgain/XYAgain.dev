import { TANK } from '../../config.js';
import { bodyReach } from '../../tank/rock-clear.js';
import { createRng, deriveSeed } from '../../../../pond/js/rng.js';
import { section } from '../../diag/sections.js';
import { LightSense, shadySpots, findNooks } from './shade-core.js';

export const PULL_KNOBS = {
  pull: 1,              // × every lazy lean toward shade; 0 leaves only hiding when spooked
  dim: 0.5, bright: 0.6,   // brightness at her eyes that counts as shade, and that ends it
  hide: 0.15,           // brightness a hiding place stays under; half shade does for a doze
  glow: 0.3, glowR: 0.6,     // appeal of a spot beside Julia, fading out over glowR m
  nearW: 0.5, whim: 0.2,     // per m to a spot, and how much chance has a say
  lean: 0.8, order: 0.1,     // drift picks: darkness's weight, and the cost of each place down the list
  nudge: 0.2,           // m a pause may move for shade
  darker: 0.2,          // brightness it must save
  forget: 600,          // s before she retries a spot she could not reach
};

const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/* What the dark offers her: shady floor to doze on, a place to hide when spooked, and pockets to feel inside. */
export class Shade {
  constructor(host, light, { hollow = null, seed = 1 } = {}) {
    const reach = bodyReach(host.mantle);
    this.host = host;
    this.knobs = { ...PULL_KNOBS };
    this.sense = new LightSense(light, host.rock);
    this.spots = shadySpots(this.sense, TANK, reach, hollow).map((s) => ({ ...s, den: false, refused: -Infinity }));
    this.nooks = findNooks(this.sense, TANK, reach, hollow).map((n, i) => ({ id: `nook${i + 1}`, ...n, dist: 0, refused: -Infinity }));
    this.rng = createRng(deriveSeed(seed, 7243));
    this.lit = -1; this.dim = false;
    this._den = { p: null, door: null, den: true };
    this._shelter = { id: 'shade', dist: 0, pull: 1 };
    const k = this.knobs;
    section('brain-controls').add({ type: 'range', name: 'Shade pull', values: [0, 0.5, 1, 2, 4], get: () => k.pull, set: (v) => { k.pull = v; }, label: () => `Shade pull: ${k.pull ? `${k.pull}×` : 'only when spooked'}` });
  }

  look() {
    const E = this.host.pose.eyeCenters(), k = this.knobs;
    let sum = 0;
    for (const e of E) sum += this.sense.at(e[0], e[1], e[2]);
    this.lit = sum / E.length;
    this.dim = this.lit <= (this.dim ? k.bright : k.dim);
  }

  _open(s) { return this.host.time - s.refused >= this.knobs.forget; }

  refuse(s) { s.refused = this.host.time; }

  hides(s) { return s.den || s.bright <= this.knobs.hide; }

  /* { id, dist, pull } for the brain, or null with no shade to go to. */
  shelter() {
    const { host: H, _shelter: o } = this, c = H.pose.center, spooked = H.brain.spooked;
    if (!(this.knobs.pull > 0) && !spooked) return null;
    let best = null, d = Infinity;
    for (const s of this.spots) { const l = flat(c, s.p); if (l < d && this._open(s) && (!spooked || this.hides(s))) { d = l; best = s; } }
    if (spooked) d = Math.min(d, H._den.dist); else if (!best) return null;
    o.dist = d; o.pull = best ? this.knobs.pull * (1 + this._glow(best.p)) : 1;
    return o;
  }

  feelable() {
    const c = this.host.pose.center;
    for (const n of this.nooks) n.dist = flat(c, n.stand);
    return this.nooks.filter((n) => this._open(n));
  }

  _glow(p) {
    const J = this.host.julia, k = this.knobs;
    return J ? k.glow * Math.max(0, 1 - Math.hypot(J.p[0] - p[0], J.p[2] - p[2]) / k.glowR) : 0;
  }

  /* Spooked, the nearest hiding place, her den included; at ease, a shady spot nearby, better beside Julia. */
  pick(spooked) {
    const c = this.host.pose.center, k = this.knobs, open = this.spots.filter((s) => this._open(s));
    if (spooked) {
      const d = this._den;
      d.p = d.door = this.host.act._denPoint();
      return [...open.filter((s) => this.hides(s)), d].sort((a, b) => flat(c, a.p) - flat(c, b.p))[0];
    }
    let best = null, score = -Infinity;
    for (const s of open) {
      const v = this._glow(s.p) - k.nearW * flat(c, s.p) + k.whim * this.rng.next();
      if (v > score) { score = v; best = s; }
    }
    return best;
  }

  _at(p) { return this.sense.floor(p[0], p[2]); }

  /* The place to drift to: her first pick, unless a later one is dark enough to be worth it. */
  lean(spots) {
    const k = this.knobs;
    let best = spots[0], score = -Infinity;
    for (let i = 0; i < spots.length; i++) {
      const v = k.pull * k.lean * (1 - this._at(spots[i])) - k.order * i;
      if (v > score) { score = v; best = spots[i]; }
    }
    return best;
  }

  /* Where to pause: the place itself, or clearly darker floor a step away. */
  nudge(p, open) {
    const k = this.knobs, here = this._at(p);
    if (!(k.pull > 0)) return p;
    let best = p, dark = here - k.darker;
    for (let i = 0; i < 8; i++) {
      const th = i * Math.PI / 4, q = [p[0] + k.nudge * Math.cos(th), p[1], p[2] + k.nudge * Math.sin(th)], b = this._at(q);
      if (b < dark && open(q)) { dark = b; best = q; }
    }
    return best;
  }
}
