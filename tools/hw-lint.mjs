#!/usr/bin/env node
// 作业线「答案形态」校验器（F 轴，debug-free）：判一份或一目录答案文件能不能进作答框。
// 用法：node tools/hw-lint.mjs <文件|目录...> [--type 选择|判断|填空|简答|计算|编程] [--no 题号]
// 退出码：HARD>0 → 1（不可交付）；只有 WARN → 0。
// 目标范围：网页与文件目标都在交答案前跑（判的是答案源文件）；文件目标的成品形态另由
// hw-deliver-check 在出件后判。形态由**题面**声明、不由目标决定：题面明写报告/附码（含「代码附在
// 报告末尾」）时加 `--shape 报告`——放行 Markdown 与简答行数上限（R6/R7），题号、内部任务号、
// 元注释等其余规则照判；默认 `--shape 文本` 保持入框纯文本口径。
//
// 规则一览（编号唯一，新增只追加；本头注是唯一真相——persona 与文档不枚举条数）：
//   R1 HARD 首行缺题号前缀
//   R2 HARD 题号与派发所定 `--no` 不符
//   R3 HARD 内部任务号（T<数字>/Q<数字>）当题号或出现在行首
//   R4 HARD 双题号（首行一个题号后面紧接另一个题号）
//   R5 HARD 元注释/旁注（说明：/注：/变形：/提示：/口径：…）
//   R6 HARD Markdown 语法（标题/列表/表格/围栏/加粗/行内代码）——编程题豁免标题与列表；`--shape 报告` 整条豁免
//   R7 HARD 简答超过 3 行（只在 `--type 简答` 且 `--shape 文本` 时判）
//   R8 WARN 一文件疑似多题（≥2 行以**不同**题号开头；多步答案的 1./2./3. 不误报）
//   R9 WARN 全角 ASCII 字符与上下标字符（易错位/粘错）
//
// 分线纪律：本文件只服务作业线；资料线成品校验在 skills/cs-review-check/check.mjs，两者互不引用。

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const QNO_RE = /^\s*(\d+(?:[.．]\d+)*)\s*(?:[（(]\s*(\d{1,2})\s*[)）])?\s*[.、:：]?\s+/;
const QNO_ANY = /^\s*(\d+(?:[.．]\d+)*)\s*[.、:：]\s+/;
const TASKNO_RE = /^\s*[TQ]\d+\b/;
const NOTE_RE = /^\s*(说明|注|注释|备注|变形|提示|口径|补充|旁注)\s*[:：]/;
const FULLWIDTH_RE = /[Ａ-Ｚａ-ｚ０-９]/;
const SUPERSUB_RE = /[²³¹⁰-₉]/;

function normNo(s) {
  return String(s || '').trim()
    .replace(/\s+/g, '')          // 「2.19 (2)」这种题干写法与「2.19(2)」等价
    .replace(/[．]/g, '.')
    .replace(/[（]/g, '(').replace(/[）]/g, ')')
    .replace(/[.、:：]+$/, '');
}

// 题号可能带小问括号（2.19(2) / 2.19 (2) / 2.19（2）），QNO_RE 只吃到 2.19，要把紧随的括号补上
function extractNo(head) {
  const m = head.match(QNO_RE);
  if (!m) return null;
  return { no: m[1] + (m[2] ? `(${m[2]})` : ''), len: m[0].length };
}

function lintFile(file, { type, no, shape }) {
  const isReport = shape === '报告';
  const hard = [];
  const warn = [];
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split('\n').map((l) => l.replace(/\s+$/, ''));
  const nonEmpty = lines.filter((l) => l.trim().length);
  const head = nonEmpty[0] || '';
  const isCode = type === '编程';

  // R1 首行题号前缀
  const headNo = extractNo(head);
  if (!headNo) hard.push(`R1 首行缺题号前缀：「${head.slice(0, 40)}」`);
  else {
    const got = normNo(headNo.no);
    // R2 题号与派发所定不符
    if (no && normNo(no) !== got) hard.push(`R2 题号=${got} 与派发所定 ${no} 不符`);
    // R4 双题号：剥掉第一个题号（含小问括号）后，紧跟的仍是题号
    const rest = head.slice(headNo.len).trim();
    if (QNO_ANY.test(rest)) hard.push(`R4 出现双题号（首行剥掉题号后仍以题号开头）`);
  }
  // R3 内部任务号
  if (TASKNO_RE.test(head)) hard.push('R3 首行用内部任务号当题号（T<n>/Q<n>）');
  lines.forEach((l, i) => { if (i > 0 && TASKNO_RE.test(l)) hard.push(`R3 第 ${i + 1} 行出现内部任务号`); });

  // R5 元注释
  lines.forEach((l, i) => { if (NOTE_RE.test(l)) hard.push(`R5 第 ${i + 1} 行是元注释/旁注：「${l.trim().slice(0, 30)}」`); });

  // R6 Markdown（报告形态按题面要求放行 Markdown）
  if (!isReport) lines.forEach((l, i) => {
    if (!isCode && /^\s*#{1,6}\s+/.test(l)) hard.push(`R6 第 ${i + 1} 行是 Markdown 标题`);
    if (!isCode && /^\s*[-*]\s+/.test(l)) hard.push(`R6 第 ${i + 1} 行是 Markdown 列表`);
    if (/^\s*```/.test(l)) hard.push(`R6 第 ${i + 1} 行是代码围栏`);
    if (/^\s*\|.*\|\s*$/.test(l)) hard.push(`R6 第 ${i + 1} 行是 Markdown 表格`);
    if (/\*\*[^*\n]+\*\*/.test(l)) hard.push(`R6 第 ${i + 1} 行用了加粗`);
    if (/`[^`\n]+`/.test(l)) hard.push(`R6 第 ${i + 1} 行用了行内代码`);
  });

  // R7 简答行数（报告形态不按入框纯文本计行）
  if (!isReport && type === '简答' && nonEmpty.length > 3) hard.push(`R7 简答 ${nonEmpty.length} 行 > 3`);

  // R8 疑似一文件多题：只在「题号互不相同」时报（多步答案 1./2./3. 是步骤号，不是题号）
  const headNos = nonEmpty.map((l) => normNo((l.match(QNO_ANY) || [])[1] || '')).filter(Boolean);
  const uniq = [...new Set(headNos)];
  // 只在「没声明题号」时提示（目录模式/抽查）；声明了 --no 的文件里，多数字是步骤号，不去打扰
  if (!no && uniq.length >= 2) warn.push(`R8 一文件出现 ${uniq.length} 个不同题号（${uniq.join('/')}）——应一题一文件；若确是多步答案的步骤号，忽略本条`);

  // R9 全角/上下标
  lines.forEach((l, i) => {
    if (FULLWIDTH_RE.test(l)) warn.push(`R9 第 ${i + 1} 行含全角字母/数字`);
    if (SUPERSUB_RE.test(l)) warn.push(`R9 第 ${i + 1} 行含上下标字符`);
  });

  return { file, hard, warn };
}

function expand(paths) {
  const out = [];
  for (const p of paths) {
    try {
      if (statSync(p).isDirectory()) {
        for (const e of readdirSync(p)) if (/\.md$/i.test(e)) out.push(join(p, e));
      } else out.push(p);
    } catch { out.push(p); }
  }
  return out;
}

const argv = process.argv.slice(2);
const paths = [];
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--type') opts.type = argv[++i];
  else if (argv[i] === '--no') opts.no = argv[++i];
  else if (argv[i] === '--shape') opts.shape = argv[++i];
  else paths.push(argv[i]);
}
if (!paths.length) {
  console.error('用法: node tools/hw-lint.mjs <文件|目录...> [--type <型>] [--no <题号>] [--shape 文本|报告]');
  process.exit(2);
}

let hardTotal = 0, warnTotal = 0, n = 0;
for (const f of expand(paths)) {
  let r;
  try { r = lintFile(f, opts); } catch (e) { console.log(`${f}: 读不到（${e.code || 'ERROR'}）`); hardTotal++; continue; }
  n++;
  hardTotal += r.hard.length; warnTotal += r.warn.length;
  if (!r.hard.length && !r.warn.length) { console.log(`${f}: OK`); continue; }
  console.log(`${f}: HARD ${r.hard.length} / WARN ${r.warn.length}`);
  for (const h of r.hard) console.log(` - ${h}`);
  for (const w of r.warn) console.log(` ~ ${w}`);
}
console.log(`hw-lint: HARD ${hardTotal} / WARN ${warnTotal}（文件 ${n}）`);
process.exit(hardTotal > 0 ? 1 : 0);