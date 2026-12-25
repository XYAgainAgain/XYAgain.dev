import { SHAPE } from '../../julia/julia-core.js';

export const FRIGHT_KNOBS = {
  after: 5,             // s for the toys to settle when the tank starts
  heavy: 0.4,           // N in water
  fast: 0.3,            // m/s down
  stop: 0.5,            // share of that left after the landing
  near: 0.45,           // m from her middle, flat
  mine: 3,              // s after she last touched it, a landing is her doing
  bumpSpeed: 0.02,      // m/s
  bumpGap: 0.1,         // m from Julia's shell to Amira's middle
  bumpEvery: 10,        // s
};

/* Notices heavy toys that land near her, and Julia bumping her in her sleep. */
export class Frights {
  constructor(host, knobs = {}) {
    this.host = host;
    this.knobs = { ...FRIGHT_KNOBS, ...knobs };
    this.heavy = [];
    for (const [id, i] of host.toyAt) { const e = host.toys[i]; if ((e.water?.weightInWater ?? 0) >= this.knobs.heavy) this.heavy.push({ id, e, down: 0, touched: -Infinity }); }
    this.bumpedAt = -Infinity;
  }

  /* `quiet` keeps up with the toys but frightens nobody. */
  tick(quiet = false) {
    const H = this.host, B = H.brain, A = H.arms, k = this.knobs, c = H.pose.center, D = B.T.disturb, now = H.time;
    for (const h of this.heavy) {
      if (A.tastes.some((o) => o.thing === h.id) || A.episodes.some((ep) => ep?.toy === h.e)) h.touched = now;
      const was = h.down, down = h.down = -A.phys.bodies.GetLinearVelocity(h.e.id).GetY();
      if (quiet || now < k.after || was < k.fast || down > was * k.stop || now - h.touched < k.mine) continue;
      const p = h.e.body.GetPosition();
      if (Math.hypot(p.GetX() - c[0], p.GetZ() - c[2]) <= k.near) B.disturb(D.thud, { scare: h.id });
    }
    const J = H.julia;
    if (quiet || !J || !B.rest.asleep || now - this.bumpedAt < k.bumpEvery || Math.hypot(...J.v) < k.bumpSpeed) return;
    if (!J.pushed && Math.hypot(J.p[0] - c[0], J.p[1] - c[1], J.p[2] - c[2]) > SHAPE.r + k.bumpGap) return;
    this.bumpedAt = now;
    B.disturb(D.juliaBump);
  }
}
