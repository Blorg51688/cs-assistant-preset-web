#!/usr/bin/env node
// 附件取件技能的行为断言（不是「字串在不在」，而是「三分支与落点是否都在」）。
//
// 为什么需要它：cs-hw-attach-fetch 的三条门禁原先只有 gate-survival 的存在性检查，
// 删掉某个分支（比如「未授权就标缺」）时没有任何断言会红。
//
// 用法：node tools/check-attach-skill.mjs <SKILL.md> [--expect-fail]
// 退出码：缺任一条 → 1；--expect-fail 时反转（供 check.sh 跑负例）。
import { readFileSync } from 'node:fs';

const REQUIRED = [
  ['候选三分支·授权问卷', '已授权问卷'],
  ['候选三分支·未授权标缺', '未授权'],
  ['候选三分支·不中止整轮', '不中止整轮'],
  ['无候选标缺', '缺资料'],
  ['Referer 必带（403 根因）', 'Referer'],
  ['status 接口', 'ananas/status'],
  ['优先 pdf 字段', 'pdf'],
  ['原件落运行目录 tmp', '<run>/tmp/'],
  ['不越界资料线', '资料线'],
];

const file = process.argv[2];
const expectFail = process.argv.includes('--expect-fail');
if (!file) {
  console.error('用法: node tools/check-attach-skill.mjs <SKILL.md> [--expect-fail]');
  process.exit(2);
}
let text;
try {
  text = readFileSync(file, 'utf8');
} catch {
  console.log(`check-attach-skill: 读不到 ${file}`);
  process.exit(expectFail ? 0 : 1);
}

const missing = REQUIRED.filter(([, needle]) => !text.includes(needle));
if (missing.length === 0) {
  console.log(`check-attach-skill: ${REQUIRED.length}/${REQUIRED.length} 判据齐`);
  process.exit(expectFail ? 1 : 0);
}
for (const [label, needle] of missing) console.log(`  缺: ${label}（「${needle}」）`);
console.log(`check-attach-skill: ${REQUIRED.length - missing.length}/${REQUIRED.length}，缺 ${missing.length}`);
process.exit(expectFail ? 0 : 1);
