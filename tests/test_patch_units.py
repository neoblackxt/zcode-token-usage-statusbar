# -*- coding: utf-8 -*-
"""patch_units（⚙ → ZCode 增强 的宿主补丁单元）与安装/卸载/设置链接线的回归测试。

合成 fixture（形状与真实 zcode.cjs 冻结调用段一致、可过 node --check），不读写真实客户端文件。
覆盖：锚点与结构安全跳过、带负载标记的精确逆变换、与 engine-patch / 外部补丁共存互不覆盖、
官方升级换文件后不降级、开关关断真实撤除、卸载不按 config 重应用、非布尔配置 fail-closed、
语法检查不过拒写、并发锁与临时文件清理、分发清单与跨层配置键登记一致。
"""
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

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
        self.assertEqual(dict(pairs), registry, "主进程域白名单键与 UNIT_REGISTRY 必须一一对应")
        inj = (ROOT / "inject-main.cjs").read_text(encoding="utf-8")
        m = re.search(r'\{ id: "settings", files: \["domain-settings\.cjs"\], services: \[([^\]]+)\]', inj)
        self.assertIsNotNone(m, "MAIN_DOMAINS settings 组声明锚点")
        services = re.findall(r'"([^"]+)"', m.group(1))
        self.assertIn("path", services)
        self.assertIn("execFile", services)
        self.assertIn("enhance_patch_cron_title === true", inj)
        config_example = json.loads((ROOT / "config.example.json").read_text(encoding="utf-8"))
        self.assertIs(config_example["enhance_patch_cron_title"], False)


if __name__ == "__main__":
    unittest.main()
