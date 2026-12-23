import { TANK } from '../config.js';
import { VISUAL_KNOBS } from '../water/water-core.js';
import { WaterObstacles } from '../water/obstacles.js';
import { Circulation } from '../water/currents.js';

export function createCommands(ctx, seed) {
  const capacity = 18000, log = [], pending = [];
  // open is the first tick whose command boundary has yet to run.
  let paused = false, applying = false, sequence = 0, next = 0, lastMerge = null, open = 0;
  function flush() {
    if (!pending.length || applying) return;
    applying = true;
    try {
      for (let i = 0; i < pending.length;) {
        const { record, run, preview } = pending[i];
        if (paused && !preview) { i++; continue; }
        pending.splice(i, 1);
        run(record);
        record.applied = ctx.phys.stepTotal;
      }
      if (paused) ctx.flow?.refresh();
    } finally { applying = false; }
  }
  return {
    seed, epoch: ctx.brain?.epoch, flush, resumes: 0,
    boundary() { flush(); open = ctx.phys.stepTotal + 2; },
    get log() { return log.length < capacity ? log.slice() : log.slice(next).concat(log.slice(0, next)); },
    pause(value) {
      if (paused && !value) this.resumes++;
      paused = value;
      if (paused) flush();
    },
    send(input, run, { preview = false, merge = input.kind === 'drag' ? 'drag' : null } = {}) {
      const tick = Math.max(ctx.phys.stepTotal + 1, open);
      const last = log[(next + capacity - 1) % capacity];
      // Merge only adjacent same-kind inputs so intervening clicks or resets see earlier state.
      if (merge && merge === lastMerge && last?.tick === tick && !applying) {
        if (last.applied === null) pending.pop();
        next = (next + capacity - 1) % capacity;
      }
      const record = { ...input, tick, sequence: sequence++, applied: null };
      log[next] = record;
      next = (next + 1) % capacity;
      lastMerge = merge;
      pending.push({ record, run, preview });
      if (paused) flush();
      return record;
    },
    away(duration, epoch) {
      if (ctx.brain && duration > 2000) this.send({ kind: 'away', duration, epoch }, (event) => { ctx.brain.awayEpoch = event.epoch; });
    },
  };
}

export function buildCurrents({ phys, arms, water }, seed) {
  const { w: width, d: depth } = TANK, nx = 128, nz = Math.round(nx * depth / width);
  const grid = { width, depth, nx, nz, dx: width / (nx - 1), dz: depth / (nz - 1), solid: new Uint8Array(nx * nz) };
  const knobs = { ...VISUAL_KNOBS, sourceX: -width / 2 + 0.08, sourceZ: -depth / 2 + 0.06 };
  const obstacles = new WaterObstacles(phys, grid);
  const currents = new Circulation(grid, knobs, seed);
  const refresh = () => {
    obstacles.update(water.knobs.surfaceY);
    currents.update(obstacles.bakes);
  };
  refresh();
  feedCurrents({ arms, currents, phys, water });
  return { knobs, obstacles, currents, refresh, rebuild() { obstacles.invalidate(); refresh(); } };
}

// Shared by page and Node harness.
export function makePreTick({ bench = null, brain, attention, pose, loco, den, mantle, snails, arms, phys, sand, ctx, after = null, post = null, bodyParts = null }) {
  const preTick = (dt) => {
    ctx.commands?.boundary();
    if (bench) bench.tick(dt);
    else {
      brain?.tick(dt);
      attention.tick(dt);
      pose.tick(dt, arms, phys.stepTotal);
      loco.tick(dt);
      den?.tick(dt);
      mantle.tick(dt, phys.stepTotal);
      snails?.tick(dt);
      ctx.julia?.tick(dt);
    }
    ctx.flow?.refresh();
    preTick.beforeArms?.();
    arms.tick(dt, phys.time);
    ctx.julia?.feel();
    bench?.after(dt);
    sand?.tick(dt);
    ctx.watch?.();
    ctx.probe?.(dt);
    if (after) for (const f of after) f(dt);
  };
  preTick.parts = bodyParts;
  preTick.postStep = (dt, tick) => {
    mantle.sync();
    preTick.parts?.advance(attention, dt);
    if (post) for (const f of post) f(dt, tick);
  };
  return preTick;
}

export function feedCurrents({ arms, currents, phys, water }) {
  const flow = [0, 0, 0];
  arms.ambient = (x, y, z, out) => { currents.sample(x, y, z, phys.time, water.knobs.surfaceY, flow); out[0] = flow[0]; out[1] = flow[1]; out[2] = flow[2]; };
}
