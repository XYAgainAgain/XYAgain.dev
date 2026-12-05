import { PUSH_KNOBS, holdList, holdsPass, pushShare, pushAccel } from './loco-push-core.js';
import { smoothstep, rayHit } from './loco-jet-core.js';
import { GRAVITY } from '../../config.js';
import { section } from '../../diag/panel.js';

const FACE_COS = 0.7, FACE_GAP = 0.02, UP = [0, 1, 0];

/* A swim from a face she holds: the start may leave it whatever her pose, the arms holding it keep their seals and push her
   off along the course for a stroke or two, then peel, and she coasts on the posture drag. ?pushoff=0 (or ?hybrid=0) turns it off. */
export class PushOff {
  constructor(loco, swim) {
    this.loco = loco;
    this.swim = swim;
    this.jet = swim.jet;
    this.knobs = { ...PUSH_KNOBS };
    loco.knobs.pushOff ??= true;
    this.run = null;
    this.last = null;
    this.stats = { n: 0, ended: {}, pushT: 0, dv: 0, from: [] };
    this._h = [];
    this._T = new Float32Array(loco.mantle.shell.count * 3);
    this.jet.listeners.add((what, j, dt) => this._heard(what, j, dt));
  }

  get on() { const k = this.loco.knobs; return !!k.pushOff && !!k.hybrid; }

  /* Whether her holds let a start leave the face she is on. */
  allows() { return this.on && !(this._inDen() && !this.knobs.den) && holdsPass(holdList(this.loco.arms, this.loco.n, this._h, this.knobs).length, this.knobs); }

  // Rock overhead within denRoof, with the room at her centroid under the route's clearance: on the glass or a rock face
  // the room is as tight, but nothing roofs her.
  _inDen() {
    const S = this.swim, c = this.loco.mantle.ring().c;
    return S.ensure() && S._room(c) <= 0 && rayHit(S.surface, c, UP, this.knobs.denRoof) <= this.knobs.denRoof;
  }

  /* The holds a start pushes from, taken before the Jet's launch lets anything go: two face holds, or in a den with `den`
     on any two holds. Null when none push. */
  prepare() {
    if (!this.on) return null;
    const L = this.loco, k = this.knobs, den = this._inDen();
    // A den push saved 0.2 s of a 15 cm rise for a quarter more arm caps (Mini, 10 seeds), so it waits for `den`.
    if (den && !k.den) return null;
    const holds = holdList(L.arms, L.n, [], k, den);
    if (!holdsPass(holds.length, k)) return null;
    holds.den = den;
    return holds;
  }

  /* Push from holds once the swim's thrust is under way; the swim crew's push strokes can join as more holds. */
  begin(holds) {
    if (!holds?.length) return;
    const pk = this.jet.k, tau = (this.knobs.strokes * pk.pulseShare) / Math.max(1e-3, pk.pulseHz);
    this.run = { holds, den: !!holds.den, arms: new Set(holds.map((h) => h.a)), t: 0, tau, dv: null, pushers: holds.length, peak: 0, a: 0, lift: 0, stepT: this.jet.t, moved: this.loco.mantle.moved };
    if (holds.den) this.stats.den = (this.stats.den ?? 0) + 1;
    this.stats.n++;
    if (this.stats.from.length < 32) { const c = this.loco.mantle.ring().c; this.stats.from.push([+c[0].toFixed(3), +c[1].toFixed(3), +c[2].toFixed(3)]); }
    this.last = { holds: holds.length, den: !!holds.den, dv: null, t: 0, ended: null, v: null };
  }

  /* Arm a keeps its seal through the swim's launch releases while the push runs. */
  holding(a) { return !!this.run?.arms.has(a); }

  /* A hold bears her this tick: the Jet keeps Jolt's linear damping in place of the posture drag. Read before the drag, so
     the tick's push is settled here. */
  get supported() { this._step(this.jet); return !!this.run && this.run.pushers > 0; }

  /* The push ends here when the swim takes a new route: the old holds pushed toward the old course. */
  end(why) { this._end(why); }

  _heard(what, j) {
    if (!this.run) return;
    if (j.guide !== this.swim.guide || what === 'end' || what === 'land' || what === 'start') return this._end(what === 'end' ? `thrust ${j.last?.ended}` : what);
    if (what !== 'thrust') return;
    this._step(j);
    const R = this.run;
    if (!R || !(R.a > 0 || R.lift > 0)) return;
    const m = this.loco.mantle, d = j._d, T = this._T, x = d[0] * R.a, y = d[1] * R.a + R.lift, z = d[2] * R.a;
    for (let i = 0; i < m.shell.count; i++) { T[i * 3] = x; T[i * 3 + 1] = y; T[i * 3 + 2] = z; }
    m.addAccel(T, { neutral: false });
  }

  /* This thrust tick's pushers and push, once a tick, at the Jet's clock. */
  _step(j) {
    const R = this.run;
    if (!R || j.phase !== 'thrust' || j.guide !== this.swim.guide || R.stepT === j.t) return;
    const dt = j.t - R.stepT;
    R.stepT = j.t;
    R.a = 0; R.lift = 0;
    if (!(dt > 0)) return;
    const L = this.loco, A = L.arms, m = L.mantle, d = j._d, c = j.c, v = j.v, M = m.knobs.mass;
    if (m.moved !== R.moved) return this._end('moved');
    R.t += dt;
    // An arm pushes while it still touches the face it held and her course leaves that face. Each pushes at most
    // pushN, the force an arm shoves a loose thing with.
    let cap = 0, n = 0;
    const F = A.knobs.pushN;
    for (const h of R.holds) {
      const w = this._touching(h) ? pushShare(h.p, h.n, c, d, h.into) : 0;
      if (w > 0) { cap += (w * F) / M; n++; }
    }
    R.pushers = n;
    if (R.t > R.tau) return this._end('done');
    if (!n) return this._end('none behind');
    const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
    // Planned on the first thrust tick from the speed she wants there, as a squeeze plans its Δv.
    const vT = j.vWant * (R.den && this.knobs.denFull ? 1 : this.swim.guide.slow?.(c) ?? 1);
    R.dv ??= Math.max(0, vT - along);
    R.a = pushAccel(R.t, R.tau, R.dv, along, m.knobs.damping, cap, vT, dt);
    // The holds bear the weight the swim's lift hasn't taken up yet.
    R.lift = (1 - (j.guide?.ramp > 0 ? smoothstep(0, j.guide.ramp, j.t) : 1)) * -GRAVITY * m.knobs.gravityFactor;
    R.peak = Math.max(R.peak, R.a);
    this.stats.pushT += dt;
  }

  // A segment of hold h's arm touches rock or glass facing like the held face, within FACE_GAP of its plane.
  _touching(h) {
    const A = this.loco.arms, S = A.S, TK = A.touchKind, TP = A.touchP, TN = A.touchN;
    for (let j = 0, g = h.a * S; j < S; j++, g++) {
      if (TK[g] !== 1) continue;
      const nx = TN[g * 3], ny = TN[g * 3 + 1], nz = TN[g * 3 + 2];
      if (nx * h.n[0] + ny * h.n[1] + nz * h.n[2] < FACE_COS) continue;
      if (Math.abs((TP[g * 3] - h.p[0]) * h.n[0] + (TP[g * 3 + 1] - h.p[1]) * h.n[1] + (TP[g * 3 + 2] - h.p[2]) * h.n[2]) <= FACE_GAP) return true;
    }
    return false;
  }

  _end(why) {
    const R = this.run;
    if (!R) return;
    this.run = null;
    const A = this.loco.arms;
    for (const a of R.arms) if (A.anchorCount?.[a] > 0) A.releaseSeals?.(a);
    const v = this.jet.v, d = this.jet._d;
    Object.assign(this.last, { dv: R.dv === null ? null : +R.dv.toFixed(3), t: +R.t.toFixed(3), ended: why, peak: +R.peak.toFixed(3), v: +(v[0] * d[0] + v[1] * d[1] + v[2] * d[2]).toFixed(3) });
    this.stats.ended[why] = (this.stats.ended[why] ?? 0) + 1;
    this.stats.dv += R.dv ?? 0;
  }

  label() { return this.on ? `Push-off: from two holds, ${this.knobs.strokes} stroke${this.knobs.strokes > 1 ? 's' : ''}${this.last ? `, last ${this.last.ended}` : ''}` : 'Push-off: off (a face start is refused)'; }
}

/* Install beside the swim: loco.pushMode and the panel's switch and strokes dial. */
export function installPush(loco, swim) {
  const push = new PushOff(loco, swim);
  loco.pushMode = push;
  const loc = section('loco');
  loc.add({ name: 'Push-off', label: () => push.label(), run: () => { loco.knobs.pushOff = !loco.knobs.pushOff; push._end('off'); } });
  loc.add({ name: 'Push-off in a den', label: () => `Push-off in a den: ${push.knobs.den ? 'any two holds' : 'none'}`, run: () => { push.knobs.den = !push.knobs.den; } });
  loc.add({ type: 'range', name: 'Push-off strokes', values: [1, 2, 3], get: () => push.knobs.strokes, set: (v) => { push.knobs.strokes = v; }, label: () => `Push-off strokes ${push.knobs.strokes}` });
  return push;
}
