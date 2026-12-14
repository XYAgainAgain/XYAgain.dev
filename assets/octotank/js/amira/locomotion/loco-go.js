import { GO_KNOBS, PURPOSE_URGENCY, goPurpose, overhangAlong, priceGo } from './loco-go-core.js';
import { TRAVEL_KNOBS, reachable, hopSpot, hopAim, clamp } from './loco-travel-core.js';
import { SWIM_KNOBS } from './swim-route-core.js';
import { PARA_KNOBS } from './loco-para-core.js';
import { ROLE } from './locomotion-core.js';
import { passageFit, tunnelRoute } from './loco-squeeze-core.js';
import { massCentroid } from './loco-swim.js';
import { TANK } from '../../config.js';
import { section } from '../../diag/panel.js';
import { clearOfRock, bodyReach } from '../../tank/rock-clear.js';

/* loco.go(target, { urgency, purpose, source, ways }): a place, a thing, or a perch spot, by the way that prices cheapest. Her eye
   goes first; a command waits to land, end a stroke, and put things down. Nothing is wired until the first call. */

const { seek: SEEK, planted: PLANTED } = ROLE;
const r2 = (v) => (Number.isFinite(v) ? +v.toFixed(2) : null);
const r3 = (v) => +(+v).toFixed(3);

export class Go {
  constructor(loco, jet) {
    this.loco = loco;
    this.jet = jet;
    this.knobs = { ...GO_KNOBS };
    this.last = null;
    this.log = [];
    this.queued = null;       // the call waiting to set off
    this.trip = null;         // a swim onto a perch, whose landing ends its desire
    this._wired = false;
    this._cm = [0, 0, 0];
  }

  _wire() {
    if (this._wired) return;
    this._wired = true;
    this._listen = (dt) => this._tick(dt);
    this._listen.reset = () => this.cancel('reset');
    this.loco.listeners.add(this._listen);
  }

  /* A goal, as a pending handle { done, desire, arrived, failed, ... } whose done resolves as loco.want's desire's does;
     with no look and no wait (a retreat) the desire itself; or why not, as a string. */
  go(target, { urgency = null, purpose = 'approach', source = 'go', ways = null } = {}) {
    const L = this.loco;
    if (!L.knobs.go) return 'getting there off';
    const t = this._resolve(target);
    if (!t) return 'no target';
    purpose = goPurpose(purpose);
    const u = clamp(Number.isFinite(urgency) ? urgency : PURPOSE_URGENCY[purpose] ?? L.knobs.wanderUrgency ?? 0.25, 0, 1);
    this._wire();
    const rec = this._record({ t: r2(L.time), target: t.point.map(r3), kind: t.spot ? 'perch' : t.kind, purpose, urgency: r2(u), source, energy: null, candidates: [], pick: null, reason: 'waiting', waited: 0, outcome: null });
    if (purpose !== 'command' && this.queued?.command) { rec.reason = 'a command is waiting'; return rec.reason; }
    if (this._probeHeld()) { rec.reason = 'held by a probe'; rec.outcome = { arrived: false, failed: rec.reason }; return rec.reason; }
    const replaced = this.queued;
    if (replaced) this._drop(replaced, 'replaced');
    let resolve;
    const h = { pending: true, raw: target, t, point: t.point, purpose, urgency: u, source, ways: Array.isArray(ways) ? ways : null, rec, t0: L.time, desire: null, arrived: false, failed: null, done: new Promise((r) => { resolve = r; }) };
    h.resolve = resolve;
    // The look leads everything she does on purpose; a retreat goes at once.
    this._look(h);
    const q = { h, command: purpose === 'command', at: L.time, lead: purpose === 'retreat' ? 0 : this.knobs.lookLead, stageAt: {}, strokesDone: false, why: null };
    this.queued = q;
    // From the call on, no new stroke starts: one begun before the first wait would outlast the command's stroke wait.
    if (q.command) L.strokesHeld = true;
    if (!(q.lead > 0) && !replaced) return this._tick() ?? h.failed ?? h;
    return h;
  }

  /* A perch spot ({ p, n, ... } from swim.pickPerch or findPerches), or anything loco.want resolves. */
  _resolve(target) {
    if (target && !Array.isArray(target) && Array.isArray(target.p) && Array.isArray(target.n)) {
      const p = [+target.p[0], +target.p[1], +target.p[2]];
      return p.every(Number.isFinite) ? { kind: 'place', entry: null, point: p, spot: target } : null;
    }
    const t = this.loco._resolve(target);
    return t ? { ...t, point: [...t.point] } : null;
  }

  _look(h) { this.loco.pose.attend(h.point); }

  _unlook(h) { const P = this.loco.pose; if (P.focus?.point === h.point) P.attend(null); }

  /* Why a queued call isn't ready to set off, or null. A command waits, each step at most its cap, on her waking, her
     landing, the strokes under way, a righting, and a reel or haul; then puts things down. Every call waits out the look. */
  _wait(q) {
    const L = this.loco, k = this.knobs, now = L.time, h = q.h;
    const held = (stage, cap, on) => {
      if (!on) return false;
      q.stageAt[stage] ??= now;
      return now - q.stageAt[stage] < cap;
    };
    if (q.command) {
      // The brain's hook: true while it wakes her (grumpily, if she slept).
      const waking = !!L.beforeCommand?.(h.raw, { purpose: h.purpose, urgency: h.urgency, source: h.source });
      if (this.queued !== q) return null;
      if (this._probeHeld()) { this._drop(q, 'held by a probe'); return null; }
      if (held('wake', k.wakeWait, waking)) return 'waking';
      if (this.jet && this.jet.phase !== 'off') {
        if (held('land', k.jetWait, true)) return 'landing first';
        this._drop(q, 'landing timeout');
        return null;
      }
      if (!q.strokesDone) {
        if (held('stroke', k.strokeWait, this._stroking())) { L.strokesHeld = true; return 'finishing a stroke'; }
        q.strokesDone = true;
        L.strokesHeld = false;
        L._finish(false, 'replaced');
      }
      if (held('right', k.rightWait, !!L.flipped)) return 'righting';
      if (held('carry', k.carryWait, this._reeling())) return 'bringing in what she holds';
    }
    if (L.time - q.at < q.lead) return 'looking';
    return null;
  }

  _probeHeld() { return this.loco.hold && !this.loco.holdBy && (!this.jet || this.jet.phase === 'off'); }

  _stroking() {
    const L = this.loco;
    for (let a = 0; a < L.n; a++) if (L.role[a] === SEEK || L.role[a] === PLANTED) return true;
    return false;
  }

  _reeling() { return !!this.loco.carryMode?.job.some((j) => j && (j.kind === 'reel' || j.kind === 'haul')); }

  _putDown(q) {
    const L = this.loco, A = L.arms, C = L.carryMode;
    let n = 0;
    if (C) for (let i = 0; i < C.job.length; i++) if (C.job[i]) { C.letGo(i); n++; }
    for (let a = 0; a < (A.episodes?.length ?? 0); a++) if (A.episodes[a]?.h && A.dropToy?.(a, 'put down')) n++;
    if (n) q.h.rec.putDown = n;
  }

  _tick() {
    const q = this.queued, L = this.loco;
    if (!q) return;
    if (!L.knobs.go) return this.cancel('getting there off');
    if (this._probeHeld()) return this._drop(q, 'held by a probe');
    if (q.h.t.entry && !L._entryPoint(q.h.t.entry, q.h.point).every(Number.isFinite)) return this._drop(q, 'lost target');
    // Wander would start a trip between the call and the launch.
    const W = L.wander;
    if (W) W.next = Math.max(W.next, W.time + 0.5);
    q.why = this._wait(q);
    if (this.queued !== q || q.why) return;
    if (q.command) this._putDown(q);
    if (this.queued !== q) return;
    this.queued = null;
    L.strokesHeld = false;
    return this._launch(q.h);
  }

  /* The queued call, dropped: its handle resolves with `why`. */
  cancel(why = 'cancelled') {
    if (this.queued) this._drop(this.queued, why);
  }

  _drop(q, why) {
    if (this.queued === q) this.queued = null;
    this.loco.strokesHeld = false;
    this._unlook(q.h);
    q.h.rec.outcome = { arrived: false, failed: why };
    this._settle(q.h, { arrived: false, failed: why, t: r3(this.loco.time - q.h.t0), source: q.h.source });
  }

  _settle(h, r) {
    if (!h.pending) return;
    h.pending = false;
    h.arrived = !!r.arrived; h.failed = r.failed ?? null;
    h.resolve(r);
  }

  /* Prices every way there from where she stands, starts the cheapest, and records why. The desire, or null. */
  _launch(h) {
    const L = this.loco, rec = h.rec;
    rec.waited = r2(L.time - h.t0);
    const g = this._gather(h);
    const price = priceGo(g.input, g.speeds, this.knobs, g.tk), best = price.best;
    const failed = g.input.perch && !L.perchMode?.on ? 'perching off' : g.input.perch && g.perch?.kind !== 'top' ? 'no top' : best ? null : 'no way there';
    Object.assign(rec, {
      energy: r2(g.input.energy), surface: g.input.surface, flat: r2(g.input.flat), rise: r2(g.input.rise),
      candidates: price.rows.map((r) => ({ means: r.means, label: r.label, cost: r.ok ? r2(r.cost) : null, t: r2(r.t), ok: r.ok, why: r.why })),
      pick: failed ? null : best.label, reason: failed && best ? failed : price.reason,
    });
    if (failed) {
      this._unlook(h);
      rec.outcome = { arrived: false, failed };
      this._settle(h, { arrived: false, failed, t: r3(L.time - h.t0), source: h.source });
      return null;
    }
    const d = L.want(h.t.spot ? h.point : h.raw, { urgency: h.urgency, source: h.source });
    if (!d) {
      this._unlook(h);
      rec.outcome = { arrived: false, failed: 'no target' };
      this._settle(h, { arrived: false, failed: 'no target', t: 0, source: h.source });
      return null;
    }
    if (h.t.spot) d.perch = h.t.spot;
    if (g.input.perch) d.goPerch = g.perch;
    if (best.means === 'squeeze' && g.via) d.via = g.via;
    // Her look moves onto the desire's point, which _finish clears by identity.
    if (L.pose.focus?.point === h.point) L.pose.attend(d.point);
    h.desire = d;
    d.goFinish = (r) => {
      if (this.trip?.d === d) this.trip = null;
      rec.outcome = { arrived: r.arrived, failed: r.failed, t: r.t, perched: r.arrived && !!L.perchMode?.active };
      this._settle(h, { ...r, t: r3(L.time - h.t0) });
    };
    // A live toggle can disable the finish hook while the desire is still running.
    d.done.then((r) => { if (h.pending) { d.goFinish(r); d.goFinish = null; } });
    let r = true;
    if (best.means === 'swim') {
      if (d.goPerch) this.trip = { d };
      r = L.swimMode.start(g.swim.plan, { speed: g.swim.speed, reason: h.source, d, refused: (why) => this._refused(h, d, price, why) });
    } else if (best.means === 'hop') {
      const hop = L.hopMode, tk = g.tk;
      r = hop?.on ? hop.start(g.hop.spot, { speed: tk.hopSpeed, reason: h.source }) : this.jet.start({ to: g.hop.aim, speed: tk.hopSpeed, urgency: 1, reason: h.source, meters: g.hop.meters });
    }
    if (r !== true) this._refused(h, d, price, r);
    return d;
  }

  /* A launch refused at once or once a perch let go: the desire is crawled when a crawling way gets there. */
  _refused(h, d, price, why) {
    const L = this.loco, crawl = price.rows.find((r) => r.ok && r.means !== 'swim' && r.means !== 'hop');
    if (this.trip?.d === d) this.trip = null;
    h.rec.refused = String(why);
    h.rec.pick = crawl ? `${crawl.label} (${h.rec.pick} refused: ${why})` : null;
    if (!crawl && L.desire === d) L._finish(false, 'no way there');
  }

  /* Everything priceGo reads, and the plan that launches each way. */
  _gather(h) {
    const L = this.loco, k = this.knobs, jet = this.jet, tk = L.wander?.travel?.knobs ?? TRAVEL_KNOBS;
    const S = L.swimMode?.ensure() ? L.swimMode : null, sk = S?.knobs ?? SWIM_KNOBS;
    const t = h.t, p = h.point, spot = t.spot ?? null;
    if (t.entry) L._entryPoint(t.entry, p);
    const c = L.c, cm = massCentroid(L.mantle, this._cm), e = clamp(+(L.getEnergy?.() ?? 0.5) || 0, 0, 1), u = h.urgency;
    const flat = Math.hypot(p[0] - c[0], p[2] - c[2]), foot = Math.max(0, cm[1] - PARA_KNOBS.restH);
    const at = S ? S.surfaceAt(spot?.p ?? p) : null, y = at ? at.p[1] : p[1];
    // Rock too steep for a top and too shallow for a face reads as no surface: climbed at, as a click without go tries.
    const surface = spot ? 'top' : at?.kind === 'top' ? (y >= sk.minY ? 'top' : 'floor') : at?.kind === 'face' || y > foot + k.faceRise ? 'face' : 'floor';
    const perch = !!spot || (surface === 'top' && t.kind === 'place');
    const rise = Math.max(0, y - Math.max(0.05, foot)), drop = Math.max(0, foot - Math.max(0, y));
    const input = { flat, rise, drop, y, urgency: u, energy: e, debt: jet?.debt.debt ?? 0, surface, perch, reach: reachable(p, TANK, tk), blocked: false, route: null, lift: Math.max(cm[1], y), start: cm[1], swim: null, hop: 'no hops', squeeze: null, ways: h.ways };
    const speeds = { crawlCalm: L.knobs.speedCalm, crawlHurried: L.knobs.speedHurried, swimCalm: sk.speedCalm, swimFast: sk.speedRestless, launch: sk.launchT, settle: sk.settleT, swimDebt: jet?.k.swimDebt ?? 0.3, jetMeters: jet?.k.jetMeters ?? 3 };
    const out = { input, speeds, tk, swim: null, hop: null, via: null, perch: at };
    const phys = L.arms.phys, reach = this._reach ??= bodyReach(L.mantle);
    const trip = L.tripMode;
    if (trip && S) input.blocked = !trip.clear(c, at ? trip.lift(at) : [p[0], Math.max(p[1], S.body.girth), p[2]]);
    if (S?.on && at) {
      const o = S.offer({ point: p, perch: spot }, e, u, false);
      if (o?.routed && Number.isFinite(o.flatR)) input.route = { flat: o.flatR };
      if (o && surface === 'face') {
        // A face's foot: the floor out from it, swum to when far, then climbed from.
        const f = [at.p[0] + at.n[0] * k.footWall, 0, at.p[2] + at.n[2] * k.footWall], ft = S.surfaceAt(f), ready = S.ready();
        const far = Math.hypot(f[0] - c[0], f[2] - c[2]);
        const ok = ready !== true ? ready : !ft || ft.kind !== 'top' ? 'no foot' : far < k.swimFloorMin ? 'short' : !clearOfRock(phys, f, reach) ? 'foot in rock' : true;
        const r = ok === true ? S.route(cm, ft.a) : null;
        input.swim = { ok: ok === true && !r ? 'no route' : ok, length: r?.length ?? null, foot: true };
        if (r) out.swim = { plan: { target: { ...ft, kind: 'floor' }, route: r }, speed: S.speedAt(u) };
      } else if (o && (o.routed || o.lift >= tk.swimRise)) {
        input.swim = { ok: o.ready === true && !o.plan ? 'no route' : o.ready, length: o.length, share: o.share };
        if (o.plan) out.swim = { plan: perch ? { ...o.plan, target: at } : o.plan, speed: o.speed };
      } else if (o) {
        // An open floor trip: Swim.offer routes only off the floor, so a long one is routed here.
        const ok = o.ready !== true ? o.ready : !perch && flat < k.swimFloorMin ? 'short' : true;
        const r = ok === true ? S.route(cm, at.a) : null;
        input.swim = { ok: ok === true && !r ? 'no route' : ok, length: r?.length ?? null };
        if (r) out.swim = { plan: { target: perch ? at : { ...at, kind: 'floor' }, route: r }, speed: S.speedAt(u) };
      }
    }
    const hop = L.hopMode, tr = L.wander?.travel;
    if (hop && tr && e >= tk.leapMin && flat >= k.hopMin && !perch && cm[1] < tk.swimRise) {
      const panel = L.wander.panelX == null ? null : { x: L.wander.panelX, t: L.wander.panelT };
      const spotH = hopSpot(p, TANK, tk, [0, 0, 0], panel);
      let can = tr.canHop();
      if (can === true && S?.hopBlocked(spotH)) can = 'blocked';
      if (can === true && S && L.tripMode?.on && hop.on && hop.clearTop(cm, spotH) === null) can = 'course meets rock';
      if (can === true && !clearOfRock(phys, spotH, reach)) can = 'landing in rock';
      input.hop = can;
      if (can === true) { const aim = [0, 0, 0]; hopAim(c, p, L.mantle.knobs.damping, TANK, tk, aim, panel); out.hop = { spot: spotH, aim, meters: Math.hypot(aim[0] - c[0], aim[1] - c[1], aim[2] - c[2]) }; }
    } else input.hop = !hop ? 'no hops' : !tr ? 'no chooser' : e < tk.leapMin ? 'calm' : flat < k.hopMin ? 'short' : perch ? 'perch' : 'off the floor';
    const rock = phys.rockwork?.field;
    if (rock && input.blocked && !input.route) input.overhang = overhangAlong(c, p, reach, rock, k.overhangY);
    this._squeeze(input, out, c, p);
    return out;
  }

  // Across the divider the slot; through the rock, a fitted passage whose far mouth is the target's side.
  _squeeze(input, out, c, p) {
    const L = this.loco, W = L.wander;
    if (W && W.panelX != null) {
      if ((Math.sign(c[0] - W.panelX) || -1) !== (Math.sign(p[0] - W.panelX) || -1)) input.squeeze = { ok: true, slot: true };
      return;
    }
    const sq = L.modes.get('squeeze');
    if (!sq?.passages?.length || !L.knobs.tunnels) return;
    for (const P of sq.passages) {
      if (!tunnelRoute(c, p, P, sq.k)) continue;
      const fit = passageFit(P, sq.section, sq.k);
      input.squeeze = { ok: fit.fits ? true : `too small: ${fit.why}`, via: P };
      if (fit.fits) { out.via = P; return; }
    }
  }

  /* Shift: no waiting, no choosing. A queued command goes, a thrust ends into its glide, and she crawls there hurried.
     The brain's hook wakes her; only its wait is skipped. */
  override(p) {
    const L = this.loco;
    L.beforeCommand?.(p, { purpose: 'command', urgency: 0.9, source: 'click' });
    this.cancel('replaced');
    if (this.jet?.phase === 'thrust') this.jet.stop('overridden');
    const d = L.want(p, { urgency: 0.9, source: 'click' });
    this._record({ t: r2(L.time), target: p.map(r3), kind: 'place', purpose: 'command', urgency: 0.9, source: 'click', energy: null, candidates: [], pick: d ? 'crawl' : null, reason: 'Shift: crawl at once', waited: 0, outcome: null });
    return d;
  }

  _record(rec) {
    this.last = rec;
    this.log.push(rec);
    if (this.log.length > this.knobs.ring) this.log.shift();
    return rec;
  }

  label() { return this.loco.knobs.go ? 'Getting there: chooses the way' : 'Getting there: off (clicks as before)'; }

  /* The panel's line: what a queued call waits on, or the last choice's ways and costs. */
  describe() {
    const q = this.queued, R = this.last;
    if (!this.loco.knobs.go) return 'off';
    if (q) return `${q.h.purpose} waiting: ${q.why ?? 'looking'}`;
    if (!R) return '–';
    const ways = R.candidates.map((c) => `${c.label} ${c.ok ? c.cost : c.why}`).join(' · ');
    return `${R.pick ?? 'none'} (${R.purpose})  ${ways || R.reason}`;
  }
}

/* loco.go and the brain's hooks: getEnergy (0–1, low preferring the crawl) and beforeCommand (true while it wakes her). */
export function installGo(loco, jet) {
  loco.knobs.go ??= true;
  const go = new Go(loco, jet);
  loco.goMode = go;
  loco.go = (t, o) => go.go(t, o);
  Object.defineProperty(loco, 'goLast', { get: () => go.last, configurable: true });
  Object.defineProperty(loco, 'goLog', { get: () => go.log, configurable: true });
  loco.getEnergy = () => loco.wander?.travel?.energy.value ?? 0.5;
  loco.beforeCommand = null;
  const loc = section('loco');
  loc.add({ name: 'Getting there', label: () => go.label(), run: () => { if (loco.knobs.go) go.cancel('getting there off'); loco.knobs.go = !loco.knobs.go; } });
  loc.add({ name: 'Why that way', label: () => `Why: ${go.last ? `${go.last.pick ?? 'none'}, ${go.last.reason}` : '–'}`, run: () => console.log('go', go.last) });
  return go;
}
