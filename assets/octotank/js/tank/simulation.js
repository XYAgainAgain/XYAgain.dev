/* Shared by the page and the Node harness. */
export function makePreTick({ bench = null, brain, attention, pose, loco, den, mantle, snails, arms, phys, sand, ctx, after = null }) {
  return (dt) => {
    if (bench) bench.tick(dt);
    else {
      brain?.tick(dt);
      attention.tick(dt);
      pose.tick(dt, arms);
      loco.tick(dt);
      den?.tick(dt);
      mantle.tick(dt);
      snails?.tick(dt);
    }
    arms.tick(dt, phys.time);
    bench?.after(dt);
    sand?.tick(dt);
    ctx.watch?.();
    ctx.probe?.(dt);
    if (after) for (const f of after) f(dt);
  };
}

// The rods feel the tank's currents: the page passes the visuals' own, the harness a copy built the same way.
export function feedCurrents({ arms, currents, phys, water }) {
  const flow = [0, 0, 0];
  arms.ambient = (x, y, z, out) => { currents.sample(x, y, z, phys.time, water.knobs.surfaceY, flow); out[0] = flow[0]; out[1] = flow[1]; out[2] = flow[2]; };
}
