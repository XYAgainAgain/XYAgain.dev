/* Longitudinal muscle groups are ordered from the sucker side. */
function muscleLine(arms) {
  let best = null, most = -1;
  for (const arm of arms.arms) { if (!arm.act) continue; let s = 0; for (const v of arm.act) s += v; if (s > most) { most = s; best = arm; } }
  if (!best) return 'Muscles  on';
  const S = best.n - 1, A = best.act, peak = (g) => { let m = 0; for (let j = 0; j < S; j++) m = Math.max(m, A[g * S + j]); return m.toFixed(2); };
  let brace = 1;
  for (let j = 0; j < S; j++) brace = Math.max(brace, best.mus.bendStiff[j]);
  return `Muscles  arm ${best.index}   T ${peak(0)}   L ${peak(1)} ${peak(2)} ${peak(3)} ${peak(4)}   O ${peak(5)} ${peak(6)}   braced ×${brace.toFixed(2)}`;
}

const eventText = (e, arm = true) => `${arm ? `${e.arm} ` : ''}${e.kind === 'label' ? `→ ${e.text}` : `${e.kind}${e.text ? ` ${e.text}` : ''}`}${e.count > 1 ? ` ×${e.count}` : ''}`;

const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
const suckerText = (r) => `${Math.round(r.share * 100)}%${r.holds ? ` ${r.hard ? 'HARD ' : ''}${r.holds}` : r.tastes ? ` ~${r.tastes}` : ''}`;

/* The panel's text about the simulation, as plain strings by line id. */
export class Readouts {
  constructor(ctx) {
    this.ctx = ctx;
    this.exhale = 0;
    this.inhaling = false;
  }

  // Her breath's direction shows only between two readings.
  track() {
    const now = this.ctx.mantle.exhale;
    if (now !== this.exhale) { this.inhaling = now < this.exhale; this.exhale = now; }
  }

  /* `dropped`: s of time the page's clock has skipped. */
  lines(ids, { dropped = 0 } = {}) {
    const { ctx, inhaling } = this, { phys, mantle, arms, pose, loco, bench } = ctx;
    const f = { s: phys.stats(), am: arms.stats(), slot: bench ? Math.max(0, arms.slotOf(bench.index)) : 0 };
    const L = {
      physics: () => `Physics  step ${f.s.mean.toFixed(2)} ms   p95 ${f.s.p95.toFixed(2)}   dropped ${dropped.toFixed(2)} s`,
      script: () => `Script   tick ${f.s.js.mean.toFixed(2)} ms   p95 ${f.s.js.p95.toFixed(2)}   arms ${f.am.mean.toFixed(2)}`,
      'bench-physics': () => `Physics  step ${f.s.mean.toFixed(2)} ms   p95 ${f.s.p95.toFixed(2)}   tick ${f.s.js.mean.toFixed(2)} ms   arms ${f.am.mean.toFixed(2)}`,
      body: () => { const h = mantle.health(); return `Body     volume ${h.volume.toFixed(2)}   strain ${h.strainMax.toFixed(2)}   tilt ${deg(h.tilt)}${h.nan ? `   NaN ${h.nan}` : ''}`; },
      heading: () => `Heading  ${deg(pose.yaw)}${pose.turning ? ', turning' : ''}   breath ${mantle.knobs.breathDepth > 0 ? `${Math.round(mantle.pace?.rate ?? mantle.knobs.breathRate)}/min, breathing ${inhaling ? 'in' : 'out'}` : 'held'}`,
      attend: () => `Attend   ${ctx.attention?.describe() ?? '–'}`,
      brain: () => ctx.brain?.describe() ?? [],
      gait: () => `Gait     ${loco ? `${loco.describe()}   ${loco.stats().mean.toFixed(3)} ms` : '–'}`,
      assign: () => `Assign   ${loco ? loco.describeAssign() : '–'}`,
      go: () => `Go       ${loco?.goMode ? loco.goMode.describe() : '–'}`,
      arms: () => `Arms     ${arms.records.state.map((r, i) => `${i} ${r.label}`).join('  ')}`,
      // Assignments have a separate line so frequent updates leave room for other events.
      events: () => `Events   ${arms.records.recent(-1, 24).filter((e) => e.kind !== 'assign').slice(-3).map((e) => eventText(e)).join('  ·  ') || '–'}`,
      muscles: () => (arms.knobs.muscle ? muscleLine(arms) : []),
      rods: () => ctx.rods?.describe() ?? [],
      'sucker-lines': () => ctx.suckers?.describe() ?? [],
      suckers: () => `Suckers  ${arms.suckerReport().map((r, i) => `${i} ${suckerText(r)}`).join('  ')}`,
      tasted: () => `Tasted   ${arms.lastTaste ? `arm ${arms.lastTaste.arm} seg ${arms.lastTaste.seg} ${arms.lastTaste.taste} (${arms.lastTaste.tag})  salience ${arms.lastTaste.salience.toFixed(2)}${arms.lastTaste.idle ? '  idle' : ''}   ${arms.tastes.length} touching` : '–'}`,
      water: () => `Water    ${ctx.water?.enabled ? `on, surface ${ctx.water.knobs.surfaceY} m, ${(f.s.water?.mean ?? 0).toFixed(3)} ms` : 'off (?water=0)'}${ctx.water?.knobs.tint ? '   tint: pale = floats or near neutral, darker = denser' : ''}`,
      snails: () => (ctx.snails ? `Snails   ${ctx.snails.describe()}` : []),
      bench: () => bench.describe(),
      arm: () => { const rec = arms.records.state[f.slot]; return `Arm      ${rec.label}${rec.reason ? ` (${rec.reason})` : ''}${arms.resting ? ', resting' : ''}`; },
      'bench-events': () => `Events   ${arms.records.recent(f.slot, 3).map((e) => eventText(e, false)).join('  ·  ') || '–'}`,
      'bench-suckers': () => `Suckers  ${arms.suckerReport().map(suckerText).join('  ')}`,
    };
    return Object.fromEntries(ids.filter((id) => L[id]).map((id) => [id, L[id]()]));
  }
}
