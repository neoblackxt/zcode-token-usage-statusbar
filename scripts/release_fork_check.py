#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发布包的分叉原则核对：对解包后的 ZIP 实物做断言，不读仓库源码。

clean 分叉的最高原则（AGENTS.md 首节「上下文零入侵」）在仓库里由 tests/ 的契约测试守护；
本脚本在发布前对**真正要发出去的那个包**再核一遍，防的是「源码对、包不对」（漏同步、
上游新版本带进新的注入形态、随包文档把用户引向官方上游包）。tests/ 与本脚本冲突时以
tests/ 为准并同步修本脚本。

用法：
    python release_fork_check.py --zip zcode-token-usage-statusbar-vX.Y.Z.zip
退出码：0 全部通过；1 有失败（逐条打印 [FAIL] 名称：原因）。
"""
import argparse
import ast
import json
import re
import sys
import zipfile

PREFIX = "plugins/zcode-token-usage-statusbar/"
FORK_REPO = "neoblackxt/zcode-token-usage-statusbar"
FORK_URL = "https://github.com/" + FORK_REPO
# 主题下载源：信任根的两个地址都是本仓 Release 的滚动标签（clean 分叉自己托管主题资产，不指向上游仓库）
THEME_SOURCE_URLS = (FORK_URL + "/releases/download/themes-catalog/<channel>.json",
                     FORK_URL + "/releases/download/themes-objects/<assetName>")
# 昼夜摆件缺省值：只认代码、不认注释——上游 v1.5.35 起构建产物在构建期去掉注释（去注释后的 overlay.js /
# pet-library.cjs 里不再有分叉的说明文字），按「带注释的片段」找会漏判
DAYNIGHT_FALSE = re.compile(r"\bdayNight:\s*false\b")
DAYNIGHT_TRUE = re.compile(r"\bdayNight:\s*true\b")
# hook 入口 run_hook 里不许出现的调用名片段：安装 / 补桥 / 打补丁 / 装钩子 / 提示 / 自愈
# 都只经 /install-overlay 等显式命令。按片段而不是函数全名匹配，上游改个名字也拦得住。
RUN_HOOK_BANNED = ("install", "bridge", "patch", "stash", "nudge", "notify", "revive", "ensure_", "relaunch")
# 随包文档不得把用户引向官方上游包或渠道（官方包自带本分叉去掉的行为；GitCode 是上游的镜像）
DOC_FORBIDDEN = (
    "gitcode.com/tanranran",
    "github.com/ByteRax/zcode-token-usage-statusbar/releases",
    "github.com/ByteRax/zcode-token-usage-statusbar#plugin",
    "ByteRax/zcode-token-usage-statusbar/blob/main/",
    "也会自动安装",
)


def called_names(node):
    """node 子树里全部调用的被调名（Name 取 id，Attribute 取 attr，其余取 dump 前缀）。"""
    names = []
    for sub in ast.walk(node):
        if isinstance(sub, ast.Call):
            func = sub.func
            if isinstance(func, ast.Name):
                names.append(func.id)
            elif isinstance(func, ast.Attribute):
                names.append(func.attr)
            else:
                names.append(ast.dump(func)[:40])
    return names


def function(tree, name):
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return node
    return None


def check(files):
    """files：{成员名: bytes}（ZIP 解包后的全部成员）。返回失败清单 [(名称, 原因)]。"""
    failures = []

    def require(name, ok, reason=""):
        if not ok:
            failures.append((name, reason))

    def text(member):
        return files[PREFIX + member].decode("utf-8")

    for member in ("hooks/prompt-submit.py", "hooks/session-start.py", "overlay_install.py", "restart_notice.py",
                   "inject-main.cjs", "mobile-relay.cjs", "token_pricing.py", "plugin_auto_update.py",
                   "plugin-updater.cjs", "theme-trust.cjs", "overlay.js"):
        require("包内文件齐全", PREFIX + member in files, "缺 " + member)
    if failures:
        return failures

    # 1. 零注入：prompt-submit 只有空 emit；session-start 不碰 additionalContext；
    #    visible_context 恒空；overlay_install 不再定义 Zero-Patch 的「转述」载荷
    prompt = ast.parse(text("hooks/prompt-submit.py"))
    emits = [node for node in ast.walk(prompt) if isinstance(node, ast.Call)
             and isinstance(node.func, ast.Name) and node.func.id == "emit"]
    require("prompt-submit 零注入", bool(emits) and all(
        len(node.args) == 1 and isinstance(node.args[0], ast.Constant) and node.args[0].value == "" for node in emits),
        "emit() 的实参不是空串或没有调用")
    require("session-start 零注入", "additionalContext" not in text("hooks/session-start.py"),
            "session-start.py 里出现 additionalContext")
    notice = ast.parse(text("restart_notice.py"))
    visible = function(notice, "visible_context")
    returns = [node for node in ast.walk(visible) if isinstance(node, ast.Return)] if visible else []
    require("visible_context 恒空", bool(returns) and all(
        isinstance(node.value, ast.Constant) and node.value.value == "" for node in returns),
        "visible_context 有非空返回")
    installer_src = text("overlay_install.py")
    require("守卫 不登记系统级自愈监听",
            "_sync_launchd_watcher(runtime, pi, enabled=True)" not in installer_src,
            "overlay_install.py 的安装链登记了系统级 app.asar 更新自愈监听（自动修复客户端文件，原则 4；分叉只保留 remove 链的清除调用）")
    require("守卫 体检自愈监听行按分叉陈述",
            "本分叉不登记自愈监听；ZCode 升级后请重新运行 /install-overlay" in installer_src,
            "overlay_install.py 体检的「自愈监听」行不是分叉口径（会让人等会话启动自动补注册，或去登记监听）")
    installer = ast.parse(installer_src)
    identifiers = {node.id for node in ast.walk(installer) if isinstance(node, ast.Name)}
    require("无 Zero-Patch 转述载荷", "ZERO_PATCH_CONTEXT" not in identifiers,
            "overlay_install.py 里仍有 ZERO_PATCH_CONTEXT 标识符")

    # 2. hook 不自动安装：run_hook 体内没有安装 / 补桥 / 补丁 / 钩子 / 提示 / 自愈调用
    run_hook = function(installer, "run_hook")
    banned = sorted({name for name in called_names(run_hook)
                     if any(part in name for part in RUN_HOOK_BANNED)}) if run_hook else ["<run_hook 缺失>"]
    require("run_hook 不自动安装", run_hook is not None and not banned, "调用了 " + "、".join(banned))

    # 3. 缺省关守卫（八项）：配置缺失、损坏一律视为关，须显式 true 才发生
    inject = text("inject-main.cjs")
    require("守卫 auto_compact_patch", "auto_compact_patch === true" in inject, "inject-main.cjs 的引擎补丁门不是 === true")
    require("守卫 cdp_debug_port", "cdp_debug_port === true" in inject, "inject-main.cjs 的调试口门不是 === true")
    require("守卫 mobile_relay", "strictOptIn === true" in text("mobile-relay.cjs"), "mobile-relay.cjs 缺 strictOptIn === true")
    pricing = text("token_pricing.py")
    require("守卫 pricing.fetch", '"fetch": False' in pricing and 'p.get("fetch") is True' in pricing,
            "token_pricing.py 的 fetch 缺省不是关")
    require("守卫 plugin_auto_update",
            'cfg.get("plugin_auto_update", False) is not True' in text("plugin_auto_update.py")
            and "config.plugin_auto_update === true" in text("plugin-updater.cjs"),
            "自动更新的缺省值不是关（Python 侧或 Node 侧）")
    overlay = text("overlay.js")
    require("守卫 资源中心总开关", "schemaVersion: 2, enabled: false" in overlay and "bool(c.enabled, dflt.enabled)" in overlay,
            "overlay.js 里资源中心缺省不是关，或归一化兜底没有读默认配置")
    # 上游 v1.5.30 起缺省开的两项（改造表 #15、#16）：每次回答完成自动外发最近几轮对话；每次注入匿名联网取词包
    require("守卫 suggest_enabled", "readCfgCached().suggest_enabled === true" in inject,
            "inject-main.cjs 的「建议下一条提示词」门不是 === true（上游缺省开）")
    require("守卫 轮播扩展词包远程下载",
            "extraFetch: false" in overlay and "raw.extraFetch === true" in overlay
            and "if (!zuRotExtraFetchOptedIn()) return;" in overlay,
            "overlay.js 里扩展词包远程下载不是显式 opt-in（缺省值、启动门或读配置的位置变了）")

    # 3b. 界面缺省（维护者 2026-12-03 裁定）：像素伙伴默认全员休息（不补种 GLM 小智），昼夜摆件默认关
    require("守卫 像素伙伴默认全员休息",
            "mascotEnabled: 0" in overlay and "state.mascotRoster.g = 1;" not in overlay,
            "overlay.js 里像素伙伴缺省不是全员休息（mascotEnabled 缺省值或新用户补种变了）")
    # 昼夜像素摆件的开关＝宠物配置 environment.dayNight（渲染端 PC4_CFG_DEFAULTS 与引擎 pet-library.cjs 逐字镜像）：缺省关
    require("守卫 昼夜摆件默认关",
            DAYNIGHT_FALSE.search(overlay) and not DAYNIGHT_TRUE.search(overlay)
            and DAYNIGHT_FALSE.search(text("pet-library.cjs")) and not DAYNIGHT_TRUE.search(text("pet-library.cjs")),
            "昼夜像素摆件缺省不是关（渲染端 PC4_CFG_DEFAULTS 或引擎 pet-library.cjs 的默认值变了）")

    # 4. 随包文档只指向本分叉；包里不带油猴脚本与 rules 目录
    docs = sorted(name for name in files if name.endswith(".md"))
    require("随包文档齐全", len(docs) >= 8, "包内 markdown 只有 %d 份" % len(docs))
    for name in docs:
        body = files[name].decode("utf-8")
        for needle in DOC_FORBIDDEN:
            require("随包文档不指上游", needle not in body, "%s 里出现 %s" % (name, needle))
    require("包内无油猴脚本与 rules", not any(
        name.endswith(".user.js") or "/.zcode/rules/" in name for name in files), "ZIP 里带了 .user.js 或 .zcode/rules/")

    # 4b. 主题下载源指向本分叉：用户应用主题时运行时会从信任根所指的 Release 下载代码并在本机执行，
    #     来源只能是本仓的两个滚动标签（不带着上游仓库的发布地址出门）
    trust = files.get(PREFIX + "theme-trust.cjs")
    require("主题下载源指向本分叉",
            trust is not None and all(url in trust.decode("utf-8") for url in THEME_SOURCE_URLS)
            and b"ByteRax" not in trust,
            "theme-trust.cjs 的清单或对象地址不是本分叉仓库的滚动标签（主题会从别处下载并在本机执行）")

    # 5. 身份：两份 manifest 与包内清单都是本分叉仓库
    for directory in (".zcode-plugin", ".claude-plugin"):
        manifest = json.loads(files[PREFIX + directory + "/plugin.json"].decode("utf-8"))
        require("manifest 身份是本分叉",
                manifest.get("repository") == FORK_URL,
                "%s/plugin.json 的 repository 不是本分叉" % directory)
    return failures


def check_zip(path):
    with zipfile.ZipFile(path) as archive:
        return check({info.filename: archive.read(info) for info in archive.infolist() if not info.is_dir()})


def main(argv=None):
    parser = argparse.ArgumentParser(description="发布包的分叉原则核对（clean 分叉）")
    parser.add_argument("--zip", required=True, help="release_tool.py build 产出的插件 ZIP")
    args = parser.parse_args(argv)
    failures = check_zip(args.zip)
    for name, reason in failures:
        print("[FAIL] %s：%s" % (name, reason))
    print("分叉原则核对：%s" % ("全部通过" if not failures else "%d 项失败" % len(failures)))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
