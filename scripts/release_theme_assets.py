#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""clean 分叉的主题资产发布：构建、清单、演练、只读核对、上传与回读。

主插件不带主题引擎与主题包（上游 v1.5.35 起，specs/theme-on-demand.md）：用户在 ⚙「主题」里
应用 / 更新主题时，从信任根 theme-trust.cjs 所指的 GitHub Release 下载清单与包，校验后执行。
clean 分叉的信任根指向本仓（neoblackxt/zcode-token-usage-statusbar），所以主题资产发到本仓的两个
滚动标签上：

    themes-objects   资产名 <rawSha256>.<br>，内容寻址、不可变，重复上传无害
    themes-catalog   资产 stable.json（清单原始字节），同名覆盖

构建、清单生成、清单与对象的校验都用上游工具 scripts/theme_pkg.py（本脚本不改它）。这里补四件
分叉自己的事：

1. 清单有效期。上游工具缺省 30 天，过期后客户端拒绝新装主题（已装的照常用）；上游靠频繁重发
   清单保鲜，本仓没有定时任务，所以有效期放长（CATALOG_TTL_DAYS）。客户端不限最长有效期。
2. 清单序号。客户端把接受过的清单按序号记在宿主数据目录，上游版与分叉版共用一份记录；序号
   不高于已接受最高序号的清单按「重放」拒绝（replayed_catalog）。分叉的序号因此从 FIRST_SEQUENCE
   起，并且必须同时高于上游已发布的序号与本仓上一次发布的序号。
3. 发布顺序与回读。先对象、逐个核对摘要，后清单；上传清单之前先在本地演一遍「此前接受过
   上游清单或本仓上一份清单的客户端」，发布之后再把线上的清单与对象下载回来按客户端口径
   （上游工具的 dry-run）过一遍。顺序反了会出现「清单已到、对象 404」的窗口。
4. 不抢「最新 Release」位。油猴脚本的更新地址是 releases/latest/download/…，滚动标签的
   Release 一旦被标成最新，这个地址就指到没有脚本的 Release 上。两个 Release 一律 --latest=false。

用法：
    python release_theme_assets.py plan    [--sequence N] [--out 目录] [--ttl-days 天数]
    python release_theme_assets.py publish --sequence N --yes [--ttl-days 天数] [--target 分支或提交]
    python release_theme_assets.py check

plan     只在本地产物：构建、生成清单、本地演练，读两边的线上序号做核对，打印将要执行的 gh 命令
publish  plan 的全部核对通过后才上传：建两个滚动标签 Release（不存在时）、上传对象、逐个回读、
         上传清单、线上回读演练。除了 --yes 还要有当次明确授权——这是对外动作，不可撤回
check    只读：当前源码构建出的包与线上已发布的清单、对象逐项比对。发主插件之前必须是一致的，
         否则装了新插件的用户点「应用主题」会装到旧包或 404

退出码：0 通过；1 核对不通过或被拒绝；2 用法或环境错误（缺 node、缺 gh 等）。
"""
import argparse
import hashlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FORK_REPO = "neoblackxt/zcode-token-usage-statusbar"
UPSTREAM_REPO = "ByteRax/zcode-token-usage-statusbar"
OBJECTS_TAG, CATALOG_TAG, CATALOG_ASSET = "themes-objects", "themes-catalog", "stable.json"
CATALOG_URL_RE = re.compile(
    r"^https://github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)/releases/download/themes-catalog/<channel>\.json$")
TRUST_FILES = ("theme-trust.cjs", "plugins/zcode-token-usage-statusbar/theme-trust.cjs")
# 清单有效期（天）。有效期是「清单新鲜度」的上限，信任基础与插件包同源（同一仓库账号 + HTTPS），
# 放长不降低安全性；过期只影响新装主题。
CATALOG_TTL_DAYS = 3650
# 分叉清单序号的起点。上游的序号从 1 起慢慢涨（目前五百上下），分叉从十万个起，两边不会撞。
FIRST_SEQUENCE = 100000
VIEW_FIELDS = "name,tagName,isDraft,assets"
ISO = "%Y-%m-%dT%H:%M:%SZ"
OBJECTS_TITLE = "clean 分叉主题包对象（滚动标签）"
OBJECTS_NOTES = "内容寻址的主题包对象，资产名 = <rawSha256>.<br>。先于主题清单发布，重复上传无害。"
CATALOG_TITLE = "clean 分叉主题清单（滚动标签）"
CATALOG_NOTES = "主题清单 stable.json（channel=stable）。对象回读核对通过后才更新；不标为最新 Release。"


class ThemeAssetError(Exception):
    """携带机器可读 code 的核对失败或拒绝。"""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def load_theme_pkg():
    """上游工具 scripts/theme_pkg.py 的一份独立模块实例（不改它，也不往它所在目录加 sys.path）。"""
    path = Path(__file__).resolve().with_name("theme_pkg.py")
    spec = importlib.util.spec_from_file_location("theme_pkg_release_assets", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sha256_hex(data):
    return hashlib.sha256(data).hexdigest()


def parse_now(text):
    if text is None:
        return datetime.now(timezone.utc)
    try:
        return datetime.strptime(text, ISO).replace(tzinfo=timezone.utc)
    except ValueError:
        raise ThemeAssetError("bad_usage", "--now 需要 YYYY-MM-DDTHH:MM:SSZ 格式：%r" % text)


def iso(moment):
    return moment.strftime(ISO)


# ---------------------------------------------------------------- 信任根

def read_trust(tp, root):
    """根正本与插件副本必须逐字节一致；返回解析后的信任根。"""
    raw = []
    for rel in TRUST_FILES:
        path = Path(root) / rel
        if not path.is_file():
            raise ThemeAssetError("trust", "缺信任根 %s" % rel)
        raw.append(path.read_bytes())
    if raw[0] != raw[1]:
        raise ThemeAssetError("trust", "两份 theme-trust.cjs 不一致（先跑 python -B sync_plugin.py）")
    try:
        return tp.load_trust(Path(root) / TRUST_FILES[0])
    except tp.ThemePkgError as exc:
        raise ThemeAssetError("trust", "信任根无法解析：%s" % exc)


def repo_of(trust):
    """信任根所指的仓库（OWNER/REPO）。只认「恰好一个源、两个地址都是这个仓库 Release 的滚动标签」这一种形状。"""
    sources = trust.get("sources")
    if trust.get("test") is True or trust.get("placeholder") is True \
            or not isinstance(sources, list) or len(sources) != 1 or not isinstance(sources[0], dict):
        raise ThemeAssetError("trust", "信任根不是单一源的生产值（test / placeholder 为 true，或 sources 不是恰好一个）")
    catalog, objects = sources[0].get("catalog"), sources[0].get("objects")
    match = CATALOG_URL_RE.match(catalog if isinstance(catalog, str) else "")
    if not match:
        raise ThemeAssetError("trust", "信任根的清单地址不是 GitHub Release 的滚动标签：%r" % (catalog,))
    repo = match.group(1)
    if objects != "https://github.com/%s/releases/download/themes-objects/<assetName>" % repo:
        raise ThemeAssetError("trust", "信任根的对象地址与清单地址不在同一个仓库：%r" % (objects,))
    return repo


# ---------------------------------------------------------------- 构建与清单

class Stage(object):
    """一次构建与清单生成的产物。

    build/    上游工具的构建目录（objects/ 与 build-map.json）
    release/  将要上传的文件（objects/ 与 stable.json）
    state/    本地演练时模拟的客户端状态目录
    """

    def __init__(self, root, out, repo, trust, sequence, catalog, catalog_bytes, dry_run_lines):
        self.root, self.out, self.repo, self.trust = Path(root), Path(out), repo, trust
        self.build_dir, self.release_dir = self.out / "build", self.out / "release"
        self.catalog_path = self.release_dir / CATALOG_ASSET
        self.sequence, self.catalog, self.catalog_bytes = sequence, catalog, catalog_bytes
        self.dry_run_lines = dry_run_lines

    @property
    def objects(self):
        return [self.release_dir / "objects" / package["assetName"] for package in self.catalog["packages"]]

    @property
    def trust_path(self):
        return self.root / TRUST_FILES[0]


def build_only(tp, root, build_dir):
    """只读构建（不改工作树：不回填目录字节），返回上游工具的 (packages, themes, skipped)。"""
    build_dir = Path(build_dir)
    (build_dir / "objects").mkdir(parents=True, exist_ok=True)
    packages, themes, skipped = tp.build_all(root, "br", None, out_dir=build_dir, quiet=True)
    tp.atomic_write_bytes(build_dir / "build-map.json", tp.build_map_bytes(packages, themes, skipped, "br"))
    return packages, themes, skipped


def stage(root, out, sequence, ttl_days=CATALOG_TTL_DAYS, now=None, tp=None):
    """构建 + 生成清单 + 本地演练。返回 Stage；任何一步不过就抛 ThemeAssetError。"""
    tp = tp or load_theme_pkg()
    root, out = Path(root).resolve(), Path(out).resolve()
    now = now or datetime.now(timezone.utc)
    trust = read_trust(tp, root)
    repo = repo_of(trust)
    for folder in (out / "release" / "objects", out / "state"):
        folder.mkdir(parents=True, exist_ok=True)
    build_dir = out / "build"
    build_only(tp, root, build_dir)
    # 清单交给上游工具生成，只把它模块里的有效期常量临时换成分叉的值（调用时按模块全局取，换回去不留痕）
    saved_ttl = tp.CATALOG_TTL
    try:
        tp.CATALOG_TTL = timedelta(days=ttl_days)
        catalog, raw = tp.generate_catalog(root, build_dir, sequence, trust.get("channel"), now)
    finally:
        tp.CATALOG_TTL = saved_ttl
    for package in catalog["packages"]:
        shutil.copyfile(str(build_dir / "objects" / package["assetName"]),
                        str(out / "release" / "objects" / package["assetName"]))
    tp.atomic_write_bytes(out / "release" / CATALOG_ASSET, raw)
    code, lines = dry_run(tp, out / "release", root / TRUST_FILES[0], out / "state", now)
    if code != 0:
        raise ThemeAssetError("local_dry_run", "本地演练没通过：\n" + "\n".join(lines))
    return Stage(root, out, repo, trust, sequence, catalog, raw, lines)


def dry_run(tp, release_dir, trust_path, state_dir, now):
    """上游工具的 dry-run（模拟客户端：清单校验、逐对象核对、依赖闭包），输出收进来不直接打印。"""
    buffer = io.StringIO()
    with redirect_stdout(buffer):
        code = tp.cmd_dry_run({"--release-dir": str(release_dir), "--trust": str(trust_path),
                               "--state": str(state_dir), "--now": iso(now)})
    return code, buffer.getvalue().splitlines()


def simulate_client(tp, release_dir, trust_path, state_dir, earlier_catalogs, now):
    """模拟「此前接受过 earlier_catalogs 这些清单」的客户端面对 release_dir 里的清单与对象。

    状态目录先放进那些清单（按序号命名，与客户端落盘一致），再跑 dry-run。用来确认新清单在
    上游现行清单、本仓上一份清单之上仍被接受——不被判重放，也没有「同版本不同内容」。
    """
    catalog_dir = Path(state_dir) / "catalog"
    catalog_dir.mkdir(parents=True, exist_ok=True)
    for old in catalog_dir.glob("*.json"):
        old.unlink()
    for raw in earlier_catalogs:
        try:
            sequence = json.loads(raw.decode("utf-8")).get("sequence")
        except (ValueError, UnicodeDecodeError, AttributeError):
            continue
        if isinstance(sequence, int) and not isinstance(sequence, bool):
            (catalog_dir / ("%d.json" % sequence)).write_bytes(raw)
    return dry_run(tp, release_dir, trust_path, state_dir, now)


# ---------------------------------------------------------------- 线上状态

def run_gh(argv):
    """真实执行 gh；返回 (退出码, stdout, stderr)。测试里换成不联网的替身。"""
    try:
        done = subprocess.run(["gh"] + list(argv), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError as exc:
        return 127, "", str(exc)
    return done.returncode, done.stdout.decode("utf-8", "replace"), done.stderr.decode("utf-8", "replace")


class Gh(object):
    """gh CLI 的薄封装。run 可替换（测试用不联网的替身）；只有 create 与 upload 会写线上。"""

    def __init__(self, run=None, log=None):
        self.run = run or run_gh
        self.log = log or (lambda line: None)

    def _call(self, *args):
        code, out, err = self.run(list(args))
        if code:
            raise ThemeAssetError("gh", "gh %s 失败（%d）：%s" % (args[0], code, (err or out).strip()[-300:]))
        return out

    def release(self, tag, repo):
        """Release 信息（dict）；不存在返回 None。网络或权限的错误照常抛出——读不到不等于没有。"""
        code, out, err = self.run(["release", "view", tag, "--repo", repo, "--json", VIEW_FIELDS])
        if code == 0:
            try:
                return json.loads(out)
            except ValueError:
                raise ThemeAssetError("gh", "读 %s 的 Release %s：输出不是 JSON" % (repo, tag))
        if "release not found" in (err or out).lower():
            return None
        raise ThemeAssetError("gh", "读 %s 的 Release %s 失败（%d）：%s" % (
            repo, tag, code, (err or out).strip()[-300:]))

    def create(self, tag, repo, title, notes, target):
        # --latest=false：滚动标签不抢「最新 Release」位（见文件头第 4 条）
        self._call("release", "create", tag, "--repo", repo, "--title", title, "--notes", notes,
                   "--target", target, "--latest=false")
        self.log("已创建 Release %s（标签落在 %s，不标为最新）" % (tag, target))

    def upload(self, tag, repo, paths):
        self._call("release", "upload", tag, *[str(path) for path in paths], "--repo", repo, "--clobber")
        self.log("已上传到 %s：%s" % (tag, "、".join(Path(path).name for path in paths)))

    def download(self, tag, repo, name, dest):
        self._call("release", "download", tag, "--repo", repo, "--pattern", name, "--dir", str(dest))


def remote_catalog(gh, repo, workdir):
    """线上清单：返回 (序号, 原始字节)；Release 或清单资产不存在返回 (None, None)。"""
    release = gh.release(CATALOG_TAG, repo)
    if release is None or not any(a.get("name") == CATALOG_ASSET for a in release.get("assets") or []):
        return None, None
    dest = Path(workdir) / ("catalog-" + re.sub(r"[^A-Za-z0-9_.-]", "_", repo))
    dest.mkdir(parents=True, exist_ok=True)
    target = dest / CATALOG_ASSET
    if target.is_file():
        target.unlink()
    gh.download(CATALOG_TAG, repo, CATALOG_ASSET, dest)
    raw = target.read_bytes()
    try:
        sequence = json.loads(raw.decode("utf-8"))["sequence"]
    except (ValueError, UnicodeDecodeError, KeyError, TypeError):
        raise ThemeAssetError("remote_catalog", "%s 的线上清单读不出序号" % repo)
    if not isinstance(sequence, int) or isinstance(sequence, bool):
        raise ThemeAssetError("remote_catalog", "%s 的线上清单序号不是整数：%r" % (repo, sequence))
    return sequence, raw


def next_sequence(published):
    """建议的下一个序号：不低于分叉起点，且高于本仓已发布的。"""
    return max(FIRST_SEQUENCE, (published or 0) + 1)


def sequence_problem(sequence, fork_published, upstream_published):
    """序号不合规则时返回说明，合规返回 None。"""
    if sequence < FIRST_SEQUENCE:
        return "序号 %d 低于分叉起点 %d" % (sequence, FIRST_SEQUENCE)
    if fork_published is not None and sequence <= fork_published:
        return "序号 %d 不高于本仓已发布的 %d（同序号换字节、或序号倒退，客户端都按重放拒绝：replayed_catalog）" % (
            sequence, fork_published)
    if upstream_published is not None and sequence <= upstream_published:
        return "序号 %d 不高于上游已发布的 %d（从上游版换过来的客户端会把这份清单当重放拒绝）" % (
            sequence, upstream_published)
    return None


def object_problems(release, catalog):
    """线上对象与清单逐项核对：名字在、字节数对、摘要对。返回问题清单（空＝一致）。

    GitHub 没给某个资产 digest 时不在这里下结论（交给下载回读去核对字节）。
    """
    online = {asset.get("name"): asset for asset in (release or {}).get("assets") or []}
    problems = []
    for package in catalog["packages"]:
        name = package["assetName"]
        asset = online.get(name)
        if asset is None:
            problems.append("缺对象 %s" % name)
            continue
        if asset.get("size") != package["compressedBytes"]:
            problems.append("%s 的字节数是 %s，清单写的是 %s" % (name, asset.get("size"), package["compressedBytes"]))
            continue
        digest = str(asset.get("digest") or "").lower()
        if digest and digest != "sha256:" + package["compressedSha256"]:
            problems.append("%s 的摘要与清单不符" % name)
    return problems


def objects_without_digest(release, catalog):
    """线上有、但 GitHub 没给 digest 的对象名（它们要下载回来核对字节）。"""
    online = {asset.get("name"): asset for asset in (release or {}).get("assets") or []}
    return [package["assetName"] for package in catalog["packages"]
            if online.get(package["assetName"]) and not online[package["assetName"]].get("digest")]


def catalog_drift(local, online):
    """逐包、逐主题比较本地清单与线上清单，返回人读的差异（空＝一致）。时间与序号不参与比较。"""
    out = []

    def node_of(entry):
        return entry["id"] + "@" + entry["version"]

    for kind in ("packages", "themes"):
        mine = {node_of(entry): entry for entry in local[kind]}
        theirs = {node_of(entry): entry for entry in online.get(kind) or []}
        for node in sorted(set(mine) - set(theirs)):
            out.append("线上清单的 %s 里缺 %s" % (kind, node))
        for node in sorted(set(theirs) - set(mine)):
            out.append("线上清单的 %s 里多出 %s" % (kind, node))
        for node in sorted(set(mine) & set(theirs)):
            if mine[node] != theirs[node]:
                fields = sorted(field for field in set(mine[node]) | set(theirs[node])
                                if mine[node].get(field) != theirs[node].get(field))
                out.append("%s 的 %s 有字段不同：%s" % (kind, node, "、".join(fields)))
    return out


# ---------------------------------------------------------------- 三个子命令

def publish(st, tp, gh, workdir, now, target):
    """上传并回读。返回说明行列表；中途被拒时抛 ThemeAssetError（线上最多只动了对象，清单不换）。"""
    lines = []
    fork_published, fork_raw = remote_catalog(gh, st.repo, workdir / "fork")
    upstream_published, upstream_raw = remote_catalog(gh, UPSTREAM_REPO, workdir / "upstream")
    lines.append("线上序号：本仓 %s，上游 %s" % (fork_published if fork_published is not None else "未发布",
                                             upstream_published if upstream_published is not None else "未发布"))
    if fork_raw == st.catalog_bytes:
        lines.append("线上已是这份清单（序号 %d、字节相同），无需发布")
        return lines
    problem = sequence_problem(st.sequence, fork_published, upstream_published)
    if problem:
        raise ThemeAssetError("sequence", problem)
    earlier = [raw for raw in (upstream_raw, fork_raw) if raw]
    # 上传前先演一遍「从上游版换过来、或装着本仓上一份清单」的客户端：新清单要在它们之上被接受
    code, report = simulate_client(tp, st.release_dir, st.trust_path, workdir / "simulate", earlier, now)
    if code != 0:
        raise ThemeAssetError("client_simulation", "新清单在既有清单之上没被接受（上传前拦下）：\n" + "\n".join(report))
    lines.append("客户端模拟：新清单在 %d 份既有清单之上被接受" % len(earlier))
    # 1) 对象：先发，逐个回读
    if gh.release(OBJECTS_TAG, st.repo) is None:
        gh.create(OBJECTS_TAG, st.repo, OBJECTS_TITLE, OBJECTS_NOTES, target)
    gh.upload(OBJECTS_TAG, st.repo, st.objects)
    release = gh.release(OBJECTS_TAG, st.repo)
    problems = object_problems(release, st.catalog)
    if not problems:
        by_name = {package["assetName"]: package for package in st.catalog["packages"]}
        probe = workdir / "objects-probe"
        probe.mkdir(parents=True, exist_ok=True)
        for name in objects_without_digest(release, st.catalog):
            gh.download(OBJECTS_TAG, st.repo, name, probe)
            if sha256_hex((probe / name).read_bytes()) != by_name[name]["compressedSha256"]:
                problems.append("%s 下载回来的字节与清单不符" % name)
    if problems:
        raise ThemeAssetError("objects_readback",
                              "对象回读不符（清单没有动，线上仍是上一份清单）：\n  " + "\n  ".join(problems))
    lines.append("对象回读：%d 个对象的名字、字节数、摘要与清单一致" % len(st.catalog["packages"]))
    # 2) 清单：对象核对通过后才发
    if gh.release(CATALOG_TAG, st.repo) is None:
        gh.create(CATALOG_TAG, st.repo, CATALOG_TITLE, CATALOG_NOTES, target)
    gh.upload(CATALOG_TAG, st.repo, [st.catalog_path])
    # 3) 线上回读：下载清单与对象，按客户端口径过一遍
    online = workdir / "online"
    (online / "objects").mkdir(parents=True, exist_ok=True)
    gh.download(CATALOG_TAG, st.repo, CATALOG_ASSET, online)
    if (online / CATALOG_ASSET).read_bytes() != st.catalog_bytes:
        raise ThemeAssetError("online_readback", "线上清单与本次发布的字节不同")
    for package in st.catalog["packages"]:
        gh.download(OBJECTS_TAG, st.repo, package["assetName"], online / "objects")
    code, report = simulate_client(tp, online, st.trust_path, workdir / "online-state", earlier, now)
    if code != 0:
        raise ThemeAssetError("online_readback", "线上回读演练没通过：\n" + "\n".join(report))
    lines.append("线上回读：清单与对象下载回来按客户端口径演练通过（序号 %d，%d 个主题，%d 个对象）"
                 % (st.sequence, len(st.catalog["themes"]), len(st.catalog["packages"])))
    return lines


def check(root, tp, gh, workdir, now, build_dir=None):
    """只读核对：线上已发布的主题资产与当前源码构建的结果一致、未过期、能按客户端口径通过。

    build_dir 给了就复用那份只读构建产物，否则现场构建。返回 (退出码, 说明行列表)。
    """
    lines, problems = [], []
    trust = read_trust(tp, root)
    repo = repo_of(trust)
    if build_dir is None:
        build_only(tp, root, workdir / "build")
        build_dir = workdir / "build"
    built = json.loads((Path(build_dir) / "build-map.json").read_text(encoding="utf-8"))
    lines.append("本地构建：%d 个包、%d 个主题（跳过 %d）"
                 % (len(built["packages"]), len(built["themes"]), len(built["skipped"])))
    sequence, raw = remote_catalog(gh, repo, workdir / "fork")
    if raw is None:
        raise ThemeAssetError("not_published", "本仓还没有发布主题清单（%s 的 %s）——先发布主题资产，再发主插件"
                              % (CATALOG_TAG, CATALOG_ASSET))
    online = json.loads(raw.decode("utf-8"))
    # 用线上清单的序号与签发时间在本地生成一份：除了有效期与原始字节，应当与线上逐项相同
    issued = datetime.strptime(online["issuedAt"], ISO).replace(tzinfo=timezone.utc)
    local, _ = tp.generate_catalog(root, build_dir, online["sequence"], trust.get("channel"), issued)
    problems.extend(catalog_drift(local, online))
    expires = datetime.strptime(online["expiresAt"], ISO).replace(tzinfo=timezone.utc)
    lines.append("线上清单：序号 %s，签发 %s，有效期至 %s（还剩 %d 天）"
                 % (sequence, online["issuedAt"], online["expiresAt"], (expires - now).days))
    if now > expires:
        problems.append("线上清单已过期：客户端拒绝新装主题（已装的照常用）——重新发布主题资产")
    broken = object_problems(gh.release(OBJECTS_TAG, repo), online)
    problems.extend(broken)
    lines.append("线上对象：%d 个，%s" % (len(online["packages"]),
                                      "名字、字节数、摘要都与清单一致" if not broken else "有 %d 个不一致" % len(broken)))
    if not broken:
        # 线上回读：把清单列出的对象下载回来，连同上游现行清单一起按客户端口径过一遍
        try:
            _, upstream_raw = remote_catalog(gh, UPSTREAM_REPO, workdir / "upstream")
        except ThemeAssetError as exc:
            upstream_raw = None
            lines.append("提示：上游清单没读到（%s），这次演练没有带它" % exc)
        online_dir = workdir / "online"
        (online_dir / "objects").mkdir(parents=True, exist_ok=True)
        (online_dir / CATALOG_ASSET).write_bytes(raw)
        for package in online["packages"]:
            gh.download(OBJECTS_TAG, repo, package["assetName"], online_dir / "objects")
        code, report = simulate_client(tp, online_dir, Path(root) / TRUST_FILES[0], workdir / "state",
                                       [item for item in (upstream_raw,) if item], now)
        if code != 0:
            problems.append("线上回读演练没通过：\n  " + "\n  ".join(report))
        lines.append("线上回读演练：%s" % ("通过" if code == 0 else "没通过"))
    for problem in problems:
        lines.append("  [不一致] %s" % problem)
    return (0 if not problems else 1), lines


def plan(st, tp, gh, workdir, now, repo_arg):
    """本地演练 + 线上序号核对 + 打印将要执行的 gh 命令。不写线上。返回 (退出码, 说明行列表)。"""
    lines = []
    if repo_arg and repo_arg != st.repo:
        raise ThemeAssetError("repo", "信任根指向 %s，与 --repo %s 不一致" % (st.repo, repo_arg))
    lines.append("清单：序号 %d，签发 %s，有效期至 %s，%d 个主题（%s），%d 个对象"
                 % (st.sequence, st.catalog["issuedAt"], st.catalog["expiresAt"], len(st.catalog["themes"]),
                    "、".join(theme["id"] + "@" + theme["version"] for theme in st.catalog["themes"]),
                    len(st.catalog["packages"])))
    lines.append("本地演练：通过（清单、全部对象与依赖闭包按客户端口径核对）")
    remote = {}
    for name, repo in (("本仓", st.repo), ("上游", UPSTREAM_REPO)):
        try:
            remote[name] = remote_catalog(gh, repo, workdir / ("remote-" + name))
        except ThemeAssetError as exc:
            remote[name] = (None, None)
            lines.append("提示：%s的线上序号没读到（%s）；publish 时读不到会直接拒绝" % (name, exc))
    fork_published, fork_raw = remote["本仓"]
    upstream_published = remote["上游"][0]
    lines.append("线上序号：本仓 %s，上游 %s" % (fork_published if fork_published is not None else "未发布",
                                             upstream_published if upstream_published is not None else "未发布"))
    if fork_raw == st.catalog_bytes:
        lines.append("线上已是这份清单（序号 %d、字节相同），无需发布" % st.sequence)
        return 0, lines
    problem = sequence_problem(st.sequence, fork_published, upstream_published)
    if problem:
        lines.append("  [不合规则] %s" % problem)
    lines.append("publish 时将依次执行（顺序不可换；两个 Release 都不标为最新）：")
    lines.append("  gh release view %s --repo %s        # 不存在才 gh release create … --latest=false --target <分支>" % (OBJECTS_TAG, st.repo))
    lines.append("  gh release upload %s <对象 ×%d> --clobber    # 然后逐个回读：名字、字节数、摘要" % (OBJECTS_TAG, len(st.catalog["packages"])))
    lines.append("  gh release view %s --repo %s        # 不存在才 gh release create … --latest=false --target <分支>" % (CATALOG_TAG, st.repo))
    lines.append("  gh release upload %s %s --clobber" % (CATALOG_TAG, CATALOG_ASSET))
    lines.append("  线上回读：下载清单与对象，按客户端口径演练")
    return (0 if not problem else 1), lines


def main(argv=None):
    parser = argparse.ArgumentParser(description="clean 分叉的主题资产发布（构建、清单、演练、核对、上传）")
    commands = parser.add_subparsers(dest="command")
    for name, help_text in (("plan", "本地演练与序号核对，打印将要执行的 gh 命令（不写线上）"),
                            ("publish", "上传到本仓的两个滚动标签并回读（对外动作，须当次明确授权）"),
                            ("check", "只读核对：线上主题资产与当前源码一致、未过期")):
        sub = commands.add_parser(name, help=help_text)
        sub.add_argument("--repo", help="OWNER/REPO；缺省取信任根所指的仓库，给了就必须与之一致")
        if name == "check":
            continue
        sub.add_argument("--ttl-days", type=int, default=CATALOG_TTL_DAYS, help="清单有效期（天），缺省 %d" % CATALOG_TTL_DAYS)
        sub.add_argument("--now", help="签发时间，YYYY-MM-DDTHH:MM:SSZ；缺省取当前时间")
        sub.add_argument("--sequence", type=int, required=(name == "publish"),
                         help="清单序号：不低于分叉起点，且高于两边已发布的" if name == "publish"
                         else "清单序号；缺省取建议的下一个（不低于分叉起点、高于本仓已发布的）")
        if name == "plan":
            sub.add_argument("--out", help="产物目录（保留）；缺省用临时目录，跑完即删")
        else:
            sub.add_argument("--target", default="clean", help="滚动标签落在哪个分支或提交上（缺省 clean）")
            sub.add_argument("--yes", action="store_true", help="确认执行上传")
    args = parser.parse_args(argv)
    if not args.command:
        parser.print_help()
        return 2
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        reconfigure(errors="replace")
    log = lambda line: print(line, flush=True)
    keep = args.command == "plan" and args.out is not None
    workdir = Path(args.out).resolve() if keep else Path(tempfile.mkdtemp(prefix="zusage-theme-assets-"))
    gh, tp = Gh(log=log), None
    try:
        tp = load_theme_pkg()
        now = parse_now(args.now if args.command != "check" else None)
        repo = repo_of(read_trust(tp, ROOT))
        if args.repo and args.repo != repo:
            raise ThemeAssetError("repo", "信任根指向 %s，与 --repo %s 不一致" % (repo, args.repo))
        if args.command == "check":
            code, lines = check(ROOT, tp, gh, workdir, now)
            lines.append("主题资产核对：%s" % ("一致" if code == 0 else
                                               "%d 项不一致" % sum(1 for line in lines if "[不一致]" in line)))
        else:
            if args.command == "publish" and not args.yes:
                raise ThemeAssetError("confirm", "publish 会向 %s 上传主题资产（对外动作，不可撤回）；确认后加 --yes" % repo)
            if args.command == "plan" and args.sequence is None:
                try:
                    sequence = next_sequence(remote_catalog(gh, repo, workdir / "probe")[0])
                except ThemeAssetError:
                    sequence = FIRST_SEQUENCE
            else:
                sequence = args.sequence
            st = stage(ROOT, workdir if args.command == "plan" else workdir / "stage",
                       sequence, args.ttl_days, now, tp)
            if args.command == "plan":
                code, lines = plan(st, tp, gh, workdir / "plan", now, args.repo)
            else:
                code, lines = 0, publish(st, tp, gh, workdir / "run", now, args.target)
            if keep:
                lines.append("产物目录：%s（release/ 就是要上传的文件）" % workdir)
        for line in lines:
            log(line)
        return code
    except ThemeAssetError as exc:
        for line in str(exc).splitlines():
            log("[拒绝] %s" % line)
        return 1
    except Exception as exc:
        # 上游工具的 ThemePkgError（缺 node、包超限、入口版本对不上……）是环境或输入问题，其余异常照常抛出
        if tp is None or not isinstance(exc, tp.ThemePkgError):
            raise
        log("[环境] %s" % exc)
        return 2
    finally:
        if not keep:
            shutil.rmtree(str(workdir), ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
