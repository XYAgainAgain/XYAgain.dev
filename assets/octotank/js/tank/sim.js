import { Physics } from './physics.js';
import { buildWorld } from './world.js';
import { wantSnails } from './world-options.js';
import { registerWeight } from './sand-weight.js';
import { makePreTick, buildCurrents, createCommands } from './simulation.js';
import { buildAmira, startBrain } from '../amira/build.js';
import { bodyOptions, mantleOptions } from '../amira/body/body-options.js';
import { darkOn } from '../amira/brain/brain-options.js';
import { physicsOptions, armOptions } from '../amira/arms/arm-options.js';
import { Snails } from '../yummies/snails.js';

/* The live tank and the Node harness both start here, so both step the same tank.
   `buildBench` is passed in because the bench imports Three.js, which the worker can't; `built` runs once the world exists. */
export async function buildSim({ Jolt, params, seed, epoch, world, assets = null, buildBench = null, say = () => {}, view = [], built = null, after = null, post = null }) {
  const phys = new Physics(Jolt, physicsOptions(params));
  const { level, drive } = bodyOptions(params), mantleKnobs = mantleOptions(params), armKnobs = armOptions(params);
  const W = await buildWorld(phys, { name: world, params, seed, level, mantleKnobs, assets, light: !buildBench && darkOn(params) });
  await built?.(W);
  const { walls, panel, rocks, sand, toys, water, layoutKnobs } = W;
  const { mantle, arms, pose = null, attention = null, loco = null, carry = null, jet = null, den = null, bench = null } = buildBench
    ? buildBench({ params, phys, armKnobs, seed, toys, rocks })
    : buildAmira({ phys, W, params, seed, level, drive, mantleKnobs, armKnobs });
  const switched = { mantle, arms, loco, carry, W, say };
  const brain = startBrain(switched, { attention, pose, den, jet }, { seed, params, epoch, bench, view });
  const snails = !bench && wantSnails(params) ? new Snails({ phys, arms, mantle, world: W, seed }) : null;
  if (snails) brain?.attachSnails(snails);
  const julia = W.julia ?? null;
  julia?.meet(arms, pose);
  if (julia) brain?.attachJulia(julia);
  const ctx = { seed, phys, mantle, arms, pose, attention, loco, carry, den, brain, snails, julia, bench, rods: null, panel, walls, rocks, toys, layoutKnobs, water, world: W.name, rockwork: W.rockwork, watch: null, probe: null };
  ctx.commands = createCommands(ctx, seed);
  if (sand) registerWeight(sand.contacts, sand.field, mantle, arms);
  ctx.flow = buildCurrents(ctx, seed);
  const preTick = makePreTick({ bench, brain, attention, pose, loco, den, mantle, snails, arms, phys, sand, ctx, after, post });
  return { ctx, W, jet, switched, preTick };
}
