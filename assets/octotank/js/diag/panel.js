import { list as scenarioList, isRunning, onRegister } from './scenarios.js';
import { TANK_TABS, BENCH_TABS } from './panel-layout.js';


const FRAMES = 120;
const STORE = 'octotank.panel.v2';
// Preserved by Back to Defaults and excluded from the change count.
const KEPT = ['seed', 'bench'];

const queued = [];
let attach = null;

/* Queues controls before panel creation; unknown IDs go to the last tab. */
export function section(id) {
  const api = { add(action) { if (attach) attach(id, action); else queued.push([id, action]); return api; } };
  return api;
}

const hintOf = (key) => (key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key);
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const load = () => { try { return plain(JSON.parse(localStorage.getItem(STORE))); } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* storage blocked */ } };
const tag = (name, props = {}, ...kids) => { const e = Object.assign(document.createElement(name), props); e.append(...kids); return e; };
let rowIds = 0;

/* Longitudinal muscle groups are ordered from the sucker side. */
function muscleLine(arms) {
  let best = null, most = -1;
  for (const arm of arms.arms) { if (!arm.act) continue; let s = 0; for (const v of arm.act) s += v; if (s > most) { most = s; best = arm; } }
  if (!best) return 'Muscles  on';
  const S = best.n - 1, A = best.act, peak = (g) => { let m = 0; for (let j = 0; j < S; j++) m = Math.max(m, A[g * S + j]); return m.toFixed(2); };
  let brace = 1;
  for (let j = 0; j < S; j++) brace = Math.max(brace, best.mus.bendStiff[j]);
  return `Muscles  arm ${best.index}   T ${peak(0)}   L ${peak(1)} ${peak(2)} ${peak(3)} ${peak(4)}   O ${peak(5)} ${peak(6)}   braced ×${brace.toFixed(2)}`;
}

const eventText = (e, arm = true) => `${arm ? `${e.arm} ` : ''}${e.kind === 'label' ? `→ ${e.text}` : `${e.kind}${e.text ? ` ${e.text}` : ''}`}${e.count > 1 ? ` ×${e.count}` : ''}`;

export function createPanel({ el, readout, controls, ctx, tank, toys, seed, say, params = new URLSearchParams(), switchInfo = {}, benchSwitchInfo = {}, switched = {} }) {
  const { phys, mantle, arms, pose } = ctx;
  const loco = ctx.loco, bench = ctx.bench ?? null;
  const gaps = new Float32Array(FRAMES);
  let gapCount = 0, lastFrame = 0, textAt = 0, breathDepth = mantle.knobs?.breathDepth || 0.035, lastExhale = 0, inhaling = false;
  // Paused frames use `acts` to detect actions that may move the body.
  const state = { paused: false, acts: 0 };
  const DRIVES = ['force', 'pin', 'free'];
  const stored = load();
  stored.open = plain(stored.open);
  const remember = () => save(stored);
  // The summary click sees the old open state. Programmatic opens leave preferences alone.
  const keepOpen = (d, id) => d.querySelector(':scope > summary')?.addEventListener('click', () => { stored.open[id] = !d.open; remember(); });

  let head = el.querySelector('.panel-head'), legend = el.querySelector('#panel-keys'), strip = el.querySelector('#panel-strip');
  if (!head) el.prepend(head = tag('div', { className: 'panel-head' }));
  if (!strip) head.after(strip = tag('p', { id: 'panel-strip' }));
  if (!legend) strip.after(legend = tag('div', { id: 'panel-keys', hidden: true }));
  let fps = head.querySelector('.panel-fps-value');
  if (!fps) head.append(tag('span', { className: 'panel-fps' }, tag('abbr', { title: 'Frames per second', textContent: 'FPS' }), ' ', fps = tag('span', { className: 'panel-fps-value', textContent: '–' })));
  const pausedMark = head.querySelector('.panel-paused') ?? head.appendChild(tag('span', { className: 'panel-paused', textContent: 'PAUSED', hidden: true }));
  const changedButton = head.querySelector('.panel-changed') ?? head.appendChild(tag('button', { type: 'button', className: 'btn panel-changed', hidden: true }));
  const readoutBox = readout.closest('details');

  let tablist = el.querySelector('[role="tablist"]');
  if (!tablist) {
    controls.before(tablist = tag('div', { className: 'panel-tabs' }));
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', 'Panel sections');
  }
  const where = new Map();
  let active = null, ready = false;
  const tabs = (bench ? BENCH_TABS : TANK_TABS).map((L, index) => {
    const tab = tag('button', { type: 'button', id: `panel-tab-${L.id}`, textContent: L.title, hidden: true, tabIndex: -1 });
    const pane = tag('div', { id: `panel-pane-${L.id}`, hidden: true });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', 'false');
    tab.setAttribute('aria-controls', pane.id);
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', tab.id);
    tablist.append(tab);
    controls.append(pane);
    const t = { id: L.id, tab, pane, index, readout: L.readout, switches: !!L.switches };
    L.groups.forEach(([id, title, open], rank) => where.set(id, { t, title, open, rank }));
    return t;
  });
  const last = tabs[tabs.length - 1];
  const brainTab = tabs.find((t) => t.id === 'brain'), switchTab = tabs.find((t) => t.switches);
  const brainDiag = tank.brain ? ctx.brainDiag ?? null : null;
  const select = (t, focus = false) => {
    for (const x of tabs) {
      const on = x === t;
      x.tab.setAttribute('aria-selected', String(on));
      x.tab.tabIndex = on ? 0 : -1;
      x.pane.hidden = !on;
    }
    active = t;
    if (brainDiag && t === brainTab && !el.classList.contains('collapsed')) brainDiag.update();
    if (focus) t.tab.focus();
  };
  const choose = (t, focus) => { select(t, focus); stored.tab = t.id; remember(); };
  for (const t of tabs) t.tab.addEventListener('click', () => choose(t));
  tablist.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const shown = tabs.filter((x) => !x.tab.hidden), i = shown.findIndex((x) => x.tab === ev.target);
    const next = i < 0 ? undefined : { ArrowRight: i + 1, ArrowLeft: i - 1 + shown.length, Home: 0, End: shown.length - 1 }[ev.key];
    if (next === undefined) return;
    ev.preventDefault();
    choose(shown[next % shown.length], true);
  });

  const setHidden = (on) => {
    el.classList.toggle('collapsed', on); stored.hidden = on; remember();
    if (!on && brainDiag && active === brainTab) brainDiag.update();
  };
  const setLegend = (on) => { legend.hidden = !on; legendAction.button?.setAttribute('aria-expanded', String(on)); };

  const legendAction = { key: '?', name: 'Key legend', label: () => (legend.hidden ? 'Keys' : 'Hide keys'), run: () => setLegend(legend.hidden) };
  const headActions = [
    { key: 'h', name: 'Hide panel', label: () => (el.classList.contains('collapsed') ? 'Show panel' : 'Hide panel'), run: () => setHidden(!el.classList.contains('collapsed')) },
    legendAction,
  ];

  const groups = new Map();
  const rankOf = (node) => (node.dataset.section ? where.get(node.dataset.section)?.rank ?? Infinity : -1);
  const place = (t, node) => t.pane.insertBefore(node, [...t.pane.children].find((c) => rankOf(c) > rankOf(node)) ?? null);
  const groupFor = (id) => {
    let g = groups.get(id);
    if (g) return g;
    const spot = where.get(id) ?? { t: last, title: `Unsorted: ${id}`, open: false, rank: Infinity };
    const details = tag('details', { className: 'sec', open: stored.open[id] ?? spot.open });
    details.dataset.section = id;
    const summary = tag('summary', { textContent: spot.title }), box = tag('div', { className: spot.t.switches ? 'sw-rows' : 'row' });
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', spot.title);
    details.append(summary, box);
    keepOpen(details, id);
    place(spot.t, details);
    g = { id, title: spot.title, t: spot.t, rank: spot.rank, details, summary, box, actions: [], scen: [], rows: [], changed: 0 };
    groups.set(id, g);
    return g;
  };
  const ordered = () => [...groups.values()].sort((x, y) => x.t.index - y.t.index || x.rank - y.rank);
  /* Restore the saved tab when late controls make it visible. */
  const tidy = () => {
    for (const g of groups.values()) g.details.hidden = g.t.switches ? !g.rows.some((r) => !r.el.hidden) && !(g.id === 'sw-setup' && alsoSet.length) : !g.box.childElementCount;
    for (const t of tabs) {
      const was = t.tab.hidden;
      t.tab.hidden = ![...t.pane.children].some((c) => c.localName === 'details' && !c.hidden);
      if (ready && was && !t.tab.hidden && (!active || t.id === stored.tab)) select(t);
    }
    if (ready && active?.tab.hidden) { const t = tabs.find((x) => !x.tab.hidden); if (t) select(t); }
  };

  const keys = new Map();
  const all = () => [...headActions, ...ordered().flatMap((g) => [...g.actions, ...g.scen])];
  const relabel = () => {
    for (const a of all()) {
      if (a.inRow || !a.button) continue;
      if (a.type === 'range') {
        const value = a.get(), text = a.label();
        const index = a.values.reduce((best, v, i) => Math.abs(v - value) < Math.abs(a.values[best] - value) ? i : best, 0);
        a.button.value = index;
        a.button.setAttribute('aria-valuetext', text);
        a.caption.textContent = text;
        continue;
      }
      const text = a.label();
      if (a.button.dataset.text === text) continue;
      a.button.dataset.text = text;
      a.button.firstChild.textContent = text;
    }
  };
  const kbd = () => { const k = tag('kbd', { hidden: true }); k.setAttribute('aria-hidden', 'true'); return k; };
  const control = (a) => {
    if (a.type === 'range') {
      const input = tag('input', { type: 'range', min: 0, max: a.values.length - 1, step: 1, disabled: !!a.disabled });
      input.setAttribute('aria-label', a.name);
      input.addEventListener('input', () => { const value = a.values[Number(input.value)]; fire(a, () => a.set(value), value); });
      a.button = input;
      a.caption = tag('span');
      a.el = tag('label', { className: 'btn' }, a.caption, input);
    } else {
      const b = tag('button', { type: 'button', className: 'btn' }, tag('span'), a.kbd = kbd());
      if (a.disabled) { b.disabled = true; b.title = 'not built yet'; }
      b.addEventListener('click', () => fire(a));
      a.button = a.el = b;
    }
    if (a.hint) a.el.title = a.hint;
    return a.el;
  };

  const info = bench ? { ...Object.fromEntries(Object.entries(switchInfo).filter(([, i]) => where.has(i.group))), ...benchSwitchInfo } : Object.fromEntries(Object.entries(switchInfo).filter(([k, i]) => !(i.group === 'sw-setup' && k in benchSwitchInfo)));
  const inert = !Object.keys(info).length;
  const rowsByKey = new Map();
  const covering = (key) => Object.entries(info).find(([, i]) => i.covers?.includes(key));
  const pickable = (row, v) => row.info.pick?.some(([p]) => p === v);
  // Pick tuple item 3 is a URL alias.
  const urlPick = (key, pick) => { const v = params.get(key) ?? ''; return pick.find(([, , alias]) => alias === v)?.[0] ?? v; };
  const read = (row) => {
    const { key, info: i, action: a } = row;
    if (key === 'seed') return { value: String(seed), def: String(seed) };
    if (i.shown) { const v = params.get(key); return { value: v, def: null }; }
    if (i.pick) { const v = row.kind === 'live' ? a.value() ?? '' : urlPick(key, i.pick); return { value: v, def: '' }; }
    let on;
    if (row.kind !== 'reload') on = !!a.on();
    else if (i.state) { try { on = !!i.state(switched); } catch { on = undefined; } }
    if (on === undefined) {
      const v = params.get(key), cover = covering(key);
      on = 'on' in i ? v === i.on : v !== (i.off ?? '0') && !(cover && params.get(cover[0]) === (cover[1].off ?? '0'));
    }
    return { value: on, def: row.def ?? !('on' in i) };
  };
  const toUrl = (row, value) => {
    if (row.info.pick) return value || null;
    if (value === !('on' in row.info)) return null;
    return value ? row.info.on : row.info.off ?? '0';
  };
  const go = (q) => location.assign(`${location.pathname}${String(q) ? `?${q}` : ''}${location.hash}`);
  /* Split covering keys before changing a child and preserve the current seed. */
  const written = (row, value) => {
    const q = new URLSearchParams(location.search), cover = covering(row.key);
    if (cover && q.get(cover[0]) === (cover[1].off ?? '0')) { q.delete(cover[0]); for (const k of cover[1].covers) q.set(k, info[k]?.off ?? '0'); }
    const v = toUrl(row, value);
    if (v == null) q.delete(row.key); else q.set(row.key, v);
    if (!q.has('seed')) q.set('seed', String(seed));
    return q;
  };
  const liveUrl = (row) => {
    const q = written(row, read(row).value);
    history.replaceState(history.state, '', `${location.pathname}${String(q) ? `?${q}` : ''}${location.hash}`);
  };
  const rowText = (row) => (row.action && !row.key ? row.action.rowLabel ?? row.action.label() : row.info.label);
  const renderRow = (row) => {
    const { key, info: i, action: a } = row;
    row.kind = !a ? 'reload' : !key ? 'live only' : a.disabled || !(i.pick ? a.value && a.pick : a.on) ? 'reload' : 'live';
    const id = `sw-row-${++rowIds}`, label = tag('label', { className: 'sw-label', htmlFor: id, textContent: rowText(row) });
    const parts = [label];
    let lead = tag('span');
    row.input = row.output = null;
    if (key === 'seed') {
      const fresh = tag('button', { type: 'button', className: 'btn', textContent: 'New Seed' });
      fresh.addEventListener('click', () => { const q = new URLSearchParams(location.search); q.delete('seed'); go(q); });
      parts.push(tag('output', { id, textContent: String(seed) }), fresh);
    } else if (i.shown || (i.pick && !pickable(row, read(row).value))) {
      parts.push(row.output = tag('output', { id }));
    } else if (i.pick) {
      row.input = tag('select', { id }, ...i.pick.map(([v, text]) => tag('option', { value: v, textContent: text })));
      row.input.addEventListener('change', () => {
        const v = row.input.value;
        if (row.kind === 'live') fire(a, () => a.pick(v), v); else go(written(row, v));
      });
      parts.push(row.input);
    } else {
      lead = row.input = tag('input', { type: 'checkbox', id, disabled: row.kind === 'live only' && !!a.disabled });
      row.input.addEventListener('change', () => {
        if (row.kind === 'reload') go(written(row, row.input.checked));
        else if (!a.disabled) {
          const value = row.input.checked;
          fire(a, () => { if (!!a.on() !== value) a.run(); }, value);
        }
      });
    }
    row.label = label;
    if (key) parts.push(tag('code', { className: 'sw-key', textContent: `?${key}` }));
    if (row.kind !== 'live' && key !== 'seed' && !i.shown) parts.push(tag('span', { className: 'sw-tag', textContent: row.kind === 'reload' ? 'reloads' : 'live only' }));
    if (a) { a.kbd = kbd(); a.button = row.input; parts.push(a.kbd); }
    parts.push(row.mark = tag('span', { className: 'sw-mark', textContent: 'changed', hidden: true }));
    row.el.replaceChildren(lead, tag('div', { className: 'sw-body' }, ...parts));
    row.el.title = i.hint ?? a?.hint ?? '';
  };
  const newRow = (group, key, i, action = null) => {
    const row = { key, info: i, action, el: tag('div', { className: 'sw-row' }), group: groupFor(group), depth: 0 };
    if (action) { action.inRow = row; if (!key) row.def = !!action.on(); }
    renderRow(row);
    row.group.rows.push(row);
    return row;
  };
  if (switchTab) {
    const bar = tag('div', { className: 'sw-bar' });
    const reset = tag('button', { type: 'button', className: 'btn', textContent: 'Back to Defaults' });
    reset.addEventListener('click', () => {
      const now = new URLSearchParams(location.search), q = new URLSearchParams();
      for (const k of KEPT) if (now.has(k)) q.set(k, now.get(k));
      go(q);
    });
    bar.append(reset);
    switchTab.pane.prepend(bar);
    switchTab.reset = reset;
    for (const [key, i] of Object.entries(info)) if (i.row !== false && where.get(i.group)?.t === switchTab) rowsByKey.set(key, newRow(i.group, key, i));
    for (const g of groups.values()) {
      const kids = (r) => g.rows.filter((c) => c.info.needs === r.key);
      const walk = (r, depth) => { r.depth = depth; r.el.style.setProperty('--depth', depth); return [r, ...kids(r).flatMap((c) => walk(c, depth + 1))]; };
      g.rows = g.rows.filter((r) => !g.rows.some((p) => p.key === r.info.needs)).flatMap((r) => walk(r, 0));
      g.box.append(...g.rows.map((r) => r.el));
    }
  }
  const covers = new Set(Object.entries(info).filter(([, i]) => i.covers?.some((c) => rowsByKey.has(c))).map(([k]) => k));
  const alsoSet = inert ? [] : [...new Set(params.keys())].filter((k) => !rowsByKey.has(k) && !covers.has(k)).map((k) => `${k}=${params.get(k)}`);
  if (alsoSet.length && switchTab) {
    const g = groupFor('sw-setup');
    g.box.append(tag('p', { className: 'sw-also' }, 'Also Set by the URL: ', ...alsoSet.flatMap((s, n) => [n ? ' ' : '', tag('code', { textContent: s })])));
  }

  const refreshRows = () => {
    let total = 0;
    const on = new Map();
    for (const row of rowsByKey.values()) on.set(row.key, read(row).value);
    const parentOff = (key, seen = new Set()) => {
      if (!rowsByKey.has(key) || seen.has(key)) return false;
      seen.add(key);
      return on.get(key) === false || parentOff(rowsByKey.get(key).info.needs, seen);
    };
    for (const g of groups.values()) {
      if (!g.t.switches) continue;
      let changed = g.id === 'sw-setup' ? alsoSet.length : 0, shown = 0;
      for (const row of g.rows) {
        const { value, def } = read(row), kept = KEPT.includes(row.key);
        row.el.hidden = row.info.shown && row.key !== 'seed' && value == null;
        if (row.el.hidden) continue;
        shown++;
        const diff = !kept && value !== def;
        if (diff) changed++;
        row.mark.hidden = !diff;
        row.el.classList.toggle('sw-dim', parentOff(row.info.needs));
        if (row.output) row.output.textContent = value ?? '';
        else if (row.input?.type === 'checkbox') row.input.checked = !!value;
        else if (row.input && row.input.value !== value) row.input.value = value;
        if (row.action && !row.key) { const text = rowText(row); if (row.label.textContent !== text) row.label.textContent = text; }
      }
      total += changed;
      g.summary.textContent = `${g.title} (${shown}${changed ? `, ${changed} changed` : ''})`;
      if (changed && !g.changed) g.details.open = true;
      g.changed = changed;
    }
    changedButton.hidden = !total;
    changedButton.textContent = `${total} switch${total === 1 ? '' : 'es'} changed`;
    if (switchTab?.reset) switchTab.reset.disabled = !total;
  };
  changedButton.addEventListener('click', () => { setHidden(false); if (switchTab && !switchTab.tab.hidden) choose(switchTab); });

  const showPaused = () => { pausedMark.hidden = !state.paused; };
  const fire = (a, act = a.run, value) => {
    const apply = (record) => {
      act.call(a);
      if (record && value === undefined) record.value = a.value?.() ?? a.on?.() ?? a.label();
      state.acts++;
      if (a.inRow?.kind === 'live') liveUrl(a.inRow);
      relabel();
      refreshRows();
      showPaused();
    };
    if (headActions.includes(a) || a.immediate || !ctx.commands) apply();
    else ctx.commands.send({ kind: 'control', name: a.switch ?? a.name, value }, apply, { preview: true, merge: a.type === 'range' ? a : null });
  };

  /* The first enabled claimant keeps a shortcut clash. */
  const rebind = () => {
    keys.clear();
    const clashes = [];
    for (const a of all()) {
      if (a.type === 'range' || !a.kbd) { a.bound = null; continue; }
      const k = a.key && !a.disabled ? String(a.key).toLowerCase() : null, other = k && keys.get(k);
      if (other) clashes.push(`${hintOf(k)}: ${other.name}, not ${a.name}`);
      if (!k || other) { a.kbd.hidden = true; a.button?.removeAttribute('aria-keyshortcuts'); a.bound = null; continue; }
      keys.set(k, a);
      a.bound = k;
      a.kbd.hidden = false;
      a.kbd.textContent = hintOf(k);
      a.button?.setAttribute('aria-keyshortcuts', k === '?' ? 'Shift+?' : hintOf(k));
    }
    const lists = [['Panel', headActions], ...ordered().map((g) => [g.title, [...g.actions, ...g.scen]])];
    legend.replaceChildren(tag('p', { className: 'keys-title', textContent: 'Keys' }), ...lists.filter(([, as]) => as.some((a) => a.bound)).map(([title, as]) => tag('dl', {},
      tag('dt', { textContent: title }),
      tag('dd', {}, ...as.filter((a) => a.bound).map((a) => tag('span', {}, tag('kbd', { textContent: hintOf(a.bound) }), ` ${a.name}`))))),
    ...(clashes.length ? [tag('dl', {}, tag('dt', { textContent: 'Clashes' }), tag('dd', {}, ...clashes.map((c) => tag('span', { textContent: c }))))] : []));
  };

  const add = (id, a, quiet) => {
    a.name ??= a.label();
    a.home = where.get(id)?.t ?? last;
    a.immediate ??= ['show', 'camera', 'rock-look', 'rock-light', 'lights', 'shadows', 'water-look'].includes(id) || info[a.switch]?.group === 'sw-view';
    statusActions.push(a);
    const row = a.switch && rowsByKey.get(a.switch), spot = a.row && where.get(a.row);
    if (row) {
      row.action = a;
      a.inRow = row;
      row.group.actions.push(a);
      renderRow(row);
    } else if (spot?.t === switchTab && !a.switch && a.on) {
      const r = newRow(a.row, null, { label: a.name }, a);
      r.group.actions.push(a);
      r.group.box.append(r.el);
    } else {
      const g = groupFor(id);
      g.actions.push(a);
      const scenEl = g.scen[0]?.el;
      g.box.insertBefore(control(a), scenEl?.parentNode === g.box ? scenEl : null);
    }
    if (!quiet) { tidy(); rebind(); relabel(); refreshRows(); }
  };
  const statusActions = [];

  const dial = (name, key, values, unit) => ({ type: 'range', name, values, get: () => loco.knobs[key], set: (v) => { loco.knobs[key] = v; }, label: () => `${name} ${loco.knobs[key]}${unit}` });
  const flip = (knob) => () => { loco.knobs[knob] = !loco.knobs[knob]; };
  const builtIns = [
    ['sim', { key: ' ', immediate: true, name: 'Pause', label: () => (state.paused ? 'Resume' : 'Pause'), run: () => { state.paused = !state.paused; ctx.commands?.pause(state.paused); } }],
    ['sim', { key: 'r', immediate: true, name: 'Reload', label: () => 'Reload', run: () => location.reload() }],
    ...(ctx.snails ? [['sim', { name: 'Spawn snail', label: () => 'Spawn snail', run: () => { const s = ctx.snails.spawn({ force: true }); say(s ? `spawned ${s.id} on ${s.surface} (${ctx.snails.list.length})` : 'max snails reached'); } }]] : []),
    ...(loco ? [['sim', { key: 'w', name: 'Wander', switch: 'wander', on: () => !!loco.knobs.wander, label: () => (loco.knobs.wander ? 'Wander: on' : 'Wander: off'), run: flip('wander') }]] : []),
    ...(!bench ? [['poke', { key: 't', name: 'Tip her', label: () => 'Tip her', run: () => { mantle.tip(1.2); arms?.handReset(); } }]] : []),
    ...(loco ? [['poke', { name: 'Flip her', label: () => 'Flip her', run: () => { mantle.tip(2.9); arms?.handReset(); } }]] : []),
    ['poke', { key: 'a', name: 'Reach toys', label: () => 'Reach toys', run: () => arms.reachNearestToys(toys) }],
    ['poke', { key: 'l', name: 'Look at a toy', label: () => 'Look at a toy', run: () => ctx.attention?.lookAndReach(), disabled: !ctx.attention }],
    ['poke', { key: 'i', name: 'Arms idle', label: () => 'Arms idle', run: () => arms.idle() }],
    ['poke', { key: 'f', name: 'Fetch held', label: () => 'Fetch held', run: () => arms.fetchHolding() }],
    ['poke', { key: 'g', name: 'Grip/let go', label: () => (arms.episodes.some((e) => e?.commanded) ? 'Let go' : 'Grip/let go'), run: () => say(`grip: ${arms.toggleGrip()}`) }],
    ['poke', { key: 'z', name: 'Resting/awake', label: () => (arms.resting ? 'Arms: resting' : 'Arms: awake'), run: () => { arms.resting = !arms.resting; } }],
    ['show', { key: 's', name: 'Suckers', label: () => (tank.suckerView?.visible ? 'Suckers: shown' : 'Suckers: hidden'), run: () => { if (tank.suckerView) tank.suckerView.visible = !tank.suckerView.visible; } }],
    ['show', { key: 'c', name: 'Capsules', switch: 'capsules', on: () => !!tank.armView?.capsules, label: () => (tank.armView?.capsules ? 'Capsules: shown' : 'Capsules: hidden'), run: () => { if (tank.armView) tank.armView.capsules = !tank.armView.capsules; } }],
    ['show', { key: 'd', name: 'Density tint', label: () => (ctx.water?.knobs.tint ? 'Density tint: on' : 'Density tint: off'), run: () => ctx.water?.setTint(!ctx.water.knobs.tint) }],
    ['rod', { key: 'e', name: 'Muscles', switch: 'muscle', on: () => !!arms.knobs.muscle, label: () => (arms.knobs.muscle ? 'Muscles: on' : 'Muscles: off'), run: () => { arms.knobs.muscle = arms.knobs.muscle ? 0 : 1; } }],
    ['aim', { type: 'range', name: 'Held toy off her skin', values: [-1, 0, 0.004, 0.008, 0.015], get: () => arms.knobs.toyBodyClear, set: (v) => { arms.knobs.toyBodyClear = v; }, label: () => (arms.knobs.toyBodyClear < 0 ? 'Held toy off her skin: off' : `Held toy off her skin ${Math.round(arms.knobs.toyBodyClear * 1000)} mm`) }],
    ...(!bench ? [
      ['body', {
        key: 'm', name: 'Drive mode', switch: 'drive', label: () => `Drive: ${mantle.drive}`,
        value: () => (mantle.drive === 'force' ? '' : mantle.drive), pick: (v) => mantle.setDrive(v || 'force'),
        run: () => mantle.setDrive(DRIVES[(DRIVES.indexOf(mantle.drive) + 1) % DRIVES.length]),
      }],
      ['body', {
        key: 'b', name: 'Breathing', row: 'sw-body', on: () => mantle.knobs.breathDepth > 0, rowLabel: 'Breathing', label: () => `Breathing: ${mantle.knobs.breathDepth > 0 ? 'on' : 'off'}`,
        run: () => {
          if (mantle.knobs.breathDepth > 0) { breathDepth = mantle.knobs.breathDepth; mantle.knobs.breathDepth = 0; }
          else mantle.knobs.breathDepth = breathDepth;
        },
      }],
      ['body', { type: 'range', name: 'Water she drags', values: [0, 0.5, 1, 2, 4], get: () => mantle.knobs.addedMass, set: (v) => { mantle.knobs.addedMass = v; }, label: () => `Water she drags ${mantle.knobs.addedMass}× her mass` }],
      ['body', { type: 'range', name: 'Water on her turning', values: [0, 2, 5, 10, 20], get: () => mantle.knobs.addedSpin, set: (v) => { mantle.knobs.addedSpin = v; }, label: () => `Water on her turning ${mantle.knobs.addedSpin}×` }],
    ] : []),
    ...(loco ? [
      ['righting', { name: 'Righting', row: 'sw-move', on: () => !!loco.knobs.rightOn, rowLabel: 'Righting reflex', label: () => `Righting: ${loco.knobs.rightOn ? 'on' : 'off'}`, run: flip('rightOn') }],
      ...[
        ['Righting pull', 'rightN', [0, 0.6, 1.2, 2, 3], ' N'], ['Righting from', 'rightDot', [0, 0.17, 0.34, 0.5], ''],
        ['Righting done at', 'rightDone', [0.7, 0.85, 0.95], ''], ['Righting after', 'rightAfter', [0, 0.25, 0.5, 1], ' s'],
        ['Righting reach', 'rightReach', [0.02, 0.04, 0.06, 0.1], ' m'], ['Righting ramp', 'rightRamp', [0, 1.5, 3, 6], ' s'],
        ['Righting tries another way', 'rightSwap', [1.5, 3, 5], ' s'], ['Righting gives up', 'rightMax', [6, 12, 20], ' s'],
        ['Righting rests', 'rightRest', [2, 4, 8], ' s'], ['Righting near a surface', 'rightNear', [0.08, 0.12, 0.16], ' m'],
        ['Righting below', 'rightHigh', [0.2, 0.3, 0.4], ' m'], ['Righting lets a lean be after', 'rightStill', [0.75, 1.5, 3], ' s'],
        ['Righting waits while she rises at', 'rightRise', [0.15, 0.3, 0.6, 10], ' /s'], ['Righting lets a hold go every', 'rightLetGo', [0, 0.1, 0.2], ' s'],
        ['Righting eases off over', 'rightFade', [0, 0.2, 0.4, 0.8], ' s'],
      ].map((d) => ['righting', dial(...d)]),
      ['recruit', { name: 'Recruit', switch: 'recruit', on: () => !!loco.knobs.recruit, label: () => (loco.knobs.recruit ? 'Recruit: on' : 'Recruit: off'), run: flip('recruit') }],
      ...[
        ['Recruit every', 'recruitEvery', [0.1, 0.25, 0.5, 1], ' s'], ['Incumbent bonus', 'keepBonus', [0, 0.1, 0.2, 0.4], ''],
        ['Tenure', 'tenureMin', [0, 0.5, 1, 2], ' s'], ['Resume within', 'resumeWindow', [0.5, 1, 2, 4], ' s'],
        ['Stroke stagger', 'strokeStagger', [0, 0.075, 0.15, 0.3], ' s'], ['Stroke jitter', 'recruitJitter', [0, 0.05, 0.1, 0.2], ' s'],
        ['Pool initiative', 'restInitiative', [0.2, 0.4, 0.7, 1], ''], ['Feelers', 'feelers', [0, 1, 2, 3], ''],
        ['Break past', 'breakSalience', [0.4, 0.6, 0.8, 1.01], ''], ['Break lasts', 'breakMax', [1, 2, 3, 5], ' s'],
        ['Breaks a minute', 'breakRate', [0, 1, 2, 4], ''], ['Break reach holds', 'breakHold', [0, 0.25, 0.5, 1], ' s'],
      ].map((d) => ['recruit', dial(...d)]),
      ['strokes', { type: 'range', name: 'Stroke lets go at', values: [0, 1.35, 1.4, 1.45], get: () => loco.knobs.strokeSpan, set: (v) => { loco.knobs.strokeSpan = v; }, label: () => (loco.knobs.strokeSpan > 0 ? `Stroke lets go at ${loco.knobs.strokeSpan}×` : 'Stroke lets go at: the pop') }],
      ['strokes', { type: 'range', name: 'Stroke fade', values: [0, 0.1, 0.2, 0.3, 0.5], get: () => loco.knobs.strokeFade, set: (v) => { loco.knobs.strokeFade = v; }, label: () => (loco.knobs.strokeFade > 0 ? `Stroke fade ${loco.knobs.strokeFade} s` : 'Stroke fade: off') }],
      ['strokes', { name: 'Rest quiet', row: 'sw-move', on: () => !!loco.knobs.restQuiet, rowLabel: 'Resting arms stay quiet', label: () => `Rest quiet: ${loco.knobs.restQuiet ? 'on' : 'off'}`, run: flip('restQuiet') }],
      ['strokes', { name: 'Turns on her feet', row: 'sw-rest', on: () => !!loco.knobs.feetCouple, rowLabel: 'Turns on her feet', label: () => `Turns on her feet: ${loco.knobs.feetCouple ? 'on' : 'off'}`, run: flip('feetCouple') }],
      ['strokes', dial('Feet turn rate', 'feetRate', [0.25, 0.5, 1, 2], ' rad/s')],
      ['strokes', dial('Feet turn gain', 'feetGain', [0.5, 1, 2, 4], ' per second')],
    ] : []),
  ];

  head.append(...headActions.map(control));
  legendAction.button.setAttribute('aria-controls', legend.id || (legend.id = 'panel-keys'));
  legendAction.button.setAttribute('aria-expanded', 'false');
  for (const [id, a] of builtIns) add(id, a, true);
  for (const [id, a] of queued.splice(0)) add(id, a, true);
  attach = add;

  /* Rebuild on registry changes to include late scenario registrations. */
  const built = new Map();
  const syncScenarios = () => {
    if (!loco && !bench) return;
    const keyed = groupFor('scenarios'), unkeyed = groupFor('checks'), focused = document.activeElement;
    const focusedName = [...keyed.scen, ...unkeyed.scen].find((a) => a.button === focused)?.sc.name;
    const scs = scenarioList().filter((sc) => !!sc.bench === !!bench && (!sc.world || sc.world === ctx.world)).sort((x, y) => (x.key ? 0 : 1) - (y.key ? 0 : 1) || String(x.key ?? '').localeCompare(String(y.key ?? '')));
    const scen = scs.map((sc) => {
      const prev = built.get(sc.name);
      if (prev?.sc === sc) return prev;
      const a = {
        sc, immediate: true, key: sc.key, name: sc.label, disabled: !sc.run, label: () => (isRunning() === sc.name ? `${sc.label}…` : sc.label),
        run: async () => {
          if (!sc.run || isRunning()) return;
          say(`${sc.label}: running`);
          try { const r = await tank.scenario(sc.name); console.log(sc.name, r); say(`${sc.label}: ${r.passed ? 'PASS' : r.passed === false ? 'FAIL' : 'done'}${r.note ? ` (${r.note})` : ''}`); }
          catch (err) { say(`${sc.label}: ${err.message}`); }
        },
      };
      control(a);
      built.set(sc.name, a);
      return a;
    });
    for (const [g, list] of [[keyed, scen.filter((a) => a.key)], [unkeyed, scen.filter((a) => !a.key)]]) {
      g.scen = list;
      g.box.replaceChildren(...g.actions.map((a) => a.el), ...list.map((a) => a.el));
    }
    tidy();
    rebind();
    relabel();
    // Restore focus after replacing scenario buttons.
    const target = focusedName ? built.get(focusedName)?.button : focused;
    if (target?.isConnected && target !== document.activeElement) target.focus();
  };
  let syncQueued = false;
  onRegister(() => { if (!syncQueued) { syncQueued = true; queueMicrotask(() => { syncQueued = false; syncScenarios(); }); } });
  syncScenarios();

  if (brainTab && brainDiag) {
    brainDiag.mount(brainTab.pane);
    for (const node of [...brainTab.pane.children].sort((x, y) => rankOf(x) - rankOf(y))) brainTab.pane.append(node);
  }
  for (const d of el.querySelectorAll('details[data-section]:not(.sec)')) {
    const id = d.dataset.section;
    d.open = stored.open[id] ?? where.get(id)?.open ?? d.open;
    keepOpen(d, id);
  }
  if (stored.hidden) el.classList.add('collapsed');
  refreshRows();
  tidy();
  const first = tabs.find((t) => t.id === stored.tab && !t.tab.hidden) ?? tabs.find((t) => !t.tab.hidden);
  if (first) select(first);
  ready = true;
  rebind();
  relabel();

  addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || ev.isComposing) return;
    // Leave modified movement input alone; `?` may require Shift.
    if (ev.shiftKey && ev.key !== '?') return;
    const t = ev.target instanceof Element ? ev.target : null;
    if (t && (t.isContentEditable || t.closest('input:not([type="checkbox"]), textarea, select'))) return;
    const a = keys.get(ev.key.toLowerCase());
    if (!a || a.disabled) return;
    // Focused buttons, summaries, and inputs handle Space natively.
    if (ev.key === ' ' && t?.closest('button, summary, input')) return;
    ev.preventDefault();
    fire(a);
  });

  const deg = (r) => `${Math.round((r * 180) / Math.PI)}°`;
  const suckerText = (r) => `${Math.round(r.share * 100)}%${r.holds ? ` ${r.hard ? 'HARD ' : ''}${r.holds}` : r.tastes ? ` ~${r.tastes}` : ''}`;
  const lines = (f) => ({
    render: () => `Render   frame ${f.mean.toFixed(1)} ms   p95 ${f.p95.toFixed(1)}`,
    physics: () => `Physics  step ${f.s.mean.toFixed(2)} ms   p95 ${f.s.p95.toFixed(2)}   dropped ${phys.dropped.toFixed(2)} s`,
    script: () => `Script   tick ${f.s.js.mean.toFixed(2)} ms   p95 ${f.s.js.p95.toFixed(2)}   arms ${f.am.mean.toFixed(2)}`,
    'bench-physics': () => `Physics  step ${f.s.mean.toFixed(2)} ms   p95 ${f.s.p95.toFixed(2)}   tick ${f.s.js.mean.toFixed(2)} ms   arms ${f.am.mean.toFixed(2)}`,
    body: () => { const h = mantle.health(); return `Body     volume ${h.volume.toFixed(2)}   strain ${h.strainMax.toFixed(2)}   tilt ${deg(h.tilt)}${h.nan ? `   NaN ${h.nan}` : ''}`; },
    heading: () => `Heading  ${deg(pose.yaw)}${pose.turning ? ', turning' : ''}   breath ${mantle.knobs.breathDepth > 0 ? `${Math.round(mantle.pace?.rate ?? mantle.knobs.breathRate)}/min, breathing ${inhaling ? 'in' : 'out'}` : 'held'}`,
    attend: () => `Attend   ${ctx.attention?.describe() ?? '–'}`,
    brain: () => ctx.brain?.describe() ?? [],
    gait: () => `Gait     ${loco ? `${loco.describe()}   ${loco.stats().mean.toFixed(3)} ms` : '–'}`,
    assign: () => `Assign   ${loco ? loco.describeAssign() : '–'}`,
    go: () => `Go       ${loco?.goMode ? loco.goMode.describe() : '–'}`,
    arms: () => `Arms     ${arms.records.state.map((r, i) => `${i} ${r.label}`).join('  ')}`,
    // Assignments have a separate line so frequent updates leave room for other events.
    events: () => `Events   ${arms.records.recent(-1, 24).filter((e) => e.kind !== 'assign').slice(-3).map((e) => eventText(e)).join('  ·  ') || '–'}`,
    muscles: () => (arms.knobs.muscle ? muscleLine(arms) : []),
    rods: () => ctx.rods?.describe() ?? [],
    'sucker-lines': () => ctx.suckers?.describe() ?? [],
    suckers: () => `Suckers  ${arms.suckerReport().map((r, i) => `${i} ${suckerText(r)}`).join('  ')}`,
    tasted: () => `Tasted   ${arms.lastTaste ? `arm ${arms.lastTaste.arm} seg ${arms.lastTaste.seg} ${arms.lastTaste.taste} (${arms.lastTaste.tag})  salience ${arms.lastTaste.salience.toFixed(2)}${arms.lastTaste.idle ? '  idle' : ''}   ${arms.tastes.length} touching` : '–'}`,
    water: () => `Water    ${ctx.water?.enabled ? `on, surface ${ctx.water.knobs.surfaceY} m, ${(f.s.water?.mean ?? 0).toFixed(3)} ms` : 'off (?water=0)'}${ctx.water?.knobs.tint ? '   tint: pale = floats or near neutral, darker = denser' : ''}`,
    snails: () => (ctx.snails ? `Snails   ${ctx.snails.describe()}` : []),
    bench: () => bench.describe(),
    arm: () => { const rec = arms.records.state[f.slot]; return `Arm      ${rec.label}${rec.reason ? ` (${rec.reason})` : ''}${arms.resting ? ', resting' : ''}`; },
    'bench-events': () => `Events   ${arms.records.recent(f.slot, 3).map((e) => eventText(e, false)).join('  ·  ') || '–'}`,
    'bench-suckers': () => `Suckers  ${arms.suckerReport().map(suckerText).join('  ')}`,
  });

  return {
    state,
    add: (id, action) => add(id, action),
    keys: () => new Map([...keys].map(([k, a]) => [k, a.name])),
    show(id) {
      const d = groups.get(id)?.details ?? [...el.querySelectorAll('details[data-section]')].find((x) => x.dataset.section === id);
      const t = d && tabs.find((x) => x.pane.contains(d));
      if (!t) return false;
      setHidden(false);
      choose(t);
      d.open = true;
      return true;
    },
    /* Call once per drawn frame. */
    frame(now) {
      if (lastFrame) gaps[gapCount++ % FRAMES] = now - lastFrame;
      lastFrame = now;
      if (mantle.exhale !== lastExhale) { inhaling = mantle.exhale < lastExhale; lastExhale = mantle.exhale; }
      if (now < textAt) return;
      textAt = now + 250;
      const n = Math.min(gapCount, FRAMES), sorted = Array.from(gaps.subarray(0, n)).sort((x, y) => x - y);
      const mean = n ? sorted.reduce((x, y) => x + y, 0) / n : 0, p95 = n ? sorted[Math.min(n - 1, Math.floor(n * 0.95))] : 0;
      fps.textContent = mean ? String(Math.round(1000 / mean)) : '–';
      showPaused();
      refreshRows();
      if (brainDiag) {
        if (!el.classList.contains('collapsed') && active === brainTab) brainDiag.update();
        else brainDiag.track();
      }
      if (el.classList.contains('collapsed')) return;
      relabel();
      const backend = document.documentElement.dataset.backend ?? '?';
      strip.textContent = bench ? `${backend} · seed ${seed} · bench, arm ${bench.index}` : `${backend} · seed ${seed} · ${ctx.world} · ${mantle.shell.count} verts · ${mantle.drive} drive`;
      const status = statusActions.filter((a) => a.status && a.home === active);
      if (readoutBox) readoutBox.hidden = !active || (!active.readout.length && !status.length);
      if (!active || (readoutBox && (readoutBox.hidden || !readoutBox.open))) return;
      const f = { mean, p95, s: phys.stats(), am: arms.stats(), slot: bench ? Math.max(0, arms.slotOf(bench.index)) : 0 }, L = lines(f);
      const out = active.readout.flatMap((id) => L[id]?.() ?? []);
      for (const a of status) { const text = a.status(); if (text) out.push(`${a.name.padEnd(8)} ${text}`); }
      readout.textContent = out.join('\n');
    },
  };
}
