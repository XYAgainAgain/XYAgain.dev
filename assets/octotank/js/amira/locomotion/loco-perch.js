import { dropCourse, paraAim, landAim, PARA_KNOBS, LAND_KNOBS } from './loco-para-core.js';
import { PERCH_KNOBS, findFeatures, anchorTask, SlipWatch, slipping, slipLimit, leavePlan, downhill, edgeDir } from './loco-perch-core.js';
import { rayHit } from './loco-jet-core.js';
import { ROLE } from './locomotion-core.js';
import { QUIET } from './locomotion.js';
import { section } from '../../diag/panel.js';

const { station: STATION } = ROLE;
const FIRM = 2, UP = [0, 1, 0], DOWN = [0, -1, 0];
// Pair 4, the rearmost, lets go last before a launch (Hale and Paletta 2021).
const REAR = new Set([3, 4]);

export class Perch {
  constructor(loco, jet, swim) {
    this.loco = loco; this.jet = jet; this.swim = swim;
    this.knobs = { ...PERCH_KNOBS };
    const n = loco.n;
    this.state = 'off'; this.t = 0; this.restT = 0;
    this.feet = new Uint8Array(n);
    this.anchors = [];
    this.mine = new Array(n).fill(null);
    this.draped = new Uint8Array(n);
    this.watch = new SlipWatch();
    this.y0 = 0; this.down = null; this.slope = 0; this.n = [0, 1, 0];
    this.leaveT = -1; this.pending = null; this.pendingD = null; this.lastLeave = null; this.desire = null;
    this._feetAt = 0; this._logT = 0; this._c = [0, 0, 0]; this._up = [0, 1, 0]; this._g = [0, 0, 0];
    this._was = [0, 0, 0]; this._seen = false; this._v = NaN;   // her centroid last tick and its smoothed speed, for the rest watch
    this.counts = { perches: 0, anchors: 0, slips: 0, leaves: 0, launches: 0, backstop: 0, drops: 0, popHard: 0, ended: {} };
    this.gripLog = [];
    this._listen = (dt) => this._tick(dt);
    // A reset lets her feet go as stations too; clearing the perch's flags alone leaves them planted and driving.
    this._listen.reset = () => { for (let a = 0; a < loco.n; a++) if (this.feet[a] && loco.role[a] === STATION) loco._release(a, 'done'); this._end('reset'); };
    loco.listeners.add(this._listen);
    jet.listeners.add((what, j) => this._heard(what, j));
    this._fall = null;
    const pk = PARA_KNOBS, F = () => this._fall, lk = { ...LAND_KNOBS, sinkMax: 0.15 };
    // The step off: a level push until no rock lies under her, then the parachute down, arms spread and reaching.
    this.dropGuide = {
      course: (c, out) => { const f = F(); out[0] = f.dir[0]; out[1] = 0; out[2] = f.dir[2]; return f.push; },
      cut: (c) => { const A = loco.arms; A.sdf.unfocus?.(); return A.sdf.distance(c[0], c[1] - LAND_KNOBS.touchH, c[2], this._g) > 0.01 ? 'clear' : null; },
      pose: (d, out) => jet.axisThrust(out),
      aim: (a, arm, out) => { const f = F(); paraAim(arm.frame.p, arm.frame.d, f.land, Math.hypot(f.land[0] - jet.c[0], f.land[2] - jet.c[2]), f.bear, pk, out); return out; },
      drift: (c, v, out) => { landAim(c, v, F().land, UP, loco.mantle.knobs.damping, lk, out); return out; },
      // Down once 10 cm below the perch with something straight under her.
      touchdown: () => { const c = jet.c, A = loco.arms; A.sdf.unfocus?.(); return c[1] < F().y0 - 0.1 && A.sdf.distance(c[0], c[1] - LAND_KNOBS.touchH, c[2], this._g) <= 0.01; },
      get ramp() { return 0.15; },
      get landNear() { return true; },
      get landMax() { return 8; },
      get paraSpeed() { return pk.paraSpeed; },
      get down() { return F().down; },
      get plant() { return false; },
      get right() { return pk.right; },
    };
    loco.registerMode('perch', { name: 'perch', holdStation: (L, a) => this._holds(a) });
  }

  get on() { return !!this.knobs.on; }
  get active() { return this.state !== 'off'; }

  /* Locomotion releases a foot as any station once this is false. */
  _holds(a) { return this.feet[a] === 1 && (this.state === 'settle' || this.state === 'perched' || this.state === 'slip'); }

  /* A swim's landing on a top starts a perch, unless the trip failed or was dropped; a click within 15 cm of the top has
     arrived if she came down within 15 cm of it too. */
  _heard(what, j) {
    const L = this.loco;
    if (what === 'start') { if (this.active) this._launched(); return; }
    if (what !== 'land' || !this.on || j.guide !== this.swim.guide) return;
    const last = this.swim.last;
    if (L.knobs.go && last?.goPerch) return;
    if (last?.kind !== 'top' || !j.last.landed || last.failed) return;
    const d = L.desire;
    if (d && !(L.knobs.go && d.goPerch) && Math.hypot(d.point[0] - last.target[0], d.point[1] - last.target[1], d.point[2] - last.target[2]) < 0.15 && !(last.off > 0.15)) L._finish(true, null);
    this._begin(last.target);
  }

  arriveAt(target, c, radius) {
    const S = this.swim, k = S.knobs;
    if (!this.on || this.loco.flipped || this.state === 'leave' || this.jet.phase !== 'off' || target.kind !== 'top') return false;
    const p = target.p, n = target.n;
    const dx = c[0] - p[0], dy = c[1] - p[1], dz = c[2] - p[2], above = dx * n[0] + dy * n[1] + dz * n[2];
    if (above < -k.missDrop || Math.hypot(dx - above * n[0], dy - above * n[1], dz - above * n[2]) > radius) return false;
    // The support normal belongs at the surface, above a belly probe that can lie inside thin rock.
    const down = rayHit(S.dist, c, DOWN, k.touchH + 0.01, 0.01, this._g);
    if (!Number.isFinite(down) || this._g[1] <= this.loco.knobs.floorCos || !(S.surface(c[0], c[1] - down, c[2]) <= 0.01)) return false;
    const gap = above - down * n[1];
    if (Math.abs(gap) > k.missDrop) return false;
    if (!this.active) this._begin(p);
    return true;
  }

  _begin(spot) {
    const L = this.loco, m = L.mantle;
    this.state = 'settle'; this.t = 0; this.leaveT = -1; this.pending = null; this.desire = null;
    this.anchors.length = 0;
    this.watch.clear();
    this._surface(m.centroid(this._c));
    this.y0 = this._c[1];
    L.perching = true;
    this.counts.perches++;
    this._adopt();
  }

  _surface(c) {
    const A = this.loco.arms, g = this._g;
    A.sdf?.unfocus?.();
    const d = A.sdf ? A.sdf.distance(c[0], c[1] - 0.04, c[2], g) : NaN, l = Math.hypot(g[0], g[1], g[2]);
    if (!(l > 1e-6) || !Number.isFinite(d)) { this.down = null; this.slope = 0; return; }
    this.n[0] = g[0] / l; this.n[1] = g[1] / l; this.n[2] = g[2] / l;
    const h = downhill(this.n);
    this.down = h.down; this.slope = h.slope;
  }

  /* Every station is a foot, and free arms sealed on rock facing up within 15 cm under her centroid join them, up to feet. */
  _adopt() {
    const L = this.loco, A = L.arms, c = L.mantle.centroid(this._c);
    let n = 0;
    for (let a = 0; a < L.n; a++) { this.feet[a] = L.role[a] === STATION ? 1 : 0; n += this.feet[a]; }
    for (let a = 0; a < L.n && n < this.knobs.feet && L.canPlant; a++) {
      const g = A.arms[a].goal, gest = !!g && L.living?.live?.get(a)?.goal === g && !A.episodes?.[a]?.h;
      // A running gesture leaves its arm busy to the gait; only the living controller's gesture may be stopped for a foot.
      if ((L.role[a] !== ROLE.idle && !(gest && L.role[a] === ROLE.busy)) || (g && !gest) || this.anchors.some((x) => x.arm === a) || !(A.anchorCount?.[a] > 0)) continue;
      const list = A.anchorList[a];
      for (let i = 0; i < A.anchorCount[a]; i++) {
        const o = list[i];
        if (!(o.n[1] > L.knobs.floorCos) || c[1] - o.p[1] > 0.15) continue;
        if (gest) { this._ungesture(a); if (A.arms[a].goal) break; if (L.role[a] === ROLE.busy) L._set(a, ROLE.idle); }
        // The foot holds from its first tick: a gesture's fading ride would bend the whole arm off it.
        if (L.plantStation(a, o)) { this.feet[a] = 1; n++; A.rods?.[a]?.dropRide?.(); }
        break;
      }
    }
  }

  _tick(dt) {
    const L = this.loco, k = this.knobs;
    if (!(dt > 0)) return;
    if (!k.on || L.flipped || L.pose.rigid || L.mantle.drive !== 'force' || L.state.mode === 'off') { if (this.active) this._end(!k.on ? 'off' : L.flipped ? 'righting' : 'stood down'); else this._still(); return; }
    if (L.hold) { if (this.active && this.jet.phase === 'off') this._end('held'); this._still(); return; }
    if (!this.active) return this._watchRest(dt);
    this.t += dt;
    const m = L.mantle, c = m.centroid(this._c), up = m.up(this._up);
    this._scanPops();
    if (this.state === 'leave') return this._leave(dt);
    if (L.desire && L.desire !== this.desire) return this._startLeave(L.desire);
    this.watch.push(L.time, c);
    if (this.state === 'settle') {
      if (this.t >= k.perchSettle) { this._anchor(); this.state = 'perched'; this.y0 = c[1]; }
      this._drape();
      this._footCurl();
      return;
    }
    if (L.time - this._feetAt >= k.feetEvery) {
      this._feetAt = L.time;
      if (c[1] - (L.arms.phys?.terrain?.field?.sample?.(c[0], c[2]) ?? 0) < k.perchMinY * 0.75) return this._end('floor');
      this._adopt(); this._surface(c);
    }
    this._keepAnchors();
    this._hold();
    this._drape();
    this._footCurl();
    this._recordGrip();
    if (slipLimit(c[1], this.y0, up[1], k)) return this._startLeave(null, 'slip limit');
    const slip = slipping(this.watch, this.down, k);
    if (slip && this.state === 'perched') {
      this.state = 'slip'; this.counts.slips++;
      if (this.anchors.length < 2) this._anchor(2 - this.anchors.length);
      this._grip(k.slipFirm);
    } else if (!slip && this.state === 'slip') { this.state = 'perched'; this._grip(1); }
    // Her settled height follows her settling over a few seconds; a drop faster than that is a slip.
    if (this.state === 'perched') this.y0 += (c[1] - this.y0) * Math.min(1, dt / 2);
  }

  /* A perch she crawled or slid onto: perchSettle at rest, upright, perchMinY over the floor, rock straight under her. */
  _watchRest(dt) {
    const L = this.loco, k = this.knobs, A = L.arms;
    if (L.desire || !A.sdf) { this._still(); return; }
    const c = L.mantle.centroid(this._c), floor = A.phys?.terrain?.field?.sample?.(c[0], c[2]) ?? 0, w = this._was;
    // Coasting over a shelf isn't resting on it. The first tick after a gap has no speed yet (NaN), so it waits.
    const v = this._seen ? Math.hypot(c[0] - w[0], c[1] - w[1], c[2] - w[2]) / dt : NaN;
    this._v = !this._seen ? NaN : Number.isFinite(this._v) ? this._v + (v - this._v) * (1 - Math.exp(-dt / 0.3)) : v;
    w[0] = c[0]; w[1] = c[1]; w[2] = c[2]; this._seen = true;
    A.sdf.unfocus?.();
    const over = c[1] - floor >= k.perchMinY && A.sdf.distance(c[0], c[1] - this.swim.knobs.touchH, c[2], this._g) <= 0.01;
    this.restT = over && this._v < k.restSpeed && L.mantle.up(this._up)[1] > 0.7 ? this.restT + dt : 0;
    if (this.restT >= k.perchSettle) { this.restT = 0; this._begin(null); }
  }

  _still() { this.restT = 0; this._seen = false; this._v = NaN; }

  /* Up to `want` more anchors, never past the knob's count (auto: 2 past autoSlope, else 1). */
  _anchor(want = null) {
    this._ungesture();
    const L = this.loco, A = L.arms, k = this.knobs, m = L.mantle, rock = A.phys?.rockwork?.field;
    const dist = rock ? (x, y, z, o) => rock.distance(x, y, z, o) : (x, y, z, o) => { A.sdf.unfocus?.(); return A.sdf.distance(x, y, z, o); };
    const auto = this.slope > k.autoSlope ? 2 : 1, cap = (k.anchors > 0 ? k.anchors : auto) - this.anchors.length, max = Math.min(want ?? cap, cap);
    if (!(max > 0)) return;
    const arms = [], rf = {};
    for (let a = 0; a < L.n; a++) {
      const arm = A.arms[a], free = !this.feet[a] && !arm.goal && !A.episodes?.[a]?.h && (A.owner?.[a] ?? 'idle') === 'idle' && !this.anchors.some((x) => x.arm === a);
      m.rootFrame(a, rf);
      const r0 = arm.contactRad0 ?? arm.rad0;
      arms.push({ root: [...rf.p], out: [...rf.n], rootCos: Math.cos(arm.lim[0] * k.jointShare), length: arm.length, arc0: arm.arc0, lim: arm.lim, free, rad: (s) => r0[Math.max(0, Math.min(arm.n - 1, Math.round((s / arm.length) * (arm.n - 1))))] });
    }
    const found = findFeatures(dist, m.centroid(this._c), arms, { down: this.down, max, k });
    const task = anchorTask(this.slope, m.weightInWater(true), Math.max(1, this.anchors.length + found.length), A.knobs.minGrip, k);
    for (const f of found) {
      if (!A.claim(f.arm, 'mode') || !A.wrap(f.arm, f.path)) { A.unclaim(f.arm, 'mode'); continue; }
      const goal = A.arms[f.arm].goal;
      this.anchors.push({ arm: f.arm, goal, angle: f.angle, contact: f.contact, axis: f.axis, task, t0: L.time });
      this.counts.anchors++;
    }
    this._grip(this.state === 'slip' ? k.slipFirm : 1, task);
  }

  _grip(mul, task = null) {
    const A = this.loco.arms;
    for (const x of this.anchors) {
      if (task !== null) x.task = task;
      const o = this.mine[x.arm] = { intent: FIRM, task: x.task * mul };
      if (A.assigned) A.assigned[x.arm] = o;
    }
  }

  /* Once settled, every arm's base stands where it was when the hold began, as in the stance at rest. */
  _hold() {
    const L = this.loco;
    if (!this.knobs.hold) { L.perchHold = false; return; }
    if (L.perchHold) return;
    for (let a = 0; a < L.n; a++) L.stanceP.set(L.mantle.rootWorld(a, this._r3 ??= [0, 0, 0]), a * 3);
    L.perchHold = true;
  }
  /* An anchor whose arm a stronger claim took (a grip) is dropped. */
  _keepAnchors() {
    const A = this.loco.arms;
    for (let i = this.anchors.length - 1; i >= 0; i--) {
      const x = this.anchors[i];
      if (A.arms[x.arm].goal === x.goal && A.owner?.[x.arm] === 'mode') continue;
      this._free(x.arm);
      this.anchors.splice(i, 1);
    }
  }

  /* The arms neither wrapping nor feet rest, so the gather drapes them. */
  _drape() {
    const L = this.loco, A = L.arms, on = !!this.knobs.drape && this.state !== 'leave';
    for (let a = 0; a < L.n; a++) {
      const arm = A.arms[a], g = arm.goal;
      // Only while nothing else has the arm: a grip, a program, or a reflex takes the rest and the curl away at once.
      const free = ((A.owner?.[a] ?? 'idle') === 'idle' || (!!g && L.living?.live?.get(a)?.goal === g)) && !A.episodes?.[a]?.h;
      const want = on && free && !this.feet[a] && !this.anchors.some((x) => x.arm === a);
      if (want && !this.draped[a]) { this.draped[a] = 1; (arm.restAsks ??= new Set()).add('perch'); }
      else if (!want && this.draped[a]) { this.draped[a] = 0; arm.restAsks?.delete('perch'); }
      arm.restCurl = this.draped[a] ? this.knobs.closeCurl : 0; arm.restCurlBase = this.knobs.closeBase;
    }
  }

  /* Ends running gestures (all, or arm a's) and frees their arms this tick for the perch to take. */
  _ungesture(a = -1) {
    const lv = this.loco.living, A = this.loco.arms;
    if (!lv?.knobs?.on || !lv.live?.size) return;
    for (const [b, rec] of [...lv.live]) if (a < 0 || a === b) { lv._stop(b, rec, 'perch'); A.unclaim(b, 'attend'); }
  }

  /* The curl is bound to the station's plant goal, so a plant that replaces it before the next top-up never curls. */
  _footCurl(off = false) {
    const L = this.loco, A = L.arms, c = off ? 0 : this.knobs.footCurl;
    for (let a = 0; a < L.n; a++) {
      const arm = A.arms[a], g = arm.goal, on = c > 0 && this.feet[a] && L.role[a] === STATION && g?.kind === 'plant';
      arm.footCurl = on ? c : 0; arm.footGoal = on ? g : null;
    }
  }

  /* Each anchor's seal shear and pull, not the rock's push back, over firmMul × task: the light-grip reading. */
  _recordGrip() {
    const A = this.loco.arms, mul = A.rodKnobs?.firmMul ?? 2, f = this._g;
    if (this.gripLog.length >= 4000) return;
    for (const x of this.anchors) {
      const o = this.mine[x.arm], rod = A.rods[x.arm]?.rod, st = A.seals?.[x.arm];
      if (!(o?.task > 0) || !rod || !st) continue;
      let held = 0;
      for (let j = 0; j < A.S; j++) {
        if (!rod.sealed[j + 1] || st.kind[j] !== 1) continue;
        rod.sealForce(j + 1, f);
        const n0 = st.N[j * 3], n1 = st.N[j * 3 + 1], n2 = st.N[j * 3 + 2], fn = f[0] * n0 + f[1] * n1 + f[2] * n2;
        held += Math.hypot(f[0] - fn * n0, f[1] - fn * n1, f[2] - fn * n2) + Math.max(0, -fn);
      }
      this.gripLog.push(held / (mul * o.task));
    }
  }

  _scanPops() {
    const log = this.loco.arms.sealLog;
    if (!log) return;
    for (let i = log.length - 1; i >= 0 && log[i].t > this._logT; i--) if (log[i].end === 'popHard' && this.anchors.some((x) => x.arm === log[i].a)) this.counts.popHard++;
    if (log.length) this._logT = log[log.length - 1].t;
  }

  /* Every arm's suckers go quiet (the rear pair a step later), the wraps end, then the launch: a swim, a step off, or a crawl. */
  _startLeave(d, why = 'desire') {
    const L = this.loco, k = this.knobs, c = L.mantle.centroid(this._c);
    if (!k.leave) { this._end(why); return; }
    this._ungesture();
    this._footCurl(true);
    this.state = 'leave'; this.leaveT = 0; this.desire = d;
    this.lastLeave = { why, t0: L.time, launchT: null, backstop: false, by: this._leaveBy(d, why, c) };
    L.perchHold = false;
    this.counts.leaves++;
    this._drape();
  }

  /* How she leaves for desire d: a deferred swim launches; crawling over the edge tips her, so a floor place below within
     dropRange, or the slip limit, steps off; anything else crawls. */
  _leaveBy(d, why, c) {
    const k = this.knobs;
    if (this.pending) return 'swim';
    if (why === 'slip limit' || (d && k.leaveBy !== 'swim' && (k.leaveBy === 'parachute' || (d.point[1] < c[1] - 0.15 && Math.hypot(d.point[0] - c[0], d.point[2] - c[2]) <= k.dropRange)))) return 'drop';
    return 'crawl';
  }

  _leave(dt) {
    const L = this.loco, A = L.arms, k = this.knobs;
    this.leaveT += dt;
    // A new desire mid-departure drops a swim deferred for the old one and chooses its own way off.
    if (this.desire && L.desire !== this.desire) {
      this.desire = L.desire;
      if (!L.desire) return this._end('desire gone');
      if (this.pendingD !== L.desire) this.pending = null;
      this.lastLeave.by = this._leaveBy(L.desire, this.lastLeave.why, L.mantle.centroid(this._c));
    }
    const step = leavePlan(this.leaveT, A.rodKnobs?.peelTime ?? 0.2, k);
    for (let a = 0; a < L.n; a++) {
      if (REAR.has(a) && step === 'quiet') continue;
      if (A.assigned && (A.assigned[a] === null || A.assigned[a] === QUIET || A.assigned[a] === this.mine[a])) A.assigned[a] = this.mine[a] = QUIET;
    }
    if (step === 'quiet') return;
    for (const x of this.anchors) if (A.arms[x.arm].goal === x.goal) A.arms[x.arm].idle(false);
    if (step !== 'launch') return;
    this.lastLeave.launchT = L.time - this.lastLeave.t0;
    const go = this.pending, drop = this.lastLeave.by === 'drop';
    if (go || drop) this._count();
    this.pending = null;
    this._end('left');
    if (drop) this._stepOff(); else go?.();
  }

  /* Off the nearest edge, leaning toward the desire's place, or downhill without one. */
  _stepOff() {
    const L = this.loco, A = L.arms, c = L.mantle.centroid([0, 0, 0]), d = L.desire;
    let tx = d ? d.point[0] - c[0] : this.down?.[0] ?? this.n[0], tz = d ? d.point[2] - c[2] : this.down?.[2] ?? this.n[2];
    const tl = Math.hypot(tx, tz) || 1;
    A.sdf.unfocus?.();
    const e = edgeDir((x, y, z, o) => A.sdf.distance(x, y, z, o), c, LAND_KNOBS.touchH, [tx / tl, 0, tz / tl]);
    if (!e) { if (this.lastLeave) this.lastLeave.drop = 'no edge'; return; }
    // The thrust's budget and the landing reach past the edge's measured distance, never under 30 cm.
    const dx = e[0], dz = e[2], push = Math.max(0.3, e[3] + 0.05), x = c[0] + dx * (push + 0.05), z = c[2] + dz * (push + 0.05), floor = A.phys?.terrain?.field?.sample?.(x, z) ?? 0;
    const f = dropCourse([x, c[1], z], floor, PARA_KNOBS);
    this._fall = { dir: [dx, 0, dz], bear: [dx, dz], push, land: f.land, down: f.down, y0: c[1] };
    const r = this.jet.start({ guide: this.dropGuide, kind: 'swim', speed: 0.1, urgency: 0, reason: 'drop', stopAtWalls: false, meters: push });
    if (r === true) this.counts.drops++;
    if (this.lastLeave) this.lastLeave.drop = r;
  }

  /* True if the perch holds the swim's launch; it calls launch() once her anchors have let go. */
  defer(launch) {
    if (!this.active || !this.knobs.leave) return false;
    this.pending = launch; this.pendingD = this.loco.desire;
    if (this.state !== 'leave') this._startLeave(this.loco.desire);
    else if (this.lastLeave) this.lastLeave.by = 'swim';
    return true;
  }

  /* Any seal still on at a launch is the swim's per-thrust release to pull off: its backstop. */
  _launched() {
    if (this.lastLeave && this.lastLeave.launchT === null) this.lastLeave.launchT = this.loco.time - this.lastLeave.t0;
    this._count();
    this._end('launched');
  }

  _count() {
    const L = this.loco, A = L.arms;
    let held = false;
    for (let a = 0; a < L.n; a++) if (A.rods?.[a]?.rod?.nSeals > 0) held = true;
    if (held) { this.counts.backstop++; if (this.lastLeave) this.lastLeave.backstop = true; }
    this.counts.launches++;
  }

  _free(a) {
    const A = this.loco.arms, arm = A.arms[a], x = this.anchors.find((y) => y.arm === a);
    if (x && arm.goal === x.goal) arm.idle(false);
    if (A.owner?.[a] === 'mode' && !this.jet.owned?.[a]) A.unclaim(a, 'mode');
    if (A.assigned && A.assigned[a] === this.mine[a] && this.mine[a] !== null) A.assigned[a] = null;
    this.mine[a] = null;
  }

  _end(why) {
    if (this.state === 'off') return;
    const L = this.loco, A = L.arms;
    for (let a = 0; a < L.n; a++) {
      if (this.anchors.some((x) => x.arm === a) || this.mine[a]) this._free(a);
      if (this.draped[a]) { this.draped[a] = 0; A.arms[a].restAsks?.delete('perch'); }
      A.arms[a].restCurl = 0;
    }
    this.anchors.length = 0;
    this._footCurl(true);
    this.feet.fill(0);
    L.perchHold = false;
    this.state = 'off'; this.t = 0; this.leaveT = -1; this.desire = null; this.pending = null;
    this._still();
    L.perching = false;
    this.counts.ended[why] = (this.counts.ended[why] ?? 0) + 1;
  }

  /* Per anchor, the planned turn against its rod's, read where the rod lies on rock. */
  report() {
    const A = this.loco.arms, rock = A.phys?.rockwork?.field, g = this._g;
    return {
      state: this.state, feet: this.feet.reduce((s, v) => s + v, 0), slope: +this.slope.toFixed(3),
      anchors: this.anchors.map((x) => {
        const body = A.bodies[x.arm], X = body.X, rod = A.rods[x.arm]?.rod, ax = x.axis, nn = body.n ?? X.length / 3;
        // Signed about the feature's axis, over the rod's run on rock from the contact, at its farthest.
        let turn = 0, best = 0, prev = null, sealed = 0, from = Math.max(1, (A.arms[x.arm].goal?.ci ?? 1));
        for (let i = from; i < nn; i++) {
          if (rod?.sealed?.[i]) sealed++;
          const d = [X[i * 3] - X[i * 3 - 3], X[i * 3 + 1] - X[i * 3 - 2], X[i * 3 + 2] - X[i * 3 - 1]], dn = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
          d[0] -= dn * ax[0]; d[1] -= dn * ax[1]; d[2] -= dn * ax[2];
          const l = Math.hypot(d[0], d[1], d[2]), near = !rock || rock.distance(X[i * 3], X[i * 3 + 1], X[i * 3 + 2], g) < (body.rad?.[i] ?? 0.01) + 0.015;
          if (!(l > 1e-6) || !near) { if (prev) break; continue; }
          d[0] /= l; d[1] /= l; d[2] /= l;
          if (prev) { const cx = prev[1] * d[2] - prev[2] * d[1], cy = prev[2] * d[0] - prev[0] * d[2], cz = prev[0] * d[1] - prev[1] * d[0]; turn += Math.atan2(cx * ax[0] + cy * ax[1] + cz * ax[2], prev[0] * d[0] + prev[1] * d[1] + prev[2] * d[2]); best = Math.max(best, Math.abs(turn)); }
          prev = d;
        }
        turn = best;
        return { arm: x.arm, plan: +x.angle.toFixed(2), rod: +turn.toFixed(2), sealed, bear: +A.sealApplied[x.arm].toFixed(3), task: +(this.mine[x.arm]?.task ?? 0).toFixed(3) };
      }),
    };
  }

  stats() {
    const g = [...this.gripLog].sort((a, b) => a - b);
    return { ...this.counts, gripP95: g.length ? +g[Math.min(g.length - 1, Math.floor(g.length * 0.95))].toFixed(3) : null, gripN: g.length };
  }

  describe() { return this.active ? `perch: ${this.state}, ${this.feet.reduce((s, v) => s + v, 0)} feet, ${this.anchors.length} wrapped` : ''; }
}

/* Install beside the swim: loco.perchMode and the panel's dials. */
export function installPerch(loco, jet, swim) {
  const perch = new Perch(loco, jet, swim);
  loco.perchMode = perch;
  const k = perch.knobs, loc = section('loco');
  loc.add({ name: 'Perch anchoring', label: () => (k.on ? `Perch anchoring${perch.active ? `: ${perch.describe().slice(7)}` : ''}` : 'Perch anchoring: off'), run: () => { k.on = !k.on; } });
  loc.add({ name: 'Wrap fix', label: () => `Wraps: ${loco.arms?.knobs?.wrapFeedback ? 'as before, contact bends them open and drag lengthens them' : 'keep their curl'}`, run: () => { const A = loco.arms; if (!A) return; const on = !A.knobs.wrapFeedback; A.knobs.wrapFeedback = on; A.rodKnobs.relaxWraps = on; } });
  loc.add({ type: 'range', name: 'Arms close', values: [0, 1, 2], get: () => k.closeCurl, set: (v) => { k.closeCurl = v; }, label: () => `Draped arms: ${k.closeCurl ? `held close, ${k.closeCurl}× the resting curl` : 'hang as they lie'}` });
  loc.add({ type: 'range', name: 'Foot curl', values: [0, 0.5, 1, 2], get: () => k.footCurl, set: (v) => { k.footCurl = v; }, label: () => `Past a foot: ${k.footCurl ? `${k.footCurl}× the resting curl` : "the aim's bends"}` });
  loc.add({ name: 'Perch hold', label: () => `Perch hold: ${k.hold ? 'the stance, every arm' : 'feet springs only'}`, run: () => { k.hold = !k.hold; } });
  loc.add({ type: 'range', name: 'Anchor arms', values: [0, 1, 2], get: () => k.anchors, set: (v) => { k.anchors = v; }, label: () => `Anchor arms: ${k.anchors || 'auto'}` });
  loc.add({ type: 'range', name: 'Anchor grip', values: [1, 1.5, 2, 3], get: () => k.gripSafety, set: (v) => { k.gripSafety = v; }, label: () => `Anchor grip ${k.gripSafety}× her downhill weight` });
  loc.add({ type: 'range', name: 'Grip on a slip', values: [1, 2, 3], get: () => k.slipFirm, set: (v) => { k.slipFirm = v; }, label: () => `Grip on a slip ×${k.slipFirm}` });
  loc.add({ type: 'range', name: 'Wrap reach', values: [0.4, 0.6, 0.8], get: () => k.wrapReach, set: (v) => { k.wrapReach = v; }, label: () => `Wrap reach ${k.wrapReach} of the arm` });
  loc.add({ type: 'range', name: 'Wrap at least', values: [1.05, 2.09, 3.14], get: () => k.wrapMin, set: (v) => { k.wrapMin = v; }, label: () => `Wrap at least ${Math.round((k.wrapMin * 180) / Math.PI)}°` });
  loc.add({ type: 'range', name: 'Wrap at most', values: [3.14, 4.71, 6.28], get: () => k.wrapMax, set: (v) => { k.wrapMax = v; }, label: () => `Wrap at most ${Math.round((k.wrapMax * 180) / Math.PI)}°` });
  loc.add({ type: 'range', name: 'Slip watch', values: [0.01, 0.015, 0.03], get: () => k.slipSpeed, set: (v) => { k.slipSpeed = v; }, label: () => `Slip watch ${+(k.slipSpeed * 100).toFixed(1)} cm/s` });
  loc.add({ name: 'Leave by', label: () => `Leave a perch by: ${k.leaveBy}`, run: () => { k.leaveBy = k.leaveBy === 'auto' ? 'swim' : k.leaveBy === 'swim' ? 'parachute' : 'auto'; } });
  loc.add({ type: 'range', name: 'Let go over', values: [0.3, 0.6, 1], get: () => k.leaveTime, set: (v) => { k.leaveTime = v; }, label: () => `Let go over ${k.leaveTime} s` });
  return perch;
}
