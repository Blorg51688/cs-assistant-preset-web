// E2 回归测试：UEditor 会把答案里的 ASCII 单引号序列化成 HTML 实体（&#39;）写进隐藏
// textarea；taHas() 只去标签、去空白，不解实体，于是「编辑器里写对了、textarea 比对不上」
// → waitTa 在长度已变的第一个 tick 回 satisfied=false → status=no-sync。
//
// 运行：node --test fill-bridge/cs-chaoxing-fill/assets/cxfill.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'cxfill.user.js'), 'utf8');

// 在 vm 里跑真实 userscript，只提供加载期需要的浏览器桩；不触发 sync/轮询。
function loadBridge({ realTimers = false } = {}) {
  const noop = () => {};
  const sandbox = {
    window: { addEventListener: noop },
    document: { addEventListener: noop, readyState: 'loading' },
    location: { hash: '' },
    setTimeout: realTimers ? setTimeout : () => 0,
    setInterval: () => 0,
    clearInterval: noop,
    console,
    __CXFILL_TEST__: true,
    module: { exports: {} },
    exports: {},
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'cxfill.user.js' });
  return sandbox.module.exports;
}

test('E2：UEditor 把 ASCII 单引号序列化为 &#39; 时 taHas 仍应判等', () => {
  const { taHas } = loadBridge();
  // 最小复现：答案 z'，textarea 里是 <p>z&#39;</p>
  assert.equal(taHas({ value: '<p>z&#39;</p>' }, "z'"), true);
  // 未转义的普通单引号仍要判等
  assert.equal(taHas({ value: "<p>z'</p>" }, "z'"), true);
});

test('E2：十六进制/命名实体与 &amp; 也应解码后再比对', () => {
  const { taHas } = loadBridge();
  assert.equal(taHas({ value: '<p>a &#x27; b</p>' }, "a ' b"), true);
  assert.equal(taHas({ value: '<p>a &apos; b</p>' }, "a ' b"), true);
  assert.equal(taHas({ value: '<p>a &amp; b</p>' }, 'a & b'), true);
});

test('E2：不同字符仍判否（不能把 ′ 当成 \'）', () => {
  const { taHas } = loadBridge();
  assert.equal(taHas({ value: '<p>z&#39;</p>' }, 'z′'), false);
});

test('E2：waitTa 在 textarea 已变成实体形式时应判 satisfied，不能走 no-sync', async () => {
  const { waitTa } = loadBridge({ realTimers: true });
  const ta = { value: '' };
  const before = 0;
  const result = await new Promise((resolve) => {
    waitTa(ta, before, 200, (changed, now, satisfied) => resolve({ changed, now, satisfied }), "z'");
    // 模拟 UEditor sync 之后隐藏 textarea 变成实体形式
    setTimeout(() => { ta.value = '<p>z&#39;</p>'; }, 10);
  });
  assert.deepEqual(result, { changed: true, now: 13, satisfied: true });
});

test('E2：raw 还原路径（taHtmlMatches）也要解码实体，不能把 &#39; 判成不等', () => {
  const { taHtmlMatches } = loadBridge();
  // --restore 原样写回时：textarea 被再序列化成实体，而 html 保留字面字符
  assert.equal(taHtmlMatches('<p>z&#39;</p>', "<p>z'</p>"), true);
  assert.equal(taHtmlMatches('<p>a &amp; b</p>', '<p>a & b</p>'), true);
  // 不同字符仍判否，别把 ′ 当成 '
  assert.equal(taHtmlMatches('<p>z&#39;</p>', '<p>z′</p>'), false);
});

test('E2/restore：raw 原文纯文本应解码实体（供 verify 长度与 stale 回读），不再把 &#39; 当 5 字符', () => {
  const { rawText, norm } = loadBridge();
  assert.equal(rawText('<p>z&#39; P&#39; a&#39;b</p>'), "z' P' a'b");
  assert.equal(rawText('<p>a &amp; b &lt;x&gt; &quot;q&quot;</p>'), 'a & b <x> "q"');
  // 关键：解码后 "z'"(z&#39;) 的长度是 2，而不是按实体算的 6
  assert.equal(norm(rawText('<p>z&#39;</p>')).length, 2);
});
