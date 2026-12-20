"use strict";
/* 信任根：见 docs/theme-packages.md §4
 * clean 分叉：主题清单与主题包由本分叉仓库的 GitHub Release 托管（不指向上游仓库），
 * 发布办法见 scripts/release_theme_assets.py 与 .zcode/skills/zcode-github-release/ */
module.exports = {
 schema: 1, channel: "stable",
 sources: [{ id: "github", redirectHosts: ["release-assets.githubusercontent.com", "objects.githubusercontent.com"],
  catalog: "https://github.com/neoblackxt/zcode-token-usage-statusbar/releases/download/themes-catalog/<channel>.json",
  objects: "https://github.com/neoblackxt/zcode-token-usage-statusbar/releases/download/themes-objects/<assetName>" }],
 test: false,
};
