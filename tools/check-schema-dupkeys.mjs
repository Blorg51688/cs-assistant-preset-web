#!/usr/bin/env node
// 回执 schema「重复键」检查（机械，debug-free）。
//
// 为什么要它：JS 对象字面量里同名键**不报错**，后定义静默覆盖前者。
// 真实事故：`HW-answer.run` 同时被定义为 `path+exists`（运行目录）和 `enum`（实跑结果），
// enum 覆盖 path，于是「运行目录是否存在」从来没被检查过——靠人读 schema 看不出。
//
// 用法：node tools/check-schema-dupkeys.mjs [文件…]（默认检查各线 schema 文件）
// 退出码：有重复键 → 1。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const files = process.argv.length > 2
  ? process.argv.slice(2)
  : ['schemas.mjs', 'hw-schemas.mjs', 'ob-schemas.mjs'].map((name) => join(here, 'handoff', name));

let problems = 0;
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  let kind = null;
  let depth = 0;
  let inFields = false;
  let seen = new Map();       // key → 首次出现的行号
  const report = (lineNo, key) => {
    console.error(`  ${file}:${lineNo} 重复键 "${key}"（首次出现在第 ${seen.get(key)} 行）— 后者会静默覆盖前者`);
    problems++;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const kindMatch = l.match(/^\s{2}'([A-Za-z0-9-]+)':\s*\{/);
    if (kindMatch) { kind = kindMatch[1]; seen = new Map(); inFields = false; depth = 0; }
    if (kind && /^\s{4}fields:\s*\{/.test(l)) { inFields = true; seen = new Map(); depth = 1; continue; }
    if (inFields) {
      depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length;
      const keyMatch = l.match(/^\s{6}([A-Za-z_][A-Za-z0-9_]*):\s*/);
      if (keyMatch) {
        const key = keyMatch[1];
        if (seen.has(key)) report(i + 1, key); else seen.set(key, i + 1);
      }
      if (depth <= 0) { inFields = false; kind = null; }
    }
  }
}

if (problems > 0) { console.error(`check-schema-dupkeys: ${problems} 处重复键`); process.exit(1); }
console.log(`check-schema-dupkeys: ${files.length} 个 schema 文件无重复键`);