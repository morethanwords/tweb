(() => {
const D = JSON.parse(document.getElementById('data').textContent);
const [KEY, X, Y, W, H, ST, TRUNC, TEXT, FORM, SLOT_W, LINES, FONT, OVERFLOW, PATH, CAPACITY, AVAILABLE, IN_VIEW] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
const STATE_CLASS = ['', ' t', ' i'];
const PAGE = 60;
const CROP_MAX_W = 520;

const h = (tag, props, ...children) => {
  const el = document.createElement(tag);
  for(const [name, value] of Object.entries(props || {})) {
    if(name === 'class') el.className = value;
    else if(name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if(name === 'style') el.style.cssText = value;
    else el.setAttribute(name, value);
  }

  for(const child of children.flat()) {
    if(child != null) el.append(child);
  }

  return el;
};

const screenById = new Map(D.screens.map((screen) => [screen.id, screen]));
const placesByKey = new Map();
for(const screen of D.screens) {
  for(const occ of screen.occ) {
    if(!placesByKey.has(occ[KEY])) placesByKey.set(occ[KEY], []);
    placesByKey.get(occ[KEY]).push({screen, occ});
  }
}

const slotText = (occ) => `slot ${Math.round(occ[SLOT_W])}px` + (occ[AVAILABLE] != null ? ` (room for ${occ[AVAILABLE]}px)` : '');
// * out of the picture, or of a scroller's port within it, or a name not painted: its box there covers other text
const offScreen = (screen, occ) => !occ[IN_VIEW] || occ[X] >= screen.w || occ[Y] >= screen.h || occ[X] + occ[W] <= 0 || occ[Y] + occ[H] <= 0;

const describe = (screen, occ) => [
  D.keys[occ[KEY]] + (occ[FORM] ? ` [${occ[FORM]}]` : ''),
  `"${occ[TEXT]}"`,
  `${screen.id}`,
  `${slotText(occ)}, font ${occ[FONT]}px, ${occ[LINES]} line(s), ${D.paths[occ[PATH]] || ''}`,
  occ[ST] === 1 ? `truncated: ${occ[TRUNC]}${occ[OVERFLOW] ? ` by ${occ[OVERFLOW]}px` : ''}` : occ[ST] === 2 ? 'not visible' : 'fits',
  occ[CAPACITY] != null ? `N≈${occ[CAPACITY]}` : ''
].filter(Boolean).join('\n');

function crop(screen, occ) {
  const pad = 20;
  const x0 = Math.max(0, occ[X] - pad);
  const y0 = Math.max(0, occ[Y] - pad);
  const w = Math.min(screen.w - x0, occ[W] + 2 * pad);
  const hh = Math.min(screen.h - y0, occ[H] + 2 * pad);
  const scale = Math.min(1, CROP_MAX_W / w);
  return h('div', {class: 'crop', style: `width:${w * scale}px;height:${hh * scale}px`},
    h('img', {src: screen.shot, loading: 'lazy', style: `width:${screen.w * scale}px;left:${-x0 * scale}px;top:${-y0 * scale}px`}),
    h('div', {class: 'box' + STATE_CLASS[occ[ST]], style: `left:${(occ[X] - x0) * scale}px;top:${(occ[Y] - y0) * scale}px;width:${occ[W] * scale}px;height:${occ[H] * scale}px`}));
}

function placeRow(screen, occ) {
  return h('div', {class: 'row'},
    offScreen(screen, occ) ? null : crop(screen, occ),
    h('div', {class: 'info'},
      h('button', {type: 'button', class: 'key', onclick: () => go('keys', D.keys[occ[KEY]])}, D.keys[occ[KEY]] + (occ[FORM] ? ` [${occ[FORM]}]` : '')),
      h('div', {class: 'text', dir: 'auto'}, occ[TEXT]),
      h('div', {class: 'meta'}, `${screen.id} · ${slotText(occ)} · ${occ[FONT]}px · ${occ[LINES]} line(s)` +
        (occ[ST] === 1 ? ` · ${occ[TRUNC]}${occ[OVERFLOW] ? ` +${occ[OVERFLOW]}px` : ''}` : '') + (occ[CAPACITY] != null ? ` · N≈${occ[CAPACITY]}` : '') +
        (offScreen(screen, occ) ? ' · scrolled out of the screenshot' : '')),
      h('div', {class: 'meta'}, h('a', {href: '#', onclick: (e) => { e.preventDefault(); go('screens', screen.id); }}, 'open the screen'))));
}

/** Renders `items` PAGE at a time with a "more" button, so a thousand rows never sit in the DOM at once. */
function paged(container, items, render) {
  let shown = 0;
  const button = h('button', {class: 'more', onclick: next}, '');
  function next() {
    const end = Math.min(items.length, shown + PAGE);
    for(; shown < end; shown++) container.insertBefore(render(items[shown]), button);
    button.textContent = `Show more (${items.length - shown} left)`;
    button.style.display = shown < items.length ? '' : 'none';
  }

  container.append(button);
  next();
}

const tabs = {
  truncated(root) {
    const rows = [];
    for(const screen of D.screens) {
      for(const occ of screen.occ) if(occ[ST] === 1) rows.push({screen, occ});
    }

    rows.sort((a, b) => (b.occ[OVERFLOW] || 0) - (a.occ[OVERFLOW] || 0));
    const list = h('div');
    root.append(h('div', {class: 'bar'}, `${rows.length} truncated places (visible only), by how far the text overflows`), list);
    paged(list, rows, ({screen, occ}) => placeRow(screen, occ));
  },

  screens(root, arg) {
    const list = h('div', {class: 'screenlist'});
    const stageWrap = h('div', {class: 'stagewrap'});
    const filter = h('input', {type: 'search', placeholder: 'filter screens'});
    const show = {0: true, 1: true, 2: false};
    const toggles = [['fits', 0, true], ['truncated', 1, true], ['not visible', 2, false]].map(([label, state, on]) =>
      h('label', {}, h('input', {type: 'checkbox', ...(on ? {checked: ''} : {}), onchange: (e) => { show[state] = e.target.checked; draw(); }}), ' ', label));
    const tip = h('div', {class: 'tip', style: 'display:none'});
    let current;

    function draw() {
      stageWrap.replaceChildren();
      if(!current) return;
      const screen = current;
      const stage = h('div', {class: 'stage'}, h('img', {src: screen.shot, alt: ''}));
      for(const occ of screen.occ) {
        if(!show[occ[ST]] || offScreen(screen, occ)) continue;
        const showTip = (e) => {
          const rect = e.target.getBoundingClientRect();
          tip.textContent = describe(screen, occ);
          tip.style.display = '';
          tip.style.left = Math.min((e.clientX ?? rect.left) + 14, innerWidth - 440) + 'px';
          tip.style.top = (e.clientY ?? rect.bottom) + 14 + 'px';
        };
        const box = h('button', {
          type: 'button',
          'aria-label': D.keys[occ[KEY]],
          class: 'box' + STATE_CLASS[occ[ST]],
          style: `left:${occ[X] / screen.w * 100}%;top:${occ[Y] / screen.h * 100}%;width:${occ[W] / screen.w * 100}%;height:${occ[H] / screen.h * 100}%`,
          onclick: () => go('keys', D.keys[occ[KEY]]),
          onmousemove: showTip,
          onfocus: showTip,
          onmouseleave: () => { tip.style.display = 'none'; },
          onblur: () => { tip.style.display = 'none'; }
        });
        stage.append(box);
      }

      const info = [`${screen.id} — ${screen.occ.length} places`, ...screen.errors.map((error) => h('div', {class: 'err'}, error))];
      stageWrap.append(h('div', {class: 'meta'}, ...info), stage);
    }

    function select(screen) {
      current = screen;
      for(const el of list.children) el.classList.toggle('sel', el.dataset.id === screen.id);
      draw();
    }

    function fill() {
      list.replaceChildren();
      const needle = filter.value.trim().toLowerCase();
      const screens = D.screens.filter((screen) => !needle || screen.id.toLowerCase().includes(needle));
      for(const screen of screens.slice(0, 400)) {
        const trunc = screen.occ.filter((occ) => occ[ST] === 1).length;
        list.append(h('button', {type: 'button', 'data-id': screen.id, class: current === screen ? 'sel' : '', onclick: () => select(screen)},
          screen.item, ' ', h('small', {}, `${screen.surface} · ${screen.vp}`), trunc ? h('b', {class: 'err'}, ` ${trunc}`) : null));
      }

      if(screens.length > 400) list.append(h('div', {}, `… ${screens.length - 400} more, narrow the filter`));
    }

    filter.addEventListener('input', fill);
    root.append(h('div', {class: 'bar'}, filter, toggles, h('span', {class: 'meta'}, 'red = truncated, green = fits, grey = not visible; hover for details, click for the key')),
      h('div', {class: 'split'}, list, stageWrap), tip);
    fill();
    const initial = (arg && screenById.get(arg)) || D.screens[0];
    if(initial) select(initial);
  },

  keys(root, arg) {
    const input = h('input', {type: 'search', placeholder: 'key or text', value: arg || ''});
    const mode = h('select', {'aria-label': 'Which keys'}, ...[['all', 'all keys'], ['seen', 'seen'], ['truncated', 'truncated'], ['hard', 'hard candidates'], ['unseen', 'unseen']].map(([v, t]) => h('option', {value: v}, t)));
    const list = h('div');
    function fill() {
      list.replaceChildren();
      const needle = input.value.trim().toLowerCase();
      const items = [];
      for(let i = 0; i < D.keys.length; i++) {
        const places = placesByKey.get(i) || [];
        const trunc = places.some(({occ}) => occ[ST] === 1);
        if(mode.value === 'seen' && !places.length) continue;
        if(mode.value === 'unseen' && places.length) continue;
        if(mode.value === 'truncated' && !trunc) continue;
        if(mode.value === 'hard' && !(D.hard[i])) continue;
        if(needle && !D.keys[i].toLowerCase().includes(needle) && !places.some(({occ}) => occ[TEXT].toLowerCase().includes(needle))) continue;
        items.push(i);
      }

      list.append(h('div', {class: 'meta'}, `${items.length} keys`));
      paged(list, items, (i) => {
        const places = placesByKey.get(i) || [];
        const wrap = h('div', {class: 'row', style: 'display:block'});
        const cap = D.capacity[i];
        wrap.append(h('div', {class: 'key'}, D.keys[i]), h('div', {class: 'meta'},
          `${places.length} place(s)` + (cap != null ? ` · N≈${cap}` : '') + (D.hard[i] ? ' · hard candidate' : '')));
        if(arg === D.keys[i] || items.length < 4) places.slice(0, 20).forEach(({screen, occ}) => wrap.append(placeRow(screen, occ)));
        else if(places.length) wrap.append(h('a', {href: '#', onclick: (e) => { e.preventDefault(); places.slice(0, 20).forEach(({screen, occ}) => wrap.append(placeRow(screen, occ))); e.target.remove(); }}, 'show places'));
        return wrap;
      });
    }

    input.addEventListener('input', fill);
    mode.addEventListener('change', fill);
    root.append(h('div', {class: 'bar'}, input, mode), list);
    fill();
  },

  unseen(root) {
    const input = h('input', {type: 'search', placeholder: 'filter keys'});
    const list = h('div');
    function fill() {
      list.replaceChildren();
      const needle = input.value.trim().toLowerCase();
      const groups = D.unseenGroups.map(([prefix, keys]) => [prefix, needle ? keys.filter((key) => key.toLowerCase().includes(needle)) : keys]).filter(([, keys]) => keys.length);
      list.append(h('div', {class: 'meta'}, `${groups.reduce((sum, [, keys]) => sum + keys.length, 0)} unseen keys in ${groups.length} groups`));
      paged(list, groups, ([prefix, keys]) => {
        const details = h('details', {class: 'group'}, h('summary', {}, `${prefix} (${keys.length})`));
        details.addEventListener('toggle', () => { if(details.open && details.children.length === 1) details.append(h('pre', {}, keys.join('\n'))); });
        if(needle) { details.open = true; }
        return details;
      });
    }

    input.addEventListener('input', fill);
    root.append(h('div', {class: 'bar'}, input), list);
    fill();
  },

  compare(root) {
    const c = D.compare;
    root.append(h('div', {class: 'meta'}, `Base run: ${c.baseRunId}. ${c.paired} places paired.`));
    const section = (title, items, render) => {
      const holder = h('div');
      root.append(h('h3', {}, `${title} (${items.length}${items.length < c.counts[title] ? ` of ${c.counts[title]}` : ''})`), holder);
      paged(holder, items, render);
    };

    const row = (item) => {
      const screen = screenById.get(item.screenId);
      const occ = screen && screen.occ.find((o) => D.keys[o[KEY]] === item.key && Math.abs(o[X] - item.bbox.x) < 1 && Math.abs(o[Y] - item.bbox.y) < 1);
      if(screen && occ) return placeRow(screen, occ);
      return h('div', {class: 'row'}, h('div', {class: 'info'}, h('div', {class: 'key'}, item.key), h('div', {class: 'text', dir: 'auto'}, item.text), h('div', {class: 'meta'}, item.screenId)));
    };

    section('truncatedOnlyInOther', c.truncatedOnlyInOther, (item) => h('div', {}, row(item), h('div', {class: 'meta'}, `base: "${item.baseText}"`)));
    section('newTruncationKeys', c.newTruncationKeys, (key) => h('button', {type: 'button', class: 'key', onclick: () => go('keys', key)}, key));
    section('notRenderedInOther', c.notRenderedInOther, (item) => h('div', {class: 'row'}, h('div', {class: 'info'}, h('div', {class: 'key'}, item.key), h('div', {class: 'text', dir: 'auto'}, item.text), h('div', {class: 'meta'}, item.screenId))));
    section('truncatedOnlyInBase', c.truncatedOnlyInBase, row);
    section('widthDelta', c.widthDelta, (item) => h('div', {class: 'row'}, h('div', {class: 'info'}, h('button', {type: 'button', class: 'key', onclick: () => go('keys', item.key)}, item.key),
      h('div', {class: 'text'}, h('bdi', {}, item.baseText), ' → ', h('bdi', {}, item.text)), h('div', {class: 'meta'}, `${item.screenId} · ${Math.round(item.baseWidth)}px → ${Math.round(item.width)}px (${item.delta >= 0 ? '+' : ''}${Math.round(item.delta)}px, ×${item.ratio.toFixed(2)})`))));
  }
};

const names = {truncated: 'Truncated', screens: 'Screens', keys: 'Keys', unseen: 'Unseen', ...(D.compare ? {compare: 'Compare'} : {})};
const nav = h('nav');
const main = document.getElementById('main');

function go(tab, arg) {
  location.hash = arg ? `${tab}/${encodeURIComponent(arg)}` : tab;
}

function render() {
  const [tab, ...rest] = location.hash.slice(1).split('/');
  const name = names[tab] ? tab : 'truncated';
  const arg = rest.length ? decodeURIComponent(rest.join('/')) : undefined;
  for(const button of nav.children) button.classList.toggle('active', button.dataset.tab === name);
  main.replaceChildren();
  tabs[name](main, arg);
}

for(const [tab, title] of Object.entries(names)) nav.append(h('button', {'data-tab': tab, onclick: () => go(tab)}, title));
document.getElementById('nav').replaceWith(nav);
const s = D.summary;
document.getElementById('stats').innerHTML =
  `<b>${s.seenKeys}</b> of <b>${s.totalKeys}</b> keys seen, <b>${s.visibleKeys}</b> visible, <b>${s.truncatedKeys}</b> truncated, ` +
  `<b>${s.screens}</b> screens` + (s.screensWithErrors ? `, <span class="err">${s.screensWithErrors} with errors</span>` : '');
document.getElementById('title').textContent = `Lang shots — ${s.runId}${s.lang ? ' (' + s.lang + ')' : ''}`;
addEventListener('hashchange', render);
render();
})();
