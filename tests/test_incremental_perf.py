# -*- coding: utf-8 -*-
"""增量聚合的翻转契约与按项目失效（fork 保留项 + 上游 _IncrState 的翻转契约）。

大库增量维护已采纳上游 _IncrState（fork 的 v305 状态机与 SQL 下推一并退役），fork 只在
_IncrState 的合并探针里并入翻转检测。项目缓存的按项目失效与子代理任务名的增量解析用上游实现
（_project_rev_token / _agent_part_*），这里守住 fork 当初要的行为契约。
正确性契约：
- 上游 _IncrState：请求完成是 UPDATE（running → completed，rowid 不动），翻转后各数据面
  == 全量重建；新行仍走增量不重建；稳态刷新零重建；库变过而行号/行数/锚点未变时的合并探针
  仍是一条（翻转标量并入其中）；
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

    def test_probe_with_flip_scalar_stays_one_statement(self):
        """fork 补丁不得增加往返：翻转探针并入上游那条合并探针。库自上次探针以来变过、但行号 /
        行数 / 锚点都没变（UPDATE 形态）时走的正是这一条——与 tests/test_incremental_agg.py 的上游契约
        同款，从合并语句的第四个标量侧再锁一次。库逐字节未变时上游短路、不发探针，由上游用例守。"""
        self._seed_sessions()
        self.add_row(sid="s1")
        st = zusage._incr_get(self.con)                # 建态
        self.assertIs(zusage._incr_get(self.con), st)  # 首次 sync：完整探针并记下变化戳
        self.con.execute("update model_usage set status='completed' where rowid=1")   # 值不变的 UPDATE：写计数前进、行未变
        self.con.commit()
        stmts = []
        self.con.set_trace_callback(stmts.append)
        try:
            self.assertIs(zusage._incr_get(self.con), st)
        finally:
            self.con.set_trace_callback(None)
        norm = [" ".join(s.split()) for s in stmts]
        probes = [s for s in norm if "max(rowid)" in s and "count(*)" in s]
        self.assertEqual(len(probes), 1, "库变过：合并探针照发，且仍只有一条：%r" % norm)
        self.assertIn("status != 'running'", probes[0], "翻转探针必须在同一条合并语句里")
        self.assertEqual(sum("status != 'running'" in s for s in norm), 1,
                         "翻转计数不得另发一条语句：%r" % norm)

    def test_watermark_advance_adds_no_count_statement(self):
        """水位推进时翻转窗口重定基线，不得另发计数语句：上游按「含 count(*) 的语句条数」写了两条
        契约（tests/test_incremental_agg.py、tests/test_issue816_cache.py），基线必须取自同一条
        回看语句。"""
        self._seed_sessions()
        self.add_row(sid="s1")
        st = zusage._incr_get(self.con)                # 建态
        self.assertIs(zusage._incr_get(self.con), st)  # 首次 sync：完整探针并记下变化戳
        st._ensure_unified(self.con)                   # 数据面已建：增量帧的 covers 走缓存，不发 SQL
        self.add_row(sid="s2")                         # 新行：走增量路径，水位推进
        stmts = []
        self.con.set_trace_callback(stmts.append)
        try:
            self.assertIs(zusage._incr_get(self.con), st)
        finally:
            self.con.set_trace_callback(None)
        norm = [" ".join(s.split()) for s in stmts]
        self.assertEqual(sum("count(*)" in s for s in norm), 1, "只有合并探针一条含 count(*)：%r" % norm)
        lookbacks = [s for s in norm if "order by rowid desc limit 64" in s]
        self.assertEqual(len(lookbacks), 1, "窗口重定只发一条回看语句：%r" % norm)
        self.assertEqual((st.flip_base_rowid, st.flip_done), (2, 0), "新行已完成：窗口为空，基线 0")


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
