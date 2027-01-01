'use strict';
/* clean 分叉 v819：胶囊布局（specs/pill-position.md「胶囊布局」）的真浏览器行为测试——交互重做后
 * 的统一布局编辑器（排序卡三类行 + 卡头剪刀源 + ⚙ 齿轮行）。
 * 夹具同 overlay-pill-position-browser.test.cjs（真实 overlay.js + 隔离 Chromium），差异点：
 * - pane 放宽到 1500（拆分后多段总宽避开 1128 真机行宽的折行临界）；
 * - 偏好经夹具 reset 的 ls 注入（zusage3.pillPos=above + zusage3.pillSplit）；
 * - 排序卡交互走公开路径：⚙ 面板里的合成拖拽（dragstart/dragover/drop + DataTransfer）与按钮点击。
 * 断言核心：胶囊壳成为原生行的 flex 子项（display:contents 链）、CSS order 括号排布、document 序不变、
 * 剪刀拖入即切边界、✕ 并回、↑↓ 序列交换（含 native/gear 行）、数据泵重建齿轮幸存、退下方整链还原；
 * v825（ZCode 4.2.3 的定高行外容器）：胶囊壳换到第二行时容器跟着长、第二行与 ⚙ 不被输入卡盖住，退下方还原。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  skipReason,
  startBrowser,
  reset,
  withSettings,
} = require('./helpers/pill-theme-fixture.cjs');

/* 页面侧：真机同构输入区（三枚原生胶囊 108/176/98），pane 加宽到 width 参数。 */
function buildHost(paneId, cardId, left, width) {
  const pane = document.getElementById(paneId);
  pane.setAttribute('data-testid', 'v4-pane-shell-' + paneId.slice(-1));
  Object.assign(pane.style, { left: left + 'px', top: '40px', width: width + 'px', height: '380px' });
  if (!document.getElementById('ps-host-style')) {
    const st = document.createElement('style');
    st.id = 'ps-host-style';
    st.textContent = '.ps-band{container-type:inline-size;min-width:0;max-width:100%;padding:0 12px;height:0;overflow-y:clip;overflow-clip-margin:8px;transition:height 220ms ease-out}'
      + '.ps-band:has([data-status-capsule]:not([inert])){height:48px}'   /* ZCode 4.2.3：宿主把行外容器写成定高并纵向裁剪 */
      + '.ps-row{display:flex;min-width:0;max-width:100%;align-items:center;justify-content:center;gap:8px;padding-bottom:16px}'
      + '.ps-row:empty{display:none}'
      + '.ps-cap{box-sizing:border-box;flex:0 0 auto;height:32px;max-width:256px;display:inline-flex;align-items:center;gap:6px;padding:0 10px;border-radius:9999px;'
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
  region.style.cssText = 'position:sticky;left:0;right:0;bottom:0;padding-bottom:48px';
  const box = document.createElement('div');
  box.className = 'ps-band';
  const row = document.createElement('div');
  row.id = 'ps-row-' + paneId;
  row.className = 'ps-row';
  row.setAttribute('data-testid', 'composer-status-row');
  [['todo', '已完成 3', 108], ['git', '文件变更', 176], ['activity', '活动历史', 98]].forEach(function (c) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-status-capsule', c[0]);
    b.className = 'ps-cap';
    b.style.width = c[2] + 'px';
    b.textContent = c[1];
    row.appendChild(b);
  });
  box.appendChild(row);
  region.appendChild(box);
  const card = document.getElementById(cardId);
  region.appendChild(card.closest('.highspeed-composer-surface') || card);
  tl.appendChild(region);
  pane.appendChild(tl);
}

/* 页面侧探针：拆分链的 DOM 形态与几何。 */
function probeSplit(slotIndex) {
  const bar = document.querySelector('.zusage-root[data-zusage-slot="' + slotIndex + '"]');
  const row = document.querySelector('[data-testid="composer-status-row"]');
  if (!bar || !row) throw new Error('probe: bar or status row missing');
  const main = bar.querySelector('.zu-main');
  const disp = e => getComputedStyle(e).display;
  const r2 = x => Math.round(x * 100) / 100;
  const R = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r2(r.left), t: r2(r.top), r: r2(r.right), b: r2(r.bottom), w: r2(r.width), h: r2(r.height) }; };
  const slot = bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot') ? bar.parentElement : null;
  const gear = bar.querySelector('.zu-gear');
  const band = row.parentElement;
  const card = document.querySelector('#pane-a .card');
  /* 命中测试：盒子中心点的最上层是否落在这个盒子自己身上（被输入卡盖住 / 被容器裁掉时为 false） */
  const selfHit = el => { if (!el) return null; const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && el.contains(top); };
  const wraps = [...document.querySelectorAll('.zu-pillpos-grp')].map(w => ({
    order: w.style.order,
    keys: [...w.querySelectorAll(':scope .it')].map(c => c.dataset.zuKey || 'system'),
    rect: R(w),
    hit: selfHit(w),
  }));
  return {
    mounted: !!slot && bar.parentElement === slot,
    slotDisplay: slot ? disp(slot) : null,
    barDisplay: disp(bar), mainDisplay: disp(main),
    barRect: R(bar),
    wraps: wraps,
    caps: [...row.querySelectorAll('[data-status-capsule]')].map(R),
    row: R(row),
    band: R(band), bandMin: band.style.getPropertyValue('min-height'), card: R(card),   /* v825：行外容器与输入卡 */
    gearHit: selfHit(gear),
    docOrderKeys: main ? [...main.querySelectorAll('.it')].map(c => c.dataset.zuKey || 'system') : [],
    cutSeps: main ? main.querySelectorAll('[data-zu-grp-cut]').length : 0,
    gearIn: gear && gear.parentElement === bar ? 'bar' : (gear ? 'wrap' : 'gone'),
    gearOrder: gear ? (gear.style.order || '') : null,
    gearRect: R(gear),
    gearCount: document.querySelectorAll('.zu-gear').length,
    gearHtml: gear ? gear.outerHTML.slice(0, 120) : null,
    gearParentCls: gear && gear.parentElement ? String(gear.parentElement.className).slice(0, 80) : null,
    barCount: document.querySelectorAll('.zusage-root').length,
    gearLog: (window.__gearLog || []).slice(-3),
    rowWrap: row.style.getPropertyValue('flex-wrap'),
    pillSplit: localStorage.getItem('zusage3.pillSplit'),
  };
}

/* 页面侧探针：行级折叠（某个胶囊壳宽过整行时）的形态。 */
function probeFoldSplit(slotIndex) {
  const bar = document.querySelector('.zusage-root[data-zusage-slot="' + slotIndex + '"]');
  const main = bar.querySelector('.zu-main'), more = bar.querySelector('.zu-more');
  const shells = [...main.querySelectorAll(':scope > .zu-pillpos-grp')];
  return {
    shells: shells.map(w => ({ keys: [...w.querySelectorAll('.it')].map(c => c.dataset.zuKey || 'system'), order: w.style.order })),
    shellOver: shells.map(w => w.scrollWidth - w.clientWidth),
    folded: [...main.querySelectorAll('.it[data-zu-folded="1"]')].map(c => c.dataset.zuKey || 'system'),
    moreVisible: more.dataset.zuVisible === '1', moreCount: (more.querySelector('.zu-more-count') || {}).textContent || '',
    moreParentIsShell: !!(more.parentElement && more.parentElement.classList.contains('zu-pillpos-grp')),
    moreParentIsBar: more.parentElement === bar,
  };
}

/* 页面侧：⚙ 面板打开状态下，合成 HTML5 DnD（dragstart→dragover→drop，真 DataTransfer）。 */
function pageDrag(fromSeqId, toSeqId) {
  (() => {
    const sel = '.zu-layout-row,.zu-layout-cutrow,.zu-layout-nativerow,.zu-layout-gearrow,.zu-layout-cutsrc';
    const find = id => [...document.querySelectorAll('.zu-settings [data-zu-seq-id]')].find(el => el.getAttribute('data-zu-seq-id') === id);
    const from = find(fromSeqId), to = find(toSeqId);
    if (!from || !to) throw new Error('drag rows missing: ' + fromSeqId + ' -> ' + toSeqId);
    const dt = new DataTransfer();
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  })();
}

test('pill split: the order card is the unified layout editor (isolated fixture)', { skip: skipReason, timeout: 240000 }, async t => {
  const b = await startBrowser(t);
  const geo = () => b.evaluate(`(${probeSplit.toString()})(0)`);
  const raf2 = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))';
  const SPLIT2 = JSON.stringify({ v: 1, marks: ['speed'], sides: ['left', 'right'] });
  const drag = (from, to) => withSettings(b, 0, () => b.evaluate(`(${pageDrag.toString()})('${from}', '${to}')`));
  const seqIds = () => b.evaluate(`[...document.querySelectorAll('.zu-settings .zu-layout-list [data-zu-seq-id]')].map(el => el.getAttribute('data-zu-seq-id')).join('|')`);
  /* 数据泵帧（与夹具同构，只改数值触发条面重建） */
  const pumpFrame = tps => ({
    remote_evidence: false, not_local: [], today: { total: 583000, input: 500000, output: 83000, requests: 10 },
    recent: ['a', 'b'].map((id, i) => ({
      sid: 'sid_' + id, workspace_identity: '', total: 583000, input: 500000, output: 83000,
      cache_read: 250000, requests: 10, turns: 3, ctx: 63400, context_window: 200000, last_at: 2,
      last_turn: { total: 125000, input: 100000, output: 25000, cache_read: 50000, requests: 3, duration_ms: 9000, avg_duration_ms: 3500, avg_ttft_ms: 700 },
      last: { tps: tps + i, duration_ms: 3500, ttft_ms: 700, provider_id: 'account:bigmodel-individual-coding-plan', model: 'GLM-test' },
      tools: { total: 3, errors: 0, list: [] },
    })),
    quota: { status: 'ok', providerId: 'account:bigmodel-individual-coding-plan', stale: false, error: '',
      windows: { fiveHour: { percent: 27, resetsAt: null, details: [] }, weekly: { percent: 12, resetsAt: null, details: [] } }, tools: { used: 49, total: 4000 } },
  });

  /* ---------- 直接以拆分偏好启动：速度胶囊在原生胶囊左边、其余在右边 ---------- */
  await reset(b, { stored: 'pill', narrow: true, width: 1560, ls: { 'zusage3.pillPos': 'above', 'zusage3.pillSplit': SPLIT2 } });
  await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1500)`);
  await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot'); })()`, 'above form did not mount');
  await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'split wrappers did not appear');
  await b.evaluate(raf2);
  const g = await geo();

  assert.equal(g.barDisplay, 'contents', 'bar is transparent in split mode');
  assert.equal(g.mainDisplay, 'contents', 'main is transparent in split mode');
  assert.equal(g.slotDisplay, 'contents', 'slot joins the contents chain');
  assert.ok(g.barRect.w === 0, 'contents box has no rect');
  assert.equal(g.wraps.length, 2, 'two capsule shells');
  assert.deepEqual(g.wraps.map(w => w.order), ['-1', '1'], 'left shell negative, right shell positive, natives stay 0');
  assert.deepEqual(g.wraps[0].keys, ['speed'], 'speed alone in the left capsule');
  assert.deepEqual(g.docOrderKeys, ['speed', 'turn', 'win', 'today', 'tools', 'sub'],
    'document order unchanged: tooltip index alignment preserved');
  assert.equal(g.cutSeps, 1, 'the boundary separator is cut');
  assert.equal(g.gearIn, 'wrap', 'v820: gear lives inside the last capsule wrapper (listeners delegated to the bar)');
  assert.equal(g.gearOrder, '', 'gear has no inline order (follows its wrapper)');
  assert.equal(g.rowWrap, 'wrap', 'row wrapping stays on while mounted');
  const firstCap = g.caps[0], lastCap = g.caps[g.caps.length - 1];
  assert.ok(g.wraps[0].rect.r + 7 <= firstCap.l, 'left capsule sits before the native capsules');
  assert.ok(g.wraps[1].rect.l >= lastCap.r + 7, 'right capsule sits after the native capsules');
  for (const w of g.wraps) assert.ok(Math.abs(w.rect.h - firstCap.h) <= 2, 'shell height matches the native capsule');
  /* v825（ZCode 4.2.3）：行外容器是定高 48px 并纵向裁剪的；挂入期间容器带内联 min-height、不矮于行的内容，胶囊与 ⚙ 不被输入卡盖住 */
  assert.equal(g.bandMin, '48px', 'the band carries an inline min-height equal to the one-line row content');
  assert.ok(g.band.h >= g.row.h - 0.5 && Math.abs(g.band.h - 48) <= 0.5, 'the band is one line tall: ' + JSON.stringify([g.band, g.row]));
  for (const w of g.wraps) assert.equal(w.hit, true, 'a capsule is hit-testable on its line: ' + JSON.stringify(w.rect));
  assert.equal(g.gearHit, true, 'the gear is hit-testable');

  await t.test('gear delegation is registered once: running frames do not keep adding listeners to the bar', async () => {
    /* 药丸形态逐帧都是整帧；委托若在整帧尾段逐帧登记，条上的监听器每秒新增 360 个（悬停卡顿、内存无界增长）。 */
    const added = await b.evaluate(`new Promise(resolve => {
      const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]');
      let n = 0; const orig = bar.addEventListener;
      bar.addEventListener = function () { n++; return orig.apply(this, arguments); };
      setTimeout(() => resolve(n), 1500);
    })`);
    assert.equal(added, 0, 'no addEventListener call on the bar during 1.5s of running frames');
  });

  await t.test('a capsule wider than the whole row folds its cells into ··· (the button lives inside that capsule) and unfolds when the pane widens', async () => {
    const fold = () => b.evaluate(`(${probeFoldSplit.toString()})(0)`);
    const MORE = `document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-more')`;
    try {
    await b.evaluate(`(() => {
      const g = (() => { const w = document.querySelectorAll('.zu-pillpos-grp')[1]; return w.getBoundingClientRect().width; })();
      const row = document.querySelector('[data-testid="composer-status-row"]').getBoundingClientRect().width;
      const pane = document.getElementById('pane-a');
      /* 行宽压到「右侧胶囊自然宽 − 120」（不窄于 200）：原生胶囊逐个折行，右侧胶囊独占一行也放不下 */
      const target = Math.max(200, Math.round(g - 120));
      pane.style.width = Math.round(pane.getBoundingClientRect().width + target - row) + 'px';
      return { cap: g, row, target };
    })()`);
    await b.waitFor(MORE + `.dataset.zuVisible === '1'`, 'row-level fold did not kick in for the oversized capsule');
    await b.evaluate(raf2);
    const f = await fold();
    assert.equal(f.shells.length, 2, 'still two capsules');
    assert.ok(f.folded.length >= 1, 'cells folded');
    assert.ok(f.shellOver.every(o => o <= 1), 'no capsule is clamped any more: ' + JSON.stringify(f.shellOver));
    assert.equal(f.moreVisible, true, '··· is shown');
    assert.equal(f.moreCount, String(f.folded.length), '··· carries the folded count');
    assert.equal(f.moreParentIsShell, true, '··· lives inside the last capsule, not bare in the row');
    /* 停稳：连续几个测量拍折叠集不变 */
    const sig = f.folded.join(',');
    await b.evaluate(`new Promise(resolve => setTimeout(resolve, 1200))`);
    assert.equal((await fold()).folded.join(','), sig, 'the fold set is stable across measure beats');
    await b.evaluate(`document.getElementById('pane-a').style.width = '1500px'`);
    await b.waitFor(MORE + `.dataset.zuVisible === '0'`, 'did not unfold after the pane widened');
    const back = await fold();
    assert.equal(back.folded.length, 0, 'everything is back');
    assert.equal(back.moreParentIsBar, true, '··· is back on the bar');
    } finally {
      await b.evaluate(`document.getElementById('pane-a').style.width = '1500px'`);   /* 不论成败都把 pane 放回去：后面的子测试按 1500 宽断言 */
    }
  });

  await t.test('native capsules: the four type buttons on the native row hide / show a system capsule in place; nothing is hidden by default', async () => {
    const CAP = `document.querySelector('#pane-a [data-status-capsule="git"]')`;
    const pre = await b.evaluate(`(() => ({ stored: localStorage.getItem('zusage3.nativeHide'), git: getComputedStyle(${CAP}).display }))()`);
    assert.equal(pre.stored, null, 'nothing stored by default');
    assert.notEqual(pre.git, 'none', 'nothing hidden by default');
    const chips = await withSettings(b, 0, () => b.evaluate(`[...document.querySelectorAll('.zu-settings [data-zu-native-vis]')].map(el => el.getAttribute('data-zu-native-vis') + ':' + el.getAttribute('aria-pressed') + ':' + el.classList.contains('zu-caps-vis-off')).join('|')`));
    assert.equal(chips, 'goal:true:false|todo:true:false|git:true:false|activity:true:false', 'four type buttons on the native capsules row, all shown by default');
    const click = type => withSettings(b, 0, () => b.evaluate(`(() => {
      const chip = document.querySelector('.zu-settings [data-zu-native-vis="${type}"]');
      if (!chip) throw new Error('type button ${type} missing');
      chip.click();
      return { pressed: chip.getAttribute('aria-pressed'), off: chip.classList.contains('zu-caps-vis-off'), stored: localStorage.getItem('zusage3.nativeHide'),
        sheet: (document.querySelector('style.zu-native-caps-hide') || {}).textContent || '', others: [...document.querySelectorAll('.zu-settings [data-zu-native-vis]')].filter(el => el !== chip).map(el => el.getAttribute('aria-pressed')).join('|') };
    })()`));
    const off = await click('git');
    assert.deepEqual(off, { pressed: 'false', off: true, stored: '["git"]', sheet: '[data-status-capsule="git"]{display:none!important}', others: 'true|true|true' }, 'one click hides that type; the other three are untouched; updated in place');
    assert.equal(await b.evaluate(`getComputedStyle(${CAP}).display`), 'none', 'the capsule is gone from the row');
    const on = await click('git');
    assert.equal(on.pressed, 'true', 'click again shows it');
    assert.equal(on.stored, '[]', 'stored as an empty set');
    assert.equal(on.sheet, '', 'the sheet is empty again');
    assert.notEqual(await b.evaluate(`getComputedStyle(${CAP}).display`), 'none', 'the capsule is back');
  });

  await t.test('order card: scissors source cuts the first boundary; ✕ merges back; reset restores', async () => {
    /* 缺省形态（还原后）：卡头有剪刀源；原生行在列表头（单 right）；拖它到某行=在该行后切开 */
    await withSettings(b, 0, () => b.evaluate(`(() => {
      const r = document.querySelector('.zu-settings .zu-layout-reset');
      if (!r) throw new Error('reset missing'); r.click();
    })()`));
    await b.waitFor(`!document.querySelector('.zu-pillpos-grp')`, 'reset did not restore the legacy form');
    const ids = await withSettings(b, 0, () => seqIds());
    assert.ok(ids.indexOf('newcut') < 0, 'the scissors source never appears inside the list');
    assert.equal(ids.split('|')[0], 'native', 'default: native row is first (single right capsule)');
    assert.ok(ids.indexOf('gear') > 0, 'gear row is in the list');
    /* 剪刀源拖到「本轮」行上=在本轮后切开（marks=[turn]，两段均 right → 视觉 native 在头） */
    await drag('newcut', 'turn');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'scissors drag did not cut a boundary');
    /* turn|win 的边界在归一后由 native 行自身表达（speed,turn 排原生之前）——无独立 cut 行，验落盘与形态 */
    const splitAfterCut = await b.evaluate(`(() => { const v = JSON.parse(localStorage.getItem('zusage3.pillSplit') || 'null'); return v ? v.marks.join(',') + '|' + v.sides.join(',') : 'null'; })()`);
    /* native 行在列表头（缺省单 right）：两段都排原生之后——落盘 [right,right] 即正确语义 */
    assert.equal(splitAfterCut, 'turn|right,right', 'boundary anchored to turn, both segments right of the natives');
    const gc2 = await geo();
    assert.equal(gc2.wraps.map(w => w.order).join(','), '1,2', 'two right capsules take orders 1,2');
    assert.equal(gc2.wraps[0].keys.join(','), 'speed,turn', 'speed+turn capsule sits before the natives');
    assert.equal(gc2.wraps[1].keys.join(','), 'win,today,tools,sub', 'the rest sits after the natives');
    /* ✕ 删除分界=并回（点击在面板内，条面对账等面板关闭后的 tick——面板开着条隐藏、tick 冻结） */
    await withSettings(b, 0, () => b.evaluate(`(() => {
      const x = document.querySelector('.zu-settings [data-zu-cut-del]');
      if (!x) throw new Error('cut ✕ missing'); x.click();
    })()`));
    await b.waitFor(`!document.querySelector('.zu-pillpos-grp')`, '✕ did not merge the capsules back; split=' + await b.evaluate(`localStorage.getItem('zusage3.pillSplit')`) + ' wraps=' + await b.evaluate(`document.querySelectorAll('.zu-pillpos-grp').length`) + ' cutTrace=' + await b.evaluate(`JSON.stringify(window.__cutTrace || [])`) + ' ids=' + await b.evaluate(`(() => { const c = document.querySelector('.zu-settings'); return c ? [...c.querySelectorAll('[data-zu-seq-id]')].map(el => el.getAttribute('data-zu-seq-id')).join('|') : '(no panel)'; })()`));
    assert.equal((await geo()).gearIn, 'bar', 'gear intact after merge-back');
  });

  await t.test('order card: moving the native row re-brackets the capsules; gear follows its anchor', async () => {
    /* native 行一路 ↓ 到列表尾：整条排原生之前——点到底（顺序操作，不嵌套开面板；设点击上限防死循环） */
    await withSettings(b, 0, async () => {
      for (let n = 0; n < 30; n++) {
        const more = await b.evaluate(`(() => { const r = document.querySelector('.zu-settings [data-zu-seq-id="native"] [data-zu-shift="1"]'); if (!r || r.disabled) return false; r.click(); return true; })()`);
        if (!more) break;
      }
    });
    await b.waitFor(`[...document.querySelectorAll('.zu-pillpos-grp')].some(w => Number(w.style.order) < 0)`, 'left-group shell did not appear');
    await b.evaluate(raf2);
    /* native 行一路 ↓ 到尾：依次越过项目、最后越过 ⚙。越过 ⚙ 的那一步前后列表里都没有剪刀
     * （⚙ 紧跟原生行时原生行本身就是分界）；越过后 ⚙ 排在原生行上方，与项目同在左侧最后一个胶囊里。
     * （途中「native ↓ 撞上透明行」会顺移一行，不会卡成「按了没反应」。） */
    const gl0 = await geo();
    assert.equal(gl0.wraps.length, 1, 'a single left capsule holding the items and the gear; got ' + JSON.stringify(gl0.wraps.map(w => ({ o: w.order, k: w.keys }))));
    assert.equal(gl0.wraps[0].order, '-1', 'the capsule sits before the native capsules');
    assert.ok(gl0.wraps[0].rect.r + 7 <= gl0.caps[0].l, 'the whole capsule sits before the native capsules');
    /* 显式摆出「⚙ 独立段在最前」：齿轮拖到序列头（锚定 ""，与项目同胶囊、排最前）→ 剪刀拖到 ⚙ 行（切后界=独立段） */
    await drag('gear', 'speed');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 1`, 'gear dragged to the head merges back into the single capsule');
    await drag('newcut', 'gear');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'gear segment did not split out');
    await b.evaluate(raf2);
    const gl = await geo();
    /* ⚙ 独立段在最前 + items 段——两壳（分界可见） */
    assert.equal(gl.wraps.length, 2, 'gear capsule shell + items shell in single-left mode');
    /* gear 段（gearAfter=""）= 独立壳在最左(order=-2)、items 主段壳(order=-1)在其右（DOM 序：items 壳先建） */
    assert.equal(gl.wraps[1].order, '-2', 'gear shell leftmost: wraps=' + JSON.stringify(gl.wraps.map(w => ({ o: w.order, k: w.keys, r: w.rect }))));
    assert.equal(gl.wraps[0].order, '-1', 'items shell follows the gear shell');
    assert.ok(gl.wraps[0].rect.l >= gl.wraps[1].rect.r + 4, 'gear capsule shell is separated from the items shell (boundary visible): ' + JSON.stringify([gl.wraps[0].rect, gl.wraps[1].rect]));
    assert.ok(gl.wraps[0].rect.r + 7 <= gl.caps[0].l, 'the whole left group now sits before the native capsules');
    /* gear 行拖到「本轮」行位（speed 与 turn 之间）→ 锚 speed → gear 落进 speed 所在胶囊壳内 */
    await drag('gear', 'turn');
    const timeline = await b.evaluate(`new Promise(resolve => {
      const out = [];
      let n = 0;
      const tick = () => {
        const g = document.querySelector('.zusage-root .zu-gear');
        const prevK = g && g.previousElementSibling ? (g.previousElementSibling.dataset.zuKey || 'sep') : null;
        out.push(n + ':' + (g ? g.parentElement.className.replace('zusage-root zu-light zu-pill ', '') || 'bar' : 'null') + ':prev=' + prevK + ':ins=' + (window.__gearInsLog || []).length);
        if (++n >= 10) { resolve(out); return; }
        setTimeout(tick, 250);
      };
      tick();
    })`);
    console.log('TIMELINE:', JSON.stringify(timeline));
    await b.waitFor(`(() => { const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear'); const w = g && g.closest('.zu-pillpos-grp'); return !!w && [...w.querySelectorAll('.it')].some(c => c.dataset.zuKey === 'speed'); })()`, 'gear did not land in its anchored capsule');
    const gg = await geo();
    assert.equal(gg.gearOrder, '', 'no inline order (gear follows its wrapper)');
    assert.equal(gg.gearIn, 'wrap', 'gear stays inside the capsule wrapper');
    /* v821 精确插位：gear 紧跟锚键（speed）之后——项目级粒度，非段尾 */
    const gearPrevInfo = await b.evaluate(`(() => { const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear'); if (!g) return null; const p = g.previousElementSibling; const pp = p && p.previousElementSibling; return { prev: p ? (p.dataset.zuKey || p.className.slice(0, 30)) : null, prevPrev: pp ? (pp.dataset.zuKey || pp.className.slice(0, 30)) : null }; })()`);
    const gearPrev = gearPrevInfo ? gearPrevInfo.prev : null;
    const gearPrevPrev = gearPrevInfo ? gearPrevInfo.prevPrev : null;
    assert.equal(gearPrev, 'speed', 'gear sits exactly after its anchor key (precise insertion, not capsule tail); got prev=' + gearPrev + ' prevPrev=' + gearPrevPrev + ' split=' + gg.pillSplit + ' wraps=' + JSON.stringify(gl.wraps.map(w => ({ o: w.order, k: w.keys }))));
    /* 还原，给数据泵用例留干净现场 */
    await withSettings(b, 0, () => b.evaluate(`(() => { document.querySelector('.zu-settings .zu-layout-reset').click(); })()`));
    await b.waitFor(`!document.querySelector('.zu-pillpos-grp')`, 'cleanup reset failed');
  });

  await t.test('DIAG: scissors source dropped onto the gear row', async () => {
    /* 复刻用户操作：拖卡头剪刀源到「设置按钮」行（gear 行）→ 期望 gear 独立段落盘 */
    await withSettings(b, 0, () => b.evaluate(`(${pageDrag.toString()})('newcut', 'gear')`));
    const dmp = await b.evaluate(`(() => {
      const g = document.querySelector('.zusage-root .zu-gear');
      return { split: localStorage.getItem('zusage3.pillSplit'), gearParent: g && g.parentElement ? g.parentElement.className.slice(0, 40) : null,
        ids: [...document.querySelectorAll('.zu-settings .zu-layout-list [data-zu-seq-id]')].map(el => el.getAttribute('data-zu-seq-id')).join('|') };
    })()`);
    console.log('DIAG-SCISSORS:', JSON.stringify(dmp));
    console.log('DROPLOG:', JSON.stringify(await b.evaluate('window.__dropLog || []')));
    /* 还原 */
    await withSettings(b, 0, () => b.evaluate(`(() => { const r = document.querySelector('.zu-settings .zu-layout-reset'); if (r) r.click(); })()`));
  });

  await t.test('data-pump rebuild in split mode: wrappers re-mount, the gear survives', async () => {
    /* 真机实测缺陷的回归：拆分态下数据泵推送内容变化 → main.innerHTML 整体重写 →
     * 齿轮若住在壳里会被连根抹掉且无法自愈。payload 与夹具同构，只改数值触发重建。 */
    const frame = {
      remote_evidence: false, not_local: [], today: { total: 583000, input: 500000, output: 83000, requests: 10 },
      recent: ['a', 'b'].map((id, i) => ({
        sid: 'sid_' + id, workspace_identity: '', total: 583000, input: 500000, output: 83000,
        cache_read: 250000, requests: 10, turns: 3, ctx: 63400, context_window: 200000, last_at: 2,
        last_turn: { total: 125000, input: 100000, output: 25000, cache_read: 50000, requests: 3, duration_ms: 9000, avg_duration_ms: 3500, avg_ttft_ms: 700 },
        last: { tps: i === 0 ? 77.7 : 92, duration_ms: 3500, ttft_ms: 700, provider_id: 'account:bigmodel-individual-coding-plan', model: 'GLM-test' },
        tools: { total: 3, errors: 0, list: [] },
      })),
      quota: { status: 'ok', providerId: 'account:bigmodel-individual-coding-plan', stale: false, error: '',
        windows: { fiveHour: { percent: 27, resetsAt: null, details: [] }, weekly: { percent: 12, resetsAt: null, details: [] } }, tools: { used: 49, total: 4000 } },
    };
    await withSettings(b, 0, () => b.evaluate(`(() => {
      const cut = document.querySelector('.zu-settings [data-zu-seq-id="newcut"]');
      if (!cut) throw new Error('scissors source missing');
    })()`));
    /* 先摆出 speed 左、其余右的括号形态（拖 native 到速度行后） */
    await drag('native', 'speed');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'bracket layout did not engage');
    await b.evaluate(`window.__zusageUpdate(${JSON.stringify(frame)})`);
    await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); const w = document.querySelector('.zu-pillpos-grp'); const g = bar && bar.querySelector('.zu-gear'); return !!w && !!g && !!g.closest('.zu-pillpos-grp') && w.isConnected && w.parentElement === bar.querySelector('.zu-main'); })()`, 'split state did not survive a data-pump rebuild');
    await b.evaluate(raf2);
    const gr = await geo();
    assert.equal(gr.gearIn, 'wrap', 'gear kept inside the last wrapper across innerHTML rebuilds');
    assert.ok(gr.gearRect && gr.gearRect.w > 0, 'gear is visible');
    assert.equal(gr.wraps.length, 2, 'wrappers re-mounted with fresh cells');
    assert.equal(gr.docOrderKeys.join(','), 'speed,turn,win,today,tools,sub', 'cells re-homed exactly once, order intact');
  });

  await t.test('below form: the whole split chain unwinds and re-engages above', async () => {
    await withSettings(b, 0, () => b.evaluate(`(() => {
      const radio = document.querySelector('.zu-settings .zu-pillpos-choice[value="below"]');
      if (!radio) throw new Error('below radio missing');
      radio.click();
    })()`));
    await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && getComputedStyle(bar).position === 'fixed' && bar.parentElement === document.body; })()`, 'below form did not restore');
    await b.evaluate(raf2);
    const gb = await geo();
    assert.equal(gb.wraps.length, 0, 'no shells in the below form');
    assert.equal(gb.barDisplay, 'flex', 'bar back to flex');
    assert.equal(gb.docOrderKeys.join(','), 'speed,turn,win,today,tools,sub', 'cells back in main');
    assert.equal(gb.cutSeps, 0, 'no cut markers left behind');
    assert.equal(gb.gearIn, 'bar', 'gear back as a bar child');
    assert.equal(gb.gearOrder, '', 'gear inline order removed in the below form');
    assert.equal(gb.bandMin, '', 'v825: the band min-height is removed in the below form (the host rule rules)');
    await withSettings(b, 0, () => b.evaluate(`(() => {
      const radio = document.querySelector('.zu-settings .zu-pillpos-choice[value="above"]');
      if (!radio) throw new Error('above radio missing');
      radio.click();
    })()`));
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'split did not re-engage on returning above');
    const ga = await geo();
    assert.deepEqual(ga.wraps.map(w => w.order), ['-1', '1'], 'same bracket layout after the round trip');
    assert.equal(ga.bandMin, '48px', 'v825: the band min-height is written again on re-attaching above');
  });

  await t.test('v825: a capsule shell that wraps onto a second line stays visible — the fixed-height host band grows with the row (ZCode 4.2.3)', async () => {
    /* ZCode 4.2.3：行外容器定高 48px 并纵向裁剪；拆分态的换行由行的 flex-wrap 自己发生、不经测量拍——容器不跟着长，
     * 第二行的胶囊壳与 ⚙ 就落在输入卡底下（真机：只露出顶上 8px）。真机数字：容器 48 → 88，输入区向上长 40，输入卡不动。 */
    const MORE = `document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-more')`;
    const wrapped = `[...document.querySelectorAll('.zu-pillpos-grp')].length === 2 && document.querySelectorAll('.zu-pillpos-grp')[1].getBoundingClientRect().top >= document.querySelectorAll('.zu-pillpos-grp')[0].getBoundingClientRect().bottom`;
    try {
      await b.evaluate(`(() => {
        const shells = [...document.querySelectorAll('.zu-pillpos-grp')];
        const row = document.querySelector('[data-testid="composer-status-row"]');
        const natives = [...row.querySelectorAll('[data-status-capsule]')].map(c => c.getBoundingClientRect());
        const capSpan = natives.length ? Math.max(...natives.map(c => c.right)) - Math.min(...natives.map(c => c.left)) : 0;
        const firstLine = shells[0].getBoundingClientRect().width + 8 + capSpan;   /* 首行：左壳 + 间距 + 原生胶囊 */
        const right = shells[1].getBoundingClientRect().width;
        /* 行宽放到「右壳独占一行放得下、但挤不进首行」：右壳换到第二行，且不触发行级折叠 */
        const target = Math.round(Math.max(firstLine, right) + 60);
        const pane = document.getElementById('pane-a');
        pane.style.width = Math.round(pane.getBoundingClientRect().width + target - row.getBoundingClientRect().width) + 'px';
        return { firstLine, right, target };
      })()`);
      await b.waitFor(wrapped, 'the right capsule did not wrap onto the second line');
      await b.evaluate(raf2);
      const p = await geo();
      assert.equal(p.wraps.length, 2, 'still two capsules');
      assert.ok(p.wraps[1].rect.t >= p.wraps[0].rect.b, 'the right capsule is on the second line: ' + JSON.stringify(p.wraps.map(w => w.rect)));
      assert.notEqual(await b.evaluate(MORE + `.dataset.zuVisible`), '1', 'nothing folded: the row-level fold is not what keeps it visible');
      assert.ok(Math.abs(p.row.h - 88) <= 1, 'the row is two lines tall (32 + 8 + 32 + 16): ' + JSON.stringify(p.row));
      assert.equal(p.bandMin, Math.round(p.row.h) + 'px', 'the band carries an inline min-height equal to the row content: ' + p.bandMin);
      assert.ok(p.band.h >= p.row.h - 0.5, 'the band is at least as tall as the row: ' + JSON.stringify([p.band, p.row]));
      assert.ok(p.row.b <= p.card.t + 0.5, 'the row does not run under the composer card: ' + JSON.stringify([p.row, p.card]));
      for (const w of p.wraps) assert.equal(w.hit, true, 'a capsule on either line is hit-testable, not covered: ' + JSON.stringify(w.rect));
      assert.equal(p.gearHit, true, 'the gear is hit-testable too');
      /* 放宽回去：右壳回到首行，容器跟着落回一行的高度 */
      await b.evaluate(`document.getElementById('pane-a').style.width = '1500px'`);
      await b.waitFor(`!(${wrapped})`, 'the right capsule did not return to the first line');
      await b.evaluate(raf2);
      const q = await geo();
      assert.ok(Math.abs(q.row.h - 48) <= 1, 'the row is one line tall again: ' + JSON.stringify(q.row));
      assert.equal(q.bandMin, '48px', 'the band min-height follows back down: ' + q.bandMin);
      assert.ok(Math.abs(q.band.h - 48) <= 0.5, 'the band is one line tall: ' + JSON.stringify(q.band));
      for (const w of q.wraps) assert.equal(w.hit, true, 'capsules still hit-testable after unfolding');
    } finally {
      await b.evaluate(`document.getElementById('pane-a').style.width = '1500px'`);   /* 不论成败都把 pane 放回去：后面的子测试按 1500 宽断言 */
      await b.waitFor(`[...document.querySelectorAll('.zu-pillpos-grp')].length === 2`, 'pane restored: split shells back');
    }
  });

  await t.test('data-pump rebuild with an independent gear capsule: the gear shell survives (real-device regression)', async () => {
    /* 真机实测根因的回归：marks 含 "gear"（⚙ 独立段）时，08 重建先摘齿轮保活 → AfterRender
     * 重进 Apply 时 bar 里查不到齿轮——若齿轮段壳只在 if(gear) 块里建，壳永远缺失，08 插回
     * 找不到空壳、兜底把齿轮塞进首壳（⚙ 与 speed 粘成一个胶囊），每帧冲掉用户布局。
     * 断言：三壳（⚙ 独立 / speed 独立 / 其余在右）跨连续两帧重建保持稳定。 */
    const GEAR_SPLIT = JSON.stringify({ v: 1, marks: ['gear', 'speed'], sides: ['left', 'left', 'right'], gearAfter: '' });
    await reset(b, { stored: 'pill', narrow: true, width: 1560, ls: { 'zusage3.pillPos': 'above', 'zusage3.pillSplit': GEAR_SPLIT } });
    await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1500)`);
    await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot'); })()`, 'above form did not mount');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 3`, 'gear capsule + speed capsule + right capsule did not mount');
    const shellProbe = `(() => {
      const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear');
      return {
        shells: [...document.querySelectorAll('.zu-pillpos-grp')].map(w => ({
          order: w.style.order, keys: [...w.querySelectorAll('.it')].map(c => c.dataset.zuKey), hasGear: !!w.querySelector('.zu-gear'),
        })),
        gearParentOrder: g && g.closest('.zu-pillpos-grp') ? g.closest('.zu-pillpos-grp').style.order : null,
        gearW: g ? Math.round(g.getBoundingClientRect().width) : 0,
        split: localStorage.getItem('zusage3.pillSplit'),
      };
    })()`;
    const assertShells = (label, d) => {
      assert.equal(d.shells.length, 3, label + ': three shells (gear / speed / rest); got ' + JSON.stringify(d.shells));
      const gearShell = d.shells.find(w => w.hasGear);
      assert.ok(gearShell, label + ': gear lives in a shell');
      assert.equal(gearShell.keys.length, 0, label + ': the gear capsule contains ONLY the gear (independent segment)');
      assert.equal(gearShell.order, '-2', label + ': gear capsule is the leftmost shell');
      const speedShell = d.shells.find(w => w.keys.join(',') === 'speed');
      assert.ok(speedShell && !speedShell.hasGear, label + ': speed capsule stays independent (no gear glued in)');
      assert.equal(speedShell.order, '-1', label + ': speed capsule follows the gear capsule');
      assert.ok(d.gearW > 0, label + ': gear visible');
      assert.equal(d.gearParentOrder, '-2', label + ': gear parent is the gear shell');
      assert.ok(d.split.indexOf('"gear"') >= 0, label + ': gear segment persisted across rebuilds');
    };
    assertShells('initial mount', await b.evaluate(shellProbe));
    /* 连续两帧数据泵重建（真机 1.5s 一帧——布局必须跨帧稳定，不是只在拖动后那一瞬间正确） */
    await b.evaluate(`window.__zusageUpdate(${JSON.stringify(pumpFrame(88.8))})`);
    await b.evaluate(raf2);
    assertShells('after rebuild #1', await b.evaluate(shellProbe));
    await b.evaluate(`window.__zusageUpdate(${JSON.stringify(pumpFrame(99.9))})`);
    await b.evaluate(raf2);
    assertShells('after rebuild #2', await b.evaluate(shellProbe));
    /* 设置列表与条面同步（试用反馈「分界标记没有显示出来，两边不同步」）：
     * ⚙ 行后必须紧跟可见的剪刀分界行，再是速度行——和条面的三胶囊一一对应。 */
    const ids = (await withSettings(b, 0, () => seqIds())).split('|');
    assert.equal(ids[0], 'gear', 'gear row first in the layout list');
    assert.equal(ids[1], 'cut:gear', 'the gear boundary scissors row is VISIBLE in the layout list; ids=' + ids.join('|'));
    assert.equal(ids[2], 'speed', 'speed row right after the gear boundary');
  });

  await t.test('gear anchoring follows data, not cells: hidden anchor / head / right-front stay put across rebuilds', async () => {
    /* 真机与夹具的两个差异叠加出的缺陷：用户隐藏了若干项目（锚键没有格子），且数据泵每 1.5s
     * 重建一次条面。旧实现按锚键格子找位置——隐藏锚键/"start" 找不到格子就甩到末壳尾；
     * ""（首段首格前）被 `|| "end"` 吞成末尾——拖完那一拍齿轮落在胶囊尾，重建后才跳到胶囊头。 */
    const SHOW = JSON.stringify({ win: 0, tools: 0, proj: 0, sysmon: 0, turn: 1, today: 1, sub: 1 });
    const gearPos = `(() => {
      const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear');
      if (!g || !g.parentElement || !g.parentElement.classList.contains('zu-pillpos-grp')) return null;
      const kids = [...g.parentElement.children], i = kids.indexOf(g);
      const key = c => (c && c.dataset && c.dataset.zuKey) || null;
      return { shellOrder: g.parentElement.style.order, prev: key(kids.slice(0, i).filter(key).pop()), next: key(kids.slice(i + 1).filter(key)[0]) };
    })()`;
    const boot = async (split, extraLs) => {
      const ls = { 'zusage3.pillPos': 'above', 'zusage3.pillSplit': JSON.stringify(split) };
      Object.assign(ls, extraLs || {});
      await reset(b, { stored: 'pill', narrow: true, width: 1560, ls });
      await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1500)`);
      await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot'); })()`, 'above form did not mount');
      await b.evaluate(raf2);
    };
    const pump = async () => {
      await b.evaluate(`window.__zusageUpdate(${JSON.stringify(pumpFrame(88.8))})`);
      await b.evaluate(raf2);
      await b.evaluate(`window.__zusageUpdate(${JSON.stringify(pumpFrame(99.9))})`);
      await b.evaluate(raf2);
    };
    const expectStable = async (label, want) => {
      const seen = [await b.evaluate(gearPos)];
      await pump();
      seen.push(await b.evaluate(gearPos));
      for (const [i, s] of seen.entries()) {
        assert.ok(s, label + ': the gear sits inside a capsule shell (step ' + i + ')');
        assert.equal(s.shellOrder, want.shellOrder, label + ': capsule (step ' + i + '); got ' + JSON.stringify(s));
        assert.equal(s.prev, want.prev, label + ': item before the gear (step ' + i + '); got ' + JSON.stringify(s));
        assert.equal(s.next, want.next, label + ': item after the gear (step ' + i + '); got ' + JSON.stringify(s));
      }
    };
    /* ① 锚键「胜率」是隐藏项（没有格子）：齿轮落在它在段内的键序位置——本轮之后、今天之前，跨重建不动 */
    await boot({ v: 1, marks: ['speed'], sides: ['left', 'right'], gearAfter: 'win' }, { 'zusage3.show': SHOW });
    await expectStable('hidden anchor', { shellOrder: '1', prev: 'turn', next: 'today' });
    /* ② 齿轮拖到列表顶（首段在原生左边）=首段首格前：与速度同胶囊、排最前 */
    await boot({ v: 1, marks: ['speed'], sides: ['left', 'right'], gearAfter: '' });
    await expectStable('head anchor', { shellOrder: '-1', prev: null, next: 'speed' });
    /* ③ 齿轮紧跟原生行=右组最前：右段壳首格前 */
    await boot({ v: 1, marks: ['speed'], sides: ['left', 'right'], gearAfter: 'start' });
    await expectStable('right-front anchor', { shellOrder: '1', prev: null, next: 'turn' });
    /* ④ 没有「速度在左」的布局里把 ⚙ 拖到最顶（原生行上方）：左侧没有可寄宿的胶囊 → 独立成左侧胶囊 */
    await boot(null);
    await drag('gear', 'native');
    await b.waitFor(`(() => { const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear'); return !!g && !!g.closest('.zu-pillpos-grp') && g.closest('.zu-pillpos-grp').style.order === '-1'; })()`, 'the gear did not become an independent left capsule');
    await b.evaluate(raf2);
    const gl = await geo();
    const gearShell = gl.wraps.find(w => w.keys.length === 0);
    assert.ok(gearShell, 'a gear-only shell exists; wraps=' + JSON.stringify(gl.wraps.map(w => ({ o: w.order, k: w.keys }))));
    assert.equal(gearShell.order, '-1', 'the gear-only shell is the left capsule');
    assert.ok(gearShell.rect.r + 7 <= gl.caps[0].l, 'the gear capsule sits BEFORE the native capsules: ' + JSON.stringify({ gear: gearShell.rect, cap: gl.caps[0] }));
    const ids4 = (await withSettings(b, 0, () => seqIds())).split('|');
    assert.deepEqual(ids4.slice(0, 3), ['gear', 'native', 'speed'], 'the list tells the same story: ⚙ above the native row (its own left capsule), no scissors next to the native row; got ' + ids4.join('|'));
  });

  await t.test('one drag = one scissors row, and every ✕ merges the gear back (real-device regression)', async () => {
    /* 真机实报「拖动一次产生了两个分界，而且都删除不掉」：⚙ 紧跟原生行时把「胶囊分界」拖到原生行上，
     * 列表冒出两把剪刀（其中一把紧贴原生行）——删任一把，齿轮仍被另一条判定认成独立段，剪刀弹回。 */
    const bootAt = async split => {
      await reset(b, { stored: 'pill', narrow: true, width: 1560, ls: { 'zusage3.pillPos': 'above', 'zusage3.pillSplit': JSON.stringify(split) } });
      await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1500)`);
      await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && bar.parentElement && bar.parentElement.classList.contains('zu-pillpos-slot'); })()`, 'above form did not mount');
      await b.evaluate(raf2);
    };
    const listIds = async () => (await withSettings(b, 0, () => seqIds())).split('|');
    const cutCount = ids => ids.filter(x => x.indexOf('cut:') === 0).length;
    const clickCutDel = cutId => withSettings(b, 0, () => b.evaluate(`(() => { const x = document.querySelector('.zu-settings [data-zu-seq-id="${cutId}"] [data-zu-cut-del]'); if (!x) throw new Error('✕ missing on ' + ${JSON.stringify(cutId)}); x.click(); })()`));
    const orders = g => g.wraps.map(w => Number(w.order)).sort((x, y) => x - y);   // 壳的 DOM 序≠视觉序，按 order 排
    const gearSpot = () => b.evaluate(`(() => { const g = document.querySelector('.zusage-root[data-zusage-slot="0"] .zu-gear'); if (!g || !g.closest('.zu-pillpos-grp')) return 'none'; const w = g.closest('.zu-pillpos-grp'), k = [...w.children], i = k.indexOf(g); const key = c => (c && c.dataset && c.dataset.zuKey) || null; return w.style.order + '|' + (key(k.slice(0, i).filter(key).pop()) || '^') + '|' + (key(k.slice(i + 1).filter(key)[0]) || '$'); })()`);
    /* ① 用户的那次操作：⚙ 紧跟原生行（已在右组首胶囊的首位）→「胶囊分界」拖到原生行上。
     *    那里没有可分的东西（原生行本身就是分界）：不产生剪刀、列表与条面都不变。 */
    await bootAt({ v: 1, marks: ['speed'], sides: ['left', 'right'], gearAfter: 'start' });
    await drag('newcut', 'native');
    let ids = await listIds();
    assert.equal(cutCount(ids), 0, 'nothing to separate there: no scissors row appears; got ' + ids.join('|'));
    assert.deepEqual(ids.slice(0, 4), ['speed', 'native', 'gear', 'turn'], 'list unchanged; got ' + ids.join('|'));
    assert.equal((await geo()).wraps.length, 2, 'bar unchanged');
    /* ①b 要让 ⚙ 独立：把「胶囊分界」拖到 ⚙ 行上——一把剪刀（它的另一侧由原生行界定） */
    await drag('newcut', 'gear');
    ids = await listIds();
    assert.equal(cutCount(ids), 1, 'ONE scissors row after one drop; got ' + ids.join('|'));
    assert.deepEqual(ids.slice(0, 5), ['speed', 'native', 'gear', 'cut:gear', 'turn'], 'the scissors sits below the gear; got ' + ids.join('|'));
    let g1 = await geo();
    assert.deepEqual(orders(g1), [-1, 1, 2], 'three capsules: speed | ⚙ | the rest');
    assert.equal(g1.wraps.filter(w => w.keys.length === 0).length, 1, 'the gear has its own capsule');
    assert.equal((await b.evaluate(`localStorage.getItem('zusage3.pillSplit')`)), JSON.stringify({ v: 1, marks: ['speed', 'gear'], sides: ['left', 'right', 'right'], gearAfter: 'speed' }), 'persisted state');
    await clickCutDel('cut:gear');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, '✕ did not merge the gear back into the right capsule');
    ids = await listIds();
    assert.equal(cutCount(ids), 0, 'the scissors row is gone for good (no bounce-back); got ' + ids.join('|'));
    assert.equal((await geo()).gearIn, 'wrap', 'gear back inside a capsule');
    assert.equal(await gearSpot(), '1|^|turn', 'the gear leads the right capsule again (anchored right-front)');
    /* ② 齿轮夹在同侧两个胶囊之间：两把剪刀各管一边——✕ 下方的剪刀=并回右侧胶囊（排其首位），✕ 上方的剪刀=并回左侧胶囊 */
    await bootAt({ v: 1, marks: ['speed', 'turn', 'gear'], sides: ['right', 'right', 'right'], gearAfter: 'speed' });
    ids = await listIds();
    assert.deepEqual(ids.slice(0, 6), ['native', 'speed', 'cut:speed', 'gear', 'cut:gear', 'turn'], 'one scissors per boundary (no doubled row); got ' + ids.join('|'));
    await clickCutDel('cut:gear');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 3`, '✕ on the lower boundary did not merge the gear into the right capsule (speed | ⚙ turn | the rest)');
    ids = await listIds();
    assert.deepEqual(ids.slice(0, 6), ['native', 'speed', 'cut:speed', 'gear', 'turn', 'cut:turn'], 'lower ✕: the gear joins the RIGHT capsule, leading it; got ' + ids.join('|'));
    assert.equal(await gearSpot(), '2|^|turn', 'the gear leads the second capsule on the bar');
    await clickCutDel('cut:speed');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, '✕ on the item boundary did not merge the two capsules');
    ids = await listIds();
    assert.deepEqual(ids.slice(0, 6), ['native', 'speed', 'gear', 'turn', 'cut:turn', 'win'], 'item boundary deleted (the gear stays before turn; the remaining boundary is untouched); got ' + ids.join('|'));
    /* ③ 上方那把剪刀的 ✕（独立复测）：齿轮并回左侧胶囊 */
    await bootAt({ v: 1, marks: ['speed', 'turn', 'gear'], sides: ['right', 'right', 'right'], gearAfter: 'speed' });
    await clickCutDel('cut:speed');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 3`, '✕ on the upper boundary did not merge the gear into the left capsule (speed ⚙ | turn | the rest)');
    ids = await listIds();
    assert.deepEqual(ids.slice(0, 5), ['native', 'speed', 'gear', 'cut:speed', 'turn'], 'upper ✕: the gear joins the LEFT capsule (after speed); got ' + ids.join('|'));
    /* ④ ⚙ 原本紧跟胶囊里的某个项目，在它前面切一刀：[项目…] [⚙ 其余…]——只多一把剪刀，⚙ 排在新胶囊首位 */
    await bootAt({ v: 1, marks: [], sides: ['right'], gearAfter: 'turn' });
    assert.deepEqual((await listIds()).slice(0, 4), ['native', 'speed', 'turn', 'gear'], 'one capsule, the gear right after turn');
    await drag('newcut', 'turn');
    ids = await listIds();
    assert.equal(cutCount(ids), 1, 'ONE scissors row after one drop; got ' + ids.join('|'));
    assert.deepEqual(ids.slice(0, 6), ['native', 'speed', 'turn', 'cut:turn', 'gear', 'win'], 'the gear now leads the second capsule; got ' + ids.join('|'));
    assert.equal(await gearSpot(), '2|^|win', 'on the bar the gear leads the second capsule');
    await clickCutDel('cut:turn');
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 0`, '✕ did not merge the capsules back (a single right capsule is the legacy form: no shells)');
    assert.deepEqual((await listIds()).slice(0, 5), ['native', 'speed', 'turn', 'gear', 'win'], 'back to one capsule with the gear after turn');
  });

  await t.test('v822 cell widths only grow: a cell whose text gets narrower keeps its width, so its capsule and the native capsules stay put', async () => {
    /* 真机观察：原生行整组居中，任一格子的文字变窄几像素（CPU 占比 15% → 9%），原生胶囊就往回漂一半（约 4px）。
     * 拆分态每个格子记「见过的最宽自然宽」，文字变窄时撑住——壳宽与原生胶囊的位置都不变。
     * 「今日」格的文字随 today.total 变：5830万 → 583万（少一位）→ 58.3万（点比数字窄）→ 123.46亿（头一回更宽）。 */
    const SPLIT = JSON.stringify({ v: 1, marks: ['speed'], sides: ['left', 'right'] });
    await reset(b, { stored: 'pill', narrow: true, width: 1560, ls: { 'zusage3.pillPos': 'above', 'zusage3.pillSplit': SPLIT } });
    await b.evaluate(`(${buildHost.toString()})('pane-a', 'card-a', 50, 1500)`);
    await b.waitFor(`document.querySelectorAll('.zu-pillpos-grp').length === 2`, 'split did not mount');
    const probe = `(() => {
      const row = document.querySelector('[data-testid="composer-status-row"]');
      const caps = [...row.querySelectorAll('[data-status-capsule]')];
      const cell = document.querySelector('.zusage-root[data-zusage-slot="0"] .it[data-zu-key="today"]');
      const shell = cell.closest('.zu-pillpos-grp');
      const R = e => e.getBoundingClientRect();
      return { capL: R(caps[0]).left, capR: R(caps[caps.length - 1]).right, shellW: R(shell).width, cellW: R(cell).width,
        text: cell.textContent.trim(), minW: cell.style.minWidth, box: cell.style.boxSizing, jc: getComputedStyle(cell).justifyContent };
    })()`;
    const pump = async total => { const f = pumpFrame(88.8); f.today.total = total; await b.evaluate(`window.__zusageUpdate(${JSON.stringify(f)})`); await b.evaluate(raf2); };
    const near = (a, b2, tol, what) => assert.ok(Math.abs(a - b2) <= tol, what + ': ' + a + ' vs ' + b2);
    await pump(58300000);                               /* 最宽的文字：记录就是它自己的宽，内联写的就是这个值 */
    const wide = await b.evaluate(probe);
    assert.ok(/px$/.test(wide.minW) && wide.box === 'border-box', 'pinned at its own width: ' + JSON.stringify(wide));
    near(parseFloat(wide.minW), wide.cellW, 0.02, 'the pin equals the measured width');
    assert.equal(wide.jc, 'center', 'cell content is centred inside a held cell');
    await pump(5830000);                                /* 少一位 */
    const narrow = await b.evaluate(probe);
    assert.notEqual(narrow.text, wide.text, 'the text really changed');
    assert.equal(narrow.minW, wide.minW, 'held by the same inline min-width as before the text narrowed: ' + JSON.stringify(narrow));
    near(narrow.cellW, wide.cellW, 0.6, 'cell width held');
    near(narrow.shellW, wide.shellW, 0.6, 'capsule width held');
    near(narrow.capL, wide.capL, 0.6, 'native capsules did not move (left edge)');
    near(narrow.capR, wide.capR, 0.6, 'native capsules did not move (right edge)');
    await pump(583000);                                 /* 点比数字窄 */
    const narrow2 = await b.evaluate(probe);
    near(narrow2.cellW, wide.cellW, 0.6, 'still held');
    near(narrow2.capL, wide.capL, 0.6, 'still put');
    await pump(58300000);
    const wide2 = await b.evaluate(probe);
    assert.equal(wide2.minW, wide.minW, 'back at the record: the same pin');
    near(wide2.capL, wide.capL, 0.6, 'back at the record: same spot');
    /* 头一回出现更宽的内容：那一格变宽，原生胶囊挪一次（整组居中，挪一半），之后停住 */
    await pump(12345600000);                            /* 123.46亿：多两位 */
    const widest = await b.evaluate(probe);
    assert.ok(widest.cellW > wide.cellW + 4, 'the cell grew: ' + widest.cellW + ' vs ' + wide.cellW);
    assert.ok(parseFloat(widest.minW) > parseFloat(wide.minW) + 4, 'the record followed: ' + widest.minW + ' vs ' + wide.minW);
    assert.ok(wide.capL - widest.capL > 1, 'natives shifted once: ' + (wide.capL - widest.capL).toFixed(2) + 'px');
    assert.ok(Math.abs((wide.capL - widest.capL) - (widest.cellW - wide.cellW) / 2) < 1.5, '…by about half the growth: ' + (wide.capL - widest.capL).toFixed(2) + ' vs ' + ((widest.cellW - wide.cellW) / 2).toFixed(2));
    await pump(5830000);
    const narrow3 = await b.evaluate(probe);
    near(narrow3.cellW, widest.cellW, 0.6, 'held at the new record');
    assert.equal(narrow3.minW, widest.minW, 'by the same pin');
    near(narrow3.capL, widest.capL, 0.6, 'and stays where that one shift left it');
    /* 退回下方：内联不带出拆分态 */
    await withSettings(b, 0, () => b.evaluate(`(() => { const radio = document.querySelector('.zu-settings .zu-pillpos-choice[value="below"]'); if (!radio) throw new Error('below radio missing'); radio.click(); })()`));
    await b.waitFor(`(() => { const bar = document.querySelector('.zusage-root[data-zusage-slot="0"]'); return !!bar && getComputedStyle(bar).position === 'fixed' && bar.parentElement === document.body; })()`, 'below form did not restore');
    const left = await b.evaluate(`[...document.querySelectorAll('.zusage-root[data-zusage-slot="0"] .it')].filter(c => c.style.minWidth || c.style.boxSizing).map(c => c.dataset.zuKey)`);
    assert.deepEqual(left, [], 'no cell carries the hold into the below form');
  });
});
