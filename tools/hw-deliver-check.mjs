#!/usr/bin/env node
// 文件目标「交付形态」只读校验器（生产链门禁与收工取证共用；两处各跑一次，不复用结果）。
// 两个执行点：协调在交付前用它决定能否报完成，且不落它的输出；收工评估对盘上当时的文件重跑取证
//（间隔内成品可能再被改）。只读、无状态，不缓存结果。
//
// 契约：协调在 <run>/交付清单.txt 里逐行声明交付件（相对 run 的路径，`交付/…`）；
// 交付夹必须「有且仅有」这些文件——散图、__pycache__、中间 docx/单题 PDF 一律 HARD。
// 图必须内嵌进 PDF/DOCX，不单独交付（除非题目明确要图片，且清单显式声明）。
// 图两种形态都认（W5）：位图（docx 分支内嵌 PNG）与**矢量**（hw-render 把 .dot 印成路径，
// 位图数为 0 但有绘图对象）——只数位图会把矢量图判成「图没进去」。
//
// WARN 一览：W1 PDF 无文本层 / W2 合并件页数≠单题合计 / W5 图未内嵌 / W6 纯图页·孤行页·空白页
//   / W7 有序列表跨题接续 / W8 md 表格未渲染（管道符）/ W9 .dot 语法错
//   / W10 题面要求「代码附最后」但成品无代码特征 / W11 位图 ppi<150（矢量豁免）
//   / W12 成品字数 vs 答案源字数（>1.12 多出封面说明或重写、<0.88 漏印——只报不拦）。
// 硬门：D0 清单 / D1 交付夹 / D3 空文件 / D5 PDF 页数 / D6 DOCX / D7 清单外 / D8 清单缺 / D9 过程产物。
//
// 用法：node tools/hw-deliver-check.mjs <run目录>
// 输出：HARD n / WARN n + 逐条定位；HARD>0 退出码 1。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const runDir = process.argv[2];
if (!runDir) {
  console.error('用法: node tools/hw-deliver-check.mjs <run目录>');
  process.exit(2);
}
const ABS = resolve(runDir);

const hard = [];
const warn = [];
const H = (code, msg) => hard.push(`${code} ${msg}`);
const W = (code, msg) => warn.push(`${code} ${msg}`);

function readJson(p) { return JSON.parse(readFileSync(p, 'utf8')); }
function findJob(dir) {
  const rd = join(dir, '回执');
  if (!existsSync(rd)) return undefined;
  const f = readdirSync(rd).find((n) => /^HW-job-.*\.json$/.test(n));
  return f ? readJson(join(rd, f)) : undefined;
}
function walkFiles(dir) {
  const out = [];
  const rec = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) rec(p);
      else out.push(p);
    }
  };
  if (existsSync(dir)) rec(dir);
  return out;
}
function pdfPages(p) {
  try {
    const out = execFileSync('pdfinfo', [p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(/^Pages:\s+(\d+)/m);
    return m ? Number(m[1]) : -1;
  } catch { return -1; }
}
function pdfText(p) {
  try { return execFileSync('pdftotext', [p, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return ''; }
}
function pdfImageCount(p) {
  try {
    const out = execFileSync('pdfimages', ['-list', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Math.max(0, out.trim().split('\n').length - 2);
  } catch { return 0; }
}
function docxOk(p) {
  try {
    execFileSync('unzip', ['-t', p], { stdio: ['ignore', 'ignore', 'ignore'] });
    const xml = execFileSync('unzip', ['-p', p, 'word/document.xml'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return xml.length > 200;
  } catch { return false; }
}

const job = findJob(runDir);
if (!job) {
  console.log('HARD 0 / WARN 0（无 HW-job，跳过）');
  process.exit(0);
}
const delivery = job.facts?.delivery ?? job.delivery;
if (delivery !== '文件') {
  console.log('HARD 0 / WARN 0（非文件目标，跳过）');
  process.exit(0);
}

const deliverDir = join(ABS, '交付');

// ── D0 交付清单 ─────────────────────────────────────────────
const manifestPath = join(ABS, '交付清单.txt');
let manifest = [];
if (!existsSync(manifestPath)) {
  H('D0', '缺少 <run>/交付清单.txt（协调必须声明交付集）');
} else {
  manifest = readFileSync(manifestPath, 'utf8')
    .split('\n').map((x) => x.trim())
    .filter((x) => x && !x.startsWith('#'))
    .map((x) => (x.startsWith('/') ? resolve(x) : resolve(ABS, x)));
  if (manifest.length === 0) H('D0', '交付清单.txt 为空');
}
const manifestSet = new Set(manifest);

// ── D1 交付目录 ─────────────────────────────────────────────
if (!existsSync(deliverDir)) H('D1', '没有 交付/ 目录');

// ── D7/D9 交付夹里不许有清单外文件 / 过程产物 ───────────────
const deliveryFiles = existsSync(deliverDir) ? walkFiles(deliverDir) : [];
for (const f of deliveryFiles) {
  const rel = relative(ABS, f);
  const ext = extname(f).toLowerCase();
  if (rel.split(sep).includes('__pycache__') || ext === '.pyc') {
    H('D9', `交付夹含过程产物：${rel}`);
  } else if (!manifestSet.has(f)) {
    H('D7', `清单外文件：${rel}（交付夹只允许被交付文件）`);
  }
}

// ── D8/D3/D5/D6 清单逐项核对 ──────────────────────────────
for (const p of manifest) {
  const rel = relative(ABS, p);
  if (!p.startsWith(deliverDir + sep)) {
    H('D8', `清单路径不在交付夹：${rel}`);
    continue;
  }
  if (!existsSync(p)) { H('D8', `清单声明但不存在：${rel}`); continue; }
  const st = statSync(p);
  if (st.isFile() && st.size === 0) { H('D3', `空文件：${rel}`); continue; }
  const ext = extname(p).toLowerCase();
  if (ext === '.pdf') {
    if (pdfPages(p) < 1) H('D5', `PDF 无有效页数：${rel}`);
    else if (pdfText(p).trim().length < 10) W('W1', `PDF 抽不出文本（可能扫描件）：${rel}`);
  } else if (ext === '.docx') {
    if (!docxOk(p)) H('D6', `DOCX 损坏或正文为空：${rel}`);
  }
}

// ── W2 合并件页数 = 单题件合计（仅 WARN） ──────────────────
const rootPdfs = deliveryFiles.filter((f) => /^交付\/[^/]+\.pdf$/.test(relative(ABS, f)));
const taskPdfs = deliveryFiles.filter((f) => /^交付\/[^/]+\/[^/]+\.pdf$/.test(relative(ABS, f)));
if (rootPdfs.length === 1 && taskPdfs.length > 0) {
  const rootPages = pdfPages(rootPdfs[0]);
  const sum = taskPdfs.reduce((a, f) => a + Math.max(0, pdfPages(f)), 0);
  if (rootPages > 0 && sum > 0 && rootPages !== sum) {
    W('W2', `合并件页数 ${rootPages} ≠ 单题件合计 ${sum}（${relative(ABS, rootPdfs[0])}）`);
  }
}

// ── W6 纯图页 / 孤行页（渲染排版没做）──────────────────────
function pdfPageStats(p) {
  const stats = [];
  let pages = 0;
  try { const o = execFileSync('pdfinfo', [p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); pages = Number((o.match(/^Pages:\s+(\d+)/m) || [])[1] || 0); } catch { return stats; }
  for (let i = 1; i <= pages; i += 1) {
    let chars = 0;
    try { chars = execFileSync('pdftotext', ['-f', String(i), '-l', String(i), p, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s/g, '').length; } catch { chars = 0; }
    let imgs = 0;
    try { imgs = Math.max(0, execFileSync('pdfimages', ['-list', '-f', String(i), '-l', String(i), p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').length - 2); } catch { imgs = 0; }
    stats.push({ page: i, chars, imgs });
  }
  return stats;
}
for (const p of manifest) {
  if (extname(p).toLowerCase() !== '.pdf' || !existsSync(p)) continue;
  const rel = relative(ABS, p);
  const st = pdfPageStats(p);
  const pureFig = st.filter((x) => x.chars <= 2 && x.imgs > 0);
  const orphan = st.filter((x) => x.chars > 0 && x.chars <= 60 && x.imgs === 0);
  const empty = st.filter((x) => x.chars <= 2 && x.imgs === 0);
  if (pureFig.length) W('W6', `${rel} 纯图页（0 字）：p${pureFig.map((x) => x.page).join('/p')}——图应与所属文字、题注同页`);
  if (orphan.length) W('W6', `${rel} 孤行页（≤60 字）：p${orphan.map((x) => x.page).join('/p')}`);
  if (empty.length) W('W6', `${rel} 空白页：p${empty.map((x) => x.page).join('/p')}`);
}

// ── W7 有序列表编号跨题接续（python-docx「List Number」样式全文档共用一个计数器）──
// 现象：题5 的 md 源写 1./2./3.，渲染后变成 5./6./7.——接着上一题的列表往下数。
// 判据（收紧，防误报）：两条相邻列表项序号恰好 +1、中间夹着**新题/新节标题**，
// 且该标题之后的**下一段列表从 1 重新开始**（说明它本应是新列表，却被接续了）。
// 反例（不算）：`题3` 标题后写 `3. 解：…`——这是「题号+解」，本身就是 3，不是接续。
for (const p of manifest) {
  if (extname(p).toLowerCase() !== '.pdf' || !existsSync(p)) continue;
  let text = '';
  try { text = pdfText(p); } catch { continue; }
  const rel = relative(ABS, p);
  const lines = text.split('\n');
  const items = [];
  lines.forEach((ln, i) => {
    const m = ln.match(/^\s*(\d+)\.\s+\S/);
    if (m) items.push({ idx: i, n: Number(m[1]), text: ln.trim() });
  });
  const bad = [];
  for (let k = 1; k < items.length; k += 1) {
    const prev = items[k - 1]; const cur = items[k];
    if (cur.n !== prev.n + 1) continue;
    const between = lines.slice(prev.idx + 1, cur.idx);
    const titleIdx = between.findIndex((x) => /^\s*(题\s*[0-9０-９]+|[一二三四五六七八九十]+、|##|第[一二三四五六七八九十0-9]+[节题章])/.test(x));
    if (titleIdx < 0) continue;
    // 标题后到本项之间若还有别的列表项，说明是同一列表跨标题（正常），不算
    const afterTitle = between.slice(titleIdx + 1);
    if (afterTitle.some((x) => /^\s*\d+\.\s+\S/.test(x))) continue;
    // 本项序号必须明显「接着上一题的数」而不是本节的序号：本节从 1 起才是正常的
    // 判据：本项序号 > 该标题行里出现的题号（说明它不是「题号+解」这种自洽写法）
    const title = between[titleIdx];
    const qno = (title.match(/题\s*([0-9０-９]+)/) || [])[1];
    if (qno !== undefined && Number(qno) === cur.n) continue; // 「题3」+「3. 解」→ 自洽，不算
    bad.push(`${prev.n}→${cur.n}`);
  }
  if (bad.length) {
    W('W7', `${rel} 有序列表编号跨题接续（${bad.join('、')}）——两条不同列表被共用一个计数器，编号未重置`);
  }
}

// ── W10 交付件 vs 题面要求（「代码附在报告最后」这类硬要求）──────
// 判据来源：HW-job 的 questions[].stem 里出现「附在…最后 / 附上代码 / 附代码」等要求，
// 但交付 PDF 全文 0 处 def/class/import → 附录代码缺失。
{
  const jobPath = join(ABS, '回执');
  let stems = '';
  if (existsSync(jobPath)) {
    const jf = readdirSync(jobPath).find((n) => /^HW-job-.*\.json$/.test(n));
    if (jf) {
      try {
        const jj = JSON.parse(readFileSync(join(jobPath, jf), 'utf8'));
        stems = (jj.facts?.questions ?? []).map((q) => q.stem || '').join('\n');
      } catch { stems = ''; }
    }
  }
  const wantsCode = /代码(附|放|粘贴).{0,8}(最后|末尾|后面)|附(上|在).{0,6}代码|将.{0,6}代码.{0,6}附/.test(stems);
  if (wantsCode) {
    const pdfs = manifest.filter((p) => extname(p).toLowerCase() === '.pdf' && existsSync(p));
    for (const p of pdfs) {
      let text = '';
      try { text = pdfText(p); } catch { continue; }
      const codeLines = (text.match(/^\s*(def |class |import |from \w+ import |function |public |private |#include)/gm) || []).length;
      if (codeLines < 5) {
        W('W10', `${relative(ABS, p)} 题面要求「代码附在最后」，但全文仅 ${codeLines} 行代码特征——附录代码缺失或未随成品交付`);
      }
    }
  }
}

// ── W8 md 表格未渲染（PDF 里出现原始管道符）──────────────
// 现象：答案源里写了 `| 运算 | 段1 | ...`，渲染器不认 md 表格，把管道符原样印进 PDF。
// 判据：PDF 文本里出现「以 | 开头、含 ≥2 个 |」的行。
for (const p of manifest) {
  if (extname(p).toLowerCase() !== '.pdf' || !existsSync(p)) continue;
  let text = '';
  try { text = pdfText(p); } catch { continue; }
  const rel = relative(ABS, p);
  const pipeLines = text.split('\n').filter((ln) => /^\s*\|.*\|/.test(ln) && (ln.match(/\|/g) || []).length >= 2);
  if (pipeLines.length) {
    W('W8', `${rel} md 表格未渲染：出现 ${pipeLines.length} 行原始管道符（如「${pipeLines[0].trim().slice(0, 40)}…」）——协调必须把 md 表格排成真表格`);
  }
}

// ── W9 图源码语法（工人交的 .dot 必须能编译）─────────────
{
  const figDir = join(ABS, '答案', 'figures');
  if (existsSync(figDir)) {
    for (const n of readdirSync(figDir).filter((x) => x.endsWith('.dot'))) {
      const f = join(figDir, n);
      try {
        execFileSync('dot', ['-Tsvg', f, '-o', '/dev/null'], { stdio: ['ignore', 'ignore', 'pipe'] });
      } catch (e) {
        W('W9', `图源码语法错误：答案/figures/${n}（${String(e.stderr || '').trim().split('\n')[0].slice(0, 80)}）`);
      }
    }
  }
}

// ── W5 答案引用图但交付 PDF 未内嵌图 ──────────────────────
// 两种出图形态都要认：位图（docx 路径内嵌 PNG）与**矢量**（hw-render 把 .dot 印成路径，
// 位图数为 0 但有绘图对象）。只数位图会把矢量图判成「图没进去」，是假警。
function pdfDrawings(p) {
  try {
    const out = execFileSync('python3', ['-c',
      'import sys,fitz;d=fitz.open(sys.argv[1]);print(sum(len(pg.get_drawings()) for pg in d))', p],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const n = Number(out.trim());
    return Number.isFinite(n) ? n : -1;
  } catch { return -1; } // 没有 pymupdf → 未知，不判（别假警）
}
const answerDir = join(ABS, '答案');
const mdFiles = existsSync(answerDir) ? readdirSync(answerDir).filter((n) => n.endsWith('.md')) : [];
const figDir = join(answerDir, 'figures');
const dotFiles = existsSync(figDir) ? readdirSync(figDir).filter((n) => n.toLowerCase().endsWith('.dot')) : [];
const anyFigRef = dotFiles.length > 0 || mdFiles.some((n) => readFileSync(join(answerDir, n), 'utf8').includes('!['));
const pdfs = deliveryFiles.filter((f) => extname(f).toLowerCase() === '.pdf');
const totalImgs = pdfs.reduce((a, f) => a + pdfImageCount(f), 0);
const totalDraw = pdfs.reduce((a, f) => { const n = pdfDrawings(f); return a + (n < 0 ? 0 : n); }, 0);
const drawKnown = pdfs.every((f) => pdfDrawings(f) >= 0);
if (anyFigRef && totalImgs === 0 && drawKnown && totalDraw === 0) {
  W('W5', `答案有图（${dotFiles.length} 份 .dot），但交付 PDF 既无位图也无绘图对象（图未内嵌？）`);
}

// ── W11 图分辨率：位图 ppi 太低＝印出来发虚 ────────────────
// 只判位图；矢量图（hw-render 路径）无 ppi 概念，天然清晰，不判。
for (const p of pdfs) {
  let out = '';
  try { out = execFileSync('pdfimages', ['-list', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { continue; }
  const rows = out.trim().split('\n').slice(2);
  const low = [];
  for (const row of rows) {
    const t = row.trim().split(/\s+/);
    if (t.length < 14 || t[2] === 'smask') continue; // 列：page num type w h color comp bpc enc interp obj id x-ppi y-ppi …
    const xppi = Number(t[12]); const yppi = Number(t[13]);
    if (Number.isFinite(xppi) && xppi > 0 && Math.min(xppi, Number.isFinite(yppi) && yppi > 0 ? yppi : xppi) < 150) {
      low.push(`p${t[0]} ${t[3]}×${t[4]}px @ ${xppi}ppi`);
    }
  }
  if (low.length) {
    W('W11', `${relative(ABS, p)} 位图分辨率不足 150ppi（${low.slice(0, 3).join('、')}${low.length > 3 ? ` 等 ${low.length} 处` : ''}）——图会发虚；出图改 -Tpng -Gdpi=240 或走 hw-render 出矢量`);
  }
}

// ── W12 内容保真：成品字数≈答案源字数（多＝加了封面/目录/说明，少＝漏印）──
// 为什么要有这条：渲染能力越强，「顺手加封面/目录/说明、把答案重写一遍」越容易。
// 为什么不用逐行/逐片段比：图插在正文中间、表格单元格会被重排，行序必然对不上（实测假警 19%/27%）。
// 字数比这种整体量对重排免疫，对「整段新增/整段丢失」敏感。**只报不拦**，人看一眼即可。
// 归一：去所有空白 + 去 markdown 记法（| # * ` > -）——管道符在 md 里占字数、在成品里不占。
function norm(s) { return s.replace(/\s+/g, '').replace(/[|#*`>\-]+/g, ''); }
function dotLabels(dir) {
  if (!existsSync(dir)) return '';
  return readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.dot'))
    .map((n) => (readFileSync(join(dir, n), 'utf8').match(/label\s*=\s*"([^"]*)"/g) || [])
      .map((x) => x.replace(/^label\s*=\s*"/, '').replace(/"$/, '')).join(''))
    .join('');
}
const srcText = norm(mdFiles.map((n) => readFileSync(join(answerDir, n), 'utf8')).join('') + dotLabels(figDir));
if (srcText.length >= 200) {
  for (const p of pdfs) {
    let text = '';
    try { text = pdfText(p); } catch { continue; }
    const P = norm(text);
    if (P.length < 20) continue; // 再短就是空壳/扫描件，W1 已管
    const ratio = P.length / srcText.length;
    if (ratio > 1.12) {
      // 找一行「成品有、答案源没有」的长文本当证据（封面/目录/说明通常整行都是新的）
      const bad = text.split('\n').map((x) => x.trim()).filter((x) => x.length >= 12)
        .find((x) => !srcText.includes(norm(x).slice(0, 12)));
      W('W12', `${relative(ABS, p)} 成品字数比答案源多 ${(100 * (ratio - 1)).toFixed(0)}%${bad ? `（如「${bad.slice(0, 40)}」）` : ''}——交付只转印不重写/不加封面目录说明`);
    } else if (ratio < 0.88) {
      W('W12', `${relative(ABS, p)} 成品字数比答案源少 ${(100 * (1 - ratio)).toFixed(0)}%——有内容没进成品（漏印）`);
    }
  }
}

for (const x of hard) console.log(`  HARD ${x}`);
for (const x of warn) console.log(`  WARN ${x}`);
console.log(`hw-deliver-check: HARD ${hard.length} / WARN ${warn.length}`);
process.exit(hard.length > 0 ? 1 : 0);