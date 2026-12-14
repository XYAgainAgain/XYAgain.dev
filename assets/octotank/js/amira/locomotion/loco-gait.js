import { ROLE_NAMES, wrap, wantPushers, crowd, capFor, yawTerm } from './locomotion-core.js';
import { IDLE, SEEK, PLANTED, RECOVER, STATION, BUSY, COOL } from './loco-recruit.js';
import { ANCHOR, FEEL } from './loco-stance.js';

export function _arms(dt) {
  const k = this.knobs, m = this.mantle, A = this.arms, d = this.desire, st = this.state, pose = this.pose;
  m.wetIdle = !d && !Number.isFinite(pose.command);
  const widen = this.phase >= 1, helpMin = widen ? k.helpMin / 2 : k.helpMin, urgency = d ? d.urgency : 0;
  let active = 0;
  for (let a = 0; a < this.n; a++) if (this.role[a] === SEEK || this.role[a] === PLANTED) active++;
  const want = wantPushers(urgency, k), crowdF = crowd(active, want, k.crowdFall);
  const up = m.up(this._f3), level = up[1] > 0.7;
  const eYaw = level ? wrap(pose.yawCmd - pose.yaw) : 0;
  const band = pose.knobs?.deadband ?? 0.3, turning = Math.abs(eYaw) > band * 0.3;
  // Standing, she turns only when told to (pose.command), on stations planted from the arms sealed on the floor;
  // attention and the idle drift leave the turning to her eyes, which keeps a resting body still.
  this._calmT = turning && (!k.stationCalmCmd || Number.isFinite(pose.command)) ? 0 : this._calmT + dt;
  if (!d && level && Number.isFinite(pose.command) && Math.abs(eYaw) > band * 0.3 && this.canPlant) { if (this.anchorDown() > 0) this.stanceOn = false; }
  // The stance: with nowhere to go and nothing planted, each patch holds where she settled, until a stroke plants.
  if ((d ? st.planted > 0 : st.stations > 0) || this.perching) this.stanceOn = false;
  else if (!this.stanceOn && !d && !this.flipped && this.settleT >= k.stanceSettle) {
    for (let a = 0; a < this.n; a++) m.rootWorld(a, this._p3), this.stanceP.set(this._p3, a * 3);
    this.stanceOn = true;
    this._yield = k.restBrace && this._braceBore;
  }
  // A stance formed out of a brace takes on the weight her bracing arms bore, and lets it down as they would.
  if (!this.stanceOn) this._yield = false;
  else if (this._yield && k.restBrace && k.stanceYield > 0) this._yieldStance(dt);
  if (k.recruit) { this._modeTasks(); this._recruit(d, helpMin); }
  let planted = 0, seeking = 0, stations = 0;
  // Only a commanded turn, on the stations it planted for the job, still turns her through their springs.
  const onFeet = k.feetCouple && (!!d || !Number.isFinite(pose.command));
  const ride = d?.source === 'squeeze' || !!this.modes.get('squeeze')?.carries?.(this, d);
  const perchHold = this.perching && this.perchHold && k.stanceFrame && !!m.armFrame;
  const rm = this.rightMode, righting = !!rm && (rm.on || rm.fadeT < rm.k.rightFade);
  if (righting) this._stood = false; else if (this.stanceOn) this._stood = true;
  // At rest with no stance and nothing to turn her, her arms brace her; an eye's turn with no command never moves her body.
  const brace = k.restBrace && !!A.restBrace && this._canBrace() && !d && !this.stanceOn && !this.perching && !righting && !this.flipped && !Number.isFinite(pose.command) && !(st.stations > 0);
  if (!k.restBrace) this._braceBore = false;
  const still = k.restBrace ? this._braceRoles(brace, dt) : false;
  for (let a = 0; a < this.n; a++) {
    const arm = A.arms[a], g = arm.goal, mine = !!g && g.loco === this;
    let role = this.role[a];
    this.roleT[a] += dt;
    if (g && !mine) {
      if (role !== BUSY) { if (role === PLANTED || role === STATION) st.releases.taken++; this._set(a, BUSY); }
    } else if (A.episodes?.[a]?.h) {
      // A grip outranks a stroke: whatever this arm was doing for her gait, it lets go.
      if (role !== BUSY) { if (mine) this._release(a, 'taken'); this._set(a, BUSY); }
    } else if (role === BUSY) this._set(a, IDLE);
    else if ((role === SEEK || role === PLANTED || role === STATION) && !mine) {
      st.releases.taken++;
      this._set(a, role === SEEK ? COOL : RECOVER);
    }
    role = this.role[a];
    if (role === IDLE && this.perching) { /* the perch mode plants her feet */ }
    else if (role === IDLE) {
      if (!k.recruit) this._idle(a, dt, d, helpMin, crowdF, widen);
      else { this._ready(a, dt, d, helpMin, active); if (this.role[a] === SEEK) active++; }
    }
    else if (role === SEEK) this._seek(a, d);
    else if (role === PLANTED) this._planted(a, dt, d, helpMin);
    else if (role === STATION) this._station(a, d, dt, turning);
    else if (role === RECOVER) {
      const arm2 = A.arms[a], top = Math.max(0, this.anchorSeg[a]);
      let rested = true;
      for (let j = 0; j <= top; j++) if (arm2.lam[j] > 1 + k.recoverTol) { rested = false; break; }
      if ((rested && !this._fading(a)) || this.roleT[a] >= k.recoverMax) this._set(a, IDLE);
    } else if (role === COOL && this.roleT[a] >= k.seekCool) this._set(a, IDLE);
    role = this.role[a];
    const part = brace ? this._braceArm(a, role, still) : 0;
    const springy = role === PLANTED || role === STATION, fading = this._fading(a);
    m.armMode[a] = springy ? 1 : 0;
    if (springy) {
      let cap = role === STATION ? (turning ? Math.max(k.stationN, k.turnCap) : k.stationN) : capFor(urgency, this.holdF[a], k);
      for (const mo of this._modeList) cap = mo.cap?.(this, a, cap) ?? cap;
      this._spring(a, onFeet ? 0 : eYaw, cap);
      this._fadeCap[a] = role === PLANTED ? cap : 0;
      if (role === PLANTED) planted++; else stations++;
    } else if (fading) {
      m.armMode[a] = 1;
      this._spring(a, 0, this._fadeCap[a] * (1 - this.roleT[a] / k.strokeFade));
    } else if (this.stanceOn) {
      m.armMode[a] = 1;
      m.armTarget[a * 3] = this.stanceP[a * 3]; m.armTarget[a * 3 + 1] = this.stanceP[a * 3 + 1]; m.armTarget[a * 3 + 2] = this.stanceP[a * 3 + 2];
      m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
      m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
      m.armCap[a] = k.stanceN;
      if (k.stanceFrame && m.armFrame) m.armFrame[a] = 1;
    } else if (turning && A.coupling && k.turnFreeCoupled > 0 && Number.isFinite(pose.command) && role !== BUSY && !A.episodes?.[a]?.h) {
      // A commanded turn, sharing her arms' solve: every free arm's base pushes along it too, or their drag holds her back.
      const p = m.rootWorld(a, this._p3), y = yawTerm(p[0] - this.c[0], p[2] - this.c[2], eYaw, k, this._f3);
      m.armMode[a] = 1;
      m.armTarget[a * 3] = p[0] + y[0]; m.armTarget[a * 3 + 1] = p[1]; m.armTarget[a * 3 + 2] = p[2] + y[2];
      m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
      m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
      m.armCap[a] = Math.max(k.stationN, k.turnCap) * k.turnFreeCoupled;
    } else m.armCap[a] = Infinity;
    // The stance's frame needs all eight arms, so the hold overrides a station's spring too.
    if (perchHold) {
      m.armMode[a] = 1;
      m.armTarget[a * 3] = this.stanceP[a * 3]; m.armTarget[a * 3 + 1] = this.stanceP[a * 3 + 1]; m.armTarget[a * 3 + 2] = this.stanceP[a * 3 + 2];
      m.armAxis[a * 3] = 0; m.armAxis[a * 3 + 1] = 0; m.armAxis[a * 3 + 2] = 0;
      m.armVel[a * 3] = 0; m.armVel[a * 3 + 1] = 0; m.armVel[a * 3 + 2] = 0;
      m.armCap[a] = k.stanceN; m.armFrame[a] = 1;
    }
    if (role === SEEK) seeking++;
    // An arm swinging to its next hold, and in a turn or a squeeze every arm nothing else holds, rides her (Arms.carried):
    // their swing, drag, and contact fight the motion her springs make.
    if (A.carried && role !== BUSY && !A.episodes?.[a]?.h && (role === SEEK || (turning && !brace) || ride)) A.carried[a] = 1;
    // A free arm's push back through the shared solve rocks her whole body while nothing holds her. Gripping arms, and every arm
    // before a stance forms after a landing, a roll, or a stand-down (she settles on them), stay two-way.
    if (k.restRide && this._stood && A.carried && !d && !this.stanceOn && !this.perching && !righting && role !== BUSY && !A.episodes?.[a]?.h && part !== ANCHOR) A.carried[a] = 1;
    if (part === ANCHOR) A.restBrace[a] = this.braceHeld[a] ? 2 : 1;
    else if (part === FEEL && A.carried) A.carried[a] = 1;
    st.roles[a] = fading ? 'fade' : springy || !this.stanceOn ? ROLE_NAMES[role] : 'stance';
  }
  st.planted = planted; st.seeking = seeking; st.stations = stations;
  if ((this.stanceOn && k.stanceFrame && m.armFrame) || perchHold) this._stanceGains();
  if (onFeet && planted + stations > 0 && eYaw) this._turnOnFeet(eYaw);
  if (k.recruit) { this._breaks(d, turning); this._lives(d); }
}
