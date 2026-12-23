import { runScenario } from './scenarios.js';
import './lip-scenario.js';

export function attachDebug(ctx) {
  const { phys, mantle, arms, pose, layoutKnobs } = ctx;
  const send = (kind, value, run) => ctx.commands ? ctx.commands.send({ kind, value }, ({ value }) => run(value), { preview: true }) : run(value);
  const tank = {
    commands: ctx.commands,
    phys, mantle, arms, pose, toys: ctx.toys, snails: ctx.snails ?? null,
    knobs: { mantle: mantle.knobs, arms: arms.knobs, pose: pose?.knobs, layout: layoutKnobs, suckers: arms.suckerKnobs, rod: arms.rodKnobs, reflexes: arms.reflexes.knobs, stash: arms.stash.knobs, blocked: arms.blocked.knobs },
    get stats() { return { step: phys.stats(), sim: phys.time, verts: mantle.shell.count, drive: mantle.drive, iterations: mantle.knobs.iterations, backend: document.documentElement.dataset.backend }; },
    resetStats: () => phys.resetStats(),
    setPressure: (pa) => send('pressure', pa, (v) => mantle.setPressurePa(v)),
    setIterations: (n) => send('iterations', n, (v) => mantle.setIterations(v)),
    setDrive: (mode) => send('drive', mode, (v) => mantle.setDrive(v)),
    health: () => mantle.health(),
    tip: (angle, axis) => send('tip', [angle, axis && [...axis]], ([a, dir]) => { mantle.tip(a, dir); arms?.handReset(); }),
    up: () => mantle.up(),
    // Noxious severity is in (0, 1].
    taste: (i, taste = 'toy', severity) => {
      const t = ctx.toys[i];
      if (!t) return null;
      send('taste', [i, String(taste), severity], ([index, name, amount]) => {
        ctx.toys[index].taste = name;
        if (amount !== undefined) ctx.toys[index].severity = +amount;
      });
      return String(taste);
    },
    loco: ctx.loco ?? null,
    scenario: (name, opts) => new Promise((resolve, reject) => {
      const options = opts ? { ...opts } : {};
      const start = () => runScenario(name, ctx, options).then(resolve, reject);
      if (ctx.commands) ctx.commands.send({ kind: 'scenario', name, options }, start);
      else start();
    }),
    get scenarioPhase() { return ctx.phase ?? null; },
    // Probe runs at the end of pre-step. Null clears it.
    setProbe: (fn) => { ctx.probe = typeof fn === 'function' ? fn : null; },
  };
  if (ctx.loco) tank.knobs.loco = ctx.loco.knobs;
  if (ctx.snails) tank.knobs.snails = ctx.snails.knobs;
  if (ctx.brain) { tank.brain = ctx.brain; tank.knobs.brain = ctx.brain.knobs; }
  tank.passages = ctx.rockwork?.passages ?? [];
  tank.passageNotes = ctx.rockwork?.notes ?? [];
  return tank;
}

/* Every handle the console gets on a simulation that shares its thread. */
export function simTank({ ctx, W }) {
  const tank = attachDebug(ctx), { bench, attention, carry, den, loco, water, julia } = ctx, { sand } = W;
  if (bench) { tank.bench = bench; tank.knobs.bench = bench.mount.k; }
  tank.attention = attention; if (attention) tank.knobs.attention = attention.knobs;
  tank.carry = carry;
  if (den) { tank.den = den; tank.knobs.den = den.knobs; }
  if (loco?.wander) { tank.travel = loco.wander.travel; tank.knobs.travel = loco.wander.travel.knobs; }
  if (loco?.hopMode) { tank.hop = loco.hopMode; tank.knobs.hop = loco.hopMode.knobs; }
  tank.water = water; tank.knobs.water = water.knobs;
  tank.julia = julia;
  if (sand) { tank.sand = sand; tank.knobs.sand = sand.knobs; }
  return tank;
}
