import { FIXED_DT } from '../config.js';
import { rootPoint, crownFrame, meanPoint } from '../amira/body/mantle-frame-core.js';
import { suckerAt } from '../amira/arms/arm-frame-core.js';
import { Circulation } from '../water/currents.js';
import { VISUAL_KNOBS } from '../water/water-core.js';
import { snapshotLayout, sealWords, JET_PHASES, SNAIL_SIZE, ON_ROCK, IS_HELD, IS_TOUCHED } from './snapshot-core.js';

/* The tank as the drawing sees it: plain local objects under the simulation's names, filled from its snapshots. Nothing here may import the simulation, Three.js, or the DOM. */

function read3(data, o, out) { out[0] = data[o]; out[1] = data[o + 1]; out[2] = data[o + 2]; }

class Value {
  constructor() { this.x = 0; this.y = 0; this.z = 0; this.w = 1; }
  GetX() { return this.x; }
  GetY() { return this.y; }
  GetZ() { return this.z; }
  GetW() { return this.w; }
}

class MirrorBody {
  constructor() { this.p = new Value(); this.q = new Value(); }
  GetPosition() { return this.p; }
  GetRotation() { return this.q; }
  read(data, o) {
    const { p, q } = this;
    p.x = data[o]; p.y = data[o + 1]; p.z = data[o + 2];
    q.x = data[o + 3]; q.y = data[o + 4]; q.z = data[o + 5]; q.w = data[o + 6];
  }
}

function entryOf({ scaled, pose, ...entry }) {
  entry.body = new MirrorBody();
  if (pose) entry.body.read(pose, 0);
  if (scaled) entry.scale = [1, 1];
  return entry;
}

class MirrorMantle {
  constructor(d, dims, phys, roots) {
    Object.assign(this, d);
    this.phys = phys;
    this.positions = new Float32Array(dims.verts * 3);
    this.outflow = 1; this.moved = 0;
    this._ring = { c: [0, 0, 0], down: [0, -1, 0] };
    this._roots = roots;   // the bench's, whose roots aren't on its skin
  }

  ring() { return this._ring; }

  rootWorld(r, out) {
    const R = this._roots;
    if (!R) return rootPoint(this.positions, this.roots, this.origin, r, out);
    out[0] = R[r * 3]; out[1] = R[r * 3 + 1]; out[2] = R[r * 3 + 2];
    return out;
  }

  bodyFrame(out = {}) { return crownFrame(this.positions, this.roots, this.origin, this._ring, out); }

  centroid(out = [0, 0, 0]) {
    if (!this._roots) return meanPoint(this.positions, this.shell.count, this.origin, out);
    const { c } = this._ring;
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
    return out;
  }
}

class MirrorArm {
  constructor(index, n, knobs, at, part) {
    const S = n - 1;
    Object.assign(this, { index, n, knobs, restGen: 0, length: 0 });
    this.len0 = new Float64Array(S); this.arc0 = new Float64Array(n); this.rad0 = new Float64Array(n);
    this.X = part(at.X, n * 3); this.rad = part(at.rad, n);
    this.SK = part(at.SK, S * 3); this.D = part(at.D, S * 3); this.twist = part(at.twist, S);
  }
}

class MirrorRod {
  constructor(arm, at, part) {
    this.intent = arm;
    this.n = arm.n; this.restGen = 0;
    this.X = part(at.X, arm.n * 3); this.drawRad = part(at.drawRad, arm.n); this.drawRad0 = new Float64Array(arm.n);
    this.SK = part(at.SK, (arm.n - 1) * 3);
    this.D = null; this.twist = null;   // the view reads a rod's roll from SK
  }

  get index() { return this.intent.index; }
  get knobs() { return this.intent.knobs; }
  get length() { return this.intent.length; }
  get len0() { return this.intent.len0; }
  get arc0() { return this.intent.arc0; }
}

class MirrorArms {
  constructor(d, dims, { arms: knobs, suckers }, at, part) {
    this.knobs = knobs; this.suckerKnobs = suckers;
    this.arms = dims.arms.map(({ n }, a) => new MirrorArm(d.index[a], n, knobs, at.arms[a], part));
    this.rods = this.arms.map((arm, a) => (dims.arms[a].rod ? new MirrorRod(arm, at.arms[a].rod, part) : null));
    this.bodies = this.arms.map((arm, a) => (d.shadow ? arm : this.rods[a] ?? arm));
    this.rootsN = part(at.rootsN, dims.roots * 3);
    this.layouts = d.layouts;
    this.banks = d.layouts.map((L) => ({ sealed: new Uint8Array(L.n) }));
    this._frame = { m: [0, 0, 0], e1: [0, 0, 0], e2: [0, 0, 0], e3: [0, 0, 0] };
    for (const r of d.rest) this.setRest(r);
  }

  suckerPoint(a, i, out) { return suckerAt(this.bodies[a], this.layouts[a], i, this._frame, out); }

  setRest({ a, gen, length, len0, arc0, rad0, rod }) {
    const arm = this.arms[a];
    arm.restGen = gen; arm.length = length;
    arm.len0.set(len0); arm.arc0.set(arc0); arm.rad0.set(rad0);
    if (rod) { this.rods[a].restGen = rod.gen; this.rods[a].drawRad0.set(rod.drawRad0); }
  }

  setLayout({ a, layout }) {
    this.layouts[a] = layout;   // a new object: the cups and seal markers compare identity
    if (this.banks[a].sealed.length !== layout.n) this.banks[a].sealed = new Uint8Array(layout.n);
  }
}

export class MirrorAttention {
  constructor() { this.eye = -1; this.point = [0, 0, 0]; this.since = Infinity; this.lit = -1; }

  /* Her attention's eye goes to its point; the other goes back to idle glances. */
  aimEyes(parts) {
    if (parts.knobs) parts.notice = Math.exp(-this.since / Math.max(1e-3, parts.knobs.noticeFade));
    parts.lit = this.lit;
    const eye = this.eye;
    if (parts.aimedEye >= 0 && parts.aimedEye !== eye) parts.look(parts.aimedEye, null);
    if (eye >= 0) parts.look(eye, this.point);
    parts.aimedEye = eye;
  }
}

const snailOf = (s) => ({ ...s, p: [0, 0, 0], n: [0, 1, 0], dir: [0, 0, 1], surface: 'glass', plucked: null, held: null, touched: false });

export class Mirror {
  /* Takes the description's arrays over. Ready to draw at once, at the tick it was described. `flowKnobs` are the drawing's, shared with its currents. */
  constructor(d, flowKnobs = { ...VISUAL_KNOBS }) {
    const { dims, settings: k } = d;
    const at = this.at = snapshotLayout(dims);
    // The arms' arrays are views of this copy, so one pass fills them all.
    const state = this.state = new Float64Array(at.size), part = (o, n) => state.subarray(o, o + n);
    this.seed = d.seed; this.world = d.world;
    const rigid = d.rigid.map(entryOf);
    this.phys = { rigid, stepTotal: 0, get time() { return this.stepTotal * FIXED_DT; } };
    this.movers = rigid.filter((e) => e.motion !== 'static');
    this.toys = d.toys.map((i) => rigid[i]);
    this.rock = rigid[d.rock] ?? null;
    this.mantle = new MirrorMantle(d.mantle, dims, this.phys, dims.mount ? part(at.roots, dims.roots * 3) : null);
    this.arms = new MirrorArms(d.arms, dims, k, at, part);
    this.rodReset = false;   // latched until the drawing clears it
    this.water = { knobs: k.water };
    this.pose = k.eyes ? { eyeKnobs: k.eyes } : null;
    this.attention = d.attention ? new MirrorAttention() : null;
    this.jet = d.jet ? { phase: 'off', siphonDir: null, parts: null } : null;
    this._siphon = [0, 0, 0];
    this.julia = d.julia ? { entry: rigid[d.julia.entry], phase: 0, tuck: 0, reach: 0, mind: {} } : null;
    if (d.julia) this._label(d.julia);
    this.snails = d.snails ? { list: d.snails.map(snailOf), view: null, knobs: k.snails } : null;
    this.swim = d.route ? { marked: d.route, knobs: k.swim } : null;
    if (d.sand) { const { version, h, ...grid } = d.sand; this.sand = { field: { ...grid, h, version, dirty: null, knobs: k.sand } }; } else this.sand = null;
    const { mask, bakes, bakeMs, ...grid } = d.flow, knobs = Object.assign(flowKnobs, k.flow);
    this.flow = { knobs, obstacles: { mask, bakes, bakeMs }, currents: new Circulation({ ...grid, solid: mask }, knobs, d.seed) };
    this._settings = { water: this.water.knobs, flow: knobs, arms: k.arms, suckers: k.suckers, snails: k.snails, eyes: k.eyes, sand: k.sand, swim: k.swim };
    this._numbers(d.data);
    this.flow.currents.update(bakes);
  }

  /* Takes messages in order, each one once, and keeps nothing of `data`. Then advance the eyes and snails.view by one tick. */
  apply(m) {
    const { snails, flow } = this;
    if (m.settings) for (const group in m.settings) Object.assign(this._settings[group], m.settings[group]);
    if (m.rest) for (const r of m.rest) this.arms.setRest(r);
    if (m.layouts) for (const l of m.layouts) this.arms.setLayout(l);
    let born = null;
    if (m.snails) {
      for (const id of m.snails.gone) {
        const i = snails.list.findIndex((s) => s.id === id);
        if (i >= 0) {
          const [gone] = snails.list.splice(i, 1);
          snails.view?.detach(gone);
        }
      }
      born = m.snails.born.map(snailOf);
      snails.list.push(...born);
    }
    this._numbers(m.data);
    if (born) for (const s of born) snails.view?.attach(s);
    if (m.julia) this._label(m.julia);
    if (m.sand) this._sand(m.sand);
    if (m.route) this.swim.marked = m.route;
    if (m.mask) { flow.obstacles.mask.set(m.mask.mask); flow.obstacles.bakes = m.mask.bakes; flow.obstacles.bakeMs = m.mask.bakeMs; }
    flow.currents.update(flow.obstacles.bakes);
    this.jet?.parts?.aimSiphon(this.jet.siphonDir);
  }

  _numbers(data) {
    const { at, state, mantle, arms, attention, jet, julia, snails, movers } = this, P = mantle.positions;
    for (let i = 0; i < state.length; i++) state[i] = data[i];
    for (let i = 0; i < P.length; i++) P[i] = data[at.positions + i];
    this.phys.stepTotal = data[at.tick]; mantle.moved = data[at.moved]; mantle.outflow = data[at.outflow];
    if (data[at.reset]) this.rodReset = true;
    read3(data, at.ring, mantle._ring.c); read3(data, at.ring + 3, mantle._ring.down);
    if (jet) {
      jet.phase = JET_PHASES[data[at.jet]];
      read3(data, at.jet + 2, this._siphon);
      jet.siphonDir = data[at.jet + 1] ? this._siphon : null;
    }
    if (attention) { attention.eye = data[at.look]; read3(data, at.look + 1, attention.point); attention.since = data[at.look + 4]; attention.lit = data[at.lit]; }
    if (julia) { julia.phase = data[at.julia]; julia.tuck = data[at.julia + 1]; julia.reach = data[at.julia + 2]; }
    for (let i = 0; i < movers.length; i++) {
      const e = movers[i], o = at.movers[i];
      e.body.read(data, o);
      if (e.scale) { e.scale[0] = data[o + 7]; e.scale[1] = data[o + 8]; }
    }
    let w = at.size;
    for (let a = 0; a < arms.banks.length; a++) {
      const { sealed } = arms.banks[a];
      for (let i = 0; i < sealed.length; i++) sealed[i] = (data[w + (i >> 5)] >> (i & 31)) & 1;
      w += sealWords(sealed.length);
    }
    if (snails) for (const s of snails.list) { this._snail(s, data, w); w += SNAIL_SIZE; }
  }

  _snail(s, data, o) {
    const flags = data[o + 12], arm = data[o + 13];
    read3(data, o, s.p); read3(data, o + 3, s.n); read3(data, o + 6, s.dir);
    s.surface = flags & ON_ROCK ? 'rock' : 'glass';
    if (flags & IS_HELD) read3(data, o + 9, s.held ??= [0, 0, 0]); else s.held = null;
    s.touched = !!(flags & IS_TOUCHED);
    if (arm < 0) s.plucked = null; else if (s.plucked?.arm !== arm) s.plucked = { arm };
  }

  _label({ mode, job, dock }) { Object.assign(this.julia.mind, { mode, job, dock: dock ? { kind: dock } : null }); }

  _sand({ version, box, h }) {
    const f = this.sand.field, { x0, x1, z0, z1 } = box, b = f.dirty;
    for (let j = z0, k = 0; j <= z1; j++) for (let p = j * f.nx + x0, end = j * f.nx + x1; p <= end; p++) f.h[p] = h[k++];
    f.version = version;
    f.dirty = b ? { x0: Math.min(b.x0, x0), x1: Math.max(b.x1, x1), z0: Math.min(b.z0, z0), z1: Math.max(b.z1, z1) } : { x0, x1, z0, z1 };
  }
}
