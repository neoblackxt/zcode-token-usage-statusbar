#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""分叉 rebase 驱动 + 冲突解决方案缓存（clean 分叉专用，零依赖，Python 3.8+）。

把「上游 tag 之上重放分叉提交」的冲突处理变成可重复的程序动作：同一冲突第二次出现时直接套用上次记录
的解法，只把没见过的冲突停下来交人工；人工解决后由脚本推断解法并记进缓存。缓存是仓库里的
scripts/fork_rebase_resolutions.json，随代码一起评审与提交。

术语（rebase 语义）：ours = HEAD（新上游基点 + 已重放的分叉提交），theirs = 正在重放的分叉提交，
base = 该分叉提交的原父提交。

一个停点的处理顺序（对每个未合并文件）：
  0. 先把工作区文件改写成带 ours/base/theirs 三段的标记形态（与 rebase 的冲突划分一致），之后的处理都基于它；
  1. 路径规则：.zcode/rules/ 一律删除态；分叉删除而上游改过的文件按分叉删除（报告里列出）；overlay.js 及其
     插件副本、docs/ui/ui-lab.html 是生成物，解完源码后重建；
  2. 结构处理器（按文件）：overlay_install.py 的冲突全落在 run_hook() 内 → 取分叉提交的 run_hook，并用 ast
     核对它用到的名字在上游新基点里都还在（上游改接口就停下）；AGENTS.md 且分叉提交带参考资料镜像 → 按二级
     章节做三方合并（旧上游 = 镜像 BASE 指向的提交 / ours / 分叉终态），镜像走的章节不再回到 AGENTS.md；
  3. 缓存：按（文件，分叉侧块内容）的键查解法并套用（同内容块按出现序号区分，分叉删行时用 base 行）；
     两份插件清单另有自动规则：只剩 version 行的块取分叉版本号（版本号是分叉自己的差异：已发布过的号不复用，
     跟进时取两边都没用过的下一个号，在跟进提交里改，重放时不跟着上游的号走），packageLayout 条目块以新基点为准；
  4. 其余块做字符级三方合并（上游重写了长行、分叉在同一行改了几个字 → 自动合成）；
  5. 还有残留才停下：文件保持标记形态，报告与块快照落 .git/fork_rebase/。
  全部文件解决后：改到共享源文件就重跑 sync_plugin.py / sync_workbuddy_plugin.py，改到浮层就重新生成
  docs/ui/ui-lab.html，再过「已暂存文件无冲突标记」硬闸，rebase --continue。
人工解决后 --continue：由快照与解决结果推断解法（theirs / ours / ours_redirect / both / both_reverse /
version_ours / delete / fine / literal）记入缓存，然后继续循环。
rebase 结束后 --check：新提交无冲突标记、差异集与逐文件意图比对（相对 rebase 前的分叉终态）、缺省关守卫
在位、生成物与副本一致。

rebase 期间缓存的新条目与命中计数落在 .git/fork_rebase/pending.json（重放途中不能改已跟踪文件，否则
git rebase --continue 拒绝继续），结束时并回仓库里的缓存文件、不自动提交；重放途中读的是 rebase 前分叉终点
（--start 记下的 pre_head）里的那份缓存——缓存文件要到引入它的那个提交被重放到才出现在工作区。

缓存键只认分叉侧（theirs / base）的内容，上游下次怎么改 ours 都能命中。会「冻结」上游内容的解法
（theirs / both_reverse / delete / literal）命中时若发现 ours 与记录时不同：文档类条目默认放行并在报告里
提示复核，代码类条目默认停下（想放行就把该条目的 trust_upstream_change 改成 true）。自适应解法
（ours / ours_redirect / both / version_ours / fine）直接套用。

用法（仓库根）：
  python -B scripts/fork_rebase.py --start <上游 tag>      记下 rebase 前的状态并开始 rebase，随后进入循环
  python -B scripts/fork_rebase.py                         处理当前停点：自动解决并继续，直到需人工或结束
  python -B scripts/fork_rebase.py --continue              人工解决完当前停点：记录解法、继续
  python -B scripts/fork_rebase.py --check                 rebase 结束后的体检
  python -B scripts/fork_rebase.py --rehearse --onto <旧上游提交> [--fallback theirs|ours] [--record-fallback]
      在临时克隆里把分叉提交重放到旧上游基点上演练（校验/预热缓存），不动当前检出；--fallback 对没见过的
      冲突先按这一侧走完以出全量清单，--record-fallback 把这些回退块也记进缓存（标注为回退记录：文档类命中后
      放行待复核，代码类命中后停下待人工）。演练到更旧的上游时，旧基点没有的文件（DU）按分叉侧整文件走、
      跑不起来的生成物脚本只记录跳过——这些只在演练里放行，真实 rebase 一律停下。
"""
import argparse
import ast
import builtins
import difflib
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time

FORK_REPO_URL = "https://github.com/neoblackxt/zcode-token-usage-statusbar"
# 上游仓库地址 → 分叉地址（ours_redirect 解法与文档重定向共用）
REDIRECTS = (
    ("https://github.com/ByteRax/zcode-token-usage-statusbar/blob/main/", FORK_REPO_URL + "/blob/clean/"),
    ("https://github.com/ByteRax/zcode-token-usage-statusbar/releases/", FORK_REPO_URL + "/releases/"),
    ("https://github.com/ByteRax/zcode-token-usage-statusbar#plugin", FORK_REPO_URL + "#plugin"),
)
PLUGIN = "plugins/zcode-token-usage-statusbar/"
GENERATED = ("overlay.js", PLUGIN + "overlay.js", "docs/ui/ui-lab.html")
MANIFESTS = (PLUGIN + ".zcode-plugin/plugin.json", PLUGIN + ".claude-plugin/plugin.json")
HOOK_FILE = PLUGIN + "overlay_install.py"
MIRROR_BASE = ".zcode/skills/zusage-maintainer-reference/BASE"
CACHE_FILE = "scripts/fork_rebase_resolutions.json"     # 仓库相对路径（报告里也用这个写法）
RECIPES = ("theirs", "ours", "ours_redirect", "both", "both_reverse", "version_ours", "delete", "fine", "literal")
FROZEN = ("theirs", "both_reverse", "delete", "literal")
MARKS = ("<<<<<<< ", ">>>>>>> ", "||||||| ")
VERSION_RE = re.compile(r"\b\d+\.\d+\.\d+\b")
DOC_LIKE = (".md", ".json", ".yml", ".yaml", ".txt")
# rebase 结束后必须仍然在位的「缺省关」守卫：(文件, 必须命中的正则, 说明)
GUARDS = (
    (PLUGIN + "plugin_auto_update.py", r'cfg\.get\("plugin_auto_update", False\) is not True', "后台自动更新缺省关"),
    ("inject-main.cjs", r"auto_compact_patch === true", "引擎补丁缺省关"),
    ("inject-main.cjs", r"cdpCfg\.cdp_debug_port === true", "CDP 调试口缺省关"),
    ("token_pricing.py", r'_CFG\["fetch"\] = p\.get\("fetch"\) is True', "价表/汇率同步缺省关"),
    ("mobile-relay.cjs", r"options\.strictOptIn === true", "手机中继严格 opt-in"),
    ("src/overlay/05-resmon-registry.js", r"schemaVersion: 2, enabled: false", "资源与性能中心缺省关"),
    ("inject-main.cjs", r"function suggestEnabled\(\) \{ return readCfgCached\(\)\.suggest_enabled === true; \}",
     "建议下一条提示词缺省关"),
    ("src/overlay/05-status-rotator-runtime.js", r"if \(!zuRotExtraFetchOptedIn\(\)\) return;", "轮播扩展词包远程下载缺省关"),
    ("src/overlay/00-boot-state-i18n.js", r"mascotEnabled: 0,", "像素伙伴默认全员休息"),
    ("src/overlay/05-pet-config-core.js", r"dayNight: false,", "昼夜像素摆件默认关（渲染端）"),
    ("src/pet/08-companion-config.cjs", r"dayNight: false,", "昼夜像素摆件默认关（引擎）"),
    ("install.py", r"should_watch = args\.watch and not args\.no_watch and not isolated_no_watch",
     "独立安装器只有显式 --watch 才登记自愈监听"),
    (HOOK_FILE, r'detail = "未注册（本分叉不登记自愈监听；ZCode 升级后请重新运行 /install-overlay）"',
     "体检「自愈监听」行按分叉事实陈述"),
    ("tests/helpers/pill-theme-fixture.cjs", r"const noInstalled = platform === 'win32' && !env\.CI;",
     "测试夹具在 Windows 上（非 CI）不自动用安装路径上的 Chrome"),
    ("scripts/ui_visual_accept.cjs", r"if \(env\.ZUSAGE_TEST_CHROME\) return env\.ZUSAGE_TEST_CHROME;",
     "视觉验收只认显式指定的测试浏览器"),
    ("src/overlay/05-theme-client.js", r'localStorage\.getItem\(ZU_THEME_AUTO_KEY\) === "1"', "主题自动更新缺省关（显式置 1 才同步）"),
    ("theme-trust.cjs", r'catalog: "https://github\.com/neoblackxt/zcode-token-usage-statusbar/releases/download/themes-catalog/<channel>\.json"',
     "主题下载源指向本分叉（清单）"),
    ("theme-trust.cjs", r'objects: "https://github\.com/neoblackxt/zcode-token-usage-statusbar/releases/download/themes-objects/<assetName>"',
     "主题下载源指向本分叉（对象）"),
)
# 改到这些源文件就要重跑对应的同步脚本（副本是生成物）
SYNC_STEPS = (
    (lambda f: f == "src/mobile/00-meta.js" or f.startswith("src/mobile/"), ["scripts/build_mobile_userscript.py"], False),
)
STATE, ROOT, TMP = {}, None, None
RECORD_FALLBACK = False      # --rehearse --record-fallback：演练回退解决的块也记进缓存（标注为回退记录）


class Stop(Exception):
    """需要人工：message 进报告，循环退出。"""


# ---------------------------------------------------------------- git / 文本基础

def git(*args, check=True, binary=False):
    r = subprocess.run(["git", "-C", ROOT] + list(args), capture_output=True)
    out = r.stdout if binary else r.stdout.decode("utf-8", "replace")
    if check and r.returncode:
        raise Stop("git %s 失败（%d）：%s" % (" ".join(args)[:120], r.returncode,
                                           r.stderr.decode("utf-8", "replace").strip()[-400:]))
    return r.returncode, out


def run_script(args, what):
    """跑仓库自己的构建/同步脚本（解释器用当前这个），失败抛 Stop。"""
    r = subprocess.run([sys.executable, "-B"] + args, cwd=ROOT, capture_output=True)
    out = (r.stdout + r.stderr).decode("utf-8", "replace").strip()
    if r.returncode:
        raise Stop("%s 失败：%s" % (what, out[-500:]))
    return out


def text(data):
    return None if data is None else data.decode("utf-8").replace("\r\n", "\n").split("\n")


def text_if_decodable(data):
    """二进制文件（截图等）解码不了 UTF-8 时返回 None：冲突标记扫描与按行比对都只对文本有意义。"""
    if data is None:
        return None
    try:
        return text(data)
    except UnicodeDecodeError:
        return None


def read(path):
    p = os.path.join(ROOT, path)
    if not os.path.isfile(p):
        return None
    with io.open(p, "rb") as fh:
        return text(fh.read())


def write(path, lines):
    with io.open(os.path.join(ROOT, path), "wb") as fh:
        fh.write("\n".join(lines).encode("utf-8"))


def has_marks(lines):
    return any(l.startswith(MARKS) for l in lines)


def sha(lines):
    norm = [VERSION_RE.sub("X.Y.Z", l.rstrip()) for l in lines]
    return hashlib.sha1("\n".join(norm).encode("utf-8")).hexdigest()


def redirect(line):
    for old, new in REDIRECTS:
        line = line.replace(old, new)
    return line


def doc_like(path):
    return path.endswith(DOC_LIKE) or os.path.basename(path).startswith("README")


def unmerged():
    rc, out = git("diff", "--name-only", "--diff-filter=U", check=False)
    return [f for f in out.splitlines() if f]


def status_code(path):
    rc, out = git("status", "--short", "--", path)
    return out[:2]


def stage(n, path):
    rc, data = git("show", ":%d:%s" % (n, path), check=False, binary=True)
    return text(data) if rc == 0 else None


def head_bytes(rev, path):
    return git("show", "%s:%s" % (rev, path), check=False, binary=True)


def head_file(rev, path):
    rc, data = head_bytes(rev, path)
    return text_if_decodable(data) if rc == 0 else None


def file_same(a, b, path):
    """同名文件在两个版本里是否相同：文本按行比；两边都解码不了的（截图等二进制）按原始字节比。"""
    fa, fb = head_file(a, path), head_file(b, path)
    if fa is not None or fb is not None:
        return fa == fb
    (rca, da), (rcb, db) = head_bytes(a, path), head_bytes(b, path)
    if rca != 0 or rcb != 0:
        return rca == rcb          # 两边都不存在才算相同，与原先「都读不到即相同」的口径一致
    return da == db


def in_rebase():
    rc, p = git("rev-parse", "--git-path", "rebase-merge")
    return rc == 0 and os.path.isdir(os.path.join(ROOT, p.strip()))


def remaining_commands():
    rc, p = git("rev-parse", "--git-path", "rebase-merge/git-rebase-todo")
    try:
        with io.open(os.path.join(ROOT, p.strip()), encoding="utf-8") as fh:
            return sum(1 for l in fh if l[:1] in "pe" and l.strip())
    except OSError:
        return 0


def rebase_head():
    rc, out = git("rev-parse", "--short", "REBASE_HEAD", check=False)
    return out.strip() if rc == 0 else "?"


def rebase_subject():
    rc, out = git("log", "-1", "--format=%s", "REBASE_HEAD", check=False)
    return out.strip()


def changed_in_commit():
    rc, out = git("diff", "--name-only", "REBASE_HEAD^", "REBASE_HEAD")
    return [f for f in out.splitlines() if f]


def state_dir():
    rc, p = git("rev-parse", "--git-path", "fork_rebase")
    d = os.path.join(ROOT, p.strip())
    if not os.path.isdir(d):
        os.makedirs(d)
    return d


def write_report(lines):
    with io.open(os.path.join(state_dir(), "report.txt"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")


def say(msg):
    sys.stdout.write(msg + "\n")
    sys.stdout.flush()


# ---------------------------------------------------------------- 三方合并（行级走 git，字符级自实现）

def diff3_marked(ours, base, theirs, tmp):
    """git merge-file --diff3：返回带 ours/base/theirs 标记的行列表（与 rebase 的冲突划分一致）。"""
    names = []
    for label, lines in (("ours", ours), ("base", base), ("theirs", theirs)):
        p = os.path.join(tmp, label)
        with io.open(p, "wb") as fh:
            fh.write("\n".join(lines).encode("utf-8"))
        names.append(p)
    r = subprocess.run(["git", "-C", ROOT, "merge-file", "-p", "--diff3", "-L", "ours", "-L", "base", "-L", "theirs"]
                       + names, capture_output=True)
    if r.returncode < 0 or r.returncode > 127:
        raise Stop("git merge-file 失败：%s" % r.stderr.decode("utf-8", "replace")[-300:])
    return text(r.stdout)


def parse_marked(lines):
    """→ [ {"text": [...]} | {"block": {"ours","base","theirs"}} ]"""
    items, buf, i = [], [], 0
    while i < len(lines):
        if lines[i].startswith("<<<<<<< "):
            b = next((k for k in range(i, len(lines)) if lines[k].startswith("||||||| ")), None)
            m = next((k for k in range(i, len(lines)) if lines[k] == "======="), None)
            e = next((k for k in range(m or i, len(lines)) if lines[k].startswith(">>>>>>> ")), None)
            if b is None or m is None or e is None or not i < b < m < e:
                raise Stop("冲突标记不成套（L%d 起）" % (i + 1))
            if buf:
                items.append({"text": buf})
                buf = []
            items.append({"block": {"ours": lines[i + 1:b], "base": lines[b + 1:m], "theirs": lines[m + 1:e]}})
            i = e + 1
            continue
        buf.append(lines[i])
        i += 1
    if buf:
        items.append({"text": buf})
    return items


def marked_text(items):
    """items → 带标记的行（停下来给人工看/改的形态）。"""
    out = []
    for it in items:
        if "text" in it:
            out.extend(it["text"])
            continue
        b = it["block"]
        out.append("<<<<<<< HEAD（新上游侧；解决后删掉全部标记行）")
        out.extend(b["ours"])
        out.append("||||||| base（分叉提交的原父提交）")
        out.extend(b["base"])
        out.append("=======")
        out.extend(b["theirs"])
        out.append(">>>>>>> %s（分叉提交侧）" % rebase_head())
    return out


def flat(items):
    return [l for it in items for l in it["text"]]


def _sync_regions(base, a, b):
    ma = difflib.SequenceMatcher(None, base, a, autojunk=False).get_matching_blocks()
    mb = difflib.SequenceMatcher(None, base, b, autojunk=False).get_matching_blocks()
    out, ia, ib = [], 0, 0
    while ia < len(ma) and ib < len(mb):
        abase, amatch, alen = ma[ia]
        bbase, bmatch, blen = mb[ib]
        i, j = max(abase, bbase), min(abase + alen, bbase + blen)
        if i < j:
            out.append((i, j, amatch + i - abase, amatch + j - abase, bmatch + i - bbase, bmatch + j - bbase))
        if abase + alen < bbase + blen:
            ia += 1
        else:
            ib += 1
    return out


def merge3(base, a, b):
    """序列级三方合并。返回 (片段, 冲突)：片段 = ("txt", seq) | ("conf", base_seq, a_seq, b_seq)；
    冲突 = [(base_seq, a_seq, b_seq)]（两侧都改了且结果不同）。"""
    pieces, conflicts = [], []
    iprev = aprev = bprev = 0
    regions = _sync_regions(base, a, b) + [(len(base), len(base), len(a), len(a), len(b), len(b))]
    for istart, iend, astart, aend, bstart, bend in regions:
        base_seg, a_seg, b_seg = base[iprev:istart], a[aprev:astart], b[bprev:bstart]
        if a_seg == b_seg:
            pieces.append(("txt", a_seg))
        elif a_seg == base_seg:
            pieces.append(("txt", b_seg))
        elif b_seg == base_seg:
            pieces.append(("txt", a_seg))
        else:
            pieces.append(("conf", base_seg, a_seg, b_seg))
            conflicts.append((base_seg, a_seg, b_seg))
        pieces.append(("txt", base[istart:iend]))
        iprev, aprev, bprev = iend, aend, bend
    return pieces, conflicts


def merge3_lines(base, a, b):
    """行级三方（处理器用）：返回 (合并行, 冲突段列表)，冲突处取 a。"""
    pieces, conflicts = merge3(base, a, b)
    out = []
    for p in pieces:
        out.extend(p[1] if p[0] == "txt" else p[2])      # 冲突段先取 a（调用方决定去留）
    return out, conflicts


def fine_block(ours, base, theirs):
    """冲突块内的字符级三方：整块无冲突 → 返回行列表；否则 None（交给人工，不输出半成品）。"""
    if not base or not ours or not theirs:
        return None
    pieces, conflicts = merge3(list("\n".join(base)), list("\n".join(ours)), list("\n".join(theirs)))
    if conflicts:
        return None
    out = []
    for p in pieces:
        out.extend(p[1])
    return "".join(out).split("\n")


# ---------------------------------------------------------------- 缓存

def pending_path():
    return os.path.join(state_dir(), "pending.json")


def _read_text(text):
    try:
        data = json.loads(text)
    except ValueError:
        raise Stop("缓存文件不是合法 JSON")
    if data.get("version") != 1 or not isinstance(data.get("entries"), list):
        raise Stop("缓存文件形状不对（version 应为 1，entries 应为列表）")
    return data


def _read_cache(path):
    if not os.path.isfile(path):
        return None
    with io.open(path, encoding="utf-8") as fh:
        return _read_text(fh.read())


def _dump(path, cache):
    cache["entries"].sort(key=lambda e: (e["file"], e["key"]))
    if not os.path.isdir(os.path.dirname(path)):
        os.makedirs(os.path.dirname(path))
    with io.open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(cache, fh, ensure_ascii=False, indent=1)
        fh.write("\n")


def load_cache():
    """仓库里的缓存 + 本次 rebase 期间新记录的条目（后者在 .git/fork_rebase/pending.json，rebase 结束才并回仓库文件：
    不能在重放途中改已跟踪文件——未暂存的改动会让 git rebase --continue 拒绝继续）。"""
    # 重放途中工作区是「新上游 + 已重放的几个提交」，缓存文件要到引入它的那个提交被重放到才出现；
    # 所以读 rebase 前分叉终点（pre_head）里的那份——那才是最新已提交的缓存。手工起的 rebase 没有 pre_head 时才读工作区。
    pre = STATE.get("pre_head")
    lines = head_file(pre, CACHE_FILE) if pre else None
    if lines is not None:
        data = _read_text(chr(10).join(lines))
    else:
        data = _read_cache(os.path.join(ROOT, *CACHE_FILE.split("/")))
    data = data or {"version": 1, "note": "", "entries": []}
    pend = _read_cache(pending_path())
    if pend:
        idx = {(e["file"], e["key"]): e for e in data["entries"]}
        for e in pend["entries"]:
            idx[(e["file"], e["key"])] = e
        data["entries"] = list(idx.values())
    return data


def save_cache(cache):
    _dump(pending_path(), cache)


def flush_pending(report):
    """rebase 结束：把本次记录/更新过的条目并回仓库里的缓存文件（留在工作区，随跟进提交一起提交）。"""
    path = pending_path()
    if not os.path.isfile(path):
        return
    cache = load_cache()
    _dump(os.path.join(ROOT, *CACHE_FILE.split("/")), cache)
    os.remove(path)
    report.append("  缓存：%d 条解法已写入 %s（未暂存），看过 diff 后随跟进提交一起提交" % (len(cache["entries"]), CACHE_FILE))


def file_keys(path, items):
    """一个文件里各冲突块的缓存键（按块出现顺序）。
    只认分叉侧内容：分叉提交的 theirs 行 + 同内容块在文件里的出现序号；分叉侧为空（分叉删行）时用 base 行。
    不用 ours，也不用「分叉提交的父提交」——对每个文件最先碰它的那个分叉提交来说，父提交就是上游的版本，每跟一次
    上游都会变；theirs 才是分叉自己写下的、跨 rebase 不变的内容。"""
    seen, keys = {}, []
    for it in items:
        if "text" in it:
            continue
        b = it["block"]
        if b["theirs"]:
            h = sha(b["theirs"])
            n = seen.get(h, 0)
            seen[h] = n + 1
            keys.append(hashlib.sha1(("%s\x00%s\x00%d" % (path, h, n)).encode("utf-8")).hexdigest())
        else:
            keys.append(hashlib.sha1(("%s\x00del\x00%s" % (path, sha(b["base"]))).encode("utf-8")).hexdigest())
    return keys


def cache_index(cache):
    return {(e["file"], e["key"]): e for e in cache["entries"]}


def sample(line):
    return (line or "").strip()[:100]


def block_sample(block):
    return sample((block["theirs"] or block["base"] or [""])[0])


def apply_recipe(recipe, entry, block):
    ours, theirs = block["ours"], block["theirs"]
    if recipe == "theirs":
        return list(theirs)
    if recipe == "ours":
        return list(ours)
    if recipe == "ours_redirect":
        return [redirect(l) for l in ours]
    if recipe == "both":
        return list(ours) + list(theirs)
    if recipe == "both_reverse":
        return list(theirs) + list(ours)
    if recipe == "version_ours":
        return [l for l in ours if '"version":' in l] + [l for l in theirs if '"version":' not in l]
    if recipe == "delete":
        return []
    if recipe == "fine":
        return fine_block(ours, block["base"], theirs)
    if recipe == "literal":
        return list(entry["lines"])
    raise Stop("未知解法 %r" % recipe)


def version_only(block):
    sides = block["ours"] + block["theirs"]
    return bool(sides) and all('"version":' in l for l in sides)


def package_layout_block(block):
    """清单 packageLayout.files 的条目块：两侧只有条目行、空行与括号 → 以新基点为准（AGENTS.md §0：
    取分叉侧会把上游已删文件的条目带回）。"""
    def ok(l):
        s = l.strip()
        return (not s) or s in ("]", "}", "[", "{", "],", "},") or ('"plugins/' in s and s.endswith((",", '"', "],")))
    sides = block["ours"] + block["theirs"]
    return bool(sides) and all(ok(l) for l in sides) and any('"plugins/' in l for l in sides)


def manifest_auto_rule(path, block):
    """两份插件清单里不必进缓存的自动规则；不适用返回 None。

    只剩 version 行的块取分叉版本号：版本号是分叉自己的差异（已发布过的号不复用，新号在跟进提交里改），
    取上游的号会让分叉悄悄用掉一个上游已经发过、内容却不同的版本。"""
    if path not in MANIFESTS:
        return None
    if version_only(block):
        return {"recipe": "theirs", "note": "（清单 version 行，自动规则：取分叉版本号）"}
    if package_layout_block(block):
        return {"recipe": "ours", "note": "（清单 packageLayout 条目，自动规则）"}
    return None


def infer_recipe(block, resolved):
    """人工解决结果 → (解法名, literal 行或 None)。"""
    for name in ("theirs", "ours", "ours_redirect", "both", "both_reverse", "version_ours", "delete"):
        if apply_recipe(name, {}, block) == resolved:
            return name, None
    if fine_block(block["ours"], block["base"], block["theirs"]) == resolved:
        return "fine", None
    return "literal", list(resolved)


def align_resolved(items, resolved):
    """把人工解决后的文件对回停点快照，返回 {块序号(在 items 里的下标): 解决后的行}。
    每个块用它前后的上下文行双侧定位：前文（紧邻的至多 4 行）在 resolved 里自当前位置起最早出现处的终点是块起点，
    后文（紧邻的至多 4 行）在起点之后最早出现处是块终点，两个定位点之间就是块的解决结果。上下文必须整段命中
    （不缩短探测）；块的结果首尾与上下文同字、或既无前文也无后文时判「对齐存疑」，整个文件不记录——
    宁可下次再停一次，不记一个错位的解法。上下文找不到就只返回已确定的块。"""
    flat = []
    for k, it in enumerate(items):
        if "text" in it:
            flat.extend((None, l) for l in it["text"])
        else:
            flat.append((k, None))
    blocks = [i for i, (k, _) in enumerate(flat) if k is not None]
    regions, pos = {}, 0
    for n, idx in enumerate(blocks):
        k = flat[idx][0]
        before = []
        j = idx - 1
        while j >= 0 and flat[j][0] is None and len(before) < 4:
            before.insert(0, flat[j][1])
            j -= 1
        after = []
        j = idx + 1
        while j < len(flat) and flat[j][0] is None and len(after) < 4:
            after.append(flat[j][1])
            j += 1
        if before:
            hit = _find(resolved, before, pos)
            if hit is None:
                return regions
            start = hit + len(before)
        else:
            start = 0 if idx == 0 else None
        if after:
            hit = _find(resolved, after, start if start is not None else pos)
            if hit is None:
                return regions
            end = hit
        else:
            end = len(resolved)
        if start is None or not before and not after:
            return {}
        region = resolved[start:end]
        # 结果里带着一份与紧邻上下文相同的行时定位会错一位：结果以整段后文开头（后文在结果里先命中）、
        # 或以整段前文结尾（前文在结果里后命中）。多行上下文才查「紧跟着又出现一次」，单行（如空行）查不准，放弃这类判断
        if len(after) >= 2 and _find(resolved, after, end + len(after)) is not None and                 _find(resolved, after, end + len(after)) <= end + len(after) + 8:
            return {}
        if len(before) >= 2 and start >= 2 * len(before) and                 resolved[start - 2 * len(before):start - len(before)] == before and resolved[start - len(before):start] == before:
            return {}
        regions[k] = region
        pos = end
    return regions


def _find(lines, probe, start):
    """probe（非空行序列）在 lines 里从 start 起首次连续出现的位置；找不到 None。"""
    n = len(probe)
    if not n:
        return start
    for i in range(start, len(lines) - n + 1):
        if lines[i:i + n] == probe:
            return i
    return None


# ---------------------------------------------------------------- 结构处理器

def func_span(lines, name):
    start = next((i for i, l in enumerate(lines) if l.startswith("def %s(" % name)), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith(("def ", "class ", "@"))), len(lines))
    while end > start and not lines[end - 1].strip():
        end -= 1
    return start, end


def defined_names(lines):
    """模块里「有定义」的名字（任何作用域的赋值、def/class、import）：宁可多算，只为抓上游删掉/改名。"""
    try:
        tree = ast.parse("\n".join(lines))
    except SyntaxError:
        return None
    names = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            names.add(node.id)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                names.add((alias.asname or alias.name).split(".")[0])
    return names


def handle_hook(items, theirs, report):
    """overlay_install.py：合并结果里的冲突块全部落在 run_hook() 函数体内 → 整个函数换成分叉提交的 run_hook，
    再核对它引用的名字在合并结果里都有定义，且不含分叉禁止的调用。块不全在函数内就不适用（返回 None）。"""
    fs = func_span(theirs, "run_hook")
    if fs is None:
        return None
    hook = theirs[fs[0]:fs[1]]
    merged = []                       # [("text", 行) | ("block", 块)]，保持合并结果顺序
    for it in items:
        if "text" in it:
            merged.extend(("text", l) for l in it["text"])
        else:
            merged.append(("block", it["block"]))
    start = next((i for i, (k, v) in enumerate(merged) if k == "text" and v.startswith("def run_hook(")), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(merged)) if merged[i][0] == "text" and merged[i][1].startswith(("def ", "class ", "@"))),
               len(merged))
    inside = [i for i in range(start + 1, end) if merged[i][0] == "block"]
    if not inside or any(i < start or i >= end for i, (k, _) in enumerate(merged) if k == "block"):
        return None
    tail = 0
    while end - tail - 1 > start and merged[end - tail - 1] == ("text", ""):
        tail += 1
    lines = [v for k, v in merged[:start]] + hook + [""] * tail + [v for k, v in merged[end:]]
    try:
        tree = ast.parse("\n".join(hook))
    except SyntaxError as e:
        raise Stop("分叉提交的 run_hook 解析失败：%s" % e)
    defined = defined_names(lines)
    if defined is None:
        raise Stop("合并后的 overlay_install.py 解析失败，需人工")
    loaded, local = set(), set(a.arg for a in ast.walk(tree) if isinstance(a, ast.arg))
    local.update(h.name for h in ast.walk(tree) if isinstance(h, ast.ExceptHandler) and h.name)
    for node in ast.walk(tree):
        if isinstance(node, ast.Name):
            (local if isinstance(node.ctx, ast.Store) else loaded).add(node.id)
    missing = sorted(n for n in loaded - local - defined - set(dir(builtins)) if not n.startswith("__"))
    if missing:
        raise Stop("分叉 run_hook 用到的名字在上游新基点里没有定义（上游接口漂移，需人工）：%s" % ", ".join(missing))
    for needle in ("_revive_orphan_pending(", "_install_overlay(", "ensure_archive_patches(", "ensure_renderer_bridge(", "cached_asar"):
        if needle in "\n".join(hook):
            raise Stop("分叉提交的 run_hook 里出现了 %s —— 与分叉原则（hook 不安装、不补桥、不接自愈）冲突，需人工确认" % needle)
    report.append("  处理器 run_hook：%d 个冲突块都在 run_hook() 内 → 整个函数换成分叉提交的版本（%d 行），引用核对通过" % (
        len(inside), len(hook)))
    return lines


def sections(lines):
    """按二级标题切分：→ [(标题行或 None, 行列表)]，第一段是前言（标题 None）。"""
    out, cur_title, cur = [], None, []
    for l in lines:
        if l.startswith("## "):
            out.append((cur_title, cur))
            cur_title, cur = l, []
        else:
            cur.append(l)
    out.append((cur_title, cur))
    return out


def handle_agents_md(ours, theirs, report):
    """AGENTS.md 且分叉提交带参考资料镜像：按二级章节三方合并（旧上游取镜像 BASE 指向的提交）。"""
    base_lines = head_file("REBASE_HEAD", MIRROR_BASE)
    base_sha = base_lines[0].strip() if base_lines else ""
    old = head_file(base_sha, "AGENTS.md") if re.fullmatch(r"[0-9a-f]{40}", base_sha) else None
    if old is None:
        raise Stop("参考资料镜像的 BASE 不可用（%s），AGENTS.md 无法按章节三方合并" % MIRROR_BASE)
    old_secs, our_secs = dict(sections(old)), dict(sections(ours))
    fork_titles = {t for t, _ in sections(theirs)}
    out, conflicts = [], []
    for title, body in sections(theirs):
        o, n = old_secs.get(title), our_secs.get(title)
        if title is None or (o is not None and n is not None):
            merged, conf = merge3_lines(o or [], n or [], body)
            if conf:
                conflicts.append(title or "（前言）")
            out.append((title, merged))
        else:
            out.append((title, body))      # 分叉独有章节原样保留
    lines = []
    for title, body in out:
        if title is not None:
            lines.append(title)
        lines.extend(body)
    while lines and not lines[-1].strip():
        lines.pop()
    lines.append("")
    report.append("  处理器 agents_md：按二级章节三方合并（旧上游 %s）%s" % (
        base_sha[:12], ("；冲突章节：" + "、".join(conflicts)) if conflicts else "，无冲突"))
    for t in our_secs:
        if t is not None and t not in old_secs and t not in fork_titles:
            report.append("  注意：上游新增二级章节「%s」未并入 AGENTS.md（参考资料型章节由 agents_reference_sync 镜像；"
                          "若是硬约束类请人工并入）" % t)
    if conflicts:
        write("AGENTS.md", lines)
        raise Stop("AGENTS.md 这些章节上游与分叉都改了，需人工：%s（工作区文件里这些章节暂取了新上游侧，请对照分叉终态改回）"
                   % "、".join(conflicts))
    return lines


# ---------------------------------------------------------------- 单文件解决

def resolve_file(path, cache, idx, report, stats, fallback):
    """解决一个未合并文件；解决不了就抛 Stop（工作区保持带标记形态）。"""
    st = status_code(path)
    if path.startswith(".zcode/rules/"):
        git("rm", "-q", "--", path)
        report.append("  %s（%s）→ 删除态（分叉已废弃该目录）" % (path, st))
        return
    if st == "UD":
        git("rm", "-q", "--", path)
        report.append("  %s：分叉删除、上游改过 → 按分叉删除" % path)
        stats["deleted"].append(path)
        return
    ours, base, theirs = stage(2, path), stage(1, path), stage(3, path)
    if ours is None or theirs is None:
        if fallback and theirs is not None and ours is None and STATE.get("rehearse"):
            report.append("  %s（%s）：演练回退 → 取分叉侧整文件（旧基点还没有这个文件）" % (path, st))
            write(path, theirs)
            stats["novel"].append("%s :: （整文件，回退）" % path)
            return
        raise Stop("%s（%s）：上游删了这个文件而分叉改过（DU），或一侧无内容，需人工" % (path, st))
    items = parse_marked(diff3_marked(ours, base or [], theirs, TMP))
    if not any("block" in it for it in items):
        write(path, flat(items))
        return
    write(path, marked_text(items))      # 先落成统一的三段标记形态
    # 结构处理器
    for handler in ((lambda: handle_hook(items, theirs, report), HOOK_FILE),
                   (lambda: handle_agents_md(ours, theirs, report), "AGENTS.md" if head_file("REBASE_HEAD", MIRROR_BASE) else None)):
        apply, when = handler
        if path != when:
            continue
        try:
            got = apply()
        except Stop as e:
            if not fallback:
                raise
            report.append("  （演练）处理器停：%s → 转块级回退" % str(e)[:160])
            break
        if got is not None:
            write(path, got)
            stats["handler"] += 1
            return
        break
    # 缓存 → 字符级 → （演练回退）
    keys = file_keys(path, items)
    left = 0
    for k, it in enumerate(items):
        if "text" in it:
            continue
        b = it["block"]
        key = keys.pop(0)
        entry = idx.get((path, key))
        if entry is None:
            entry = manifest_auto_rule(path, b)
        if entry is not None:
            recipe = entry["recipe"]
            if recipe in FROZEN and entry.get("ours_sha") and entry["ours_sha"] != sha(b["ours"]):
                trusted = entry.get("trust_upstream_change", doc_like(path))
                report.append("  缓存命中 %s（%s :: %s）但上游侧已变：%s" % (
                    recipe, path, block_sample(b), "文档类放行，请复核" if trusted else "代码类条目停下待人工"))
                if not trusted:
                    left += 1
                    stats["review"] += 1
                    continue
            got = apply_recipe(recipe, entry, b)
            if got is None:
                report.append("  缓存命中 fine 但字符级仍有冲突，转人工：%s :: %s" % (path, block_sample(b)))
                left += 1
                stats["review"] += 1
                continue
            entry["uses"] = entry.get("uses", 0) + 1
            entry["last_used"] = time.strftime("%Y-%m-%d")
            stats["cached"] += 1
            items[k] = {"text": got}
            continue
        got = fine_block(b["ours"], b["base"], b["theirs"])
        if got is not None:
            stats["fine"] += 1
            items[k] = {"text": got}
            continue
        stats["novel"].append("%s :: %s" % (path, block_sample(b)))
        report.append("  !! 没见过的冲突：%s :: %s" % (path, block_sample(b)))
        if fallback:
            if RECORD_FALLBACK:
                entry = {"file": path, "key": key, "recipe": fallback, "lines": None, "sample": block_sample(b),
                         "ours_sha": sha(b["ours"]), "recorded": time.strftime("%Y-%m-%d"),
                         "recorded_from": "演练回退记录 onto %s / %s" % (STATE.get("onto", "?")[:12], rebase_head()),
                         "uses": 0, "trust_upstream_change": doc_like(path),
                         "note": "演练时按 %s 走完的回退记录，不是人工解决：文档类命中后放行待复核，代码类命中后停下待人工" % fallback}
                old = idx.get((path, key))
                if old is not None:
                    cache["entries"].remove(old)
                cache["entries"].append(entry)
                idx[(path, key)] = entry
                stats["recorded"] += 1
            items[k] = {"text": apply_recipe(fallback, {}, b)}
            continue
        left += 1
    if left:
        write(path, marked_text(items))
        raise Stop("%s 还有 %d 个块解决不了（已按带标记形态写回工作区）" % (path, left))
    write(path, flat(items))


# ---------------------------------------------------------------- 循环

def post_sync(report):
    """改到共享源文件就重建生成物、同步副本；返回是否有东西要暂存。
    演练（重放到旧基点）时旧基点自带的脚本缺陷不该挡住冲突发现：同步步骤失败只记录、跳过。"""
    changed = set(changed_in_commit())
    try:
        _post_sync(report, changed)
    except Stop as e:
        if not STATE.get("rehearse"):
            raise
        report.append("  （演练）生成物/副本同步跳过：%s" % str(e)[:200])


def _post_sync(report, changed):
    if any(f.startswith("src/overlay/") or f in GENERATED for f in changed):
        run_script(["scripts/build_overlay.py"], "build_overlay.py")
        with io.open(os.path.join(ROOT, "overlay.js"), "rb") as fh:
            built = fh.read()
        with io.open(os.path.join(ROOT, PLUGIN, "overlay.js"), "wb") as fh:
            fh.write(built)
        try:
            run_script(["scripts/ui_lab_build.py"], "ui_lab_build.py")
        except Stop as e:
            if not STATE.get("rehearse"):
                raise
            # 演练到旧基点时旧版脚本可能跑不起来（v1.5.29 的 ui_lab_build 在 Windows 上缺 USERPROFILE）：占位取分叉侧
            lab = stage(3, "docs/ui/ui-lab.html") or stage(2, "docs/ui/ui-lab.html") or []
            write("docs/ui/ui-lab.html", lab)
            report.append("  （演练）ui_lab_build.py 跑不起来，docs/ui/ui-lab.html 取分叉侧占位：%s" % str(e)[:120])
        report.append("  生成物：overlay.js 重建、插件副本同步、docs/ui/ui-lab.html 重新生成")
    if any(f in changed for f in ("zusage.py", "usage_stats.py", "usage_mcp.py", "wb_usage.py", "token_pricing.py", "wb-overlay.cjs")):
        run_script(["scripts/sync_workbuddy_plugin.py"], "sync_workbuddy_plugin.py")
        report.append("  副本：WorkBuddy 插件副本已同步")


def staged_marks():
    rc, out = git("diff", "--cached", "--name-only", check=False)
    bad = []
    for f in out.splitlines():
        if f:
            rc, data = git("show", ":" + f, check=False, binary=True)
            if rc == 0 and has_marks(text_if_decodable(data) or []):   # 截图等二进制解不了码：没有文本可查，跳过
                bad.append(f)
    return bad


def snapshot(paths):
    snap = {"head": rebase_head(), "subject": rebase_subject(), "onto": STATE.get("onto", "?"), "files": []}
    for path in paths:
        cur = read(path)
        if cur is not None and has_marks(cur):
            snap["files"].append({"path": path, "items": parse_marked(cur)})
    with io.open(os.path.join(state_dir(), "stop.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(snap, fh, ensure_ascii=False)


def continue_rebase():
    """rebase --continue；退出后落在新冲突上是正常情况（返回 "continued"），真失败才抛 Stop。"""
    r = subprocess.run(["git", "-C", ROOT, "-c", "core.editor=true", "rebase", "--continue"], capture_output=True)
    if r.returncode and unmerged():
        return "continued"
    if r.returncode and in_rebase():
        raise Stop("rebase --continue 失败：%s" % (r.stdout + r.stderr).decode("utf-8", "replace")[-600:])
    return "continued"


def process(cache, fallback, dry, report, stats):
    """处理当前停点。返回 done / manual / continued / dry。"""
    um = unmerged()
    if not um:
        if not in_rebase():
            return "done"
        if not (git("status", "--porcelain")[1]).strip():
            raise Stop("停点既无未合并文件也无暂存改动（空提交？），请人工看 git status")
        bad = staged_marks()
        if bad:
            raise Stop("已暂存文件含冲突标记，拒绝 continue：%s" % ", ".join(bad))
        return continue_rebase()
    report.append("## 正在应用 %s %s（其后还剩 %d 条命令）" % (rebase_head(), rebase_subject(), remaining_commands()))
    stopped, resolved = [], []
    for path in um:
        if path in GENERATED:
            report.append("  %s 是生成物：解完源码后重建" % path)
            continue
        try:
            resolve_file(path, cache, cache_index(cache), report, stats, fallback)
            resolved.append(path)
        except Stop as e:
            stopped.append(path)
            report.append("  停：%s" % e)
    for path in resolved:
        if read(path) is not None:
            git("add", "--", path)       # 解决掉的文件标记为已解决（删除态的已由 git rm 暂存）
    if stopped and not fallback:
        snapshot([p for p in unmerged() if p not in GENERATED])
        return "manual"
    if dry:
        return "dry"
    post_sync(report)
    left = [p for p in unmerged() if p not in GENERATED]
    if left:
        report.append("  停：这些文件仍未合并：%s" % ", ".join(left))
        snapshot(left)
        return "manual"
    git("add", "-u")
    for f in GENERATED:
        if os.path.isfile(os.path.join(ROOT, f)):
            git("add", f)
    bad = staged_marks()
    if bad:
        raise Stop("已暂存文件含冲突标记，拒绝 continue：%s" % ", ".join(bad))
    return continue_rebase()


def run(cache, fallback, dry, report, stats):
    """循环处理停点直到需人工或结束。返回 done / manual / dry。"""
    while True:
        status = process(cache, fallback, dry, report, stats)
        if status != "continued":
            return status


def run_session(cache, fallback, dry, report, stats):
    """一轮完整驱动：循环 + 落盘缓存（命中计数与新条目进 pending）+ rebase 结束时把缓存并回仓库文件。"""
    code = run(cache, fallback, dry, report, stats)
    if not dry:
        save_cache(cache)
        if code == "done":
            flush_pending(report)
    return code


def record(cache, report):
    """人工解决后：由快照推断解法并写缓存。返回是否有快照被处理。"""
    p = os.path.join(state_dir(), "stop.json")
    if not os.path.isfile(p):
        return False
    with io.open(p, encoding="utf-8") as fh:
        snap = json.load(fh)
    idx = cache_index(cache)
    for f in snap["files"]:
        path = f["path"]
        cur = read(path)
        if cur is None or has_marks(cur):
            raise Stop("%s 仍有冲突标记（或文件不存在），先解决再 --continue" % path)
        regions = align_resolved(f["items"], cur)
        keys = file_keys(path, f["items"])
        n = 0
        for k, it in enumerate(f["items"]):
            if "block" not in it:
                continue
            key = keys.pop(0)
            if k not in regions:
                report.append("  %s 的第 %d 个块：解决结果与快照对不上（对齐存疑），未记录" % (path, sum(1 for j, x in enumerate(f["items"][:k]) if "block" in x) + 1))
                continue
            b, resolved = it["block"], regions[k]
            recipe, lines = infer_recipe(b, resolved)
            entry = {"file": path, "key": key, "recipe": recipe, "lines": lines, "sample": block_sample(b),
                     "ours_sha": sha(b["ours"]), "recorded": time.strftime("%Y-%m-%d"),
                     "recorded_from": "rebase onto %s / %s" % (STATE.get("onto", "?")[:12], snap.get("head", "?")),
                     "uses": 0, "trust_upstream_change": doc_like(path), "note": ""}
            old = idx.get((path, key))
            if old is not None:
                entry["uses"] = old.get("uses", 0)
                entry["note"] = old.get("note") or ""
                cache["entries"].remove(old)
            if recipe == "literal":
                entry["note"] = entry["note"] or "人工逐行结果；上游侧再变会停下复核（文档类放行）"
            cache["entries"].append(entry)
            idx[(path, key)] = entry
            n += 1
            report.append("  记录解法 %s :: %s → %s%s" % (path, entry["sample"], recipe, "（%d 行）" % len(lines) if lines else ""))
        if n == 0:
            report.append("  %s：没有可记录的块（处理器解决或对齐失败）" % path)
    os.remove(p)
    return True


# ---------------------------------------------------------------- 体检

def intent_report(old_base, pre, onto, head, report):
    """逐文件比较「有意差异」（旧基点→rebase 前的分叉终态）与「现状差异」（新基点→现在）。"""
    rc, out = git("diff", "--name-status", old_base, pre)

    def delta(a, b, path):
        rc, d = git("diff", "-U0", a, b, "--", path, check=False)
        plus, minus = {}, {}
        for l in d.split("\n"):
            if l.startswith(("+++", "---")):
                continue
            if l[:1] == "+" and l[1:].strip():
                plus[l[1:]] = plus.get(l[1:], 0) + 1
            elif l[:1] == "-" and l[1:].strip():
                minus[l[1:]] = minus.get(l[1:], 0) + 1
        return plus, minus

    same, flagged = 0, []
    for row in out.splitlines():
        st, path = row[0], row.split("\t")[-1]
        if st == "D":
            if head_bytes(head, path)[0] == 0:
                flagged.append("%s：分叉删除的文件又出现了" % path)
            continue
        if file_same(pre, head, path):
            same += 1
            continue
        pa, ma = delta(old_base, pre, path)
        pb, mb = delta(onto, head, path)
        lost_add = sum(v for k, v in pa.items() if pb.get(k, 0) < v)
        lost_del = sum(v for k, v in ma.items() if mb.get(k, 0) < v)
        new_add = sum(v for k, v in pb.items() if pa.get(k, 0) < v)
        new_del = sum(v for k, v in mb.items() if ma.get(k, 0) < v)
        if lost_add or lost_del or new_add or new_del:
            flagged.append("%s：意图 +%d/-%d → 现状 +%d/-%d（分叉加的行缺 %d、分叉删的行回来 %d、新差异 +%d/-%d）" % (
                path, sum(pa.values()), sum(ma.values()), sum(pb.values()), sum(mb.values()), lost_add, lost_del, new_add, new_del))
    report.append("意图比对：%d 个文件与 rebase 前逐字节相同；%d 个文件有差异（上游侧改过的适配属正常，逐条看）" % (same, len(flagged)))
    report.extend("  " + l for l in flagged)


def guards_report(report):
    bad = 0
    for path, pattern, desc in GUARDS:
        cur = read(path)
        if cur is None or not any(re.search(pattern, l) for l in cur):
            report.append("  [守卫缺失] %s（%s）" % (desc, path))
            bad += 1
    report.append("缺省关守卫：%d/%d 在位" % (len(GUARDS) - bad, len(GUARDS)))
    return bad


def check():
    if in_rebase():
        raise Stop("rebase 还在进行，先跑完再 --check")
    if not STATE.get("onto"):
        raise Stop("没有 rebase 状态记录（.git/fork_rebase/state.json）；先用 --start 开始一次 rebase")
    onto, head = STATE["onto"], "HEAD"
    report = ["# rebase 后体检：%s..%s" % (onto[:12], head)]
    rc, out = git("rev-list", "%s..%s" % (onto, head))
    commits = [c for c in out.splitlines() if c]
    marked = []
    for c in commits:
        rc, files = git("diff", "--name-only", c + "^", c)
        for f in files.splitlines():
            if f and has_marks(head_file(c, f) or []):
                marked.append("%s:%s" % (c[:8], f))
    report.append("新提交 %d 个；含冲突标记的 %d 处%s" % (len(commits), len(marked), "：" + "、".join(marked) if marked else ""))
    rc, ns = git("diff", "--name-status", onto, head)
    counts = {}
    for row in ns.splitlines():
        counts[row[0]] = counts.get(row[0], 0) + 1
    report.append("差异集（新基点→HEAD）：%s" % "、".join("%s %d" % kv for kv in sorted(counts.items())))
    report.extend("  " + r for r in ns.splitlines() if r[:1] in "AD")
    intent_report(STATE.get("old_base", onto), STATE["pre_head"], onto, head, report)
    guards_report(report)
    for args in (["sync_plugin.py", "--check"], ["scripts/build_quota.py", "--check"], ["scripts/build_puller.py", "--check"],
                 ["scripts/build_sysmon.py", "--check"], ["scripts/build_pet.py", "--check"], ["sync_plugin.py", "--verify-manifests"],
                 ["scripts/sync_workbuddy_plugin.py", "--check"], ["-B", "scripts/ui_lab_build.py", "--check"]):
        r = subprocess.run([sys.executable, "-B"] + args, cwd=ROOT, capture_output=True)
        tail = ((r.stdout + r.stderr).decode("utf-8", "replace").strip().splitlines() or [""])[-1]
        report.append("  [%s] %s：%s" % ("通过" if r.returncode == 0 else "失败", " ".join(args), tail[:140]))
    return report


# ---------------------------------------------------------------- 入口

def save_state(st):
    STATE.clear()
    STATE.update(st)
    with io.open(os.path.join(state_dir(), "state.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(STATE, fh, ensure_ascii=False)


def load_state():
    p = os.path.join(state_dir(), "state.json")
    if os.path.isfile(p):
        with io.open(p, encoding="utf-8") as fh:
            STATE.update(json.load(fh))


def start(onto_name):
    if in_rebase():
        raise Stop("已有 rebase 在进行")
    rc, out = git("status", "--porcelain")
    if out.strip():
        raise Stop("工作区有未提交改动，先提交或收起")
    rc, onto = git("rev-parse", "--verify", onto_name + "^{commit}")
    rc, old = git("merge-base", "HEAD", onto.strip())
    rc, pre = git("rev-parse", "HEAD")
    if pre.strip() == old.strip():
        raise Stop("HEAD 上没有分叉提交（HEAD 已是上游提交）")
    ref = "refs/fork-rebase/pre-%s" % time.strftime("%Y%m%d-%H%M%S")
    git("update-ref", ref, pre.strip())
    save_state({"onto": onto.strip(), "old_base": old.strip(), "pre_head": pre.strip(), "pre_ref": ref,
                "started": time.strftime("%Y-%m-%d %H:%M:%S")})
    subprocess.run(["git", "-C", ROOT, "-c", "core.editor=true", "-c", "rerere.enabled=false", "rebase", onto.strip()],
                   capture_output=True)
    say("已记下 rebase 前状态：%s → 上游 %s（备份引用 %s）" % (pre.strip()[:12], onto.strip()[:12], ref))


def rehearse(onto_name, frm_name, fallback, directory, record_fallback=False):
    """在临时克隆里把分叉提交重放到旧上游基点上：校验缓存、列出没见过的冲突。不动当前检出。"""
    global ROOT, RECORD_FALLBACK
    RECORD_FALLBACK = bool(record_fallback and fallback)
    rc, onto = git("rev-parse", "--verify", onto_name + "^{commit}")
    rc, base = git("rev-parse", "--verify", frm_name + "^{commit}")
    rc, pre = git("rev-parse", "HEAD")
    directory = directory or os.path.join(tempfile.gettempdir(), "zusage-rehearse-" + time.strftime("%Y%m%d-%H%M%S"))
    if os.path.exists(directory):
        raise Stop("演练目录已存在：%s" % directory)
    r = subprocess.run(["git", "clone", "--shared", "--quiet", ROOT, directory], capture_output=True)
    if r.returncode:
        raise Stop("克隆失败：%s" % r.stderr.decode("utf-8", "replace")[-300:])
    main_root, ROOT = ROOT, directory
    try:
        git("checkout", "-q", "-B", "rehearse", pre.strip())
        git("config", "rerere.enabled", "false")
        for key in ("user.name", "user.email"):
            v = subprocess.run(["git", "-C", main_root, "config", "--get", key], capture_output=True).stdout.decode("utf-8").strip()
            if v:
                git("config", key, v)
        save_state({"onto": onto.strip(), "old_base": base.strip(), "pre_head": pre.strip(), "rehearse": True,
                    "started": time.strftime("%Y-%m-%d %H:%M:%S")})
        cache = load_cache()
        subprocess.run(["git", "-C", ROOT, "-c", "core.editor=true", "rebase", "--onto", onto.strip(), base.strip()],
                       capture_output=True)
        report, stats = [], new_stats()
        code = run_session(cache, fallback, False, report, stats)
        summarize(report, stats)
        write_report(report)
        say("演练目录 %s（分支 rehearse）；结果 %s；报告 %s" % (directory, code, os.path.join(state_dir(), "report.txt")))
        return code, report
    finally:
        ROOT = main_root


def new_stats():
    return {"cached": 0, "fine": 0, "handler": 0, "novel": [], "review": 0, "deleted": [], "recorded": 0}


def summarize(report, stats):
    report.append("## 汇总：缓存命中 %d，字符级自动合成 %d，结构处理器 %d；没见过的冲突 %d 处，待复核 %d 处，按分叉删除 %d 处%s" % (
        stats["cached"], stats["fine"], stats["handler"], len(stats["novel"]), stats["review"], len(stats["deleted"]),
        "；回退记录进缓存 %d 条" % stats["recorded"] if stats.get("recorded") else ""))


def main(argv=None):
    global ROOT, TMP
    ap = argparse.ArgumentParser(description="分叉 rebase 驱动 + 冲突解决方案缓存")
    ap.add_argument("--repo", help="仓库目录（缺省取本文件所在的仓库；演练时指向临时克隆）")
    ap.add_argument("--start", metavar="UPSTREAM", help="记下 rebase 前状态并开始 rebase 到该上游提交/tag")
    ap.add_argument("--continue", dest="go_on", action="store_true", help="人工解决完当前停点：记录解法并继续")
    ap.add_argument("--check", action="store_true", help="rebase 结束后的体检")
    ap.add_argument("--rehearse", action="store_true", help="在临时克隆里把分叉提交重放到旧上游基点上演练")
    ap.add_argument("--onto", help="--rehearse 的旧上游提交")
    ap.add_argument("--from", dest="frm", help="--rehearse 的当前上游基点（缺省取上次 --start 记下的 onto）")
    ap.add_argument("--dir", help="--rehearse 的克隆目录（缺省在系统临时目录下新建）")
    ap.add_argument("--fallback", choices=("theirs", "ours"), help="--rehearse 时对没见过的冲突先按这一侧走完（只为出全量清单）")
    ap.add_argument("--record-fallback", action="store_true",
                    help="演练回退解决的块也记进缓存（标注为回退记录：文档类命中后放行待复核，代码类命中后停下待人工）")
    ap.add_argument("--dry", action="store_true", help="只处理当前停点并落报告，不写文件不 continue")
    args = ap.parse_args(argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass
    ROOT = os.path.abspath(args.repo) if args.repo else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    TMP = tempfile.mkdtemp(prefix="fork-rebase-")
    try:
        load_state()
        if args.start:
            start(args.start)
        if args.check:
            report = check()
            say("\n".join(report))
            return 0
        if args.rehearse:
            frm = args.frm or STATE.get("onto")
            if not args.onto or not frm:
                raise Stop("--rehearse 需要 --onto <旧上游提交>（与 --from <当前上游基点>）")
            code, report = rehearse(args.onto, frm, args.fallback, args.dir, args.record_fallback)
            say("\n".join(report))
            return 0 if code == "done" else 1
        if not in_rebase():
            say("没有进行中的 rebase。开始一次：python -B scripts/fork_rebase.py --start <上游 tag>")
            return 0
        cache = load_cache()
        report, stats = [], new_stats()
        if args.go_on:
            record(cache, report)
            save_cache(cache)          # 进 pending.json；rebase 结束时才并回仓库文件
            for f in unmerged():
                cur = read(f)
                if cur is not None and not has_marks(cur) and f not in GENERATED:
                    git("add", f)
        code = run_session(cache, None, args.dry, report, stats)
        summarize(report, stats)
        write_report(report)
        say("\n".join(report))
        say("[%s] 报告：%s" % (code, os.path.join(state_dir(), "report.txt")))
        return 0 if code in ("done", "dry") else 1
    except Stop as e:
        say("停：%s" % e)
        return 1
    finally:
        for name in ("ours", "base", "theirs"):
            try:
                os.remove(os.path.join(TMP, name))
            except OSError:
                pass
        try:
            os.rmdir(TMP)
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
