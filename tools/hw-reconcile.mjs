#!/usr/bin/env node
// 作业线「题号集合对账」（debug-free）：派发 × 回执 × 填入 三方对齐。
// 用法：node tools/hw-reconcile.mjs <运行目录> [--map <追加填入用的 map.txt>] [--no-map-check]
//   运行目录约定：<run>/回执/*.json（HW-job / HW-task / HW-answer 回执）
//   填入证据：fill-bridge 的 `--map` 文件（每行 `<框号>\t答案`，框号从 0 起）
// 退出码：任何一条硬项不齐 → 1。
//
// 判据（编号唯一，只追加）：
//   C0 HARD 没有作业包回执：无从对账
//   C1 HARD 漏派：作业包里的题号，没有任何题面包覆盖
//   C2 HARD 漏答：题面包里的题号，没有任何答案回执覆盖
//   C3 WARN 漏填（map 是输入不是写入证据，真正证据看 C6）：作业包声明的作答框不在填入 map 里；缺 map 且未给 --no-map-check 才 HARD
//   C4 HARD 多余框：填入 map 里的框号不在作业包声明内
//   C5 HARD 空答案：答案回执指向的文件不存在或只有空白；文件目标下还要求 `<run>/交付/<no>/` 有非空成品（见下）
//   C6 HARD 填入无成功证据：`<run>/答案汇总.md` 里 `db=yes` 的框数 < 作业包声明的框数（map 只是输入，不是写入证据）
//   C7 WARN 缺并行决策行：`<run>/台账.md` 首行没有 `并行决策`
//   C8 HARD 复核结论过期：`HW-verdict.answer_sha` 与答案文件当前 sha 不符（复核后被改过）
//   C9 HARD 状态与证据不符：`HW-report.status=完成` 但仍有 HARD 未清（自报完成不能豁免缺项）
//   C10 HARD 完成但无写入证据：`status=完成` 却缺 `<run>/答案汇总.md`（否则 C6 只报 WARN，C9 失明）
//   C11 HARD 越权：运行目录里出现 `资料/` 或图片文件，且不在 `<run>/图/`、`<run>/答案/figures/`、`<run>/交付/` 之下（原始照片/整页截图不许交给下游）
//   C12 HARD 漏复核：`answers[].vc=ok` 的题没有同题 `HW-verdict`（「每题必派复核」不能只写在 persona 里）
//   C13 WARN 预算未核：台账有 `budget=` 却没有「收口: 实际Xm/预算Ym」行；实际超预算却没有「超预算」行
//   C14 WARN 预算未下沉：台账有 `budget=` 时，每份 HW-task 应有 `budget_time`（否则协调没把它传给工人）
//   C15 HARD 题号漂移：HW-task.items[].no 不是 HW-job.questions[].no 的子集（收尾取证；派工前由 hw-task-gate 拦截）
//   豁免：`<run>/交付/`（文件目标成品）、`<run>/debug/`、`<run>/tmp/`（过程产物）整目录不参与图片越权判定。
//
// 分线纪律：只读作业线回执与 map；不读资料线任何产物。

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

function loadReceipts(dir) {
  const out = { 'HW-job': [], 'HW-task': [], 'HW-answer': [], 'HW-verdict': [], 'HW-report': [] };
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (!/\.json$/i.test(f)) continue;
    let o;
    try { o = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { continue; }
    if (out[o.kind]) out[o.kind].push({ ...o, _file: join(dir, f) });
  }
  return out;
}

function readMap(file) {
  if (!file || !existsSync(file)) return null;
  const targets = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(/^(\d+)\t/);
    if (m) targets.push(Number(m[1]));
  }
  return targets;
}

export function reconcile(runDir, { map, mapCheck = true } = {}) {
  const hard = [], warn = [];
  const r = loadReceipts(join(runDir, '回执'));

  if (!r['HW-job'].length) hard.push('C0 没有作业包回执：无从对账');
  const wantNos = new Set();
  const boxes = new Map();
  for (const job of r['HW-job']) {
    for (const q of job.facts?.questions ?? []) wantNos.add(String(q.no));
    for (const b of job.facts?.boxes ?? []) boxes.set(Number(b.target), (b.qnos ?? []).map(String));
  }
  // 目标维度：文件交付没有「作答框 / 填入 map / db」这些概念，C3/C4/C6 不适用。
  // 旧回执无 delivery 字段 → 按「网页」处理（向后兼容，不误报）。
  const delivery = String(r['HW-job'][0]?.facts?.delivery ?? '网页');
  const fileMode = delivery === '文件';

  const taskNos = new Set();
  for (const t of r['HW-task']) for (const it of t.facts?.items ?? []) taskNos.add(String(it.no));
  // 文件目标的成品落点：优先认 `答案汇总.md` 的任务行（deliver 是自由文本，「合并交付」只给一个总成品），
  // 汇总缺失时才退回按题号找 `<run>/交付/<no>/`——否则「并入同一份 PDF」会被门禁逼出额外单题文件。
  // 行形如 `任务 1 | 格式 X | <成品路径> | vc=ok | 交付=ok`（可能带前导 `|`＝markdown 表格）。
  // 成品路径列可含多个路径（`、`/`+`/括号分隔），相对路径按运行目录解析。
  const PATH_RE = /[^\s|、，（）()+]+\.(?:pdf|docx|xlsx|pptx|md|cpp|py|txt|svg|png|jpe?g)/gi;
  const resolveIn = (p) => (p.startsWith('/') ? p : join(runDir, p));
  const deliveredByNo = new Map();   // no → 绝对成品路径数组
  {
    const sf = join(runDir, '答案汇总.md');
    if (existsSync(sf)) {
      for (const l of readFileSync(sf, 'utf8').split('\n')) {
        const cols = l.replace(/^\s*\|/, '').split('|').map((c) => c.trim());
        const m = (cols[0] ?? '').match(/^任务\s*(\S+)$/);
        if (!m) continue;
        const cell = cols[2] ?? '';
        const paths = [...new Set((cell.match(PATH_RE) ?? []).map(resolveIn))];
        if (paths.length) deliveredByNo.set(m[1], paths);
      }
    }
  }
  const answerNos = new Set();
  for (const a of r['HW-answer']) {
    for (const x of a.facts?.answers ?? []) {
      answerNos.add(String(x.no));
      if (fileMode) {
        // 文件目标：工人交内容源（path），交付件由协调渲染。二进制不能按 utf8 trim 判空。
        const sp = x.path;
        if (!sp || !existsSync(sp) || !readFileSync(sp, 'utf8').trim()) hard.push(`C5 空答案源：题 ${x.no} 的可读源缺失或为空（${sp}）`);
        const claimed = deliveredByNo.get(String(x.no)) ?? [];
        let ok = 0;
        for (const f of claimed) { try { if (statSync(f).size > 0) ok++; } catch { /* 缺失按 0 计 */ } }
        if (claimed.length) {
          // 汇总已声明成品：逐个核存在且非空（合并交付时多题可指向同一个总成品）
          if (!ok) hard.push(`C5 空成品：题 ${x.no} 汇总声明的成品缺失或为空（${claimed.join('、')}）`);
        } else {
          // 汇总没声明：退回按题号目录判
          const dlDir = join(runDir, '交付', String(x.no));
          let files = [];
          try { files = readdirSync(dlDir, { withFileTypes: true }).filter((e) => e.isFile()); } catch { files = []; }
          let nonEmpty = 0;
          for (const e of files) { try { if (statSync(join(dlDir, e.name)).size > 0) nonEmpty++; } catch { /* 读不到按 0 计 */ } }
          if (!files.length) hard.push(`C5 缺成品：题 ${x.no} 的交付目录不存在或为空，汇总也没声明成品（${dlDir}）`);
          else if (!nonEmpty) hard.push(`C5 空成品：题 ${x.no} 的交付目录里没有非空文件（${dlDir}）`);
        }
      } else {
        const p = x.path;
        if (!p || !existsSync(p) || !readFileSync(p, 'utf8').trim()) hard.push(`C5 空答案：题 ${x.no} 的答案文件缺失或为空（${p}）`);
      }
    }
  }

  for (const no of wantNos) if (!taskNos.has(no)) hard.push(`C1 漏派：题 ${no} 没有任何题面包`);
  for (const no of taskNos) if (!answerNos.has(no)) hard.push(`C2 漏答：题 ${no} 没有答案回执`);
  // C15 题号漂移：HW-task.items[].no 必须是作业包 questions[].no 的子集。
  // coord persona 写了「no 照抄作业包、不改」，但过去没有机检：Ch5 作业（2026-12-03）coord
  // 从 stem 首行抓教材原题号 7/15/23… 派工，10 题全做两遍、两次填框，墙钟 30m（预算 15m）。
  // 本检查在**收尾**只作证据；真正的省时靠派工前自检（见 coord persona 对应硬条）。
  for (const no of taskNos) if (!wantNos.has(no)) hard.push(`C15 题号漂移：题面包用了作业包里没有的题号 ${no}（应为 ${[...wantNos].join('/')}）——coord 必须从 questions[].no 照抄，不从 stem 首行猜教材号`);

  if (!fileMode) {
    const mapTargets = readMap(map);
    if (mapTargets === null) {
      if (mapCheck) hard.push('C3 缺少填入 map（没有声明要填哪些框）：传 --map <map.txt>，或显式 --no-map-check');
    } else {
      // map 是**输入**证据：端点中途 abort 时 map 仍然全，所以「在不在 map 里」只作 WARN；
      // 真正的写入证据看 C6（答案汇总里的 db=yes）。
      for (const t of boxes.keys()) if (!mapTargets.includes(t)) {
        warn.push(`C3 漏填（map 未声明）：作答框 ${t}（题 ${boxes.get(t).join(',')}）不在填入 map 里`);
      }
      for (const t of mapTargets) if (!boxes.has(t)) hard.push(`C4 多余框：map 里的框 ${t} 不在作业包声明内`);
    }

    // C6 填入成功证据：答案汇总里每框一行 db=yes
    const summaryFile = join(runDir, '答案汇总.md');
    if (existsSync(summaryFile)) {
      // 按行内的「框 N」去重计数：一框多题时汇总可能一题一行，数行会 fail-open（1 框 2 题全填＋另 1 框没填 = 2 行 ≥ 2 框）
      // 只把「以 框 N 开头」的行当数据行：表头/图例行（如「db=yes 表示写入成功」）天然跳过
      const text = readFileSync(summaryFile, 'utf8');
      const okTargets = new Set();
      let dataLines = 0;
      for (const l of text.split('\n')) {
        const m = l.match(/^\s*框\s*(\d+)/);
        if (!m) continue;
        dataLines++;
        if (/db=yes/.test(l)) okTargets.add(m[1]);
      }
      if (!dataLines && /db=yes/.test(text)) hard.push('C6 无法核对：汇总里有 db=yes，但没有任何一行以「框 N」开头');
      if (okTargets.size < boxes.size) hard.push(`C6 填入无成功证据：汇总里 db=yes 的框 ${okTargets.size} 个 < 声明 ${boxes.size} 个`);
    } else {
      warn.push('C6 没有答案汇总.md：无法核「填了没」');
    }
  }
  const summaryFile = join(runDir, '答案汇总.md');

  // C7 并行决策行：**首个非空行**必须是并行决策行（表头占首行、决策写第二行＝静默通过，要抓）
  const ledger = join(runDir, '台账.md');
  const ledgerText = existsSync(ledger) ? readFileSync(ledger, 'utf8') : '';
  const firstLine = ledgerText.split('\n').find((l) => l.trim()) ?? '';
  if (!existsSync(ledger)) warn.push('C7 没有 台账.md：并行决策行缺失');
  else if (!/^\s*并行决策\s*[:：]/.test(firstLine)) warn.push('C7 台账首个非空行不是「并行决策」：并行度不可审计');

  // C13 预算未核：有 budget 就必须有收口行；实际超预算还要有超预算行
  // 台账预算可写成 `budget=45m` 或 `budget=45min`（实测两种都出现过），两个都要认；
  // 只认 `min` 会让 C13/C14 在真实台账上永不命中（台账里都是 `45m`）。
  const budgetM = ledgerText.match(/budget\s*=\s*(\d+)\s*(?:min)?\s*m?\b/i) || ledgerText.match(/budget\s*=\s*(\d+)\s*min/i);
  const budgetNum = budgetM ? Number(budgetM[1]) : 0;
  const closeM = ledgerText.match(/收口\s*[:：]\s*实际\s*(\d+)\s*m\s*\/\s*预算\s*(\d+)\s*m/i);
  // C14 预算未下沉：台账声明了 budget，则每份 HW-task 必须带 budget_time（软约束也要真的传下去）
  if (budgetM) {
    const tasksNoBudget = (r['HW-task'] || []).filter((t) => !(t.facts?.budget_time));
    if (tasksNoBudget.length) {
      warn.push(`C14 预算未下沉：台账有 budget，但 ${tasksNoBudget.length} 份 HW-task 没有 budget_time`);
    }
  }
  if (budgetM && !closeM) warn.push('C13 预算未核对：台账有 budget，但没有「收口: 实际Xm/预算Ym」行');
  else if (closeM) {
    const actual = Number(closeM[1]); const budget = Number(closeM[2]);
    if (actual > budget && !/超预算/.test(ledgerText)) warn.push(`C13 超预算未记录：实际 ${actual}m > 预算 ${budget}m，但没有「超预算」行`);
  }

  // C8 复核结论是否对得上当前答案文件
  // 重派建模：同一题号可能有多份历史 verdict（换工人重解），**只对账最新一份**（verdict 文件
  // mtime 最新者）。历史 verdict 对现行文件报「过期」是假警——第五章作业实测：1b 有自己的
  // c=ok verdict（sha 与现行一致），旧 1/1-R2 两份历史 verdict 把 C8 顶成 HARD、C9 跟着误报。
  // 「最新」判到人头上而不是靠 created_at 字段（历史回执可能缺）：mtime 排序，最后一份是现行结论。
  const sha12 = (p) => { try { return createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12); } catch { return ''; } };
  const pathByNo = new Map();
  for (const a of r['HW-answer']) for (const x of a.facts?.answers ?? []) pathByNo.set(String(x.no), x.path);
  const latestVerdict = new Map();
  for (const v of r['HW-verdict']) {
    const no = String(v.facts?.no ?? '');
    if (!no) continue;
    let mt = 0;
    try { mt = statSync(v._file).mtimeMs; } catch { mt = 0; }
    const prev = latestVerdict.get(no);
    if (!prev || mt >= prev[0]) latestVerdict.set(no, [mt, v]);
  }
  for (const [no, [, v]] of latestVerdict) {
    const want = String(v.facts?.answer_sha ?? '');
    const p = pathByNo.get(no);
    if (!p || !want) continue;
    const got = sha12(p);
    if (got && got !== want) hard.push(`C8 复核结论过期：题 ${no} 的答案文件在复核后被改过（sha ${want} → ${got}）`);
  }

  // C12 漏复核：vc=ok 必须有同题 verdict（「每题必派复核」是硬规则，不能只靠 persona 自述）
  const verdictNos = new Set();
  for (const v of r['HW-verdict']) verdictNos.add(String(v.facts?.no ?? ''));
  for (const a of r['HW-answer']) {
    for (const x of a.facts?.answers ?? []) {
      if (String(x.vc) === 'ok' && !verdictNos.has(String(x.no))) {
        hard.push(`C12 漏复核：题 ${x.no} 报 vc=ok，但没有同题 HW-verdict（每题必派复核）`);
      }
    }
  }

  // C10 完成但无写入证据：status=完成 却缺 答案汇总.md（C6 的 WARN 分支不能替它开脱，否则 C9 失明）
  const hasSummary = existsSync(summaryFile);
  for (const rep of r['HW-report'] ?? []) {
    if (String(rep.facts?.status ?? '') === '完成' && !hasSummary) {
      hard.push('C10 完成但无写入证据：HW-report.status=完成，但缺 <run>/答案汇总.md');
    }
  }

  // C9 报告状态与证据不符：自报「完成」但仍有 HARD 未清（manual 的解释不构成豁免）
  for (const rep of r['HW-report'] ?? []) {
    const st = String(rep.facts?.status ?? '');
    if (st !== '完成') continue;
    const prior = hard.filter((h) => !h.startsWith('C9')).map((h) => h.split(/[：:]/)[0].split(' ')[0]);
    if (prior.length > 0) hard.push(`C9 状态与证据不符：HW-report.status=完成，但仍有 ${prior.length} 条 HARD 未清（${[...new Set(prior)].join(',')}）`);
  }

  // C11 越权：运行目录只许有「解析层裁好的题图」与「工人自己产出的图」
  const IMG = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;
  const walk = (dir, rel = '') => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === '资料') { hard.push(`C11 越权：运行目录里出现 资料/（${r}）——原图不许交给下游`); continue; }
        if (r === '图' || r === '答案/figures' || e.name === 'debug' || e.name === 'tmp') continue;
        walk(join(dir, e.name), r);
      } else if (IMG.test(e.name) && !(r.startsWith('图/') || r.startsWith('答案/figures/') || r.startsWith('交付/'))) {
        hard.push(`C11 越权：图片不在 图/ 或 答案/figures/ 或其交付目录下（${r}）——下游不该读原始照片`);
      }
    }
  };
  walk(runDir);

  return { hard, warn };
}

const isMain = process.argv[1] && process.argv[1].endsWith('hw-reconcile.mjs');
if (isMain) {
  const argv = process.argv.slice(2);
  const paths = [];
  const opts = { mapCheck: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--map') opts.map = argv[++i];
    else if (argv[i] === '--no-map-check') opts.mapCheck = false;
    else paths.push(argv[i]);
  }
  if (!paths.length) {
    console.error('用法: node tools/hw-reconcile.mjs <运行目录> [--map <map.txt>] [--no-map-check]');
    process.exit(2);
  }
  let hardTotal = 0, warnTotal = 0;
  for (const dir of paths) {
    const { hard, warn } = reconcile(dir, opts);
    hardTotal += hard.length; warnTotal += warn.length;
    console.log(`${dir}: HARD ${hard.length} / WARN ${warn.length}`);
    for (const h of hard) console.log(` - ${h}`);
    for (const w of warn) console.log(` ~ ${w}`);
  }
  console.log(`hw-reconcile: HARD ${hardTotal} / WARN ${warnTotal}`);
  process.exit(hardTotal > 0 ? 1 : 0);
}