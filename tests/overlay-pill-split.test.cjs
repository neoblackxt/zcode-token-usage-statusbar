'use strict';
/* clean 分叉 v818：胶囊布局（specs/pill-position.md「胶囊布局」）契约测试——纯 VM 桩，不依赖真机 Chrome。
 * 覆盖：00 分片纯函数（zuPillSplitNormalize / zuPillSplitChunks / zuPillSplitIsActive 的归一化与
 * 不变量：各段 keys 拼接恒等于显示序、隐藏项占位、marks 白名单去重、sides 补齐截断）；
 * 05 分片 Apply/Teardown/Tick 的行为（迷你 DOM 桩：壳插在段首格原位、document 序不变、
 * 段界 sep 裁掉、齿轮进末壳、teardown 原地倒回、签名对账幂等与数据泵重建后的重挂）；
 * 各分片挂接点（00/05/06/08/09/12）与设置卡/CSS 的源码契约锁。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const OVERLAY = read('overlay.js');
const BOOT_SRC = read('src/overlay/00-boot-state-i18n.js');
const PILL_SRC = read('src/overlay/05-pill-position.js');
const DOM_SRC = read('src/overlay/06-instance-dom-and-styles.js');
const BRIDGE_SRC = read('src/overlay/08-instance-bridge-and-subrate.js');
const SET_SRC = read('src/overlay/09-instance-settings-and-notes.js');
const MOUNT_SRC = read('src/overlay/12-instance-mount-and-boot.js');
const MASCOT_SRC = read('src/overlay/05-pixel-mascot.js');
const { getNamedSlice } = require('./helpers/overlay-extract.cjs');

/* VM 上下文里的数组/对象带着别的 realm 原型，deepStrictEqual 比不了：统一转成宿主对象再断言。 */
const host = v => JSON.parse(JSON.stringify(v));

/* ---------- 00 分片纯函数（barOrderHelpers 切片含 v818 的三个 pillSplit 函数） ---------- */
const helpers = getNamedSlice('barOrderHelpers');
function pureApi(extra) {
  const context = extra || {};
  vm.runInNewContext(helpers + '\nglobalThis.api = {zuBarOrderNormalize, zuPillSplitNormalize, zuPillSplitChunks, zuPillSplitIsActive, zuPillSplitSequence, zuPillSplitFromSequence, ZU_BAR_KEYS};', context);
  return context.api;
}

test('pillSplit normalize: default/right-only, whitelist, dedup, cap, sides pad & trim', () => {
  const api = pureApi();
  assert.deepEqual(host(api.zuPillSplitNormalize(null)), { v: 1, marks: [], sides: ['right'], gearAfter: 'end' }, 'no stored pref = current behavior');
  assert.deepEqual(host(api.zuPillSplitNormalize('junk')), { v: 1, marks: [], sides: ['right'], gearAfter: 'end' }, 'non-object storage falls back');
  assert.deepEqual(host(api.zuPillSplitNormalize({ v: 1, marks: ['speed', 'speed', 'fake', 'turn'], sides: ['left', 'bogus', 'left'] })),
    { v: 1, marks: ['speed', 'turn'], sides: ['left', 'right', 'left'], gearAfter: 'end' }, 'two marks = three capsules; unknown keys dropped, dup dropped, invalid side normalized');
  const many = api.zuPillSplitNormalize({ marks: Array.from(api.ZU_BAR_KEYS).concat(Array.from(api.ZU_BAR_KEYS)), sides: [] });
  assert.equal(many.marks.length, 8, 'marks capped at 8 (9 capsules max; quota joined the bar in v1.5.40)');
  assert.equal(many.sides.length, 9, 'sides padded to marks+1');
  assert.ok(many.sides.every(s => s === 'right'), 'padded sides are right');
  const trim = api.zuPillSplitNormalize({ marks: ['speed'], sides: ['left', 'left', 'left', 'left'] });
  assert.deepEqual(host(trim.sides), ['left', 'left'], 'stale extra sides truncated to capsule count');
});

test('pillSplit chunks: concat invariant, hidden keys keep their segment, empty trailing capsule', () => {
  const api = pureApi();
  const order = Array.from(api.ZU_BAR_KEYS);
  const chunks = host(api.zuPillSplitChunks(order, { marks: ['speed'], sides: ['left', 'right'] }));
  assert.deepEqual(chunks.map(c => c.side), ['left', 'right']);
  assert.deepEqual(chunks.map(c => c.keys.join(',')), ['speed', 'turn,win,today,proj,tools,sub,sysmon,quota'],
    'boundary anchors to the key: speed alone left, the rest right');
  const flat = chunks.flatMap(c => c.keys);
  assert.deepEqual(flat.slice().sort(), order.slice().sort(), 'chunks partition all nine keys');
  assert.ok(flat.every(k => api.ZU_BAR_KEYS.indexOf(k) >= 0), 'only real bar keys appear in segments');
  /* 边界跟显示序走：用户把 turn 拖到 speed 前面后，同一个 mark 切出的是 [turn+speed] 一段 */
  const custom = Array.from(api.zuBarOrderNormalize(['turn', 'speed', 'win']));
  const moved = host(api.zuPillSplitChunks(custom, { marks: ['speed'], sides: ['left', 'right'] }));
  assert.deepEqual(moved.map(c => c.keys.join(',')), ['turn,speed', 'win,today,proj,tools,sub,sysmon,quota'],
    'the mark follows the key through reorderings');
  const tail = api.zuPillSplitChunks(order, { marks: ['quota'], sides: ['right', 'right'] });
  assert.deepEqual(host(tail[1].keys), [], 'mark on the last key leaves an empty trailing capsule');
  assert.deepEqual(host(api.zuPillSplitChunks(order, null).map(c => c.keys.join(','))), [order.join(',')], 'no pref = one segment in display order');
});

test('pillSplit isActive: single right segment stays legacy, single left or multi segments activate', () => {
  const api = pureApi();
  assert.equal(api.zuPillSplitIsActive([]), false);
  assert.equal(api.zuPillSplitIsActive([{ side: 'right', keys: ['speed'] }]), false, 'single right capsule = current behavior');
  assert.equal(api.zuPillSplitIsActive([{ side: 'left', keys: ['speed'] }]), true, 'single left capsule is new capability');
  assert.equal(api.zuPillSplitIsActive([{ side: 'right', keys: [] }, { side: 'right', keys: ['speed'] }]), true);
});

/* v819 布局序列（排序卡统一交互模型）：渲染/反解互逆。序列行 = {t:"item",key}|{t:"cut",after}|{t:"native"}|{t:"gear"}。 */
test('pillSplit sequence: default renders native-first, single-left native-last, round-trip is lossless', () => {
  const api = pureApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  /* 缺省（单 right）：native 行在列表头（原生胶囊视觉上排整条之前） */
  const dflt = api.zuPillSplitSequence(keys, null).map(r => r.t);
  assert.equal(dflt[0], 'native', 'default sequence starts with the native row');
  assert.equal(dflt.filter(t => t === 'cut').length, 0, 'no cut rows in the default');
  assert.equal(dflt[dflt.length - 1], 'gear', 'gear row rides at the end by default');
  /* 单 left：native 行在列表尾；末尾锚定的齿轮住在最后一个（左）胶囊里——行在 native 行上方 */
  const soloLeft = api.zuPillSplitSequence(keys, { marks: [], sides: ['left'] }).map(r => r.t);
  assert.equal(soloLeft.filter(t => t === 'native').length, 1, 'single-left has exactly one native row');
  assert.equal(soloLeft[soloLeft.length - 1], 'native', 'single-left: native row is last');
  assert.equal(soloLeft[soloLeft.length - 2], 'gear', 'all-left: the end-anchored gear lives in the last (left) capsule, so its row sits above the native row (list position = bar position)');
  /* round-trip：缺省 */
  const rt1 = api.zuPillSplitFromSequence(api.zuPillSplitSequence(keys, null));
  assert.deepEqual(Array.from(rt1.order), keys, 'default round-trip keeps the order');
  assert.deepEqual(host(rt1.split), host(api.zuPillSplitNormalize(null)), 'default round-trip is identity');
  /* round-trip：两段（speed 左、其余右）+ gear 锚 speed */
  const two = { marks: ['speed'], sides: ['left', 'right'], gearAfter: 'speed' };
  const rt2 = api.zuPillSplitFromSequence(api.zuPillSplitSequence(keys, two));
  assert.deepEqual(Array.from(rt2.order), keys);
  assert.deepEqual(host(rt2.split), host(api.zuPillSplitNormalize(two)), 'two-capsule round-trip is identity');
  /* round-trip：三段交错归一（左、右、右）+ 剪刀锚键 */
  const three = { marks: ['speed', 'win'], sides: ['left', 'right', 'right'], gearAfter: '' };
  const seq3 = api.zuPillSplitSequence(keys, three);
  assert.equal(seq3.filter(r => r.t === 'cut').length, 1, 'three segments = one cut row (the other boundary is the native row itself)');
  assert.equal(seq3[0].t, 'gear', 'gearAfter="" renders the gear row first');
  const rt3 = api.zuPillSplitFromSequence(seq3);
  /* v821 追加语义：序列头 gear 行无贴界剪刀行=锚定 ""（首段首格前），不是独立段——
   * 旧「序列头即独立段」规则会让锚定态每次往返自发切出胶囊（布局漂移），已改恒等往返 */
  assert.deepEqual(host(rt3.split), host(api.zuPillSplitNormalize(three)), 'head-anchored gear round-trip is identity (no spontaneous segment)');
  const seq3b = api.zuPillSplitSequence(rt3.order, rt3.split);
  assert.equal(seq3b[0].t, 'gear', 're-render keeps the gear row first');
  /* round-trip：左右交错 sides（A 左 B 右 C 左——视觉归一为左段们+右段们，marks 集合不变） */
  const cross = { marks: ['speed', 'turn', 'win'], sides: ['left', 'right', 'left', 'right'] };
  const seqCross = api.zuPillSplitSequence(keys, cross);
  const rtCross = api.zuPillSplitFromSequence(seqCross);
  assert.deepEqual(host(rtCross.split.marks.slice().sort()), host(cross.marks.slice().sort()), 'crossed sides keep the same boundary keys');
  /* 交错 sides 归一成左段们+右段们：显示序随之归一（order = 归一序列的项目序）——预期行为 */
  assert.deepEqual(Array.from(rtCross.order), host(seqCross.filter(r => r.t === 'item').map(r => r.key)), 'order equals the normalized visual sequence');
  /* round-trip：gear 锚中段 + 重排后的 barOrder */
  const order2 = api.zuBarOrderNormalize(['today', 'speed', 'win', 'turn', 'tools', 'sub', 'proj', 'sysmon']);
  const mix = { marks: ['speed', 'turn'], sides: ['left', 'right', 'right'], gearAfter: 'turn' };
  const seqM = api.zuPillSplitSequence(order2, mix);
  const rtM = api.zuPillSplitFromSequence(seqM);
  assert.deepEqual(Array.from(rtM.order), Array.from(order2));
  assert.deepEqual(host(rtM.split), host(api.zuPillSplitNormalize(mix)), 'mixed sides + custom order round-trip is identity');
  /* v821 追加：⚙ 独立段的可见分界=贴着 gear 行的剪刀行（试用反馈「条面分界成功但列表没剪刀」） */
  const segHead = { marks: ['gear', 'speed'], sides: ['left', 'left', 'right'], gearAfter: '' };
  const seqH = api.zuPillSplitSequence(keys, segHead);
  assert.equal(seqH[0].t, 'gear');
  assert.deepEqual(host(seqH[1]), { t: 'cut', after: 'gear' }, 'gear segment trailing boundary is VISIBLE as a scissors row');
  const rtH = api.zuPillSplitFromSequence(seqH);
  assert.deepEqual(host(rtH.split.marks.slice().sort()), host(segHead.marks.slice().sort()), 'head gear segment keeps its marks');
  assert.deepEqual(host(rtH.split.sides), host(segHead.sides), 'head gear segment keeps its sides');
  assert.equal(rtH.split.gearAfter, '', 'head gear segment keeps gearAfter');
  /* ✕ 删后界=并回：gear 失去贴界 cut → 锚定 ""（与速度同胶囊、首格前） */
  const rtMerged = api.zuPillSplitFromSequence(seqH.filter((r, idx) => idx !== 1));
  assert.deepEqual(host(rtMerged.split), host(api.zuPillSplitNormalize({ marks: ['speed'], sides: ['left', 'right'], gearAfter: '' })), 'deleting the gear boundary merges the gear into the first capsule');
  /* 中置独立段：speed 段（左）| gear 段（左）| 其余（右）——前界 cut 不得吞掉速度切点 */
  const segMid = { marks: ['gear', 'speed'], sides: ['left', 'left', 'right'], gearAfter: 'speed' };
  const rtMid = api.zuPillSplitFromSequence(api.zuPillSplitSequence(keys, segMid));
  assert.deepEqual(host(rtMid.split.marks.slice().sort()), host(segMid.marks.slice().sort()), 'mid gear segment keeps both item anchor and gear mark');
  assert.deepEqual(host(rtMid.split.sides), host(segMid.sides), 'mid gear segment keeps its sides (no group flip)');
  assert.equal(rtMid.split.gearAfter, 'speed', 'mid gear segment keeps its chunk anchor');
  /* 尾置独立段：不记项目锚、不衍生空尾段 */
  const segTail = { marks: ['gear'], sides: ['right', 'right'], gearAfter: 'end' };
  const rtTail = api.zuPillSplitFromSequence(api.zuPillSplitSequence(keys, segTail));
  assert.deepEqual(host(rtTail.split), host(api.zuPillSplitNormalize(segTail)), 'tail gear segment round-trip is identity (no phantom empty segment)');
  /* 齿轮是胶囊成员：两侧都被界住（剪刀行/所在侧端点）才是独立胶囊，否则属于相邻胶囊 */
  const J = v => JSON.stringify(v);
  const id = r => r.t === 'item' ? r.key : r.t === 'cut' ? 'cut:' + (r.after || '') : r.t;
  const member = (list, want) => {
    const rt = api.zuPillSplitFromSequence(toRows(list));
    assert.equal(J(rt.split), J(api.zuPillSplitNormalize(want)), list + '  =>  ' + J(rt.split));
  };
  const toRows = list => list.split('|').map(s => s === 'cut' ? { t: 'cut' } : (s === 'native' || s === 'gear') ? { t: s } : { t: 'item', key: s });
  /* （原生行两侧都有项目时，最后一个左侧项目总是被记为切点——那是左右分界的落盘形式） */
  member('native|speed|gear|turn', { marks: [], sides: ['right'], gearAfter: 'speed' }, 'after an item, no cut: inside that capsule, after it');
  member('native|gear|speed|turn', { marks: [], sides: ['right'], gearAfter: 'start' }, 'right after the native row: head of the first right capsule');
  member('gear|speed|native|turn', { marks: ['speed'], sides: ['left', 'right'], gearAfter: '' }, 'list head: head of the first capsule');
  member('gear|cut|speed|native|turn', { marks: ['gear', 'speed'], sides: ['left', 'left', 'right'], gearAfter: '' }, 'bounded by the list head and a scissors: own capsule');
  member('native|gear', { marks: ['gear'], sides: ['right', 'right'], gearAfter: 'end' }, 'bounded by the native row and the list end: own capsule');
  member('speed|gear|native|turn', { marks: ['speed'], sides: ['left', 'right'], gearAfter: 'speed' }, 'after the last left item, native row below: tail of the left capsule');
  member('speed|cut|gear|native|turn', { marks: ['speed', 'gear'], sides: ['left', 'left', 'right'], gearAfter: 'speed' }, 'cut above, native row below (left-group tail): own capsule on the left');
  /* 「^键」锚位=排在某个胶囊的首位：在胶囊里某个项目后切一刀、⚙ 原本紧跟该项目时的直观结果
   * [项目…] [⚙ 其余…]——只多一把剪刀。缺这个锚位时只能把 ⚙ 单独拆出去，一次拖放冒出两把剪刀。 */
  member('native|speed|turn|cut|gear|win', { marks: ['turn'], sides: ['right', 'right'], gearAfter: '^win' }, 'cut above, item below: head of the following capsule');
  const headK = { marks: ['turn'], sides: ['right', 'right'], gearAfter: '^win' };
  const seqHK = api.zuPillSplitSequence(keys, headK);
  assert.deepEqual(host(seqHK.slice(0, 6).map(id)), ['native', 'speed', 'turn', 'cut:turn', 'gear', 'win'], 'the "^key" anchor renders the gear right before that item');
  assert.equal(J(api.zuPillSplitFromSequence(seqHK).split), J(api.zuPillSplitNormalize(headK)), '"^key" anchor round-trip is identity');
  /* gearAfter 合法域：非法值归 "end" */
  assert.equal(api.zuPillSplitNormalize({ gearAfter: 'bogus' }).gearAfter, 'end');
  assert.equal(api.zuPillSplitNormalize({ gearAfter: '^bogus' }).gearAfter, 'end', '"^" with an unknown key falls back');
  assert.equal(api.zuPillSplitNormalize({ gearAfter: '^' }).gearAfter, 'end', 'a bare "^" falls back');
  assert.equal(api.zuPillSplitNormalize({ gearAfter: 'speed' }).gearAfter, 'speed');
  assert.equal(api.zuPillSplitNormalize({ gearAfter: '' }).gearAfter, '');
  assert.equal(api.zuPillSplitNormalize(null).gearAfter, 'end', 'default gearAfter = end (status quo)');
});

/* 列表位置=条面位置（排列穷举契约）：用户在排序卡里能摆出的每一个列表，反解成状态后再渲染，
 * 必须是同一个列表的规范形态——否则列表显示一处、条面落在另一处（真机实报「设置按钮的位置错误，
 * 两面不同步」）。六条判据：①状态是定点；②gear/native 各恰好一行；③齿轮相对原生行的左右不变；
 * ④规范列表里剪刀行不与原生行相邻；⑤规范列表里每把剪刀的 ✕ 都有生效；⑥在任意一行上拖放一次
 * 「胶囊分界」，剪刀至多多一把。
 * 空间：3 个项目的全部顺序 × native/gear/0~1 把剪刀在项目间隙的全部摆法。 */
test('pillSplit sequence: every arrangeable list is a fixed point (list position = bar position)', () => {
  const api = pureApi();
  const J = v => JSON.stringify(v);
  const id = r => r.t === 'item' ? r.key : r.t === 'cut' ? 'cut:' + (r.after || '') : r.t;
  const items = Array.from(api.ZU_BAR_KEYS).slice(0, 3).map(String);
  const perms = arr => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms(arr.slice(0, i).concat(arr.slice(i + 1))).map(p => [x].concat(p)));
  const sideOf = ids => { const g = ids.indexOf('gear'), n = ids.indexOf('native'); return g < 0 || n < 0 ? 'NONE' : (g < n ? 'L' : 'R'); };
  let total = 0; const bad = []; const canon = new Set();
  /* ✕ 与「剪刀不与原生行相邻」两条性质在规范列表（渲染输出）上验；✕ 用 09 分片的原函数 */
  const da = SET_SRC.indexOf('    function zuLayoutDeleteCut(seq, at) {'), db = SET_SRC.indexOf('    function applyLayoutSequence(seq, focusIdx) {', da);
  assert.ok(da >= 0 && db > da, 'zuLayoutDeleteCut is located in the 09 slice');
  const dctx = { zuPillSplitFromSequence: api.zuPillSplitFromSequence };
  vm.runInNewContext(SET_SRC.slice(da, db) + '\nglobalThis.delCut = zuLayoutDeleteCut;', dctx);
  let cutsChecked = 0, dropsChecked = 0;
  const toRows = key => key.split('|').map(s => s.indexOf('cut:') === 0 ? { t: 'cut', after: s.slice(4) } : (s === 'native' || s === 'gear') ? { t: s } : { t: 'item', key: s });
  for (const p of perms(items)) {
    for (const tokens of perms(['native', 'gear']).concat(perms(['native', 'gear', 'cut']))) {
      const gaps = Array.from({ length: p.length + 1 }, () => []);
      (function place(ti) {
        if (ti < tokens.length) { for (let g = 0; g < gaps.length; g++) { gaps[g].push(tokens[ti]); place(ti + 1); gaps[g].pop(); } return; }
        const rows = [];
        for (let i = 0; i < p.length; i++) { gaps[i].forEach(t => rows.push({ t: t })); rows.push({ t: 'item', key: p[i] }); }
        gaps[p.length].forEach(t => rows.push({ t: t }));
        total++;
        const S = api.zuPillSplitFromSequence(rows);
        const L1 = api.zuPillSplitSequence(S.order, S.split).map(id);
        const S1 = api.zuPillSplitFromSequence(L1.map((x, i) => x.indexOf('cut:') === 0 ? { t: 'cut' } : (x === 'native' || x === 'gear') ? { t: x } : { t: 'item', key: x }));
        const L2 = api.zuPillSplitSequence(S1.order, S1.split).map(id);
        const fixed = J(S1.split) === J(S.split) && J(Array.from(S1.order)) === J(Array.from(S.order)) && L1.join('|') === L2.join('|');
        const oneEach = L1.filter(x => x === 'gear').length === 1 && L1.filter(x => x === 'native').length === 1;
        const sameSide = sideOf(rows.map(id)) === sideOf(L1);
        if (!fixed || !oneEach || !sameSide) bad.push(rows.map(id).join('|') + ' => ' + L1.join('|') + (fixed ? '' : ' [not fixed]') + (oneEach ? '' : ' [dup rows]') + (sameSide ? '' : ' [side flip]'));
        if (fixed && oneEach && sameSide) {
          /* 规范列表（渲染输出）上的三条性质（真机实报「一次拖放冒出两把剪刀、都删除不掉」）：
           * ④ 剪刀行不与原生行相邻（原生行本身是分界；多出来的那把紧贴原生行）；
           * ⑤ 每一把剪刀的 ✕ 都有生效——删后状态必变；
           * ⑥ 在任意一行上拖放一次「胶囊分界」，剪刀至多多一把（缺「胶囊首位」锚位时，
           *    在齿轮前的项目后切一刀只能把 ⚙ 单独拆出去，一把变两把）。 */
          const key = L1.join('|');
          if (!canon.has(key)) {
            canon.add(key);
            const n = L1.indexOf('native');
            if ((L1[n - 1] || '').indexOf('cut:') === 0 || (L1[n + 1] || '').indexOf('cut:') === 0) bad.push('[scissors next to the native row] ' + key);
            const crows = toRows(key), cur = api.zuPillSplitFromSequence(crows);
            const cutsOf = L => L.filter(x => x.indexOf('cut:') === 0).length;
            crows.forEach((row, at) => {
              const dropped = crows.slice();
              dropped.splice(at + 1, 0, { t: 'cut' });
              dropsChecked++;
              const sd = api.zuPillSplitFromSequence(dropped);
              if (cutsOf(api.zuPillSplitSequence(sd.order, sd.split).map(id)) - cutsOf(L1) > 1) bad.push('[one drop makes two scissors] ' + key + ' after row ' + at);
              if (row.t !== 'cut') return;
              cutsChecked++;
              const out = dctx.delCut(crows, at), after = out && api.zuPillSplitFromSequence(out);
              if (!after || (J(after.split) === J(cur.split) && after.order.join(',') === cur.order.join(','))) bad.push('[✕ has no effect] ' + key + ' row ' + at);
            });
          }
        }
      })(0);
    }
  }
  assert.ok(total > 2000, 'the arrangement space is actually covered; got ' + total);
  assert.ok(canon.size > 400 && cutsChecked > 250 && dropsChecked > 1500, 'canonical lists, their scissors and drop targets are actually covered; lists ' + canon.size + ', scissors ' + cutsChecked + ', drops ' + dropsChecked);
  assert.deepEqual(bad.slice(0, 8), [], 'arrangements where the list and the bar disagree, a scissors sits next to the native row, a ✕ does nothing, or one drop makes two scissors (' + bad.length + ' of ' + total + ')');
  assert.equal(bad.length, 0, 'no arrangement desyncs the list from the bar; every scissors is deletable; one drop adds at most one scissors');
});

/* ---------- 05 分片 Apply/Teardown/Tick 行为（迷你 DOM 桩） ---------- */
function makeEl(tag, cls) {
  const el = {
    tagName: tag, className: cls || '', children: [], parentElement: null, attrs: {}, dataset: {}, __root: false,
    style: { removeProperty(k) { delete this[k]; delete this[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]; } },   /* 与 CSSStyleDeclaration 同义：removeProperty('min-width') 摘得掉 style.minWidth 写的值 */
    appendChild(c) {
      if (c.parentElement) { const s = c.parentElement.children, i = s.indexOf(c); if (i >= 0) s.splice(i, 1); }
      c.parentElement = this; this.children.push(c); return c;
    },
    insertBefore(c, ref) {
      if (c.parentElement) { const s = c.parentElement.children, i = s.indexOf(c); if (i >= 0) s.splice(i, 1); }
      const i = ref ? this.children.indexOf(ref) : -1;
      c.parentElement = this;
      if (i >= 0) this.children.splice(i, 0, c); else this.children.push(c);
      return c;
    },
    remove() { if (this.parentElement) { const s = this.parentElement.children, i = s.indexOf(this); if (i >= 0) s.splice(i, 1); this.parentElement = null; } },
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (selMatch(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  el.classList = {
    contains(c) { return (' ' + el.className + ' ').indexOf(' ' + c + ' ') >= 0; },
    add(c) { if (!el.classList.contains(c)) el.className = (el.className ? el.className + ' ' : '') + c; },
    remove(...cs) { el.className = el.className.split(/\s+/).filter(x => x && cs.indexOf(x) < 0).join(' '); },
  };
  Object.defineProperty(el, 'isConnected', {
    get() { let p = el; while (p) { if (p.__root) return true; p = p.parentElement; } return false; },
  });
  return el;
}
function selMatch(el, sel) {
  if (sel.indexOf('[data-') === 0) {
    const attr = sel.slice(1, sel.indexOf(']'));
    return attr in el.attrs || (attr === 'data-zu-key' && !!el.dataset.zuKey);
  }
  return el.classList.contains(sel.slice(1));
}
function splitApi(extra) {
  const doc = { createElement: tag => makeEl(tag) };
  const context = Object.assign({ document: doc }, extra || {});   /* v822 用例往里放 getComputedStyle 与可控的 Date.now */
  vm.runInNewContext(helpers + '\n' + PILL_SRC + '\nglobalThis.api = {ZU_BAR_KEYS, zuPillSplitApply, zuPillSplitTeardown, zuPillSplitTick, zuPillSplitIsApplied, zuPillSplitSig, zuPillSplitOrders, zuPillSplitVerify, zuPillSplitCellWidth, zuPillSplitCellUnpin, ZU_PILLSPLIT_CELL_DECAY_PX, ZU_PILLSPLIT_CELL_DECAY_MS};', context);
  return context.api;
}
function buildBar(keys) {
  const bar = makeEl('div', 'zusage-root zu-pill');
  bar.__root = true;
  const main = makeEl('span', 'zu-main');
  bar.appendChild(main);
  let prev = null;
  keys.forEach(key => {
    if (prev) {
      const sep = makeEl('span', 'sep');
      main.appendChild(sep);
    }
    const cell = makeEl('span', 'it' + (key === 'speed' ? ' zu-speed' : ''));
    cell.dataset.zuKey = key;
    main.appendChild(cell);
    prev = cell;
  });
  const gear = makeEl('button', 'btn zu-gear');
  bar.appendChild(gear);
  return { bar, main, gear, cells: main.children.filter(c => c.classList.contains('it')), seps: main.children.filter(c => c.classList.contains('sep')) };
}

test('pillSplit apply: wrappers at first-cell position, document order unchanged, orders by side, gear stays on the bar', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  const chunks = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
  const before = [...main.children];
  const ok = api.zuPillSplitApply(bar, main, chunks, 'sig1');
  assert.equal(ok, true);
  assert.equal(main.children.length, 3, 'two wrappers + the boundary separator left in main');
  const w0 = main.children[0], w1 = main.children[2];
  assert.equal(w0.className, 'zu-pillpos-grp', 'wrapper class');
  assert.equal(w1.className, 'zu-pillpos-grp');
  assert.equal(w0.style.order, '-1', 'single left segment takes order -1');
  assert.equal(w1.style.order, '1', 'right segments take 1,2,...');
  assert.equal(w0.children.length, 1);
  assert.equal(w0.children[0].dataset.zuKey, 'speed');
  assert.deepEqual(w1.children.filter(c => c.dataset.zuKey).map(c => c.dataset.zuKey), keys.slice(1), 'rest of the items in one capsule');
  assert.equal(main.children[1].attrs['data-zu-grp-cut'], '1', 'boundary separator is cut (hidden), left in main');
  const docKeys = main.querySelectorAll('.it').map(c => c.dataset.zuKey);
  assert.deepEqual(docKeys, keys, 'document order == source order after distribution (tips index alignment preserved)');
  /* v820：齿轮监听委托化后可安全进末壳（与段内项目同胶囊、「固定」语义）；数据泵重建由 08 摘下保活 */
  assert.equal(gear.parentElement, w1, 'gear rides inside the last capsule wrapper');
  assert.equal(w1.children[w1.children.length - 1], gear, 'gear is the last member of its capsule');
  assert.equal(main.style.display, 'contents');
  assert.equal(bar.style.display, 'contents');
  assert.ok(bar.classList.contains('zu-pillpos-split'));
  assert.equal(api.zuPillSplitIsApplied(bar), true);
  /* 段内 sep 跟格子进壳：speed 与 turn 不同段，第二段的格子间 sep 都在 w1 里 */
  assert.equal(w1.querySelectorAll('.sep').length, keys.length - 2, 'inner separators moved with the cells');
});

test('pillSplit apply: a gear found inside main (legacy scene) is rescued back to the bar', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  /* 旧现场：齿轮被塞进了 main（分发循环遇非格子节点必须归位而不是吞进壳） */
  main.appendChild(gear);
  const chunks = [{ side: 'right', keys: keys.slice() }];
  assert.equal(api.zuPillSplitApply(bar, main, chunks, 'sig-r'), true);
  const lastWrap = main.querySelectorAll('.zu-pillpos-grp');
  assert.equal(gear.parentElement, lastWrap[lastWrap.length - 1], 'gear rescued into the last capsule');
  assert.ok(!main.querySelector(':scope > .zu-gear'), 'main does not hold the gear directly');
});

/* 齿轮落位是数据驱动的（真机实报「位置错误」的另一半）：锚键格子不在场（隐藏项/空间不足折叠的项）、
 * "start" 没有对应项目——旧实现按 data-zu-key 找格子，找不到就把齿轮甩到末壳尾。 */
test('pillSplit apply: gear placement follows chunk key order, not the presence of anchor cells', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const keyed = w => w.children.filter(c => c.dataset.zuKey).map(c => c.dataset.zuKey);
  const gearNeighbors = gear => {
    const s = gear.parentElement.children, i = s.indexOf(gear);
    const prevKey = s.slice(0, i).filter(c => c.dataset.zuKey).pop();
    const nextKey = s.slice(i + 1).filter(c => c.dataset.zuKey)[0];
    return [prevKey ? prevKey.dataset.zuKey : null, nextKey ? nextKey.dataset.zuKey : null];
  };
  /* ① 锚键是隐藏项（没有格子）：落在同段内、键序上不晚于锚键的最后一格在场格子之后 */
  {
    const { bar, main, gear } = buildBar(keys);
    main.children.filter(c => c.dataset.zuKey === 'win' || c.dataset.zuKey === 'tools').forEach(c => c.remove());
    api.zuPillSplitApply(bar, main, [{ side: 'right', keys: keys.slice() }], 'sig-hidden', 'win');
    assert.deepEqual(gearNeighbors(gear), ['turn', 'today'], 'anchor=win (hidden): the gear sits where win would be, between turn and today');
    assert.notEqual(gearNeighbors(gear)[1], null, 'the gear is NOT thrown to the capsule tail');
  }
  /* ② 锚段整段不在场（全隐藏）：落到其后第一个在场壳的首格前，不外溢到末壳尾 */
  {
    const { bar, main, gear } = buildBar(keys);
    main.children.filter(c => c.dataset.zuKey === 'speed').forEach(c => c.remove());
    api.zuPillSplitApply(bar, main, [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }], 'sig-allhidden', 'speed');
    assert.deepEqual(gearNeighbors(gear), [null, 'turn'], 'whole anchor capsule folded: the gear leads the next capsule that is present');
  }
  /* ③ "start"（右组最前）：首个右段壳首格前——锚键格子找不到的旧实现会把它甩到末壳尾 */
  {
    const { bar, main, gear } = buildBar(keys);
    api.zuPillSplitApply(bar, main, [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }], 'sig-start', 'start');
    assert.deepEqual(gearNeighbors(gear), [null, 'turn'], 'gearAfter=start: the gear leads the first right capsule');
    assert.equal(gear.parentElement.style.order, '1', '…inside the right capsule, not the left one');
  }
  /* ④ ""（首段首格前）与 "end"（末段壳尾） */
  {
    const { bar, main, gear } = buildBar(keys);
    const chunks = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
    api.zuPillSplitApply(bar, main, chunks, 'sig-head', '');
    assert.deepEqual(gearNeighbors(gear), [null, 'speed'], 'gearAfter="": the gear leads the first capsule');
    api.zuPillSplitApply(bar, main, chunks, 'sig-end', 'end');
    assert.deepEqual(gearNeighbors(gear), [keys[keys.length - 1], null], 'gearAfter=end: the gear trails the last capsule');
  }
  /* ⑤ gear 段模式：专属壳只装齿轮，锚键不参与 */
  {
    const { bar, main, gear } = buildBar(keys);
    api.zuPillSplitApply(bar, main, [{ side: 'left', keys: ['speed'] }, { side: 'left', keys: [], gear: true }, { side: 'right', keys: keys.slice(1) }], 'sig-seg', 'speed');
    assert.deepEqual(gear.parentElement.children.filter(c => c.dataset.zuKey), [], 'gear segment shell holds only the gear');
    const orderBy = pred => { const w = main.querySelectorAll('.zu-pillpos-grp').find(pred); return w ? w.style.order : null; };
    assert.equal(orderBy(w => w.children.some(c => c.dataset.zuKey === 'speed')), '-2', 'speed capsule is leftmost');
    assert.equal(orderBy(w => w === gear.parentElement), '-1', 'the gear capsule sits between speed and the rest');
    assert.equal(orderBy(w => w.children.some(c => c.dataset.zuKey === 'turn')), '1', 'the rest sits right of the native capsules');
  }
  /* ⑥ "^键"（胶囊首位）：落在锚键所在壳内、键序不早于锚键的第一格在场格子之前；锚键是隐藏项时按段内键序推位 */
  {
    const { bar, main, gear } = buildBar(keys);
    main.children.filter(c => c.dataset.zuKey === 'win').forEach(c => c.remove());
    api.zuPillSplitApply(bar, main, [{ side: 'right', keys: keys.slice() }], 'sig-headkey', '^win');
    assert.deepEqual(gearNeighbors(gear), ['turn', 'today'], 'anchor=^win (hidden): the gear sits where win would start, before today');
  }
  {
    const { bar, main, gear } = buildBar(keys);
    api.zuPillSplitApply(bar, main, [{ side: 'right', keys: keys.slice(0, 2) }, { side: 'right', keys: keys.slice(2) }], 'sig-headkey2', '^' + keys[2]);
    assert.deepEqual(gearNeighbors(gear), [null, keys[2]], "anchor=^key: the gear leads the capsule starting with that key");
    assert.equal(gear.parentElement.style.order, '2', '^key: inside the second right capsule, not thrown elsewhere');
  }
  /* 08 数据泵重建插回走同一个实现——两边永远一致（旧实现各写一套，重建后齿轮换位） */
  assert.ok(BRIDGE_SRC.includes('zuPillSplitGearPlace('), '08 re-inserts the gear through the shared placement function');
  assert.ok(!BRIDGE_SRC.includes('var gearCellK = main.querySelector'), '08 no longer looks the anchor up by its cell');
  assert.ok(!PILL_SRC.includes('var gearCell = main.querySelector'), '05 no longer looks the anchor up by its cell');
});

/* 「首段首格前」("") 与「末段壳尾」("end") 是两个不同位置：签名必须区分，否则拖动后不重挂。 */
test('pillSplit tick: "" (head) and "end" (tail) are different layouts; the gear re-seats when the anchor flips', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  const chunks = [{ side: 'left', keys: ['speed'] }];
  assert.notEqual(api.zuPillSplitSig(chunks, main, ''), api.zuPillSplitSig(chunks, main, 'end'), 'the signature tells "" from "end"');
  const split = gearAfter => ({ v: 1, marks: [], sides: ['left'], gearAfter });
  assert.equal(api.zuPillSplitTick(bar, main, keys.slice(), split('end')), true);
  assert.equal(gear.parentElement.children[gear.parentElement.children.length - 1], gear, 'end: the gear trails the capsule');
  assert.equal(api.zuPillSplitTick(bar, main, keys.slice(), split('')), true);
  /* 重挂会倒回旧壳、重新分发（壳是新对象）——断言落在齿轮的新壳上 */
  assert.equal(main.querySelectorAll('.zu-pillpos-grp').length, 1, 'still a single capsule');
  assert.equal(gear.parentElement.className, 'zu-pillpos-grp', 'the gear is inside the capsule');
  assert.equal(gear.parentElement.children[0], gear, '"": the gear now leads the capsule (re-seated on the same tick, not 1.5s later)');
  assert.equal(api.zuPillSplitTick(bar, main, keys.slice(), split('')), true, 'steady frame after the flip');
  assert.equal(gear.parentElement.children[0], gear, 'steady frame keeps the gear where it is');
});

test('pillSplit tick: idempotent on same signature, re-applies after a fake data-pump rebuild', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main } = buildBar(keys);
  const order = keys.slice();
  const split = { v: 1, marks: ['speed'], sides: ['left', 'right'] };
  assert.equal(api.zuPillSplitTick(bar, main, order, split), true, 'activates on first tick');
  const w0 = main.children[0];
  assert.equal(api.zuPillSplitTick(bar, main, order, split), true, 'steady frame');
  assert.equal(main.children[0], w0, 'steady tick does not rebuild wrappers');
  /* 数据泵整条重建：main 的子节点被 innerHTML 整体换掉（壳消失、格子全新） */
  const fresh = buildBar(keys);
  fresh.main.parentElement = bar;
  bar.children[bar.children.indexOf(main)] = fresh.main;
  fresh.main.__root = true;
  assert.equal(api.zuPillSplitTick(bar, fresh.main, order, split), true);
  assert.equal(fresh.main.children[0].className, 'zu-pillpos-grp', 'wrappers rebuilt after innerHTML wiped them');
  assert.equal(api.zuPillSplitTick(bar, fresh.main, order, { v: 1, marks: [], sides: ['right'] }), false, 'pref back to single-right deactivates');
  assert.equal(fresh.main.children.length, keys.length * 2 - 1, 'teardown restores cells and separators into main');
  assert.equal(fresh.main.querySelectorAll('[data-zu-grp-cut]').length, 0, 'cut markers removed on teardown');
  assert.equal(fresh.main.children.filter(c => c.dataset.zuKey).map(c => c.dataset.zuKey).join(','), keys.join(','), 'original order restored');
});

test('pillSplit teardown: unwrap in place keeps exact original child sequence, gear returns to the bar', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  const before = [...main.children];
  const chunks = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
  api.zuPillSplitApply(bar, main, chunks, 'sig');
  api.zuPillSplitTeardown(bar, main);
  assert.deepEqual(main.children, before, 'unwrap-in-place restores the exact original child list');
  assert.equal(gear.parentElement, bar, 'gear back as a bar child');
  assert.ok(!('display' in main.style), 'main display inline style removed');
  assert.ok(!('display' in bar.style), 'bar display inline style removed');
  assert.ok(!bar.classList.contains('zu-pillpos-split'));
  assert.equal(api.zuPillSplitIsApplied(bar), false);
  api.zuPillSplitTeardown(bar, main);   // 幂等
  assert.deepEqual(main.children, before, 'teardown is idempotent');
});

test('pillSplit re-apply on an already-split main must unwrap old shells instead of nesting them', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main } = buildBar(keys);
  const two = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
  api.zuPillSplitApply(bar, main, two, 'sig-a');
  /* 段结构变化（排序卡/拆分卡改动后）：同一 main 上再次 Apply（壳还在，格子还在壳里） */
  const three = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: ['turn'] }, { side: 'right', keys: keys.slice(2) }];
  api.zuPillSplitApply(bar, main, three, 'sig-b');
  const top = main.children;
  assert.equal(top.length, 5, 'three shells + two boundary separators');
  assert.ok(top.every(el => el.classList.contains('zu-pillpos-grp') || el.classList.contains('sep')), 'main children are only shells and cut separators');
  const nested = main.querySelectorAll('.zu-pillpos-grp .zu-pillpos-grp');
  assert.equal(nested.length, 0, 'no shell inside a shell (the swallow bug built wrap-in-wrap)');
  const docKeys = main.querySelectorAll('.it').map(c => c.dataset.zuKey);
  assert.deepEqual(docKeys, keys, 'cells all re-homed exactly once, document order intact');
  assert.deepEqual(main.querySelectorAll('.zu-pillpos-grp').map(w => w.style.order), ['-1', '1', '2'], 'fresh orders per segment');
});

test('pillSplit orders: multiple left segments go leftmost-first, right segments after the natives in segment order', () => {
  const api = splitApi();
  const orders = Array.from(api.zuPillSplitOrders([
    { side: 'left', keys: [] }, { side: 'left', keys: [] }, { side: 'right', keys: [] }, { side: 'right', keys: [] },
  ]));
  assert.deepEqual(orders, [-2, -1, 1, 2], 'natives keep order 0 between the left and right groups');
});


test('pillSplit verify: a steady frame checks the actual inline values — wiped orders / transparency and a displaced gear are repaired without a rebuild', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  const slot = makeEl('div', 'zu-pillpos-slot');
  slot.__root = true;
  slot.appendChild(bar);
  const order = keys.slice();
  const split = { v: 1, marks: ['speed'], sides: ['left', 'right'] };
  assert.equal(api.zuPillSplitTick(bar, main, order, split), true);
  const wraps = () => main.querySelectorAll('.zu-pillpos-grp');
  const [w0, w1] = wraps();
  assert.deepEqual(wraps().map(w => w.style.order), ['-1', '1']);
  assert.equal(slot.style.display, 'contents');
  /* 别处把壳的 order、三层的 display:contents 抹掉，把齿轮挪回条上：记账一个没变，稳态帧必须按实际值补回 */
  w0.style.order = '';
  w1.style.removeProperty('order');
  main.style.display = '';
  slot.style.display = '';
  bar.appendChild(gear);
  assert.equal(api.zuPillSplitTick(bar, main, order, split), true, 'still split');
  assert.equal(wraps()[0], w0, 'no rebuild: the same shell nodes are kept');
  assert.deepEqual(wraps().map(w => w.style.order), ['-1', '1'], 'orders rewritten from the recorded table');
  assert.equal(main.style.display, 'contents', 'main transparency restored');
  assert.equal(slot.style.display, 'contents', 'slot stays in the contents chain');
  assert.equal(gear.parentElement, w1, 'gear re-seated into its recorded capsule');
});

test('pillSplit unwrap/teardown: the "more" button is sent back to the bar like the gear and lands in template order', () => {
  const api = splitApi();
  const keys = Array.from(api.ZU_BAR_KEYS);
  const { bar, main, gear } = buildBar(keys);
  const more = makeEl('button', 'zu-more');
  bar.insertBefore(more, gear);   /* 模板序：main → more → gear */
  const chunks = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
  assert.equal(api.zuPillSplitApply(bar, main, chunks, 'sig'), true);
  const last = main.querySelectorAll('.zu-pillpos-grp')[1];
  last.appendChild(more);   /* 行级折叠时「···」住进末壳 */
  assert.equal(api.zuPillSplitApply(bar, main, chunks, 'sig-2'), true);   /* 再次 Apply：倒回旧壳 */
  assert.equal(more.parentElement, bar, 're-apply sends "more" to the bar instead of leaving it bare in the row');
  main.querySelectorAll('.zu-pillpos-grp')[1].appendChild(more);
  api.zuPillSplitTeardown(bar, main);
  assert.deepEqual(bar.children.map(c => c.className), ['zu-main', 'zu-more', 'btn zu-gear'], 'template order restored: main → more → gear');
});

test('native capsule hide: default hides nothing; normalize keeps the four known types; the sheet is rewritten only when the set changes', () => {
  const styleEls = [];
  const doc = {
    createElement: () => { const el = { className: '', textContent: '', isConnected: false }; styleEls.push(el); return el; },
    querySelectorAll: sel => (sel === 'style.zu-native-caps-hide' ? styleEls.filter(e => e.isConnected) : []),
    body: { appendChild(el) { el.isConnected = true; } },
  };
  const context = { document: doc, state: { nativeHide: [] } };
  vm.runInNewContext(PILL_SRC + '\nglobalThis.api = {zuNativeHideNormalize, zuNativeHideApply, ZU_NATIVE_CAP_TYPES};', context);
  const api = context.api;
  assert.deepEqual(host(api.ZU_NATIVE_CAP_TYPES), ['goal', 'todo', 'git', 'activity'], 'the four host capsule types');
  assert.deepEqual(host(api.zuNativeHideNormalize(null)), []);
  assert.deepEqual(host(api.zuNativeHideNormalize(['git', 'bogus', 'git', 'goal'])), ['goal', 'git'], 'unknown types dropped, duplicates collapsed, fixed order');
  assert.deepEqual(host(api.zuNativeHideNormalize('goal')), [], 'non-array storage falls back to hiding nothing');
  api.zuNativeHideApply();
  assert.equal(styleEls.length, 1, 'style element created once');
  assert.equal(styleEls[0].className, 'zu-native-caps-hide');
  assert.equal(styleEls[0].textContent, '', 'nothing hidden by default: empty sheet');
  context.state.nativeHide = ['todo', 'git'];
  api.zuNativeHideApply();
  assert.equal(styleEls[0].textContent, '[data-status-capsule="todo"]{display:none!important}[data-status-capsule="git"]{display:none!important}');
  styleEls[0].textContent = 'tampered';
  api.zuNativeHideApply();
  assert.equal(styleEls[0].textContent, 'tampered', 'same set: the sheet is not rewritten');
  context.state.nativeHide = [];
  api.zuNativeHideApply();
  assert.equal(styleEls[0].textContent, '', 'back to hiding nothing');
  /* 热重载后文档里残留的旧样式节点：复用第一个、摘掉多余的 */
  const stray = { className: 'zu-native-caps-hide', isConnected: true, removed: false };
  styleEls.push(stray);
  styleEls[0].isConnected = false;
  stray.remove = () => { stray.removed = true; };
  context.state.nativeHide = ['goal'];
  api.zuNativeHideApply();
  assert.equal(stray.removed, false, 'the first live sheet is reused');
  assert.equal(stray.textContent, '[data-status-capsule="goal"]{display:none!important}');
});

/* ---------- 源码契约锁（挂接点防漂移） ---------- */
test('source contract: shard hooks are in place', () => {
  /* 00：偏好登记与读写 */
  assert.ok(BOOT_SRC.includes('pillSplit: "zusage3.pillSplit"'), 'LS key registered');
  assert.ok(BOOT_SRC.includes('function persistPillSplit()'), 'targeted persist helper');
  assert.ok(/function setPillSplit\(next\) \{/.test(BOOT_SRC), 'setter present');
  assert.ok(BOOT_SRC.includes('k !== LS.pillSplit &&'), 'cross-window display-pref whitelist carries pillSplit');
  assert.ok(/try \{ state\.pillSplit = zuPillSplitNormalize\(JSON\.parse\(ls\(LS\.pillSplit, "null"\)\)\); \} catch/.test(BOOT_SRC), 'boot-time normalized read');
  /* 05：拆分态跳测量拍 + detach 先拆壳 + 三层透明化含槽 */
  assert.ok(/if \(zuPillSplitIsApplied\(bar\)\) \{[\s\S]*?测量拍整段跳过/.test(PILL_SRC), 'tick skips the measure pass while split');
  assert.ok(/zuPillPosDetach\(bar\) \{[\s\S]*?zuPillSplitTeardown\(bar, bar\.querySelector\("\.zu-main"\)\)/.test(PILL_SRC), 'detach unwraps the split first');
  assert.ok(/mem\.slot\.style\.display = "contents"/.test(PILL_SRC), 'slot joins the display:contents chain (wraps must become row flex items)');
  assert.ok(/mem\.slot\.style\.removeProperty\("display"\)/.test(PILL_SRC), 'teardown restores the slot box');
  /* v820：齿轮监听委托化（bar 持久节点）→ 可安全进末壳；数据泵重建由 08 摘下保活、重挂后插回末壳；拆分态无独立胶囊面 */
  assert.ok(PILL_SRC.includes('solid[solid.length - 1].appendChild(gear)'), 'gear rides inside the last capsule wrapper');
  assert.ok(PILL_SRC.includes('gear.style.removeProperty("order")'), 'no inline order inside the wrapper');
  assert.ok(/contains\("zu-gear"\) \|\| n0\.classList\.contains\("zu-more"\)\)\) \{ bar\.appendChild\(n0\); continue; \}/.test(PILL_SRC), 'unwrap rescues the gear (and the folded-items button) straight to the bar');
  assert.ok(!DOM_SRC.includes('.zusage-root.zu-pillpos-split .zu-gear{'), 'no standalone gear capsule face (v820: gear lives inside its wrapper)');
  /* v820：⚙ 齿轮监听委托化——09 挂 bar 入口钩子（壳层模式）、12 注册委托（晚于 10 分片 tip bar-click 首现，不破 v249 切片窗口） */
  assert.ok(SET_SRC.includes('bar.__zuGearOpenSettings') && SET_SRC.includes('bar.__zuGearUpdEnter'), '09 hangs bar entry hooks for the gear closures');
  assert.ok(MOUNT_SRC.includes('bar.addEventListener("click", function (e) {') && MOUNT_SRC.includes('.zu-gear") && bar.__zuGearOpenSettings'), '12 registers the gear delegation on the bar');
  /* 委托登记只在条节点上做一次：整帧尾段每帧都会走到，逐帧 addEventListener 会让条上的监听器随帧数无界增长 */
  assert.ok(/if \(!bar\.__zuGearDelegated\) \{\s*\n\s*bar\.__zuGearDelegated = true;\s*\n\s*bar\.addEventListener\("click", function \(e\) \{/.test(MOUNT_SRC), 'gear delegation is registered once per bar');
  assert.ok(/trackOverflowPass\(trackNow\);\s*\n\s*\} else if \(cardMode\) \{[\s\S]{0,200}?\}\s*\n\s*positionSubPop\(\);\s*\n\s*everMounted = true;\s*\n/.test(MOUNT_SRC), 'mount tail stays adjacent: overflow pass → positionSubPop → everMounted, delegation comes after');
  /* 08：整条重建后同拍重挂 + 齿轮摘下保活插回 */
  assert.ok(/var splitNow = typeof zuPillSplitIsApplied === "function" && zuPillSplitIsApplied\(bar\);\s*\n\s*var gearKeep = splitNow \? bar\.querySelector\("\.zu-gear"\) : null;/.test(BRIDGE_SRC), 'split state is read once per rebuild; the gear is taken out only then');
  /* 上游 v757 的条面树同步按位置对齐子节点，拆分态的胶囊壳会被它整只摘掉：拆分态走整写，其余形态才同步 */
  assert.ok(/if \(!splitNow && typeof zuDomMorph === "function"\) \{[^\n]*\}\s*\n\s*if \(!barMorphed\) main\.innerHTML = h\.s;/.test(BRIDGE_SRC), 'split state bypasses the in-place tree sync and takes the full rewrite');
  assert.ok(/if \(!barMorphed\) main\.innerHTML = h\.s;[\s\S]{0,1600}?zuPillSplitAfterRender\(bar, main\)/.test(BRIDGE_SRC), 'render path re-mounts the wrappers same-frame after the rewrite');
  assert.ok(/gearKeep\.remove\(\)/.test(BRIDGE_SRC) && /appendChild\(gearKeep\)/.test(BRIDGE_SRC), 'data-pump rebuild keeps the gear node alive');
  /* 12：每帧对账 + display 对账感知 contents；v819 起独立胶囊卡退役，applyBarTheme 无 splitBlock 显隐 */
  assert.ok(MOUNT_SRC.includes('zuPillSplitTick(bar, main, state.barOrder, state.pillSplit)'), 'per-frame reconcile in the above branch');
  assert.ok(MOUNT_SRC.includes('var wantDisp = zuPillSplitIsApplied(bar) ? "contents" : "flex";'), 'display reconcile is contents-aware');
  assert.ok(!MOUNT_SRC.includes('zu-pillsplit-block'), 'standalone split block retired from applyBarTheme');
  /* 06：CSS 与统一布局编辑器（排序卡三类行，v819 交互重做） */
  assert.ok(DOM_SRC.includes('.zu-pillpos-grp{'), 'capsule shell CSS present');
  assert.ok(DOM_SRC.includes('var(--zu-pill-bg,var(--zu-ui-c-input,'), 'shell mirrors the pill face via the same design vars');
  assert.ok(DOM_SRC.includes('.zu-main>.sep[data-zu-grp-cut]{display:none}'), 'boundary separators hidden by attribute');
  assert.ok(DOM_SRC.includes('zuPillSplitSequence(order, state.pillSplit)'), 'order card renders from the layout sequence');
  assert.ok(DOM_SRC.includes('zu-layout-cutrow') && DOM_SRC.includes('zu-layout-cutdash') && DOM_SRC.includes('zu-layout-cutlabel'), 'scissors boundary row styles');
  assert.ok(DOM_SRC.includes('zu-layout-nativerow'), 'native capsules row styles');
  assert.ok(/data-zu-seq-id="cut:'/.test(DOM_SRC), 'cut rows carry a seq id');
  assert.ok(/data-zu-seq-id="' \+ key \+ '"/.test(DOM_SRC), 'item rows carry a seq id');
  assert.ok(DOM_SRC.includes('data-zu-seq-id="native"'), 'native row carries a seq id');
  /* v819：独立胶囊布局卡退役（负断言防回归） */
  assert.ok(!DOM_SRC.includes('function pillSplitSettingsHtml'), 'standalone split card builder removed');
  assert.ok(!DOM_SRC.includes('zu-pillsplit-card') && !DOM_SRC.includes('zu-pillsplit-block'), 'standalone split card CSS/markup removed');
  /* 09：序列委托（拖拽三类行、↑↓ 序列交换、cut ✕、重置含胶囊布局、跨窗序列回填） */
  assert.ok(SET_SRC.includes('function zuLayoutSeqIdOf(') && SET_SRC.includes('function zuLayoutSeqFromState('), 'sequence helpers present');
  assert.ok(SET_SRC.includes('function applyLayoutSequence(') && SET_SRC.includes('zuPillSplitFromSequence(seq)'), 'sequence apply path persists order+split');
  assert.ok(/\.zu-layout-row,\.zu-layout-cutrow,\.zu-layout-nativerow/.test(SET_SRC), 'drag protocol covers all three row types');
  assert.ok(SET_SRC.includes('[data-zu-cut-del]'), 'click delegation for boundary removal');
  assert.ok(/shift\.closest\(" data-zu-seq-id/.test(SET_SRC.replace(/\[data-zu-seq-id/g, '" data-zu-seq-id')) || SET_SRC.includes('shift.closest("[data-zu-seq-id]")'), 'shift buttons resolve rows by seq id');
  assert.ok(/setPillSplit\(null\)/.test(SET_SRC) && SET_SRC.includes('.zu-layout-reset'), 'order-card reset also restores the capsule layout');
  assert.ok(SET_SRC.includes('zuLayoutSeqFromState().map'), 'cross-window refill compares the whole sequence');
  assert.ok(!SET_SRC.includes('refreshPillSplitEditor') && !SET_SRC.includes('zu-splitside-'), 'standalone split card delegation removed');
  /* v819：卡头剪刀源（从零切第一刀）与 ⚙ 齿轮行 */
  assert.ok(DOM_SRC.includes('zu-layout-cutsrc') && DOM_SRC.includes('data-zu-seq-id="newcut"'), 'scissors source in the card head (drag to cut the first boundary)');
  assert.ok(/dragging === "newcut"/.test(SET_SRC), 'drop of the scissors source inserts a boundary after the target row');
  assert.ok(DOM_SRC.includes('zu-layout-gearrow') && DOM_SRC.includes('data-zu-seq-id="gear"'), 'gear row is a sequence member');
  assert.ok(/gearAfter/.test(PILL_SRC) && /gearAfter/.test(BOOT_SRC), 'gearAfter plumbed through normalize/apply');
  /* ↑↓ 可用性与挪动同源：渲染侧不再只按端点判禁用（端点内的「透明行」目标也要禁用） */
  assert.ok(SET_SRC.includes('function zuLayoutMoveSeq(seq, from, to) {'), 'a single move implementation serves both the arrow buttons and drag-and-drop');
  assert.ok(DOM_SRC.includes('shiftDead(si, -1)') && DOM_SRC.includes('shiftDead(si, 1)') && !DOM_SRC.includes('si === visible.length - 1)'), 'arrow buttons are disabled by the move implementation, not by position alone');
  /* 行级折叠（放不下时的最后一级）：12 一族函数、05 的测量拍与形态锁、08 重建后同拍恢复、06 壳内折叠样式 */
  for (const fn of ['function zuPillRowFold() {', 'function zuPillFoldSync(cells, split) {', 'function zuPillMoreHome() {', 'function zuPillRowFoldLeave() {', 'function zuPillRowFoldAfterRender() {']) assert.ok(MOUNT_SRC.includes(fn), fn);
  assert.ok(MOUNT_SRC.includes('if (!split && info.mode !== "wrap")'), 'folding only kicks in after the two-line form');
  assert.ok(MOUNT_SRC.includes('if (typeof pillFoldKeys !== "undefined" && pillFoldKeys) { foldTrigger = false; return; }'), 'the default-theme overflow pass stands down while the pill fold is active');
  assert.ok(MOUNT_SRC.includes('zuPillRowFold(); } catch (eRf) { }'), 'the measure callback runs the row-level fold');
  assert.ok(/if \(alive && mem\.sig === sig\) return zuPillSplitVerify\(bar, main, mem\);/.test(PILL_SRC), 'a steady split frame verifies actual values');
  assert.ok(/mem\.foldLock \|\| \(count && avail < barW \+ ZU_PILLPOS_WRAP_HI/.test(PILL_SRC), 'the two-line form is locked while cells are folded');
  assert.ok(/if \(now - mem\.measuredAt >= ZU_PILLPOS_MEASURE_MS\) \{\s*\n\s*mem\.measuredAt = now;\s*\n\s*if \(typeof measure === "function"\) \{ try \{ measure\(bar, 0\); \} catch \(eMs\) \{ \} \}/.test(PILL_SRC), 'the split branch still gets a measure beat');
  assert.ok(BRIDGE_SRC.includes('zuPillRowFoldAfterRender()'), 'the fold set is restored on the same tick as a bar rebuild');
  assert.ok(DOM_SRC.includes(".zu-pillpos-grp>.it[data-zu-folded='1']"), 'cells folded inside a capsule shell are hidden');
  assert.ok(MOUNT_SRC.includes('zuPillFoldFrame();') && MOUNT_SRC.includes('zuPillRowFoldLeave();'), 'per-frame home + leave hook');
  /* 自愈加固：原地贴回 / 宽限期 / 隐藏壳过滤 / 行父容器观察器 */
  for (const fn of ['function zuPillPosRehome(bar, mem, row, now) {', 'function zuPillPosHold(bar) {', 'function zuPillPosMoArm(bar, mem, row) {', 'function zuPillPosHiddenShell(el) {']) assert.ok(PILL_SRC.includes(fn), fn);
  assert.ok(PILL_SRC.includes('var ZU_PILLPOS_GRACE_MS = 1200;'), 'grace window constant');
  /* 原生胶囊显隐：缺省一个都不藏 */
  assert.ok(BOOT_SRC.includes('nativeHide: "zusage3.nativeHide"'), 'native-hide LS key registered');
  assert.ok(/nativeHide: \[\],/.test(BOOT_SRC), 'default hides nothing');
  assert.ok(/function setNativeHide\(next\) \{[\s\S]{0,500}?lsSet\(LS\.nativeHide, JSON\.stringify\(state\.nativeHide\)\);/.test(BOOT_SRC), 'setter persists the normalized set');
  assert.ok(/try \{ state\.nativeHide = zuNativeHideNormalize\(JSON\.parse\(ls\(LS\.nativeHide, "\[\]"\)\)\); \} catch \(eNativeHide\) \{ state\.nativeHide = \[\]; \}/.test(BOOT_SRC), 'boot-time normalized read');
  assert.ok(/chip\('goal', '目标', 'Goal'\) \+ chip\('todo', '待办', 'Todos'\) \+ chip\('git', '文件变更', 'Changes'\) \+ chip\('activity', '活动历史', 'Activity'\)/.test(DOM_SRC), 'four type buttons on the native capsules row');
  assert.ok(DOM_SRC.includes('data-zu-native-vis="') && DOM_SRC.includes('.zu-caps-vis-off{'), 'type button markup and style');
  assert.ok(SET_SRC.includes('closest("[data-zu-native-vis]")') && SET_SRC.includes('setNativeHide(hideNext)'), 'click delegation toggles one type');
  /* 宠物舞台：层级高过 composer 区层链；行里只剩并入的药丸时也让位 */
  assert.ok(MASCOT_SRC.includes('overflow:visible;z-index:25;-webkit-app-region:no-drag'), 'anchored stage above the composer layer chain');
  assert.ok(MASCOT_SRC.includes('overflow:visible;z-index:" + ZU_MASCOT_STAGE_LIFT_Z + "}" +'), 'free stage rides the same lift-Z layer (v850)');
  assert.ok(MASCOT_SRC.includes("row.querySelector && row.querySelector('.zu-pillpos-slot')"), 'the merged pill alone makes the row band count for the stage lift');
});

/* ↑↓/拖放的挪动（09 分片 zuLayoutMoveSeq）：返回的挪动一定改变状态——不返回「挪了等于没挪」
   的序列；无处可动返回 null，渲染侧据此禁用按钮。两条合起来=不存在「能按但没反应」的死按钮。 */
test('pillSplit layout move: a returned move always changes the state; dead targets yield null', () => {
  const api = pureApi();
  const a = SET_SRC.indexOf('    function zuLayoutMoveSeq(seq, from, to) {');
  const b = SET_SRC.indexOf('    function applyLayoutSequence(seq, focusIdx) {', a);
  assert.ok(a >= 0 && b > a, 'zuLayoutMoveSeq is located in the 09 slice');
  const context = { zuPillSplitFromSequence: api.zuPillSplitFromSequence };
  vm.runInNewContext(SET_SRC.slice(a, b) + '\nglobalThis.mv = zuLayoutMoveSeq;', context);
  const mv = context.mv;
  const J = v => JSON.stringify(v);
  const id = r => r.t === 'item' ? r.key : r.t === 'cut' ? 'cut:' + (r.after || '') : r.t;
  const toRows = key => key.split('|').map(s => s.indexOf('cut:') === 0 ? { t: 'cut', after: s.slice(4) } : (s === 'native' || s === 'gear') ? { t: s } : { t: 'item', key: s });
  const items = Array.from(api.ZU_BAR_KEYS).slice(0, 3).map(String);
  const perms = arr => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms(arr.slice(0, i).concat(arr.slice(i + 1))).map(p => [x].concat(p)));
  const canon = new Set();
  for (const p of perms(items)) for (const tokens of perms(['native', 'gear']).concat(perms(['native', 'gear', 'cut']))) {
    const gaps = Array.from({ length: p.length + 1 }, () => []);
    (function place(ti) {
      if (ti < tokens.length) { for (let g = 0; g < gaps.length; g++) { gaps[g].push(tokens[ti]); place(ti + 1); gaps[g].pop(); } return; }
      const rows = [];
      for (let i = 0; i < p.length; i++) { gaps[i].forEach(t => rows.push({ t: t })); rows.push({ t: 'item', key: p[i] }); }
      gaps[p.length].forEach(t => rows.push({ t: t }));
      const S = api.zuPillSplitFromSequence(rows);
      canon.add(api.zuPillSplitSequence(S.order, S.split).map(id).join('|'));
    })(0);
  }
  assert.equal(mv(toRows('native|gear'), 0, 0), null, 'no-op target');
  assert.equal(mv(toRows('native|gear'), 1, 2), null, 'out of range');
  let checked = 0, moved = 0; const bad = [];
  for (const key of canon) {
    const rows = toRows(key);
    for (let r = 0; r < rows.length; r++) for (const dir of [1, -1]) {
      const to = r + dir;
      if (to < 0 || to >= rows.length) continue;
      checked++;
      const res = mv(rows, r, to);
      if (!res) continue;
      moved++;
      const before = api.zuPillSplitFromSequence(rows), after = api.zuPillSplitFromSequence(res.seq);
      if (J(before.split) === J(after.split) && before.order.join(',') === after.order.join(',')) bad.push(key + ' row ' + r + ' dir ' + dir);
      assert.equal(res.seq.length, rows.length, 'a move never adds or drops rows: ' + key);
      assert.equal(id(res.seq[res.to]), id(rows[r]), 'the returned index points at the moved row: ' + key + ' row ' + r + ' dir ' + dir);
    }
  }
  assert.ok(checked > 3000 && moved > 3000, 'the button space is actually covered; checked ' + checked + ', movable ' + moved);
  assert.deepEqual(bad, [], 'no returned move leaves the state unchanged');
});

/* ---------- v822：拆分态格子宽度高水位 ---------- */
/* 原生行整组居中：格子的文字变窄时壳跟着缩，原生胶囊就往回漂（真机实测约 4px）。桩里让每个格子返回可控的
 * 外框宽（getBoundingClientRect）、条上返回固定的字号与字体族（getComputedStyle）；数据泵重建用
 * 「清空 main、换一批新格子、再 Apply」模拟。 */
test('pillSplit v822 cell width high-water mark: grows only, holds on shrink, decays after 5 minutes low, resets on font change, unpins on teardown', () => {
  let now = 1000000, font = '14px|system-ui';
  const api = splitApi({ Date: { now: () => now }, getComputedStyle: () => ({ fontSize: font.split('|')[0], fontFamily: font.split('|')[1] }) });
  const keys = Array.from(api.ZU_BAR_KEYS);
  assert.equal(api.ZU_PILLSPLIT_CELL_DECAY_PX, 24);
  assert.equal(api.ZU_PILLSPLIT_CELL_DECAY_MS, 300000);
  const { bar, main } = buildBar(keys);
  const width = {};                                   /* 键 → 这一轮的外框宽；没列出的格子量不出宽（隐藏项没有盒子） */
  const chunks = [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }];
  const cellOf = key => main.querySelectorAll('.it').filter(c => c.dataset.zuKey === key)[0];
  const mkCell = key => {
    const cell = makeEl('span', 'it' + (key === 'speed' ? ' zu-speed' : ''));
    cell.dataset.zuKey = key;
    cell.getBoundingClientRect = () => ({ width: Math.max(width[key] || 0, parseFloat(cell.style.minWidth) || 0) });   /* 与真实布局同义：量到的是自然宽与内联撑宽里较大的那个 */
    return cell;
  };
  /* 数据泵重建：main 整写（旧壳连格子一起没了）→ 新一批裸格子 → 同拍重进 Apply */
  const rebuild = () => {
    for (const c of main.children.slice()) c.parentElement = null;
    main.children.length = 0;
    keys.forEach((key, i) => { if (i) main.appendChild(makeEl('span', 'sep')); main.appendChild(mkCell(key)); });
    return api.zuPillSplitApply(bar, main, chunks, 'sig');
  };
  const pinned = key => cellOf(key).style.minWidth;

  /* ① 首次：按当时的自然宽建记录并写上内联（等宽也写）；速度格固定宽、不参与；
   *    测量值里的浮点尾数先归到 1/64px（排版的量子）再记账 */
  width.speed = 70; width.turn = 80; width.today = 60.00007;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '80px', 'pinned at its own natural width');
  assert.equal(pinned('speed'), undefined, 'the fixed-width speed cell never takes part');
  assert.equal(pinned('today'), '60px', 'float noise in the measurement never enters the record');
  /* ② 重建后内容变窄（CPU 占比 15% → 9% 这种）：内联把格子撑回高水位，口径是 border-box */
  width.turn = 72;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '80px', 'narrower text is held at the widest width seen');
  assert.equal(cellOf('turn').style.boxSizing, 'border-box', 'min-width is expressed in the same box that was measured');
  assert.equal(pinned('today'), '60px', 'an unchanged cell keeps its pin');
  /* ③ 不经重建、只改布局（同一批格子倒回再分发）：倒回时摘掉旧内联，量的才是自然宽，撑宽照旧 */
  assert.equal(api.zuPillSplitApply(bar, main, [{ side: 'left', keys: ['speed'] }, { side: 'right', keys: keys.slice(1) }], 'sig-layout'), true);
  assert.equal(pinned('turn'), '80px', 're-applied on the same nodes: still held');
  /* ④ 内容头一回更宽：记录抬高；此后变窄撑在新记录上（值没变时不重写内联） */
  width.turn = 90;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '90px', 'the record follows the new widest width');
  width.turn = 72;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '90px');
  /* ⑤ 折进「···」的格子不量不写（哪怕它还能量出宽） */
  width.win = 200;
  cellOf('win').setAttribute('data-zu-folded', '1');
  assert.equal(api.zuPillSplitApply(bar, main, chunks, 'sig'), true);
  assert.equal(pinned('win'), undefined, 'a folded cell is skipped');
  cellOf('win').removeAttribute('data-zu-folded');
  /* ⑥ 字号变了：像素值作废，整体清零。这里走「同一批格子重新分发」（改布局那种 Apply，不重建条面）：
   *    倒回时必须先摘掉旧内联——否则量到的是旧字号下撑出来的宽，新记录又被它顶回去 */
  font = '15px|system-ui';
  width.turn = 70;
  assert.equal(api.zuPillSplitApply(bar, main, chunks, 'sig-font'), true);
  assert.equal(pinned('turn'), '70px', 'a font change restarts the record from the current width');
  width.turn = 100;
  assert.equal(rebuild(), true);                      /* 新字号下重新记到 100 */
  width.turn = 70;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '100px');
  /* ⑦ 落回：持续比记录值窄 24px 以上满 5 分钟才放 */
  width.turn = 40;                                    /* 窄 60px：过了 24px 的门槛 */
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '100px', 'low once: still held');
  now += api.ZU_PILLSPLIT_CELL_DECAY_MS - 1000;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '100px', 'under 5 minutes low: still held');
  now += 2000;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '40px', '5 minutes low: the record falls back to the current width');
  /* 中途回到门槛以内的，计时清零——不会因为断断续续地窄而放掉 */
  width.turn = 95;
  assert.equal(rebuild(), true);                      /* 记录回到 95 */
  width.turn = 60;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '95px');
  now += 200000;
  width.turn = 90;                                    /* 只窄 5px：在门槛以内 */
  assert.equal(rebuild(), true);
  width.turn = 60;
  now += 200000;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '95px', 'the clock restarted when the cell came back near its record');
  now += api.ZU_PILLSPLIT_CELL_DECAY_MS;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '60px', '…and only a full 5 minutes low lets it go');
  /* ⑧ 退回单胶囊 / 下方：内联摘净 */
  width.turn = 120;
  assert.equal(rebuild(), true);
  width.turn = 70;
  assert.equal(rebuild(), true);
  assert.equal(pinned('turn'), '120px');
  const held = cellOf('turn');
  api.zuPillSplitTeardown(bar, main);
  assert.equal(held.parentElement, main, 'the cell is back in main');
  assert.equal(held.style.minWidth, undefined, 'no min-width leaves the split mode');
  assert.equal(held.style.boxSizing, undefined, 'no box-sizing leaves the split mode');
  assert.equal(api.zuPillSplitIsApplied(bar), false);
  /* ⑨ 没有几何接口的环境（纯桩）：整段跳过，Apply 照常 */
  const plain = splitApi();
  const b2 = buildBar(keys);
  assert.equal(plain.zuPillSplitApply(b2.bar, b2.main, chunks, 'sig'), true);
  b2.main.querySelectorAll('.it').forEach(c => assert.equal(c.style.minWidth, undefined));
});
