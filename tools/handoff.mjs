#!/usr/bin/env node
// 交接回执 CLI（瘦入口）。用法：
//   node tools/handoff.mjs list
//   node tools/handoff.mjs describe <kind>
//   node tools/handoff.mjs emit <kind> --in <facts.json|-> --out <path> --key <k> [--force --reason <r>]
//   node tools/handoff.mjs check <kind> <path>
import { readFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { emit, emitBatch, check, listKinds, describe } from './handoff/engine.mjs';

function parseFlags(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--force') out.force = true;
    else if (a === '--in') out.in = args[++i];
    else if (a === '--out') out.out = args[++i];
    else if (a === '--key') out.key = args[++i];
    else if (a === '--reason') out.reason = args[++i];
  }
  return out;
}

const argv = process.argv.slice(2);
const cmd = argv[0];

if (cmd === 'list') {
  for (const k of listKinds()) console.log(k);
  process.exit(0);
}
if (cmd === 'describe') {
  if (!argv[1]) { console.error('用法: describe <kind>'); process.exit(2); }
  console.log(describe(argv[1]));
  process.exit(0);
}
// 批量 emit：一条命令写多条回执（数组 [{kind,facts,out,key?}]），逐条走同一校验；
// 存在意义＝把「批量」这条唯一的手写动机堵掉（实测：协调为图省事用 python 手写 20 条回执，
// 绕过字段校验与防火墙，下游拒收才发现，返工 8 次）。
if (cmd === 'emit' && argv.includes('--batch')) {
  const bf = argv[argv.indexOf('--batch') + 1];
  if (!bf) { console.error('用法: emit --batch <items.json|->'); process.exit(2); }
  let items;
  try {
    const raw = bf === '-' ? readFileSync(0, 'utf8') : readFileSync(bf, 'utf8');
    items = JSON.parse(raw);
  } catch (e) { console.error('BATCH EMIT FAILED: 读不到/不是合法 JSON\n' + e.message); process.exit(2); }
  if (!Array.isArray(items)) { console.error('BATCH EMIT FAILED: 期望数组 [{kind,facts,out,key?}]'); process.exit(2); }
  const pf = parseFlags(argv.slice(2));
  const r = emitBatch(items, { force: pf.force, reason: pf.reason });
  for (const x of r.results) if (x.ok) console.log(x.out);
  if (!r.ok) {
    console.error(`BATCH EMIT: ${r.results.length - r.fails.length} 成功 / ${r.fails.length} 失败（失败项未写入）`);
    for (const f of r.fails) console.error(` - [${f.kind} ${f.key}] ${f.violations.join(' | ')}`);
    process.exit(2);
  }
  console.log(`BATCH EMIT: ${r.results.length} 条全部通过`);
  process.exit(0);
}
if (cmd === 'emit') {
  const kind = argv[1];
  const f = parseFlags(argv.slice(2));
  if (!kind || !f.in || !f.out) { console.error('用法: emit <kind> --in <facts.json|-|内联JSON> --out <path> [--key <k>] [--force --reason <r>]'); process.exit(2); }
  let facts;
  try {
    let raw;
    if (f.in === '-') raw = readFileSync(0, 'utf8');
    else if (existsSync(f.in)) raw = readFileSync(f.in, 'utf8');
    else raw = f.in; // 内联 JSON 字面量
    facts = JSON.parse(raw);
  } catch (e) { console.error('HANDOFF EMIT FAILED: 事实不是合法 JSON / 读不到输入\n' + e.message); process.exit(2); }
  const key = f.key || basename(String(f.out)).replace(/\.json$/i, '');
  const r = emit(kind, facts, { key, out: f.out, force: f.force, reason: f.reason });
  if (!r.ok) {
    console.error(`HANDOFF EMIT FAILED  (kind=${kind})`);
    for (const v of r.violations) console.error(' - ' + v);
    console.error('未写入任何文件。修正 JSON 后重跑。');
    process.exit(2);
  }
  console.log(r.out);
  console.log(`任务回执：${r.out}（只读其结构化字段）`);
  process.exit(0);
}
if (cmd === 'check') {
  const kind = argv[1];
  const file = argv[2];
  if (!kind || !file) { console.error('用法: check <kind> <path>'); process.exit(2); }
  const r = check(kind, file);
  if (r.status === 'PASS') { console.log('PASS'); process.exit(0); }
  if (r.status === 'FORCED') { console.log('FORCED'); for (const v of r.violations) console.log(' ! ' + v); process.exit(0); }
  console.log('FAIL'); for (const v of r.violations) console.log(' - ' + v); process.exit(1);
}
console.error('未知命令。可用: list | describe <kind> | emit ... | check <kind> <path>');
process.exit(2);
