export const SWIM_SWITCHES = {
  swim: (c, p) => { if (p.get('swim') === '0' && c.loco?.swimMode) c.loco.swimMode.knobs.on = false; },
  fastroute: (c, p) => { if (p.get('fastroute') === '0' && c.loco?.swimMode) c.loco.swimMode.knobs.fastRoute = false; else c.loco?.swimMode?.prebuild(); },
  pulselift: (c, p) => { if (p.get('pulselift') === '0' && c.loco) c.loco.knobs.pulseLift = false; },
  holdstation: (c, p) => { if (p.get('holdstation') === '0' && c.loco?.swimMode) c.loco.swimMode.knobs.hover = false; },
  hover: (c, p) => { if (p.get('hover') === '0') { if (c.loco) c.loco.knobs.pulseLift = false; if (c.loco?.swimMode) c.loco.swimMode.knobs.hover = false; } },
  land: (c, p) => { if (p.get('land') === '0' && c.loco?.swimMode) c.loco.swimMode.knobs.land = false; },
  tightpace: (c, p) => { if (p.get('tightpace') === '0' && c.loco?.swimMode) c.loco.swimMode.knobs.slowMin = 0.4; },
  perch: (c, p) => { if (p.get('perch') === '0' && c.loco?.perchMode) c.loco.perchMode.knobs.on = false; },
  perchleave: (c, p) => { if (p.get('perchleave') === '0' && c.loco?.perchMode) c.loco.perchMode.knobs.leave = false; },
  perchfoot: (c, p) => { if (p.get('perchfoot') === '0' && c.loco?.perchMode) c.loco.perchMode.knobs.footCurl = 0; },
  perchclose: (c, p) => { if (p.get('perchclose') === '0' && c.loco?.perchMode) c.loco.perchMode.knobs.closeCurl = 0; },
};

export function namePerches(c, p) {
  if (p.get('swim') !== '0' && c.loco?.swimMode) c.loco.swimMode.pieces = c.W.layout?.pieces ?? null;
}

export const SWIM_SWITCH_INFO = {
  swim: { group: 'sw-swim', label: 'Routed swims' },
  fastroute: { group: 'sw-swim', label: 'Fast routes with the grid built at startup' },
  pulselift: {
    group: 'sw-swim',
    label: 'Squeezes and arm strokes carry her weight',
    hint: 'The hover URL key can turn off both this and Holding station midwater.',
  },
  holdstation: { group: 'sw-swim', label: 'Holding station midwater' },
  hover: { label: 'Visible lift and holding station', row: false, covers: ['pulselift', 'holdstation'] },
  land: { group: 'sw-swim', label: 'Aimed touchdown' },
  tightpace: { group: 'sw-swim', label: 'Swims slow down in tight spots' },
  perch: { group: 'sw-swim', label: 'Perch anchoring' },
  perchleave: { group: 'sw-swim', label: 'Deliberate perch leave' },
  perchfoot: {
    group: 'sw-swim',
    label: 'Curl past a perch foot',
    state: (c) => !!c.loco?.perchMode?.knobs.footCurl,
    hint: 'Adjust Foot curl under Movement → Perch.',
  },
  perchclose: {
    group: 'sw-swim',
    label: 'Perched arms held close',
    state: (c) => !!c.loco?.perchMode?.knobs.closeCurl,
    hint: 'Adjust Arms close under Movement → Perch.',
  },
};
