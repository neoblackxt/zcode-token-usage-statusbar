# -*- coding: utf-8 -*-
"""增量聚合与 SQL 下推的等价性（fork 保留项 + 上游 _IncrState 的翻转契约）。

大库增量维护已采纳上游 _IncrState（fork 的 v305 状态机与 SQL 下推一并退役）；fork 在其合并探针里
并入翻转检测。
正确性契约：
- 上游 _IncrState：请求完成是 UPDATE（running → completed，rowid 不动），翻转后各数据面
  == 全量重建；新行仍走增量不重建；稳态刷新零重建；未变化 sync 不增加往返；
- _sub_agent_tasks：part 增量扫描（含回执 UPDATE）与全量扫描任务映射一致，
  旧库无 time_updated 列时退回全量路径；
- _proj_untouched：他项目新行续用缓存、本项目新行触发重算。
"""
import importlib.util
import json
import os
import sqlite3
import tempfile
import time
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
    "_AGG_CACHE", "_AGG_WM", "_PROJ_CACHE", "_PROJ_WM", "_PROJ_PWD", "_TASK_CACHE",
    "_SPEED_CACHE", "_SPEED_WM", "_SESS_CACHE", "_SESS_WM", "_INCR_STATES",
)


def _clear_all():
    for name in _ALL_INCREMENTAL_STORES:
        getattr(zusage, name).clear()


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


class UpstreamIncrementalFlipTests(_IncBase):
    """上游 _IncrState + fork 翻转检测：请求完成是 UPDATE（running → completed，rowid 不动），
    上游 sync 的水位判定看不见它。fork 在合并探针里并入第四个标量（翻转窗口内已终态行数），
    变化即判定失效走全量重建。契约：翻转后各数据面 == 全量重建；新行（含直接 completed 的
    短请求）仍走增量不重建；稳态刷新零重建。"""

    def _seed_sessions(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','会话一',null,'proj-a','/w/pa',100),"
            " ('s2','会话二',null,'proj-b','/w/pb',100)")
        self.con.commit()

    def _speed_frame(self):
        return zusage._speed_history_safe(self.con, "s1")

    def _start_long_request(self):
        """请求开始：running 行入库；状态条在生成期间至少刷新一次（真实请求 100% >1.5s）。"""
        rid = self.add_row(sid="s1", completed=False, ft=None, ct=None)
        self.expire_ttl_caches(beyond_wm=True)
        return rid, self._speed_frame()

    def _finish(self, rid):
        self.complete_row(rid)
        self.expire_ttl_caches(beyond_wm=True)
        return self._speed_frame()

    def _views(self):
        """当前库的全部增量数据面（经 _incr_get，走真实 sync 路径）。"""
        st = zusage._incr_get(self.con)
        self.assertIsNotNone(st, "文件库上上游增量引擎应启用")
        return {name: repr(getattr(st, name)(self.con))
                for name in ("get_scan", "get_today_usage", "get_all_projects",
                             "get_speed_history", "get_provfbk")}

    def test_running_row_then_flip_is_picked_up_without_rebuild_in_between(self):
        self._seed_sessions()
        for i in range(3):
            self.add_row(sid="s1" if i % 2 == 0 else "s2")
        base = len(f1 := self._speed_frame()["turns"])
        self.assertEqual(base, 3)
        rid, f2 = self._start_long_request()
        self.assertEqual(len(f2["turns"]), 3, "running 行不进轮表")
        f3 = self._finish(rid)
        self.assertEqual(len(f3["turns"]), 4, "翻转后该轮必须进入轮表（不等重建周期）")

    def test_flip_result_equals_full_rebuild_on_every_view(self):
        self._seed_sessions()
        for i in range(2):
            self.add_row(sid="s1")
        rid, _ = self._start_long_request()
        self._finish(rid)
        incremental = self._views()
        zusage._INCR_STATES.clear()
        full = self._views()
        self.assertEqual(incremental, full)

    def test_new_completed_row_does_not_count_as_flip(self):
        """短请求直接 completed：经 delta 路径计入，不得被误判成翻转而重建。"""
        self._seed_sessions()
        self.add_row(sid="s1")
        self._speed_frame()
        rebuilds = []
        real = zusage._IncrState.__init__

        def counting(state, *a, **k):
            rebuilds.append(1)
            real(state, *a, **k)

        with mock.patch.object(zusage._IncrState, "__init__", counting):
            self.add_row(sid="s2")                      # 直接 completed
            self.expire_ttl_caches()
            f = self._speed_frame()
        self.assertEqual(len(f["turns"]), 2)
        self.assertEqual(rebuilds, [], "新增一条已完成行不是翻转")

    def test_flip_rebuilds_exactly_once_then_settles(self):
        self._seed_sessions()
        self.add_row(sid="s1")
        self._speed_frame()
        rebuilds = []
        real = zusage._IncrState.__init__

        def counting(state, *a, **k):
            rebuilds.append(1)
            real(state, *a, **k)

        with mock.patch.object(zusage._IncrState, "__init__", counting):
            rid, _ = self._start_long_request()
            self.assertEqual(rebuilds, [], "生成期间的刷新不重建")
            f = self._finish(rid)
            self.assertEqual(len(f["turns"]), 2)
            self.assertEqual(len(rebuilds), 1, "翻转恰好触发一次全量重建")
            for _ in range(5):                         # 稳态：之后每次刷新都走增量
                self.expire_ttl_caches(beyond_wm=True)
                self._speed_frame()
            self.assertEqual(len(rebuilds), 1, "稳态刷新零重建")

    def test_running_to_cancelled_also_rebuilds(self):
        self._seed_sessions()
        self.add_row(sid="s1")
        self._speed_frame()
        rid, _ = self._start_long_request()
        self.con.execute("update model_usage set status='cancelled' where id=?", (rid,))
        self.con.commit()
        rebuilds = []
        real = zusage._IncrState.__init__

        def counting(state, *a, **k):
            rebuilds.append(1)
            real(state, *a, **k)

        with mock.patch.object(zusage._IncrState, "__init__", counting):
            self.expire_ttl_caches(beyond_wm=True)
            self._speed_frame()
        self.assertEqual(len(rebuilds), 1)

    def test_unchanged_sync_stays_a_single_probe_statement(self):
        """fork 补丁不得增加未变化 sync 的往返：翻转探针并入上游那条合并探针
        （与 tests/test_incremental_agg.py 的上游契约同款，从合并语句的第四个标量侧再锁一次）。"""
        self._seed_sessions()
        self.add_row(sid="s1")
        zusage._incr_get(self.con)                       # 建态
        stmts = []
        self.con.set_trace_callback(stmts.append)
        try:
            self.assertIsNotNone(zusage._incr_get(self.con))
        finally:
            self.con.set_trace_callback(None)
        norm = [" ".join(s.split()) for s in stmts]
        self.assertLessEqual(len(norm), 2, "未变化 sync = pragma + 合并探针：%r" % norm)
        probe = [s for s in norm if "max(rowid)" in s and "count(*)" in s]
        self.assertEqual(len(probe), 1, probe)
        self.assertIn("status != 'running'", probe[0], "翻转探针必须在同一条合并语句里")


class SubAgentTaskIncrementalTests(_IncBase):
    def _agent_part(self, pid, sid, desc, prompt, output, t):
        data = json.dumps({"type": "tool", "tool": "Agent",
                           "state": {"input": {"description": desc, "prompt": prompt},
                                     "output": output}})
        self.con.execute(
            "insert into part (id, session_id, data, time_created, time_updated)"
            " values (?,?,?,?,?)", (pid, sid, data, t, t))
        self.con.commit()

    def test_incremental_matches_full_and_receipt_update(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','p',null,'proj','/w',1)")
        self.con.commit()
        self._agent_part("p1", "s1", "调研", "去调研X" + "长" * 20, "", 100)
        tasks1 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks1, {})   # 无回执、无子会话：兜底也不绑定
        # 追加第二个 part（回执带 agentId）
        self._agent_part("p2", "s1", "调研", "去调研X" + "长" * 20,
                         "done\nagentId: agent_abc", 200)
        tasks2 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks2, {"sess_subagent_agent_abc": "调研"})
        # 回执落盘 = UPDATE 同一 part（time_updated 推进）
        data = json.dumps({"type": "tool", "tool": "Agent",
                           "state": {"input": {"description": "重跑", "prompt": "再跑一遍" + "长" * 20},
                                     "output": "done\nagentId: agent_def"}})
        self.con.execute("update part set data=?, time_updated=300 where id='p1'", (data,))
        self.con.commit()
        tasks3 = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks3, {"sess_subagent_agent_abc": "调研",
                                  "sess_subagent_agent_def": "重跑"})
        # 全量对照：清缓存重扫必须一致
        zusage._TASK_CACHE.clear()
        self.assertEqual(zusage._sub_agent_tasks(self.con, "s1"), tasks3)

    def test_legacy_schema_without_time_updated_falls_back_to_full_scan(self):
        self.con.execute("drop table part")
        self.con.execute(
            "create table part (id text primary key, session_id text, data text, time_created integer)")
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','p',null,'proj','/w',1)")
        self.con.commit()
        data = json.dumps({"type": "tool", "tool": "Agent",
                           "state": {"input": {"description": "旧库任务", "prompt": "x" * 30},
                                     "output": "ok\nagentId: agent_old"}},
                          separators=(",", ":"))   # 宿主落盘为紧凑 JSON（LIKE 模式无空格）
        self.con.execute(
            "insert into part (id, session_id, data, time_created) values ('p1','s1',?,50)", (data,))
        self.con.commit()
        tasks = zusage._sub_agent_tasks(self.con, "s1")
        self.assertEqual(tasks, {"sess_subagent_agent_old": "旧库任务"})

    def test_non_agent_parts_and_bad_json_skipped(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','p',null,'proj','/w',1)")
        self.con.commit()
        self.con.executemany(
            "insert into part (id, session_id, data, time_created, time_updated) values (?,?,?,?,?)",
            [("p1", "s1", "{bad json", 10, 10),
             ("p2", "s1", json.dumps({"type": "tool", "tool": "Bash", "state": {}}), 20, 20),
             ("p3", "s1", json.dumps({"type": "text", "tool": "Agent", "state": {}}), 30, 30)])
        self.con.commit()
        self.assertEqual(zusage._sub_agent_tasks(self.con, "s1"), {})


class ProjectScopeProbeTests(_IncBase):
    def _seed(self):
        self.con.execute(
            "insert into session (id, title, parent_id, project_id, directory, time_created)"
            " values ('s1','一',null,'pa','/w/pa',1), ('s2','二',null,'pb','/w/pb',1)")
        self.con.commit()
        self.add_row(sid="s1", ct=1000)

    def test_other_project_new_row_reuses_cache(self):
        self._seed()
        p1 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p1["requests"], 1)
        full = next(k for k in zusage._PROJ_CACHE if k[1][0] == "pa")
        zusage._PROJ_CACHE[full] = (zusage._PROJ_CACHE[full][0] - zusage._AGG_TTL_MS - 1,
                                    zusage._PROJ_CACHE[full][1])   # TTL 过期
        self.add_row(sid="s2", ct=2000)   # 他项目新行：全局水位已变
        cached = zusage._PROJ_CACHE[full][1]
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p1, p2, "结果不变")
        # 上游 v502 起轻量行是缓存对象的派生副本（出口剥 models），不再与详细行同一；
        # 「没重算」以缓存对象未被替换为准。
        self.assertIs(zusage._PROJ_CACHE[full][1], cached, "探测放行：本项目无新行，续用缓存对象")

    def test_own_project_new_row_recomputes(self):
        self._seed()
        p1 = zusage._project_usage(self.con, "s1")
        full = next(k for k in zusage._PROJ_CACHE if k[1][0] == "pa")
        zusage._PROJ_CACHE[full] = (zusage._PROJ_CACHE[full][0] - zusage._AGG_TTL_MS - 1,
                                    zusage._PROJ_CACHE[full][1])
        self.add_row(sid="s1", ct=2000)
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p2["requests"], 2)
        self.assertIsNot(p1, p2)

    def test_probe_never_returns_stale_within_max_age_only(self):
        """探测只在 _WM_MAX_AGE_MS 内有效：超龄必须重算（既有陈旧契约不放宽）。"""
        self._seed()
        zusage._project_usage(self.con, "s1")
        full = next(k for k in zusage._PROJ_CACHE if k[1][0] == "pa")
        zusage._PROJ_CACHE[full] = (zusage._PROJ_CACHE[full][0] - zusage._WM_MAX_AGE_MS - 1,
                                    zusage._PROJ_CACHE[full][1])
        self.add_row(sid="s2", ct=2000)
        zusage._PROJ_WM.clear()   # 超龄场景水位延长本就失效
        p2 = zusage._project_usage(self.con, "s1")
        self.assertEqual(p2["requests"], 1)
        self.assertIsNotNone(p2)



if __name__ == "__main__":
    unittest.main()
