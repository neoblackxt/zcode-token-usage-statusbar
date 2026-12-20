# -*- coding: utf-8 -*-
"""scripts/release_theme_assets.py：clean 分叉主题资产发布的契约。

主插件不带主题引擎与主题包，用户应用主题时从信任根 theme-trust.cjs 所指的 GitHub Release 下载；
clean 分叉的信任根指向本仓，所以主题资产要发到本仓的两个滚动标签（themes-objects / themes-catalog）。
这里锁住：

- 仓库里的两份信任根指向本分叉（地址逐字对上、不带上游仓库）；
- 清单由上游工具生成，只是有效期换成分叉的值（上游缺省 30 天，过期后装不了新主题）；
- 序号规则：不低于分叉起点，且高于上游与本仓已发布的（客户端把两边的清单记在同一份状态里，
  低序号按重放拒绝）；
- 发布顺序与回读：先对象后清单、对象核对不过就不动清单、两个 Release 都不标为最新（油猴脚本的
  更新地址认「最新 Release」）、线上读不到就拒绝；
- 只读核对能点名线上与源码的每一种不一致。

真实构建一次（约三秒，缺 node 时跳过）全体用例复用；线上交互全部走不联网的 gh 替身。
"""
import contextlib
import hashlib
import io
import json
import pathlib
import sys
import tempfile
import unittest
import unittest.mock
from datetime import datetime, timedelta, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from tests.helpers.py_test_support import load_module, real_node  # noqa: E402

SCRIPT = ROOT / "scripts" / "release_theme_assets.py"
mod = load_module("release_theme_assets_tool", SCRIPT)
NODE = real_node()
NOW = datetime(2026, 12, 20, 9, 0, 0, tzinfo=timezone.utc)
FORK, UPSTREAM = mod.FORK_REPO, mod.UPSTREAM_REPO
CATALOG_URL = "https://github.com/%s/releases/download/themes-catalog/<channel>.json" % FORK
OBJECTS_URL = "https://github.com/%s/releases/download/themes-objects/<assetName>" % FORK
SHARED = {}


def recanonical(doc):
    """与上游工具同一副属性的清单字节（键排序、紧凑分隔）。"""
    return json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def catalog_like(stage, sequence, mutate=None):
    """拿分叉清单改出一份「别处发布的清单」：换序号，可再改内容。"""
    doc = json.loads(stage.catalog_bytes.decode("utf-8"))
    doc["sequence"] = sequence
    if mutate:
        mutate(doc)
    return recanonical(doc)


def staged():
    """真实构建一次，全体用例复用。"""
    if NODE is None:
        raise unittest.SkipTest("node 缺失（PATH 或 ZUSAGE_TEST_NODE）：构建主题包依赖 node")
    if "stage" not in SHARED:
        SHARED["tmp"] = tempfile.TemporaryDirectory(prefix="zusage-theme-assets-")
        SHARED["tp"] = mod.load_theme_pkg()
        SHARED["stage"] = mod.stage(ROOT, pathlib.Path(SHARED["tmp"].name) / "stage", mod.FIRST_SEQUENCE,
                                    now=NOW, tp=SHARED["tp"])
    return SHARED["stage"], SHARED["tp"]


class FakeGh:
    """gh 的不联网替身：{仓库: {标签: {资产名: 字节}}}。记下每条命令供断言顺序。"""

    def __init__(self):
        self.releases = {}
        self.commands = []
        self.unreachable = set()   # 这些仓库的读取一律报错（模拟网络不通）

    def seed(self, repo, tag, assets):
        self.releases.setdefault(repo, {})[tag] = dict(assets)

    def run(self, argv):
        self.commands.append(list(argv))
        if argv[:2] == ["release", "view"] and argv[argv.index("--repo") + 1] in self.unreachable:
            return 1, "", "dial tcp: connection refused"
        return {"view": self._view, "create": self._create, "upload": self._upload, "download": self._download}[argv[1]](argv)

    @staticmethod
    def _spot(argv):
        return argv[2], argv[argv.index("--repo") + 1]

    def _view(self, argv):
        tag, repo = self._spot(argv)
        release = self.releases.get(repo, {}).get(tag)
        if release is None:
            return 1, "", "release not found"
        assets = [{"name": name, "size": len(data), "digest": "sha256:" + hashlib.sha256(data).hexdigest()}
                  for name, data in sorted(release.items())]
        return 0, json.dumps({"name": tag, "tagName": tag, "isDraft": False, "assets": assets}), ""

    def _create(self, argv):
        tag, repo = self._spot(argv)
        self.releases.setdefault(repo, {})[tag] = {}
        return 0, "", ""

    def _upload(self, argv):
        tag, repo = self._spot(argv)
        for item in argv[3:]:
            if item.startswith("--"):
                break
            self.releases[repo][tag][pathlib.Path(item).name] = pathlib.Path(item).read_bytes()
        return 0, "", ""

    def _download(self, argv):
        tag, repo = self._spot(argv)
        pattern, dest = argv[argv.index("--pattern") + 1], argv[argv.index("--dir") + 1]
        if pattern not in self.releases.get(repo, {}).get(tag, {}):
            return 1, "", "no assets match the file pattern"
        pathlib.Path(dest).mkdir(parents=True, exist_ok=True)
        (pathlib.Path(dest) / pattern).write_bytes(self.releases[repo][tag][pattern])
        return 0, "", ""


def verbs(fake):
    """命令序列，形如 [('view', 'themes-objects'), ('upload', 'themes-objects'), …]。"""
    return [(command[1], command[2]) for command in fake.commands]


def published(stage):
    """一份「已经按这份 Stage 发布过」的线上状态：上游现行清单（序号 501）＋本仓的清单与对象。"""
    fake = FakeGh()
    fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(stage, 501)})
    fake.seed(FORK, mod.CATALOG_TAG, {mod.CATALOG_ASSET: stage.catalog_bytes})
    fake.seed(FORK, mod.OBJECTS_TAG, {path.name: path.read_bytes() for path in stage.objects})
    return fake


def tool(fake, log):
    return mod.Gh(run=fake.run, log=log.append)


class TrustRootTests(unittest.TestCase):
    """仓库里的信任根指向本分叉；发布脚本只认这一种形状。"""

    @classmethod
    def setUpClass(cls):
        cls.tp = mod.load_theme_pkg()

    def test_repository_trust_roots_point_at_the_fork(self):
        for rel in mod.TRUST_FILES:
            text = (ROOT / rel).read_text(encoding="utf-8")
            self.assertIn(CATALOG_URL, text, rel + " 的清单地址不是本分叉的滚动标签")
            self.assertIn(OBJECTS_URL, text, rel + " 的对象地址不是本分叉的滚动标签")
            self.assertNotIn("ByteRax", text, rel + " 仍指向上游仓库（运行时会从别处下载代码并在本机执行）")
        self.assertEqual((ROOT / mod.TRUST_FILES[0]).read_bytes(), (ROOT / mod.TRUST_FILES[1]).read_bytes(),
                         "根正本与插件副本逐字节一致")
        self.assertEqual(mod.repo_of(mod.read_trust(self.tp, ROOT)), FORK)

    def test_policy_constants(self):
        # 上游工具缺省 30 天、靠频繁重发保鲜；本仓没有定时任务，有效期与序号起点是分叉自己的两条规则
        self.assertEqual(mod.CATALOG_TTL_DAYS, 3650)
        self.assertEqual(mod.FIRST_SEQUENCE, 100000)

    def test_only_a_single_github_source_shape_is_accepted(self):
        good = {"schema": 1, "channel": "stable", "test": False, "sources": [{
            "id": "github", "redirectHosts": [], "catalog": CATALOG_URL, "objects": OBJECTS_URL}]}
        self.assertEqual(mod.repo_of(good), FORK)
        bad = {
            "test 为 true": dict(good, test=True),
            "placeholder 为 true": dict(good, placeholder=True),
            "两个源": dict(good, sources=good["sources"] * 2),
            "没有源": dict(good, sources=[]),
            "清单地址不是滚动标签": dict(good, sources=[dict(good["sources"][0], catalog="https://github.com/%s/raw/stable.json" % FORK)]),
            "对象地址在别的仓库": dict(good, sources=[dict(good["sources"][0], objects="https://github.com/other/repo/releases/download/themes-objects/<assetName>")]),
            "http": dict(good, sources=[dict(good["sources"][0], catalog=CATALOG_URL.replace("https://", "http://"))]),
        }
        for name, trust in bad.items():
            with self.subTest(case=name), self.assertRaises(mod.ThemeAssetError) as caught:
                mod.repo_of(trust)
            self.assertEqual(caught.exception.code, "trust")

    def test_copies_must_be_identical_and_present(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary)
            text = (ROOT / mod.TRUST_FILES[0]).read_text(encoding="utf-8")
            for rel in mod.TRUST_FILES:
                (root / rel).parent.mkdir(parents=True, exist_ok=True)
                (root / rel).write_bytes(text.encode("utf-8"))
            self.assertEqual(mod.repo_of(mod.read_trust(self.tp, root)), FORK)
            (root / mod.TRUST_FILES[1]).write_bytes(text.replace("neoblackxt", "someone-else").encode("utf-8"))
            with self.assertRaises(mod.ThemeAssetError) as caught:
                mod.read_trust(self.tp, root)
            self.assertEqual(caught.exception.code, "trust")
            (root / mod.TRUST_FILES[1]).unlink()
            with self.assertRaises(mod.ThemeAssetError) as caught:
                mod.read_trust(self.tp, root)
            self.assertEqual(caught.exception.code, "trust")


class SequenceRuleTests(unittest.TestCase):
    def test_sequence_must_clear_start_and_both_published_numbers(self):
        self.assertIn("低于分叉起点", mod.sequence_problem(99_999, None, None))
        self.assertIn("不高于本仓已发布", mod.sequence_problem(100_000, 100_000, None))
        self.assertIn("不高于上游已发布", mod.sequence_problem(100_000, None, 100_000))
        self.assertIn("不高于上游已发布", mod.sequence_problem(100_000, None, 100_001))
        self.assertIsNone(mod.sequence_problem(100_000, None, 501))
        self.assertIsNone(mod.sequence_problem(100_001, 100_000, 501))

    def test_next_sequence_never_goes_back(self):
        self.assertEqual(mod.next_sequence(None), mod.FIRST_SEQUENCE)
        self.assertEqual(mod.next_sequence(501), mod.FIRST_SEQUENCE)
        self.assertEqual(mod.next_sequence(100_000), 100_001)
        self.assertEqual(mod.next_sequence(400_000), 400_001)


class StageTests(unittest.TestCase):
    """清单由上游工具生成，有效期换成分叉的值；本地演练通过。"""

    def setUp(self):
        self.stage, self.tp = staged()

    def test_catalog_is_the_upstream_tool_output_with_the_fork_ttl(self):
        default, _ = self.tp.generate_catalog(ROOT, self.stage.build_dir, self.stage.sequence, "stable", NOW)
        catalog = self.stage.catalog
        self.assertEqual(catalog["themes"], default["themes"])
        self.assertEqual(catalog["packages"], default["packages"])
        issued = datetime.strptime(catalog["issuedAt"], "%Y-%m-%dT%H:%M:%SZ")
        expires = datetime.strptime(catalog["expiresAt"], "%Y-%m-%dT%H:%M:%SZ")
        self.assertEqual(issued.replace(tzinfo=timezone.utc), NOW)
        self.assertEqual(expires - issued, timedelta(days=mod.CATALOG_TTL_DAYS))
        self.assertEqual(self.tp.CATALOG_TTL, timedelta(days=30), "换进上游工具模块的有效期常量没有换回去")
        self.assertFalse(any(package["id"].startswith("fixture.") for package in catalog["packages"]),
                         "测试夹具包进了发布清单")

    def test_release_dir_holds_exactly_what_the_catalog_lists(self):
        names = sorted(path.name for path in (self.stage.release_dir / "objects").iterdir())
        self.assertEqual(names, sorted(package["assetName"] for package in self.stage.catalog["packages"]))
        for package in self.stage.catalog["packages"]:
            blob = (self.stage.release_dir / "objects" / package["assetName"]).read_bytes()
            self.assertEqual(hashlib.sha256(blob).hexdigest(), package["compressedSha256"], package["assetName"])
            self.assertEqual(len(blob), package["compressedBytes"])
        self.assertEqual(self.stage.catalog_path.read_bytes(), self.stage.catalog_bytes)
        self.assertEqual(json.loads(self.stage.catalog_bytes.decode("utf-8"))["sequence"], self.stage.sequence)
        self.assertEqual(self.stage.repo, FORK)
        self.assertTrue(any(line.startswith("dry-run OK") for line in self.stage.dry_run_lines), self.stage.dry_run_lines)

    def test_repo_argument_must_agree_with_the_trust_root(self):
        fake, log = FakeGh(), []
        with tempfile.TemporaryDirectory() as work:
            with self.assertRaises(mod.ThemeAssetError) as caught:
                mod.plan(self.stage, self.tp, tool(fake, log), pathlib.Path(work), NOW, UPSTREAM)
        self.assertEqual(caught.exception.code, "repo")
        self.assertEqual(fake.commands, [], "仓库对不上时不该去读线上")


class PublishTests(unittest.TestCase):
    def setUp(self):
        self.stage, self.tp = staged()
        self.work = tempfile.TemporaryDirectory(prefix="zusage-theme-publish-")
        self.addCleanup(self.work.cleanup)

    def publish(self, fake):
        log = []
        lines = mod.publish(self.stage, self.tp, tool(fake, log), pathlib.Path(self.work.name), NOW, "clean")
        return lines, log

    def test_objects_first_catalog_last_and_never_latest(self):
        fake = FakeGh()
        fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(self.stage, 501)})
        lines, log = self.publish(fake)
        order = verbs(fake)
        first_upload, last_upload = order.index(("upload", mod.OBJECTS_TAG)), order.index(("upload", mod.CATALOG_TAG))
        self.assertLess(first_upload, last_upload, order)
        # 每个标签都是先看后建、建了才传
        for tag in (mod.OBJECTS_TAG, mod.CATALOG_TAG):
            seen, created, uploaded = (order.index((step, tag)) for step in ("view", "create", "upload"))
            self.assertLess(seen, created, order)
            self.assertLess(created, uploaded, order)
        creates = [command for command in fake.commands if command[1] == "create"]
        self.assertEqual(len(creates), 2)
        for command in creates:
            self.assertIn("--latest=false", command, "滚动标签不得标为最新 Release（油猴脚本的更新地址认最新位）")
            self.assertEqual(command[command.index("--target") + 1], "clean")
            self.assertEqual(command[command.index("--repo") + 1], FORK)
        for command in fake.commands:
            if command[1] == "upload":
                self.assertIn("--clobber", command)
                self.assertEqual(command[command.index("--repo") + 1], FORK)
        online = fake.releases[FORK]
        self.assertEqual(online[mod.CATALOG_TAG], {mod.CATALOG_ASSET: self.stage.catalog_bytes})
        for package in self.stage.catalog["packages"]:
            self.assertEqual(hashlib.sha256(online[mod.OBJECTS_TAG][package["assetName"]]).hexdigest(),
                             package["compressedSha256"])
        self.assertTrue(any("线上回读" in line for line in lines), lines)
        self.assertTrue(any("已创建 Release" in line for line in log))

    def test_publishing_the_same_bytes_again_touches_nothing(self):
        fake = published(self.stage)
        before = len(fake.commands)
        lines, _ = self.publish(fake)
        self.assertTrue(any("无需发布" in line for line in lines), lines)
        later = [item for item in verbs(fake)[before:] if item[0] != "download"]
        self.assertEqual(later, [("view", mod.CATALOG_TAG), ("view", mod.CATALOG_TAG)],
                         "重复发布只该读两边的线上清单（各一次查看、一次下载）")
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands[before:]))

    def test_same_sequence_with_other_bytes_is_refused(self):
        fake = published(self.stage)
        fake.releases[FORK][mod.CATALOG_TAG][mod.CATALOG_ASSET] = catalog_like(
            self.stage, self.stage.sequence, lambda doc: doc.update(expiresAt="2035-01-01T00:00:00Z"))
        with self.assertRaises(mod.ThemeAssetError) as caught:
            self.publish(fake)
        self.assertEqual(caught.exception.code, "sequence")
        self.assertIn("replayed_catalog", str(caught.exception))
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands))

    def test_sequence_not_above_upstream_is_refused(self):
        fake = FakeGh()
        fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(self.stage, self.stage.sequence)})
        with self.assertRaises(mod.ThemeAssetError) as caught:
            self.publish(fake)
        self.assertEqual(caught.exception.code, "sequence")
        self.assertIn("上游", str(caught.exception))
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands))

    def test_version_conflict_with_an_accepted_catalog_is_caught_before_upload(self):
        # 上游用同一个 id@version 发过别的内容：客户端已记下那份 rawSha256，新清单会被判「同版本不同内容」
        def other_fx(doc):
            for package in doc["packages"]:
                if package["id"] == "fx":
                    package["rawSha256"] = "0" * 64
        fake = FakeGh()
        fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(self.stage, 501, other_fx)})
        with self.assertRaises(mod.ThemeAssetError) as caught:
            self.publish(fake)
        self.assertEqual(caught.exception.code, "client_simulation")
        self.assertIn("version_conflict", str(caught.exception))
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands),
                         "上传前就该拦下，线上不该动")

    def test_object_readback_failure_leaves_the_catalog_alone(self):
        fake = FakeGh()
        original = fake._upload

        def corrupting(argv):
            code, out, err = original(argv)
            if code == 0 and argv[2] == mod.OBJECTS_TAG:
                victim = next(name for name in fake.releases[FORK][mod.OBJECTS_TAG] if not name.startswith("73eab"))
                fake.releases[FORK][mod.OBJECTS_TAG][victim] = b"broken bytes"
            return code, out, err

        fake._upload = corrupting
        with self.assertRaises(mod.ThemeAssetError) as caught:
            self.publish(fake)
        self.assertEqual(caught.exception.code, "objects_readback")
        self.assertIn("清单没有动", str(caught.exception))
        self.assertNotIn(mod.CATALOG_TAG, fake.releases[FORK], "对象核对不过时不得创建或更新清单 Release")

    def test_missing_digest_is_verified_by_downloading(self):
        fake = FakeGh()
        view = fake._view

        def without_digest(argv):
            code, out, err = view(argv)
            if code == 0 and argv[2] == mod.OBJECTS_TAG:
                doc = json.loads(out)
                for asset in doc["assets"]:
                    asset.pop("digest")
                out = json.dumps(doc)
            return code, out, err

        fake._view = without_digest
        fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(self.stage, 501)})
        lines, _ = self.publish(fake)
        self.assertTrue(any("对象回读" in line for line in lines), lines)
        downloaded = [command for command in fake.commands
                      if command[1] == "download" and command[2] == mod.OBJECTS_TAG]
        self.assertEqual(len(downloaded), 2 * len(self.stage.catalog["packages"]),
                         "每个对象各下载一次：回读核对一次，线上演练一次")

    def test_unreadable_remote_refuses_publish(self):
        for repo in (FORK, UPSTREAM):
            with self.subTest(unreachable=repo):
                fake = published(self.stage)
                fake.unreachable = {repo}
                with self.assertRaises(mod.ThemeAssetError) as caught:
                    self.publish(fake)
                self.assertEqual(caught.exception.code, "gh")
                self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands),
                                 "读不到线上序号不等于没有：拒绝发布，而不是放行")

    def test_plan_prints_the_command_order_and_passes(self):
        fake = published(self.stage)
        with tempfile.TemporaryDirectory() as work:
            code, lines = mod.plan(self.stage, self.tp, tool(fake, []), pathlib.Path(work), NOW, None)
        self.assertEqual(code, 0, lines)
        self.assertTrue(any("无需发布" in line for line in lines), lines)
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands), "plan 不写线上")

    def test_plan_reports_a_bad_sequence_without_refusing_to_run(self):
        fake = published(self.stage)
        other = catalog_like(self.stage, self.stage.sequence, lambda doc: doc.update(expiresAt="2035-01-01T00:00:00Z"))
        fake.releases[FORK][mod.CATALOG_TAG][mod.CATALOG_ASSET] = other
        with tempfile.TemporaryDirectory() as work:
            code, lines = mod.plan(self.stage, self.tp, tool(fake, []), pathlib.Path(work), NOW, None)
        self.assertEqual(code, 1, lines)
        self.assertTrue(any("不合规则" in line for line in lines), lines)


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.stage, self.tp = staged()
        self.work = tempfile.TemporaryDirectory(prefix="zusage-theme-check-")
        self.addCleanup(self.work.cleanup)

    def check(self, fake):
        log = []
        return mod.check(ROOT, self.tp, tool(fake, log), pathlib.Path(self.work.name), NOW, self.stage.build_dir)

    def test_online_assets_matching_the_source_pass(self):
        code, lines = self.check(published(self.stage))
        self.assertEqual(code, 0, lines)
        self.assertTrue(any("线上回读演练：通过" in line for line in lines), lines)
        self.assertFalse(any("[不一致]" in line for line in lines), lines)

    def test_nothing_published_is_named(self):
        fake = FakeGh()
        with self.assertRaises(mod.ThemeAssetError) as caught:
            self.check(fake)
        self.assertEqual(caught.exception.code, "not_published")
        self.assertIn("先发布主题资产", str(caught.exception))

    def test_every_drift_is_named(self):
        def drop_fx(doc):
            doc["packages"] = [package for package in doc["packages"] if package["id"] != "fx"]

        def add_fixture(doc):
            doc["packages"].append(dict(doc["packages"][0], id="fixture.rain"))

        def resize(doc):
            doc["packages"][0]["compressedBytes"] += 1

        def expire(doc):
            old = (NOW - timedelta(days=4000)).strftime("%Y-%m-%dT%H:%M:%SZ")
            doc.update(issuedAt=old, expiresAt=(NOW - timedelta(days=350)).strftime("%Y-%m-%dT%H:%M:%SZ"))

        cases = (
            ("线上清单的 packages 里缺 fx@1.0.0", drop_fx),
            ("线上清单的 packages 里多出 fixture.rain", add_fixture),
            ("有字段不同：compressedBytes", resize),
            ("线上清单已过期", expire),
        )
        for expected, mutate in cases:
            with self.subTest(expect=expected):
                fake = published(self.stage)
                fake.releases[FORK][mod.CATALOG_TAG][mod.CATALOG_ASSET] = catalog_like(
                    self.stage, self.stage.sequence, mutate)
                code, lines = self.check(fake)
                self.assertEqual(code, 1, lines)
                self.assertTrue(any("[不一致]" in line and expected in line for line in lines), lines)
        with self.subTest(expect="缺对象"):
            fake = published(self.stage)
            del fake.releases[FORK][mod.OBJECTS_TAG][self.stage.catalog["packages"][0]["assetName"]]
            code, lines = self.check(fake)
            self.assertEqual(code, 1, lines)
            self.assertTrue(any("缺对象" in line for line in lines), lines)
        with self.subTest(expect="对象字节被换"):
            fake = published(self.stage)
            name = self.stage.catalog["packages"][0]["assetName"]
            fake.releases[FORK][mod.OBJECTS_TAG][name] = bytes(byte ^ 0xFF for byte in fake.releases[FORK][mod.OBJECTS_TAG][name])
            code, lines = self.check(fake)
            self.assertEqual(code, 1, lines)
            self.assertTrue(any("摘要与清单不符" in line or "字节数是" in line for line in lines), lines)

    def test_catalog_drift_reports_each_kind(self):
        local = {"packages": [{"id": "a", "version": "1.0.0", "rawBytes": 1}], "themes": []}
        online = {"packages": [{"id": "b", "version": "2.0.0", "rawBytes": 2}], "themes": [{"id": "t", "version": "9.0.0"}]}
        drift = mod.catalog_drift(local, online)
        self.assertIn("线上清单的 packages 里缺 a@1.0.0", drift)
        self.assertIn("线上清单的 packages 里多出 b@2.0.0", drift)
        self.assertIn("线上清单的 themes 里多出 t@9.0.0", drift)
        self.assertEqual(mod.catalog_drift(local, {"packages": local["packages"], "themes": []}), [])
        changed = json.loads(json.dumps(local))
        changed["packages"][0]["rawBytes"] = 5
        self.assertEqual(mod.catalog_drift(local, changed), ["packages 的 a@1.0.0 有字段不同：rawBytes"])


class CommandLineTests(unittest.TestCase):
    def test_publish_without_yes_is_refused_before_any_network_or_build(self):
        def never(argv):
            raise AssertionError("不该调用 gh：" + " ".join(argv))

        with unittest.mock.patch.object(mod, "run_gh", never), unittest.mock.patch.object(mod, "stage", never), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(mod.main(["publish", "--sequence", "100000"]), 1)

    def test_repo_argument_must_agree_with_the_trust_root(self):
        def never(argv):
            raise AssertionError("不该调用 gh：" + " ".join(argv))

        with unittest.mock.patch.object(mod, "run_gh", never), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(mod.main(["check", "--repo", UPSTREAM]), 1)
            self.assertEqual(mod.main(["publish", "--sequence", "100000", "--yes", "--repo", UPSTREAM]), 1)

    def test_check_prints_a_clear_verdict(self):
        # 发布技能让人看「主题资产核对：一致」这一行来决定能不能发主插件：结论行不能少，不一致时要带上项数
        stage, _ = staged()
        out = io.StringIO()
        with unittest.mock.patch.object(mod, "run_gh", published(stage).run), contextlib.redirect_stdout(out):
            code = mod.main(["check"])
        lines = out.getvalue().splitlines()
        self.assertEqual(code, 0, lines)
        self.assertEqual(lines[-1], "主题资产核对：一致", lines)
        fake = published(stage)
        del fake.releases[FORK][mod.OBJECTS_TAG][stage.catalog["packages"][0]["assetName"]]
        out = io.StringIO()
        with unittest.mock.patch.object(mod, "run_gh", fake.run), contextlib.redirect_stdout(out):
            code = mod.main(["check"])
        lines = out.getvalue().splitlines()
        self.assertEqual(code, 1, lines)
        self.assertTrue(lines[-1].startswith("主题资产核对：") and lines[-1].endswith("项不一致"), lines)
        out = io.StringIO()
        with unittest.mock.patch.object(mod, "run_gh", FakeGh().run), contextlib.redirect_stdout(out):
            code = mod.main(["check"])
        self.assertEqual(code, 1, out.getvalue().splitlines())
        self.assertIn("先发布主题资产", out.getvalue().splitlines()[-1])

    def test_plan_runs_end_to_end_against_a_fake_github(self):
        stage, _ = staged()
        fake = FakeGh()
        fake.seed(UPSTREAM, mod.CATALOG_TAG, {mod.CATALOG_ASSET: catalog_like(stage, 501)})
        out = io.StringIO()
        with unittest.mock.patch.object(mod, "run_gh", fake.run), contextlib.redirect_stdout(out):
            code = mod.main(["plan", "--now", NOW.strftime("%Y-%m-%dT%H:%M:%SZ")])
        lines = out.getvalue().splitlines()
        self.assertEqual(code, 0, lines)
        self.assertTrue(any(line.startswith("清单：序号 %d" % mod.FIRST_SEQUENCE) for line in lines),
                        "本仓还没发布过：序号取分叉起点\n" + "\n".join(lines))
        uploads = [line for line in lines if "gh release upload" in line]
        self.assertIn(mod.OBJECTS_TAG, uploads[0], lines)
        self.assertIn(mod.CATALOG_TAG, uploads[1], lines)
        self.assertFalse(any(command[1] in ("create", "upload") for command in fake.commands), "plan 不写线上")


if __name__ == "__main__":
    unittest.main()
