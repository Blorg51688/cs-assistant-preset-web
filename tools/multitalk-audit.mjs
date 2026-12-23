#!/usr/bin/env node
// 多嘴审计：把「角色间只传回执路径」这条纪律变成可量化指标。
// 用法: node tools/multitalk-audit.mjs <debug目录> [--json]
//       node tools/multitalk-audit.mjs --sessions <workspace会话根目录> [--json]   ← 权威口径
// 两种口径：debug 模式读各层自报的 send 行（可能漏记/把 chars 写成回执字节数）；
//           --sessions 直接读原始会话 tool/call（send_message + subagent_* 的 prompt），
//           覆盖「首轮 spawn 派发」这条 debug 看不到的通道。实测两者可差 7×。
// 依据：cs-debug-format §多嘴计量——每条 send 记 to/chars/lines/path_only。
// 判据单一真相：多嘴 = 非「单行绝对路径」消息。不靠主观「啰嗦」判断。
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import path from 'node:path';
import { sessionsDirFor } from './session-esc.mjs';

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith('--'));
const asJson = args.includes('--json');

// ── 权威口径：直接扫原始会话（zstd jsonl），把「派发」的两条通道都算上 ──
if (args.includes('--sessions') || args.includes('--workspace')) {
  let sdir = args.includes('--sessions') ? args[args.indexOf('--sessions') + 1] : '';
  if (!sdir && args.includes('--workspace')) {
    const w = args[args.indexOf('--workspace') + 1] || '';
    sdir = sessionsDirFor(w);
  }
  if (!sdir || !fs.existsSync(sdir)) { console.error('给 --sessions <会话根目录> 或 --workspace <工作区目录>'); process.exit(2); }
  const zlib = require('node:zlib');
  const maxBytes = 200;
  // --since 'YYYY-MM-DD HH:MM' 或 'HH:MM'（默认今天）：只审该时刻之后改动过的会话，避免把全部历史算进来
  let since = 0;
  const si = args.indexOf('--since');
  if (si >= 0) {
    let v = args[si + 1] || '';
    if (/^\d{1,2}:\d{2}$/.test(v)) {
      // 只给 HH:MM 时不能假设「今天」：按最新会话的日期补（跨天复盘写成 HH:MM 会静默返回 0）
      let day = new Date().toISOString().slice(0, 10);
      try {
        let newest = 0;
        for (const sid of fs.readdirSync(sdir)) {
          const fp = path.join(sdir, sid, 'session.v4.jsonl.zstd');
          if (fs.existsSync(fp)) newest = Math.max(newest, fs.statSync(fp).mtimeMs);
        }
        if (newest) day = new Date(newest).toISOString().slice(0, 10);
      } catch { /* 取不到就用今天 */ }
      v = day + ' ' + v;
    }
    since = Date.parse(v) || 0;
  }
  // 合规 = 单行绝对路径，或 persona 明确许可的两种协议消息：
  //   「阻塞：<一句>」          —— 需上级决策、无法继续
  //   「【R2 增量复核】…」      —— **作业线** cs-hw-worker→cs-hw-verify 的第 2 轮续跑（按工人根提示传增量，
  //                                天生多行、无回执形态；见 cordis.patch.yml「第 2 轮只传增量」）。
  //                                资料线不再走这条通道（第二轮改用 F4-verify phase=确认，带回执路径）；
  //                                历史会话仍会命中，故识别与豁免保留。豁免但仍计量，不算违规。
  const isProtocol = (x) => {
    if (/^阻塞[：:]/.test(x) && x.split('\n').length <= 2) return true;
    if (/^【R2 增量复核】/.test(x) && x.split('\n').length <= 40 && Buffer.byteLength(x) <= 8000) return true;
    return false;
  };
  const isPath = (t) => {
    const x = (t || '').trim();
    if (!x) return false;
    if (isProtocol(x)) return true;
    return x.split('\n').length <= 1 && x.startsWith('/') && Buffer.byteLength(x) <= maxBytes;
  };
  const rows = [], emits = [];
  for (const sid of fs.readdirSync(sdir)) {
    const fp = path.join(sdir, sid, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(fp)) continue;
    if (since && fs.statSync(fp).mtimeMs < since) continue;
    let raw; try { raw = zlib.zstdDecompressSync(fs.readFileSync(fp)).toString('utf8'); } catch { continue; }
    let preset = '?';
    for (const line of raw.split('\n')) {
      const t = line.trim(); if (!t) continue;
      let o; try { o = JSON.parse(t); } catch { continue; }
      if (o.type === 'session') preset = o.agentPreset || '?';
      // PTC 模式下，程序里的每次子调用只记 tool/ptc-dispatch（tool/call 只有外层 run_code）——
      // 不认这条，采集员/统合一旦改走 run_code，嵌套的 send_message 会从多嘴账里整段消失。
      const isPtc = o.type === 'tool/ptc-dispatch';
      if (o.type !== 'tool/call' && !isPtc) continue;
      const d = o.data || {}; const name = d.name || d.tool; let a = d.arguments || d.input || {};
      if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
      if (name === 'send_message') {
        const txt = String(a.message || '');
        rows.push({ src: isPtc ? 'ptc' : 'call', sid: sid.slice(0, 8), role: preset, ch: 'send', chars: Buffer.byteLength(txt), lines: txt.split('\n').length, ok: isPath(txt), snippet: txt.slice(0, 70).replace(/\n/g, ' ⏎ ') });
      } else if (name && name.startsWith('subagent_')) {
        const txt = String(a.prompt || a.message || '');
        rows.push({ src: isPtc ? 'ptc' : 'call', sid: sid.slice(0, 8), role: preset, ch: 'spawn', chars: Buffer.byteLength(txt), lines: txt.split('\n').length, ok: isPath(txt), snippet: txt.slice(0, 70).replace(/\n/g, ' ⏎ ') });
      } else if (name === 'bash') {
        const cmd = String(a.command || '');
        for (const m of cmd.matchAll(/handoff\.mjs emit [^\n]*?--out\s+(\S+)/g)) emits.push({ sid: sid.slice(0, 8), role: preset, out: m[1] });
      }
    }
  }
  const delivered = new Set(rows.filter(r => r.ok).map(r => r.snippet));
  const bad = rows.filter(r => !r.ok);
  const byRole = {};
  for (const r of rows) { byRole[r.role] ??= { send: 0, spawn: 0, bad: 0, max: 0 }; byRole[r.role][r.ch]++; byRole[r.role].max = Math.max(byRole[r.role].max, r.chars); if (!r.ok) byRole[r.role].bad++; }
  if (asJson) { console.log(JSON.stringify({ sessions: sdir, total: rows.length, bad: bad.length, byRole }, null, 2)); process.exit(0); }
  console.log(`\n多嘴审计（原始会话·权威）· ${sdir}`);
  console.log(`派发消息 ${rows.length} 条 ｜ 合规 ${rows.length - bad.length} ｜ 违规 ${bad.length}`);
  console.log(`\n${'预设'.padEnd(18)}${'send'.padStart(6)}${'spawn'.padStart(7)}${'违规'.padStart(6)}${'最长B'.padStart(7)}`);
  for (const [role, v] of Object.entries(byRole).sort((x, y) => y[1].bad - x[1].bad)) console.log(`${String(role).padEnd(18)}${String(v.send).padStart(6)}${String(v.spawn).padStart(7)}${String(v.bad).padStart(6)}${String(v.max).padStart(7)}`);
  if (bad.length) {
    console.log('\n违规（非单行回执路径）：');
    for (const r of bad.sort((x, y) => y.chars - x.chars).slice(0, 15)) console.log(`  ${r.role} ${r.ch} ${r.chars}B/${r.lines}行${r.src === 'ptc' ? ' [PTC]' : ''} (${r.sid}) | ${r.snippet}`);
    console.log('\n→ 纪律：派发/回报一律一行绝对路径；块名/覆盖/成品/要点全写进回执字段，不写进消息。');
  } else console.log('\n✓ 全部合规：两通道都只传了回执路径。');
  console.log('\n注：叶子角色（collect/solve/verify/grade）没有 send_message，靠**收尾文本→结算通知**带路径（父级须在回合内，否则永久丢弃），故不参与配对检查。');
  process.exit(0);
}
if (!dir) {
  console.error('用法: node tools/multitalk-audit.mjs <debug目录> [--json]');
  process.exit(2);
}
if (!fs.existsSync(dir)) {
  console.error(`目录不存在: ${dir}`);
  process.exit(2);
}

const LINE = /^-\s+(\d\d:\d\d:\d\d)\s+\|\s+(\w+)\s+\|\s+(\w+)\s+\|\s+(.*)$/;
const PATH_ONLY_MAX = 200;

// 运行日志.md 是收口聚合：同一行会在分层文件里重复出现，整份跳过又会漏掉「只写进聚合」的层
// （实测：协调把事件只写进 运行日志.md，跳过它 → 协调 10 条 send/emit 全丢）。
// 做法：全量扫，再按 (time|role|to|chars|lines) / (time|role|out) 去重。
const scanFiles = fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort();

const rows = [];
const emits = [];
for (const f of scanFiles) {
  const fp = path.join(dir, f);
  for (const raw of fs.readFileSync(fp, 'utf8').split('\n')) {
    const m = raw.match(LINE);
    if (!m) continue;
    const [, time, role, ev, detail] = m;
    const kv = {};
    for (const part of detail.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) kv[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    if (ev === 'emit') { emits.push({ file: f, time, role, out: kv.out || '', to: kv.to || '-' }); continue; }
    if (ev !== 'send') continue;
    const chars = Number(kv.chars) || 0;
    const lines = Number(kv.lines) || 1;
    const declared = kv.path_only;
    // 判定：声明为是，且单行，且长度不超阈值 → 合规；声明缺失按违规算（无法证明是路径）
    const ok = declared === '是' && lines <= 1 && chars <= PATH_ONLY_MAX;
    rows.push({ file: f, time, role, to: kv.to || '?', path: kv.path || '', chars, lines, declared: declared || '缺', ok });
  }
}

// 去重：同一事件在聚合与分层文件各记一次
const seenR = new Set(); const rowsU = [];
for (const r of rows) { const k = [r.time, r.role, r.to, r.chars, r.lines, r.declared].join('|'); if (seenR.has(k)) continue; seenR.add(k); rowsU.push(r); }
rows.length = 0; rows.push(...rowsU);
const seenE = new Set(); const emitsU = [];
for (const e of emits) { const k = [e.time, e.role, e.out].join('|'); if (seenE.has(k)) continue; seenE.add(k); emitsU.push(e); }
emits.length = 0; emits.push(...emitsU);

if (!rows.length) {
  console.log(`未找到 send 记录（${dir}）`);
  console.log('→ 该层没按 cs-debug-format §多嘴计量 记录，或本轮未启用 debug。');
  process.exit(0);
}

const bad = rows.filter((r) => !r.ok);
const byRole = {};
for (const r of rows) {
  const k = r.role;
  byRole[k] ??= { total: 0, bad: 0, chars: 0, maxChars: 0 };
  byRole[k].total++;
  byRole[k].chars += r.chars;
  byRole[k].maxChars = Math.max(byRole[k].maxChars, r.chars);
  if (!r.ok) byRole[k].bad++;
}

if (asJson) {
  console.log(JSON.stringify({ dir, total: rows.length, bad: bad.length, byRole, worst: bad.sort((a, b) => b.chars - a.chars).slice(0, 10) }, null, 2));
  process.exit(0);
}

const sent = rows.map((r) => r.path).filter(Boolean);
const unsent = emits.filter((e) => e.out && !sent.includes(e.out));
console.log(`\n多嘴审计 · ${dir}`);
console.log(`send 总数 ${rows.length} ｜ 合规（单行路径 ≤${PATH_ONLY_MAX}B） ${rows.length - bad.length} ｜ 违规 ${bad.length}`);
const rate = Math.round(((rows.length - bad.length) / rows.length) * 100);
console.log(`合规率 ${rate}%`);
console.log(`\n${'角色'.padEnd(12)}${'总条数'.padStart(6)}${'违规'.padStart(6)}${'总字节'.padStart(8)}${'最长'.padStart(7)}`);
for (const [role, v] of Object.entries(byRole).sort((a, b) => b[1].bad - a[1].bad)) {
  console.log(`${role.padEnd(12)}${String(v.total).padStart(6)}${String(v.bad).padStart(6)}${String(v.chars).padStart(8)}${String(v.maxChars).padStart(7)}`);
}
if (bad.length) {
  console.log('\n最长的 10 条违规：');
  for (const r of bad.sort((a, b) => b.chars - a.chars).slice(0, 10)) {
    console.log(`  ${r.role} → ${r.to}  ${r.chars}B/${r.lines}行  declared=${r.declared}  (${r.file} ${r.time})`);
  }
  console.log('\n→ 违规即「非单行回执路径」消息：约定只传路径，超出的每个字节都是纯开销。');
  if (bad.some((r) => r.declared === '是' && r.lines <= 1 && r.chars > PATH_ONLY_MAX))
    console.log('  注意：上表有「单行 + declared=是 + 超长」的行——先核 chars 是不是写成了回执文件大小（实测 80B 被记成 2369B）。');
} else {
  console.log('\n✓ 全部合规：角色间只传了回执路径。');
}
if (emits.length) {
  console.log(`\n漏发检查：emit ${emits.length} 条 ｜ 未发出 ${unsent.length} 条`);
  for (const e of unsent.slice(0, 10)) console.log(`  ${e.role} emit ${e.out}  (${e.file} ${e.time}) 无对应 send`);
  if (unsent.length) console.log('  → emit 了却没 send＝回执躺在盘上没人干活（L92 的 40 分钟空转就是这么来的）。');
} else {
  console.log('\n（未记录 emit 事件，跳过漏发检查；cs-debug-rescoord 需记 `emit | out=…; to=…`）');
}
