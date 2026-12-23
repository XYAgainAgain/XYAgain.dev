import { register, until } from './scenarios.js';
import { section } from './sections.js';
import { SWIM_ARM_KNOBS } from '../amira/arms/arm-plant-core.js';

const r3 = (v) => +(+v).toFixed(3);

export const makeJetScenario = (longestCourse) => async function jetScenario(ctx, { dir = null, urgency = 1, variant = null, settle = 1 } = {}) {
  const { loco, arms: A, mantle: m } = ctx, jet = loco.jetMode;
  if (!jet) return { passed: false, failed: 'no jet installed' };
  await until(loco, () => false, settle);
  const wall = variant === 'wall';
  let course = dir, run = null;
  if (wall) course = [0, 0, -1];
  else if (!course) ({ dir: course, run } = longestCourse(A.sdf, m.ring().c));
  const w = { ticks: 0, lead: 0, leadTicks: 0, trailAtPeak: 0, trailMax: 0, peak: 0, p: [0, 0, 0] };
  const watch = (what) => {
    if (what !== 'thrust' && what !== 'coast') return;
    const v = jet.v, sp = jet.speed, thrust = what === 'thrust';
    w.ticks++;
    if (thrust && sp > 0.05) {
      w.leadTicks++;
      const a = jet.axis;
      if ((a[0] * v[0] + a[1] * v[1] + a[2] * v[2]) / sp > 0.8) w.lead++;
    }
    const c = m.ring().c;
    let behind = 0;
    const backs = [];
    if (sp > 0.05) for (let s = 0; s < A.arms.length; s++) {
      const arm = A.arms[s], X = A.bodies[s].X, i = (arm.n - 1) * 3, back = -((X[i] - c[0]) * v[0] + (X[i + 1] - c[1]) * v[1] + (X[i + 2] - c[2]) * v[2]) / sp;
      backs.push(`${arm.goal?.kind ?? '-'}:${r3(arm.w)}:${r3(back)}`);
      if (back >= 0.2) behind++;
    }
    w.trailMax = Math.max(w.trailMax, behind);
    if (thrust && sp >= w.peak) { w.peak = sp; w.trailAtPeak = behind; w.arms = backs; }
  };
  jet.listeners.add(watch);
  try {
    const started = jet.start({ dir: course, urgency, speed: wall ? 1 : null, reason: 'scenario', stopAtWalls: !wall });
    if (started !== true) return { passed: false, failed: `refused: ${started}` };
    await until(loco, () => jet.phase !== 'thrust', 20);
    const last = { ...jet.last };
    await until(loco, () => false, 1);
    const second = jet.start({ dir: course, urgency, reason: 'scenario' });
    if (second === true) jet.stop('second');
    let landT = 0;
    await until(loco, () => { landT += 1 / 60; return jet.phase === 'off'; }, 15);
    const planted = await until(loco, () => loco.state.stations + loco.state.planted > 0 || jet.last.stations > 0, 1);
    const out = {
      variant, course: course.map(r3), run: run === null ? null : r3(run), ...last, landed: jet.last.landed, landT: r3(landT + 1), stations: jet.last.stations ?? 0,
      leadShare: r3(w.lead / Math.max(1, w.leadTicks)), trailAtPeak: w.trailAtPeak, armsAtPeak: w.arms, trailMax: w.trailMax, secondRefused: second !== true, second: second === true ? 'started' : second,
      planted, debt: r3(jet.debt.debt),
    };
    if (wall) { out.passed = null; return out; }
    out.passed = out.peak >= 0.45 && out.peak <= 1.0 && out.leadShare >= 0.8 && out.trailMax >= 6 && (out.ended === 'spent' || out.ended === 'wall')
      && out.secondRefused && out.landed && out.landT <= 10 && planted;
    return out;
  } finally {
    jet.listeners.delete(watch);
    if (jet.phase === 'thrust') jet.stop('scenario over');
  }
};

/* Use a control so scenario teardown cannot interrupt flight. */
export function jetPress(jet) {
  const to = jet.lastClick;
  const r = jet.start({ ...(to ? { to } : { dir: [0, 1, -0.15] }), urgency: 1, reason: 'key', stopAtWalls: 'touch' });
  if (r === true) jet.lastClick = null;
  return r;
}

const jetLabel = (jet) => (jet.phase === 'thrust' ? 'Jet: thrusting' : jet.debt.ready ? 'Jet' : jet.debt.debt > jet.k.jetReady ? 'Jet: winded' : 'Jet: resting');

export function installJetDiag(jet, jetScenario) {
  const k = jet.k, loc = section('jet'), arms = section('swim-arms'), parked = section('parked');
  section('poke').add({ key: 'j', name: 'Jet', label: () => jetLabel(jet), run: () => jetPress(jet) });
  loc.add({
    name: 'Visible lift',
    switch: 'pulselift',
    on: () => !!k.pulseLift,
    label: () => `Visible lift: ${k.pulseLift ? 'on' : 'off'}`,
    hint: 'Mantle squeezes and arm strokes carry her weight. Off uses a steady upward push.',
    run: () => { k.pulseLift = !k.pulseLift; },
  });
  loc.add({
    name: 'Pulse',
    switch: 'pulse',
    on: () => !!k.pulse,
    label: () => `Pulse: ${k.pulse ? 'on' : 'off'}`,
    hint: 'Switches jets and swims between pulse and glide or a steady push. The next launch uses the new setting.',
    run: () => { k.pulse = !k.pulse; },
  });
  loc.add({ type: 'range', name: 'Pulse rate', values: [0.6, 0.9, 1.2, 1.5, 2], get: () => k.pulseHz, set: (v) => { k.pulseHz = v; }, label: () => `Pulse ${k.pulseHz} Hz at least (no source)` });
  loc.add({ type: 'range', name: 'Squeeze share', values: [0.25, 0.35, 0.5], get: () => k.pulseShare, set: (v) => { k.pulseShare = v; }, label: () => `Squeeze ${Math.round(k.pulseShare * 100)}% of a pulse (no source)` });
  loc.add({ type: 'range', name: 'Squeeze show', values: [1, 2, 3], get: () => k.pulseShow, set: (v) => { k.pulseShow = v; }, label: () => `Squeeze drawn ${k.pulseShow}× its real depth` });
  loc.add({ type: 'range', name: 'Refill swell', values: [0, 0.5, 1], get: () => k.pulseSwell, set: (v) => { k.pulseSwell = v; }, label: () => `Refill swell ${k.pulseSwell} (no source)` });
  loc.add({ type: 'range', name: 'Jet arm bundle', values: [0, 0.25, 0.5, 0.75, 1], get: () => k.bundle, set: (v) => { k.bundle = v; }, label: () => `Jet arms: ${k.bundle === 0 ? 'tight bundle' : k.bundle === 1 ? 'spread wide' : `bundle ${k.bundle}`}` });
  arms.add({
    name: 'Swim arms',
    switch: 'swimarms',
    on: () => !!k.swimArms,
    label: () => `Swim arms: ${k.swimArms ? 'on' : 'off'}`,
    hint: 'Makes her swim arms follow her wake. Off makes them trail and tuck.',
    run: () => { k.swimArms = !k.swimArms; },
  });
  arms.add({ type: 'range', name: 'Wake lag', values: [1, 2, 5, 8], get: () => k.wakeLag, set: (v) => { k.wakeLag = v; }, label: () => `Arms follow ${k.wakeLag} s of her path (design)` });
  arms.add({ type: 'range', name: 'Arm variety', values: [0, 0.5, 1, 1.5], get: () => k.armVary, set: (v) => { k.armVary = v; }, label: () => (k.armVary ? `Trailing arms vary: ${k.armVary} (design)` : 'Trailing arms all alike') });
  arms.add({ type: 'range', name: 'Trunk bow', values: [0, 0.08, 0.16, 0.24], get: () => (k.proxVary > 0 ? k.varyBow : 0), set: (v) => { k.varyBow = v; if (v > 0 && !(k.proxVary > 0)) k.proxVary = 1; }, label: () => (k.varyBow && k.proxVary > 0 ? `Trailing arms bow apart near the body: ${k.varyBow} (design)` : 'Trailing arms straight near the body') });
  arms.add({ type: 'range', name: 'Launch tuck', values: [0, 0.15, 0.3, 0.45], get: () => k.swimEase, set: (v) => { k.swimEase = v; }, label: () => (k.swimEase ? `Arms open out of a tuck over ${Math.round(k.swimEase * 100)} cm of path (design)` : 'Arms take the swim pose at launch') });
  arms.add({ type: 'range', name: 'Arm undulation', values: [0, 0.01, 0.02, 0.04], get: () => k.undulate, set: (v) => { k.undulate = v; }, label: () => `Swim arm wave ${Math.round(k.undulate * 100)} cm (a candidate)` });
  arms.add({
    name: 'Arm pump',
    switch: 'armpump',
    on: () => !!k.armPump,
    label: () => `Arm pump: ${k.armPump ? 'on' : 'off'}`,
    hint: 'Pumps her arms with the pulse. Off holds her arms through the pulse.',
    run: () => { k.armPump = !k.armPump; },
  });
  arms.add({ type: 'range', name: 'Arm pump size', values: [0.25, 0.5, 0.75, 1], get: () => k.pumpAmp, set: (v) => { k.pumpAmp = v; }, label: () => `Arm pump size ${k.pumpAmp} (design)` });
  arms.add({
    name: 'Arm pump stroke',
    switch: 'pumpcurl',
    on: () => !!(k.pumpBend || k.pumpStagger || k.pumpTouch),
    label: () => `Arm pump stroke: ${k.pumpBend || k.pumpStagger || k.pumpTouch ? 'on' : 'off'}`,
    hint: 'Curls and staggers her arm strokes, and quiets them on rock. Off uses only the base swing.',
    run: () => { const on = !(k.pumpBend || k.pumpStagger || k.pumpTouch); k.pumpBend = on ? SWIM_ARM_KNOBS.pumpBend : 0; k.pumpStagger = on ? SWIM_ARM_KNOBS.pumpStagger : 0; k.pumpTip = on ? SWIM_ARM_KNOBS.pumpTip : k.armTip; k.pumpTouch = on ? SWIM_ARM_KNOBS.pumpTouch : 0; },
  });
  arms.add({ type: 'range', name: 'Arm pump curl', values: [0, 0.5, 1, 1.5], get: () => k.pumpBend, set: (v) => { k.pumpBend = v; }, label: () => (k.pumpBend ? `Arm pump curls down the arm ${k.pumpBend}× the base's swing (design)` : 'Arm pump swings the base only') });
  arms.add({ type: 'range', name: 'Arm pump lag', values: [-0.1, 0, 0.1, 0.2], get: () => k.pumpLag, set: (v) => { k.pumpLag = v; }, label: () => `Arm pump ${k.pumpLag < 0 ? 'leads' : 'trails'} the mantle by ${Math.abs(k.pumpLag)} of a pulse` });
  arms.add({ type: 'range', name: 'Arm pump close', values: [0.29, 0.33, 0.36, 0.4], get: () => k.pumpClose, set: (v) => { k.pumpClose = v; }, label: () => `Arms close over ${k.pumpClose} of a pulse (Kazakidi et al. 2015 at 0.4)` });
  parked.add({ type: 'range', name: 'Jet assist', values: [0, 1, 2], get: () => k.assist, set: (v) => { k.assist = v; }, label: () => `Jet assist: ${['off', 'gaps and stalls', 'gaps, stalls, and climbs'][k.assist] ?? k.assist}` });
  parked.add({
    name: 'Assist when calm',
    row: 'sw-parked',
    on: () => !!k.assistCalm,
    rowLabel: 'Jet assist never leads with the mantle when calm',
    label: () => `Assist when calm: ${k.assistCalm ? 'on' : 'off'}`,
    hint: 'Keeps jet assist from leading with the mantle while she is calm.',
    run: () => { k.assistCalm = k.assistCalm ? 0 : 1; },
  });
  register('jetCheck', { label: 'Jet check', run: jetScenario });
}
