// Side-effect imports fix module load order; don't prune.
import * as THREE from 'three/webgpu';
import { FIXED_DT } from './config.js';
import { seedFromUrl } from '../../pond/js/rng.js';
import { loadJolt, Physics } from './tank/physics.js';
import './amira/body/mantle.js';
import { buildWorld, worldName } from './tank/world.js';
import './tank/rock-ray.js';
import './amira/arms/arms.js';
import './amira/arms/sucker-view.js';
import './amira/arms/arm-view.js';
import './amira/body/pose.js';
import './amira/locomotion/loco-wander.js';
import './amira/locomotion/loco-right.js';
import './amira/locomotion/loco-climb.js';
import './amira/locomotion/loco-squeeze.js';
import './amira/locomotion/loco-jet.js';
import './amira/locomotion/loco-few.js';
import './amira/locomotion/loco-den.js';
import './amira/brain/brain-host.js';
import { bindClicks } from './tank/input.js';
import './amira/body/body-parts.js';
import './diag/debug.js';
import { WaterVisuals } from './water/visuals.js';
import { createPanel, section } from './diag/panel.js';
import './tank/camera.js';
import { TankGlass } from './tank/glass.js';
import './tank/geometry.js';
import { registerWeight } from './tank/sand-weight.js';
import { WallOptics } from './tank/wall-optics.js';
import './tank/lights.js';
import { loadRockLight } from './tank/rock-light.js';
import { RockLook } from './tank/rock-look.js';
import { JuliaView } from './julia/julia-view.js';
import { createScene, buildMeshes, buildViews, markCasters, buildCameraRig } from './tank/scene.js';
import { buildBench, benchOptions } from './diag/bench-build.js';
import { debugTank, exposeTank, attachDiags } from './diag/tank-diag.js';
import { rigidDraw } from './tank/render-interp.js';
import { tankFrame } from './tank/frame.js';
import { Snails } from './yummies/snails.js';
import { bodyOptions, mantleOptions } from './amira/body/body-options.js';
import { physicsOptions, armOptions } from './amira/arms/arm-options.js';
import { playFixControl } from './amira/brain/brain-options.js';
import { wantSnails } from './tank/world-options.js';
import { joltDebug, wantWebGL, legacyPaneOn, rockLightOn, rockLookOn, sandLook, sandTexture, snailMove, waterView, legibleEyes, showStatus } from './diag/view-options.js';
import { buildAmira, startBrain } from './amira/build.js';
// Namespace imports let pages without switch tables link.
import * as amiraBuild from './amira/build.js';
import * as benchBuild from './diag/bench-build.js';
import { makePreTick, buildCurrents, createCommands } from './tank/simulation.js';

/* Amira's tank: Jolt from the import map, her soft body and arms (amira/), the rockwork, the toys, and the panel.
   Flags: ?world=divider (the slotted test wall and two boulders; the bench always has it)  ?rock=single (the rockwork as one mesh body)  ?verts=150|300|500  ?drive=force|pin|free  ?seed=  ?gl=1  ?joltdebug=1  ?gap=  ?toys=  ?iters=  ?pa=
   ?collider=jolt  ?curious=0  ?armtoys=1 (Jolt's own arm-on-toy contact)  ?water=0  ?floaters=  ?girth=  ?capsules=1  ?loco=0 (the rigid posture)  ?wander=0  ?sand=0  ?sandseed=  ?sandtex=256|512|1024  plus any MANTLE_KNOBS name; ?render=0 (headless: step only, draw on tank.renderOnce)
   ?bench=arm (her set aside, one arm on a mount: diag/bench.js)  ?rod=0 (the bench arm authored, no rod)  ?twin=1 (the bench's twin check; with ?toys=0)
   ?rods=none (her authored arms; all eight are rods by default)  ?rods=3,4 (only those arms rods)  ?rodmode=shadow (the rods run beside her
   authored arms, touching nothing)  ?couple=0 (each rod steps alone on a root dragged to her, nothing fed back; by default
   her rods and body share one solve)  ?loads=0 (her rods without their loads: no toy pushes, grip loads, or seals; loads on with the shared solve off stay in the rods)  ?den=0 (no settling in)  ?brain=0 (no brain: the stand-in picks her looks, her den digs whenever her arms rest, and nothing sets her breath)  ?act=0 (her brain thinks and looks, but wander picks her trips and nothing turns her goals into work)  ?keep=0 (no favorites or collecting: handling teaches opinions by the older outcome rules, and she never carries a favorite home)  ?legible=0 (no play beats or frustration, no careful or eye-held inspections, no snack, grumpy, or pupil marks, no resting breath, no fresh-page fun, the snail retry on its old minute, and no zoomies or feeling wrap)  ?zoom=0 (no zoomies, and swims cost her no energy)  ?feel=0 (inspect and play lift on a fingertip grip, with no feeling wrap)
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
   ?rocklight=0 (the lamp and the water's glow reach through the rock)  ?rocklook=0 (the rock in one flat color)
   ?contact=0 (no contact shadows)  ?interp=0 (her and the toys drawn at each tick's pose and held until the next, not blended
   between the last two ticks)  ?spanblend=0 (a frame that runs two ticks draws the latest tick at once and holds it until the next)
   ?actblend=0 (any panel action redraws the arms at once and snaps the next tick, not only a rod reset or an explicit move of her)
   ?julia=1 (Julia the Glowspiral joins the rockwork world)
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
  const { level, drive } = bodyOptions(params);

  say('loading Jolt');
  const joltP = loadJolt({ debug: joltDebug(params) });
  let renderer;
  try {
    const firefox = /firefox/i.test(navigator.userAgent);
    renderer = await createRenderer(wantWebGL(params, firefox));
  } catch (err) {
    console.warn('Tank: WebGPU init failed, retrying on WebGL2.', err);
    try { renderer = await createRenderer(true); }
    catch (err2) { console.error('Tank: no renderer available.', err2); root.classList.add('no-renderer'); say('no renderer'); return; }
  }
  root.dataset.backend = renderer.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2';
  const Jolt = await joltP;
  say('building');

  const phys = new Physics(Jolt, physicsOptions(params));
  const mantleKnobs = mantleOptions(params);
  const { benchOn, twin } = benchOptions(params);
  const W = await buildWorld(phys, { name: benchOn ? 'divider' : worldName(params), params, seed, level, mantleKnobs });
  const { walls, panel, rocks, sand, toys, water, layoutKnobs } = W;
  const legacyPane = legacyPaneOn(params);
  if (sand) sandLook(sand, params, legacyPane);
  const armKnobs = armOptions(params);
  let mantle, arms, pose = null, attention = null, loco = null, carry = null, jet = null, bench = null, den = null;
  if (benchOn) {
    ({ mantle, arms, bench } = buildBench({ params, phys, armKnobs, seed, toys, rocks, twin }));
  } else {
    ({ mantle, arms, pose, attention, loco, carry, jet, den } = buildAmira({ phys, W, params, seed, level, drive, mantleKnobs, armKnobs }));
  }
  const switched = { mantle, arms, loco, carry, W, say };
  const brain = startBrain(switched, { attention, pose, den, jet }, { seed, params, epoch: Date.now(), bench, view: [showStatus] });
  if (brain) section('brain-controls').add(playFixControl(switched));
  const snailsOn = !bench && wantSnails(params);

  const rockLight = W.rockwork && rockLightOn(params) ? await loadRockLight(W.rockwork.field) : null;
  const rockLook = W.rockwork && rockLookOn(params) ? new RockLook(rockLight) : null;
  const { scene, camera, lights, occupancy } = createScene({ renderer, params, legacyPane, W, rockLight });
  if (sand) await sand.mount(scene, sandTexture(params));

  const { mats, rigidMeshes, interp, mantleGeo, mantleDrawn, mantleMesh, bodyParts, rootMarkers, m4, tmp3, rootPrev, rootCur } = buildMeshes({ phys, W, params, mantle, bench, scene, seed, pose, jet, rockLook });

  const julia = W.julia ?? null, juliaView = julia ? new JuliaView(julia, scene) : null;
  if (juliaView) {
    julia.meet(arms, pose);
    rigidMeshes.push({ e: julia.entry, mesh: juliaView.mesh, tint: null });
    if (occupancy) for (const mesh of juliaView.parts) occupancy.registerCaster(mesh);
  }

  let materialsSwapped = null;
  water.onTint = (on) => { for (const r of rigidMeshes) if (r.tint) r.mesh.material = on ? r.tint : mats.toy; materialsSwapped?.(); };
  water.setTint(water.knobs.tint);
  const snails = snailsOn ? new Snails({ phys, arms, mantle, world: W, scene, seed, move: snailMove(params) }) : null;
  const ctx = { seed, phys, mantle, arms, pose, attention, loco, carry, den, snails, julia, bench, rods: null, panel, walls, rocks, toys, layoutKnobs, water, world: W.name, rockwork: W.rockwork, watch: null, probe: null };
  ctx.brain = brain;
  ctx.commands = createCommands(ctx, seed);
  ctx.flow = buildCurrents(ctx, seed);
  if (brain && snails) brain.attachSnails(snails);
  if (brain && julia) brain.attachJulia(julia);
  const tank = debugTank({ ctx, scene, camera, renderer, bodyParts });
  legibleEyes(bodyParts, params);
  exposeTank({ tank, bench, attention, carry, den, loco, water });
  const armView = buildViews({ tank, arms, mantle, scene, params, interp, rigidMeshes });
  attachDiags({ tank, ctx, bench, armView, arms, loco, brain });
  markCasters({ mantleMesh, armView, bodyParts, occupancy, rigidMeshes });
  tank.lights = lights; tank.knobs.lights = lights.knobs;
  tank.rockLight = rockLight; if (rockLight) tank.knobs.rockLight = rockLight.knobs;
  tank.rockLook = rockLook; if (rockLook) tank.knobs.rockLook = rockLook.knobs;
  tank.occupancy = occupancy; if (occupancy) tank.knobs.occupancy = occupancy.knobs;
  const cameraRig = buildCameraRig({ camera, renderer, mantleMesh, armView, bodyParts, rigidMeshes, sand, say, snails, tank, juliaView });
  tank.julia = julia; tank.juliaView = juliaView;
  if (sand) {
    tank.sand = sand; tank.knobs.sand = sand.knobs;
    registerWeight(sand.contacts, sand.field, mantle, arms);
  }
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight);
    cameraRig.fit();
  }
  addEventListener('resize', resize);
  resize();
  window.tank = tank;
  const waterVisuals = new WaterVisuals({ renderer, scene, camera, ctx, jet, seed, enabled: waterView(params), occupancy, rockLight });
  tank.waterVisuals = waterVisuals;
  materialsSwapped = () => waterVisuals.surface.markDirty();
  tank.knobs.waterVisuals = waterVisuals.knobs;
  const glass = tank.glass = new TankGlass(scene);
  tank.knobs.glass = glass.knobs;
  const wallOptics = tank.wallOptics = new WallOptics(renderer, scene, camera, glass, waterVisuals);
  tank.knobs.wallOptics = wallOptics.knobs; cameraRig.optics = wallOptics;
  const diag = createPanel({
    el: document.getElementById('panel'), readout: hud, controls: document.getElementById('controls'), ctx, tank, toys, seed, say,
    params, switched, switchInfo: amiraBuild.SWITCH_INFO ?? {}, benchSwitchInfo: benchBuild.BENCH_SWITCH_INFO ?? {},
  });
  // Not tank.panel: ctx.panel is the divider wall.
  tank.devPanel = { show: diag.show, keys: diag.keys };

  const { syncRigid, captureRigid, drawBetween } = rigidDraw({ rigidMeshes, interp, mantle, rootMarkers, m4, rootPrev, rootCur, bodyParts, tank });

  const preTick = makePreTick({ bodyParts, bench, brain, attention, pose, loco, den, mantle, snails, arms, phys, sand, ctx });
  const loop = tankFrame({ params, tank, phys, preTick, diag, arms, mantle, mantleDrawn, mantleGeo, rootPrev, rootCur, bodyParts, armView, tmp3, m4, rootMarkers, interp, captureRigid, drawBetween, syncRigid, sand, cameraRig, waterVisuals, glass, occupancy, wallOptics });
  const { frame } = loop;
  bindClicks({ commands: ctx.commands, renderer, camera, rigidMeshes, sand, bench, mantleMesh, loco, wallOptics, say });

  say('');
  renderer.setAnimationLoop(frame);

  document.addEventListener('visibilitychange', () => { if (document.hidden) renderer.setAnimationLoop(null); else { loop.last = performance.now(); renderer.setAnimationLoop(frame); } });
}

boot().catch((err) => { console.error('Tank: boot failed', err); say('boot failed: ' + err.message); });
