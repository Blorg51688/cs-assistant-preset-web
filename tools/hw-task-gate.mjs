#!/usr/bin/env node
// 派工前题号门禁：HW-task.items[].no 必须指向 HW-job.questions[] 里**同一道题**的 no。
//
// 由来（2026-12-03 Ch5 作业 30m 双做）：coord 从 stem 首行抓教材号 7/15/23… 当作业题号派工，
// 10 题做两遍、填框两遍。根因不是「题号难」，是 coord 手上只有「换工人重解」一个动作。
// 本工具把 C15 从收尾前移到**派工前**：emit HW-task 之后、send 之前跑，FAIL 就带 --emit-fixed
// 产出修正 facts，coord 覆盖重 emit（同 key 放行），**不启动任何工人**。
//
// 判据（两级，防「教材号恰好等于作业号」的漏网——Ch5 的教材7 vs 作业7 就撞了这个）：
//   ① 按 stem 匹配：item.stem 归一化后 == 某 question.stem 归一化 → 该题的 no 才是正解
//   ② stem 匹配不上时退化：item.stem 首数字 → 按 question.stem 首数字建教材号映射查正解
//   ③ 都查不到才比集合；不在集合 = 漂移，无法自动判定就报「需人工」。
//
// 用法：
//   node tools/hw-task-gate.mjs <HW-job.json> <HW-task.json> [--emit-fixed <facts.json>]
// 退出码：0 = 全对；1 = 题号漂移（--emit-fixed 写出后仍返回 1，提醒「必须重 emit 再派」）；2 = 用法/读错。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
const [jobPath, taskPath] = argv.filter((x) => !x.startsWith('--') && x !== arg('--emit-fixed'));
if (!jobPath || !taskPath) {
  console.error('用法: node tools/hw-task-gate.mjs <HW-job.json> <HW-task.json> [--emit-fixed <facts.json>]');
  process.exit(2);
}
let job, task;
try {
  job = JSON.parse(readFileSync(resolve(jobPath), 'utf8'));
  task = JSON.parse(readFileSync(resolve(taskPath), 'utf8'));
} catch (e) { console.error(`hw-task-gate: 读回执失败：${e.message}`); process.exit(2); }

const jf = job.facts || job;
const tf = task.facts || task;
const questions = jf.questions || [];
const items = tf.items || [];
const valid = new Set(questions.map((q) => String(q.no)));
const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/^[.．、]+/, '');
const firstNum = (s) => { const m = String(s || '').trim().match(/^(\d+(?:[.\-]\d+)*)/); return m ? m[1] : null; };

// ① stem 精确映射 ② stem 首教材号映射
const byStem = new Map(), byTextbook = new Map();
for (const q of questions) {
  byStem.set(norm(q.stem), String(q.no));
  const n = firstNum(q.stem);
  if (n) byTextbook.set(n, String(q.no));
}
const wantFor = (item) => {
  const a = byStem.get(norm(item.stem));
  if (a) return a;
  const b = byTextbook.get(firstNum(item.stem));
  if (b) return b;
  return null;
};

const bad = [];
for (const it of items) {
  const no = String(it.no ?? '');
  const want = wantFor(it);
  if (want && want !== no) bad.push({ no, want, how: 'stem' });
  else if (!want && !valid.has(no)) bad.push({ no, want: null, how: '集合' });
}

if (bad.length === 0) {
  console.log(`hw-task-gate: PASS ${items.length} 项题号全指向 HW-job 的同一道题`);
  process.exit(0);
}

console.error('hw-task-gate: HARD 题号漂移（items[].no 没指向 job 里同一道题）：');
for (const b of bad) console.error(`  - ${b.no}${b.want ? ` → 应为 ${b.want}（${b.how}匹配）` : '（无法自动判定，需人工按 stem 对照）'}`);

const outPath = arg('--emit-fixed');
if (outPath) {
  const fixed = JSON.parse(JSON.stringify(tf));
  for (const it of fixed.items || []) {
    const b = bad.find((x) => x.no === String(it.no));
    if (b?.want) it.no = b.want;
  }
  const unchangedExceptNo = JSON.stringify({ ...tf, items: (tf.items || []).map((x) => ({ ...x, no: '@' })) })
    === JSON.stringify({ ...fixed, items: (fixed.items || []).map((x) => ({ ...x, no: '@' })) });
  if (!unchangedExceptNo) {
    console.error('hw-task-gate: --emit-fixed 自检失败（除 no 外有字段被改）——拒绝写，不要派');
    process.exit(1);
  }
  writeFileSync(resolve(outPath), JSON.stringify(fixed, null, 2) + '\n');
  console.error(`hw-task-gate: 已写修正 facts → ${outPath}；**用同一 key 覆盖重 emit HW-task，再 send**`);
}
console.error('hw-task-gate: 未重 emit 前禁止 send/派工。');
process.exit(1);
