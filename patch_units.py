# -*- coding: utf-8 -*-
"""ZCode 增强宿主补丁单元（⚙ → ZCode 增强 分区的补丁类功能）。

每个单元对应 config.json 的一个布尔键（渲染端 ⚙ 开关经主进程域 updateConfig 写入，
本模块经 _read_flags 读同一文件）。clean 分叉硬约束（AGENTS.md 原则 5）：改引擎文件的
补丁缺省一律关，须显式布尔 true 才启用；配置缺失、非布尔异常值一律视为关。

回滚模型与 patch_install.py 插入式单元（transform_remote_login_entry）一致——从当前字节
剥离本模块写入的标记再按开关重建，**不使用整文件备份恢复**：
zcode.cjs 上还有 engine-patch.cjs（自动压缩阈值/摘要模型）与外部工具（zcode-local-patches）
的补丁，整文件回写会抹掉备份之后落盘的他人补丁，也会在官方升级替换 zcode.cjs 后把旧版本
引擎字节写回去（与 patch_install.py 退役 app.asar 整文件备份的理由相同）。删除式单元把被移除
字节编码在自身注释标记里，逆变换只还原这段字节，不影响文件其余部分；外部工具打的无负载
同名标记归外部工具管理，本模块识别为已应用、不重复打也不代为剥离。

接入点：install() 非收尾外层出口与 finalize_tmp() 成功换包出口统一调 apply_runtime_units；
enhance-apply CLI（⚙ 开关变更即时同步）调 apply_runtime_units；卸载由 remove() 入口、
remove() 收尾（finalize_tmp remove 成功出口）与 overlay_install 卸载段调 restore_runtime_units 全撤。
安全原则：锚点与跨度结构不符即跳过并告警，写盘前语法检查不过则不替换原文件，单次原子替换。

Python 3.8+ 标准库，无第三方依赖。
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

# 目标文件相对 app.asar 所在 resources 目录的路径（第二候选与 engine-patch.cjs 布局一致）。
RUNTIME_REL = Path("glm") / "zcode.cjs"
BACKUP_SUFFIX = ".zusage.bak"   # 旧版整文件备份后缀：仅用于清理历史残留，不再新建或依赖

# 单元的配置键前缀：渲染端 / 主进程域 / 安装器三方共用同一命名空间。
CONFIG_PREFIX = "enhance_patch_"




# ---------- 立即引导运行时半 [imm-guide-rt]：三处改动，全有或全无 ----------
# 锚点常量与正变换逐行取自 zcode-local-patches/reapply-patch.py（4.2.3 适配版）。
# 与界面半（patch_units_asar 的 imm-guide-ui）共用 config 键 enhance_patch_imm_guide，开关联动。
IG_PREFIX = b"zlpig-"
MARKERS_IG = (b"/*patch:imm-guide-admission (auto)*/", b"/*patch:imm-guide-stream (auto)*/",
              b"/*patch:imm-guide-deferred (auto)*/")
MARKER_IG_ADMIT, MARKER_IG_STREAM, MARKER_IG_DEFERRED = MARKERS_IG
MARKERS_IG_LEGACY = (b"/*patch:steer-break-admission (auto)*/", b"/*patch:steer-break-stream (auto)*/",
                     b"/*patch:steer-break-deferred (auto)*/", b"SBRKDBG")
TAG_IG = b"\\u3010zlp:imm-guide\\u3011"      # 日志消息里的标记，按包内习惯写成 \u 转义，整段保持 ASCII
# 准入点：turnSteer 里全 bundle 唯一的 pendingInputs.push（逗号表达式序列里的一项）
ADMIT_PUSH_RE = re.compile(rb'\.pendingInputs\.push\(([$\w]+)\)')
# 模型流事件循环头（for await(let ev of stream)switch(ev.type){case"start":，唯一）
STREAM_LOOP_RE = re.compile(
    rb'for await\(let ([$\w]+) of ([$\w]+)\)switch\(\1\.type\)\{case"start":'
)
# 其 finish case（符号名发现源）。组：1=收尾前先做的「收掉未结束文本」调用（可缺） 2=finishReason 变量
# 3=把攒着的工具输入增量全部落盘 4=事件入队 5=本步的选项对象（取 assistantMessageId）
FINISH_CASE_RE = re.compile(
    rb'case"finish":\{(?:await ([$\w]+)\(\),)?([$\w]+)=[$\w]+\.finishReason,[$\w]+=[$\w]+\.usage,'
    rb'[$\w]+=[$\w]+\.providerMetadata,[$\w]+=[$\w]+\.signedReasoningReset===!0,'
    rb'await ([$\w]+)\(\),await ([$\w]+)\(\{assistantMessageId:([$\w]+)\.assistantMessageId,'
    rb'delta:"",done:!0,kind:"finish"\}\)'
)
# 流循环之后紧接的 catch 里那行日志：取「跟踪上下文 → 日志字段」的函数名，补丁的日志行也用它
STREAM_TRACE_RE = re.compile(
    rb'\{\.\.\.([$\w]+)\(([$\w]+)\.traceContext\),event:"model\.runtime\.stream\.provider_tool_settle_failed"')
# deferred 准入函数头结构签名（"Deferred input queued" 唯一日志串自证）
DEFERRED_HEAD_RE = re.compile(
    rb'async function ([$\w]+)\(([$\w]+)\)\{let ([$\w]+)=typeof \2=="string"\?\{input:\2\}:\2,'
)
DEFERRED_LOG = b"Deferred input queued"
# 本模块写入的三处插入段在源标记后紧跟该归属标记，用于与外部工具的同名裸标记区分归属。
IG_OWN_TAG = b"/*zusage:imm-guide-rt*/"



def _balanced_span(src, start_brace):
    """从 start_brace（'{'位置）起做平衡大括号匹配，跳过字符串字面量。返回结尾 '}' 下标。"""
    depth = 0; k = start_brace; instr = False; q = b""
    while k < len(src):
        c = src[k:k+1]
        if instr:
            if c == b"\\":
                k += 2; continue
            if c == q: instr = False
        else:
            if c in (b'"', b"'", b"`"): instr = True; q = c
            elif c == b"{": depth += 1
            elif c == b"}":
                depth -= 1
                if depth == 0: return k
        k += 1
    return -1


def imm_guide_patch(src):
    """补丁 8 的运行时部分（三处改动，全有或全无）。

    链路：界面用 Ctrl+Shift+Enter 发消息时给命令号加 zlpig- 前缀并按 guide 投递 → 这里在消息被接纳进
    当前回合时（pendingInputs.push）记时间戳 → 模型流每来一个事件核对一次，时间戳晚于本步开始就把流截断。
    旧版补丁 8（steer-break：任何引导消息都截断）的内容还在、或本版的三个标记只来了一部分，都不动；
    三处锚点缺任何一处也整体不应用（不留半截状态）。"""
    tag = "imm-guide"
    if any(m in src for m in MARKERS_IG_LEGACY):
        print(f"[{tag}] 文件里还有旧版补丁 8（steer-break）的内容，两版不能混用，跳过，需人工确认")
        return src, None
    present = [m for m in MARKERS_IG if m in src]
    if len(present) == len(MARKERS_IG):
        return src, None
    if present:
        print(f"[{tag}] 本版的三个标记只来了一部分（{len(present)}/{len(MARKERS_IG)}），形态异常，跳过，需人工确认")
        return src, None
    if b"__zlpIG" in src:
        print(f"[{tag}] 标记不在但补丁的变量名已在，形态异常，跳过，需人工确认")
        return src, None
    notes, cur = [], src
    for fn in (imm_guide_admission_patch, imm_guide_stream_patch, imm_guide_deferred_patch):
        cur, msg = fn(cur)
        if msg is None:
            print(f"[{tag}] 上面这一处没能应用，补丁 8 的运行时部分整体不应用（不留半截状态）")
            return src, None
        notes.append(msg)
    return cur, "；".join(notes)


def imm_guide_admission_patch(src):
    """补丁 8 之一（运行时）：带「立即引导」前缀的消息被接纳进当前回合（pendingInputs.push）时，
    在 globalThis.__zlpIGMap[会话] 记下时间戳，供模型流的守卫读取。失败全吞。只由 imm_guide_patch 调用。"""
    if MARKER_IG_ADMIT in src:
        return src, None
    ms = list(ADMIT_PUSH_RE.finditer(src))
    if len(ms) != 1:
        print(f"[imm-guide-adm] pendingInputs.push 命中 {len(ms)} 处（应为 1），跳过，需人工确认")
        return src, None
    pi = ms[0].group(1)
    # push 是逗号表达式序列里的一项（push(k),下一句…）：插入的必须是一个表达式，前面带逗号。
    check = _ig_marked_expr(pi)
    insert = (b',((' + pi + b',R)=>{try{if(' + check + b'){var M=globalThis.__zlpIGMap=globalThis.__zlpIGMap||{};'
              b'M[R.sessionId||""]=Date.now()}}catch(_){}})(' + pi + b',this)' + MARKER_IG_ADMIT)
    end = ms[0].end()  # push 右括号之后
    print(f"[imm-guide-adm] 命中准入点（pendingInput={pi.decode()}）：命令号带 zlpig- 前缀的输入记时间戳")
    return src[:end] + insert + src[end:], f"[imm-guide-adm] 立即引导准入标记（+{len(insert)}B）"


def _ig_marked_expr(pi):
    """JS 表达式：这个输入的 intent.sourceCommandId 是不是带「立即引导」前缀。任何异常都算不是。"""
    return (b'(function(C){try{return typeof C=="string"&&C.slice(0,' + str(len(IG_PREFIX)).encode() + b')==="' + IG_PREFIX
            + b'"}catch(_){return!1}})(' + pi + b'&&' + pi + b'.intent&&' + pi + b'.intent.sourceCommandId)')


def imm_guide_stream_patch(src):
    """补丁 8 之二（运行时）：模型流每来一个事件先核对——本步开始之后有过「立即引导」被接纳，就照官方
    finish 的收尾把流截断（finishReason="stop"、把攒着的工具输入增量落盘、入队 finish 事件）并跳出循环。
    官方的引导消费逻辑随后在同一个回合里处理这条消息并重发请求。截断本身出任何错也照样跳出。"""
    if MARKER_IG_STREAM in src:
        return src, None
    loops = list(STREAM_LOOP_RE.finditer(src))
    if len(loops) != 1:
        print(f"[imm-guide-str] 流循环头命中 {len(loops)} 处（应为 1），跳过，需人工确认")
        return src, None
    fm = FINISH_CASE_RE.search(src)
    if not fm:
        print("[imm-guide-str] finish case 形态未找到（符号名发现源缺失），跳过，需人工确认")
        return src, None
    lm = loops[0]
    if not (lm.end() <= fm.start() < lm.start() + 20000):
        print("[imm-guide-str] finish case 不在流循环所在函数区域内，跳过，需人工确认")
        return src, None
    tm = STREAM_TRACE_RE.search(src, fm.end(), fm.end() + 3000)
    if not tm or tm.group(2) != fm.group(5):
        print("[imm-guide-str] 流循环之后的日志行形态不符（取不到跟踪上下文函数），跳过，需人工确认")
        return src, None
    fin, flush, enq, opts = (fm.group(i).decode() for i in (2, 3, 4, 5))
    ev, stream = lm.group(1).decode(), lm.group(2).decode()
    trace = tm.group(1).decode()
    old = lm.group(0)
    # 守卫：只看进程内的一张表（按会话分桶）。本步开始时刻记在 this.__zlpIGAt，
    # 只截断「本步开始之后」到达的立即引导；上一步留下的时间戳不会误伤下一步。
    helper = (b'function(R){try{var M=globalThis.__zlpIGMap;if(!M)return 0;var t=M[R.sessionId||""];'
              b'return t>R.__zlpIGAt?1:0}catch(_){return 0}}')
    new = b'this.__zlpIGAt=Date.now();'
    new += b'for await(let ' + ev.encode() + b' of ' + stream.encode() + b')'
    new += b'if((globalThis.__zlpIGCheck||(globalThis.__zlpIGCheck=' + helper + b'))(this)){' + MARKER_IG_STREAM
    new += b'try{(globalThis.__zlpIGMap||{})[this.sessionId||""]=0'
    if fm.group(1):
        new += b',await ' + fm.group(1) + b'()'
    new += b'}catch(_){}'
    new += (b'try{' + fin.encode() + b'="stop",await ' + flush.encode() + b'(),await ' + enq.encode()
            + b'({assistantMessageId:' + opts.encode() + b'.assistantMessageId,delta:"",done:!0,kind:"finish"})}catch(_){}')
    new += (b'try{this.logger&&this.logger.info("Immediate guide: current model output cut ' + TAG_IG
            + b'",{...' + trace.encode() + b'(' + opts.encode() + b'.traceContext),event:"zlp.imm_guide.cut"})}catch(_){}')
    new += b'break}else switch(' + ev.encode() + b'.type){case"start":'
    print(f"[imm-guide-str] 命中流循环（事件={ev}, 流={stream}; finish 符号 fin={fin} flush={flush} enq={enq} "
          f"opts={opts} trace={trace}），插守卫截断")
    return src[:lm.start()] + new + src[lm.end():], f"[imm-guide-str] 立即引导截断守卫（+{len(new) - len(old)}B）"


def imm_guide_deferred_patch(src):
    """补丁 8 之三（运行时）：deferred 准入路径（回合不可插话、或带附件时走这里）同样记时间戳。"""
    if MARKER_IG_DEFERRED in src:
        return src, None
    heads = list(DEFERRED_HEAD_RE.finditer(src))
    target = None
    for h in heads:
        brace = src.find(b"{", h.start())
        end = _balanced_span(src, brace)
        if end == -1:
            continue
        if DEFERRED_LOG in src[h.start():end + 1]:
            if target is not None:
                print("[imm-guide-dfr] 多处命中 deferred 准入函数，跳过，需人工确认")
                return src, None
            target = h
    if target is None:
        print("[imm-guide-dfr] deferred 准入函数（Deferred input queued 结构）未找到，跳过，需人工确认")
        return src, None
    h = target
    p = h.group(2)
    # 插入点：函数体开括号之后（语句级；正则锚尾是逗号，不能用 h.end()）
    open_brace = src.find(b"{", h.start())
    check = _ig_marked_expr(p)
    insert = (b'try{' + MARKER_IG_DEFERRED + b'if(' + check + b'){'
              b'var M=globalThis.__zlpIGMap=globalThis.__zlpIGMap||{};M[this.sessionId||""]=Date.now()}}catch(_){}')
    print(f"[imm-guide-dfr] 命中 deferred 准入函数 {h.group(1).decode()}（参数 {p.decode()}），补准入标记")
    return src[:open_brace + 1] + insert + src[open_brace + 1:], f"[imm-guide-dfr] 立即引导 deferred 准入标记（+{len(insert)}B）"



def _ig_has_own(data):
    """是否含本模块写入的归属标记（只读、不抛错）。"""
    return any((m + IG_OWN_TAG) in data for m in MARKERS_IG)


def _ig_strip(src):
    """三处插入段的精确逆变换（只剥带本模块归属标记的插入段；段边界逐段钉死，不符即抛错）。"""
    n_adm = src.count(MARKER_IG_ADMIT)
    n_str = src.count(MARKER_IG_STREAM)
    n_dfr = src.count(MARKER_IG_DEFERRED)
    if (n_adm, n_str, n_dfr) != (1, 1, 1):
        raise RuntimeError("imm-guide 标记数不完整（adm=%d str=%d dfr=%d）" % (n_adm, n_str, n_dfr))
    for marker in MARKERS_IG:
        if src.find(marker + IG_OWN_TAG) != src.find(marker):
            raise RuntimeError("imm-guide 归属标记位置异常")
    tag_len = len(IG_OWN_TAG)

    # admission：,((<pi>,R)=>{...})(<pi>,this)/*marker*//*own*/，右括号紧邻标记前
    at = src.find(MARKER_IG_ADMIT)
    start = src.rfind(b",((", 0, at)
    if start == -1 or not (0 < at - start <= 400) or src[at - 1:at] != b")":
        raise RuntimeError("imm-guide admission 插入段边界形态异常")
    src = src[:start] + src[at + len(MARKER_IG_ADMIT) + tag_len:]

    # stream：this.__zlpIGAt=Date.now();for await(...)if(...){/*marker*//*own*/...break}else switch(ev.type){case"start":
    at = src.find(MARKER_IG_STREAM)
    start = src.rfind(b"this.__zlpIGAt=Date.now();", 0, at)
    close = src.find(b'case"start":', at)
    if start == -1 or close == -1 or not (0 < close - start <= 2000):
        raise RuntimeError("imm-guide stream 守卫段边界形态异常")
    m = re.search(rb'for await\(let ([$\w]+) of ([$\w]+)\)', src[start:close])
    if not m:
        raise RuntimeError("imm-guide stream 守卫段取不到官方循环头")
    tail = b"}else switch(" + m.group(1) + b'.type){case"start":'
    end_case = close + len(b'case"start":')
    if src[end_case - len(tail):end_case] != tail:
        raise RuntimeError("imm-guide stream 守卫段结尾 switch 形态异常")
    original = b'for await(let ' + m.group(1) + b' of ' + m.group(2) + b')switch(' + m.group(1) + b'.type){case"start":'
    src = src[:start] + original + src[end_case:]

    # deferred：try{/*marker*//*own*/...Date.now()}}catch(_){}，标记前紧邻 try{、收尾前紧邻 Date.now()
    at = src.find(MARKER_IG_DEFERRED)
    close = src.find(b"}catch(_){}", at)
    start = at - len(b"try{")
    if (start < 0 or src[start:at] != b"try{" or close == -1 or not (0 < close - start <= 400)
            or src[close - len(b"Date.now()}"):close] != b"Date.now()}"):
        raise RuntimeError("imm-guide deferred 插入段边界形态异常")
    src = src[:start] + src[close + len(b"}catch(_){}"):]
    if IG_OWN_TAG in src:
        raise RuntimeError("imm-guide 逆变换后仍残留归属标记")
    return src


def _imm_guide_rt_apply(data):
    """三处全有或全无应用并附加归属标记；已有外部同名裸标记时原样保留不重复打。"""
    new_data, note = imm_guide_patch(data)
    if new_data == data:
        return data, ("skip: %s" % note if note else None)
    for marker in MARKERS_IG:
        if new_data.count(marker) != 1:
            return data, "skip-unknown: 应用后标记数异常"
    for marker in MARKERS_IG:
        new_data = new_data.replace(marker, marker + IG_OWN_TAG, 1)
    return new_data, ("applied: %s" % (note or ""))


def _imm_guide_rt_status(data):
    n_adm = MARKER_IG_ADMIT in data
    n_str = MARKER_IG_STREAM in data
    n_dfr = MARKER_IG_DEFERRED in data
    if n_adm and n_str and n_dfr:
        return "applied"
    if n_adm or n_str or n_dfr or b"__zlpIG" in data:
        return "unknown"   # 半截状态或残留变量：人工确认，绝不重打也绝不剥离
    has_anchor = ADMIT_PUSH_RE.search(data) is not None and STREAM_LOOP_RE.search(data) is not None
    return "absent" if has_anchor else "unavailable"


def _imm_guide_rt_strip(data):
    """只剥离本模块带归属标记的三段；外部工具的同名裸标记（含其半截标记）一律原样保留。"""
    if not _ig_has_own(data):
        return data
    return _ig_strip(data)


def _imm_guide_ui_half_ready(asar_path):
    """立即引导界面半是否已就位或可在当前 app.asar 上无歧义应用（供运行时半联动门）。"""
    try:
        import patch_units_asar as pua
        unit_ui = pua.ImmGuideUI()
        item = next((it for it in pua.ASAR_UNIT_REGISTRY if it.key == "imm-guide-ui"), None)
        if item is None or not Path(asar_path).is_file():
            return False
        entry = item.locate(asar_path)
        data = pua.asar_entry_bytes(asar_path, entry)
        if unit_ui.applied(data):
            return True
        return unit_ui.pending(data)
    except Exception:
        return False


# ---------- [cron-title]：CronCreate 后不再改写会话标题 ----------

# 锚点匹配与结构约束逐字节对齐 zcode-local-patches 补丁 1（reapply-patch.py cron_patch）。
# 标记前缀与外部工具一致（其幂等判断只看该前缀），后缀负载携带原文 base64 供精确剥离。
CRON_MARKER = b"/*patch:croncreate-title-freeze-removed"
CRON_LOG_ANCHOR = b"Failed to freeze session title after CronCreate"
CRON_CALL_ANCHOR = b"setCustomSessionTitle"
_CRON_SELF_RE = re.compile(
    re.escape(CRON_MARKER) + rb" \d{4}-\d{2}-\d{2} b64:([A-Za-z0-9+/=]+)\*/"
)


def _valid_cron_span(span):
    return (180 <= len(span) <= 420 and span.startswith(b"if(")
            and b"catch" in span and CRON_LOG_ANCHOR in span
            and span.count(CRON_CALL_ANCHOR) == 1)


def _cron_apply(data):
    """移除标题冻结调用并写入带原文负载的标记。返回 (新字节, 说明)；锚点不符返回原字节。"""
    if CRON_MARKER in data:
        return data, None   # 幂等：本模块或 zcode-local-patches 的标记已在位
    idx_log = data.find(CRON_LOG_ANCHOR)
    if idx_log == -1:
        return data, "skip: 官方已无标题冻结逻辑（日志锚点不存在）"
    idx_call = data.rfind(CRON_CALL_ANCHOR, 0, idx_log)
    idx_await = data.rfind(b"await ", 0, idx_call)
    idx_try = data.rfind(b"try{", 0, idx_await)
    idx_if = data.rfind(b"if(", 0, idx_try)
    if -1 in (idx_call, idx_await, idx_try, idx_if) or not (idx_if < idx_try < idx_await < idx_call):
        return data, "skip-unknown: 冻结调用结构异常，需人工确认"
    if idx_try - idx_if > 40 or idx_call - idx_await > 60:
        return data, "skip-unknown: 冻结调用结构漂移过大，需人工确认"
    idx_end = data.find(b"})}", idx_log)
    if idx_end == -1:
        return data, "skip-unknown: 找不到 catch 块结尾"
    idx_end += 3
    span = data[idx_if:idx_end]
    if not _valid_cron_span(span):
        return data, "skip-unknown: span 校验失败（len=%d），需人工确认" % len(span)
    repl = (CRON_MARKER + b" " + time.strftime("%Y-%m-%d").encode()
            + b" b64:" + base64.b64encode(span) + b"*/")
    note = "applied: 移除标题冻结调用 %dB" % len(span)
    return data[:idx_if] + repl + data[idx_end:], note


def _cron_strip(data):
    """精确剥离本模块写入的标记并回填原 span；外部工具的纯日期标记不动。"""
    def _repl(match):
        try:
            span = base64.b64decode(match.group(1), validate=True)
        except (ValueError, TypeError):
            return match.group(0)
        return span if _valid_cron_span(span) else match.group(0)
    return _CRON_SELF_RE.sub(_repl, data)


def _cron_status(data):
    """文件三态：applied（冻结改写已不在标记位置）/ absent（日志锚点在）/ unavailable（无该逻辑）。"""
    if CRON_MARKER in data and CRON_LOG_ANCHOR not in data:
        return "applied"
    return "absent" if CRON_LOG_ANCHOR in data else "unavailable"


# ---------- 注册表 ----------
# 全部单元遵守 clean 分叉原则 5：引擎补丁缺省关、显式布尔 true 才启用（default 固定 False）。
UNIT_REGISTRY = (
    {
        "id": "imm-guide-rt",
        "target": "zcode.cjs",
        "config_key": CONFIG_PREFIX + "imm_guide",
        "default": False,
        "apply": _imm_guide_rt_apply,
        "strip": _imm_guide_rt_strip,
        "owned": _ig_has_own,
        "status": _imm_guide_rt_status,
        "desc_zh": "立即引导运行时半（与界面半 patch_units_asar.imm-guide-ui 共用开关键）",
    },
    {
        "id": "cron-title",
        "target": "zcode.cjs",
        "config_key": CONFIG_PREFIX + "cron_title",
        "default": False,
        "desc_zh": "CronCreate 成功后不再把会话标题改写成任务名",
        "apply": _cron_apply,
        "strip": _cron_strip,
        "status": _cron_status,
    },
)


def _enabled(unit, flags):
    """显式布尔 True 才开启：缺省、False 与非布尔异常值一律关闭（原则 5 fail-closed）。"""
    return flags.get(unit["config_key"]) is True


def _arch_suffix():
    import platform
    arch = {"amd64": "x64", "x86_64": "x64"}.get(platform.machine().lower(), platform.machine().lower())
    return "%s-%s" % (sys.platform, arch)


def runtime_path(asar_path):
    """zcode.cjs 路径（与 engine-patch.cjs resolveEnginePath 的候选顺序一致）。"""
    resources = Path(asar_path).parent
    candidates = [resources / RUNTIME_REL, resources / "glm" / _arch_suffix() / "zcode.cjs"]
    for path in candidates:
        if path.is_file():
            return path
    return candidates[0]


def _read_flags(asar_path, runtime_dir=None):
    """读 config.json 的全部键（指定/运行时目录优先，其次数据目录与 sudo 真实用户家目录）。"""
    if runtime_dir is None:
        import patch_install
        runtime_dir = patch_install.RUNTIME
    bases = [Path(runtime_dir), Path.home() / ".zcode" / "zcode-token-usage-statusbar"]
    try:
        from runtime_lock import real_home, sudo_user
        user_home = real_home(lambda: sudo_user(sys.platform), Path.home)
        if user_home != Path.home():
            bases.append(user_home / ".zcode" / "zcode-token-usage-statusbar")
    except Exception:
        pass
    for base in bases:
        try:
            data = json.loads((base / "config.json").read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, ValueError):
            continue
    return {}


def _units_lock_path(target, runtime_dir=None):
    if runtime_dir is None:
        import patch_install
        runtime_dir = patch_install.RUNTIME
    base = Path(runtime_dir)
    digest = hashlib.sha256(str(target.resolve()).encode("utf-8")).hexdigest()[:16]
    return base / (".zusage-enhance-units-%s.lock" % digest)


def _syntax_check_runtime(tmp_path, asar_path):
    """用 ZCode 自带运行时（ELECTRON_RUN_AS_NODE）或 PATH 上的 node 做 --check。

    语法错误 fail-closed 返回 False；找不到可用检查器只告警跳过，不挡无检查器环境安装。
    临时文件须为 .cjs 后缀，保证按 CommonJS 目标解析。
    """
    import patch_install
    exe = patch_install.ui_element_exe_for(patch_install.zcode_exe_for(Path(asar_path)))
    cmd = None
    if exe and patch_install._safe_is_file(exe):
        cmd = [str(exe), "--check", str(tmp_path)]
        env = dict(os.environ, ELECTRON_RUN_AS_NODE="1")
    else:
        import shutil
        node = shutil.which("node")
        if not node:
            return True
        cmd = [node, "--check", str(tmp_path)]
        env = dict(os.environ)
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", env=env, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return True   # 检查器无法运行：与 patch_install.syntax_check 一致跳过
    if r.returncode != 0:
        raise RuntimeError("zcode.cjs 语法检查未通过（exit=%d）：%s" % (r.returncode, (r.stderr or "").strip()[:160]))
    return True


def _sync_target(asar_path, log=None, flags=None, remove_only=False, runtime_dir=None, only_ids=None):
    """在目标锁内对当前字节先剥自身标记再按开关（或全撤）重建并原子替换，返回报告。

    flags 为 None 时在锁内现读 config：每次开关写都先于对应子进程启动，最后持锁者读到的
    必然不早于最后一次开关写入，避免锁外旧快照在后拿锁时覆盖新开关结果。
    """
    import runtime_lock
    say = log or (lambda msg: None)
    target = runtime_path(asar_path)
    if not target.is_file():
        say("[units] %s 不存在（非标准布局？），增强单元整体跳过" % target.name)
        return {"target": str(target), "present": False, "ok": remove_only, "units": {}}
    lock_path = _units_lock_path(target, runtime_dir=runtime_dir)
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with runtime_lock.file_lock(lock_path, timeout=8.0):
        flags = flags if flags is not None else _read_flags(asar_path, runtime_dir=runtime_dir)
        original = target.read_bytes()
        data = original
        units_report = {}
        strip_errors = {}
        sync_units = [u for u in UNIT_REGISTRY if only_ids is None or u["id"] in only_ids]
        for unit in sync_units:
            try:
                data = unit["strip"](data)   # 先剥自身旧标记：禁用即撤、启用重打也不叠加
            except Exception as error:
                strip_errors[unit["id"]] = str(error)
        ig_ui_ready = None
        for unit in sync_units:
            enabled = False if remove_only else _enabled(unit, flags)
            note = None
            error_detail = strip_errors.get(unit["id"])
            if error_detail is not None:
                note = "error: 剥离本模块旧标记失败：%s" % error_detail
            if enabled and error_detail is None:
                if unit["id"] == "imm-guide-rt" and unit["status"](data) != "applied":
                    if ig_ui_ready is None:
                        ig_ui_ready = _imm_guide_ui_half_ready(asar_path)
                    if not ig_ui_ready:
                        error_detail = "界面半锚点不可用或处于半截状态，按联动约定运行时不启用"
                        note = "skip-unknown: %s" % error_detail
                if error_detail is None:
                    try:
                        data, note = unit["apply"](data)
                    except Exception as error:
                        error_detail = str(error)
                        note = "error: %s" % error
            status = unit["status"](data)
            own_applied = unit["owned"](data) if "owned" in unit else (unit["strip"](data) != data)
            if enabled:
                # 开启态：目标行为已不在文件里（本模块标记在位 applied，或外部工具已移除 applied，
                # 或官方已无该逻辑 unavailable）算达成；结构漂移跳过（absent）或异常算未达成。
                unit_ok = (status == "applied") if unit["id"] == "imm-guide-rt" else (
                    status in ("applied", "unavailable"))
            else:
                unit_ok = not own_applied
            if error_detail is not None:
                unit_ok = False
            info = {"status": status, "enabled": enabled, "applied_by_us": own_applied,
                    "ok": unit_ok, "detail": note}
            units_report[unit["id"]] = info
            say("[units] %s: %s" % (unit["id"], note or ("已撤除/未启用" if not own_applied else status)))

        write_error = None
        if data != original:
            from runtime_lock import bounded_mkstemp
            tmp = None
            fd = None
            try:
                fd, tmp_name = bounded_mkstemp(prefix=".zusage-units-", suffix=".cjs", dir=target.parent)
                tmp = Path(tmp_name)
                with os.fdopen(fd, "wb") as stream:
                    fd = None
                    stream.write(data)
                _syntax_check_runtime(tmp, asar_path)
                try:
                    os.chmod(str(tmp), target.stat().st_mode)
                except OSError:
                    pass
                os.replace(tmp, target)
            except Exception as error:
                write_error = str(error)
                say("[units] 写入失败（原文件保持不变）：%s" % error)
            finally:
                if fd is not None:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                if tmp is not None and tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
            if write_error is not None:
                for uid in units_report:
                    units_report[uid]["ok"] = False

        # 旧版若留过整文件备份，同步成功后顺手清掉，避免残留或被误当回滚源
        legacy_bak = target.with_name(target.name + BACKUP_SUFFIX)
        if legacy_bak.exists():
            try:
                legacy_bak.unlink()
            except OSError as error:
                say("[units] 清理旧整文件备份失败：%s" % error)

    ok = all(info["ok"] for info in units_report.values()) and write_error is None
    return {"target": str(target), "present": True, "ok": ok, "units": units_report}


def apply_runtime_units(asar_path, log=None, flags=None, runtime_dir=None, only_ids=None):
    """按 config 开关同步增强单元到 zcode.cjs（启用应用、禁用精确撤除，幂等）。

    only_ids 非 None 时只同步指定 id 的运行时单元，其余单元的现有字节原样不动。"""
    return _sync_target(asar_path, log=log, flags=flags, remove_only=False,
                        runtime_dir=runtime_dir, only_ids=only_ids)


def restore_runtime_units(asar_path, log=None, flags=None, runtime_dir=None):
    """卸载/修复回滚：从当前字节剥离全部已注册单元，不按开关重应用，不依赖整文件备份。"""
    return _sync_target(asar_path, log=log, flags=flags, remove_only=True, runtime_dir=runtime_dir)


def units_status(asar_path, flags=None, runtime_dir=None):
    """check 用只读状态：逐单元文件三态、开关态、本模块标记在否与 in_sync。"""
    target = runtime_path(asar_path)
    if not target.is_file():
        return {"target": str(target), "present": False, "in_sync": False, "units": {}}
    flags = flags if flags is not None else _read_flags(asar_path, runtime_dir=runtime_dir)
    data = target.read_bytes()
    report = {"target": str(target), "present": True, "in_sync": True, "units": {}}
    for unit in UNIT_REGISTRY:
        enabled = _enabled(unit, flags)
        status = unit["status"](data)
        own = unit["owned"](data) if "owned" in unit else (unit["strip"](data) != data)
        in_sync = (status in ("applied", "unavailable")) if enabled else not own
        if enabled and unit["id"] == "imm-guide-rt" and status != "applied":
            in_sync = False
        if not in_sync:
            report["in_sync"] = False
        report["units"][unit["id"]] = {"status": status, "enabled": enabled,
                                       "applied_by_us": own, "in_sync": in_sync}
    return report
