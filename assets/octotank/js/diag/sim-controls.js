const DRIVES = ['force', 'pin', 'free'];
const JULIA_DOES = { hover: 'hanging about', patrol: 'out for a swim', fetch: 'heading over', turn: 'turning around', back: 'backing in', freeze: 'startled', flee: 'bolting' };
const juliaDoes = ({ mode, job, dock }) => (mode === 'hold' ? `${job === 'rest' ? 'resting on' : 'grazing'} the ${dock?.kind ?? 'rock'}` : JULIA_DOES[mode]);

/* The panel's basic controls that change the simulation, as [section, action] pairs. */
export function simControls(ctx, say) {
  const { mantle, arms, loco, bench, toys, julia } = ctx;
  let breathDepth = mantle.knobs?.breathDepth || 0.035;
  const dial = (name, key, values, unit) => ({ type: 'range', name, values, get: () => loco.knobs[key], set: (v) => { loco.knobs[key] = v; }, label: () => `${name} ${loco.knobs[key]}${unit}` });
  const flip = (knob) => () => { loco.knobs[knob] = !loco.knobs[knob]; };
  return [
    ...(julia ? [
      ['julia', { name: 'Julia', label: () => `Julia: ${juliaDoes(julia.mind)}`, run: () => julia.mind.moveOn() }],
      ['julia', { name: 'Startle her', label: () => 'Startle her', run: () => julia.startle() }],
    ] : []),
    ['water-look', { name: 'Rebuild water mask', label: () => 'Rebuild water mask', run: () => ctx.flow.rebuild() }],
    ...(ctx.snails ? [['sim', { name: 'Spawn snail', label: () => 'Spawn snail', run: () => { const s = ctx.snails.spawn({ force: true }); say(s ? `spawned ${s.id} on ${s.surface} (${ctx.snails.list.length})` : 'max snails reached'); } }]] : []),
    ...(loco ? [['sim', { key: 'w', name: 'Wander', switch: 'wander', on: () => !!loco.knobs.wander, label: () => (loco.knobs.wander ? 'Wander: on' : 'Wander: off'), run: flip('wander') }]] : []),
    ...(!bench ? [['poke', { key: 't', name: 'Tip her', label: () => 'Tip her', run: () => { mantle.tip(1.2); arms?.handReset(); } }]] : []),
    ...(loco ? [['poke', { name: 'Flip her', label: () => 'Flip her', run: () => { mantle.tip(2.9); arms?.handReset(); } }]] : []),
    ...(ctx.brain ? [['poke', { name: 'Knock on the glass', label: () => 'Knock on the glass', run: () => ctx.brain.brain.knock() }]] : []),
    ['poke', { key: 'a', name: 'Reach toys', label: () => 'Reach toys', run: () => arms.reachNearestToys(toys) }],
    ['poke', { key: 'l', name: 'Look at a toy', label: () => 'Look at a toy', run: () => ctx.attention?.lookAndReach(), disabled: !ctx.attention }],
    ['poke', { key: 'i', name: 'Arms idle', label: () => 'Arms idle', run: () => arms.idle() }],
    ['poke', { key: 'f', name: 'Fetch held', label: () => 'Fetch held', run: () => arms.fetchHolding() }],
    ['poke', { key: 'g', name: 'Grip/let go', label: () => (arms.episodes.some((e) => e?.commanded) ? 'Let go' : 'Grip/let go'), run: () => say(`grip: ${arms.toggleGrip()}`) }],
    ['poke', { key: 'z', name: 'Resting/awake', label: () => (arms.resting ? 'Arms: resting' : 'Arms: awake'), run: () => { arms.resting = !arms.resting; } }],
    ['show', { key: 'd', name: 'Density tint', label: () => (ctx.water?.knobs.tint ? 'Density tint: on' : 'Density tint: off'), run: () => { if (ctx.water) ctx.water.knobs.tint = !ctx.water.knobs.tint; } }],
    ['rod', { key: 'e', name: 'Muscles', switch: 'muscle', on: () => !!arms.knobs.muscle, label: () => (arms.knobs.muscle ? 'Muscles: on' : 'Muscles: off'), run: () => { arms.knobs.muscle = arms.knobs.muscle ? 0 : 1; } }],
    ['aim', { type: 'range', name: 'Held toy off her skin', values: [-1, 0, 0.004, 0.008, 0.015], get: () => arms.knobs.toyBodyClear, set: (v) => { arms.knobs.toyBodyClear = v; }, label: () => (arms.knobs.toyBodyClear < 0 ? 'Held toy off her skin: off' : `Held toy off her skin ${Math.round(arms.knobs.toyBodyClear * 1000)} mm`) }],
    ...(!bench ? [
      ['body', {
        key: 'm', name: 'Drive mode', switch: 'drive', label: () => `Drive: ${mantle.drive}`,
        value: () => (mantle.drive === 'force' ? '' : mantle.drive), pick: (v) => mantle.setDrive(v || 'force'),
        run: () => mantle.setDrive(DRIVES[(DRIVES.indexOf(mantle.drive) + 1) % DRIVES.length]),
      }],
      ['body', {
        key: 'b', name: 'Breathing', row: 'sw-body', on: () => mantle.knobs.breathDepth > 0, rowLabel: 'Breathing', label: () => `Breathing: ${mantle.knobs.breathDepth > 0 ? 'on' : 'off'}`,
        run: () => {
          if (mantle.knobs.breathDepth > 0) { breathDepth = mantle.knobs.breathDepth; mantle.knobs.breathDepth = 0; }
          else mantle.knobs.breathDepth = breathDepth;
        },
      }],
      ['body', { type: 'range', name: 'Water she drags', values: [0, 0.5, 1, 2, 4], get: () => mantle.knobs.addedMass, set: (v) => { mantle.knobs.addedMass = v; }, label: () => `Water she drags ${mantle.knobs.addedMass}× her mass` }],
      ['body', { type: 'range', name: 'Water on her turning', values: [0, 2, 5, 10, 20], get: () => mantle.knobs.addedSpin, set: (v) => { mantle.knobs.addedSpin = v; }, label: () => `Water on her turning ${mantle.knobs.addedSpin}×` }],
    ] : []),
    ...(loco ? [
      ['righting', { name: 'Righting', row: 'sw-move', on: () => !!loco.knobs.rightOn, rowLabel: 'Righting reflex', label: () => `Righting: ${loco.knobs.rightOn ? 'on' : 'off'}`, run: flip('rightOn') }],
      ...[
        ['Righting pull', 'rightN', [0, 0.6, 1.2, 2, 3], ' N'], ['Righting from', 'rightDot', [0, 0.17, 0.34, 0.5], ''],
        ['Righting done at', 'rightDone', [0.7, 0.85, 0.95], ''], ['Righting after', 'rightAfter', [0, 0.25, 0.5, 1], ' s'],
        ['Righting reach', 'rightReach', [0.02, 0.04, 0.06, 0.1], ' m'], ['Righting ramp', 'rightRamp', [0, 1.5, 3, 6], ' s'],
        ['Righting tries another way', 'rightSwap', [1.5, 3, 5], ' s'], ['Righting gives up', 'rightMax', [6, 12, 20], ' s'],
        ['Righting rests', 'rightRest', [2, 4, 8], ' s'], ['Righting near a surface', 'rightNear', [0.08, 0.12, 0.16], ' m'],
        ['Righting below', 'rightHigh', [0.2, 0.3, 0.4], ' m'], ['Righting lets a lean be after', 'rightStill', [0.75, 1.5, 3], ' s'],
        ['Righting waits while she rises at', 'rightRise', [0.15, 0.3, 0.6, 10], ' /s'], ['Righting lets a hold go every', 'rightLetGo', [0, 0.1, 0.2], ' s'],
        ['Righting eases off over', 'rightFade', [0, 0.2, 0.4, 0.8], ' s'],
      ].map((d) => ['righting', dial(...d)]),
      ['recruit', { name: 'Recruit', switch: 'recruit', on: () => !!loco.knobs.recruit, label: () => (loco.knobs.recruit ? 'Recruit: on' : 'Recruit: off'), run: flip('recruit') }],
      ...[
        ['Recruit every', 'recruitEvery', [0.1, 0.25, 0.5, 1], ' s'], ['Incumbent bonus', 'keepBonus', [0, 0.1, 0.2, 0.4], ''],
        ['Tenure', 'tenureMin', [0, 0.5, 1, 2], ' s'], ['Resume within', 'resumeWindow', [0.5, 1, 2, 4], ' s'],
        ['Stroke stagger', 'strokeStagger', [0, 0.075, 0.15, 0.3], ' s'], ['Stroke jitter', 'recruitJitter', [0, 0.05, 0.1, 0.2], ' s'],
        ['Pool initiative', 'restInitiative', [0.2, 0.4, 0.7, 1], ''], ['Feelers', 'feelers', [0, 1, 2, 3], ''],
        ['Break past', 'breakSalience', [0.4, 0.6, 0.8, 1.01], ''], ['Break lasts', 'breakMax', [1, 2, 3, 5], ' s'],
        ['Breaks a minute', 'breakRate', [0, 1, 2, 4], ''], ['Break reach holds', 'breakHold', [0, 0.25, 0.5, 1], ' s'],
      ].map((d) => ['recruit', dial(...d)]),
      ['strokes', { type: 'range', name: 'Stroke lets go at', values: [0, 1.35, 1.4, 1.45], get: () => loco.knobs.strokeSpan, set: (v) => { loco.knobs.strokeSpan = v; }, label: () => (loco.knobs.strokeSpan > 0 ? `Stroke lets go at ${loco.knobs.strokeSpan}×` : 'Stroke lets go at: the pop') }],
      ['strokes', { type: 'range', name: 'Stroke fade', values: [0, 0.1, 0.2, 0.3, 0.5], get: () => loco.knobs.strokeFade, set: (v) => { loco.knobs.strokeFade = v; }, label: () => (loco.knobs.strokeFade > 0 ? `Stroke fade ${loco.knobs.strokeFade} s` : 'Stroke fade: off') }],
      ['strokes', { name: 'Rest quiet', row: 'sw-move', on: () => !!loco.knobs.restQuiet, rowLabel: 'Resting arms stay quiet', label: () => `Rest quiet: ${loco.knobs.restQuiet ? 'on' : 'off'}`, run: flip('restQuiet') }],
      ['strokes', { name: 'Turns on her feet', row: 'sw-rest', on: () => !!loco.knobs.feetCouple, rowLabel: 'Turns on her feet', label: () => `Turns on her feet: ${loco.knobs.feetCouple ? 'on' : 'off'}`, run: flip('feetCouple') }],
      ['strokes', dial('Feet turn rate', 'feetRate', [0.25, 0.5, 1, 2], ' rad/s')],
      ['strokes', dial('Feet turn gain', 'feetGain', [0.5, 1, 2, 4], ' per second')],
    ] : []),
  ];
}
