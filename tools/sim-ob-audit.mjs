#!/usr/bin/env node
// 开卷线模拟测试「归因器」：把一轮实跑的耗时拆成三类，避免把流程缺陷误判成规模问题。
//
// 为什么需要它（2026-12-20 实测）：模拟测试跑了 46.4 分钟，第一反应是「材料太多」。
// 实测归因后发现——规划 87% 的时间在摸索契约（读源码 34 次 + 手写 blueprint 23 次），
// 复核 80% 的时间同样在摸索契约，真正读料只占 0.8%。**若当时按「砍材料」处理，
// 砍掉的是唯一能暴露缺陷的信号，而缺陷原封不动。**
//
// 三类开销与处置（判据顺序固定，不许跳级）：
//   ① 契约开销：生产角色 grep/sed 预设源码、手写脚本产物（blueprint 等）。
//      → **必须归零**；非零即契约没修好，改契约，不改规模。
//   ② 流程开销：同一动作重复（返工轮次、超时重试）、复核膨胀（真回源时间占比过高）。
//      → 改流程（判据/预算），不加流程分支。
//   ③ 规模开销：读料时间、条目数、源单元数。
//      → **唯一**允许调材料的理由。
//
// 用法：
//   node tools/sim-ob-audit.mjs --subject <科目根> [--since <ISO>] [--json]
//   node tools/sim-ob-audit.mjs --selftest          # 纯函数自测（接 check.sh）
//
// 判据编号（唯一、只追加）：
//   S1 契约开销次数必须为 0（读预设源码 + 手写产物）。
//   S2 规划复核 r1 起、最多两轮修改（r1→r2→r3 为上限），早 pass 即停；提交的每轮回执真在盘上。
//   S3 ≥2 个 OB-write 会话时间区间重叠（分区并行真发生）。
//   S4 修改轮 ≤2（confirmRounds 计定向确认轮、含末轮判决，上限 3；第三次修改或 >3 即流程问题）。
//   参考项（不进判据表）复核真回源占比：逐次耗时无法从会话日志精确切分，折算不可靠，
//      硬判会造假红。防复核膨胀靠 S1 契约归零 + 返工轮次 S4，不靠这条估算）。
//   S6 成品与 17 项门禁不退化（交给 ob-run audit，本工具只读它的结论）。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isMain } from './lib/is-main.mjs';
import { roundSequenceOK } from './lib/ob-review-rounds.mjs';
import { sessionsDirFor } from './session-esc.mjs';

// ── 纯函数：单会话归因（可单测，不读盘）─────────────────────────────
//
// 输入：解压后的 session.v4.jsonl 文本。
// 输出：该会话的 preset、契约开销次数、耗时、以及读料时间。
//
// 口径（都是踩过的坑）：
//   · 只数 `tool/call` 行——工具名与路径也出现在声明、回显、结果里，按整行数会翻十倍。
//   · **判「有没有把本包源码当文本读出来」，不判「命令里有没有本包文件名」**：
//     `node …/ob-run.mjs start` 与 `sed -n 1,80p …/ob-run.mjs` 都含同一个文件名，
//     但前者是正常调工具、后者才是摸索契约。判据必须是「**读取动词** 紧邻 **本包源码路径**」：
//       - bash：命令里出现 `sed/grep/awk/cat/head/tail/less/more` **且** 该动词之后紧跟的路径含本包源码；
//       - read：`file_path` 指向本包源码（read 本身就是读取动作，无需动词）。
//     按「含目录+含文件名」判会把调工具全算进去（实测 6/6 误报）。
//   · 本包既可能以 `${DSH_PROFILE_DIR}/node_modules/@local/dsh-cs-assistant-preset-web` 出现，
//     也可能以工作区直路径 `/…/cs-assistant-preset-web/…` 出现——两种都认。
//   · **读科目自己的产物不算契约开销**：blueprint.md / slice.json / entries.json 是生产流程的
//     正常输入，不是「查契约」。
const BUNDLE_DIR = /(?:dsh-)?cs-assistant-preset-web/;
// 本包源码文件名（作为「被读的对象」出现时才算）。
const BUNDLE_SOURCE = /(?:ob-[a-z]+|engine|schemas|hw-schemas|preset-driver|preset-lint|preset-map)\.m?js\b|cordis\.patch\.yml/;
// 读取动词：出现在命令里表示「把文件当文本读」。
const READ_VERB = /\b(?:sed|grep|awk|cat|head|tail|less|more|nl|tac)\b/;
// **脚本产物**才禁止叶子手写：blueprint / partitions / template / terms / suspects。
// `entries.json` 不在其中——它是叶子 `entries_out` 指向的**必交产物**，手写它天经地义
// （2026-12-20 实测：把 entries 算进去后，正常编写会话被误报 2 次契约开销）。
const SCRIPT_PRODUCT = /(blueprint|partitions|template|terms)\.json$|plan-\d+-(blueprint|partitions|template|terms|suspected)\.json$|plan-body\.json$|blueprint-doc\.md$/;

export function scanSession(txt) {
  const preset = (/"agentPreset":"([^"]+)"/.exec(txt) || [])[1] || null;
  const calls = [];
  for (const ln of txt.split('\n')) {
    if (!ln.includes('"type":"tool/call"')) continue;
    let d;
    try { d = JSON.parse(ln); } catch { continue; }
    const a = d.data || {};
    let args = {};
    try { args = typeof a.arguments === 'string' ? JSON.parse(a.arguments) : (a.arguments || {}); } catch { args = {}; }
    calls.push({ name: a.name, args, t: d.time });
  }
  let contractReads = 0, productWrites = 0, readMs = 0;
  for (const c of calls) {
    const cmd = String(c.args.command || '');
    const fp = String(c.args.file_path || c.args.path || '');
    // ① 为查契约而读本包源码
    //    read 工具：file_path 直指本包源码
    //    bash：读取动词之后紧跟的实参里含本包源码路径（`sed -n 1,80p <路径>` / `grep x <路径>` / `cat <路径>`）
    let isContractRead = false;
    if (c.name === 'read') isContractRead = BUNDLE_DIR.test(fp) && BUNDLE_SOURCE.test(fp);
    else if (c.name === 'bash' && READ_VERB.test(cmd)) {
      // 取每个读取动词之后的第一个「像路径」的实参，看它是否指向本包源码。
      const re = /\b(?:sed|grep|awk|cat|head|tail|less|more|nl|tac)\b([^|;&]*)/g;
      let m;
      while ((m = re.exec(cmd))) {
        const seg = m[1];
        if (BUNDLE_DIR.test(seg) && BUNDLE_SOURCE.test(seg)) { isContractRead = true; break; }
      }
    }
    if (isContractRead) contractReads += 1;
    // ② 手写脚本产物：write/edit 直接落 blueprint/partitions/template/terms/entries
    if ((c.name === 'write' || c.name === 'edit') && SCRIPT_PRODUCT.test(fp)) productWrites += 1;
    // ③ 读料：read 工具（模型真正在读输入）
    if (c.name === 'read') readMs += 1;
  }
  return { preset, calls: calls.length, contractReads, productWrites, reads: readMs };
}

// ── 纯函数：区间重叠（判并行是否真发生）────────────────────────────
export function overlapping(spans) {
  // spans: [{start, end}]（毫秒）。返回存在重叠的会话对数。
  const xs = spans.slice().sort((a, b) => a.start - b.start);
  let pairs = 0;
  for (let i = 0; i < xs.length; i += 1) {
    for (let j = i + 1; j < xs.length; j += 1) {
      if (xs[j].start < xs[i].end) pairs += 1;
    }
  }
  return pairs;
}

// ── 纯函数：三类归因（可单测）──────────────────────────────────────
//
// sessions: [{preset, contractReads, productWrites, durMs, startMs}]
// 返回三类开销的次数/秒数与处置建议。判据顺序固定：契约 → 流程 → 规模。
export function attribute(sessions) {
  const contractSessions = sessions.filter((s) => /^cs-ob-/.test(s.preset || ''));
  const contractCount = contractSessions.reduce((n, s) => n + s.contractReads + s.productWrites, 0);
  const writes = contractSessions.filter((s) => s.preset === 'cs-ob-write');
  const verifies = contractSessions.filter((s) => s.preset === 'cs-ob-verify');
  const plans = contractSessions.filter((s) => s.preset === 'cs-ob-plan');
  const totalMs = sessions.reduce((n, s) => n + s.durMs, 0);
  const out = {
    contract: { count: contractCount, mustBeZero: true },
    flow: {
      writeSessions: writes.length,
      writeOverlap: overlapping(writes.map((s) => ({ start: s.startMs, end: s.startMs + s.durMs }))),
      verifySessions: verifies.length,
      planSessions: plans.length,
    },
    scale: {
      sessions: sessions.length,
      totalS: Math.round(totalMs / 1000),
    },
  };
  // 处置建议：只有契约与流程都清零，才轮到规模
  // 零会话 → 'no-data'（不是 'ok'）：没跑过就无从归因，报 ok 会把「无证据」当「已合规」。
  out.verdict = !sessions.length ? 'no-data'
    : contractCount > 0 ? 'fix-contract'
      : (writes.length >= 2 && out.flow.writeOverlap === 0 ? 'fix-flow'
        : 'ok');
  return out;
}

// ── 纯函数：复核真回源占比（参考项，不进判据表）──────────────────────
//
// 判据：复核会话的「真回源时间」占比不得超过总时长的 10%。
// 由来（2026-12-20 实测）：三轮复核共 868s，其中 690s（80%）在读源码找契约、
// 真回源只有 178s（6.5%）——占比本身不高，但**一旦契约修好、读源码归零，
// 复核时长会立刻塌到接近真实工作量**；若那时占比反而升高，说明复核又膨胀回
// 「第二个编写员」（L245 同款复发）。所以这条判据在契约清零之后才有区分力。
//
// 口径：`contractMs` 按**该会话实测的每步平均耗时**折算，不用写死的常数——
// 实测每步 28–38s（读源码那一步模型要思考，不是 4s 的工具往返），写死 4s 会把
// 复核真回源占比高估到 91%（假红）。没有 calls 数据时退回保守默认值。
export function reviewInflation(verifySessions, { defaultStepMs = 30000 } = {}) {
  if (!verifySessions.length) return { ok: true, detail: '无复核会话' };
  const totalMs = verifySessions.reduce((n, s) => n + s.durMs, 0);
  const contractMs = verifySessions.reduce((n, s) => {
    const steps = s.contractReads + s.productWrites;
    if (!steps) return n;
    const stepMs = s.calls ? s.durMs / s.calls : defaultStepMs; // 会话实测步均
    return n + steps * stepMs;
  }, 0);
  const realMs = Math.max(0, totalMs - contractMs);
  const ratio = totalMs ? realMs / totalMs : 0;
  // 契约仍占大头时（ratio 低）不判红——那是契约问题，归 S1，不重复记账。
  // **折算模型不可靠时不硬判**：逐次耗时无法从会话日志精确切分（一步的等待里混着
  // 该步与下一步的推理），估算值仅供人看。判据只认「契约次数」这一个可靠量。
  const contractDominant = contractMs / (totalMs || 1) > 0.5;
  return {
    ok: true, // 恒放行：本项只报数不判定，避免用不可靠折算制造假红
    informational: true,
    ratio: Number(ratio.toFixed(3)),
    detail: `估算真回源 ${Math.round(realMs / 1000)}s / ${Math.round(totalMs / 1000)}s = ${(ratio * 100).toFixed(0)}%（仅参考：逐次耗时无法精确切分，不作判定）`
      + (contractDominant ? '；契约占大头，归 S1' : ''),
  };
}

// ── 读盘：把科目根的会话汇总成 attribute() 的输入 ───────────────────
function collect(subjectDir, sinceMs) {
  const ws = path.dirname(path.resolve(subjectDir)); // 会话按工作区分目录（科目在下一层）
  let dir;
  try { dir = sessionsDirFor(ws); } catch { dir = null; }
  if (!dir || !fs.existsSync(dir)) return { sessions: [], note: '会话目录不存在：' + (dir || ws) };
  const sessions = [];
  for (const name of fs.readdirSync(dir)) {
    const f = path.join(dir, name, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    if (sinceMs && fs.statSync(f).mtimeMs < sinceMs) continue;
    let txt;
    try { txt = execFileSync('zstd', ['-dc', f], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); } catch { continue; }
    // 只算本轮科目：会话里必须出现科目绝对路径（同 preset-driver 的课程筛选口径）
    if (!txt.includes(path.resolve(subjectDir))) continue;
    const sc = scanSession(txt);
    if (!/^cs-ob-/.test(sc.preset || '')) continue;
    const times = [];
    for (const ln of txt.split('\n')) {
      if (!ln.startsWith('{')) continue;
      try { const d = JSON.parse(ln); if (d.time) times.push(d.time); } catch { /* 非事件行 */ }
    }
    if (!times.length) continue;
    sessions.push({ id: name, ...sc, startMs: Math.min(...times), endMs: Math.max(...times), durMs: Math.max(...times) - Math.min(...times) });
  }
  return { sessions };
}

// ── 纯函数：S4 返工轮次（可单测，不读盘）────────────────────────────
// `confirmRounds` 计的是**定向确认轮数**，不是「修改次数」：
//   r1 全量 → 改（第 1 次）→ r2 增量 → 改（第 2 次）→ r3 仅确认/判决（不改）。
// 终态 confirmRounds=3 即「两轮修改＋一次末轮判决」，合法上限，旧断言 <=2 会假红。
// 真实修改轮数从 gaps 里的「回退返工」留痕逐条数出，硬上限 2；第三次修改必拒。
export function checkS4(s) {
  const confirmRounds = Number(s?.confirmRounds) || 0;
  const gaps = Array.isArray(s?.gaps) ? s.gaps.map((g) => String(g)) : [];
  const modifyRounds = gaps.filter((g) => /^定向确认第 \d+ 轮未过，回退返工：/.test(g)).length;
  return {
    ok: Number.isInteger(confirmRounds) && confirmRounds >= 0 && confirmRounds <= 3 && modifyRounds <= 2,
    confirmRounds,
    modifyRounds,
    detail: `confirmRounds=${confirmRounds}（定向确认轮，含末轮判决；上限 3）／修改轮=${modifyRounds}（上限 2）`,
  };
}

// ── 分支判据 S2–S6（读盘上产物，不看自报）───────────────────────────
function branches(subjectDir) {
  const checks = [];
  const rec = path.join(subjectDir, '_meta', '运行记录', 'current.json');
  let s = null;
  try { s = JSON.parse(fs.readFileSync(rec, 'utf8')); } catch { /* 无 current.json */ }
  if (!s) { checks.push({ id: 'S2', ok: false, detail: '缺 current.json' }); return checks; }

  // S2 规划复核 r1 起、最多两轮修改（至多 r3）、早 pass 即停；r1 / r1→r2 / r1→r2→r3 都合规，
  // 只要回执真在盘上；跳轮、重复、缺 r1 不算合规。
  const pv = (s.plan && s.plan.plan_verify) || [];
  const rounds = pv.map((x) => x.round).join('→');
  const allExist = pv.length > 0 && pv.every((x) => x.receipt && fs.existsSync(x.receipt));
  const seq = roundSequenceOK(pv.map((x) => x.round));
  checks.push({ id: 'S2', ok: seq.ok && allExist, detail: rounds || '无' });

  // S4 修改轮 ≤2：confirmRounds 含末轮判决，终态 3＝两轮修改＋判决，不假红。
  const s4 = checkS4(s);
  checks.push({ id: 'S4', ok: s4.ok, detail: s4.detail });

  // S6 门禁不退化（直接读 current.json 里记录的门禁结论，不重跑）
  const g = s.gates || {};
  const gateOk = ['g0', 'g1', 'g3'].every((k) => /PASS/.test(String(g[k] || '')) && !/FAIL/.test(String(g[k] || '')));
  checks.push({ id: 'S6', ok: gateOk, detail: ['g0', 'g1', 'g3'].map((k) => k + '=' + (/PASS/.test(String(g[k] || '')) ? 'PASS' : 'FAIL')).join(' ') });
  return checks;
}

function main(argv) {
  if (argv.includes('--selftest')) return selftest();
  const i = argv.indexOf('--subject');
  const subject = i >= 0 ? argv[i + 1] : null;
  const sinceIdx = argv.indexOf('--since');
  const sinceMs = sinceIdx >= 0 ? Date.parse(argv[sinceIdx + 1]) : null;
  const asJson = argv.includes('--json');
  if (!subject || !subject.startsWith('/')) {
    console.error('用法: node tools/sim-ob-audit.mjs --subject <科目根绝对路径> [--since <ISO>] [--json]');
    return 2;
  }
  const { sessions, note } = collect(subject, sinceMs);
  const agg = attribute(sessions);
  // 卡死判定（依赖「现在」，故与纯函数分开）：日志停更＝卡死，别让它伪装成「还在跑」。
  // 卡死只作**参考信息**，不改 verdict（2026-12-20）：判定「会话是否属于当前这轮」需要
  // 轮次边界，而 current.json 每轮重写、旧会话的 endMs 无从对齐——实测轮次结束后会误报一串
  // 「静默 Nmin」。把它降为参考，避免假警报淹没真问题；真卡死由 driver 的 wait 循环与
  // 人工观察发现（driver 本就为快速响应设计）。
  const br = branches(subject);
  // S1 契约开销为 0 / S3 编写并行真发生——由会话数据判定。
  // **零会话时不许判 PASS**（审计 P2）：没跑过 ≠ 契约已归零，那是把「无证据」当「已合规」。
  // 判据要求「至少有一个生产会话」为前提，否则整轮归因无意义。
  const hasSessions = sessions.length > 0;
  br.unshift({ id: 'S1', ok: hasSessions && agg.contract.count === 0,
    detail: hasSessions ? '契约开销 ' + agg.contract.count + ' 次' : '无生产会话（没跑过≠已归零）' });
  br.push({ id: 'S3', ok: agg.flow.writeOverlap > 0,
    detail: '编写会话 ' + agg.flow.writeSessions + ' 个，重叠 ' + agg.flow.writeOverlap + ' 对' });
  // S5 复核膨胀：**只作参考信息，不进判据表**。逐次耗时无法从会话日志精确切分
  //（一步的等待里混着该步与下一步的推理），折算值与实测差 3 倍，硬判必造假红；
  // 而恒放行又会让判据表虚胖（审计 P2）。故移出 branches，只随 attribution 一起输出。
  const ri = reviewInflation(sessions.filter((s) => s.preset === 'cs-ob-verify'));
  agg.reviewInfo = { ratio: ri.ratio, detail: ri.detail };
  const result = { subject, note, attribution: agg, branches: br, ok: br.every((b) => b.ok) };
  if (asJson) console.log(JSON.stringify(result, null, 2));
  else {
    console.log('归因（判据顺序：契约 → 流程 → 规模，不许跳级）');
    console.log('  ① 契约开销：' + agg.contract.count + ' 次' + (agg.contract.count ? '  ← 必须为 0，改契约不改规模' : '  ✓'));
    console.log('  ② 流程：编写会话 ' + agg.flow.writeSessions + ' 个（重叠 ' + agg.flow.writeOverlap + ' 对）、复核 ' + agg.flow.verifySessions + ' 个、规划 ' + agg.flow.planSessions + ' 个');
    console.log('  ③ 规模：会话 ' + agg.scale.sessions + ' 个，合计 ' + agg.scale.totalS + 's');
    console.log('  处置：' + agg.verdict);
    if (agg.reviewInfo) console.log('  参考：' + agg.reviewInfo.detail);
    console.log('\n分支判据：');
    for (const b of br) console.log('  ' + (b.ok ? 'PASS' : 'FAIL') + '  ' + b.id + '  ' + b.detail);
    console.log('\nsim-ob-audit: ' + (result.ok ? 'PASS' : 'FAIL'));
  }
  return result.ok ? 0 : 1;
}

// ── 自测：纯函数断言（接 check.sh，不起真模型）───────────────────────
function selftest() {
  const fails = [];
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };
  const ev = (type, data, t) => JSON.stringify({ type, time: t || 1000, data });

  // ① 只数 tool/call：结果回显里的同样字符串不计
  const s1 = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: `sed -n 1,50p /x/${BUNDLE_DIR}/tools/ob-task.mjs` }) }),
    ev('tool/result', { text: `sed -n 1,50p /x/${BUNDLE_DIR}/tools/ob-task.mjs` }),
  ].join('\n');
  const r1 = scanSession(s1);
  ok(r1.preset === 'cs-ob-plan', '应认出 preset');
  ok(r1.contractReads === 1, '契约读只数 tool/call 行（实得 ' + r1.contractReads + '）');

  // ② 手写产物被算成契约开销（本次事故的第二种形态）
  const s2 = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'write', arguments: JSON.stringify({ file_path: '/x/_meta/细目表/r/plan-0-blueprint.json' }) }),
    ev('tool/call', { name: 'write', arguments: JSON.stringify({ file_path: '/x/_meta/运行记录/r/submit.json' }) }),
  ].join('\n');
  const r2 = scanSession(s2);
  ok(r2.productWrites === 1, '只算脚本产物（blueprint），提交 JSON 不算（实得 ' + r2.productWrites + '）');

  // ③ 正常调用工具不算契约开销（含 bundle 路径但不读源码）
  const s3 = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-write' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: `node /x/${BUNDLE_DIR}/tools/ob-task.mjs /x/r.json --submit -` }) }),
  ].join('\n');
  ok(scanSession(s3).contractReads === 0, '调工具≠读源码');

  // ③b read 工具读本包源码也要算契约开销（上一版只算 bash，这个形态全漏）
  const s3b = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'read', arguments: JSON.stringify({ file_path: `/x/${BUNDLE_DIR}/tools/ob-task.mjs` }) }),
  ].join('\n');
  ok(scanSession(s3b).contractReads === 1, 'read 工具读本包源码＝契约开销');

  // ③c 工作区直路径读源码（不经 bundle mark）同样算——只认 mark 会漏这一形态
  const s3c = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'sed -n 1,80p /w/cs-assistant-preset-web/tools/ob-check.mjs' }) }),
  ].join('\n');
  ok(scanSession(s3c).contractReads === 1, '工作区直路径读源码＝契约开销');

  // ③d 读科目自己的产物**不算**契约开销（那是正常输入，读它不等于摸索契约）
  const s3d = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-verify' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'sed -n 1,40p /科目/_meta/细目表/x/plan-0-blueprint.md' }) }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'cat /科目/_meta/分区条目/x/slice.json' }) }),
  ].join('\n');
  ok(scanSession(s3d).contractReads === 0, '读科目产物≠契约开销（否则 S1 永远红）');
  // ②b 叶子手写 entries.json 是**必交产物**，不是「手写脚本产物」（实测误报 2 次）
  const s3g = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-write' } } }),
    ev('tool/call', { name: 'write', arguments: JSON.stringify({ file_path: '/科目/_meta/分区条目/x/write-p/entries.json' }) }),
    ev('tool/call', { name: 'edit', arguments: JSON.stringify({ file_path: '/科目/_meta/分区条目/x/write-p/entries.json' }) }),
  ].join('\n');
  const sg = scanSession(s3g);
  ok(sg.productWrites === 0 && sg.contractReads === 0, '叶子写自己的 entries.json ≠ 契约开销');
  // 但手写 blueprint 仍要算
  const s3h = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'write', arguments: JSON.stringify({ file_path: '/科目/_meta/细目表/x/plan-0-blueprint.json' }) }),
  ].join('\n');
  ok(scanSession(s3h).productWrites === 1, '手写 blueprint＝契约开销');
  // 审计 P1：模型手写 plan-body.json / blueprint-doc.md（脚本该生成的中间稿）必须算契约开销
  const s3i = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'write', arguments: JSON.stringify({ file_path: '/科目/_meta/运行记录/x/plan-body.json' }) }),
    ev('tool/call', { name: 'edit', arguments: JSON.stringify({ file_path: '/科目/_meta/运行记录/x/blueprint-doc.md' }) }),
  ].join('\n');
  ok(scanSession(s3i).productWrites === 2, '手写中间稿＝契约开销（实得 ' + scanSession(s3i).productWrites + '）');

  // ③e **调工具 ≠ 读源码**：两者含同一个 .mjs 文件名，只有「读取动词 + 本包源码路径」才算。
  //     这条是本轮实测两次误报的根因（按「含目录+含文件名」判 → 6/6 全是误报）。
  const s3e = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-coord' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: `node /x/${BUNDLE_DIR.source.replace(/[()?:]/g, '')}/tools/ob-run.mjs start --subject /科目` }) }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: `cat /科目/已确认细目表.md; echo === help ===; node /x/dsh-cs-assistant-preset-web/tools/ob-task.mjs --help | head -40` }) }),
  ].join('\n');
  ok(scanSession(s3e).contractReads === 0, '调工具/读科目文件≠读源码（按动词+目标判）');
  // 但真的把源码当文本读出来，必须算
  const s3f = [
    ev('request/header', { header: { config: { agentPreset: 'cs-ob-plan' } } }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'sed -n 1,80p /x/cs-assistant-preset-web/tools/ob-check.mjs' }) }),
    ev('tool/call', { name: 'bash', arguments: JSON.stringify({ command: 'grep -n "planSuspects" /x/cs-assistant-preset-web/tools/ob-check.mjs' }) }),
  ].join('\n');
  ok(scanSession(s3f).contractReads === 2, '把源码当文本读出来＝契约开销（实得 ' + scanSession(s3f).contractReads + '）');

  // ④ 区间重叠
  ok(overlapping([{ start: 0, end: 100 }, { start: 50, end: 150 }]) === 1, '重叠 1 对');
  ok(overlapping([{ start: 0, end: 100 }, { start: 100, end: 200 }]) === 0, '首尾相接不算重叠');

  // ⑤ 归因顺序：契约非零时 verdict 必须是 fix-contract，哪怕编写没并行
  const a1 = attribute([
    { preset: 'cs-ob-plan', contractReads: 5, productWrites: 2, durMs: 1000, startMs: 0 },
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 0 },
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 500 },
  ]);
  ok(a1.contract.count === 7, '契约开销求和');
  ok(a1.verdict === 'fix-contract', '契约非零优先归契约（实得 ' + a1.verdict + '）');

  // ⑥ 契约清零后，编写未并行才归流程
  const a2 = attribute([
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 0 },
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 500 },
  ]);
  ok(a2.verdict === 'fix-flow', '未并行归流程（实得 ' + a2.verdict + '）');
  const a3 = attribute([
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 0 },
    { preset: 'cs-ob-write', contractReads: 0, productWrites: 0, durMs: 100, startMs: 50 },
  ]);
  ok(a3.verdict === 'ok', '并行且契约清零 → ok（实得 ' + a3.verdict + '）');

  // ⑦ 零会话 ≠ 已归零（审计 P2）：「没跑过」不能报 ok，否则 S1 假绿
  const a4 = attribute([]);
  ok(a4.verdict === 'no-data', '零会话报 no-data 而非 ok（实得 ' + a4.verdict + '）');

  // ⑧ S4 口径（2026-12-22）：confirmRounds 计「定向确认轮数」（含末轮判决），
  //    修改轮另按 gaps 里的「回退返工」条数数。两轮修改用尽＝confirmRounds=3、修改轮=2，
  //    是合法上限，不许假红；第三次修改或 confirmRounds>3 必判红。
  const m1 = '定向确认第 1 轮未过，回退返工：T1';
  const m2 = '定向确认第 2 轮未过，回退返工：T2';
  const m3 = '定向确认第 3 轮未过，回退返工：T3';
  const s4term = checkS4({ confirmRounds: 3, gaps: [m1, m2, '两轮改动后仍有未收敛项，随成品交付待人工复核：T2（仍漏）'] });
  ok(s4term.ok && s4term.modifyRounds === 2, 'S4 两轮修改用尽（confirmRounds=3，修改轮=2）不假红：' + JSON.stringify(s4term));
  ok(checkS4({ confirmRounds: 4, gaps: [m1, m2] }).ok === false, 'S4 confirmRounds>3 越界判红');
  ok(checkS4({ confirmRounds: 3, gaps: [m1, m2, m3] }).ok === false, 'S4 第三次修改（修改轮=3）被拒');
  ok(checkS4({ confirmRounds: 0, gaps: [] }).ok && checkS4({ confirmRounds: 2, gaps: [m1, m2] }).ok,
    'S4 早 pass 与在途两轮不假红');

  if (fails.length) {
    console.error('sim-ob-audit --selftest FAIL:\n - ' + fails.join('\n - '));
    return 1;
  }
  console.log('sim-ob-audit --selftest: PASS（10 组断言：只数 tool/call、产物识别、调工具≠读源码、读科目产物不算、源码当文本读要算、区间重叠、归因顺序、零会话不算归零、并行判定、S4 修改轮口径）');
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
