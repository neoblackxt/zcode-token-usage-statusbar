#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AGENTS.md 参考资料镜像（clean 分叉专用，零依赖，Python 3.8+）。

宿主每会话自动加载 AGENTS.md（上限 100KB），上游每次发版都在涨。分叉的 AGENTS.md 只留硬约束与本机
工作纪律；上游 AGENTS.md 里的参考型章节——代码地图、必须保持的行为契约、按改动范围选测试的对照表——
逐字镜像到 skill `.zcode/skills/zusage-maintainer-reference/references/`，用到时再加载。

用法（仓库根）:
  python3 -B scripts/agents_reference_sync.py --source <上游基点提交>   抽章节，重写 references/ 与 BASE
  python3 -B scripts/agents_reference_sync.py --check                    用 BASE 记的基点重新抽取，逐字节比较

rebase 到新的上游 tag 之后必跑一次 --source <新基点>（AGENTS.md §0 的 rebase 纪律）。
规则:
  - 章节 = 上游 AGENTS.md 里从该标题到下一个同级或更高级标题之前的原文；唯一改写是把 `.zcode/rules/*.md`
    的链接换成「上游副本」字样（分叉已废弃该目录，按需 `git show upstream/main:.zcode/rules/<文件>.md`）；
  - 分叉自己的说明不写进这些文件——硬约束在 AGENTS.md，读镜像时要知道的分叉差异在 SKILL.md；
  - 上游改名、挪动章节时脚本直接失败：先改下面的 SECTIONS / TABLE 映射再重跑，不要手改生成文件。
"""
import argparse
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILL_DIR = os.path.join(ROOT, ".zcode", "skills", "zusage-maintainer-reference")
REF_DIR = os.path.join(SKILL_DIR, "references")
BASE_FILE = os.path.join(SKILL_DIR, "BASE")

# (上游 AGENTS.md 里的标题行, 输出文件名)。顺序即 SKILL.md 里的阅读顺序。
SECTIONS = [
    ("## 2. 代码地图与调用边界", "code-map.md"),
    ("### 统计与速率", "contracts-stats-rate.md"),
    ("### 套餐额度", "contracts-quota.md"),
    ("### 窗口、分栏与远端", "contracts-window-remote.md"),
    ("### 账号管家", "contracts-account-hub.md"),   # 上游 v1.5.30 新增小节；漏映射不会报错（只是静默不镜像），新增 ### 时要来补
    ("### 移动端远程控制中继", "contracts-mobile-relay.md"),
    ("### 安装、数据保护与网络", "contracts-install-network.md"),
    ("### 命令、技能与元数据", "commands-skills-metadata.md"),
]
# §6 里「改动范围 → 验证选择」的表：从表头行到最后一行以 | 开头的行
TABLE_HEADER = "| 改动范围 | 验证选择"
TABLE_FILE = "test-selection.md"

RULES_LINK = re.compile(r"\[([^\]]*)\]\((?:\.\./)*\.zcode/rules/([^)#\s]+)(#[^)]*)?\)")
HEADING = re.compile(r"^(#{1,6}) (.*)$")


class SyncError(Exception):
    pass


def _rules_link_repl(match):
    anchor = "（锚点 `%s`）" % match.group(3) if match.group(3) else ""
    return "上游副本 `.zcode/rules/%s`%s" % (match.group(2), anchor)


def _heading_index(lines):
    """[(行号, 级别, 标题行(rstrip))]。"""
    out = []
    for no, line in enumerate(lines):
        m = HEADING.match(line.rstrip())
        if m:
            out.append((no, len(m.group(1)), line.rstrip()))
    return out


def _section(lines, heading):
    """从 heading 行到下一个同级或更高级标题之前；末尾空行裁掉。找不到或重复即失败。"""
    idx = _heading_index(lines)
    hits = [i for i, _lvl, text in idx if text == heading]
    if len(hits) != 1:
        raise SyncError("上游 AGENTS.md 里标题「%s」出现 %d 次（期望 1 次）——上游改名或挪动了章节，先改 SECTIONS 映射"
                        % (heading, len(hits)))
    start = hits[0]
    level = next(lvl for i, lvl, text in idx if i == start)
    end = len(lines)
    for i, lvl, _text in idx:
        if i > start and lvl <= level:
            end = i
            break
    body = lines[start:end]
    while body and not body[-1].strip():
        body.pop()
    return body


def _table(lines):
    hits = [i for i, line in enumerate(lines) if line.startswith(TABLE_HEADER)]
    if len(hits) != 1:
        raise SyncError("上游 AGENTS.md 里测试对照表表头「%s」出现 %d 次（期望 1 次）" % (TABLE_HEADER, len(hits)))
    start = hits[0]
    end = start
    while end < len(lines) and lines[end].startswith("|"):
        end += 1
    if end - start < 3:
        raise SyncError("测试对照表只有 %d 行，表结构变了" % (end - start))
    return lines[start:end]


# 上游 v1.5.32 起根指令最小化（abd17bd3）：AGENTS.md 变成几百字节的存根，规则层迁 docs/rules/，
# 镜像的章节来源消失——镜像就地冻结于 BASE（内容仍是 v1.5.31 时点的逐字镜像，行为契约大体仍准）；
# 上游的新规则按需读 docs/rules/<领域>.md（git show <上游tag>:docs/rules/…）。
_STUB_MAX_CHARS = 2000
_STUB_MSG = ("上游 AGENTS.md 已最小化（v1.5.32 起为存根，规则层迁 docs/rules/），镜像章节无来源："
             "references/ 冻结于 BASE 所记基点，不重写。上游新规则按需 "
             "`git show <上游tag>:docs/rules/<领域>.md` 阅读。")


def _is_stub(lines):
    text = "\n".join(lines)
    if len(text) >= _STUB_MAX_CHARS:
        return False
    return all(heading not in text for heading, _name in SECTIONS) and TABLE_HEADER not in text


def render(agents_text):
    """上游 AGENTS.md 全文 → {文件名: 生成文本}（LF、UTF-8、带生成头）。"""
    if "\r\n" in agents_text:
        raise SyncError("上游 AGENTS.md 含 CRLF，先核对检出设置")
    lines = agents_text.split("\n")
    if _is_stub(lines):
        raise SyncError(_STUB_MSG)
    out = {}
    for heading, name in SECTIONS:
        body = "\n".join(_section(lines, heading))
        out[name] = "<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「%s」逐字镜像，基点见 ../BASE；不要手改 -->\n\n%s\n" % (
            heading, RULES_LINK.sub(_rules_link_repl, body))
    table = "\n".join(_table(lines))
    out[TABLE_FILE] = ("<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md §6 的测试对照表逐字镜像，基点见 ../BASE；不要手改 -->\n\n"
                       "## 按改动范围选测试\n\n" + RULES_LINK.sub(_rules_link_repl, table) + "\n")
    return out


def _git(*args):
    r = subprocess.run(["git", "-C", ROOT] + list(args), capture_output=True)
    if r.returncode:
        raise SyncError("git %s 失败：%s" % (" ".join(args), r.stderr.decode("utf-8", "replace").strip()))
    return r.stdout


def source_text(rev):
    sha = _git("rev-parse", "--verify", rev + "^{commit}").decode().strip()
    return sha, _git("show", sha + ":AGENTS.md").decode("utf-8")


def write(rev):
    sha, text = source_text(rev)
    if _is_stub(text.split("\n")):
        return sha, None
    files = render(text)
    if not os.path.isdir(REF_DIR):
        os.makedirs(REF_DIR)
    names = [name for _h, name in SECTIONS] + [TABLE_FILE]
    stale = sorted(f for f in os.listdir(REF_DIR) if f.endswith(".md") and f not in names)
    if stale:
        raise SyncError("references/ 里有映射之外的文件（上游删了章节或映射过期？先确认再删）：%s" % ", ".join(stale))
    for name in names:
        with open(os.path.join(REF_DIR, name), "wb") as fh:
            fh.write(files[name].encode("utf-8"))
    with open(BASE_FILE, "wb") as fh:
        fh.write((sha + "\n").encode("ascii"))
    return sha, files


def check():
    if not os.path.isfile(BASE_FILE):
        raise SyncError("缺 BASE：先按新基点跑 --source")
    with open(BASE_FILE, "rb") as fh:
        sha = fh.read().decode("ascii").strip()
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise SyncError("BASE 内容不是 40 位提交号：%r" % sha)
    if subprocess.run(["git", "-C", ROOT, "merge-base", "--is-ancestor", sha, "HEAD"], capture_output=True).returncode:
        raise SyncError("BASE 指向的提交 %s 不在当前历史里：rebase 之后要用新基点重跑 --source" % sha[:12])
    _sha, text = source_text(sha)
    files = render(text)
    bad = []
    for name, want in files.items():
        path = os.path.join(REF_DIR, name)
        have = None
        if os.path.isfile(path):
            with open(path, "rb") as fh:
                have = fh.read()
        if have != want.encode("utf-8"):
            bad.append(name)
    return sha, files, bad


def main(argv=None):
    ap = argparse.ArgumentParser(description="AGENTS.md 参考资料镜像（clean 分叉）")
    ap.add_argument("--source", metavar="REV", help="上游基点提交：抽它的 AGENTS.md，重写 references/ 与 BASE")
    ap.add_argument("--check", action="store_true", help="按 BASE 重新抽取并与仓库文件比较")
    args = ap.parse_args(argv)
    if not args.source and not args.check:
        ap.print_help()
        return 2
    try:
        if args.check:
            sha, files, bad = check()
            for name in files:
                print("[%s] %s" % ("差异" if name in bad else "一致", name))
            if bad:
                print("参考资料镜像与基点 %s 不一致：%s（改了生成文件，或 rebase 后没重跑 --source）" % (sha[:12], ", ".join(bad)))
                return 1
            print("参考资料镜像与基点 %s 一致" % sha[:12])
            return 0
        sha, files = write(args.source)
        if files is None:
            print("agents_reference_sync: %s（BASE=%s，保持不变）" % (_STUB_MSG, sha[:12]))
            return 0
        for name in files:
            print("[写入] %s" % name)
        print("BASE = %s" % sha)
        return 0
    except SyncError as error:
        print("agents_reference_sync: %s" % error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
