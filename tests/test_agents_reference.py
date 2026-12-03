# -*- coding: utf-8 -*-
"""AGENTS.md 拆分（2026-12-02）的契约。

宿主每会话自动加载 AGENTS.md（上限 100KB）。分叉的硬约束与本机工作纪律留在 AGENTS.md，上游 AGENTS.md
里的参考型章节（代码地图、行为契约、按改动范围选测试的对照表）逐字镜像到 skill
`.zcode/skills/zusage-maintainer-reference/references/`。这里守四件事：体积不越线、硬约束没被拆走、
镜像与基点逐字一致、抽取器本身可靠（改名/缺章节会失败而不是静默少文件）。
"""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from tests.helpers.py_test_support import load_module  # noqa: E402

SYNC = load_module("agents_reference_sync_under_test", ROOT / "scripts" / "agents_reference_sync.py")
AGENTS = ROOT / "AGENTS.md"
SKILL = ROOT / ".zcode" / "skills" / "zusage-maintainer-reference"
HOST_LIMIT = 100000     # 宿主上限（AGENTS.md §0）
WARN_AT = 95000         # 到这里就红：留出一个上游发版的余量，继续拆而不是等越线
MIRRORED_HEADINGS = [heading for heading, _name in SYNC.SECTIONS] + [SYNC.TABLE_HEADER]
# 拆分时明确留下的硬约束（每条都是一句不许破的规矩；被删或被挪走应当红）
HARD_CONSTRAINTS = (
    "## 分叉最高原则：上下文零入侵（不可协商）",
    "**rebase 纪律**",
    "- **自动行为缺省关（分叉守卫，八项）**",
    "## 5. 必须保持的行为契约（分叉硬约束）",
    "不自动安装、不补桥、不写任何客户端文件",
    "本仓不定义、不输出、不记账",
    "`run_hook()` 与 SessionStart 永不触碰",
    "`quotaPushBase()` 取基帧",
    "孤儿单文件分支",            # tests/test_plugin_package 也查
)


class AgentsReferenceTests(unittest.TestCase):
    def test_agents_md_stays_under_host_limit(self):
        size = AGENTS.stat().st_size
        self.assertLessEqual(size, HOST_LIMIT, "AGENTS.md 越过宿主 100KB 上限，宿主可能不再加载它")
        self.assertLessEqual(size, WARN_AT, "AGENTS.md 到 95KB：把参考内容继续拆进 skill，不要删硬约束")

    def test_hard_constraints_stay_in_agents_md(self):
        text = AGENTS.read_text(encoding="utf-8")
        for needle in HARD_CONSTRAINTS:
            self.assertIn(needle, text, needle)
        self.assertNotIn("\r", text)

    def test_mirrored_sections_are_not_in_agents_md(self):
        text = AGENTS.read_text(encoding="utf-8")
        for heading in MIRRORED_HEADINGS:
            self.assertNotIn(heading, text, "镜像章节不该留在 AGENTS.md：" + heading)
        for _heading, name in SYNC.SECTIONS:
            self.assertIn(name, text, "AGENTS.md §2 的入口表要指到 " + name)

    def test_reference_files_match_the_recorded_base(self):
        _sha, files, bad = SYNC.check()
        self.assertEqual(bad, [], "镜像与 BASE 不一致：rebase 后要重跑 --source，生成文件不能手改")
        self.assertEqual(sorted(p.name for p in (SKILL / "references").glob("*.md")), sorted(files))

    def test_skill_entry_lists_every_reference_file(self):
        skill = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("name: zusage-maintainer-reference\n", skill)
        self.assertRegex(skill, r'(?m)^description: "?.{40,}')
        for _heading, name in SYNC.SECTIONS:
            self.assertIn(name, skill)

    def test_render_mirrors_sections_and_rewrites_rules_links(self):
        text = "\n".join([
            "# 项目维护指南", "", "## 2. 代码地图与调用边界", "", "正文见 [.zcode/rules/quota.md](.zcode/rules/quota.md) §4。",
            "[细则](../../.zcode/rules/overlay-ui.md#9-范围) 与 [tests.md](.zcode/rules/tests.md)", "",
            "## 5. 必须保持的行为契约", "", "### 统计与速率", "", "- 口径", "", "### 套餐额度", "- 额度", "", "## 6. 测试与验证", "",
            "| 改动范围 | 验证选择（文件位于 `tests/`） |", "|---|---|", "| 浮层 | `overlay-*.test.cjs` |", "",
            "后文", "",
        ])
        # 其余映射章节补成空壳（前三个与对照表已在上面），让 render 能跑完整张映射
        for heading, _name in SYNC.SECTIONS[3:]:
            text = text.replace("## 6. 测试与验证", heading + "\n- x\n\n## 6. 测试与验证")
        files = SYNC.render(text)
        code_map = files["code-map.md"]
        self.assertTrue(code_map.startswith("<!-- 生成文件："), code_map[:40])
        self.assertIn("## 2. 代码地图与调用边界", code_map)
        self.assertNotIn("### 统计与速率", code_map, "章节到下一个同级或更高级标题为止")
        self.assertIn("上游副本 `.zcode/rules/quota.md` §4。", code_map)
        self.assertIn("上游副本 `.zcode/rules/overlay-ui.md`（锚点 `#9-范围`） 与 上游副本 `.zcode/rules/tests.md`", code_map)
        self.assertNotIn("](.zcode/rules/", code_map)
        self.assertEqual(files["contracts-stats-rate.md"].count("\n- 口径\n"), 1)
        self.assertIn("额度", files["contracts-quota.md"])
        self.assertIn("| 浮层 | `overlay-*.test.cjs` |", files["test-selection.md"])
        self.assertNotIn("后文", files["test-selection.md"])
        self.assertEqual(sorted(files), sorted(name for _h, name in SYNC.SECTIONS) + [SYNC.TABLE_FILE])

    def test_render_fails_loudly_when_upstream_moves_a_section(self):
        base = "\n".join(["# 项目维护指南", ""] + [heading + "\n\n- x\n\n" for heading, _name in SYNC.SECTIONS]
                         + ["| 改动范围 | 验证选择 |", "|---|---|", "| a | b |"])
        with self.assertRaises(SYNC.SyncError):
            SYNC.render(base.replace("### 套餐额度", "### 额度（改名）"))
        with self.assertRaises(SYNC.SyncError):
            SYNC.render(base + "\n### 套餐额度\n- 重复标题\n")
        with self.assertRaises(SYNC.SyncError):
            SYNC.render(base.replace("| 改动范围 | 验证选择 |", "| 改动范围→验证 |"))


if __name__ == "__main__":
    unittest.main()
