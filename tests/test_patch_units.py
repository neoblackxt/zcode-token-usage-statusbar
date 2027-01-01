# -*- coding: utf-8 -*-
"""patch_units（⚙ → ZCode 增强 的宿主补丁单元）的骨架测试。

合成 fixture，不读真实 zcode.cjs：cron 单元的锚点按 _cron_apply 认的结构形状构造
（if( try{ await setCustomSessionTitle( … "Failed to freeze session title after CronCreate" … )})}），
间距、长度、标记个数等约束逐条对齐实现里的校验。覆盖：三态判定、幂等、
锚点缺失/结构漂移/span 校验失败的安全跳过、开关语义（缺省按 default、显式布尔按值）、
备份 + 幂等重建的回滚全流程、与 zcode-local-patches 同名标记的兼容识别。
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import patch_units


def make_pristine():
    """构造一段命中 cron 单元锚点结构的合成字节（长度落在 [180, 420] 且结构次序正确）。"""
    # 次序要求：idx_if < idx_try < idx_await < idx_call，且 try 与 if 间距 ≤40、call 与 await 间距 ≤60。
    # 结尾查找：实现从日志位置向后找第一个 "})}"（catch 闭括号后的外层收尾），span 校验整体
    # 180~420 字节、setCustomSessionTitle 恰 1 处、含 catch。
    head = b"function h(a,b,c){"
    pre = b"let x=1;"
    if_seg = b'if(a){'
    try_seg = b'try{'
    await_seg = b'await '
    call_seg = b'setCustomSessionTitle(b,"automation title");'
    catch_head = b'}catch(e){'   # catch 在日志之前（真实形状：try{…}catch(e){…LOG…}）
    # 用 padding 控制总长：把 span 撑到 200 以上（日志串本身 47 字节 + 各段 + padding）
    pad = b'let pad0=0;let pad1=1;let pad2=2;let pad3=3;let pad4=4;let pad5=5;let pad6=6;'
    pad2 = b'let q0=0;let q1=1;'
    log_seg = b'console.log("Failed to freeze session title after CronCreate",e)'
    tail = b'})}'   # 日志之后第一个 "})}"（catch 闭括号参与命中）
    body = pre + if_seg + try_seg + pad + await_seg + call_seg + pad + catch_head + pad2 + log_seg + tail
    span_len = len(if_seg) + len(try_seg) + len(pad) * 2 + len(await_seg) + len(call_seg) + len(catch_head) + len(pad2) + len(log_seg) + len(tail)
    assert 180 <= span_len <= 420, "fixture span %d 越界，调整 padding" % span_len
    # 注意：await 段必须在 call 段之前（rfind("await ", 0, idx_call) 命中 await_seg）
    return head + body + b"}"


def make_applied(pristine):
    """对 pristine 手工应用一次 cron 变换（与 _cron_apply 相同的结果形状，供幂等/回滚用例）。"""
    new_data, _ = patch_units._cron_apply(pristine)
    assert new_data != pristine, "fixture 未命中锚点，检查 make_pristine 的结构"
    return new_data


class CronUnitStructure(unittest.TestCase):
    """单元级：锚点识别、幂等、安全跳过。"""

    def setUp(self):
        self.pristine = make_pristine()

    def test_apply_removes_call_and_marks(self):
        new_data, note = patch_units._cron_apply(self.pristine)
        self.assertNotEqual(new_data, self.pristine)
        self.assertIn(patch_units.CRON_MARKER, new_data)
        self.assertNotIn(patch_units.CRON_CALL_ANCHOR, new_data)   # 调用被移除
        self.assertNotIn(b"Failed to freeze session title", new_data)   # 日志串随整段一起移除
        self.assertTrue(note.startswith("applied"))

    def test_apply_idempotent(self):
        once, _ = patch_units._cron_apply(self.pristine)
        twice, note = patch_units._cron_apply(once)
        self.assertEqual(once, twice)
        self.assertIsNone(note)

    def test_anchor_missing_reports_unavailable(self):
        data = self.pristine.replace(b"Failed to freeze session title after CronCreate", b"nothing here")
        self.assertEqual(patch_units._cron_status(data), "unavailable")
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertTrue(note.startswith("skip:"))

    def test_structure_drift_skipped(self):
        # try 与 if 间距超限（>40）→ 结构漂移，安全跳过
        data = self.pristine.replace(b"if(a){try{", b"if(a){" + b"let z=9;" * 6 + b"try{")
        self.assertEqual(patch_units._cron_status(data), "absent")   # 锚点串还在，可应用姿态
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertIn("skip-unknown", note)

    def test_span_with_double_call_skipped(self):
        # span 里出现两次 setCustomSessionTitle → 校验失败不应用
        data = self.pristine.replace(b"let pad6=6;", b"let pad6=6;setCustomSessionTitle(c,\"x\");")
        new_data, note = patch_units._cron_apply(data)
        self.assertEqual(new_data, data)
        self.assertIn("skip-unknown", note)

    def test_status_three_states(self):
        self.assertEqual(patch_units._cron_status(self.pristine), "absent")
        self.assertEqual(patch_units._cron_status(make_applied(self.pristine)), "applied")
        self.assertEqual(patch_units._cron_status(b"console.log(1)"), "unavailable")

    def test_legacy_marker_from_zcode_local_patches_recognized(self):
        """zcode-local-patches 打的标记带日期后缀（同一前缀）——本模块识别为已应用，不重复应用。"""
        legacy = self.pristine[:10] + patch_units.CRON_MARKER + b" 2026-12-20*/" + self.pristine[10:]
        self.assertEqual(patch_units._cron_status(legacy), "applied")
        new_data, note = patch_units._cron_apply(legacy)
        self.assertEqual(new_data, legacy)
        self.assertIsNone(note)


class UnitWorkflow(unittest.TestCase):
    """流程级：apply_runtime_units 的备份、开关语义与 restore 重建（全在临时目录）。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        (base / "glm").mkdir()
        self.pristine = make_pristine()
        runtime = base / "glm" / "zcode.cjs"
        runtime.write_bytes(self.pristine)
        self.runtime = runtime
        self.asar = base / "app.asar"          # 只用于同目录推导，不必真实存在
        self.asar.write_bytes(b"PK\x03\x04")   # 同上，占位
        self.flags_on = {}                     # 缺省 → cron-title 按 default（开）
        self.flags_off = {"enhance_patch_cron_title": False}

    def tearDown(self):
        self.tmp.cleanup()

    def test_install_flow_backup_apply_idempotent(self):
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertTrue(report["present"])
        self.assertEqual(report["units"]["cron-title"]["status"], "applied")
        patched = self.runtime.read_bytes()
        self.assertIn(patch_units.CRON_MARKER, patched)
        backup = self.runtime.with_name(self.runtime.name + patch_units.BACKUP_SUFFIX)
        self.assertTrue(backup.is_file())
        self.assertEqual(backup.read_bytes(), self.pristine)   # 备份=触碰前状态
        # 幂等：再跑一遍不改动
        report2 = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertEqual(self.runtime.read_bytes(), patched)
        self.assertEqual(report2["units"]["cron-title"]["status"], "applied")

    def test_disabled_by_explicit_false(self):
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_off)
        self.assertEqual(report["units"]["cron-title"], {"status": "disabled"})
        self.assertEqual(self.runtime.read_bytes(), self.pristine)   # 文件未动
        backup = self.runtime.with_name(self.runtime.name + patch_units.BACKUP_SUFFIX)
        self.assertFalse(backup.exists())   # 没有单元触碰 → 不建备份

    def test_explicit_true_on_pristine(self):
        report = patch_units.apply_runtime_units(self.asar, flags={"enhance_patch_cron_title": True})
        self.assertEqual(report["units"]["cron-title"]["status"], "applied")
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes())

    def test_target_missing_skips(self):
        self.runtime.unlink()
        report = patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        self.assertFalse(report["present"])

    def test_restore_rebuilds_from_backup_by_flags(self):
        patch_units.apply_runtime_units(self.asar, flags=self.flags_on)   # 打上 + 建备份
        report = patch_units.restore_runtime_units(self.asar, flags=self.flags_off)
        self.assertTrue(report["restored"])
        self.assertEqual(report["units"]["cron-title"], {"status": "disabled"})
        self.assertEqual(self.runtime.read_bytes(), self.pristine)   # 关闭态重建 = pristine（卸载语义）
        # 再按开启重建 = 重新打上
        patch_units.restore_runtime_units(self.asar, flags=self.flags_on)
        self.assertIn(patch_units.CRON_MARKER, self.runtime.read_bytes())

    def test_restore_without_backup_warns(self):
        report = patch_units.restore_runtime_units(self.asar, flags=self.flags_on)
        self.assertFalse(report["restored"])

    def test_status_report(self):
        st = patch_units.units_status(self.asar)
        self.assertTrue(st["present"])
        self.assertFalse(st["backup"])
        self.assertEqual(st["units"]["cron-title"]["status"], "absent")
        patch_units.apply_runtime_units(self.asar, flags=self.flags_on)
        st2 = patch_units.units_status(self.asar)
        self.assertTrue(st2["backup"])
        self.assertEqual(st2["units"]["cron-title"]["status"], "applied")


if __name__ == "__main__":
    unittest.main()
