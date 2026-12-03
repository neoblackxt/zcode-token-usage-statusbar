# -*- coding: utf-8 -*-
"""Zero-Patch 纯原生降级模式：SessionStart 在该模式下的输出契约、体检的
「原生链路」一组检查与 [INFO] 运行模式结论行、无运行目录配置时 usage_mcp.py 的 stdio 契约。
clean 分叉：上游的「SessionStart 一次性运行模式说明」（写 additionalContext 并下达模型转述指令）
按分叉最高原则 1、2 裁掉——ZeroPatchHintTests 反转为「任何场景恒不注入、不记账」；体检与 MCP 两部分
照上游。
HOME、运行目录、归档与宿主存储全部是临时夹具，不读真机安装、不写用户目录。"""
import ast
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

from tests.helpers.py_test_support import load_module, make_asar

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "plugins" / "zcode-token-usage-statusbar"
HOOK = PLUGIN / "hooks" / "session-start.py"
NOTICE = "Zero-Patch 纯原生模式"
INFO_LINE = "  [INFO] 运行模式：Zero-Patch 纯原生模式（原生扩展 / CLI / MCP 就绪）"
# 原生链路的全部文件：上下文扩展（manifest 声明 + 入口 + 四个视图页面，含市场行情与会话资源中心）、MCP、三份命令
NATIVE_FILES = (".zcode-plugin/plugin.json", ".claude-plugin/plugin.json", ".mcp.json", "extension-main.cjs",
                "extension-view-insights.js", "extension-view-context.js", "extension-view-market.js",
                "extension-view-assets.js", "usage_mcp.py",
                "commands/usage.md", "commands/context.md", "commands/zusage-doctor.md")
NO_WINDOW = 0x08000000 if os.name == "nt" else 0

INSTALLER = load_module("zero_patch_overlay_install", PLUGIN / "overlay_install.py")
PLUGIN_ASAR = load_module("zero_patch_patch_install", PLUGIN / "patch_install.py")


def windows_env(**extra):
    """隔离环境：HOME / USERPROFILE 指向临时目录，不带宿主与插件的接缝变量。"""
    environment = {"HOME": str(extra.pop("home")), "USERPROFILE": None, "PYTHONDONTWRITEBYTECODE": "1",
                   "PYTHONUTF8": "1", "PATH": os.environ.get("PATH", "")}
    environment["USERPROFILE"] = environment["HOME"]
    for name in ("SystemRoot", "TEMP", "TMP"):
        if os.name == "nt" and name in os.environ:
            environment[name] = os.environ[name]
    environment.update(extra)
    return environment


def copy_native_plugin(root):
    """只带原生链路文件的插件副本（没有运行目录那一套文件）。"""
    for name in NATIVE_FILES:
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(PLUGIN / name, target)
    return root


class IsolatedTestCase(unittest.TestCase):
    def patch(self, patcher):
        result = patcher.start()
        self.addCleanup(patcher.stop)
        return result


class ZeroPatchHintTests(IsolatedTestCase):
    """SessionStart 在 Zero-Patch 模式下的输出——clean 分叉反转。

    上游：hook 在 Zero-Patch 且原生链路就绪时输出一次运行模式说明，经 hookSpecificOutput.
    additionalContext 下达「在下一条最终回复正文第一行用引用块转述」的指令。分叉最高原则 1、2
    禁止任何上下文注入与模型转述指令，本仓不定义那段文本、不输出、不记账（不写 nudge marker）。
    运行模式只经 /zusage-doctor 的 [INFO] 行呈现（见 ZeroPatchDoctorTests）。

    下面每个用例都跑真实 hook 入口（session-start.py 的 main()，不是 run_hook 替身），
    断言 stdout 只有协议 JSON、任何场景都不出现 hookSpecificOutput。"""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="zusage-zero-patch-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.home = self.root / "home"
        self.runtime = self.root / "runtime"      # 没有注入链：不带 config.json / inject-main.cjs
        self.asar = self.root / "client" / "resources" / "app.asar"
        self.home.mkdir()
        self.runtime.mkdir()
        self.asar.parent.mkdir(parents=True)
        self.patch(mock.patch.dict(os.environ, windows_env(
            home=self.home, ZUSAGE_PLUGIN_RUNTIME=str(self.runtime), ZUSAGE_PLUGIN_ASAR=str(self.asar),
            ZCODE_SESSION_ID="sess_zero_patch"), clear=True))
        self.patch(mock.patch.object(sys, "path", list(sys.path)))
        self.installer = load_module("zero_patch_installer", PLUGIN / "overlay_install.py")
        self.notice = load_module("zero_patch_restart_notice", PLUGIN / "restart_notice.py")
        self.pi = load_module("zero_patch_patch_install", PLUGIN / "patch_install.py")
        self.hook = load_module("zero_patch_session_start", HOOK)
        self.updater = mock.Mock(spec=["start_auto_update"])
        self.rate = mock.Mock(spec=["write_session_state"])
        self.patch(mock.patch.dict(sys.modules, {"overlay_install": self.installer, "restart_notice": self.notice,
                                                 "plugin_auto_update": self.updater, "token_rate": self.rate}))
        self.patch(mock.patch.object(self.installer, "load_patch_install", return_value=self.pi))
        self.sync = self.patch(mock.patch.object(self.installer, "sync_runtime", return_value={"changed": []}))
        self.install = self.patch(mock.patch.object(self.pi, "install", return_value=False))
        self.patch(mock.patch.object(self.pi, "supplement_patches", return_value={
            "archive": {"status": "present"}, "relay": {"status": "present"}, "bridge": {"status": "present"}}))
        self.pi.set_runtime(self.runtime)
        self.pi.set_target(self.asar)
        self.optout = self.runtime / ".plugin-overlay-optout"
        self.nudge = self.runtime / ".plugin-overlay-nudge"
        self.make_asar()

    def make_asar(self, injected=False):
        entry = b"official;" + (self.pi.INJECT_LINE.encode("utf-8") if injected else b"")
        make_asar(self.asar, entry=entry)

    def invoke(self, record_expected=True):
        """跑一次 hook 入口（真入口函数，不是 run_hook 替身）；返回 (输出, stderr)。"""
        stdout, stderr = io.StringIO(), io.StringIO()
        with mock.patch.object(sys, "stdin", io.StringIO('{"source": "startup"}')), \
                contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            self.hook.main()
        output = json.loads(stdout.getvalue())
        self.assertEqual(stdout.getvalue(), json.dumps(output, ensure_ascii=False) + "\n", "stdout 只有 hook 协议 JSON")
        self.assertIsNot(output.get("continue"), False)
        self.assertNotEqual(output.get("decision"), "block")
        self.assertEqual(list(self.home.iterdir()), [], "不往家目录写东西")
        if record_expected:   # 其它宿主在写诊断记录之前就已静默返回
            record = self.runtime / "plugin-session-start.json"
            self.assertEqual(json.loads(record.read_text(encoding="utf-8"))["result"], output)
        return output, stderr.getvalue()

    def assert_no_injection(self, output, errors):
        """分叉契约：任何场景下 hook 都不向模型上下文注入文字。"""
        self.assertTrue(output.get("suppressOutput"))
        self.assertNotIn("hookSpecificOutput", output, "hook 恒不输出 hookSpecificOutput / additionalContext")
        rendered = json.dumps(output, ensure_ascii=False)
        for banned in (NOTICE, "引用块", "回复正文", "additionalContext"):
            self.assertNotIn(banned, rendered, banned)
        self.assertNotIn(NOTICE, errors, "运行模式说明不进 stderr")
        if isinstance(self.installer.LAST_DIAG, dict):     # hook 跑过后是 dict；静默早退路径仍是 None
            self.assertNotIn("zeroPatch", self.installer.LAST_DIAG, "分叉不记「已提示」诊断位")

    def assert_silent(self, output, errors):
        self.assertEqual(output, {"suppressOutput": True})
        self.assert_no_injection(output, errors)

    def test_zero_patch_context_text_is_not_defined_in_the_fork(self):
        """上游的模型转述指令常量与提示判定函数都不得回来。按 AST 查代码里的名字与字符串
        （源码注释里解释「为什么不定义」时提到名字是允许的）。"""
        for name in ("ZERO_PATCH_CONTEXT", "_zero_patch_hint_due", "_injection_blocked", "_native_ready"):
            self.assertFalse(hasattr(self.installer, name), name)
        tree = ast.parse((PLUGIN / "overlay_install.py").read_text(encoding="utf-8"))
        assigned = {t.id for node in ast.walk(tree) if isinstance(node, ast.Assign)
                    for t in node.targets if isinstance(t, ast.Name)}
        for name in ("ZERO_PATCH_CONTEXT", "_zero_patch_hint_due", "_injection_blocked", "_native_ready"):
            self.assertNotIn(name, assigned, "不得再定义 " + name)
        strings = " ".join(node.value for node in ast.walk(tree)
                           if isinstance(node, ast.Constant) and isinstance(node.value, str))
        for banned in ("回复正文的第一行", "用 Markdown 引用块原样告知用户"):
            self.assertNotIn(banned, strings, "模型转述指令文本不得出现在任何字符串字面量里")
        # doctor 判读 [INFO] 行仍需要中性说明的抬头与全文
        self.assertEqual(self.installer.ZERO_PATCH_NOTICE_HEAD, "Zero-Patch 纯原生模式")
        self.assertTrue(self.installer.ZERO_PATCH_NOTICE.startswith(self.installer.ZERO_PATCH_NOTICE_HEAD))

    def test_optout_never_announces_and_never_records(self):
        """上游：optout 下首会话提示一次、同版本不再提示。分叉：连续 10 次会话启动全部静默，
        不写 nudge marker（没有「已提示过的版本」可记）。"""
        self.optout.write_text("1", encoding="utf-8")
        before = self.asar.read_bytes()
        for session in range(1, 11):
            output, errors = self.invoke()
            self.assert_silent(output, errors)
        self.assertEqual(self.asar.read_bytes(), before, "不碰客户端归档")
        self.install.assert_not_called()
        self.assertFalse(self.nudge.exists(), "分叉不记账")
        self.assertEqual(self.optout.read_text(encoding="utf-8"), "1", "豁免标记原样保留")

    def test_stale_or_foreign_nudge_marker_does_not_resurrect_the_notice(self):
        """旧版本留下的 marker（内容为 1 / 别的版本号 / 空白）不改变结论：hook 仍静默、不改写它。"""
        self.optout.write_text("1", encoding="utf-8")
        for stale in ("1", "0.0.1", "", "  \n", self.installer._plugin_version()):
            with self.subTest(marker=stale):
                self.nudge.write_text(stale, encoding="utf-8")
                for _ in range(2):
                    self.assert_silent(*self.invoke())
                self.assertEqual(self.nudge.read_text(encoding="utf-8"), stale, "marker 原样保留")

    def test_native_chain_ready_or_not_is_irrelevant_to_the_hook(self):
        """原生链路就绪与否只影响 /zusage-doctor 的 [INFO] 行；对 hook 没有区别——恒静默。"""
        self.optout.write_text("1", encoding="utf-8")
        with mock.patch.object(self.installer, "PLUGIN_ROOT", copy_native_plugin(self.root / "copy-ready")):
            self.assertTrue(all(ok for ok, _ in self.installer.native_chain().values()))
            self.assert_silent(*self.invoke())
        for missing in NATIVE_FILES[2:] + ("extension",):
            with self.subTest(missing=missing):
                root = copy_native_plugin(self.root / ("copy-" + missing.replace("/", "-")))
                if missing == "extension":
                    manifest = root / ".zcode-plugin" / "plugin.json"
                    body = json.loads(manifest.read_text(encoding="utf-8"))
                    del body["extension"]
                    manifest.write_text(json.dumps(body), encoding="utf-8")
                    (root / ".claude-plugin" / "plugin.json").write_text("{}", encoding="utf-8")
                else:
                    (root / missing).unlink()
                with mock.patch.object(self.installer, "PLUGIN_ROOT", root):
                    self.assertFalse(all(ok for ok, _ in self.installer.native_chain().values()))
                    self.assert_silent(*self.invoke())
        self.assertFalse(self.nudge.exists())

    def test_unwritable_target_without_pending_stays_silent_and_installs_nothing(self):
        """上游：目标不可写且无待替换包时，在「自动安装未完成」提醒里附一次运行模式说明。
        分叉：hook 不自动安装，也没有这条提醒——目标不可写同样静默。"""
        self.install.return_value = False
        with mock.patch.object(self.pi, "pending_tmp", side_effect=Exception("no valid pending package")), \
                mock.patch.object(self.pi, "target_writable", return_value=False):
            self.assert_silent(*self.invoke())
            self.assert_silent(*self.invoke())
        self.install.assert_not_called()
        self.assertFalse(self.nudge.exists())
        self.assertFalse(self.optout.exists(), "hook 不写豁免标记")

    def test_staged_install_or_writable_target_stays_silent(self):
        """待替换包已排定 / 受保护目录里已排定的包 / 目标可写：上游各有相应的会话提醒
        （已排定、受保护目录、自动安装未完成）；分叉的 hook 不判定待收尾状态、不给任何指引。"""
        self.install.return_value = False
        for pending, running, writable in ((None, False, True), ({"operation": "install"}, True, True),
                                            ({"operation": "install"}, True, False),
                                            ({"operation": "install"}, False, False)):
            with self.subTest(pending=bool(pending), running=running, writable=writable), \
                    mock.patch.object(self.pi, "pending_tmp",
                                      side_effect=Exception("no valid pending package") if pending is None else None,
                                      return_value=pending), \
                    mock.patch.object(self.pi, "pending_operation", return_value=(pending or {}).get("operation")), \
                    mock.patch.object(self.pi, "client_running", return_value=running), \
                    mock.patch.object(self.pi, "target_writable", return_value=writable):
                self.assert_silent(*self.invoke())
        self.install.assert_not_called()
        self.assertFalse(self.nudge.exists())

    def test_optout_failures_stay_on_stderr_and_never_inject(self):
        """故障路径：上游的异常兜底会把「自检失败」写进 systemMessage（仅 UI 展示）——这是分叉
        允许的唯一通道；任何情况下都不出现 hookSpecificOutput。"""
        self.optout.write_text("1", encoding="utf-8")
        for target in ("sync_runtime", "injected_status", "_host_build"):
            with self.subTest(target=target), mock.patch.object(
                    self.installer, target, side_effect=OSError("fixture opted-out failure")):
                output, errors = self.invoke()
                self.assert_no_injection(output, errors)
                self.assertIn("fixture opted-out failure", errors)
                self.assertFalse(self.nudge.exists())
        with mock.patch.object(self.installer, "run_hook", side_effect=RuntimeError("fixture entry denied")):
            output, errors = self.invoke()
        self.assert_no_injection(output, errors)
        self.assertIn("fixture entry denied", errors)
        self.assertEqual(list(self.runtime.glob("config.json")), [], "optout 不写 config.json")

    def test_other_host_agent_stays_silent(self):
        self.optout.write_text("1", encoding="utf-8")
        other = types.SimpleNamespace(AGENT_ZCODE="zcode", detect_agent=lambda: "workbuddy")
        with mock.patch.dict(sys.modules, {"zusage": other}):
            self.assert_silent(*self.invoke(record_expected=False))
        self.sync.assert_not_called()
        self.assertFalse(self.nudge.exists())

    def test_without_a_desktop_client_or_with_injection_in_place_stays_silent(self):
        self.optout.write_text("1", encoding="utf-8")
        self.asar.write_bytes(b"fixture unreadable asar")
        self.assert_silent(*self.invoke())
        self.assertFalse(self.nudge.exists())
        self.make_asar(injected=True)
        self.assert_silent(*self.invoke())
        self.assertFalse(self.nudge.exists())

    def test_real_hook_process_stays_silent_and_exits_zero(self):
        """真子进程走一遍入口（含解释器版本门与 UTF-8 输出钉子）：每个会话都只有一行协议 JSON，
        退出码 0，不落 nudge marker。更新器与运行目录同步换成空操作——这里只验证输出契约。"""
        self.optout.write_text("1", encoding="utf-8")
        script = ("import runpy, sys, types; sys.path.insert(0, " + repr(str(PLUGIN)) + "); import overlay_install; "
                  "overlay_install.sync_runtime = lambda runtime, target_asar=None: dict(changed=[]); "
                  "updater = types.ModuleType('plugin_auto_update'); "
                  "updater.start_auto_update = lambda *args, **kwargs: None; "
                  "sys.modules['plugin_auto_update'] = updater; "
                  "runpy.run_path(" + repr(str(HOOK)) + ", run_name='__main__')")
        environment = dict(os.environ)
        environment.pop("ZCODE_SESSION_ID", None)
        outputs = []
        for _ in range(2):
            process = subprocess.run([sys.executable, "-B", "-c", script], input='{"source": "startup"}',
                                     capture_output=True, encoding="utf-8", env=environment,
                                     cwd=str(self.home), timeout=60, creationflags=NO_WINDOW)
            self.assertEqual(process.returncode, 0, process.stdout + process.stderr)
            self.assertNotIn("\r", process.stdout)
            output = json.loads(process.stdout)
            self.assertEqual(process.stdout, json.dumps(output, ensure_ascii=False) + "\n")
            self.assertNotIn(NOTICE, process.stderr)
            outputs.append(output)
        self.assertEqual(outputs, [{"suppressOutput": True}, {"suppressOutput": True}])
        for banned in (NOTICE, "hookSpecificOutput", "additionalContext"):
            self.assertNotIn(banned, json.dumps(outputs, ensure_ascii=False))
        self.assertFalse(self.nudge.exists())
        self.assertEqual(list(self.home.iterdir()), [])



class ZeroPatchDoctorTests(IsolatedTestCase):
    """/zusage-doctor 的「原生链路」一组检查与 [INFO] 运行模式结论行。"""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="zusage-zero-doctor-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.home = self.root / "home"
        self.runtime = self.home / ".zcode" / "zcode-token-usage-statusbar"
        self.runtime.mkdir(parents=True)
        self.storage = self.root / "storage" / "cli" / "plugins"
        self.storage.mkdir(parents=True)
        self.config = self.root / "host" / "config.json"
        self.config.parent.mkdir()
        self.config.write_text(json.dumps({"plugins": {"enabledPlugins": {INSTALLER.PLUGIN_ID: True}}}),
                               encoding="utf-8")
        self.asar = self.root / "client" / "app.asar"
        self.patch(mock.patch.dict(os.environ, {
            "HOME": str(self.home), "USERPROFILE": str(self.home),
            "ZCODE_STORAGE_DIR": str(self.storage.parents[1]), "ZUSAGE_PLUGIN_HOST_CONFIG": str(self.config),
            "ZUSAGE_PLUGIN_RUNTIME": str(self.runtime), "ZUSAGE_PLUGIN_ASAR": str(self.asar),
            "ZCODE_ASAR": "", "ZUSAGE_NO_MONITOR": "1"}))
        self.patch(mock.patch.object(PLUGIN_ASAR, "client_running", return_value=False))
        bridge = mock.Mock()
        bridge._inspect_deploy.return_value = ("result", {"status": "present", "detail": "deployed"})
        self.patch(mock.patch.dict(sys.modules, {"patch_install": PLUGIN_ASAR, "renderer_bridge": bridge}))
        # 宿主登记正常（正式渠道）、运行目录已同步：报告里剩下的问题只来自归档与豁免标记
        (self.storage / "installed_plugins.json").write_text(json.dumps({"version": 1, "plugins": [
            {"id": INSTALLER.PLUGIN_ID, "name": "zcode-token-usage-statusbar",
             "marketplace": INSTALLER.MARKETPLACE_ID, "scope": "user",
             "version": INSTALLER._plugin_version(), "installPath": str(PLUGIN)}]}), encoding="utf-8")
        (self.storage / "known_marketplaces.json").write_text(json.dumps({"version": 1, "marketplaces": [
            {"id": INSTALLER.MARKETPLACE_ID, "source": {"source": "git", "ref": "plugin-releases",
                                                        "url": "https://github.com/ByteRax/x.git"}}]}),
            encoding="utf-8")
        for name in INSTALLER.RUNTIME_FILES:
            shutil.copyfile(PLUGIN / name, self.runtime / name)
        (self.runtime / "plugin-runtime.json").write_text(json.dumps(
            {"version": INSTALLER._plugin_version(), "plugin_root": str(PLUGIN)}), encoding="utf-8")
        self.loader_line = (self.runtime / "inject-main.cjs").as_uri()
        self.injected_entry = (b"console.log('official');\n;import(\"%s\").then(() => null, "
                               b"(e) => console.error(\"[zusage] load failed\", e));" % self.loader_line.encode())
        self.host_package = json.dumps({"name": "@zcode/desktop", "version": "3.19.0",
                                        "type": "module"}).encode()
        quiet = contextlib.redirect_stdout(io.StringIO())
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)

    def snapshot(self):
        """runtime / 归档目录 / 宿主存储 / 宿主配置下全部文件的名字与字节。"""
        return {name: {str(path.relative_to(base)): path.read_bytes()
                       for path in sorted(base.rglob("*")) if path.is_file()}
                for name, base in (("runtime", self.runtime), ("asar", self.root / "client"),
                                   ("storage", self.storage), ("host", self.config.parent))}

    def write_archive(self, injected):
        files = {"out/main/index.js": self.injected_entry if injected else b"console.log('official');",
                 "package.json": self.host_package}
        self.asar.parent.mkdir(parents=True, exist_ok=True)
        make_asar(self.asar, files=files)

    def run_doctor(self):
        runtime, pi = INSTALLER.resolve_paths()
        self.assertIs(pi, PLUGIN_ASAR)
        return INSTALLER.doctor(runtime, pi)

    @staticmethod
    def info_lines(report):
        return [line for line in report.splitlines() if line.lstrip().startswith("[INFO]")]

    def test_zero_patch_by_optout_with_native_ready_prints_the_info_line(self):
        self.write_archive(injected=False)
        (self.runtime / ".plugin-overlay-optout").write_text("1", encoding="utf-8")
        before = self.snapshot()
        with mock.patch.object(PLUGIN_ASAR, "target_writable", return_value=False):
            report, counts = self.run_doctor()
        after = self.snapshot()
        self.assertEqual(after, before, "体检只读：前后盘面一致")
        self.assertEqual(self.info_lines(report), [INFO_LINE])
        self.assertRegex(report, r"(?m)^原生链路$")
        for item, detail in (("上下文扩展", "入口与 4 个视图文件在位"), ("MCP", "已声明 token_usage"),
                             ("命令", "三份命令文件在位")):
            self.assertRegex(report, r"(?m)^  \[OK\] " + item + r": .*" + detail)
        # [INFO] 是中性行：三类计数就是报告里三类行的条数，汇总行不带它
        self.assertEqual(sorted(counts), ["FAIL", "OK", "WARN"])
        for level in ("OK", "WARN", "FAIL"):
            self.assertEqual(counts[level], sum(1 for line in report.splitlines()
                                                if line.startswith("  [%s] " % level)), level)
        self.assertRegex(report, r"(?m)^体检结果: OK %d / WARN %d / FAIL %d$"
                         % (counts["OK"], counts["WARN"], counts["FAIL"]))
        self.assertNotIn("INFO", report.split("体检结果:")[1].splitlines()[0])
        self.assertNotIn("Zero-Patch", "\n".join(line for line in report.splitlines()
                                                 if re.match(r"^\d+\. ", line.strip())), "不进建议动作")

    def test_unwritable_target_without_optout_prints_the_info_line(self):
        self.write_archive(injected=False)
        with mock.patch.object(PLUGIN_ASAR, "target_writable", return_value=False):
            report, _ = self.run_doctor()
        self.assertEqual(self.info_lines(report), [INFO_LINE])

    def test_optout_report_does_not_promise_auto_install(self):
        """clean 分叉：hook 不自动安装，注入行的建议动作有没有豁免都只给手动入口，不写「新建或恢复会话也会自动安装」
        （上游在未豁免时写这句；分叉里对用户是假话）。"""
        self.write_archive(injected=False)
        optout = self.runtime / ".plugin-overlay-optout"
        optout.write_text("1", encoding="utf-8")
        with mock.patch.object(PLUGIN_ASAR, "target_writable", return_value=False):
            exempt_report, _ = self.run_doctor()
        optout.unlink()
        with mock.patch.object(PLUGIN_ASAR, "target_writable", return_value=False):
            plain_report, _ = self.run_doctor()
        self.assertRegex(exempt_report, r"(?m)^  \[FAIL\] 状态条注入: 未注入（已豁免自动安装）$")
        exempt_actions = "\n".join(line.strip() for line in exempt_report.splitlines()
                                  if re.match(r"^\d+\. ", line.strip()))
        self.assertNotIn("自动安装", exempt_actions)
        self.assertIn("需要状态条时运行 /install-overlay", exempt_actions)
        self.assertRegex(plain_report, r"(?m)^  \[FAIL\] 状态条注入: 未注入$")
        plain_actions = "\n".join(line.strip() for line in plain_report.splitlines()
                                  if re.match(r"^\d+\. ", line.strip()))
        self.assertNotIn("自动安装", plain_actions)
        self.assertIn("需要状态条时运行 /install-overlay", plain_actions)

    def test_info_line_is_withheld_outside_zero_patch(self):
        self.write_archive(injected=True)
        self.assertEqual(self.info_lines(self.run_doctor()[0]), [], "注入在位：状态条模式")
        (self.runtime / ".plugin-overlay-optout").write_text("1", encoding="utf-8")
        self.assertEqual(self.info_lines(self.run_doctor()[0]), [], "豁免标记在、注入仍在位：同样是状态条模式")
        (self.runtime / ".plugin-overlay-optout").unlink()
        self.write_archive(injected=False)
        self.assertEqual(self.info_lines(self.run_doctor()[0]), [], "未注入但目标可写：不属于 Zero-Patch 模式（目标可写）")
        with mock.patch.object(PLUGIN_ASAR, "target_writable", return_value=False), \
                mock.patch.object(PLUGIN_ASAR, "pending_operation", return_value="install"):
            self.assertEqual(self.info_lines(self.run_doctor()[0]), [], "待替换安装包在等客户端退出：pending 不属于本模式")
        self.asar.unlink()
        with mock.patch.dict(os.environ), mock.patch.object(INSTALLER, "asar_candidates", return_value=[]):
            os.environ.pop("ZUSAGE_PLUGIN_ASAR", None)
            self.assertEqual(self.info_lines(self.run_doctor()[0]), [], "找不到归档：判不了运行模式")

    def test_info_line_needs_the_whole_native_chain(self):
        self.write_archive(injected=False)
        (self.runtime / ".plugin-overlay-optout").write_text("1", encoding="utf-8")
        for missing in NATIVE_FILES[2:]:   # 两份 manifest 轮流作废时自然带出「没声明」的结论，单列在后
            with self.subTest(missing=missing):
                broken = copy_native_plugin(self.root / ("broken-" + missing.replace("/", "-")))
                (broken / missing).unlink()
                with mock.patch.object(INSTALLER, "PLUGIN_ROOT", broken):
                    report, _ = self.run_doctor()
                self.assertEqual(self.info_lines(report), [], "原生链路未就绪：不给结论行")
                self.assertRegex(report, r"(?m)^  \[WARN\] (上下文扩展|MCP|命令): .*(缺失|没有)")
        for broken_manifest in ("{broken", "{}"):
            with self.subTest(manifest=broken_manifest):
                broken = copy_native_plugin(self.root / ("broken-manifest-" + str(len(broken_manifest))))
                (broken / ".zcode-plugin" / "plugin.json").write_text(broken_manifest, encoding="utf-8")
                (broken / ".claude-plugin" / "plugin.json").write_text(broken_manifest, encoding="utf-8")
                (broken / ".mcp.json").write_text(broken_manifest, encoding="utf-8")
                with mock.patch.object(INSTALLER, "PLUGIN_ROOT", broken):
                    report, _ = self.run_doctor()
                self.assertEqual(self.info_lines(report), [])
                self.assertRegex(report, r"(?m)^  \[WARN\] 上下文扩展: ")
                self.assertRegex(report, r"(?m)^  \[WARN\] MCP: ")
                self.assertRegex(report, r"(?m)^  \[OK\] 命令: 三份命令文件在位", "命令文件不看 manifest")
        # usage_mcp.py 在位但没有声明 token_usage：同样按 MCP 未就绪报 WARN
        root = copy_native_plugin(self.root / "broken-mcp-tool-name")
        (root / "usage_mcp.py").write_text("# no tool declared here\n", encoding="utf-8")
        with mock.patch.object(INSTALLER, "PLUGIN_ROOT", root):
            report, _ = self.run_doctor()
        self.assertEqual(self.info_lines(report), [])
        self.assertRegex(report, r"(?m)^  \[WARN\] MCP: usage_mcp\.py 缺失，或其中没有声明 token_usage 工具")
        self.assertRegex(report, r"(?m)^  \[OK\] 上下文扩展: manifest 已声明")
        # 原生链路缺文件时的 WARN 带修法。宿主登记看的不是 PLUGIN_ROOT（记录里的 installPath 仍指真实
        # 副本），所以「插件没有装上」这条建议在完整副本的报告里不出现，只会由原生链路那一行带出。
        def actions_of(report):
            return [re.sub(r"^\d+\. ", "", line.strip()) for line in report.splitlines()
                    if re.match(r"^\d+\. ", line.strip())]
        with mock.patch.object(INSTALLER, "PLUGIN_ROOT", copy_native_plugin(self.root / "intact-copy")):
            report, _ = self.run_doctor()
        self.assertEqual(self.info_lines(report), [INFO_LINE])
        intact = actions_of(report)
        self.assertFalse(any("插件没有装上" in text for text in intact), intact)
        broken = copy_native_plugin(self.root / "broken-usage-mcp")
        (broken / "usage_mcp.py").unlink()
        with mock.patch.object(INSTALLER, "PLUGIN_ROOT", broken):
            report, counts = self.run_doctor()
        self.assertEqual(self.info_lines(report), [])
        self.assertRegex(report, r"(?m)^  \[WARN\] MCP: usage_mcp\.py 缺失")
        actions = actions_of(report)
        self.assertTrue(actions[0].startswith("插件没有装上"), actions)
        self.assertEqual(sum("插件没有装上" in text for text in actions), 1, "同一条建议动作去重")
        self.assertEqual(actions[1:], intact, "除新增的那一条外，其余建议动作与完整副本一致")
        self.assertEqual(sorted(counts), ["FAIL", "OK", "WARN"])

    def test_session_record_with_the_neutral_notice_is_not_a_fault(self):
        # clean 分叉：本仓的 hook 不会写出这种记录；判读逻辑保留是为了从上游版迁移过来的运行目录
        # （里面可能留着上游 hook 写的会话记录）不被误判成故障。夹具用占位文本顶替上游的
        # ZERO_PATCH_CONTEXT——doctor 只看 systemMessage 的抬头。
        self.write_archive(injected=True)
        neutral = {"suppressOutput": True, "systemMessage": INSTALLER.ZERO_PATCH_NOTICE,
                   "hookSpecificOutput": {"hookEventName": "SessionStart",
                                          "additionalContext": "<上游版的运行模式说明占位>"}}
        (self.runtime / "plugin-session-start.json").write_text(
            json.dumps({"time": 1700000000, "source": "startup", "result": neutral}), encoding="utf-8")
        report, _ = self.run_doctor()
        self.assertRegex(report, r"(?m)^  \[OK\] 会话启动记录: .*带着一次性的 Zero-Patch 纯原生模式运行说明$")
        self.assertNotIn("带着故障提示", report)
        (self.runtime / "plugin-session-start.json").write_text(json.dumps({
            "time": 1700000000, "source": "startup",
            "result": {"systemMessage": "🔴 插件提醒：自动安装未完成\n" + INSTALLER.ZERO_PATCH_NOTICE,
                       "hookSpecificOutput": {"additionalContext": "自动安装未完成"}}}), encoding="utf-8")
        self.assertRegex(self.run_doctor()[0], r"(?m)^  \[WARN\] 会话启动记录: .*带着故障提示")

    def test_native_chain_is_complete_in_the_package(self):
        """三份命令文件与原生扩展、MCP 声明在位；命令文件不依赖运行目录配置（specs §2 第 3 条）。"""
        chain = INSTALLER.native_chain()
        self.assertEqual({key: ok for key, (ok, _detail) in chain.items()},
                         {"extension": True, "mcp": True, "commands": True}, chain)
        for name in ("usage", "context", "zusage-doctor"):
            text = (PLUGIN / "commands" / (name + ".md")).read_text(encoding="utf-8")
            self.assertNotIn("python_path", text)
            self.assertNotIn("config.json", text, "取数指引不经过运行目录配置")
        usage = (PLUGIN / "commands" / "usage.md").read_text(encoding="utf-8")
        for step in ("zcode-python", "python3", "python", "py -3"):
            self.assertIn(step, usage, "解释器回退链与 hooks 同款")
        servers = json.loads((PLUGIN / ".mcp.json").read_text(encoding="utf-8"))["mcpServers"]
        self.assertEqual(servers["zusage"]["args"], ["${ZCODE_PLUGIN_ROOT}/usage_mcp.py"])
        # 市场行情的第二个 MCP 服务：默认关闭（宿主侧第一道门），与 usage_mcp.py 各自启动各自的脚本
        self.assertIs(servers["market"]["enabled"], False)
        self.assertEqual(servers["market"]["args"], ["${ZCODE_PLUGIN_ROOT}/market_mcp.py"])


class ZeroPatchMcpTests(IsolatedTestCase):
    def test_token_usage_answers_without_any_runtime_config(self):
        """usage_mcp.py 从插件目录独立启动：没有 config.json、运行目录不存在，stdio 帧契约不变。"""
        home = Path(tempfile.mkdtemp(prefix="zusage-zero-mcp-"))
        self.addCleanup(shutil.rmtree, str(home), True)
        plugin = home / "plugin"
        plugin.mkdir()
        for name in ("usage_mcp.py", "zusage.py", "usage_stats.py", "token_pricing.py"):
            shutil.copyfile(PLUGIN / name, plugin / name)
        environment = windows_env(home=home)   # 不继承宿主与插件的接缝变量（ZCODE_ASAR 等）
        frames = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2024-11-05", "capabilities": {},
                "clientInfo": {"name": "zero-patch-test", "version": "0"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call",
             "params": {"name": "token_usage", "arguments": {"scope": "current"}}},
        ]
        process = subprocess.run(
            [sys.executable, "-B", str(plugin / "usage_mcp.py")],
            input="".join(json.dumps(frame, ensure_ascii=False) + "\n" for frame in frames),
            capture_output=True, encoding="utf-8", env=environment, cwd=str(home), timeout=90,
            creationflags=NO_WINDOW)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertNotIn("\r", process.stdout, "stdout 不允许 CR（Windows 换行翻译回归）")
        self.assertTrue(process.stdout.endswith("\n"))
        replies = [json.loads(line) for line in process.stdout.splitlines()]
        self.assertEqual([reply["id"] for reply in replies], [1, 2, 3], "三帧请求各一条响应，通知不回帧")
        self.assertEqual(replies[0]["result"]["protocolVersion"], "2024-11-05")
        self.assertEqual(replies[0]["result"]["serverInfo"]["name"], "zcode-token-usage")
        self.assertEqual([tool["name"] for tool in replies[1]["result"]["tools"]], ["token_usage"])
        call = replies[2]["result"]
        self.assertIsInstance(call["content"][0]["text"], str)
        self.assertTrue(call["content"][0]["text"].strip(), "无库也要如实回一段文本，不能回空")
        self.assertEqual(list(plugin.glob("config.json")), [], "启动过程不在脚本目录写 config.json")
        self.assertFalse((home / ".zcode" / "zcode-token-usage-statusbar" / "config.json").exists())
        # 没有 config.json 不是故障：启动自愈静默返回，不往 stderr 写误导性的「revive skipped」
        self.assertNotIn("monitor revive skipped", process.stderr)


if __name__ == "__main__":
    unittest.main()
