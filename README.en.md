<div align="center">

# ZCodeBox Desktop Enhancement Toolkit (clean fork)

**Model speed, token usage, context and plan quota — at a glance.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Windows](https://img.shields.io/badge/-Windows-0078D6?logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHBhdGggZmlsbD0iI2ZmZmZmZiIgZD0iTTAsMEgxMS4zNzdWMTEuMzcySDBaTTEyLjYyMywwSDI0VjExLjM3MkgxMi42MjNaTTAsMTIuNjIzSDExLjM3N1YyNEgwWm0xMi42MjMsMEgyNFYyNEgxMi42MjMiLz48L3N2Zz4%3D)](https://github.com/neoblackxt/zcode-token-usage-statusbar) [![macOS](https://img.shields.io/badge/-macOS-000000?logo=apple&logoColor=white)](https://github.com/neoblackxt/zcode-token-usage-statusbar) [![Linux](https://img.shields.io/badge/-Linux-FCC624?logo=linux&logoColor=black)](https://github.com/neoblackxt/zcode-token-usage-statusbar)

A community toolkit for [ZCode](https://zcode.z.ai) desktop that puts generation speed, token usage, context fill, plan quota and handy helpers right in your interface (marketplace name: **ZCode Token Usage Statusbar**).

> **This repository is the clean fork of [ByteRax/zcode-token-usage-statusbar](https://github.com/ByteRax/zcode-token-usage-statusbar)** (`clean` branch, following upstream releases).
> The features are the same as upstream; the fork only differs in what it refuses to decide for you: the plugin's hooks **never write anything into the model's context**, and the plugin **never installs itself or modifies client files on its own**. Background auto-update, engine patches, the local debug port, relay pushes to the remote-control page, price/FX table sync and the Resource & Performance Center are **all off by default**; uninstalling restores every change.
> Every difference, with the security-audit conclusions, is in **[CLEAN_FORK.md](CLEAN_FORK.md)** (Chinese).

English · [简体中文](README.md)

![ZCodeBox speed status bar promo](docs/promo/promo.en.webp)

The cover uses cropped screenshots from ZCode desktop. Interface labels in the live captures are in Chinese.

</div>

## Quick start

### What you need

- **ZCode desktop app**: Windows and macOS supported (Linux has basic support, not tested on every distro).
- **Python 3.8+**: No extra packages or Node.js required.
- **Version requirements**: MCP `token_usage` requires **ZCode 3.19.0+** (older builds still work with the status bar, `/usage`, and CLI); Context Insights requires **ZCode 4.0+**.

### Installation

Send this message directly to ZCode to install or update the plugin. The clean fork is published on GitHub only: if GitHub is unreachable, let it stop and tell you — do not switch to another address.

```text
Please install or update the ZCode plugin zcode-token-usage-statusbar. Follow the three steps below exactly, do not look for another installation method, and do not switch to another marketplace address:

1. Add the marketplace and install the plugin with ZCode's own command line. There is no separate zcode command: set the environment variable ELECTRON_RUN_AS_NODE=1, run the ZCode executable, and pass resources/glm/zcode.cjs from the installation directory as its first argument. On macOS the defaults are /Applications/ZCode.app/Contents/MacOS/ZCode and /Applications/ZCode.app/Contents/Resources/glm/zcode.cjs. On Windows ZCode.exe and resources\glm\zcode.cjs sit in the same installation directory; when it is not in the default location, find the running ZCode.exe with (Get-Process ZCode).Path in PowerShell. Run these two commands in that command line, in order:
   plugins marketplace add "https://github.com/neoblackxt/zcode-token-usage-statusbar#plugin-releases" --json
   plugins install "zcode-token-usage-statusbar@zusage-marketplace" --scope user --json
   If the first one fails (usually because GitHub is unreachable), stop and tell me the error as it is; do not retry with a different address.
2. Run python3 "<installPath from the second command's output in step 1>/overlay_install.py" install (fall back in order: zcode-python, python3, python, py -3; on machines without a standalone Python install — e.g. Windows where python3/python are silent Microsoft Store stubs that exit with code 9009 and there is no py launcher — only ZCode's bundled zcode-python entry works, and you should then run zcode-python "<installPath>/overlay_install.py" install instead).
3. Report step 2's output to me: when it asks for a restart, remind me to quit ZCode completely (from the menu or the tray; closing the window is not enough) and reopen it; do not restart it automatically.

If any step fails, relay the error as is; do not skip it and do not claim installation succeeded.
```

> **Note**:
> - Keep `#plugin-releases` in the address: it points at the stable releases.
> - Installing the bar modifies ZCode's `app.asar`, so proceed only if you trust this project. **Quit ZCode completely** (from the menu or tray, not just closing the window) and reopen it after installation.
> - The clean fork never installs by itself: the bar does not appear on its own after the plugin is installed. Step 2 above is the install entry; later repairs and reinstalls use `/install-overlay`.
> - Since upstream v1.5.30 there is also a `zcode-statusbar-install` user-level skill install path (this fork does not publish the matching assets): it installs the upstream original plugin, which carries the auto-install and context injection this fork removes — do not use it with this fork.
> - Offline verification and CLI details: [skill guide](docs/SKILL-INSTALL.md) and [user guide](docs/user-guide.md#独立安装维护技能上游功能本分叉不发布) (Chinese).

If the bar is still missing after restart, run `/zusage-doctor` in a new session for a read-only check-up, or ask ZCode to investigate:

```text
Please investigate why the status bar or toolbar chips from https://github.com/neoblackxt/zcode-token-usage-statusbar are missing. Check whether the plugin is enabled, installation succeeded, the actual loaded path is correct, and the relevant switches are on. Ask for my confirmation before modifying client files. If a report is needed, prepare redacted reproduction steps and a diagnostic summary, then wait for my approval before submitting to https://github.com/neoblackxt/zcode-token-usage-statusbar/issues. Do not upload credentials or complete local logs.
```

### Mobile remote control page

1. In your browser's userscript manager (e.g., Tampermonkey), [install the regular userscript](https://github.com/neoblackxt/zcode-token-usage-statusbar/releases/latest/download/zusage-mobile.user.js).
2. On desktop, open **⚙ → Maintenance → Mobile remote control** and enable **Push status bar data to Remote Control** (off by default; the script URL can also be copied there).
3. Enable ZCode's built-in **Mobile remote control** and open `https://zcode.z.ai/remote/`.

The script follows the latest official Release; use a desktop plugin that matches its relay protocol (availability per Release notes). Upgrading from an older version: the old update URL no longer works, so remove the old script and reinstall from the link above. Details and troubleshooting: [mobile remote control guide](docs/user-guide.md#移动端远程控制页面) (Chinese).

### Troubleshooting and uninstall

ZCode updates can overwrite the patch, and the bar may disappear for a while. The clean fork **does not auto-repair**: keep the plugin enabled, run `/install-overlay` in a new session to reinstall, then **fully quit and reopen** ZCode as instructed.

- **ZCode won't update on macOS**: Legacy versions re-signed `ZCode.app` (current versions do not). Download the latest build from [ZCode](https://zcode.z.ai) and install it over the old copy — see [macOS manual upgrade](docs/user-guide.md#mac-上手动升级-zcode) (Chinese).
- **Manual repair / reinstall**: Run `/install-overlay` in a new session.
- **Read-only check-up**: Run `/zusage-doctor` in a new session to see what is wrong and how to fix it; it changes no files.
- **Clean uninstall**: ① If you turned auto-update on, turn it off in ⚙ first → ② Run `/uninstall-overlay` in chat (it restores the status bar, the renderer bridge, the engine patch and the mobile relay hook) → ③ Uninstall the plugin in **Settings → Plugins → Installed** → ④ Quit ZCode completely and reopen it (see the [full uninstall guide](docs/user-guide.md#彻底卸载) (Chinese)).

More docs: [Installation guide](docs/user-guide.md#插件安装) (Chinese) · [Updates & upgrades](docs/user-guide.md#更新与客户端升级) (Chinese) · [Feature illustrations](docs/features.md) (Chinese) · [Quota support matrix](docs/quota-support-audit.md) (Chinese) · [Architecture & data](docs/design-notes.md) (Chinese) · [Development & releases](docs/maintaining.md) (Chinese) · [Tests](tests/README.md) (Chinese)

---

## Feature overview

Click a preview to open it full size. Live captures show the Chinese UI. Previews marked “Demo” use sample data.

| Feature | What it does | Screenshot |
|---|---|---|
| **Speed V3 & history trends** | Follows the active window/pane with thinking/tool timers and output speed; hover to filter per-model speeds, shares, heatmaps and bar charts across 4 scopes × 5 time ranges | <a href="docs/promo/features/live/status-bar.webp"><img src="docs/promo/features/live/status-bar.webp" width="224" alt="Speed V3 & history trends"></a> |
| **Three bar styles & layout** | Switch between Default (in-card), Pill (floating capsule) and Compact (toolbar speed chip) styles with alignment, drag reordering and priority folding into `···`; the Pill style joins the native status capsule row (goal / todo / files / activity) at the top of the composer card by default, on the same line as those capsules (⚙ → Pill position can put it back below the composer, centered and floating); the reorder card doubles as the layout editor: drop a capsule divider to split the bar into several capsules placed on either side of the native capsules, with the ⚙ gear placed on its own, and hide any of the four native capsule types; when the line is too narrow the capsules wrap first, and only when a capsule cannot fit a line of its own are low-priority cells folded into `···` until they fit again | <a href="docs/promo/features/live/pill-bar.webp"><img src="docs/promo/features/live/pill-bar.webp" width="224" alt="Three bar styles & layout"></a> |
| **Turn & session breakdowns** | Separate current-turn and whole-session tokens, cache hit rates, request counts, TTFT and per-model breakdowns (sortable) across windows, split panes and side chats | <a href="docs/promo/features/live/session.webp"><img src="docs/promo/features/live/session.webp" width="224" alt="Turn & session breakdowns"></a> |
| **Project total & cross-project view** | Aggregates workspace tokens, turns, duration, speed and per-model costs (sortable); switch to All Projects to compare workspaces | <a href="docs/promo/features/live/project.webp"><img src="docs/promo/features/live/project.webp" width="224" alt="Project total & cross-project view"></a> |
| **Usage detail center** | Stat-card header icon opens a 7-tab panel (Overview / Requests / Models / Sessions / Projects / Cost / Trends) with paging, search, sorting and custom ranges (up to 1 year); compute P50/P95 on demand, export loaded rows locally as CSV/JSON (5,000-row cap), and pick Compact / Standard / Detailed card density in ⚙. Remote sessions unsupported; older host builds need a full restart |  |
| **Tool calls & error monitor** | Counts session tool calls and shows a red error badge on failures; hover for per-tool counts, duration and error totals | <a href="docs/promo/features/live/tools.webp"><img src="docs/promo/features/live/tools.webp" width="224" alt="Tool calls & error monitor"></a> |
| **Per-answer rate line** | Appends a compact line under each completed reply: model, speed, TTFT, output tokens, duration, peak speed and est. cost (also in subagent panes); rendered by the UI, never through the model | <a href="docs/promo/features/live/reply-rate.webp"><img src="docs/promo/features/live/reply-rate.webp" width="224" alt="Per-answer rate line"></a> |
| **Git status** | Branch, ahead/behind, changed files and line counts; supports multi-repo subdirs and managed worktrees. Read-only | <a href="docs/promo/features/live/git.webp"><img src="docs/promo/features/live/git.webp" width="224" alt="Git status"></a> |
| **System status** | Optional 8th cell (off by default): local CPU, memory and free disk with low-space warnings; monitors only the machine running ZCode | <a href="docs/promo/features/en/system.webp"><img src="docs/promo/features/en/system.webp" width="224" alt="System status"></a><br><sub>Demo</sub> |
| **Plan quota & multi-provider sources** | Shows plan usage/remaining, reset time or balance; display up to 16 reorderable sources on the bar (toolbar/popup show the current plan only). Supports GLM, Start Plan, Qianwen, DeepSeek, OpenCode Go, R4 Coder, Magpie, StepFun and more; unverified sources show an "Experimental" badge, some require toggling on in ⚙ after saving a key, and repeated failures pause with "Retry now" ([multi-source](docs/user-guide.md#多来源额度监控) · [matrix](docs/quota-support-audit.md) · [config](docs/user-guide.md#配置), Chinese) | <a href="docs/promo/features/live/quota.webp"><img src="docs/promo/features/live/quota.webp" width="224" alt="Plan quota & multi-provider sources"></a> |
| **Reset-card badge** | Shows available reset cards and expiry countdowns; hover for per-card expiry and recent reset history (unavailable for API-key and team plans) | <a href="docs/promo/features/live/reset-card.webp"><img src="docs/promo/features/live/reset-card.webp" width="224" alt="Reset-card badge"></a> |
| **Account hub (off by default)** | Save ZCode sign-ins as local snapshots, switch with one confirmed click (restarts ZCode) and roll back; compare quota, reset cards and 7-day usage side by side ([guide](docs/user-guide.md#账号管家), Chinese) | — |
| **Model picker peak-factor badges** | Shows current-window multipliers (e.g., `0.67×` / `2.00×`) on GLM Coding Plan model rows; hover for peak (Mon–Fri 14:00–18:00) and off-peak rates | <a href="docs/promo/features/en/peak-factor.webp"><img src="docs/promo/features/en/peak-factor.webp" width="224" alt="Model picker peak-factor badges"></a><br><sub>Demo</sub> |
| **Pull model list & probing** | One-click model list fetch for custom providers and plan sources; optionally probes connectivity/reasoning and fills missing limits (sends minimal requests, may use quota) | <a href="docs/promo/features/en/model-pull.webp"><img src="docs/promo/features/en/model-pull.webp" width="224" alt="Pull model list & probing"></a><br><sub>Demo</sub> |
| **Prompt enhance & history** | ✦ button beside the model picker rewrites drafts; hover for history, tokens and duration, or set a dedicated model. Optional "session context" (off by default) sends the last few completed turns ([guide](docs/user-guide.md#提示词增强会话上下文), Chinese) | <a href="docs/promo/features/en/prompt-enhance.webp"><img src="docs/promo/features/en/prompt-enhance.webp" width="224" alt="Prompt enhance & history"></a><br><sub>Demo</sub> |
| **Estimated cost** | Hover totals for estimated API cost at public list prices (`$` / `¥`). The clean fork is offline by default (built-in price table; `$` is shown when no exchange rate is cached) — set `pricing.fetch: true` in `config.json` to sync online. Reference only, not a bill | <a href="docs/promo/features/en/estimated-cost.webp"><img src="docs/promo/features/en/estimated-cost.webp" width="224" alt="Estimated cost"></a><br><sub>Demo</sub> |
| **Context Insights & Context** | ZCode 4.0+: cross-session token, cost, model and error trends plus current-session composition and compaction history, or `/context`. Ported from [dsh-context](https://github.com/bowenliang123/dsh-context). Request capture stays off by default and additionally requires "Adjustable auto-compaction threshold" in this fork | <a href="docs/promo/features/live/context-insights.webp"><img src="docs/promo/features/live/context-insights.webp" width="224" alt="Context Insights panel"></a> |
| **Enhanced context button** | Adds a progress ring, color warnings and percentage to the native context button without using a bar slot | <a href="docs/promo/features/live/context-ring.webp"><img src="docs/promo/features/live/context-ring.webp" width="80" alt="Enhanced context button"></a> |
| **Context breakdown details** | Adds estimated token counts to each Context Capacity item; hover for plain-language tips, paths and space-saving advice (toggleable in ⚙) | <a href="docs/promo/features/live/context-breakdown.webp"><img src="docs/promo/features/live/context-breakdown.webp" width="224" alt="Context breakdown details"></a> |
| **One-click compaction & divider stats** | Sends `/compact` after confirmation without touching your draft, and shows context usage before and after each compaction, elapsed time, and, when uniquely matched, the model and output tokens | <a href="docs/promo/features/live/compact.webp"><img src="docs/promo/features/live/compact.webp" width="224" alt="One-click compaction & divider stats"></a> |
| **Adjustable auto-compaction threshold** | Set auto-compaction trigger (30–99% or token count like `100k`) in ⚙ → General; blank uses engine default (bundled engines only). **Off by default in the clean fork** — turn it on explicitly in ⚙ (it patches the client engine). Even with threshold injection off, click **Fetch models** in the **Separate compaction model** card (bundled engines only) to choose a separate model and reasoning effort for manual, automatic and overflow compaction. Your session model stays unchanged and serves as the fallback if compaction fails. | <a href="docs/promo/features/live/auto-compact.webp"><img src="docs/promo/features/live/auto-compact.webp" width="224" alt="Adjustable auto-compaction threshold"></a> |
| **Theme Center (dynamic themes)** | Defaults to Native (no network, no scene assets). Turn on Enable theme to download and verify two packs on demand: **SnowTale** (~0.4 MB compressed: snow, drifts, snowplows, holiday props, 6 companions, 6 presets, local session-synced AI weather and 3 performance modes) and **FrostRink** (~70 KB compressed: idle frosted-glass composer with ice hockey, fishing, kite and skating voxel scenes that thaw on click/input). Supports updates, verify & repair, removal, rollback and modal customization with diagnostics and stats. First enable or upgrade requires a full ZCode restart; release differences follow Release notes | ⚙ → Theme |
| **ZCode Enhancements · Automation & Resume** | Four switches, all off by default: **Auto-resume after limit reset** (sends one continue message after 5-hour reset, [guide](docs/user-guide.md#限额恢复自动续跑)), **Auto-retry chat errors** (1302 rate-limit countdown, max 10/session/hour, skips attachments/quotes, [guide](docs/user-guide.md#聊天报错自动重试)), **Auto-run stuck queue items** (only takes over stalled queues), and **Auto-use 5-hour reset cards** (50–100% used and expiry rules; the expiry fallback window is configurable in ⚙ as "Expiry fallback" in this fork, local `arc-log.json` keeps last 100 entries, first save needs full restart, [guide](docs/user-guide.md#自动使用-5-小时重置卡), Chinese). Hidden on Mobile remote control | ⚙ → ZCode enhancements |
| **ZCode Enhancements · Keep session titles after cron tasks** | **Off by default** (engine patches in this fork require explicit opt-in): after a scheduled task (`CronCreate`) succeeds, ZCode rewrites the current session title to the task name; when enabled, the plugin removes that rewrite in `resources/glm/zcode.cjs` (a self-reverting marker touching only its own span, leaving compaction-threshold and other patches alone). Applied immediately on toggle (the switch reverts if applying fails), effective for new sessions, and removed by `/uninstall-overlay`. Official ZCode upgrades that overwrite `zcode.cjs` can be restored by rerunning `/install-overlay` or toggling the switch; patches applied by external tools stay managed by those tools | ⚙ → ZCode enhancements |
| **ZCode Enhancements · Watchers / Preview / Annotations / Immediate guide** | **All four off by default**: **Auto-close watchers of deleted directories** (`enhance_patch_watch_storm`), **Auto-refresh preview panel** (`enhance_patch_preview_watch`), and **Show sent annotations as cards** (`enhance_patch_anno_cards`) write into `app.asar`; toggling pre-checks anchors and syntax (reverting the switch if unsatisfied), and changes are merged on the next plugin install/update/repair install and need a full ZCode restart. **Immediate guide (Ctrl+Shift+Enter)** (`enhance_patch_imm_guide`) links a runtime half (`zcode.cjs`) and a UI-archive half (`app.asar`): enabling verifies UI-archive anchors first and applies the runtime half at once (new sessions), while the UI half is written on next install and takes effect after a full restart; if UI-half anchors fail, the switch reverts and the runtime half is not written. Only plugin-written spans are stripped; patches pre-applied by external tools stay managed by them ([guide](docs/user-guide.md)) | ⚙ → ZCode Enhancements |
| **ZCode Enhancements · Sidebar, Input & Assets** | **Background running badge** (on: green dot when background work stays active), **Project/session running spinners** (on), **Smooth typing caret** (on: GPU-smoothed caret; off restores native), and **Session assets** (off: right-click projects/sessions to browse local images and attachments read-only, with open/reveal/save-as/copy path and no uploads); the Resource & Performance Center master switch is off by default in this fork; the three rows below live in this section too | ⚙ → ZCode enhancements |
| **Project quick-open & full paths** | Adds "Open in Finder / File Explorer" to local project menus and shows clickable full paths in the Edit Project dialog (on by default) | <a href="docs/promo/features/en/project-folder.webp"><img src="docs/promo/features/en/project-folder.webp" width="224" alt="Project quick-open & full paths"></a><br><sub>Demo</sub> |
| **Custom project icons** | Assign an Emoji or built-in Lucide icon to local projects across the sidebar, editor, Composer menu and settings; right-click / "⋯" entry, turning off keeps saved icons. First enable needs a full ZCode restart | ⚙ → ZCode enhancements<br>Context-menu entry |
| **Wider search dialogs** | Expands ⌘K command center and search dialogs to 80% × 80% of the window (small windows keep native size; on by default) | <a href="docs/promo/features/en/search.webp"><img src="docs/promo/features/en/search.webp" width="224" alt="Wider search dialogs"></a><br><sub>Demo</sub> |
| **Status phrase rotation** | Off by default; rotates built-in/custom phrases with schedule presets, elapsed time and estimated t/s while thinking or generating; extra-pack downloads are off by default in the clean fork (tick "Auto-download extra packs" in the ⚙ rotator section, or import packs JSON offline) | <a href="docs/promo/features/live/rotator.webp"><img src="docs/promo/features/live/rotator.webp" width="224" alt="Status phrase rotation"></a> |
| **Market Quotes Center (off by default)** | Network queries run only after enabling the switch and a source: 9-page sidebar workspace (Market, Watch, Funds, Sectors, Portfolio, Data Center, Calendar, News, Alerts); 6 composer chip modes (Minimal / Standard / Detailed / Multi up to 3 / Rotate / Hidden), optional P/L summary, 3 color schemes and 30–120s refresh. Supports keyless sources (Sina, Tencent, Eastmoney, Tiantian Fund, CoinGecko, FRED, etc.) plus credentialed Jin10, Hithink, TickFlow and Finnhub | ⚙ → Market quotes |
| **Pixel Mascot** | Interactive pixel pets atop the composer (**All Off by default in the clean fork**; pick multi-pet modes or just GLM Xiaozhi): poke, tickle, nap, drag-stack, random easter eggs and popup clearance (Claude Crab's 19 animations reference [agy-claude-style](https://github.com/0DNANCY/agy-claude-style)); plus **Pet Library** ([guide](docs/user-guide.md#宠物素材库)) and **Smart Companion** (physics, chat, opt-in weather & notifications, [guide](docs/user-guide.md#智能伙伴陪伴行为聊天天气与通知), Chinese) | ⚙ → Pixel mascot |
| **SSH / WSL remote sessions** | Queries and displays remote SSH/WSL usage independently (requires deploying the query script on the remote; [guide](docs/user-guide.md#远程会话), Chinese) | <a href="docs/promo/features/en/ssh.webp"><img src="docs/promo/features/en/ssh.webp" width="224" alt="SSH / WSL remote sessions"></a><br><sub>Demo</sub> |
| **Mobile remote control page** | Reuses the desktop bar, tooltips and settings on the remote control page via userscript for local and WSL/SSH sessions ([guide](docs/user-guide.md#移动端远程控制页面), Chinese) | <a href="docs/promo/features/live/web-remote.webp"><img src="docs/promo/features/live/web-remote.webp" width="224" alt="Mobile remote control page"></a><br><sub>Desktop settings entry</sub> |
| **Subagent & workflow details** | Tracks subagents and workflow cards separately with per-task model, status, speed, cost and inline t/s badges on Agent rows | <a href="docs/promo/features/en/subagents.webp"><img src="docs/promo/features/en/subagents.webp" width="224" alt="Subagent & workflow details"></a><br><sub>Demo</sub> |
| **Updates, changelog & doctor** | Manual "Check for updates" in ⚙ (installs from this repository's GitHub Releases; background auto-update stays off), release notes viewer, local hotfix preservation, restart badge, one-click restart and `/zusage-doctor` check-up | <a href="docs/promo/features/live/update-notes.webp"><img src="docs/promo/features/live/update-notes.webp" width="224" alt="Auto-update, changelog & doctor"></a> |
| **Usage queries** | Status bar, chat `/usage today`, terminal `python3 zusage.py days 7`, or MCP `token_usage` | <a href="docs/promo/features/en/usage-query.webp"><img src="docs/promo/features/en/usage-query.webp" width="224" alt="Usage queries"></a><br><sub>Demo</sub> |

Click **⚙** on the bar to switch [bar styles](docs/user-guide.md#状态条样式) (Chinese), reorder or hide cells, change language or units (`10k/100M` or `K/M/B`), and toggle hover vs. click tooltips.

### How do I interact with the pets?

Choose your companions in **⚙ → Pixel mascot**. All pets rest by default in the clean fork; saved choices are preserved. Pets appear above the composer, and you can also try their actions in the live preview in settings.

| Interaction | How to trigger it | Pet reaction |
|---|---|---|
| Poke | Click the left or right half of a pet. | The pet turns and reacts to that side. |
| Tickle | Click the same pet 4 times within 450 ms. | The pet wiggles happily. **GLM Xiaozhi only:** code sparkles appear for about 12 seconds. **Gemini Cat only:** a rainbow aura appears for about 12 seconds. |
| Make a pet angry | Click the same pet 6 times, with less than 3 seconds between clicks; avoid completing 4 clicks within 450 ms. | The pet briefly gets angry. A fast 4-click tickle resets the count first. |
| Drag and stack | Hold and drag a pet; release it above another companion. | The pet dangles and bounces on landing. Stack up to 5 tiers; removing a lower pet makes those above fall down. |
| Rainbow tower | Build a stack at least 3 pets high with Gemini Cat present. | **Gemini Cat only:** the cat displays a rainbow aura. |
| Sleep and wake | Leave the conversation idle for about 60 seconds; click a pet, type, or start a new reply. | The pet naps, then wakes when activity resumes. |
| Conversation companion | The AI is responding, finishes, or encounters an error. | Pets show thinking, working, happy, or worried states. During sustained thinking or tool execution, they occasionally walk or hop. |
| Type a command | Type `/plan`, `/goal`, `/learn`, `/compact`, `/team`, `/swarm`, or `/usage` in the composer. | Pets briefly switch to blueprint, goal, light bulb, cleanup, flag, or music actions; appearances vary by character. |
| Group surprises | Have at least two companions on stage and wait for a random idle event. | They may chase a laser dot together. **GPT White Dragon only:** the dragon may breathe fire while others react. Gemini Cat or the cowboy mini crab may jump toward a nearby companion. |
| Change the prop | Enable the day/night prop (⚙ → Pixel mascot → Environment; off by default in the clean fork) and click it on the right side of the composer. | Cycle through the lamp, lantern, and other props. |
| Preview actions | Click an action in the preview under ⚙ → Pixel mascot. | See the active pets' actions; exclusive effect buttons name the relevant pet. You can also poke and drag pets in the preview. |
| Right-click menu | Right-click a pet, or hover it and press Shift+F10 / the Menu key. | Opens the menu: chat with me, say a line, check quota, check weather, play an animation, sleep/wake, pause or resume companionship, settings, set as primary, send off. |
| Sleep and chat hotkeys | Hover a pet and press S / T. | S toggles sleep (a click while asleep only wakes it); T opens the chat window (local chat always works; AI requests are sent only when you send a message). |

Imported third-party pets (under "My pets", sharing the 16-pet cap) also support hover waves, directional drag animations, V2 16-direction look-around, 50%–150% scaling and free placement ([Pet Library guide](docs/user-guide.md#宠物素材库), Chinese). Smart Companion's network and notification features are off by default; first enable or upgrade requires a full ZCode restart ([Smart Companion guide](docs/user-guide.md#智能伙伴陪伴行为聊天天气与通知), Chinese).

## Resource & performance center

An optional extension of System status covering 11 metrics (CPU, memory, storage, network, disk I/O, GPU, temperature, battery, processes, uptime, performance) across three scopes (system / ZCode app / plugin), with a title-bar indicator, 7-tab hover card (including dynamic theme runtime cost), A/B template and diagnostic reports. Entry points: **⚙ → Resource & Performance Center**, the title-bar indicator, and `/resource-monitor status|report|benchmark|restore`.

- **Off by default in the clean fork** (upstream: on by default). Turn on "Enable Resource & Performance Center" in that settings section if you want it; the choice is remembered. While off nothing is sampled, no top component is mounted and no startup scan runs. Once enabled the center is **observe-only by default**: read-only sampling and display; all 9 regular + 4 experimental host-protection patches are off by default, the persistent diagnostic log is off by default, and no telemetry is added or uploaded.
- The system scope contains the app and the app may contain the plugin; scopes are **never summed**. Plugin and host share processes — CPU / memory that cannot be attributed is shown as "unavailable", and missing values are never faked as 0.
- The ZCode app scope covers the whole process tree (main process, renderers, GPU, Agent, MCP and the task processes they spawn). On macOS it also shows the app's own network traffic, physical disk reads/writes and GPU time share; Linux has process-tree disk I/O only, and Windows falls back to the Electron processes alone.
- Platform capability matrix: verified on macOS; Linux / Windows degrade per platform capability and are **not individually verified on real machines**.
- The feature makes no out-of-the-box performance claims; whether to enable protection patches and what they gain should be measured on your own device following the A/B protocol printed by `/resource-monitor benchmark`.

See the [user guide](docs/user-guide.md#资源与性能中心) (Chinese) for details.

## Where these numbers come from

- **Usage & cost**: Read-only from ZCode's local SQLite history; refreshes when each request finishes.
- **Generation speed**: Estimated from text changes while generating, replaced with measured speed after completion ([data semantics](docs/user-guide.md#数据如何计算), Chinese).
- **Context & quota**: Context follows ZCode's native button; quotas query providers directly. Hovering the context ring adds "Tool call details" and "MCP details" reflecting local call records, not deducted quota ([user guide](docs/user-guide.md#套餐额度消耗明细), Chinese).

## WorkBuddy support (optional)

The same query library can read **WorkBuddy** local usage. Run these commands inside a cloned repository:

```bash
python zusage.py host                 # check active host and DB paths
python zusage.py --host workbuddy now # query WorkBuddy once
```

The status bar inside WorkBuddy's input card belongs to the separate WorkBuddy build, which has to be installed from a git clone (it only uses the client's built-in debug port, modifies no program files and does not affect ZCode); this repository's Release package contains the ZCode plugin only. See the [host adapter docs](docs/hosts.md#7-在-workbuddy-客户端里安装可选) (Chinese) for permanent setup and the WorkBuddy `/usage` plugin.

## Privacy and security

- **Unofficial plugin**: Modifies ZCode's `app.asar` to load UI enhancements; uninstalling removes only what the plugin added.
- **Nothing is injected into the conversation**: the plugin's hooks never write text into the model's context and never instruct the model to "relay" anything. The per-answer rate line is rendered by the UI.
- **Client files are never modified automatically**: installing the bar, patching the renderer bridge, patching the engine and installing the mobile relay hook happen only when you run `/install-overlay`, `/uninstall-overlay` or use an explicit action in the ⚙ panel. Starting a session never installs or repairs anything.
- **Query features only**: after `/uninstall-overlay` nothing in the program files is modified and the plugin runs in Zero-Patch mode — the context-insights extension, `/usage`, the MCP tool and `/zusage-doctor` keep working. Upstream injects a mode notice into the conversation in this mode and has the model relay it (once per plugin version); the clean fork does not inject anything — the mode is only visible in the `/zusage-doctor` output.
- **Network usage**: Local SQLite queries stay offline and upload nothing. Network requests happen only for: plan quota / reset cards (can be turned off in ⚙; opening "Tool call details" / "MCP details" queries usage and the day's MCP quota from BigModel / Z.ai, and the daily MCP quota snapshot recording is opt-in), "Prompt enhance" or "Pull models / probing" when you click them (with "session context" enabled, which itself authorizes the current and fallback enhancement providers, enhance requests additionally carry the last few completed turns of the current conversation), explicit online pet-library installs (connects only to allowlisted gallery hosts and keeps assets locally in `~/.zcode/zusage-pets/`), installing the Fastfetch sensor component from the resource center (downloads from its GitHub Releases after you confirm), applying / updating / checking a theme in the ⚙ "Theme" section (downloads the theme engine and theme pack from this repository's GitHub Releases; the default "native look" theme never goes online; only content integrity is checked, not a signature), Market Quotes Center queries after you enable its master switch and a source (keyless and credentialed sources connect directly), per-account quota queries to BigModel / Z.ai once the Account hub is turned on, the ⚙ "Community" page once you open it (browsing / searching / posting via the GitHub API for public discussions; with a logged-in local `gh`, read requests automatically carry the gh token; while the page is visible it incremental-syncs every 30 seconds — hidden or closed means zero timers; writes always require explicit confirmation), and remote sessions or remote-control usage pushes that you turned on yourself. Four things that upstream enables by default are **off by default** in the clean fork: price/FX table sync (set `pricing.fetch: true` in `config.json` to download public data every 12 hours), background plugin update checks (`plugin_auto_update: true`), "Suggest next prompt" (`suggest_enabled: true`; when on, every finished answer sends your recent turns to the model provider), automatic downloads of extra rotator phrase packs (tick "Auto-download extra packs (network)" in the ⚙ rotator section, or use "Import packs JSON" offline), and theme auto-update (the "Auto-update" toggle in the ⚙ theme header; when on it syncs once at startup and re-checks every 6 hours in the foreground and auto-updates themes — off still allows manual checks). Each feature can be turned off independently.
- **What prompt enhance sends**: by default only the composer draft. Turning on "session context" authorizes the current and fallback enhancement providers to receive the last few completed user/assistant turns of the current session, with no second per-destination confirmation (tool logs, project files, memories and attachment bodies are never read; remote and subagent panes are unsupported; the settings-page test always sends the draft only). The switch and legacy compatibility consent records live in the `enhance_context` field of `config.json` in the runtime directory (no keys); enhancement history stores only metadata and the before/after texts. History goes to the actual enhance provider, which may differ from the chat provider and adds usage and latency. This change supports hot reload; an old loader or bootstrap still requires a full ZCode restart.
- **Usage pushes to the remote control page**: Only an explicit `mobile_relay.enabled: true` enables status-bar data pushes through ZCode's official relay. The channel has no end-to-end encryption, so the relay server can read the payload. Downstream data includes the current remote session ID and numeric statistics, plus today’s and project aggregates from that session’s host. These aggregates may include contributions from other sessions. Payloads exclude conversation text, workspace paths and credentials. Upstream data contains only display preferences and generation counters. This switch does not affect the host's built-in remote-control messages.
- **Resource & performance center**: off by default; when on it only reads system and ZCode resource metrics locally, uploads nothing, and its host-protection patches and persistent log stay off by default.
- **Debug port**: The clean fork does **not** open local Chromium debug port `9229` by default (upstream does). For on-device debugging set `cdp_debug_port: true` explicitly in `config.json` (local machine only — never expose it to public networks). Setting `ZCODE_DISABLE_FIXED_REMOTE_DEBUGGING_PORT=1` before launch and restarting completely forces it off.
- **Credentials**: Keys saved in ⚙ are stored locally in `quota-secrets.json` (0600 permissions) and never logged; built-in account credentials are decrypted in memory only; SSH passwords and key passphrases are never read. Since ZCode 3.18.0 the key that encrypts sign-in credentials lives in the system keychain or the host's managed secret; when querying built-in plan quota, reset cards or plan model lists, the plugin reads that key inside the ZCode process to decrypt, and the key stays in memory. The Anthropic source must be enabled explicitly; once enabled it reads `~/.claude/.credentials.json`.
- **Not a bill**: Estimated costs and quota chips are for reference only, not billing statements.

## FAQ

**I installed the plugin — where is the bar?**

- The clean fork never installs by itself. Run `/install-overlay` in a new session to install the bar (this modifies `app.asar`), then **quit ZCode completely and reopen it**. If it is still missing, run `/zusage-doctor`.

**Why did the bar disappear after a ZCode update?**
Client updates overwrite `app.asar`. Keep the plugin enabled, run `/install-overlay` in a new session to reinstall, then fully quit and reopen ZCode. [Detailed steps →](docs/user-guide.md#zcode-升级后状态条消失) (Chinese)

**Upstream has an automatic feature that I cannot find here.**

- The clean fork turns background auto-update, auto-compaction threshold injection, the local debug port, relay pushes, price/FX sync and the Resource & Performance Center off by default. Turn on what you need in the ⚙ panel or `config.json`. The full list is in [CLEAN_FORK.md](CLEAN_FORK.md) (Chinese).

**Why don't the numbers change continuously?**
Usage refreshes after each request finishes in the database; during generation, only estimated speed updates.

**Can it show how much money I spent?**
Not an official bill; hover usage totals for estimated API cost at public list prices, or check remaining quota/balance for supported plans.

[More troubleshooting →](docs/user-guide.md#排查) (Chinese)

## 💬 Feedback

- Problems and suggestions for this fork: please open an issue in [this repository](https://github.com/neoblackxt/zcode-token-usage-statusbar/issues).
- The upstream project's QQ group, WeChat group and LINUX DO community belong to the upstream author and do not take feedback for the fork.

## Help improve ZCodeBox

This fork follows upstream [ByteRax/zcode-token-usage-statusbar](https://github.com/ByteRax/zcode-token-usage-statusbar); every feature comes from the upstream author and contributors. Contributions are welcome: fix bugs, improve documentation, develop extensions or share suggestions.

<p align="center">
  <a href="https://github.com/ByteRax/zcode-token-usage-statusbar">
    <img src="https://contrib.rocks/image?repo=ByteRax/zcode-token-usage-statusbar" alt="ZCodeBox code contributors (upstream project)" width="100%">
  </a>
</p>

## Star History

If ZCodeBox is useful to you, consider starring both the [upstream repository](https://github.com/ByteRax/zcode-token-usage-statusbar) and [this fork](https://github.com/neoblackxt/zcode-token-usage-statusbar).

[![Star History Chart](https://api.star-history.com/svg?repos=neoblackxt/zcode-token-usage-statusbar&type=Date)](https://www.star-history.com/#neoblackxt/zcode-token-usage-statusbar&Date)

## License and disclaimer

### Open-source license

The upstream project has joined and thanks the [LINUX DO](https://linux.do/) open-source community.

This project is released under the [MIT License](LICENSE).

Some interface icons are adapted from [Lucide](https://lucide.dev) (ISC License).

### Acknowledgements and third-party licenses

Full upstream license texts and notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) at the repository root.

- Originated from [xhwxt/zcode-token-usage-statusbar](https://github.com/xhwxt/zcode-token-usage-statusbar) (MIT, Copyright (c) 2026 xhwx).
- **Resource & Performance Center** observation and selected protection strategies reference [ck-ys/zcode-lagfix](https://github.com/ck-ys/zcode-lagfix) (MIT, Copyright (c) 2026 ck-ys); independent implementation.
- Settings credits and hot-reload note architecture reference [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) (GPL-3.0-only, Copyright (c) RMvdesi); borrows form and wording only, **no source code copied, no GPL obligations**.
- **Pixel Mascot** (Claude Crab's 19 animations and interaction design) references [0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style).
- **Pet Library** frame tables, parameters and gallery parsing reference [bfjnbvf/kimi-code-monitor](https://github.com/bfjnbvf/kimi-code-monitor) (MIT, Copyright (c) 2026 十叶) and [legeling/awesome-codex-pet](https://github.com/legeling/awesome-codex-pet) (MIT, Copyright (c) 2026 Lingxiaotian); independently rewritten, no third-party artwork bundled.
- **Smart Companion (PC4)** physics, state machine and consent/budget design reference [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) (MIT, Copyright (c) 2026 PC2005-cloud); independent implementation, no assets shipped.
- **Market Quotes Center** is ported from [eacape/zcode-jin10-plugins](https://github.com/eacape/zcode-jin10-plugins) (MIT, Copyright (c) 2026 yong); rewritten with zero npm dependencies, no market data bundled or redistributed.
- **Plan quota** adapters for GLM team plans, Kimi Code subscriptions and the Qwen Token Plan reference [yetone/magpie](https://github.com/yetone/magpie) (MIT, Copyright (c) 2026 yetone); independent implementation.

### Disclaimer

- This is a **community-maintained, unofficial plugin**, not endorsed by ZCode; ZCode's name, trademarks and resources belong to their owners.
- It modifies `app.asar` and relies on client internals, DOM structure and selected engine patches; **future ZCode compatibility is not guaranteed**. Assess risks before production use.
- Provided "as is", without warranties. See the [MIT License](LICENSE).
