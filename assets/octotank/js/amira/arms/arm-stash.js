import { makeSdfWorld } from './arm-core.js';

/* Berths around kept things; the arm holding or reaching for one is exempt. */

export const STASH_KNOBS = {
  berth: 0.04,        // m off a kept thing; 0 lets arms lie on it
  berthIn: 0.5,       // s to grow to full
};

export class StashBerths {
  constructor(arms) {
    this.arms = arms;
    this.knobs = { ...STASH_KNOBS };
    this.list = [];
    this._b3 = [0, 0, 0]; this._c = [0, 0, 0]; this._q = [0, 0, 0, 1];
  }

  set(entries) {
    const L = this.list, t = this.arms.time;
    for (let i = L.length - 1; i >= 0; i--) if (!entries.includes(L[i].entry)) L.splice(i, 1);
    for (const e of entries) {
      if (!e?.body) continue;
      let had = false;
      for (const b of L) if (b.entry === e) { had = true; break; }
      if (had) continue;
      const prim = e.kind === 'box' ? { type: 'box', h: e.size } : e.kind === 'sphere' ? { type: 'sphere', r: e.size[0] } : { type: 'capsule', hh: e.size[0], r: e.size[1] };
      L.push({ entry: e, w: makeSdfWorld([prim], { fixed: 0 }), since: t });
    }
  }

  pose() {
    if (!(this.knobs.berth > 0)) return;
    const c = this._c, q = this._q;
    for (const b of this.list) {
      const p = b.entry.body.GetPosition(), r = b.entry.body.GetRotation();
      c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ(); q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
      b.w.move(0, c, q);
    }
  }

  /* Deepest penetration of a's sphere into a berth, normal into out; 0 when clear */
  berth(a, x, y, z, r, out) {
    const A = this.arms, k = this.knobs;
    if (!(k.berth > 0)) return 0;
    let best = 0;
    for (const b of this.list) {
      if (A.track[a] === b.entry || A.episodes[a]?.toy === b.entry) continue;
      const R = k.berth * Math.min(1, Math.max(0, (A.time - b.since) / Math.max(1e-6, k.berthIn)));
      if (!(R > 0)) continue;
      const pen = b.w.collide(x, y, z, r + R, this._b3);
      if (pen > best) { best = pen; out[0] = this._b3[0]; out[1] = this._b3[1]; out[2] = this._b3[2]; }
    }
    return best;
  }
}
