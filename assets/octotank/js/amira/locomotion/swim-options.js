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
