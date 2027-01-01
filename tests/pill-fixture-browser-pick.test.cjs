/* 真浏览器夹具挑浏览器的规则（tests/helpers/pill-theme-fixture.cjs 的 pickChrome），纯函数、不起浏览器。
 * 背景：夹具原先在没设 ZUSAGE_TEST_CHROME 时按安装路径自动找浏览器，Windows 上找到的是日常在用的正式版 Chrome，
 * 整族照跑、全绿、没有任何提示——开发测试不得占用日常浏览器，这条静默回退必须堵死。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pickChrome } = require('./helpers/pill-theme-fixture.cjs');

const MAC = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_GOOGLE = '/usr/bin/google-chrome';
const WIN = { PROGRAMFILES: 'C:\\PF', 'PROGRAMFILES(X86)': 'C:\\PF86' };
const installed = (base) => path.join(base, 'Google/Chrome/Application/chrome.exe');
const only = (...files) => (file) => files.includes(file);

test('pickChrome: Windows 上不在 CI 里、没设变量时不自动用安装路径上的 Chrome，原因里写明要设的变量', () => {
  const picked = pickChrome(WIN, 'win32', only(installed('C:\\PF')));   // 安装路径上确实有 Chrome，也不该被挑中
  assert.equal(picked.chrome, null);
  assert.match(picked.reason, /^Chromium\/Chrome not available/);
  assert.match(picked.reason, /ZUSAGE_TEST_CHROME/);
});

test('pickChrome: 设了 ZUSAGE_TEST_CHROME 就只用它；指的文件不可用时报出路径，不落到别的浏览器上', () => {
  assert.deepEqual(
    pickChrome({ ...WIN, ZUSAGE_TEST_CHROME: 'D:/Chrome Dev/chrome.exe' }, 'win32', only('D:/Chrome Dev/chrome.exe')),
    { chrome: 'D:/Chrome Dev/chrome.exe', reason: '' });
  const missing = pickChrome({ ...WIN, ZUSAGE_TEST_CHROME: 'D:/nope/chrome.exe', CI: 'true' }, 'win32', only(installed('C:\\PF')));
  assert.equal(missing.chrome, null, 'an unusable explicit path must not fall back to an installed browser');
  assert.match(missing.reason, /ZUSAGE_TEST_CHROME=D:\/nope\/chrome\.exe/);
});

test('pickChrome: CI 里与非 Windows 平台照旧按常见安装路径探测', () => {
  assert.equal(pickChrome({ ...WIN, CI: 'true' }, 'win32', only(installed('C:\\PF'))).chrome, installed('C:\\PF'));
  assert.equal(pickChrome({ ...WIN, CI: 'true' }, 'win32', only(installed('C:\\PF86'))).chrome, installed('C:\\PF86'));
  assert.deepEqual(pickChrome({ ...WIN, CI: 'true' }, 'win32', () => false), { chrome: null, reason: 'Chromium/Chrome not available' },
    'the plain reason stays exactly as it was: the gate counts it');
  assert.equal(pickChrome({ PROGRAMFILES: 'C:\\PF' }, 'darwin', only(MAC)).chrome, MAC);
  assert.equal(pickChrome({}, 'linux', only(LINUX_GOOGLE)).chrome, LINUX_GOOGLE);
  assert.equal(pickChrome({}, 'darwin', () => false).reason, 'Chromium/Chrome not available');
});
