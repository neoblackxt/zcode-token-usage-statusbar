/* clean 分叉：药丸位置（specs/pill-position.md）——药丸形态可选挂到 ZCode 原生状态胶囊行
 * （div[data-testid="composer-status-row"]，即「已完成 / 文件变更 / 活动历史」那一行）内、
 * 排在原生胶囊右侧；药丸档缺省就在这里，浮层偏好 zusage3.pillPos 显式存 "below" 才留在
 * 输入框下方（fixed 跟随；读取在 00 分片）。
 *
 * 真机（ZCode 4.2.0 / 4.2.3）宿主事实与本分片的对应设计：
 * - 行是 flex / items-center / justify-center / gap-2 / pb-4，原生胶囊居中：挂入后「胶囊 + 药丸」作为一组整体排布。
 *   原生胶囊因此左移——行宽上限 1128、原生胶囊 400~427、药丸 688~720，不让出居中位置药丸就放不进这一行。
 * - 挂载期间给行内联打开 flex-wrap，单行放不下时槽落到第二行（两行态：胶囊一行、药丸一行）——主区被挤压时
 *   宁可多占一行，也不裁药丸或原生胶囊（ZCode 4.2.0 宿主自带 has-[[data-capsule-keep-label=true]]:flex-wrap，
 *   4.2.3 起这个条件类已不在，换行只由本分片的内联值承担）。
 * - 样式表基础规则 .zusage-root{position:fixed}：挂入时必须用内联 static 盖掉（in-card 形态靠
 *   .zu-in 类是同一回事），否则条脱离文档流、不受槽约束并盖住原生胶囊（真机实测缺陷）。
 * - 行带 empty:hidden：没有胶囊时行因无子元素而隐藏——仍视为可用，挂入后行自然显形、药丸独占一行；
 *   胶囊出现 / 消失不让药丸在上下两种形态之间跳。
 * - 宿主对行挂了 subtree 级 MutationObserver，溢出折叠只按原生胶囊总宽 vs 行宽计算，不计入本槽。
 * - 行外有一层宿主自己的容器（v825，ZCode 4.2.3 真机与 app.asar 实证）：定高——行里有原生胶囊时 48px、没有时 0px——
 *   并 overflow-y:clip（裁剪边距 8px）；宿主自己的胶囊放不下时改为压缩标签，既不换行也不再把这层撑高。
 *   折到第二行的胶囊壳 / 药丸 / 齿轮因此落在容器之外，被排在它后面的输入卡盖住。挂载期间按行的内容高度给容器写
 *   内联 min-height（zuPillPosBandSync：测量拍、拆分态对账拍、行上的 ResizeObserver 三处同步），摘槽时还原。
 *
 * 槽宽 = 高水位：只增不减（条变宽超过历史最宽才放大，持续窄 80px 以上满 5 分钟才落回），
 * 原生胶囊的位置因此不随条内容逐拍微移；行的余量不够放下高水位时槽先让出自己的富余（不窄于条）。
 * 拆分态没有槽可挂这套高水位：改为每个格子各自记「见过的最宽自然宽」，文字变窄时撑住格宽
 * （v822，zuPillSplitCellWidth），原生胶囊同样不随内容左右漂。
 * 条的常规宽度在首行上放不下时先进入紧凑态（.zu-pillpos-compact：收紧内边距与分隔线间距，不裁内容、不改字号），
 * 紧凑后仍放不下才折成两行。三级都带回差，主区被右侧面板挤压、窗口缩放时不会来回跳：两行 → 常规放得下回常规单行，
 * 常规放不下但紧凑放得下回紧凑单行（否则开过一次右侧面板就再也回不到一行），紧凑 → 常规要比常规宽多出余量。
 * 行缺失 / 被隐藏 / 断链时退回输入框下方形态（行暂不可用时半个测量拍后再探；挂载失败后 4s 内不回挂），恢复后自动回挂。
 * 行被宿主整只重建（React 换代）时：新行同批到位就把整只槽搬过去（原地贴回，条面与胶囊壳原样保留）；新行晚到
 * 先给 1.2s 宽限期（条藏着等行，不翻到下方——每翻一次形态都是整行布局跳变），宽限耗尽才退回下方。
 * 两行态之后条仍宽过整行的最后一级是行级折叠（12 分片 zuPillRowFold：按优先级把格子折进「···」），本分片只给
 * 折叠期间的形态锁与测量拍；拆分态下壳自己独占一行都放不下才折。文末另有原生胶囊显隐（zusage3.nativeHide）。
 *
 * 顶层零副作用（只有 var/function 声明；实例闭包 06 分片才开启）；实例侧由 12 分片的药丸
 * 分支按帧调 zuPillPosTick——稳态帧只做「槽是否仍是行内末子节点」等指针读取，几何测量按 500ms
 * 节流在测量拍执行（上游 docs/rules/overlay-ui.md「热路径不做逐帧几何」同款纪律）。 */

var ZU_PILLPOS_SLOT_CLS = "zu-pillpos-slot";
var ZU_PILLPOS_WRAP_CLS = "zu-pillpos-wrap";
var ZU_PILLPOS_ALONE_CLS = "zu-pillpos-alone";   /* 行里没有原生胶囊：药丸独占一行，槽内居中（高水位的余量不把药丸推偏） */
var ZU_PILLPOS_COMPACT_CLS = "zu-pillpos-compact";   /* 行的余量放不下常规宽度时加在条上的紧凑态：收紧格内边距，不裁内容、不改字号 */
var ZU_PILLPOS_HOLD_MS = 4000;         /* 挂载失败（行被宿主以别的方式隐藏）后退回下方的迟滞窗：期间不回挂 */
var ZU_PILLPOS_MEASURE_MS = 500;       /* 测量拍节流：稳态帧零几何读取 */
var ZU_PILLPOS_WRAP_HI = 40;           /* 两行态：余量比条宽出这么多才回到单行（回差带防来回跳；折行只看条的自然宽放不放得下） */
var ZU_PILLPOS_WRAP_HI_COMPACT = 16;   /* 两行态 → 紧凑单行：余量比紧凑宽估计多出这么多才展回（回差带窄一档：这一级的余量本来就薄） */
var ZU_PILLPOS_EST_STEP = 8;           /* 浏览器不认余量估值时，每拍把估值收紧的步长 */
var ZU_PILLPOS_HWM_MARGIN = 8;         /* 高水位槽宽在条自然宽度外多留的余量 */
var ZU_PILLPOS_HWM_DECAY_PX = 80;      /* 条比高水位窄出这么多…… */
var ZU_PILLPOS_HWM_DECAY_MS = 300000;  /* ……且持续这么久，才把高水位落回（原生胶囊因此只在条变宽时移动） */
var ZU_PILLPOS_GRACE_MS = 1200;        /* 行被宿主重建后新行晚到的宽限期：期间条藏着等行，不翻到输入框下方 */
var zuPillPosMem = new WeakMap();   /* bar -> { slot, row, composer, holdUntil, measuredAt, mode, hwm, lowSince, wrapRow, wrapPrev, wrapPrevPri, availSig, availPad, compact, roomyW, compactW, foldLock, okAt, graceUntil, mo, band, bandH, ro } */
var ZU_PILLPOS_BAND_PROP = "min-height";   /* 写进行外容器的那一个内联属性（v825，见文首宿主事实） */

/* 节点或其祖先是否在宿主的隐藏 / 失活壳里：设置页打开时底层工作区带 inert + aria-hidden、宿主的离屏探针副本同样
 * inert + aria-hidden（带着一样的 testid）、未激活的页签带 data-state=inactive。这些壳里的行副本不该被当成挂载目标。 */
function zuPillPosHiddenShell(el) {
  try { return !!(el && el.closest && el.closest('[inert],[aria-hidden="true"],[data-state="inactive"],.hidden,.invisible')); } catch (e) { return true; }
}
function zuPillPosRowOf(composer) {
  if (!composer || !composer.closest) return null;
  try {
    var scope = composer.closest('[data-testid="v4-composer"]');
    if (!scope || !scope.querySelector) return null;
    var row = scope.querySelector('[data-testid="composer-status-row"]');
    if (!row || typeof scope.querySelectorAll !== "function") return row;
    var rows = scope.querySelectorAll('[data-testid="composer-status-row"]');
    if (!rows || rows.length <= 1) return row;
    for (var i = 0; i < rows.length; i++) if (!zuPillPosHiddenShell(rows[i])) return rows[i];   /* 同一作用域里有多份行：只认不在隐藏壳里的 */
    return row;
  } catch (e) { return null; }
}

/* 行可用 = 在文档里，且（自己有盒子，或仅因宿主 empty:hidden 没有胶囊而隐藏、但父容器仍在渲染）。
 * 后一种挂入槽后行自然显形；挂入后仍无盒子的由 Tick 的兜底判定摘掉（宿主以别的方式隐藏了行）。
 * computed 的 visibility / opacity 检查留在有盒子的分支之后统一做。 */
function zuPillPosRowUsable(row) {
  if (!row || !row.isConnected || !row.getClientRects) return false;
  var emptyHidden = false;
  if (!row.getClientRects().length) {
    if (row.childElementCount !== 0) return false;
    var parent = row.parentElement;
    if (!parent || !parent.getClientRects || !parent.getClientRects().length) return false;
    emptyHidden = true;
  }
  try {
    var cs = typeof getComputedStyle === "function" ? getComputedStyle(row) : null;
    if (!cs) return !emptyHidden;
    if (cs.visibility === "hidden" || cs.opacity === "0") return false;
    if (emptyHidden ? cs.display !== "none" : cs.display === "none") return false;
  } catch (e) { return false; }
  return true;
}

/* 宿主行的内联 flex-wrap：记下原值再打开换行；摘槽时按原值还原（宿主没有内联值就摘掉本属性）。
 * 同一个行已开着时不重记原值——否则重挂槽会把我们自己写进去的 wrap 当成宿主原值，摘槽后洗不掉。 */
function zuPillPosWrapOpen(mem, row) {
  if (mem.wrapRow === row) return;
  zuPillPosWrapRestore(mem);
  mem.wrapRow = row;
  mem.wrapPrev = row.style.getPropertyValue("flex-wrap");
  mem.wrapPrevPri = row.style.getPropertyPriority("flex-wrap");
  row.style.flexWrap = "wrap";
}

function zuPillPosWrapRestore(mem) {
  var row = mem.wrapRow;
  if (row && row.style) {
    try {
      /* 只还原仍是我们写进去的那一次；宿主后来自己改过内联值（或行已脱离文档）就不动它 */
      if (row.style.getPropertyValue("flex-wrap") === "wrap" || !row.isConnected) {
        if (mem.wrapPrev) row.style.setProperty("flex-wrap", mem.wrapPrev, mem.wrapPrevPri);
        else row.style.removeProperty("flex-wrap");
      }
    } catch (e) { }
  }
  mem.wrapRow = null; mem.wrapPrev = null; mem.wrapPrevPri = "";
}

/* 行外容器的下限高度（v825）：宿主把这层写成定高（有原生胶囊 48px、没有 0px）并 overflow-y:clip，折到第二行的
 * 胶囊壳 / 药丸 / 齿轮落在容器之外，被排在后面的输入卡盖住（ZCode 4.2.3 真机实测：第二行只露出顶上 8px）。
 * 输入区是底部停靠的，容器长高时整块向上长、输入卡不动（真机实测：容器 48 → 88，输入区 154 → 194，卡片位置不变）。
 * 写 min-height 而不是 height：宿主自己要的更高值不被压低。取值 = 行的内容高度（向上取整）；
 * 只在挂载期间有效（槽在文档里才写），摘槽还原。稳态帧不调：测量拍、拆分态对账拍与行上的 ResizeObserver 调。 */
function zuPillPosBandSync(mem) {
  var row = mem.row, slot = mem.slot;
  if (!row || !slot || !slot.isConnected || !row.isConnected || !row.getClientRects || !row.getClientRects().length) return;
  var band = row.parentElement;
  if (!band || !band.style || typeof band.style.getPropertyValue !== "function") return;
  var h = Math.ceil(row.getBoundingClientRect().height - 0.01);
  if (!(h > 0)) return;
  if (mem.band !== band) { zuPillPosBandRestore(mem); mem.band = band; mem.bandH = 0; }   /* 行被宿主连容器一起重建：旧的还原、新的重记 */
  var want = h + "px";
  if (mem.bandH === h && band.style.getPropertyValue(ZU_PILLPOS_BAND_PROP) === want) return;
  try { band.style.setProperty(ZU_PILLPOS_BAND_PROP, want); mem.bandH = h; } catch (e) { }
}
/* 还原行外容器的下限高度：只摘仍是我们写进去的那一次（宿主或别的代码后来改过内联值、或容器已脱离文档，就不动它）。 */
function zuPillPosBandRestore(mem) {
  var band = mem.band;
  if (band && mem.bandH && band.isConnected && band.style && band.style.getPropertyValue(ZU_PILLPOS_BAND_PROP) === mem.bandH + "px") {
    try { band.style.removeProperty(ZU_PILLPOS_BAND_PROP); } catch (e) { }
  }
  mem.band = null; mem.bandH = 0;
}
/* 行上的 ResizeObserver：行的内容高度一变（拆分态的胶囊壳随窗口宽度自己换行 / 展回，不经测量拍）就在同一帧里
 * 同步容器，不等下一个测量拍（最多 500ms 被盖住）。行的内容高度不由容器的 min-height 决定，写回不会自激。
 * 没有 ResizeObserver 的环境（VM 桩）整段跳过，由测量拍兜底。挂载 / 贴回时装、摘槽 / 销毁时断。 */
function zuPillPosBandArm(mem) {
  zuPillPosBandDisarm(mem);
  if (typeof ResizeObserver !== "function" || !mem.row || !mem.row.isConnected) return;
  try {
    var ro = new ResizeObserver(function () { if (mem.ro === ro) zuPillPosBandSync(mem); });
    ro.observe(mem.row);
    mem.ro = ro;
  } catch (e) { mem.ro = null; }
}
function zuPillPosBandDisarm(mem) {
  if (mem && mem.ro) { try { mem.ro.disconnect(); } catch (e) { } mem.ro = null; }
}

/* 把条挂进胶囊行：建槽（幂等）→ 剥下方形态的内联定位（并以内联 static 盖掉样式表的 fixed）→
 * 条进槽 → 槽补到行末 → 行打开换行。返回槽节点；异常返回 null（调用方保持下方形态）。 */
function zuPillPosAttach(bar, row) {
  if (!bar || !row) return null;
  try {
    var slot = document.createElement("div");
    slot.className = ZU_PILLPOS_SLOT_CLS;
    slot.setAttribute("data-zusage-slot-owner", bar.getAttribute("data-zusage-slot") || "");
    var old = document.querySelectorAll("." + ZU_PILLPOS_SLOT_CLS + "[data-zusage-slot-owner=\"" + (bar.getAttribute("data-zusage-slot") || "") + "\"]");
    for (var i = 0; i < old.length; i++) { if (old[i] !== slot) { try { old[i].remove(); } catch (e0) { } } }   /* 热重载/换行残留去重 */
    if (bar.style.removeProperty) {
      bar.style.removeProperty("z-index");
      bar.style.removeProperty("left"); bar.style.removeProperty("top");
      bar.style.removeProperty("min-width"); bar.style.removeProperty("max-width");
      bar.style.removeProperty("visibility");
    }
    /* 文档流内定位：样式表基础规则 .zusage-root{position:fixed} 不摘内联就会让条脱离文档流
     * （真机实测：槽高塌成 0、条按视口解析 max-width、盖住原生胶囊）。 */
    bar.style.position = "static";
    bar.style.maxWidth = "100%";   /* 钳在槽内；单行态槽不窄于条，两行态槽 = 整行 */
    slot.appendChild(bar);
    row.appendChild(slot);   /* appendChild 恒排到行末（React 把它挤走时由 Tick 补挂） */
    return slot;
  } catch (e) { return null; }
}

/* 单行（行末、贴着原生胶囊）/ 两行（独占一行、内容居中）。槽的基础样式在 06 分片的样式表。 */
function zuPillPosSetMode(mem, mode) {
  var slot = mem.slot;
  if (!slot || mem.mode === mode) return;
  mem.mode = mode;
  if (mode === "wrap") {
    slot.classList.add(ZU_PILLPOS_WRAP_CLS);
    slot.style.width = "auto";
  } else {
    slot.classList.remove(ZU_PILLPOS_WRAP_CLS);
    slot.style.width = mem.hwm ? mem.hwm + "px" : "max-content";
  }
}

/* 紧凑态开关（06 分片样式表 .zu-pillpos-compact：收紧格内边距、条与齿轮的内边距、分隔线间距）。 */
function zuPillPosSetCompact(bar, mem, on) {
  if (!!mem.compact === !!on) return;
  mem.compact = !!on;
  try { bar.classList.toggle(ZU_PILLPOS_COMPACT_CLS, mem.compact); } catch (e) { }
}

/* 摘槽：还原宿主行的换行设置与行外容器的下限高度 → 条从槽里摘出 → 条回 body、还原下方形态需要的 fixed 定位基线
 * （left/top 由下方几何下一帧重写）。holdUntil 不在这里清：迟滞窗要跨摘槽存活。 */
function zuPillPosDetach(bar) {
  var mem = zuPillPosMem.get(bar);
  if (!mem) return;
  zuPillPosWrapRestore(mem);
  zuPillPosBandDisarm(mem);
  zuPillPosBandRestore(mem);
  zuPillPosSetCompact(bar, mem, false);   /* 紧凑态只属于上方形态：下方形态恢复常规宽度 */
  if (typeof zuPillSplitTeardown === "function") zuPillSplitTeardown(bar, bar.querySelector(".zu-main"));   /* v818：退回下方先拆壳还原（幂等） */
  if (mem.slot) {
    try {
      if (bar.parentElement === mem.slot && bar.parentElement.removeChild) bar.parentElement.removeChild(bar);
    } catch (e0) { }
    try { mem.slot.remove(); } catch (e) { }
  }
  mem.slot = null;
  mem.row = null;
  mem.mode = "single";
  mem.hwm = 0;
  mem.lowSince = 0;
  try {
    if (bar.parentElement !== document.body) document.body.appendChild(bar);
    bar.style.position = "fixed"; bar.style.zIndex = "50";
    bar.style.minWidth = ""; bar.style.maxWidth = "";
  } catch (e2) { }
}

/* 测量拍（500ms 至多一次；行宽 / 原生胶囊 / 槽的几何只在这里读）：
 * ① 高水位槽宽——只增；条持续比高水位窄 80px 以上满 5 分钟才落回；
 * ② 单行 / 两行对账——条的自然宽在胶囊行上放不下（或浏览器已把槽换到第二行）→ 两行；两行态余量比条宽出 HI → 单行。
 * measure(bar, slotWidth)：可选回调，仅在测量拍调用（12 分片用它接速度格档位同步）。
 * 返回 false = 行量不出宽度（被宿主隐藏 / 已断链），调用方据此摘槽退回下方。 */
function zuPillPosMeasure(bar, mem, now, measure) {
  var row = mem.row, slot = mem.slot;
  if (!row || !slot || !row.isConnected || !slot.isConnected) return false;
  var rowW = row.clientWidth || 0;
  if (!rowW) return false;
  /* 行的换行必须一直开着（两行态靠它落得下去；没有它 100% 宽的槽会直接溢出行外）：宿主重渲染重写内联样式会把它抹掉，
   * 测量拍对账补回——宿主此刻自己的值记成新的原值，摘槽时还原它。纯 style 属性读写，不触发布局。 */
  if (mem.wrapRow !== row) zuPillPosWrapOpen(mem, row);
  else if (row.style.getPropertyValue("flex-wrap") !== "wrap") {
    mem.wrapPrev = row.style.getPropertyValue("flex-wrap");
    mem.wrapPrevPri = row.style.getPropertyPriority("flex-wrap");
    row.style.flexWrap = "wrap";
  }
  var gap = 8, padL = 0, padR = 0, padT = 0, rowLeft = 0, rowRight = 0, count = 0, used = 0, firstCy = 1e9, items = [];
  try {
    var rcs = getComputedStyle(row);
    gap = parseFloat(rcs.columnGap) || parseFloat(rcs.gap) || 0;
    padL = parseFloat(rcs.paddingLeft) || 0;
    padR = parseFloat(rcs.paddingRight) || 0;
    padT = parseFloat(rcs.paddingTop) || 0;
    var rowR = row.getBoundingClientRect();
    rowLeft = rowR.left; rowRight = rowR.right;
    var kids = row.children;
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k === slot) continue;
      if (k.getClientRects && !k.getClientRects().length) continue;   /* 宿主隐藏的子项不占宽 */
      var kr = k.getBoundingClientRect();
      if (!kr.width && !kr.height) continue;
      var cy = (kr.top + kr.bottom) / 2;
      if (cy < firstCy) firstCy = cy;
      items.push(kr);
    }
    /* 首行（原生胶囊那一行）上的全部子项都计入，不只带 data-status-capsule 的：宿主往行里放别的子项时，
     * 「按胶囊算放得下、按真实放不下」会让形态每一拍来回翻 */
    for (var j = 0; j < items.length; j++) {
      if (Math.abs((items[j].top + items[j].bottom) / 2 - firstCy) >= 16) continue;
      count++;
      used += items[j].width;
    }
  } catch (eK) { }
  /* 首行上留给槽的宽度 = 行内容宽 − 首行子项总宽 − 它们之间的间距 − 子项与槽之间的一个间距。
   * 不拿「最右子项的右缘」量：槽已被换到第二行时（两行态，或浏览器先于对账换了行）原生胶囊在自己的行上居中，
   * 到行右缘的距离不是单行的余量（真浏览器实测：两行态因此永远展不回）。全部取亚像素矩形——clientWidth 是取整值，
   * 拿它把槽填满会比真实布局宽出不到 1px，浏览器就把槽换到下一行。clientWidth 只用来判「行有没有宽度」。 */
  var est = rowRight - rowLeft - padL - padR - used - gap * count;
  var sig = count + ":" + Math.round(used);
  if (mem.availSig !== sig) { mem.availSig = sig; mem.availPad = 0; }   /* 首行内容变了：按新内容重新估 */
  var avail = est - mem.availPad;
  try { slot.classList.toggle(ZU_PILLPOS_ALONE_CLS, !count); } catch (eA) { }   /* 胶囊出现/消失不让药丸在上下形态间跳，只换槽内对齐 */
  var barW = bar.getBoundingClientRect().width;
  if (mem.compact) mem.compactW = barW; else mem.roomyW = barW;   /* 两种宽度各记最近一次量到的值 */
  /* ① 高水位槽宽——只增；条持续比高水位窄 80px 以上满 5 分钟才落回。每一拍、每种形态都跟着条的当前宽度走：
   * 两行态期间条变宽而高水位不跟的话，展回当拍的槽宽与对账用的都是过期值（条比高水位还宽）。 */
  if (!mem.hwm || barW + ZU_PILLPOS_HWM_MARGIN > mem.hwm) {
    mem.hwm = Math.ceil((barW + ZU_PILLPOS_HWM_MARGIN) / 4) * 4;
    mem.lowSince = 0;
  } else if (mem.hwm - barW > ZU_PILLPOS_HWM_DECAY_PX) {
    if (!mem.lowSince) mem.lowSince = now;
    else if (now - mem.lowSince >= ZU_PILLPOS_HWM_DECAY_MS) {
      mem.hwm = Math.ceil((barW + ZU_PILLPOS_HWM_MARGIN) / 4) * 4;
      mem.lowSince = 0;
    }
  } else mem.lowSince = 0;
  /* 两行态下条可能被整行宽钳住，量到的不一定是自然宽：回单行带回差（防来回跳），有两条路——
   * ① 余量比常规宽度多出 HI 以上 → 常规单行；
   * ② 常规放不下、但余量比紧凑宽估计多出 HI_COMPACT 以上 → 紧凑单行（单行侧的阶梯接着对账）。
   * 只认 ① 的话，主区被挤压折成两行之后，挤压解除也回不到一行：只要余量放得下紧凑宽度、放不下常规宽度
   * （真机实测：余量 693、常规 720、紧凑 687~693），就得等条的内容自己变窄 40px 以上才展得回。
   * 紧凑宽估计 = 当前常规宽 − 此前在同一条上量到的「常规 − 紧凑」差；没量过紧凑宽度就只认 ①。
   * 首行上没有任何宿主子项时没有可折的对象，直接回单行。 */
  var save = (mem.roomyW > 0 && mem.compactW > 0 && mem.roomyW > mem.compactW) ? mem.roomyW - mem.compactW : 0;
  /* 行级折叠期间锁在两行态：折掉格子后条可能又放得回胶囊那一行，但一回单行折叠就得解除（折叠只在两行态兜底）、
   * 解除后又放不下——形态会在两个测量拍之间来回翻。折叠集清空时锁由 12 分片松开。 */
  var stayWrap = mem.mode === "wrap" && (mem.foldLock || (count && avail < barW + ZU_PILLPOS_WRAP_HI &&
    !(save > 0 && avail >= barW - save + ZU_PILLPOS_WRAP_HI_COMPACT)));
  if (!stayWrap) {
    if (mem.mode === "wrap") zuPillPosSetMode(mem, "single");
    /* 紧凑态：行的余量放不下常规宽度的条时，先把条的内边距收紧一档（不裁内容、不改字号）再试；
     * 还放不下才折成两行。余量比常规宽度多出 HI 以上才回到常规（回差防来回跳）。
     * 真机量测（ZCode 4.2.0）：原生胶囊 ≈397~427 + 间距，药丸常规宽 700~720，行宽上限 1128——一行差 19px 左右；
     * 格内边距 7→4px、条与齿轮 6→4px、分隔线间距与主区间隙收紧，共省 30~55px，把这一行放回去还有余量。 */
    var need = !!(count && avail < barW + 0.5);   /* 当前宽度的条在首行上放不下 */
    if (mem.compact && (!count || (mem.roomyW && avail >= mem.roomyW + ZU_PILLPOS_WRAP_HI))) {
      zuPillPosSetCompact(bar, mem, false);
      barW = bar.getBoundingClientRect().width;
      mem.roomyW = barW;
      need = !!(count && avail < barW + 0.5);
    }
    if (!mem.compact && need) {
      zuPillPosSetCompact(bar, mem, true);
      barW = bar.getBoundingClientRect().width;
      mem.compactW = barW;
      if (avail < barW + 0.5) {   /* 紧凑后仍放不下：还原常规宽度，折成两行 */
        zuPillPosSetCompact(bar, mem, false);
        barW = bar.getBoundingClientRect().width;
        mem.roomyW = barW;
        zuPillPosSetMode(mem, "wrap");
      }
    } else if (mem.compact && need) {   /* 紧凑宽度也放不下了 */
      zuPillPosSetCompact(bar, mem, false);
      barW = bar.getBoundingClientRect().width;
      mem.roomyW = barW;
      zuPillPosSetMode(mem, "wrap");
    }
    if (mem.mode !== "wrap") {
      /* 单行放不放得下看的是「条的自然宽」而不是高水位：行的余量不够放下高水位时，槽先让出自己的富余
       * （min(高水位, 余量)，仍不窄于条）——原生胶囊因此不动、条也不被钳。槽不吃条宽、也不给行的两侧让位：
       * 两者都会让原生胶囊的位置随条的内容变（真机实测：余量比高水位少 0.1px 时按条宽定槽，20 秒内胶囊移了 3 次）。
       * 代价是条靠槽左、槽内富余留在条的右侧，可见整组最多左偏富余的一半。 */
      var fit = Math.max(0, Math.floor(Math.min(mem.hwm, avail)));
      var wpx = fit + "px";
      if (slot.style.width !== wpx) slot.style.width = wpx;
      /* 槽是不是还在第二行：必须拿同一份布局比——槽顶相对行自身顶边的偏移（换行后至少偏一个行高）。
       * 不能拿拍首量到的胶囊底边去比：行是底对齐的，两行变一行时整行纵坐标会下移一个行高（真浏览器实测误判）。 */
      var slotR = slot.getBoundingClientRect();
      if (count && slotR.top - row.getBoundingClientRect().top - padT > 16) {
        /* 按估值放得下、浏览器却仍把槽换到第二行（首行子项有估值之外的占位，如外边距）：把估值一次收紧到
         * 展回阈值之下再折行，免得逐拍「展回 → 又被换行」来回翻；首行内容变化后按新内容重新估 */
        zuPillPosSetCompact(bar, mem, false);
        barW = bar.getBoundingClientRect().width;
        mem.roomyW = barW;
        save = (mem.compactW > 0 && barW > mem.compactW) ? barW - mem.compactW : 0;   /* 条已是常规宽：重新估紧凑宽 */
        var tightW = save > 0 ? barW - save : barW;                                   /* 两条展回路里较低的那条阈值落在哪个宽度上 */
        if (fit + 0.5 >= tightW) {   /* 槽已经给够了条的宽度，浏览器却仍换行：才是估值的问题 */
          mem.availPad = Math.max(mem.availPad + ZU_PILLPOS_EST_STEP,
            est - tightW - (save > 0 ? ZU_PILLPOS_WRAP_HI_COMPACT : ZU_PILLPOS_WRAP_HI) + ZU_PILLPOS_EST_STEP);
        }
        zuPillPosSetMode(mem, "wrap");
      }
    }
  }
  if (typeof measure === "function") {
    try { measure(bar, slot.getBoundingClientRect().width); } catch (eM) { }
  }
  /* v825：形态对账与行级折叠（上面的回调）都可能改了行的行数，容器的高度在本拍收尾同步——与改类同一任务，不出帧 */
  zuPillPosBandSync(mem);
  return true;
}

/* 每帧 Tick（药丸档 track 调）：wantAbove=false 或行不可用（含迟滞窗内）→ 保持下方（返回 false）；
 * 否则确保条在行内末槽里（被 React 挤走就补挂），返回 true（调用方跳过下方几何）。
 * 稳态帧只做指针读取；几何测量与形态对账每 500ms 一拍；未挂载期间按 holdUntil 节流探测，
 * 不逐帧读几何。 */
function zuPillPosTick(bar, composer, wantAbove, now, measure) {
  var mem = zuPillPosMem.get(bar);
  if (!mem || mem.composer !== composer) {
    if (mem && (mem.slot || mem.wrapRow)) zuPillPosDetach(bar);   /* 换输入框：旧行的槽作废 */
    mem = { slot: null, row: null, composer: composer, holdUntil: 0, measuredAt: 0,
      mode: "single", hwm: 0, lowSince: 0, wrapRow: null, wrapPrev: null, wrapPrevPri: "", availSig: null, availPad: 0, compact: false, roomyW: 0, compactW: 0,
      foldLock: false, okAt: 0, graceUntil: 0, mo: null, band: null, bandH: 0, ro: null };
    zuPillPosMem.set(bar, mem);
  }
  if (!wantAbove) {
    zuPillPosMoDisarm(mem);
    zuPillPosBandDisarm(mem);
    mem.graceUntil = 0; mem.okAt = 0;
    if (mem.slot || mem.wrapRow) zuPillPosDetach(bar);
    return false;
  }
  var mounted = !!(mem.slot && mem.slot.isConnected && bar.parentElement === mem.slot);
  if (mounted) {
    if (zuPillSplitIsApplied(bar)) {
      /* v818 拆分态：槽/条/主区三层 display:contents 已无盒可量，测量拍整段跳过（几何对账与
       * 速度档位同步都作废）；溢出折行由原生行的 flex-wrap 承担。稳态补挂照旧——槽仍要末位。 */
      if (mem.row && mem.row.lastElementChild !== mem.slot) mem.row.appendChild(mem.slot);
      /* 行级折叠的对账拍照常给（12 分片）：壳可能宽过整行被钳住裁内容。回调自己读几何，Tick 不量。 */
      if (now - mem.measuredAt >= ZU_PILLPOS_MEASURE_MS) {
        mem.measuredAt = now;
        if (typeof measure === "function") { try { measure(bar, 0); } catch (eMs) { } }
        /* v825：拆分态的换行由行的 flex-wrap 自己发生、测量拍整段跳过——行外容器的下限高度在这一拍对账
         * （行上的 ResizeObserver 在换行当帧已先同步过；没有它的环境靠这一拍）。折叠对账可能改了行数，所以放在回调之后 */
        zuPillPosBandSync(mem);
      }
      return true;
    }
    if (now - mem.measuredAt >= ZU_PILLPOS_MEASURE_MS) {
      mem.measuredAt = now;
      if (!zuPillPosMeasure(bar, mem, now, measure)) {
        /* 行量不出宽度（挂载后被宿主隐藏等）：摘槽退回下方，半个测量拍后再探 */
        zuPillPosDetach(bar);
        mem.okAt = 0; mem.graceUntil = 0;
        mem.holdUntil = now + ZU_PILLPOS_MEASURE_MS;
        return false;
      }
    }
    /* 稳态帧：槽仍是行的末子节点吗（React 追加新胶囊会把它挤到前面）——纯指针读取，零几何 */
    if (mem.row && mem.row.lastElementChild !== mem.slot) mem.row.appendChild(mem.slot);
    return bar.parentElement === mem.slot;
  }
  /* 槽已脱离文档（React 重建了行）或条被别的代码挪走：先把条救回 body——否则它会留在不可见的旧槽里，
   * 下方形态的定位写在一个不在文档里的节点上，条就此消失。 */
  /* 未挂载：迟滞窗内不回挂（不读几何）；窗届满做全量判定（含几何读取） */
  if (now < mem.holdUntil) return false;
  var row = mem.row && mem.row.isConnected ? mem.row : zuPillPosRowOf(composer);
  /* 行没了、槽还完好（条与胶囊壳都还在槽里）且新行已到位：整只槽搬过去——原地贴回，条面、胶囊壳、高水位
   * 槽宽都原样保留。拆了重挂会先散成裸格子再聚拢，胶囊闪一下。 */
  if (mem.slot && !mem.slot.isConnected && bar.parentElement === mem.slot && zuPillPosRowUsable(row) && zuPillPosRehome(bar, mem, row, now)) return true;
  var wasOk = mem.okAt;
  if (mem.slot || mem.wrapRow) zuPillPosDetach(bar);
  if (wasOk) { mem.graceUntil = now + ZU_PILLPOS_GRACE_MS; mem.okAt = 0; }   /* 挂载过才给宽限；从没挂上的照旧直接在下方 */
  if (!zuPillPosRowUsable(row)) {
    /* 宽限期（行刚被宿主重建、新行还没到位）：条先藏着等行回来，不翻到输入框下方——每翻一次形态都是
     * 整行布局跳变（悬停链重建＝用户看到闪一下）；宽限耗尽才退回下方，行回来后自动回挂。 */
    if (mem.graceUntil && now < mem.graceUntil) return zuPillPosHold(bar);
    mem.graceUntil = 0;
    mem.holdUntil = now + ZU_PILLPOS_MEASURE_MS;   /* 行暂不可用：半个测量拍后再探 */
    return false;
  }
  return zuPillPosMount(bar, mem, row, now, measure);
}

/* 首次挂载 / 退回下方后再次挂载：测量状态从头记（高水位、紧凑、两行态都按新行重量）。 */
function zuPillPosMount(bar, mem, row, now, measure) {
  mem.row = row;
  mem.mode = "single";
  mem.hwm = 0;
  mem.lowSince = 0;
  mem.availSig = null; mem.availPad = 0;
  mem.roomyW = 0;
  mem.compactW = 0;
  mem.slot = zuPillPosAttach(bar, row);
  /* 兜底：挂入失败、或挂入后行仍没有盒子（宿主以 empty:hidden 之外的方式隐藏了行）→ 摘掉并进迟滞窗 */
  if (!mem.slot || !row.getClientRects() || !row.getClientRects().length) {
    zuPillPosDetach(bar);
    mem.holdUntil = now + ZU_PILLPOS_HOLD_MS;
    return false;
  }
  mem.okAt = now; mem.graceUntil = 0;
  zuPillPosWrapOpen(mem, row);
  zuPillPosMoArm(bar, mem, row);
  zuPillPosBandArm(mem);
  zuPillPosMeasure(bar, mem, now, measure);
  mem.measuredAt = now;
  return bar.parentElement === mem.slot;
}

/* 原地贴回：把还完好的槽（条与胶囊壳都在里面）整只搬进新行。 */
function zuPillPosRehome(bar, mem, row, now) {
  try {
    zuPillPosWrapRestore(mem);   /* 旧行（已脱离文档）上的换行设置不再归我们管；新行重开 */
    row.appendChild(mem.slot);
    mem.row = row;
    mem.okAt = now; mem.graceUntil = 0;
    mem.measuredAt = 0;          /* 下一帧立刻量一次：新行的宽度与首行内容都可能变了 */
    zuPillPosWrapOpen(mem, row);
    zuPillPosMoArm(bar, mem, row);
    zuPillPosBandArm(mem);       /* v825：新行（连同它的新容器）重新观察；旧容器的下限在首次同步时还原 */
    return true;
  } catch (e) { return false; }
}

/* 宽限期的持住态：条已在 body、下方形态的 fixed 基线已还原，但先藏着不给下方几何定位。
 * 回挂时 zuPillPosAttach 摘掉本内联；宽限耗尽退回下方时由调用方的下方分支逐帧重写 visibility。 */
function zuPillPosHold(bar) {
  try { if (bar.style.visibility !== "hidden") bar.style.visibility = "hidden"; } catch (e) { }
  return true;
}

/* 行父容器的变异观察（行在 chat-composer-region 的包装层里，包装层跨行代际稳定）：宿主换代把整只行节点
 * 摘掉再放新行时，变异微任务里就把槽贴回新行——React commit 之后、绘制之前完成，不等下一帧。
 * 只观察直接子节点增删，不带 subtree；摘槽 / 切回下方 / 销毁时断开。 */
function zuPillPosMoArm(bar, mem, row) {
  zuPillPosMoDisarm(mem);
  if (typeof MutationObserver !== "function" || !row || !row.parentElement) return;
  try {
    var mo = new MutationObserver(function () {
      if (mem.mo !== mo || !mem.slot || mem.slot.isConnected || bar.parentElement !== mem.slot) return;
      var rowNow = zuPillPosRowOf(mem.composer);
      if (!zuPillPosRowUsable(rowNow)) return;
      zuPillPosRehome(bar, mem, rowNow, Date.now());
    });
    mo.observe(row.parentElement, { childList: true });
    mem.mo = mo;
  } catch (e) { mem.mo = null; }
}
function zuPillPosMoDisarm(mem) {
  if (mem && mem.mo) { try { mem.mo.disconnect(); } catch (e) { } mem.mo = null; }
}

/* 实例销毁/切档清理（12 分片 dispose 与 applyBarTheme 调）：幂等。 */
function zuPillPosTeardown(bar) {
  var mem = zuPillPosMem.get(bar);
  if (mem) { zuPillPosMoDisarm(mem); zuPillPosBandDisarm(mem); mem.graceUntil = 0; mem.okAt = 0; }
  if (mem && mem.slot) zuPillPosDetach(bar);
  else if (mem) { zuPillPosWrapRestore(mem); zuPillPosBandRestore(mem); }
  try { if (bar.style.visibility === "hidden") bar.style.visibility = ""; } catch (eV) { }   /* 宽限期的持住隐藏不带出上方形态 */
  zuPillPosMem.delete(bar);
}

/* 实例侧（12 分片行级折叠）读取当前形态：{ mode, row, split }；未挂载返回 null。 */
function zuPillPosInfo(bar) {
  var mem = zuPillPosMem.get(bar);
  return mem && mem.slot ? { mode: mem.mode, row: mem.row, split: typeof zuPillSplitIsApplied === "function" && zuPillSplitIsApplied(bar) } : null;
}
/* 行级折叠锁（12 分片在有格子折叠时上锁、折叠集清空时松开）：锁住期间测量拍不把两行态展回单行。 */
function zuPillPosSetFoldLock(bar, on) {
  var mem = zuPillPosMem.get(bar);
  if (mem) mem.foldLock = !!on;
}

/* ================= clean 分叉 v818：胶囊布局（specs/pill-position.md「胶囊布局」） =================
 * 拆分激活（≥2 个胶囊，或单胶囊要求排原生胶囊之前）时，把条面八个项目分装进 1..N 个胶囊壳，
 * 壳作为原生胶囊行的直接 flex 子项参与排布——与原生胶囊（已完成/文件变更/活动历史）同一条线，
 * 每个壳可整体排在原生胶囊之前或之后；胶囊内项目的顺序沿用 zusage3.barOrder（排序卡仍是唯一
 * 排序入口）。实现是三层透明化：槽、条（.zusage-root）、主区（.zu-main）内联 display:contents
 * 让出自己的盒子，壳（.zu-pillpos-grp）挂在 .zu-main 里、经 CSS order 成为行的 flex 子项——
 * 原生胶囊的 order 恒 0 不动（不劫持宿主控件），左胶囊取负值、右胶囊取正值（同侧按段序）。
 *
 * 与既有链路的边界：
 * - DOM 顺序不变：格子只是搬进壳里，壳插在首格原位，document 序 == 渲染串序——08 分片
 *   「els[i].__tip = h.tips[i]」的下标对账保持成立（系统徽标 system 落第一段）。
 * - 拆分模式跳过测量拍（槽已无盒，量不出几何）与速度格档位同步（条宽是 contents 态的假 0），
 *   溢出由原生行的 flex-wrap 天然折行承担（壳整体换行，不在段内截断）；折叠链只属于 default
 *   档，与拆分（仅药丸档）无交集。
 * - 每帧签名对账：段结构 + 格子键序 + 壳是否还在（数据泵重建 innerHTML 会把壳连根抹掉），
 *   变了才重建——稳态帧只做指针读。 */
var ZU_PILLPOS_SPLIT_CLS = "zu-pillpos-split";   /* 拆分激活标记（条上）：CSS 作用域钩子 */
var ZU_PILLPOS_GRP_CLS = "zu-pillpos-grp";       /* 胶囊壳：观感镜像 .zusage-root.zu-pill 的胶囊面 */
var zuPillSplitMem = new WeakMap();   /* bar -> { applied, sig, wraps, chunks } */
/* v822：拆分态格子宽度高水位。原生行整组居中：任一格子的文字变宽或变窄 N px，整组跟着挪 N/2——
 * 原生胶囊因此随内容左右漂（真机实测约 4px：CPU 占比 15% ↔ 9%）。单胶囊那套高水位挂在槽上，拆分态
 * 没有槽；改为每个格子各自记「见过的最宽自然宽」，文字变窄时以内联 min-width 撑住：壳宽不变，
 * 原生胶囊不动，胶囊里别的格子也不挪。只有某格第一次出现更宽的内容（CPU 头一回到 100%、Token 数
 * 多出一位）时那一格才变宽，原生胶囊挪一次后停住。 */
var ZU_PILLSPLIT_CELL_DECAY_PX = 24;      /* 拆分态格子：自然宽比高水位窄出这么多…… */
var ZU_PILLSPLIT_CELL_DECAY_MS = 300000;  /* ……且持续这么久，才把这一格的高水位落回（偶发的超宽内容不留成死空隙） */

/* 是否处于拆分态（指针读，稳态帧可用）：Tick / Detach / 12 分片的 display 对账共用。 */
function zuPillSplitIsApplied(bar) {
  var mem = zuPillSplitMem.get(bar);
  return !!(mem && mem.applied);
}

/* 每个胶囊的 CSS order：原生胶囊 order 恒 0；左段取负值（段序越靠前越负=越靠左）、右段取正值。 */
function zuPillSplitOrders(chunks) {
  var left = 0, i;
  for (i = 0; i < chunks.length; i++) if (chunks[i].side === "left") left++;
  var orders = [], li = 0, ri = 0;
  for (i = 0; i < chunks.length; i++) {
    if (chunks[i].side === "left") orders.push(-(left - li++));
    else orders.push(++ri);
  }
  return orders;
}

/* 对账签名：段结构（side+键序）+ 格子键序 + 分隔线数。格子键序取 querySelectorAll(".it") 的
 * document 序——搬壳不改变它（apply 前后同值），签名因此跨 apply 幂等；数据泵重建后键序同值
 * 但壳已不在，由 wraps[0] 的存活检查兜住（见 Tick）。 */
function zuPillSplitSig(chunks, main) {
  var sig = "", i;
  for (i = 0; i < chunks.length; i++) sig += chunks[i].side + ":" + (chunks[i].keys || []).join(",") + "|";
  try {
    var cells = main.querySelectorAll(".it"), keys = [];
    for (i = 0; i < cells.length; i++) keys.push(cells[i].dataset ? (cells[i].dataset.zuKey || "?") : "?");
    sig += "#" + keys.join(",") + "#" + main.querySelectorAll(".sep").length;
  } catch (eS) { sig += "#err"; }
  /* 空串（首段首格前）必须与 "end"（末段壳尾）签出不同的签名：`|| "end"` 会把两者并成一个，
   * 齿轮从胶囊尾拖到胶囊头时签名不变、不触发重挂——列表更新了、条面不动（真机实报）。 */
  return sig + "@" + (arguments.length > 2 && typeof arguments[2] === "string" ? arguments[2] : "end");
}

/* 拆分激活：把格子分发进胶囊壳（壳插在段首格原位，document 序不变）、齿轮进末壳、
 * 三层透明化。全空（格子一个不剩）视为不拆。返回是否处于拆分态。 */
/* ⚙ 齿轮按 gearAfter 落位（纯数据驱动；05 Apply 与 08 重建插回共用同一实现，两边永远一致）：
 *   gear 段模式 → 专属壳（chunks 里 gear:true 的空段）；
 *   ""=首个项目壳首格前；"start"=首个右段壳首格前；"end"=末个项目壳尾；
 *   项目键=锚键所在壳内、锚键之后；"^键"=锚键所在壳内、该项目之前（该胶囊首位）。
 * 不按 data-zu-key 找格子：隐藏项与空间不足时折叠的项没有格子，"start" 根本没有对应项目——
 * 旧实现「找不到格子就甩到末壳尾」，齿轮会在下一次数据泵重建（1.5s 一帧）或项目折叠时
 * 自己跑到最后一个胶囊（真机实报「位置错误」）。shellOf 按段下标取壳（调用方给在场的壳）。 */
function zuPillSplitGearPlace(gear, chunks, anchor, shellOf) {
  if (!gear || !chunks || !chunks.length || typeof shellOf !== "function") return false;
  var i, k, w, last, lastIdx;
  var firstLive = function (pred) {
    for (var ci = 0; ci < chunks.length; ci++) if (pred(chunks[ci])) { var s = shellOf(ci); if (s) return s; }
    return null;
  };
  for (i = 0; i < chunks.length; i++) {
    if (!chunks[i].gear) continue;
    w = shellOf(i);
    if (!w) return false;
    w.appendChild(gear);
    return true;
  }
  if (anchor === "" || anchor === "start") {
    w = firstLive(anchor === "" ? function (c) { return !c.gear; } : function (c) { return c.side === "right" && !c.gear; });
    if (!w) return false;
    w.insertBefore(gear, w.firstChild);   /* 首格前（壳内无格子=append） */
    return true;
  }
  if (anchor === "end") {
    for (i = chunks.length - 1; i >= 0; i--) if (!chunks[i].gear) { w = shellOf(i); if (w) break; }
    if (!w) return false;
    w.appendChild(gear);
    return true;
  }
  /* 项目键=锚键所在壳内、段内键序不晚于锚键的最后一格在场格子之后（没有则壳首）；
   * "^键"=锚键所在壳内、段内键序不早于该项目的第一格在场格子之前（没有则壳尾）。 */
  var headKey = typeof anchor === "string" && anchor.charAt(0) === "^" ? anchor.slice(1) : "";
  var anchorKey = headKey || anchor;
  for (i = 0; i < chunks.length; i++) {
    var keys = chunks[i].keys || [], pos = keys.indexOf(anchorKey);
    if (pos < 0) continue;
    w = shellOf(i);
    if (!w) {   /* 锚段整段没有在场格子（全隐藏/全折叠）：落到其后第一个在场的项目壳首 */
      for (k = i + 1; k < chunks.length && !w; k++) if (!chunks[k].gear) w = shellOf(k);
      if (!w) return false;
      w.insertBefore(gear, w.firstChild);
      return true;
    }
    if (headKey) {
      var refH = null;
      for (k = 0; k < w.children.length; k++) {
        var hk = w.children[k].dataset ? w.children[k].dataset.zuKey : "";
        if (hk && keys.indexOf(hk) >= pos) { refH = w.children[k]; break; }
      }
      w.insertBefore(gear, refH);   /* null=壳尾 */
      return true;
    }
    var before = keys.slice(0, pos + 1);
    last = null; lastIdx = -1;
    for (k = 0; k < w.children.length; k++) {
      var ck = w.children[k].dataset ? w.children[k].dataset.zuKey : "";
      if (ck && before.indexOf(ck) >= 0) { last = w.children[k]; lastIdx = k; }
    }
    w.insertBefore(gear, last ? (w.children[lastIdx + 1] || null) : w.firstChild);
    return true;
  }
  return false;
}
function zuPillSplitApply(bar, main, chunks, sig, gearAfter) {
  var mem = zuPillSplitMem.get(bar);
  if (!mem) { mem = { applied: false, sig: "", wraps: [], wrapsByChunk: null, chunks: null, slot: null, gearAfter: "end" }; zuPillSplitMem.set(bar, mem); }
  try {
    /* 先把既有的壳原地倒回：再次 Apply 时 main.children 是旧壳而非裸格子（格子还在壳里），
     * 直接分发会把旧壳当「无键子节点」整体吞进新壳——格嵌壳、壳嵌壳，旧壳从此脱离 mem 口径
     * 成为孤儿（真浏览器实测）。倒回到裸格子态再分发，等价于 teardown 的 DOM 半步。
     * 壳里的齿轮（旧现场/漏网）直送条：齿轮是持久节点，留在 main 子树会被数据泵 innerHTML 重建抹掉。 */
    for (var guard = 0; guard < 4; guard++) {
      var found = false, kids0 = Array.prototype.slice.call(main.children);
      for (var g = 0; g < kids0.length; g++) {
        if (!kids0[g].classList || !kids0[g].classList.contains(ZU_PILLPOS_GRP_CLS)) continue;
        found = true;
        var ow = kids0[g];
        while (ow.firstChild) {
          var n0 = ow.firstChild;
          if (n0.classList && (n0.classList.contains("zu-gear") || n0.classList.contains("zu-more"))) { bar.appendChild(n0); continue; }   /* 「···」行级折叠时住进末壳，同样直送条 */
          if (n0.classList && n0.classList.contains("it")) zuPillSplitCellUnpin(n0);   /* v822：倒回时摘掉格子的高水位内联，重新分发后量的才是自然宽 */
          main.insertBefore(n0, ow);
        }
        try { ow.remove(); } catch (eO) { }
      }
      if (!found) break;
    }
    try { var cuts0 = main.querySelectorAll("[data-zu-grp-cut]"); for (var c0 = 0; c0 < cuts0.length; c0++) cuts0[c0].removeAttribute("data-zu-grp-cut"); } catch (eC0) { }
    var keyChunk = Object.create(null), orders = zuPillSplitOrders(chunks), i;
    for (i = 0; i < chunks.length; i++) {
      var keys = chunks[i].keys || [];
      for (var j = 0; j < keys.length; j++) keyChunk[keys[j]] = i;
    }
    var wraps = [];
    function wrapOf(gi, ref) {
      if (!wraps[gi]) {
        var w = document.createElement("span");
        w.className = ZU_PILLPOS_GRP_CLS;
        w.style.order = String(orders[gi] || 0);
        main.insertBefore(w, ref);
        wraps[gi] = w;
      }
      return wraps[gi];
    }
    var kids = Array.prototype.slice.call(main.children), prevGi = -1, solid = [];
    for (var k = 0; k < kids.length; k++) {
      var el = kids[k];
      var isSep = !!(el.classList && el.classList.contains("sep"));
      if (isSep) {
        /* 分隔线归属：下一格与前一格同段才跟进壳内；跨界/收尾分隔线就地裁掉（壳间自有 8px 行距，
         * 壳缘再画一条分隔线是噪声）。留在 main 的裁剪分隔线由 data-zu-grp-cut 隐藏，teardown 摘标记还原。 */
        var nxt = -1;
        for (var m = k + 1; m < kids.length; m++) {
          if (kids[m].classList && kids[m].classList.contains("sep")) continue;
          var nk = kids[m].dataset ? (kids[m].dataset.zuKey || "system") : "system";
          nxt = keyChunk[nk] !== undefined ? keyChunk[nk] : 0;
          break;
        }
        if (nxt >= 0 && nxt === prevGi) wraps[prevGi].appendChild(el);
        else el.setAttribute("data-zu-grp-cut", "1");
        continue;
      }
      var key = el.dataset ? (el.dataset.zuKey || "system") : "system";
      if (!(el.classList && el.classList.contains("it"))) {
        /* 持久节点（齿轮等）不进壳：住在 main 子树会被数据泵 innerHTML 重建连根抹掉
         * （真机实测：齿轮随壳被抹、设置入口消失）。挪回条原地，让内联 order 负责排布。 */
        if (el.classList && (el.classList.contains("zu-gear") || el.classList.contains("zu-more")) && el.parentElement !== bar) bar.appendChild(el);
        continue;
      }
      var gi = keyChunk[key] !== undefined ? keyChunk[key] : 0;   /* system 等固定徽标落第一段 */
      var w2 = wrapOf(gi, el);
      w2.appendChild(el);
      prevGi = gi;
    }
    /* ⚙ 齿轮独立段的壳与齿轮节点解耦创建（真机实测根因）：数据泵重建时 08 先摘下齿轮保活，
     * AfterRender 重进本函数时 bar 里查不到齿轮——若壳只在 if(gear) 块里建，齿轮段壳就永远
     * 缺失，08 插回时找不到空壳、兜底把齿轮塞进首壳（⚙ 与首段项目粘成一个胶囊，每帧冲掉
     * 用户布局）。段在壳就在：空壳先进 solid（teardown 也靠 mem.wraps 收编它），齿轮在不在
     * 只决定要不要往壳里放节点。 */
    for (i = 0; i < chunks.length; i++) if (chunks[i].gear) wrapOf(i, null);
    for (i = 0; i < wraps.length; i++) if (wraps[i]) solid.push(wraps[i]);
    if (!solid.length) return false;   /* 没有格子（全部显示项关闭）：无可拆之物，保持现状 */
    /* 齿轮不进壳（重建免疫），留在条原地：bar 的 display:contents 把它透传成行的排布成员，
     * 内联 order 按 gearAfter 锚定段（v819：⚙ 齿轮也是序列成员）——gear 与锚段同 order
     * （CSS order 是 <integer>，小数被 CSSOM 静默拒收——真机实测 +0.5 写入无效、内联停留旧值），
     * 同 order 下文档序保证齿轮贴该段尾壳右侧；""（最左）= 首段 order-1；"end"（缺省）= 末段。 */
    /* ⚙ 齿轮按 gearAfter **精确插位**（v821：项目级粒度——用户反馈「段尾」不符合拖动预期，
     * 齿轮应落在拖放时的确切位置即锚键之后）；与段内项目同胶囊、「固定」语义同速度格。
     * 监听已委托到 bar（09 分片），节点进壳安全；数据泵 innerHTML 重建时 08 分片先摘下
     * 保活、重挂后按同一锚键插回。清拆分态可能遗留的内联 order。 */
    var gear = bar.querySelector(".zu-gear");
    if (gear) {
      solid[solid.length - 1].appendChild(gear);   /* 兜底：末壳尾（落位函数返回 false 时留在这里） */
      try { gear.style.removeProperty("order"); } catch (eGO) { }
      /* ""（首段首格前）必须原样传下去：`gearAfter || "end"` 会把空串吞成「末尾」——拖完的那一拍
       * 齿轮落在胶囊尾，下一次数据泵重建才被纠正到胶囊头（真机实报「位置错误」：1.5 秒后自己跳位）。 */
      var gearAnchorRaw = typeof gearAfter === "string" ? gearAfter : "end";
      zuPillSplitGearPlace(gear, chunks, gearAnchorRaw, function (ci) { return wraps[ci] || null; });
    }
    zuPillSplitCellWidth(bar, mem, solid);   /* v822：此时格子都没有内联 min-width，量到的是自然宽；更新记录后写回撑宽 */
    /* 三层透明化的第一层是槽：槽仍是 flex 盒的话，壳只会成为槽自己的 flex 子项、排不进原生行。
     * 槽在 detached 桩上（VM 夹具 bar.parentElement 为空）跳过，只写条/主区两层。 */
    var slot = bar.parentElement;
    mem.slot = (slot && slot.classList && slot.classList.contains(ZU_PILLPOS_SLOT_CLS)) ? slot : null;
    if (mem.slot) mem.slot.style.display = "contents";
    bar.classList.add(ZU_PILLPOS_SPLIT_CLS);
    main.style.display = "contents";
    bar.style.display = "contents";   /* track 的 curDisplay 对账下一帧收敛，两个方向都写不坏 */
    bar.classList.remove("zu-speed-mid", "zu-speed-tight");   /* 拆分态无档位同步，遗留档位类清掉 */
    mem.applied = true; mem.sig = sig; mem.wraps = solid; mem.chunks = chunks; mem.gearAfter = gearAnchorRaw;   /* 空串=首段首格前，原样留存（AfterRender 重挂用同一个值） */
    mem.wrapsByChunk = wraps;   /* 按段下标索引的壳（solid 是去掉空洞的有序表，不能当段下标用）——08 重建插回齿轮时取壳 */
    mem.orders = orders;   /* 每个胶囊的 CSS order（按段下标）：稳态帧核对壳的内联值用 */
    mem.gearHome = gear && gear.parentElement !== bar ? gear.parentElement : null;   /* 齿轮落位后的所在壳：稳态帧核对它没被挪走 */
    return true;
  } catch (e) { return false; }
}

/* v822：摘掉格子的高水位内联（min-width 与配套的 box-sizing）。格子回到单胶囊的条里、或被倒回 main 等着
 * 重新分发时都必须是干净的自然宽——带着撑宽进条，单胶囊形态的格子会凭空多出空白。 */
function zuPillSplitCellUnpin(cell) {
  try { cell.style.removeProperty("min-width"); cell.style.removeProperty("box-sizing"); } catch (e) { }
}

/* v822：拆分态格子宽度高水位（来由见常量处）。每次 Apply 调用一次——数据泵每次重建条面都会重进 Apply，
 * 所以记录与撑宽在同一拍里完成，不需要测量拍：进壳的格子此刻都没有内联 min-width（新建的，或倒回时
 * 已摘），一次强制布局把所有格子的自然宽读齐，再统一写回。VM 桩没有几何接口时整段跳过。
 *  - 只增：自然宽超过记录值才抬高；持续比记录值窄 24px 以上满 5 分钟才落回（按格子各记各的 lowSince）；
 *  - 字号或字体族变了（设置里调字号）：像素值作废，按「字号|字体族」签名整体清零；
 *  - 速度格有固定宽度（6.6em）、折进「···」的格子不量不写；量不出宽度的（隐藏）跳过；
 *  - 每次都写内联、等宽也写（值没变不重写）：两次重建之间条面若被原地改字，撑宽已经在位，不用等下一次
 *    Apply 才生效；min-width 配 border-box——与量到的外框宽同一种口径；
 *  - 测量值先归到 1/64px（排版的量子）再记账：挂载那一刻等个别时点的测量带浮点尾数（实测差 0.00005px），
 *    直接记账会把记录一点点顶高。 */
function zuPillSplitCellWidth(bar, mem, wraps) {
  if (typeof getComputedStyle !== "function") return;
  var epoch = "";
  try { var bcs = getComputedStyle(bar); epoch = bcs.fontSize + "|" + bcs.fontFamily; } catch (e) { return; }
  if (mem.cellEpoch !== epoch) { mem.cellEpoch = epoch; mem.cellW = Object.create(null); }
  var map = mem.cellW || (mem.cellW = Object.create(null));
  var now = Date.now(), i, k;
  for (i = 0; i < wraps.length; i++) {
    var w = wraps[i];
    if (!w) continue;
    var kids = w.children || [];
    for (k = 0; k < kids.length; k++) {
      var cell = kids[k];
      if (!cell.classList || !cell.classList.contains("it") || cell.classList.contains("zu-speed")) continue;
      if (cell.getAttribute && cell.getAttribute("data-zu-folded") === "1") continue;
      if (!cell.getBoundingClientRect) continue;
      var r = cell.getBoundingClientRect();
      if (!r || !(r.width > 0)) continue;
      var cw = Math.round(r.width * 64) / 64;
      var key = cell.dataset ? (cell.dataset.zuKey || "system") : "system";
      var rec = map[key];
      if (!rec || cw > rec.w) { map[key] = { w: cw, lowSince: 0 }; rec = map[key]; }
      else if (rec.w - cw > ZU_PILLSPLIT_CELL_DECAY_PX) {
        if (!rec.lowSince) rec.lowSince = now;
        else if (now - rec.lowSince >= ZU_PILLSPLIT_CELL_DECAY_MS) { rec.w = cw; rec.lowSince = 0; }
      } else rec.lowSince = 0;
      if (cell.style) {
        if (cell.style.boxSizing !== "border-box") cell.style.boxSizing = "border-box";
        if (cell.style.minWidth !== rec.w + "px") cell.style.minWidth = rec.w + "px";
      }
    }
  }
}

/* 拆除：壳内节点原地倒回（insertBefore 到壳原位，document 序精确还原）、裁剪分隔线摘标记、
 * 齿轮回条、display 摘内联让样式表接管。幂等；未激活时调用是空操作。 */
function zuPillSplitTeardown(bar, main) {
  var mem = zuPillSplitMem.get(bar);
  if (mem && mem.applied) {
    var wraps = mem.wraps || [];
    for (var i = 0; i < wraps.length; i++) {
      var w = wraps[i];
      if (!w || !w.isConnected) continue;
      var parent = w.parentElement;
      if (!parent) continue;
      while (w.firstChild) {
        var n = w.firstChild;
        if (n.classList && (n.classList.contains("zu-gear") || n.classList.contains("zu-more"))) { bar.appendChild(n); continue; }   /* 旧现场兜底：齿轮直送条；「···」同理 */
        if (n.classList && n.classList.contains("it")) zuPillSplitCellUnpin(n);   /* v822：高水位内联不带出拆分态 */
        parent.insertBefore(n, w);
      }
      try { w.remove(); } catch (eW) { }
    }
    try { main.querySelectorAll("[data-zu-grp-cut]").forEach(function (el) { el.removeAttribute("data-zu-grp-cut"); }); } catch (eC) { }
  }
  try {
    var gear = bar.querySelector(".zu-gear");
    if (gear) {
      if (gear.parentElement !== bar) {
        var live = bar.querySelector(".zu-sr-only");
        if (live) bar.insertBefore(gear, live); else bar.appendChild(gear);
      }
      gear.style.removeProperty("order");   /* 非拆分态回到样式表原位（最右） */
    }
    var mbtn = bar.querySelector(".zu-more");   /* 「···」回条内原位（主区之后、齿轮之前）：留在主区会被数据泵重建连根抹掉 */
    if (mbtn) {
      var g0 = bar.querySelector(".zu-gear"), live0 = bar.querySelector(".zu-sr-only");
      if (mbtn.parentElement !== bar || (g0 && g0.parentElement === bar && mbtn.nextElementSibling !== g0)) bar.insertBefore(mbtn, (g0 && g0.parentElement === bar) ? g0 : live0);
    }
  } catch (eG) { }
  try { main.style.removeProperty("display"); } catch (eM) { }
  try { bar.classList.remove(ZU_PILLPOS_SPLIT_CLS, "zu-speed-mid", "zu-speed-tight"); } catch (eB) { }
  try { bar.style.removeProperty("display"); } catch (eD) { }
  if (mem && mem.slot && mem.slot.style) { try { mem.slot.style.removeProperty("display"); } catch (eS) { } }   /* 槽恢复 flex 盒（05 挂载链的宿主） */
  if (mem) { mem.applied = false; mem.sig = ""; mem.wraps = []; mem.chunks = null; mem.slot = null; mem.gearAfter = "end"; mem.cellW = null; mem.cellEpoch = ""; }
}

/* 每帧对账（12 分片 track 在 above 形态帧里调）：算段 → 不激活就拆干净返回 false；
 * 激活则签名比对，变了（或壳被数据泵重建抹掉）才重建。返回是否处于拆分态。 */
function zuPillSplitTick(bar, main, order, split) {
  if (!bar || !main || !main.isConnected) return false;
  var chunks = zuPillSplitChunks(order, split);
  var mem = zuPillSplitMem.get(bar);
  if (!zuPillSplitIsActive(chunks)) {
    if (mem && mem.applied) zuPillSplitTeardown(bar, main);
    return false;
  }
  var alive = !!(mem && mem.applied && mem.wraps && mem.wraps.length &&
    mem.wraps[0] && mem.wraps[0].isConnected && mem.wraps[0].parentElement === main);
  var gearAfter = zuPillSplitNormalize(split).gearAfter;
  var sig = zuPillSplitSig(chunks, main, gearAfter);
  if (alive && mem.sig === sig) return zuPillSplitVerify(bar, main, mem);
  return zuPillSplitApply(bar, main, chunks, sig, gearAfter);
}

/* 数据泵整条重建（08 分片 main.innerHTML）后的同拍恢复：壳被连根抹掉时立即重挂，
 * 不等下一帧（避免裸格子闪一帧）。未拆分时是空操作。 */
function zuPillSplitAfterRender(bar, main) {
  if (!bar || !main) return;
  var mem = zuPillSplitMem.get(bar);
  if (mem && mem.applied && mem.chunks && mem.sig) {
    try { zuPillSplitApply(bar, main, mem.chunks, mem.sig, mem.gearAfter); } catch (eR) { }
  }
}

/* 稳态帧的实际值对账（纯内联读，零几何）。记账说「已就位」不代表实际值还在：条面重建后的重试窗、别处的
 * 内联写都可能把壳的 order、三层的 display:contents 或齿轮的落位抹掉，而 mem 里的记账照样存活——只比
 * 记账就永远不补写（格子退回 order:0、齿轮甩到最左）。对不上就地补写；齿轮被挪走按 gearAfter 重新落位；
 * 壳整体不在 main 里则返回 false，交给下一拍按签名重建。 */
function zuPillSplitVerify(bar, main, mem) {
  var wraps = mem.wraps || [], byChunk = mem.wrapsByChunk || [], orders = mem.orders || [], i, w;
  for (i = 0; i < wraps.length; i++) if (!wraps[i] || wraps[i].parentElement !== main) return false;
  for (i = 0; i < byChunk.length; i++) {
    w = byChunk[i];
    if (w && w.style && w.style.order !== String(orders[i] || 0)) w.style.order = String(orders[i] || 0);
  }
  if (main.style && main.style.display !== "contents") main.style.display = "contents";
  if (mem.slot && mem.slot.style && mem.slot.style.display !== "contents") mem.slot.style.display = "contents";
  var gear = bar.querySelector(".zu-gear");
  if (gear && mem.gearHome) {
    if (!mem.gearHome.isConnected || (mem.gearHome !== bar && mem.gearHome.parentElement !== main)) return false;
    if (gear.parentElement !== mem.gearHome) {
      var placed = !!(mem.chunks && typeof zuPillSplitGearPlace === "function" &&
        zuPillSplitGearPlace(gear, mem.chunks, mem.gearAfter, function (ci) { return byChunk[ci] && byChunk[ci].parentElement === main ? byChunk[ci] : null; }));
      if (!placed) (wraps[wraps.length - 1] || bar).appendChild(gear);
      mem.gearHome = gear.parentElement;
    }
  }
  return true;
}

/* ================= clean 分叉：原生胶囊显隐 =================
 * 隐藏 ZCode 自己的状态胶囊（data-status-capsule：goal 目标 / todo 待办 / git 文件变更 / activity 活动历史）。
 * 偏好 zusage3.nativeHide 存「要藏的类型」数组，缺省空＝一个都不藏；与药丸位置、样式档都无关（宿主的
 * 状态胶囊行独立存在），所以规则直接注入文档（style 挂 body，同 morePanel 先例：React 不清 body 的外来
 * 节点），签名不变不写。入口：排序卡「ZCode 原生胶囊」行的四个类型按钮（09 分片）。 */
var ZU_NATIVE_CAP_TYPES = ["goal", "todo", "git", "activity"];
function zuNativeHideNormalize(v) {
  var out = [], i;
  if (!v || typeof v !== "object") return out;
  for (i = 0; i < ZU_NATIVE_CAP_TYPES.length; i++) if (v.indexOf(ZU_NATIVE_CAP_TYPES[i]) >= 0) out.push(ZU_NATIVE_CAP_TYPES[i]);
  return out;
}
var zuNativeHideStyleEl = null, zuNativeHideSig = "\u0000";
function zuNativeHideApply() {
  var hide = (typeof state !== "undefined" && state && state.nativeHide) || [];
  var sig = hide.join("|");
  if (zuNativeHideStyleEl && zuNativeHideSig === sig) return;
  try {
    if (!zuNativeHideStyleEl || !zuNativeHideStyleEl.isConnected) {
      var existing = document.querySelectorAll("style.zu-native-caps-hide");
      for (var e2 = 1; e2 < existing.length; e2++) { try { existing[e2].remove(); } catch (eR) { } }   /* 跨代去重：热重载后只留一个 */
      zuNativeHideStyleEl = existing[0] || null;
      if (!zuNativeHideStyleEl) {
        zuNativeHideStyleEl = document.createElement("style");
        zuNativeHideStyleEl.className = "zu-native-caps-hide";
        (document.body || document.documentElement).appendChild(zuNativeHideStyleEl);
      }
      /* 打代际属性（收养跨代旧元素时重打为本代）：上游 3.0 的 dispose 按 data-zusage-caps-gen 摘「自己代」的
       * 这条样式——不打属性就永远摘不掉，插件停用后宿主原生胶囊会被这条 display:none 一直藏着（上游修的真问题，
       * 本分叉的元素一并纳入同一套生命周期）。 */
    }
    try { zuNativeHideStyleEl.setAttribute("data-zusage-caps-gen", String(MY_GEN)); } catch (eGen) { }
    var rules = [];
    for (var i = 0; i < hide.length; i++) rules.push('[data-status-capsule="' + String(hide[i]).replace(/"/g, "") + '"]{display:none!important}');
    zuNativeHideStyleEl.textContent = rules.join("");
    zuNativeHideSig = sig;
  } catch (e) { }
}
