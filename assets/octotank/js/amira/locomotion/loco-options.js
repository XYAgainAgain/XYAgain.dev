export function locoOptions(params) {
  const locoOn = params.get('loco') !== '0';
  return { locoOn, knobs: { enabled: locoOn, wander: params.get('wander') !== '0' } };
}

export function denKnobs(params) {
  return params.get('den') === '0' ? { on: false } : {};
}

export const LOCO_SWITCHES = {
  firm: (c, p) => { if (p.get('firm') === '0' && c.loco) c.loco.knobs.stationFirm = false; },
  recruit: (c, p) => { if (p.get('recruit') === '0' && c.loco) c.loco.knobs.recruit = false; },
  twitch: (c, p) => { if (p.get('twitch') === '0' && c.loco) { c.loco.knobs.strokeSpan = 0; c.loco.knobs.strokeFade = 0; c.loco.knobs.restQuiet = false; } },
  stance: (c, p) => { if (p.get('stance') === '0' && c.loco) c.loco.knobs.stanceFrame = false; },
  gripbrace: (c, p) => { if (p.get('gripbrace') === '0' && c.carry) c.carry.knobs.feelBrace = false; },
  restride: (c, p) => { if (p.get('restride') === '0' && c.loco) c.loco.knobs.restRide = false; },
  restbrace: (c, p) => { if (p.get('restbrace') === '0' && c.loco) c.loco.knobs.restBrace = false; },
  stanceyield: (c, p) => { if (p.get('stanceyield') === '0' && c.loco) c.loco.knobs.stanceYield = 0; },
  rest: (c, p) => { if (p.get('rest') === '0' && c.loco?.rest) c.loco.rest.knobs.on = false; },
  restleave: (c, p) => { if (p.get('restleave') === '0' && c.loco?.rest) c.loco.rest.knobs.leave = false; },
  // Her mood picks how she travels and whether she crosses the divider; ?travel=0 has her crawl her own side as before.
  travel: (c, p) => { if (p.get('travel') === '0' && c.loco?.wander) c.loco.wander.travel.knobs.on = false; },
  hop: (c, p) => { if (p.get('hop') === '0' && c.loco?.hopMode) c.loco.hopMode.knobs.on = false; },
  rightfix: (c, p) => { if (p.get('rightfix') === '0' && c.loco) c.loco.knobs.rightFix = false; },
  pulse: (c, p) => { if (p.get('pulse') === '0' && c.loco) c.loco.knobs.pulse = false; },
  swimarms: (c, p) => { if (p.get('swimarms') === '0' && c.loco) c.loco.knobs.swimArms = false; },
  armpump: (c, p) => { if (p.get('armpump') === '0' && c.loco) c.loco.knobs.armPump = false; },
  armvary: (c, p) => { if (p.get('armvary') === '0' && c.loco) c.loco.knobs.armVary = 0; },
  pumpcurl: (c, p) => { if (p.get('pumpcurl') === '0' && c.loco) { c.loco.knobs.pumpBend = 0; c.loco.knobs.pumpStagger = 0; c.loco.knobs.pumpTip = c.loco.knobs.armTip; c.loco.knobs.pumpTouch = 0; } },
  proxvary: (c, p) => { if (p.get('proxvary') === '0' && c.loco) c.loco.knobs.proxVary = 0; },
  swimease: (c, p) => { if (p.get('swimease') === '0' && c.loco) c.loco.knobs.swimEase = 0; },
  gesture: (c, p) => { if (p.get('gesture') === '1' && c.loco?.living) c.loco.living.knobs.on = true; },
  restcalm: (c, p) => { if (p.get('restcalm') === '0' && c.loco?.living) c.loco.living.knobs.calm = 0; },
  restdrape: (c, p) => { if (p.get('restdrape') === '1' && c.loco?.living) c.loco.living.knobs.drape = true; },
  hybrid: (c, p) => { if (p.get('hybrid') === '0' && c.loco) c.loco.knobs.hybrid = false; },
  swimtouch: (c, p) => { if (p.get('swimtouch') === '1' && c.loco) c.loco.knobs.swimTouch = true; },
  assist: (c, p) => { if (p.get('assist') === '1' && c.loco) c.loco.knobs.assist = 1; },
  onetrip: (c, p) => { if (p.get('onetrip') === '0' && c.loco) c.loco.knobs.oneTrip = false; },
  pushoff: (c, p) => { if (p.get('pushoff') === '0' && c.loco) c.loco.knobs.pushOff = false; },
  pushden: (c, p) => { if (p.get('pushden') === '1' && c.loco?.pushMode) c.loco.pushMode.knobs.den = true; },
  climbspan: (c, p) => { if (p.get('climbspan') === '1' && c.loco) c.loco.knobs.stationSpan = 1.45; },
  climbhold: (c, p) => { if (p.get('climbhold') === '0' && c.loco) c.loco.knobs.stationHold = false; },
  climbrelease: (c, p) => { if (p.get('climbrelease') === 'spare' && c.loco) c.loco.knobs.stationRelease = 'spare'; },
  calm: (c, p) => { if (p.get('calm') === '0' && c.loco) { c.loco.knobs.stationCalmCmd = false; c.loco.knobs.stationCalmZero = false; } },
  go: (c, p) => { if (p.get('go') === '0' && c.loco) c.loco.knobs.go = false; },
};
