import { NONE, PULL, armSpot, strokeWork, liftShare, strokeEase } from './contact-core.js';
import { ROLE, ellMax, releaseReason, capFor, springTarget, clamp, lerp } from './locomotion-core.js';
import { CLIMB_KNOBS, ellMin, pullRelease, holdAhead } from './loco-climb-core.js';
import { section } from '../../diag/panel.js';

/* A swim's crew: trailing arms leave the wake for a spot the contact reading finds, seal, and stroke her along her course at the
   swim's pace, inside the swim's hold, through locomotion's stroke machinery; the squeezes count their push as thrust. */

const { idle: IDLE, seek: SEEK, planted: PLANTED, station: STATION } = ROLE;
const STROKE = 3;         // Mantle.armMode: the spring alone, riding the patch, so it pushes toward its target and never damps

export const REACH_KNOBS = {
  swimTouch: false,       // ?swimtouch=1: a swim's crew strokes on the rock she passes
  touchGrab: 1,           // 0 off, 1 spots that help along her course, 2 any spot in reach (taste call)
  touchCrew: 2,           // arms stroking on the rock at once in a swim (taste call)
  touchPace: 1,           // share of the swim's speed a stroke's rest length moves at, never past the arm's reach speed (design)
  touchOnto: true,        // the crew strokes on through the glide onto a top at or above her (taste call)
  touchSeek: 1.5,         // s a crew arm has to seal where it helps (design)
  touchAge: 0.1,          // s a spot must stand before an arm goes for it (design)
  touchTau: 0.3,          // s over which the squeeze plan smooths the arms' push (design)
  ontoDrop: 0.02,         // m under her centroid a top may lie and be pulled onto (design)
  landBand: 0.05,         // m off the landing top's height a crew hold may lie and become a foot (design)
  touchEase: true,        // a stroke's push eases in after its plant and out before its release, each over a seal's peel (design)
};

export class Reach {
  constructor(loco, jet) {
    this.name = 'reach';
    this.loco = loco; this.jet = jet;
    for (const key in REACH_KNOBS) loco.knobs[key] ??= REACH_KNOBS[key];
    this.k = loco.knobs;
    const n = loco.n;
    this.crew = new Uint8Array(n);
    this.kind = new Uint8Array(n);
    this.seekP = new Float64Array(n * 3);
    this.on = false;          // a swim the crew may touch down in, this tick
    this.planted = 0; this.seeking = 0;
    this.armA = 0;            // m/s², the planted crew's push along her course last tick
    this.armPlan = 0;         // armA smoothed over touchTau, for the squeeze plan
    this.lift = 1;            // share of her weight the swim's lift bears, what the holds don't
    this.stats = { swimT: 0, plantedT: 0, seats: 0, plants: 0, releases: {} };
    this._F = new Float64Array(n * 3); this._was = new Uint8Array(n);
    this._trail = new Uint8Array(n); this._back = new Uint8Array(n); this._anat = new Float64Array(n).fill(1); this._sRate = new Float64Array(n);
    this._eng = new Float64Array(n); this._landed = new Uint8Array(n); this._f3 = [0, 0, 0];
    this._seatAt = -Infinity; this._moved = loco.mantle.moved; this._trip = null;
    this._p = [0, 0, 0]; this._a = [0, 0, 0]; this._u = [0, 0, 0]; this._q = [0, 0, 0]; this._face = [0, 0, 0];
    this._rf = { p: [0, 0, 0], n: [0, 0, 0], t: [0, 0, 0] }; this._spot = { p: [0, 0, 0], n: [0, 0, 0], kind: NONE };
    this._listen = (dt) => this._tick(dt);
    this._listen.reset = () => { this._dropAll('reset'); this._trail.fill(0); this._back.fill(0); this._landed.fill(0); };
    loco.listeners.add(this._listen);
    // A fresh jet stands the crawl down, crew and all, and claims every arm again.
    jet.listeners.add((what) => { if (what === 'start') this._forget(); });
    loco.registerMode('reach', this);
    loco.reachMode = this;
  }

  /* Whether the crew may work this tick: a pulsing swim on its route, its thrust, or its glide onto a top at or above her. */
  _active() {
    const L = this.loco, J = this.jet, S = L.swimMode, k = this.k, T = S?.trip;
    if (!k.swimTouch || !k.hybrid || !k.touchGrab || !(k.touchCrew > 0)) return false;
    // Unjoined rods (?couple=0) feed their root wrench back, which a one-way crew arm can't stop.
    if (!J.busy || !J.pulsing || !J.guide || J.guide !== S?.guide || !T || T.failed || !L.contact || !L.canPlant || L.flipped || !L.arms.coupling) return false;
    if (J.phase === 'thrust') return true;
    return !!k.touchOnto && T.target.kind === 'top' && T.target.p[1] >= J.c[1] - k.ontoDrop;
  }

  _tick(dt) {
    if (!(dt > 0)) return;
    this._trailing();
    // A jump of her body (Tip her) leaves every hold's line and last push meaningless.
    if (this.loco.mantle.moved !== this._moved) { this._moved = this.loco.mantle.moved; this._dropAll('moved'); this._was.fill(0); }
    this.on = this._active();
    if (!this.on) {
      if (this.crew.some(Boolean)) this._dropAll('swim');
      this._zero();
      return;
    }
    const L = this.loco, R = L.contact, k = this.k, course = R.has ? R.course : null, T = L.swimMode.trip;
    // A new route keeps no push the old course was credited with.
    if (T !== this._trip) { this._trip = T; this.armPlan = 0; this.jet.engine._armDv = 0; }
    this.stats.swimT += dt;
    this._work(course, dt);
    const pace = this._pace();
    let planted = 0, seeking = 0;
    for (let a = 0; a < L.n; a++) {
      if (!this.crew[a]) continue;
      const role = L.role[a];
      // A reflex or a grip took the arm: its new owner's program runs untouched.
      if (!this._owns(a) || L.arms.episodes?.[a]?.h) { this._drop(a, 'taken'); continue; }
      // A desire's finish can make a planted arm a station (the climb's finish hook); in a swim it lets go instead.
      if (role === STATION) { this._drop(a, 'finish'); continue; }
      // A finish or a stand-down took the stroke over.
      if (role !== SEEK && role !== PLANTED) { this._end(a); continue; }
      // Locomotion's own loop, which clocks every role, waits out the swim's hold.
      L.roleT[a] += dt;
      if (role === SEEK) this._seek(a, course);
      else this._stroke(a, dt, course, pace);
      if (L.role[a] === PLANTED) planted++; else if (L.role[a] === SEEK) seeking++;
      // Crew arms ride her one-way (Arms.carried) like a crawl's seeking arm: only a lagging stroke's patch spring moves her.
      if (this.crew[a] && L.arms.carried) L.arms.carried[a] = 1;
    }
    this.planted = planted; this.seeking = seeking;
    if (course && planted + seeking < k.touchCrew) this._seat(course);
    // The holds bear what this tick's strokes lift, net, eased and capped as the mantle will apply them.
    let up = 0;
    for (let a = 0; a < L.n; a++) if (this.crew[a] && L.role[a] === PLANTED && L.mantle.armMode[a] === STROKE) up += L.mantle.strokeForce(a, dt, this._f3)[1];
    this.lift = liftShare(Math.max(0, up), L.knobs.weightN ?? CLIMB_KNOBS.weightN, 1);
    this.jet.liftCrew(this.lift);
    for (let a = 0; a < L.n; a++) this._was[a] = this.crew[a] && L.role[a] === PLANTED ? 1 : 0;
    if (planted) this.stats.plantedT += dt;
  }

  /* The push the crew planted last tick put on her along her course: each arm's patch spring, the whole of it, since crew rods
     ride her one-way. */
  _work(course, dt) {
    const L = this.loco, m = L.mantle, P = m.armForces, F = this._F, on = this._was;
    F.fill(0);
    for (let a = 0; a < L.n; a++) if (on[a] && P) { F[a * 3] = P[a * 3]; F[a * 3 + 1] = P[a * 3 + 1]; F[a * 3 + 2] = P[a * 3 + 2]; }
    this.armA = course ? strokeWork(F, on, course, m.knobs.mass) : 0;
    this.armPlan += (this.armA - this.armPlan) * (1 - Math.exp(-dt / Math.max(1e-3, this.k.touchTau)));
  }

  _pace() {
    const J = this.jet, T = this.loco.swimMode.trip, slow = J.guide?.slow?.(J.c) ?? 1;
    return (J.phase === 'thrust' ? J.vWant : T.speed) * slow;
  }

  _urgency() { return this.loco.swimMode.trip?.d?.urgency ?? this.loco.desire?.urgency ?? 0.3; }

  _owns(a) { const A = this.loco.arms; return !A.owner || A.owner[A.slotOf(a)] === 'stroke'; }

  /* The best trailing arm with a spot that has stood touchAge leaves the wake for it, one every strokeStagger. */
  _seat(course) {
    const L = this.loco, J = this.jet, A = L.arms, R = L.contact, k = this.k;
    if (L.time - this._seatAt < L.knobs.strokeStagger) return;
    let best = -1, score = -Infinity, kind = NONE;
    const s = this._spot, root = this._p, nb = this._a;
    for (let a = 0; a < L.n; a++) {
      if (this.crew[a] || !J.owned[a] || L.role[a] !== IDLE || A.episodes?.[a]?.h) continue;
      const rf = L.mantle.rootFrame(a, this._rf);
      let K = R.kind[a], px, py, pz, nx, ny, nz;
      if (K !== NONE && R.age[a] >= k.touchAge) { const o = a * 3; px = R.spot[o]; py = R.spot[o + 1]; pz = R.spot[o + 2]; nx = R.normal[o]; ny = R.normal[o + 1]; nz = R.normal[o + 2]; }
      else if (k.touchGrab === 2 && A.sdf && armSpot(rf.p, rf.n, course, A.sdf.distance, { ...R.knobs, helpCos: -1 }, s)) { K = s.kind; px = s.p[0]; py = s.p[1]; pz = s.p[2]; nx = s.n[0]; ny = s.n[1]; nz = s.n[2]; }
      else continue;
      const ux = px - rf.p[0], uy = py - rf.p[1], uz = pz - rf.p[2], l = Math.hypot(ux, uy, uz);
      const c = l > 1e-6 ? Math.abs(ux * course[0] + uy * course[1] + uz * course[2]) / l : 0;
      if (c > score) { score = c; best = a; kind = K; root[0] = px; root[1] = py; root[2] = pz; nb[0] = nx; nb[1] = ny; nb[2] = nz; }
    }
    if (best < 0) return;
    const a = best, f = this._face;
    for (let i = 0; i < 3; i++) f[i] = root[i] - nb[i] * 0.05;
    if (!J.lend(a)) return;
    const arm = A.arms[a], speed = lerp(arm.knobs.reachSpeed, arm.knobs.bendSpeedMax, this._urgency());
    if ((A.claim && !A.claim(a, 'stroke')) || !A.reach(a, root, { face: f, speed, hold: k.touchSeek + 1 })) { A.unclaim?.(a, 'stroke'); J.take(a); return; }
    arm.goal.loco = L;
    // lend clears the jet's carry after this tick's crew loop sets it, and one tick two-way loads her with the rod's drag.
    if (A.carried) A.carried[a] = 1;
    L.strokeMode[a] = this;
    L._set(a, SEEK);
    this.crew[a] = 1; this.kind[a] = kind; this._trail[a] = 0; this._back[a] = 0;
    this.seekP[a * 3] = root[0]; this.seekP[a * 3 + 1] = root[1]; this.seekP[a * 3 + 2] = root[2];
    this._seatAt = L.time;
    this.stats.seats++;
  }

  _seek(a, course) {
    const L = this.loco, A = L.arms;
    if (L.roleT[a] > this.k.touchSeek) return this._drop(a, 'seek');
    const list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0;
    for (let i = 0; i < cnt; i++) {
      const o = list[i];
      if (!this.accept(L, a, o, course) || !L._plant(a, o)) continue;
      L.ell[a] = L.chord[a];
      L.max[a] = this.max(L, a);
      L._set(a, PLANTED);
      this._anat[a] = A.sealAnat?.[a] ?? 1; this._eng[a] = 0;
      this.stats.plants++;
      return;
    }
    // A seal that doesn't help holds her back as she swims past: it lets go, as the swim's trailing arms' do.
    if (cnt > 0) A.releaseSeals?.(a);
  }

  /* A sealed anchor on the rock that helps as the spot would: within holdTol of it, or ahead of her root within a pull's reach
     and the reading's cone for a pull, behind within a push's for a push. */
  accept(L, a, o, course = L.contact?.has ? L.contact.course : null) {
    const A = L.arms, s = this.seekP, K = L.contact.knobs;
    if (A.touchEntry?.[a * A.S + o.seg]?.tag === 'toy') return false;
    if (Math.hypot(o.p[0] - s[a * 3], o.p[1] - s[a * 3 + 1], o.p[2] - s[a * 3 + 2]) <= L.knobs.holdTol) return true;
    if (!course) return false;
    const p = L.mantle.rootWorld(a, this._q), ux = o.p[0] - p[0], uy = o.p[1] - p[1], uz = o.p[2] - p[2], l = Math.hypot(ux, uy, uz);
    const pull = this.kind[a] === PULL, c = l > 1e-6 ? (ux * course[0] + uy * course[1] + uz * course[2]) / l : 0;
    return l <= (pull ? K.pullReach : K.pushReach) + K.reachSlack && (pull ? c >= K.helpCos : c <= -K.helpCos);
  }

  /* A pull shortens and a push lengthens its rest length at her course's pace along the arm's line; a pull lets go by the
     climb's rule (short, behind, full, lost, long), a push by the floor's (full, blocked, no help, lost, long). */
  _stroke(a, dt, course, pace) {
    const L = this.loco, k = this.k, m = L.mantle, arm = L.arms.arms[a], pull = this.kind[a] === PULL;
    L._anchorHold(a, dt);
    const p = m.rootWorld(a, this._p), An = this._a, u = this._u;
    for (let i = 0; i < 3; i++) An[i] = L.anchorP[a * 3 + i];
    const c = springTarget(p, An, L.ell[a], this._q, u, L._anchorN(a));
    L.chord[a] = c;
    const along = course ? u[0] * course[0] + u[1] * course[1] + u[2] * course[2] : 0;
    const rate = course ? Math.min(k.touchPace * pace, arm.knobs.reachSpeed) * along : 0;
    L.rate[a] = rate;
    const min = pull ? ellMin(arm.len0, L.anchorSeg[a], k) : 0.02;
    // One way only: a pull's rest length never runs past the chord, a push's never short of it, so a stroke pushes while she
    // lags its pace and never holds her back.
    L.ell[a] = pull ? clamp(L.ell[a] + rate * dt, Math.max(min, c - k.leadMax), Math.min(L.max[a], c)) : clamp(L.ell[a] + rate * dt, Math.max(min, c), Math.min(L.max[a], c + k.leadMax));
    // A hold her swim draws out lets go while its peel can still beat the anatomical pop.
    if (this._popping(a, dt)) return this._drop(a, 'stretch');
    const why = pull
      ? pullRelease({ ell: L.ell[a], min: min + 1e-9, max: L.max[a] - 1e-9, ahead: course ? holdAhead(An, p, course) : 0, lostT: L.lostT[a], grace: k.anchorGrace, t: L.roleT[a], tMax: k.strokeMax }, k)
      : releaseReason({ ell: L.ell[a], max: L.max[a], chord: c, along: course ? along : 1, helpMin: k.helpMin, lostT: L.lostT[a], grace: k.anchorGrace, t: L.roleT[a], tMax: k.strokeMax });
    if (why) return this._drop(a, why);
    if (!(pull ? L.ell[a] < c : L.ell[a] > c)) { m.armMode[a] = 0; m.armCap[a] = Infinity; return; }
    const ell = L.ell[a], e = k.touchEase ? this._ease(a, strokeEase(L.roleT[a], this._left(a, pull, ell, min, rate, course ? holdAhead(An, p, course) : Infinity, course), this._peel()), dt) : 1;
    // The push scales with the lag, so easing the rest length toward the chord eases the push.
    if (e < 1) L.ell[a] = c + e * (ell - c);
    L._spring(a, 0, capFor(this._urgency(), L.holdF[a], k));
    L.ell[a] = ell;
    m.armMode[a] = STROKE;
  }

  _popping(a, dt) {
    const A = this.loco.arms, rk = A.rodKnobs, s = A.sealAnat?.[a] ?? 1, rate = (s - this._anat[a]) / dt;
    this._anat[a] = s; this._sRate[a] = rate;
    if (!A.rods?.[a] || !rk?.grabby || !(rk.popStretch > 0)) return false;
    return s + Math.max(0, rate) * (this._peel() || dt) >= rk.popStretch;
  }

  /* The engagement applied, moving toward target e by at most one peel's worth a tick, so a forecast that recedes or jumps
     doesn't swing the push in one tick. */
  _ease(a, e, dt) {
    const peel = this._peel(), g = this._eng;
    if (!(peel > 0)) return e;
    const s = dt / peel;
    return (g[a] = Math.min(g[a] + s, Math.max(g[a] - s, e)));
  }

  /* s a seal group takes to let go, tip first; 0 without peeling. */
  _peel() { const rk = this.loco.arms.rodKnobs; return rk?.peel ? rk.peelTime + rk.peelStagger * 3 : 0; }

  /* s until the soonest release a planted stroke can see coming: its seal's pop at this stretch rate (less the peel the stretch
     release keeps in hand), its rest length's end, a pull's hold falling behind her, or its time limit. */
  _left(a, pull, ell, min, rate, ahead, course) {
    const L = this.loco, A = L.arms, rk = A.rodKnobs, k = this.k, s = A.sealAnat?.[a] ?? 1, sr = this._sRate[a];
    let t = k.strokeMax - L.roleT[a];
    if (A.rods?.[a] && rk?.grabby && rk.popStretch > 0 && sr > 0) t = Math.min(t, (rk.popStretch - s) / sr - this._peel());
    if (pull && rate < 0) t = Math.min(t, (ell - min) / -rate);
    if (!pull && rate > 0) t = Math.min(t, (L.max[a] - ell) / rate);
    const J = this.jet.v, v = course ? J[0] * course[0] + J[1] * course[1] + J[2] * course[2] : 0;
    if (pull && v > 0) t = Math.min(t, (ahead + (k.behindTol ?? CLIMB_KNOBS.behindTol)) / v);
    return t;
  }

  /* Locomotion's stroke hooks, for a crew arm it reads after the swim: it lets go. */
  rate() { return 0; }
  release() { return 'done'; }
  max(L, a) { const arm = L.arms.arms[a]; return ellMax(arm.len0, arm.lamMax, L.anchorSeg[a], this.k.extend); }

  /* On a real touchdown, crew strokes held on rock facing up, near the top she lands on, become stations, which a perch
     takes as feet; the rest let go. Returns how many became stations. */
  land(onTop) {
    const L = this.loco, T = L.swimMode?.trip?.target, k = this.k, m = L.mantle;
    // A jump of her body since the crew's last tick leaves no hold worth standing on.
    const moved = m.moved !== this._moved;
    let n = 0;
    for (let a = 0; a < L.n; a++) {
      if (!this.crew[a]) continue;
      const o = a * 3, near = onTop && !moved && L.role[a] === PLANTED && this._owns(a) && !(L.lostT[a] > 0) && L.anchorN[o + 1] > L.knobs.floorCos
        && (!T || Math.abs(L.anchorP[o + 1] - T.p[1]) <= k.landBand) && this._live(a), foot = near && this._onTop(a, T);
      if (near && !foot) this.stats.offTop = (this.stats.offTop ?? 0) + 1;
      if (foot) {
        L.ell[a] = L.chord[a];
        L._set(a, STATION);
        L.state.stations++;
        this.crew[a] = 0; this._was[a] = 0;
        // Locomotion waits out this tick's hold, so the foot's spring goes in here; otherwise the mantle runs the stroke's.
        let cap = L.knobs.stationN;
        for (const mo of L._modeList) cap = mo.cap?.(L, a, cap) ?? cap;
        m.armMode[a] = 1;
        L._spring(a, 0, cap);
        n++; this.stats.feet = (this.stats.feet ?? 0) + 1;
      } else this._drop(a, 'landed', true);
    }
    this._zero();
    return n;
  }

  /* Whether arm a's planted anchor is among the seals its arm last published. */
  _live(a) {
    const A = this.loco.arms, list = A.anchorList?.[a], cnt = A.anchorCount?.[a] ?? 0, P = this.loco.anchorP, tol = this.loco.knobs.holdTol;
    for (let i = 0; i < cnt; i++) { const p = list[i].p; if (Math.hypot(p[0] - P[a * 3], p[1] - P[a * 3 + 1], p[2] - P[a * 3 + 2]) <= tol) return true; }
    return false;
  }

  /* Whether arm a's anchor lies on the top she lands on: rock all the way along the line 1 cm under the landing point and the
     anchor, traced by the field's depth, so no seam wider than the 2 mm floor step slips between samples. */
  _onTop(a, T) {
    const sdf = this.loco.arms.sdf, P = this.loco.anchorP, o = a * 3;
    if (!T || T.kind !== 'top' || !sdf) return true;
    const dx = P[o] - T.p[0], dy = P[o + 1] - T.p[1], dz = P[o + 2] - T.p[2], len = Math.hypot(dx, dy, dz);
    sdf.unfocus?.();
    for (let s = 0; ; ) {
      const f = len > 0 ? s / len : 1, d = sdf.distance(T.p[0] + dx * f, T.p[1] + dy * f - 0.01, T.p[2] + dz * f, this._q);
      if (!(d < 0)) return false;
      if (s >= len) return true;
      s = Math.min(len, s + Math.max(-d, 0.002));
    }
  }

  /* A route replaced in flight keeps no push the old course was credited with; called before the jet reads them. */
  rerouted() {
    if (!this.on) return;
    this.armA = 0; this.armPlan = 0; this.jet.engine._armDv = 0;
  }

  /* With `stay`, a released arm keeps locomotion's release role, so no fallback seats it as a foot on this touchdown. */
  _drop(a, why, stay = false) {
    const L = this.loco;
    this.stats.releases[why] = (this.stats.releases[why] ?? 0) + 1;
    const held = L.role[a] === SEEK || L.role[a] === PLANTED || L.role[a] === STATION;
    if (held) L._release(a, why);
    if (stay && held) {
      const A = L.arms;
      this.crew[a] = 0; this._was[a] = 0; this._eng[a] = 0;
      // The jet is off on touchdown, so a peeling seal rides her one-way here and in _trailing until it clears.
      if (A.anchorCount?.[a] > 0) { A.releaseSeals?.(a); if (A.carried && !A.episodes?.[a]?.h) { A.carried[a] = 1; this._landed[a] = 1; } }
      return;
    }
    this._end(a);
  }

  /* The arm leaves the crew; idle and free, it goes back to the swim's wake, and a peeling seal rides her one-way. */
  _end(a) {
    const L = this.loco, A = L.arms;
    this.crew[a] = 0; this._was[a] = 0; this._eng[a] = 0;
    const r = L.role[a];
    if (r !== IDLE && r !== STATION && r !== ROLE.busy) L._set(a, IDLE);
    const free = !A.owner || A.owner[A.slotOf(a)] === 'idle';
    if (L.role[a] === IDLE && this.jet.busy && free) this.jet.take(a);
    else this._back[a] = 1;
    this._trail[a] = 1;
    // Carried from the release tick, so a seal left on can't load her before _trailing sees it.
    if (this.jet.busy && A.carried && A.anchorCount?.[a] > 0 && !A.episodes?.[a]?.h) A.carried[a] = 1;
  }

  /* In a swim, an arm a reflex took returns to the wake once free, and arms that left the crew sealed ride her one-way until their
     seals let go, unless a grip or a stroke holds them. */
  _trailing() {
    const L = this.loco, A = L.arms;
    for (let a = 0; a < L.n; a++) {
      if (!this._landed[a]) continue;
      const r = L.role[a];
      if (!A.carried || this.crew[a] || r === SEEK || r === PLANTED || r === STATION || !(A.anchorCount?.[a] > 0) || A.episodes?.[a]?.h) this._landed[a] = 0;
      else A.carried[a] = 1;
    }
    if (!this.jet.busy) { this._trail.fill(0); this._back.fill(0); return; }
    for (let a = 0; a < L.n; a++) {
      if (!this._back[a] || this.crew[a] || L.role[a] !== IDLE || (A.owner && A.owner[A.slotOf(a)] !== 'idle')) continue;
      this._back[a] = 0;
      this.jet.take(a);
    }
    if (!A.carried) return;
    for (let a = 0; a < L.n; a++) {
      if (!this._trail[a]) continue;
      const r = L.role[a];
      if (this.crew[a] || r === SEEK || r === PLANTED || r === STATION || !(A.anchorCount?.[a] > 0) || A.episodes?.[a]?.h) { this._trail[a] = 0; continue; }
      A.carried[a] = 1;
    }
  }

  _dropAll(why) { for (let a = 0; a < this.loco.n; a++) if (this.crew[a]) this._drop(a, why); }

  _zero() { this.on = false; this.armA = 0; this.armPlan = 0; this.lift = 1; this.planted = 0; this.seeking = 0; }

  _forget() { this.crew.fill(0); this._was.fill(0); this._back.fill(0); this._eng.fill(0); this._trip = null; this._zero(); }

  describe() { return this.on ? `swim crew: ${this.planted} planted, ${this.seeking} reaching` : ''; }
}

const GRABS = ['off', 'helpful spots', 'any spot in reach'];

/* Install beside the contact reading (loco.reachMode) with its dials; ?swimtouch=1 sets loco.knobs.swimTouch true. */
export function installReach(loco, jet) {
  const reach = new Reach(loco, jet), k = loco.knobs, loc = section('loco');
  loc.add({ name: 'Swim crew', label: () => `Swim crew: ${k.swimTouch ? 'on' : 'off'}`, run: () => { k.swimTouch = !k.swimTouch; } });
  loc.add({ type: 'range', name: 'Grab passing rock', values: [0, 1, 2], get: () => k.touchGrab, set: (v) => { k.touchGrab = v; }, label: () => `Swims grab rock: ${GRABS[k.touchGrab] ?? 'off'}` });
  loc.add({ type: 'range', name: 'Crew in a swim', values: [0, 1, 2, 3, 4], get: () => k.touchCrew, set: (v) => { k.touchCrew = v; }, label: () => `Swim crew: ${k.touchCrew} arm${k.touchCrew === 1 ? '' : 's'} at most` });
  loc.add({ type: 'range', name: 'Touch pace', values: [0.5, 0.75, 1], get: () => k.touchPace, set: (v) => { k.touchPace = v; }, label: () => `Crew strokes at ${Math.round(k.touchPace * 100)}% of the swim's pace` });
  loc.add({ name: 'Pull onto a perch', label: () => (k.touchOnto ? 'Crew pulls her onto a top at or above her' : 'Every top: the parachute sink'), run: () => { k.touchOnto = !k.touchOnto; } });
  return reach;
}
