import { OxygenDebt, PulseClock, waterDrag, entrained, frontalArea, dampBack, pulseImpulse, pulseRate, strokeDepth, smoothstep, clamp } from './loco-jet-core.js';
import { mantlePaid } from './contact-core.js';
import { breathWeights, vertexAreas } from '../body/mantle-core.js';

/* Her mantle's pulse for the jets and swims (loco-jet.js) and the crawl's assist (locomotion.js): the squeeze clock and plan, the
   posture drag, the held breath, the siphon, and the oxygen debt. One user at a time, since a jet holds the crawl off. */
export class PulseEngine {
  constructor(mantle, k, { parts = null } = {}) {
    this.mantle = mantle;
    this.k = k;
    this.parts = parts;
    this.debt = new OxygenDebt(k);
    this.clock = new PulseClock(k);
    this.kind = 'jet';         // 'jet' caps a squeeze at vJetMax; 'swim' and 'assist' don't
    this.t = 0;                // the caller's clock, for the coast reading
    this.hold = null;
    this.siphonDir = null;     // world direction the funnel blows, null at rest
    this._posture = { cd: 0, area: 0, meff: 1, dir: [0, 0, 0] };
    this._pv = 0; this._pa = 0;
    this._dragAt = (s) => waterDrag(s, this._posture.cd, this._posture.area, this._posture.meff, this.k);
    this._extra = 0; this._vEnd = null; this._tEnd = 0; this.brakeAt = Infinity; this._braked = 0;
    // A swim's crew (loco-reach.js): its smoothed push, its push over the coast, and the squeezes' share of the work.
    this.armPlan = 0; this._armDv = 0; this._sqE = 0; this._armE = 0; this.paid = 1;
    this._dragPlan = (s) => this._dragAt(s) + this._extra - this.armPlan + (this.lift ? this.lift.gAlong : 0);
    this._plan = (ck) => this._planSqueeze(ck);
    this._planW = (ck) => this._planStroke(ck);
    this._breathWas = null; this._depthGain = 1;
    // An assist's shortfall (m/s) and the speed its squeezes' peak stays under, set by the crawl each tick.
    this.need = 0; this.capV = Infinity; this._ease = 0;
    // Jet._liftIn's, set each tick of a lifting swim; null otherwise.
    this.lift = null; this.liftA = 0; this.webA = 0; this._push = [0, 0, 0]; this._gShare = 0; this.gA = 0; this._dir = null; this._gate = 0;
  }

  /* A fresh breath hold, taken only if the mantle's is free; true while this engine has it. */
  holdBreath() {
    const m = this.mantle;
    this.hold = { exhale: 0.5, depth: 0, outflow: 1 };
    if (!m.breathHold) m.breathHold = this.hold;
    return m.breathHold === this.hold;
  }

  /* A pulsing run starts: the clock, the coast reading, and the crew's push from nothing; with the hold, a squeeze presses the whole
     mantle, not the resting breath's front half, until endBreath. */
  begin(kind) {
    const m = this.mantle, k = this.k;
    this.kind = kind;
    this.clock.reset(kind === 'jet');
    this._extra = 0; this._vEnd = null; this._braked = 0;
    this.armPlan = 0; this._armDv = 0; this._sqE = 0; this._armE = 0; this.paid = 1;
    if (this.hold && m.breathHold === this.hold) this._squeezeSkin();
  }

  _squeezeSkin() {
    const m = this.mantle, k = this.k;
    this._breathWas = [m.knobs.breathStart, m.knobs.breathFull];
    this._depthGain = this._skinRatio(m.knobs.breathStart, m.knobs.breathFull, k.pulseStart, k.pulseFull);
    m.knobs.breathStart = k.pulseStart; m.knobs.breathFull = k.pulseFull;
  }

  /* The resting breath's skin over the squeeze's, weighted by area: LEVEL_BREATH calibrates a depth on the resting
     breath's skin, and pressing a wider stretch at the same depth swings her volume that much more. */
  _skinRatio(s0, f0, s1, f1) {
    const m = this.mantle, key = `${s0},${f0},${s1},${f1}`;
    if (this._skinKey === key) return this._skin;
    const A = vertexAreas(m.shell.positions, m.shell.faces, new Float32Array(m.shell.count * 3)), W0 = breathWeights(m.shell, { ...m.knobs, breathStart: s0, breathFull: f0 }), W1 = breathWeights(m.shell, { ...m.knobs, breathStart: s1, breathFull: f1 });
    let a0 = 0, a1 = 0;
    for (let i = 0; i < m.shell.count; i++) { const a = Math.hypot(A[i * 3], A[i * 3 + 1], A[i * 3 + 2]); a0 += W0[i] * a; a1 += W1[i] * a; }
    this._skinKey = key; this._skin = a1 > 0 ? Math.min(1, a0 / a1) : 1;
    return this._skin;
  }

  /* Her drag coefficient, outline across her travel v (or the thrust u, barely moving), and mass with the water she carries. */
  readPosture(u, v, speed, axis) {
    const k = this.k, m = this.mantle, p = this._posture, d = p.dir, s = speed;
    if (s > 0.02) { d[0] = v[0] / s; d[1] = v[1] / s; d[2] = v[2] / s; } else { d[0] = u[0]; d[1] = u[1]; d[2] = u[2]; }
    p.cd = this.kind === 'jet' ? k.cdJet : k.cdSwim;
    p.area = frontalArea(m.positions, m.shell.faces, d);
    p.meff = m.knobs.mass * (1 + entrained(axis, d, k.entrainAlong, Math.max(k.entrainAlong, m.knobs.addedMass)));
  }

  /* This tick's squeeze as m/s² along unit dir toward vWant at velocity v and user time t, times the alignment gate; a jet never
     squeezes past vJetMax, an assist never past capV. With a crew ({ armA }), their pushes split the work for the breath and the coast reading. */
  squeeze(dt, t, v, vWant, dir, gate, crew = null) {
    const k = this.k, along = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    this.t = t;
    this._pv = vWant; this._pa = along; this._dir = dir; this._gate = gate;
    if (this.clock.squeezing) { this._vEnd = along; this._tEnd = t; this._braked = 0; this._armDv = 0; }
    // Her weight's share of the squeeze doesn't wait for her to turn.
    const base = Math.min(k.pulseAccelMax, this.clock.tick(dt, this._plan, this._planW) / dt), gs = this._gShare;
    const a = base * (gate + (1 - gate) * gs);
    this.gA = base * gs;
    const cap = this.kind === 'jet' ? k.vJetMax : this.kind === 'assist' ? this.capV : Infinity;
    const out = Number.isFinite(cap) ? Math.min(a, Math.max(0, (cap - along) / dt + this._dragAt(Math.max(0, along)))) : a;
    // Ungated, like the weight share above.
    this.liftA = Math.min(k.pulseAccelMax, this.clock.outY / dt); this.webA = Math.min(k.pulseAccelMax, this.clock.outW / dt);
    if (crew) {
      // Over about a second, a few pulses: the squeezes' push against the crew's, for the breath and the coast reading.
      const f = 1 - Math.exp(-dt);
      this._armDv += crew.armA * dt;
      this._sqE += (out - this._sqE) * f; this._armE += (crew.armA - this._armE) * f;
      this.paid = mantlePaid(this._sqE, this._armE);
    }
    return out;
  }

  // As a squeeze begins: its rate, its Δv from her current speed, and how deep it looks from the water it ejects.
  _planSqueeze(ck) {
    const k = this.k, vol = this.mantle.restVolume, meff = this._posture.meff, coast = this.t - this._tEnd;
    // Drag the law doesn't hold (her arms, a brush with the rock) shows as a faster coast than it predicts; the speed her
    // flare took (_braked) is not that.
    if (this._vEnd !== null && coast > 0.1) {
      let seen = (this._vEnd - this._pa - this._braked) / coast - this._dragAt(Math.max(0, (this._vEnd + this._pa) / 2));
      // The speed the crew's strokes gave her over the coast hid that much drag, and her weight along the course isn't drag.
      if (this._armDv) seen += this._armDv / coast;
      if (this.lift) seen -= this.lift.gAlong;
      this._extra += (clamp(seen, 0, k.pulseExtraMax) - this._extra) * 0.5;
    }
    const L = this.lift, M = this.mantle.knobs.mass, web = L ? clamp(L.web, 0, 1) : 0, g = L && L.g > 0 ? L.g : 0;
    ck.hz = pulseRate(g ? Math.hypot(Math.max(0, meff * this._dragPlan(this._pv)), M * g * (1 - web)) : meff * this._dragPlan(this._pv), vol, k);
    let dv = pulseImpulse(this._pa, this._pv, this._dragPlan, 1 / ck.hz, k.pulseShare, this.kind === 'jet' ? k.vJetMax : this.kind === 'assist' ? this.capV : Infinity);
    if (this.kind === 'assist' && !(this.need > 0)) dv = 0;
    const dvY = g ? pulseImpulse(L.vy, L.vyT, () => g, 1 / ck.hz, k.pulseShare) : 0;
    ck.dvY = dvY * (1 - web);
    this._gShare = L && dv > 0 ? clamp((L.gAlong / ck.hz) / dv, 0, 1) : 0;
    if (L) { copy(L.n, ck.nY); copy(this._dir, ck.dG); }
    ck.depth = strokeDepth(g ? Math.hypot(meff * dv, M * ck.dvY) : meff * dv, 1 / ck.hz, vol, k);
    return dv;
  }

  // As an arm stroke begins: the web's share of a cycle's lift, from her sink then.
  _planStroke(ck) {
    const L = this.lift, g = L && L.g > 0 ? L.g : 0;
    if (L) copy(L.n, ck.nW);
    return g ? pulseImpulse(L.vy, L.vyT, () => g, 1 / ck.hz, this.k.pulseShare) * clamp(L.web, 0, 1) : 0;
  }

  /* Unit, along course d, tipped by the squeeze's weight shares on the course and normal it was planned on. */
  pushDir(d) {
    const ck = this.clock, o = this._push, Y = ck.nY, G = ck.dG, y = ck.dvY, g = ck.dv * this._gShare, f = ck.dv - g;
    const x = f * d[0] + g * G[0] + y * Y[0], yy = f * d[1] + g * G[1] + y * Y[1], z = f * d[2] + g * G[2] + y * Y[2], l = Math.hypot(x, yy, z);
    if (!(l > 1e-9)) { o[0] = d[0]; o[1] = d[1]; o[2] = d[2]; return o; }
    o[0] = x / l; o[1] = yy / l; o[2] = z / l;
    return o;
  }

  /* Δv along the course the squeeze in flight has still to give her travel. */
  travelLeft() { const ck = this.clock; return ck.dv * (1 - this._gShare) * ck._win(ck.phase, 1) * this._gate; }

  /* The peak her squeezes aim for at wanted speed vw: past it she has outrun what she wants (tighter room, the approach). */
  squeezeTop(vw) {
    const k = this.k, c = clamp(k.pulseShare, 0.05, 0.95);
    return vw + ((1 - c) * Math.max(0, this._dragPlan(vw))) / (2 * this.clock.hz);
  }

  /* Into T: the posture drag on her rigid travel (velocity v, speed s), less the mantle's linear damping, which Jolt takes from every
     particle. Once her speed along the course (sa) passes brakeAt she flares to brake, and the damping (the parachute's stand-in, as in the glide) stays on. */
  waterDrag(T, dt, v, s, sa = s) {
    const n = this.mantle.shell.count, top = this.brakeAt;
    if (!(s > 1e-5)) return;
    const brake = Number.isFinite(top) ? smoothstep(top, top * 1.25, sa) : 0;
    this._braked += brake * dampBack(this.mantle.knobs.damping, dt) * sa * dt;
    // The drag takes at most her speed in one step, so a light body under a big outline never reverses.
    const f = dampBack(this.mantle.knobs.damping, dt) * (1 - brake) - Math.min(this._dragAt(s), s / dt) / s, x = v[0] * f, y = v[1] * f, z = v[2] * f;
    for (let i = 0; i < n; i++) { T[i * 3] += x; T[i * 3 + 1] += y; T[i * 3 + 2] += z; }
  }

  /* The visible stroke: pulsing, the squeeze that pushes her, as deep as the water it ejects, the funnel flaring with the outflow;
     otherwise the breathing muscles at jetHz with water leaving the whole time. */
  show(pulsing, gate, t, kind) {
    const k = this.k, h = this.hold;
    if (!h || this.mantle.breathHold !== h) return;
    if (pulsing) {
      h.exhale = this.clock.exhale; h.depth = this.clock.depth * this._depthGain * k.pulseShow * gate; h.outflow = this.clock.outflow;
    } else {
      h.exhale = 0.5 + 0.5 * Math.sin(2 * Math.PI * k.jetHz * t);
      h.depth = (kind === 'jet' ? k.jetDepth : k.swimDepth) * gate;
      h.outflow = 1;
    }
  }

  /* A crawl's spell of assist squeezes starts mid-refill, breathing as she was until its first squeeze is planned. */
  startAssist() { this.hold = null; this.begin('assist'); this._ease = 0; }

  /* This tick's assist squeeze (m/s² along unit dir) at velocity v toward vT, each planned while need is over 0. The coast reading
     learns what holds a crawl back between squeezes: her arms, the floor, and her weight on a climb. */
  assist(dt, t, v, vT, dir) {
    const a = this.squeeze(dt, t, v, vT, dir, 1);
    // The hold comes with the first planned squeeze, so a spell that never squeezes leaves her breath alone; that squeeze eases in.
    if (!this.hold && this.clock.dv > 0 && this.holdBreath()) this._squeezeSkin();
    if (!this.hold) return a;
    this._ease = Math.min(1, this._ease + dt * this.clock.hz / clamp(this.k.pulseShare, 0.05, 0.95));
    this.show(true, this._ease, t, 'assist');
    this.aim(dir);
    return a;
  }

  endAssist() { this.endBreath(); this.aim(null); this.releaseBreath(); }

  /* The funnel blows against unit push u, or, with null, returns to rest. */
  aim(u) {
    if (!u) { this.siphonDir = null; this.parts?.aimSiphon?.(null); return; }
    const d = this.siphonDir = this.siphonDir ?? [0, 0, 0];
    d[0] = -u[0]; d[1] = -u[1]; d[2] = -u[2];
    this.parts?.aimSiphon?.(d);
  }

  /* The resting breath's skin back, as begin found it. */
  endBreath() {
    const m = this.mantle;
    if (this._breathWas) { m.knobs.breathStart = this._breathWas[0]; m.knobs.breathFull = this._breathWas[1]; this._breathWas = null; }
  }

  releaseBreath() {
    if (this.mantle.breathHold === this.hold) this.mantle.breathHold = null;
    this.hold = null;
  }
}

const copy = (a, o) => { o[0] = a[0]; o[1] = a[1]; o[2] = a[2]; };
