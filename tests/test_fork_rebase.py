# -*- coding: utf-8 -*-
"""scripts/fork_rebase.py（分叉 rebase 驱动 + 冲突解决方案缓存）的契约。

纯函数：字符级三方合并、缓存键只认分叉侧、解法套用与推断、人工解决结果对齐、缓存文件形状、守卫清单与源码同步。
端到端：在临时目录造一个「上游 + 分叉」小仓库跑完整流程——第一次 rebase 停在没见过的冲突、人工解决后被记录，
run_hook 与 AGENTS.md 两个结构处理器自动过；上游再进一步后第二次 rebase 同一批冲突全部命中缓存。
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from tests.helpers.py_test_support import load_module  # noqa: E402

FR = load_module("fork_rebase_under_test", ROOT / "scripts" / "fork_rebase.py")
TOOL = ROOT / "scripts" / "fork_rebase.py"
NL = chr(10)


class CharLevelMergeTests(unittest.TestCase):
    def test_upstream_rewrite_plus_fork_wording_merge_cleanly(self):
        base = ['row("费用", "默认开启。每 12 小时同步。");']
        ours = ['row("费用", "悬停时显示。默认开启。每 12 小时同步，按官方汇率。");']     # 上游重写了两头
        theirs = ['row("费用", "默认开启。clean 分叉联网同步缺省关。每 12 小时同步。");']  # 分叉在中间加了几个字
        self.assertEqual(FR.fine_block(ours, base, theirs),
                         ['row("费用", "悬停时显示。默认开启。clean 分叉联网同步缺省关。每 12 小时同步，按官方汇率。");'])

    def test_same_characters_changed_on_both_sides_is_left_to_a_human(self):
        base = ["    version = 1"]
        self.assertIsNone(FR.fine_block(["    version = 2"], base, ["    version = 3"]))
        self.assertIsNone(FR.fine_block([], base, ["    x = 1"]))   # 删除对修改：不做半成品

    def test_merge3_reports_only_real_conflicts(self):
        self.assertEqual(FR.merge3_lines(["a", "b", "c"], ["A", "b", "c"], ["a", "b", "C"]), (["A", "b", "C"], []))
        merged, conflicts = FR.merge3_lines(["a"], ["A1"], ["A2"])
        self.assertEqual(merged, ["A1"])
        self.assertEqual(conflicts, [(["a"], ["A1"], ["A2"])])


class MarkedTextTests(unittest.TestCase):
    def test_parse_marked_splits_text_and_three_sided_blocks(self):
        items = FR.parse_marked(["x", "<<<<<<< ours", "O1", "||||||| base", "B1", "=======", "T1", ">>>>>>> theirs", "y"])
        self.assertEqual(items, [{"text": ["x"]}, {"block": {"ours": ["O1"], "base": ["B1"], "theirs": ["T1"]}}, {"text": ["y"]}])
        with self.assertRaises(FR.Stop):
            FR.parse_marked(["<<<<<<< ours", "O1", "T1"])


class CacheKeyTests(unittest.TestCase):
    def test_keys_follow_the_fork_side_only(self):
        block = {"ours": ["upstream v1"], "base": ["base v1"], "theirs": ["fork line"]}
        same_fork_other_upstream = {"ours": ["upstream v2 rewritten"], "base": ["base v2"], "theirs": ["fork line"]}
        one = FR.file_keys("README.md", [{"block": block}])
        two = FR.file_keys("README.md", [{"block": same_fork_other_upstream}])
        self.assertEqual(one, two)
        self.assertNotEqual(one, FR.file_keys("README.en.md", [{"block": block}]))

    def test_repeated_fork_blocks_get_distinct_keys_and_deletions_key_on_base(self):
        items = [{"block": {"ours": ["a"], "base": ["x"], "theirs": ["}"]}},
                 {"text": ["mid"]},
                 {"block": {"ours": ["b"], "base": ["y"], "theirs": ["}"]}},
                 {"block": {"ours": [], "base": ["deleted by fork"], "theirs": []}}]
        k = FR.file_keys("f.js", items)
        self.assertEqual(len(set(k)), 3)
        self.assertEqual(k[:2], FR.file_keys("f.js", items[:3]))          # 出现序号稳定
        self.assertEqual(k[2], FR.file_keys("f.js", [items[3]])[0])          # 删除块的键只看 base

    def test_version_numbers_do_not_change_keys(self):
        a = FR.file_keys("m.json", [{"block": {"ours": [], "base": [], "theirs": ['"version": "1.5.29"']}}])
        b = FR.file_keys("m.json", [{"block": {"ours": [], "base": [], "theirs": ['"version": "1.5.31"']}}])
        self.assertEqual(a, b)


class RecipeTests(unittest.TestCase):
    BLOCK = {"ours": ['  "a": 1,', '  "version": "9.9.9",'], "base": ['  "a": 0,'], "theirs": ['  "version": "1.5.29",']}

    def test_each_recipe_shape(self):
        b = self.BLOCK
        self.assertEqual(FR.apply_recipe("theirs", {}, b), b["theirs"])
        self.assertEqual(FR.apply_recipe("ours", {}, b), b["ours"])
        self.assertEqual(FR.apply_recipe("both", {}, b), b["ours"] + b["theirs"])
        self.assertEqual(FR.apply_recipe("both_reverse", {}, b), b["theirs"] + b["ours"])
        self.assertEqual(FR.apply_recipe("delete", {}, b), [])
        self.assertEqual(FR.apply_recipe("version_ours", {}, b), ['  "version": "9.9.9",'])
        self.assertEqual(FR.apply_recipe("ours_redirect", {}, {"ours": ["see https://github.com/ByteRax/zcode-token-usage-statusbar/blob/main/README.md"],
                                                                "base": [], "theirs": []}),
                         ["see https://github.com/neoblackxt/zcode-token-usage-statusbar/blob/clean/README.md"])
        self.assertEqual(FR.apply_recipe("literal", {"lines": ["hand", "made"]}, b), ["hand", "made"])
        self.assertTrue(FR.version_only({"ours": ['"version": "2"'], "base": [], "theirs": ['"version": "1"']}))
        self.assertFalse(FR.version_only(self.BLOCK))

    def test_infer_recipe_recognises_each_shape_and_falls_back_to_literal(self):
        b = self.BLOCK
        for name in ("theirs", "ours", "both", "both_reverse", "version_ours", "delete"):
            self.assertEqual(FR.infer_recipe(b, FR.apply_recipe(name, {}, b)), (name, None), name)
        self.assertEqual(FR.infer_recipe(b, ["hand", "made"]), ("literal", ["hand", "made"]))

    def test_frozen_recipes_are_the_ones_that_ignore_upstream(self):
        self.assertEqual(set(FR.FROZEN), {"theirs", "both_reverse", "delete", "literal"})
        self.assertTrue(set(FR.FROZEN) <= set(FR.RECIPES))

    def test_manifest_version_line_keeps_the_fork_number(self):
        # 版本号是分叉自己的差异（已发布过的号不复用，新号在跟进提交里改）：清单里只剩 version 行的冲突块
        # 取分叉侧。跟着上游的号走，会让分叉悄悄用掉一个上游已经发过、内容却不同的版本号
        block = {"ours": ['  "version": "1.5.38",'], "base": ['  "version": "1.5.36",'], "theirs": ['  "version": "1.5.37",']}
        for manifest in FR.MANIFESTS:
            rule = FR.manifest_auto_rule(manifest, block)
            self.assertEqual(rule["recipe"], "theirs", manifest)
            self.assertEqual(FR.apply_recipe(rule["recipe"], rule, block), ['  "version": "1.5.37",'])
        layout = {"ours": ['    "plugins/x/new.js",'], "base": ['    "plugins/x/old.js",'], "theirs": ['    "plugins/x/old.js",']}
        self.assertEqual(FR.manifest_auto_rule(FR.MANIFESTS[0], layout)["recipe"], "ours", "packageLayout 条目以新基点为准")
        mixed = {"ours": ['  "version": "1.5.38",', '  "description": "upstream",'],
                 "base": ['  "version": "1.5.36",', '  "description": "upstream",'],
                 "theirs": ['  "version": "1.5.37",', '  "description": "fork",']}
        self.assertIsNone(FR.manifest_auto_rule(FR.MANIFESTS[0], mixed), "不止 version 行的块留给缓存或人工")
        self.assertIsNone(FR.manifest_auto_rule("marketplace.json", block), "自动规则只管两份插件清单")

    def test_cache_entries_recorded_on_an_older_base_stop_when_the_real_upstream_side_differs(self):
        # 演练专属的冲突（旧基点还没有那一段内容，只能整块取分叉侧才能走完）：条目必须标成「上游侧一变就停下」，
        # 否则真重放时会悄悄用分叉的旧块盖掉上游的新内容
        cache = json.loads((ROOT / "scripts" / "fork_rebase_resolutions.json").read_text(encoding="utf-8"))
        rehearsals = [e for e in cache["entries"] if (e.get("note") or "").startswith("演练专属冲突")]
        self.assertTrue(rehearsals, "缓存里应有演练专属冲突的条目（没有时同步改这条用例）")
        for entry in rehearsals:
            self.assertIn(entry["recipe"], FR.FROZEN, entry)
            self.assertIs(entry["trust_upstream_change"], False, entry)


class AlignResolvedTests(unittest.TestCase):
    ITEMS = [{"text": ["head", ""]},
             {"block": {"ours": ["U1"], "base": ["B1"], "theirs": ["T1"]}},
             {"text": ["", "mid", ""]},
             {"block": {"ours": [], "base": ["B2"], "theirs": []}},
             {"text": ["", "tail"]}]

    def test_regions_are_recovered_when_context_is_intact(self):
        regions = FR.align_resolved(self.ITEMS, ["head", "", "resolved one", "more", "", "mid", "", "", "tail"])
        self.assertEqual(regions, {1: ["resolved one", "more"], 3: []})

    def test_edited_context_lines_are_not_attributed_to_a_block(self):
        # 块外的上下文行被人工改过时无法区分「块的内容」和「改过的上下文」：宁可整文件不记录
        self.assertEqual(FR.align_resolved(self.ITEMS, ["head", "", "resolved one", "", "mid-edited", "", "", "tail"]), {})

    def test_result_that_repeats_its_context_is_refused(self):
        # 块 1 的解决结果以一份完整的后文开头：终点会定早一步 → 对齐存疑，整个文件不记录
        # 布局：块 1 结果为空；块 3 的结果是它自己后文（"", "tail"）的一份拷贝加一行 → 后文会在结果里先命中，终点早两行
        self.assertEqual(FR.align_resolved(self.ITEMS, ["head", "", "", "mid", "", "", "tail", "y", "", "tail"]), {})
        # 对照：块 3 的结果不以整段后文开头时正常定位
        self.assertEqual(FR.align_resolved(self.ITEMS, ["head", "", "", "mid", "", "y", "", "tail"]), {1: [], 3: ["y"]})

    def test_block_without_any_context_is_refused(self):
        self.assertEqual(FR.align_resolved([{"block": {"ours": ["a"], "base": ["b"], "theirs": ["c"]}}], ["z"]), {})

    def test_missing_context_returns_only_the_certain_part(self):
        self.assertEqual(FR.align_resolved(self.ITEMS, ["head", "", "x"]), {})


class CacheFileTests(unittest.TestCase):
    def test_cache_file_is_well_formed(self):
        cache = json.loads((ROOT / "scripts" / "fork_rebase_resolutions.json").read_text(encoding="utf-8"))
        self.assertEqual(cache["version"], 1)
        seen = set()
        for entry in cache["entries"]:
            self.assertIn(entry["recipe"], FR.RECIPES, entry)
            for key in ("file", "key", "recipe", "ours_sha", "recorded", "recorded_from"):
                self.assertTrue(entry.get(key), (key, entry))
            self.assertIn("sample", entry)                     # 只含空行的块 sample 可以是空串
            self.assertRegex(entry["key"], r"^[0-9a-f]{40}$")
            self.assertNotIn((entry["file"], entry["key"]), seen)
            seen.add((entry["file"], entry["key"]))
            if entry["recipe"] == "literal":
                self.assertIsInstance(entry["lines"], list)
            if entry["recipe"] in FR.FROZEN:
                self.assertIsInstance(entry["trust_upstream_change"], bool)

    def test_guards_still_match_the_tree(self):
        for path, pattern, desc in FR.GUARDS:
            text = (ROOT / path).read_text(encoding="utf-8")
            self.assertTrue(any(FR.re.search(pattern, line) for line in text.split(NL)), "%s（%s）" % (desc, path))


class BinaryFileTests(unittest.TestCase):
    """体检要能过二进制文件（截图等）：解码不了的不当文本读，同名文件按原始字节比。"""

    def test_undecodable_bytes_are_not_text(self):
        self.assertIsNone(FR.text_if_decodable(b"\x00\xff\x9d"))
        self.assertEqual(FR.text_if_decodable("a\r\nb\n".encode("utf-8")), ["a", "b", ""])
        self.assertIsNone(FR.text_if_decodable(None))

    def test_file_same_compares_binary_by_bytes(self):
        store = {("pre", "a.webp"): b"\xff\xd8\xff\xe0", ("head", "a.webp"): b"\xff\xd8\xff\xe0",
                 ("pre", "b.webp"): b"\xff\xd8", ("head", "b.webp"): b"\xff\xd9",
                 ("pre", "t.js"): b"x\n", ("head", "t.js"): b"y\n"}
        orig = FR.git

        def fake_git(*args, check=True, binary=False):
            rev, path = args[1].split(":", 1)
            data = store.get((rev, path))
            return (0, data) if data is not None else (128, b"")
        FR.git = fake_git
        try:
            self.assertTrue(FR.file_same("pre", "head", "a.webp"), "same bytes")
            self.assertFalse(FR.file_same("pre", "head", "b.webp"), "different bytes")
            self.assertFalse(FR.file_same("pre", "head", "t.js"), "text differs by lines")
            self.assertTrue(FR.file_same("pre", "head", "missing"), "missing on both sides counts as same, as before")
        finally:
            FR.git = orig

    def test_staged_marks_tolerates_undecodable_files(self):
        """停点收尾时的冲突标记扫描（已暂存文件）同样要能过二进制：一次停点里自动解决掉的文件与随后
        `git add -u` 带进来的截图混在一起时，解码不了的直接跳过，只报真正带标记的文本文件。"""
        store = {"a.webp": b"RIFF\x00\x00\x00\x00WEBPVP8 \x9d", "b.js": ["x", "<<<<<<< HEAD", "y"], "c.js": ["ok"]}
        orig = FR.git

        def fake_git(*args, check=True, binary=False):
            if args[:2] == ("diff", "--cached"):
                return (0, "a.webp\nb.js\nc.js\n")
            if args[0] == "show" and args[1].startswith(":"):
                data = store[args[1][1:]]
                return (0, data if isinstance(data, bytes) else "\n".join(data).encode("utf-8"))
            raise AssertionError("unexpected git call: %r" % (args,))
        FR.git = fake_git
        try:
            self.assertEqual(FR.staged_marks(), ["b.js"])
        finally:
            FR.git = orig


class HookHandlerTests(unittest.TestCase):
    OURS = ["def run_hook():", "    sync_runtime()", "    _install_overlay()", "    _revive_orphan_pending()", "", "", "def sync_runtime():", "    pass"]
    THEIRS = ["def run_hook():", "    # clean 分叉", "    sync_runtime()", "", "", "def sync_runtime():", "    pass"]

    def items(self, theirs_hook):
        return [{"text": ["def run_hook():", "    # clean 分叉", "    sync_runtime()"]},
                {"block": {"ours": ["    _install_overlay()", "    _revive_orphan_pending()"], "base": ["    _install_overlay()"], "theirs": []}},
                {"text": ["", "", "def sync_runtime():", "    pass"]}]

    def test_replaces_the_whole_function_with_the_fork_version(self):
        report = []
        lines = FR.handle_hook(self.items(self.THEIRS), self.THEIRS, report)
        self.assertEqual(lines, ["def run_hook():", "    # clean 分叉", "    sync_runtime()", "", "", "def sync_runtime():", "    pass"])
        self.assertIn("处理器 run_hook", report[0])

    def test_upstream_interface_drift_stops_for_a_human(self):
        theirs = ["def run_hook():", "    _host_adapted(pi)", "", "def run_hook_helper():", "    pass"]
        with self.assertRaises(FR.Stop) as caught:
            FR.handle_hook(self.items(theirs), theirs, [])
        self.assertIn("_host_adapted", str(caught.exception))

    def test_fork_hook_that_installs_is_refused(self):
        theirs = ["def run_hook():", "    sync_runtime()", "    _install_overlay()", "", "def sync_runtime():", "    pass", "",
                  "def _install_overlay():", "    pass"]
        with self.assertRaises(FR.Stop):
            FR.handle_hook(self.items(theirs), theirs, [])

    def test_conflict_outside_the_function_is_not_handleable(self):
        items = self.items(self.THEIRS) + [{"block": {"ours": ["x"], "base": [], "theirs": ["y"]}}]
        self.assertIsNone(FR.handle_hook(items, self.THEIRS, []))


README_U0 = "# R" + NL + NL + "## 安装" + NL + NL + "复制下面这段话发给 ZCode：" + NL + NL + "> - 国内源需要 Git。" + NL
README_F = "# R" + NL + NL + "## 安装" + NL + NL + "复制下面这段话发给 ZCode。clean 分叉只有 GitHub 这一个来源。" + NL + NL + "> - 地址里的 #plugin-releases 不能删。" + NL
README_U1 = "# R" + NL + NL + "## 安装" + NL + NL + "本项目通过技能安装。" + NL + NL + "复制下面这段话发给 ZCode（旧法）：" + NL + NL + "> - 国内镜像需要 Git。" + NL
README_U2 = README_U1.replace("国内镜像需要 Git。", "国内镜像需要 Git（v2）。")
SETTINGS_U0 = '  settingRow(L("费用", "默认开启。每 12 小时同步。")) +' + NL
SETTINGS_F = SETTINGS_U0.replace("默认开启。", "默认开启。clean 分叉联网同步缺省关。")
SETTINGS_U1 = SETTINGS_U0.replace("默认开启。", "默认开启（USD×汇率）。").replace("12 小时", "24 小时")
HOOK_U0 = "def run_hook():" + NL + "    sync_runtime()" + NL + "    _install_overlay()" + NL + NL + NL + "def sync_runtime():" + NL + "    pass" + NL + NL + NL + "def _install_overlay():" + NL + "    pass" + NL
HOOK_F = "def run_hook():" + NL + "    # clean 分叉：不自动安装" + NL + "    sync_runtime()" + NL + NL + NL + "def sync_runtime():" + NL + "    pass" + NL + NL + NL + "def _install_overlay():" + NL + "    pass" + NL
HOOK_U1 = HOOK_U0.replace(NL + NL + NL + "def sync_runtime", NL + "    _revive_orphan_pending()" + NL + NL + NL + "def sync_runtime").replace(
    NL + "    pass" + NL, NL + "    pass" + NL + NL + NL + "def _revive_orphan_pending():" + NL + "    pass" + NL)
AGENTS_U0 = "# 指南" + NL + NL + "## 0. 总则" + NL + NL + "上游总则。" + NL + NL + "## 1. 定位" + NL + NL + "上游定位。" + NL
AGENTS_F = "# 指南" + NL + NL + "## 0. 总则" + NL + NL + "上游总则。" + NL + NL + "## 分叉最高原则" + NL + NL + "零入侵。" + NL + NL + "## 1. 定位（分叉）" + NL + NL + "分叉定位。" + NL
AGENTS_U1 = "# 指南" + NL + NL + "## 0. 总则" + NL + NL + "上游总则（v2）。" + NL + NL + "## 2. 代码地图" + NL + NL + "模块表。" + NL + NL + "## 1. 定位" + NL + NL + "上游定位（v2）。" + NL


class EndToEndTests(unittest.TestCase):
    """临时仓库：上游 main（U0→U1→U2），分叉 fork 三个提交。第一次 rebase 记录解法，第二次全部命中缓存。"""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="fork-rebase-test-"))
        self.addCleanup(lambda: subprocess.run(["cmd", "/c", "rmdir", "/s", "/q", self.root], capture_output=True)
                        if os.name == "nt" else subprocess.run(["rm", "-rf", self.root], capture_output=True))
        self.git("init", "-q")
        self.git("config", "user.name", "t")
        self.git("config", "user.email", "t@t")
        self.put("README.md", README_U0)
        self.put("settings.js", SETTINGS_U0)
        self.put("plugins/zcode-token-usage-statusbar/overlay_install.py", HOOK_U0)
        self.put("AGENTS.md", AGENTS_U0)
        self.put(".zcode/rules/tests.md", "rules" + NL)
        self.commit("U0")
        self.git("branch", "-m", "main")
        self.u0 = self.git("rev-parse", "HEAD").strip()
        self.git("checkout", "-q", "-b", "fork")
        self.put("README.md", README_F)
        self.put("settings.js", SETTINGS_F)
        self.put(".zcode/rules/tests.md", "rules (fork edit)" + NL)
        self.commit("F1 fork docs+settings")
        self.put("plugins/zcode-token-usage-statusbar/overlay_install.py", HOOK_F)
        self.commit("F2 fork hook")
        self.put("AGENTS.md", AGENTS_F)
        self.put(".zcode/skills/zusage-maintainer-reference/BASE", self.u0 + NL)
        self.commit("F3 fork agents split")
        self.git("checkout", "-q", "main")
        self.put("README.md", README_U1)
        self.put("settings.js", SETTINGS_U1)
        self.put("plugins/zcode-token-usage-statusbar/overlay_install.py", HOOK_U1)
        self.put("AGENTS.md", AGENTS_U1)
        self.put(".zcode/rules/tests.md", "rules (upstream edit)" + NL)
        self.commit("U1")
        self.git("checkout", "-q", "fork")

    def git(self, *args):
        r = subprocess.run(["git", "-C", self.root] + list(args), capture_output=True)
        self.assertEqual(r.returncode, 0, (r.stdout + r.stderr).decode("utf-8", "replace"))
        return r.stdout.decode("utf-8", "replace")

    def put(self, path, text):
        p = self.root / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))

    def commit(self, msg):
        self.git("add", "-A")
        self.git("commit", "-q", "-m", msg)

    def tool(self, *args):
        r = subprocess.run([sys.executable, "-B", str(TOOL), "--repo", str(self.root)] + list(args), capture_output=True)
        return r.returncode, (r.stdout + r.stderr).decode("utf-8", "replace").replace("\r\n", NL)

    def resolve_with_fork_side(self, name="README.md"):
        out, side = [], None
        for line in (self.root / name).read_text(encoding="utf-8").split(NL):
            if line.startswith("<<<<<<< "):
                side = "ours"
            elif line.startswith("||||||| "):
                side = "base"
            elif line == "=======":
                side = "theirs"
            elif line.startswith(">>>>>>> "):
                side = None
            elif side in (None, "theirs"):
                out.append(line)
        self.put(name, NL.join(out))

    def test_first_rebase_records_then_second_rebase_hits_the_cache(self):
        rc, out = self.tool("--start", "main")
        self.assertEqual(rc, 1, out)
        self.assertIn("没见过的冲突：README.md", out)
        self.assertIn(".zcode/rules/tests.md（UU）→ 删除态", out)
        self.assertNotIn("没见过的冲突：settings.js", out)
        self.assertIn("字符级自动合成 1", out)          # 上游改了同一行的另一处 → 字符级自动合成

        self.resolve_with_fork_side()
        rc, cont = self.tool("--continue")
        self.assertEqual(rc, 0, cont)
        out = cont
        self.assertIn("记录解法 README.md", out)
        self.assertIn("缓存：2 条解法已写入 scripts/fork_rebase_resolutions.json（未暂存）", cont)
        self.assertIn("处理器 run_hook", out)
        self.assertIn("处理器 agents_md", out)
        self.assertIn("上游新增二级章节「## 2. 代码地图」未并入", out)
        self.assertEqual((self.root / "AGENTS.md").read_text(encoding="utf-8"),
                         "# 指南" + NL + NL + "## 0. 总则" + NL + NL + "上游总则（v2）。" + NL + NL + "## 分叉最高原则" + NL + NL
                         + "零入侵。" + NL + NL + "## 1. 定位（分叉）" + NL + NL + "分叉定位。" + NL)
        hook = (self.root / "plugins/zcode-token-usage-statusbar/overlay_install.py").read_text(encoding="utf-8")
        self.assertEqual(hook.split(NL)[:3], HOOK_F.split(NL)[:3])            # run_hook 整个函数是分叉版本
        self.assertIn("def _revive_orphan_pending():", hook)                 # 函数外的上游内容原样保留
        self.assertFalse((self.root / ".zcode/rules/tests.md").exists())
        self.assertIn("clean 分叉联网同步缺省关", (self.root / "settings.js").read_text(encoding="utf-8"))
        self.assertIn("24 小时", (self.root / "settings.js").read_text(encoding="utf-8"))
        cache = json.loads((self.root / "scripts" / "fork_rebase_resolutions.json").read_text(encoding="utf-8"))
        self.assertEqual(sorted(e["recipe"] for e in cache["entries"]), ["theirs", "theirs"])
        self.assertTrue(all(e["trust_upstream_change"] for e in cache["entries"]))
        rc, out = self.tool("--check")
        self.assertEqual(rc, 0, out)
        self.assertIn("新提交 3 个；含冲突标记的 0 处", out)

        # 维护者把缓存随跟进提交入库，然后上游再进一步：同样的分叉块再冲一次，命中缓存
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "follow-up: cache")
        self.git("checkout", "-q", "main")
        self.put("README.md", README_U2)
        self.commit("U2")
        self.git("checkout", "-q", "fork")
        rc, out = self.tool("--start", "main")          # --start 之后同一次调用里就把循环跑完了
        self.assertEqual(rc, 0, out)
        self.assertIn("没见过的冲突 0 处", out)
        self.assertIn("缓存命中 1", out)                                   # 另一块这次没冲起来，git 自己合掉了
        self.assertEqual(out.count("上游侧已变：文档类放行，请复核"), 1)   # 只有一块的上游侧在 U2 里又改了
        self.assertIn("> - 地址里的 #plugin-releases 不能删。", (self.root / "README.md").read_text(encoding="utf-8"))

    def test_frozen_recipe_on_code_stops_when_upstream_side_changed(self):
        # 预置一个 settings.js 的「冻结上游」解法条目（theirs，代码类 trust=false），ours_sha 与实际不符
        entry = {"file": "settings.js", "recipe": "theirs", "lines": None, "sample": SETTINGS_F.strip(), "ours_sha": "0" * 40,
                 "recorded": "2026-12-03", "recorded_from": "test", "uses": 0, "trust_upstream_change": False, "note": ""}
        entry["key"] = FR.file_keys("settings.js", [{"block": {"ours": [SETTINGS_U1.rstrip(NL)], "base": [SETTINGS_U0.rstrip(NL)],
                                                           "theirs": [SETTINGS_F.rstrip(NL)]}}])[0]
        self.git("checkout", "-q", "main")                 # 缓存文件随上游基点进入工作区，F1 停点时就能读到
        self.put("scripts/fork_rebase_resolutions.json", json.dumps({"version": 1, "note": "", "entries": [entry]}, ensure_ascii=False) + NL)
        self.commit("U1b cache")
        self.git("checkout", "-q", "fork")
        rc, out = self.tool("--start", "main")
        self.assertEqual(rc, 1, out)
        self.assertTrue((self.root / "scripts" / "fork_rebase_resolutions.json").exists(), "缓存文件应随分叉提交进入工作区")
        self.assertIn("代码类条目停下待人工", out)
        self.assertIn("settings.js 还有 1 个块解决不了", out)
        self.resolve_with_fork_side()
        self.resolve_with_fork_side("settings.js")
        # 人工把 settings.js 也按分叉侧解决，并把条目改成信任上游变化：下一次应直接放行
        rc, out = self.tool("--continue")
        self.assertEqual(rc, 0, out)
        self.assertIn("settings.js :: " + SETTINGS_F.strip()[:20], out)      # 人工结果被记录成解法
        self.assertEqual((self.root / "scripts" / "fork_rebase_resolutions.json").read_text(encoding="utf-8").count('"recipe": "theirs"'), 3)


if __name__ == "__main__":
    unittest.main()
