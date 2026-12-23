#!/usr/bin/env node
// hw-task-gate / hw-shell-fix 回归：派工前题号门禁 + 外壳修复「正文逐字不变」判据。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const GATE = fileURLToPath(new URL('./hw-task-gate.mjs', import.meta.url));
const FIX = fileURLToPath(new URL('./hw-shell-fix.mjs', import.meta.url));
const T = mkdtempSync(join(tmpdir(), 'hwshell-'));
let pass = 0;
const ok = (label, fn) => { fn(); pass += 1; console.log(`  ok ${label}`); };
const run = (script, args) => {
  try { return { code: 0, out: execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }) }; }
  catch (e) { return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') }; }
};

function makeJob() {
  const d = mkdtempSync(join(T, 'run-'));
  const job = {
    kind: 'HW-job', facts: {
      work: 'H', run: d, source: '网页', delivery: '网页',
      questions: [
        { no: '1', type: '计算', fig: false, stem: '7. 考虑图5.12的网络', src: '教材', doubt: '无' },
        { no: '2', type: '计算', fig: false, stem: '15. 虚电路子网', src: '教材', doubt: '无' },
      ],
      extra_user: '无', extra_topic: '无',
    },
  };
  const jp = join(d, 'HW-job.json'); writeFileSync(jp, JSON.stringify(job));
  return { d, jp };
}
function makeTask(d, nos) {
  const tf = { work: 'H', run: d, group: 'G1', delivery: '网页', user_rule: '无',
    items: nos.map((no, i) => ({ no, type: '计算', fig: false,
      stem: no === '7' ? '7. 考虑图5.12的网络' : no === '15' ? '15. 虚电路子网' : `题${i}`,
      rule: '无', out: join(d, `${no}.md`) })) };
  const tp = join(d, 'HW-task.json'); writeFileSync(tp, JSON.stringify({ kind: 'HW-task', schema: 3, facts: tf }));
  return tp;
}

// 门禁：题号对 → PASS
{
  const { d, jp } = makeJob(); const tp = makeTask(d, ['1', '2']);
  const r = run(GATE, [jp, tp]);
  ok('题号全对 → exit 0', () => assert.equal(r.code, 0));
  ok('题号全对 → PASS 文案', () => assert.match(r.out, /PASS/));
}
// 门禁：教材号漂移 → HARD + emit-fixed
{
  const { d, jp } = makeJob(); const tp = makeTask(d, ['7', '15']);
  const fixed = join(d, 'fixed.json');
  const r = run(GATE, [jp, tp, '--emit-fixed', fixed]);
  ok('教材号 → exit 1', () => assert.equal(r.code, 1));
  ok('教材号 → 报 HARD 漂移', () => assert.match(r.out, /题号漂移/));
  ok('教材号 → 映射提示 7→1', () => assert.match(r.out, /7 → 应为 1/));
  ok('emit-fixed 落盘', () => assert.ok(readFileSync(fixed, 'utf8')));
  const f = JSON.parse(readFileSync(fixed, 'utf8'));
  ok('emit-fixed 只改 no（7/15→1/2）', () => assert.deepEqual(f.items.map((x) => x.no), ['1', '2']));
  ok('emit-fixed 不碰其它字段', () => assert.equal(f.user_rule, '无'));
}
// 漏网回归：教材号 7 恰好也是作业号 7（指向不同题）——纯集合判断会漏，stem 匹配必须抓
{
  const d = mkdtempSync(join(T, 'trap-'));
  const job = { kind: 'HW-job', facts: { work: 'H', run: d, delivery: '网页',
    questions: [
      { no: '1', type: '计算', fig: false, stem: '7. 教材第七题', src: '教材', doubt: '无' },
      { no: '7', type: '计算', fig: false, stem: '31. 教材31题', src: '教材', doubt: '无' },
    ], extra_user: '无', extra_topic: '无' } };
  const jp = join(d, 'job.json'); writeFileSync(jp, JSON.stringify(job));
  const tf = { work: 'H', run: d, group: 'G1', delivery: '网页', user_rule: '无',
    items: [{ no: '7', type: '计算', fig: false, stem: '7. 教材第七题', rule: '无', out: join(d, '1.md') }] };
  const tp = join(d, 'task.json'); writeFileSync(tp, JSON.stringify({ kind: 'HW-task', schema: 3, facts: tf }));
  const r = run(GATE, [jp, tp]);
  ok('教材号7撞作业号7 → 仍抓漂移（stem 匹配）', () => assert.equal(r.code, 1));
  ok('教材号7撞作业号7 → 提示应为作业号1', () => assert.match(r.out, /7 → 应为 1/));
}

// 外壳修复：renumber 正文逐字不变
{
  const src = join(T, 'q7.md'); writeFileSync(src, '7. 考虑图5.12的网络，用距离矢量算法。\n推导：路径 n-1 跳。\n');
  const out = join(T, 'q1.md');
  const r = run(FIX, ['--in', src, '--out', out, '--action', 'renumber', '--no', '1', '--apply']);
  ok('renumber → exit 0', () => assert.equal(r.code, 0));
  const o = readFileSync(out, 'utf8');
  ok('renumber 首行换号', () => assert.match(o, /^1\. 考虑图5\.12/));
  ok('renumber 正文逐字不变', () => assert.equal(o.replace(/^1\.\s*/, ''), readFileSync(src, 'utf8').replace(/^7\.\s*/, '')));
  ok('renumber 报正文 sha', () => assert.match(r.out, /正文逐字不变/));
}
// 外壳修复反例：动作会让正文变 → 拒改
{
  const src = join(T, 'bad.md'); writeFileSync(src, '7. 正文里有另一个题号 15. 不得被动。\n');
  const out = join(T, 'bad-out.md');
  const r = run(FIX, ['--in', src, '--out', out, '--action', 'renumber', '--no', '1', '--apply']);
  // 本例正文里另一个题号不在首行，strip 只抠首行 → 正文不变 → 应当允许（正确行为）
  ok('正文里非首行题号不被误伤', () => assert.equal(r.code, 0));
  ok('非首行题号原样保留', () => assert.match(readFileSync(out, 'utf8'), /另一个题号 15\. 不得被动/));
}
// 外壳修复反例：首行无题号 → 不是外壳缺陷
{
  const src = join(T, 'nohead.md'); writeFileSync(src, '没有题号的正文\n');
  const out = join(T, 'nohead-out.md');
  const r = run(FIX, ['--in', src, '--out', out, '--action', 'renumber', '--no', '1', '--apply']);
  ok('无题号首行 → 拒改 exit 1', () => assert.equal(r.code, 1));
  ok('无题号首行 → 报「不是外壳缺陷」', () => assert.match(r.out, /不是外壳缺陷/));
}
// label 幂等
{
  const src = join(T, 'q2.md'); writeFileSync(src, '2. 禁止表 F={4}；冲突向量 C=(01000)。\n');
  const out = join(T, 'q2-out.md');
  const r1 = run(FIX, ['--in', src, '--out', out, '--action', 'label', '--label', '(1)', '--apply']);
  const once = readFileSync(out, 'utf8');
  const r2 = run(FIX, ['--in', out, '--out', out, '--action', 'label', '--label', '(1)', '--apply']);
  ok('label → exit 0', () => assert.equal(r1.code, 0));
  ok('label 插在题号后', () => assert.match(once, /^2\.\s*\(1\)/));
  ok('label 幂等（再跑一次不重复插）', () => { assert.equal(r2.code, 0); assert.equal(readFileSync(out, 'utf8'), once); });
}

console.log(`hw-shell.test: ${pass}/${pass} assertions passed`);
rmSync(T, { recursive: true, force: true });
