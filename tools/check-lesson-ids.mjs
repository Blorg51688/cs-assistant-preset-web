#!/usr/bin/env node
// cs-lessons 编号唯一性检查（机械，debug-free）。
// 事故：同一事故档案里两次出现重复编号（L144 撞两次、L146/L147/L148 与并发会话再撞一次），
// 外部按编号引用会指向两条不同教训。约定：`### L<n>` 唯一；同一课的子段用 `#### L<n> 补记`。
import { readFileSync } from 'node:fs';
const f = 'skills/cs-lessons/SKILL.md';
const lines = readFileSync(f, 'utf8').split('\n');
const seen = new Map(); const dup = []; let max = 0;
for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(/^### (L(\d+))/);
  if (!m) continue;
  const [id, num] = [m[1], Number(m[2])];
  if (seen.has(id)) dup.push(`第 ${i + 1} 行 ${id} 与第 ${seen.get(id)} 行重复`);
  else seen.set(id, i + 1);
  if (num > max) max = num;
}
if (dup.length) { console.error('check-lesson-ids: 编号重复\n - ' + dup.join('\n - ')); process.exit(1); }
console.log(`check-lesson-ids: ${seen.size} 条编号唯一（最大 ${'L' + max}）`);
