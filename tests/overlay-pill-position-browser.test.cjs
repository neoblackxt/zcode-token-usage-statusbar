/* clean 分叉：药丸位置＝输入框上方（specs/pill-position.md）的真浏览器行为测试。
 * 夹具按真机结构重建输入区（ZCode 4.2.0 量测，4.2.3 补上行外容器）：pane-shell › [data-testid="v4-timeline"]（滚动容器）›
 * [data-testid="v4-composer"]（sticky 停靠）› 容器（.pp-band：container-type、定高——有原生胶囊 48px、没有 0px——并 overflow-y:clip，
 * 裁剪边距 8px）› [data-testid="composer-status-row"]（flex / items-center / justify-center / gap-2 / pb-4 / empty:hidden），
 * 输入卡是状态行容器的兄弟；原生胶囊 108 / 176 / 98（真机实测）。全部走公开路径：真实 overlay.js + ⚙ 面板里的单选项。
 *
 * 真机第一轮实测暴露的四个缺陷各有一条行为级断言守住：
 * ① 条保持 fixed（样式表基础规则）→ 槽高塌成 0、条盖住原生胶囊；② 原生胶囊居中，条挂在行末把胶囊整体推偏；
 * ③ 固定 300px 的槽裁掉 665~697px 的条；④ 时间线被写成整幅裁剪，对话与输入框一起消失。
 * ⑤（v825，ZCode 4.2.3）行外容器是定高并纵向裁剪的：折到第二行的条、没有原生胶囊时独占一行的条落在容器之外，
 *    被输入卡盖住——assertSingleLine / assertTwoLines 里的 assertBandCovers 守住。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  skipReason,
  startBrowser,
  reset,
  delay,
  withSettings,
  choose,
} = require('./helpers/pill-theme-fixture.cjs');

/* 页面侧：在某个 pane 里搭真机同构的输入区（自包含，经 toString() 送进夹具页面）。 */
function buildHost(paneId, cardId, left, width) {
  const pane = document.getElementById(paneId);
  pane.setAttribute('data-testid', 'v4-pane-shell-' + paneId.slice(-1));
  Object.assign(pane.style, { left: left + 'px', top: '40px', width: width + 'px', height: '380px' });
  if (!document.getElementById('pp-host-style')) {
    const st = document.createElement('style');
    st.id = 'pp-host-style';
    st.textContent = '.pp-band{container-type:inline-size;min-width:0;max-width:100%;padding:0 12px;height:0;overflow-y:clip;overflow-clip-margin:8px;transition:height 220ms ease-out}'
      + '.pp-band:has([data-status-capsule]:not([inert])){height:48px}'   /* ZCode 4.2.3：宿主把行外容器写成定高并纵向裁剪 */
      + '.pp-row{display:flex;min-width:0;max-width:100%;align-items:center;justify-content:center;gap:8px;padding-bottom:16px}'
      + '.pp-row:empty{display:none}'
      + '.pp-cap{box-sizing:border-box;flex:0 0 auto;height:32px;max-width:256px;display:inline-flex;align-items:center;gap:6px;padding:0 10px;border-radius:9999px;'
      + 'border:1px solid rgba(13,13,13,.12);background:#fff;font:13px/1 system-ui,sans-serif;white-space:nowrap;color:#333}';
    document.head.appendChild(st);
  }
  const tl = document.createElement('div');
  tl.setAttribute('data-testid', 'v4-timeline');
  tl.style.cssText = 'position:absolute;left:0;right:0;top:0;height:380px;overflow-y:auto';
  tl.innerHTML = '<div style="height:2000px"></div>';
  const region = document.createElement('div');
  region.setAttribute('data-testid', 'v4-composer');
  region.className = 'chat-composer-region';
  region.style.cssText = 'position:sticky;left:0;right:0;bottom:0;padding-bottom:48px';   // 原生底部留白：下方形态的条浮在这里
  const box = document.createElement('div');
  box.className = 'pp-band';
  const row = document.createElement('div');
  row.id = 'pp-row-' + paneId;
  row.className = 'pp-row';
  row.setAttribute('data-testid', 'composer-status-row');
  [['todo', '已完成 3', 108], ['git', '文件变更', 176], ['activity', '活动历史', 98]].forEach(function (c) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-status-capsule', c[0]);
    b.className = 'pp-cap';
    b.style.width = c[2] + 'px';
    b.textContent = c[1];
    row.appendChild(b);
  });
  box.appendChild(row);
  region.appendChild(box);
  const card = document.getElementById(cardId);
  region.appendChild(card.closest('.highspeed-composer-surface') || card);   // pane-b 的卡包在高速输入面里：连同包装一起搬
  tl.appendChild(region);
  pane.appendChild(tl);
}

/* 页面侧探针：某个实例（按 data-zusage-slot）的条、槽、原生胶囊、状态行、输入卡与时间线裁剪的几何。 */
function probeHost(paneId, slotIndex) {
  const pane = document.getElementById(paneId);
  const row = pane.querySelector('[data-testid="composer-status-row"]');
  const bar = document.querySelector('.zusage-root[data-zusage-slot="' + slotIndex + '"]');
  if (!bar || !row) throw new Error('probe: bar ' + slotIndex + ' or status row missing');
  const r2 = x => Math.round(x * 100) / 100;
  const R = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r2(r.left), t: r2(r.top), r: r2(r.right), b: r2(r.bottom), w: r2(r.width), h: r2(r.height) }; };
  const slot = bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot') ? bar.parentElement : null;
  const card = pane.querySelector('.card');
  const cardBox = card.closest('.highspeed-composer-surface') || card;   /* 输入卡（pane-b 的卡包在高速输入面里）：状态行容器的兄弟 */
  const barR = bar.getBoundingClientRect();
  const hit = document.elementFromPoint(barR.left + barR.width / 2, barR.top + barR.height / 2);
  return {
    mounted: !!slot, inBody: bar.parentElement === document.body,
    position: getComputedStyle(bar).position, display: getComputedStyle(bar).display,
    slotLast: !!slot && row.lastElementChild === slot, wrap: !!slot && slot.classList.contains('zu-pillpos-wrap'),
    slotW: slot ? slot.style.width : null, slotDisplay: slot ? getComputedStyle(slot).display : null,
    owner: slot ? slot.getAttribute('data-zusage-slot-owner') : null,
    rowWrap: row.style.getPropertyValue('flex-wrap'),
    row: R(row), bar: R(bar), slot: R(slot), caps: [...row.querySelectorAll('[data-status-capsule]')].map(R),
    band: R(row.parentElement), bandMin: row.parentElement.style.getPropertyValue('min-height'), card: R(cardBox),
    hitBar: !!hit && bar.contains(hit),   /* 条中心点的最上层是不是条自己（被输入卡盖住 / 被容器裁掉时为 false） */
    slotsInDoc: document.querySelectorAll('.zu-pillpos-slot').length,
    cardPad: card.style.marginBottom, cardPadAttr: card.hasAttribute('data-zu-card-pad'),
    clip: pane.querySelector('[data-testid="v4-timeline"]').style.clipPath,
    pillPos: localStorage.getItem('zusage3.pillPos'),
  };
}

/* 页面侧探针：行级折叠（放不下时的最后一级）的形态。 */
function probeFold(slotIndex) {
  const bar = document.querySelector('.zusage-root[data-zusage-slot="' + slotIndex + '"]');
  const main = bar.querySelector('.zu-main'), more = bar.querySelector('.zu-more'), slot = bar.parentElement;
  const row = document.querySelector('#pane-a [data-testid="composer-status-row"]');
  return {
    wrap: !!(slot && slot.classList.contains('zu-pillpos-wrap')),
    folded: [...main.querySelectorAll('.it[data-zu-folded="1"]')].map(c => c.dataset.zuKey || 'system'),
    visibleCells: [...main.querySelectorAll('.it:not([data-zu-folded="1"])')].map(c => c.dataset.zuKey || 'system'),
    moreVisible: more.dataset.zuVisible === '1', moreCount: (more.querySelector('.zu-more-count') || {}).textContent || '',
    moreParentIsBar: more.parentElement === bar,
    mainOver: main.scrollWidth - main.clientWidth, barW: bar.getBoundingClientRect().width, rowW: row.clientWidth,
    foldedSeps: main.querySelectorAll('.sep[data-zu-folded="1"]').length,
    shownSeps: main.querySelectorAll('.sep:not([data-zu-folded="1"])').length,
    seps: main.querySelectorAll('.sep').length,
  };
}

const center = r => (r.l + r.r) / 2;
const midY = r => (r.t + r.b) / 2;
const boxInside = (inner, outer, tol) => inner.l >= outer.l - tol && inner.r <= outer.r + tol && inner.t >= outer.t - tol && inner.b <= outer.b + tol;

/* v825（ZCode 4.2.3）：行外容器是宿主写死的定高（有原生胶囊 48px、没有 0px）并 overflow-y:clip，输入卡是它的下一个兄弟、
 * 背景不透明。挂入期间容器必须至少和行的内容一样高（内联 min-height），行才不会伸到输入卡底下、条才不会被盖住：
 * 两行态的第二行、没有原生胶囊时独占一行的条都靠这一条。 */
function assertBandCovers(g, note) {
  assert.ok(g.band.h >= g.row.h - 0.5, note + ': the band is at least as tall as the row content: ' + JSON.stringify({ band: g.band, row: g.row, bandMin: g.bandMin }));
  assert.ok(g.row.b <= g.card.t + 0.5, note + ': the row does not run under the composer card: ' + JSON.stringify({ row: g.row, card: g.card }));
  assert.equal(g.hitBar, true, note + ': the pill centre is hit-testable — not covered by the card, not clipped by the band');
}

/* 单行态：条在行末槽内、文档流内、不裁不溢出、不压原生胶囊；行换行开着；时间线不裁；输入卡无让位带。
 * 没有原生胶囊时（宿主 empty:hidden 行）跳过与胶囊相对位置的判定。 */
function assertSingleLine(g, note) {
  assert.equal(g.mounted, true, note + ': pill is mounted in a slot');
  assert.equal(g.position, 'static', note + ': in-flow (stylesheet .zusage-root{position:fixed} must be overridden)');
  assert.equal(g.inBody, false, note + ': bar left the body');
  assert.equal(g.slotLast, true, note + ': slot is the last child of the row');
  assert.equal(g.wrap, false, note + ': single line');
  assert.equal(g.rowWrap, 'wrap', note + ': row wrapping is on while mounted');
  assert.ok(g.slot.h >= Math.max(20, g.bar.h - 0.5), note + ': slot is tall enough for the bar: ' + JSON.stringify([g.slot, g.bar]));
  assert.ok(boxInside(g.bar, g.slot, 0.5), note + ': bar box stays inside the slot: ' + JSON.stringify([g.bar, g.slot]));
  assert.ok(g.slot.w >= g.bar.w - 0.5, note + ': slot is never narrower than the bar');
  const last = g.caps[g.caps.length - 1];
  if (g.caps.length) {
    assert.ok(g.bar.l >= last.r + 7.5, note + ': bar sits right of the native capsules without overlap: ' + JSON.stringify([g.bar, last]));
    assert.ok(Math.abs(midY(g.bar) - midY(last)) <= 2, note + ': bar and native capsules share one line');
  }
  assert.equal(g.clip, '', note + ': timeline is not clipped in the above form');
  assert.equal(g.cardPad, '', note + ': no pad band below the composer card');
  assert.equal(g.cardPadAttr, false, note + ': no pad band attribute');
  assertBandCovers(g, note);
}
/* 两行态：胶囊一行（恢复宿主自己的居中）、药丸独占下一行且整行居中、条不被钳窄。
 * 首行还带着别的宿主子项时（它们和胶囊一起作为一行整体居中）跳过「胶囊单独居中」的判定。 */
function assertTwoLines(g, note, opts) {
  assert.equal(g.mounted, true, note + ': still mounted when folded');
  assert.equal(g.position, 'static', note);
  assert.equal(g.wrap, true, note + ': slot takes its own line');
  const last = g.caps[g.caps.length - 1];
  assert.ok(g.slot.t >= last.b - 0.5, note + ': slot is below the capsule line: ' + JSON.stringify([g.slot, last]));
  assert.ok(Math.abs(g.slot.w - g.row.w) <= 1, note + ': slot spans the whole row: ' + JSON.stringify([g.slot, g.row]));
  assert.ok(boxInside(g.bar, g.slot, 0.5), note + ': bar box stays inside the slot');
  assert.ok(Math.abs(center(g.bar) - center(g.row)) <= 2, note + ': the pill line is centred: ' + JSON.stringify([g.bar, g.row]));
  if (!(opts && opts.skipCapsCentered)) {
    assert.ok(Math.abs(center({ l: g.caps[0].l, r: last.r }) - center(g.row)) <= 1, note + ': native capsules are centred again on their own line');
  }
  assert.equal(g.clip, '', note + ': timeline is not clipped');
  assertBandCovers(g, note);
}

test('pill position: above form rides in the native status capsule row (isolated fixture)', { skip: skipReason, timeout: 240000 }, async t => {
  const b = await startBrowser(t);
  const geo = () => b.evaluate(`(${probeHost.toString()})('pane-a', 0)`);
  const CLICK = value => b.evaluate(`(() => {
    const r = document.querySelector('.zu-settings .zu-pillpos-choice[value="${value}"]');
    if (!r) throw new Error('pill position choice ${value} missing');
    r.click();
  })()`);
  const setPillPos = value => withSettings(b, 0, () => CLICK(value));
  /* 等待表达式必须判空：行被宿主摘走的那一拍，条还在脱离文档的旧槽里（下一帧才被救回 body） */
  const mountedAbove = `(() => {
    const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]');
    return !!bar && getComputedStyle(bar).position === 'static' && !!bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot');
  })()`;
  const unmounted = `(() => {
    const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]');
    return !!bar && bar.parentElement === document.body && getComputedStyle(bar).position === 'fixed';
  })()`;
  /* 行宽 = 原生胶囊整段（含胶囊之间的间距）+ 间距 + 槽宽（高水位）+ 余量：用「余量」驱动单行 / 两行对账。
   * 行宽按实测 clientWidth 反推（时间线滚动条、容器内边距都算在内），不按 pane 宽度推算。 */
  const setSlack = async (hwm, slack) => b.evaluate(`(() => {
    const pane = document.querySelector('#pane-a'), row = document.querySelector('#pane-a [data-testid="composer-status-row"]');
    const list = [...row.querySelectorAll('[data-status-capsule]')].map(c => c.getBoundingClientRect());
    const caps = list.length ? Math.max(...list.map(c => c.right)) - Math.min(...list.map(c => c.left)) : 0;   // 含胶囊之间的间距
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    const want = Math.round(caps + gap + ${hwm} + ${slack});   // 目标行宽
    pane.style.width = Math.round(pane.getBoundingClientRect().width + want - row.clientWidth) + 'px';
  })()`);

  /* ---------- 缺省：不存任何偏好就并入原生状态胶囊行 ---------- */
  await reset(b, { stored: 'pill', narrow: true, width: 1300 });
  await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1152)`);   // 行宽 1128（真机 1770×720 视口实测）
  await b.waitFor(mountedAbove, 'default: the pill did not mount into the native status capsule row');
  await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const dflt = await geo();
  assertSingleLine(dflt, 'default');
  assert.equal(dflt.pillPos, null, 'default writes nothing to storage');

  /* ---------- 显式选「输入框下方」：下方形态，宿主结构照常工作 ---------- */
  await reset(b, { stored: 'pill', narrow: true, width: 1300, ls: { 'zusage3.pillPos': 'below' } });
  await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1152)`);
  await b.waitFor(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath.indexOf('inset') === 0`, 'below form: timeline was not clipped');
  const below = await geo();
  assert.equal(below.position, 'fixed', 'the explicit "below" choice keeps the below form');
  assert.equal(below.inBody, true);
  assert.equal(below.mounted, false);
  assert.equal(below.slotsInDoc, 0, 'no slot anywhere in the below form');
  assert.equal(below.rowWrap, '', 'host row untouched in the below form');
  assert.equal(below.bandMin, '', 'the band carries no inline min-height in the below form (the host rule rules)');
  assert.equal(below.pillPos, 'below', 'the stored value is the explicit "below"');
  assert.deepEqual(below.caps.map(c => c.w), [108, 176, 98]);
  assert.ok(Math.abs(center({ l: below.caps[0].l, r: below.caps[2].r }) - center(below.row)) <= 1, 'host: native capsules are centred without the pill');

  await t.test('below form: a zero-rect anchor can no longer clip the whole timeline away', async () => {
    const out = await b.evaluate(`new Promise(resolve => {
      const native = Element.prototype.getBoundingClientRect;
      /* 锚点卡瞬间量出零矩形（真机实测的整幅裁剪现场）：pane 内除输入框与时间线外的盒子一律零矩形 */
      Element.prototype.getBoundingClientRect = function () {
        if (this.closest('#pane-a') && this.tagName !== 'TEXTAREA' && this.getAttribute('data-testid') !== 'v4-timeline') return new DOMRect(0, 0, 0, 0);
        return native.call(this);
      };
      const tl = document.querySelector('#pane-a [data-testid="v4-timeline"]');
      const seen = new Set(), t0 = performance.now();
      (function loop() {
        seen.add(tl.style.clipPath || '');
        if (performance.now() - t0 < 1500) return requestAnimationFrame(loop);
        Element.prototype.getBoundingClientRect = native;
        resolve({ seen: [...seen], tlH: native.call(tl).height });
      })();
    })`);
    assert.ok(out.seen.includes(''), 'the zero-anchor path ran and cleared the clip: ' + JSON.stringify(out));
    for (const clip of out.seen) {
      const m = /^inset\(0px 0px (\d+)px( 0px)?\)$/.exec(clip);
      if (m) assert.ok(Number(m[1]) < out.tlH - 1, 'a clip that hides the whole timeline must never be written: ' + JSON.stringify(out));
    }
    await b.waitFor(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath.indexOf('inset') === 0`, 'below form: clip did not come back after the anchor recovered');
  });

  /* ---------- 选「输入框上方」 ---------- */
  await setPillPos('above');
  await b.waitFor(mountedAbove, 'above form did not mount');
  await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const up = await geo();
  assertSingleLine(up, 'above');
  assert.equal(up.pillPos, 'above');
  assert.equal(up.owner, '0', 'slot is owned by this instance');
  assert.deepEqual(up.caps.map(c => c.w), [108, 176, 98], 'native capsules are not squeezed');
  assert.ok(center({ l: up.caps[0].l, r: up.bar.r }) <= center(up.row) + 8 && center({ l: up.caps[0].l, r: up.bar.r }) >= center(up.row) - 8,
    'capsules + pill form one centred group: ' + JSON.stringify([up.caps[0], up.bar, up.row]));
  assert.ok(up.caps[0].l < below.caps[0].l - 50, 'native capsules give way to the left so that the pill fits on their line');
  assert.ok(up.slot.w >= up.bar.w + 7.5, 'slot keeps the high-water margin');

  await t.test('high-water slot: capsules move once when the pill grows and stay put when it shrinks again', async () => {
    const a = await geo();
    await b.evaluate(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); bar.style.minWidth = Math.round(bar.getBoundingClientRect().width + 140) + 'px'; })()`);
    await b.waitFor(`parseFloat(document.querySelector('.zu-pillpos-slot').style.width) >= ${Math.round(a.bar.w + 140 + 8 - 1)}`, 'slot did not grow with the pill');
    const grown = await geo();
    assertSingleLine(grown, 'grown');
    assert.ok(grown.caps[0].l < a.caps[0].l - 60, 'capsules shift once when the pill grows');
    await b.evaluate(`document.querySelector('.zusage-root[data-zusage-slot="0"]').style.minWidth = ''`);
    await delay(1500);   // ≥ 两个测量拍
    const shrunk = await geo();
    assertSingleLine(shrunk, 'shrunk');
    assert.ok(Math.abs(shrunk.bar.w - a.bar.w) <= 1, 'pill is back to its natural width');
    assert.ok(Math.abs(parseFloat(shrunk.slotW) - parseFloat(grown.slotW)) <= 0.01, 'slot width is a high-water mark: ' + shrunk.slotW + ' vs ' + grown.slotW);
    assert.ok(Math.abs(shrunk.caps[0].l - grown.caps[0].l) <= 0.5, 'native capsules do not follow the shrinking pill');
  });

  let hwm = parseFloat((await geo()).slotW);
  const nat = (await geo()).bar.w;   /* 条的常规宽度 */
  /* setSlack 把行宽设为「原生胶囊整段 + 间距 + 高水位 + slack」→ 首行留给槽的余量 = 高水位 + slack */
  const slackFor = room => Math.round((room - hwm) * 100) / 100;   // 让余量 = room 的 slack
  const compactOn = () => b.evaluate(`document.querySelector('.zusage-root[data-zusage-slot="0"]').classList.contains('zu-pillpos-compact')`);

  /* 四级对账：常规单行 → 紧凑单行（收紧内边距与分隔线间距）→ 两行；每一级都有回差，两行有两条展回路。
   * 真机量测（ZCode 4.2.0，1920×1032 全屏）：原生胶囊 ≈400~427，药丸常规宽 688~720，行宽上限 1128——只差十几像素。 */
  await t.test('ladder: the slot gives up its slack, then the pill compacts, and only then folds onto two lines', async () => {
    await setSlack(hwm, -60);   /* 余量 = 高水位 − 60：放不下高水位，放得下条 */
    await delay(1500);
    const tight = await geo();
    assertSingleLine(tight, 'tight');
    assert.equal(await compactOn(), false, 'the pill still fits: regular width');
    assert.ok(Math.abs(parseFloat(tight.slotW) - (hwm - 60)) <= 2, 'slot gave up its high-water slack down to the room there is: ' + tight.slotW);
    assert.ok(Math.abs(tight.bar.w - nat) <= 1, 'the pill itself is not clamped: ' + tight.bar.w + ' vs ' + nat);
    /* 余量比常规宽度少 6px：先收紧内边距，仍是单行 */
    await setSlack(hwm, slackFor(nat - 6));
    await b.waitFor(`document.querySelector('.zusage-root[data-zusage-slot="0"]').classList.contains('zu-pillpos-compact')`, 'did not enter the compact tier');
    await delay(1200);
    const compact = await geo();
    assertSingleLine(compact, 'compact');
    assert.ok(compact.bar.w < nat - 8, 'compact tier saves real width: ' + compact.bar.w + ' vs ' + nat);
    assert.ok(Math.abs(compact.bar.h - tight.bar.h) <= 0.5, 'compact tier keeps the pill height (no font-size change)');
    const compactW = compact.bar.w;
    /* 余量比紧凑宽度还少 6px：还原常规宽度，折成两行 */
    await setSlack(hwm, slackFor(compactW - 6));
    await b.waitFor(`document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not fold onto a second line');
    await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assertTwoLines(await geo(), 'folded');
    assert.equal(await compactOn(), false, 'two-line form uses the regular width');
    await setSlack(hwm, slackFor(compactW + 6));   // 两行 → 紧凑单行的回差带内 [紧凑宽, 紧凑宽 + 16)
    await delay(1500);
    assert.equal((await geo()).wrap, true, 'inside the hysteresis band the two-line form holds');
    /* 余量 = 紧凑宽 + 20：常规放不下，紧凑放得下且过了回差 → 回到紧凑单行。
     * 真机缺陷回归：只认「常规宽 + 40」这一条展回路时，主区被挤压折成两行后，挤压解除也回不到一行。 */
    await setSlack(hwm, slackFor(compactW + 20));
    await b.waitFor(`!document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not unfold onto the compact single line');
    await delay(600);
    assertSingleLine(await geo(), 'unfolded onto the compact tier');
    assert.equal(await compactOn(), true, 'the compact one, not the regular width');
    await setSlack(hwm, slackFor(nat + 20));
    await delay(1300);
    assert.equal(await compactOn(), true, 'inside the compact band: stays compact');
    await setSlack(hwm, slackFor(nat + 46));   // ≥ 常规宽 + 40
    await b.waitFor(`!document.querySelector('.zusage-root[data-zusage-slot="0"]').classList.contains('zu-pillpos-compact')`, 'did not return to the regular width');
    await delay(600);
    const single = await geo();
    assertSingleLine(single, 'regular again');
    assert.ok(Math.abs(parseFloat(single.slotW) - (nat + 46)) <= 2, 'unfolded with exactly the room there is: ' + single.slotW);
    /* 常规宽直接放得下：从两行直接展回常规单行 */
    await setSlack(hwm, slackFor(compactW - 6));
    await b.waitFor(`document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not fold again');
    await setSlack(hwm, slackFor(nat + 46));
    await b.waitFor(`!document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not unfold with room to spare');
    assertSingleLine(await geo(), 'unfolded straight to the regular width');
    assert.equal(await compactOn(), false, 'no compact tier in between');
    /* 紧凑态的回差：余量回到 [紧凑宽, 常规宽 + 40) 之外才换挡——常规宽度放不下就再进紧凑，且带内保持 */
    await setSlack(hwm, slackFor(nat + 20));
    await delay(1300);
    assert.equal(await compactOn(), false, 'regular width fits: stays regular');
    await setSlack(hwm, slackFor(nat - 6));
    await b.waitFor(`document.querySelector('.zusage-root[data-zusage-slot="0"]').classList.contains('zu-pillpos-compact')`, 'did not re-enter the compact tier');
    await setSlack(hwm, slackFor(nat + 20));   // 带内（< 常规宽 + 40）
    await delay(1300);
    assert.equal(await compactOn(), true, 'inside the compact band: stays compact');
    await setSlack(hwm, slackFor(nat + 46));   // ≥ 常规宽 + 40
    await b.waitFor(`!document.querySelector('.zusage-root[data-zusage-slot="0"]').classList.contains('zu-pillpos-compact')`, 'did not return to the regular width');
    await setSlack(hwm, 60);
    await delay(1300);
    assert.ok(Math.abs(parseFloat((await geo()).slotW) - hwm) <= 0.01, 'roomy again: the slot is back to its high-water width');
  });

  await t.test('a line the browser already wrapped is recognised even when the estimate cannot see why', async () => {
    await setSlack(hwm, slackFor(nat + 20));   // 按估值是单行（余量 = 常规宽 + 20）
    await delay(1500);
    assert.equal((await geo()).wrap, false, 'sanity: single line before the unmarked child arrives');
    /* 宿主往行里放了一个带外边距的子项：估值只量得到它 4px 的本体，浏览器却按 4px + 120px 外边距的真实占位
       把槽挤到第二行——对账必须认浏览器的账 */
    await b.evaluate(`(() => {
      const extra = document.createElement('span');
      extra.id = 'pp-extra';
      extra.style.cssText = 'flex:0 0 4px;height:20px;margin-left:120px';
      document.querySelector('#pane-a [data-testid="composer-status-row"]').appendChild(extra);
    })()`);
    try {
      await b.waitFor(`document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'browser-side wrap was not recognised');
      const g = await geo();
      assertTwoLines(g, 'browser wrap', { skipCapsCentered: true });   // 首行是「胶囊 + 未标记子项」整体居中
      const extra = await b.evaluate(`(() => { const r = document.getElementById('pp-extra').getBoundingClientRect(); return { b: r.bottom }; })()`);
      assert.ok(g.slot.t >= extra.b - 0.5, 'the unmarked child stays on the capsule line');
      await delay(1500);
      assert.equal((await geo()).wrap, true, 'stays folded while the unexplained occupant is still on the capsule line (no beat-by-beat flipping)');
    } finally {
      await b.evaluate(`(() => { const e = document.getElementById('pp-extra'); if (e) e.remove(); })()`);
    }
    /* 占位的子项退场：首行内容变了，收紧过的估值按新内容重算——余量（常规宽 + 20）真的放得下，直接回常规单行 */
    await b.waitFor(`!document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not unfold once the occupant left');
    await delay(600);
    assertSingleLine(await geo(), 'after the occupant left');
    assert.equal(await compactOn(), false, 'the regular width fits: no compact tier needed');
  });

  await t.test('a later host insert is followed: the slot returns to the end of the row', async () => {
    await b.evaluate(`(() => {
      const c = document.createElement('button');
      c.id = 'pp-newcap';
      c.setAttribute('data-status-capsule', 'goal');
      c.className = 'pp-cap';
      c.style.width = '80px';
      c.textContent = '目标';
      document.querySelector('#pane-a [data-testid="composer-status-row"]').appendChild(c);
    })()`);
    try {
      await b.waitFor(`(() => { const row = document.querySelector('#pane-a [data-testid="composer-status-row"]'); return row.lastElementChild.classList.contains('zu-pillpos-slot'); })()`, 'slot was not re-appended after the newcomer');
      await setSlack(hwm, 60);   // 新胶囊占 80px：按实测重算行宽，保持单行
      await delay(1300);
      const g = await geo();
      assertSingleLine(g, 'with the newcomer');
      assert.ok(g.bar.l >= g.caps[g.caps.length - 1].r + 7.5, 'pill is right of the newcomer capsule');
    } finally {
      await b.evaluate(`(() => { const c = document.getElementById('pp-newcap'); if (c) c.remove(); })()`);
      await setSlack(hwm, 60);
    }
  });

  await t.test('a host rewrite of the row style that drops the wrapping is repaired on the next measure beat', async () => {
    await b.evaluate(`document.querySelector('#pane-a [data-testid="composer-status-row"]').style.flexWrap = ''`);
    await b.waitFor(`document.querySelector('#pane-a [data-testid="composer-status-row"]').style.getPropertyValue('flex-wrap') === 'wrap'`, 'row wrapping was not restored after the host rewrote the style');
    assertSingleLine(await geo(), 'after style rewrite');
  });

  await t.test('a stale clip left on the timeline is cleared on the next frame', async () => {
    await b.evaluate(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath = 'inset(0px 0px 380px 0px)'`);
    await b.waitFor(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath === ''`, 'stale full clip was not cleared');
  });

  await t.test('hiding the pill (host modal) collapses the slot: native capsules return to the host layout', async () => {
    await b.evaluate(`(() => {
      const backdrop = document.createElement('div');
      backdrop.id = 'pp-backdrop';
      backdrop.style.cssText = 'position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.45)';
      document.body.appendChild(backdrop);
      const dialog = document.createElement('div');
      dialog.id = 'pp-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.style.cssText = 'position:fixed;left:20px;top:80px;width:200px;height:120px;z-index:101;background:white';
      document.body.appendChild(dialog);
    })()`);
    try {
      await b.waitFor(`getComputedStyle(document.querySelector('.zusage-root[data-zusage-slot="0"]')).display === 'none'`, 'pill did not hide under the host modal');
      const hidden = await geo();
      assert.equal(hidden.slotDisplay, 'none', 'the slot collapses while the pill is hidden');
      assert.ok(Math.abs(hidden.row.h - 48) <= 1, 'row is back to the host single capsule line: ' + hidden.row.h);
      assert.ok(Math.abs(center({ l: hidden.caps[0].l, r: hidden.caps[2].r }) - center(hidden.row)) <= 1, 'native capsules are centred alone again');
    } finally {
      await b.evaluate(`(() => { const d = document.getElementById('pp-dialog'), k = document.getElementById('pp-backdrop'); if (d) d.remove(); if (k) k.remove(); })()`);
    }
    await b.waitFor(`getComputedStyle(document.querySelector('.zusage-root[data-zusage-slot="0"]')).display !== 'none'`, 'pill did not come back');
    assertSingleLine(await geo(), 'after modal');
  });

  await t.test('the host empty:hidden row (no capsules) is usable: the pill takes the line alone', async () => {
    await b.evaluate(`document.querySelectorAll('#pane-a [data-status-capsule]').forEach(c => c.remove())`);
    await delay(1200);
    const alone = await geo();
    assert.equal(alone.caps.length, 0);
    assertSingleLine(alone, 'no capsules');
    assert.ok(Math.abs(center(alone.bar) - center(alone.row)) <= 2, 'the pill alone is centred (the high-water slack must not push it aside): ' + JSON.stringify([alone.bar, alone.row, alone.slotW]));
    await b.evaluate(`(() => {
      const row = document.querySelector('#pane-a [data-testid="composer-status-row"]');
      [['todo', 108], ['git', 176], ['activity', 98]].forEach(function (c) {
        const btn = document.createElement('button');
        btn.setAttribute('data-status-capsule', c[0]); btn.className = 'pp-cap'; btn.style.width = c[1] + 'px'; btn.textContent = c[0];
        row.appendChild(btn);
      });
    })()`);
    await delay(1200);
    const back = await geo();
    assertSingleLine(back, 'capsules back');
    assert.equal(back.slotLast, true);
  });

  await t.test('row hidden after mounting: fall back below; row back: re-attach', async () => {
    await b.evaluate(`document.querySelector('#pane-a [data-testid="composer-status-row"]').style.display = 'none'`);
    await b.waitFor(unmounted, 'did not fall back below when the row was hidden');
    assert.equal((await geo()).slotW, null, 'slot removed');
    await b.waitFor(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath.indexOf('inset') === 0`, 'below form: clip did not return');
    await b.evaluate(`document.querySelector('#pane-a [data-testid="composer-status-row"]').style.display = ''`);
    await b.waitFor(mountedAbove, 'did not re-attach after the row came back');
    const g = await geo();
    assertSingleLine(g, 're-attached');
    hwm = parseFloat(g.slotW);
  });

  await t.test('row removed by a host re-render: the pill is not lost with it; it returns with the new row', async () => {
    await b.evaluate(`document.querySelector('#pane-a [data-testid="composer-status-row"]').remove()`);
    await b.waitFor(unmounted, 'did not fall back below when the row was removed');
    await b.evaluate(`(() => {
      const box = document.querySelector('#pane-a [data-testid="v4-composer"] > div');
      const row = document.createElement('div');
      row.className = 'pp-row';
      row.setAttribute('data-testid', 'composer-status-row');
      [['todo', 108], ['git', 176], ['activity', 98]].forEach(function (c) {
        const btn = document.createElement('button');
        btn.setAttribute('data-status-capsule', c[0]); btn.className = 'pp-cap'; btn.style.width = c[1] + 'px'; btn.textContent = c[0];
        row.appendChild(btn);
      });
      box.appendChild(row);
    })()`);
    await b.waitFor(mountedAbove, 'did not mount into the rebuilt row');
    assertSingleLine(await geo(), 'rebuilt row');
    hwm = parseFloat((await geo()).slotW);
    await setSlack(hwm, 60);
    await delay(1200);
  });

  await t.test('row swapped in one host commit: the intact slot moves straight into the new row — the bar never passes through the body', async () => {
    const seen = await b.evaluate(`new Promise(resolve => {
      const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]');
      const oldRow = document.querySelector('#pane-a [data-testid="composer-status-row"]');
      const slot = bar.parentElement;
      const row = document.createElement('div');
      row.className = 'pp-row';
      row.setAttribute('data-testid', 'composer-status-row');
      [['todo', 108], ['git', 176], ['activity', 98]].forEach(function (c) {
        const btn = document.createElement('button');
        btn.setAttribute('data-status-capsule', c[0]); btn.className = 'pp-cap'; btn.style.width = c[1] + 'px'; btn.textContent = c[0];
        row.appendChild(btn);
      });
      oldRow.replaceWith(row);   /* 同一批：旧行换成新行（宿主换代的常态） */
      let bodyFrames = 0, frames = 0, sameSlot = false, wraps = 0;
      (function loop() {
        if (bar.parentElement === document.body) bodyFrames++;
        if (bar.parentElement === slot && slot.parentElement === row) sameSlot = true;
        if (slot.classList.contains('zu-pillpos-wrap')) wraps++;
        if (++frames < 60) return requestAnimationFrame(loop);
        resolve({ bodyFrames, sameSlot, wraps, flexWrap: row.style.getPropertyValue('flex-wrap') });
      })();
    })`);
    assert.equal(seen.sameSlot, true, 'the very same slot node is reused inside the new row');
    assert.equal(seen.bodyFrames, 0, 'the bar never passed through the body (no detach / re-attach)');
    assert.equal(seen.wraps, 0, 'the form did not flip on the way');
    assert.equal(seen.flexWrap, 'wrap', 'wrapping opened on the new row');
    assertSingleLine(await geo(), 're-homed');
    hwm = parseFloat((await geo()).slotW);
  });

  await t.test('row gone for a moment and back within the grace window: the pill holds out of sight and re-attaches — it never jumps to the below form', async () => {
    const hold = await b.evaluate(`(async () => {
      const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]');
      const oldRow = document.querySelector('#pane-a [data-testid="composer-status-row"]');
      const box = oldRow.parentElement;
      oldRow.remove();
      const samples = [];
      for (let i = 0; i < 18; i++) {
        await new Promise(r => requestAnimationFrame(r));
        samples.push([bar.parentElement === document.body ? 1 : 0, bar.style.visibility, bar.style.left, bar.style.top]);
      }
      const row = document.createElement('div');
      row.className = 'pp-row';
      row.setAttribute('data-testid', 'composer-status-row');
      [['todo', 108], ['git', 176], ['activity', 98]].forEach(function (c) {
        const btn = document.createElement('button');
        btn.setAttribute('data-status-capsule', c[0]); btn.className = 'pp-cap'; btn.style.width = c[1] + 'px'; btn.textContent = c[0];
        row.appendChild(btn);
      });
      box.appendChild(row);
      const inSlot = () => !!(bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot'));
      for (let i = 0; i < 120 && !inSlot(); i++) await new Promise(r => requestAnimationFrame(r));
      return { samples, mounted: inSlot(), visibility: bar.style.visibility };
    })()`);
    assert.ok(hold.samples.length >= 12 && hold.samples.every(s => s[0] === 1), 'during the gap the bar waits in the body: ' + JSON.stringify(hold.samples.slice(0, 4)));
    assert.ok(hold.samples.every(s => s[1] === 'hidden'), '…held out of sight (no flash at a stale position)');
    assert.ok(hold.samples.every(s => s[2] === '' && s[3] === ''), '…and the below-form geometry never positions it (no jump to below)');
    assert.equal(hold.mounted, true, 're-attached once the row is back');
    assert.equal(hold.visibility, '', 'visible again');
    assertSingleLine(await geo(), 'after the grace gap');
    hwm = parseFloat((await geo()).slotW);
  });

  await t.test('a row narrower than the pill itself: the ladder ends in row-level folding — cells fold into ··· and unfold when the row widens', async () => {
    const fold = () => b.evaluate(`(${probeFold.toString()})(0)`);
    const MORE = `document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-more')`;
    await setSlack(0, 60);   /* 行宽 ≈ 原生胶囊 + 60：两行态之后药丸自己那一行也放不下 */
    await b.waitFor(MORE + `.dataset.zuVisible === '1'`, 'row-level fold did not kick in');
    await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const f = await fold();
    assert.equal(f.wrap, true, 'the two-line form comes first');
    assert.ok(f.folded.length >= 1, 'cells folded');
    assert.ok(f.visibleCells.length >= 1, 'not everything is folded');
    assert.ok(f.mainOver <= 1, 'the main area no longer overflows: ' + f.mainOver);
    assert.ok(f.barW <= f.rowW + 0.5, 'the pill fits the row on its own line: ' + JSON.stringify([f.barW, f.rowW]));
    assert.equal(f.moreVisible, true, '··· is shown');
    assert.equal(f.moreCount, String(f.folded.length), '··· carries the folded count');
    assert.equal(f.moreParentIsBar, true, 'not split: ··· stays on the bar');
    assert.equal(f.foldedSeps + f.shownSeps, f.seps, 'every separator is classified');
    assert.ok(f.shownSeps <= Math.max(0, f.visibleCells.length - 1), 'separators remain only between visible cells');
    /* 停稳：连续几个测量拍折叠集不变（不来回翻） */
    const sig = f.folded.join(',');
    await delay(1200);
    assert.equal((await fold()).folded.join(','), sig, 'the fold set is stable across measure beats');
    /* 行放宽：回展（带回差） */
    await setSlack(hwm, 60);
    await b.waitFor(MORE + `.dataset.zuVisible === '0'`, 'did not unfold after the row widened');
    assert.equal((await fold()).folded.length, 0, 'everything is back');
    await delay(1200);
    assertSingleLine(await geo(), 'back on a single line');
  });

  await t.test('unfolding measures the room on the pill’s own line: a bar whose main area has no spare width beyond its content still unfolds after the row widens', async () => {
    /* 真机上的条只有 4 格 3 条分隔线：两行态的条按内容收缩，主区只比内容宽出分隔线外边距那点零头（约 12px）。
     * 回展若拿「主区宽 − 内容宽」当空位，这样的条凑不够 24px 迟滞带，折进去的格子再也展不回来（真机试用实测）。
     * 夹具的条有 6 格，零头 25px 左右才侥幸展得回——把分隔线外边距清零，把真机那种处境搬进来 */
    await b.evaluate(`(() => {
      const st = document.createElement('style');
      st.id = 'pp-flat-seps';
      st.textContent = '.zusage-root .zu-main>.sep{margin-left:0!important;margin-right:0!important}';
      document.head.appendChild(st);
    })()`);
    try {
      const fold = () => b.evaluate(`(${probeFold.toString()})(0)`);
      const MORE = `document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-more')`;
      /* 主区比内容宽出多少（实现里旧判据量的就是这个量） */
      const mainSlack = () => b.evaluate(`(() => {
        const main = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-main');
        let w = 0, n = 0;
        for (const k of main.children) { if (k.dataset.zuFolded === '1') continue; const cw = k.getBoundingClientRect().width; if (cw > 0) { w += cw; n++; } }
        return main.clientWidth - w - Math.max(0, n - 1);
      })()`);
      /* 全部摊开时条的自然宽：同一次同步任务里打开展示、量完立刻折回去，测量拍插不进来；量的时候摘掉条的 max-width
       * 与 flex 收缩（条比行宽时这两样会把量到的宽钳在行宽上） */
      const naturalWidth = () => b.evaluate(`(() => {
        const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'), main = bar.querySelector('.zu-main');
        const hidden = [...main.querySelectorAll(':scope > .it[data-zu-folded="1"], :scope > .sep[data-zu-folded="1"]')];
        const keep = { maxWidth: bar.style.maxWidth, flex: bar.style.flex };
        Object.assign(bar.style, { maxWidth: 'none', flex: 'none' });
        hidden.forEach(el => el.setAttribute('data-zu-folded', '0'));
        const w = bar.getBoundingClientRect().width;
        hidden.forEach(el => el.setAttribute('data-zu-folded', '1'));
        Object.assign(bar.style, keep);
        return w;
      })()`);
      const setRow = want => b.evaluate(`(() => {
        const pane = document.querySelector('#pane-a'), row = document.querySelector('#pane-a [data-testid="composer-status-row"]');
        pane.style.width = Math.round(pane.getBoundingClientRect().width + ${want} - row.clientWidth) + 'px';
      })()`);
      /* 分隔线不带外边距后条窄了约 40px：行收到「原生胶囊 + 一个间距」，条仍宽过整行才折 */
      await setSlack(0, 0);
      await b.waitFor(MORE + `.dataset.zuVisible === '1'`, 'row-level fold did not kick in');
      await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      const f = await fold();
      assert.equal(f.wrap, true, 'the two-line form comes first');
      assert.ok(f.folded.length >= 1, 'cells folded');
      const slack = await mainSlack();
      assert.ok(slack < 24, 'precondition: the main area is less than 24px wider than its content: ' + slack);
      /* 迟滞带照旧起作用：行只比全部摊开的条宽 6px——摊开哪一格都会让富余不足 24px 的，那一格不摊 */
      const full = await naturalWidth();
      await setRow(Math.ceil(full + 6));
      await delay(1300);
      const held = await fold();
      assert.equal(held.moreVisible, true, 'inside the hysteresis band: some cells stay folded');
      assert.ok(held.folded.length >= 1, 'inside the hysteresis band: the fold set is not emptied');
      /* 富余够了就摊回：量的是「整行宽 − 条宽」 */
      await setRow(Math.ceil(full + 60));
      await b.waitFor(MORE + `.dataset.zuVisible === '0'`, 'did not unfold once the whole pill fits its own line with room to spare');
      assert.equal((await fold()).folded.length, 0, 'everything is back');
      /* 行放宽到首行也放得下：回单行 */
      await setSlack(hwm, 60);
      await b.waitFor(`!document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not get back onto a single line');
      assertSingleLine(await geo(), 'back on a single line');
    } finally {
      await b.evaluate(`(() => { const st = document.getElementById('pp-flat-seps'); if (st) st.remove(); })()`);
      await setSlack(hwm, 60);
    }
  });

  await t.test('a stale duplicate in the same row: the higher-slot bar yields and recovers', async () => {
    await b.evaluate(`(() => {
      const rival = document.createElement('div');
      rival.id = 'pp-rival';
      rival.className = 'zusage-root';
      rival.setAttribute('data-zusage-slot', '-1');   // 比本实例（slot 0）小：本实例让位
      Object.assign(rival.style, { position: 'static', width: '200px', height: '26px', background: '#e33' });
      document.querySelector('#pane-a [data-testid="composer-status-row"]').appendChild(rival);
    })()`);
    await b.waitFor(`getComputedStyle(document.querySelector('.zusage-root[data-zusage-slot="0"]')).display === 'none'`, 'same-row duplicate did not yield');
    assert.equal((await geo()).slotDisplay, 'none', 'the yielding pill takes its slot with it');
    await b.evaluate(`(() => { const r = document.getElementById('pp-rival'); if (r) r.remove(); })()`);
    await b.waitFor(`getComputedStyle(document.querySelector('.zusage-root[data-zusage-slot="0"]')).display !== 'none'`, 'pill did not recover after the duplicate left');
    /* 对手条在首行时药丸放不下（折行是对的）；对手退场后的下一个测量拍才展回单行 */
    await b.waitFor(`!document.querySelector('.zu-pillpos-slot').classList.contains('zu-pillpos-wrap')`, 'did not unfold after the duplicate left');
    assertSingleLine(await geo(), 'after duplicate');
  });

  /* ---------- 切回「输入框下方」/ 切档：宿主行原样归还 ---------- */
  await setPillPos('below');
  await b.waitFor(unmounted, 'did not return to the below form');
  await b.waitFor(`document.querySelector('#pane-a [data-testid="v4-timeline"]').style.clipPath.indexOf('inset') === 0`, 'below form: clip did not return');
  const back = await geo();
  assert.equal(back.slotsInDoc, 0, 'slot removed');
  assert.equal(back.rowWrap, '', "the host row's inline flex-wrap is removed again");
  assert.equal(back.pillPos, 'below', 'choosing below stores the explicit "below"');
  assert.ok(Math.abs(center({ l: back.caps[0].l, r: back.caps[2].r }) - center(back.row)) <= 1, 'native capsules are centred again, as the host had them');   // 行宽已被上面的用例改过：比居中，不比绝对左缘
  assert.deepEqual(back.caps.map(c => c.w), [108, 176, 98]);

  await t.test('theme switch while above: leaving the pill theme detaches, returning re-attaches', async () => {
    await setPillPos('above');
    await b.waitFor(mountedAbove, 'did not mount again');
    await choose(b, 'default', 0);
    await b.waitFor(`document.querySelector('#card-a').contains(document.querySelector('.zusage-root[data-zusage-slot="0"]'))`, 'default theme did not take the bar back into the card');
    const d = await geo();
    assert.equal(d.slotsInDoc, 0, 'slot removed on theme switch');
    assert.equal(d.rowWrap, '', 'row restored on theme switch');
    assert.equal(d.bandMin, '', 'band min-height removed on theme switch: the host rule rules again');
    assert.ok(Math.abs(d.band.h - 48) <= 0.5, 'band back at the host height: ' + JSON.stringify(d.band));
    assert.ok(Math.abs(center({ l: d.caps[0].l, r: d.caps[2].r }) - center(d.row)) <= 1, 'native capsules centred again');
    await choose(b, 'pill', 0);
    await b.waitFor(mountedAbove, 'pill theme did not re-attach into the row');
    assertSingleLine(await geo(), 'pill again');
  });
});

test('pill position: split panes each mount into their own status row (isolated fixture)', { skip: skipReason, timeout: 120000 }, async t => {
  const b = await startBrowser(t);
  await reset(b, { stored: 'pill', width: 2400 });
  await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1100)`);
  await b.evaluate(`(${buildHost.toString()})('pane-b', 'card-b', 1200, 1100)`);
  await b.waitFor(`document.querySelectorAll('[data-testid="composer-status-row"]').length === 2`, 'two status rows were not built');
  const probe = (paneId, slotIndex) => b.evaluate(`(${probeHost.toString()})('${paneId}', ${slotIndex})`);
  const setPaneWidths = width => b.evaluate(`(() => { document.getElementById('pane-a').style.width = '${width}px'; document.getElementById('pane-b').style.width = '${width}px'; })()`);
  const allMounted = `[0, 1].every(i => { const bar = document.querySelector('.zusage-root[data-zusage-slot="' + i + '"]'); return !!bar && getComputedStyle(bar).position === 'static' && bar.parentElement.classList.contains('zu-pillpos-slot'); })`;
  await withSettings(b, 0, () => b.evaluate(`(() => {
    const r = document.querySelector('.zu-settings .zu-pillpos-choice[value="above"]');
    if (!r) throw new Error('pill position choice missing');
    r.click();
  })()`));
  await b.waitFor(allMounted, 'both pills did not mount');
  await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const a = await probe('pane-a', 0);
  const c = await probe('pane-b', 1);
  assertSingleLine(a, 'pane a');
  assertSingleLine(c, 'pane b');
  assert.equal(a.owner, '0');
  assert.equal(c.owner, '1');
  assert.equal(a.slotsInDoc, 2, 'one slot per instance');
  assert.equal(a.clip, '');
  assert.equal(c.clip, '');
  assert.ok(Math.abs(center({ l: a.caps[0].l, r: a.bar.r }) - center(a.row)) <= 8 && Math.abs(center({ l: c.caps[0].l, r: c.bar.r }) - center(c.row)) <= 8,
    'each pane centres its own capsule + pill group');
  /* 两个分栏各自对账：一起被挤压就各自折成两行，互不影响 */
  await setPaneWidths(760);
  await b.waitFor(`document.querySelectorAll('.zu-pillpos-slot.zu-pillpos-wrap').length === 2`, 'both panes did not fold');
  await b.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assertTwoLines(await probe('pane-a', 0), 'pane a folded');
  assertTwoLines(await probe('pane-b', 1), 'pane b folded');
  await setPaneWidths(1100);
  await b.waitFor(`document.querySelectorAll('.zu-pillpos-slot.zu-pillpos-wrap').length === 0`, 'both panes did not unfold');
  assertSingleLine(await probe('pane-a', 0), 'pane a unfolded');
  assertSingleLine(await probe('pane-b', 1), 'pane b unfolded');
});
