import { EYE_KNOBS } from '../amira/body/mantle-core.js';

/* What the drawing needs from the simulation, as plain data: describe() once, then one Packer message per tick, both read by Mirror (mirror.js). */

export const JET_PHASES = ['off', 'thrust', 'glide'];
export const SNAIL_SIZE = 14;   // numbers per snail: p, n, dir, held, flags, arm carrying it (-1 none)
export const ON_ROCK = 1, IS_HELD = 2, IS_TOUCHED = 4;
const SPARE = 8 * SNAIL_SIZE;   // room for new snails before a reused buffer is too small

// Simulation-owned settings the drawing reads; Mirror holds each group under the same name.
const SETTINGS = {
  water: [(s) => s.ctx.water.knobs, ['surfaceY', 'tint']],
  flow: [(s) => s.ctx.flow.knobs, ['sourceX', 'sourceZ', 'ambientSpeed', 'isolatedFlow', 'swirlScale', 'swirlRate']],
  arms: [(s) => s.ctx.arms.knobs, ['mouthDrop', 'tipRadius', 'taperPow']],
  suckers: [(s) => s.ctx.arms.suckerKnobs, ['suckerFrac']],
  snails: [(s) => s.ctx.snails?.knobs, ['speedMax']],
  eyes: [(s) => s.ctx.pose?.eyeKnobs, Object.keys(EYE_KNOBS)],
  sand: [(s) => s.W.sand?.field.knobs, ['minimum']],
  swim: [(s) => s.ctx.loco?.swimMode?.knobs, ['show']],
};

/* Offsets into a tick's numbers. Seal bits and then the snails follow at `size`, since both can change length. */
export function snapshotLayout(dims) {
  let size = 0;
  const take = (n) => { const at = size; size += n; return at; };
  const at = { tick: take(1), moved: take(1), reset: take(1), outflow: take(1), ring: take(6), jet: take(5), look: take(5), lit: take(1), julia: take(3) };
  at.roots = dims.mount ? take(dims.roots * 3) : -1;
  at.positions = take(dims.verts * 3);
  at.rootsN = take(dims.roots * 3);
  at.arms = dims.arms.map(({ n, rod }) => {
    const S = n - 1;
    return { X: take(n * 3), rad: take(n), SK: take(S * 3), D: take(S * 3), twist: take(S), rod: rod ? { X: take(n * 3), drawRad: take(n), SK: take(S * 3) } : null };
  });
  at.movers = dims.movers.map((scaled) => take(scaled ? 9 : 7));
  at.size = size;
  return at;
}

export const sealWords = (n) => Math.ceil(n / 32);

const drawn = (e) => e.tag !== 'food';   // snails are recorded separately
const moves = (e) => drawn(e) && e.motion !== 'static';

function dimsOf({ ctx: { mantle, arms, phys } }) {
  return {
    mount: typeof mantle.bodyFrame !== 'function',   // the bench's puck, whose roots aren't on its skin
    verts: mantle.shell.count, roots: mantle.roots.length,
    arms: arms.arms.map((arm, a) => ({ n: arm.n, rod: !!arms.rods[a] })),
    movers: phys.rigid.filter(moves).map((e) => !!e.scale),
  };
}

function writePose(e, data, o) {
  const p = e.body.GetPosition();
  data[o] = p.GetX(); data[o + 1] = p.GetY(); data[o + 2] = p.GetZ();
  const q = e.body.GetRotation();
  data[o + 3] = q.GetX(); data[o + 4] = q.GetY(); data[o + 5] = q.GetZ(); data[o + 6] = q.GetW();
}

function put3(data, o, v) { data[o] = v ? v[0] : 0; data[o + 1] = v ? v[1] : 0; data[o + 2] = v ? v[2] : 0; }

function writtenSize({ ctx }, at) {
  let n = at.size + (ctx.snails?.list.length ?? 0) * SNAIL_SIZE;
  for (const L of ctx.arms.layouts) n += sealWords(L.n);
  return n;
}

function writeState({ ctx, jet }, at, movers, data, reset, touched) {
  const { phys, mantle, arms, attention, julia, snails } = ctx, ring = mantle.ring();
  data[at.tick] = phys.stepTotal; data[at.moved] = mantle.moved ?? 0; data[at.reset] = reset ? 1 : 0;
  data[at.outflow] = mantle.outflow ?? 0;
  put3(data, at.ring, ring.c); put3(data, at.ring + 3, ring.down);
  data[at.jet] = jet ? JET_PHASES.indexOf(jet.phase) : 0; data[at.jet + 1] = jet?.siphonDir ? 1 : 0; put3(data, at.jet + 2, jet?.siphonDir);
  const look = attention?.pose.focus ?? attention?.glance;
  data[at.look] = look ? look.eye : -1; put3(data, at.look + 1, look?.point);
  data[at.look + 4] = attention ? attention.time - (attention.noticed ?? -Infinity) : Infinity;
  data[at.lit] = ctx.brain?.lit ?? -1;
  if (julia) { data[at.julia] = julia.phase; data[at.julia + 1] = julia.tuck; data[at.julia + 2] = julia.reach; }
  else put3(data, at.julia, null);
  if (at.roots >= 0) for (let r = 0; r < mantle.roots.length; r++) put3(data, at.roots + r * 3, mantle.rootWorld(r, SCRATCH));
  data.set(mantle.positions, at.positions);
  data.set(arms.rootsN, at.rootsN);
  for (let a = 0; a < at.arms.length; a++) {
    const o = at.arms[a], arm = arms.arms[a], rod = arms.rods[a];
    data.set(arm.X, o.X); data.set(arm.rad, o.rad); data.set(arm.SK, o.SK); data.set(arm.D, o.D); data.set(arm.twist, o.twist);
    if (rod) { data.set(rod.X, o.rod.X); data.set(rod.drawRad, o.rod.drawRad); data.set(rod.SK, o.rod.SK); }
  }
  for (let i = 0; i < movers.length; i++) {
    const e = movers[i], o = at.movers[i];
    writePose(e, data, o);
    if (e.scale) { data[o + 7] = e.scale[0]; data[o + 8] = e.scale[1]; }
  }
  let w = at.size;
  for (let a = 0; a < arms.layouts.length; a++) {
    const sealed = arms.banks[a].sealed, n = arms.layouts[a].n;
    for (let i = 0; i < n; i += 32) {
      let bits = 0;
      for (let k = 0, m = Math.min(32, n - i); k < m; k++) if (sealed[i + k]) bits |= 1 << k;
      data[w++] = bits;
    }
  }
  if (snails) for (const s of snails.list) {
    put3(data, w, s.p); put3(data, w + 3, s.n); put3(data, w + 6, s.dir); put3(data, w + 9, s.held);
    data[w + 12] = (s.surface === 'rock' ? ON_ROCK : 0) | (s.held ? IS_HELD : 0) | (touched?.has(s.id) ? IS_TOUCHED : 0);
    data[w + 13] = s.plucked ? s.plucked.arm : -1;
    w += SNAIL_SIZE;
  }
}
const SCRATCH = [0, 0, 0];

const layoutOf = (L) => ({ n: L.n, arc: L.arc.slice(), radius: L.radius.slice(), seg: L.seg.slice(), row: L.row.slice() });

function restOf(arms, a) {
  const arm = arms.arms[a], rod = arms.rods[a];
  return { a, gen: arm.restGen, length: arm.length, len0: arm.len0.slice(), arc0: arm.arc0.slice(), rad0: arm.rad0.slice(), rod: rod ? { gen: rod.restGen, drawRad0: rod.drawRad0.slice() } : null };
}

const snailOf = ({ id, tint, size, radius }) => ({ id, tint, size, radius });
const maskOf = ({ mask, bakes, bakeMs }) => ({ mask: mask.slice(), bakes, bakeMs });
const labelOf = ({ mind }) => ({ mode: mind.mode, job: mind.job ?? null, dock: mind.dock?.kind ?? null });
const routeOf = ({ marked }) => ({ rev: marked.rev, points: marked.points.map((p) => [p[0], p[1], p[2]]) });

/* `sim` is what buildSim returns. Make the Packer before the next tick, since it sends only what changes after it is made. */
export function describe(sim) {
  const { ctx, W, jet } = sim, { mantle, arms, phys, toys, julia, snails } = ctx, { shell } = mantle, field = W.sand?.field, { obstacles, currents: { waves: g } } = ctx.flow;
  const dims = dimsOf(sim), at = snapshotLayout(dims), rigid = phys.rigid.filter(drawn), data = new Float64Array(writtenSize(sim, at)), settings = {};
  writeState(sim, at, phys.rigid.filter(moves), data, false, null);
  for (const [group, [of, keys]] of Object.entries(SETTINGS)) { const from = of(sim); if (from) settings[group] = Object.fromEntries(keys.map((k) => [k, from[k]])); }
  return {
    dims, data, settings, seed: ctx.seed, world: ctx.world, jet: !!jet, attention: !!ctx.attention,
    mantle: {
      origin: [...mantle.origin], roots: Array.from(mantle.roots), edges: mantle.edges.map((e) => [...e]), neighbors: mantle.neighbors?.map((n) => n.slice()) ?? null,
      shell: { count: shell.count, faces: shell.faces.slice(), positions: shell.positions.slice(), eyes: shell.eyes ? Array.from(shell.eyes) : null, siphon: shell.siphon ?? -1, siphonPoint: shell.siphonPoint ? [...shell.siphonPoint] : null },
    },
    arms: { shadow: arms.shadow, index: arms.arms.map((arm) => arm.index), rest: arms.arms.map((_, a) => restOf(arms, a)), layouts: arms.layouts.map(layoutOf) },
    rigid: rigid.map((e) => {
      let pose = null;
      if (e.motion === 'static') writePose(e, pose = new Array(7), 0);
      return { tag: e.tag, kind: e.kind, size: [...e.size], pos: [...e.pos], motion: e.motion, taste: e.taste, water: e.water ? { tint: e.water.tint } : null, scaled: !!e.scale, pose };
    }),
    toys: toys.map((t) => rigid.indexOf(t)), rock: W.rockwork ? rigid.indexOf(W.rockwork.entry) : -1,
    julia: julia ? { entry: rigid.indexOf(julia.entry), ...labelOf(julia) } : null,
    snails: snails?.list.map(snailOf) ?? null,
    sand: field ? { width: field.width, depth: field.depth, nx: field.nx, nz: field.nz, dx: field.dx, dz: field.dz, version: field.version, h: field.h.slice() } : null,
    flow: { width: g.width, depth: g.depth, nx: g.nx, nz: g.nz, dx: g.dx, dz: g.dz, ...maskOf(obstacles) },
    route: ctx.loco?.swimMode ? routeOf(ctx.loco.swimMode) : null,
  };
}

/* Call pack() right after each fixedStep, or again after an edit while paused. It takes over field.dirty, which it clears. */
export class Packer {
  constructor(sim) {
    const { ctx, W } = this.sim = sim, { arms, julia, snails } = ctx;
    this.at = snapshotLayout(dimsOf(sim));
    this.movers = ctx.phys.rigid.filter(moves);
    this.reset = false; this.touched = new Set();
    this.layouts = [...arms.layouts];
    this.gens = arms.arms.map((arm, a) => [arm.restGen, arms.rods[a]?.restGen]);
    this.snails = snails ? [...snails.list] : null;
    this.label = julia ? labelOf(julia) : null;
    this.bakes = ctx.flow.obstacles.bakes; this.route = ctx.loco?.swimMode?.marked.rev;
    if (W.sand) { this.sand = W.sand.field.version; W.sand.field.dirty = null; }
    this.watch = Object.entries(SETTINGS).flatMap(([group, [of, keys]]) => { const from = of(sim); return from ? keys.map((key) => ({ group, key, from, last: from[key] })) : []; });
    if (sim.preTick) sim.preTick.beforeArms = () => this.beforeArms();
  }

  /* arms.tick consumes a rod's reset and replaces the tastes that the snails' tick saw. */
  beforeArms() {
    const { arms, snails } = this.sim.ctx;
    for (const rod of arms.rods) if (rod && !rod.started) this.reset = true;
    if (!snails) return;
    this.touched.clear();
    for (const t of arms.tastes) if (t.thing) this.touched.add(t.thing);
  }

  /* `buffer`: a finished message's `data`, or its ArrayBuffer, to fill again. */
  pack(buffer = null) {
    const { sim, at } = this, { ctx } = sim, need = writtenSize(sim, at);
    let data = buffer instanceof ArrayBuffer ? new Float64Array(buffer) : buffer;
    if (!(data?.length >= need)) data = new Float64Array(need + SPARE);
    writeState(sim, at, this.movers, data, this.reset, this.touched);
    this.reset = false;
    const message = { tick: ctx.phys.stepTotal, data }, transfer = [data.buffer];
    this._arms(ctx.arms, message);
    this._settings(message);
    if (this.snails) this._snails(ctx.snails.list, message);
    if (this.label) this._label(ctx.julia, message);
    if (sim.W.sand) this._sand(sim.W.sand.field, message, transfer);
    const { obstacles } = ctx.flow, swim = ctx.loco?.swimMode;
    if (obstacles.bakes !== this.bakes) { this.bakes = obstacles.bakes; message.mask = maskOf(obstacles); transfer.push(message.mask.mask.buffer); }
    if (swim && swim.marked.rev !== this.route) { this.route = swim.marked.rev; message.route = routeOf(swim); }
    return { message, transfer };
  }

  _arms(arms, message) {
    for (let a = 0; a < this.layouts.length; a++) {
      const L = arms.layouts[a], gens = this.gens[a], gen = arms.arms[a].restGen, rodGen = arms.rods[a]?.restGen;
      if (L !== this.layouts[a]) { this.layouts[a] = L; (message.layouts ??= []).push({ a, layout: layoutOf(L) }); }
      if (gen !== gens[0] || rodGen !== gens[1]) { gens[0] = gen; gens[1] = rodGen; (message.rest ??= []).push(restOf(arms, a)); }
    }
  }

  _settings(message) {
    for (const w of this.watch) {
      const value = w.from[w.key];
      if (Object.is(value, w.last)) continue;
      w.last = value;
      ((message.settings ??= {})[w.group] ??= {})[w.key] = value;
    }
  }

  _snails(list, message) {
    const was = this.snails;
    let same = list.length === was.length;
    for (let i = 0; same && i < list.length; i++) same = list[i] === was[i];
    if (same) return;
    message.snails = { gone: was.filter((s) => !list.includes(s)).map((s) => s.id), born: list.filter((s) => !was.includes(s)).map(snailOf) };
    this.snails = [...list];
  }

  _label(julia, message) {
    const { mind } = julia, was = this.label;
    if (mind.mode === was.mode && (mind.job ?? null) === was.job && (mind.dock?.kind ?? null) === was.dock) return;
    message.julia = this.label = labelOf(julia);
  }

  _sand(f, message, transfer) {
    if (f.version === this.sand) return;
    this.sand = f.version;
    const { x0, x1, z0, z1 } = f.dirty ?? { x0: 0, x1: f.nx - 1, z0: 0, z1: f.nz - 1 }, h = new Float32Array((x1 - x0 + 1) * (z1 - z0 + 1));
    for (let j = z0, k = 0; j <= z1; j++) for (let p = j * f.nx + x0, end = j * f.nx + x1; p <= end; p++) h[k++] = f.h[p];
    f.dirty = null;
    message.sand = { version: f.version, box: { x0, x1, z0, z1 }, h };
    transfer.push(h.buffer);
  }
}
