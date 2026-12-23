import { TANK, LAYERS } from '../config.js';
import { SnailsCore, SNAIL_KNOBS, snailQuat, primitiveRockDistance } from './snails-core.js';

export { SNAIL_KNOBS };

export class Snails {
  constructor({ phys, arms = null, mantle = null, world = null, seed = 1, knobs = {} } = {}) {
    this.phys = phys;
    this.arms = arms;
    this.mantle = mantle;
    this._her = [0, 0, 0];
    this._q = [0, 0, 0, 1];

    // Guard kinematic inverseMass: Jolt stores density-derived values and asserts in debug.
    if (phys && !phys._kinematicInvGuard) {
      const raw = phys.inverseMass.bind(phys);
      phys.inverseMass = (e) => (e?.motion === 'dynamic' ? raw(e) : 0);
      phys._kinematicInvGuard = true;
    }

    const field = world?.rockwork?.field ?? null;
    const rockDist = field
      ? (x, y, z, out) => field.distance(x, y, z, out)
      : primitiveRockDistance([...(world?.panel ?? []), ...(world?.rocks ?? [])].map((e) => ({
          kind: e.kind, pos: e.pos, size: e.size, rot: phys.rotationOf(e),
        })));
    const floorAt = world?.sand
      ? (x, z) => world.sand.field.sample(x, z)
      : () => world?.layout?.tank?.substrate ?? 0.05;
    const waterY = world?.water?.knobs?.surfaceY ?? world?.layout?.tank?.water ?? 0.9;
    const herPos = mantle ? () => mantle.centroid(this._her) : null;

    this.core = new SnailsCore({ seed, tank: TANK, waterY, floorAt, rockDist, herPos, knobs });
    this.knobs = this.core.knobs;
    this.list = this.core.list;
    this.onGone = this.core.onGone;

    for (const s of this.list) this._attach(s);
    if (this.list.length) this.arms?.syncLoose();
  }

  get meals() { return this.core.meals; }
  get mealLog() { return this.core.mealLog; }
  get time() { return this.core.time; }
  get pendingRespawns() { return this.core.pendingRespawns; }
  get nextRespawnAt() { return this.core.nextRespawnAt; }

  _bodyPos(s, out) {
    out[0] = s.p[0] + s.n[0] * s.radius;
    out[1] = s.p[1] + s.n[1] * s.radius;
    out[2] = s.p[2] + s.n[2] * s.radius;
    return out;
  }

  _attach(s) {
    const q = snailQuat(s.n, s.dir, this._q), b = this._bodyPos(s, [0, 0, 0]);
    const entry = this.phys.addRigid('sphere', [s.radius], b, {
      rot: q, motion: 'kinematic', layer: LAYERS.TOYS, friction: 0.5, restitution: 0.02,
    });
    entry.tag = 'food';
    entry.taste = 'food';
    entry.thingId = s.id;
    entry.thingKind = 'snail';
    entry.snail = s;
    s.entry = entry;
  }

  _releaseArmsFrom(entry, why = 'drop') {
    const A = this.arms;
    if (!A || !entry) return;
    const reflexes = A.reflexes;
    for (let a = 0; a < A.arms.length; a++) {
      const arm = A.arms[a];
      if (A.episodes[a]?.toy === entry) {
        const wasFetch = arm.goal?.kind === 'fetch';
        A.dropToy(arm.index, why);
        if (wasFetch) arm.idle();
      }
      if (A.track[a] === entry) {
        A.track[a] = null;
        if (arm.goal?.kind === 'reach') arm.idle();
      }
      if (arm.goal?.keepOut?.entry === entry) delete arm.goal.keepOut;
      if (reflexes.stash[a]?.toy === entry) reflexes.stash[a] = null;
      if (reflexes.entry[a] === entry) reflexes.entry[a] = null;
      A.ignore[a]?.delete(entry);
      A._tasting?.[a]?.delete(entry);
    }
    const berth = reflexes.berths.findIndex((b) => b.entry === entry);
    if (berth >= 0) reflexes.berths.splice(berth, 1);
    reflexes.latch.m.delete(entry);
    A.familiar.m.delete(entry);
  }

  _detach(s) {
    if (s.entry) {
      this._releaseArmsFrom(s.entry, 'drop');
      this.arms?.syncLoose(s.entry);
      this.phys.removeRigid(s.entry);
      s.entry = null;
    }
  }

  // Kinematic–kinematic constraints report zero lambda; break grip by pull distance.
  _checkGrips() {
    const A = this.arms;
    if (!A) return;
    const k = this.knobs, G = A.gripPos;
    for (let a = 0; a < A.arms.length; a++) {
      const ep = A.episodes[a];
      if (!ep?.h || !ep.toy?.snail || ep.toy.snail.plucked) continue;
      const s = ep.toy.snail;
      const bx = s.p[0] + s.n[0] * s.radius, by = s.p[1] + s.n[1] * s.radius, bz = s.p[2] + s.n[2] * s.radius;
      const pull = Math.hypot(G[a * 3] - bx, G[a * 3 + 1] - by, G[a * 3 + 2] - bz) - s.radius;
      if (pull > k.clingBreak || A.time - ep.gripT > k.clingHold) {
        const wasFetch = A.arms[a].goal?.kind === 'fetch';
        A.dropToy(A.arms[a].index, pull > k.clingBreak ? 'break' : 'moveOn');
        if (wasFetch) A.arms[a].idle();
      }
    }
  }

  spawn(opts) {
    const s = this.core.spawn(opts);
    if (!s) return null;
    this._attach(s);
    this.arms?.syncLoose();
    return s;
  }

  eat(id) {
    return this.core.eat(id, (removed) => this._detach(removed));
  }

  pluck(id, a) {
    const s = this.core.get(id);
    if (!s?.entry || s.plucked || !this.arms) return false;
    s.plucked = { arm: a };
    return true;
  }

  unpluck(id) {
    const s = this.core.get(id);
    if (!s?.plucked) return false;
    s.plucked = s.held = null;
    if (s.entry) {
      const b = this._bodyPos(s, [0, 0, 0]), q = snailQuat(s.n, s.dir, this._q);
      this.phys.teleport(s.entry, b[0], b[1], b[2], q[0], q[1], q[2], q[3]);
    }
    return true;
  }

  get(id) { return this.core.get(id); }
  byEntry(entry) { return this.core.byEntry(entry); }
  describe() { return this.core.describe(); }

  tick(dt) {
    if (!(dt > 0)) return;
    this._checkGrips();
    const spawned = this.core.tick(dt);
    if (spawned) {
      this._attach(spawned);
      this.arms?.syncLoose();
    }
    const q = this._q;
    const G = this.arms?.gripPos;
    for (const s of this.list) {
      snailQuat(s.n, s.dir, q);
      if (s.plucked && s.entry && G) {
        const a = s.plucked.arm, x = G[a * 3], y = G[a * 3 + 1], z = G[a * 3 + 2];
        this.phys.moveKinematic(s.entry, x, y, z, q[0], q[1], q[2], q[3], dt);
        const h = s.held ??= [0, 0, 0];   // where her grip carries it
        h[0] = x - s.n[0] * s.radius; h[1] = y - s.n[1] * s.radius; h[2] = z - s.n[2] * s.radius;
        continue;
      }
      if (s !== spawned && s.entry) {
        this.phys.moveKinematic(
          s.entry,
          s.p[0] + s.n[0] * s.radius,
          s.p[1] + s.n[1] * s.radius,
          s.p[2] + s.n[2] * s.radius,
          q[0], q[1], q[2], q[3], dt,
        );
      }
    }
  }

  destroy() {
    for (const s of [...this.list]) this._detach(s);
    this.list.length = 0;
    this.onGone.length = 0;
  }
}
