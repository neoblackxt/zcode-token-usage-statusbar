/* clean 分叉：药丸位置（specs/pill-position.md）——药丸形态可选挂到 ZCode 原生状态胶囊行
 * （div[data-testid="composer-status-row"]，即「已完成 / 文件变更 / 活动历史」那一行）内、
 * 排在原生胶囊右侧；缺省仍是输入框下方（fixed 跟随，现状不变）。设置只在浮层偏好
 * zusage3.pillPos 显式存 "above" 时生效（opt-in；读取在 00 分片）。
 *
 * 真机（ZCode 4.2.0）宿主事实与本分片的对应设计：
 * - 行是 flex / items-center / justify-center / gap-2 / pb-4，原生胶囊居中：挂入后「胶囊 + 药丸」作为一组整体排布。
 *   原生胶囊因此左移——行宽上限 1128、原生胶囊 400~427、药丸 688~720，不让出居中位置药丸就放不进这一行。
 * - 宿主自己就有 has-[[data-capsule-keep-label=true]]:flex-wrap：挂载期间内联打开 flex-wrap，
 *   单行放不下时槽落到第二行（两行态：胶囊一行、药丸一行）——主区被挤压时宁可多占一行，也不裁药丸或原生胶囊。
 * - 样式表基础规则 .zusage-root{position:fixed}：挂入时必须用内联 static 盖掉（in-card 形态靠
 *   .zu-in 类是同一回事），否则条脱离文档流、不受槽约束并盖住原生胶囊（真机实测缺陷）。
 * - 行带 empty:hidden：没有胶囊时行因无子元素而隐藏——仍视为可用，挂入后行自然显形、药丸独占一行；
 *   胶囊出现 / 消失不让药丸在上下两种形态之间跳。
 * - 宿主对行挂了 subtree 级 MutationObserver，溢出折叠只按原生胶囊总宽 vs 行宽计算，不计入本槽。
 *
 * 槽宽 = 高水位：只增不减（条变宽超过历史最宽才放大，持续窄 80px 以上满 5 分钟才落回），
 * 原生胶囊的位置因此不随条内容逐拍微移；行的余量不够放下高水位时槽先让出自己的富余（不窄于条）。
 * 条的常规宽度在首行上放不下时先进入紧凑态（.zu-pillpos-compact：收紧内边距与分隔线间距，不裁内容、不改字号），
 * 紧凑后仍放不下才折成两行。三级都带回差，主区被右侧面板挤压、窗口缩放时不会来回跳：两行 → 常规放得下回常规单行，
 * 常规放不下但紧凑放得下回紧凑单行（否则开过一次右侧面板就再也回不到一行），紧凑 → 常规要比常规宽多出余量。
 * 行缺失 / 被隐藏 / 断链时退回输入框下方形态（行暂不可用时半个测量拍后再探；挂载失败后 4s 内不回挂），恢复后自动回挂。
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
var zuPillPosMem = new WeakMap();   /* bar -> { slot, row, composer, holdUntil, measuredAt, mode, hwm, lowSince, wrapRow, wrapPrev, wrapPrevPri, availSig, availPad, compact, roomyW, compactW } */

function zuPillPosRowOf(composer) {
  if (!composer || !composer.closest) return null;
  try {
    var scope = composer.closest('[data-testid="v4-composer"]');
    return scope ? scope.querySelector('[data-testid="composer-status-row"]') : null;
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

/* 摘槽：还原宿主行的换行设置 → 条从槽里摘出 → 条回 body、还原下方形态需要的 fixed 定位基线
 * （left/top 由下方几何下一帧重写）。holdUntil 不在这里清：迟滞窗要跨摘槽存活。 */
function zuPillPosDetach(bar) {
  var mem = zuPillPosMem.get(bar);
  if (!mem) return;
  zuPillPosWrapRestore(mem);
  zuPillPosSetCompact(bar, mem, false);   /* 紧凑态只属于上方形态：下方形态恢复常规宽度 */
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
  var stayWrap = mem.mode === "wrap" && count && avail < barW + ZU_PILLPOS_WRAP_HI &&
    !(save > 0 && avail >= barW - save + ZU_PILLPOS_WRAP_HI_COMPACT);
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
      mode: "single", hwm: 0, lowSince: 0, wrapRow: null, wrapPrev: null, wrapPrevPri: "", availSig: null, availPad: 0, compact: false, roomyW: 0, compactW: 0 };
    zuPillPosMem.set(bar, mem);
  }
  if (!wantAbove) {
    if (mem.slot || mem.wrapRow) zuPillPosDetach(bar);
    return false;
  }
  var mounted = !!(mem.slot && mem.slot.isConnected && bar.parentElement === mem.slot);
  if (mounted) {
    if (now - mem.measuredAt >= ZU_PILLPOS_MEASURE_MS) {
      mem.measuredAt = now;
      if (!zuPillPosMeasure(bar, mem, now, measure)) {
        /* 行量不出宽度（挂载后被宿主隐藏等）：摘槽退回下方，半个测量拍后再探 */
        zuPillPosDetach(bar);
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
  if (mem.slot || mem.wrapRow) zuPillPosDetach(bar);
  /* 未挂载：迟滞窗内不回挂（不读几何）；窗届满做全量判定（含几何读取） */
  if (now < mem.holdUntil) return false;
  var row = mem.row && mem.row.isConnected ? mem.row : zuPillPosRowOf(composer);
  if (!zuPillPosRowUsable(row)) {
    mem.holdUntil = now + ZU_PILLPOS_MEASURE_MS;   /* 行暂不可用：半个测量拍后再探 */
    return false;
  }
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
  zuPillPosWrapOpen(mem, row);
  zuPillPosMeasure(bar, mem, now, measure);
  mem.measuredAt = now;
  return bar.parentElement === mem.slot;
}

/* 实例销毁/切档清理（12 分片 dispose 与 applyBarTheme 调）：幂等。 */
function zuPillPosTeardown(bar) {
  var mem = zuPillPosMem.get(bar);
  if (mem && mem.slot) zuPillPosDetach(bar);
  else if (mem) zuPillPosWrapRestore(mem);
  zuPillPosMem.delete(bar);
}
