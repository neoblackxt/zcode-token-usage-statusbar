# -*- coding: utf-8 -*-
"""独立安装器 install.py 的自愈监听缺省（clean 分叉）：只有显式写 --watch 才登记。

上游缺省登记（没写 --no-watch 就登记一个系统级后台监听，ZCode 升级后自动改写客户端文件补回注入）；
分叉不登记（原则 4：自动修复一律禁止），要用的人显式写 --watch。全程 --dry-run、不落任何盘，
只看安装器打印的动作；帮助文案另核对两种语言都写明缺省不登记。
"""
import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tests.helpers.py_test_support import load_module  # noqa: E402

INSTALL = load_module("install_watch_default_test", ROOT / "install.py")
WATCH_LINE = "[watch] (dry-run) register background app.asar auto-heal watcher"
INJECT_LINE = "[inject] (dry-run) python patch_install.py install"


def run_installer(extra_args, env=None):
    """跑一次 --dry-run 安装，返回标准输出。落盘的步骤（运行时复制、配置生成）替换成空操作；
    两个「隔离环境」变量显式清空，结论不随运行测试的机器环境变。"""
    with tempfile.TemporaryDirectory(prefix="zusage-install-watch-") as temporary:
        asar = Path(temporary) / "app.asar"
        asar.write_bytes(b"fixture")
        argv = ["install.py", "--asar", str(asar), "--dry-run", "--no-mcp", "--lang", "en"] + list(extra_args)
        environ = {"ZUSAGE_NO_MONITOR": "", "RAXBOX_NO_WATCHER": ""}
        environ.update(env or {})
        out = io.StringIO()
        with mock.patch.object(INSTALL, "DATA_DIR", Path(temporary) / "data"), \
                mock.patch.object(INSTALL, "copy_runtime"), \
                mock.patch.object(INSTALL, "prepare_config"), \
                mock.patch.dict("os.environ", environ), \
                mock.patch.object(sys, "argv", argv), \
                contextlib.redirect_stdout(out):
            code = INSTALL.main()
        assert code == 0, out.getvalue()
        return out.getvalue()


def installer_help(lang):
    with tempfile.TemporaryDirectory(prefix="zusage-install-watch-help-") as temporary:
        argv = ["install.py", "--help", "--lang", lang]
        out = io.StringIO()
        # argparse 打印帮助后抛 SystemExit(0)：吞掉，只留帮助文本
        with mock.patch.object(INSTALL, "DATA_DIR", Path(temporary) / "data"), \
                mock.patch.object(sys, "argv", argv), \
                contextlib.redirect_stdout(out), \
                contextlib.suppress(SystemExit):
            INSTALL.main()
        # argparse 按终端宽度折行，断行可能落在本断言的短语中间：比对前把空白归一
        return " ".join(out.getvalue().split())


class InstallWatchDefaultTests(unittest.TestCase):
    def test_default_install_does_not_register_the_watcher(self):
        out = run_installer([])
        self.assertIn(INJECT_LINE, out)            # 安装链走到了最后一步，不是半路退出
        self.assertNotIn(WATCH_LINE, out)

    def test_explicit_watch_registers_it(self):
        self.assertIn(WATCH_LINE, run_installer(["--watch"]))

    def test_no_watch_wins_when_both_are_given(self):
        self.assertNotIn(WATCH_LINE, run_installer(["--watch", "--no-watch"]))

    def test_isolated_environment_never_registers(self):
        for name in ("ZUSAGE_NO_MONITOR", "RAXBOX_NO_WATCHER"):
            with self.subTest(variable=name):
                self.assertNotIn(WATCH_LINE, run_installer(["--watch"], {name: "1"}))

    def test_help_text_states_that_the_watcher_is_off_by_default(self):
        self.assertIn("Off by default in this fork", installer_help("en"))
        self.assertIn("默认不登记", installer_help("zh"))
        self.assertNotIn("默认开启", installer_help("zh"))


if __name__ == "__main__":
    unittest.main()
