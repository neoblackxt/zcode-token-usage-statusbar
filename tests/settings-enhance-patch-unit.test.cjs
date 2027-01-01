"use strict";
/* ⚙ → ZCode 增强 宿主补丁单元开关的主进程域与内核接线测试。
 * 1) 经真实监督核（main-supervisor.cjs）按 inject-main.cjs MAIN_DOMAINS 里 settings 组的
 *    真实 services/deps 白名单装配 domain-settings.cjs——services 漏登记 path/execFile 时直接红；
 * 2) 在受控 execFile 下核对 setEnhancePatchUnit：成功落 config 并回 ok、子进程失败回滚 config
 *    并回 ok:false、原型键/未知键/非布尔拒绝且不碰配置；
 * 3) 经内核整源 harness（kernel-fixture）验证 host-patch-toggle 路由与 enhancePatchUnits 状态帧。 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const ROOT = path.join(__dirname, "..");
const DS_SRC = fs.readFileSync(path.join(ROOT, "domain-settings.cjs"), "utf8");
const INJ_SRC = fs.readFileSync(path.join(ROOT, "inject-main.cjs"), "utf8");

function extractSettingsGroup() {
  const m = /\{ id: "settings", files: \["domain-settings\.cjs"\][\s\S]*?\n(?=  \{ id: "supporters")/.exec(INJ_SRC);
  assert.ok(m, "MAIN_DOMAINS settings 组字面量锚点");
  // 只取 services 数组与 drain 字段（deps 用替身函数给全）
  const sm = /services:\s*(\[[^\]]+\])/.exec(m[0]);
  assert.ok(sm, "settings services 数组");
  return { services: JSON.parse(sm[1]), drainMs: 3000, drainTimeout: "defer" };
}

function makeDomainHarness(opts = {}) {
  const calls = { updateConfig: [], execFile: [], deliver: [], broadcasts: 0, logs: [] };
  let config = JSON.parse(JSON.stringify(opts.initialConfig || {}));
  const cfgRef = () => config;
  const execFileImpl = opts.execFile || ((exe, args, o, cb) => {
    calls.execFile.push({ exe, args, opts: o });
    setImmediate(() => cb(null, "", ""));
    return { on() {}, kill() {} };
  });
  const scope = {
    tracked: [], children: [],
    track(p) { this.tracked.push(Promise.resolve(p)); return p; },
    trackChild(c) { if (c && typeof c.on === "function") this.children.push(c); return c; },
    idle() { return Promise.allSettled(this.tracked); },
  };
  const context = {
    LOG: (...a) => calls.logs.push(a.join(" ")),
    scope, path, execFile: execFileImpl,
    deps: {
      HERE: path.join(ROOT, "runtime-here"),
      readCfgCached: cfgRef,
      pythonArgv: () => ({ exe: "py-exe", pre: ["-3"] }),
      broadcastPluginState: () => { calls.broadcasts++; },
      deliverPluginRequest: (wc, requestId, payload) => calls.deliver.push({ requestId, payload }),
      quotaClientNow: () => null,
      pluginUpdaterModule: () => ({
        updateConfig: async (here, patch) => {
          calls.updateConfig.push(patch);
          config = Object.assign({}, config, patch);
        },
      }),
      invalidateCfgCache: () => {},
    },
  };
  const mod = { exports: {} };
  const fn = new Function("module", "exports", "__zusageBind", DS_SRC);
  fn(mod, mod.exports, () => context);
  const inst = mod.exports.create();
  inst.activate(scope);
  return { inst, scope, calls, getConfig: cfgRef };
}

test("settings domain passes staticGuard and assembles through createMainRuntime with declared services", (t) => {
  const os = require("node:os");
  const supervisor = require("../main-supervisor.cjs");
  assert.equal(supervisor.staticGuard({ name: "domain-settings.cjs", text: DS_SRC }), null, "域文件过静态守卫（execFile 已绑定）");
  const group = extractSettingsGroup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zu-settings-dom-"));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { } });
  fs.writeFileSync(path.join(dir, "domain-settings.cjs"), DS_SRC);
  const deps = {
    HERE: dir, readCfgCached: () => ({}), pythonArgv: () => ({ exe: "python", pre: [] }),
    broadcastPluginState() {}, deliverPluginRequest() {}, quotaClientNow: () => null,
    pluginUpdaterModule: () => ({ updateConfig: async () => {} }), invalidateCfgCache: () => {},
  };
  const rt = supervisor.createMainRuntime({
    here: dir, fs,
    compile: (text) => new Function("module", "exports", "__dirname", "__filename", "require", "__zusageBind", text),
    services: { LOG() {}, path, execFile() { throw new Error("should not spawn at boot"); } },
    groups: [{ id: "settings", files: ["domain-settings.cjs"], services: group.services, deps, drainMs: group.drainMs, drainTimeout: group.drainTimeout }],
  });
  t.after(() => { try { rt.shutdown(); } catch (e) { } });
  const ev = rt.boot();
  assert.equal(ev.groups.settings.state, "ACTIVE", "settings 域经真实监督核启动即 ACTIVE: " + JSON.stringify(ev.groups.settings));
});

test("setEnhancePatchUnit applies on success and delivers ok once with broadcast", async () => {
  const h = makeDomainHarness({ initialConfig: {} });
  await h.inst.api.setEnhancePatchUnit("cron-title", true, {}, "r-on");
  assert.deepEqual(h.calls.deliver, [{ requestId: "r-on", payload: { ok: true } }]);
  assert.equal(h.getConfig().enhance_patch_cron_title, true);
  assert.equal(h.calls.execFile.length, 1);
  const call = h.calls.execFile[0];
  assert.equal(call.exe, "py-exe");
  assert.deepEqual(call.args.slice(0, 1), ["-3"]);
  assert.ok(call.args.includes("enhance-apply") && call.args.includes("--asar") && call.args.includes("--runtime"));
  assert.equal(h.calls.broadcasts, 1);
  await h.scope.idle();
});

test("setEnhancePatchUnit rolls back config to previous boolean when enhance-apply exits non-zero", async () => {
  // 前态缺省（关）→ 开失败 → 回滚为 false
  const h1 = makeDomainHarness({
    initialConfig: {},
    execFile: (exe, args, o, cb) => {
      setImmediate(() => cb(new Error("exit 1"), "", "skip-unknown: span 校验失败\n"));
      return { on() {}, kill() {} };
    },
  });
  await h1.inst.api.setEnhancePatchUnit("cron-title", true, {}, "r-fail-on");
  assert.equal(h1.getConfig().enhance_patch_cron_title, false, "失败回滚到关闭态，不留 config=true 与未打补丁文件不一致");
  assert.equal(h1.calls.deliver.length, 1);
  assert.equal(h1.calls.deliver[0].payload.ok, false);
  assert.match(h1.calls.deliver[0].payload.error, /skip-unknown/);
  assert.equal(h1.calls.broadcasts, 1, "回滚后广播一帧把开关推回原值");

  // 前态开 → 关失败 → 回滚为 true
  const h2 = makeDomainHarness({
    initialConfig: { enhance_patch_cron_title: true },
    execFile: (exe, args, o, cb) => {
      setImmediate(() => cb(new Error("locked"), "", ""));
      return { on() {}, kill() {} };
    },
  });
  await h2.inst.api.setEnhancePatchUnit("cron-title", false, {}, "r-fail-off");
  assert.equal(h2.getConfig().enhance_patch_cron_title, true, "关失败回滚到开启态");
  assert.equal(h2.calls.deliver[0].payload.ok, false);
});

test("setEnhancePatchUnit rejects prototype keys, unknown units and non-boolean values without touching config", async () => {
  const h = makeDomainHarness();
  for (const [unit, enabled] of [["__proto__", true], ["constructor", true], ["nope", true], ["cron-title", "true"]]) {
    await h.inst.api.setEnhancePatchUnit(unit, enabled, {}, "r-bad");
  }
  assert.equal(h.calls.deliver.length, 4);
  for (const d of h.calls.deliver) assert.deepEqual(d.payload, { ok: false, error: "invalid enhance unit" });
  assert.equal(h.calls.updateConfig.length, 0);
  assert.equal(h.calls.execFile.length, 0);
});

test("kernel routes host-patch-toggle to settings domain and pushes enhancePatchUnits in state frame", async (t) => {
  const { harness } = require("./helpers/kernel-fixture.cjs");
  const h = harness(t);
  assert.equal(h.group("settings").state, "ACTIVE", "settings 域真实装配成功（services 白名单齐全）");
  const parseReply = (js) => JSON.parse(js.slice(js.indexOf("__zusagePluginResult(") + "__zusagePluginResult(".length, -1));
  const replies = (id) => wc.pushes.filter((js) => js.includes('"id":"' + id + '"')).map(parseReply);
  const wc = h.addWindow();
  wc.requests.push({ action: "host-patch-toggle", unit: "cron-title", enabled: true, requestId: "hp-1" });
  await h.api.pollPluginRequests();
  await h.flush();
  assert.deepEqual(replies("hp-1").map((r) => ({ ok: r.ok, id: r.id })), [{ ok: true, id: "hp-1" }]);
  assert.equal(JSON.parse(h.state.config).enhance_patch_cron_title, true);
  assert.ok(wc.stateFrames.some((f) => f.enhancePatchUnits && f.enhancePatchUnits.cronTitle === true),
    "状态帧携带 enhancePatchUnits.cronTitle=true");

  // 非法 unit 回执失败、不改配置
  wc.requests.push({ action: "host-patch-toggle", unit: "evil-unit", enabled: true, requestId: "hp-2" });
  await h.api.pollPluginRequests();
  await h.flush();
  assert.deepEqual(replies("hp-2").map((r) => ({ ok: r.ok, id: r.id })), [{ ok: false, id: "hp-2" }]);
  assert.equal(JSON.parse(h.state.config).enhance_patch_cron_title, true);
});
