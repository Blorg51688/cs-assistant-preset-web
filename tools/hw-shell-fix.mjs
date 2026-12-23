#!/usr/bin/env node
// 外壳修复：只做「可机械证明正文逐字不变」的修复动作，不碰工人、不重解、不重推理。
//
// 为什么有这个：2026-12-03 Ch5 作业题号前缀错（教材号 7/15/23… vs 作业号 1/2/3…），
// coord 手上只有「换工人整题重解」一个动作 → 10 题做两遍、填框两遍、30m（预算 15m）。
// 但错的只是首行题号，正文一字不用改。**内容对、外壳错**的缺陷（题号 / 标号 / 题注 / 路由前缀）
// 一律走这里，禁止换工人。
//
// 判据（通用，不为某个样本写）：变换前后把「外壳字段」抠掉，正文必须**逐字节相同**——
// 不同就拒改、非零退出。这条保证「低成本修复」不会偷偷变成「手改答案伪造证据」。
//
// action（可扩展，新增 action 仍受同一条正文不变判据约束）：
//   renumber  --no <题号>   把首行题号前缀换成指定题号（保留题号后的写法）
//   label     --label <标号> 在首行题号之后插入小问标号（如 (1)），不动正文
//
// 用法：
//   node tools/hw-shell-fix.mjs --in <答案.md> --out <答案.md> --action renumber --no <题号> [--apply]
//   node tools/hw-shell-fix.mjs --in <答案.md> --out <答案.md> --action label --label "(1)" [--apply]
//   不带 --apply = dry-run，只报 will-change 与正文校验结果；带 --apply 才写。
// 退出码：0 = 可修（或已修）；1 = 正文会变/动作不适用，拒改；2 = 用法错。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const argv = process.argv.slice(2);
const arg = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
const has = (k) => argv.includes(k);
const input = arg('--in'), output = arg('--out'), action = arg('--action');
const no = arg('--no'), label = arg('--label');

if (!input || !output || !action) {
  console.error('用法: node tools/hw-shell-fix.mjs --in <答案.md> --out <答案.md> --action renumber|label [--no <题号>] [--label <标号>] [--apply]');
  process.exit(2);
}
let raw;
try { raw = readFileSync(resolve(input), 'utf8'); }
catch (e) { console.error(`hw-shell-fix: 读答案失败：${e.message}`); process.exit(2); }

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const FIRST = /^(\s*)(\d+(?:[.\-]\d+)*)([.．]?\s*)/; // 首行题号前缀：缩进 + 号 + 可选点 + 空白
const m = raw.match(FIRST);
if (!m) {
  console.error('hw-shell-fix: 答案首行没有可识别的题号前缀——不是外壳缺陷，不能走这条（内容问题请换工人）');
  process.exit(1);
}

let next;
if (action === 'renumber') {
  if (no === null) { console.error('hw-shell-fix: renumber 需要 --no'); process.exit(2); }
  next = raw.replace(FIRST, `${m[1]}${no}${m[3]}`);
} else if (action === 'label') {
  if (label === null) { console.error('hw-shell-fix: label 需要 --label'); process.exit(2); }
  // 插在题号之后、正文之前；若已有同标号则跳过（幂等）
  const rest = raw.slice(m[0].length);
  if (rest.startsWith(label)) { next = raw; }
  else next = raw.replace(FIRST, `${m[0]}${label}\u3000`);
} else {
  console.error(`hw-shell-fix: 未知 action ${action}（现有 renumber/label；新增 action 必须同样证明正文不变）`);
  process.exit(2);
}

// 通用判据：把两版的「题号前缀 + 新增标号」都抠掉，剩下必须逐字节相同
const strip = (s) => s.replace(FIRST, '').replace(/^\([\d\s]+\)\u3000?/, '').replace(/^(（[\d\s]+）)\u3000?/, '');
const bodyBefore = strip(raw), bodyAfter = strip(next);
if (bodyBefore !== bodyAfter) {
  console.error(`hw-shell-fix: 正文会变（before ${sha(bodyBefore)} / after ${sha(bodyAfter)}）——拒改。这不是外壳缺陷。`);
  process.exit(1);
}

console.log(`hw-shell-fix: ${action} 可行 | 正文逐字不变 ${sha(bodyBefore)} | 外壳 ${m[2]} → ${action === 'renumber' ? no : label}`);
if (has('--apply')) {
  writeFileSync(resolve(output), next);
  console.log(`hw-shell-fix: 已写 ${output}（正文 sha ${sha(bodyBefore)} 不变）`);
}
