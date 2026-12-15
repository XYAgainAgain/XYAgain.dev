import { penetration } from '../tank/layout.js';
import { TANK } from '../config.js';
import { runScenario, register } from './scenarios.js';
import { createRng, deriveSeed, seedFromUrl } from '../../../pond/js/rng.js';


export function attachDebug(ctx) {
  const { phys, mantle, arms, pose, panel, layoutKnobs } = ctx;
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

export const LIP_KNOBS = {
  lipRetryRest: 2,    // s
  lipLimit: 120,      // s
  armThrough: 0.5,    // Fraction of arc length beyond the far face.
  armsThrough: 3,
  hold: 2,            // s, also the post-run health wait
  past: 0.35,         // m
  depth: 0.2,         // m, sampled within ± this
  rockClear: 0.12,    // m
};

const STAGES = ['off', 'refused', 'approach', 'center', 'thread', 'haul', 'out'];
const r3 = (v) => +(+v).toFixed(3);

function sharePast(X, far, dir) {
  let all = 0, past = 0;
  for (let i = 3; i < X.length; i += 3) {
    const l = Math.hypot(X[i] - X[i - 3], X[i + 1] - X[i - 2], X[i + 2] - X[i - 1]), s0 = (X[i - 3] - far) * dir, s1 = (X[i] - far) * dir;
    all += l;
    if (s0 > 0 && s1 > 0) past += l;
    else if (s0 > 0 || s1 > 0) past += (l * Math.max(s0, s1)) / (Math.abs(s1 - s0) || 1);
  }
  return all > 0 ? past / all : 0;
}

/* Dedicated random stream keeps the goal draw independent of the simulation. */
function lipGoal(ctx, dir, far, k, seed) {
  const rng = createRng(deriveSeed(seed, 0x11b)), x = far + dir * k.past;
  const clear = (z) => (ctx.rocks ?? []).every((r) => Math.hypot(x - r.pos[0], z - r.pos[2]) > (r.kind === 'sphere' ? r.size[0] : Math.hypot(r.size[0], r.size[2])) + k.rockClear);
  let z = 0, tries = 0;
  do { z = rng.range(-k.depth, k.depth); tries++; } while (!clear(z) && tries < 32);
  return { goal: [x, 0, z], tries, clear: clear(z) };
}

async function lip(ctx, opts = {}) {
  const k = { ...LIP_KNOBS, ...opts }, urgency = opts.urgency ?? 0.6;
  const { loco, mantle: m, arms, panel, layoutKnobs: L } = ctx, sq = loco.modes.get('squeeze'), att = ctx.attention?.knobs;
  if (!loco.canPlant) return { passed: false, failed: 'no plant support in the arms yet' };
  if (ctx.watch) throw new Error('lip: a watch is already running');
  const seed = Number.isFinite(opts.seed) ? opts.seed | 0 : ctx.seed ?? seedFromUrl();
  const n = m.shell.count, vm = m.vertexMass, nA = arms.bodies.length;
  let mass = 0;
  for (let i = 0; i < n; i++) mass += vm[i];
  const com = () => {
    const P = m.positions, o = m.origin;
    let x = 0;
    for (let i = 0; i < n; i++) x += vm[i] * (P[i * 3] + o[0]);
    return x / mass;
  };
  const dir = com() > L.panelX ? -1 : 1, far = L.panelX + dir * L.panelT / 2;
  const { goal, tries, clear } = lipGoal(ctx, dir, far, k, seed);
  const w = {
    nan: 0, penetration: 0, edgePenetration: 0, volumeMin: Infinity, volumeMax: 0, escaped: 0, strainMax: 0,
    centerShareBest: 0, centerPastBest: -Infinity, armBest: new Array(nA).fill(0), armsThroughBest: 0, stage: 0, exceptionT: 0, passageT: 0,
  };
  const t0 = loco.time, p = [0, 0, 0];
  let heldFrom = null, doneAt = null, judging = true, tPrev = t0;
  ctx.watch = () => {
    const P = m.positions, o = m.origin, h = m.health(), t = loco.time, dt = t - tPrev;
    tPrev = t;
    w.nan += h.nan; w.strainMax = Math.max(w.strainMax, h.strainMax);
    w.volumeMin = Math.min(w.volumeMin, h.volume); w.volumeMax = Math.max(w.volumeMax, h.volume);
    let past = 0, x = 0;
    for (let i = 0; i < n; i++) {
      p[0] = P[i * 3] + o[0]; p[1] = P[i * 3 + 1] + o[1]; p[2] = P[i * 3 + 2] + o[2];
      w.penetration = Math.max(w.penetration, penetration(p, panel));
      if (p[0] < -TANK.w / 2 - 0.01 || p[0] > TANK.w / 2 + 0.01 || p[1] < -0.01 || p[1] > TANK.h + 0.01 || Math.abs(p[2]) > TANK.d / 2 + 0.01) w.escaped++;
      x += vm[i] * p[0];
      if ((p[0] - far) * dir > 0) past += vm[i];
    }
    // A shell face can bridge the lip even when its vertices are clear.
    for (const [a, b] of m.edges) {
      p[0] = (P[a * 3] + P[b * 3]) / 2 + o[0]; p[1] = (P[a * 3 + 1] + P[b * 3 + 1]) / 2 + o[1]; p[2] = (P[a * 3 + 2] + P[b * 3 + 2]) / 2 + o[2];
      w.edgePenetration = Math.max(w.edgePenetration, penetration(p, panel));
    }
    if (!judging) return;
    const comPast = (x / mass - far) * dir;
    w.centerShareBest = Math.max(w.centerShareBest, past / mass); w.centerPastBest = Math.max(w.centerPastBest, comPast);
    let through = 0;
    for (let a = 0; a < nA; a++) {
      const s = sharePast(arms.bodies[a].X, far, dir);
      w.armBest[a] = Math.max(w.armBest[a], s);
      if (s >= k.armThrough) through++;
    }
    w.armsThroughBest = Math.max(w.armsThroughBest, through);
    if (sq) {
      w.stage = Math.max(w.stage, STAGES.indexOf(sq.stage));
      // The one-way carry exception keys on the active desire's source.
      if (sq.active) { w.passageT += dt; if (loco.desire?.source === 'squeeze') w.exceptionT += dt; }
    }
    if (doneAt !== null) return;
    if (comPast > 0 && through >= k.armsThrough) { heldFrom ??= t; if (t - heldFrom >= k.hold) doneAt = t - t0; } else heldFrom = null;
  };
  const curious = att?.curious;
  if (att) att.curious = false;
  const ends = [];
  let sends = 0, refusals = 0, desire = null, due = t0, finish = Infinity;
  const send = () => {
    desire = loco.want(goal, { urgency, source: 'lip' });
    if (desire) sends++;
    else { refusals++; due = loco.time + k.lipRetryRest; }
  };
  try {
    await new Promise((resolve, reject) => {
      const watch = ctx.watch;
      send();
      ctx.watch = () => {
        try {
          watch();
          if (desire && loco.desire !== desire) {
            ends.push({ arrived: desire.arrived, failed: desire.failed, t: r3(loco.time - t0) });
            desire = null;
            due = loco.time + k.lipRetryRest;
          }
          if (judging && (doneAt !== null || loco.time - t0 >= k.lipLimit)) {
            judging = false;
            desire = null;
            loco.stop('scenario over');
            finish = loco.time + k.hold;
          }
          if (judging && !desire && loco.time >= due) send();
          if (loco.time >= finish) { ctx.watch = null; resolve(); }
        } catch (err) { ctx.watch = null; reject(err); }
      };
    });
  } finally {
    ctx.watch = null;
    if (att) att.curious = curious;
  }
  const end = m.health();
  const result = {
    seed, direction: dir, goal: goal.map(r3), goalTries: tries, goalClear: clear, urgency, limit: k.lipLimit,
    done: doneAt !== null, tDone: doneAt === null ? null : r3(doneAt), sends, refusals, ends,
    stage: STAGES[w.stage], centerShareBest: r3(w.centerShareBest), centerPastBest: r3(w.centerPastBest), armBest: w.armBest.map(r3), armsThroughBest: w.armsThroughBest,
    squeezeException: { applied: w.exceptionT > 0, seconds: r3(w.exceptionT), passageSeconds: r3(w.passageT) },
    nan: w.nan, penetration: +w.penetration.toFixed(5), edgePenetration: +w.edgePenetration.toFixed(5), volumeMin: r3(w.volumeMin), volumeMax: r3(w.volumeMax),
    escaped: w.escaped, strainMax: r3(w.strainMax), endStrain: r3(end.strainMax), endVolume: r3(end.volume),
  };
  result.stable = w.nan === 0 && Math.max(w.penetration, w.edgePenetration) < 0.012 && w.volumeMin >= 0.6 && w.volumeMax <= 1.6 && w.escaped === 0
    && end.strainMax < 0.5 && end.volume > 0.85;
  result.passed = result.done && doneAt <= k.lipLimit && result.stable;
  return result;
}

register('lip', { label: 'Over the lip', run: lip, world: 'divider' });
