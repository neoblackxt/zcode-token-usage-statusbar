    /* ---------- v80 in-card 挂载：条挂输入卡片内部、group/toolbar 工具行之后自占一行 ----------
     * 宿主 ChatPromptEditor 的工具行是卡片（flex-col gap-3）的最后一个子块；条作为其兄弟
     * 节点插在后面，卡片纯自适应高度自然长高（12px 间距 + 条高），与对话框融为一体。
     * 工具行 Tailwind 类名含 : / [ ] 特殊字符，querySelector 转义易碎 → 按直接子节点
     * className 子串匹配（同 zuDetAnchor 套路）。找不到工具行 = below-card 兜底形态。 */
    function toolbarRowOf(card) {
      try {
        var kids = card.children;
        for (var i = kids.length - 1; i >= 0; i--) {
          if (String(kids[i].className || "").indexOf("group/toolbar") >= 0) return kids[i];
        }
      } catch (e) { }
      return null;
    }
    /* v408（issue #408）：问询/权限确认面板（宿主 elicitation 弹层）没有 group/toolbar
     * 工具行，默认主题此前 mountInCard 失败 → below-card 兜底胶囊，用户实报「默认样式
     * 下问询时底部变成药丸浮层」。面板卡带 data-elicitation-dialog-card 时改挂面板内容列
     * 末行（data-elicitation-dialog-footer 之后），沿用 .zu-in 的扁平外观，不再走悬浮兜底。
     * 找不到 footer 时退化为整卡末尾；普通卡片（无该标记）仍返回 null，行为不变。 */
    function panelRowOf(card) {
      try {
        if (!card || !card.hasAttribute || !card.hasAttribute("data-elicitation-dialog-card")) return null;
        var footer = card.querySelector("[data-elicitation-dialog-footer]");
        if (footer && footer.parentElement && card.contains(footer.parentElement)) return footer.parentElement;
        return card;
      } catch (e) { return null; }
    }
    function mountInCard() {
      var row = cardCache ? toolbarRowOf(cardCache) : null;
      var host = row ? cardCache : (cardCache ? panelRowOf(cardCache) : null);
      if (!host) return false;
      try {
        if (bar.parentElement !== host) {
          var ref = row ? row.nextSibling : null;
          if (ref && ref.parentElement === host) host.insertBefore(bar, ref);
          else host.appendChild(bar);
        }
        cardHost = host;
        if (!bar.classList.contains("zu-in")) {
          bar.classList.add("zu-in");
          /* .zu-in 管不住内联声明：摘掉兜底形态写入的悬浮样式与锁宽 */
          bar.style.position = ""; bar.style.zIndex = "";
          bar.style.left = ""; bar.style.top = ""; bar.style.minWidth = ""; bar.style.maxWidth = "";
          lastPos = [-1, -1];
        }
        return true;
      } catch (e) { return false; }
    }
    function mountBelowCard() {   // 兜底还原：无工具行（宿主改版/异形布局）时回到旧悬浮形态
      cardHost = null;
      if (!bar.classList.contains("zu-in") && bar.parentElement === document.body) return;
      bar.classList.remove("zu-in");
      bar.style.position = "fixed"; bar.style.zIndex = "50";
      document.body.appendChild(bar);
      lastPos = [-1, -1];
    }

    /* ---------- 定位：重活低频（找输入框/找卡片），逐帧只做矩形跟随 ---------- */
    var composer = null, cardCache = null, everMounted = false, lastMountDiagAt = 0;
    var curDisplay = "none", lastPos = [-1, -1], hideSince = 0;
    /* v80：true=条挂在输入卡片内部（group/toolbar 工具行之后）；false=旧 below-card 悬浮兜底 */
    var cardMode = false;
    /* v444（issue #452 规则 19）：track 几何段信号驱动。trackAt=上次几何段时刻；
     * trackCard=上次几何段时的 cardMode（翻转后的首帧必读）；trackDirty=脏标（条面重建、条面滚动、解除让位
     * 抑制、ResizeObserver 尺寸信号与视口变化时置位）；trackVw/trackVh=上一帧视口（无 window 尺寸的环境恒 0，
     * 永不误判变化）；trackFastUntil=视口变化后的逐帧保持期截止；trackFrames/trackPasses=走到门的帧数/执行
     * 几何段的次数。内嵌形态下几何段只在信号到来时执行（静止帧零读取），无 ResizeObserver 的环境退回
     * TRACK_IDLE_MS 兜底节奏（TRACK_IDLE_MS 仍被 11 分片精简浮层门引用，常量保留）。 */
    var TRACK_IDLE_MS = 100, TRACK_FAST_MS = 400;
    var trackAt = 0, trackCard = false, trackDirty = true, trackFastUntil = 0, trackFrames = 0, trackPasses = 0;
    var trackVw = typeof innerWidth === "number" ? innerWidth : 0, trackVh = typeof innerHeight === "number" ? innerHeight : 0;
    /* 崩塌守卫：宿主打开模态弹窗（v62）/原生设置页与幽灵壳（v61/v91/v566）没有插件侧信号，由
     * trackGuardStale（hcObserver 见 body 直属子层增删即置位——Radix 弹层/对话框 Portal 挂卸）或
     * ⚙ 面板开合当帧触发；否则按 TRACK_GUARD_MS（1s，⚙ 面板打开期间 TRACK_GUARD_OPEN_MS=250ms）做一次
     * 廉价结构探针（对话框/设置页标记计数 + composer 是否落设置视图，均不触发布局），签名变化才触发
     * 全量几何段（modalOpen/inGhostSubtree/命中测试真值判定仍在几何段内，收条迟滞与 v62/v566 语义不变）。 */
    var TRACK_GUARD_MS = 1000, TRACK_GUARD_OPEN_MS = 250;
    var TRACK_GUARD_SEL = '[role="dialog"],[role="alertdialog"],[data-testid="settings-page"],[data-settings-content-frame],[data-settings-panel-frame]';
    var trackGuardAt = 0, trackGuardSig = "\u0000", trackGuardStale = false, trackGuardPanel = false, trackV566Once = false;
    /* 溢出对账拆分：显隐判定随几何段信号走；窄宽探针/裁剪标注/syncBarOverflow 合并为几何段尾部单一对账段，
     * 内嵌形态至多每 TRACK_OV_MS（250ms）一次；错过节流的宽度类信号记 trackOvPending，由届满后的轻量帧
     * （只跑溢出段、不读显隐）补账，一次性尺寸信号不因节流丢失。悬浮/药丸形态不设门保持原逐帧。 */
    var TRACK_OV_MS = 250;
    var trackOvAt = 0, trackOvPending = false;
    /* v728：轻量帧（只补溢出对账欠账）的对账挪到浏览器渲染之后。rAF 回调排在样式重算/布局之前，在这里读几何
     * 会把宿主留给本帧的样式重算与布局强制进本回调（真机 trace：track 强制重排的大头是替宿主垫付的这一次）。
     * 做法是 rAF 帧只销账并排一个 0ms 任务，到点再跑溢出段；同一时刻至多一个在途任务，dispose 即清。
     * 隐藏期口径：文档隐藏时 rAF 停发、欠账不会被触发；到点时实例已失活或文档已隐藏则不补（复显由信号驱动全量帧）。 */
    var trackOvTimer = 0, trackOvPosted = false, trackOvSchedAt = 0;   /* 排程时的对账时刻：到点时不等 = 排程后已有全量帧对过账 */
    /* composer 与卡片宿主的 ResizeObserver：尺寸信号 → 置脏标（读 entry 不触发布局）。视口变化不经它——
     * 既有 innerWidth/innerHeight 逐帧标量比较就是信号；严禁全局 resize/scroll 监听。无 RO 的环境
     * （trackNoRo）整段退回 TRACK_IDLE_MS 兜底节奏。随实例 dispose 断开。 */
    var trackRo = null, trackRoComposer = null, trackRoHost = null;
    var trackNoRo = typeof ResizeObserver !== "function";
    try { if (trackNoRo) throw 0; trackRo = new ResizeObserver(function () { trackDirty = true; }); } catch (eRo) { trackRo = null; trackNoRo = true; }
    function trackObserveGeo() {
      if (!trackRo) return;
      var host = cardHost || cardCache;
      if (composer === trackRoComposer && host === trackRoHost) return;
      try { if (trackRoComposer) trackRo.unobserve(trackRoComposer); if (trackRoHost) trackRo.unobserve(trackRoHost); } catch (e) { }
      trackRoComposer = composer; trackRoHost = host;
      try { if (composer) trackRo.observe(composer); if (host) trackRo.observe(host); } catch (e) { }
    }
    function trackGuardDue(trackNow) {
      var panelOpen = panel.classList.contains("open");
      if (panelOpen !== trackGuardPanel) { trackGuardPanel = panelOpen; if (panelOpen) trackV566Once = true; }   // ⚙ 打开当帧安排一次 v566 检测（廉价查询，不触发几何段）
      if (trackGuardStale) { trackGuardStale = false; trackGuardAt = trackNow; return true; }
      if (trackNow - trackGuardAt < (panelOpen ? TRACK_GUARD_OPEN_MS : TRACK_GUARD_MS)) return false;
      trackGuardAt = trackNow;
      var sig = "";
      try { sig = String(document.querySelectorAll(TRACK_GUARD_SEL).length); } catch (e) { return true; }
      try { sig += composer && composer.isConnected && inSettingsView(composer) ? "s" : ""; } catch (e) { sig += "e"; }
      if (sig !== trackGuardSig) { trackGuardSig = sig; return true; }
      return false;
    }
    /* v408：in-card 的实际宿主（多数是 cardCache；elicitation 面板是其内容列 wrapper，
     * 条不在 cardCache 的直接子层）——帧级补挂与同卡去重按它判宿主 */
    var cardHost = null;
    var pillSurface = null, pillObserver = null, pillSyncFrame = 0, pillTransitionTimer = 0;
    /* F-01（规则 21）：track 的 rAF 循环武装标（= 已排队/正在执行的 track 帧）。隐藏帧早退后不再自调度
     * （后台形态下不再逐帧空转），由 hidden→visible 的 0ms 补拍槽重启（api.trackResume），heavy 拍兜底自愈。 */
    var trackArmed = false;
    var pillTransitions = new Map(), pillParent = null, pillAncestors = [], pillWasHighspeed = false;
    var pillAboveActive = false;   /* clean 分叉：药丸当前处于「输入框上方」形态（进/出形态时清下方遗留的裁剪与定位） */
    var pillProps = [
      ["backgroundColor", "--zu-pill-bg"],
      ["borderTopWidth", "--zu-pill-border-width"],
      ["borderTopStyle", "--zu-pill-border-style"],
      ["borderTopColor", "--zu-pill-border-color"],
      ["borderRadius", "--zu-pill-radius"]
    ];
    function findPillSurface() {
      if (!composer) return null;
      try {
        var highspeed = composer.closest('[data-highspeed-composer="true"],.highspeed-composer-surface');
        if (highspeed) return highspeed;
      } catch (e) { }
      return cardCache;
    }
    function syncPillSurface() {
      if (inactive() || state.theme !== "pill" || !pillSurface || !pillSurface.isConnected || document.hidden) return;
      try {
        var cs = getComputedStyle(pillSurface);
        for (var i = 0; i < pillProps.length; i++) {
          var value = cs[pillProps[i][0]];
          if (value && bar.style.getPropertyValue(pillProps[i][1]) !== value) bar.style.setProperty(pillProps[i][1], value);
        }
      } catch (e) { }
    }
    function queuePillSurface() {
      if (inactive() || state.theme !== "pill" || pillSyncFrame) return;
      pillSyncFrame = requestAnimationFrame(function () {
        pillSyncFrame = 0;
        prunePillTransitions();
        bindPillSurface();
        if (!pillAboveActive) ensureCardPad();   // clean 分叉：药丸上方形态条在胶囊行内，输入卡下方不留让位带
        syncPillSurface();
      });
    }
    function prunePillTransitions() {
      pillTransitions.forEach(function (keys, target) {
        if (!composer || !target.isConnected || !target.contains(composer)) pillTransitions.delete(target);
      });
      if (!pillTransitions.size) {
        clearInterval(pillTransitionTimer);
        pillTransitionTimer = 0;
      }
    }
    function onPillTransition(e) {
      if (state.theme !== "pill" || !e.target || !composer) return;
      var key = (e.propertyName || e.animationName || "") + (e.type.indexOf("animation") === 0 ? ":a" : ":t");
      var keys = pillTransitions.get(e.target);
      if (e.type === "transitionrun" || e.type === "animationstart") {
        if (!e.target.contains(composer)) return;
        if (!keys) { keys = new Set(); pillTransitions.set(e.target, keys); }
        keys.add(key);
      } else if (keys) {
        keys.delete(key);
        if (!keys.size) pillTransitions.delete(e.target);
      }
      queuePillSurface();
      if (pillTransitions.size) {
        if (!pillTransitionTimer) pillTransitionTimer = visInterval(queuePillSurface, 80);   // F-01 规则 21：隐藏期间任务回调不执行
      } else {
        clearInterval(pillTransitionTimer);
        pillTransitionTimer = 0;
      }
    }
    function bindPillTransitions() {
      ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"].forEach(function (type) {
        document.addEventListener(type, onPillTransition, true);
      });
    }
    function unbindPillTransitions() {
      ["transitionrun", "transitionend", "transitioncancel", "animationstart", "animationend", "animationcancel"].forEach(function (type) {
        document.removeEventListener(type, onPillTransition, true);
      });
      clearInterval(pillTransitionTimer);
      pillTransitionTimer = 0;
      pillTransitions.clear();
    }
    function clearPillSurface() {
      if (pillObserver) pillObserver.disconnect();
      pillObserver = null;
      if (pillSyncFrame) cancelAnimationFrame(pillSyncFrame);
      pillSyncFrame = 0;
      unbindPillTransitions();
      if (pillSurface) {
        ["pointerenter", "pointerleave", "focusin", "focusout"].forEach(function (type) {
          pillSurface.removeEventListener(type, queuePillSurface);
        });
      }
      pillSurface = null;
      pillLayoutAnchor = null;
      pillParent = null;
      pillAncestors = [];
      pillWasHighspeed = false;
      if (bar.style.removeProperty) pillProps.forEach(function (pair) { bar.style.removeProperty(pair[1]); });
    }
    function observePillAncestors() {
      if (!pillObserver || !pillSurface) return;
      var ancestors = [];
      for (var p = pillSurface.parentElement; p && p !== document.body; p = p.parentElement) ancestors.push(p);
      if (pillAncestors && ancestors.length === pillAncestors.length && ancestors.every(function (el, i) { return el === pillAncestors[i]; })) return;
      pillObserver.disconnect();
      pillObserver.observe(pillSurface, { attributes: true, childList: true, subtree: true, attributeFilter: ["class", "style", "data-phase", "data-highspeed-composer"] });
      ancestors.forEach(function (el) {
        pillObserver.observe(el, { attributes: true, childList: !!(el.classList && el.classList.contains("chat-composer-input-surface")), attributeFilter: ["class", "style", "data-highspeed-composer"] });
      });
      pillAncestors = ancestors;
    }
    function onPillMutations(records) {
      for (var i = 0; i < records.length; i++) {
        var record = records[i];
        if (record.type === "childList" && record.target && record.target.classList && record.target.classList.contains("chat-composer-input-surface")) {
          pillLayoutAnchor = pillSurface;
          for (var j = 0; j < record.target.children.length; j++) {
            var child = record.target.children[j];
            if (child.tagName === "P") { pillLayoutAnchor = record.target; break; }
          }
        }
      }
      queuePillSurface();
    }
    function bindPillSurface() {
      var highspeed = null;
      try { if (composer) highspeed = composer.closest('[data-highspeed-composer="true"],.highspeed-composer-surface'); } catch (e) { }
      if (state.theme === "pill" && composer && pillWasHighspeed && !highspeed) {
        var currentCard = composerCardOf(composer);
        if (currentCard && currentCard !== document.body) cardCache = currentCard;
      }
      pillWasHighspeed = !!highspeed;
      var next = state.theme === "pill" ? (highspeed || findPillSurface()) : null;
      pillLayoutAnchor = next;
      if (next && !highspeed) {
        try {
          var inputSurface = next.closest('.chat-composer-input-surface');
          var children = inputSurface && inputSurface.children;
          // 宠物舞台绝对定位，不参与宿主附件错误的占位。
          for (var i = children ? children.length - 1 : -1; i >= 0; i--) {
            var child = children[i];
            if (child.classList && child.classList.contains("zu-mascot-stage")) continue;
            if (child.tagName === "P") pillLayoutAnchor = inputSurface;
            break;
          }
        } catch (e) { }
      }
      if (next === pillSurface) {
        if (pillSurface && pillParent !== pillSurface.parentElement) {
          unbindPillTransitions();
          bindPillTransitions();
          pillParent = pillSurface.parentElement;
        }
        try { observePillAncestors(); } catch (e) { }
        return;
      }
      var layoutAnchor = pillLayoutAnchor;
      clearPillSurface();
      if (!next) return;
      pillLayoutAnchor = layoutAnchor;
      pillSurface = next;
      pillParent = next.parentElement;
      pillWasHighspeed = !!highspeed;
      bindPillTransitions();
      ["pointerenter", "pointerleave", "focusin", "focusout"].forEach(function (type) {
        pillSurface.addEventListener(type, queuePillSurface);
      });
      try {
        pillObserver = new MutationObserver(onPillMutations);
        pillAncestors = null;
        observePillAncestors();
      } catch (e) { }
      syncPillSurface();
    }
    /* 空态只临时露出原条/齿轮，保留精简偏好；ready 后恢复工具行 chip。
     * v498 C 阶段：空态判定与 render 取数同源——走平台 selectView（手机实现由 loader
     * 交付），state.data 缺席/畸形帧时手机实现按等待态返回，非 ready 即空态。 */
    function mobileEmpty() {
      if (!(typeof mobileMode !== "undefined" && mobileMode)) return false;
      var sel = zuPlat && typeof zuPlat.selectView === "function" ? zuPlat.selectView(state.data, { sid: instSid, pid: pid }) : null;
      return !sel || sel.state !== "ready";
    }
    function compactBarHidden() { return state.theme === "compact" && !mobileEmpty(); }
    function applyBarTheme() {
      foldDirty = true;
      closeMore(false);
      if (bar.getAttribute("data-zusage-theme") !== state.theme) main.scrollLeft = 0;
      var pill = state.theme === "pill", compact = compactBarHidden();
      bar.setAttribute("data-zusage-theme", state.theme);
      bar.classList.toggle("zu-pill", pill);
      bar.classList.toggle("zu-compact", compact);
      /* v226 水平对齐类只在默认档存在（药丸恒 flex-start、精简条不可见），切档即摘；
       * ⚙ 面板对齐设置块随档显隐（面板高度契约只收紧不放大，重现时转为内容区滚动） */
      var just = state.theme === "default" ? state.barJust : "between";
      bar.classList.toggle("zu-just-start", just === "start");
      bar.classList.toggle("zu-just-end", just === "end");
      var justBlock = panel.querySelector(".zu-just-block");
      if (justBlock) justBlock.style.display = state.theme === "default" ? "" : "none";
      /* clean 分叉：药丸位置块只在药丸档显示；离开药丸档顺手摘槽（上方形态只属于药丸） */
      var pillPosBlock = panel.querySelector(".zu-pillpos-block");
      if (pillPosBlock) pillPosBlock.style.display = pill ? "" : "none";
      if (!pill && pillAboveActive) { zuPillPosTeardown(bar); pillAboveActive = false; }
      if (!pillAboveActive && typeof zuPillRowFoldLeave === "function") zuPillRowFoldLeave();   /* 离开上方形态：行级折叠与「···」归位，不等下一帧 */
      tip.classList.toggle("zu-pill-skin", pill);
      panel.querySelectorAll('.zu-theme-choice').forEach(function (r) { r.checked = state.theme === r.value; });
      if (compact) {
        /* v146 精简模式：条永久隐藏（display:none），样式表/ariaLive 随条保留（<style> 挂条内
         * 但作用域全局，隐藏不影响 chip 样式生效）；条挪到 body 脱离卡片，React 清卡片子树
         * 时不牵连。chips 照常由 enhance 系列/syncTpsChip 在 render/heavy 维护。 */
        clearPillSurface();
        cardMode = false;
        if (!bar.isConnected || bar.parentElement !== document.body) document.body.appendChild(bar);
        if (curDisplay !== "none") { bar.style.display = "none"; curDisplay = "none"; }
        compactHid = true;
        bar.style.minWidth = "";
        bar.style.maxWidth = "";
        bar.style.visibility = "";   // pillUnsafe 遗留隐藏一并还原（写入点仅 pill 分支，防御切档路径）
        releasePads();
        hideTip(true, "compact-theme");   // 条面 tooltip 的宿主格子已不存在，强制收起
      } else if (pill) {
        cardMode = false;
        if (!pillAboveActive) { mountBelowCard(); ensureCardPad(); }   // 上方形态条在胶囊行槽内：不动挂载与让位带（Tick 对账）
        bar.style.minWidth = "";
        bindPillSurface();
      } else {
        clearPillSurface();
        main.scrollLeft = 0;
        bar.style.maxWidth = "";
        bar.style.visibility = "";   /* pillUnsafe 的安全隐藏是 pill 专属态（写入点仅 track 的 pill 分支），切回默认必须还原，否则条永久不可见 */
        if (composer) {
          var normalCard = composerCardOf(composer);
          if (normalCard && normalCard !== document.body) cardCache = normalCard;
        }
        if (cardCache) {
          cardMode = mountInCard();
          if (cardMode) releasePads();
          else { mountBelowCard(); ensureCardPad(); }
        }
      }
      if (!compactBarHidden()) {
        restoreTpsChip();   // v146：离开精简档立即摘工具行速率 chip（精简内由 render/heavy 重挂）
        /* v156：离开精简立即恢复显示（display:none 是 compact 专属态，不留到下一帧）并
         * 强制条面重建一次——compact 期 render 跳过 innerHTML，若条面 DOM 因热更占位/清子树
         * 处于空壳，签名相等会让空壳一直存活（用户实测：精简→默认后工具行下残留一条细线，
         * 数十秒后随数据变化才消失）。compactHid 区分初载 none：初载不提前露条（pill 定位
         * 契约依赖首帧前条不可见）。 */
        if (compactHid) {
          if (curDisplay !== "flex") { bar.style.display = "flex"; curDisplay = "flex"; }
          lastHtml = "";
          compactHid = false;
        }
      }
      shrink = 0;
      bar.classList.remove("zu-narrow", "zu-tight");
      bar.classList.remove("zu-speed-mid", "zu-speed-tight", "zu-sp-roomy");   // 药丸速度格档位、窄档真实空位标记随主题切换重置
      pillSpeedTier = 0;
      narrowFontKey = ""; narrowWidths = null;   // v728：探针测量值作废，下一次对账必重测（字体/主题已变）
      main.classList.remove("zu-clip", "zu-clip-left");
      render(state.data || { session: {}, last_turn: {}, today: {}, context_window: 0 });
      if (panel.classList.contains("open")) syncSettingsScroll();
    }

    function findDetRoot() {
      /* v174：会话根（最近 data-session-id 祖先）——确定性统计行按它判定归属实例，
       * 辅助对话与主分栏并存时同名 turn 不串 tracker。 */
      for (var p = composer; p && p !== document.body; p = p.parentElement) {
        if (p.hasAttribute && p.hasAttribute("data-session-id")) return p;
      }
      return null;
    }
    function setComposer(el) {
      if (typeof quotaFloatCache !== "undefined" && quotaFloatCache) restoreQuotaFloat();
      cancelGitRefresh();
      clearPillSurface();
      releasePads();   // 旧卡片的让位边距先还原（in-card 形态不需要让位带；兜底形态由 heavy 补回）
      composer = el;
      cardCache = null;
      cardMode = false;
      cardHost = null;
      detRootEl = el ? findDetRoot() : null;
      if (composer) {
        var c = composerCardOf(composer);
        if (c && c !== document.body) cardCache = c;
      }
      if (bar.classList.contains("zu-in")) mountBelowCard();   // 换卡先回落兜底形态，heavy 同 tick 重判挂载
    }
    /* ---------- v582 ZCode 增强：队列卡住自动执行 ----------
     * 宿主 v4 队列的唯一自动提升闸门要求 goal target 落为 complete，而验证器可能永远不被
     * 执行（运行时命令队列滞留让续跑循环静默退出，2026-12-04 实测），排队项就此卡死。
     * 这里在 heavy 拍上按窄口径代点队首「立即」：宿主自己想自动执行（面板 autoDrain=true）
     * 且会话空闲（快照 startNow 放行）但滞留 ≥8s 仍 queued。fiber onSendNow 直调优先
     * （与 onSendCompressionCommand 同款先例），DOM click 兜底；autoDrain=false（错误/手动
     * 暂停）、运行中、编辑锁、桥或快照缺失一律不动作（fail-closed），复用 heavy 无新增定时器。 */
    var ZU_QAUTORUN_STUCK_MS = 8000;   // 宿主自身 auto-drain 空闲后 ~100ms 内就提升队首；滞留超过该窗仍 queued 才算卡住
    var qAutorunSince = 0, qAutorunFired = null;
    function zuQueueAutorunTick() {
      if (!state.qAutorun) { qAutorunSince = 0; qAutorunFired = null; return; }
      var panel = null, root = composer;
      if (root && root.isConnected) {
        var scope = root.closest ? root.closest("[data-pane-id]") : null;
        if (scope) {
          panel = scope.querySelector('[data-testid="v4-queue"]');
        } else {   // 辅助对话等无 pane 标记：沿祖先有界爬升
          var anc = root.parentElement, n = 0;
          while (anc && n++ < 6) { if (!panel) panel = anc.querySelector('[data-testid="v4-queue"]'); anc = anc.parentElement; }
        }
      }
      if (!panel || !panel.isConnected) { qAutorunSince = 0; return; }   // v584：React 重渲染一拍断连不清同 id 尝试预算（id 换自然重置）
      if (panel.getAttribute("data-queue-auto-drain") !== "true") { qAutorunSince = 0; return; }   // 故意暂停：宿主要求用户显式裁决，不碰
      var qCnt = parseInt(panel.getAttribute("data-queue-count"), 10);
      if (!(qCnt > 0)) { qAutorunSince = 0; return; }
      var head = panel.querySelector('li[data-queue-item-id]');
      if (!head ||
          head.getAttribute("data-dispatch-state") !== "queued" ||
          head.getAttribute("data-edit-locked") === "true" ||
          head.getAttribute("data-edit-pending") === "true") { qAutorunSince = 0; return; }
      var h = bridge.handle, snap = null;
      if (h && !h.dead && h.store) {
        try { snap = handleSnapshot(h); } catch (eSnap) { snap = null; }
      }
      var ph = snap && snap.control && snap.control.phase;
      var mode = snap && snap.inputRouting && snap.inputRouting.mode;
      if (ph === "running" || ph === "prewarming" || mode !== "startNow") { qAutorunSince = 0; return; }   // 空闲门：运行中/验证中/队首冻结时宿主路由都是 enqueue 或 choice
      var id = head.getAttribute("data-queue-item-id") || "";
      if (!qAutorunSince) { qAutorunSince = Date.now(); return; }
      if (Date.now() - qAutorunSince < ZU_QAUTORUN_STUCK_MS) return;
      if (qAutorunFired && qAutorunFired.id === id && qAutorunFired.tries >= 2) return;   // 同项最多 2 次尝试（v584 起双通道抛错也计入）；宿主提升失败会自切 paused 让条件失配
      /* v584：触发沿用实时快照复核（handleSnapshot 有 ≤2s 新鲜窗，陈旧缓存可能把用户刚发起的新轮
       * 判成空闲——宿主 sendQueuedNow 语义是停当前轮再消费该项，不能拿旧缓存当放行依据）。
       * 仅触发沿一次整窗深拷贝可承受；live 读取本身抛错不放大（主门已按快照放行），形状缺失按否决。 */
      if (h && !h.dead && h.store) {
        var veto = false;
        try {
          var lsn = (h.store.getState() || {}).snapshot;
          var lph = lsn && lsn.control && lsn.control.phase;
          var lmode = lsn && lsn.inputRouting && lsn.inputRouting.mode;
          /* v585：control/inputRouting 任一形状缺失同样否决（规格「形状缺失按否决」的完整语义） */
          veto = !(lsn && lsn.control && lsn.inputRouting &&
                   lmode === "startNow" && lph !== "running" && lph !== "prewarming");
        } catch (eLive) { veto = false; }
        if (veto) { qAutorunSince = 0; return; }
      }
      var btn = head.querySelector('[data-testid^="v4-queue-item-send-now-"]');
      if (!btn) { qAutorunSince = 0; return; }
      var fn = fiberPropFrom(btn, "onSendNow"), sent = false;
      if (typeof fn === "function") {
        try { fn(id); sent = true; } catch (eFire) { FATAL.qAutorunErr = String(eFire && eFire.message || eFire); }
      }
      if (!sent) { try { btn.click(); sent = true; } catch (eClick) { FATAL.qAutorunErr = String(eClick && eClick.message || eClick); } }
      qAutorunSince = 0;
      qAutorunFired = (qAutorunFired && qAutorunFired.id === id) ? { id: id, tries: qAutorunFired.tries + 1 } : { id: id, tries: 1 };
      if (sent) {
        FATAL.qAutorunFired = (FATAL.qAutorunFired || 0) + 1;
        FATAL.qAutorunLastId = id;
      }
    }
    /* v349（issue #342 规则 18b）：单拍同步 ≥16ms（一帧预算）时
     * 跳拍降频（600ms→最长 2.4s），只在宿主主线程已被 guest 长帧/GC 占满时降低对账频率；
     * <16ms 立即回 600ms，健康机器逐字不变。setInterval 拓扑与 dispose 不变。 */
    var heavyLvl = 0, heavyRunAt = 0, heavyRunPerf = 0;
    function heavy() {
      if (inactive()) return;
      if (!trackArmed) trackKick();   // F-01 规则 21：兜底自愈——visibilitychange 丢失时由 heavy 拍重新武装 track 循环（隐藏中 trackKick 自拒）
      var nowMs = Date.now();
      /* 时钟回拨（NTP 步进/手动改时）后差值为负会恒小于跳拍窗，对账冻结到墙钟追回——负差一律视为到期，与 08 快照 age 门、v345 宽限的回拨口径一致 */
      if (heavyLvl > 0 && nowMs - heavyRunAt >= 0 && nowMs - heavyRunAt < 600 * heavyLvl) {
        /* 墙钟停走（上一拍与这一拍读到同一毫秒：测试夹具把 Date.now 冻结成常量等）：窗口改按单调钟计。否则首个
         * 不低于 16ms 的拍之后差值恒为 0，退避窗永不到期、对账永久跳拍——协调器派发的 composer 与会话同步不进实例。墙钟在走时读数不会原地不动，行为逐字不变。 */
        if (nowMs !== heavyRunAt || perfMs() - heavyRunPerf < 600 * heavyLvl) return;
      }
      heavyRunAt = nowMs;
      heavyRunPerf = perfMs();
      var heavyT0 = perfMs();
      if (pid === "auto") {
        /* 兜底模式（主文档找不到带 pane 标记的输入框，shadow/iframe 场景）：沿用原
         * 单条查找链路（findComposer 含 deepFind 穿透），会话判定走 mine/pickCurrent */
        var el = wantedEl && wantedEl.isConnected ? wantedEl : findComposer();
        if (el && el !== composer) setComposer(el);
        else if (!el && composer && !composer.isConnected) setComposer(null);
        else if (el && el === composer && (!detRootEl || !detRootEl.isConnected)) detRootEl = findDetRoot();   // v177：同款窗口期补算
      } else {
        /* v61.1 多实例：composer 由协调器按 pane 派发（wantedEl），本层只对账——
         * 元素被 React 重建/pane 关闭时清绑，等下一轮协调器重新派发 */
        if (wantedEl && wantedEl.isConnected) {
          if (wantedEl !== composer) setComposer(wantedEl);
          /* v177：窗口期补算——setComposer 落在宿主「composer 已挂、data-session-id 未写」
           * 窗口时 detRootEl 为 null 且元素引用不变不再重进 setComposer，宿主补写属性后
           * det 统计行/富文本归属链会持续失效；这里按拍补算一次自愈。 */
          else if (!detRootEl || !detRootEl.isConnected) detRootEl = findDetRoot();
        } else if (composer) {
          setComposer(null);
        }
        var nextScope = readPaneScope(wantedEl, pendingSid, pid);
        var nextScopeStamp = JSON.stringify(nextScope);
        if (pendingSid !== instSid || nextScopeStamp !== scopeStamp) {
          cancelGitRefresh();
          instSid = pendingSid;
          scopeStamp = nextScopeStamp;
          /* v262：state.data 尚未就位（空渲染不再污染共享数据）时也按当前会话空渲染一遍
           * ——pickedSid/refreshWants（Git 首查路径上报）都依赖 render 跑一遍，旧行为靠
           * 被污染的 state.data（EMPTY 非 null）侥幸驱动，条件写后必须显式兜住。 */
          if (state.data || instSid) render(state.data || { session: {}, last_turn: {}, today: {}, context_window: 0 });
          publishPaneDemand();
        }
      }
      if (!composer && slot === 0) collectDiag();   // 一直找不到输入框的窗口：周期性写环境诊断（everMounted 门防覆盖）
      if (compactBarHidden()) {
        /* v146 精简模式：条常驻 body 且 display:none——挂载/几何/让位带全部停用。唯一职责
         * 是保条存活（chip 样式 <style> 与 ariaLive 随条，React 清 body 子树时补挂），
         * cardCache 照常维护（chips 的宿主查询面），让位带还原。 */
        if (!bar.isConnected || bar.parentElement !== document.body) document.body.appendChild(bar);
        if (curDisplay !== "none") { bar.style.display = "none"; curDisplay = "none"; }
        releasePads();
        cardMode = false;
      }
      if (composer) {
        if (!cardCache || !cardCache.isConnected) {
          var c = composerCardOf(composer);
          cardCache = c && c !== document.body ? c : null;
        }
        if (state.theme !== "pill" && composer.getAttribute && composer.getAttribute("data-testid") === "v4-composer-input") {
          var liveCard = composerCardOf(composer);
          if (liveCard && liveCard !== cardCache && liveCard !== document.body) cardCache = liveCard;
        }
        if (compactBarHidden()) {
          if (cardCache) nativeCtxVal = readNativeCtx(cardCache);   // v146：上下文窗口自动识别的备源照常刷新
        } else if (cardCache) {
        /* v80：优先挂输入卡片内部（工具行下）；无工具行回落 below-card 兜底 + 让位带 */
        cardMode = state.theme !== "pill" && mountInCard();
        if (state.theme === "pill") { bindPillSurface(); syncPillSurface(); }
        if (cardMode) releasePads();
        else if (!pillAboveActive) { mountBelowCard(); ensureCardPad(); }   // React 重渲染可能重建卡片/重置内联边距，对比后再补；药丸上方形态条在胶囊行槽内，挂载对账归 Tick，这里不抢
        nativeCtxVal = readNativeCtx(cardCache);
        } else if (cardMode) {
          mountBelowCard();
        }
      }
      enhanceCtxButton();   // v92：DOM 对账点（React 重渲染/按钮重建后兜回，幂等）
      enhanceQuotaChip();   // v96：额度 chip DOM 对账点（按钮重建/前插节点被挤走后兜回）
      enhanceModelPuller();   // v132：宿主设置页按钮 DOM 对账点（进设置页/React 重建后兜回，幂等）
      enhanceGitChip();     // v96：同点对账（React 重建工具行后重挂/位置兜回/紧凑态切换）
      syncMarketChip();     // v661：行情芯片 DOM 对账点（工具行 React 重建后兜回，幂等）
      enhancePromptBtn();   // v344：增强按钮 DOM 对账点（React 重建工具行/位置挤走后兜回）
      syncTpsChip();        // v146：速率 chip DOM 对账点（React 重建工具行/位置挤走后兜回；非精简主题内部门控摘除）
      if (typeof zuRcTick === "function") zuRcTick();     // v500：资源中心顶栏对账拍（内部 250ms 节流 + 24px 迟滞；typeof 守卫兼容切片沙箱）
      if (typeof syncSysmonChip === "function") syncSysmonChip();     // v356：系统状态 chip DOM 对账点（typeof 守卫兼容切片沙箱；非精简主题内部门控摘除）
      renderWorkflowCards();   // v332：工作流 run 卡 chip DOM 对账点（React 重建卡片后兜回；数据点在 render 尾部）
      renderRunningSubagentItems();   // v333：状态面板 Agents 行 chip DOM 对账点（React 高频重写 elapsed 后兜回）
      syncCompactionRows();   // v421：压缩分隔线标注 DOM 对账点（React 重渲染分隔线后兜回，幂等）
      syncCompactBtn();     // v105：弹层压缩按钮对账点（Observer 漏触发/节点移位后兜回）
      syncModelPeakBadges();   // v480：模型选择器倍率徽标对账点（弹层行 React 重建/复用换名后兜回，幂等）
      dedupBars();          // v169：同容器双条去重（Windows 最小化/还原双条，用户报告）
      if (state.data && pid === "auto") {
        var msid = typeof state.data.mine === "string" ? state.data.mine : null;
        var pSid;
        if (msid !== null) pSid = msid;   // mine 模式：泵会在会话切换时推新 payload，这里只需同步 pickedSid
        else {
          var pc = pickCurrent(state.data);
          pSid = pc ? (pc.sess ? pc.sess.sid : pc.want) : "";
        }
        if (pSid !== pickedSid) render(state.data);   // 切换了会话：立即按缓存 payload 重渲染
      }
      zuQueueAutorunTick();   // v582：队列卡住自动执行对账点（开关关/条件失配时内部即清零计时）
      var heavyCost = perfMs() - heavyT0;
      FATAL.heavyCost = Math.round(heavyCost);
      heavyLvl = heavyCost >= 16 ? Math.min(3, heavyLvl + 1) : 0;
    }
    if (typeof zuRcMarked === "function") heavy = zuRcMarked("heavy", heavy);   // v500：资源中心任务插桩（墙钟耗时，非 CPU；观测关闭时原样返回）
    /* v169 同容器双条去重（Windows 最小化/还原双条，用户报告）：窗口状态切换时宿主可能
     * 短暂保留旧视图副本/重建编辑框，协调器按 pane 键派发可能短暂出现两个实例、两根条
     * 落进同一张卡（或同为 body 兜底且矩形重叠）。规则：同一容器内可见 .zusage-root >1、
     * 或两根 body 兜底条矩形重叠过半时，data-zusage-slot 大的一根让位（hideBar 抑制，
     * 对手消失后自动解除）。拆分窗格各卡各条不受影响（按容器判定）。 */
    var dupSuppress = false;
    function barVisible(b) {
      if (!b || !b.isConnected) return false;
      var st = b.style;
      if (st.display === "none" || st.visibility === "hidden") return false;
      try { var cs = getComputedStyle(b); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.1) return false; } catch (e) { }
      var r = b.getBoundingClientRect();
      return r.width > 40 && r.height > 8;
    }
    function barSlot(b) { var v = parseInt(b.getAttribute && b.getAttribute("data-zusage-slot"), 10); return isNaN(v) ? 99 : v; }
    /* clean 分叉：药丸上方形态的条挂在原生胶囊行的槽里（05-pill-position 分片）——既不在卡片内也不在 body，
     * 它的容器就是这一行：行内其它条（陈旧实例副本）同样构成同容器对手。非上方形态返回 null。 */
    function dedupPillRow() {
      var pe = bar.parentElement;
      if (!pe || !pe.classList || typeof pe.classList.contains !== "function" || !pe.parentElement) return null;
      return pe.classList.contains("zu-pillpos-slot") ? pe.parentElement : null;
    }
    function dedupBars() {
      if (compactBarHidden()) { if (dupSuppress) { dupSuppress = false; } return; }
      var rival = null;
      try {
        var bars = [];
        var pillRow = dedupPillRow();   // clean 分叉：上方形态的容器（胶囊行）
        if (cardCache) {
          var kids = cardCache.querySelectorAll(".zusage-root");
          for (var i = 0; i < kids.length; i++) if (kids[i] !== bar && kids[i].isConnected) bars.push(kids[i]);
        }
        if (bar.parentElement === document.body) {
          document.querySelectorAll("body > .zusage-root").forEach(function (b) { if (b !== bar) bars.push(b); });
        } else if (pillRow && pillRow.querySelectorAll) {
          pillRow.querySelectorAll(".zusage-root").forEach(function (b) { if (b !== bar) bars.push(b); });
        }
        for (var j = 0; j < bars.length; j++) {
          var b = bars[j];
          var sameCard = (cardHost && b.parentElement === cardHost) || (!!pillRow && pillRow.contains(b));
          if (!sameCard && bar.parentElement === document.body) {
            var r1 = bar.getBoundingClientRect(), r2 = b.getBoundingClientRect();
            var ix = Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left));
            var iy = Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top));
            if (!(ix * iy > 0.5 * r1.width * r1.height && r2.height > 8)) continue;
          } else if (!sameCard) { continue; }
          if (barVisible(b)) { if (!rival || barSlot(b) < barSlot(rival)) rival = b; }   // 只被「可见的」对手压制；隐藏对手不构成冲突
        }
      } catch (e) { }
      if (rival && barSlot(rival) < barSlot(bar)) {
        if (!dupSuppress) { dupSuppress = true; hideBar(); }
        return;
      }
      if (dupSuppress) { dupSuppress = false; trackDirty = true; }   // v444：解除让位抑制后的下一帧复显，不等兜底节奏
    }
    function hideBar() {
      if (curDisplay !== "none") { bar.style.display = "none"; curDisplay = "none"; }
      if (typeof quotaFloatCache !== "undefined" && quotaFloatCache) hideQuotaFloat();
      clearPillClip();   // 条整体隐藏时内容裁剪一并解除（复显由 track 下一拍重写）
      /* v566：设置中心已改为应用视口独立居中窗口，不再锚定状态条——条临时隐藏（流式遮挡/切档/让位）
       * 不自动关闭设置窗；真实实例销毁由 dispose() 幂等关闭并释放遮罩与订阅。 */
      if (subPopOpen()) subPopClose(false, "bar-hidden");
      closeMore(false);   // v352：菜单挂 body 不随条隐藏，条隐时必须主动收（否则悬空在已消失的条上方）
      hideTip(true, "bar-hidden");   // 条面整体隐藏时 tooltip 必须跟着走（force 绕过总闸）
    }
    /* 超限气泡同步（track 每帧调）：位置贴条上沿、左缘对齐；条隐藏/超限解除/已关闭则藏。
     * exc 解除时复位 excGone，下次再超限会重新弹。display 切换与测量在同一同步块内
     * 完成后才绘制，无首帧闪位。 */
    function syncExcBubble() {
      var show = excOn && !excGone && curDisplay === "flex";
      if (!show) {
        if (!excOn) excGone = false;
        if (excBubble.style.display !== "none") excBubble.style.display = "none";
        return;
      }
      var sidStr = pickedSid || L("（未知）", "(unknown)");
      if (excSid.textContent !== sidStr) excSid.textContent = sidStr;
      if (excBubble.style.display !== "block") excBubble.style.display = "block";
      var br = bar.getBoundingClientRect();
      var r = excBubble.getBoundingClientRect();
      var left = Math.max(8, Math.round(Math.min(br.left, innerWidth - r.width - 8)));
      var top = Math.max(8, Math.round(br.top - r.height - 8));
      if (excBubble.style.left !== left + "px") excBubble.style.left = left + "px";
      if (excBubble.style.top !== top + "px") excBubble.style.top = top + "px";
    }
    /* 可见性判定（带卡片豁免）：输入框视觉卡片内部的装饰层（占位符/镜像/焦点层等）
     * 瞬时盖到输入框中心不算"被盖住"——逐帧严格判定会造成显示/隐藏来回横跳（闪烁）；
     * 设置页等真正的覆盖层不在卡片内，仍判为盖住。
     * 条外挂在输入框上方，不参与对输入框中心的遮挡（v12-v14 内嵌形态的自遮挡闪烁根因）。 */
    function coverOK(el) {
      var r = el.getBoundingClientRect();
      var rectKey = r.left + "," + r.top + "," + r.width + "," + r.height;
      var now = Date.now(), ch = coverCache.get(el);
      if (ch && ch.key === "c" && ch.rect === rectKey && now - ch.at < COVER_TTL) return ch.val;
      var val = cardHitOK(el, r);
      coverCache.set(el, { key: "c", rect: rectKey, val: val, at: now });
      return val;
    }
    function cardHitOK(el, r) {
      var hit;
      try { hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); } catch (e) { return true; }
      if (!hit) return false;
      if (hit === el || hit.contains(el) || el.contains(hit)) return true;
      if (cardCache && cardCache.contains(el) && cardCache.contains(hit)) return true;
      if (isOwnOverlay(hit)) return true;   // 自己的面板/气泡盖住输入框中心不算被盖（v40）
      return false;
    }
    /* 隐藏态诊断（v61）：条被判定不可见时周期性转储现场 —— body 直接子层的矩形/
     * pointer-events/透明度、elementFromPoint 命中链、幽灵子树判定与 body 的 pe 状态。
     * 定位"正常聊天窗口被误藏"类问题用；节流 4s，只写 __zusageDiag.hidden
     * （泵取回写 diag-<n>.json）。 */
    var lastHiddenDiagAt = 0;
    function elDesc(el) {
      if (!el) return String(el);
      var cls = el instanceof Element ? (el.getAttribute("class") || "") : "";
      return el.tagName + (el.id ? "#" + el.id : "") + (cls ? "." + String(cls).slice(0, 60) : "");
    }
    function diagHidden(r) {
      var now = Date.now();
      if (now - lastHiddenDiagAt < 4000) return;
      lastHiddenDiagAt = now;
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      var hit = null, chain = [], bodyPE = "";
      try {
        hit = document.elementFromPoint(cx, cy);
        chain = (document.elementsFromPoint(cx, cy) || []).slice(0, 8).map(elDesc);
        bodyPE = getComputedStyle(document.body).pointerEvents;
      } catch (e) { }
      var kids = [];
      try {
        var cs = document.body.children;
        for (var i = 0; i < cs.length; i++) {
          var el = cs[i], kr = el.getBoundingClientRect(), st = getComputedStyle(el);
          kids.push({
            el: elDesc(el),
            rect: [Math.round(kr.left), Math.round(kr.top), Math.round(kr.width), Math.round(kr.height)],
            pe: st.pointerEvents, op: st.opacity, vis: st.visibility, disp: st.display,
            covers: (kr.width >= 4 && kr.height >= 4 && cx >= kr.left && cx <= kr.right && cy >= kr.top && cy <= kr.bottom) ? 1 : 0,
          });
        }
      } catch (e) { }
      FATAL.hidden = {
        time: new Date().toISOString(),
        ghost: inGhostSubtree(composer),
        modal: modalOpen(),   // v62：模态弹窗判定（弹窗打开时条本就该收起，用于区分"误藏"与"应藏"）
        bodyPE: bodyPE,
        hit: elDesc(hit),
        chain: chain,
        composerCenter: [Math.round(cx), Math.round(cy)],
        composerRect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        bodyKids: kids,
      };
    }
    /* 分屏现场诊断（v61）：转储全部可见 textarea 的祖先链（含 data-* 属性）、全页
     * iframe 的矩形与 src、pane/layout 相关 localStorage 键——用于确认"pane → 工作区/
     * 会话"能否从 DOM 映射（多实例状态条的数据源设计依据）。随 mount 诊断每 5s 刷新。 */
    function diagPanes() {
      try {
        var composers = [];
        document.querySelectorAll(COMPOSER_SEL + ",textarea").forEach(function (ta) {
          if (!visible(ta)) return;
          var r = ta.getBoundingClientRect();
          if (r.top < innerHeight * 0.4) return;
          var sess = null, pane = null, tag = elDesc(ta);
          for (var p = ta; p && p !== document.body; p = p.parentElement) {
            if (sess === null && p.hasAttribute && p.hasAttribute("data-session-id")) sess = p.getAttribute("data-session-id");
            if (pane === null && p.hasAttribute && p.hasAttribute("data-pane-id")) pane = p.getAttribute("data-pane-id");
          }
          composers.push({ tag: tag, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], pane: pane, sess: sess });
        });
        var webviews = [];
        document.querySelectorAll("webview,iframe").forEach(function (fr) {
          var r = fr.getBoundingClientRect();
          webviews.push({ tag: fr.tagName, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], src: String(fr.src || "").slice(0, 130) });
        });
        var attrHits = [];
        document.querySelectorAll("[data-session],[data-session-id],[data-workspace],[data-workspace-path],[data-pane],[data-pane-id],[data-task-id]").forEach(function (el) {
          var parts = [el.tagName];
          for (var i = 0; i < el.attributes.length; i++) {
            var a = el.attributes[i];
            if (/^data-(session|workspace|pane|task)/i.test(a.name)) parts.push(a.name + "=" + String(a.value).slice(0, 60));
          }
          attrHits.push(parts.join(" "));
        });
        var lsPane = [];
        try {
          Object.keys(localStorage).forEach(function (k) {
            if (/pane|split|layout|last-session/i.test(k)) lsPane.push(k + " = " + String(localStorage.getItem(k)).slice(0, 160));
          });
        } catch (e) { }
        FATAL.panes = { time: new Date().toISOString(), composers: composers, webviews: webviews.slice(0, 10), attrHits: attrHits.slice(0, 30), lsPane: lsPane.slice(0, 20) };
      } catch (e) { FATAL.panes = { err: String((e && e.stack) || e) }; }
    }


    /* 窄宽度折叠：基于真实布局测量，而非字符数猜测。折叠序=zuBarFoldOrder 纯函数（低优先
     * 先收、同级按显示序靠右先收；system 与 speed rank=-1 排最后候选，极端挤压、普通候选
     * 收尽仍溢出时照样折叠——speed 是设计稿「固定（始终显示）」语义：有有效数据才渲染，
     * 不伪造 0）。宽/字号(含字族)/优先级签名+foldDirty 门控
     * 重算；每帧另测一次溢出（流式原地改字会变宽，签名探测不到）；恢复带 FOLD_HYS 迟滞带，
     * 阈值附近数字刷新不再整格反复翻转。 */
    var foldDirty = true, foldWidth = -1, foldMainW = -1, foldFont = "", foldPrioritySig = "", foldedKeys = "";
    var pillFoldKeys = "";   /* 药丸上方形态的行级折叠集（键签名）。与 default 档的 foldedKeys 分开记：那一套在药丸档
                              * 每帧会把本形态的标注清掉、还会关掉菜单（见 syncBarOverflow 开头） */
    var speedRoomOthers = 0;   // 窄档下其它格未折叠的自然宽（整条档位探针第三档量得；窄档真实空位判定用）
    var foldTrigger = true;
    var speedMinOn = false;   // 速度格「极窄」档（data-zu-speed-min，仅图标）是否在用：离开折叠态时的清理判据
    var FOLD_HYS = 24;   // 迟滞带（px）：进入折叠 ov>1；折叠态需 slack≥FOLD_HYS 才尝试回展
    var ZU_NARROW_REMEASURE_MS = 1000;   /* v728：窄宽探针低频复核间隔——条面重建后距上次测量不足它时不重测（见 trackOverflowPass），欠账由 250ms 网格复核到满它 */
    /* 药丸速度格档位：药丸条按内容定宽、没有窄宽状态机——速度格
     * 档位随卡片可用宽度升降：条宽触顶（被 max-width 钳住）即降一档（同帧量到不再触顶为止，最多
     * 两步），升一档所需的宽度增量加 24px 迟滞带装得下才升。档宽差按 em 计：宽裕→中等 3.4em（上界
     * 3.38em 在界面字号 13px）、中等→紧张 3.8em（上界 3.7em 在 11px）——中等/紧张档缩字号、宽裕档
     * 不缩，上界不在同一字号处。估计偏小会在「升档后触顶→再降档」
     * 间振荡，tests/overlay-speed-slot 锁定估计 ≥ 真实档宽差）；字号缓存 5s。只在药丸档 track 帧里
     * 调用（width 复用该帧已量的条宽，不新增读取）。 */
    var pillSpeedTier = 0, pillSpeedEmAt = 0, pillSpeedEm = 14;
    function zuPillSpeedTierSync(width, avail) {
      var now = Date.now(), w = width;
      if (now - pillSpeedEmAt > 5000) {
        pillSpeedEmAt = now;
        try { pillSpeedEm = parseFloat(getComputedStyle(bar).fontSize) || 14; } catch (e) { }
      }
      function pillApply(t) {
        pillSpeedTier = t;
        bar.classList.toggle("zu-speed-mid", t === 1);
        bar.classList.toggle("zu-speed-tight", t === 2);
      }
      if (pillSpeedTier < 2 && w >= avail - 0.5) {
        pillApply(pillSpeedTier + 1);
        w = bar.getBoundingClientRect().width;
        if (pillSpeedTier < 2 && w >= avail - 0.5) pillApply(pillSpeedTier + 1);
      } else {
        while (pillSpeedTier > 0 && w + (pillSpeedTier === 2 ? 3.8 : 3.4) * pillSpeedEm + 24 <= avail) {
          pillApply(pillSpeedTier - 1);
          w = bar.getBoundingClientRect().width;
        }
      }
    }
    /* ---------- 药丸上方形态的行级折叠（放不下时的最后一级） ----------
     * 非拆分态：让位梯子走到两行态（药丸独占一行）之后条仍宽过整行，才按优先级把格子折进「···」；
     * 拆分态：某个胶囊壳自己独占一行都放不下（壳被 max-width 钳住、内容被 overflow 裁掉）才折。
     * 折叠序＝zuBarFoldOrder（低优先先折、同级显示序靠右先折；system 与 speed 排最后，收尽仍溢出才轮到）；
     * 回展带迟滞：富余不足 FOLD_HYS 不试摊，试摊后放不下立即收回。
     * 只在测量拍（05 分片每 500ms 回调一次）与条面重建后调用，稳态帧零几何读取。 */
    function zuPillFoldCells() { return Array.prototype.slice.call(main.querySelectorAll(".it")); }
    function zuPillFoldVis(el) { return el.getAttribute("data-zu-folded") !== "1"; }
    /* 折下一格（折叠序里的第一个可见格）；没有可折的返回 false。注意 zuBarFoldOrder 返回的 i 是它收到的
     * 那个数组的下标——传进去的是过滤后的数组，取格子就要从同一个数组取。 */
    function zuPillFoldNext(cells) {
      var visCells = cells.filter(zuPillFoldVis);
      var cands = zuBarFoldOrder(visCells.map(function (c) { return c.dataset.zuKey || "system"; }), state.barPriority);
      for (var ci = 0; ci < cands.length; ci++) {
        var el = visCells[cands[ci].i];
        if (el && zuPillFoldVis(el)) { el.setAttribute("data-zu-folded", "1"); return true; }
      }
      return false;
    }
    function zuPillRowFold() {
      if (!pillAboveActive || state.theme !== "pill") return;
      var info = typeof zuPillPosInfo === "function" ? zuPillPosInfo(bar) : null;
      if (!info) return;
      var split = info.split, cells = zuPillFoldCells();
      if (!split && info.mode !== "wrap") {   /* 还没轮到这一级（形态刚从两行态展回等）：有残留就清掉 */
        if (cells.some(function (c) { return !zuPillFoldVis(c); })) { zuPillFoldClearCells(); zuPillFoldSync(zuPillFoldCells(), false); }
        return;
      }
      var row = info.row;
      if (!row || !row.isConnected || !row.clientWidth) return;
      var avail = row.clientWidth;
      try { var rcs = getComputedStyle(row); avail = row.clientWidth - (parseFloat(rcs.paddingLeft) || 0) - (parseFloat(rcs.paddingRight) || 0); } catch (eR) { }
      /* 要各自独自放得下的盒子：非拆分＝主区（两行态的条被整行宽钳住）；拆分＝每个胶囊壳 */
      var boxes = split ? Array.prototype.slice.call(main.querySelectorAll(":scope > .zu-pillpos-grp")) : [main];
      if (!boxes.length) return;
      /* 盒子溢出：scrollWidth 以 clientWidth 为下限，放得下时两者相等 */
      function over() { for (var i = 0; i < boxes.length; i++) if (boxes[i].scrollWidth - boxes[i].clientWidth > 1) return true; return false; }
      /* 试摊的迟滞：看试摊后那个盒子（非拆分＝整条、拆分＝壳）的宽 + FOLD_HYS 是否仍不超过整行。非拆分量不出
       * 「主区宽 − 内容宽」这种空位：两行态的条按内容收缩，主区只比内容宽出分隔线外边距那点零头（随可见分隔线
       * 条数变，格子少的条只有十来像素），永远凑不够迟滞带——折进去的格子就再也展不回来 */
      function slackOk(box) {
        return box.getBoundingClientRect().width + FOLD_HYS <= avail;
      }
      var guard = 0;
      while (over() && guard++ <= cells.length && zuPillFoldNext(cells)) { }
      if (!over()) {
        var hidCells = cells.filter(function (c) { return !zuPillFoldVis(c); });   /* 同上：下标对着这个数组取 */
        var backs = zuBarFoldOrder(hidCells.map(function (c) { return c.dataset.zuKey || "system"; }), state.barPriority);
        for (var bi = backs.length - 1; bi >= 0; bi--) {
          var el2 = hidCells[backs[bi].i];
          if (!el2 || zuPillFoldVis(el2)) continue;
          el2.setAttribute("data-zu-folded", "0");
          if (over() || !slackOk(split ? el2.parentElement : bar)) { el2.setAttribute("data-zu-folded", "1"); break; }
        }
      }
      zuPillFoldSync(cells, split);
      /* 「···」住进末壳后那一壳宽了一截，可能反而溢出：再折一格 */
      if (over() && zuPillFoldNext(cells)) zuPillFoldSync(cells, split);
    }
    /* 折叠后的收尾：分隔线只留两个可见格之间的那几条（逐容器判，同 default 档口径）、「···」的显隐与计数、
     * 折叠集签名变了就关菜单并收走悬停提示、给 05 分片上 / 松形态锁。 */
    function zuPillFoldSync(cells, split) {
      var conts = split ? Array.prototype.slice.call(main.querySelectorAll(":scope > .zu-pillpos-grp")) : [main];
      for (var ci = 0; ci < conts.length; ci++) {
        var kids = conts[ci].children, last = null, pend = [], k, p;
        for (k = 0; k < kids.length; k++) {
          var el = kids[k];
          if (!(el.classList && el.classList.contains("it"))) {
            if (el.classList && el.classList.contains("sep")) pend.push(el);
            continue;
          }
          if (!zuPillFoldVis(el)) continue;
          for (p = 0; p < pend.length; p++) { if (pend[p].getAttribute("data-zu-folded") !== (last ? "0" : "1")) pend[p].setAttribute("data-zu-folded", last ? "0" : "1"); }
          pend.length = 0;
          last = el;
        }
        for (p = 0; p < pend.length; p++) if (pend[p].getAttribute("data-zu-folded") !== "1") pend[p].setAttribute("data-zu-folded", "1");
      }
      var hidden = cells.filter(function (c) { return !zuPillFoldVis(c); });
      var sig = hidden.map(function (c) { return c.dataset.zuKey || ""; }).join("|");
      if (moreButton.dataset.zuVisible !== (hidden.length ? "1" : "0")) moreButton.dataset.zuVisible = hidden.length ? "1" : "0";
      var cnt = moreButton.querySelector(".zu-more-count"), wantCnt = hidden.length ? String(hidden.length) : "";
      if (cnt && cnt.textContent !== wantCnt) cnt.textContent = wantCnt;
      moreButton.setAttribute("aria-label", hidden.length ? L("查看更多状态，已折叠 ", "More status items (") + hidden.length + (state.lang === "en" ? ")" : "") : L("查看更多状态", "More status items"));
      if (sig !== pillFoldKeys) {
        pillFoldKeys = sig;
        closeMore(false);
        if (tipFor && tipFor.closest && main.contains(tipFor) && tipFor.dataset && tipFor.dataset.zuFolded === "1") hideTip(true, "bar-hidden");
      }
      if (!hidden.length) closeMore(false);
      if (typeof zuPillPosSetFoldLock === "function") zuPillPosSetFoldLock(bar, !split && !!hidden.length);
      if (hidden.length) zuPillMoreHome();
      else if (moreButton.parentElement !== bar) {   /* 没有折叠项：「···」回条内原位（壳里的隐藏节点会扰 :last-child 规则） */
        var gM = bar.querySelector(".zu-gear"), liveM = bar.querySelector(".zu-sr-only");
        bar.insertBefore(moreButton, (gM && gM.parentElement === bar) ? gM : liveM);
      }
      if (morePanel.classList.contains("open")) moreEntriesRefresh();
    }
    /* 清掉全部折叠标注，「···」回条内原位（主区之后、齿轮之前）。 */
    function zuPillFoldClearCells() {
      var cells = zuPillFoldCells(), seps = main.querySelectorAll(".sep"), i;
      for (i = 0; i < cells.length; i++) if (cells[i].getAttribute("data-zu-folded") !== null) cells[i].removeAttribute("data-zu-folded");
      for (i = 0; i < seps.length; i++) if (seps[i].getAttribute("data-zu-folded") !== null) seps[i].removeAttribute("data-zu-folded");
      if (moreButton.parentElement !== bar) {
        var g = bar.querySelector(".zu-gear"), live = bar.querySelector(".zu-sr-only");
        bar.insertBefore(moreButton, (g && g.parentElement === bar) ? g : live);
      }
    }
    /* 「···」的住处：拆分态且可见时住进末壳（独立子项会被原生行当成裸按钮排在胶囊外）；其余时候在条内
     * 主区之后（05 分片 Teardown 归位）。 */
    function zuPillMoreHome() {
      if (moreButton.dataset.zuVisible !== "1") return;
      if (!(typeof zuPillSplitIsApplied === "function" && zuPillSplitIsApplied(bar))) return;
      var shells = main.querySelectorAll(":scope > .zu-pillpos-grp"), last = shells[shells.length - 1];
      if (last && moreButton.parentElement !== last) last.appendChild(moreButton);
    }
    /* 每帧（上方形态）：「···」归位；菜单开着时保鲜与跟随（上方形态下溢出对账段让路，没人替它做）。 */
    function zuPillFoldFrame() {
      zuPillMoreHome();
      if (morePanel.classList.contains("open")) { moreEntriesRefresh(); barMorePosition(); }
    }
    /* 离开上方形态（退回下方 / 切档 / 销毁）：清掉行级折叠，「···」回条内原位。幂等，稳态帧只有指针读。 */
    function zuPillRowFoldLeave() {
      if (!pillFoldKeys && moreButton.parentElement === bar) return;
      zuPillFoldClearCells();
      zuPillFoldSync(zuPillFoldCells(), false);
    }
    /* 条面重建后的同拍恢复：按折叠集（键签名）给新格子补回标注并收尾，不等下一个测量拍（会闪一拍未折叠的
     * 溢出）。没有折叠集时是空操作。 */
    function zuPillRowFoldAfterRender() {
      if (!pillFoldKeys || !pillAboveActive) return;
      var want = pillFoldKeys.split("|"), cells = zuPillFoldCells();
      for (var i = 0; i < cells.length; i++) {
        var k = cells[i].dataset ? (cells[i].dataset.zuKey || "") : "";
        if (want.indexOf(k) >= 0) cells[i].setAttribute("data-zu-folded", "1");
        else if (!zuPillFoldVis(cells[i])) cells[i].setAttribute("data-zu-folded", "0");
      }
      zuPillFoldSync(cells, typeof zuPillSplitIsApplied === "function" && zuPillSplitIsApplied(bar));
    }
    function barMorePosition() {
      if (!morePanel.classList.contains("open")) return;
      var a = moreButton.getBoundingClientRect(), h = morePanel.offsetHeight, w = morePanel.offsetWidth;
      var left = Math.round(Math.max(8, Math.min(a.right - w, innerWidth - w - 8)));
      var top = Math.round(Math.max(8, a.top - h - 7));
      /* 写前比较：菜单开着时每帧调用，同值跳写打断「读布局→写样式→再读」的强制重排链 */
      if (morePanel.style.left !== left + "px") morePanel.style.left = left + "px";
      if (morePanel.style.top !== top + "px") morePanel.style.top = top + "px";
    }
    function closeMore(restoreFocus) {
      if (!morePanel.classList.contains("open")) return;   // 关态早退：非 default 档每帧调用不再产生同值 DOM 写
      morePanel.classList.remove("open");
      moreButton.setAttribute("aria-expanded", "false");
      if (restoreFocus && moreButton.focus) moreButton.focus();
    }
    /* 菜单项实时值：速度格面是精简文案（标签+数值），完整状态词在 data-zu-full；
     * 其余格无该属性回退 textContent。两处同步点内联同一表达式（切片夹具按函数锚点提取，勿抽成外部助手）。 */
    function moreEntriesSync() {
      var list = Array.prototype.filter.call(main.querySelectorAll(":scope > .it, .zu-pillpos-grp > .it"), function (el) {   /* 拆分态的格子住在胶囊壳里 */
        return el.dataset.zuFolded === "1";
      });
      morePanel.__zuSig = list.map(function (el) { return el.dataset.zuKey || ""; }).join("|");
      morePanel.innerHTML = '<div class="zu-more-title">' + L("已折叠项目", "Collapsed items") + ' (' + list.length + ')</div>';
      list.forEach(function (el) {
        var button = document.createElement("button");
        button.type = "button"; button.className = "zu-more-option";
        button.setAttribute("role", "menuitem");
        var key = el.dataset.zuKey || "";
        button.dataset.zuKey = key;
        var icon = el.querySelector("svg");
        if (icon) button.appendChild(icon.cloneNode(true));
        var name = document.createElement("span");
        name.className = "zu-more-name";
        var t = ZU_BAR_TITLES[key];
        name.textContent = t ? L(t[0], t[1]) : (key === "system" ? L("状态徽标", "Status badge") : key);
        button.appendChild(name);
        var value = document.createElement("span");
        value.className = "zu-more-value";
        value.textContent = (el.dataset && el.dataset.zuFull) || (el.textContent || "").trim();
        button.appendChild(value);
        button.__zuCell = el;   // 活格引用：点击/刷新按 key 现查活格（菜单打开期间条面会被数据泵重建）
        button.__tip = el.__tip;   // 兜底快照：活格查不到时仍有内容可弹
        morePanel.appendChild(button);
      });
    }
    /* 菜单开着时原地同步数值与 __tip（textContent/属性写，不 innerHTML、不抢焦点）——
     * 折叠项在菜单里跟条面同拍保鲜，点击弹出的 tooltip 不再是打开瞬间的静态值。 */
    function moreEntriesRefresh() {
      if (!morePanel.classList.contains("open")) return;
      var options = morePanel.querySelectorAll(".zu-more-option");
      if (!options.length) { moreEntriesSync(); return; }
      var sig = Array.prototype.map.call(options, function (b) { return b.dataset.zuKey || ""; }).join("|");
      if (sig !== morePanel.__zuSig) { moreEntriesSync(); return; }   // 折叠集变了：签名分支已关菜单，重建兜底
      Array.prototype.forEach.call(options, function (b) {
        var el = b.__zuCell;
        if (!el || !el.isConnected) {   // 数据泵重建后旧格断连：按 key 重查活格
          el = main.querySelector('.it[data-zu-key="' + (b.dataset.zuKey || "") + '"]') || null;
          b.__zuCell = el;
          if (!el) return;
        }
        if (el.dataset.zuFolded !== "1") return;
        var value = b.querySelector(".zu-more-value");
        if (value) {
          var v = (el.dataset && el.dataset.zuFull) || (el.textContent || "").trim();
          if (value.textContent !== v) value.textContent = v;
        }
        if (b.__tip !== el.__tip) b.__tip = el.__tip;
      });
    }
    /* 条面内容宽（statusbar-layout.md（git 历史）「真实布局测量」的补充 定案）：
     * .zu-main 用 space-between 摊开子项，scrollWidth 以 clientWidth 为下限——非溢出态恒等于
     * clientWidth（宿主实测：内容 151px 装进 300px 容器 scrollWidth=300），「富余 ≥FOLD_HYS 才回展」
     * 的判据因此从未成立：折叠循环每轮多折一格，折叠态的逐帧回展触发器是死分支。这里按可见子项
     * 宽度和计内容宽（可小于容器）。只在折叠重算与「已折叠且未溢出」的逐帧探测里调用，不进常规
     * 逐帧路径；折叠格 display:none 宽度为 0，另按 data-zu-folded 跳过。 */
    function zuBarContentWidth() {
      var kids = main.children, w = 0, n = 0;
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].dataset && kids[i].dataset.zuFolded === "1") continue;
        var cw = kids[i].getBoundingClientRect().width;
        if (cw > 0) { w += cw; n++; }
      }
      return w + Math.max(0, n - 1);   // .zu-main gap:1px
    }
    /* 上游 Quota Monitor R2 起，「···」的显隐标记（data-zu-visible）只经 csMoreVisible 一处改写，折叠族四处调用。
     * 定义随上游输入框药丸布局分片族交付，分叉不带那一族（改造表 #19），但折叠家具（··· 按钮、折叠集、焦点语义）
     * 与上游同构——按分叉 DOM 移植本函数（上游版本里的 cs 盒级欠焦恢复没有分叉对应物，略）。 */
    function csHoldsFocus(el) {
      try { var ae = document.activeElement; return !!ae && ae !== document.body && (ae === el || (typeof el.contains === "function" && el.contains(ae))); } catch (e) { return false; }
    }
    function csMoreVisible(v) {
      if (!moreButton) return;
      if (moreButton.dataset.zuVisible !== v) moreButton.dataset.zuVisible = v;
    }
    function syncBarOverflow() {
      /* 折叠只在 default 且窄宽已到 shrink===2（次要已藏）仍溢出时接管；其余档位清折叠态。
       * 注意不可在此摘 zu-clip：shrink<2 时无溢出本就无标注，shrink===2 的横滚渐隐由
       * 窄宽块（本函数之前）维护，折叠收敛后的修正走尾部 clipNow toggle。 */
      if (state.theme !== "default" || shrink !== 2) {
        /* 药丸上方形态的行级折叠在位时本段整段让路：它的折叠集与「···」由 zuPillRowFold 一族自己管
         * （这里每帧清标注、关菜单，会把那一套打掉） */
        if (typeof pillFoldKeys !== "undefined" && pillFoldKeys) { foldTrigger = false; return; }
        csMoreVisible("0");
        if (foldDirty || foldedKeys || speedMinOn) {
          main.querySelectorAll("[data-zu-folded]").forEach(function (el) { el.removeAttribute("data-zu-folded"); });
          main.querySelectorAll("[data-zu-endlead]").forEach(function (el) { el.removeAttribute("data-zu-endlead"); });
          if (speedMinOn) { main.querySelectorAll("[data-zu-speed-min]").forEach(function (el) { delete el.dataset.zuSpeedMin; }); speedMinOn = false; }
          foldedKeys = "";
          foldDirty = false;
        }
        closeMore(false);
        foldTrigger = false;   // 门槛态重置触发器：否则从门槛态进 narrow 档后探针恒等初值，折叠永不评估（实机实证）
        return;
      }
      var cs = getComputedStyle(main);
      var width = bar.clientWidth;
      var font = cs.fontSize + "/" + cs.fontFamily;   // 字族切换不改 fontSize 但变项宽，一并进签名
      var prioritySig = JSON.stringify(state.barPriority);
      /* 门口同时记 .zu-main 自身宽度：折叠判据的容器是它（条宽不变而 main 可用宽变化时也要重算） */
      var mainW = main.clientWidth;
      if (!foldDirty && width === foldWidth && mainW === foldMainW && font === foldFont && prioritySig === foldPrioritySig) {
        /* 内容宽探测（带迟滞的双向触发器）：流式原地改字/宽度跳变不触发重建，签名不变但
         * 折叠需求可能已变。展开态 ov>1 即触发折叠；折叠态 slack≥FOLD_HYS 才触发回展尝试
         * ——单向「当前是否溢出」探针是错的：从「已折叠且刚好装下」直接变宽的状态不经过
         * 溢出态，探针永不翻转，折叠集冻结（pill 夹具实证）。每帧一次 scrollWidth 读，
         * 与 base track 同款成本。 */
        var ovNow = main.scrollWidth - mainW;
        if (foldedKeys && ovNow <= 1) ovNow = zuBarContentWidth() - mainW;   // 折叠且未溢出：取真实内容宽（富余可为负；scrollWidth 以 clientWidth 为下限量不出）
        var trigger = foldedKeys ? ovNow <= 1 - FOLD_HYS : ovNow > 1;
        if (trigger !== foldTrigger) { foldDirty = true; foldTrigger = trigger; }
        else { barMorePosition(); return; }
      }
      foldDirty = false; foldWidth = width; foldMainW = mainW; foldFont = font; foldPrioritySig = prioritySig;
      var rows = Array.prototype.slice.call(main.querySelectorAll(":scope > .it"));
      var separators = Array.prototype.slice.call(main.querySelectorAll(":scope > .sep"));
      rows.forEach(function (el) { el.dataset.zuFolded = "0"; delete el.dataset.zuEndlead; });   // data-zu-endlead（CSS/清理同名；曾误写驼峰 zuEndLead 生成 data-zu-end-lead 永不匹配）
      rows.forEach(function (el) { if (el.dataset.zuSpeedMin === "1") delete el.dataset.zuSpeedMin; });   // 速度格极窄档随折叠集每轮从头重算
      speedMinOn = false;
      separators.forEach(function (el) { el.dataset.zuFolded = "0"; });
      csMoreVisible("0");
      function syncSeparators() {
        separators.forEach(function (el) { el.dataset.zuFolded = "1"; });
        var previous = null;
        rows.forEach(function (el) {
          if (el.dataset.zuFolded === "1") return;
          if (previous) {
            var between = previous.nextElementSibling;
            while (between && between !== el) {
              if (between.classList.contains("sep")) { between.dataset.zuFolded = "0"; break; }
              between = between.nextElementSibling;
            }
          }
          previous = el;
        });
      }
      var candidates = zuBarFoldOrder(rows.map(function (el) { return el.dataset.zuKey || "system"; }), state.barPriority)
        .map(function (c) { return { el: rows[c.i] }; });
      var fi = 0;
      if (zuBarContentWidth() > main.clientWidth + 1) {
        csMoreVisible("1");
        for (; fi < candidates.length && zuBarContentWidth() > main.clientWidth + 1; fi++) {
          /* 速度格稳定占位：轮到速度格先降「极窄」（仅图标）
           * 再判溢出——装得下就停在这一步，仍溢出才折叠。固定语义的最后一步保留。 */
          var foldEl = candidates[fi].el;
          if (foldEl.dataset.zuKey === "speed" && foldEl.dataset.zuSpeedMin !== "1") {
            foldEl.dataset.zuSpeedMin = "1"; speedMinOn = true;
            if (zuBarContentWidth() <= main.clientWidth + 1) break;
          }
          foldEl.dataset.zuFolded = "1";
          syncSeparators();
        }
        /* 迟滞恢复：折叠到刚好 fit 后，富余 ≥FOLD_HYS 才回展一格——进入折叠 ov>1、
         * 退出需 slack≥FOLD_HYS，与旧 v66 收缩迟滞(+12/-120)同构的折叠版等价物。
         * 速度格极窄不在这里回展：降极窄的前提是完整宽溢出，同一轮里「解除后富余够」
         * 不可达；变宽后的解除靠每轮开头的清空（上方 rows.forEach）从头重算。 */
        while (fi < candidates.length) {
          var backEl = candidates[fi].el;
          backEl.dataset.zuFolded = "0";
          syncSeparators();
          if (zuBarContentWidth() <= main.clientWidth + 1 - FOLD_HYS) fi++;
          else { backEl.dataset.zuFolded = "1"; syncSeparators(); break; }
        }
      }
      speedMinOn = rows.some(function (el) { return el.dataset.zuSpeedMin === "1"; });
      syncSeparators();
      var hidden = rows.filter(function (el) { return el.dataset.zuFolded === "1"; });
      csMoreVisible(hidden.length ? "1" : "0");
      moreButton.querySelector(".zu-more-count").textContent = hidden.length ? String(hidden.length) : "";
      moreButton.setAttribute("aria-label", L("查看更多状态，已折叠 ", "More status items (") + hidden.length + (state.lang === "en" ? ")" : ""));
      /* 居右对齐：首格被折叠时 ：first-child 的 auto margin 落在隐藏格失效，剩余格会被
       * space-between 摊满整条——把 endlead 挪到第一个可见格接管右聚拢（规则见 06 分片）。 */
      if (state.barJust === "end") {
        for (var vi = 0; vi < rows.length; vi++) {
          if (rows[vi].dataset.zuFolded !== "1") { rows[vi].dataset.zuEndlead = "1"; break; }
        }
      }
      var signature = hidden.map(function (el) { return el.dataset.zuKey || ""; }).join("|");
      if (signature !== foldedKeys) {
        foldedKeys = signature;
        closeMore(false);
        if (tipFor && tipFor.closest && ((main.contains(tipFor) && tipFor.dataset.zuFolded === "1") ||
            (tipFor === moreButton && !hidden.length))) hideTip(true, "bar-hidden");   // 含零矩形锚：折叠集清空后 ⋯ 按钮隐藏
      }
      if (!hidden.length) closeMore(false);
      var ovEnd = main.scrollWidth - main.clientWidth;
      /* 触发器基线与逐帧探测同口径：折叠态按内容宽取富余（否则基线恒 false、逐帧恒 true，每帧重算） */
      foldTrigger = foldedKeys ? zuBarContentWidth() - main.clientWidth <= 1 - FOLD_HYS : ovEnd > 1;
      main.classList.toggle("zu-clip", ovEnd > 1);
      /* 打开的菜单不能每次数字刷新都 innerHTML 重建：会抢走焦点；原地同步数值即可。 */
      if (morePanel.classList.contains("open")) moreEntriesRefresh();
      barMorePosition();
    }
    /* 溢出对账段（specs/perf-lag-reduction.md 规则 19 信号驱动批）：窄宽三档探针、zu-clip 渐隐标注与
     * v352 折叠对账合并为每趟唯一的一个读-写对账段。内嵌形态由 track 的 TRACK_OV_MS 门节流（至多
     * 250ms 一次，错过的信号经 trackOvPending 由轻量帧补账）；悬浮/药丸形态每帧调用（内层 250ms
     * narrowCheckAt 只节流探针重测，窄宽状态机判定照旧逐帧）。显隐判定不在此段——它随几何段信号走。 */
    function trackOverflowPass(trackNow) {
      /* 节流基线只在「本段真会对账」时推进：default 档量不出容器宽（main.clientWidth 不可用）时
       * 不推进——旧实现的窄宽块由 narrowCheckAt 自节流，此处保持同款「跑不了就下次照常跑」。 */
      if (state.theme !== "default" || main.clientWidth > 0) trackOvAt = trackNow;
      /* 用脱离布局的副本量完整/紧凑自然宽度，避免 space-between 或宿主 flex
       * 把分配到的空白误算为内容宽度。不改真实条面。
       * 两道 250ms 门共用本帧的同一个时刻：narrowCheckAt 与上面的 trackOvAt 都记 trackNow，不另取
       * Date.now()——几何段走到这里之前先花掉 1~15ms，两个时间戳一旦相差 δ，届满补账帧恰落在
       * [trackOvAt+250, narrowCheckAt+250) 窗口时会被对账门放行、又被这道探针门判未到期而跳过档位
       * 状态机，欠账却已销，这次尺寸信号就此丢失（specs/perf-lag-reduction.md 规则 19）。 */
      if (state.theme === "default" && main.clientWidth > 0 && (trackNow < narrowCheckAt || trackNow - narrowCheckAt >= 250)) {
        narrowCheckAt = trackNow;
        var mainStyle = getComputedStyle(main);
        /* v728 按需重测。原实现以「条面 innerHTML 去掉速度格面」的串做测量签名：流式期文字每刷新一次签名就变，
         * 于是每 250ms 插三个克隆并强制布局一次（真机 trace 里 track 强制重排的主要来源）。档位只取决于各格
         * 自然宽，需要新测量的只有四种情形：
         *   ① 还没有测量值（首拍 / 换主题后作废）；② 字体或对齐变了（宽度整体漂移）；
         *   ③ 当前不在窄档而真实条面已溢出（格 flex:0 0 auto 不收缩，放不下必然体现在 scrollWidth）——
         *      立即量紧凑/窄档宽来决定降档；窄档下的溢出是常态（由折叠段接管），不触发重测；
         *   ④ 距上次测量已满 ZU_NARROW_REMEASURE_MS 且条面内容自上次测量后变过（内容签名见下）：低频复核，
         *      兜住条面重建与各格原地改字（额度 / 系统状态 / Git 等 chip 不经条面重建）。恢复到更宽档位本就
         *      带 +24px 迟滞，晚 ≤1s 不可感。内容没变就不测：悬浮形态逐帧对账，无条件到期会让静止的条每秒
         *      插三个克隆并强制布局一次，永不收敛（v728 回归，v755 收口）；字体仍在加载时照旧到期复核
         *      （字宽随字体就绪整体漂移，签名与 fontKey 都看不到）。
         * 内容签名 = 条面各直接子项（速度格除外）的类名与文字：不读几何、不序列化 innerHTML。速度格面文字与测量
         * 触发解耦的 v728 契约不变（探针按占位文案量，档位与走字无关）；类名入签名是为了分隔符显隐、格面换类
         * 这类不改字的宽度变化。
         * 条面自上次测量后内容变过而当拍不能测（距上次测量不足 1s）→ 记欠账 trackOvPending，由 250ms 网格
         * 复核到满 1s 再测，一次性内容变化不丢。前提：各格自然宽只随文字、类名与条面重建变化——新增「不改字、
         * 不改直接子项类名」的原地改宽写法时，须同步扩这里的签名。内嵌形态的原地改字不置脏，随下一信号帧发现。 */
        var fontKey = mainStyle.font + "|" + mainStyle.letterSpacing + "|" + mainStyle.fontVariantNumeric + "|" + state.barJust;
        var ovNow0 = shrink < 2 && main.scrollWidth - main.clientWidth > 1;
        var contentSig = "", kids = main.children || [];
        for (var ki = 0; ki < kids.length; ki++) {
          var kid = kids[ki];
          if (kid.classList && kid.classList.contains("zu-speed")) continue;
          contentSig += "\u0001" + kid.className + "\u0002" + kid.textContent;
        }
        var contentStale = barRebuildSeq !== narrowRebuildSeq || contentSig !== narrowSig;
        var fontsLoading = !!(document.fonts && document.fonts.status !== "loaded");
        /* 时钟回拨：距上次测量的差为负一律视为到期（与 trackAt 守卫同口径；对账门 trackOvAt、探针门 narrowCheckAt
         * 的 v728 同款处理见上），不让欠账滞留到时钟追回 */
        if (!narrowWidths || fontKey !== narrowFontKey || ovNow0 || trackNow < narrowMeasureAt ||
            (trackNow - narrowMeasureAt >= ZU_NARROW_REMEASURE_MS && (contentStale || fontsLoading))) {
          /* v757：探针挂进常驻容器 probeHost（06 分片随实例创建），不再挂 bar.parentElement。探针是条面的克隆、必须进
           * 文档才量得出宽：挂在宿主主区域容器里每插一次整棵主区域重算样式（真机 trace：可见期 40 秒 52 次测量，
           * 每次强制重算 300～1400 个元素，是可见期最大的单项开销）；直接挂 body 则是移除后 body 的全部子树在下一帧
           * 重算（成本只是被推迟）。挂进常驻容器后一次测量全程 5～10ms，三种挂法量出的宽度逐格相等（同机 A/B）。
           * 切片沙箱 / 容器不可用时退回原挂法，行为与此前一致。 */
          var probeHostEl = typeof probeHost !== "undefined" ? probeHost : null;
          if (probeHostEl && !probeHostEl.isConnected && document.body) { try { document.body.appendChild(probeHostEl); } catch (eH) { } }   // 被外部摘掉：挂回去
          var probeMount = (probeHostEl && probeHostEl.isConnected) ? probeHostEl : bar.parentElement;
          /* 三档各带终态类的一次性探针：三个克隆先全部构建并插入，再统一读取——每次重测至多一次
           * 强制布局（旧实现写→读→写→读→写→读至少三次）。窄档与真实布局同形（zu-tight+zu-narrow）。 */
          var zuProbeClone = function (cls, cls2) {
            var probe = document.createElement("div");
            probe.className = bar.className;
            probe.classList.remove("zu-narrow", "zu-tight", "zu-in", "zu-just-end", "zu-speed-mid", "zu-speed-tight", "zu-sp-roomy");
            if (cls) probe.classList.add(cls);
            if (cls2) probe.classList.add(cls2);
            probe.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden;pointer-events:none;width:max-content;min-width:0;max-width:none";
            probe.style.fontFamily = mainStyle.fontFamily;
            probe.style.fontSize = mainStyle.fontSize;
            var probeMain = main.cloneNode(true);
            /* 探针量的是「未折叠自然宽」：克隆里的 data-zu-folded 会命中 06 的 display:none
             * 规则把已折叠格量成 0 宽，shrink 档据此误判「完整宽装得下」→ 反复展/折叠
             * 以约 2Hz 震荡（v352 探针写于折叠机制之前，串联时未教它剥折叠态）。 */
            probeMain.querySelectorAll("[data-zu-folded]").forEach(function (el) { el.removeAttribute("data-zu-folded"); });
            /* 同理剥速度格极窄档：折叠段内写入的 data-zu-speed-min 若被探针量到，自然宽会随
             * 档位反转（极窄装得下→离开折叠→恢复全宽→又溢出），与 v357 同款震荡环 */
            probeMain.querySelectorAll("[data-zu-speed-min]").forEach(function (el) { el.removeAttribute("data-zu-speed-min"); });
            /* 完成态紧凑占位：完成态的空标签会让速度格按 7.2em 下限量，整条会随
             * 「当前是不是完成态」升降档（一轮对话里反复切）。副本里给空标签填占位文字，恒按有状态词的档位占位量。 */
            var probeSpLabel = probeMain.querySelector(".it.zu-speed>.zu-live>.zu-sp-label");
            if (probeSpLabel && !probeSpLabel.textContent) probeSpLabel.textContent = "占位";
            probeMain.classList.remove("zu-clip", "zu-clip-left");
            probeMain.style.cssText = "width:max-content;min-width:max-content;flex:none;overflow:visible";
            /* v356 修复（用户实报「开启系统状态后整条抖动」）：format:"auto" 的系统状态面随
             * 档位切换（探针档位钩子换面）会改变探针测量的对象本身——full↔compact 面宽差
             * 大于迟滞带宽，档位↔面宽互相反转成震荡环。探针副本内把系统状态格固定为 full
             * 面（auto 的最宽形态）做保守判定：档位只由「假定 sysmon 占满宽」决定，切档后
             * 窄面变宽不再反馈进测量，环断；探针恒按 full 口径量，v728 起换面本身不再触发重测，full 口径
             * 下 narrowWidths 恒定、判定收敛不再切档。 */
            var probeSys = probeMain.querySelector('.it[data-zu-key="sysmon"]');
            if (probeSys) { try { probeSys.innerHTML = sysmonFaceHtml(state.sysmonCfg, sysFrame, "full"); } catch (eProbe) { } }
            probe.appendChild(probeMain);
            return { wrap: probe, main: probeMain };
          };
          /* v757：继承抄写。容器在 body 下，探针不再继承条面的祖先。外壳带着条的类名（条根规则自带的字体 / 令牌照常生效），
           * 这里只补「外壳在容器里实际算出的」与条面不同的那几项：影响文字宽度的可继承属性（字重 / 字距 / 字体特性……）、
           * 自定义属性（宿主字号令牌 --ui-font-size 若定义在比 body 更深的祖先上，格面字号会走回退值、档位判错），以及
           * lang（影响中日韩字形回退）。外壳此时已在容器里，直接拿它的计算样式比；当前宿主一笔不抄。
           * 先比后读宽度：没有差异时不多出一次样式计算，有差异时读到的是补齐后的宽。
           * 属性名一律写 CSS 的连字符形式：CSSStyleDeclaration 的 getPropertyValue 对非自定义属性名先整体转小写再查、
           * setProperty 不认带大写字母的属性名——驼峰写法两头都是空操作、不报错（真实浏览器实测踩到；桩不照 CSSOM 写就查不出）。 */
          var zuProbeInherit = function (wraps) {
            var inherit = ["font-weight", "font-style", "font-stretch", "font-variant-caps", "font-variant-numeric", "font-variant-ligatures",
              "font-variant-east-asian", "font-variant-position", "font-variant-emoji", "font-feature-settings", "font-kerning", "font-optical-sizing",
              "font-variation-settings", "font-palette", "letter-spacing", "word-spacing", "text-transform", "font-synthesis", "font-synthesis-weight",
              "font-synthesis-style", "font-synthesis-small-caps", "text-rendering", "text-autospace", "text-spacing-trim", "direction",
              "word-break", "overflow-wrap", "line-break", "hyphens", "writing-mode", "tab-size", "text-wrap"];   // 后七项管换行与制表宽：条面格现在都是 nowrap，先比后抄、一致时不花钱
            var diff = [], wrapStyle, i, k, v, w, d;
            try {
              wrapStyle = getComputedStyle(wraps[0]);
              for (i = 0; i < inherit.length; i++) {
                k = inherit[i]; v = mainStyle.getPropertyValue(k);
                if (v && v !== wrapStyle.getPropertyValue(k)) diff.push([k, v]);
              }
              for (i = 0; i < mainStyle.length; i++) {   // 自定义属性随计算样式的下标枚举（不支持的引擎枚举不到：循环体不执行）
                k = mainStyle[i];
                if (k.indexOf("--") !== 0) continue;
                v = mainStyle.getPropertyValue(k);
                if (v && v !== wrapStyle.getPropertyValue(k)) diff.push([k, v]);
              }
              var langEl = main.closest ? main.closest("[lang]") : null;
              var lang = (langEl && !(langEl.contains && langEl.contains(wraps[0])) ? (langEl.getAttribute("lang") || "") : "");
              for (w = 0; w < wraps.length; w++) {
                for (d = 0; d < diff.length; d++) wraps[w].style.setProperty(diff[d][0], diff[d][1]);
                if (lang) wraps[w].lang = lang;
              }
              return diff.length + (lang ? 1 : 0);
            } catch (e) {   // 静默退化成「不抄继承」会让继承不一致的宿主档位判错而无从查起：留痕（只加不改，随 FATAL 落 diag）
              try { FATAL.probeInheritErr = String((e && e.stack) || e); } catch (e2) { }
              return -1;
            }
          };
          var probeFull = zuProbeClone("", "");
          var probeTight = zuProbeClone("zu-tight", "");
          var probeNarrow = zuProbeClone("zu-tight", "zu-narrow");
          probeMount.appendChild(probeFull.wrap);
          probeMount.appendChild(probeTight.wrap);
          probeMount.appendChild(probeNarrow.wrap);
          if (probeMount === probeHostEl) zuProbeInherit([probeFull.wrap, probeTight.wrap, probeNarrow.wrap]);
          try {
            var fullWidth = probeFull.main.getBoundingClientRect().width;
            var tightWidth = probeTight.main.getBoundingClientRect().width;
            /* 第三档：窄档自然宽，减去速度格自己的紧凑占位 = 其它格未折叠时在窄档下要占的宽（窄档真实空位判定用，见下）。
             * 不用「其它格当前占的宽」：别的格被折叠后空位反而变大，速度格升档又和它们的回展互相触发 */
            var probeMain = probeNarrow.main;
            var probeSpeedCell = probeMain.querySelector(".it.zu-speed");
            speedRoomOthers = probeMain.getBoundingClientRect().width - (probeSpeedCell ? probeSpeedCell.getBoundingClientRect().width : 0);
            narrowWidths = [fullWidth, tightWidth];
            narrowMeasureAt = trackNow; narrowFontKey = fontKey; narrowRebuildSeq = barRebuildSeq; narrowSig = contentSig;
          } finally { probeFull.wrap.remove(); probeTight.wrap.remove(); probeNarrow.wrap.remove(); }
        } else if (contentStale) {
          trackOvPending = true;   // 条面内容变了但距上次测量不足 1s：欠账保留，250ms 网格复核到满 1s 的那一拍重测
        }
        var room = main.clientWidth, ns = shrink;
        if (shrink === 0) ns = narrowWidths[0] > room + 1 ? (narrowWidths[1] <= room + 1 ? 1 : 2) : 0;
        else if (shrink === 1) ns = narrowWidths[0] + 24 <= room ? 0 : (narrowWidths[1] > room + 1 ? 2 : 1);
        else ns = narrowWidths[0] + 24 <= room ? 0 : (narrowWidths[1] + 24 <= room ? 1 : 2);
        if (ns !== shrink) {
          shrink = ns;
          bar.classList.toggle("zu-tight", shrink > 0);
          bar.classList.toggle("zu-narrow", shrink === 2);
          foldDirty = true;   // 档位切换即重算折叠（折叠仅在 shrink===2 生效）
          try { sysmonApplyFace(); } catch (e) { }   // v356：format:"auto" 的系统状态面随档位切换（探针节流与迟滞沿用窄宽状态机，无新探针）
        }
        /* 窄档真实空位（speed-chip-stable-slot.md（git 历史）「窄档按真实空位」）：整条进窄档多因别的格放不下，压缩后常余大量
         * 空间，带状态词的速度面不必跟着收成「图标+数值」。空位 = 容器宽 − 其它格未折叠时在窄档下要占的宽
         * （speedRoomOthers，上面探针的第三档量得）——与折叠状态、速度格自身宽度都无关，不构成反馈环；装得下速度格
         * 固定宽（窄档 6.6em × 格字号）+ 右侧间隙 10px + FOLD_HYS 才升档，不够立即降（v459：宽度不随标签变，roomy 只管显示）。
         * 只在默认样式的窄档、既有 250ms 检查里执行，无新增测量；完成态本就无标签，不受影响。 */
        var speedRoomy = false;
        if (shrink === 2 && speedRoomOthers > 0) {
          var speedCell = main.querySelector(".it.zu-speed");
          if (speedCell) {
            var speedLeft = room - speedRoomOthers;
            var speedNeed = 6.6 * parseFloat(getComputedStyle(speedCell).fontSize) + 10;   // v459 与窄档速度格固定宽 6.6em（v746：默认条非窄档放宽到 7.6em，窄档不变）及其后分隔线 10px 间隙同源
            speedRoomy = speedLeft >= speedNeed + (bar.classList.contains("zu-sp-roomy") ? 0 : FOLD_HYS);
          }
        }
        if (speedRoomy !== bar.classList.contains("zu-sp-roomy")) {
          bar.classList.toggle("zu-sp-roomy", speedRoomy);
          foldDirty = true;   // 速度格占位变了，折叠重算一遍（占位在空位之内，不会因此折叠）
        }
      }
      var rightClip = state.theme === "default" && main.scrollLeft + main.clientWidth < main.scrollWidth - 1;
      var leftClip = state.theme === "default" && main.scrollLeft > 1;
      main.classList.toggle("zu-clip", rightClip);
      main.classList.toggle("zu-clip-left", leftClip);
      /* v352 优先级折叠（PR #345）：窄宽三档（完整/紧凑/藏次要）之后的空间不足由整格折叠
       * 接管——仅在 shrink===2（次要已藏）仍溢出时启用，宽了先经窄宽状态机恢复，折叠再
       * 按 FOLD_HYS 迟滞回展。全折仍装不下回到上面的横滚+渐隐兜底。 */
      syncBarOverflow();
    }
    moreButton.addEventListener("click", function (e) {
      e.stopPropagation();
      if (morePanel.classList.contains("open")) { closeMore(true); return; }
      closeSettings(false);
      hideTip(true, "bar-hidden");
      if (subPopOpen()) subPopClose(false, "bar-hidden");   // 先收子代理浮层，避免菜单与浮层双层叠放
      moreEntriesSync();
      morePanel.classList.add("open");
      moreButton.setAttribute("aria-expanded", "true");
      barMorePosition();
      var first = morePanel.querySelector(".zu-more-option");
      if (first && first.focus) first.focus();   // 焦点入菜单：Escape/方向键从菜单内生效（APG menu 模式）
    });
    morePanel.addEventListener("click", function (e) {
      var option = e.target && e.target.closest && e.target.closest(".zu-more-option");
      if (!option) return;
      e.stopPropagation();
      var key = option.dataset.zuKey;
      if (key === "quota") {   // issue 982：状态栏额度格被折叠进菜单——以 ··· 按钮为锚打开来源面板（它不走统计卡 tooltip）
        closeMore(false);
        if (typeof quotaBarOpen === "function") quotaBarOpen();
        return;
      }
      if (key === "sub") {
        if (subPopOpen() && subPopEntry === moreButton && subPopMode === "pinned") {
          closeMore(true);   // pinned 再点入口=关浮层，焦点归还 ⋯ 按钮（对齐 .zu-sub 的 re-click 契约）
          subPopClose(false, "re-click");
        } else {
          closeMore(false);
          subPopShow(moreButton, true);
        }
        return;
      }
      var cell = main.querySelector('.it[data-zu-key="' + (option.dataset.zuKey || "") + '"]') || option.__zuCell;   // 点击现查：__zuCell 可能已被条面重建甩断
      var tipContent = cell && cell.isConnected && cell.dataset.zuFolded === "1" ? cell.__tip : option.__tip;
      if (tipContent) {
        moreButton.__tip = tipContent;   // 点击时从活格现取，不用打开菜单瞬间的快照
        closeMore(false);
        moreButton.focus();
        showTipFor(moreButton);
      }
    });
    morePanel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.stopPropagation(); closeMore(true); hideTip(true, "escape"); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      var options = Array.prototype.slice.call(morePanel.querySelectorAll(".zu-more-option"));
      if (!options.length) return;
      e.preventDefault();
      var idx = options.indexOf(document.activeElement);
      var next = e.key === "ArrowDown" ? (idx < 0 ? 0 : idx + 1) :
        e.key === "ArrowUp" ? (idx < 0 ? options.length - 1 : idx - 1) :
        e.key === "Home" ? 0 : options.length - 1;
      if (next < 0) next = options.length - 1;
      else if (next >= options.length) next = 0;
      if (options[next] && options[next].focus) options[next].focus();
    });
    moreButton.addEventListener("keydown", function (e) {
      /* 焦点停在按钮上时菜单已开（外点关过又点开等路径）：Escape/↓ 也要可达 */
      if (!morePanel.classList.contains("open")) return;
      if (e.key === "Escape") { e.stopPropagation(); closeMore(false); hideTip(true, "escape"); }
      else if (e.key === "ArrowDown") {
        e.preventDefault();
        var firstOpt = morePanel.querySelector(".zu-more-option");
        if (firstOpt && firstOpt.focus) firstOpt.focus();
      }
    });
    listenGlobal(document, "pointerdown", function (e) {
      if (!morePanel.contains(e.target) && !moreButton.contains(e.target)) closeMore(false);
    }, true);
    /* F-01（specs/perf-lag-reduction.md 规则 26）：「每 5 秒同步全量 mount 诊断到 __zusageDiag.mount」只在
     * 插件状态 diag === true（主进程随 pushPluginState 推来的布尔，旧主进程缺失按 false）时执行；
     * 首帧与挂载形态切换后的首帧仍写一次——主进程首个推送帧恒写 diag 文件，mount 字段要完整。
     * 记账先于构建（与原 lastMountDiagAt 先记后建同款）：构建抛错不会变成逐帧重试。FATAL.* 计数字段不受影响。 */
    var mountDiagMode = "";
    function mountDiagDue(mode) {
      var first = mode !== mountDiagMode;
      var diagOn = typeof zuPluginDiagOn === "function" ? zuPluginDiagOn() : false;
      if (!first && !(diagOn && Date.now() - lastMountDiagAt > 5000)) return false;
      mountDiagMode = mode; lastMountDiagAt = Date.now();
      return true;
    }
    function trackKick() {
      if (trackArmed || inactive() || document.hidden) return;
      trackArmed = true;
      frame = requestAnimationFrame(track);
    }
    function track() {
      if (inactive()) return;   // 旧实例罢工，把舞台让给新实例
      var trackMarkT0 = null;   // v500 观测插桩改体内打点：只计实跑帧，空闲门早退帧不计
      try {
        /* v115：窗口不可见（最小化/被遮挡）时整帧跳过——渲染无意义；rAF 在多数后台形态
         * 已停发，这里兜住仍派帧的平台/形态。F-01 规则 21：这一帧早退后不再自调度（尾部的
         * trackKick 见隐藏即拒），恢复可见由 onVisibilityResume(…, 0) 重启（heavy 拍兜底），
         * 不再依赖后台仍派帧续上。 */
        if (document.hidden) return;
        syncExcBubble();   // 超限气泡：显示/隐藏/贴条定位（内部自判状态，隐藏分支零开销）
        /* F-01（规则 24）：药丸面的重挂检测（宿主把输入卡挪进新的 highspeed 外层等）原先靠 body 子树观察器
         * 顺带命中；hcObserver 收窄到 body 直属子节点后改由逐帧循环兜住——两次属性读取，非药丸档零开销，
         * 新祖先仍在其 highspeed 标记变化之前被 pillObserver 接管（不依赖 600ms 的 heavy）。 */
        if (pillSurface && pillSurface.parentElement !== pillParent) queuePillSurface();
        /* v566：宿主打开原生设置页或高优先级原生模态/alertdialog（非插件 qdGrantBusy 临时让位）时
         * 必须在 !composer 早退、compact 早退与 cardMode 空闲门之前立即收起设置中心，防止插件 z-popover
         * 遮罩压住宿主 z-50 原生对话框造成死锁；关闭态短路零开销，且普通 hideBar 临时隐藏不关设置。
         * 信号驱动批：检测随崩塌守卫走（Portal 挂卸/面板开合当帧、否则 ≤1s/面板开 250ms 廉价结构
         * 探针）——真值判定（querySelectorAll + isElVisible）原样保留，只是不再逐帧空转。
         * 守卫在 !composer / compact 早退**之前**求值（仅面板打开期间付这次廉价求值）：两条早退路径同样要能
         * 安排并执行本检测——P4 回归（宿主 alertdialog 压住设置中心造成死锁）正是在这两条早退上守住的；
         * 守卫若排在早退之后，这两条路径上永不求值、「面板打开当帧」的一次性标志也永不置位。 */
        var trackNow = Date.now(), trackGuardEvaluated = false, trackGuarded = false;
        if (panel.classList.contains("open")) { trackGuarded = trackGuardDue(trackNow); trackGuardEvaluated = true; }
        if ((trackGuarded || trackV566Once) && panel.classList.contains("open") && !(typeof qdGrantBusy !== "undefined" && qdGrantBusy)) {
          trackV566Once = false;   // 一次性：面板打开瞬间的 v566 检测（守卫帧照常重评）
          var zuHostSettingsNow = (composer && composer.isConnected && inSettingsView(composer));
          if (!zuHostSettingsNow) {
            try {
              /* 隐藏节点可能先于可见设置页出现，任一可见即命中（R2 复审 MINOR 收敛） */
              var zuSpEls = document.querySelectorAll('[data-testid="settings-page"],[data-settings-content-frame],[data-settings-panel-frame]');
              for (var zuSpI = 0; zuSpI < zuSpEls.length; zuSpI++) {
                if (typeof zuSettingsCoord === "object" && zuSettingsCoord && typeof zuSettingsCoord.isElVisible === "function") {
                  if (zuSettingsCoord.isElVisible(zuSpEls[zuSpI])) { zuHostSettingsNow = true; break; }
                } else { zuHostSettingsNow = true; break; }
              }
            } catch (eSp) { }
          }
          if (zuHostSettingsNow || modalOpenCached()) closeSettings(false);
        }
        if (!composer || !composer.isConnected) { hideSince = 0; hideBar(); return; }
        if (compactBarHidden()) {
          /* v146 精简模式：条已 display:none，几何/显隐/收缩全部停用（超限气泡由
           * syncExcBubble 的 curDisplay 门自兜隐藏）；面板周期跟随与诊断保留，帧循环自续。 */
          everMounted = true;
          if (typeof quotaFloatCache !== "undefined" && quotaFloatCache) trackCompactQuotaFloat();
          positionSubPop();   // v566：设置中心已改为视口 CSS 居中，compact 早退不再逐帧定位设置面板
          if (slot === 0 && mountDiagDue("compact")) {
            FATAL.mount = {
              version: VERSION, mode: "compact", theme: themeDark ? "dark" : "light", picked: pickedSid,
              tpsChip: !!(tpsChipCache && tpsChipCache.isConnected),
              quotaChip: !!(quotaChipCache && quotaChipCache.isConnected),
              gitChip: !!(gitChipCache && gitChipCache.isConnected)
            };
          }
          return;
        }
        if (cardMode) {
          /* v80 in-card 对账：React 整子树重挂（切会话 key 变化）会连外来节点一起丢，
           * 帧率级检查补挂；卡片本身被重建时 cardCache 断连，heavy 低频重找后再挂 */
          if (!bar.isConnected || bar.parentElement !== (cardHost || cardCache)) {
            cardMode = mountInCard();
            if (!cardMode) mountBelowCard();
          }
        } else if (cardCache && (state.theme === "pill" ? !pillAboveActive : (!paddedCard || paddedCard.style.marginBottom !== CARD_MARGIN))) {
          ensureCardPad();   // 流式期间 React 重置内联边距时立刻补回（仅 below-card 兜底形态；clean 分叉：药丸上方形态不留让位带——归还后 !paddedCard 恒真，不能再进这里）
        }
        trackObserveGeo();   // ResizeObserver 目标随 composer/卡片宿主重挂重绑（引用未变时仅两次比较）
        /* v444（issue #452）+ 信号驱动批（specs/perf-lag-reduction.md 规则 19）：内嵌形态的条随输入卡片
         * 排版，几何读取只服务于显隐与溢出对账；宿主每帧改 DOM（流式输出/打字/虚拟列表滚动）时，这些
         * 读取会把本帧的样式重算与布局强制进本回调（真机实测 track 占渲染主线程 5.7–6.2%，93% 是读
         * 几何时被强制的样式重算与布局）。
         * 上方补挂对账仍每帧（纯 DOM 引用读取）；下方几何段在 cardMode 下按信号执行：脏标（条面重建/
         * 条面滚动/解除让位抑制/ResizeObserver 尺寸信号）、cardMode 翻转、视口变化（既有逐帧标量比较）
         * 立即读；视口保持期、⚙ 面板/子代理浮层/⋯ 菜单打开或收条迟滞（hideSince）未决期间逐帧；
         * 崩塌守卫到期（结构变化或 1s/250ms 廉价结构探针）读一次；溢出对账欠账到期走只读溢出段的轻量帧。
         * 其余帧零几何读取。药丸与 below-card 悬浮形态（cardMode 为假）不设门——条不随卡片排版，逐帧跟随。 */
        /* trackNow 已在本帧开头的 v566 守卫处取过（同一帧只用一个时刻，时钟回拨判定与守卫共用） */
        /* 时钟回拨：保持期截止时刻只在此前的视口变化时写入，回拨后会落在「未来」，不作废则门被撑开、逐帧执行到
         * 时钟追上。先于视口判断作废——回拨与视口变化落在同一帧时，本帧的视口变化照常重新武装保持期。 */
        if (trackNow < trackAt) trackFastUntil = 0;
        if ((innerWidth || 0) !== trackVw || (innerHeight || 0) !== trackVh) {
          trackVw = innerWidth || 0; trackVh = innerHeight || 0;
          trackDirty = true; trackFastUntil = trackNow + TRACK_FAST_MS;
        }
        trackFrames++;
        if (!trackGuardEvaluated) trackGuarded = trackGuardDue(trackNow);   // 面板关着时守卫到几何段才求值（关闭态在早退段零开销）
        if (cardMode && trackNow >= trackFastUntil && !subPopOpen() && !morePanel.classList.contains("open") &&
            cardMode === trackCard && !trackDirty && !hideSince && !trackGuarded &&
            !(trackNoRo && (trackNow - trackAt < 0 || trackNow - trackAt >= TRACK_IDLE_MS))) {
          /* 无信号帧：溢出对账欠账也未到期时整帧零几何读取；到期则把对账排到浏览器渲染之后（v728，见 trackOvTimer） */
          if (!(trackOvPending && (trackNow < trackOvAt || trackNow - trackOvAt >= TRACK_OV_MS))) return;
          if (curDisplay === "none") { trackOvPending = false; return; }   // 条隐藏期间不补账（复显由信号驱动全量帧）
          /* 已有在途的渲染后任务：欠账留给它，不在这里销账——它若因「排程后已被信号帧对过账」而作废，这笔欠账还在，
           * 下一帧重新排任务补上（在途期间销账会让这笔欠账丢到下一个信号帧。审查发现） */
          if (trackOvPosted) return;
          trackOvPending = false;
          if (typeof setTimeout !== "function") { trackOverflowPass(trackNow); positionSubPop(); everMounted = true; return; }   // 无定时器的沙箱：退回同步对账（与原轻量帧同款收尾）
          trackOvPosted = true; trackOvSchedAt = trackOvAt; trackOvTimer = setTimeout(trackOverflowAfterRender, 0);
          return;
        }
        trackCard = cardMode; trackDirty = false; trackAt = trackNow; trackPasses++;
        if (typeof perfMs === "function") trackMarkT0 = perfMs();   // 实跑帧起点（空闲门早退的帧不置位，finally 不打点）
        var r = composer.getBoundingClientRect();
        var hostSettingsOpen = inSettingsView(composer);
        var hostModalOpen = modalOpenCached();
        var on = r.width > 60 && r.height > 14 && r.bottom > 0 && r.top < innerHeight &&
          !ghostOf(composer) &&          // 设置页等幽灵壳（opacity-0/inert）：视觉已隐藏（v61，v115 TTL 缓存）
          !hostSettingsOpen &&           // v91：设置页排除的第四处收口——已绑到设置页编辑框时不显示（防其它绑定路径漏排除）
          !hostModalOpen &&              // v62：模态弹窗（模型配置等）打开时整体收起，弹窗内容不归条管（issue #9；v115 TTL 缓存）
          (reallyVisible(composer, true) || coverOK(composer));
        if (!on) {
          if (slot === 0) diagHidden(r);   // 隐藏现场周期转储（v61，节流 4s；仅 0 号实例写，槽位共享）
          // 迟滞：连续 400ms 判定不可见才隐藏，瞬时失败（流式装饰层等）不闪
          if (!hideSince) hideSince = Date.now();
          if (Date.now() - hideSince > 400) { hideBar(); hideSince = 0; }   // 收条完成即回零：门重新闭合，复显由守卫/信号驱动
          return;
        }
        hideSince = 0;
        /* v177：让位抑制期间不得复显——dedupBars 只在 heavy（600ms）里锁 dupSuppress，
         * track 每帧无条件复显会把抑制打穿（首帧隐藏、次帧复显，此后 heavy 因已锁不再隐藏
         * = 双条永久并存，Windows 最小化/还原场景失效）。复显在 heavy 解除抑制后的下一帧发生。 */
        /* v818 胶囊布局：拆分态条内联 display:contents（05 分片 Apply 同拍也写），本帧对账按
         * 当前拆分态收敛——不感知 contents 的话，curDisplay 停在 contents 时这行会逐帧写回 flex 打架。 */
        var wantDisp = zuPillSplitIsApplied(bar) ? "contents" : "flex";
        if (!dupSuppress && curDisplay !== wantDisp) { bar.style.display = wantDisp; curDisplay = wantDisp; }
        /* clean 分叉：药丸位置＝输入框上方（zusage3.pillPos 缺省即并入，显式 "below" 才留在下方）。条挂进
         * 原生状态胶囊行的槽里（05-pill-position 分片）：文档流内布局，跳过下方 fixed 几何/让位带/
         * 裁剪；稳态帧只剩「槽是否仍是行内末子节点」的指针读取，几何测量走 500ms 节流拍
         * （上游 docs/rules/overlay-ui.md 热路径纪律同款）。行不可用/窄迟滞/改值时 Tick 自动退回
         * 下方形态（条回 body、还原 fixed 基线），返回 false 走既有下方几何。*/
        var pillAbove = state.theme === "pill" && zuPillPosTick(bar, composer, state.pillPos === "above", Date.now(),
          function (b, slotW) {   /* 测量拍回调（05 分片每 500ms 一次）：非拆分态先同步速度格档位，再做行级折叠 */
            if (!zuPillSplitIsApplied(b)) zuPillSpeedTierSync(b.getBoundingClientRect().width, slotW);
            if (typeof zuPillRowFold === "function") { try { zuPillRowFold(); } catch (eRf) { } }
          });
        if (pillAbove) {
          if (!pillAboveActive) {
            /* 进入上方形态：归还下方形态的让位带（releasePads 连带清裁剪）与旧定位 */
            pillAboveActive = true; lastPos = [-1, -1];
            releasePads();
          }
          /* 上方形态的条在胶囊行内、不遮滚动内容，时间线不得留任何裁剪：每帧清（幂等、无几何读取）。
           * 真机实测教训：两形态交替的一拍里下方裁剪可能被写成整幅，而上方形态不再重写它，
           * 对话与输入框会一起消失——这里保证下一帧即还原（10 分片的整幅护栏是第二道防线）。 */
          syncPillClip(null);
          /* v818 胶囊布局每帧对账：算段 → 签名比对 → 重建/拆除（稳态帧只做指针读）。
           * 拆分态下 05 分片的 Tick 已跳过测量拍（槽透明化无盒可量）；退回下方时 zuPillPosTick
           * → zuPillPosDetach 内部先拆壳还原，这里不用补拆。 */
          zuPillSplitTick(bar, main, state.barOrder, state.pillSplit);
          zuPillFoldFrame();
        } else {
          if (pillAboveActive) pillAboveActive = false;   /* 退回下方：槽已被 Tick 摘除并还原 fixed 基线，几何下一帧重写 */
          if (typeof zuPillRowFoldLeave === "function") zuPillRowFoldLeave();   /* 不在上方形态：行级折叠与「···」归位（幂等） */
        }
        if (state.theme === "pill" && !pillAbove) {
          ensureCardPad();
          adjustPillBottom();
          /* 不安全（无法让位且会盖住输入区）时不整条 display 切换：visibility 隐藏保持
           * offsetHeight 可测，几何/布局恢复后下一帧自动复显，无每帧显隐抖动。 */
          var wantVisibility = pillUnsafe ? "hidden" : "";
          if (bar.style.visibility !== wantVisibility) bar.style.visibility = wantVisibility;
        }
        /* 悬浮在输入框视觉卡片正下方（v58 定位回归）：v55-v57 改贴窗口底，新对话 hero 页
         * 输入框垂直居中时条与输入框彻底脱钩（用户点名回退）。让位带 24px 比条高+顶缝
         * 短 ~7px，条底落进原生底部留白、距窗口底 ~7px —— v54 的"条下 15px 空白"不复发。
         * 水平仍与卡片左缘对齐 */
        /* clean 分叉：上方形态不读几何（稳态帧零布局读取）；anchor/ar 声明提升到函数作用域，
         * mount 诊断里的 anchorRect 在上方形态下退化为 null。 */
        var anchor = null, ar = null;
        if (!pillAbove) {
          anchor = (state.theme === "pill" && (pillLayoutAnchor || pillSurface)) || cardCache || composer;
          ar = anchor.getBoundingClientRect();
          if (typeof quotaFloatCache !== "undefined" && quotaFloatCache && !dupSuppress) {
            var quotaAnchor = quotaFloatAnchorElement();
            positionQuotaFloat(quotaAnchor === anchor ? ar : quotaAnchor.getBoundingClientRect());
          }
          if (!cardMode) {
          /* 悬浮在输入框视觉卡片正下方（v58 定位回归）：v55-v57 改贴窗口底，新对话 hero 页
           * 输入框垂直居中时条与输入框彻底脱钩（用户点名回退）。让位带 24px 比条高+顶缝
           * 短 ~7px，条底落进原生底部留白、距窗口底 ~7px —— v54 的"条下 15px 空白"不复发。
           * 水平仍与卡片左缘对齐。v80 起仅 below-card 兜底形态走这里。 */
          var left = Math.round(ar.left);
          var capChanged = false;
          /* 药丸与卡片底边间距 8px、距窗口底 8px（用户规格 2026-10-29）；默认兜底形态维持 4px/2px。 */
          var pillGap = state.theme === "pill" ? 8 : 4;
          var bottomGap = state.theme === "pill" ? 8 : 2;
          var bottomLimit = state.theme === "pill" && pillBottomLimit !== null ? pillBottomLimit : innerHeight;
          var top = Math.max(8, Math.min(Math.round(ar.bottom + pillGap), bottomLimit - bar.offsetHeight - bottomGap));
          if (state.theme === "pill") {
            var available = Math.max(0, Math.min(ar.width, innerWidth - 16));
            var maxW = Math.round(available) + "px";
            if (bar.style.minWidth) bar.style.minWidth = "";
            if (bar.style.maxWidth !== maxW) { bar.style.maxWidth = maxW; capChanged = true; }
            var width = bar.getBoundingClientRect().width;
            left = Math.max(8, Math.min(Math.round(ar.left + (ar.width - width) / 2), Math.round(innerWidth - width - 8)));
            zuPillSpeedTierSync(width, available);
          } else {
            /* 宽度锁死卡片（v63 对齐，v66 收缩）：min=max-width = 卡片实测宽。 */
            var minW = Math.max(60, Math.round(ar.width));
            if (bar.style.minWidth !== minW + "px") { bar.style.minWidth = minW + "px"; capChanged = true; }
            if (bar.style.maxWidth !== minW + "px") { bar.style.maxWidth = minW + "px"; capChanged = true; }
          }
          if (left !== lastPos[0] || top !== lastPos[1]) {
            bar.style.left = left + "px"; bar.style.top = top + "px";
            lastPos = [left, top];
          }
          /* Quota Monitor 1.1 R2：悬浮条的宽帽变了就让额度组按新帽当场重选。这条路上每帧只跟帽与定位，组内选级原先只在
             低频 heavy 的 enhanceQuotaChip 与数据帧的 render 里做——拖拽收窄窗口时药丸条逐帧变窄，额度格要等约 250ms 才收，
             期间被条裁掉（真实 Electron 4.2.1 隔离实例实录：条右缘始终贴着输入框，额度面越出条右缘最多 180px）。
             quotaBarSync 每次只量一次几何，几何与内容签名都没变时不重选；帽没变的帧不调。 */
          if (capChanged && state.quotaBarOn && state.quotaEnabled && typeof quotaBarSync === "function") quotaBarSync();
          /* issue #517：悬浮形态（药丸+兜底）都遮滚动内容，裁线=min(条上缘, 卡下缘)——
           * 贴卡下缘清空 gap 区；pillUnsafe（条 visibility 隐藏、没有可见条顶在那里）
           * 时不裁，防止只裁掉卡底一条却无条遮挡。每帧调用，函数内幂等。 */
          syncPillClip(pillUnsafe ? null : Math.min(top, Math.round(ar.bottom)));
          }
        } else if (typeof quotaFloatCache !== "undefined" && quotaFloatCache && !dupSuppress) {
          /* clean 分叉：上方形态下额度浮窗仍跟随它自己的锚（浮窗是独立悬浮件，不随药丸槽走） */
          positionQuotaFloat(quotaFloatAnchorElement().getBoundingClientRect());
        }
        /* 溢出对账段（窄宽探针/裁剪标注/折叠对账，见 trackOverflowPass）：内嵌形态至多每 TRACK_OV_MS
         * （250ms）一次；错过节流的宽度类信号记 trackOvPending，由届满轻量帧补账。悬浮/药丸形态
         * （cardMode 为假）不节流，保持原逐帧。节流基线由 trackOverflowPass 在对账段真正可执行时
         * 自行推进（量不出容器宽的环境不推进，保持旧逐段对账行为）。 */
        /* Quota Monitor 1.1 R2：并入形态下节流窗内的信号帧——宽帽与组内选级当场跟上（理由见 csSyncWidthLive） */
        if (typeof csMode !== "undefined" && csMode && trackNow >= trackOvAt && trackNow - trackOvAt < TRACK_OV_MS) csSyncWidthLive();   // clean 分叉不带 cs 一族：typeof 守卫恒假（11 分片同款防御式），上游 cs 形态下才即时跟上
        if (!cardMode || trackNow < trackOvAt || trackNow - trackOvAt >= TRACK_OV_MS) {
          trackOvPending = false;
          trackOverflowPass(trackNow);
        } else if (cardMode) {
          trackOvPending = true;   // 本帧欠账：一次性宽度信号不因节流丢失（轻量帧不读显隐）
        }
        positionSubPop();
        everMounted = true;
        /* ⚙ 齿轮监听委托（bar 持久节点——胶囊布局拆分态下齿轮随段壳被数据泵重建，节点会换）。
         * 闭包函数经 bar 入口钩子（09 分片挂载）跨分片调用；gear 的 click 直挂（09）以 stopPropagation
         * 挡住本委托，原节点不双触发；重建节点无直挂，经本委托可达。注册晚于 10 分片的 tip bar-click
         * 首现，不破 v249 切片窗口。本段在 track 的每个整帧都会走到：委托只在条节点上登记一次
         * （整帧尾段每帧重复 addEventListener，条上的监听器会随帧数无界增长——药丸形态逐帧都是整帧）。 */
        if (!bar.__zuGearDelegated) {
          bar.__zuGearDelegated = true;
          bar.addEventListener("click", function (e) {
            if (e.target.closest && e.target.closest(".zu-gear") && bar.__zuGearOpenSettings) {
              e.stopPropagation();
              bar.__zuGearOpenSettings();
            }
          });
          bar.addEventListener("mouseover", function (e) {
            if (e.target.closest && e.target.closest(".zu-gear") && bar.__zuGearUpdEnter) bar.__zuGearUpdEnter();
          });
          bar.addEventListener("focusin", function (e) {
            if (e.target.closest && e.target.closest(".zu-gear") && bar.__zuGearUpdEnter) bar.__zuGearUpdEnter();
          });
          bar.addEventListener("mouseout", function (e) {
            if (e.target.closest && e.target.closest(".zu-gear") && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest(".zu-gear")) && bar.__zuGearUpdLeave) bar.__zuGearUpdLeave();
          });
          bar.addEventListener("focusout", function (e) {
            if (e.target.closest && e.target.closest(".zu-gear") && bar.__zuGearUpdLeave) bar.__zuGearUpdLeave();
          });
          bar.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && e.target.closest && e.target.closest(".zu-gear") && bar.__zuGearHideUpdNote) bar.__zuGearHideUpdNote();
          });
        }
        /* clean 分叉：药丸上方形态自成一种挂载形态（诊断按形态切换落一次盘；bottomGap 等下方几何字段在该形态下无锚点矩形，记 null） */
        var mountMode = pillAbove ? "pill-above" : cardMode ? "in-card" : "below-card";
        if (slot === 0 && mountDiagDue(mountMode)) {
          var br = bar.getBoundingClientRect(), bh = null;
          try { bh = document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2); } catch (e) { }
          FATAL.mount = {
            version: VERSION, mode: mountMode, bodyPE: (function () { try { return getComputedStyle(document.body).pointerEvents; } catch (e) { return ""; } })(),
            panes: diagPanes(),
            theme: themeDark ? "dark" : "light",
            /* 字体跟随（v64）实测：条面计算字体 + 客户端两个字体变量的原值（验证 var 命中） */
            font: (function () {
              try {
                var rs = getComputedStyle(document.documentElement), cs = getComputedStyle(bar);
                return { fam: String(cs.fontFamily).slice(0, 90), size: cs.fontSize,
                  mono: String(rs.getPropertyValue("--font-mono")).slice(0, 80).trim(),
                  ui: String(rs.getPropertyValue("--ui-font-size")).trim() };
              } catch (e) { return "ERR:" + e; }
            })(),
            tip: (function () { return { stats: tipStats, disp: tip.style.display, barRect: (function () { var b = bar.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })() }; })(),
            composerRect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
            anchorRect: ar ? [Math.round(ar.left), Math.round(ar.top), Math.round(ar.width), Math.round(ar.height)] : null,   /* clean 分叉：上方形态不读几何 */
            barRect: [Math.round(br.left), Math.round(br.top), Math.round(br.width), Math.round(br.height)],
            /* 条中心命中元素：若被应用层盖住（z 序问题）此处直接暴露 */
            barHit: bh ? bh.tagName + "." + String(bh.className).slice(0, 40) : String(bh),
            bottomGap: ar ? Math.round(innerHeight - ar.bottom) : null,   /* clean 分叉：上方形态不读下方几何 */
            nativeCtx: nativeCtxVal,
            quota: { providerId: effectiveQuotaProvider(), modelId: quotaModel, sourceId: quotaSourceId,
              selected: !!quotaSelection, status: lastQuota ? lastQuota.status : "unavailable", chip: !!quotaChipCache },
            trackFrames: trackFrames, trackPasses: trackPasses,   // v444：空闲门是否生效的现场证据（内嵌空闲态执行次数远小于帧数）
            picked: pickedSid,
            exc: excOn ? (excGone ? "on-gone" : "on") : 0,
            href: String(location.href).slice(0, 120),
            lsVals: (function () {
              try {
                var out = [];
                Object.keys(localStorage).forEach(function (k) {
                  /* 只转储本插件命名空间：宿主 localStorage 可能存任意键值（含会话/令牌类
                   * 数据），诊断文件不该整库带走（2026-10-24 审计 O9）。 */
                  if (String(k).indexOf("zusage") !== 0) return;
                  out.push(k + " = " + String(localStorage.getItem(k)).slice(0, 90));
                });
                var wk = [];
                Object.keys(window).forEach(function (k) {
                  if (/zcode|session|store|state|tab/i.test(k)) wk.push(k);
                });
                out.push("WINDOW_KEYS=" + wk.join("|").slice(0, 300));
                return out.join("\n").slice(0, 7000) || "(none)";
              } catch (e) { return "ERR:" + e; }
            })(),
            lastSessionVals: (function () {
              try {
                var out = [];
                Object.keys(localStorage).forEach(function (k) {
                  if (/last-session/i.test(k)) out.push(k.slice(22) + "=" + String(localStorage.getItem(k)).slice(0, 50));
                });
                return out.join(" | ").slice(0, 1000) || "(none)";
              } catch (e) { return "ERR:" + e; }
            })(),
          };
        }
      } catch (e) {
        trackNoteErr(e);
      } finally {
        if (trackMarkT0 != null && typeof zuPerfMark === "function" && typeof perfMs === "function") zuPerfMark("track", perfMs() - trackMarkT0);
        trackArmed = false;
        trackKick();   // 自调度循环：异常绝不能杀死循环（setInterval 无此问题，rAF 有）；隐藏帧不再自调度（F-01 规则 21：trackKick 见隐藏/失活即拒）
      }
    }
    function trackNoteErr(e) {   // track 与渲染后对账共用：5s 限频写 FATAL.trackErr
      if (Date.now() - (track.errAt || 0) > 5000) {
        track.errAt = Date.now();
        FATAL.trackErr = String((e && e.stack) || e);
      }
    }
    /* v728 渲染后轻量对账：只跑溢出段（对账欠账：条面内容重建 / 错过对账门的宽度类信号 / 探针的低频复核），不做任何
     * 显隐读取。由 track 的无信号帧经 setTimeout(0) 排到浏览器渲染之后（见 trackOvTimer 处注释）；到点时实例已失活、
     * 文档已隐藏或条已隐藏则不补。耗时照旧计入 track 插桩（口径不变）。 */
    function trackOverflowAfterRender() {
      trackOvTimer = 0; trackOvPosted = false;
      if (inactive()) return;
      if (document.hidden) { trackOvPending = true; return; }   // 排队后文档转隐藏：欠账重记，切回可见后的无信号帧再补（否则这次内容变化漏对账）
      if (curDisplay === "none") return;   // 排队后条被收起：不补账（复显由信号驱动全量帧）
      /* 排程后、到点前已有信号帧跑过全量段（主线程被长任务挡住时本任务会晚于下一帧）：溢出已对过账，这次作废，不重复读几何
       * （对账幂等，只是白跑一趟；审查发现） */
      if (trackOvAt !== trackOvSchedAt) return;
      trackOvPending = false;   // 本趟对账覆盖在途期间新记的欠账（探针满 1s 的低频复核欠账由对账段自己重记）
      var t0 = typeof perfMs === "function" ? perfMs() : null;
      try {
        trackOverflowPass(Date.now());
        positionSubPop();
        everMounted = true;
      } catch (e) { trackNoteErr(e); } finally {
        if (t0 != null && typeof zuPerfMark === "function" && typeof perfMs === "function") zuPerfMark("track", perfMs() - t0);
      }
    }

    /* v444：条面横向滚动后的下一帧重判裁剪渐隐（zu-clip/zu-clip-left）——事件只置脏标、不读几何；
     * 监听挂在条内 main 上，经 listenGlobal 登记，随实例 dispose 摘除。 */
    listenGlobal(main, "scroll", function () { trackDirty = true; });

    heavyTimer = visInterval(heavy, 600);   // F-01 规则 21：隐藏期间任务回调不执行（原生 id 仍归本实例，dispose 照旧 clearInterval）
    heavy();
    trackKick();
    /* v105：弹层压缩按钮的即时重注入观察器。弹层经 Portal 挂 body 时开/关即 body 直属子层增删，rAF 去抖
     * 合并同帧爆发；自身注入也会触发下一轮回查（存在性幂等，无环）。异常只降级为 heavy 兜底。
     * F-01（规则 24，issue #518）：只观察 document.body 的直属子节点（childList，不开 subtree）——
     * 此前 subtree:true 让流式期聊天区的每个节点插入都触发本回调（body 子树观察器风暴）；弹层内部
     * 重渲染改由 heavy（600ms）对账兜回。压缩分隔线标注不再由本观察器驱动：改由快照帧到达
     * （08 分片 render 尾部）、切回可见（api.trackResume）与 heavy 对账驱动，签名幂等、无变化不写 DOM。 */
    var hcObserver = null, hcObsQueued = false;
    try {
      hcObserver = new MutationObserver(function () {
        /* 信号驱动批（规则 19）：body 直属子层增删 = 弹层/对话框 Portal 挂卸 → 崩塌守卫失效
         * （v62 模态收条 / v566 宿主设置页收 ⚙ 的结构信号），下一帧全量几何段重判。 */
        trackGuardStale = true;
        if (state.theme === "pill" && pillSurface && pillSurface.parentElement !== pillParent) queuePillSurface();
        if (hcObsQueued) return;
        hcObsQueued = true;
        requestAnimationFrame(function () {
          hcObsQueued = false;
          syncCompactBtn();
          syncModelPeakBadges();   // v480：模型选择器弹层打开/行重建的即时重注入路径
        });
      });
      hcObserver.observe(document.body, { childList: true, subtree: false });
    } catch (e) { FATAL.cptErr = String(e); }

    syncPanel();
    if (state.data) render(state.data);   // 已有共享数据（后 spawn 的实例）直接渲染，不用零值覆盖
    else render({ session: {}, last_turn: {}, today: {}, context_window: 0 });
    if (typeof zuCommunityPrefBootOnce === "function") zuCommunityPrefBootOnce();   // T025：实例首次就绪，槽空则只读一次 market-config-get（§5.4 启动只读，坏回包不重试零轮询；00 分片 T025 块）

    function dispose() {
      if (instanceDisposed) return;
      if (typeof zuPillPosTeardown === "function") { try { zuPillPosTeardown(bar); } catch (ePp) { } }   /* clean 分叉：摘上方形态的槽，条不残留在原生胶囊行里 */
      if (panel.classList.contains("open")) { try { closeSettings(false); } catch (eClose) { } }
      else if (typeof zuSettingsCoord === "object" && zuSettingsCoord && typeof zuSettingsCoord.deactivate === "function") {
        try { zuSettingsCoord.deactivate(settingsOwnerId); } catch (eDeact) { }
      }
      if (typeof epTestStop === "function") epTestStop();
      if (typeof __perfDiag !== "undefined" && __perfDiag && __perfDiag.cancelIfOwner) { try { __perfDiag.cancelIfOwner(typeof __perfDiagOwner !== "undefined" ? __perfDiagOwner : undefined); } catch (e) { } }   /* v670：只取消本实例武装的采样，不掐别人 */
      syncCompactionRows(true);
      instanceDisposed = true;
      /* 建议下一条提示词：实例销毁后不再有心跳来清理，必须显式摘除该 pane 的订阅、定时器与浮层 */
      if (typeof zuSuggestDetachPane === "function") { try { zuSuggestDetachPane(typeof api !== "undefined" ? api : null); } catch (eSug) { } }
      if (typeof cancelSubLiveUpdate === "function") cancelSubLiveUpdate();   // pane dispose cancels a queued child-store display projection
      if (typeof zuAhSettingsDispose === "function") zuAhSettingsDispose();
      if (typeof zuCommunityOpenDispose === "function") zuCommunityOpenDispose();   /* T021：社区打开提示条、在途记录与上限定时器随实例销毁（09 分片 T021 块） */
      if (typeof zuCommunityNavDispose === "function") zuCommunityNavDispose();   /* T028：侧栏社区导航入口随实例销毁释放持有，末持有者摘本代节点（引用计数，specs/community.md §3.2） */
      if (typeof zuPetLibClose === "function") { try { zuPetLibClose(true); } catch (e) { } }   // v554：宠物库弹窗随实例销毁收起（文档级单例，05-pet-library-ui）
      try { if (zuQdIoObj && typeof ZuQuotaDetail !== "undefined" && ZuQuotaDetail) ZuQuotaDetail.release(zuQdIoObj); } catch (eQd) { }   // 套餐额度详情：实例销毁即撤销其弹框绑定
      clearInterval(heavyTimer);
      /* v498：先走 startLiveSpeed 的 stop 路径（桌面=退订桥并清实例心跳，手机=空清理），下面
       * 的 clearInterval 与 bridgeDetach 兜底字面量、均与之幂等（评审 r1 MINOR-2：stop 不再
       * 悬空；复审修复：stop 本体即含 bridgeDetach，满足规格「stop 退订并清理实例计时器」）。 */
      if (typeof stopLiveSpeed === "function") stopLiveSpeed();
      clearInterval(bridge.timer);   // v71：pane 销毁即停能力检测并释放 store 订阅
      clearInterval(subRateTimer);   // v97：子代理面板速率刷新定时器
      subRateTimer = 0;
      subPopMode = "closed"; subPopEntry = null; subPopSig = "";   // v217：浮层态随实例销毁复位
      if (subPopHideTimer) { clearTimeout(subPopHideTimer); subPopHideTimer = 0; }
      /* v244：重启请求在途的两路还原定时器随实例销毁（热重载后旧实例闭包不留 90s 滞留） */
      if (relaunchAckTimer) { clearTimeout(relaunchAckTimer); relaunchAckTimer = 0; }
      if (relaunchAliveTimer) { clearTimeout(relaunchAliveTimer); relaunchAliveTimer = 0; }
      if (relaunchConfirmTimer) { clearTimeout(relaunchConfirmTimer); relaunchConfirmTimer = 0; }   // v379 review：5s 确认还原定时器随实例销毁
      if (typeof stopQianwenPoll === "function") stopQianwenPoll();   // issue #399：千问登录状态轮询随实例销毁
      bridgeDetach(bridge.handle);
      /* clean 分叉：无 rAF 的环境（测试夹具关掉 rAF、精简宿主）里 cancelAnimationFrame 不存在——上游这行不设防，
       * 只是被资源中心缺省开时的 dispose 包装链吞掉了；分叉资源中心缺省关，异常会冒到销毁链上。与 08 分片同款守卫。 */
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      cancelTipGrace();
      tipHoverCancel();   // v439：悬停门槛排程随实例销毁，不留跨代定时器
      trackArmed = false;   // F-01 规则 21：循环随实例销毁熄火（heavy 自愈与 trackResume 均经 inactive() 自拒）
      trackOvPending = false;   // v728：在途的渲染后对账随实例销毁撤销
      if (trackOvTimer) { clearTimeout(trackOvTimer); trackOvTimer = 0; }
      trackOvPosted = false;
      if (excCopied) clearTimeout(excCopied.timer);
      if (themeObserver) themeObserver.disconnect();
      clearPillSurface();
      if (quotaSelectionObserver) quotaSelectionObserver.disconnect();
      quotaSelectionObserver = null; quotaPaneRoot = null; quotaSelection = null;
      if (hcObserver) hcObserver.disconnect();   // v105：停弹层压缩按钮观察器
      if (trackRo) { trackRo.disconnect(); trackRo = null; }   // 信号驱动批：track 尺寸信号观察器随实例销毁
      clearTimeout(acFlashTimer); acFlashTimer = 0;   // v189：阈值行高亮计时器随实例销毁
      closeCompactDlg();   // v105：本实例打开的确认弹框与 Esc/Enter 监听一并摘除
      cleanupMpModal();   // v130：本实例打开的模型拉取弹窗与 Esc 监听一并摘除（body 级 DOM 不随 pane 走）
      restoreModelPuller();   // v132：pane 关闭后同步摘除宿主设置页按钮（其余实例的 enhance 会重建）
      globalListeners.forEach(function (binding) {
        binding[0].removeEventListener(binding[1], binding[2], binding[3]);
      });
      globalListeners = [];
      releasePads();
      if (ctxBtnCache) { restoreCtxButton(ctxBtnCache); ctxBtnCache = null; }   // v92：还原原生按钮形态
      restoreQuotaChip();   // v95：摘除额度 chip（不留孤儿节点）
      if (quotaRespProbe) { try { quotaRespProbe.remove(); } catch (e) { } quotaRespProbe = null; }   // v382：离屏测量节点随实例销毁
      /* v382 收口 review：测试/诊断缝按实例创建覆盖赋值，quotaSeamInst 是本实例闭包令牌（11 分片），
       * 只有缝仍归属本实例（最后创建者）时才删键，防多实例下先建者 dispose 抄掉后建实例的缝。 */
      if (typeof window !== "undefined" && window.__zusageQuotaFns && window.__zusageQuotaFns.__zuInst === quotaSeamInst) {
        try { delete window.__zusageQuotaFns; } catch (e) { window.__zusageQuotaFns = undefined; }
      }
      /* v383：Git 响应式测试/诊断缝同款按实例清理（本实例闭包令牌 gitSeamInst 在 11 分片） */
      if (typeof window !== "undefined" && window.__zusageGitFns && window.__zusageGitFns.__zuInst === gitSeamInst) {
        try { delete window.__zusageGitFns; } catch (e) { window.__zusageGitFns = undefined; }
      }
      restoreEnhanceBtn(true);   // v344：摘除增强按钮（清相位与定时器，不留孤儿节点）；v344.3：dispose 中断在途增强请求
      restoreTpsChip();   // v146：摘除精简模式速率 chip（含在显 tooltip）
      restoreMarketChip();   // v661：摘掉行情芯片（含在显详情卡；pane 回收时防卡悬挂）
      restoreGitChip();   // v96：摘掉本 pane 的 Git chip（含在显 tooltip）
      restoreSysmonChip();   // v356：摘掉本 pane 的系统状态 chip（含在显 tooltip）
      if (typeof sysmonWantRecalc === "function") sysmonWantRecalc();   // v356 review：dispose 后 chip 早退分支不触发重算，须无条件补发（末实例销毁即停采样）
      /* v180 review：行内速率 chip 挂在宿主 Agent 行内（非条面自家节点），dispose
       * 不摘会在 pane 输入框暂时不可见被协调器回收时冻结在旧速率上、悬停还弹出
       * 已 dispose 实例的 tooltip——趁 wantedEl/composer 尚在按 pane 根摘净。
       * v334：工作流卡（.zu-wfrun）与状态面板行（.zu-substat）chip 同性质同摘。 */
      try {
        var srr = subRowPaneRoot();
        if (srr) {
          var staleChips = srr.querySelectorAll(".zu-subrate,.zu-wfrun,.zu-substat");
          for (var sc = 0; sc < staleChips.length; sc++) { try { staleChips[sc].remove(); } catch (e) { } }
          if (subTipFor && (srr.contains(subTipFor) || !subTipFor.isConnected)) hideSubTip();
        }
      } catch (e) { }
      wantedEl = composer = cardCache = null;
      closeMore(false);
      morePanel.remove();
      if (typeof probeHost !== "undefined" && probeHost) probeHost.remove();   // v757：窄宽探针的常驻容器随实例摘除
      bar.remove();
      panel.remove();   // v80：面板挂 body，dispose 需单独摘除
      var arcBodyDlg = typeof arcLogDlgFind === "function" ? arcLogDlgFind() : null;
      if (arcBodyDlg) arcBodyDlg.remove();   // v619：记录弹框挂 body（逃面板 transform 困局），dispose 只摘**本实例**的（按令牌，不误删别的窗格的）
      if (typeof arcLogDlgEsc === "function") arcLogDlgEsc(null, false);   // v623：摘掉弹框打开期间挂的 Escape 监听
      subPanel.remove();
      if (typeof statChartClose === "function") statChartClose();
      tip.remove();
      excBubble.remove();
    }
    /* ==================== T027 社区讨论导航挂载（specs/community.md §3.2、bridge-contract §5.3/§5.4） ====================
     * 门控为真（05 分片 zuCommunityNavEnabled 读 window.__zusagePluginState.community 最小布尔投影）且锚点
     * （本插件 insights 条目，zuCommunityNavFindAnchor 属性严格全等定位）在位时，在锚点之后插入一枚独立
     * <button type="button">（不嵌进锚点内部、不克隆不替换宿主节点，nav.primary 既有条目零增删零换序）。
     * 类名整串借宿主条目（同一文档命中宿主编译产物：悬停态/焦点环/深浅主题/reduced-motion 全随宿主 Token，
     * 零自有颜色、字号与层级字面量）；图标 zuIcon("messageSquare")（清单里社区视图的 icon 写作
     * message-square；ZU_ICONS 的键只许字母数字——zuUiLocalShape 的登记形状检查，带连字符会让
     * 「随包图标就地更新」整包被拒——故登记名去掉连字符；T059 起登记进 00-ui-a，此前借用 chat 气泡；工厂带 typeof 守卫，错名静默落 dot 占位，
     * 故有静态用例钉住注册表里有这个键）；可访问名走 L() 双语（title/aria-label＋可见文字节点）。
     * 点击复用 openCommunity（同一函数对象，09 分片 T017/T021 打开链：500ms 合并窗/在途记录/提示条全共用，
     * 不另起请求通道）；preventDefault＋stopPropagation 不冒泡成宿主点击；pointerdown 只 stopPropagation
     * （宿主导航容器按 pointerdown 收焦点/选中态，不误认；不 preventDefault——会连带取消后续 click）；
     * keydown Enter/Space 等价点击且 preventDefault 抑制按钮原生二次 click。监听只挂自有节点（节点摘除即
     * 监听消失），零 document/window 级监听、零定时器、零观察器——React 重绘的局部观察与合并
     * 刷新归 T029，本函数幂等可被任意节拍重复调用。
     * 节点带 data-zusage-community-nav（05 分片常量，对账识别）＋代际属性（热重载旧代残留由新一代摘除自愈；
     * 同代多实例只认领不重建，恰一个节点）。门控翻假（更高 revision 的 sidebarVisible:false 经 T025 槽→
     * syncUpdate 必达）与锚点缺席（§3.2「找不到锚点则不挂」，fail-closed）都只经实例缓存摘自有节点——
     * 门控为假的整条路径零 DOM 查询零建监听。缓存指向的节点被外层抛弃（React 重建容器）即视为无节点重建。
     * 调度：api.syncUpdate 包装（T025 槽变化→实例通知必经）＋spawn 尾首拍；本实例 dispose 的完整卸载
     * （摘节点）归 T028 接线，偏好仅关闭时不调 zuCommunityOpenDispose（在途打开存活到终态，T021 接口）。
     * T028 卸载口径（specs/community.md §3.2「关闭、销毁、热更新时移除自有节点与监听」）：三条卸载
     * 路径全走实例缓存与 05 分片的文档级持有计数（zuCommunityNavHold/Release）——①关开关＝门控翻假，
     * sync 内 Unmount（缓存空即零开销，末持有者先到先摘）；②销毁＝dispose 接线 zuCommunityNavDispose
     * （引用计数归 0 才摘本代节点，其余实例先销毁时节点存活、恰一个仍可点）；③热更新＝旧代 stale/
     * instanceDisposed 双守卫不再对账（迟到的 sync 挂不回去），新代首拍 sweep 本代标记的旧残留重建，
     * 旧代计数随旧代 dispose 收敛归 0 且摘除核对代际、不误伤新代节点。卸载零残留：只 remove 自有
     * 节点本身，宿主 nav.primary 既有条目（含 insights）零增删零换序零属性写入。
     * T029 React 重绘（specs/community.md §3.2）：主路径仍是 syncUpdate（幂等自愈：锚点换了就搬、
     * 重复恰一个、四类重绘最迟一拍收敛）；观察器只做条件性补充——仅门控真且节点已挂时建立，观察
     * 锚点容器的父层＋容器本身（局部，绝不 document／body），rAF 合并回调（一拍 N 次变更一次
     * sync），回调只调幂等 sync；门控翻假／锚点缺席 unmount／实例 dispose 立即 disconnect，未启用
     * 社区导航时全文档零观察器。监听归属（A01 建议）：处理器数组随节点存，认领即重绑到认领实例
     * 闭包——先挂实例 dispose 后点击仍走存活实例的 openCommunity。无周期定时器、无 Fiber、无
     * 中文文本匹配。 */
    var ZU_CMTY_NAV_GEN_ATTR = "data-zusage-community-nav-gen";
    var ZU_CMTY_NAV_DOT_ATTR = "data-zusage-community-nav-dot";
    var zuCmtyNavNode = null;   /* 本实例认领的自有导航按钮（实例缓存：摘除走缓存、门控假零查询；多实例共享同一 DOM 节点） */
    /* ---------- T066 未读小圆点（specs/community.md §6「仅社区入口」）----------
     * 圆点是导航按钮的子节点（随按钮节点同生共死：unmount／dispose／门控翻假摘按钮即摘圆点，
     * 无独立清理路径）；显示条件＝05 分片 zuCommunityNavUnread()（持久槽未读位）为真。
     * 上色用宿主语义色变量（零裸色：色值全部来自 var，宿主缺失时回落插件 Token 同源变量）；
     * 尺寸是自有几何常量（非颜色/字号/层级）。幂等：状态不变零写（含位置对账的值守卫）。 */
    function zuCommunityNavDotOf(n) {
      try {
        for (var c = n.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 1 && c.getAttribute && c.getAttribute(ZU_CMTY_NAV_DOT_ATTR) === "1") return c;
        }
      } catch (eScan) { }
      return null;
    }
    function zuCommunityNavDotSync(n, doc, want) {
      var dot = zuCommunityNavDotOf(n);
      if (want && !dot) {
        try {
          dot = doc.createElement("span");
          dot.setAttribute(ZU_CMTY_NAV_DOT_ATTR, "1");
          dot.setAttribute("aria-hidden", "true");
          dot.style.backgroundColor = "var(--zu-ui-c-danger,var(--color-destructive))";   /* 无回退：T027 块零裸色；内层写法登记在 tests/overlay-ui-token-wraps 的 GOLD_FORMS */
          dot.style.width = "7px";
          dot.style.height = "7px";
          dot.style.borderRadius = "9999px";
          dot.style.marginLeft = "6px";
          dot.style.marginRight = "2px";
          dot.style.display = "inline-block";
          dot.style.flex = "0 0 auto";
          n.appendChild(dot);
        } catch (eDot) { }
      } else if (!want && dot && dot.parentNode) {
        try { dot.parentNode.removeChild(dot); } catch (eDotRm) { }
      }
      try {
        /* 位置对账：标签刷新重排后圆点恒在末子节点（值守卫，就位零写）。末子节点读取兼容两套夹具桩：
         * assets-view-dom 有 lastChild；mini-dom 没有（退化到 lastElementChild——文字节点不算元素，语义相同）。 */
        var last = (n.lastChild !== undefined) ? n.lastChild : n.lastElementChild;
        if (dot && dot.parentNode === n && last !== dot) n.appendChild(dot);
      } catch (ePos) { }
    }
    function zuCommunityNavUnmount() {
      zuCmtyNavObsStop();   /* T029：卸载即断开局部观察器（观察器空时是零成本空转；先于缓存早退，防「缓存空但观察器仍在」的残留） */
      var n = zuCmtyNavNode;
      zuCmtyNavNode = null;
      if (!n) return;
      try { if (typeof zuCommunityNavRelease === "function") zuCommunityNavRelease(); } catch (eNavRel) { }   /* T028：缓存非空即持有一次，摘除即释放（引用计数平衡；缓存空不释放别人的计数） */
      try {
        if (n.parentNode && typeof n.removeChild === "function") n.parentNode.removeChild(n);
        else if (typeof n.remove === "function") n.remove();
      } catch (eNavRm) { }
    }
    /* 监听绑定/重绑（T029，A01 复核建议）：处理器数组随节点存（zuCmtyNavHandlers），认领路径按它
     * 摘旧绑新——监听归属转移到认领（存活）实例闭包，先挂实例 dispose 后点击仍走活实例的
     * openCommunity。绑定只发生在 Build 与认领两处，普通 sync 只做引用比对不动监听（无翻烙饼）。 */
    function zuCommunityNavBind(b) {
      var handlers = [
        ["click", function (ev) {   /* 与设置底栏入口同一条打开链（T021：合并窗按窗口语义跨入口生效） */
          try { if (ev && ev.stopPropagation) ev.stopPropagation(); } catch (eStop) { }
          try { if (ev && ev.preventDefault) ev.preventDefault(); } catch (ePre) { }
          openCommunity(ev);
        }],
        ["pointerdown", function (ev) {   /* 按下不冒泡：宿主导航容器不误认；不 preventDefault（会取消后续 click） */
          try { if (ev && ev.stopPropagation) ev.stopPropagation(); } catch (ePd) { }
        }],
        ["keydown", function (ev) {   /* 键盘等价路径（09 分片提示条同款判定）；preventDefault 抑制原生二次 click */
          if (ev && (ev.key === "Enter" || ev.key === " ")) {
            try { if (ev.stopPropagation) ev.stopPropagation(); } catch (eKs) { }
            try { if (ev.preventDefault) ev.preventDefault(); } catch (eKp) { }
            openCommunity(ev);
          }
        }]
      ];
      for (var i = 0; i < handlers.length; i++) {
        try { b.addEventListener(handlers[i][0], handlers[i][1]); } catch (eBind) { }
      }
      try { b.zuCmtyNavHandlers = handlers; } catch (eStore) { }
      return handlers;
    }
    function zuCommunityNavRebind(n) {
      var old = null;
      try { old = n && n.zuCmtyNavHandlers ? n.zuCmtyNavHandlers : null; } catch (eOldH) { old = null; }
      if (old) {
        for (var i = 0; i < old.length; i++) {
          try { n.removeEventListener(old[i][0], old[i][1]); } catch (eUn) { }
        }
      }
      return zuCommunityNavBind(n);
    }
    function zuCommunityNavBuild(anchor, label) {
      var doc = typeof document !== "undefined" ? document : null;
      if (!anchor || !doc || typeof doc.createElement !== "function") return null;
      var b;
      try { b = doc.createElement("button"); } catch (eCreate) { return null; }
      if (!b || typeof b.setAttribute !== "function") return null;
      try {
        b.setAttribute("type", "button");   /* 独立 button[type=button]，可聚焦、原生键盘语义 */
        var cls = anchor.getAttribute("class");   /* 借宿主条目类名：悬停/焦点环/主题全随宿主，不写自有颜色字号 */
        if (cls) b.setAttribute("class", cls);
        b.setAttribute(ZU_COMMUNITY_NAV_ATTR, "1");   /* 05 分片常量：本模块自有导航按钮标记 */
        b.setAttribute(ZU_CMTY_NAV_GEN_ATTR, String(MY_GEN));   /* 代际随节点：换代残留可识别摘除 */
        if (label) { b.setAttribute("title", label); b.setAttribute("aria-label", label); }   /* 可访问名走 L() 双语 */
      } catch (eAttr) { return null; }
      try {
        if (typeof zuIcon === "function" && typeof doc.createElement === "function") {
          var holder = doc.createElement("span");
          holder.innerHTML = zuIcon("messageSquare", 16, "size-4");   /* 固定工厂产物（ZU_ICONS 的 messageSquare），无用户输入 */
          if (holder.firstChild) b.appendChild(holder.firstChild);
        }
        if (label && typeof doc.createTextNode === "function") b.appendChild(doc.createTextNode(label));
      } catch (eBody) { }
      try { zuCommunityNavBind(b); } catch (eListen) { }
      return b;
    }
    function zuCommunityNavSync(scope) {
      if (typeof instanceDisposed !== "undefined" && instanceDisposed) return;   /* T028：已销毁实例的迟到 sync（instances 数组不摘除，帧推送仍会调到）不再做任何导航对账——含门控真时的锚点查询，卸载后 syncUpdate 路径零本模块 DOM 开销 */
      if (typeof stale === "function" && stale()) return;   /* 换代旧实例不再动 DOM（新一代 sync 接管/清理） */
      if (typeof mobileMode !== "undefined" && mobileMode) { zuCommunityNavUnmount(); return; }   /* 远控页无宿主导航 */
      var enabled = false;
      try { enabled = typeof zuCommunityNavEnabled === "function" ? !!zuCommunityNavEnabled() : false; } catch (eGate) { enabled = false; }
      if (!enabled) { zuCommunityNavUnmount(); return; }   /* 门控为假（含翻假）：只走缓存摘除，零 DOM 查询零建监听 */
      var anchor = null;
      try { anchor = typeof zuCommunityNavFindAnchor === "function" ? zuCommunityNavFindAnchor(scope) : null; } catch (eFind) { anchor = null; }
      var doc = typeof document !== "undefined" ? document : null;
      var bar = anchor && anchor.parentNode ? anchor.parentNode : null;
      if (!anchor || !bar || !doc) { zuCommunityNavUnmount(); return; }   /* 锚点缺席 fail-closed（§3.2「找不到锚点则不挂」） */
      if (zuCmtyNavNode && (!zuCmtyNavNode.parentNode || typeof zuCmtyNavNode.parentNode.nodeType !== "number")) {
        zuCmtyNavNode = null;   /* 自有节点被外层抛弃（React 重建导航容器等）：按无节点重建 */
        try { if (typeof zuCommunityNavRelease === "function") zuCommunityNavRelease(); } catch (eOrphRel) { }   /* T028：抛弃即释放持有，重建时再 Hold（计数不涨） */
      }
      var unread = false;
      try { unread = typeof zuCommunityNavUnread === "function" ? zuCommunityNavUnread() === true : false; } catch (eUnread) { unread = false; }   /* T066：未读位（持久槽），缺函数按无圆点 */
      var label = L("社区讨论", "Community") + (unread ? L("（有未读动态）", " (unread)") : "");   /* T066：可访问名带未读态 */
      if (!zuCmtyNavNode) {
        var existing = null;
        try { existing = typeof zuCommunityNavOwn === "function" ? zuCommunityNavOwn(scope) : null; } catch (eOwn) { existing = null; }
        if (existing && typeof existing.getAttribute === "function" &&
            existing.getAttribute(ZU_CMTY_NAV_GEN_ATTR) === String(MY_GEN)) {
          zuCmtyNavNode = existing;   /* 同窗同代兄弟实例先挂的：认领不重建（多实例/多拍恰一个节点） */
          try { if (typeof zuCommunityNavHold === "function") zuCommunityNavHold(); } catch (eAdoptHold) { }   /* T028：认领也是持有（引用计数），否则先挂实例先销毁会把仍存活的节点摘走 */
          try { zuCommunityNavRebind(existing); } catch (eAdoptRe) { }   /* T029（A01 建议）：认领即重绑——监听归属转移到认领实例闭包，先挂实例 dispose 后点击走活实例的 openCommunity */
        } else {
          if (existing) { try { existing.parentNode.removeChild(existing); } catch (eOld) { } existing = null; }   /* 上一代残留：摘除自愈（旧代的持有由旧代实例自己的 dispose 收敛） */
          var built = null;
          try { built = zuCommunityNavBuild(anchor, label); } catch (eBuild) { built = null; }
          if (!built) return;   /* 造不出（缺 document/属性不可写）：fail-closed 不挂、不报错 */
          try { bar.insertBefore(built, anchor.nextSibling); } catch (eIns) { return; }
          zuCmtyNavNode = built;
          try { if (typeof zuCommunityNavHold === "function") zuCommunityNavHold(); } catch (eBuildHold) { }   /* T028：新建持有 */
        }
      }
      var n = zuCmtyNavNode;
      try {
        if (n.parentNode !== bar || anchor.nextSibling !== n) bar.insertBefore(n, anchor.nextSibling);   /* 位置对账：锚点被 React 重建/条目重排后搬回锚点之后（insertBefore 移动保留监听） */
      } catch (ePos) { }
      try { zuCommunityNavDotSync(n, doc, unread); } catch (eDotSync) { }   /* T066：圆点增删与就位（幂等，状态不变零写）；随按钮节点同生共死 */
      try {
        if (n.getAttribute("title") !== label) {   /* 可访问名跟随语言与未读态（title/aria-label＋可见文字节点；文字节点摘旧插新不动圆点——它不是文字节点） */
          n.setAttribute("title", label);
          n.setAttribute("aria-label", label);
          for (var c = n.firstChild; c; ) {
            var nxt = c.nextSibling;
            if (c.nodeType === 3) { try { n.removeChild(c); } catch (eTxt) { } }
            c = nxt;
          }
          if (typeof doc.createTextNode === "function") n.appendChild(doc.createTextNode(label));
          try { var d2 = zuCommunityNavDotOf(n); var last2 = (n.lastChild !== undefined) ? n.lastChild : n.lastElementChild; if (d2 && last2 !== d2) n.appendChild(d2); } catch (eDotPos) { }   /* T066：标签重插后圆点归位末子节点 */
        }
      } catch (eLbl) { }
      try { zuCmtyNavObsEnsure(bar); } catch (eEns) { }   /* T029：门控真且节点已挂才持有局部观察器（随容器换位重挂）；门控假/unmount/dispose 路径不经过这里 */
    }
    /* ---------- T029 React 重绘（specs/community.md §3.2「重绘：优先复用 Overlay 更新节拍，必要时
     * 只观察导航局部容器并合并刷新」）---------- 主路径仍是实例 syncUpdate（幂等：锚点换了就搬、
     * 重复恰一个），观察器只补「容器被换/条目重建后等不到下一次帧推送」的空窗：仅门控为真且自有
     * 节点已挂时建立，观察对象＝锚点容器的父层（容器整段被换也能收到）＋容器本身（条目级增删），
     * 绝不观察 document／body；回调经 rAF 合并（一拍 N 次变更一次 sync；无 rAF 的切片沙箱直接
     * 同步调幂等 sync）；门控翻假／锚点缺席 unmount／实例 dispose 立即 disconnect——未启用社区
     * 导航时全文档零观察器。回调里只调幂等的 zuCommunityNavSync（缺省 document scope，
     * 健康态恰一次锚点查询、零 DOM 写入，观察器自身写入引发的下一拍天然终止）。 */
    var zuCmtyNavObserver = null, zuCmtyNavObsBar = null, zuCmtyNavObsQueued = 0;
    function zuCmtyNavObsStop() {
      try { if (zuCmtyNavObserver && typeof zuCmtyNavObserver.disconnect === "function") zuCmtyNavObserver.disconnect(); } catch (eStop) { }
      zuCmtyNavObserver = null; zuCmtyNavObsBar = null;
    }
    function zuCmtyNavObsFire() {
      if (zuCmtyNavObsQueued) return;
      zuCmtyNavObsQueued = 1;
      if (typeof requestAnimationFrame !== "function") { zuCmtyNavObsQueued = 0; try { zuCommunityNavSync(); } catch (eFire) { } return; }
      requestAnimationFrame(function () {
        zuCmtyNavObsQueued = 0;
        try { zuCommunityNavSync(); } catch (eRaf) { }
      });
    }
    function zuCmtyNavObsEnsure(bar) {
      if (typeof MutationObserver !== "function" || !bar) return;   /* 沙箱/老内核无观察器：退化为 sync 节拍自愈 */
      var parent = bar.parentElement || bar;   /* 局部：导航容器的父层（容器整段被换也能收到）；父层缺席退化为容器本身 */
      if (zuCmtyNavObserver) {
        if (zuCmtyNavObsBar === bar) return;
        try { if (typeof zuCmtyNavObserver.disconnect === "function") zuCmtyNavObserver.disconnect(); } catch (eRe) { }
      }
      try {
        if (!zuCmtyNavObserver) zuCmtyNavObserver = new MutationObserver(zuCmtyNavObsFire);
        zuCmtyNavObserver.observe(parent, { childList: true });
        if (parent !== bar) zuCmtyNavObserver.observe(bar, { childList: true });
        zuCmtyNavObsBar = bar;
      } catch (eObs) { zuCmtyNavObsStop(); }
    }
    /* T028 实例销毁路径（dispose 接线）：释放本实例持有；计数归 0 的最后一个持有者把本代节点从
     * DOM 摘掉（零残留：不留占位/属性/监听——监听随节点消失），其余实例先销毁时节点存活、缓存与
     * 监听原样（点开链同代内仍通：seam 是进程级，pane 级 dispose 只清该实例的在途与提示条）。
     * 摘除前核对节点代际：热更换代时本代节点可能已被新一代 sweep 换新（parentNode 已空或 gen 已
     * 是新代）——只摘本代的，绝不误伤新一代重建的节点；旧代实例此后 instanceDisposed/stale 双守卫
     * 不再做任何对账，旧代迟到的 sync 挂不回去。偏好仅关闭走门控翻假路径（sync 内 Unmount，引用
     * 计数随之归 0），不经这里；这里也不调 zuCommunityOpenDispose（在途打开存活到终态，T021 接口）。 */
    function zuCommunityNavDispose() {
      zuCmtyNavObsStop();   /* T029：实例销毁即断开本实例的局部观察器（其余实例的观察器与节点不受影响，其下一拍 sync 会重新 Ensure） */
      var n = zuCmtyNavNode;
      zuCmtyNavNode = null;
      var left = 1;
      try { left = typeof zuCommunityNavRelease === "function" ? zuCommunityNavRelease() : 1; } catch (eRel) { left = 1; }
      if (left > 0 || !n) return;   /* 还有别的实例持有：节点留着（其余实例仍恰一个且可点） */
      try {
        var mine = !n.getAttribute || n.getAttribute(ZU_CMTY_NAV_GEN_ATTR) === String(MY_GEN);   /* 只摘本代：换代后缓存指向的可能是新一代节点 */
        if (mine && n.parentNode && typeof n.removeChild === "function") n.parentNode.removeChild(n);
        else if (mine && typeof n.remove === "function") n.remove();
      } catch (eDispRm) { }
    }
    /* 3.0 渲染端热更新状态迁移（U01）：元素在设置面板内的稳定定位——data 属性优先，其次面板内的 tag.class 链。
     * 热更新是整条重注入（分片共享同一闭包，无法局部替换），上一代在卸载前导出、新代首个实例认领。 */
    function zuUiPath(el) {
      if (!el || el === panel || !(el.closest && panel.contains) || !panel.contains(el)) return null;
      var key = el.getAttribute ? el.getAttribute("data-arc-key") : null;
      if (key) return '[data-arc-key="' + key + '"]';
      var sec = el.getAttribute ? el.getAttribute("data-sec") : null;
      if (sec && el.classList && el.classList.contains("zu-navitem")) return '.zu-navitem[data-sec="' + sec + '"]';
      var parts = [], cur = el;
      while (cur && cur !== panel && cur.tagName) {
        var parent = cur.parentElement;
        var same = parent ? Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; }) : [cur];
        parts.unshift(cur.tagName.toLowerCase() + (cur.classList && cur.classList.length ? "." + cur.classList[0] : "") +
          (same.length > 1 ? ":nth-of-type(" + (same.indexOf(cur) + 1) + ")" : ""));
        cur = parent;
      }
      return parts.join(" > ") || null;
    }
    var pendingUiImport = null;   /* 3.0：已认领、还没导入的上一代快照（导入排在下一只 0ms 定时器上；后台标签页里它可能被拖到近一秒） */
    var api = {
      pid: pid, slot: slot, dispose: dispose,
      uiOwner: function () { return settingsOwnerId; },   /* 3.0：热更新状态迁移的实例身份（面板归属 id） */
      /* 3.0：认领到的快照先扣在实例上，导入的那只定时器到点才套用。这段时间里再热更新一次，导出的必须还是这份快照——
       * 此时面板还没恢复，按现状导出就成了「面板关着」，用户的状态在这一连串重注入里丢掉 */
      deferUiImport: function (snap) {
        pendingUiImport = snap;
        setTimeout(function () { try { api.importUiState(snap); } catch (e) { } }, 0);
      },
      /* 3.0：导出可迁移的 UI 状态——面板开合、分区、滚动、焦点与选区、未保存的草稿与筛选文本。
       * fields：面板里全部可编辑文本类字段（文本／数字等 input、textarea、select；勾选框与按钮不算）的当前值，按稳定路径。
       *   带「保存」按钮的文本框（行情 Token 等）、筛选框、正在键入的输入都靠它带过去；新代回填后相同的值原样不动，
       *   不同的写回（不派发事件，不触发任何保存）。
       * drafts：核销参数里「改过没保存」的——已触发 change 的（arcDirty），以及正在键入、还没失焦的（面板的草稿标记是
       *   change 时才打的：只认 arcDirty 会恰好漏掉正在输入的那一格）；后者值与已保存的相同就不算。 */
      exportUiState: function () {
        if (inactive()) return null;
        if (pendingUiImport) return pendingUiImport;   /* 认领了还没导入：用户的状态是那份快照，不是尚未恢复的现状 */
        var isOpen = panel.classList.contains("open");
        var body = panel.querySelector(".zu-settings-body");
        var focusEl = document.activeElement;
        var focusPath = isOpen && focusEl && panel.contains(focusEl) ? zuUiPath(focusEl) : null;
        var drafts = {}, fields = null;
        var view = !isOpen ? null : (typeof lastQuotaAll !== "undefined" && lastQuotaAll && typeof lastQuotaAll === "object" &&
          lastQuotaAll.autoReset && typeof lastQuotaAll.autoReset === "object" ? lastQuotaAll.autoReset : null);
        if (isOpen) {
          var eds = panel.querySelectorAll("input, textarea, select");
          for (var i = 0; i < eds.length; i++) {
            var ed = eds[i], ty = String(ed.type || ed.tagName.toLowerCase()).toLowerCase();
            if (ed.disabled || ty === "checkbox" || ty === "radio" || ty === "button" || ty === "submit" || ty === "reset" || ty === "hidden" || ty === "file" || ty === "image") continue;
            var path = zuUiPath(ed);
            if (!path) continue;
            var k = ed.getAttribute("data-arc-key");
            var editing = ed === focusEl && (!view || !view.cfg || String(view.cfg[k]) !== ed.value);
            if (k && ed.classList.contains("zu-arc-num") && ((state.arcDirty && state.arcDirty[k]) || editing)) drafts[k] = ed.value;
            if (!fields) fields = {};
            fields[path] = ed.value;
          }
        }
        var op = panel.querySelector("select.zu-arc-op");
        return { owner: settingsOwnerId, pid: pid, slot: slot, open: isOpen,
          section: typeof activeSettingsSec === "function" ? activeSettingsSec() : null,
          scroll: body && isOpen ? [body.scrollTop, body.scrollLeft] : null,
          focus: focusPath,
          selection: focusPath && focusEl && typeof focusEl.selectionStart === "number" ? [focusEl.selectionStart, focusEl.selectionEnd] : null,
          drafts: drafts,
          draftOp: isOpen && op && state.arcDirty && state.arcDirty.expire_gate_mode ? op.value : null,
          fields: fields };
      },
      /* 3.0：按上一代的快照恢复。面板原本开着才恢复；文本类字段先整体写回（新代已按配置回填过，只有不同的才动），
       * 再把草稿标回 dirty（不被真值回填冲掉）；焦点只在文档仍有焦点时落回原元素（宿主输入框的焦点从不属于这里：
       * 焦点在面板外就不记；写回的焦点让各处回填的「正在输入不覆写」豁免照常生效）。任何一步失败都不影响新代运行。 */
      importUiState: function (snap) {
        pendingUiImport = null;
        if (!snap || !snap.open || inactive()) return false;
        if (!(typeof openSettings === "function" && openSettings(snap.section ? { section: snap.section } : {})) &&
            !panel.classList.contains("open")) return false;
        try {
          if (snap.fields && typeof snap.fields === "object") {
            for (var p in snap.fields) {
              if (!Object.prototype.hasOwnProperty.call(snap.fields, p)) continue;
              var f = panel.querySelector(p);
              if (f && typeof f.value === "string" && !f.disabled && f.value !== snap.fields[p]) f.value = snap.fields[p];
            }
          }
          if (snap.drafts && typeof snap.drafts === "object") {
            for (var k in snap.drafts) {
              if (!Object.prototype.hasOwnProperty.call(snap.drafts, k)) continue;
              var el = panel.querySelector('.zu-arc-num[data-arc-key="' + k + '"]');
              if (!el) continue;
              el.value = snap.drafts[k];
              if (!state.arcDirty || typeof state.arcDirty !== "object") state.arcDirty = {};
              state.arcDirty[k] = true;
            }
          }
          if (snap.draftOp) {
            var op = panel.querySelector("select.zu-arc-op");
            if (op) { op.value = snap.draftOp; if (!state.arcDirty || typeof state.arcDirty !== "object") state.arcDirty = {}; state.arcDirty.expire_gate_mode = true; }
          }
          var body = panel.querySelector(".zu-settings-body");
          if (body && snap.scroll) { body.scrollTop = snap.scroll[0]; body.scrollLeft = snap.scroll[1]; }
          if (snap.focus && typeof document.hasFocus === "function" && document.hasFocus()) {
            var target = panel.querySelector(snap.focus);
            if (target && typeof target.focus === "function") {
              target.focus();
              if (snap.selection && typeof target.setSelectionRange === "function") { try { target.setSelectionRange(snap.selection[0], snap.selection[1]); } catch (eSel) { } }
            }
          }
        } catch (eUi) { }
        return true;
      },
      ownsComposer: function (el) { return !inactive() && composer === el; },
      openMascotSettings: function (host) {
        if (inactive() || !host || typeof zuMascotHostOf !== "function" || zuMascotHostOf(wantedEl || composer) !== host) return false;
        if (typeof zuPetCenter !== "undefined" && zuPetCenter) { try { zuPetCenter.setTab("manage"); } catch (ePcM) { } }   // v574：右键直达落「宠物管理」Tab
        if (typeof openSettings === "function") {
          openSettings({ section: "mascot", focusOrigin: document.activeElement });
          return true;
        }
        if (!panel.classList.contains("open")) gear.click();
        activateSettingsSec("mascot");
        var nav = panel.querySelector('.zu-navitem[data-sec="mascot"]');
        if (nav && nav.focus) nav.focus();
        return true;
      },
      attach: function (el, sid) {   // 协调器派发：pane 最靠下的可见输入框 + 其 data-session-id
        if (inactive()) return;
        var nextSid = sid || "";
        var mascotSessionChanged = pendingSid && nextSid && pendingSid !== nextSid;
        wantedEl = el;
        pendingSid = nextSid;
        if (typeof zuMascotNotify === "function" && el) {
          try { zuMascotNotify(el, mascotSessionChanged ? null : undefined); } catch (e) { }
        }
        heavy();   // 立即对账（composer 重建/pane 关闭的最快收敛路径）
      },
      render: render,
      applyBarTheme: applyBarTheme,
      syncUpdate: function () { syncUpdate(); try { if (typeof zuCommunityNavSync === "function") zuCommunityNavSync(); } catch (eCmtyNavSync) { } },   /* T027：社区导航入口挂实例 sync 节拍（T025 槽变化→实例通知必经；门控假零 DOM 查询；分片缺席的切片沙箱直接跳过） */
      themeBusy: function () { return zuThemePaneBusy; },
      themeCapabilityChanged: function () {
        /* The client may have been replaced (hot reload / theme domain coming online after boot).
         * A center bound to the old client would stay disabled forever, so rebuild it whenever
         * the theme section is the active section and the bound client differs from the live one.
         * typeof guards keep this safe in builds without the theme shards (mobile userscript). */
        var centerStale = zuThemeCenterInstance && typeof zuThemeClientRef === "function" && zuThemeClientRef() !== zuThemeCenterInstanceClient;
        var clientGone = typeof zuThemeClient === "undefined" || !zuThemeClient;
        if ((clientGone || centerStale) && typeof zuThemeCenterStop === "function") zuThemeCenterStop();
        if (panel.classList.contains("open") && typeof zuThemeNavAtBuild !== "undefined" && zuThemeNavAtBuild !== zuSectionVisible("theme")) {
          buildPanel(); syncPanel(); activateSettingsSec(activeSettingsSec());
        }
        else if (centerStale && panel.classList.contains("open") && activeSettingsSec() === "theme" && !clientGone) zuThemeCenterStart();
        else if (zuThemeCenterInstance && panel.classList.contains("open") && activeSettingsSec() === "theme" &&
          typeof zuThemeCenterInstance.refresh === "function") { try { zuThemeCenterInstance.refresh(); } catch (e) { } }   /* v802: 就绪跃迁轻量重同步,按钮态不再停留在 boot 早期 */
      },
      rebuild: function () {
        gear.setAttribute("aria-label", L("打开状态条设置", "Open status bar settings"));
        buildPanel();
        rebuildExcBubble();
        syncPanel();
      },
      getSid: function () { return pickedSid || ""; },
      /* 建议下一条提示词：pane 身份（UI 归属，不参与去重）与当前 composer 节点 */
      getPaneId: function () { return String(pid); },
      getComposer: function () { return inactive() ? null : wantedEl; },
      getQuotaSelection: function () {
        if (inactive()) return null;
        if (quotaSelection) return quotaSelection;
        var sid = instSid || pickedSid || "";
        return sid ? { sid: sid, providerId: effectiveQuotaProvider(), modelId: quotaModel } : null;
      },
      getScope: function () { return inactive() ? null : readPaneScope(wantedEl, pickedSid, pid); },
      gitTouch: function () {
        if (inactive()) return;
        enhanceGitChip();
      },   // v96：主进程推送 git 状态后即时对账（不等 heavy）
      /* v71 确定性历史行数据源：DOM turn id（turnId 或 productTurnId 形态）→ tracker 统计 */
      statsFor: function (tid) {
        var h = bridge.handle;
        if (!h || h.dead || typeof tid !== "string") return null;
        if (!sideHandleValid(h)) { bridgeDetach(h); updateLive(); return null; }
        var s = h.tracker.get(tid);
        if (!s) {
          var key = h.alias[tid];
          if (key && key !== tid) s = h.tracker.get(key);
        }
        return s;
      },
      /* v174：本实例的会话根（detach/dispose 后为 null）——确定性统计行归属判定用 */
      detRoot: function () { return !inactive() && detRootEl && detRootEl.isConnected ? detRootEl : null; },
      /* v174：tid 是否本实例当前活跃轮（productTurnId 或经 alias 映射）——富文本只追活跃轮 */
      isCurrentTurn: function (tid) {
        var h = bridge.handle;
        if (!sideHandleValid(h) || !tid) return false;
        if (tid === bridge.turnId) return true;
        return h.alias[tid] === bridge.turnId;
      },
      /* v86 诊断：桥接绑定状态与当前快照窗口（行数/序号/代际）——重启后历史轮可见性取决于它 */
      bridgeInfo: function () {
        var h = bridge.handle, info = { bound: !!(h && !h.dead), sid: h ? String(h.sid).slice(-8) : "", rebinds: bridge.rebinds || 0 };
        /* v360（issue #321）：静态桥属性在场标志——沿 wantedEl 上溯到会话根（与 readPaneScope
         * 同一门）查 data-zusage-scope-version=1。0 = 静态桥缺席（表外版本未登记、桥补装
         * pending：Windows asar 被运行中客户端占用时 ensure_deployed 转待替换链，重启前恒如此），
         * scope 读取走 fiber 兜底或无桥回退——富文本回推的 noKey 计数与它对读即知失败层。 */
        try {
          var el = wantedEl;
          while (el && !(el.hasAttribute && el.hasAttribute("data-session-id"))) el = el.parentElement;
          info.scopeAttrs = !!(el && el.getAttribute && el.getAttribute("data-zusage-scope-version") === "1") ? 1 : 0;
        } catch (e) { }
        if (!info.bound) return info;
        var snap = null;
        try { var st = h.store.getState(); snap = st && st.snapshot; } catch (e) { info.err = String(e); }
        if (snap) {
          info.win = snap.rows && Array.isArray(snap.rows.window) ? snap.rows.window.length : null;
          info.seq = snap.seq;
          info.epoch = String(snap.logEpoch).slice(0, 12);
          info.heads = 0;
          try { snap.rows.window.forEach(function (r) { if (r && r.kind === "turnHeader") info.heads++; }); } catch (e) { }
        }
        return info;
      },
      /* v800（GitCode #1）：交出本轮记下的权威起点（updateLive 写 bridge.turnStarts）。切走再切回后、重绑前
       * 实例交不出 stats，轮播「工作中 X 秒」靠它续计，不从 0 重计。会话取 loading 行所属窗格（切回瞬间
       * DOM 先于实例换会话），没有行再取实例当前会话。逐问速率行关着时没有桥，照旧不带起点。 */
      rotatorStats: function (rowSid) {
        if (inactive()) return null;
        var turnStarts = state.rateLine && bridge.turnStarts ? bridge.turnStarts : null;
        return { stats: liveStatsCur,
                 startedAt: turnStarts ? (turnStarts[rowSid || instSid || pickedSid || ""] || null) : null,
                 model: quotaModel, provider: quotaProvider, session: lastView && lastView.session };
      },
      /* 轮播实时速度段：把子代理速率槽位（08 分片
       * subRate.slots，键=子会话 sid）原引用交给轮播按 loading 行所属窗格逐行取数——
       * 只读引用零拷贝，槽位值由既有 store 通知链原地更新。 */
      subRateSlots: function () { return inactive() ? null : subRate.slots; },
      liveEl: function () { return liveEl; },   // 测试缝：实时段节点引用
      liveIconKind: function () { return liveIconCur; },   // 测试缝：当前 chip 图标（v713 值域=zuSpeedIconKind：think/wrench/bot/bots/layers/code/bolt/空）
      /* v356 系统状态：帧驱动的原地格面刷新 + 订阅意愿上报（格可见/格 tooltip/设置页/精简
       * chip 任一成立即 want；projectPath 仅本地 scope 上报，主进程据此定位项目卷）。 */
      sysmonTick: function () { if (!inactive()) sysmonApplyFace(); },
      /* F-01 规则 21、22、24：hidden→visible 的 0ms 补拍槽（12 分片末的模块级单槽遍历 instances 调到这里）——
       * 重启 track rAF 循环，并补一次压缩分隔线标注对账（隐藏期 heavy 被门控停拍）。幂等：已武装/隐藏中无操作。 */
      trackResume: function () {
        if (inactive() || document.hidden) return;
        syncCompactionRows();
        trackKick();
      },
      sysmonInterested: function () {
        var r = { want: false, projectPath: "" };
        if (inactive()) return r;
        try {
          if (state.show.sysmon && state.theme !== "compact" && curDisplay !== "none" &&
            main.querySelector('.it[data-zu-key="sysmon"]')) r.want = true;
          /* v500：资源中心开着（cfg.enabled，2026-11-29 起与状态条「系统状态」格的开关分开、两套并行）时本分栏也算需要采样——
           * 它的项目路径必须随订阅上报（否则主进程拿不到项目路径、帧里的项目卷列表为空，顶栏「存储」恒显 —）；
           * 状态条那一格开没开由上式单独决定，两者互不抑制。远端分栏（带工作区身份）不在这里单独触发采样：
           * 顶栏显示的是本机资源，整窗远端时它不挂、也没有别的显示面，白采没有意义（2026-11-29 审查发现）。 */
          var scRc = null;
          try { scRc = api.getScope(); } catch (eScRc) { scRc = null; }
          if (typeof zuRcMasterOn === "function" && zuRcMasterOn() && curDisplay !== "none" && !(scRc && scRc.identity)) r.want = true;
          if (tipFor && tipFor.dataset && tipFor.dataset.zuKey === "sysmon" && tip.style.display === "block") { r.want = true; r.details = true; }
          if (panel.classList.contains("open")) {
            var sysCard = panel.querySelector(".zu-syscfg"), sysBody = panel.querySelector(".zu-settings-body");
            if (sysCard && sysBody && !sysCard.closest("[hidden]")) {
              var cardRect = sysCard.getBoundingClientRect(), bodyRect = sysBody.getBoundingClientRect();
              if (cardRect.bottom > bodyRect.top && cardRect.top < bodyRect.bottom) r.want = true;
            }
          }
          /* v500：资源中心设置分区在面板可视区内 → 需要采样与明细（与上方系统状态配置卡同款几何判位） */
          if (typeof zuRcSettingsHtml === "function") {
            var rcSec = panel.querySelector('.zu-settings-section[data-sec="resmon"]'), rcBody = panel.querySelector(".zu-settings-body");
            if (rcSec && rcBody && !rcSec.hidden) {
              var rcRect = rcSec.getBoundingClientRect(), rcBodyRect = rcBody.getBoundingClientRect();
              if (rcRect.bottom > rcBodyRect.top && rcRect.top < rcBodyRect.bottom) { r.want = true; r.details = true; }
            }
          }
          if (typeof sysmonChipMounted === "function" && sysmonChipMounted()) r.want = true;
          /* v445：getScope 只是本 api 对象的属性、不是作用域里的变量——此前裸调必抛
           * ReferenceError 被下面的 catch 吞掉，projectPath 恒空，主进程永远定位不到项目卷。 */
          var sc = api.getScope();
          if (sc && sc.sid && !sc.identity && sc.workspacePath) r.projectPath = sc.workspacePath;
        } catch (e) { }
        return r;
      },
    };
    instances.push(api);
    try { zuUiStateAdopt(api); } catch (eUiAdopt) { }   /* 3.0：热更新后新代的首个实例认领上一代留下的 UI 快照 */
    try { if (typeof zuThemeBoot === "function") zuThemeBoot(); } catch (eThemeBoot) { }
    /* v509：设计 Token 样式表每 document 每代一份；00-ui-a 分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuUiEnsureStyle === "function") zuUiEnsureStyle(document); } catch (e) { }
    /* 3.0：就地更新入口每 document 挂一次（幂等；整代卸载时只摘本代的）——主进程只差 Token／图标数据的发布走它，不重注入 */
    try { if (typeof zuUiEnsureLocalEntry === "function") zuUiEnsureLocalEntry(); } catch (e) { }
    /* 3.0：节点上记下此刻在用的代际，整代卸载时随代际摘除（disposeOverlay 只摘自己这一代的；旧代清理晚于新代启动时不会摘掉新代的） */
    try { var zuUiStyleNow = document.querySelector("style.zu-ui-style"); if (zuUiStyleNow && zuUiStyleNow.setAttribute) zuUiStyleNow.setAttribute("data-zusage-ui-gen", String(MY_GEN)); } catch (e) { }
    /* v512：任务侧栏「后台运行中」标识是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuTbrBoot === "function") zuTbrBoot(); } catch (e) { }
    /* v578：项目行「运行中」转圈是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuProjRunBoot === "function") zuProjRunBoot(); } catch (e) { }
    /* v563：侧栏「归档管理」快捷按钮是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuArchBoot === "function") zuArchBoot(); } catch (e) { }
    /* 左栏「市场行情」入口是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuMktNavBoot === "function") zuMktNavBoot(); } catch (e) { }
    /* T027：社区讨论左侧导航入口——实例级挂载（复用 09 分片 openCommunity），spawn 首拍幂等 sync：
     * 门控为假零 DOM 查询零监听（specs/community.md §3.2）；React 重绘的局部观察与合并刷新归 T029 */
    try { if (typeof zuCommunityNavSync === "function") zuCommunityNavSync(); } catch (e) { }
    /* v603：套餐限额恢复自动续跑是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；
     * 默认关（zusage3.autoResume 仅显式 "1" 开），关闭时零足迹；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuQarBoot === "function") zuQarBoot(); } catch (e) { }
    /* v628：聊天报错自动重试是进程级分片，顶层零副作用——随首个实例创建在此幂等启动；
     * 默认关（zusage3.errRetry 仅显式 "1" 开），关闭时零足迹；分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuCerBoot === "function") zuCerBoot(); } catch (e) { }
    /* 会话资源中心右键入口（specs/session-assets-invoke.md §3）：进程级分片，顶层零副作用——随首个实例创建在此幂等启动；
     * 只认插件状态帧 sessionAssets 三个能力值（任一缺失或非 true 即关闭、零足迹），分片缺席的切片沙箱直接跳过 */
    try { if (typeof zuSessionAssetsBoot === "function") zuSessionAssetsBoot(); } catch (e) { }
    /* 平滑打字光标：进程级分片，顶层零副作用——随首个实例创建在此幂等启动（specs/smooth-caret.md） */

    try { if (typeof zuCaretBoot === "function") zuCaretBoot(); } catch (e) { }
    /* 建议下一条提示词：进程级分片，顶层零副作用——随首个实例创建在此幂等启动 */
    try { if (typeof zuSuggestBoot === "function") zuSuggestBoot(); } catch (e) { }
    /* 像素伙伴：进程级分片，顶层零副作用——随首个实例创建在此幂等启动 */
    try { if (typeof zuMascotBoot === "function") zuMascotBoot(); } catch (e) { }
    /* 宠物库界面：进程级分片，顶层零副作用——随首个实例创建在此幂等启动；
     * 旧冷主进程没有能力旗标 `petLibrary` 时分片自己不渲染入口、不发任何 pet-* 请求 */
    try { if (typeof zuPetLibBoot === "function") zuPetLibBoot(); } catch (e) { }
    /* 智能伙伴 3.0 额度情绪：进程级分片，顶层零副作用——未 start 时 onFrame 自吞，故随首个实例创建在此幂等启动
     *（smart-pet-quota-notify.md（git 历史）；只置位、无定时器无监听器，热重载后由新代重新置位） */
    try { if (typeof zuPetQuota !== "undefined" && zuPetQuota && typeof zuPetQuota.start === "function") zuPetQuota.start(); } catch (e) { }
    /* 宠物三 Tab 设置中心与推送重 sync：进程级分片，顶层零副作用——随首个实例创建在此幂等启动
     * （smart-pet-center-ui.md（git 历史）；右键菜单 zuPetMenu 无需 boot，按需打开） */
    try { if (typeof zuPetCenterBoot === "function") zuPetCenterBoot(); } catch (e) { }
    /* 宠物库主进程推送入口（window.__zusagePetLib，每代一次挂载并覆盖旧代，移动端远控页不挂不探）。
     * 能力旗标 petLibrary 只推给可信主窗口：别处的文档没有旗标，客户端自己不发任何 pet-* 请求 */
    try {
      if (!(typeof mobileMode !== "undefined" && mobileMode) &&
          typeof zuPetClient !== "undefined" && zuPetClient && typeof window !== "undefined" &&
          !(window.__zusagePetLib && window.__zusagePetLib._zuGen === MY_GEN)) {
        var petPushFn = function (msg) { try { zuPetClient.onPush(msg); } catch (e2) { } };
        petPushFn._zuGen = MY_GEN;
        window.__zusagePetLib = petPushFn;
        if (!zuPetClient.get().probed) zuPetClient.probe(false);
      }
    } catch (e) { }
    applyBarTheme();
    publishPaneDemand();
    return api;
  }
  /* 3.0 渲染端热更新状态迁移（U01）的文档级入口，每代挂载一次、旧代卸载时只摘自己那代：
   * - window.__zusageExportState：主桥重注入前取上一代全部实例的 UI 快照（面板、分区、滚动、焦点、草稿）；
   * - window.__zusageUiBusy：输入法组合进行中（组合中重注入会打断输入，主桥据此把这一窗的重注入延后）；
   * - window.__zusagePendingState：主桥在新代脚本前放进来的快照，新代实例按 owner（settingsOwnerId）认领，
   *   认领一次即清（之后同一实例在本代内重建不再重放）；
   * - window.__zusageBootedAt：本代首个实例建成的时刻（{ at, _zuGen }）——部署工具据此记「动盘 → 渲染端生效」的直测值。 */
  var zuComposing = 0, zuUiStateInstalled = false, zuUiCompStart = null, zuUiCompEnd = null;
  function zuUiInPlugin(target) {
    try { return !!(target && target.closest && target.closest(".zusage-root, .zu-settings, .zusage-panel, .zusage-tip-root, .zusage-exc")); }
    catch (e) { return false; }
  }
  function zuUiStateInstall() {
    if (zuUiStateInstalled) return;
    zuUiStateInstalled = true;
    try {
      zuUiCompStart = function (e) { if (zuUiInPlugin(e.target)) zuComposing++; };
      zuUiCompEnd = function (e) { if (zuUiInPlugin(e.target) && zuComposing > 0) zuComposing--; };
      document.addEventListener("compositionstart", zuUiCompStart, true);
      document.addEventListener("compositionend", zuUiCompEnd, true);
    } catch (e) { }
    var exportFn = function () {
      var out = [];
      for (var i = 0; i < instances.length; i++) {
        var one = instances[i] && typeof instances[i].exportUiState === "function" ? instances[i].exportUiState() : null;
        if (one) out.push(one);
      }
      return { schema: 1, gen: MY_GEN, instances: out };
    };
    exportFn._zuGen = MY_GEN;
    window.__zusageExportState = exportFn;
    var busyFn = function () { return zuComposing > 0; };
    busyFn._zuGen = MY_GEN;
    window.__zusageUiBusy = busyFn;
    var booted = { at: Date.now(), _zuGen: MY_GEN };
    window.__zusageBootedAt = booted;   /* 3.0：本代建成时刻（取证读 at）；整代卸载时只摘本代的 */
  }
  /* 本代卸载时摘掉自己挂的两只文档级监听（disposeOverlay 调用）：不摘的话每次热更新都在 document 上多留两只
     引用死代闭包的监听。没挂过或已摘过时是空操作。 */
  function zuUiStateDispose() {
    if (!zuUiStateInstalled) return;
    try { if (zuUiCompStart) document.removeEventListener("compositionstart", zuUiCompStart, true); } catch (e) { }
    try { if (zuUiCompEnd) document.removeEventListener("compositionend", zuUiCompEnd, true); } catch (e) { }
    zuUiCompStart = null; zuUiCompEnd = null; zuComposing = 0;
  }
  function zuUiStateAdopt(api) {
    zuUiStateInstall();
    var pending = window.__zusagePendingState;
    if (!pending || typeof pending !== "object" || !Array.isArray(pending.instances)) return false;
    for (var i = 0; i < pending.instances.length; i++) {
      var snap = pending.instances[i];
      /* 认领按分栏身份（pid）对：owner 里带槽位号，会话切换后同一分栏回到另一个槽位时 owner 会变、pid 不变。
         同一个 pid 至多一个实例在用；对不上槽位的快照也只被它自己的分栏认领，不会被别的分栏套用（U02）。 */
      if (snap && ((typeof api.uiOwner === "function" && snap.owner === api.uiOwner()) || (api.pid !== undefined && snap.pid === api.pid && snap.pid))) {
        pending.instances.splice(i, 1);   /* 只摘认领的这一条：别的分栏的快照原地留给它自己的实例 */
        window.__zusagePendingState = pending.instances.length ? pending : null;   /* 都被认领了才清 */
        api.deferUiImport(snap);
        return true;
      }
    }
    return false;
  }
  /* F-01 规则 22：切回可见的错峰补拍——模块级单槽，每次 hidden→visible 各至多
   * 一次，多实例/多分栏共享（防惊群）。0ms 槽：重启全部实例的 track rAF 循环；300ms 槽：主进程补拉——
   * 经既有插件请求通道发 stats-wake，主进程立即发起一帧泵查询并推送（旧主进程回 unknown action，无副作用）。
   * requestId 只作身份、不登记回执回调（补拉无需回包；登记会在主进程不回执时占满回调表）。
   * 50ms（桥心跳）与 150ms（有界补扫）两槽归 08、01、03 分片各自登记。 */
  if (typeof onVisibilityResume === "function") {
    onVisibilityResume(function () {
      for (var i = 0; i < instances.length; i++) {
        try { if (instances[i].trackResume) instances[i].trackResume(); } catch (e) { FATAL.trackResumeErr = String((e && e.stack) || e); }
      }
    }, 0);
    onVisibilityResume(function () {
      if (typeof mobileMode !== "undefined" && mobileMode) return;   // 移动端接收页没有主进程轮询插件请求
      try {
        pluginRequest("stats-wake", { requestId: "zusage-" + MY_GEN + "-" + (++pluginRequestSeq) });
      } catch (e) { FATAL.statsWakeErr = String(e); }
    }, 300);
  }
/* 产物末尾以 `//# sourceURL=zusage-overlay.js
})();` 收尾 boot 闭包——overlay-rate/lifecycle 测试在此注入内窥代码，
 * 需要访问闭包内 state 与 renderAll；12 是最后一个分片，必须保留该收尾。 */
//# sourceURL=zusage-overlay.js
})();
