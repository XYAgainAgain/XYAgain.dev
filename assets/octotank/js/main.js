import * as THREE from 'three/webgpu';
import { TANK, FIXED_DT } from './config.js';
import { seedFromUrl } from '../../pond/js/rng.js';
import { loadJolt, Physics } from './tank/physics.js';
import { Mantle, MANTLE_KNOBS } from './amira/body/mantle.js';
import { SHELL_LEVELS } from './amira/body/mantle-core.js';
import { buildWorld, worldName } from './tank/world.js';
import { rockRaycast } from './tank/rock-ray.js';
import { Arms } from './amira/arms/arms.js';
import { SuckerView } from './amira/arms/sucker-view.js';
import { ArmView } from './amira/arms/arm-view.js';
import { Pose } from './amira/body/pose.js';
import { Attention } from './amira/attention.js';
import { Locomotion } from './amira/locomotion/locomotion.js';
import { Wander } from './amira/locomotion/loco-wander.js';
import { Carry } from './amira/locomotion/loco-carry.js';
import { installRight } from './amira/locomotion/loco-right.js';
import { installClimb } from './amira/locomotion/loco-climb.js';
import { installSqueeze } from './amira/locomotion/loco-squeeze.js';
import { installJet } from './amira/locomotion/loco-jet.js';
import { installFew } from './amira/locomotion/loco-few.js';
import { Den } from './amira/locomotion/loco-den.js';
import { BrainHost } from './amira/brain/brain-host.js';
import { clickDispatch } from './amira/locomotion/loco-click.js';
import { isRunning } from './diag/scenarios.js';
import { BodyParts } from './amira/body/body-parts.js';
import { attachDebug } from './diag/debug.js';
import { WaterVisuals } from './water/visuals.js';
import { createPanel, section } from './diag/panel.js';
import { TankCamera } from './tank/camera.js';
import { TankGlass } from './tank/glass.js';
import { wallGeometry } from './tank/geometry.js';
import { registerWeight } from './tank/sand-weight.js';
import { WallOptics } from './tank/wall-optics.js';
import { TankLights } from './tank/lights.js';
import { Occupancy } from './tank/occupancy.js';
import { Mount, Bench, BENCH_KNOBS, benchBodyMass } from './diag/bench.js';
import { RodDiag } from './diag/rod-diag.js';
import { SuckerDiag } from './diag/sucker-diag.js';
import { BrainDiag } from './diag/brain-diag.js';
import { rodArms, ROD_ARM_KNOBS } from './amira/arms/arm-rod.js';
import { blend, interpGeometry, interpMaterial, keepPrevious } from './tank/render-interp.js';
import { captureMode, maxShift, slerpQuat, TELEPORT } from './tank/render-interp-core.js';
import { Snails } from './yummies/snails.js';

/* Amira's tank: Jolt from the import map, her soft body and arms (amira/), the rockwork, the toys, and the panel.
   Flags: ?world=divider (the slotted test wall and two boulders; the bench always has it)  ?rock=single (the rockwork as one mesh body)  ?verts=150|300|500  ?drive=force|pin|free  ?seed=  ?gl=1  ?joltdebug=1  ?gap=  ?toys=  ?iters=  ?pa=
   ?collider=jolt  ?curious=0  ?armtoys=1 (Jolt's own arm-on-toy contact)  ?water=0  ?floaters=  ?girth=  ?capsules=1  ?loco=0 (the rigid posture)  ?wander=0  ?sand=0  ?sandseed=  ?sandtex=256|512|1024  plus any MANTLE_KNOBS name; ?render=0 (headless: step only, draw on tank.renderOnce)
   ?bench=arm (her set aside, one arm on a mount: diag/bench.js)  ?rod=0 (the bench arm authored, no rod)  ?twin=1 (the bench's twin check; with ?toys=0)
   ?rods=none (her authored arms; all eight are rods by default)  ?rods=3,4 (only those arms rods)  ?rodmode=shadow (the rods run beside her
   authored arms, touching nothing)  ?couple=0 (each rod steps alone on a root dragged to her, nothing fed back; by default
   her rods and body share one solve)  ?loads=0 (her rods without their loads: no toy pushes, grip loads, or seals; loads on with the shared solve off stay in the rods)  ?den=0 (no settling in)  ?brain=0 (no brain: the stand-in picks her looks, her den digs whenever her arms rest, and nothing sets her breath)  ?act=0 (her brain thinks and looks, but wander picks her trips and nothing turns her goals into work)  ?keep=0 (no favorites or collecting: handling teaches opinions by the older outcome rules, and she never carries a favorite home)  ?legible=0 (no play beats or frustration, no careful or eye-held inspections, no snack, grumpy, or pupil marks, no resting breath, no fresh-page fun, the snail retry on its old minute, no zoomies or feeling wrap, and her brain on the wall clock)  ?zoom=0 (no zoomies, and swims cost her no energy)  ?feel=0 (inspect and play lift on a fingertip grip, with no feeling wrap)
   ?playfix=0 (a touch leaves where she remembers a thing alone, an arm that failed blocked is sent again on the same goal, and reach points may lie inside sand, rock, or glass)
   ?grabby=0 (seals as they were: no beat, no stretch and pop; the bench keeps them as they were unless ?grabby=1)  ?peel=0 (seals let go in one tick, not over a peel)  ?latch=0 (no wide berth after two stings)  ?firm=0 (stations' feet flicker like exploring ones)
   ?recruit=0 (no recruiter: each idle arm starts its strokes on its own hazard, every arm explores as it would at rest)
   ?glide=0 (her body answers force without the water she drags; ?addedMass= and ?addedSpin= set each share)
   ?bends=0 (no bend limit on the rods; the bench has none unless ?bends=1)  ?twitch=0 (a stroke runs to the pop and drops its spring at once, a resting arm keeps its touch)  ?shiver=0 (the rod's rest shape takes the chain's bends tick by tick; the bench too unless ?shiver=1)
   ?slide=0 (her heading through her planted arms' springs even as she travels, no grip on the floor; the bench has no grip unless ?slide=1)
   ?travel=0 (no travel chooser: no moody spells, no hops or far-side trips of her own; she crawls her own side)
   ?go=0 (a click goes as before: the swim's chooser for a top or from up high, else a crawl, with no look first and no wait)
   ?hop=0 (hops fly as plain aimed jets: no guided cutoff onto the spot, no parachute reaching for it)
   ?swim=0 (no routed swims: no perch trips, and clicks up off the floor crawl and climb)
   ?fastroute=0 (every swim or crawl route is planned afresh on the live field alone, and the swim grid waits for her first trip)
   ?pulse=0 (jets and swims push at one constant force against the mantle's linear drag: no squeezes, no coasts between)
   ?swimarms=0 (a jet's arms trail and a swim's tuck under her, not following her wake)
   ?armpump=0 (a swim's or jet's arms hold their opening through each pulse: no opening on the refill, no closing on the squeeze)
   ?hover=0 (both below)  ?pulselift=0 (a pulsing swim's weight and height hold come from one steady push with no source,
   not the squeezes and the arms' closing strokes)
   ?holdstation=0 (no holding station midwater: no pauses on a swim to look, no swims up to look at a thing out of reach, no
   letting go into the parachute from a hold)
   ?armvary=0 (a swim's or jet's trailing arms all laid by one rule: no per-arm opening, lift, reach, tip bend, sway, or lag)
   ?pumpcurl=0 (the arm pump swings only the base: no curl down the arm, no staggered strokes, no firmer tip, no quieting on rock)  ?proxvary=0 (no per-arm bow in the trailing arms' near half)
   ?swimease=0 (a swim's or jet's arms take the trailing pose at launch instead of opening out of a tuck over her first path)
   ?land=0 (a swim onto a top is called down as soon as her crown nears it: no aim over the rock, no braked sink, no feet planted)
   ?tightpace=0 (a swim slows to 0.4 of its speed where the room around her is down to the route's clearance)
   ?perch=0 (no perch anchoring: on a top nothing holds her but the stance, and no arm wraps a feature)  ?perchleave=0 (the swim's thrust pulls her seals off when she leaves an anchored perch)
   ?wrapfix=0 (a wrap takes feedback and drag relax like any arm: contact bends its curl open, and relax lengthens it)  ?perchfoot=0 (past a perch foot the arm keeps the base aim's bends, which can stand it up)  ?perchclose=0 (a perched arm that is neither foot nor wrap relaxes however it lies, so it can hang to the floor)
   ?gatherride=0 (a gesture takes a gathered arm back to its intent chain)
   ?climbspan=1 (a station the climb made lets its foot go at 1.45 stretch, short of the pop, or holds there; off by default)  ?climbhold=0 (with climbspan, a station waiting to let go stretches on with her, popping)  ?climbrelease=spare (with climbspan, a stretched station lets go when a pull is in place and at least 3 other holds bear her)
   ?calm=0 (at rest, a turn from her eyes or the drift keeps her stations down, and a new station gets no fresh linger)
   ?smallfix=0 (a grip's proxy backs a toy out of rock at any speed, the Toy thrown check launches inside rock, the Climb check watches for falls from any wall hold, the perch key may pick a spot no swim lands on, the den digs wherever she rests)
   ?hybrid=0 (no hybrid crawl-swim: no contact reading along her course, no crew in a swim, no pulse in a crawl)
   ?swimtouch=1 (a swim's crew strokes on the rock she passes; off, its arms trail the whole way)
   ?assist=1 (a crawl pulses: a squeeze to cross a gap, leave a stall, or speed a slow climb)
   ?onetrip=0 (no routed trips: a trip behind rock crawls straight at it, a hop into rock still flies, and the chooser prices the swim and the crawl apart)
   ?pushoff=0 (a swim never starts from a face she holds: off the glass or a steep rock it is refused as not upright)  ?pushden=1 (a swim out of a den pushes off any two holds there, floor and roof included)
   ?gesture=1 (living gestures: a resting or perched arm's slow tip curl, stretch wave, reach, or resettle; off, only the idle drift)
   ?restcalm=0 (with gestures on, the awake idle keeps its full drift at rest)  ?restdrape=1 (with gestures on, her idle arms rest at rest, gathered onto what they lie on)
   ?clear=0 (no whole-segment check against the divider and the rocks and no stretch cap: a segment's middle fixes as before)
   ?gather=0 (resting arms keep the chain's walked bends as their rest shape instead of relaxing onto their own; the bench too unless ?gather=1)
   ?tunnel=0 (the layout's squeeze zones fit no route: no passage trips, and a desire asking for one crawls straight)
   ?toyden=1 (the toys start in her den instead of on the open front sand)
   ?gripbrace=0 (a grip's pull at rest or perched moves her whole body, not only the patch)
   ?restride=0 (at rest before the stance forms, her free arms push her body back through the shared solve)
   ?restbrace=0 (at rest with no stance, her free arms ride her one-way as ?restride says, and an eye's turn carries them too: no anchors
   draping two-way and holding their shape once she is still, no feeler, no stance yield, and no leave ramp; on, the brace takes restride's place for all but the feeler)
   ?rest=0 (settled off the perch, her free arms stay awake; in her den they lie as they fall, with no curl, no feeler, and nothing anchored)
   ?restleave=0 (on a queued trip the arms she rested on keep their seals through her look lead, until the trip begins)
   ?sealbirth=0 (a seal's strain counts against the intent arc alone, so one formed on an arm already stretched pops at once)
   ?stanceyield=0 (with the brace on, a stance formed out of a brace pins her where her braced arms held her, carrying their share of her weight)
   ?leaveramp=0 (an arm the brace held drops its share of her in one tick as her spring takes its patch, the stance forming, not over the hand ramp; ?handramp=0 drops both ramps)
   ?rightfix=0 (the righting latches on the climb's support normal and her crown ring's up, and lets every hold go at once)
   ?pane=legacy (the old rim light and glossy sand)  ?triplanar=0|walls (the sand's planar mapping, or one side projection)
   ?contact=0 (no contact shadows)  ?interp=0 (her and the toys drawn at each tick's pose and held until the next, not blended
   between the last two ticks)  ?spanblend=0 (a frame that runs two ticks draws the latest tick at once and holds it until the next)
   ?actblend=0 (any panel action redraws the arms at once and snaps the next tick, not only a rod reset or an explicit move of her)
   ?snails=0 (no snails grazing the glass and rock)  ?snailmove=0 (snails glide without the foot ripple, stalk waggle and flinch, head sweep, or shell sway) */

const params = new URLSearchParams(location.search);
const root = document.documentElement;
let canvas = document.getElementById('tank-canvas');
const hud = document.getElementById('hud');
const status = document.getElementById('status');

async function createRenderer(forceWebGL) {
  const fresh = canvas.cloneNode(false);
  canvas.replaceWith(fresh);
  canvas = fresh;
  const r = new THREE.WebGPURenderer({ canvas: fresh, antialias: true, forceWebGL, alpha: false });
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.outputColorSpace = THREE.SRGBColorSpace;
  await r.init();
  return r;
}

const say = (msg) => { if (status) status.textContent = msg; };

async function boot() {
  const seed = seedFromUrl();
  const level = SHELL_LEVELS[params.get('verts') ?? '500'] ?? SHELL_LEVELS[500];
  const drive = ['pin', 'free'].includes(params.get('drive')) ? params.get('drive') : 'force';

  say('loading Jolt');
  const joltP = loadJolt({ debug: params.get('joltdebug') === '1' });
  let renderer;
  try {
    const firefox = /firefox/i.test(navigator.userAgent);
    renderer = await createRenderer(params.get('gl') === '1' || (firefox && params.get('gl') !== '0'));
  } catch (err) {
    console.warn('Tank: WebGPU init failed, retrying on WebGL2.', err);
    try { renderer = await createRenderer(true); }
    catch (err2) { console.error('Tank: no renderer available.', err2); root.classList.add('no-renderer'); say('no renderer'); return; }
  }
  root.dataset.backend = renderer.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2';
  const Jolt = await joltP;
  say('building');

  const phys = new Physics(Jolt, { armsHitToys: params.get('armtoys') === '1' });
  // Any mantle knob can ride the query string by its own name (?forceK=2000&bend=none); iters and pa are short forms.
  const mantleKnobs = {};
  const alias = { iters: 'iterations', pa: 'pressurePa' };
  for (const [key, raw] of params) {
    const name = alias[key] ?? key;
    // A bare ?pa would read as 0 Pa and override the per-level pressure, so blanks are skipped.
    if (!(name in MANTLE_KNOBS) || raw.trim() === '') continue;
    if (typeof MANTLE_KNOBS[name] === 'string') mantleKnobs[name] = raw;
    else if (Number.isFinite(+raw)) mantleKnobs[name] = +raw;
  }
  const benchOn = params.get('bench') === 'arm', twin = benchOn && params.get('twin') === '1';
  const W = await buildWorld(phys, { name: benchOn ? 'divider' : worldName(params), params, seed, level, mantleKnobs });
  const { walls, panel, rocks, sand, start, toys, water, layoutKnobs } = W;
  const legacyPane = params.get('pane') === 'legacy';
  if (sand) {
    sand.knobs.triplanar = params.get('triplanar') === '0' ? 'off' : params.get('triplanar') === 'walls' ? 'walls' : 'on';
    if (legacyPane) sand.knobs.roughFloor = 0;
  }
  const armKnobs = params.has('collider') ? { collider: params.get('collider') } : {};
  // Her arms run on their muscles; ?muscle=0 runs them on the authored targets alone, as before the muscle map.
  armKnobs.muscle = params.get('muscle') === '0' ? 0 : 1;
  // Her arms steer off each other before they touch, which thins the tangles but still lets two meet; ?crowd=0 turns it off.
  armKnobs.crowd = params.get('crowd') === '0' ? 0 : 1;
  // The bench sets her aside: a mount holds one arm (a rod unless ?rod=0), and nothing of her body, posture, attention,
  // or locomotion is built.
  let mantle, arms, pose = null, attention = null, loco = null, carry = null, jet = null, bench = null, den = null;
  if (benchOn) {
    mantle = new Mount({ ...BENCH_KNOBS });
    const index = mantle.k.index, rods = params.get('rod') === '0' ? [] : [index];
    // Its intent chain keeps every finishing pass, as the twin check's twin does; the twin check closes both rod-to-intent channels.
    arms = new Arms(phys, mantle, armKnobs, { seed, indices: [index], rods, rodKnobs: { ...(twin ? { hold: 'off', aim: false } : {}), toyPush: 'rod', gripLoad: true, seals: true, grabby: params.get('grabby') === '1', grace: params.get('grace') === '1', peel: params.get('peel') !== '0', bendLimit: params.get('bends') === '1', grip: params.get('slide') === '1' ? ROD_ARM_KNOBS.grip : 0, ...(params.get('shiver') === '1' ? {} : { restFollow: 0 }), ...(params.get('clear') === '0' ? { clear: false } : {}), gather: params.get('gather') === '1', intentRounds: 0 }, bodyMass: benchBodyMass(1040) });
    arms.travelling = params.get('slide') === '1';
    bench = new Bench({ arms, mount: mantle, phys, seed, toys, rocks, twin });
  } else {
    mantle = new Mantle(phys, { n: level, origin: start, drive, knobs: mantleKnobs });
    // Her body answers her arms: they share one solve, the arms her locomotion moves riding her (Shared-Solve-On-Notes.md).
    // The panel's Shared solve switch turns it off live.
    const rods = rodArms(params.get('rods')), couple = params.get('couple') !== '0';
    // Her rod arms push toys, bear their grips, and seal unless ?loads=0; a rod sitting out one shared tick passes
    // them on through the explicit root wrench, off with the solve, since fed back every tick it grows at her mass.
    const rodKnobs = params.get('loads') !== '0' ? { toyPush: 'rod', gripLoad: true, seals: true, wrench: true } : {};
    // Before the build, whose first tick lays the rods' rest shapes.
    if (params.get('bends') === '0') rodKnobs.bendLimit = false;
    if (params.get('slide') === '0') rodKnobs.grip = 0;
    if (params.get('clear') === '0') rodKnobs.clear = false;
    if (params.get('gather') === '0') rodKnobs.gather = false;
    arms = new Arms(phys, mantle, armKnobs, { seed, rods, rodKnobs, rodMode: params.get('rodmode') === 'shadow' ? 'shadow' : 'drive', couple });
    const locoOn = params.get('loco') !== '0';
    pose = new Pose(mantle, start, {}, { seed, rigid: !locoOn });
    pose.tick(0);
    attention = new Attention(pose, arms, toys, { seed, knobs: params.get('curious') === '0' ? { curious: false } : {} });
    loco = new Locomotion({ mantle, arms, pose, attention, toys }, { seed, knobs: { enabled: locoOn, wander: params.get('wander') !== '0' } });
    loco.wander = new Wander(loco, { toys, attention, seed, ...W.wander });
    carry = new Carry({ mantle, arms, loco });
    installClimb(loco);
    installSqueeze(loco, { apertures: W.apertures });
    jet = installJet(loco, { seed });
    installFew(loco, { carry });
    installRight(loco);
    // Resting on the sand she settles into a den she digs; ?den=0 leaves her lying on the bed as it is.
    if (sand) den = new Den({ loco, mantle, arms, sand, jet }, { knobs: params.get('den') === '0' ? { on: false } : {} });
    // The records read locomotion's roles to tell a stroke from a station; Arms itself never sees locomotion.
    arms.records.setLoco(loco);
  }
  // An incidental touch can't end an arm's task, and a held reach that something blocks side-steps once, then moves on;
  // ?keeptask=0 and ?blocked=0 show her without either.
  arms.suckerKnobs.keepTask = params.get('keeptask') !== '0';
  arms.blocked.knobs.on = params.get('blocked') !== '0';
  // Grabby, intent-sized, and peeling seals (all with her loads on), the latch a thing that has stung her enough trips, and stations that hold their feet;
  // ?grabby=0, ?grace=0, ?peel=0, ?latch=0, and ?firm=0 show her without each.
  if (params.get('glide') === '0') { mantle.knobs.addedMass = 0; mantle.knobs.addedSpin = 0; }
  if (params.get('grabby') === '0') arms.rodKnobs.grabby = false;
  if (params.get('grace') === '0') arms.rodKnobs.grace = false;
  if (params.get('peel') === '0') arms.rodKnobs.peel = false;
  if (params.get('sealbirth') === '0') arms.rodKnobs.sealBirth = false;
  if (params.get('latch') === '0') arms.reflexes.latchKnobs.latch = false;
  if (params.get('firm') === '0' && loco) loco.knobs.stationFirm = false;
  if (params.get('recruit') === '0' && loco) loco.knobs.recruit = false;
  if (params.get('shiver') === '0') arms.rodKnobs.restFollow = 0;
  // An arm handed back to her two-way passes on its root load over a ramp; ?handramp=0 hands it all over in one tick.
  if (params.get('handramp') === '0') arms.rodKnobs.handRamp = 0;
  if (params.get('leaveramp') === '0') arms.rodKnobs.leaveRamp = false;
  if (params.get('twitch') === '0' && loco) { loco.knobs.strokeSpan = 0; loco.knobs.strokeFade = 0; loco.knobs.restQuiet = false; }
  if (params.get('slide') === '0' && loco) loco.knobs.feetCouple = false;
  if (params.get('stance') === '0' && loco) loco.knobs.stanceFrame = false;
  if (params.get('gripbrace') === '0' && carry) carry.knobs.feelBrace = false;
  if (params.get('restride') === '0' && loco) loco.knobs.restRide = false;
  if (params.get('restbrace') === '0' && loco) loco.knobs.restBrace = false;
  if (params.get('stanceyield') === '0' && loco) loco.knobs.stanceYield = 0;
  if (params.get('rest') === '0' && loco?.rest) loco.rest.knobs.on = false;
  if (params.get('restleave') === '0' && loco?.rest) loco.rest.knobs.leave = false;
  // Her mood picks how she travels and whether she crosses the divider; ?travel=0 has her crawl her own side as before.
  if (params.get('travel') === '0' && loco?.wander) loco.wander.travel.knobs.on = false;
  if (params.get('hop') === '0' && loco?.hopMode) loco.hopMode.knobs.on = false;
  if (params.get('tunnel') === '0' && loco) loco.knobs.tunnels = false;
  if (params.get('rightfix') === '0' && loco) loco.knobs.rightFix = false;
  if (params.get('swim') === '0' && loco?.swimMode) loco.swimMode.knobs.on = false;
  else if (loco?.swimMode) loco.swimMode.pieces = W.layout?.pieces ?? null;
  if (loco?.swimMode) loco.swimMode.say = say;
  if (params.get('fastroute') === '0' && loco?.swimMode) loco.swimMode.knobs.fastRoute = false;
  else loco?.swimMode?.prebuild();
  if (params.get('pulse') === '0' && loco) loco.knobs.pulse = false;
  if (params.get('swimarms') === '0' && loco) loco.knobs.swimArms = false;
  if (params.get('armpump') === '0' && loco) loco.knobs.armPump = false;
  if ((params.get('pulselift') === '0' || params.get('hover') === '0') && loco) loco.knobs.pulseLift = false;
  if ((params.get('holdstation') === '0' || params.get('hover') === '0') && loco?.swimMode) loco.swimMode.knobs.hover = false;
  if (params.get('armvary') === '0' && loco) loco.knobs.armVary = 0;
  if (params.get('pumpcurl') === '0' && loco) { loco.knobs.pumpBend = 0; loco.knobs.pumpStagger = 0; loco.knobs.pumpTip = loco.knobs.armTip; loco.knobs.pumpTouch = 0; }
  if (params.get('proxvary') === '0' && loco) loco.knobs.proxVary = 0;
  if (params.get('swimease') === '0' && loco) loco.knobs.swimEase = 0;
  if (params.get('smallfix') === '0') arms.knobs.smallFix = false;
  if (params.get('land') === '0' && loco?.swimMode) loco.swimMode.knobs.land = false;
  if (params.get('tightpace') === '0' && loco?.swimMode) loco.swimMode.knobs.slowMin = 0.4;
  if (params.get('gesture') === '1' && loco?.living) loco.living.knobs.on = true;
  if (params.get('restcalm') === '0' && loco?.living) loco.living.knobs.calm = 0;
  if (params.get('restdrape') === '1' && loco?.living) loco.living.knobs.drape = true;
  if (params.get('hybrid') === '0' && loco) loco.knobs.hybrid = false;
  if (params.get('swimtouch') === '1' && loco) loco.knobs.swimTouch = true;
  if (params.get('assist') === '1' && loco) loco.knobs.assist = 1;
  if (params.get('onetrip') === '0' && loco) loco.knobs.oneTrip = false;
  if (params.get('pushoff') === '0' && loco) loco.knobs.pushOff = false;
  if (params.get('pushden') === '1' && loco?.pushMode) loco.pushMode.knobs.den = true;
  if (params.get('perch') === '0' && loco?.perchMode) loco.perchMode.knobs.on = false;
  if (params.get('perchleave') === '0' && loco?.perchMode) loco.perchMode.knobs.leave = false;
  if (params.get('wrapfix') === '0') { arms.knobs.wrapFeedback = true; arms.rodKnobs.relaxWraps = true; }
  if (params.get('perchfoot') === '0' && loco?.perchMode) loco.perchMode.knobs.footCurl = 0;
  if (params.get('perchclose') === '0' && loco?.perchMode) loco.perchMode.knobs.closeCurl = 0;
  if (params.get('gatherride') === '0') arms.rodKnobs.gatherRide = false;
  if (params.get('climbspan') === '1' && loco) loco.knobs.stationSpan = 1.45;
  if (params.get('climbhold') === '0' && loco) loco.knobs.stationHold = false;
  if (params.get('climbrelease') === 'spare' && loco) loco.knobs.stationRelease = 'spare';
  if (params.get('calm') === '0' && loco) { loco.knobs.stationCalmCmd = false; loco.knobs.stationCalmZero = false; }
  // Her brain leads her looks, her den, and her breath, on sim time from the wall clock at load; ?brain=0 turns it off.
  const brain = !bench && params.get('brain') !== '0'
    ? new BrainHost({ arms, attention, pose, mantle, loco, den, jet, toys, rock: W.rockwork?.field ?? null, site: start }, { seed, real: true, knobs: { act: params.get('act') !== '0', keep: params.get('keep') !== '0', legible: params.get('legible') !== '0', zoom: params.get('zoom') !== '0', feel: params.get('feel') !== '0' } }) : null;
  if (params.get('go') === '0' && loco) loco.knobs.go = false;
  // Her touches place what they feel, a goal's blocked arms sit out its sends, and her reach points stay out of solids.
  const playFix = (on) => { arms.knobs.playFix = on; if (brain) { brain.brain.feltPos = on; if (brain.act) brain.act.knobs.playFix = on; } };
  if (params.get('playfix') === '0') playFix(false);
  if (brain) section('brain').add({ name: 'Play fixes', label: () => `Play fixes: ${arms.knobs.playFix ? 'on' : 'off'}`, run: () => playFix(!arms.knobs.playFix) });
  const snailsOn = !bench && params.get('snails') !== '0';

  // A long lens keeps the exhibit readable from the front while preserving its depth.
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x06080d);
  const camera = new THREE.PerspectiveCamera(22, innerWidth / innerHeight, 0.05, 20);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  const lights = new TankLights(scene, renderer, { legacy: legacyPane });
  const occupancy = params.get('contact') === '0' ? null : new Occupancy(renderer, scene, {}, { rock: W.rockwork?.field });
  if (sand) await sand.mount(scene, [256, 512, 1024].includes(+params.get('sandtex')) ? +params.get('sandtex') : 1024);

  const mats = {
    floor: new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.9 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x24324a, roughness: 0.9, transparent: true, opacity: 0.25, depthWrite: false }),
    panel: new THREE.MeshStandardMaterial({ color: 0x5a4a3e, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x4e4a46, roughness: 1 }),
    toy: new THREE.MeshStandardMaterial({ color: 0xe0b23c, roughness: 0.4, metalness: 0.1 }),
    arm: new THREE.MeshStandardMaterial({ color: 0xb9503f, roughness: 0.6 }),
  };
  const rigidMeshes = [];
  for (const e of phys.rigid) {
    if (e.tag === 'sand') continue;
    if (e.tag === 'wall') { if (e.pos[2] > 0) continue; }   // the front glass stays clear
    let geo;
    if (e.tag === 'wall') geo = wallGeometry(e);
    else if (e.kind === 'mesh') {
      const m = W.rockwork.field.mesh();
      geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
      geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
    }
    else if (e.kind === 'box') geo = new THREE.BoxGeometry(e.size[0] * 2, e.size[1] * 2, e.size[2] * 2);
    else if (e.kind === 'sphere') geo = new THREE.SphereGeometry(e.size[0], 20, 14);
    else if (e.kind === 'capsule') geo = new THREE.CapsuleGeometry(e.size[1], e.size[0] * 2, 4, 10);
    else geo = new THREE.CylinderGeometry(e.size[1], e.size[1], e.size[0] * 2, 16);
    const mesh = new THREE.Mesh(geo, e.taste === 'floor' ? mats.floor : mats[e.tag] ?? mats.toy);
    // Rays on the rock come from the field: a mesh raycast would test every triangle.
    if (W.rockwork && e === W.rockwork.entry) mesh.raycast = rockRaycast(W.rockwork.field, geo.attributes.position.array);
    scene.add(mesh);
    const tint = e.water ? new THREE.MeshStandardMaterial({ color: e.water.tint, roughness: 0.4, metalness: 0.1 }) : null;
    rigidMeshes.push({ e, mesh, tint });
  }
  // Blended draws are a drawn-frame matter, so a headless page keeps the tick's pose.
  const interp = params.get('interp') !== '0' && params.get('render') !== '0';
  const mantleGeo = new THREE.BufferGeometry();
  // Blended, the mesh needs a separate copy of the tick's shell: mantle.positions is rewritten inside the next tick.
  const mantleDrawn = interp ? new Float32Array(mantle.positions) : mantle.positions;
  mantleGeo.setAttribute('position', new THREE.BufferAttribute(mantleDrawn, 3));
  mantleGeo.setIndex(new THREE.BufferAttribute(mantle.shell.faces, 1));
  mantleGeo.computeVertexNormals();
  const mantleMat = new THREE.MeshStandardMaterial({ color: bench ? 0x9aa7ad : 0x8c5fb0, roughness: bench ? 0.6 : 0.35, metalness: 0.05, side: THREE.DoubleSide });
  if (interp) { interpGeometry(mantleGeo); interpMaterial(mantleMat); }
  const mantleMesh = new THREE.Mesh(mantleGeo, mantleMat);
  if (interp) mantleMesh.userData.blend = blend;
  mantleMesh.position.set(...mantle.origin);
  // Its bounding sphere is from the spawn pose and never follows her, so culling would hide her from a close camera.
  mantleMesh.frustumCulled = false;
  scene.add(mantleMesh);
  const bodyParts = bench ? null : new BodyParts(mantle, scene, {}, { seed });
  if (bodyParts) { pose.eyeKnobs = bodyParts.knobs; jet.parts = bodyParts; if (interp) bodyParts.interpolate(); }
  const rootMarkers = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe08a }), mantle.roots.length);
  scene.add(rootMarkers);
  const m4 = new THREE.Matrix4(), tmp3 = [0, 0, 0];
  const rootPrev = new Float64Array(mantle.roots.length * 3), rootCur = new Float64Array(mantle.roots.length * 3);

  let materialsSwapped = null;
  water.onTint = (on) => { for (const r of rigidMeshes) if (r.tint) r.mesh.material = on ? r.tint : mats.toy; materialsSwapped?.(); };
  water.setTint(water.knobs.tint);
  const snails = snailsOn ? new Snails({ phys, arms, mantle, world: W, scene, seed, move: params.get('snailmove') !== '0' }) : null;
  const ctx = { phys, mantle, arms, pose, attention, loco, carry, den, snails, bench, rods: null, panel, walls, rocks, toys, layoutKnobs, water, world: W.name, rockwork: W.rockwork, watch: null, probe: null };
  ctx.brain = brain;
  if (brain && snails) brain.attachSnails(snails);
  const tank = attachDebug(ctx);
  tank.scene = scene; tank.camera = camera; tank.renderer = renderer; tank.bodyParts = bodyParts;
  if (bodyParts) tank.knobs.parts = bodyParts.knobs;
  if (bodyParts && params.get('legible') === '0') bodyParts.knobs.noticeOpen = 0;
  if (bench) { tank.bench = bench; tank.knobs.bench = bench.mount.k; }
  tank.attention = attention; if (attention) tank.knobs.attention = attention.knobs;
  tank.carry = carry;
  if (den) { tank.den = den; tank.knobs.den = den.knobs; }
  if (loco?.wander) { tank.travel = loco.wander.travel; tank.knobs.travel = loco.wander.travel.knobs; }
  if (loco?.hopMode) { tank.hop = loco.hopMode; tank.knobs.hop = loco.hopMode.knobs; }
  tank.water = water; tank.knobs.water = water.knobs;
  tank.suckerView = new SuckerView(arms, scene, { interp });
  const armView = tank.armView = new ArmView(arms, mantle, scene, Number(params.get('girth')) > 0 ? { girth: +params.get('girth') } : {}, { interp });
  tank.knobs.armView = armView.knobs;
  armView.capsuleMeshes = rigidMeshes.filter((r) => r.e.tag === 'arm').map((r) => r.mesh);
  armView.capsules = params.get('capsules') === '1';
  // Her intent chains stay hidden until asked for (O); the bench shows its ghost from the start.
  if (!bench) armView.ghost = false;
  if (bench) bench.view = armView;
  else if (arms._anyRod) tank.rods = ctx.rods = new RodDiag(arms, { view: () => armView });
  if (!bench) tank.suckers = ctx.suckers = new SuckerDiag(arms, { loco });
  if (brain) tank.brainDiag = ctx.brainDiag = new BrainDiag(tank);
  // She and the toys cast the contact shadows and none of them receive them, both set before the water's first patch.
  const herMeshes = [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts ? [...bodyParts.parts.map((p) => p.mesh), ...bodyParts.eyes.map((e) => e.pupil)] : [])];
  for (const mesh of [...herMeshes, armView.cups, armView.ghostMesh, ...armView.capsuleMeshes]) if (mesh) mesh.userData.noContact = true;
  if (occupancy) for (const mesh of [...herMeshes, ...rigidMeshes.filter(({ e }) => e.tag === 'toy').map((r) => r.mesh)]) occupancy.registerCaster(mesh);
  tank.lights = lights; tank.knobs.lights = lights.knobs;
  tank.occupancy = occupancy; if (occupancy) tank.knobs.occupancy = occupancy.knobs;
  const cameraRig = new TankCamera(camera, renderer.domElement, {
    animals: [mantleMesh, armView.tubeMesh, armView.webMesh, ...(bodyParts?.parts.map((p) => p.mesh) ?? [])].filter(Boolean),
    scenery: [...rigidMeshes.filter(({ e }) => e.tag !== 'arm').map((r) => r.mesh), ...(sand ? [sand.mesh] : [])], say,
    critters: () => snails?.trackables ?? [],
  });
  tank.cameraRig = cameraRig; tank.knobs.camera = cameraRig.knobs;
  if (sand) {
    tank.sand = sand; tank.knobs.sand = sand.knobs;
    registerWeight(sand.contacts, sand.field, mantle, arms);
  }
  addEventListener('resize', () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight);
    cameraRig.fit();
  });
  window.tank = tank;
  const waterVisuals = new WaterVisuals({ renderer, scene, camera, ctx, jet, seed, enabled: params.get('waterview') !== '0', occupancy });
  tank.waterVisuals = waterVisuals;
  materialsSwapped = () => waterVisuals.surface.markDirty();
  // The rods feel the tank's currents, which are the visuals' for now.
  const flow = [0, 0, 0];
  arms.ambient = (x, y, z, out) => { waterVisuals.currents.sample(x, y, z, phys.time, water.knobs.surfaceY, flow); out[0] = flow[0]; out[1] = flow[1]; out[2] = flow[2]; };
  tank.knobs.waterVisuals = waterVisuals.knobs;
  const glass = tank.glass = new TankGlass(scene);
  tank.knobs.glass = glass.knobs;
  const wallOptics = tank.wallOptics = new WallOptics(renderer, scene, camera, glass, waterVisuals);
  tank.knobs.wallOptics = wallOptics.knobs; cameraRig.optics = wallOptics;
  const diag = createPanel({ el: document.getElementById('panel'), readout: hud, controls: document.getElementById('controls'), ctx, tank, toys, seed, say });

  const syncRigid = (all = false) => {
    for (const { e, mesh } of rigidMeshes) {
      if (e.motion === 'static' && !all) continue;
      const p = e.body.GetPosition(), q = e.body.GetRotation();
      mesh.position.set(p.GetX(), p.GetY(), p.GetZ());
      mesh.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      if (e.scale) mesh.scale.set(e.scale[0], e.scale[1], e.scale[0]);
    }
  };
  syncRigid(true);
  // The last two ticks' position and xyzw rotation of every body that can move.
  const moving = interp ? rigidMeshes.filter(({ e }) => e.motion !== 'static').map((r) => ({ ...r, p: new Float64Array(6), q: new Float64Array(8), qt: [0, 0, 0, 0], still: false })) : [];
  const captureRigid = (snap) => {
    for (const r of moving) {
      const { e, mesh, p, q } = r;
      if (!snap) { p.copyWithin(0, 3, 6); q.copyWithin(0, 4, 8); }
      const bp = e.body.GetPosition(), bq = e.body.GetRotation();
      p[3] = bp.GetX(); p[4] = bp.GetY(); p[5] = bp.GetZ();
      q[4] = bq.GetX(); q[5] = bq.GetY(); q[6] = bq.GetZ(); q[7] = bq.GetW();
      if (snap || Math.hypot(p[3] - p[0], p[4] - p[1], p[5] - p[2]) > TELEPORT) { p.copyWithin(0, 3, 6); q.copyWithin(0, 4, 8); }
      if (e.scale) mesh.scale.set(e.scale[0], e.scale[1], e.scale[0]);
      r.still = p[0] === p[3] && p[1] === p[4] && p[2] === p[5] && q[0] === q[4] && q[1] === q[5] && q[2] === q[6] && q[3] === q[7];
      if (r.still) { mesh.position.set(p[3], p[4], p[5]); mesh.quaternion.set(q[4], q[5], q[6], q[7]); }
    }
  };
  // Each frame: her and the toys a fraction t of the way from the previous tick's pose to the latest.
  const drawBetween = (t) => {
    for (const { mesh, p, q, qt, still } of moving) {
      if (still || !mesh.visible) continue;
      mesh.position.set(p[0] + (p[3] - p[0]) * t, p[1] + (p[4] - p[1]) * t, p[2] + (p[5] - p[2]) * t);
      slerpQuat(qt, 0, q, 0, q, 4, t);
      mesh.quaternion.set(qt[0], qt[1], qt[2], qt[3]);
    }
    for (let r = 0; r < mantle.roots.length; r++) {
      const o = r * 3;
      m4.makeTranslation(rootPrev[o] + (rootCur[o] - rootPrev[o]) * t, rootPrev[o + 1] + (rootCur[o + 1] - rootPrev[o + 1]) * t, rootPrev[o + 2] + (rootCur[o + 2] - rootPrev[o + 2]) * t);
      rootMarkers.setMatrixAt(r, m4);
    }
    rootMarkers.instanceMatrix.needsUpdate = true;
    bodyParts?.draw(t);
    tank.suckerView.draw(t);
  };

  // Headless runs skip drawing so the sim keeps real time; a screenshot asks for one frame.
  const headless = params.get('render') === '0';
  let wantFrame = !headless, afterFrame = null, drawnTick = -1, drawnActs = 0, capturedActs = 0, refreshedActs = 0, span = 1, reseed = false, movedSeen = mantle.moved;
  const spanBlend = interp && params.get('spanblend') !== '0', actBlend = interp && params.get('actblend') !== '0';
  tank.renderOnce = () => new Promise((resolve) => { wantFrame = true; afterFrame = resolve; });
  let last = performance.now();
  const preTick = (dt) => {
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
  };
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    // A rod reset leaves the rod unseeded until the tick that consumes it, so look before that tick runs.
    if (actBlend && diag.state.acts !== capturedActs) reseed ||= !!arms.rods?.some((r) => r && !r.started);
    if (!diag.state.paused) phys.step(dt, preTick);
    if (!wantFrame) return;
    if (headless) { wantFrame = false; }
    // Her shapes only change on a physics tick, so a frame between two ticks would rebuild them identically; a drawing
    // knob changed meanwhile shows on the next tick, at most 1/60 s later.
    const ticked = phys.stepTotal !== drawnTick;
    const reshaped = ticked || diag.state.paused || !!afterFrame;
    if (reshaped && interp) {
      // A teleport of her body snaps everything that is her; the toys each test for a jump.
      // spanblend blends a frame that ran both its ticks across the pair; actblend snaps only a rod reset or an explicit body move.
      const ticks = phys.stepTotal - drawnTick, paired = spanBlend && ticks === 2, acted = diag.state.acts !== capturedActs;
      const jumped = actBlend ? (acted && reseed) || mantle.moved !== movedSeen : acted;
      let snap = captureMode({ ticks: paired ? 1 : ticks, first: drawnTick < 0, paused: diag.state.paused, forced: !!afterFrame, acted: jumped }) === 'snap';
      capturedActs = diag.state.acts; reseed = false; movedSeen = mantle.moved;
      drawnTick = phys.stepTotal;
      mantle.sync();
      snap ||= maxShift(mantleDrawn, mantle.positions, mantle.shell.count) > TELEPORT;
      if (!snap) { keepPrevious(mantleGeo); rootPrev.set(rootCur); }
      mantleDrawn.set(mantle.positions);
      mantleGeo.attributes.position.needsUpdate = true;
      mantleGeo.computeVertexNormals();
      if (bodyParts) { attention.aimEyes(bodyParts); bodyParts.update(); bodyParts.capture(snap); }
      const mode = snap ? 'snap' : 'shift';
      tank.suckerView.update(mode);
      armView.update(mode);
      for (let r = 0; r < mantle.roots.length; r++) { mantle.rootWorld(r, tmp3); rootCur.set(tmp3, r * 3); }
      if (snap) { keepPrevious(mantleGeo); rootPrev.set(rootCur); }
      captureRigid(snap);
      span = !snap && paired ? 2 : 1;
    } else if (reshaped) {
      drawnTick = phys.stepTotal;
      mantle.sync();
      mantleGeo.attributes.position.needsUpdate = true;
      mantleGeo.computeVertexNormals();
      if (bodyParts) { attention.aimEyes(bodyParts); bodyParts.update(); }
      tank.suckerView.update();
      armView.update();
      for (let r = 0; r < mantle.roots.length; r++) {
        mantle.rootWorld(r, tmp3);
        m4.makeTranslation(tmp3[0], tmp3[1], tmp3[2]);
        rootMarkers.setMatrixAt(r, m4);
      }
      rootMarkers.instanceMatrix.needsUpdate = true;
      syncRigid();
    } else if (interp && !actBlend && diag.state.acts !== refreshedActs) {
      // A panel action between ticks (the ghost shown, a rod reset) redraws the arms at once. Her body, eyes, and siphon
      // wait for the tick, whose sim reads the siphon's pose, and that tick snaps everything through capturedActs.
      armView.update('snap');
      tank.suckerView.update('snap');
    } else if (interp && diag.state.acts !== refreshedActs) {
      armView.refreshShown();
      tank.suckerView.refreshShown();
    }
    refreshedActs = diag.state.acts;
    // Across a pair the previous state is two ticks back, so the drawn moment stays one tick behind the clock.
    if (interp) { blend.value = (span - 1 + phys.alpha) / span; drawBetween(blend.value); }
    sand?.update(dt);
    cameraRig.update(dt);
    waterVisuals.update(phys.time);
    glass.update();
    // The water's material patch is the only reader of the map, so it isn't drawn while the water is hidden. Only a tick
    // or a panel action (Tip, a rod reset, a knob) can move her or a toy, so other frames, paused ones too, keep the map.
    if (waterVisuals.enabled && occupancy) { occupancy.capture(phys.time, ticked || !!afterFrame || diag.state.acts !== drawnActs); drawnActs = diag.state.acts; }
    wallOptics.withoutPanes(() => glass.withoutShine(() => waterVisuals.beforeRender(phys.time)));
    wallOptics.render(phys.time);
    if (afterFrame) { const f = afterFrame; afterFrame = null; f(); }
    if (!headless) diag.frame(now);
  }
  // Click to send her: the floor, a rock, the panel, or the back or side glass; Alt-click the front glass, which plain
  // clicks pass through (the camera sits beyond it). Shift crawls there at once.
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const clickable = rigidMeshes.filter(({ e }) => (e.tag === 'wall' && e.taste !== 'lid') || e.tag === 'panel' || e.tag === 'rock').map((r) => r.mesh);
  if (sand) clickable.push(sand.mesh);
  const inside = (p) => Math.abs(p.x) <= TANK.w / 2 + 0.005 && p.y >= -0.005 && p.y <= TANK.h + 0.005 && Math.abs(p.z) <= TANK.d / 2 + 0.005;
  if (bench) bench.bindPointer(renderer.domElement, camera, mantleMesh);
  renderer.domElement.addEventListener('click', (ev) => {
    if (bench?.takeClick() || isRunning() || (!bench && !loco.knobs.enabled)) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let hit = null;
    if (ev.altKey) {
      const o = ray.ray.origin, d = ray.ray.direction, t = Math.abs(d.z) > 1e-6 ? (TANK.d / 2 - o.z) / d.z : -1;
      if (t > 0) hit = new THREE.Vector3(o.x + d.x * t, o.y + d.y * t, TANK.d / 2);
      if (hit && !inside(hit)) hit = null;
    } else {
      wallOptics.bendRay(ray.ray);
      hit = ray.intersectObjects(clickable, false).map((h) => h.point).find(inside) ?? null;
    }
    if (!hit) { say('no place to go there'); return; }
    const p = [Math.max(-TANK.w / 2, Math.min(TANK.w / 2, hit.x)), Math.max(0, hit.y), Math.max(-TANK.d / 2, Math.min(TANK.d / 2, hit.z))];
    if (bench) { bench.reachTo(p); say(`reaching to ${p.map((v) => v.toFixed(2)).join(', ')}`); return; }
    say(clickDispatch(loco, p, { shift: ev.shiftKey }).msg);
  });

  say('');
  renderer.setAnimationLoop(frame);

  document.addEventListener('visibilitychange', () => { if (document.hidden) renderer.setAnimationLoop(null); else { last = performance.now(); renderer.setAnimationLoop(frame); } });
}

boot().catch((err) => { console.error('Tank: boot failed', err); say('boot failed: ' + err.message); });
