# -*- coding: utf-8 -*-
import difflib
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "plugins" / "zcode-token-usage-statusbar"
# /usage 命令两份正文的差异块摘要：只许有渠道本身要求的三处（MCP 工具名、CLI 路径、--host 写法）
USAGE_DOC_DIVERGENCES = ("5aee7109e38d8b67",
                         "d596bc8f6ba4bf53",
                         "d611a1c1e5abb7f9",)


def prompt_hook():
    spec = importlib.util.spec_from_file_location("prompt_contract_test", PLUGIN / "hooks/prompt-submit.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PluginContractTests(unittest.TestCase):
    def test_marketplace_entry_name_is_frozen_technical_identity(self):
        # RaxBox Foundation P01：市场条目 name 是官方
        # 收录与旧升级器按名查找的主键（release_tool 只认单插件市场，间接锁噪音大），
        # 属冻结技术身份——显示品牌可演进，这条只能显式改，不许静默漂移。
        market = json.loads((ROOT / "marketplace.json").read_text(encoding="utf-8"))
        self.assertEqual(market.get("name"), "zusage-marketplace")   # 顶层市场名（release_tool 仅发布期 require，这里升级为常开仓库级锁）
        self.assertEqual([item["name"] for item in market["plugins"]],
                         ["zcode-token-usage-statusbar"])

    def test_marketplace_and_manifests_share_localization(self):
        # 官方收录仓库（zai-org/zcode-plugins）validate.py 强制插件 manifest 与市场条目
        # 逐字共享 description_i18n(en+zh-CN)；本地市场沿用同一份文本，manifest.description
        # 保持英文（= i18n.en）。
        market = json.loads((ROOT / "marketplace.json").read_text(encoding="utf-8"))
        entry = next(item for item in market["plugins"] if item["name"] == PLUGIN.name)
        translations = entry["description_i18n"]
        self.assertEqual(translations["zh-CN"], entry["description"])
        self.assertIn("app.asar", translations["en"])
        self.assertIn("quit", translations["en"])
        # clean 分叉：不自动安装——英文文案必须表达显式安装（no auto-install +
        # /install-overlay）与零上下文注入，不得再出现上游「always on」自动安装语义。
        self.assertIn("no auto-install", translations["en"])
        self.assertIn("/install-overlay", translations["en"])
        self.assertIn("never inject", translations["en"])
        self.assertNotIn("always on", translations["en"])
        for directory in (".zcode-plugin", ".claude-plugin"):
            manifest = json.loads((PLUGIN / directory / "plugin.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest.get("description_i18n"), translations)
            self.assertEqual(translations["en"], manifest["description"])
            self.assertEqual(manifest["homepage"], manifest["repository"])

    def test_release_catalog_preserves_marketplace_localization(self):
        spec = importlib.util.spec_from_file_location("contract_release_tool", ROOT / "release_tool.py")
        tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tool)
        with tempfile.TemporaryDirectory(prefix="zusage-contract-release-") as temporary:
            # clean 分叉：清单 source 为 url 形态（仓库段 neoblackxt），build 的仓库归属校验
            # 要求 --repo 与清单一致；上游 CI（ByteRax 仓库）跑的是上游源码形态清单，不受影响
            result = tool.build(ROOT, "neoblackxt/zcode-token-usage-statusbar", Path(temporary) / "out")
            catalog = json.loads(Path(result["catalog"]).read_text(encoding="utf-8"))
            market = json.loads((ROOT / "marketplace.json").read_text(encoding="utf-8"))
            self.assertEqual(catalog["plugins"][0]["description_i18n"],
                             market["plugins"][0]["description_i18n"])
            # icon 是渠道清单整体拷贝透传的展示字段（https URL 远程加载），未来生成端
            # 加字段过滤时此断言防止图标静默丢失。
            self.assertEqual(catalog["plugins"][0].get("icon"),
                             market["plugins"][0].get("icon"))
            # URL 内容与仓库路径强绑定（docs.md §3 路径冻结规则的可执行形态）：
            # 改仓库名/分支/图标路径任一环都应显式改这里，而不是静默 404。
            # clean 分叉：图标 CDN 指向分叉仓库 clean 分支（上游 @main 不再使用）。
            icon = market["plugins"][0].get("icon", "")
            self.assertEqual(icon,
                             "https://cdn.jsdelivr.net/gh/neoblackxt/zcode-token-usage-statusbar@clean/docs/promo/icon.webp")
            self.assertTrue((ROOT / "docs/promo/icon.webp").is_file(), icon)

    def test_hook_matcher_and_timeouts_match_host_contract(self):
        hooks = json.loads((PLUGIN / "hooks/hooks.json").read_text(encoding="utf-8"))["hooks"]
        start = hooks["SessionStart"][0]
        self.assertEqual(start["matcher"], "startup|resume")
        self.assertEqual(start["hooks"][0]["timeoutMs"], 60000)
        self.assertEqual(hooks["UserPromptSubmit"][0]["hooks"][0]["timeoutMs"], 8000)

    def test_hook_commands_fall_back_across_interpreters(self):
        # 宿主对 process 型 hook 直接 spawn 裸命令名，Windows 无 python3.exe 时整个 hook 失败；
        # command+shell 型由宿主经 /bin/sh（POSIX）或 %ComSpec%=cmd.exe（Windows）执行，
        # || 回退链在两种 shell 里都成立，成功 hook 的 stderr 诊断引擎不外显。
        # zcode-python 打头：机器没有独立安装 Python 时（Windows PATH 里 python3/python 都是
        # Microsoft Store 存根，能启动但退出码 9009 且零输出，也没有 py 启动器），旧链
        # python3 → python → py -3 三个候选全部失败，SessionStart 自动安装与运行目录同步
        # 从未跑过，状态条永远装不上——而 MCP 用宿主自带的 zcode-python 一直是好的。候选缺席
        # （宿主 3.18.2 及以下、预装工具未就绪）时按 ENOENT/9009 让位，后面的用户解释器不受影响。
        hooks = json.loads((PLUGIN / "hooks/hooks.json").read_text(encoding="utf-8"))["hooks"]
        for event, script in (("SessionStart", "session-start.py"),
                              ("UserPromptSubmit", "prompt-submit.py")):
            hook = hooks[event][0]["hooks"][0]
            self.assertEqual(hook["type"], "command", event)
            self.assertIs(hook["shell"], True, event)
            self.assertEqual(hook["command"].count(" || "), 3, event)
            chain = ("zcode-python", "python3", "python", "py -3")
            self.assertTrue(hook["command"].startswith(
                f'{chain[0]} "${{ZCODE_PLUGIN_ROOT}}/hooks/{script}"'), event)
            # 全链次序一并钉死：候选顺序是文档化的契约，只锁成员会让中段互换存活。
            # 非首候选用 " || " 锚定查找：`python "…"` 本身是 `zcode-python "…"` 的子串，裸 index 会命中链首内部
            positions = []
            for i, interpreter in enumerate(chain):
                expected = f'{interpreter} "${{ZCODE_PLUGIN_ROOT}}/hooks/{script}"'
                if i:
                    expected = " || " + expected
                positions.append(hook["command"].index(expected))
            self.assertEqual(positions, sorted(positions), event)

    def test_mcp_declaration_uses_short_service_key_and_same_script(self):
        servers = json.loads((PLUGIN / ".mcp.json").read_text(encoding="utf-8"))["mcpServers"]
        self.assertEqual(list(servers), ["zusage", "market"])
        # 市场行情 MCP（7 个只读工具）：宿主侧 .mcp.json 门默认关闭；引擎侧第二道门已删（ADR D34）
        self.assertEqual(
            servers["market"],
            {"type": "stdio", "command": "zcode-python", "args": ["${ZCODE_PLUGIN_ROOT}/market_mcp.py"], "enabled": False},
        )
        # ZCode 3.19.0 起内置预装工具，宿主把其 bin 放在 MCP 子进程 PATH 首位；
        # zcode-python 是宿主自带的 Python（含 sqlite3）。直接启动 usage_mcp.py，不再经
        # node 中转：Windows 上每个会话白占 119–153MB（issue #486；issue #234 的解释器
        # 回退链由宿主入口取代）。ZCode 3.18.2 及以下 MCP 工具不可用，状态条与 CLI 不受影响。
        # 真拉起的端到端用例在 tests/test_usage_mcp_stdio.py。
        self.assertEqual(servers["zusage"]["command"], "zcode-python")
        self.assertEqual(
            servers["zusage"]["args"],
            ["${ZCODE_PLUGIN_ROOT}/usage_mcp.py"],
        )
        self.assertEqual(servers["zusage"]["type"], "stdio")
        self.assertIs(servers["zusage"]["enabled"], True)

    def test_market_config_lives_outside_user_config_and_distribution_lists(self):
        # D07′：行情配置的唯一事实源是运行目录 market-config.json，
        # 不再走宿主 userConfig（清单去掉声明后，ctx.settings.update 对未声明键会抛 invalid-input，
        # 别把 ctx.settings.* 当行情配置通道）。两份清单都不许再加回 userConfig；
        # market-config.json / market-status.json / 配置锁文件是运行时生成物，不进任何分发清单。
        for directory in (".zcode-plugin", ".claude-plugin"):
            manifest = json.loads((PLUGIN / directory / "plugin.json").read_text(encoding="utf-8"))
            self.assertNotIn("userConfig", manifest,
                             f"{directory}: D07′ 后不许再加回 userConfig（行情设置走运行目录文件）")
            for name in manifest.get("packageLayout", {}).get("files", []):
                self.assertFalse(
                    name.endswith("market-config.json") or name.endswith("market-status.json") or name.endswith(".lock"),
                    name)
        sync_spec = importlib.util.spec_from_file_location("contract_sync_plugin_lists", ROOT / "sync_plugin.py")
        sync_mod = importlib.util.module_from_spec(sync_spec)
        sync_spec.loader.exec_module(sync_mod)
        for list_name in ("FILES", "PLUGIN_ONLY_FILES", "STANDALONE_RUNTIME_FILES", "PLUGIN_RUNTIME_FILES",
                          "COLD_FILES", "RESTART_HASH_FILES", "RELEASE_PLUGIN_FILES", "RELEASE_ZIP_FILES"):
            for name in getattr(sync_mod, list_name):
                self.assertNotIn("market-config.json", name, f"{list_name}: {name}")
                self.assertNotIn("market-status.json", name, f"{list_name}: {name}")
                self.assertFalse(name.endswith(".lock"), f"{list_name}: {name}")

    def test_prompt_hook_no_longer_injects_model_instruction(self):
        # clean 分叉：hook 无条件零注入——统计行由前端确定性渲染（overlay.js 经
        # renderer 只读桥插入），速率背景行注入彻底移除（answer_rate_line 只控制
        # 纯 UI 统计行），重启提醒由 ⚙ 齿轮红点承载，prompt-submit 不注入任何文字。
        source = (PLUGIN / "hooks/prompt-submit.py").read_text(encoding="utf-8")
        module = prompt_hook()
        self.assertFalse(hasattr(module, "turn_stats_instruction"), source[:200])
        # "restart_notice" 用于捕捉 verbatim 回退：导入行会被 except 静默吞掉、行为
        # 与修复版一致，只有源码文本契约能在那种形态下转红——不要当误报删掉。
        for banned in ("本轮统计指令", "运行一次:", "Markdown 引用块", "RATE_SCRIPT",
                       "base64", "shlex", "restart_notice", "【内部背景·勿展示】"):
            self.assertNotIn(banned, source, banned)
        for required in ("answer_rate_line", "write_session_state", "emit"):
            self.assertIn(required, source, required)
        self.assertTrue(hasattr(module, "rate_line_enabled"))
        self.assertTrue(hasattr(module, "emit"))

    def test_usage_command_docs_only_differ_where_the_channel_requires(self):
        """根 usage.command.md 与插件 commands/usage.md 讲的是同一条 CLI。任何一处单边改动都会让这里变红：
        要么把另一份同步，要么带着理由更新差异块摘要。"""
        root = (ROOT / "usage.command.md").read_text(encoding="utf-8").split("\n")
        plugin = (PLUGIN / "commands" / "usage.md").read_text(encoding="utf-8").split("\n")
        hunks = [(root[i1:i2], plugin[j1:j2]) for tag, i1, i2, j1, j2 in
                 difflib.SequenceMatcher(None, root, plugin, autojunk=False).get_opcodes() if tag != "equal"]
        found = tuple(hashlib.sha256(("\n".join(a) + "\x00" + "\n".join(b)).encode("utf-8")).hexdigest()[:16]
                       for a, b in hunks)
        self.assertEqual([], [k for k in found if k not in USAGE_DOC_DIVERGENCES], "两份 /usage 正文出现了未登记的差异")
        self.assertEqual([], [k for k in USAGE_DOC_DIVERGENCES if k not in found], "已登记的差异块消失了：同步后把摘要从登记表删掉")

    def test_shipped_docs_point_only_at_this_fork(self):
        # clean 分叉：随包分发的文档（插件 README、命令、技能）是用户与智能体在市场详情页和
        # 命令展开时看到的全文。它们不得把人引向上游官方包或渠道——官方包自带本分叉去掉的
        # 自动安装与上下文注入；也不得承诺分叉没有的自动安装。先例：上游 v1.5.27 新写的
        # 手机远控段落把油猴脚本链接指向上游 Release，分叉的地址重定向提交没覆盖到插件 README。
        forbidden = (
            "gitcode.com/tanranran",                                   # 上游 GitCode 镜像市场 / Release
            "github.com/ByteRax/zcode-token-usage-statusbar/releases",  # 上游 Release 资产（油猴脚本）
            "github.com/ByteRax/zcode-token-usage-statusbar#plugin",    # 上游市场地址
            "ByteRax/zcode-token-usage-statusbar/blob/main/",           # 上游 main 分支文档（分叉文档在 clean）
            "也会自动安装",                                              # 分叉的 hook 不自动安装
        )
        docs = sorted(PLUGIN.rglob("*.md"))
        self.assertGreaterEqual(len(docs), 8, [str(path.relative_to(PLUGIN)) for path in docs])
        for doc in docs:
            text = doc.read_text(encoding="utf-8")
            for needle in forbidden:
                self.assertNotIn(needle, text, "%s 里不该出现：%s" % (doc.relative_to(ROOT), needle))
        # 手机远控脚本链接指与本仓 Release 资产（与 scripts/build_mobile_userscript.py 的 ASSET_BASE 同源）
        readme = (PLUGIN / "README.md").read_text(encoding="utf-8")
        for name in ("README.md", "README_CN.md"):
            self.assertIn("https://github.com/neoblackxt/zcode-token-usage-statusbar/releases/latest/download/zusage-mobile.user.js",
                          (PLUGIN / name).read_text(encoding="utf-8"), name)
        self.assertIn("/install-overlay", readme)


if __name__ == "__main__":
    unittest.main()
