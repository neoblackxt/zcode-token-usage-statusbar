# -*- coding: utf-8 -*-
"""增量聚合的按项目失效与子代理任务回执（fork 保留项，上游 _IncrState 实现）。

大库增量维护已采纳上游 _IncrState（fork 的 v305 状态机与 SQL 下推一并退役；fork 曾在
合并探针里并入的翻转检测也已退役——宿主引擎对 model_usage 只做完成时一次性写入，不产生
running → completed 的 UPDATE 形态，见 wikis/宿主model_usage写入行为与PR1131调查.md）。
项目缓存的按项目失效与子代理任务名的增量解析用上游实现
（_project_rev_token / _agent_part_*），这里守住 fork 当初要的行为契约。
正确性契约：
- _sub_agent_tasks：回执晚写进旧 part 行（原地 UPDATE）立刻可见，与全量扫描一致；
- 项目缓存：他项目新行续用缓存、本项目新行触发重算、超龄重算。
"""
import importlib.util
import json
import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("zusage_inc", ROOT / "zusage.py")
zusage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(zusage)

SCHEMA = """
create table session (id text primary key, title text, parent_id text, project_id text,
  directory text, time_created integer, summary_additions integer, summary_deletions integer,
  summary_files integer);
create table model_usage (id text primary key, session_id text, turn_id text, query_source text,
  agent text, provider_id text, model_id text, status text, started_at integer, first_token_at integer,
  completed_at integer, duration_ms integer, time_to_first_token_ms integer, input_tokens integer,
  output_tokens integer, reasoning_tokens integer, cache_read_input_tokens integer,
  cache_creation_input_tokens integer, computed_total_tokens integer, tool_call_count integer,
  retry_count integer, context_exceeded integer);
create table turn_usage (session_id text, turn_id text, status text, model_request_count integer,
  model_retry_count integer, tool_call_count integer, tool_error_count integer, input_tokens integer,
  output_tokens integer, reasoning_tokens integer, cache_creation_input_tokens integer,
  computed_total_tokens integer, duration_ms integer, time_to_first_token_ms integer);
create table tool_usage (session_id text, tool_name text, status text, duration_ms integer);
create table part (id text primary key, session_id text, data text, time_created integer,
  time_updated integer);
"""

_ALL_INCREMENTAL_STORES = (
    "_AGG_CACHE", "_AGG_WM", "_PROJ_CACHE", "_PROJ_WM", "_PROJ_REV",
    "_TASK_CACHE", "_TASK_AT", "_AGENT_PARTS",
    "_SPEED_CACHE", "_SPEED_WM", "_SPEED_META", "_DAYS_CACHE", "_DAYS_WM",
    "_SESS_CACHE", "_SESS_WM", "_INCR_STATES",
)


def _clear_all():
    for name in _ALL_INCREMENTAL_STORES:
        getattr(zusage, name).clear()
    zusage._COVERS_CACHE.update(ts=0.0, set=frozenset())


def _compact(obj):
    """宿主落盘的 part.data 形态：紧凑 JSON（键冒号后无空格）。行索引按这个形态做 LIKE 匹配。"""
    return json.dumps(obj, separators=(",", ":"))


class _IncBase(unittest.TestCase):
    def setUp(self):
        _clear_all()
        self.addCleanup(_clear_all)
        self.td = tempfile.TemporaryDirectory()
        self.addCleanup(self.td.cleanup)
        env = {k: v for k, v in os.environ.items() if not k.startswith("ZCODE_")}
        env.update(HOME=self.td.name, USERPROFILE=self.td.name)
        patcher = mock.patch.dict(os.environ, env, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.db = Path(self.td.name) / "db.sqlite"
        self.con = sqlite3.connect(str(self.db))
        self.addCleanup(self.con.close)
        self.con.row_factory = sqlite3.Row
        self.con.executescript(SCHEMA)
        self.n = 0

    def add_row(self, sid="s1", turn=None, source="main_turn", completed=True,
                output=30, reasoning=0, model="GLM-5.3", provider="account:test",
                ft=1500, ct=3500, st=1000):
        """插入一条 model_usage 行；completed=False 时 status='running' 且无完成时间。"""
        self.n += 1
        self.con.execute(
            "insert into model_usage (id, session_id, turn_id, query_source, provider_id,"
            " model_id, status, started_at, first_token_at, completed_at, input_tokens,"
            " output_tokens, reasoning_tokens, cache_read_input_tokens,"
            " cache_creation_input_tokens, computed_total_tokens, tool_call_count, retry_count)"
            " values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            ("r%d" % self.n, sid, turn or "t%d" % self.n, source, provider, model,
             "completed" if completed else "running", st, ft, ct if completed else None,
             60, output, reasoning, 40, 2, 100, 1, 0))
        self.con.commit()
        return "r%d" % self.n

    def complete_row(self, rid, ct=9999):
        """宿主形态：先插 running 行，完成时 UPDATE 状态（rowid 不动）。
        首字时间缺省补齐（运行行插时无首字），保证完成后速度窗口有效。"""
        self.con.execute(
            "update model_usage set status='completed', completed_at=?, duration_ms=2000,"
            " time_to_first_token_ms=500,"
            " first_token_at=coalesce(first_token_at, started_at + 500) where id=?", (ct, rid))
        self.con.commit()

    def expire_ttl_caches(self, beyond_wm=False):
        """把带时间戳的缓存条目推过 TTL；beyond_wm=True 再推过 _WM_MAX_AGE_MS——
        翻转（rowid 不动）对 max(rowid) 水位不可见，帧可见性按既有契约以
        _WM_MAX_AGE_MS 为上界，测试用超龄模拟时间流逝。"""
        extra = zusage._WM_MAX_AGE_MS + 1 if beyond_wm else 0
        for name, ttl in (("_AGG_CACHE", zusage._AGG_TTL_MS + 1 + extra),
                          ("_SPEED_CACHE", zusage._SPEED_HISTORY_TTL_MS + 1 + extra)):
            cache = getattr(zusage, name)
            for k in list(cache):
                ts, val = cache[k]
                cache[k] = (ts - ttl, val)


class SubAgentTaskReceiptTests(_IncBase):
    """子代理任务名解析走上游的 Agent part 行增量索引（_agent_part_*）：已知命中行每次按 rowid
    重取当前内容，回执晚写进旧 part 行（原地 UPDATE，行号不变）必须立刻可见，且与清掉缓存与
    索引后的全量扫描一致。"""

    def _session(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','p',null,'proj','/w',1)")
        self.con.commit()

    def _agent_part(self, pid, sid, desc, prompt, output, t):
        data = _compact({"type": "tool", "tool": "Agent",
                         "state": {"input": {"description": desc, "prompt": prompt},
                                   "output": output}})
        self.con.execute(
            "insert into part (id, session_id, data, time_created, time_updated)"
            " values (?,?,?,?,?)", (pid, sid, data, t, t))
        self.con.commit()

    def test_incremental_matches_full_and_receipt_update(self):
        self._session()
        self._agent_part("p1", "s1", "调研", "去调研X" + "长" * 20, "", 100)
        tasks1 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks1, {})   # 无回执、无子会话：兜底也不绑定
        # 追加第二个 part（回执带 agentId）
        self._agent_part("p2", "s1", "调研", "去调研X" + "长" * 20,
                         "done\nagentId: agent_abc", 200)
        tasks2 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks2, {"sess_subagent_agent_abc": "调研"})
        # 回执落盘 = 原地 UPDATE 同一个 part（行号不变，time_updated 推进）
        data = _compact({"type": "tool", "tool": "Agent",
                         "state": {"input": {"description": "重跑", "prompt": "再跑一遍" + "长" * 20},
                                   "output": "done\nagentId: agent_def"}})
        self.con.execute("update part set data=?, time_updated=300 where id='p1'", (data,))
        self.con.commit()
        tasks3 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks3, {"sess_subagent_agent_abc": "调研",
                                  "sess_subagent_agent_def": "重跑"})
        # 全量对照：清掉任务缓存与行索引后重扫，必须一致
        zusage._TASK_CACHE.clear()
        zusage._AGENT_PARTS.clear()
        self.assertEqual(zusage._sub_agent_tasks(self.con, "s1"), tasks3)

    def test_non_agent_parts_and_bad_json_skipped(self):
        self._session()
        self.con.executemany(
            "insert into part (id, session_id, data, time_created, time_updated) values (?,?,?,?,?)",
            [("p1", "s1", "{bad json", 10, 10),
             ("p2", "s1", _compact({"type": "tool", "tool": "Bash", "state": {}}), 20, 20),
             ("p3", "s1", _compact({"type": "text", "tool": "Agent", "state": {}}), 30, 30)])
        self.con.commit()
        self.assertEqual(zusage._sub_agent_tasks(self.con, "s1"), {})


class ProjectScopeInvalidationTests(_IncBase):
    """项目缓存的按项目失效：全局水位一变就整批重算是过度失效（一处活跃击穿全部项目键）。
    上游的按项目修订号（_project_rev_token）已覆盖，这里守行为：他项目新行续用缓存、
    本项目新行触发重算、超龄必须重算（既有陈旧契约不放宽）。"""

    def _seed(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','一',null,'pa','/w/pa',1), ('s2','二',null,'pb','/w/pb',1)")
        self.con.commit()
        self.add_row(sid="s1", ct=1000)

    @staticmethod
    def _proj_key():
        return next(k for k in zusage._PROJ_CACHE if k[1][0] == "pa")

    def _aged(self, ms):
        """把项目 pa 的缓存条目推过指定时长，返回缓存对象。"""
        full = self._proj_key()
        ts, val = zusage._PROJ_CACHE[full]
        zusage._PROJ_CACHE[full] = (ts - ms, val)
        return val

    def test_other_project_new_row_reuses_cache(self):
        self._seed()
        p1 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p1["requests"], 1)
        cached = self._aged(zusage._AGG_TTL_MS + 1)   # TTL 过期
        self.add_row(sid="s2", ct=2000)   # 他项目新行：全局水位已变
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p1, p2, "结果不变")
        # 轻量行是缓存对象的派生副本（出口剥 models），不与详细行同一；
        # 「没重算」以缓存对象未被替换为准。
        self.assertIs(zusage._PROJ_CACHE[self._proj_key()][1], cached, "本项目无新行：续用缓存对象")

    def test_own_project_new_row_recomputes(self):
        self._seed()
        p1 = zusage._project_usage(self.con, "s1")
        self._aged(zusage._AGG_TTL_MS + 1)
        self.add_row(sid="s1", ct=2000)
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p2["requests"], 2)
        self.assertIsNot(p1, p2)

    def test_never_returns_stale_beyond_max_age(self):
        """续用只在 _WM_MAX_AGE_MS 内有效：超龄必须重算（既有陈旧契约不放宽）。"""
        self._seed()
        zusage._project_usage(self.con, "s1")
        self._aged(zusage._WM_MAX_AGE_MS + 1)
        self.add_row(sid="s2", ct=2000)
        zusage._PROJ_WM.clear()   # 超龄场景水位延长本就失效
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p2["requests"], 1)
        self.assertIsNotNone(p2)



if __name__ == "__main__":
    unittest.main()
