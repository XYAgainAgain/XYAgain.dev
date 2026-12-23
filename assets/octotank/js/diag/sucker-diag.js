import { section } from './sections.js';


export class SuckerDiag {
  constructor(arms, { loco = null, name = (e) => arms.records._name(e) } = {}) {
    this.arms = arms;
    this.loco = loco;
    this.name = name;
    this._ends = 0;
    this._at = -1;
    this.rate = 0;
    this._controls();
  }

  _controls() {
    const A = this.arms, k = A.rodKnobs, L = A.reflexes.latchKnobs, seals = A._anyRod && !A.shadow;
    const group = section('suckers');
    const range = (name, values, get, set, format, disabled = false) => {
      group.add({ type: 'range', name, values, get, set, disabled, label: () => `${name} ${format(get())}` });
    };
    const seconds = (v) => `${v} s`, centimeters = (v) => `${Math.round(v * 100)} cm`, times = (v) => `${v}×`;
    group.add({ key: '0', name: 'Grabby seals', switch: 'grabby', on: () => !!k.grabby,
      label: () => `Grabby seals: ${k.grabby ? 'on' : 'off'}`, run: () => { k.grabby = !k.grabby; }, disabled: !seals });
    range('Seal beat', [0.25, 0.5, 1], () => k.sealBeat, (v) => { k.sealBeat = v; k.sealBeatSd = v / 2; }, seconds, !seals);
    range('Draw in a beat', [1, 2, 3], () => k.beatLift, (v) => { k.beatLift = v; }, times, !seals);
    range('Seal rest', [0.1, 0.25, 0.5], () => k.sealRest, (v) => { k.sealRest = v; }, seconds, !seals);
    range('Pop stretch', [1.3, 1.5, 1.8], () => k.popStretch, (v) => { k.popStretch = v; }, times, !seals);
    group.add({ key: '\\', name: 'Latch', switch: 'latch', on: () => !!L.latch, label: () => `Latch: ${L.latch ? 'on' : 'off'}`, run: () => { L.latch = !L.latch; } });
    range('Stings to latch', [2, 3], () => L.stings, (v) => { L.stings = v; }, (v) => `${v} stings`);
    range('Latch hold', [20, 45, 90], () => L.hold, (v) => { L.hold = v; }, seconds);
    range('Berth', [0.03, 0.06, 0.1], () => L.berth, (v) => { L.berth = v; }, centimeters);
    const S = A.stash.knobs;
    range('Stash berth', [0, 0.02, 0.04, 0.06], () => S.berth, (v) => { S.berth = v; }, centimeters);
    if (this.loco) {
      const lk = this.loco.knobs;
      group.add({ key: ']', name: 'Firm stations', switch: 'firm', on: () => !!lk.stationFirm,
        label: () => `Firm stations: ${lk.stationFirm ? 'on' : 'off'}`, run: () => { lk.stationFirm = !lk.stationFirm; } });
      range('Station slip', [0.15, 0.25, 0.4], () => lk.stationSlip, (v) => { lk.stationSlip = v; }, centimeters);
    }
  }

  describe() {
    const A = this.arms, k = A.rodKnobs, lines = [], s = A.sealStats, E = A.sealEnds;
    if (A._anyRod && !A.shadow && k.seals) {
      let total = 0;
      for (const v of Object.values(E)) total += v;
      if (total < this._ends) this._at = -1;
      if (this._at >= 0 && A.time > this._at) this.rate += ((total - this._ends) / (A.time - this._at) - this.rate) * 0.3;
      this._ends = total; this._at = A.time;
      const top = Object.entries(E).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([w, v]) => `${w} ${Math.round((v / Math.max(1, total)) * 100)}%`).join(', ');
      lines.push(`Seals    ${s.live} held   ${this.rate.toFixed(1)} let go/s (${top || '–'})   stretch ×${s.stretch.toFixed(2)}, max ×${s.stretchMax.toFixed(2)}${k.grace && k.peel ? `, anatomical ×${(s.anat ?? 1).toFixed(2)}` : ''}   pops ${s.pops}${s.popHard ? ` (hard ${s.popHard})` : ''}${k.grabby ? '' : '   grabby off'}`);
      if (k.grace) {
        const tag = ['–', 't', 'F'], n = (v) => (v >= 10 ? v.toFixed(0) : v.toFixed(2));
        lines.push(`Grace    ${A.rods.map((r, a) => (r ? `${a}${tag[A.sealIntent[a]]} ${n(A.sealApplied[a])}/${n(A.sealBudget[a])}` : `${a} –`)).join('  ')}   N borne/budget`);
      } else lines.push('Grace    off: every seal at full strength');
      if (k.grace && k.peel) {
        const peel = (a) => { const st = A.seals[a]; let p = 0; for (let j = 0; j < A.S; j++) if (st.kind[j] && (st.pKind[j] || st.pAt[j] === st.pAt[j])) p++; return p; };
        lines.push(`Peel     ${A.rods.map((r, a) => (r ? `${a}${peel(a) ? ` ${peel(a)}p` : ''} ${A.sealStrain[a] ? A.sealStrain[a].toFixed(2) : '–'}/${A.sealAnat[a].toFixed(2)}${A.relaxing[a] ? ' r' : ''}` : `${a} –`)).join('  ')}   peeling, strain/anatomical`);
      }
    }
    const R = A.reflexes, list = R.latch.list(R._latchList ??= []), L = R.latchKnobs;
    const on = list.map((e) => { const m = R.latch.m.get(e); return `${this.name(e)} ${Math.max(0, L.hold - (A.time - m.last)).toFixed(0)} s`; });
    lines.push(`Latch    ${L.latch ? (on.length ? `keeping ${Math.round(L.berth * 100)} cm off ${on.join(', ')}` : 'none') : 'off'}   trips ${R.latch.trips}`);
    const S = A.stash, kept = S.list.map((b) => this.name(b.entry));
    lines.push(`Stash    ${S.knobs.berth > 0 ? (kept.length ? `keeping ${Math.round(S.knobs.berth * 100)} cm off ${kept.join(', ')}` : 'none') : 'off'}`);
    return lines;
  }
}
