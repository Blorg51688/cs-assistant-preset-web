#!/usr/bin/env node
// 根会话「wait_agent 空转」审计（机械，debug-free）。
//
// 为什么需要：persona 写着「root 派完 park，不要用 wait_agent 占回合」，但此前没有任何
// 机检能发现根在等。2026-11-23 实测：解析层（root）waited 2 次共 25.6 分钟，而端到端
// 墙钟 29.5 分钟——根几乎全程在「等」，墙钟没变但回合被长期占用。
//
// 用法：
//   node tools/root-wait-audit.mjs [--workspace <工作区>] [--since "<YYYY-MM-DD HH:MM>"]
// 退出码：任一 depth=0 会话出现 wait_agent → 1（即「根不该等」被违反）。
import { readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };

const ws = get('--workspace') || process.cwd();
const since = get('--since');

// 用单一真相取会话目录（别手拼 --<workspace>--，中文会转义成 ~HEX）
let dir = '';
try {
  dir = execFileSync(process.execPath, [join(here, 'sessions-dir.mjs'), ws], { encoding: 'utf8' }).trim();
} catch (e) {
  console.error(`root-wait-audit: 取会话目录失败：${String(e.stderr || e.message).trim()}`);
  process.exit(2);
}
if (!dir || !existsSync(dir)) { console.error(`root-wait-audit: 会话目录不存在：${dir}`); process.exit(2); }

const sinceMs = since ? new Date(since.replace(' ', 'T')).getTime() : 0;
const hms = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false });

let bad = 0;
for (const sid of readdirSync(dir)) {
  const f = join(dir, sid, 'session.v4.jsonl.zstd');
  if (!existsSync(f)) continue;
  let evs;
  try {
    evs = execFileSync('zstd', ['-dc', f], { encoding: 'utf8', maxBuffer: 1 << 28 })
      .split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch { continue; }
  if (!evs.length) continue;
  const head = evs[0];
  if (head.delegationDepth !== 0) continue;                       // 只看根
  const created = head.createdAt || 0;
  if (sinceMs && created < sinceMs) continue;

  const pend = new Map();
  const waits = [];
  for (const e of evs) {
    const d = e.data || {};
    if (e.type === 'tool/call') pend.set(d.callId, { name: d.name, t: e.time, args: d.arguments });
    else if (e.type === 'tool/result') {
      const cid = (d.message || {}).toolCallId;
      const p = pend.get(cid);
      if (p && p.name === 'wait_agent') waits.push({ t: p.t, ms: e.time - p.t, args: p.args });
    }
  }
  if (!waits.length) continue;

  const total = waits.reduce((a, b) => a + b.ms, 0);
  bad++;
  console.log(`✗ ${head.agentPreset || '?'} (${sid.slice(0, 8)}) 根会话用了 wait_agent ${waits.length} 次，合计 ${(total / 1000).toFixed(1)}s`);
  for (const w of waits) console.log(`    ${hms(w.t)}  ${(w.ms / 1000).toFixed(1)}s  ${JSON.stringify(w.args)}`);
  console.log('    根应当 park（结束回合）：结算通知对 root 恒可靠，占住回合只会减少可用并发与响应。');
}

if (bad) { console.error(`\nroot-wait-audit: ${bad} 个根会话违反「root 不许 wait_agent」`); process.exit(1); }
console.log('root-wait-audit: 无根会话使用 wait_agent');