/* clean 分叉：药丸位置（zusage3.pillPos）契约测试——纯 VM 桩，不依赖真机 Chrome。
 * 按真机（ZCode 4.2.0）的宿主事实建模（specs/pill-position.md）：原生状态胶囊行居中、带 empty:hidden、
 * 自带换行条件类；样式表基础规则给条的是 position:fixed；条的自然宽度可达 665~697px。
 * 覆盖：缺省下方不动；显式 above 以文档流内（内联 static 盖掉样式表 fixed）挂进胶囊行末位并打开行换行；
 * 槽宽高水位（条变宽才放大、变窄不动、持续变窄才落回）；单行 / 两行带回差；浏览器自动换行的识别；
 * React 挤走补挂；行缺失 / 被隐藏退回并把条救回 body；宿主空行可用；挂载失败迟滞；换 composer 重挂；
 * 摘槽还原宿主行的换行设置；#517 整幅裁剪护栏；读取只认显式 "above"；各分片挂接点的源码契约锁；
 * v825 状态行外容器的下限高度（宿主 4.2.3 起定高并纵向裁剪）：挂载期间按行的内容高度写内联 min-height，
 * 两行态 / 拆分态对账拍 / 行上的 ResizeObserver 三处同步，摘槽还原，别人的内联值不动。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const CORE_SRC = read('src/overlay/05-pill-position.js');
const BOOT_SRC = read('src/overlay/00-boot-state-i18n.js');
const DOM_SRC = read('src/overlay/06-instance-dom-and-styles.js');
const CLIP_SRC = read('src/overlay/10-instance-subpanel-and-composer.js');
const SET_SRC = read('src/overlay/09-instance-settings-and-notes.js');
const MOUNT_SRC = read('src/overlay/12-instance-mount-and-boot.js');

/* ---------- 迷你 DOM 桩：只实现本分片用到的一面 ----------
 * 连通性按「祖先链到不含 body」判定；样式桩让直设属性、camelCase / kebab-case、
 * setProperty / removeProperty / 优先级同源（真浏览器语义）。 */
function makeStyle() {
  const m = new Map();   /* kebab-case -> { value, priority } */
  const kebab = k => String(k).replace(/[A-Z]/g, c => '-' + c.toLowerCase());
  const base = {
    getPropertyValue: k => (m.get(kebab(k)) || { value: '' }).value,
    getPropertyPriority: k => (m.get(kebab(k)) || { priority: '' }).priority,
    setProperty: (k, v, pri) => { if (v === '' || v == null) m.delete(kebab(k)); else m.set(kebab(k), { value: String(v), priority: pri || '' }); },
    removeProperty: k => { m.delete(kebab(k)); },
  };
  Object.defineProperty(base, 'cssText', {
    get() { return [...m.entries()].map(([k, v]) => k + ':' + v.value).join(';'); },
    set(v) {
      m.clear();
      for (const part of String(v).split(';')) {
        const i = part.indexOf(':');
        if (i > 0) m.set(part.slice(0, i).trim(), { value: part.slice(i + 1).trim(), priority: '' });
      }
    },
  });
  return new Proxy(base, {
    get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') return (m.get(kebab(k)) || { value: '' }).value; return undefined; },
    set(t, k, v) {
      if (k in t) { t[k] = v; return true; }
      if (v === '' || v == null) m.delete(kebab(k)); else m.set(kebab(k), { value: String(v), priority: '' });
      return true;
    },
  });
}

let SANDBOX = null;   /* 当前文档桩的根（body）：连通性判定用 */
let LAYOUT = null;    /* 当前用例的浏览器布局桩（tick 前装好，首拍挂载即可量到槽宽） */
function makeEl(tag, props) {
  props = props || {};
  const el = {
    tagName: tag, className: props.className || '', children: [], parentElement: null, attrs: {}, style: makeStyle(),
    _rects: props.rects === undefined ? null : props.rects, _width: props.width || 0, _top: props.top || 0, _height: props.height || 32,
    _clientWidth: props.clientWidth || 0, _computed: props.computed || null, _onAppend: null, _rectWidthFromClient: !!props.rectWidthFromClient,
  };
  const cls = () => String(el.className).split(/\s+/).filter(Boolean);
  el.classList = {
    add: c => { if (!cls().includes(c)) el.className = (el.className + ' ' + c).trim(); },
    remove: c => { el.className = cls().filter(x => x !== c).join(' '); },
    contains: c => cls().includes(c),
    toggle: (c, force) => { const want = force === undefined ? !cls().includes(c) : !!force; if (want) el.classList.add(c); else el.classList.remove(c); return want; },
  };
  el.setAttribute = (k, v) => { el.attrs[k] = String(v); };
  el.getAttribute = k => (k in el.attrs ? el.attrs[k] : null);
  el.hasAttribute = k => k in el.attrs;
  el.appendChild = child => { detach(child); el.children.push(child); child.parentElement = el; if (el._onAppend) el._onAppend(child); return child; };
  el.insertBefore = (child, ref) => {
    detach(child);
    const i = ref ? el.children.indexOf(ref) : -1;
    if (i >= 0) el.children.splice(i, 0, child); else el.children.push(child);
    child.parentElement = el;
    if (el._onAppend) el._onAppend(child);
    return child;
  };
  el.removeChild = c => { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentElement = null; return c; };
  el.remove = () => detach(el);
  el.getClientRects = () => (el._rects === null ? [{}] : el._rects);
  el.getBoundingClientRect = () => {
    /* 优先级：用例自己的桩 > 浏览器布局桩（LAYOUT）> 固定值；行一类「宽度即 clientWidth」的节点取 clientWidth */
    const w = typeof el._widthFn === 'function' ? el._widthFn()
      : (LAYOUT && LAYOUT.widthOf(el) !== undefined ? LAYOUT.widthOf(el) : (el._rectWidthFromClient ? el.clientWidth : el._width));
    const left = typeof el._leftFn === 'function' ? el._leftFn() : (LAYOUT && LAYOUT.leftOf(el) !== undefined ? LAYOUT.leftOf(el) : 0);
    const top = typeof el._topFn === 'function' ? el._topFn()
      : (LAYOUT && LAYOUT.topOf(el) !== undefined ? LAYOUT.topOf(el) : el._top);
    return { left, top, width: w, height: el._height, right: left + w, bottom: top + el._height };
  };
  Object.defineProperty(el, 'clientWidth', { get() { return typeof el._clientWidthFn === 'function' ? el._clientWidthFn() : el._clientWidth; } });
  Object.defineProperty(el, 'isConnected', { get() { for (let p = el; p; p = p.parentElement) if (p === SANDBOX.body) return true; return false; } });
  Object.defineProperty(el, 'lastElementChild', { get() { return el.children[el.children.length - 1] || null; } });
  Object.defineProperty(el, 'childElementCount', { get() { return el.children.length; } });
  el.closest = selector => {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    for (let p = el; p; p = p.parentElement) { if (m && p.attrs['data-testid'] === m[1]) return p; }
    return null;
  };
  el.querySelector = selector => {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    const walk = node => {
      for (const c of node.children) {
        if (m && c.attrs['data-testid'] === m[1]) return c;
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return walk(el);
  };
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) el.setAttribute(k, v);
  return el;
}
function detach(el) {
  if (!el.parentElement) return;
  const i = el.parentElement.children.indexOf(el);
  if (i >= 0) el.parentElement.children.splice(i, 1);
  el.parentElement = null;
}
const tree = node => [node, ...node.children.flatMap(tree)];

function loadCore() {
  const body = makeEl('BODY');
  SANDBOX = { body };
  const s = {
    document: {
      createElement: tag => makeEl(tag),
      /* 全文档查询：本分片只用 .zu-pillpos-slot[data-zusage-slot-owner="…"] */
      querySelectorAll: function (selector) {
        return tree(body).filter(e => {
          const m = selector.match(/^\.([\w-]+)\[([\w-]+)="([^"]*)"\]$/);
          return !!m && e.classList.contains(m[1]) && e.attrs[m[2]] === m[3];
        });
      },
      body,
    },
    getComputedStyle: el => el._computed || { display: 'flex', visibility: 'visible', opacity: '1', columnGap: '8px', paddingLeft: '0px', paddingRight: '0px' },
  };
  s.window = s;
  vm.createContext(s);
  vm.runInContext(CORE_SRC, s);
  return s;
}

/* 宿主胶囊行（真机结构：v4-composer > 容器 > composer-status-row，输入卡是它的兄弟） */
function makeHost(s, opts) {
  opts = opts || {};
  const row = makeEl('DIV', { attrs: { 'data-testid': 'composer-status-row' }, clientWidth: opts.rowWidth || 1128, rectWidthFromClient: true });
  if (opts.hostWrap !== undefined) row.style.flexWrap = opts.hostWrap;   /* 宿主自己可能留的内联值 */
  const caps = (opts.capsules === false ? [] : (opts.capWidths || [108, 176, 98])).map((w, i) => {
    const c = makeEl('BUTTON', { attrs: { 'data-status-capsule': ['todo', 'git', 'activity'][i] }, width: w });
    row.appendChild(c);
    return c;
  });
  if (opts.capsules === false) row._rects = [];   /* 宿主 empty:hidden：没有胶囊时行不可见 */
  /* 宿主 empty:hidden 的行为：行一有子元素就显形（stayHidden 用来模拟「以别的方式隐藏」） */
  row._onAppend = () => { if (!opts.stayHidden && row._rects && row._rects.length === 0 && opts.capsules === false) row._rects = null; };
  const wrap = makeEl('DIV', { className: '@container' });
  wrap.appendChild(row);
  const composer = makeEl('TEXTAREA', { attrs: { 'data-testid': 'v4-composer-input' } });
  const card = makeEl('DIV', { className: 'card' });
  card.appendChild(composer);
  const scope = makeEl('DIV', { attrs: { 'data-testid': 'v4-composer' } });
  scope.appendChild(wrap); scope.appendChild(card);
  s.document.body.appendChild(scope);
  const h = { row, caps, composer, scope, wrap, card, measures: [] };
  h.measure = (b, w) => h.measures.push(w);
  return h;
}

/* 下方形态的条：内联 fixed 定位由 12 分片逐帧写入 */
function makeBar(s, natural) {
  const bar = makeEl('DIV', { className: 'zusage-root zu-pill' });
  bar.setAttribute('data-zusage-slot', '0');
  bar.setAttribute('data-zusage-theme', 'pill');
  bar.style.position = 'fixed'; bar.style.zIndex = '50';
  bar.style.left = '340px'; bar.style.top = '673px'; bar.style.maxWidth = '1152px';
  bar._natural = natural || 680;
  bar._compactSave = 24;   /* 紧凑态（.zu-pillpos-compact）省下的宽度 */
  s.document.body.appendChild(bar);
  return bar;
}

/* 浏览器布局的桩（Tick 之前装好，所以挂载当拍的测量就能量到槽）：
 * 单行态槽宽 = max(高水位, 条自然宽)，条不被钳；两行态槽 = 整行、条被整行宽钳住；
 * 单行放不下时浏览器把槽换到第二行（行已 flex-wrap）。 */
function layoutFor(bar, h) {
  const inSlot = el => el.parentElement && el.parentElement.classList.contains('zu-pillpos-slot');
  const capsW = () => h.caps.reduce((a, c) => a + c.getBoundingClientRect().width, 0) + (h.caps.length ? 8 : 0);
  return {
    widthOf(el) {
      const natural = () => (bar.classList.contains('zu-pillpos-compact') ? Math.max(0, bar._natural - (bar._compactSave || 0)) : bar._natural);   /* 紧凑态更窄 */
      if (el === bar && inSlot(bar) && bar.parentElement.classList.contains('zu-pillpos-wrap')) return Math.min(natural(), h.row.clientWidth);
      if (el === bar) return natural();
      if (!el.classList.contains('zu-pillpos-slot')) return undefined;
      if (el.classList.contains('zu-pillpos-wrap')) return h.row.clientWidth;
      return Math.max(parseFloat(el.style.width) || 0, natural());   /* 槽的 min-width:max-content：不窄于条（紧凑态的条更窄） */
    },
    topOf(el) {
      if (!el.classList.contains('zu-pillpos-slot')) return undefined;
      if (el.classList.contains('zu-pillpos-wrap') || (h.caps.length && h.row.clientWidth - capsW() - this.widthOf(el) < 0)) return 40;
      return 0;
    },
    /* 原生胶囊在首行上依次排开：第 i 个的左缘 = 前面各胶囊宽 + 间距 */
    leftOf(el) {
      const i = h.caps.indexOf(el);
      if (i < 0) return undefined;
      let x = 0;
      for (let j = 0; j < i; j++) x += h.caps[j].getBoundingClientRect().width + 8;
      return x;
    },
  };
}
function tick(s, bar, h, now, wantAbove) {
  LAYOUT = layoutFor(bar, h);
  return s.zuPillPosTick(bar, h.composer, wantAbove === undefined ? true : wantAbove, now, h.measure);
}
const slotOf = bar => (bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot') ? bar.parentElement : null);

/* ---------- 核心：挂载形态 ---------- */
test('core: default stays below; no slot is created anywhere', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  assert.equal(tick(s, bar, h, 1000, false), false);
  assert.equal(slotOf(bar), null, 'wantAbove=false: bar stays where the caller put it');
  assert.equal(bar.style.position, 'fixed');
  assert.equal(h.row.children.length, 3, 'row untouched');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '');
});

test('core: explicit above mounts in-flow as the LAST child of the native row and opens row wrapping', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  assert.equal(tick(s, bar, h, 1000), true);
  const slot = slotOf(bar);
  assert.ok(slot, 'bar lives inside the slot');
  assert.equal(slot.parentElement === h.row, true, 'slot is inside the native row');
  assert.equal(h.row.lastElementChild === slot, true, 'slot is the last child (right of native capsules)');
  /* 真机缺陷回归：样式表基础规则是 .zusage-root{position:fixed}，只摘内联定位条仍脱离文档流 */
  assert.equal(bar.style.position, 'static', 'inline static must override the stylesheet fixed rule');
  assert.equal(bar.style.getPropertyValue('max-width'), '100%', 'bar clamped to the slot');
  for (const p of ['left', 'top', 'z-index', 'min-width', 'visibility']) assert.equal(bar.style.getPropertyValue(p), '', p + ' stripped');
  assert.equal(slot.hasAttribute('data-status-capsule'), false, 'slot must not carry data-status-capsule (host overflow math ignores it)');
  assert.equal(slot.getAttribute('data-zusage-slot-owner'), '0');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'wrap', 'row wrapping opened while mounted');
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'wide row: single line');
  assert.equal(slot.classList.contains('zu-pillpos-alone'), false, 'native capsules present: the pill keeps to the right of them');
  /* 真机缺陷回归：665~697px 的条不能被固定 300px 的槽裁掉 */
  assert.ok(parseFloat(slot.style.width) >= 680, 'slot is never narrower than the bar: ' + slot.style.width);
  assert.deepEqual(h.measures, [Math.max(parseFloat(slot.style.width), 680)], 'measure callback gets the slot width');
});

test('core: slot width is a high-water mark — grows with the bar, holds when the bar shrinks, decays only after sustained shrink', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(slot.style.width, '688px', 'first measure: bar + 8px margin, 4px grid');
  bar._natural = 700; tick(s, bar, h, 2000);
  assert.equal(slot.style.width, '708px', 'bar grew past the mark: slot grows (native capsules move once)');
  bar._natural = 600; tick(s, bar, h, 3000); tick(s, bar, h, 4000); tick(s, bar, h, 60000);
  assert.equal(slot.style.width, '708px', 'bar shrank: slot holds (native capsules must not follow content width)');
  tick(s, bar, h, 304000);   /* 持续窄 80px 以上满 5 分钟：落回 */
  assert.equal(slot.style.width, '608px', 'sustained shrink decays the mark');
  bar._natural = 660; tick(s, bar, h, 305000);
  assert.equal(slot.style.width, '668px', 'the bar is wider than the decayed mark again: the mark follows immediately');
});

test('core: the ladder is roomy single line → compact single line → two lines, each step with hysteresis', () => {
  const s = loadCore();
  const h = makeHost(s);   /* 行 1128 = 382 胶囊 + 24 间距 + 722 留给槽 */
  const bar = makeBar(s, 680);   /* 常规宽 680，紧凑宽 656 */
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'roomy row: regular width');
  assert.equal(slot.style.width, '688px', 'roomy row: slot keeps the high-water width');
  /* ① 余量 680：常规宽度差 0.5px 放不下 → 先收紧内边距（紧凑态），仍是单行 */
  h.row._clientWidth = 1086;
  assert.equal(tick(s, bar, h, 2000), true);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'compact tier entered');
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'still a single line');
  assert.equal(slot.style.width, '680px', 'tight line: the slot takes exactly the room there is — its width never follows the pill (native capsules stay put)');
  h.row._clientWidth = 1096;   /* 余量 690：回差带内 [656.5, 720) */
  tick(s, bar, h, 3000);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'inside the band: stays compact');
  assert.equal(slot.style.width, '688px', 'the room covers the high-water mark again: the slot takes it back (native capsules return to their mark)');
  h.row._clientWidth = 1108;   /* 余量 702：仍在带内 */
  tick(s, bar, h, 3500);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'still inside the band');
  h.row._clientWidth = 1128;   /* 余量 722 ≥ 常规宽 + HI(40) */
  tick(s, bar, h, 4000);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'room to spare: back to the regular width');
  assert.equal(slot.style.width, '688px');
  /* ② 紧凑后仍放不下（余量 650 < 紧凑宽 656）：还原常规宽度，折成两行 */
  h.row._clientWidth = 1056;
  tick(s, bar, h, 5000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'folded');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'two-line form uses the regular width');
  assert.equal(slot.style.width, 'auto');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'wrap', 'row wrapping stays on');
  h.row._clientWidth = 1064;   /* 余量 658：紧凑宽放得下，但没过展回带（< 紧凑宽 + HI_COMPACT = 672）——保持两行 */
  tick(s, bar, h, 6000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'inside the hysteresis band: stays folded');
  /* ③ 余量回到 676：常规宽仍放不下（< 680.5），紧凑宽放得下且过了回差 → 直接回到紧凑单行
   *    （真机缺陷回归：只认「常规宽 + HI」时，主区被挤压折成两行后，挤压解除也回不到一行） */
  h.row._clientWidth = 1082;
  tick(s, bar, h, 7000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolded onto a single line');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, '…the compact one, not the regular width');
  assert.equal(h.row.lastElementChild === slot, true);
  assert.equal(slot.style.width, '676px', 'the slot takes the room there is');
  h.row._clientWidth = 1108;   /* 余量 702：紧凑 ↔ 常规的回差带内 */
  tick(s, bar, h, 8000);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'still compact');
  h.row._clientWidth = 1128;   /* 余量 722 */
  tick(s, bar, h, 9000);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'regular width once there is HI to spare');
  /* ④ 常规宽直接放得下：从两行直接展回常规单行 */
  h.row._clientWidth = 1056; tick(s, bar, h, 10000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'sanity: folded again');
  h.row._clientWidth = 1128; tick(s, bar, h, 11000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolded straight to the regular width');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false);
  assert.equal(slot.style.width, '688px');
  /* ⑤ 两行态下原生胶囊全部消失：没有可折的对象，立即回单行 */
  h.row._clientWidth = 1056; tick(s, bar, h, 12000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'sanity: folded again');
  h.caps.forEach(c => c.remove()); h.caps = [];
  tick(s, bar, h, 13000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'no capsules left: single line regardless of room');
  assert.equal(slot.classList.contains('zu-pillpos-alone'), true);
});

test('core: a line folded by a squeezed main area returns to one line once the squeeze is gone (live ZCode 4.2.0 numbers)', () => {
  const s = loadCore();
  const h = makeHost(s);   /* 行 1128 = 382 胶囊 + 24 间距 + 722 留给槽 */
  const bar = makeBar(s, 722);   /* 常规宽 722，紧凑宽 672：一行只放得下紧凑态（真机：余量 693 / 常规 720 / 紧凑 ≈670） */
  bar._compactSave = 50;
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'full width: single line in the compact tier');
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false);
  assert.equal(slot.style.width, '722px', 'tight for the regular width (the mark follows it): the slot takes the whole room');
  /* 主区被右侧面板挤压（真机：视口 1920 → 1298，行 1128 → 902）：紧凑宽也放不下，折成两行 */
  h.row._clientWidth = 902;
  tick(s, bar, h, 2000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'squeezed: two lines');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false);
  /* 挤压解除：余量 722 放得下紧凑宽（≥ 672 + 16），放不下常规宽（< 762.5）→ 回到紧凑单行，不停留在两行 */
  h.row._clientWidth = 1128;
  tick(s, bar, h, 3000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'squeeze gone: back to a single line');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'the compact one');
  assert.equal(slot.style.width, '722px', 'same slot width as before the squeeze: native capsules return to where they were');
  /* 挤压期间条的内容变宽了（常规 750 / 紧凑 700）：解除后紧凑宽仍放得下 → 同样回到紧凑单行 */
  h.row._clientWidth = 902; bar._natural = 750;
  tick(s, bar, h, 4000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'sanity: two lines again, wider content');
  h.row._clientWidth = 1128;
  tick(s, bar, h, 5000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true);
  /* 内容宽到紧凑也放不下（常规 800 / 紧凑 750）：挤压解除后保持两行才是对的 */
  h.row._clientWidth = 902; bar._natural = 800;
  tick(s, bar, h, 6000);
  h.row._clientWidth = 1128;
  tick(s, bar, h, 7000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'even the compact width does not fit: stays on two lines');
  /* 没量过紧凑宽的条只认常规那条展回路：常规单行是跟着浏览器折成两行的，从未进过紧凑态 */
  const s2 = loadCore();
  const h2 = makeHost(s2);
  const bar2 = makeBar(s2, 680);
  tick(s2, bar2, h2, 1000);   /* 余量 722：常规单行 */
  const slot2 = slotOf(bar2);
  slot2._topFn = () => 40;   /* 浏览器不认这笔账 */
  tick(s2, bar2, h2, 1600);
  assert.equal(slot2.classList.contains('zu-pillpos-wrap'), true, 'folded following the browser');
  assert.equal(bar2.classList.contains('zu-pillpos-compact'), false, 'never passed through the compact tier');
  h2.row._clientWidth = 1092;   /* 余量估值 686，收紧后 676：过了紧凑宽（656）+ 16，但紧凑宽没量过 */
  tick(s2, bar2, h2, 2200);
  assert.equal(slot2.classList.contains('zu-pillpos-wrap'), true, 'no compact width known: only the regular unfold path applies');
});

test('core: every child on the capsule line counts toward the room — not only data-status-capsule ones', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false);
  const extra = makeEl('SPAN', { width: 60 });   /* 宿主放进行里的、不带胶囊标记的子项 */
  h.row.appendChild(extra); h.caps.push(extra);
  tick(s, bar, h, 1600);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'room 654 < even the compact width 656: folded (the unmarked child is counted)');
  h.row._clientWidth = 1144;   /* 余量 670：回差带内（< 紧凑宽 656 + 16） */
  tick(s, bar, h, 2200);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'hysteresis holds');
  h.row._clientWidth = 1148;   /* 余量 674 ≥ 紧凑宽 + 16 */
  tick(s, bar, h, 2800);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolded onto the compact tier');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true);
  h.row._clientWidth = 1216;   /* 余量 742 ≥ 条宽 + HI */
  tick(s, bar, h, 3400);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'regular width again');
  assert.equal(slot.style.width, '688px');
});

test('core: when the browser keeps wrapping a slot the estimate says fits, the estimate tightens instead of flapping', () => {
  const s = loadCore();
  const h = makeHost(s);   /* 余量估值 722：按估值单行放得下，但离展回阈值（条宽 + 40 = 720）只差 2px */
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  slot._topFn = () => 40;   /* 浏览器不认这笔账：槽始终被换到第二行 */
  tick(s, bar, h, 1600);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'follow the browser');
  tick(s, bar, h, 2200);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'does not flip back and forth on the next beat');
  tick(s, bar, h, 2800);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, '…nor the one after');
  /* 浏览器恢复认账、行也确实宽了：收紧后的估值过了展回阈值 → 展回 */
  slot._topFn = () => 0; h.row._clientWidth = 1300;
  tick(s, bar, h, 3400);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolds once the tightened estimate clears the threshold');
  assert.equal(slot.style.width, '688px');
  /* 首行内容变了：旧账清掉按新内容重估；浏览器仍不认账时同样一次收紧到位、不来回翻 */
  h.caps[2]._width = 60; slot._topFn = () => 40;
  tick(s, bar, h, 4000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'wrapped again');
  tick(s, bar, h, 4600);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'stays wrapped on the next beat');
  tick(s, bar, h, 5200);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, '…and the one after');
});

test("core: a tight row takes the slot's high-water slack first — the pill is neither folded nor clamped", () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);   /* 高水位 688 */
  bar._natural = 600; tick(s, bar, h, 2000);   /* 条变窄：高水位不动（原生胶囊不动） */
  const slot = slotOf(bar);
  assert.equal(slot.style.width, '688px');
  h.row._clientWidth = 1092;   /* 余量 686：放不下高水位（688），放得下条（600） */
  tick(s, bar, h, 2600);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'not folded');
  assert.equal(slot.style.width, '686px', 'the slot gives up its slack down to the available room');
  h.row._clientWidth = 1008;   /* 余量 602 ≥ 600.5 */
  tick(s, bar, h, 3200);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'still the regular width');
  assert.equal(slot.style.width, '602px');
  h.row._clientWidth = 1006;   /* 余量 600 < 600.5：常规宽度放不下 → 紧凑宽 576 放得下，仍是单行 */
  tick(s, bar, h, 3800);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'compact tier');
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'not folded yet');
  assert.equal(slot.style.width, '600px');
  h.row._clientWidth = 976;   /* 余量 570 < 紧凑宽 576：折成两行 */
  tick(s, bar, h, 4400);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'folded only now');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false);
  assert.equal(slot.style.width, 'auto');
  h.row._clientWidth = 996;   /* 余量 590 < 紧凑宽 576 + 16：回差带内保持两行 */
  tick(s, bar, h, 5000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'hysteresis holds');
  h.row._clientWidth = 1000;   /* 余量 594 ≥ 紧凑宽 + 16：先回到紧凑单行 */
  tick(s, bar, h, 5500);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolded');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'onto the compact tier');
  assert.equal(slot.style.width, '594px', 'same beat: slot width follows the room immediately (no stale high-water width)');
  h.row._clientWidth = 1046;   /* 余量 640 ≥ 常规宽 + HI */
  tick(s, bar, h, 6000);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'then the regular width once there is HI to spare');
  assert.equal(slot.style.width, '640px');
});

test('core: the tightened estimate also sits below the compact unfold threshold once the compact width is known', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 700);   /* 常规宽 700，紧凑宽 676 */
  h.row._clientWidth = 1096;   /* 余量 690：紧凑单行——紧凑宽度在这里被量到 */
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'sanity: compact');
  h.row._clientWidth = 1128;   /* 余量 722：紧凑 ↔ 常规回差带内，仍是紧凑单行 */
  slot._topFn = () => 40;   /* 浏览器不认这笔账：槽始终被换到第二行 */
  tick(s, bar, h, 1600);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'follow the browser');
  /* 收紧后的余量 = 722 − 38 = 684：既低于常规展回阈值 740，也低于紧凑展回阈值 692 */
  tick(s, bar, h, 2200);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'does not flip back and forth on the next beat');
  tick(s, bar, h, 2800);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, '…nor the one after');
  /* 浏览器恢复认账、行也宽了一点（余量估值 734 → 收紧后 696 ≥ 692）：按紧凑那条路展回 */
  slot._topFn = () => 0; h.row._clientWidth = 1140;
  tick(s, bar, h, 3400);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), false, 'unfolds once the tightened estimate clears the compact threshold');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'onto the compact tier');
  assert.equal(slot.style.width, '696px');
});

test('core: a slot the browser already wrapped onto the second line is recognised even when computed slack looks fine', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  slot._topFn = () => 40;   /* 亚像素取整下算出的余量仍 ≥ LO，但浏览器已把槽换到了第二行 */
  tick(s, bar, h, 2000);
  assert.equal(slot.classList.contains('zu-pillpos-wrap'), true, 'follow the browser: lock the two-line form');
});

/* ---------- 核心：稳态与宿主重渲染 ---------- */
test('core: displaced by a later React insert is re-appended as last child on the next tick (pointer reads only)', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  const newcomer = makeEl('BUTTON', { attrs: { 'data-status-capsule': 'goal' }, width: 80 });
  h.row.appendChild(newcomer);   /* React 重渲染把新胶囊追加到行末（挤走我们的槽） */
  assert.equal(h.row.lastElementChild === slot, false);
  let reads = 0;
  slot.getBoundingClientRect = () => { reads++; return { top: 0, width: 688, height: 32 }; };
  assert.equal(tick(s, bar, h, 1100), true);
  assert.equal(h.row.lastElementChild === slot, true, 're-appended after the newcomer');
  assert.equal(reads, 0, 'steady frame: no geometry read');
});

test('core: a host rewrite of the row style that drops our flex-wrap is repaired on the next measure beat', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  h.row.style.flexWrap = '';   /* React 重渲染重写内联 style，抹掉了 flex-wrap（两行态靠它才落得下去） */
  tick(s, bar, h, 1100);   /* 稳态帧（未到测量拍）：只做指针读取 */
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '', 'steady frame does not touch it');
  tick(s, bar, h, 1600);   /* 测量拍：补回 */
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'wrap');
  assert.equal(bar.parentElement === slot, true, 'still mounted');
  /* 宿主自己写了一个值：挂载期间仍以 wrap 为准，摘槽时还原的是宿主的那个值 */
  h.row.style.setProperty('flex-wrap', 'nowrap', 'important');
  tick(s, bar, h, 2200);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'wrap');
  tick(s, bar, h, 2400, false);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'nowrap');
  assert.equal(h.row.style.getPropertyPriority('flex-wrap'), 'important');
  /* 摘槽之后行上的值不再归我们管：不被改写 */
  h.row.style.flexWrap = 'wrap';
  tick(s, bar, h, 2600, false);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'wrap', 'not our write any more: left alone');
});

/* 行被宿主重建、新行晚到：条先救回 body 但藏着（宽限期），不翻到下方；新行一到立刻回挂 */
function newRowWithCaps() {
  const row = makeEl('DIV', { attrs: { 'data-testid': 'composer-status-row' }, clientWidth: 1128, rectWidthFromClient: true });
  [[108, 'todo'], [176, 'git'], [98, 'activity']].forEach(function (c) {
    row.appendChild(makeEl('BUTTON', { attrs: { 'data-status-capsule': c[1] }, width: c[0] }));
  });
  return row;
}
test('core: row replaced by React, new row arrives late — the bar is rescued out of the detached slot, holds hidden through the grace window, and re-mounts as soon as the row is back', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  const oldSlot = slotOf(bar);
  /* 宿主重建整行：旧行（连同槽与条）脱离文档，新行暂时还没有 */
  h.wrap.removeChild(h.row);
  assert.equal(tick(s, bar, h, 2000), true, 'grace window: the tick keeps reporting the above form, so the caller does not flip to below');
  assert.equal(bar.parentElement === s.document.body, true, 'bar is back in body (not stuck in the detached slot)');
  assert.equal(bar.style.position, 'fixed', 'below form baseline restored');
  assert.equal(bar.style.visibility, 'hidden', 'held out of sight while waiting for the row');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '', 'old row wrapping restored');
  assert.equal(tick(s, bar, h, 2000 + 1199), true, 'still inside the grace window');
  /* 新行到位：宽限期内每帧都重判，立刻回挂（不等半个测量拍） */
  const row2 = newRowWithCaps();
  h.wrap.appendChild(row2);
  h.row = row2; h.caps = row2.children.slice();
  assert.equal(tick(s, bar, h, 2600), true, 're-mounted into the new row');
  assert.equal(slotOf(bar).parentElement === row2, true);
  assert.equal(bar.style.getPropertyValue('visibility'), '', 'visible again once mounted');
  assert.equal(row2.style.getPropertyValue('flex-wrap'), 'wrap');
  assert.equal(oldSlot.isConnected, false);
});

test('core: the grace window is bounded — no row after 1.2s means the below form, and the hold-hidden state does not leak', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  h.wrap.removeChild(h.row);
  assert.equal(tick(s, bar, h, 2000), true, 'grace: holds');
  assert.equal(tick(s, bar, h, 2000 + 1200), false, 'grace expired: back to the below form');
  assert.equal(bar.parentElement === s.document.body, true);
  /* 从没挂载过就没有宽限：行缺失照旧直接在下方 */
  const s2 = loadCore();
  const h2 = makeHost(s2);
  const bar2 = makeBar(s2);
  h2.wrap.removeChild(h2.row);
  assert.equal(tick(s2, bar2, h2, 1000), false, 'never mounted: no grace');
  assert.equal(bar2.style.getPropertyValue('visibility'), '', 'never mounted: nothing to hide');
  /* 宽限期的持住隐藏不带出上方形态：离开时还原（切档 / 销毁走 Teardown） */
  const s3 = loadCore();
  const h3 = makeHost(s3);
  const bar3 = makeBar(s3);
  tick(s3, bar3, h3, 1000);
  h3.wrap.removeChild(h3.row);
  assert.equal(tick(s3, bar3, h3, 2000), true);
  assert.equal(bar3.style.getPropertyValue('visibility'), 'hidden');
  s3.zuPillPosTeardown(bar3);
  assert.equal(bar3.style.getPropertyValue('visibility'), '', 'teardown restores visibility');
});

test('core: row swapped in one host commit — the intact slot is re-homed into the new row as is (no teardown, high-water slot width kept)', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(slot.style.width, '688px');
  const oldRow = h.row;
  /* 宿主换代：同一批里旧行摘掉、新行放进来（React commit 的常态）——下一帧才轮到我们 */
  const row2 = newRowWithCaps();
  h.wrap.removeChild(oldRow);
  h.wrap.appendChild(row2);
  h.row = row2; h.caps = row2.children.slice();
  assert.equal(tick(s, bar, h, 1100), true);
  assert.equal(slotOf(bar), slot, 'the very same slot node is reused');
  assert.equal(slot.parentElement, row2, '…now inside the new row');
  assert.equal(bar.parentElement, slot, 'the bar never left its slot');
  assert.equal(bar.style.getPropertyValue('visibility'), '', 'nothing to hide: the bar was never detached');
  assert.equal(oldRow.style.getPropertyValue('flex-wrap'), '', 'old row wrapping restored');
  assert.equal(row2.style.getPropertyValue('flex-wrap'), 'wrap', 'wrapping opened on the new row');
  assert.equal(h.measures.length, 1, 'the re-home frame itself does not measure');
  assert.equal(tick(s, bar, h, 1200), true);
  assert.equal(h.measures.length, 2, 're-measured on the very next frame (the new row may be a different width)');
});

test('core: a row-parent mutation observer re-homes the slot inside the mutation microtask — before the next frame', () => {
  const s = loadCore();
  const armed = [];
  s.MutationObserver = function (cb) {
    this.callback = cb; this.disconnected = false;
    this.observe = (target, opts) => { this.target = target; this.opts = opts; armed.push(this); };
    this.disconnect = () => { this.disconnected = true; };
  };
  const h = makeHost(s);
  const bar = makeBar(s, 680);
  tick(s, bar, h, 1000);
  const slot = slotOf(bar);
  assert.equal(armed.length, 1, 'one observer armed on mount');
  assert.equal(armed[0].target, h.wrap, 'observing the row parent (stable across row generations)');
  assert.deepEqual(host(armed[0].opts), { childList: true }, 'direct children only, no subtree');
  /* 同一批里换行，但还不等下一帧：变异微任务里就该贴回 */
  const row2 = newRowWithCaps();
  h.wrap.removeChild(h.row);
  h.wrap.appendChild(row2);
  armed[0].callback();
  assert.equal(slot.parentElement, row2, 'slot moved into the new row by the observer callback');
  assert.equal(bar.parentElement, slot, 'bar untouched');
  assert.equal(armed.length, 2, 'observer re-armed on the new row');
  assert.equal(armed[0].disconnected, true, 'old observer disconnected');
  h.row = row2; h.caps = row2.children.slice().filter(c => c !== slot);   /* 槽已在行里：胶囊表不能把它算进去 */
  assert.equal(tick(s, bar, h, 1100), true, 'the frame that follows finds everything in place');
  assert.equal(slotOf(bar), slot);
  /* 切回下方：观察器断开 */
  tick(s, bar, h, 1200, false);
  assert.equal(armed[1].disconnected, true, 'observer disconnected on leaving the above form');
  function host(v) { return JSON.parse(JSON.stringify(v)); }
});

test('core: several status rows in one scope — a copy inside a hidden or inactive shell is not taken as the mount target', () => {
  const s = loadCore();
  const h = makeHost(s);
  const stale = makeEl('DIV', { attrs: { 'data-testid': 'composer-status-row' }, clientWidth: 1128 });
  stale.closest = sel => (sel.indexOf('[inert]') === 0 ? {} : null);   /* 在隐藏壳里（设置页底层工作区 / 失活页签） */
  h.scope.insertBefore(stale, h.scope.children[0]);   /* 先序副本 */
  h.scope.querySelectorAll = () => [stale, h.row];
  const bar = makeBar(s, 680);
  assert.equal(tick(s, bar, h, 1000), true);
  assert.equal(slotOf(bar).parentElement, h.row, 'mounted into the live row, not the stale copy');
  /* 只有一份行、或环境不支持复杂选择器时照旧取第一份 */
  const s2 = loadCore();
  const h2 = makeHost(s2);
  const bar2 = makeBar(s2, 680);
  assert.equal(tick(s2, bar2, h2, 1000), true, 'single row: unchanged');
  assert.equal(slotOf(bar2).parentElement, h2.row);
});

test('core: row hidden after mount (no box) — detach to below; row back — re-mount', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  h.row._clientWidth = 0;   /* display:none 的 clientWidth 为 0 */
  assert.equal(tick(s, bar, h, 2000), false, 'measure beat: row has no width');
  assert.equal(slotOf(bar), null);
  assert.equal(bar.parentElement === s.document.body, true);
  assert.equal(bar.style.position, 'fixed');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '', 'host row restored while we are below');
  h.row._clientWidth = 1128;
  assert.equal(tick(s, bar, h, 3000), true, 'row usable again: re-mounted');
});

test('core: the host empty:hidden row (no capsules) is usable — the pill takes the line alone', () => {
  const s = loadCore();
  const h = makeHost(s, { capsules: false });
  h.row._computed = { display: 'none', visibility: 'visible', opacity: '1', columnGap: '8px' };
  const bar = makeBar(s, 680);
  assert.equal(tick(s, bar, h, 1000), true);
  assert.equal(h.row.getClientRects().length, 1, 'row became visible once it has a child');
  assert.equal(h.row.children.length, 1);
  assert.equal(slotOf(bar).parentElement === h.row, true);
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-wrap'), false, 'no capsules: nothing to fold against');
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-alone'), true, 'no capsules: the pill is centred inside its slot');
  /* 胶囊随后出现：不再独占，回到「胶囊右侧」对齐；胶囊再消失：不摘槽、不跳形态 */
  h.row.appendChild(makeEl('BUTTON', { attrs: { 'data-status-capsule': 'git' }, width: 176 }));
  tick(s, bar, h, 2000);
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-alone'), false);
  assert.equal(slotOf(bar).parentElement === h.row, true);
  h.row.children.filter(c => c !== slotOf(bar)).forEach(c => c.remove());
  tick(s, bar, h, 3000);
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-alone'), true);
  assert.equal(bar.parentElement === slotOf(bar), true, 'still mounted');
});

test('core: a row that stays boxless after mounting (hidden some other way) is abandoned with a 4s hold', () => {
  const s = loadCore();
  const h = makeHost(s, { capsules: false, stayHidden: true });
  h.row._computed = { display: 'none', visibility: 'visible', opacity: '1', columnGap: '8px' };
  const bar = makeBar(s, 680);
  assert.equal(tick(s, bar, h, 1000), false);
  assert.equal(slotOf(bar), null, 'slot removed');
  assert.equal(bar.parentElement === s.document.body, true);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '', 'row wrapping restored');
  assert.equal(h.row.children.length, 0, 'row restored to native children only');
  h.row._rects = null;   /* 宿主后来把行显示出来 */
  h.row._computed = { display: 'flex', visibility: 'visible', opacity: '1', columnGap: '8px' };
  assert.equal(tick(s, bar, h, 2000), false, 'inside the hold window: stays below');
  assert.equal(tick(s, bar, h, 5200), true, 'hold expired: re-mounted');
});

test('core: missing row falls back below and recovers automatically', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  h.wrap.removeChild(h.row);
  assert.equal(tick(s, bar, h, 1000), false);
  assert.equal(bar.parentElement === s.document.body, true);
  assert.equal(bar.style.position, 'fixed');
  h.wrap.appendChild(h.row);
  assert.equal(tick(s, bar, h, 1600), true, 'row back: mounted');
});

test('core: switching composer re-mounts into the new row and restores the old one', () => {
  const s = loadCore();
  const hA = makeHost(s);
  const hB = makeHost(s);
  const bar = makeBar(s);
  assert.equal(tick(s, bar, hA, 1000), true);
  const oldSlot = slotOf(bar);
  assert.equal(tick(s, bar, hB, 2000), true);
  assert.equal(oldSlot.parentElement, null, 'old slot removed');
  assert.equal(hA.row.style.getPropertyValue('flex-wrap'), '', 'old row wrapping restored');
  assert.equal(slotOf(bar).parentElement === hB.row, true, 'mounted in the new row');
  assert.equal(hB.row.style.getPropertyValue('flex-wrap'), 'wrap');
});

test('core: teardown removes the slot, restores the host row and returns the bar to body; not sticky', () => {
  const s = loadCore();
  const h = makeHost(s, { hostWrap: 'nowrap' });   /* 宿主自己留过内联值 */
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  h.row._clientWidth = 1086;   /* 余量 680：常规宽 680 放不下 → 紧凑态 */
  tick(s, bar, h, 1500);
  assert.equal(bar.classList.contains('zu-pillpos-compact'), true, 'sanity: compact while mounted');
  s.zuPillPosTeardown(bar);
  assert.equal(slotOf(bar), null, 'bar returned to body (caller owns it)');
  assert.equal(bar.classList.contains('zu-pillpos-compact'), false, 'the compact tier belongs to the above form only');
  assert.equal(bar.style.position, 'fixed');
  assert.equal(bar.style.getPropertyValue('max-width'), '');
  assert.equal(h.row.children.length, 3, 'row restored to native children only');
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'nowrap', "the host's own inline value is restored, not dropped");
  assert.equal(tick(s, bar, h, 2000), true, 'teardown is not sticky: tick re-mounts when still wanted');
  s.zuPillPosTeardown(bar);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), 'nowrap');
});

test('core: switching back to below detaches and restores the row', () => {
  const s = loadCore();
  const h = makeHost(s);
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(tick(s, bar, h, 2000, false), false);
  assert.equal(slotOf(bar), null);
  assert.equal(bar.parentElement === s.document.body, true);
  assert.equal(h.row.style.getPropertyValue('flex-wrap'), '');
  assert.equal(h.row.children.length, 3);
});

/* ---------- v825：状态行外容器的下限高度（宿主 4.2.3 起把容器写成定高——有原生胶囊 48px、没有 0px——并纵向裁剪） ----------
 * 行的内容比容器高时，多出来的那一行落在容器之外，被排在后面的输入卡盖住（真机：两行态只露出顶上 8px）。 */
const bandMin = h => h.wrap.style.getPropertyValue('min-height');
test('core v825 band: the band gets an inline min-height equal to the row content while mounted — 48 on one line, 88 on two — and it is restored on detach', () => {
  const s = loadCore();
  const h = makeHost(s);
  h.row._height = 48;   /* 单行：药丸 32 + 行的下内边距 16（宿主给的是 48；没有原生胶囊时是 0，药丸被裁剩 8px） */
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(bandMin(h), '48px', 'mounted: the band is lifted to the row content in the mount beat itself');
  h.row._height = 88;   /* 两行态：32 + 8 + 32 + 16 */
  h.row._clientWidth = 900;   /* 余量 900 − 382 − 24 = 494 < 680：紧凑后也放不下 → 两行 */
  tick(s, bar, h, 1500);
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-wrap'), true, 'sanity: two-line form');
  assert.equal(bandMin(h), '88px', 'two lines: the band follows the row content on the same beat as the fold');
  h.row._clientWidth = 1128; h.row._height = 48;   /* 余量 722 ≥ 680 + 40：展回常规单行 */
  tick(s, bar, h, 2500);
  assert.equal(slotOf(bar).classList.contains('zu-pillpos-wrap'), false, 'sanity: back to one line');
  assert.equal(bandMin(h), '48px', 'one line again: the band follows back down to the row content');
  assert.equal(tick(s, bar, h, 3000, false), false);
  assert.equal(bandMin(h), '', 'detach restores the band: the host rule takes over again');
  assert.equal(tick(s, bar, h, 4000), true);
  assert.equal(bandMin(h), '48px', 're-mount writes it again');
  s.zuPillPosTeardown(bar);
  assert.equal(bandMin(h), '', 'teardown restores the band too');
});
test('core v825 band: split mode skips the measure beat, so each reconciliation beat syncs the band itself', () => {
  const s = loadCore();
  const h = makeHost(s);
  h.row._height = 48;
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(bandMin(h), '48px');
  /* 拆分态：胶囊壳随行宽自己换行、不经测量拍——行的内容高度变了，由对账拍同步容器 */
  s.zuPillSplitIsApplied = () => true;
  h.row._height = 88;
  assert.equal(tick(s, bar, h, 1100), true);
  assert.equal(bandMin(h), '48px', 'between beats nothing is written (steady frames do pointer reads only)');
  assert.equal(tick(s, bar, h, 1600), true);
  assert.equal(bandMin(h), '88px', 'the beat synced the band');
  assert.equal(h.measures.length, 2, 'the fold measure callback still fires once per beat');
});
test('core v825 band: a ResizeObserver on the row syncs the band the moment the row content changes, and is disarmed on detach', () => {
  const s = loadCore();
  const armed = [];
  s.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = 0; armed.push(this); }
    observe(el) { this.observed.push(el); }
    disconnect() { this.disconnected++; }
  };
  const h = makeHost(s);
  h.row._height = 48;
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(armed.length, 1, 'one observer armed at mount');
  assert.deepEqual(armed[0].observed, [h.row], 'it observes the row');
  h.row._height = 88;   /* 拆分态的胶囊壳换行：行内容变高，观察器在同一帧回调，不等测量拍 */
  armed[0].cb();
  assert.equal(bandMin(h), '88px', 'synced from the observer callback');
  /* 摘槽后观察器已断：残留的回调不再动容器 */
  assert.equal(tick(s, bar, h, 2000, false), false);
  assert.equal(armed[0].disconnected >= 1, true, 'observer disconnected on detach');
  assert.equal(bandMin(h), '');
  const before = bandMin(h);
  h.row._height = 88;
  armed[0].cb();
  assert.equal(bandMin(h), before, 'a late callback after detach writes nothing');
});
test('core v825 band: a row rebuilt inside a new band — the old band is restored, the new one follows the new row', () => {
  const s = loadCore();
  const h = makeHost(s);
  h.row._height = 48;
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(bandMin(h), '48px');
  const oldWrap = h.wrap;
  /* 宿主换代把行连同容器一起重建：旧行先摘掉，新容器（带着新行）稍后到位——走宽限期后的重新挂载 */
  h.wrap.removeChild(h.row);
  assert.equal(tick(s, bar, h, 2000), true);
  assert.equal(bandMin({ wrap: oldWrap }), '', 'the old band (still in the document) is restored when the slot is detached');
  const wrap2 = makeEl('DIV', { className: '@container' });
  const row2 = newRowWithCaps();
  row2._height = 88;
  wrap2.appendChild(row2);
  h.scope.insertBefore(wrap2, h.card);
  h.row = row2; h.caps = row2.children.slice(); h.wrap = wrap2;
  assert.equal(tick(s, bar, h, 2600), true, 're-mounted into the new row');
  assert.equal(slotOf(bar).parentElement, row2);
  assert.equal(bandMin(h), '88px', 'the new band follows the new row content');
});
test('core v825 band: a min-height someone else wrote on the band is not mistaken for ours on detach', () => {
  const s = loadCore();
  const h = makeHost(s);
  h.row._height = 48;
  const bar = makeBar(s);
  tick(s, bar, h, 1000);
  assert.equal(bandMin(h), '48px');
  h.wrap.style.setProperty('min-height', '120px');   /* 宿主或别的代码后来改了内联值 */
  assert.equal(tick(s, bar, h, 2000, false), false);
  assert.equal(bandMin(h), '120px', 'no longer ours: left alone');
});

/* ---------- #517 时间线裁剪护栏（10 分片的裁剪函数原样切片求值） ---------- */
function loadClip() {
  const start = CLIP_SRC.indexOf('var clipTarget = null'),
    end = CLIP_SRC.indexOf('function releasePads()');
  assert.ok(start > 0 && end > start, 'clip block anchors');
  const tl = makeEl('DIV', { attrs: { 'data-testid': 'v4-timeline' } });
  tl.getBoundingClientRect = () => ({ bottom: tl._bottom, height: tl._height });
  tl._bottom = 713; tl._height = 658;
  tl.contains = () => true;
  const shell = makeEl('DIV', { attrs: { 'data-testid': 'v4-pane-shell-a' } });
  shell.querySelector = sel => (sel === '[data-testid="v4-timeline"]' ? tl : null);
  const composer = makeEl('TEXTAREA');
  composer.closest = sel => (sel === '[data-testid^="v4-pane-shell-"]' ? shell : null);
  const s = { composer };
  vm.createContext(s);
  vm.runInContext(CLIP_SRC.slice(start, end), s);
  return { s, tl };
}
test('clip guard: a normal cut still clips; a cut that would hide the whole timeline is refused', () => {
  const { s, tl } = loadClip();
  s.syncPillClip(673);   /* 药丸上缘：只裁掉药丸背后那 40px */
  assert.equal(tl.style.clipPath, 'inset(0px 0px 40px 0px)');
  s.syncPillClip(0);   /* 锚点零矩形（真机实测：整幅裁剪让对话与输入框一起消失） */
  assert.equal(tl.style.clipPath, '', 'a full-height clip must clear instead of hide everything');
  s.syncPillClip(-1); s.syncPillClip(NaN); s.syncPillClip(undefined);
  assert.equal(tl.style.clipPath, '');
  s.syncPillClip(12);   /* 卡片几乎贴到时间线顶：同样拒绝 */
  assert.equal(tl.style.clipPath, '', 'cut within 1px of the full height is refused too');
});

/* ---------- 00/06/09/10/12 挂接点源码契约锁 ---------- */
test('contract: LS key is opt-out — the above mode is the default, only an explicit "below" keeps the pill below', () => {
  assert.ok(BOOT_SRC.includes('pillPos: "zusage3.pillPos"'), 'LS key registered');
  assert.match(BOOT_SRC, /pillPos: "above",/, 'state default is the merged (above) form');
  const gates = BOOT_SRC.match(/ls\(LS\.pillPos, ""\) === "below"/g) || [];
  assert.equal(gates.length, 1, 'read gate exists exactly once');
  const assignments = BOOT_SRC.match(/state\.pillPos = "below";/g) || [];
  assert.equal(assignments.length, 1, 'the only direct "below" assignment is the gated read');
  assert.doesNotMatch(BOOT_SRC, /state\.pillPos = "above";/, 'nothing writes "above" through a bare assignment');
  assert.ok(/function setPillPos\(pos\) \{\s*\n\s*state\.pillPos = pos === "below" \? "below" : "above";/.test(BOOT_SRC), 'setter normalizes non-below to above');
  assert.ok(BOOT_SRC.includes('k !== LS.barJust && k !== LS.pillPos'), 'cross-window display-pref whitelist carries pillPos');
});

test('contract: settings UI — pill-only block, two options, above is the default, handler normalizes', () => {
  assert.match(DOM_SRC, /class="zu-pillpos-block"/);
  assert.match(DOM_SRC, /value="below"' \+ \(state\.pillPos === "below" \? " checked" : ""\)/, 'below is pre-checked only when stored explicitly');
  assert.match(DOM_SRC, /value="above"' \+ \(state\.pillPos !== "below" \? " checked" : ""\)/, 'above is pre-checked unless stored explicitly below');
  assert.match(DOM_SRC, /zu-pillpos-choice" name="zu-pillpos-'/);
  assert.match(SET_SRC, /classList\.contains\("zu-pillpos-choice"\)/);
  /* v818：勾选才写偏好；v819 起独立胶囊卡退役，处理器回归单一动作 */
  assert.match(SET_SRC, /if \(t2\.checked\) setPillPos\(t2\.value\);/);
});

test('contract: slot stylesheet — wraps onto its own line, collapses when the bar is hidden or absent', () => {
  assert.match(DOM_SRC, /\.zu-pillpos-slot\{flex:0 1 auto;min-width:max-content;max-width:100%;display:flex;align-items:center;justify-content:flex-start\}/, 'single-line base: never narrower than the bar');
  assert.match(DOM_SRC, /\.zu-pillpos-slot\.zu-pillpos-wrap\{flex:0 0 100%;min-width:0;justify-content:center\}/, 'two-line form owns a full line');
  assert.match(DOM_SRC, /\.zu-pillpos-slot\.zu-pillpos-alone\{justify-content:center\}/, 'without native capsules the lone pill is centred inside its slot');
  /* 紧凑态只收紧内边距与分隔线间距：不改字号、不动速度格的内边距（它有自己的档位规则）、不裁内容 */
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact\{padding-left:4px;padding-right:4px\}/, 'compact tier: bar padding');
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact \.zu-main\{gap:0\}/, 'compact tier: main gap');
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact \.zu-main>\.it:not\(\.zu-speed\)\{padding-left:4px;padding-right:4px\}/, 'compact tier: cell padding, speed cell excluded');
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact \.zu-main>\.it\.zu-speed\{margin-right:4px\}/, 'compact tier: speed cell outer margin only (its padding belongs to the speed tiers)');
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact \.zu-main>\.sep\{margin-left:2px;margin-right:2px\}/, 'compact tier: separator margins');
  assert.match(DOM_SRC, /\.zusage-root\.zu-pill\.zu-pillpos-compact \.zu-gear\{padding-left:4px;padding-right:4px\}/, 'compact tier: gear padding');
  assert.ok(!/zu-pillpos-compact[^{]*\{[^}]*font-size/.test(DOM_SRC), 'compact tier never changes the font size');
  assert.ok(!/zu-pillpos-compact[^{]*\{[^}]*width:/.test(DOM_SRC), 'compact tier never fixes a width (nothing is squeezed or clipped)');
  for (const m of DOM_SRC.matchAll(/\.zusage-root\.zu-pill\.zu-pillpos-compact[^{]*\{([^}]*)\}/g)) {
    assert.ok(m[1].split(';').every(d => /^(padding|margin)-(left|right)|gap$/.test(d.trim().replace(/:.*$/, ''))), 'compact tier touches spacing only: ' + m[0]);
  }
  assert.ok(!/overflow:\s*hidden[^}]*\}[^}]*zu-pillpos-compact/.test(DOM_SRC), 'compact tier never clips');
  assert.match(DOM_SRC, /\.zu-pillpos-slot:not\(:has\(>\.zusage-root\)\),\.zu-pillpos-slot:has\(>\.zusage-root\[style\*=\\"display: none\\"\]\)\{display:none\}/, 'hidden bar / orphan slot collapse (native capsules return to the host layout)');
});

test('contract: mount shard — tick drives the pill branch, above form releases the pad and keeps the timeline unclipped', () => {
  assert.match(MOUNT_SRC, /var pillAbove = state\.theme === "pill" && zuPillPosTick\(bar, composer, state\.pillPos === "above"/);
  /* v818：above 分支内新增胶囊布局每帧对账（zuPillSplitTick），锁放行该语句、仍锁进入/退出的语义 */
  assert.match(MOUNT_SRC, /if \(pillAbove\) \{\s*\n\s*if \(!pillAboveActive\) \{[\s\S]*?releasePads\(\);\s*\n\s*\}\s*\n[\s\S]*?syncPillClip\(null\);\s*\n[\s\S]*?zuPillSplitTick\(bar, main, state\.barOrder, state\.pillSplit\);\s*\n\s*zuPillFoldFrame\(\);[^\n]*\n\s*\} else \{\s*\n\s*if \(pillAboveActive\) pillAboveActive = false;/, 'entering above releases the pad; every above frame clears the clip, reconciles the split and re-homes the folded-items button');
  assert.match(MOUNT_SRC, /if \(state\.theme === "pill" && !pillAbove\) \{\s*\n\s*ensureCardPad\(\);/, 'below pad/visibility only when not mounted above');
  assert.match(MOUNT_SRC, /if \(!pillAbove\) \{\s*\n\s*anchor = /, 'below geometry (anchor/ar reads) skipped in above form');
  assert.match(MOUNT_SRC, /zuPillPosTeardown\(bar\); pillAboveActive = false;/, 'applyBarTheme leaves pill: detach');
  assert.match(MOUNT_SRC, /if \(!pill && pillAboveActive\) \{ zuPillPosTeardown\(bar\); pillAboveActive = false; \}/, 'leaving the pill theme detaches the slot');
  assert.match(MOUNT_SRC, /function dispose\(\) \{\s*\n\s*if \(instanceDisposed\) return;\s*\n\s*if \(typeof zuPillPosTeardown === "function"\)/, 'dispose detaches the slot');
  assert.match(MOUNT_SRC, /anchorRect: ar \? \[/, 'mount diagnostics tolerate the above form (no geometry reads)');
  /* 让位带：药丸主题下的每一处都必须在上方形态让位（输入卡下方不留空带）。
   * 真浏览器实测教训：track 帧的补带条件原含 `!paddedCard`——上方形态归还让位带后它恒真，下一帧又把带子补回去。 */
  const ungated = MOUNT_SRC.split('\n').filter(line => /ensureCardPad\(\);/.test(line) && !/!pillAboveActive/.test(line));
  assert.equal(ungated.length, 3, 'remaining ensureCardPad() calls are the default-theme one, the gated track one and the below-pill block');
  assert.match(MOUNT_SRC, /\} else if \(cardCache && \(state\.theme === "pill" \? !pillAboveActive : \(!paddedCard \|\| paddedCard\.style\.marginBottom !== CARD_MARGIN\)\)\) \{\s*\n\s*ensureCardPad\(\);/, 'track-frame pad restore is skipped entirely in the above form (a released pad must not be re-applied by !paddedCard)');
  /* 挂载对账点：上方形态不让 mountBelowCard 把条从槽里拽回 body。
   * 未门控的调用只允许出现在「上方形态下不可达」的分支里——新增第 5 处必须先归类：
   * ① 默认档 else 分支；② setComposer 仅条带 zu-in（in-card 形态专属类）时；③④ 仅 cardMode（默认档专属）为真时。 */
  const ungatedCalls = MOUNT_SRC.split('\n').map(line => line.trim()).filter(line => /mountBelowCard\(\);/.test(line) && !/!pillAboveActive/.test(line));
  assert.deepEqual(ungatedCalls.map(line => line.replace(/\s*\/\/.*$/, '')), [
    'else { mountBelowCard(); ensureCardPad(); }',
    'if (bar.classList.contains("zu-in")) mountBelowCard();',
    'mountBelowCard();',
    'if (!cardMode) mountBelowCard();',
  ]);
  /* ②③④ 的可达性前提本身也要锁住：药丸档下 cardMode 恒假、zu-in 不残留 */
  assert.match(MOUNT_SRC, /cardMode = state\.theme !== "pill" && mountInCard\(\);/, 'pill theme never enters cardMode');
  assert.match(MOUNT_SRC, /cardMode = false;\s*\n\s*if \(!pillAboveActive\) \{ mountBelowCard\(\); ensureCardPad\(\); \}/, 'pill branch leaves cardMode before mounting');
  /* 挂载诊断：上方形态没有下方锚点矩形（ar 为 null）——诊断块自成一种挂载形态且不得裸读 ar（否则每个诊断拍抛错、诊断落不了盘） */
  assert.match(MOUNT_SRC, /var mountMode = pillAbove \? "pill-above" : cardMode \? "in-card" : "below-card";/, 'mount diag has its own mode for the above form');
  assert.match(MOUNT_SRC, /if \(slot === 0 && mountDiagDue\(mountMode\)\) \{/, 'diag keyed by that mode');
  assert.match(MOUNT_SRC, /version: VERSION, mode: mountMode, bodyPE:/, 'diag record carries that mode');
  assert.match(MOUNT_SRC, /bottomGap: ar \? Math\.round\(innerHeight - ar\.bottom\) : null,/, 'bottomGap tolerates the missing anchor rect');
  /* 下方几何块之外不得残留任何裸读的 ar.*：整段下方几何包在 if (!pillAbove) 里，块外只允许 `ar ? … : …` 形态 */
  const a0 = MOUNT_SRC.indexOf('var anchor = null, ar = null;');
  const b0 = MOUNT_SRC.indexOf('if (!pillAbove) {', a0);
  assert.ok(a0 > 0 && b0 > a0, 'below geometry block anchor');
  let depth = 0, end = -1;
  for (let i = MOUNT_SRC.indexOf('{', b0); i < MOUNT_SRC.length; i++) {
    if (MOUNT_SRC[i] === '{') depth++;
    else if (MOUNT_SRC[i] === '}' && --depth === 0) { end = i; break; }
  }
  assert.ok(end > b0 && /^\s*else if \(typeof quotaFloatCache/.test(MOUNT_SRC.slice(end + 1, end + 60)), 'below geometry block end located');
  /* 先剔掉 `ar ? … : null` 整段已判空的表达式，块外再出现 ar.* 就都是裸读 */
  const outside = MOUNT_SRC.slice(end + 1).replace(/\bar \? [^;\n]*?: null/g, '');
  const bare = [...outside.matchAll(/\bar\.(left|top|right|bottom|width|height)\b/g)].map(m => m[0]);
  assert.deepEqual(bare, [], 'no anchor-rect read survives outside the below block');
  /* 双条去重：上方形态的条既不在卡片内也不在 body——同一胶囊行就是它的容器 */
  assert.match(MOUNT_SRC, /function dedupPillRow\(\) \{[\s\S]{0,400}?return pe\.classList\.contains\("zu-pillpos-slot"\) \? pe\.parentElement : null;\s*\n\s*\}/, 'container resolver for the above form');
  assert.match(MOUNT_SRC, /\} else if \(pillRow && pillRow\.querySelectorAll\) \{\s*\n\s*pillRow\.querySelectorAll\("\.zusage-root"\)\.forEach\(function \(b\) \{ if \(b !== bar\) bars\.push\(b\); \}\);/, 'rivals are collected from the same row');
  assert.match(MOUNT_SRC, /var sameCard = \(cardHost && b\.parentElement === cardHost\) \|\| \(!!pillRow && pillRow\.contains\(b\)\);/, 'same-row bars count as same-container rivals');
});

test('contract: #517 clip guard is in the clip function', () => {
  assert.match(CLIP_SRC, /var tr = tl\.getBoundingClientRect\(\);\s*\n\s*var cut = Math\.max\(0, Math\.round\(tr\.bottom - cutY\)\);[\s\S]*?if \(cut >= tr\.height - 1\) \{ clearPillClip\(\); return; \}/);
});

test('contract: built overlay.js carries the shard, the slot stylesheet and never a capsule impersonation', () => {
  const overlayBlob = read('overlay.js');
  assert.ok(overlayBlob.includes('zuPillPosTick'), 'core shard is part of the built artifact');
  assert.ok(overlayBlob.includes('.zu-pillpos-slot{'), 'slot stylesheet is part of the built artifact');
  assert.ok(overlayBlob.includes('.zusage-root.zu-pill.zu-pillpos-compact .zu-main>.it:not(.zu-speed){'), 'compact tier stylesheet is part of the built artifact');
  assert.ok(overlayBlob.includes('if (cut >= tr.height - 1) { clearPillClip(); return; }'), 'clip guard is part of the built artifact');
  assert.ok(!overlayBlob.includes('data-status-capsule="zu-pillpos'), 'slot never impersonates a native capsule');
});
