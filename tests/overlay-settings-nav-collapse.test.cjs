'use strict';
/* 设置面板结构回归（v817 真机缺陷守卫）：buildPanel 的整串 innerHTML 必须经得起真实 HTML 解析。
 * 上游 v1.5.32 mascot 分区两处多余 </div> 曾把 .zu-settings-body / .zu-settings-layout 提前穿透闭合
 * （HTML5 对 </div> 的语义是「弹到弹掉一个 div 为止」，挡道的 section 会被一并弹掉）：
 * 15 个分区里 11 个溢出成面板直子、布局行被压成 0 高，左侧导航只剩 20px 空壳、底栏被挤出裁剪区。
 * VM 假 DOM 套件不解析 innerHTML（innerHTML 只是字符串属性），拦不住这类缺陷；本套件在真浏览器里断言：
 * ① 15 个分区全部在 .zu-settings-body 内，面板与布局行没有直挂分区；
 * ② 布局行与导航列有真实高度，首个导航项落在面板内（不被弹到面板上方）；
 * ③ 互动设置 pane 在 .zu-pet3-root 内且 Tab 可达（petCenterApplyTab / petCenterPaneOf 都按 root 查找）。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, startBrowser, reset, delay, withSettings } = require('./helpers/pill-theme-fixture.cjs');

const STRUCT_PROBE = `(() => {
  const panel = document.querySelector('.zusage-panel.zu-settings');
  if (!panel) return { open: false };
  const body = panel.querySelector('.zu-settings-body');
  const layout = panel.querySelector('.zu-settings-layout');
  const nav = panel.querySelector('.zu-settings-nav');
  const root3 = panel.querySelector('.zu-pet3-root');
  const firstNav = nav && nav.querySelector('.zu-navitem');
  const secs = [...panel.querySelectorAll('.zu-settings-section[data-sec]')];
  return {
    open: panel.classList.contains('open'),
    secCount: secs.length,
    secsInBody: secs.filter(s => body && body.contains(s)).length,
    strayPanel: secs.filter(s => s.parentElement === panel).length,
    strayLayout: secs.filter(s => s.parentElement === layout).length,
    layoutH: layout ? Math.round(layout.getBoundingClientRect().height) : 0,
    navH: nav ? Math.round(nav.getBoundingClientRect().height) : 0,
    navFirstTop: firstNav ? Math.round(firstNav.getBoundingClientRect().top) : null,
    panelTop: Math.round(panel.getBoundingClientRect().top),
    paneManageInRoot: !!(root3 && root3.querySelector('.zu-pet3-pane[data-pane="manage"]')),
    paneSettingsInRoot: !!(root3 && root3.querySelector('.zu-pet3-pane[data-pane="settings"]')),
    rootInBody: !!(root3 && body && body.contains(root3)),
    rootPaneCount: root3 ? root3.querySelectorAll('.zu-pet3-pane').length : 0,
    rootPaneFindable: !!(root3 && root3.querySelector('.zu-pet3-pane')),
    tabCount: root3 ? root3.querySelectorAll('.zu-pet3-tab').length : 0,
    bodyKids: body ? body.children.length : 0,
  };
})()`;

function assertHealthy(g, note) {
  assert.equal(g.open, true, note + ': 面板处于打开态');
  /* 分区数写死（上游 v1.5.35 起多一个「主题」分区，共 16 个）：有分区被弹掉时这里当场变红 */
  assert.equal(g.secCount, 16, note + ': 16 个分区都在 DOM 里');
  assert.equal(g.secsInBody, 16, note + ': 16 个分区全部在 .zu-settings-body 内');
  assert.equal(g.strayPanel, 0, note + ': 面板没有直挂分区');
  assert.equal(g.strayLayout, 0, note + ': 布局行没有直挂分区');
  assert.ok(g.layoutH >= 300, note + ': 布局行有真实高度（塌陷时为 0），实测 ' + g.layoutH);
  assert.ok(g.navH >= 200, note + ': 导航列有真实高度（塌陷时 20px），实测 ' + g.navH);
  assert.ok(g.navFirstTop !== null && g.navFirstTop >= g.panelTop - 2,
    note + ': 首个导航项在面板内（塌陷时被弹到负 y），navFirstTop=' + g.navFirstTop + ' panelTop=' + g.panelTop);
  /* 宠物中心挂载时会把 root 内容整体替换为 pet4 hub（root.innerHTML = zuPetCenterHubHtml()），
   * 静态三 pane 与四个运行时 pane 都可能；不变量是 root 在滚动区内、pane 仍按 root.querySelector 形态可达。 */
  assert.equal(g.rootInBody, true, note + ': .zu-pet3-root 在滚动区内（塌陷时 mascot 分区内容同样溢出）');
  assert.equal(g.rootPaneFindable, true, note + ': petCenterPaneOf 的 root.querySelector 查找形态可用');
  assert.ok(g.rootPaneCount >= 3, note + ': root 内有 Tab pane，实测 ' + g.rootPaneCount);
  assert.ok(g.tabCount >= 3, note + ': root 内有 Tab 按钮，实测 ' + g.tabCount);
}

test('设置面板结构：分区全部在滚动区内、布局行不塌、互动设置 pane 在 root 内（v817 回归守卫）', { skip: skipReason }, async t => {
  const browser = await startBrowser(t);
  await reset(browser, { width: 1200 });
  await withSettings(browser, 0, async () => {
    const g = await browser.evaluate(STRUCT_PROBE);
    assertHealthy(g, '首次打开');

    /* Tab 切换真的可达：点击第二个 Tab，它对应的 pane 应解除 hidden（坏树里 pane 溢出 root，切换失效） */
    const target = await browser.evaluate(`(() => {
      const root3 = document.querySelector('.zu-pet3-root');
      const tabs = root3 ? [...root3.querySelectorAll('.zu-pet3-tab')] : [];
      if (tabs.length < 2) return null;
      const want = tabs[1].getAttribute('data-pane');
      tabs[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return want;
    })()`);
    assert.ok(target, 'root 内至少有两个 Tab，且拿到目标 pane 名');
    await delay(150);
    const paneVisible = await browser.evaluate(
      `(() => { const p = document.querySelector('.zu-pet3-pane[data-pane=${JSON.stringify(target)}]');
        return p ? !p.hidden : false; })()`);
    assert.equal(paneVisible, true, '点击 Tab 后对应 pane 解除 hidden（data-pane=' + target + '）');
  });
});
