import { LAYERS } from '../../config.js';
import { buildShell, rootPatches, uniqueEdges, restLengths, edgeStrain, signedVolume6, vertexNeighbors, domeWeights, BodyFieldFit, SHAPE_KNOBS, BREATH_KNOBS, breathPace, exhaleAt, breathWeights, vertexAreas, spinFor, inhaleShare, neutralizeAccel, spreadWrench } from './mantle-core.js';
import { rigidState, addRigidVelocity, addRigidMomentum, newRigid } from '../arms/rod-coupler-core.js';
import { ringFrame, ringOffsets, ringFit, ringPoint, ringMotion, turnError, anchorStep, undoImpulse, newFrame, movingSpring } from '../locomotion/stance-core.js';

/* Her pressurized soft body: mantle, head, and arm crown in one shell. Vertex positions live in Jolt's heap and are
   read in place each frame; with mUpdatePosition off and the body at `origin`, a vertex's local position is world
   minus origin. */

export const MANTLE_KNOBS = {
  mass: null,             // kg in the soft body; null takes her drawn rest volume at tissueDensity, so a reshape moves it
  tissueDensity: 1040,    // kg/m³
  pressurePa: null,       // gauge pressure; null takes the shell's own from LEVEL_PRESSURE
  compliance: 0.002,      // m/N on the mantle's edges, the shear term the same; this and the bend's sit in XPBD's live
  bendCompliance: 0.1,    // range at her mass, so her skin gives under a press instead of moving her whole
  headStiffness: 4,       // the head's and crown's compliance is the mantle's divided by these; the crown, all arm-base
  crownStiffness: 8,      // muscle, is firmer so her roots hold their ring, but not so firm it can't fold through a slot
  headDensity: 2.5,       // mass per vertex against the mantle's, standing in for the brain capsule and beak
  crownDensity: 2.5,
  bend: 'distance',       // dihedral folds past flat at a hole's lip and the shell explodes; distance does not
  iterations: 5,
  damping: 2.0,           // 1/s; stands in for water drag
  gravityFactor: 0.04,    // slightly heavier than water: cuttlefish tissue without its float is 4% denser than seawater
  righting: 16,           // 1/s²: the dome's lift per meter of rest height, which rights her and nets to zero
  rollDamp: 4,            // 1/s: water's drag on her tumbling about a level axis, so righting settles, not swings
  addedMass: 2,           // water she shoves along, over her body's mass: her springs and arms start her moving slowly, not at a snap
  addedSpin: 10,          // the same on her turning; high because a one-way arm lends her none of its own turning inertia
  wetRest: 1,             // share of that water her own springs answer to with nowhere to go; a stroke keeps her bare inertia, or she stalls
  vertexRadius: 0.004,
  friction: 0.4,
  pinSpeed: 1.2,          // m/s cap on a pinned root, so one step cannot cross a panel
  forceK: 4000,           // force drive: an implicit PD pull on each arm's skin patch, in 1/s² and 1/s, so per unit
  forceDamp: 90,          // mass: the newtons scale with the patch's mass by themselves
  forceN: 71,             // newtons one arm base can exert, spread over its patch: the in-vivo 40 N on a 0.5 kg body,
                          // raised with her drawn mass so a stroke still moves her as fast
  patchRadius: 0.02,      // meters around a root that one arm base grips
  lateralDamp: 0,         // 1/s across a spring arm's own line when set (0 keeps forceDamp on every axis)
  strokeK: 400,           // 1/s², a swim crew stroke's undamped spring (armMode 3); forceK's stiffness jerks her
  breathPa: null,         // muscle pressure per unit of breath depth on the mantle's front; null takes LEVEL_BREATH
  ...BREATH_KNOBS,
  rootDroop: 0.6,         // radians below the crown ring's plane that an arm leaves the body
  ...SHAPE_KNOBS,
};

/* Gauge pressure per shell, keyed by vertex count: each holds her at about 1.10–1.15× her drawn volume at rest, and a
   mantle-first squeeze pops back out at all three. The coarsest shell's long edges need more to stay round. */
export const LEVEL_PRESSURE = { 152: 250, 296: 200, 488: 200 };

/* Calibrated per shell in the sim: the muscle pressure on the breathing skin that moves her volume by its whole
   amount, so a breath of depth d swings it by d. Stiffer shells (higher rest pressure, fewer edges) need more. */
export const LEVEL_BREATH = { 152: 11000, 296: 7900, 488: 6100 };

const DRIVES = ['pin', 'force', 'free'];
const GAINS = ['kT', 'dT', 'kY', 'dY', 'kL', 'dL'];

export class Mantle {
  constructor(phys, { n = 8, origin = [0, 0.3, 0], drive = 'pin', knobs = {} } = {}) {
    this.phys = phys;
    this.J = phys.Jolt;
    this.knobs = { ...MANTLE_KNOBS, ...knobs };
    const shape = {};
    for (const key in SHAPE_KNOBS) shape[key] = this.knobs[key];
    this.shell = buildShell(n, shape);
    this.knobs.pressurePa ??= LEVEL_PRESSURE[this.shell.count] ?? 200;
    this.knobs.breathPa ??= LEVEL_BREATH[this.shell.count] ?? 6100;
    this.origin = [...origin];
    this.drive = drive;
    this.roots = Array.from(this.shell.roots);
    this.edges = uniqueEdges(this.shell.faces);
    this.rest = restLengths(this.shell.positions, this.edges);
    this.restVolume = signedVolume6(this.shell.positions, this.shell.faces) / 6;
    const mass = this.knobs.mass > 0 ? this.knobs.mass : this.restVolume * this.knobs.tissueDensity;
    // A zero, negative, or endless mass or density from the URL falls back to the canon tissue, never into Jolt.
    this.knobs.mass = mass > 0 && Number.isFinite(mass) ? mass : this.restVolume * MANTLE_KNOBS.tissueDensity;
    this.neighbors = vertexNeighbors(this.shell.faces, this.shell.count);
    this.patches = rootPatches(this.shell.positions, this.roots, this.knobs.patchRadius, this.neighbors);
    this.vertexMass = regionMasses(this.shell, this.knobs);
    this.dome = domeWeights(this.shell.positions, this.vertexMass);
    this.positions = new Float32Array(this.shell.count * 3);   // local, copied out of the heap each frame
    this.positions.set(this.shell.positions);
    this._ring = { c: [0, 0, 0], down: [0, -1, 0] };
    this.fieldFit = new BodyFieldFit(this.shell);
    this._weighBreath();
    this._areas = new Float32Array(this.shell.count * 3);
    this._acc = new Float32Array(this.shell.count * 3);
    this.pace = { rate: 0, depth: 0 };
    // Start halfway through the exhale, where the muscles' push crosses zero, so the first tick has no kick.
    const a = inhaleShare(this.knobs.breathInhale);
    this.breathT = a + (1 - a) / 2;
    this.exhale = 0.5;        // 0 drawn in, 1 breathed out
    this.outflow = 1;         // 0–1, how fast the breath is leaving through the siphon, which flares with it
    this.armForce = new Float32Array(this.shell.roots.length);   // newtons each arm base pulled with last tick
    // Per arm: 0 free (its patch is left alone), 1 spring (the patch follows armTarget, its root's target), 2 rigid (the
    // posture's per-vertex targets), 3 stroke (the spring alone, undamped, toward armTarget). armAxis splits lateralDamp's damper.
    const arms = this.roots.length;
    this.armMode = new Uint8Array(arms).fill(2);
    this.armCap = new Float32Array(arms).fill(Infinity);
    this.armTarget = new Float64Array(arms * 3);
    this.armAxis = new Float64Array(arms * 3);
    // A spring arm's target velocity: its damper works against motion relative to a moving target, not to the world.
    this.armVel = new Float64Array(arms * 3);
    // Locomotion sets armFrame for one tick where armTarget is that arm's point in stance ({ P, kT, dT, kY, dY, kL, dL, holdN });
    // with all eight set and untouched, the stance keeps the ring's shape in a frame fitted to her roots and holds her as a body.
    this.armFrame = new Uint8Array(arms);
    this.stance = null;
    this.breathHold = null;   // { exhale, depth, outflow? }: the breathing muscles held at a phase instead of cycling
    this._extra = new Float32Array(this.shell.count * 3);
    this._extraOn = false;
    this._grip = new Float32Array(this.shell.count * 3);
    this._gripOn = false;
    // Momentum the arms' shared solve gave her beyond the velocity it wrote, added first thing next tick.
    this._oweP = [0, 0, 0];
    this._oweL = [0, 0, 0];
    this._owed = false;
    this.wetOff = false;                // her righting: she answers as her bare body while she rolls over
    this.wetIdle = false;               // nowhere to go, so her springs answer with the water too (Locomotion sets it)
    this._scratch = new Float32Array(this.shell.count * 3);
    this._delta = new Float64Array(arms * 3);
    // Mass-weighted shares of the mantle and the head, for the axis between them.
    this._wMantle = Float32Array.from(this.vertexMass, (m, i) => m * this.shell.regions[i * 3]);
    this._wHead = Float32Array.from(this.vertexMass, (m, i) => m * this.shell.regions[i * 3 + 1]);
    this._build();
  }

  _build() {
    const J = this.J, k = this.knobs, shell = this.shell;
    const settings = new J.SoftBodySharedSettings();
    const v = new J.SoftBodySharedSettingsVertex();
    for (let i = 0; i < shell.count; i++) {
      v.mPosition.x = shell.positions[i * 3];
      v.mPosition.y = shell.positions[i * 3 + 1];
      v.mPosition.z = shell.positions[i * 3 + 2];
      v.mInvMass = 1 / this.vertexMass[i];
      settings.mVertices.push_back(v);
    }
    J.destroy(v);
    const f = new J.SoftBodySharedSettingsFace(0, 0, 0, 0);
    for (let i = 0; i < shell.faces.length; i += 3) {
      f.set_mVertex(0, shell.faces[i]);
      f.set_mVertex(1, shell.faces[i + 1]);
      f.set_mVertex(2, shell.faces[i + 2]);
      settings.AddFace(f);
    }
    J.destroy(f);
    // One attribute per vertex, blended by region in log space; Jolt gives each constraint the mean of its ends.
    const list = new J.ArraySoftBodySharedSettingsVertexAttributes();
    const attrs = new J.SoftBodySharedSettingsVertexAttributes();
    this.softness = new Float32Array(shell.count);
    for (let i = 0; i < shell.count; i++) {
      const soft = 1 / (Math.pow(k.headStiffness, shell.regions[i * 3 + 1]) * Math.pow(k.crownStiffness, shell.regions[i * 3 + 2]));
      this.softness[i] = soft;
      attrs.mCompliance = k.compliance * soft;
      attrs.mShearCompliance = k.compliance * soft;
      attrs.mBendCompliance = k.bendCompliance * soft;
      list.push_back(attrs);
    }
    const bendType = k.bend === 'none' ? J.SoftBodySharedSettings_EBendType_None : k.bend === 'distance' ? J.SoftBodySharedSettings_EBendType_Distance : J.SoftBodySharedSettings_EBendType_Dihedral;
    settings.CreateConstraints(list.data(), list.size(), bendType);
    J.destroy(attrs);
    J.destroy(list);
    settings.Optimize();

    const pos = new J.RVec3(this.origin[0], this.origin[1], this.origin[2]);
    const rot = new J.Quat(0, 0, 0, 1);
    const cs = new J.SoftBodyCreationSettings(settings, pos, rot, LAYERS.MANTLE);
    cs.mPressure = k.pressurePa * this.restVolume;
    cs.mNumIterations = k.iterations;
    cs.mLinearDamping = k.damping;
    cs.mGravityFactor = k.gravityFactor;
    cs.mVertexRadius = k.vertexRadius;
    cs.mFriction = k.friction;
    cs.mRestitution = 0;
    cs.mUpdatePosition = false;
    cs.mMakeRotationIdentity = true;
    cs.mAllowSleeping = false;
    this.body = this.phys.bodies.CreateSoftBody(cs);
    J.destroy(cs);
    J.destroy(pos);
    J.destroy(rot);
    this.id = this.body.GetID();
    this.phys.bodies.AddBody(this.id, J.EActivation_Activate);

    this.mp = J.castObject(this.body.GetMotionProperties(), J.SoftBodyMotionProperties);
    const verts = this.mp.GetVertices();
    const base = J.getPointer(verts.at(0));
    this.stride = (J.getPointer(verts.at(1)) - base) >> 2;      // in floats
    this.posAt = (base >> 2) + (J.SoftBodyVertexTraits.prototype.mPositionOffset >> 2);
    this.velAt = (base >> 2) + (J.SoftBodyVertexTraits.prototype.mVelocityOffset >> 2);
    this.setDrive(this.drive);
    this.sync();
  }

  /* pin: the eight roots carry inverse mass 0 and are moved by velocity. force: every vertex keeps its mass and
     each arm's patch is pulled toward its target (the posture's, or its spring's) with a newton cap. free: nothing pulls; she drifts and
     rights herself. `driven` lists whichever vertices are live. */
  setDrive(mode) {
    this.drive = DRIVES.includes(mode) ? mode : 'pin';
    for (const i of this.roots) this.mp.GetVertex(i).mInvMass = this.drive === 'pin' ? 0 : 1 / this.vertexMass[i];
    if (this.drive === 'pin') {
      this.driven = Int32Array.from(this.roots);
      this.drivenArm = Int32Array.from(this.roots, (_, r) => r);
    } else if (this.drive === 'force') {
      // Each root belongs to its own arm first; on a coarse shell a root can sit in its neighbor's patch.
      const seen = new Map(this.roots.map((i, r) => [i, r]));
      this.patches.forEach((p, r) => { for (const i of p) if (!seen.has(i)) seen.set(i, r); });
      this.driven = Int32Array.from(seen.keys());
      this.drivenArm = Int32Array.from(seen.values());
    } else {
      this.driven = new Int32Array(0);
      this.drivenArm = new Int32Array(0);
    }
    // Weigh each arm's patch as the vertices it actually drives, so overlapping patches never overspend forceN.
    this.patchSize = this.roots.map(() => 0);
    this.patchMass = this.roots.map(() => 0);
    for (let d = 0; d < this.driven.length; d++) { this.patchSize[this.drivenArm[d]]++; this.patchMass[this.drivenArm[d]] += this.vertexMass[this.driven[d]]; }
    const fresh = new Float32Array(this.driven.length * 3);
    for (let d = 0; d < this.driven.length; d++) {
      for (let k = 0; k < 3; k++) fresh[d * 3 + k] = this.positions[this.driven[d] * 3 + k] + this.origin[k];
    }
    this.targets = fresh;   // world-space, one per driven vertex; the rigid posture rewrites them every tick
    // A spring arm with no target yet holds where its root is, never the world origin.
    const p = [0, 0, 0];
    for (let r = 0; r < this.roots.length; r++) { this.rootWorld(r, p); this.armTarget.set(p, r * 3); }
  }

  setPressurePa(pa) { this.knobs.pressurePa = pa; this.mp.SetPressure(pa * this.restVolume); }
  setIterations(n) { this.knobs.iterations = n; this.mp.SetNumIterations(n); }

  /* Copy the live vertex positions out of the heap (re-read each time: WASM growth swaps the buffer). */
  sync() {
    const H = this.J.HEAPF32, p = this.positions, s = this.stride, at = this.posAt;
    for (let i = 0, n = this.shell.count; i < n; i++) {
      const o = at + i * s;
      p[i * 3] = H[o]; p[i * 3 + 1] = H[o + 1]; p[i * 3 + 2] = H[o + 2];
    }
    return p;
  }

  /* Each fixed tick: momentum the shared solve owes her, her breathing muscles, the dome's lift, then every driven vertex toward its world target.
     Pinned roots keep sliding at whatever velocity they last had (Jolt integrates inverse-mass-0 vertices too), so the
     velocity is written every tick, after the rest so a pin always wins; the roots' share of the lift is lost. */
  tick(dt) {
    const H = this.J.HEAPF32, s = this.stride, k = this.knobs;
    this.sync();
    // The pin drive and the force readout divide by dt; a zero step would write NaN into Jolt's velocities.
    if (!(dt > 0)) return;
    if (this._owed) {
      if (this.drive !== 'pin') addRigidMomentum(H, this.posAt, this.velAt, s, this.shell.count, this.vertexMass, this.origin, this._oweP, this._oweL, this._oweScratch ??= newRigid());
      this._owed = false;
    }
    this._breathe(dt);
    if (k.righting) {
      const lift = k.righting * dt, dome = this.dome;
      for (let i = 0, n = this.shell.count; i < n; i++) H[this.velAt + i * s + 1] += lift * dome[i];
    }
    if (this._extraOn) {
      const X = this._extra;
      for (let i = 0, n = this.shell.count; i < n; i++) {
        const vo = this.velAt + i * s;
        H[vo] += X[i * 3] * dt; H[vo + 1] += X[i * 3 + 1] * dt; H[vo + 2] += X[i * 3 + 2] * dt;
      }
      X.fill(0);
      this._extraOn = false;
    }
    if (this._gripOn) {
      // Braced only if the stance frame runs this tick; neutralized against the positions just synced.
      const G = this._grip;
      if (this._stanceReady()) neutralizeAccel(G, this.positions, this.vertexMass, this.shell.count, 'both', this._nspin ??= [0, 0, 0]);
      for (let i = 0, n = this.shell.count; i < n; i++) {
        const vo = this.velAt + i * s;
        H[vo] += G[i * 3] * dt; H[vo + 1] += G[i * 3 + 1] * dt; H[vo + 2] += G[i * 3 + 2] * dt;
      }
      G.fill(0);
      this._gripOn = false;
    }
    if (k.rollDamp) this._dampRoll(Math.min(1, k.rollDamp * dt));
    const pin = this.drive === 'pin', F = this._armF ??= new Float64Array(this.roots.length * 3);
    F.fill(0);
    // A spring arm's whole patch moves by its root's error, so the patch translates and keeps its shape.
    const mode = this.armMode, delta = this._delta, P = this.positions;
    for (let r = 0; r < this.roots.length; r++) {
      const ri = this.roots[r] * 3;
      for (let a = 0; a < 3; a++) delta[r * 3 + a] = this.armTarget[r * 3 + a] - this.origin[a] - P[ri + a];
    }
    // Implicit in the spring and the damper, so any gain is stable at the fixed step: v' = (v + dt·K·dx) / (1 + dt·D + dt²·K).
    const K = k.forceK, D = k.forceDamp, den = 1 + dt * D + dt * dt * K, lat = k.lateralDamp > 0 ? 1 + dt * k.lateralDamp + dt * dt * K : 0;
    const wetDrive = !pin && !this.wetOff && this.wetIdle && k.wetRest > 0 && (k.addedMass > 0 || k.addedSpin > 0);
    const frame = !pin && this._stanceFrame(), sum = wetDrive || frame, mo = this._sMo, rc = this._sFr?.c;
    let jx = 0, jy = 0, jz = 0, lx = 0, ly = 0, lz = 0;
    for (let d = 0; d < this.driven.length; d++) {
      const i = this.driven[d], po = this.posAt + i * s, vo = this.velAt + i * s, arm = this.drivenArm[d], am = pin ? 2 : mode[arm];
      if (am === 0) continue;
      let dx, dy, dz, wx = 0, wy = 0, wz = 0;
      if (am === 1 || am === 3) {
        dx = delta[arm * 3]; dy = delta[arm * 3 + 1]; dz = delta[arm * 3 + 2];
        if (am === 1) { wx = dt * D * this.armVel[arm * 3]; wy = dt * D * this.armVel[arm * 3 + 1]; wz = dt * D * this.armVel[arm * 3 + 2]; }
      }
      else {
        dx = this.targets[d * 3] - this.origin[0] - H[po];
        dy = this.targets[d * 3 + 1] - this.origin[1] - H[po + 1];
        dz = this.targets[d * 3 + 2] - this.origin[2] - H[po + 2];
      }
      if (pin) {
        let vx = dx / dt, vy = dy / dt, vz = dz / dt;
        const sp = Math.hypot(vx, vy, vz);
        if (sp > k.pinSpeed) { const f = k.pinSpeed / sp; vx *= f; vy *= f; vz *= f; }
        H[vo] = vx; H[vo + 1] = vy; H[vo + 2] = vz;
      } else {
        const capV = (Math.min(k.forceN, this.armCap[arm]) / this.patchMass[arm]) * dt;
        // With a moving target: v' = (v + dt·K·dx + dt·D·vt) / den.
        let ux = (H[vo] + dt * K * dx + wx) / den - H[vo], uy = (H[vo + 1] + dt * K * dy + wy) / den - H[vo + 1], uz = (H[vo + 2] + dt * K * dz + wz) / den - H[vo + 2];
        // A stroke's target rides the vertex: v' = v + dt·K·dx / (1 + dt²·K), so it brakes none of the patch's motion.
        if (am === 3) { const Ks = k.strokeK, g = (dt * Ks) / (1 + dt * dt * Ks); ux = g * dx; uy = g * dy; uz = g * dz; }
        else if (frame) {
          // The stance's spring runs in the ring's moving frame, at this vertex's own rigid velocity.
          const v = mo.v, w = mo.w, rx = H[po] - rc[0], ry = H[po + 1] - rc[1], rz = H[po + 2] - rc[2];
          ux = movingSpring(H[vo], v[0] + w[1] * rz - w[2] * ry, dx, K, D, dt) - H[vo];
          uy = movingSpring(H[vo + 1], v[1] + w[2] * rx - w[0] * rz, dy, K, D, dt) - H[vo + 1];
          uz = movingSpring(H[vo + 2], v[2] + w[0] * ry - w[1] * rx, dz, K, D, dt) - H[vo + 2];
        }
        if (lat && am === 1) {
          // Across the arm's line the damper runs at lateralDamp: the same update with that denominator, minus its axial part.
          const ax = this.armAxis[arm * 3], ay = this.armAxis[arm * 3 + 1], az = this.armAxis[arm * 3 + 2];
          if (ax * ax + ay * ay + az * az > 0.5) {
            let lx = (H[vo] + dt * K * dx) / lat - H[vo], ly = (H[vo + 1] + dt * K * dy) / lat - H[vo + 1], lz = (H[vo + 2] + dt * K * dz) / lat - H[vo + 2];
            const ua = ux * ax + uy * ay + uz * az, la = lx * ax + ly * ay + lz * az;
            lx -= la * ax; ly -= la * ay; lz -= la * az;
            ux = ua * ax + lx; uy = ua * ay + ly; uz = ua * az + lz;
          }
        }
        const u = Math.hypot(ux, uy, uz);
        if (u > capV) { const f = capV / u; ux *= f; uy *= f; uz *= f; }
        H[vo] += ux; H[vo + 1] += uy; H[vo + 2] += uz;
        const m = this.vertexMass[i] / dt;
        F[arm * 3] += ux * m; F[arm * 3 + 1] += uy * m; F[arm * 3 + 2] += uz * m;
        if (sum) {
          const w = this.vertexMass[i], x = H[po], y = H[po + 1], z = H[po + 2];
          jx += w * ux; jy += w * uy; jz += w * uz;
          lx += w * (y * uz - z * uy); ly += w * (z * ux - x * uz); lz += w * (x * uy - y * ux);
        }
      }
    }
    for (let r = 0; r < this.armForce.length; r++) this.armForce[r] = Math.hypot(F[r * 3], F[r * 3 + 1], F[r * 3 + 2]);
    if (frame) this._stanceHold(jx, jy, jz, lx, ly, lz, dt, wetDrive);
    else if (wetDrive && (jx || jy || jz || lx || ly || lz)) this._wetDrive(jx, jy, jz, lx, ly, lz);
  }

  /* Forget everything the stance learned before (the last reliable up, any pending flags), so a scenario reset replays. */
  stanceReset() { this._sUp = null; this.armFrame.fill(0); }

  /* True when every arm is on 1 with armTarget still its stance point. */
  _stanceReady() {
    const st = this.stance, n = this.roots.length, T = this.armTarget, on = this.armFrame;
    let all = this.drive === 'force' && !!st?.P;
    for (let a = 0; a < n && all; a++) {
      const A = a * 3;
      all = this.armMode[a] === 1 && on[a] === 1 && T[A] === st.P[A] && T[A + 1] === st.P[A + 1] && T[A + 2] === st.P[A + 2];
    }
    return all;
  }

  /* When ready, each patch's error and damped velocity are taken in the frame fitted to her live roots; otherwise the stance points
     stay world pins. Consumes armFrame. */
  _stanceFrame() {
    const st = this.stance, n = this.roots.length, on = this.armFrame;
    const all = this._stanceReady();
    on.fill(0);
    if (!all) { this._sUp = null; return false; }
    const H = this.J.HEAPF32, s = this.stride, o = this.origin, P = this.positions;
    const Q = this._sQ ??= new Float64Array(n * 3), X = this._sX ??= new Float64Array(n * 3), V = this._sV ??= new Float64Array(n * 3);
    for (let a = 0; a < n; a++) {
      const i = this.roots[a], vo = this.velAt + i * s;
      for (let c = 0; c < 3; c++) { Q[a * 3 + c] = st.P[a * 3 + c] - o[c]; X[a * 3 + c] = P[i * 3 + c]; V[a * 3 + c] = H[vo + c]; }
    }
    const f0 = ringFrame(Q, n, this._sF0 ??= newFrame()), O = ringOffsets(Q, n, f0, this._sO ??= new Float64Array(n * 3));
    // A ring crushed flat keeps the last up it fitted, so the frame can't flip for a tick.
    const fr = ringFit(X, n, O, this._sFr ??= newFrame(), this._sUp);
    if (fr.ok) { this._sUp ??= [0, 0, 0]; this._sUp[0] = fr.u[0]; this._sUp[1] = fr.u[1]; this._sUp[2] = fr.u[2]; }
    ringMotion(X, V, n, this._sMo ??= { v: [0, 0, 0], w: [0, 0, 0] });
    const p = this._sP ??= [0, 0, 0], d = this._delta;
    let rad = 0;
    for (let a = 0; a < n; a++) {
      const A = a * 3;
      ringPoint(fr, O, a, p);
      d[A] = p[0] - X[A]; d[A + 1] = p[1] - X[A + 1]; d[A + 2] = p[2] - X[A + 2];
      rad += Math.hypot(O[A], O[A + 2]) / n;
    }
    this._sRad = rad;
    return true;
  }

  /* The shape springs' push (J, and L about the local origin) is taken back as a rigid field, so they only keep the ring's shape;
     then one rigid hold on the fitted frame moves her as a body. */
  _stanceHold(jx, jy, jz, lx, ly, lz, dt, wet) {
    const k = this.knobs, st = this.stance, r = this.rigidState(), o = this.origin, cx = r.c[0] - o[0], cy = r.c[1] - o[1], cz = r.c[2] - o[2];
    const J = this._sJ ??= [0, 0, 0], L = this._sL ??= [0, 0, 0], dv = this._sDv ??= [0, 0, 0], dw = this._sDw ??= [0, 0, 0];
    J[0] = jx; J[1] = jy; J[2] = jz;
    L[0] = lx - (cy * jz - cz * jy); L[1] = ly - (cz * jx - cx * jz); L[2] = lz - (cx * jy - cy * jx);
    undoImpulse(J, L, r.M, r.Ii, dv, dw);
    this.addRigidVelocity(dv, dw, r.c);
    const fr = this._sFr, f0 = this._sF0, s = this._sS ??= { c: [0, 0, 0], c0: [0, 0, 0], vr: [0, 0, 0], w: [0, 0, 0], off: [0, 0, 0], turn: { e: [0, 0, 0], cos: 1, tip: 1 }, M: 0, I: new Float64Array(9) };
    const v = s.vr, w = s.w;
    for (let i = 0; i < 3; i++) { s.c[i] = fr.c[i] + o[i]; s.c0[i] = f0.c[i] + o[i]; v[i] = r.v[i] + dv[i]; w[i] = r.w[i] + dw[i]; s.off[i] = r.c[i] - s.c[i]; }
    const ax = s.c[0] - r.c[0], ay = s.c[1] - r.c[1], az = s.c[2] - r.c[2];
    v[0] += w[1] * az - w[2] * ay; v[1] += w[2] * ax - w[0] * az; v[2] += w[0] * ay - w[1] * ax;
    turnError(fr, f0, s.turn);
    // _wetDrive's shares: resting, the hold moves her and the water she drags.
    const sv = wet ? k.wetRest * Math.max(0, k.addedMass) / (1 + Math.max(0, k.addedMass)) : 0;
    const sw = wet ? k.wetRest * Math.max(0, k.addedSpin) / (1 + Math.max(0, k.addedSpin)) : 0;
    s.M = r.M / Math.max(1e-3, 1 - sv);
    for (let i = 0; i < 9; i++) s.I[i] = r.I[i] / Math.max(1e-3, 1 - sw);
    const g = this._sG ??= { kT: 0, dT: 0, kY: 0, dY: 0, kL: 0, dL: 0, capN: 0, capNm: 0 };
    for (const key of GAINS) g[key] = Number.isFinite(st[key]) ? st[key] : 0;
    g.capN = Number.isFinite(st.holdN) ? st.holdN : 0; g.capNm = g.capN * this._sRad;
    const out = anchorStep(s, g, dt, this._sOut ??= { dv: [0, 0, 0], dw: [0, 0, 0] });
    this.addRigidVelocity(out.dv, out.dw, s.c);
  }

  /* The springs' rigid push this tick (impulse J and L about the local origin) answered as her body plus the water she drags:
     only the rigid part is taken back, so a patch still dents and shifts her skin as far as it did. */
  _wetDrive(jx, jy, jz, lx, ly, lz) {
    const k = this.knobs, r = this.rigidState(), o = this.origin, cx = r.c[0] - o[0], cy = r.c[1] - o[1], cz = r.c[2] - o[2];
    const sv = k.wetRest * Math.max(0, k.addedMass) / (1 + Math.max(0, k.addedMass)), sw = k.wetRest * Math.max(0, k.addedSpin) / (1 + Math.max(0, k.addedSpin));
    const ax = lx - (cy * jz - cz * jy), ay = ly - (cz * jx - cx * jz), az = lz - (cx * jy - cy * jx), I = r.Ii;
    const dv = this._wdv ??= [0, 0, 0], dw = this._wdw ??= [0, 0, 0];
    dv[0] = -sv * jx / r.M; dv[1] = -sv * jy / r.M; dv[2] = -sv * jz / r.M;
    for (let i = 0; i < 3; i++) dw[i] = -sw * (I[3 * i] * ax + I[3 * i + 1] * ay + I[3 * i + 2] * az);
    this.addRigidVelocity(dv, dw, r.c);
  }

  /* Her rigid state as the shared solve should push against it, with the water she drags; the state itself when she drags none. */
  wetRigid(r) {
    if (this.wetOff) return r;
    const m = 1 + Math.max(0, this.knobs.addedMass), s = 1 + Math.max(0, this.knobs.addedSpin);
    if (m === 1 && s === 1) return r;
    const w = this._wet ??= newRigid();
    w.M = r.M * m; w.c = r.c; w.v = r.v; w.w = r.w;
    for (let i = 0; i < 3; i++) w.L[i] = r.L[i] * s;
    for (let i = 0; i < 9; i++) { w.I[i] = r.I[i] * s; w.Ii[i] = r.Ii[i] / s; }
    return w;
  }

  _weighBreath() {
    this.breathW = breathWeights(this.shell, this.knobs);
    this.breathW.full = this.knobs.breathFull;
    this.breathW.start = this.knobs.breathStart;
  }

  /* Ventilation by her own muscles: the front of the mantle swells on the quick inhale and squeezes in on the slow
     exhale, as a pressure on that skin alone. Muscles are internal, so the net force and torque come out and breathing
     never walks or rocks her. Her gas pressure stays at its rest value. */
  _breathe(dt) {
    const k = this.knobs, pace = breathPace(k, this.pace), hold = this.breathHold;
    let depth = pace.depth;
    if (hold) {
      // Held: the muscles stay at one phase and depth (a full exhale, a jet's pulse) while the cycle waits.
      depth = Number.isFinite(hold.depth) ? Math.max(0, hold.depth) : 0;
      this.exhale = Number.isFinite(hold.exhale) ? Math.max(0, Math.min(1, hold.exhale)) : 0.5;
      this.outflow = Number.isFinite(hold.outflow) ? Math.max(0, Math.min(1, hold.outflow)) : 0;
      if (!(depth > 0)) return;
    } else {
      if (!(pace.depth > 0 && pace.rate > 0)) { this.exhale = 0; this.outflow = 0; return; }
      this.breathT = (this.breathT + (dt * pace.rate) / 60) % 1;
      this.exhale = exhaleAt(this.breathT, k.breathInhale);
      // Water leaves through the funnel only on the exhale, fastest halfway through it.
      this.outflow = this.breathT >= inhaleShare(k.breathInhale) ? 4 * this.exhale * (1 - this.exhale) : 0;
    }
    if (k.breathFull !== this.breathW.full || k.breathStart !== this.breathW.start) this._weighBreath();
    const push = k.breathPa * depth * (0.5 - this.exhale);
    const H = this.J.HEAPF32, s = this.stride, n = this.shell.count, W = this.breathW, m = this.vertexMass, A = this._acc;
    vertexAreas(this.positions, this.shell.faces, this._areas);
    const P = this.positions;
    let fx = 0, fy = 0, fz = 0, M = 0, cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const g = (push * W[i]) / m[i];
      A[i * 3] = g * this._areas[i * 3]; A[i * 3 + 1] = g * this._areas[i * 3 + 1]; A[i * 3 + 2] = g * this._areas[i * 3 + 2];
      fx += m[i] * A[i * 3]; fy += m[i] * A[i * 3 + 1]; fz += m[i] * A[i * 3 + 2]; M += m[i];
      cx += m[i] * P[i * 3]; cy += m[i] * P[i * 3 + 1]; cz += m[i] * P[i * 3 + 2];
    }
    fx /= M; fy /= M; fz /= M; cx /= M; cy /= M; cz /= M;
    let tx = 0, ty = 0, tz = 0;
    for (let i = 0; i < n; i++) {
      const rx = P[i * 3] - cx, ry = P[i * 3 + 1] - cy, rz = P[i * 3 + 2] - cz;
      const ax = A[i * 3] - fx, ay = A[i * 3 + 1] - fy, az = A[i * 3 + 2] - fz;
      tx += m[i] * (ry * az - rz * ay); ty += m[i] * (rz * ax - rx * az); tz += m[i] * (rx * ay - ry * ax);
    }
    const w = spinFor(P, m, n, cx, cy, cz, tx, ty, tz, this._spin ??= [0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const vo = this.velAt + i * s, rx = P[i * 3] - cx, ry = P[i * 3 + 1] - cy, rz = P[i * 3 + 2] - cz;
      H[vo] += (A[i * 3] - fx - (w[1] * rz - w[2] * ry)) * dt;
      H[vo + 1] += (A[i * 3 + 1] - fy - (w[2] * rx - w[0] * rz)) * dt;
      H[vo + 2] += (A[i * 3 + 2] - fz - (w[0] * ry - w[1] * rx)) * dt;
    }
  }

  /* Per-vertex accelerations (m/s², count × 3), consumed by the next mantle.tick() whatever order callers tick in.
     neutral 'both' takes out their net force and torque, 'force' the force alone, false applies them raw. */
  addAccel(acc, { neutral = 'both' } = {}) {
    const n = this.shell.count, A = this._scratch;
    if (!acc || acc.length < n * 3) return false;
    for (let i = 0; i < n * 3; i++) { const v = acc[i]; A[i] = Number.isFinite(v) ? v : 0; }
    neutralizeAccel(A, this.positions, this.vertexMass, n, neutral, this._nspin ??= [0, 0, 0]);
    const X = this._extra;
    for (let i = 0; i < n * 3; i++) X[i] += A[i];
    this._extraOn = true;
    return true;
  }

  /* A grip's pull (m/s² per vertex), applied raw next tick, or with its net force and turn taken out if the stance frame holds her then. */
  addGripAccel(acc) {
    const n = this.shell.count, G = this._grip;
    if (!acc || acc.length < n * 3) return false;
    for (let i = 0; i < n * 3; i++) { const v = acc[i]; G[i] += Number.isFinite(v) ? v : 0; }
    this._gripOn = true;
    return true;
  }

  /* Arm r's root wrench (N, and N·m about its root) through addAccel raw, so the next tick takes it: on the patch that
     arm drives (the force drive only), or with `body` on all of her. A pinned drive ignores it. */
  addWrench(r, F, T, body = false) {
    if (this.drive === 'pin' || (!body && this.drive !== 'force') || !(r >= 0 && r < this.roots.length)) return false;
    if (this._wFor !== this.driven) {
      this._wFor = this.driven;
      this._wVerts = this.roots.map((_, a) => Int32Array.from(this.driven.filter((_, d) => this.drivenArm[d] === a)));
    }
    const V = body ? (this._wAll ??= Int32Array.from({ length: this.shell.count }, (_, i) => i)) : this._wVerts[r], acc = this._wAcc ??= new Float32Array(this.shell.count * 3), ri = this.roots[r] * 3, P = this.positions, root = this._wRoot ??= [0, 0, 0];
    root[0] = P[ri]; root[1] = P[ri + 1]; root[2] = P[ri + 2];
    if (!spreadWrench(F, T, root, P, this.vertexMass, V, acc)) return false;
    this.addAccel(acc, { neutral: false });
    if (body) acc.fill(0);
    else for (let k = 0; k < V.length; k++) acc.fill(0, V[k] * 3, V[k] * 3 + 3);
    return true;
  }

  /* Her rigid state from the heap (rod-coupler-core.js): mass, center, velocity, angular momentum, inertia, spin. */
  rigidState(out) {
    return rigidState(this.J.HEAPF32, this.posAt, this.velAt, this.stride, this.shell.count, this.vertexMass, this.origin, out ?? (this._rigid ??= newRigid()));
  }

  /* Every vertex gains dv + dw × (x − c) before Jolt steps, so this tick's step carries it. False under the pin drive,
     whose roots ignore it, or for anything not finite. */
  addRigidVelocity(dv, dw, c) {
    if (this.drive === 'pin' || !Number.isFinite(dv[0] + dv[1] + dv[2] + dw[0] + dw[1] + dw[2] + c[0] + c[1] + c[2])) return false;
    addRigidVelocity(this.J.HEAPF32, this.posAt, this.velAt, this.stride, this.shell.count, this.origin, c, dv, dw);
    return true;
  }

  /* The patches her force drive holds toward the world this tick (an arm on 1 or 2), for the arms' shared solve: each
     patch's center and mass, and the spring's gains per unit mass. Empty under any other drive. */
  springAnchors() {
    const R = this.roots.length, out = this._anchors ??= { n: 0, x: new Float64Array(3 * R), m: new Float64Array(R), K: 0, D: 0 };
    out.n = 0; out.K = this.knobs.forceK; out.D = this.knobs.forceDamp;
    if (this.drive !== 'force') return out;
    if (this._aFor !== this.driven) {
      this._aFor = this.driven;
      this._aVerts = this.roots.map((_, a) => Int32Array.from(this.driven.filter((_, d) => this.drivenArm[d] === a)));
    }
    const P = this.positions, o = this.origin, V = this.vertexMass;
    for (let r = 0; r < R; r++) {
      // A patch whose cap is spent pushes nothing, so it can't brace her against the arms either.
      if (this.armMode[r] === 0 || this.armMode[r] === 3 || !(this.armCap[r] > 0)) continue;
      let m = 0, x = 0, y = 0, z = 0;
      for (const i of this._aVerts[r]) { const w = V[i]; m += w; x += w * P[3 * i]; y += w * P[3 * i + 1]; z += w * P[3 * i + 2]; }
      if (!(m > 0)) continue;
      const h = out.n++;
      out.x[3 * h] = x / m + o[0]; out.x[3 * h + 1] = y / m + o[1]; out.x[3 * h + 2] = z / m + o[2]; out.m[h] = m;
    }
    return out;
  }

  /* Momentum and angular momentum about her center still owed her, taken as a rigid field at the start of the next tick. */
  owe(dP, dL) {
    if (!Number.isFinite(dP[0] + dP[1] + dP[2] + dL[0] + dL[1] + dL[2])) return false;
    const P = this._oweP, L = this._oweL, keep = this._owed ? 1 : 0;
    for (let i = 0; i < 3; i++) { P[i] = keep * P[i] + dP[i]; L[i] = keep * L[i] + dL[i]; }
    this._owed = true;
    return true;
  }

  /* Her net weight in water, N: the soft body's, or with `whole` the animal's, since her arms weigh what her body does. */
  weightInWater(whole = false) { return (whole ? 2 : 1) * this.knobs.mass * 9.81 * this.knobs.gravityFactor; }

  /* The unit axis from her head toward the far end of her mantle, from the two regions' mass-weighted centroids. */
  mantleAxis(out = [0, 0, 0]) {
    const P = this.positions, wm = this._wMantle, wh = this._wHead;
    let mx = 0, my = 0, mz = 0, Mm = 0, hx = 0, hy = 0, hz = 0, Mh = 0;
    for (let i = 0, n = this.shell.count; i < n; i++) {
      const a = wm[i], b = wh[i], x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      mx += a * x; my += a * y; mz += a * z; Mm += a;
      hx += b * x; hy += b * y; hz += b * z; Mh += b;
    }
    if (!(Mm > 0 && Mh > 0)) { out[0] = 0; out[1] = 1; out[2] = 0; return out; }
    const dx = mx / Mm - hx / Mh, dy = my / Mm - hy / Mh, dz = mz / Mm - hz / Mh, l = Math.hypot(dx, dy, dz);
    if (l > 1e-9) { out[0] = dx / l; out[1] = dy / l; out[2] = dz / l; } else { out[0] = 0; out[1] = 1; out[2] = 0; }
    return out;
  }

  /* The crown ring's span: the mean, least, and greatest distance between opposite roots, live or (rest) at rest. */
  ringSpan(rest = false, out = { mean: 0, min: 0, max: 0 }) {
    const R = this.roots, P = rest ? this.shell.positions : this.positions, half = R.length >> 1;
    let sum = 0, lo = Infinity, hi = 0;
    for (let r = 0; r < half; r++) {
      const a = R[r] * 3, b = R[r + half] * 3, d = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
      sum += d; lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    out.mean = sum / Math.max(1, half); out.min = lo; out.max = hi;
    return out;
  }

  /* Take away a share of her rigid spin about level axes, leaving her yaw rate, drift, and every deformation alone.
     Spin comes from the full inertia tensor, so a tilted or squashed body's yaw never reads as roll. */
  _dampRoll(share) {
    const H = this.J.HEAPF32, s = this.stride, m = this.vertexMass, n = this.shell.count;
    let M = 0, cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < n; i++) {
      const po = this.posAt + i * s, vo = this.velAt + i * s, w = m[i];
      M += w; cx += w * H[po]; cy += w * H[po + 1]; cz += w * H[po + 2]; vx += w * H[vo]; vy += w * H[vo + 1]; vz += w * H[vo + 2];
    }
    cx /= M; cy /= M; cz /= M; vx /= M; vy /= M; vz /= M;
    let lx = 0, ly = 0, lz = 0, xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
    for (let i = 0; i < n; i++) {
      const po = this.posAt + i * s, vo = this.velAt + i * s, w = m[i];
      const rx = H[po] - cx, ry = H[po + 1] - cy, rz = H[po + 2] - cz;
      const ux = H[vo] - vx, uy = H[vo + 1] - vy, uz = H[vo + 2] - vz;
      lx += w * (ry * uz - rz * uy); ly += w * (rz * ux - rx * uz); lz += w * (rx * uy - ry * ux);
      xx += w * rx * rx; yy += w * ry * ry; zz += w * rz * rz; xy += w * rx * ry; xz += w * rx * rz; yz += w * ry * rz;
    }
    // I = (tr(S) − S) for the second-moment matrix S; solve I·ω = L by its adjugate.
    const a = yy + zz, b = -xy, c = -xz, d = xx + zz, e = -yz, f = xx + yy;
    const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d;
    const det = a * A + b * B + c * C;
    if (!(Math.abs(det) > 1e-30)) return;
    const wx = ((A * lx + B * ly + C * lz) / det) * share;
    const wz = ((C * lx + (b * c - a * e) * ly + (a * d - b * b) * lz) / det) * share;
    for (let i = 0; i < n; i++) {
      const po = this.posAt + i * s, vo = this.velAt + i * s;
      const rx = H[po] - cx, ry = H[po + 1] - cy, rz = H[po + 2] - cz;
      // Subtract (ω × r) with ω = (wx, 0, wz).
      H[vo] -= -wz * ry; H[vo + 1] -= wz * rx - wx * rz; H[vo + 2] -= wx * ry;
    }
  }

  /* Turn her by `angle` radians about a world axis through her mass center (the rigid state's), at rest, so righting can be watched. */
  tip(angle, axis = [0, 0, 1]) {
    this.sync();
    const H = this.J.HEAPF32, s = this.stride;
    const l = Math.hypot(axis[0], axis[1], axis[2]);
    if (!(l > 0) || !Number.isFinite(angle)) return;
    this._owed = false;
    // Counts her explicit moves, so a reader of her pose can tell a jump from motion.
    this.moved = (this.moved ?? 0) + 1;
    const ax = axis[0] / l, ay = axis[1] / l, az = axis[2] / l;
    const c = Math.cos(angle), sn = Math.sin(angle), t = 1 - c;
    const P = this.positions, w = this.vertexMass, m = [0, 0, 0];
    let M = 0;
    for (let i = 0, n = this.shell.count; i < n; i++) { M += w[i]; m[0] += w[i] * P[i * 3]; m[1] += w[i] * P[i * 3 + 1]; m[2] += w[i] * P[i * 3 + 2]; }
    m[0] /= M; m[1] /= M; m[2] /= M;
    for (let i = 0, n = this.shell.count; i < n; i++) {
      const po = this.posAt + i * s, vo = this.velAt + i * s;
      const x = H[po] - m[0], y = H[po + 1] - m[1], z = H[po + 2] - m[2];
      const dot = ax * x + ay * y + az * z;
      // Rodrigues: v cos θ + (a × v) sin θ + a (a · v)(1 − cos θ).
      H[po] = m[0] + x * c + (ay * z - az * y) * sn + ax * dot * t;
      H[po + 1] = m[1] + y * c + (az * x - ax * z) * sn + ay * dot * t;
      H[po + 2] = m[2] + z * c + (ax * y - ay * x) * sn + az * dot * t;
      H[vo] = 0; H[vo + 1] = 0; H[vo + 2] = 0;
    }
    this.sync();
  }

  /* The force (N) each arm base pulled its patch with last tick, as x, y, z per arm; null before the first tick. */
  get armForces() { return this._armF ?? null; }

  /* Into out, the force (N) armMode 3 puts on arm r's patch this tick at step dt, by the patch update tick() applies. */
  strokeForce(r, dt, out) {
    const k = this.knobs, i = this.roots[r] * 3, P = this.positions, o = this.origin, T = this.armTarget;
    const dx = T[r * 3] - o[0] - P[i], dy = T[r * 3 + 1] - o[1] - P[i + 1], dz = T[r * 3 + 2] - o[2] - P[i + 2], l = Math.hypot(dx, dy, dz);
    const g = (dt * k.strokeK) / (1 + dt * dt * k.strokeK), f = l > 0 ? Math.min((this.patchMass[r] * g * l) / dt, Math.min(k.forceN, this.armCap[r])) / l : 0;
    out[0] = dx * f; out[1] = dy * f; out[2] = dz * f;
    return out;
  }

  /* World position of a root vertex right now (the arms hang off these). */
  rootWorld(r, out) {
    const i = this.roots[r] * 3;
    out[0] = this.positions[i] + this.origin[0];
    out[1] = this.positions[i + 1] + this.origin[1];
    out[2] = this.positions[i + 2] + this.origin[2];
    return out;
  }

  /* The crown ring's world center and its unit normal pointing out of her underside, from the live roots. */
  ring() {
    const R = this.roots, P = this.positions, m = R.length, o = this.origin, out = this._ring;
    let cx = 0, cy = 0, cz = 0;
    for (const i of R) { cx += P[i * 3]; cy += P[i * 3 + 1]; cz += P[i * 3 + 2]; }
    cx /= m; cy /= m; cz /= m;
    // Roots turn from +x toward +z, clockwise seen from above, so the summed cross products point down.
    let dx = 0, dy = 0, dz = 0;
    for (let k = 0; k < m; k++) {
      const a = R[k] * 3, b = R[(k + 1) % m] * 3;
      const ax = P[a] - cx, ay = P[a + 1] - cy, az = P[a + 2] - cz;
      const bx = P[b] - cx, by = P[b + 1] - cy, bz = P[b + 2] - cz;
      dx += ay * bz - az * by; dy += az * bx - ax * bz; dz += ax * by - ay * bx;
    }
    const l = Math.hypot(dx, dy, dz);
    if (l > 1e-12) { out.down[0] = dx / l; out.down[1] = dy / l; out.down[2] = dz / l; }
    out.c[0] = cx + o[0]; out.c[1] = cy + o[1]; out.c[2] = cz + o[2];
    return out;
  }

  /* Her body's up in world space: the crown ring's normal, flipped. */
  up(out = [0, 0, 0]) {
    const d = this.ring().down;
    out[0] = -d[0]; out[1] = -d[1]; out[2] = -d[2];
    return out;
  }

  /* Root r's frame for the arm hung on it: p its world position, n the unit direction the arm leaves along (outward
     from the crown ring, tipped down by rootDroop), t the unit tangent around the ring with r increasing.
     r = 0 is front-right and r grows around her right side, so 3 is back-right and 7 front-left. */
  rootFrame(r, out = {}) {
    const p = out.p ?? (out.p = [0, 0, 0]), n = out.n ?? (out.n = [0, 0, 0]), t = out.t ?? (out.t = [0, 0, 0]);
    this.rootWorld(r, p);
    const { c, down } = this.ring();
    const dx = down[0], dy = down[1], dz = down[2];
    let rx = p[0] - c[0], ry = p[1] - c[1], rz = p[2] - c[2];
    const along = rx * dx + ry * dy + rz * dz;
    rx -= along * dx; ry -= along * dy; rz -= along * dz;
    const l = Math.hypot(rx, ry, rz);
    if (l > 1e-9) { rx /= l; ry /= l; rz /= l; }
    else {
      // A ring crushed to a point has no outward; fall back to the root's rest bearing.
      const az = (2 * Math.PI * (r + 0.5)) / this.roots.length;
      rx = Math.cos(az); ry = 0; rz = Math.sin(az);
    }
    const cd = Math.cos(this.knobs.rootDroop), sd = Math.sin(this.knobs.rootDroop);
    n[0] = rx * cd + dx * sd; n[1] = ry * cd + dy * sd; n[2] = rz * cd + dz * sd;
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= nl; n[1] /= nl; n[2] /= nl;
    t[0] = dy * rz - dz * ry; t[1] = dz * rx - dx * rz; t[2] = dx * ry - dy * rx;
    const tl = Math.hypot(t[0], t[1], t[2]) || 1;
    t[0] /= tl; t[1] /= tl; t[2] /= tl;
    return out;
  }

  /* Her head's axes in world space, from the crown ring: f toward her front pair, u her up, s her right side. */
  bodyFrame(out = {}) {
    const f = out.f ?? (out.f = [1, 0, 0]), u = out.u ?? (out.u = [0, 1, 0]), sd = out.s ?? (out.s = [0, 0, 1]);
    const { c, down } = this.ring(), P = this.positions, o = this.origin, a = this.roots[0] * 3, b = this.roots[this.roots.length - 1] * 3;
    u[0] = -down[0]; u[1] = -down[1]; u[2] = -down[2];
    let fx = (P[a] + P[b]) / 2 + o[0] - c[0], fy = (P[a + 1] + P[b + 1]) / 2 + o[1] - c[1], fz = (P[a + 2] + P[b + 2]) / 2 + o[2] - c[2];
    const along = fx * u[0] + fy * u[1] + fz * u[2];
    fx -= along * u[0]; fy -= along * u[1]; fz -= along * u[2];
    const l = Math.hypot(fx, fy, fz);
    if (l > 1e-9) { f[0] = fx / l; f[1] = fy / l; f[2] = fz / l; }
    sd[0] = f[1] * u[2] - f[2] * u[1]; sd[1] = f[2] * u[0] - f[0] * u[2]; sd[2] = f[0] * u[1] - f[1] * u[0];
    return out;
  }

  centroid(out = [0, 0, 0]) {
    let x = 0, y = 0, z = 0;
    const p = this.positions, n = this.shell.count;
    for (let i = 0; i < n; i++) { x += p[i * 3]; y += p[i * 3 + 1]; z += p[i * 3 + 2]; }
    out[0] = x / n + this.origin[0]; out[1] = y / n + this.origin[1]; out[2] = z / n + this.origin[2];
    return out;
  }

  health() {
    let nan = 0;
    for (let i = 0; i < this.positions.length; i++) if (!Number.isFinite(this.positions[i])) nan++;
    const strain = edgeStrain(this.positions, this.rest, this.edges);
    const volume = signedVolume6(this.positions, this.shell.faces) / 6 / this.restVolume;
    const tilt = Math.acos(Math.max(-1, Math.min(1, -this.ring().down[1])));
    return { nan, strainMax: strain.max, strainMean: strain.mean, volume, tilt };
  }

  destroy() {
    this.phys.bodies.RemoveBody(this.id);
    this.phys.bodies.DestroyBody(this.id);
    this.body = null;
    this.mp = null;
  }
}

/* Each vertex's mass in kg, by region density, summing to the body's mass. */
function regionMasses(shell, k) {
  const out = new Float32Array(shell.count);
  let total = 0;
  for (let i = 0; i < shell.count; i++) {
    out[i] = shell.regions[i * 3] + k.headDensity * shell.regions[i * 3 + 1] + k.crownDensity * shell.regions[i * 3 + 2];
    total += out[i];
  }
  for (let i = 0; i < shell.count; i++) out[i] *= k.mass / total;
  return out;
}
