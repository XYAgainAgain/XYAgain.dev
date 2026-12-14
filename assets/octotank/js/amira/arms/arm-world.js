import { makeSdfWorld } from './arm-core.js';

/* Arms methods, called through forwarders in arms.js: each runs with the Arms as this. */

/* The static furniture as signed-distance primitives, read once from the bodies Jolt already holds. The tank's
   walls become half-spaces on their inner faces: an arm segment is longer than a wall is half thick. */
export function _buildWorld(exclude = null) {
  const prims = [], mid = [0, 0, 0];
  this.primEntry = [];
  const walls = this.phys.rigid.filter((e) => e.tag === 'wall'), rock = this.phys.rockwork;
  for (const e of walls) for (let a = 0; a < 3; a++) mid[a] += e.pos[a] / walls.length;
  for (const e of this.phys.rigid) {
    if ((e.tag !== 'wall' && e.tag !== 'panel' && e.tag !== 'rock') || e === rock?.entry) continue;
    const q = this.phys.rotationOf(e);
    if (e.tag === 'wall' && e.kind === 'box') {
      const a = e.size.indexOf(Math.min(...e.size)), side = Math.sign(e.pos[a] - mid[a]) || 1;
      const n = [0, 0, 0];
      n[a] = -side;
      prims.push({ type: 'plane', n, d: e.size[a] - side * e.pos[a] });
    } else if (e.kind === 'box') prims.push({ type: 'box', c: e.pos, h: e.size, q });
    else if (e.kind === 'sphere') prims.push({ type: 'sphere', c: e.pos, r: e.size[0] });
    else if (e.kind === 'capsule') prims.push({ type: 'capsule', c: e.pos, hh: e.size[0], r: e.size[1], q });
    else continue;
    this.primEntry.push(e);
  }
  if (this.phys.terrain) {
    prims.push({ type: 'field', distance: (x, y, z, out) => this.phys.terrain.distance(x, y, z, out) });
    this.primEntry.push(this.phys.terrain.entry);
  }
  // After the sand, so every index before it stands as in a world without the rockwork.
  if (rock?.field && rock.entry) {
    const f = rock.field;
    prims.push({ type: 'field', bounded: true, lo: f.lo, hi: f.hi, distance: (x, y, z, out) => f.distance(x, y, z, out) });
    this.primEntry.push(rock.entry);
  }
  // Loose things go in after the furniture, posed from Jolt each tick: an arm lies over a toy rather than through it.
  // `sdf` (the furniture alone) is what health() measures against.
  this.loose = this.phys.rigid.filter((e) => e !== exclude && (e.tag === 'toy' || e.tag === 'food'));
  const lp = this.loose.map((e) => (e.kind === 'box' ? { type: 'box', h: e.size } : e.kind === 'sphere' ? { type: 'sphere', r: e.size[0] } : { type: 'capsule', hh: e.size[0], r: e.size[1] }));
  this.sdf = makeSdfWorld(prims);
  const all = this.allSdf = makeSdfWorld(prims.concat(lp), { fixed: prims.length });
  this._looseAt = prims.length;
  this._primAt = new Map(this.primEntry.map((e, i) => [e, i]));
  // The loose things at rest at the origin: a toy seal's surface as it stood at the pose its anchor was issued at.
  this.looseLocal = makeSdfWorld(lp, { fixed: 0 });
  this._makeSurface();
  const phys = this.phys, knobs = this.knobs, sdf = this.sdf;
  this._berth = false;
  this._berthN = [0, 0, 0];
  this.world = {
    collide: (x, y, z, r, out, pt) => {
      const jolt = knobs.collider === 'jolt', w = knobs.looseContact ? all : sdf;
      this.world.berthHit = false;
      let pen = jolt ? phys.collideStaticSphere(x, y, z, r, out) : w.collide(x, y, z, r, out, pt);
      if (jolt && !(pen > 0)) pen = 0;
      // A thing that has stung her enough wears a berth every arm keeps out of, yielding into it as into any loose
      // thing; it pushes no toy (no toy push is recorded), and her touches and tastes still read the real shape.
      if (this._berth && this.reflexes?.berths.length) {
        const B = this._berthN, pb = this.reflexes.berth(x, y, z, r, B);
        if (pb > pen) { out[0] = B[0]; out[1] = B[1]; out[2] = B[2]; this.world.loose = true; this.world.berthHit = true; return pb; }
      }
      if (!jolt) {
        // The arm yields to a loose thing over a few ticks rather than being thrown out of it in one; a rod pushing by
        // momentum takes the whole push-out, which splitPush then shares with the toy.
        this.world.loose = pen > 0 && w === all && all.hit >= this._looseAt && !(this._rec >= 0 && this.rodToy[this._rec] && this.rodKnobs.toyPush === 'rod');
        // How far the arm meant to go into a loose thing is how hard it pushes it, once the solve is done.
        if (pen > 0 && this._rec >= 0 && w === all && all.hit >= this._looseAt) {
          this._recordPush(all.hit - this._looseAt, pen, out, x, y, z, r);
          // A rod's node remembers its deepest loose hit, so settle can split that push-out from the furniture's.
          const T = this.rodKnobs.toyPush === 'rod' ? this.rodToy[this._rec] : null;
          if (T && pt >= 0 && pt < T.length && pen > this.rodToyPen[this._rec][pt]) {
            T[pt] = all.hit - this._looseAt + 1; this.rodToyPen[this._rec][pt] = pen;
            const N = this.rodToyN[this._rec];
            N[pt * 3] = out[0]; N[pt * 3 + 1] = out[1]; N[pt * 3 + 2] = out[2];
          }
        }
        return pen;
      }
      this.world.loose = false;
      return pen;
    },
    distance: sdf.distance,
    focus: (lo, hi) => { if (knobs.collider !== 'jolt') (knobs.looseContact ? all : sdf).focus(lo, hi); },
    unfocus: () => { all.unfocus(); sdf.unfocus(); },
    // The furniture whose bounded solids a whole segment is checked against (arm-clear-core.js).
    solids: sdf,
  };
}

/* A seal's own surface as reprojectSeal reads it: allSdf primitive _surfAt, a toy's under the pose at
   _surfPose[_surfO..+7] rather than where it stands now; the last distance is kept in _surfD. */
export function _makeSurface() {
  const loc = [0, 0, 0], nl = [0, 0, 0];
  this._surfAt = -1; this._surfPose = null; this._surfO = 0; this._surfD = NaN;
  this._surface = (x, y, z, out) => {
    const i = this._surfAt, P = this._surfPose, o = this._surfO;
    let d;
    if (!P) d = this.allSdf.distanceTo(i, x, y, z, out);
    else {
      rotate(-P[o + 3], -P[o + 4], -P[o + 5], P[o + 6], x - P[o], y - P[o + 1], z - P[o + 2], loc, 0);
      d = this.looseLocal.distanceTo(i - this._looseAt, loc[0], loc[1], loc[2], nl);
      rotate(P[o + 3], P[o + 4], P[o + 5], P[o + 6], nl[0], nl[1], nl[2], out, 0);
    }
    return (this._surfD = d);
  };
}

export function _poseLoose() {
  const c = this._c, q = this._q;
  for (let i = 0; i < this.loose.length; i++) {
    const b = this.loose[i].body, p = b.GetPosition(), r = b.GetRotation();
    c[0] = p.GetX(); c[1] = p.GetY(); c[2] = p.GetZ();
    q[0] = r.GetX(); q[1] = r.GetY(); q[2] = r.GetZ(); q[3] = r.GetW();
    this.allSdf.move(this._looseAt + i, c, q);
  }
}

/* Rebuilds the loose-contact distance list and buffers when food bodies spawn or are eaten. */
export function syncLoose(exclude = null) {
  const count = this.arms.length;
  this._buildWorld(exclude);
  const nL = this.loose.length;
  if (this.pushPen.length !== count * nL) {
    this.pushPen = new Float64Array(count * nL);
    this.pushNP = new Float64Array(count * nL * 6);
    this.toyImpulse = new Float64Array(count * nL * 3);
    this._toyCnt = null;
  }
  for (let q = 0; q < count * this.S; q++) {
    if (this.touchKind[q] !== 2) continue;
    const p = this._primOf(this.touchEntry[q]);
    if (p < 0) { this.touchKind[q] = 0; this.touchEntry[q] = null; this.touchTaste[q] = null; this.touchPrim[q] = -1; }
    else this.touchPrim[q] = p;
  }
  for (let a = 0; a < count; a++) {
    const st = this.seals?.[a];
    if (!st) continue;
    for (let j = 0; j < this.S; j++) {
      if (st.kind[j] !== 2) continue;
      st.prim[j] = this._primOf(st.toy[j]);
      if (st.prim[j] >= 0) continue;
      // A departing body cannot take a seal reaction or carry a peel into the next tick.
      this.rods[a]?.rod?.unseal(j + 1);
      st.kind[j] = 0;
      st.toy[j] = null;
      this._peelClear(st, j);
      this.banks[a].releaseSeg(j);
    }
  }
  this._poseLoose();
}

/* An arm lies over toys but not over the patch that grips one: pushed out of what follows it, it would chase its own
   toy. The rest of the arm still lies over it, or it sinks in and pops out when the grip ends. */
export function _skipHeld(a) {
  const ep = this.episodes?.[a], w = this.allSdf;
  w.skip = ep?.h ? this._looseAt + this.loose.indexOf(ep.toy) : -1;
  if (ep?.h) { const j = this._segAt(this.arms[a], ep.arc); w.skipLo = j - this.knobs.gripSkip; w.skipHi = j + 1 + this.knobs.gripSkip; }
}

/* The allSdf primitive a collider entry is (furniture, the sand, or a loose thing), or -1. */
export function _primOf(entry) {
  if (!entry) return -1;
  const i = this._primAt.get(entry);
  if (i !== undefined) return i;
  const l = this.loose.indexOf(entry);
  return l >= 0 ? this._looseAt + l : -1;
}

/* Vector v turned by the unit quaternion (x, y, z, w), into out at o. */
function rotate(x, y, z, w, vx, vy, vz, out, o) {
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[o] = vx + w * tx + y * tz - z * ty; out[o + 1] = vy + w * ty + z * tx - x * tz; out[o + 2] = vz + w * tz + x * ty - y * tx;
}

export { rotate };
