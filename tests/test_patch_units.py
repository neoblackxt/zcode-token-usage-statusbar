# -*- coding: utf-8 -*-
"""patch_units（⚙ → ZCode 增强 的宿主补丁单元）与安装/卸载/设置链接线的回归测试。

合成 fixture（形状与真实 zcode.cjs 冻结调用段一致、可过 node --check），不读写真实客户端文件。
覆盖：锚点与结构安全跳过、带负载标记的精确逆变换、与 engine-patch / 外部补丁共存互不覆盖、
官方升级换文件后不降级、开关关断真实撤除、卸载不按 config 重应用、非布尔配置 fail-closed、
语法检查不过拒写、并发锁与临时文件清理、分发清单与跨层配置键登记一致。
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import patch_units
import patch_install


def make_pristine(extra_tail=b""):
    """构造真实形状（if(...)try{await setCustomSessionTitle...}catch(...){logger.warn(...)}}）的 JS。"""
    span = (b'if(a&&S.length>0)try{await a.app.setCustomSessionTitle({title:S,traceContext:a.traceContext})}'
            b'catch(k){e.logger?.warn("Failed to freeze session title after CronCreate",'
            b'{errorMessage:k instanceof Error?k.message:String(k),event:"cron.title.failed",sessionId:a.sessionId})}')
    src = b'async function x(a,S,e){let v={title:S};' + span + b'return v;}\n'
    return src + extra_tail


def external_patched(pristine):
    """模拟外部 zcode-local-patches 打出的纯日期标记（已移除 span，无 base64 负载）。"""
    start = pristine.find(b"if(a&&S.length>0)")
    end = pristine.find(b"})}", pristine.find(b"Failed to freeze")) + 3
    span = pristine[start:end]
    return pristine.replace(span, patch_units.CRON_MARKER + b" 2026-12-20*/", 1)


class CronUnitStructure(unittest.TestCase):
    def setUp(self):
        self.pristine = make_pristine()

    def test_fixture_and_patched_both_valid_js(self):
        applied, _ = patch_units._cron_apply(self.pristine)
        for blob in (self.pristine, applied):
            with tempfile.NamedTemporaryFile(suffix=".cjs", delete=False) as f:
                f.write(blob)
                name = f.name
            try:
                r = subprocess.run(["node", "--check", name], capture_output=True, timeout=30)
                self.assertEqual(r.returncode, 0, r.stderr[:300])
            finally:
                Path(name).unlink(missing_ok=True)

    def test_apply_removes_call_and_carries_payload(self):
        new_data, note = patch_units._cron_apply(self.pristine)
        self.assertNotEqual(new_data, self.pristine)
        self.assertIn(patch_units.CRON_MARKER, new_data)
        self.assertIn(b"b64:", new_data)
        self.assertNotIn(patch_units.CRON_CALL_ANCHOR, new_data)
        self.assertNotIn(patch_units.CRON_LOG_ANCHOR, new_data)
        self.assertTrue(note.startswith("applied"))
        self.assertEqual(patch_units._cron_strip(new_data), self.pristine)
        self.assertEqual(patch_units._cron_status(new_data), "applied")

    def test_apply_idempotent(self):
        once, _ = patch_units._cron_apply(self.pristine)
        twice, note = patch_units._cron_apply(once)
        self.assertEqual(once, twice)
        self.assertIsNone(note)

    def test_anchor_missing_unavailable_and_skip(self):
        data = self.pristine.replace(patch_units.CRON_LOG_ANCHOR, b"other log message")
        self.assertEqual(patch_units._cron_status(data), "unavailable")
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertTrue(note.startswith("skip:"))

    def test_structure_drift_skipped(self):
        data = self.pristine.replace(b")try{", b")" + b"/*drift-pad*/" * 6 + b"try{", 1)
        self.assertEqual(patch_units._cron_status(data), "absent")
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertIn("skip-unknown", note)

    def test_span_with_double_call_skipped(self):
        data = self.pristine.replace(b"await a.app.setCustomSessionTitle(",
                                     b"await a.app.setCustomSessionTitle(x,y);await a.app.setCustomSessionTitle(", 1)
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertIn("skip-unknown", note)

    def test_corrupt_payload_strip_fails_closed(self):
        bad = b"a" + patch_units.CRON_MARKER + b" 2027-01-01 b64:!!!not-base64!!!*/" + b"b"
        self.assertEqual(patch_units._cron_strip(bad), bad)

    def test_external_legacy_marker_recognized_but_not_stripped(self):
        legacy = external_patched(self.pristine)
        self.assertEqual(patch_units._cron_status(legacy), "applied")
        new_data, note = patch_units._cron_apply(legacy)
        self.assertEqual(new_data, legacy)
        self.assertIsNone(note)
        self.assertEqual(patch_units._cron_strip(legacy), legacy)

    def test_enabled_requires_explicit_bool_true(self):
        unit = patch_units.UNIT_REGISTRY[0]
        self.assertIs(unit["default"], False)
        for val in (None, "true", "false", 1, 0, [], {}):
            flags = {} if val is None else {unit["config_key"]: val}
            self.assertFalse(patch_units._enabled(unit, flags), "非布尔/缺省必须关闭: %r" % (val,))
        self.assertFalse(patch_units._enabled(unit, {unit["config_key"]: False}))
        self.assertTrue(patch_units._enabled(unit, {unit["config_key"]: True}))


class UnitWorkflow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        (self.base / "glm").mkdir()
        self.pristine = make_pristine()
        self.runtime = self.base / "glm" / "zcode.cjs"
        self.runtime.write_bytes(self.pristine)
        self.asar = self.base / "app.asar"
        self.asar.write_bytes(b"PK\x03\x04")
        self.old_runtime_dir = patch_install.RUNTIME
        self.old_asar = patch_install.ASAR
        patch_install.set_runtime(str(self.base))
        patch_install.set_target(str(self.asar))
        self.flags_on = {"enhance_patch_cron_title": True}
        self.flags_off = {"enhance_patch_cron_title": False}

    def tearDown(self):
        patch_install.set_runtime(str(self.old_runtime_dir))
        patch_install.set_target(str(self.old_asar))
        self.tmp.cleanup()

    def test_apply_and_toggle_off_via_apply_removes_patch(self):
        r1 = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(r1["ok"], r1)
        patched = self.runtime.read_bytes()
        self.assertIn(patch_units.CRON_MARKER, patched)
        backup = self.runtime.with_name(self.runtime.name + patch_units.BACKUP_SUFFIX)
        self.assertFalse(backup.exists(), "不再创建整文件备份")
        self.assertEqual(sorted(p.name for p in (self.base / "glm").iterdir()), ["zcode.cjs"],
                         "glm 目录不留临时文件或锁文件")

        # 关键回归：开关关闭走 apply_runtime_units（enhance-apply CLI 同路径）必须把补丁从文件里撤掉
        r2 = patch_units.apply_runtime_units(self.asar, flags=self.flags_off)
        self.assertTrue(r2["ok"], r2)
        self.assertFalse(r2["units"]["cron-title"]["enabled"])
        self.assertFalse(r2["units"]["cron-title"]["applied_by_us"])
        self.assertEqual(self.runtime.read_bytes(), self.pristine)

    def test_repeated_toggles_and_idempotence(self):
        first = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(first["ok"])
        once = self.runtime.read_bytes()
        second = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(second["ok"])
        self.assertEqual(self.runtime.read_bytes(), once)
        for _ in range(3):
            self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_off)["ok"])
            self.assertEqual(self.runtime.read_bytes(), self.pristine)
            self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["ok"])
            self.assertEqual(self.runtime.read_bytes(), once)

    def test_coexists_with_engine_patch_and_external_edits(self):
        other_before = self.pristine.replace(b"let v={title:S};", b"const __zusageAutoCompactThreshold=1;let v={title:S};")
        self.runtime.write_bytes(other_before)
        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["ok"])
        self.assertIn(b"__zusageAutoCompactThreshold", self.runtime.read_bytes())

        cur = self.runtime.read_bytes()
        marker_line = b"/*other-writer-patch*/"
        self.runtime.write_bytes(marker_line + cur)
        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_off)["ok"])
        self.assertEqual(self.runtime.read_bytes(), marker_line + other_before,
                         "关闭本单元不得抹掉其它写方在本模块打补丁之后写入的字节")
        self.assertIn(patch_units.CRON_CALL_ANCHOR, self.runtime.read_bytes())

    def test_official_upgrade_replace_not_downgraded_on_restore_or_toggle(self):
        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["ok"])
        v2 = b"// official new version v2\n" + self.pristine.replace(b'"cron.title.failed"', b'"cron.title.failed.v2"')
        self.runtime.write_bytes(v2)

        r = patch_units.restore_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(r["ok"])
        self.assertEqual(self.runtime.read_bytes(), v2, "卸载回滚不得把旧版本字节写回去")

        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["ok"])
        self.assertIn(b"official new version v2", self.runtime.read_bytes())
        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_off)["ok"])
        self.assertEqual(self.runtime.read_bytes(), v2)

    def test_restore_removes_even_when_config_enabled_and_cleans_legacy_backup(self):
        self.assertTrue(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["ok"])
        legacy_bak = self.runtime.with_name(self.runtime.name + patch_units.BACKUP_SUFFIX)
        legacy_bak.write_bytes(b"stale old-version bytes")
        r = patch_units.restore_runtime_units(self.asar, flags={"enhance_patch_cron_title": True})
        self.assertTrue(r["present"])
        self.assertTrue(r["ok"])
        self.assertEqual(self.runtime.read_bytes(), self.pristine,
                         "卸载全撤不得按 config 里的 true 重应用补丁")
        self.assertFalse(legacy_bak.exists(), "卸载/同步清理遗留整文件备份")
        self.assertTrue(patch_units.restore_runtime_units(self.asar)["ok"])
        self.assertEqual(self.runtime.read_bytes(), self.pristine)

    def test_structure_drift_apply_reports_not_ok(self):
        drifted = self.pristine.replace(b")try{", b")" + b"/*drift-pad*/" * 6 + b"try{", 1)
        self.runtime.write_bytes(drifted)
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertFalse(report["ok"])
        self.assertFalse(report["units"]["cron-title"]["ok"])
        self.assertEqual(self.runtime.read_bytes(), drifted)
        st = patch_units.units_status(self.asar, flags=self.flags_on)
        self.assertFalse(st["in_sync"])

    def test_syntax_error_refuses_replace_and_leaves_no_tmp(self):
        broken = make_pristine(extra_tail=b"const broken = ;\n")
        self.runtime.write_bytes(broken)
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertFalse(report["ok"])
        self.assertEqual(self.runtime.read_bytes(), broken, "语法检查不过时原文件保持原字节")
        self.assertEqual(sorted(p.name for p in (self.base / "glm").iterdir()), ["zcode.cjs"])

    def test_external_legacy_marker_satisfies_enabled_sync_too(self):
        legacy = external_patched(self.pristine)
        self.runtime.write_bytes(legacy)
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(report["ok"], "外部已移除标题改写时，开启开关应视为目标达成而非误报失败")
        self.assertEqual(report["units"]["cron-title"]["status"], "applied")
        self.assertFalse(report["units"]["cron-title"]["applied_by_us"])
        self.assertEqual(self.runtime.read_bytes(), legacy)
        st = patch_units.units_status(self.asar, flags=self.flags_on)
        self.assertTrue(st["in_sync"])

    def test_external_legacy_marker_does_not_fail_disabled_sync(self):
        legacy = external_patched(self.pristine)
        self.runtime.write_bytes(legacy)
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_off)
        self.assertTrue(report["ok"])
        self.assertEqual(self.runtime.read_bytes(), legacy)

    def test_target_missing_and_arch_fallback(self):
        self.runtime.unlink()
        self.assertFalse(patch_units.apply_runtime_units(self.asar, flags=self.flags_on)["present"])
        r = patch_units.restore_runtime_units(self.asar)
        self.assertTrue(r["ok"])
        self.assertFalse(r["present"])
        alt = self.base / "glm" / (patch_units._arch_suffix()) / "zcode.cjs"
        alt.parent.mkdir()
        alt.write_bytes(self.pristine)
        self.assertEqual(patch_units.runtime_path(self.asar), alt)

    def test_concurrent_sync_serializes_without_tmp_collision(self):
        def worker(i):
            return patch_units.apply_runtime_units(self.asar, flags=self.flags_on if i % 2 == 0 else self.flags_off)["ok"]
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(worker, range(24)))
        self.assertTrue(all(results), results)
        final = self.runtime.read_bytes()
        self.assertTrue(final in (self.pristine, patch_units._cron_apply(self.pristine)[0]))
        self.assertEqual(sorted(p.name for p in (self.base / "glm").iterdir()), ["zcode.cjs"])

    def test_patch_install_enhance_apply_cli_and_remove_entry(self):
        cfg = self.base / "config.json"
        cfg.write_text(json.dumps({"enhance_patch_cron_title": True}), encoding="utf-8")
        import contextlib, io
        _sink = io.StringIO()
        with contextlib.redirect_stdout(_sink), contextlib.redirect_stderr(_sink):
            rc_on = patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.base)])
        self.assertIs(rc_on, True)
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes())

        cfg.write_text(json.dumps({"enhance_patch_cron_title": False}), encoding="utf-8")
        rc_off = patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.base)])
        self.assertIs(rc_off, True)
        self.assertEqual(self.runtime.read_bytes(), self.pristine, "CLI 关闭开关后文件补丁真实撤掉")

        # 再次打上后走 remove()：即使 app.asar 不存在（早退路径）也先撤 zcode.cjs 上的本模块单元
        cfg.write_text(json.dumps({"enhance_patch_cron_title": True}), encoding="utf-8")
        self.assertIs(patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.base)]), True)
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes())
        patch_install.remove()
        self.assertEqual(self.runtime.read_bytes(), self.pristine)

    def test_units_status_reads_runtime_config(self):
        (self.base / "config.json").write_text(json.dumps({"enhance_patch_cron_title": False}), encoding="utf-8")
        st0 = patch_units.units_status(self.asar)
        self.assertFalse(st0["units"]["cron-title"]["enabled"])
        self.assertTrue(st0["in_sync"])
        (self.base / "config.json").write_text(json.dumps({"enhance_patch_cron_title": True}), encoding="utf-8")
        st1 = patch_units.units_status(self.asar)
        self.assertTrue(st1["units"]["cron-title"]["enabled"])
        self.assertFalse(st1["in_sync"])
        self.assertEqual(st1["units"]["cron-title"]["status"], "absent")


class ManifestAndWiringGuards(unittest.TestCase):
    def test_patch_units_in_all_runtime_and_release_manifests(self):
        import sync_plugin

        def load(name, rel):
            spec = importlib.util.spec_from_file_location(name, ROOT / rel)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod

        self.assertIn("patch_units.py", sync_plugin.FILES)
        self.assertIn("patch_units.py", sync_plugin.STANDALONE_RUNTIME_FILES)
        self.assertIn("patch_units.py", sync_plugin.PLUGIN_RUNTIME_FILES)
        self.assertEqual(sync_plugin.check_manifests(ROOT), [])
        inst = load("guard_install", "install.py")
        ov = load("guard_overlay_install", "plugins/zcode-token-usage-statusbar/overlay_install.py")
        rt = load("guard_release_tool", "release_tool.py")
        ru = load("guard_release_unpack", "release_unpack.py")
        self.assertIn("patch_units.py", inst.RUNTIME_FILES)
        self.assertIn("patch_units.py", ov.RUNTIME_FILES)
        self.assertIn("patch_units.py", rt.SYNC_FILES)
        self.assertIn("patch_units.py", ru.PLUGIN_FILES)
        for manifest in (sync_plugin.FILES, sync_plugin.STANDALONE_RUNTIME_FILES, sync_plugin.PLUGIN_RUNTIME_FILES,
                         inst.RUNTIME_FILES, ov.RUNTIME_FILES, rt.SYNC_FILES, ru.PLUGIN_FILES):
            self.assertIn("patch_units_asar.py", manifest, "asar 单元模块必须与 patch_units.py 同单列管")
        self.assertIn("plugins/zcode-token-usage-statusbar/patch_units.py", ru.ALLOWED_FILES)
        for rel in (".zcode-plugin/plugin.json", ".claude-plugin/plugin.json"):
            data = json.loads((ROOT / "plugins/zcode-token-usage-statusbar" / rel).read_text(encoding="utf-8"))
            self.assertIn("plugins/zcode-token-usage-statusbar/patch_units.py", data["packageLayout"]["files"])
        copy_py = ROOT / "plugins/zcode-token-usage-statusbar/patch_units.py"
        self.assertTrue(copy_py.is_file(), "插件包副本必须带 patch_units.py")
        self.assertEqual(copy_py.read_bytes(), (ROOT / "patch_units.py").read_bytes())

    def test_config_keys_and_domain_services_consistent(self):
        ds = (ROOT / "domain-settings.cjs").read_text(encoding="utf-8")
        pairs = re.findall(r'"([a-z-]+)"\s*:\s*"(enhance_patch_[a-z_]+)"', ds)
        registry = {u["id"]: u["config_key"] for u in patch_units.UNIT_REGISTRY}
        import patch_units_asar
        self.assertTrue((ROOT / "plugins/zcode-token-usage-statusbar/patch_units_asar.py").is_file(),
                        "patch_units_asar.py 插件副本必须随根文件一起入库")
        import release_unpack as _ru
        self.assertIn("plugins/zcode-token-usage-statusbar/patch_units_asar.py", _ru.ALLOWED_FILES)
        asar_cfg_keys = {item.config_key for item in patch_units_asar.ASAR_UNIT_REGISTRY}
        all_cfg_keys = {u["config_key"] for u in patch_units.UNIT_REGISTRY} | asar_cfg_keys
        # 对照口径：config 键集合一致（imm-guide 一开关联动两半——域键 id 与注册表 id 不同层，按键集合对照）
        self.assertEqual(set(dict(pairs).values()), all_cfg_keys,
                         "主进程域白名单的 config 键集合与两张单元注册表（运行时+asar）的并集必须一致")
        self.assertEqual(dict(pairs).get("cron-title"), "enhance_patch_cron_title")
        self.assertEqual(len(dict(pairs)), len(set(dict(pairs).values())), "域白名单 unit id 与 config 键均不得重复映射")
        inj = (ROOT / "inject-main.cjs").read_text(encoding="utf-8")
        m = re.search(r'\{ id: "settings", files: \["domain-settings\.cjs"\], services: \[([^\]]+)\]', inj)
        self.assertIsNotNone(m, "MAIN_DOMAINS settings 组声明锚点")
        services = re.findall(r'"([^"]+)"', m.group(1))
        self.assertIn("path", services)
        self.assertIn("execFile", services)
        self.assertIn("enhance_patch_cron_title === true", inj)
        config_example = json.loads((ROOT / "config.example.json").read_text(encoding="utf-8"))
        self.assertIs(config_example["enhance_patch_cron_title"], False)


class InstallStagingAndLockOrderTests(unittest.TestCase):
    """R2-2 排定/收尾统一调度与 R2-1 锁内读开关真值的端到端回归（真实 asar、真实换包、双真实子进程）。"""

    def setUp(self):
        from tests.helpers.py_test_support import make_asar
        self.make_asar = make_asar
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        (self.base / "glm").mkdir()
        self.pristine = make_pristine()
        self.runtime = self.base / "glm" / "zcode.cjs"
        self.runtime.write_bytes(self.pristine)
        self.asar = self.base / "app.asar"
        self.make_asar(self.asar)
        self.rt = self.base / "runtime"
        self.rt.mkdir()
        (self.rt / "inject-main.cjs").write_text("// fixture", encoding="utf-8")
        (self.rt / "config.json").write_text(json.dumps({"enhance_patch_cron_title": True}), encoding="utf-8")

        self.old_rt_dir, self.old_asar = patch_install.RUNTIME, patch_install.ASAR
        self.addCleanup(lambda: (patch_install.set_runtime(str(self.old_rt_dir)),
                                 patch_install.set_target(str(self.old_asar))))
        patch_install.set_target(str(self.asar))
        patch_install.set_runtime(str(self.rt))
        prev_mon = os.environ.get("ZUSAGE_NO_MONITOR")
        prev_quiet = os.environ.get("ZUSAGE_MONITOR_QUIET")
        def _restore_env():
            for k, v in (("ZUSAGE_NO_MONITOR", prev_mon), ("ZUSAGE_MONITOR_QUIET", prev_quiet)):
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        self.addCleanup(_restore_env)
        os.environ["ZUSAGE_NO_MONITOR"] = "1"
        os.environ["ZUSAGE_MONITOR_QUIET"] = ""

    def _locked_tmp_os_replace(self):
        real_replace = os.replace
        tmp_path = patch_install.TMP

        def locked(src, dst):
            if Path(src) == tmp_path:
                raise PermissionError("asar held by running client")
            return real_replace(src, dst)
        return mock.patch.object(patch_install.os, "replace", side_effect=locked)

    def test_r22_staged_install_outer_and_monitor_finalize_both_sync(self):
        with mock.patch.object(patch_install, "client_running", return_value=True), \
                self._locked_tmp_os_replace(), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            ok = patch_install.install()
        self.assertFalse(ok, "运行中换包失败应返回 False（排定待收尾）")
        self.assertTrue(patch_install.TMP.is_file(), "待收尾 TMP 已排定")
        self.assertTrue(json.loads(patch_install.TMP_META.read_text(encoding="utf-8"))["operation"] == "install")
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes(),
                      "排定分支 install() 外层出口必须同步 zcode.cjs 单元")

        # 模拟排定后官方升级又覆盖 zcode.cjs 清掉补丁：监控收尾 finalize_tmp 必须按 config 再同步
        self.runtime.write_bytes(self.pristine)
        self.assertNotIn(patch_units.CRON_MARKER, self.runtime.read_bytes())
        with mock.patch.object(patch_install, "client_running", return_value=False), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fin = patch_install.finalize_tmp(operation=None, client_closed=lambda: True, verified={})
        self.assertTrue(fin, "客户端退出后 finalize_tmp 完成换包")
        self.assertTrue(patch_install.ZUSAGE_LINE_RE.search(patch_install.entry_bytes_of(self.asar)))
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes(),
                      "监控收尾 finalize_tmp 完成后 zcode.cjs 补丁必须已按开关应用")
        st = patch_units.units_status(self.asar, runtime_dir=str(self.rt))
        self.assertTrue(st["units"]["cron-title"]["enabled"])
        self.assertTrue(st["in_sync"])

    def test_r22_staged_remove_finalize_retries_failed_entry_strip(self):
        self.assertTrue(patch_units.apply_runtime_units(
            self.asar, flags={"enhance_patch_cron_title": True}, runtime_dir=str(self.rt))["ok"])
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes())
        self.make_asar(self.asar, b"official;" + patch_install.INJECT_LINE.encode())

        real_remove_units = patch_install.remove_enhance_units
        calls = {"n": 0}

        def flaky_remove_units():
            calls["n"] += 1
            if calls["n"] == 1:
                return False   # 模拟入口剥离时 zcode.cjs 被短暂占用
            return real_remove_units()

        with mock.patch.object(patch_install, "remove_enhance_units", side_effect=flaky_remove_units), \
                mock.patch.object(patch_install, "client_running", return_value=True), \
                self._locked_tmp_os_replace(), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            rm_ok = patch_install.remove()
        self.assertFalse(rm_ok)
        self.assertEqual(json.loads(patch_install.TMP_META.read_text(encoding="utf-8"))["operation"], "remove")
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes(), "入口剥离失败时单元暂存")

        with mock.patch.object(patch_install, "client_running", return_value=False), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fin = patch_install.finalize_tmp(operation=None, client_closed=lambda: True, verified={})
        self.assertTrue(fin)
        self.assertFalse(patch_install.ZUSAGE_LINE_RE.search(patch_install.entry_bytes_of(self.asar)))
        self.assertEqual(self.runtime.read_bytes(), self.pristine,
                         "finalize_tmp 收尾 remove 包必须重试并撤净本模块单元补丁")

    def test_r21_flags_read_inside_lock_two_process_stale_delay(self):
        ready = self.base / "a-ready.flag"
        release = self.base / "a-release.flag"
        script = self.base / "_proc_a.py"
        script.write_text(
            "import sys, time, contextlib\n"
            "from pathlib import Path\n"
            "root, asar, rt, ready, release = sys.argv[1:6]\n"
            "sys.path.insert(0, root)\n"
            "import runtime_lock, patch_install\n"
            "orig = runtime_lock.file_lock\n"
            "state = {'hit': False}\n"
            "@contextlib.contextmanager\n"
            "def gated(path, timeout=10.0, **kw):\n"
            "    if not state['hit'] and '.zusage-enhance-units-' in str(path):\n"
            "        state['hit'] = True\n"
            "        Path(ready).write_text('1', encoding='ascii')\n"
            "        deadline = time.monotonic() + 20\n"
            "        while not Path(release).exists() and time.monotonic() < deadline:\n"
            "            time.sleep(0.02)\n"
            "    with orig(path, timeout=timeout, **kw) as v:\n"
            "        yield v\n"
            "runtime_lock.file_lock = gated\n"
            "ok = patch_install.main(['enhance-apply', '--asar', asar, '--runtime', rt])\n"
            "sys.exit(0 if ok is True else 1)\n",
            encoding="utf-8")
        env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
        pa = subprocess.Popen(
            [sys.executable, "-B", str(script), str(ROOT), str(self.asar), str(self.rt), str(ready), str(release)],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace", env=env)
        try:
            deadline = time.monotonic() + 15
            while not ready.exists() and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertTrue(ready.exists(), "子进程 A 未按时到达锁前屏障")

            cfg = self.rt / "config.json"
            tmp_cfg = self.rt / "config.json.tmp"
            tmp_cfg.write_text(json.dumps({"enhance_patch_cron_title": False}), encoding="utf-8")
            os.replace(tmp_cfg, cfg)
            rb = subprocess.run(
                [sys.executable, "-B", str(ROOT / "patch_install.py"), "enhance-apply",
                 "--asar", str(self.asar), "--runtime", str(self.rt)],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30, env=env)
            self.assertEqual(rb.returncode, 0, rb.stderr[-500:])
            self.assertNotIn(patch_units.CRON_MARKER, self.runtime.read_bytes(), "B 已按 false 撤掉补丁")

            release.write_text("1", encoding="ascii")
            _out_a, err_a = pa.communicate(timeout=30)
            self.assertEqual(pa.returncode, 0, err_a[-500:])
        finally:
            release.write_text("1", encoding="ascii")
            if pa.poll() is None:
                pa.kill()
                pa.communicate(timeout=10)

        self.assertEqual(self.runtime.read_bytes(), self.pristine,
                         "后拿锁的 A 不得用锁外旧快照把补丁重新打上；最终文件须服从最新 config=False")
        self.assertEqual(json.loads((self.rt / "config.json").read_text(encoding="utf-8"))["enhance_patch_cron_title"], False)
        st = patch_units.units_status(self.asar, runtime_dir=str(self.rt))
        self.assertTrue(st["in_sync"], "最终 units_status 与 config=False 一致")
        self.assertEqual(sorted(p.name for p in (self.base / "glm").iterdir()), ["zcode.cjs"])
        self.assertFalse(list(ROOT.glob(".zusage-enhance-units-*.lock")), "锁文件不得落在仓库目录")


if __name__ == "__main__":
    unittest.main()


class ImmGuideRuntimeOwnershipAndUndoTests(unittest.TestCase):
    """imm-guide 运行时半：抽取完整性、归属标记隔离外部工具、逆变换精确边界、界面半联动门。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        (self.base / "glm").mkdir()
        self.asar = self.base / "app.asar"
        self.asar.write_bytes(b"not-a-real-asar")
        self.zfile = self.base / "glm" / "zcode.cjs"
        self.rt = self.base / "rt"
        self.rt.mkdir()

    @staticmethod
    def pristine():
        return (
            b'function turnSteer(k){return (this.list.push(1),this.pendingInputs.push(k),0);}\n'
            b'async function loop(stream){try{'
            b'for await(let ev of stream)switch(ev.type){case"start":console.log(ev);break;'
            b'case"finish":{await finText(),q=X.finishReason,u=X.usage,p=X.providerMetadata,s=X.signedReasoningReset===!0,'
            b'await flush(),await enq({assistantMessageId:o.assistantMessageId,delta:"",done:!0,kind:"finish"})}}}'
            b'catch(e){f({...tr(o.traceContext),event:"model.runtime.stream.provider_tool_settle_failed"})}}\n'
            b'async function dfr(e){let t=typeof e=="string"?{input:e}:e,u=log("Deferred input queued",t);return t;}\n'
        )

    def test_ig_constants_and_balanced_span_complete(self):
        self.assertEqual(patch_units.DEFERRED_LOG, b"Deferred input queued")
        self.assertEqual(patch_units._balanced_span(b"{a:{b:1}}", 0), len(b"{a:{b:1}}") - 1)
        self.assertEqual(patch_units._balanced_span(b"{unclosed", 0), -1)

    def test_own_tagged_roundtrip_byte_identical_and_syntax_ok(self):
        orig = self.pristine()
        self.zfile.write_bytes(orig)
        with mock.patch.object(patch_units, "_imm_guide_ui_half_ready", return_value=True):
            r_on = patch_units.apply_runtime_units(
                str(self.asar), flags={"enhance_patch_imm_guide": True}, runtime_dir=str(self.rt))
            self.assertTrue(r_on["ok"], r_on)
            data_on = self.zfile.read_bytes()
            self.assertEqual(data_on.count(patch_units.IG_OWN_TAG), 3)
            self.assertEqual(patch_units._imm_guide_rt_status(data_on), "applied")
            st = patch_units.units_status(str(self.asar), flags={"enhance_patch_imm_guide": True},
                                          runtime_dir=str(self.rt))
            self.assertTrue(st["in_sync"])
            # 重打幂等：仍字节一致不叠加
            patch_units.apply_runtime_units(str(self.asar), flags={"enhance_patch_imm_guide": True},
                                            runtime_dir=str(self.rt))
            self.assertEqual(self.zfile.read_bytes(), data_on)
        r_off = patch_units.apply_runtime_units(str(self.asar), flags={}, runtime_dir=str(self.rt))
        self.assertTrue(r_off["ok"], r_off)
        self.assertEqual(self.zfile.read_bytes(), orig)

    def test_external_untagged_imm_guide_never_stripped(self):
        ext, note = patch_units.imm_guide_patch(self.pristine())
        self.assertIsNotNone(note)
        self.assertNotIn(patch_units.IG_OWN_TAG, ext)
        self.zfile.write_bytes(ext)
        r = patch_units.apply_runtime_units(str(self.asar), flags={}, runtime_dir=str(self.rt))
        self.assertTrue(r["ok"])
        self.assertFalse(r["units"]["imm-guide-rt"]["applied_by_us"])
        self.assertEqual(self.zfile.read_bytes(), ext, "默认关不得剥掉外部工具的 imm-guide 补丁")
        rr = patch_units.restore_runtime_units(str(self.asar), runtime_dir=str(self.rt))
        self.assertTrue(rr["ok"])
        self.assertEqual(self.zfile.read_bytes(), ext, "卸载不得剥掉外部工具的 imm-guide 补丁")

    def test_ui_half_anchor_failure_blocks_runtime_half_and_rolls_back_cli(self):
        orig = self.pristine()
        self.zfile.write_bytes(orig)
        cfg = self.rt / "config.json"
        cfg.write_text(json.dumps({"enhance_patch_imm_guide": True}), encoding="utf-8")
        with mock.patch.object(patch_units, "_imm_guide_ui_half_ready", return_value=False):
            r = patch_units.apply_runtime_units(str(self.asar), flags={"enhance_patch_imm_guide": True},
                                                runtime_dir=str(self.rt))
            self.assertFalse(r["ok"])
            self.assertEqual(self.zfile.read_bytes(), orig, "界面半锚点失效时运行时半不得单独写入")
            rc = patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.rt),
                                     "--only", "imm-guide"])
            self.assertFalse(rc)
        # 顺带验证 units_status 在外部半截标记下不抛错、不改文件
        partial = b"x;" + patch_units.MARKER_IG_ADMIT + b";y;"
        self.zfile.write_bytes(partial)
        st = patch_units.units_status(str(self.asar), flags={}, runtime_dir=str(self.rt))
        self.assertEqual(st["units"]["imm-guide-rt"]["status"], "unknown")
        self.assertEqual(self.zfile.read_bytes(), partial)


class _FakeAsarUnitImpl:
    key = "watch-storm"
    marker = b"/*fake-marker*/"
    end_marker = b"/*fake-end*/"
    check_syntax = False
    path = "out/host/index.js"

    @staticmethod
    def fingerprint(data):
        return b"ANCHOR" in data

    def applied(self, data):
        return self.marker in data and self.end_marker in data

    def forward(self, data):
        if not self.fingerprint(data) or self.applied(data):
            raise ValueError("cannot forward")
        return data.replace(b"ANCHOR", b"ANCHOR/*fake-marker*/PATCHED/*fake-end*/", 1)

    def backward(self, data):
        return data.replace(b"/*fake-marker*/PATCHED/*fake-end*/", b"", 1)


class AsarUnitsPlanAndWiringTests(unittest.TestCase):
    """asar 单元计划表与接线：开关关闭写回剥离字节、外部预装补丁保留、修改表来自 patch_units_asar。"""

    def setUp(self):
        import patch_units_asar as pua
        from tests.helpers.py_test_support import make_asar
        self.pua = pua
        self.make_asar = make_asar
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.asar = self.base / "app.asar"
        self.record = self.base / "owned.json"
        self.flags_key = "enhance_patch_watch_storm"
        self.item = pua.AsarUnit(_FakeAsarUnitImpl(), self.flags_key)
        self._patcher = mock.patch.object(pua, "ASAR_UNIT_REGISTRY", (self.item,))
        self._patcher.start()
        self.addCleanup(self._patcher.stop)

    def _write_archive(self, content):
        self.make_asar(self.asar, files={"out/host/index.js": content})

    def test_enable_then_disable_writes_stripped_bytes_to_modify(self):
        self._write_archive(b"HEAD ANCHOR TAIL")
        p_on = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: True},
                                        record_path=str(self.record))
        self.assertTrue(p_on["report"]["watch-storm"]["ok"])
        self.assertIn("out/host/index.js", p_on["entries"])
        # 模拟重打包换包后落到归档里
        self._write_archive(p_on["entries"]["out/host/index.js"])

        p_off = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: False},
                                         record_path=str(self.record))
        self.assertIn("out/host/index.js", p_off["entries"],
                      "关闭开关必须把剥离后的字节放进 modify 表（不得误比 stripped 而漏写）")
        self.assertEqual(p_off["entries"]["out/host/index.js"], b"HEAD ANCHOR TAIL")
        self.assertTrue(p_off["report"]["watch-storm"]["ok"])

        # remove_only 同样必须产出剥离字节
        p_off2 = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: False},
                                          record_path=str(self.record))
        self.assertIn("out/host/index.js", p_off2["entries"])
        self._write_archive(p_off2["entries"]["out/host/index.js"])
        self._write_archive(self.pua.asar_units_plan(
            str(self.asar), flags={self.flags_key: True}, record_path=str(self.record))["entries"]["out/host/index.js"])
        p_rm = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: True}, remove_only=True,
                                        record_path=str(self.record))
        self.assertEqual(p_rm["entries"].get("out/host/index.js"), b"HEAD ANCHOR TAIL")

    def test_external_pre_applied_kept_on_disable_and_remove_only(self):
        fake = _FakeAsarUnitImpl()
        ext_bytes = fake.forward(b"HEAD ANCHOR TAIL")
        self._write_archive(ext_bytes)
        for remove_only in (False, True):
            p = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: False},
                                         remove_only=remove_only, record_path=str(self.record))
            self.assertEqual(p["entries"], {}, "外部工具预先打好的补丁不得被本模块代剥")
            self.assertTrue(p["report"]["watch-storm"]["ok"])
            self.assertEqual(p["report"]["watch-storm"]["status"], "applied")
            self.assertFalse(p["report"]["watch-storm"]["owned_by_us"])

    def test_half_marker_reported_unknown_and_untouched(self):
        self._write_archive(b"HEAD ANCHOR /*fake-marker*/ BROKEN TAIL")
        p = self.pua.asar_units_plan(str(self.asar), flags={self.flags_key: True},
                                     record_path=str(self.record))
        self.assertEqual(p["entries"], {})
        self.assertEqual(p["report"]["watch-storm"]["status"], "unknown")
        self.assertFalse(p["report"]["watch-storm"]["ok"])

    def test_enhance_asar_modifications_reads_patch_units_asar_and_filters_paths(self):
        fake_entries = {"out/host/index.js": b"NEW", "missing.js": b"BAD", "out/main/index.js": b"ENTRY"}
        fake_plan = {
            "entries": fake_entries,
            "report": {"watch-storm": {"enabled": True, "ok": True}},
        }
        fake_mod = mock.Mock()
        fake_mod.asar_units_plan.return_value = fake_plan
        with mock.patch.object(patch_install, "_enhance_asar_mod", return_value=fake_mod), \
                mock.patch.object(patch_install, "ASAR", self.asar), \
                mock.patch("builtins.open", mock.mock_open(read_data=b"")), \
                mock.patch.object(patch_install, "read_header", return_value=({"files": {}}, 0)), \
                mock.patch.object(patch_install, "iter_files", return_value=[
                    ("/out/host/index.js", {"size": 3, "offset": 0}),
                    ("/out/main/index.js", {"size": 5, "offset": 0}),
                ]):
            out = patch_install._enhance_asar_modifications()
        self.assertEqual(out, {"/out/host/index.js": b"NEW"},
                         "asar 修改表必须取自 patch_units_asar 且过滤不存在条目与主入口")
        self.assertIsNotNone(fake_mod.asar_units_plan.call_args.kwargs.get("record_path"))

    def test_enhance_apply_only_asar_prechecks_without_touching_zcode_cjs(self):
        fake_mod = mock.Mock()
        fake_mod.ASAR_UNIT_REGISTRY = (self.item,)
        fake_mod.check_asar_unit_applicable.return_value = (False, "anchor drift")
        with mock.patch.object(patch_install, "_enhance_asar_mod", return_value=fake_mod), \
                mock.patch.object(patch_install, "_enhance_units_mod") as rt_mod_fn, \
                mock.patch.object(patch_install, "_read_flags", create=True):
            rt_mod = mock.Mock()
            rt_mod._read_flags.return_value = {self.flags_key: True}
            rt_mod_fn.return_value = rt_mod
            rc = patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.base),
                                     "--only", "watch-storm"])
            self.assertFalse(rc)
            rt_mod.apply_runtime_units.assert_not_called()
        # 预检通过则退出 True
        fake_mod.check_asar_unit_applicable.return_value = (True, "")
        with mock.patch.object(patch_install, "_enhance_asar_mod", return_value=fake_mod):
            rt_mod = mock.Mock()
            rt_mod._read_flags.return_value = {}
            with mock.patch.object(patch_install, "_enhance_units_mod", return_value=rt_mod):
                rc2 = patch_install.main(["enhance-apply", "--asar", str(self.asar), "--runtime", str(self.base),
                                          "--only", "watch-storm"])
        self.assertTrue(rc2)
        fake_mod.check_asar_unit_applicable.assert_called_with(patch_install.ASAR, "watch-storm", enabled=False)
