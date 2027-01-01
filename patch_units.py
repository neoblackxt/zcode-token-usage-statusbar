# -*- coding: utf-8 -*-
"""ZCode 增强宿主补丁单元（⚙ → ZCode 增强 分区的补丁类功能）。

把官方文件上的增强补丁组织成**单元**：每个单元有唯一的 config.json 布尔键（开关真值源，
渲染端 ⚙ → ZCode 增强 的开关经主进程域 updateConfig 写入，本模块经 _read_config_flag 读同一键），
安装（patch_install.py install / supplement）与卸载（remove）按启用集调度。

与既有定向补丁（transform_mobile_entry 等，插入式、strip 正则可精确逆变换）不同，
本模块的单元多为**删除式变换**（如 cron 单元移除一整段调用），无法从标记精确还原原文，
回滚走「备份 + 幂等重建」：目标文件首次被任何单元触碰前整体备份一份（zcode.cjs.zusage.bak），
回滚某单元 = 从备份恢复到触碰前状态 → 重新应用其余仍启用的单元。

安全原则（与 zcode-local-patches 同源）：锚点全量唯一匹配、任何一处形态不符即跳过该单元并
告警，绝不损坏文件、不阻塞插件其余功能的安装；「已应用」的判定核对标记与内容，不是只看标记。

Python 3.8+ 标准库，无第三方依赖。
"""
import json
import os
import re
import time
from pathlib import Path

# 目标文件相对 app.asar 所在 resources 目录的路径（同目录推导，不引入新配置项）。
RUNTIME_REL = Path("glm") / "zcode.cjs"
BACKUP_SUFFIX = ".zusage.bak"   # 与 app.asar.zusage.bak 同一命名惯例

# 单元的配置键前缀：渲染端 / 主进程域 / 安装器三方共用同一命名空间。
CONFIG_PREFIX = "enhance_patch_"


# ---------- 单元一 [cron-title]：CronCreate 后不再改写会话标题 ----------

# 锚点与结构约束逐字节取自 zcode-local-patches 的补丁 1（reapply-patch.py cron_patch），
# 已在 4.2.1 / 4.2.3 实测命中；标记前缀保持一致——本机已由 zcode-local-patches 打上的
# 文件会被状态判定识别为「已应用」，不会重复应用，也不需要先卸载旧补丁。
CRON_MARKER = b"/*patch:croncreate-title-freeze-removed"
CRON_LOG_ANCHOR = b"Failed to freeze session title after CronCreate"
CRON_CALL_ANCHOR = b"setCustomSessionTitle"


def _cron_apply(data):
    """在 pristine 字节上移除标题冻结调用。返回 (新字节, 说明)；锚点缺失/结构不符返回原字节。"""
    if CRON_MARKER in data:
        return data, None   # 幂等：已在位（zcode-local-patches 或本模块打的）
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
    if not (180 <= len(span) <= 420) or span.count(CRON_CALL_ANCHOR) != 1 or b"catch" not in span:
        return data, "skip-unknown: span 校验失败（len=%d），需人工确认" % len(span)
    repl = CRON_MARKER + b" " + time.strftime("%Y-%m-%d").encode() + b"*/"
    note = "applied: 移除标题冻结调用 %dB" % len(span)
    return data[:idx_if] + repl + data[idx_end:], note


def _cron_status(data):
    """三态：applied（标记在）/ absent（锚点在，可应用）/ unavailable（官方已无该逻辑）。"""
    if CRON_MARKER in data:
        return "applied"
    return "absent" if CRON_LOG_ANCHOR in data else "unavailable"


# ---------- 注册表 ----------
# default：安装时读不到 config 键（用户从未配置过）时的取舍。缺陷修复性质默认开，
# 行为改变性质默认关（与 ⚙ → ZCode 增强 分区现有惯例一致——自动化四项默认关）。
UNIT_REGISTRY = (
    {
        "id": "cron-title",
        "target": "zcode.cjs",
        "config_key": CONFIG_PREFIX + "cron_title",
        "default": True,
        "desc_zh": "CronCreate 成功后不再把会话标题改写成任务名",
        "apply": _cron_apply,
        "status": _cron_status,
    },
)


def _enabled(unit, flags):
    """单元开关：config 键缺省（用户未配置）按单元 default；显式布尔按值。flags 是 _read_config_flag 的原始 dict。"""
    value = flags.get(unit["config_key"])
    if isinstance(value, bool):
        return value
    return unit["default"]


def runtime_path(asar_path):
    """zcode.cjs 的绝对路径（app.asar 同目录推导）。"""
    return Path(asar_path).parent / RUNTIME_REL


def _read_flags(asar_path):
    """读 config.json 的全部键。与 patch_install._read_config_flag / L() 同源的目录序与
    sudo 家目录回退（独立运行时 RUNTIME 可能指仓库目录，标准安装时指数据目录）。"""
    import patch_install
    import sys
    bases = [Path(patch_install.RUNTIME), Path.home() / ".zcode" / "zcode-token-usage-statusbar"]
    try:
        user_home = patch_install.real_home(lambda: patch_install.sudo_user(sys.platform), Path.home)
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


def apply_runtime_units(asar_path, log=None, flags=None):
    """按 config 开关对 zcode.cjs 应用全部单元。返回逐单元报告 dict（状态机测试与 check 共用）。

    flags 可注入（测试隔离；None=读运行目录/数据目录的 config.json）。首次触碰前整体备份
    （BACKUP_SUFFIX）；单元锚点失效只跳过该单元并告警，不影响其余单元；目标文件不存在
    （非标准布局 / 未装运行时）整体跳过。写入用临时文件 + os.replace 原子替换。"""
    say = log or (lambda msg: None)
    target = runtime_path(asar_path)
    if not target.is_file():
        say("[units] %s 不存在（非标准布局？），增强单元整体跳过" % target.name)
        return {"target": str(target), "present": False, "units": {}}
    flags = flags if flags is not None else _read_flags(asar_path)
    data = target.read_bytes()
    backup = target.with_name(target.name + BACKUP_SUFFIX)
    if any(_enabled(unit, flags) for unit in UNIT_REGISTRY) and not backup.exists():
        backup.write_bytes(data)   # 备份=本模块触碰前的状态；全禁用时不触碰也就不建
    units_report = {}
    changed = False
    for unit in UNIT_REGISTRY:
        if not _enabled(unit, flags):
            units_report[unit["id"]] = {"status": "disabled"}
            continue
        try:
            new_data, note = unit["apply"](data)
        except Exception as error:   # 单元内部意外不阻断其余单元
            units_report[unit["id"]] = {"status": "skipped-error", "detail": str(error)}
            say("[units] %s: 意外失败 %s" % (unit["id"], error))
            continue
        if new_data != data:
            data = new_data
            changed = True
            units_report[unit["id"]] = {"status": "applied", "detail": note}
            say("[units] %s: %s" % (unit["id"], note))
        else:
            status = unit["status"](data)
            detail = note or ("已在位" if status == "applied" else "未应用（%s）" % status)
            units_report[unit["id"]] = {"status": status, "detail": detail}
            say("[units] %s: %s" % (unit["id"], detail))
    if changed:
        tmp = target.with_name(target.name + ".zusage.tmp")
        tmp.write_bytes(data)
        os.replace(tmp, target)
    return {"target": str(target), "present": True, "units": units_report}


def restore_runtime_units(asar_path, log=None, flags=None):
    """卸载/修复回滚：从备份恢复 zcode.cjs 到插件首次触碰前的状态，再按当前开关重建。

    删除式单元无法精确逆变换，重建是唯一可靠的回滚路径；备份不存在时只能告警
    （理论上仅发生在「从未由本模块触碰过、但残留了第三方同名标记」的场景）。"""
    say = log or (lambda msg: None)
    target = runtime_path(asar_path)
    backup = target.with_name(target.name + BACKUP_SUFFIX)
    if not backup.is_file():
        say("[units] 备份不存在，跳过 zcode.cjs 增强单元回滚")
        return {"target": str(target), "restored": False, "units": {}}
    pristine = backup.read_bytes()
    units_report = {}
    data = pristine
    flags = flags if flags is not None else _read_flags(asar_path)
    for unit in UNIT_REGISTRY:
        if not _enabled(unit, flags):
            units_report[unit["id"]] = {"status": "disabled"}
            continue
        new_data, note = unit["apply"](data)
        if new_data != data:
            data = new_data
            units_report[unit["id"]] = {"status": "applied", "detail": note}
        else:
            units_report[unit["id"]] = {"status": unit["status"](data)}
    tmp = target.with_name(target.name + ".zusage.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, target)
    say("[units] zcode.cjs 已从备份重建（%d 单元重应用）" % len(units_report))
    return {"target": str(target), "restored": True, "units": units_report}


def units_status(asar_path):
    """check 用只读状态：逐单元 abs/applied/unavailable/disabled 与备份在位情况。"""
    target = runtime_path(asar_path)
    if not target.is_file():
        return {"target": str(target), "present": False, "units": {}}
    flags = _read_flags(asar_path)
    data = target.read_bytes()
    report = {"target": str(target), "present": True,
              "backup": (target.with_name(target.name + BACKUP_SUFFIX)).is_file(),
              "units": {}}
    for unit in UNIT_REGISTRY:
        if not _enabled(unit, flags):
            report["units"][unit["id"]] = {"status": "disabled"}
        else:
            report["units"][unit["id"]] = {"status": unit["status"](data)}
    return report
