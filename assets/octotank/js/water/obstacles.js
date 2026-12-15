import { LAYERS } from '../config.js';

export class WaterObstacles {
  constructor(phys, waves) {
    this.phys = phys; this.waves = waves;
    const J = phys.Jolt;
    this.shape = new J.SphereShape(Math.min(waves.dx, waves.dz) * 0.35, null);
    this.shape.AddRef();
    this.query = phys.system.GetNarrowPhaseQuery();
    const axis = new J.Vec3(1, 0, 0), mat = new J.RMat44(), w = new J.Vec4(0, 0, 0, 1);
    mat.SetAxisX(axis); axis.Set(0, 1, 0); mat.SetAxisY(axis); axis.Set(0, 0, 1); mat.SetAxisZ(axis); mat.SetColumn4(3, w);
    J.destroy(axis); J.destroy(w);
    const bpl = new J.BroadPhaseLayer(0);
    this.owned = {
      mat, bpl, scale: new J.Vec3(1, 1, 1), point: new J.RVec3(), base: new J.RVec3(),
      settings: new J.CollideShapeSettings(), collector: new J.CollideShapeAnyHitCollisionCollector(),
      bp: new J.SpecifiedBroadPhaseLayerFilter(bpl), obj: new J.SpecifiedObjectLayerFilter(LAYERS.NON_MOVING),
      body: new J.BodyFilter(), filter: new J.ShapeFilter(),
    };
    this.mask = waves.solid;
    this.statics = [];
    this.pose = [];
    this.bakes = 0; this.bakeMs = 0;
  }

  invalidate() { this.dirty = true; }

  update(level) {
    let changed = this.dirty || this.level !== level;
    const { rigid } = this.phys, pose = this.pose;
    let count = 0;
    for (let i = 0; i < rigid.length; i++) {
      const e = rigid[i];
      if (e.motion !== 'static') continue;
      const k = count * 7, p = e.body.GetPosition();
      const x = p.GetX(), y = p.GetY(), z = p.GetZ(), q = e.body.GetRotation();
      const a = q.GetX(), b = q.GetY(), c = q.GetZ(), d = q.GetW();
      if (this.statics[count] !== e || pose[k] !== x || pose[k + 1] !== y || pose[k + 2] !== z ||
          pose[k + 3] !== a || pose[k + 4] !== b || pose[k + 5] !== c || pose[k + 6] !== d) {
        changed = true;
        this.statics[count] = e;
        pose[k] = x; pose[k + 1] = y; pose[k + 2] = z;
        pose[k + 3] = a; pose[k + 4] = b; pose[k + 5] = c; pose[k + 6] = d;
      }
      count++;
    }
    if (count < this.statics.length) {
      this.statics.length = count;
      pose.length = count * 7;
      changed = true;
    }
    if (!changed) return false;
    const start = performance.now(), w = this.waves, q = this.owned, rock = this.phys.rockwork?.field;
    for (let j = 0; j < w.nz; j++) for (let i = 0; i < w.nx; i++) {
      const x = i * w.dx - w.width / 2, z = j * w.dz - w.depth / 2;
      // A probe wholly inside a mesh collider hits no triangles.
      if (rock?.inside(x, level, z)) { this.mask[j * w.nx + i] = 1; continue; }
      q.point.Set(x, level, z);
      q.mat.SetTranslation(q.point); q.collector.Reset();
      this.query.CollideShape(this.shape, q.scale, q.mat, q.settings, q.base, q.collector, q.bp, q.obj, q.body, q.filter);
      this.mask[j * w.nx + i] = q.collector.HadHit() ? 1 : 0;
    }
    this.level = level; this.dirty = false; this.bakes++; this.bakeMs = performance.now() - start;
    return true;
  }

  dispose() {
    this.shape.Release();
    for (const value of Object.values(this.owned)) this.phys.Jolt.destroy(value);
  }
}
