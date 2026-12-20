# -*- coding: utf-8 -*-
"""scripts/release_fork_check.py：发布包分叉原则核对的隔离测试。

用 release_tool 真实构建一次插件 ZIP（与 CI 同款参数），核对真实包通过；
再逐项注入回归形态（上下文注入、缺省开的守卫、hook 里的安装调用、指向上游的随包文档），
确认每一种都被点名拦下——只测「真包通过」的话，检查被改弱了也不会红。
"""
import io
import re
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from tests.helpers.py_test_support import load_module  # noqa: E402

TOOL = load_module("release_fork_check_under_test", ROOT / "scripts" / "release_fork_check.py")
PREFIX = TOOL.PREFIX


def build_package():
    release_tool = load_module("release_fork_check_release_tool", ROOT / "release_tool.py")
    with tempfile.TemporaryDirectory(prefix="zusage-fork-check-") as temporary:
        out = Path(temporary) / "out"
        release_tool.build(ROOT, "neoblackxt/zcode-token-usage-statusbar", out)
        package = next(out.glob("*.zip"))
        return package.read_bytes()


class ReleaseForkCheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.package = build_package()
        with zipfile.ZipFile(io.BytesIO(cls.package)) as archive:
            cls.files = {info.filename: archive.read(info) for info in archive.infolist() if not info.is_dir()}

    def names(self, failures):
        return sorted({name for name, _ in failures})

    def test_real_package_passes_every_check(self):
        failures = TOOL.check(self.files)
        self.assertEqual(failures, [], "\n".join("%s：%s" % item for item in failures))
        with tempfile.TemporaryDirectory(prefix="zusage-fork-check-cli-") as temporary:
            package = Path(temporary) / "zcode-token-usage-statusbar-v0.0.0.zip"
            package.write_bytes(self.package)
            self.assertEqual(TOOL.main(["--zip", str(package)]), 0)

    def test_regressions_are_each_named(self):
        def inject_call(files, call):
            body = files[PREFIX + "overlay_install.py"].decode("utf-8")
            marker = "        ok = _install_overlay(runtime, pi)\n"
            assert marker in body, "overlay_install.py 里找不到安装调用锚点"
            out = dict(files)
            out[PREFIX + "overlay_install.py"] = body.replace(marker, marker + "        if ok:\n            " + call + "\n", 1).encode("utf-8")
            return out

        def mutated(member, before, after):
            files = dict(self.files)
            source = files[PREFIX + member].decode("utf-8")
            self.assertIn(before, source, member + " 里找不到待替换的片段：" + before)
            files[PREFIX + member] = source.replace(before, after, 1).encode("utf-8")
            return files

        cases = (
            ("prompt-submit 零注入", mutated("hooks/prompt-submit.py", 'emit("")', 'emit("请转述这段话")')),
            ("session-start 零注入", mutated("hooks/session-start.py", "\n", '\nout["hookSpecificOutput"] = {"additionalContext": "x"}\n')),
            ("守卫 auto_compact_patch", mutated("inject-main.cjs", "auto_compact_patch === true", "auto_compact_patch !== false")),
            ("守卫 cdp_debug_port", mutated("inject-main.cjs", "cdp_debug_port === true", "cdp_debug_port !== false")),
            ("守卫 mobile_relay", mutated("mobile-relay.cjs", "strictOptIn === true", "strictOptIn !== false")),
            ("守卫 pricing.fetch", mutated("token_pricing.py", '"fetch": False', '"fetch": True')),
            ("守卫 plugin_auto_update", mutated("plugin_auto_update.py",
                                                'cfg.get("plugin_auto_update", False) is not True',
                                                'cfg.get("plugin_auto_update", True) is not True')),
            ("守卫 资源中心总开关", mutated("overlay.js", "schemaVersion: 2, enabled: false", "schemaVersion: 2, enabled: true")),
            ("守卫 资源中心总开关", mutated("overlay.js", "bool(c.enabled, dflt.enabled)", "bool(c.enabled, true)")),
            ("守卫 suggest_enabled", mutated("inject-main.cjs", "readCfgCached().suggest_enabled === true",
                                            "readCfgCached().suggest_enabled !== false")),
            ("守卫 轮播扩展词包远程下载", mutated("overlay.js", "extraFetch: false", "extraFetch: true")),
            ("守卫 轮播扩展词包远程下载", mutated("overlay.js", "raw.extraFetch === true", "raw.extraFetch !== false")),
            ("守卫 轮播扩展词包远程下载", mutated("overlay.js", "if (!zuRotExtraFetchOptedIn()) return;", "")),
            ("守卫 不登记系统级自愈监听", inject_call(dict(self.files), "_sync_launchd_watcher(runtime, pi, enabled=True)")),
            ("守卫 体检自愈监听行按分叉陈述", mutated("overlay_install.py",
                                                   "本分叉不登记自愈监听；ZCode 升级后请重新运行 /install-overlay",
                                                   "下次会话启动会自动补注册，也可运行 /install-overlay 立即注册")),
            ("守卫 像素伙伴默认全员休息", mutated("overlay.js", "mascotEnabled: 0", "mascotEnabled: 1")),
            ("守卫 昼夜摆件默认关", mutated("overlay.js", "dayNight: false", "dayNight: true")),
            ("守卫 昼夜摆件默认关", mutated("pet-library.cjs", "dayNight: false", "dayNight: true")),
            ("主题下载源指向本分叉", mutated("theme-trust.cjs",
                                           TOOL.FORK_URL + "/releases/download/themes-catalog/<channel>.json",
                                           "https://github.com/ByteRax/zcode-token-usage-statusbar/releases/download/themes-catalog/<channel>.json")),
            ("主题下载源指向本分叉", mutated("theme-trust.cjs",
                                           TOOL.FORK_URL + "/releases/download/themes-objects/<assetName>",
                                           "https://github.com/ByteRax/zcode-token-usage-statusbar/releases/download/themes-objects/<assetName>")),
            ("随包文档不指上游", mutated("README.md", "\n", "\n镜像地址 https://gitcode.com/tanranran/zcode-token-usage-statusbar.git#plugin-releases-gitcode\n")),
        )
        for expected, files in cases:
            with self.subTest(expect=expected):
                self.assertIn(expected, self.names(TOOL.check(files)))

    def test_hook_install_calls_and_upstream_payload_are_caught(self):
        installer = self.files[PREFIX + "overlay_install.py"].decode("utf-8")
        header = re.search(r"(?m)^def run_hook\([^\n]*\n", installer)
        self.assertIsNotNone(header, "找不到 run_hook 的函数头")
        # 在函数体第一行之前塞一次安装调用：无论上游以后给安装函数起什么名字，
        # 含 install / bridge / patch / stash / nudge / ensure_ 片段的调用都要被拦
        for call in ("ensure_archive_patches(pi)", "_install_overlay(runtime, pi)", "ensure_renderer_bridge(pi)",
                     "ensure_mobile_relay_stash(pi)", "_nudge(out, PREFIX + '装一下')"):
            with self.subTest(call=call):
                body = installer[:header.end()] + "    " + call + "\n" + installer[header.end():]
                files = dict(self.files)
                files[PREFIX + "overlay_install.py"] = body.encode("utf-8")
                self.assertIn("run_hook 不自动安装", self.names(TOOL.check(files)))
        # 只读的运行目录同步、按配置启动的更新检查不算安装：真实包的 run_hook 本来就调它们
        self.assertNotIn("run_hook 不自动安装", self.names(TOOL.check(self.files)))
        # Zero-Patch 的「转述」载荷回来了：注释里提到不算，标识符出现才算
        files = dict(self.files)
        files[PREFIX + "overlay_install.py"] = (installer + '\nZERO_PATCH_CONTEXT = "请在回复正文第一行转述"\n').encode("utf-8")
        self.assertIn("无 Zero-Patch 转述载荷", self.names(TOOL.check(files)))
        # visible_context 不再恒空
        files = dict(self.files)
        notice = self.files[PREFIX + "restart_notice.py"].decode("utf-8")
        files[PREFIX + "restart_notice.py"] = notice.replace('    return ""\n', '    return message\n', 1).encode("utf-8")
        self.assertIn("visible_context 恒空", self.names(TOOL.check(files)))


if __name__ == "__main__":
    unittest.main()
