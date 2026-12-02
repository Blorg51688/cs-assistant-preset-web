#!/usr/bin/env node
// 唤醒空转检查：后台子代理（统合/复核等）「回合结束 → 下个回合开始」的长间隔，
// 就是它结束回合后被拆除、下级结算投不到的证据（机制见 cs-lessons L142）。
// 用法: node tools/wake-stall.mjs <会话目录> [--since YYYY-MM-DDTHH:MM] [--min 10]
// 读法（防误判）：中间层自己 emit 完 R4 之后又被叫起来补漏，也会出现长间隔——
//   看 gap 起点是否早于该块 `synth-to-coord-<块>.json` 的落盘时刻：早于＝真事故，晚于＝正常续跑。
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const argv = process.argv.slice(2);
const dir = argv[0];
if (!dir) { console.error('用法: node tools/wake-stall.mjs <会话目录> [--since <ISO>] [--min <分钟>]'); process.exit(2); }
const opt = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const since = new Date(opt('--since', '1970-01-01T00:00:00'));
const MIN = Number(opt('--min', '10'));
/** 本回合起点下标：从 `turn/end` 往回找最近的 `turn/start`（找不到就从头算）。 */
const turnStartIdx = (ev, endIdx) => {
  for (let j = endIdx - 1; j >= 0; j--) if (ev[j].type === 'turn/start') return j + 1;
  return 0;
};
const rows = [];
for (const id of fs.readdirSync(dir)) {
  const f = path.join(dir, id, 'session.v4.jsonl.zstd');
  if (!fs.existsSync(f)) continue;
  if (fs.statSync(f).mtime < since) continue;
  let txt = '';
  try { txt = execSync(`zstd -dc ${JSON.stringify(f)}`, { maxBuffer: 1 << 30 }).toString(); } catch { continue; }
  const lines = txt.split('\n').filter(Boolean);
  let preset = '?';
  let hdr = {};
  try { hdr = JSON.parse(lines[0]); preset = hdr.agentPreset || '?'; } catch {}
  // root 靠 park 等下级，回合间长间隔是**正常**的（结算通知一定投得到）。
  // 只查后台子代理：它一结束回合就被拆除，长间隔＝下级结算投不到。
  if (!hdr.parentSession) continue;
  let label = '';
  for (const l of lines.slice(0, 6)) { try { const o = JSON.parse(l); if (o.type === 'subagent/descriptor') { label = (o.data || {}).label || ''; break; } } catch {} }
  const ev = [];
  for (const l of lines) { let o; try { o = JSON.parse(l); } catch { continue; } if (o.time) ev.push(o); }
  ev.sort((a, b) => a.time - b.time);
  // 中间层（自己派过下级）的长间隔＝下级结算投不到，是主因；
  // 叶子（无下级）的长间隔＝上级没来叫它，是次生现象（上级自己也卡住了）。
  const isMid = ev.some((e) => e.type === 'tool/call' && /^subagent_/.test((e.data || {}).name || ''));
  for (let i = 0; i < ev.length; i++) {
    if (ev[i].type !== 'turn/end') continue;
    const nxt = ev.slice(i + 1).find((e) => e.type === 'turn/start');
    if (!nxt) continue;
    const gap = (nxt.time - ev[i].time) / 60000;
    if (gap < MIN) continue;
    // 防误判（2026-11-23 演练 B4 实测）：中间层在结束回合**之前**已经把成果交出去了
    // （自己的回合里有 `handoff.mjs emit` 落过盘），之后的长间隔只是「活干完了、等协调想起来
    // 才被叫回来补漏」——不是拆除导致结算投不到。判据：本回合内出现过 emit 调用＋回合末文本里
    // 带了回执路径。没有这两个证据的长间隔才记事故。
    const turnSlice = ev.slice(turnStartIdx(ev, i), i);
    // emit 的写法不止一种（实测 B4 是 `python3 - <<PY` 里 subprocess.run(['node',H,'emit','R4-synth',…])），
    // 所以不锁命令行形状，只认「这段参数里同时出现 handoff 与 emit」。
    const emitted = turnSlice.some((e) => {
      if (e.type !== 'tool/call') return false;
      const a = JSON.stringify((e.data || {}).arguments || '');
      return a.includes('handoff') && a.includes('emit');
    });
    // 收尾文本要带回执路径（`turn/end` 本身不带 message，取该回合最后一条 assistant/message）。
    const lastMsg = [...turnSlice].reverse().find((e) => e.type === 'assistant/message');
    const mc = lastMsg?.data?.message?.content;
    const closingText = Array.isArray(mc) ? mc.map((x) => x?.text || '').join(' ') : '';
    const delivered = emitted && /_meta\/handoff\/[^\s)]+\.json/.test(closingText);
    // 只对**中间层**放过：它结束回合的原因若是「活干完了、成果已 emit」，那就不是在等下级结算。
    // 叶子不动这条——采集员「文本轮 emit 完 → 等裁图派单」本来就有长间隔（measure-run 判为正常、
    // 只作次生现象看），照旧报出来供人工判，免得把「上级一直没来叫它」这种真信号一起吞掉。
    if (delivered && isMid) continue;
    rows.push({ gap, preset, label, isMid, from: ev[i].time, to: nxt.time, firstEvt: ev.slice(i + 1).find((e) => e.time < nxt.time)?.type || '（无）' });
  }
}
const fmt = (t) => new Date(t).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }).slice(11);
rows.sort((a, b) => b.gap - a.gap);
if (!rows.length) { console.log(`无 ≥${MIN} 分钟的回合间空转 ✓`); process.exit(0); }
const hasMid = rows.some((r) => r.isMid);
console.log(`后台子代理回合间空转 ≥${MIN} 分钟 ${rows.length} 处（＝结束回合后被拆除、下级结算投不到）；root 的 park 间隔不计：`);
console.log(`  ${hasMid ? '中间层若在结束回合的同一回合内已 emit 成果，已排除（不算空转）' : '本次无可豁免的中间层'}；**叶子一律照报**——采集员「文本轮 emit 完等裁图派单」本来就是长间隔，留给人判。`);
for (const r of rows) console.log(`  ${String(r.gap.toFixed(0)).padStart(4)}min  ${(r.isMid ? '中间层★' : '叶子  ')}  ${r.preset.padEnd(14)} ${(r.label || '(root)').slice(0, 22).padEnd(24)} ${fmt(r.from)} → ${fmt(r.to)}`);
process.exit(rows.some((r) => r.isMid) ? 1 : 0);
