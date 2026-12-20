#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发版后把版本清单推进到本次 Release（CI 调用；逻辑可单测，见 tests/test_release_manifest_update.py）。

    release_manifest_update.py channel   <marketplace.json> <release-manifest.json>
    release_manifest_update.py backfill  <marketplace.json> <release-manifest.json>

channel   渠道分支 plugin-releases 上的清单：只改 plugins[0] 的 version / source.url / source.sha256
          三处，其余字段（description_i18n、icon 等）原样保留。
backfill  clean 分支根目录的清单：source.url 已指向本次版本，把占位的 sha256 换成本次 Release 的真实值。

sha256 以线上发布清单（release-manifest.json）为准——ZIP 成员是 DEFLATE 压缩，字节随打包机变化，
本地重建的包不能用来算哈希。

退出码：0 = 已更新或本来就是目标状态；2 = 清单与本次 Release 对不上（仓库不同、锚点不唯一等），
不动文件；3 = 不适用（清单已是更新的版本、根清单还不是本次版本），不动文件。
幂等：重复执行不会产生第二个提交。
"""
import json
import pathlib
import sys

EXIT_ERROR = 2
EXIT_SKIP = 3


class ManifestError(Exception):
    """清单与本次 Release 对不上。"""


class NotApplicable(Exception):
    """本次 Release 不需要改这份清单。"""


def _version_key(version):
    pieces = version.split(".")
    if len(pieces) != 3 or not all(piece.isdigit() for piece in pieces):
        raise ManifestError("版本号不是三段数字：%r" % (version,))
    return tuple(int(piece) for piece in pieces)


def _load(release_path):
    release = json.loads(pathlib.Path(release_path).read_text(encoding="utf-8"))
    for key in ("repository", "version", "tag"):
        if not isinstance(release.get(key), str) or not release[key]:
            raise ManifestError("发布清单缺少 %s" % key)
    asset = release.get("asset") or {}
    name, digest = asset.get("name"), asset.get("sha256")
    if not isinstance(name, str) or not name:
        raise ManifestError("发布清单缺少 asset.name")
    if not (isinstance(digest, str) and len(digest) == 64 and all(c in "0123456789abcdef" for c in digest)):
        raise ManifestError("发布清单的 asset.sha256 不是 64 位小写十六进制")
    if release["tag"] != "v" + release["version"]:
        raise ManifestError("发布清单的 tag 与 version 对不上")
    _version_key(release["version"])
    return release


def _replace_once(text, old, new, label):
    count = text.count(old)
    if count != 1:
        raise ManifestError("%s 在清单里应恰好出现 1 次，实际 %d 次" % (label, count))
    return text.replace(old, new)


def _entry(text):
    try:
        catalog = json.loads(text)
    except ValueError as error:
        raise ManifestError("清单不是合法 JSON：%s" % error)
    plugins = catalog.get("plugins") if isinstance(catalog, dict) else None
    if not isinstance(plugins, list) or len(plugins) != 1 or not isinstance(plugins[0], dict):
        raise ManifestError("清单应恰好有一个插件条目")
    entry = plugins[0]
    source = entry.get("source")
    if not (isinstance(source, dict) and source.get("source") == "url" and source.get("type") == "zip"):
        raise ManifestError("清单条目不是 url + zip 形态")
    for key in ("version",):
        if not isinstance(entry.get(key), str):
            raise ManifestError("清单条目缺少 version")
    for key in ("url", "sha256"):
        if not isinstance(source.get(key), str):
            raise ManifestError("清单条目的 source 缺少 %s" % key)
    return entry


def _check_repository(entry, release):
    base = "https://github.com/%s/releases/download/" % release["repository"]
    if not entry["source"]["url"].startswith(base):
        raise ManifestError(
            "清单指向 %s… 的资产，与本次 Release 的仓库 %s 不同" % (entry["source"]["url"][:60], release["repository"]))


def _check_not_older(entry, release):
    if _version_key(entry["version"]) > _version_key(release["version"]):
        raise NotApplicable("清单已是 %s，比本次 %s 新，不倒退" % (entry["version"], release["version"]))


def update_channel(text, release):
    """返回 (新文本, 摘要)。清单已是本次状态时新文本与原文相同。"""
    entry = _entry(text)
    _check_repository(entry, release)
    _check_not_older(entry, release)
    version = release["version"]
    # 资产地址带版本目录：…/releases/download/vX.Y.Z/<包名>，两处版本号要一起换
    new_zip = "zcode-token-usage-statusbar-v%s.zip" % version
    old_ref = "/releases/download/v%s/zcode-token-usage-statusbar-v%s.zip" % (entry["version"], entry["version"])
    new_ref = "/releases/download/v%s/%s" % (version, new_zip)
    updated = _replace_once(text, old_ref, new_ref, "旧版本的资产地址")
    updated = _replace_once(updated, entry["source"]["sha256"], release["asset"]["sha256"], "旧 sha256")
    updated = _replace_once(updated, '"version": "%s"' % entry["version"], '"version": "%s"' % version,
                            '"version": "<旧版本>"')
    after = _entry(updated)
    _check_repository(after, release)
    expected_url = "https://github.com/%s/releases/download/%s/%s" % (
        release["repository"], release["tag"], release["asset"]["name"])
    if after["source"]["url"] != expected_url or after["source"]["sha256"] != release["asset"]["sha256"] \
            or after["version"] != version:
        raise ManifestError("改完后的清单三项与本次 Release 不一致")
    if {k: v for k, v in after.items() if k not in ("version", "source")} != \
            {k: v for k, v in entry.items() if k not in ("version", "source")} or \
            {k: v for k, v in after["source"].items() if k not in ("url", "sha256")} != \
            {k: v for k, v in entry["source"].items() if k not in ("url", "sha256")}:
        raise ManifestError("除三项之外还有字段被改动")
    return updated, "%s -> %s，sha256 %s…" % (entry["version"], version, release["asset"]["sha256"][:12])


def update_backfill(text, release):
    """返回 (新文本, 摘要)。sha256 已是本次值时新文本与原文相同。"""
    entry = _entry(text)
    _check_repository(entry, release)
    version = release["version"]
    if entry["version"] != version:
        raise NotApplicable("根清单是 %s，本次发的是 %s，无需回填" % (entry["version"], version))
    if not entry["source"]["url"].endswith("/%s/%s" % (release["tag"], release["asset"]["name"])):
        raise ManifestError("根清单的资产地址不是本次 Release 的 %s" % release["asset"]["name"])
    digest = release["asset"]["sha256"]
    if entry["source"]["sha256"] == digest:
        return text, "sha256 已是本次 Release 的值 %s…" % digest[:12]
    updated = _replace_once(text, entry["source"]["sha256"], digest, "旧 sha256")
    after = _entry(updated)
    if after["source"]["sha256"] != digest:
        raise ManifestError("改完后的 sha256 与本次 Release 不一致")
    return updated, "sha256 %s… -> %s…" % (entry["source"]["sha256"][:12], digest[:12])


def main(argv):
    if len(argv) != 4 or argv[1] not in ("channel", "backfill"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    mode, catalog_path, release_path = argv[1], argv[2], argv[3]
    catalog = pathlib.Path(catalog_path)
    raw = catalog.read_bytes()
    if b"\r" in raw:
        print("清单含 CR，不是 LF 文本：%s" % catalog, file=sys.stderr)
        return EXIT_ERROR
    try:
        release = _load(release_path)
        updated, summary = (update_channel if mode == "channel" else update_backfill)(raw.decode("utf-8"), release)
    except NotApplicable as error:
        print("跳过（%s）：%s" % (mode, error))
        return EXIT_SKIP
    except (ManifestError, OSError, ValueError) as error:
        print("失败（%s）：%s" % (mode, error), file=sys.stderr)
        return EXIT_ERROR
    if updated.encode("utf-8") == raw:
        print("无需更新（%s）：%s" % (mode, summary))
        return 0
    catalog.write_bytes(updated.encode("utf-8"))
    print("已更新（%s）：%s" % (mode, summary))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
