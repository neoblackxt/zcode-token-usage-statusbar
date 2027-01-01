# -*- coding: utf-8 -*-
"""ZCode 增强宿主补丁单元（⚙ → ZCode 增强 分区的补丁类功能）。

每个单元对应 config.json 的一个布尔键（渲染端 ⚙ 开关经主进程域 updateConfig 写入，
本模块经 _read_flags 读同一文件）。clean 分叉硬约束（AGENTS.md 原则 5）：改引擎文件的
补丁缺省一律关，须显式布尔 true 才启用；配置缺失、非布尔异常值一律视为关。

回滚模型与 patch_install.py 插入式单元（transform_remote_login_entry）一致——从当前字节
剥离本模块写入的标记再按开关重建，**不使用整文件备份恢复**：
zcode.cjs 上还有 engine-patch.cjs（自动压缩阈值/摘要模型）与外部工具（zcode-local-patches）
的补丁，整文件回写会抹掉备份之后落盘的他人补丁，也会在官方升级替换 zcode.cjs 后把旧版本
引擎字节写回去（与 patch_install.py 退役 app.asar 整文件备份的理由相同）。删除式单元把被移除
字节编码在自身注释标记里，逆变换只还原这段字节，不影响文件其余部分；外部工具打的无负载
同名标记归外部工具管理，本模块识别为已应用、不重复打也不代为剥离。

接入点：install() 非收尾外层出口与 finalize_tmp() 成功换包出口统一调 apply_runtime_units；
enhance-apply CLI（⚙ 开关变更即时同步）调 apply_runtime_units；卸载由 remove() 入口、
remove() 收尾（finalize_tmp remove 成功出口）与 overlay_install 卸载段调 restore_runtime_units 全撤。
安全原则：锚点与跨度结构不符即跳过并告警，写盘前语法检查不过则不替换原文件，单次原子替换。

Python 3.8+ 标准库，无第三方依赖。
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

# 目标文件相对 app.asar 所在 resources 目录的路径（第二候选与 engine-patch.cjs 布局一致）。
RUNTIME_REL = Path("glm") / "zcode.cjs"
BACKUP_SUFFIX = ".zusage.bak"   # 旧版整文件备份后缀：仅用于清理历史残留，不再新建或依赖

# 单元的配置键前缀：渲染端 / 主进程域 / 安装器三方共用同一命名空间。
CONFIG_PREFIX = "enhance_patch_"


# ---------- 单元一 [cron-title]：CronCreate 后不再改写会话标题 ----------

# 锚点匹配与结构约束逐字节对齐 zcode-local-patches 补丁 1（reapply-patch.py cron_patch）。
# 标记前缀与外部工具一致（其幂等判断只看该前缀），后缀负载携带原文 base64 供精确剥离。
CRON_MARKER = b"/*patch:croncreate-title-freeze-removed"
CRON_LOG_ANCHOR = b"Failed to freeze session title after CronCreate"
CRON_CALL_ANCHOR = b"setCustomSessionTitle"
_CRON_SELF_RE = re.compile(
    re.escape(CRON_MARKER) + rb" \d{4}-\d{2}-\d{2} b64:([A-Za-z0-9+/=]+)\*/"
)


def _valid_cron_span(span):
    return (180 <= len(span) <= 420 and span.startswith(b"if(")
            and b"catch" in span and CRON_LOG_ANCHOR in span
            and span.count(CRON_CALL_ANCHOR) == 1)


def _cron_apply(data):
    """移除标题冻结调用并写入带原文负载的标记。返回 (新字节, 说明)；锚点不符返回原字节。"""
    if CRON_MARKER in data:
        return data, None   # 幂等：本模块或 zcode-local-patches 的标记已在位
    idx_log = data.find(CRON_LOG_ANCHOR)
    if idx_log == -1:
        return data, "skip: 官方已无标题冻结逻辑（日志锚点不存在）"
    idx_call = data.rfind(CRON_CALL_ANCHOR, 0, idx_log)
    idx_await = data.rfind(b"await ", 0, idx_call)
    idx_try = data.rfind(b"try{", 0, idx_await)
    idx_if = data.rfind(b"if(", 0, idx_try)
    if -1 in (idx_call, idx_await, idx_try, idx_if) or not (idx_if < idx_try < idx_await < idx_call):
        return data, "skip-unknown: 冻结调用结构异常，需人工确认"
    if idx_try - idx_if > 40 or idx_call - idx_await > 60:
        return data, "skip-unknown: 冻结调用结构漂移过大，需人工确认"
    idx_end = data.find(b"})}", idx_log)
    if idx_end == -1:
        return data, "skip-unknown: 找不到 catch 块结尾"
    idx_end += 3
    span = data[idx_if:idx_end]
    if not _valid_cron_span(span):
        return data, "skip-unknown: span 校验失败（len=%d），需人工确认" % len(span)
    repl = (CRON_MARKER + b" " + time.strftime("%Y-%m-%d").encode()
            + b" b64:" + base64.b64encode(span) + b"*/")
    note = "applied: 移除标题冻结调用 %dB" % len(span)
    return data[:idx_if] + repl + data[idx_end:], note


def _cron_strip(data):
    """精确剥离本模块写入的标记并回填原 span；外部工具的纯日期标记不动。"""
    def _repl(match):
        try:
            span = base64.b64decode(match.group(1), validate=True)
        except (ValueError, TypeError):
            return match.group(0)
        return span if _valid_cron_span(span) else match.group(0)
    return _CRON_SELF_RE.sub(_repl, data)


def _cron_status(data):
    """文件三态：applied（冻结改写已不在标记位置）/ absent（日志锚点在）/ unavailable（无该逻辑）。"""
    if CRON_MARKER in data and CRON_LOG_ANCHOR not in data:
        return "applied"
    return "absent" if CRON_LOG_ANCHOR in data else "unavailable"


# ---------- 注册表 ----------
# 全部单元遵守 clean 分叉原则 5：引擎补丁缺省关、显式布尔 true 才启用（default 固定 False）。
UNIT_REGISTRY = (
    {
        "id": "cron-title",
        "target": "zcode.cjs",
        "config_key": CONFIG_PREFIX + "cron_title",
        "default": False,
        "desc_zh": "CronCreate 成功后不再把会话标题改写成任务名",
        "apply": _cron_apply,
        "strip": _cron_strip,
        "status": _cron_status,
    },
)


def _enabled(unit, flags):
    """显式布尔 True 才开启：缺省、False 与非布尔异常值一律关闭（原则 5 fail-closed）。"""
    return flags.get(unit["config_key"]) is True


def _arch_suffix():
    import platform
    arch = {"amd64": "x64", "x86_64": "x64"}.get(platform.machine().lower(), platform.machine().lower())
    return "%s-%s" % (sys.platform, arch)


def runtime_path(asar_path):
    """zcode.cjs 路径（与 engine-patch.cjs resolveEnginePath 的候选顺序一致）。"""
    resources = Path(asar_path).parent
    candidates = [resources / RUNTIME_REL, resources / "glm" / _arch_suffix() / "zcode.cjs"]
    for path in candidates:
        if path.is_file():
            return path
    return candidates[0]


def _read_flags(asar_path, runtime_dir=None):
    """读 config.json 的全部键（指定/运行时目录优先，其次数据目录与 sudo 真实用户家目录）。"""
    if runtime_dir is None:
        import patch_install
        runtime_dir = patch_install.RUNTIME
    bases = [Path(runtime_dir), Path.home() / ".zcode" / "zcode-token-usage-statusbar"]
    try:
        from runtime_lock import real_home, sudo_user
        user_home = real_home(lambda: sudo_user(sys.platform), Path.home)
        if user_home != Path.home():
            bases.append(user_home / ".zcode" / "zcode-token-usage-statusbar")
    except Exception:
        pass
    for base in bases:
        try:
            data = json.loads((base / "config.json").read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, ValueError):
            continue
    return {}


def _units_lock_path(target, runtime_dir=None):
    if runtime_dir is None:
        import patch_install
        runtime_dir = patch_install.RUNTIME
    base = Path(runtime_dir)
    digest = hashlib.sha256(str(target.resolve()).encode("utf-8")).hexdigest()[:16]
    return base / (".zusage-enhance-units-%s.lock" % digest)


def _syntax_check_runtime(tmp_path, asar_path):
    """用 ZCode 自带运行时（ELECTRON_RUN_AS_NODE）或 PATH 上的 node 做 --check。

    语法错误 fail-closed 返回 False；找不到可用检查器只告警跳过，不挡无检查器环境安装。
    临时文件须为 .cjs 后缀，保证按 CommonJS 目标解析。
    """
    import patch_install
    exe = patch_install.ui_element_exe_for(patch_install.zcode_exe_for(Path(asar_path)))
    cmd = None
    if exe and patch_install._safe_is_file(exe):
        cmd = [str(exe), "--check", str(tmp_path)]
        env = dict(os.environ, ELECTRON_RUN_AS_NODE="1")
    else:
        import shutil
        node = shutil.which("node")
        if not node:
            return True
        cmd = [node, "--check", str(tmp_path)]
        env = dict(os.environ)
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", env=env, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return True   # 检查器无法运行：与 patch_install.syntax_check 一致跳过
    if r.returncode != 0:
        raise RuntimeError("zcode.cjs 语法检查未通过（exit=%d）：%s" % (r.returncode, (r.stderr or "").strip()[:160]))
    return True


def _sync_target(asar_path, log=None, flags=None, remove_only=False, runtime_dir=None):
    """在目标锁内对当前字节先剥自身标记再按开关（或全撤）重建并原子替换，返回报告。

    flags 为 None 时在锁内现读 config：每次开关写都先于对应子进程启动，最后持锁者读到的
    必然不早于最后一次开关写入，避免锁外旧快照在后拿锁时覆盖新开关结果。
    """
    import runtime_lock
    say = log or (lambda msg: None)
    target = runtime_path(asar_path)
    if not target.is_file():
        say("[units] %s 不存在（非标准布局？），增强单元整体跳过" % target.name)
        return {"target": str(target), "present": False, "ok": remove_only, "units": {}}
    lock_path = _units_lock_path(target, runtime_dir=runtime_dir)
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with runtime_lock.file_lock(lock_path, timeout=8.0):
        flags = flags if flags is not None else _read_flags(asar_path, runtime_dir=runtime_dir)
        original = target.read_bytes()
        data = original
        units_report = {}
        for unit in UNIT_REGISTRY:
            data = unit["strip"](data)   # 先剥自身旧标记：禁用即撤、启用重打也不叠加
        for unit in UNIT_REGISTRY:
            enabled = False if remove_only else _enabled(unit, flags)
            note = None
            error_detail = None
            if enabled:
                try:
                    data, note = unit["apply"](data)
                except Exception as error:
                    error_detail = str(error)
                    note = "error: %s" % error
            status = unit["status"](data)
            own_applied = unit["strip"](data) != data
            if enabled:
                # 开启态：目标行为已不在文件里（本模块标记在位 applied，或外部工具已移除 applied，
                # 或官方已无该逻辑 unavailable）算达成；结构漂移跳过（absent）或异常算未达成。
                unit_ok = status in ("applied", "unavailable")
            else:
                unit_ok = not own_applied
            if error_detail is not None:
                unit_ok = False
            info = {"status": status, "enabled": enabled, "applied_by_us": own_applied,
                    "ok": unit_ok, "detail": note}
            units_report[unit["id"]] = info
            say("[units] %s: %s" % (unit["id"], note or ("已撤除/未启用" if not own_applied else status)))

        write_error = None
        if data != original:
            from runtime_lock import bounded_mkstemp
            tmp = None
            fd = None
            try:
                fd, tmp_name = bounded_mkstemp(prefix=".zusage-units-", suffix=".cjs", dir=target.parent)
                tmp = Path(tmp_name)
                with os.fdopen(fd, "wb") as stream:
                    fd = None
                    stream.write(data)
                _syntax_check_runtime(tmp, asar_path)
                try:
                    os.chmod(str(tmp), target.stat().st_mode)
                except OSError:
                    pass
                os.replace(tmp, target)
            except Exception as error:
                write_error = str(error)
                say("[units] 写入失败（原文件保持不变）：%s" % error)
            finally:
                if fd is not None:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                if tmp is not None and tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
            if write_error is not None:
                for uid in units_report:
                    units_report[uid]["ok"] = False

        # 旧版若留过整文件备份，同步成功后顺手清掉，避免残留或被误当回滚源
        legacy_bak = target.with_name(target.name + BACKUP_SUFFIX)
        if legacy_bak.exists():
            try:
                legacy_bak.unlink()
            except OSError as error:
                say("[units] 清理旧整文件备份失败：%s" % error)

    ok = all(info["ok"] for info in units_report.values()) and write_error is None
    return {"target": str(target), "present": True, "ok": ok, "units": units_report}


def apply_runtime_units(asar_path, log=None, flags=None, runtime_dir=None):
    """按 config 开关同步增强单元到 zcode.cjs（启用应用、禁用精确撤除，幂等）。"""
    return _sync_target(asar_path, log=log, flags=flags, remove_only=False, runtime_dir=runtime_dir)


def restore_runtime_units(asar_path, log=None, flags=None, runtime_dir=None):
    """卸载/修复回滚：从当前字节剥离全部已注册单元，不按开关重应用，不依赖整文件备份。"""
    return _sync_target(asar_path, log=log, flags=flags, remove_only=True, runtime_dir=runtime_dir)


def units_status(asar_path, flags=None, runtime_dir=None):
    """check 用只读状态：逐单元文件三态、开关态、本模块标记在否与 in_sync。"""
    target = runtime_path(asar_path)
    if not target.is_file():
        return {"target": str(target), "present": False, "in_sync": False, "units": {}}
    flags = flags if flags is not None else _read_flags(asar_path, runtime_dir=runtime_dir)
    data = target.read_bytes()
    report = {"target": str(target), "present": True, "in_sync": True, "units": {}}
    for unit in UNIT_REGISTRY:
        enabled = _enabled(unit, flags)
        status = unit["status"](data)
        own = unit["strip"](data) != data
        in_sync = (status in ("applied", "unavailable")) if enabled else not own
        if not in_sync:
            report["in_sync"] = False
        report["units"][unit["id"]] = {"status": status, "enabled": enabled,
                                       "applied_by_us": own, "in_sync": in_sync}
    return report
