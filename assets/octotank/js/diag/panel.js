import { TANK_TABS, BENCH_TABS } from './panel-layout.js';
import { takeControls } from './sections.js';
import { BrainView } from './brain-diag.js';

const FRAMES = 120;
const STORE = 'octotank.panel.v2';
// Preserved by Back to Defaults and excluded from the change count.
const KEPT = ['seed', 'bench'];

const hintOf = (key) => (key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key);
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const load = () => { try { return plain(JSON.parse(localStorage.getItem(STORE))); } catch { return {}; } };
const save = (s) => { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* storage blocked */ } };
const tag = (name, props = {}, ...kids) => { const e = Object.assign(document.createElement(name), props); e.append(...kids); return e; };
let rowIds = 0;

/* `desk` is a DeskView: the simulation's controls, scenarios, and text. `tank` holds the views. */
export function createPanel({ el, readout, controls, desk, tank, seed, say, pause = () => {}, params = new URLSearchParams() }) {
  const { about, switchInfo, benchSwitchInfo } = desk, bench = about.bench !== null;
  const gaps = new Float32Array(FRAMES);
  let gapCount = 0, lastFrame = 0, textAt = 0;
  // Paused frames use `acts` to detect actions that may move the body.
  const state = { paused: false, acts: 0, resumes: 0 };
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
  const brainView = about.brain ? new BrainView() : null, open = () => !el.classList.contains('collapsed');
  const brainShown = () => open() && active === brainTab && !!brainView?.open;
  const select = (t, focus = false) => {
    for (const x of tabs) {
      const on = x === t;
      x.tab.setAttribute('aria-selected', String(on));
      x.tab.tabIndex = on ? 0 : -1;
      x.pane.hidden = !on;
    }
    active = t;
    if (brainShown()) look();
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
    if (brainShown()) look();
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
        // An unanswered drag keeps the thumb where the hand put it.
        if (!a.waiting) a.button.value = a.values.reduce((best, v, i) => Math.abs(v - value) < Math.abs(a.values[best] - value) ? i : best, 0);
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
      input.addEventListener('input', () => fire(a, 'set', a.values[Number(input.value)]));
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

  // A bench entry without a group hides its row on the bench alone.
  const info = bench ? { ...Object.fromEntries(Object.entries(switchInfo).filter(([, i]) => where.has(i.group))), ...benchSwitchInfo } : Object.fromEntries(Object.entries(switchInfo).filter(([k, i]) => !(i.group === 'sw-setup' && benchSwitchInfo[k]?.group)));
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
    else on = desk.rows[key];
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
        if (row.kind === 'live') fire(a, 'pick', v); else go(written(row, v));
      });
      parts.push(row.input);
    } else {
      lead = row.input = tag('input', { type: 'checkbox', id, disabled: row.kind === 'live only' && !!a.disabled });
      row.input.addEventListener('change', () => {
        if (row.kind === 'reload') go(written(row, row.input.checked));
        else if (!a.disabled) fire(a, 'turn', row.input.checked);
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
        // An unanswered click keeps what the hand chose.
        else if (row.input && !row.action?.waiting) {
          if (row.input.type === 'checkbox') row.input.checked = !!value;
          else if (row.input.value !== value) row.input.value = value;
        }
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

  const statusActions = [];
  let text = {}, mean = 0, p95 = 0;
  /* Asks for the text on show; `answered` writes it. */
  const look = () => desk.look({ lines: open() && active && (!readoutBox || readoutBox.open) ? active.readout : [], brain: brainShown() });
  const write = () => {
    const backend = document.documentElement.dataset.backend ?? '?';
    strip.textContent = bench ? `${backend} · seed ${seed} · bench, arm ${about.bench}` : `${backend} · seed ${seed} · ${about.world} · ${about.verts} verts · ${desk.drive} drive`;
    const status = statusActions.filter((a) => a.status && a.home === active);
    if (readoutBox) readoutBox.hidden = !active || (!active.readout.length && !status.length);
    if (!active || (readoutBox && (readoutBox.hidden || !readoutBox.open))) return;
    const L = { ...text, render: `Render   frame ${mean.toFixed(1)} ms   p95 ${p95.toFixed(1)}` };
    const out = active.readout.flatMap((id) => L[id] ?? []);
    for (const a of status) { const line = a.status(); if (line) out.push(`${a.name.padEnd(8)} ${line}`); }
    readout.textContent = out.join('\n');
  };

  const showPaused = () => { pausedMark.hidden = !state.paused; };
  const acted = (a) => {
    state.acts++;
    if (a?.inRow?.kind === 'live') liveUrl(a.inRow);
    relabel();
    refreshRows();
    showPaused();
  };
  /* A stand-in answers later through `acted`; the page's controls work at once. */
  const fire = (a, verb = 'run', value) => {
    if (a.send) { a.send(verb, value); return; }
    if (verb === 'set') a.set(value);
    else if (verb === 'pick') a.pick(value);
    else if (verb !== 'turn' || !!a.on() !== value) a.run();
    acted(a);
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

  const builtIns = [
    ['sim', { key: ' ', name: 'Pause', label: () => (state.paused ? 'Resume' : 'Pause'), run: () => { state.paused = !state.paused; if (!state.paused) state.resumes++; pause(state.paused); } }],
    ['sim', { key: 'r', name: 'Reload', label: () => 'Reload', run: () => location.reload() }],
    ['show', { key: 's', name: 'Suckers', label: () => (tank.suckerView?.visible ? 'Suckers: shown' : 'Suckers: hidden'), run: () => { if (tank.suckerView) tank.suckerView.visible = !tank.suckerView.visible; } }],
    ['show', { key: 'c', name: 'Capsules', switch: 'capsules', on: () => !!tank.armView?.capsules, label: () => (tank.armView?.capsules ? 'Capsules: shown' : 'Capsules: hidden'), run: () => { if (tank.armView) tank.armView.capsules = !tank.armView.capsules; } }],
    ...(about.rods && !bench ? [['show', { key: 'o', name: 'Ghost', label: () => (tank.armView?.ghost ? 'Ghost: shown' : 'Ghost: hidden'), run: () => { if (tank.armView) tank.armView.ghost = !tank.armView.ghost; } }]] : []),
  ];

  head.append(...headActions.map(control));
  legendAction.button.setAttribute('aria-controls', legend.id || (legend.id = 'panel-keys'));
  legendAction.button.setAttribute('aria-expanded', 'false');
  for (const [id, a] of [...builtIns, ...desk.actions.map((a) => [a.section, a])]) add(id, a, true);
  takeControls(add);

  if (about.scenarios) {
    const listed = desk.scenarios.filter((sc) => sc.bench === bench && (!sc.world || sc.world === about.world)).sort((x, y) => (x.key ? 0 : 1) - (y.key ? 0 : 1) || String(x.key ?? '').localeCompare(String(y.key ?? '')));
    for (const sc of listed) {
      const g = groupFor(sc.key ? 'scenarios' : 'checks');
      const a = {
        key: sc.key, name: sc.label, disabled: !sc.run, label: () => (desk.running === sc.name ? `${sc.label}…` : sc.label),
        run: async () => {
          if (!sc.run || desk.busy) return;
          say(`${sc.label}: running`);
          try { const r = await desk.scenario(sc.name); console.log(sc.name, r); say(`${sc.label}: ${r.passed ? 'PASS' : r.passed === false ? 'FAIL' : 'done'}${r.note ? ` (${r.note})` : ''}`); }
          catch (err) { say(`${sc.label}: ${err.message}`); }
        },
      };
      g.scen.push(a);
      g.box.append(control(a));
    }
  }

  if (brainTab && brainView) {
    brainView.mount(brainTab.pane);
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
    acted,
    /* The simulation's answer to the last look. */
    answered(seen) {
      if (brainView) brainView.show(seen.brain);
      text = seen.lines;
      refreshRows();
      if (!open()) return;
      relabel();
      write();
    },
    /* Call once per drawn frame. */
    frame(now) {
      if (lastFrame) gaps[gapCount++ % FRAMES] = now - lastFrame;
      lastFrame = now;
      if (now < textAt) return;
      textAt = now + 250;
      const n = Math.min(gapCount, FRAMES), sorted = Array.from(gaps.subarray(0, n)).sort((x, y) => x - y);
      mean = n ? sorted.reduce((x, y) => x + y, 0) / n : 0; p95 = n ? sorted[Math.min(n - 1, Math.floor(n * 0.95))] : 0;
      fps.textContent = mean ? String(Math.round(1000 / mean)) : '–';
      showPaused();
      look();
    },
  };
}
