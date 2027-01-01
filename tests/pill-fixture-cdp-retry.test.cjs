'use strict';
/* 真浏览器夹具「连调试通道」的加锁：握手在打开前失败、浏览器进程还活着时要重连，重连有上限；
 * 浏览器已退出时不重试；失败说明要带得出细节（Node 内置 WebSocket 的 error 事件带的是不带文字的 TypeError，
 * 原样抛出去时用例里只看得到「cause: ErrorEvent」）。全程用假套接字，不启动浏览器。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openCdpSocket, describeSocketError } = require('./helpers/pill-theme-fixture.cjs');

class FakeErrorEvent extends Event {
  constructor(error) { super('error'); this.error = error; }
}
/* 套接字桩：按脚本依次派发事件，每个事件是 [类型, 附带对象]。派发排在下一轮宏任务里，保证被测代码先挂好监听
 * （真实套接字的事件也只会在事件循环的后一轮才来，不会在 new 出来的同一拍就派发） */
class FakeSocket extends EventTarget {
  constructor(script) { super(); this.script = script; this.readyState = 0; }
  run() {
    setTimeout(() => {
      for (const [kind, payload] of this.script) {
        if (kind === 'open') { this.readyState = 1; this.dispatchEvent(new Event('open')); }
        else if (kind === 'close') { this.readyState = 3; this.dispatchEvent(new CloseEvent('close', { code: 1006 })); }
        else { this.readyState = 3; this.dispatchEvent(new FakeErrorEvent(payload)); }
      }
    }, 0);
  }
}
/* 每个常量是一次连接的脚本（事件的列表）；没写到的次序一律「打开」 */
const OPEN = [['open']];
const CLOSED = [['close']];
const failsWith = (error) => [['error', error]];
const BARE = new TypeError();   // Node 内置 WebSocket 握手失败时带的形态：TypeError、不带文字

/* scripts[i] 是第 i 次连接的套接字脚本 */
function harness(scripts, opts) {
  const made = [];
  const waits = [];
  const retries = [];
  const run = openCdpSocket(async () => {
    const s = new FakeSocket(scripts[made.length] || OPEN);
    made.push(s);
    s.run();
    return s;
  }, Object.assign({
    delay: async (ms) => { waits.push(ms); },
    retrying: (n, message) => { retries.push(n + ': ' + message); },
  }, opts));
  return { run, made, waits, retries };
}

test('握手在打开前失败、浏览器还活着：重新连一次，返回连上的那个套接字', async () => {
  const h = harness([failsWith(BARE), OPEN]);
  const socket = await h.run;
  assert.ok(socket === h.made[1], '返回的是第二次连上的套接字');
  assert.equal(h.made.length, 2);
  assert.deepEqual(h.waits, [150]);
  assert.deepEqual(h.retries, ['1: CDP WebSocket did not open: TypeError']);
});

test('浏览器进程已经退出：不重试，直接抛出带细节的错误', async () => {
  const h = harness([failsWith(new TypeError())], { isAlive: () => false });
  await assert.rejects(h.run, /^Error: CDP WebSocket did not open: TypeError$/);
  assert.equal(h.made.length, 1);
  assert.equal(h.retries.length, 0);
  assert.equal(h.waits.length, 0);
});

test('一直连不上：到上限为止，重试次数与退避时长可数', async () => {
  const h = harness([failsWith(new TypeError()), failsWith(new TypeError()), failsWith(new TypeError()), OPEN]);
  await assert.rejects(h.run, /^Error: CDP WebSocket did not open: TypeError$/);
  assert.equal(h.made.length, 3);
  assert.equal(h.retries.length, 2);
  assert.deepEqual(h.waits, [150, 300]);
});

test('打开前被关（只有 close 事件）：按一次没连上处理，重连', async () => {
  const h = harness([CLOSED, OPEN]);
  const socket = await h.run;
  assert.ok(socket === h.made[1]);
  assert.deepEqual(h.retries, ['1: CDP WebSocket closed before opening (code 1006)']);
});

test('一次就连上：不等待、不报重试', async () => {
  const h = harness([OPEN]);
  const socket = await h.run;
  assert.ok(socket === h.made[0]);
  assert.equal(h.retries.length, 0);
  assert.equal(h.waits.length, 0);
});

test('默认的重试通报：经 stderr 报一行（证据日志靠数这一行）', async () => {
  const made = [];
  const lines = [];
  const orig = console.error;
  console.error = (s) => { lines.push(String(s)); };
  try {
    await openCdpSocket(async () => {
      const s = new FakeSocket(made.length ? OPEN : [['error', BARE]]);
      made.push(s);
      s.run();
      return s;
    }, { delay: async () => {} });
  } finally {
    console.error = orig;
  }
  assert.equal(made.length, 2);
  assert.deepEqual(lines, ['[pill-theme-fixture] CDP connect retry 1: CDP WebSocket did not open: TypeError']);
});

test('失败说明：错误名、文字、cause 的代码都带得上', () => {
  assert.equal(describeSocketError(new FakeErrorEvent(new TypeError())), 'CDP WebSocket did not open: TypeError');
  const cause = Object.assign(new Error('x'), { code: 'ECONNREFUSED' });
  assert.equal(describeSocketError(new FakeErrorEvent(new TypeError('fetch failed', { cause }))),
    'CDP WebSocket did not open: TypeError - fetch failed (cause: ECONNREFUSED)');
  assert.equal(describeSocketError(new FakeErrorEvent(undefined)), 'CDP WebSocket did not open: error event');
});
