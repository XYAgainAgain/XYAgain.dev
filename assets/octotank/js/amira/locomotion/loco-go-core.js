/* Getting there without THREE or Jolt: a goal's ways of travel (crawl, climb, routed crawl, swim, hop, squeeze) priced in
   one table, and the pick. Urgency weighs seconds; her energy weighs effort and breath. loco-go.js gathers and launches. */
import { TRAVEL_KNOBS, clamp, lerp } from './loco-travel-core.js';

export const PURPOSE_URGENCY = { approach: 0.3, fetch: 0.55, retreat: 0.85, patrol: null, command: 0.3 };

export function goPurpose(purpose) {
  return Object.hasOwn(PURPOSE_URGENCY, purpose) ? purpose : 'approach';
}

export const GO_KNOBS = {
  lookLead: 0.4,          // s her eye is on the target before she sets off, every purpose but retreat
  swimFloorMin: 0.6,      // m: an open floor trip longer than this may swim
  hopMin: 0.5,            // m: a floor trip shorter than this never hops
  timeLow: 0.3,           // weight on a trip's seconds at urgency 0, rising geometrically to timeHigh at 1
  timeHigh: 12,
  effortTired: 4,         // weight on effort at energy 0 and 1
  effortFresh: 1,
  breathTired: 60,        // s a full oxygen debt is worth at energy 0 and 1
  breathFresh: 10,
  crawlEffort: 1,         // effort per m crawled
  climbEffort: 4,         // effort per m risen, crawling or climbing
  swimEffort: 3,          // effort per m swum, on top of its breath
  hopEffort: 6,           // effort per m of hop path, on top of its breath
  squeezeEffort: 3,       // effort of threading one passage or slot
  faceRise: 0.05,         // m above her footing a target on a face must sit for the climb to replace the crawl
  climbMax: 0.7,          // m: no climb to a face higher than this (TRAVEL_KNOBS.climbY)
  overhangY: -Math.SQRT1_2, // outward normal Y below this is an overhang, 45° past vertical
  footWall: 0.15,         // m off a face a swim to its foot lands (TRAVEL_KNOBS.wallOff)
  wakeWait: 10,           // s a command waits at most on each step: her waking, a landing, a stroke, a righting, a reel or haul
  jetWait: 30,
  strokeWait: 1.2,
  carryWait: 2,
  rightWait: 6,
  ring: 12,               // recent choices kept
};

/* The weights at urgency u and energy e: seconds, effort, and a full oxygen debt (in seconds). */
export function goWeights(u, e, k = GO_KNOBS) {
  const lo = Math.max(1e-6, k.timeLow);
  return { time: lo * (Math.max(lo, k.timeHigh) / lo) ** clamp(u, 0, 1), effort: lerp(k.effortTired, k.effortFresh, clamp(e, 0, 1)), breath: lerp(k.breathTired, k.breathFresh, clamp(e, 0, 1)) };
}

export function overhangAlong(from, to, reach, field, minY = GO_KNOBS.overhangY) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const span = Math.hypot(dx, dy, dz);
  if (!(reach > 0) || !Number.isFinite(reach) || !Number.isFinite(span)) return false;
  const steps = Math.max(1, Math.ceil(span / (reach / 2)));
  const normal = [0, 0, 0];
  // Samples sit 2 reach above the course, where a pull would lift her crown.
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, y = from[1] + dy * t + 2 * reach;
    const d = field.distance(from[0] + dx * t, y, from[2] + dz * t, normal);
    if (d >= 0 && d <= reach && normal[1] < minY) return true;
  }
  return false;
}

/* Every way to a target, priced, and the cheapest; a passage only when nothing else gets there. Input in m, s, and 0–1:
   flat, rise, drop, y, urgency, energy, debt, surface ('floor', 'top', 'face'), perch, reach, blocked, route { flat }, overhang,
   lift and start (the higher of her and the target, and her height), swim { ok: true or why, length, share, foot },
   hop (true or why), squeeze { ok: true or why, slot or via }, ways (the means allowed; null for all). Rows are { means, label, t, effort, breath, cost, ok, why }. */
export function priceGo(input, speeds, k = GO_KNOBS, tk = TRAVEL_KNOBS) {
  const { flat = 0, rise = 0, drop = 0, y = 0, urgency = 0.3, energy = 0.5, debt = 0, surface = 'floor', perch = false, reach = true, blocked = false,
    route = null, overhang = false, lift = 0, start = 0, swim = null, hop = 'not asked', squeeze = null, ways = null } = input;
  const u = clamp(urgency, 0, 1), e = clamp(energy, 0, 1), w = goWeights(u, e, k);
  const vC = Math.max(1e-3, lerp(speeds.crawlCalm, speeds.crawlHurried, u) * tk.crawlEff);
  const up = Math.max(0, rise) / Math.max(1e-3, tk.climbSpeed), down = Math.max(0, drop) / Math.max(1e-3, tk.climbSpeed);
  const face = surface === 'face' && rise > k.faceRise, slot = !!squeeze?.slot;
  const climbRefusal = y > k.climbMax + 1e-9 ? 'too high' : null;
  const directRefusal = blocked ? (route ? 'meets rock' : overhang ? 'under an overhang' : null) : null;
  const rows = [];
  const row = (means, label, t, effort, breath, why) => {
    if (why === null && ways && !ways.includes(means)) why = 'not wanted';
    const cost = why === null ? w.time * t + w.effort * effort + w.breath * breath : Infinity;
    const ok = Number.isFinite(cost);
    const r = { means, label, t, effort, breath, cost: ok ? cost : Infinity, ok, why: ok ? null : why ?? 'nonfinite cost' };
    rows.push(r);
    return r;
  };
  const crawlT = flat / vC + up + down, crawlE = k.crawlEffort * flat + k.climbEffort * Math.max(0, rise);
  // Across the divider the crawl is the slot's squeeze; up a face it is the climb.
  if (slot) row('squeeze', 'squeeze', crawlT + tk.slotTime / Math.max(0.05, tk.slotOdds), crawlE + k.squeezeEffort, 0, squeeze.ok === true ? null : String(squeeze.ok));
  else if (face) row('climb', 'climb', crawlT, crawlE, 0, climbRefusal ?? directRefusal);
  else row('crawl', rise > 0.05 ? 'crawl up' : 'crawl', crawlT, crawlE, 0, !reach ? 'unreachable' : directRefusal);
  if (blocked && !slot) {
    const R = Number.isFinite(route?.flat) ? route.flat : null;
    row('route', face ? 'route, climb' : 'route', (R ?? 0) / vC + up + down, k.crawlEffort * (R ?? 0) + k.climbEffort * Math.max(0, rise), 0,
      R === null ? 'no route' : !reach && !face ? 'unreachable' : face ? climbRefusal : null);
  }
  if (swim) {
    const L = Number.isFinite(swim.length) ? swim.length : null, share = clamp(Number.isFinite(swim.share) ? swim.share : 1, 0, 1);
    const vS = Math.max(1e-3, lerp(speeds.swimCalm, speeds.swimFast, u)), breath = L === null ? 0 : (L * speeds.swimDebt * share) / Math.max(1e-3, speeds.jetMeters);
    const after = swim.foot ? k.footWall / vC + up : 0;
    const open = !perch && !blocked && !swim.foot && !(lift >= tk.swimRise), short = open && flat < k.swimFloorMin;
    const why = swim.ok !== true ? String(swim.ok) : short ? 'short' : L === null ? 'no route' : debt + breath > tk.breathLimit ? 'breath' : swim.foot ? climbRefusal : null;
    row('swim', swim.foot ? 'swim, climb' : perch ? 'swim, perch' : 'swim', L === null ? Infinity : speeds.launch + L / vS + speeds.settle + after,
      L === null ? 0 : k.swimEffort * L + (swim.foot ? k.climbEffort * Math.max(0, rise) : 0), breath, why);
  }
  {
    const path = flat * tk.hopPath, breath = path / Math.max(1e-3, speeds.jetMeters);
    const why = slot || squeeze?.via ? 'only the passage crosses' : e < tk.leapMin ? 'calm' : flat < k.hopMin ? 'short' : hop !== true ? String(hop)
      : perch ? 'perch' : start >= tk.swimRise ? 'off the floor' : debt + breath > tk.breathLimit ? 'breath' : face ? climbRefusal : null;
    row('hop', face ? 'hop, climb' : 'hop', tk.hopLaunch + path / Math.max(1e-3, tk.hopSpeed) + tk.hopSettle + up, k.hopEffort * path + k.climbEffort * Math.max(0, rise), breath, why);
  }
  if (squeeze && !slot) row('squeeze', 'squeeze', crawlT + tk.tunnelTime / Math.max(0.05, tk.tunnelOdds), crawlE + k.squeezeEffort, 0, squeeze.ok === true ? null : String(squeeze.ok));
  // A crawl that meets rock with no route around stays as the last resort, below a passage that leads there.
  const blind = (r) => (r.means === 'crawl' || r.means === 'climb') && blocked && !route;
  const only = !rows.some((r) => r.ok && r.means !== 'squeeze' && !blind(r));
  const pick = rows.filter((r) => r.ok && !blind(r) && (r.means !== 'squeeze' || slot || only)).reduce((b, r) => (!b || r.cost < b.cost ? r : b), null)
    ?? rows.find((r) => r.ok && blind(r)) ?? null;
  let reason;
  if (!pick) reason = `no way there: ${rows.map((r) => `${r.means} ${r.why}`).join(', ')}`;
  else if (pick.means === 'squeeze' && !slot) reason = 'only way: the passage';
  else if (blind(pick)) reason = `last resort: ${pick.label} straight at it, no route around the rock`;
  else {
    const next = rows.filter((r) => r !== pick && r.ok).sort((a, b) => a.cost - b.cost)[0];
    reason = next ? `cheapest: ${pick.label} ${pick.cost.toFixed(1)} against ${next.label} ${next.cost.toFixed(1)}` : `only ${pick.label} gets there`;
  }
  return { rows, pick: pick?.means ?? null, best: pick, reason, weights: w };
}
