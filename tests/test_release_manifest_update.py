# -*- coding: utf-8 -*-
"""scripts/release_manifest_update.py：发版后 CI 推进版本清单的逻辑（渠道分支三字段 / 根清单回填）。

clean 分叉的渠道分支是孤儿单文件分支，清单提交由 CI 在 Release 创建后自动完成；这里锁住：
只动该动的字段、不倒退版本、仓库对不上或锚点不唯一时不动文件、重复执行不产生第二个提交。
"""
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from tests.helpers.py_test_support import load_module  # noqa: E402

SCRIPT = ROOT / "scripts" / "release_manifest_update.py"
mod = load_module("release_manifest_update_tool", SCRIPT)

OLD_SHA = "a" * 64
NEW_SHA = "b" * 64
ZERO_SHA = "0" * 64
REPO = "neoblackxt/zcode-token-usage-statusbar"


def release(version="1.5.27", sha=NEW_SHA, repository=REPO):
    return {"schemaVersion": 1, "repository": repository, "version": version, "tag": "v" + version,
            "pluginId": "zcode-token-usage-statusbar@zusage-marketplace",
            "asset": {"name": "zcode-token-usage-statusbar-v%s.zip" % version, "size": 1, "sha256": sha}}


def catalog(version="1.5.24", sha=OLD_SHA, repository=REPO):
    return json.dumps({
        "name": "zusage-marketplace",
        "description": "插件市场（clean 分叉）",
        "owner": {"name": "x", "url": "https://github.com/%s" % repository},
        "plugins": [{
            "name": "zcode-token-usage-statusbar",
            "source": {"source": "url", "type": "zip",
                       "url": "https://github.com/%s/releases/download/v%s/zcode-token-usage-statusbar-v%s.zip"
                              % (repository, version, version),
                       "sha256": sha, "path": "plugins/zcode-token-usage-statusbar", "stripRoot": False},
            "icon": "https://cdn.jsdelivr.net/gh/%s@clean/docs/promo/icon.webp" % repository,
            "description": "中文说明",
            "description_i18n": {"en": "English description", "zh-CN": "中文说明"},
            "version": version,
        }],
    }, ensure_ascii=False, indent=2) + "\n"


class ChannelUpdateTests(unittest.TestCase):
    def test_only_three_fields_change_and_the_rest_is_preserved(self):
        before = catalog()
        after, summary = mod.update_channel(before, release())
        self.assertEqual(summary, "1.5.24 -> 1.5.27，sha256 %s…" % NEW_SHA[:12])
        old_lines, new_lines = before.splitlines(), after.splitlines()
        self.assertEqual(len(old_lines), len(new_lines))
        changed = [(a.strip(), b.strip()) for a, b in zip(old_lines, new_lines) if a != b]
        self.assertEqual(sorted(a for a, _ in changed), sorted([
            '"sha256": "%s",' % OLD_SHA,
            '"version": "1.5.24"',
            '"url": "https://github.com/%s/releases/download/v1.5.24/zcode-token-usage-statusbar-v1.5.24.zip",'
            % REPO]))
        entry = json.loads(after)["plugins"][0]
        self.assertEqual(entry["source"]["sha256"], NEW_SHA)
        self.assertEqual(entry["version"], "1.5.27")
        self.assertTrue(entry["source"]["url"].endswith("/v1.5.27/zcode-token-usage-statusbar-v1.5.27.zip"))
        # 资产地址带版本目录，目录段也要跟着换（只换文件名会得到 …/download/v1.5.24/…-v1.5.27.zip）
        self.assertEqual(entry["source"]["url"],
                         "https://github.com/%s/releases/download/v1.5.27/zcode-token-usage-statusbar-v1.5.27.zip" % REPO)
        # i18n、图标、描述与 LF 行尾原样
        self.assertEqual(entry["description_i18n"], {"en": "English description", "zh-CN": "中文说明"})
        self.assertIn("icon.webp", entry["icon"])
        self.assertTrue(after.endswith("}\n") and "\r" not in after)

    def test_rerun_is_a_no_op(self):
        once, _ = mod.update_channel(catalog(), release())
        twice, summary = mod.update_channel(once, release())
        self.assertEqual(twice, once)
        self.assertEqual(summary, "1.5.27 -> 1.5.27，sha256 %s…" % NEW_SHA[:12])

    def test_zero_placeholder_in_the_channel_is_replaced_like_any_old_hash(self):
        after, _ = mod.update_channel(catalog(sha=ZERO_SHA), release())
        self.assertEqual(json.loads(after)["plugins"][0]["source"]["sha256"], NEW_SHA)

    def test_never_moves_backwards(self):
        with self.assertRaises(mod.NotApplicable):
            mod.update_channel(catalog(version="1.5.28"), release(version="1.5.27"))

    def test_refuses_a_catalog_that_points_at_another_repository(self):
        with self.assertRaises(mod.ManifestError):
            mod.update_channel(catalog(repository="ByteRax/zcode-token-usage-statusbar"), release())

    def test_refuses_malformed_catalogs(self):
        """对不上就不猜：两个条目、坏 JSON、非 url+zip 形态、旧哈希在别处也出现（锚点不唯一）。"""
        for broken in (catalog() + catalog(), "{bad json",
                       catalog().replace('"source": "url"', '"source": "github"'),
                       catalog(version="1.5"), json.dumps({"plugins": []}) + "\n"):
            with self.subTest(head=broken[:40]), self.assertRaises(mod.ManifestError):
                mod.update_channel(broken, release())
        duplicated_hash = catalog().replace("中文说明", OLD_SHA)   # 两处描述里也出现旧哈希
        self.assertGreater(duplicated_hash.count(OLD_SHA), 1)
        with self.assertRaises(mod.ManifestError):
            mod.update_channel(duplicated_hash, release())

    def test_refuses_malformed_release_manifests(self):
        """tag 与 version 对不上、不是三段版本、哈希不是 64 位小写十六进制、缺仓库名。"""
        for broken in ({"tag": "v9.9.9"}, {"version": "1.5"}, {"version": "1.5.27.1"}, {"repository": ""},
                       {"asset": {"name": "x.zip", "sha256": "zz"}},
                       {"asset": {"name": "x.zip", "sha256": NEW_SHA.upper()}},
                       {"asset": {"name": "x.zip"}}):
            with self.subTest(broken=broken), self.assertRaises(mod.ManifestError):
                self._load_from_dict(dict(release(), **broken))
        self.assertEqual(self._load_from_dict(release())["version"], "1.5.27")

    @staticmethod
    def _load_from_dict(data):
        with tempfile.TemporaryDirectory() as td:
            path = pathlib.Path(td) / "release-manifest.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            return mod._load(str(path))


class BackfillTests(unittest.TestCase):
    def test_replaces_the_placeholder_hash_and_keeps_everything_else(self):
        before = catalog(version="1.5.27", sha=ZERO_SHA)
        after, summary = mod.update_backfill(before, release())
        self.assertEqual(summary, "sha256 %s… -> %s…" % (ZERO_SHA[:12], NEW_SHA[:12]))
        self.assertEqual(after, before.replace(ZERO_SHA, NEW_SHA))
        self.assertEqual(json.loads(after)["plugins"][0]["version"], "1.5.27")
        self.assertIn("/releases/download/v1.5.27/zcode-token-usage-statusbar-v1.5.27.zip",
                      json.loads(after)["plugins"][0]["source"]["url"])

    def test_rerun_is_a_no_op(self):
        once, _ = mod.update_backfill(catalog(version="1.5.27", sha=ZERO_SHA), release())
        twice, _ = mod.update_backfill(once, release())
        self.assertEqual(twice, once)

    def test_not_applicable_when_the_root_catalog_still_names_another_version(self):
        with self.assertRaises(mod.NotApplicable):
            mod.update_backfill(catalog(version="1.5.26", sha=ZERO_SHA), release())
        with self.assertRaises(mod.NotApplicable):
            mod.update_backfill(catalog(version="1.5.28"), release(version="1.5.27"))

    def test_refuses_same_version_with_a_foreign_asset_name(self):
        text = catalog(version="1.5.27", sha=ZERO_SHA).replace(
            "zcode-token-usage-statusbar-v1.5.27.zip", "someone-elses-package.zip")
        with self.assertRaises(mod.ManifestError):
            mod.update_backfill(text, release())


class CliTests(unittest.TestCase):
    def run_cli(self, mode, catalog_text, release_data):
        td = tempfile.TemporaryDirectory(prefix="zusage-manifest-update-")
        self.addCleanup(td.cleanup)
        base = pathlib.Path(td.name)
        (base / "marketplace.json").write_bytes(catalog_text.encode("utf-8"))
        (base / "release-manifest.json").write_text(json.dumps(release_data), encoding="utf-8")
        env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1")
        proc = subprocess.run([sys.executable, "-B", str(SCRIPT), mode, str(base / "marketplace.json"),
                               str(base / "release-manifest.json")],
                              capture_output=True, encoding="utf-8", errors="replace", timeout=30, env=env)
        return proc.returncode, proc.stdout, proc.stderr, (base / "marketplace.json").read_bytes()

    def test_exit_codes_and_file_state(self):
        code, out, _, data = self.run_cli("channel", catalog(), release())
        self.assertEqual(code, 0)
        self.assertEqual(data, mod.update_channel(catalog(), release())[0].encode("utf-8"))
        self.assertIn("已更新", out)
        code, out, _, data_again = self.run_cli("channel", data.decode("utf-8"), release())
        self.assertEqual(code, 0)
        self.assertIn("无需更新", out)
        self.assertEqual(data_again, data)
        older = catalog(version="1.5.28")
        code, out, err, data = self.run_cli("channel", older, release())
        self.assertEqual((code, data, err), (mod.EXIT_SKIP, older.encode("utf-8"), ""))
        self.assertIn("跳过", out)
        foreign = catalog(repository="ByteRax/zcode-token-usage-statusbar")
        code, out, err, data = self.run_cli("channel", foreign, release())
        self.assertEqual((code, data, out), (mod.EXIT_ERROR, foreign.encode("utf-8"), ""))
        self.assertIn("失败", err)
        code, out, err, data = self.run_cli("backfill", catalog(version="1.5.27", sha=ZERO_SHA), release())
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(json.loads(data.decode("utf-8"))["plugins"][0]["source"]["sha256"], NEW_SHA)
        code, out, _, data = self.run_cli("backfill", catalog(version="1.5.26", sha=ZERO_SHA), release())
        self.assertEqual((code, data), (mod.EXIT_SKIP, catalog(version="1.5.26", sha=ZERO_SHA).encode("utf-8")))

    def test_bad_invocation_prints_usage_and_exits_two(self):
        proc = subprocess.run([sys.executable, "-B", str(SCRIPT)], capture_output=True, encoding="utf-8",
                              errors="replace", timeout=30)
        self.assertEqual(proc.returncode, 2)
        self.assertIn("channel", proc.stderr)


if __name__ == "__main__":
    unittest.main()
