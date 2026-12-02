#!/usr/bin/env node
// 作业线「文件目标」的唯一渲染器：答案源 md（+ 工人交的 .dot 图）→ 交付 PDF。
//
// 为什么是脚本而不是让协调自己写 HTML/CSS：**能力提升必须耦合「自由度收回」**。
// chromium 能把图印成矢量、把 md 表格排成真表格、把 CJK 字体嵌进去——这些都是保真度；
// 但同一套能力也能一行 CSS 加封面/页眉/颜色/花边框。模板固定在这里，协调只选「哪几份 md、哪张图」，
// 写不出装饰。成品内容因此恒等于答案源内容（W12 机检双向比对）。
//
// 用法：
//   node tools/hw-render.mjs --out <交付/x.pdf> --md <答案源.md> [--md <另一份.md> …]
//                            [--figures <run>/答案/figures] [--title <标题>] [--keep-html]
//   --md 可重复：多份＝多任务合并件，**每份从新页开始**（顺序即给出的顺序）。
//   --figures 缺省＝<第一份 md 的目录>/figures；该目录下的 *.dot 按文件名里的图号
//   （`q<题号>.dot` / `q<题号>-<序号>.dot`）插到**正文首次引用「图<图号>」的段落之后**，
//   正文没有引用就追加到该任务末尾（并在 stderr 报一句，那是协调漏写引用）。
//
// 输出：<out> PDF；stderr 只放「图没被引用」「dot 语法错」这类事实；退出码 0=出件，1=失败。
//
// 版面（固定，不可由调用方覆盖）：A4 / 20mm 边距 / 正文思源宋体 11pt 行高 1.6 /
// 标题思源黑体 / 代码 DejaVu Sans Mono 9.5pt / 表格 1px 黑框 / 图居中、矢量内嵌、
// **无封面、无页眉页脚、无页码、无颜色**。
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const arg = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
const has = (k) => argv.includes(k);
const mdList = [];
for (let i = 0; i < argv.length; i += 1) if (argv[i] === '--md') mdList.push(argv[i + 1]);
const out = arg('--out');
const title = arg('--title') || '';
const keepHtml = has('--keep-html');

if (!out || mdList.length === 0) {
  console.error('用法: node tools/hw-render.mjs --out <交付/x.pdf> --md <答案源.md> [--md …] [--figures <dir>] [--title <t>] [--keep-html]');
  process.exit(2);
}
for (const m of mdList) {
  if (!existsSync(m)) { console.error(`hw-render: 答案源不存在：${m}`); process.exit(1); }
}

const figDir = arg('--figures', join(dirname(mdList[0]), 'figures'));
const OUT = resolve(out);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── 图：文件名 → 图号 ────────────────────────────────────────
function figureNumber(file) {
  const m = basename(file).match(/^q([0-9]+(?:-[0-9]+)?)/i);
  return m ? m[1] : null;
}
let figures = [];
if (existsSync(figDir)) {
  figures = readdirSync(figDir)
    .filter((n) => n.toLowerCase().endsWith('.dot'))
    .sort()
    .map((n) => ({ file: join(figDir, n), no: figureNumber(n), svg: null, used: false }));
}
function renderSvg(f) {
  if (f.svg) return f.svg;
  try {
    const svg = execFileSync('dot', ['-Tsvg', f.file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const m = svg.match(/<svg[\s\S]*<\/svg>/);
    if (!m) throw new Error('dot 没输出 <svg>');
    // 去掉 xlink 命名空间声明冲突：chromium 内联时只保留一个
    f.svg = m[0].replace(/\s*<\?xml[^>]*\?>/g, '');
    return f.svg;
  } catch (e) {
    console.error(`hw-render: dot 语法错误 ${basename(f.file)}：${String(e.stderr || e.message).trim().split('\n')[0]}`);
    process.exitCode = 1;
    return `<p class="badfig">［图源码无法编译：${esc(basename(f.file))}］</p>`;
  }
}

// ── 空格对齐块（时空图 / 流水线图）────────────────────────────
// 工人若用等宽空格手绘对齐表（流水时空图这类），段落渲染必然塌成标题+一串名字。
// 判据要**够狠才不误吃中文正文**：连续 ≥3 行、每行 ≤200 字、行内空格 ≥8 个、
// 去掉空格后含 ≤12 字的中文段（正文句子里几乎不可能出现「长度≤12的纯中文段」）。
// 认了就按字符格重排成真表格；对齐不准也不影响——**格位由字符数决定，不靠空格数**。
const PRINT_WIDTH = 2; // 等宽字体里一个全角字占两格
function charWidth(ch) { return /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? PRINT_WIDTH : 1; }
function displayCol(s, idx) { let w = 0; for (let k = 0; k < idx; k += 1) w += charWidth(s[k]); return w; }
function isAlignedRow(ln) {
  const spaces = (ln.match(/ /g) || []).length;
  if (spaces < 8) return false;
  const cjk = ln.replace(/[^\u4e00-\u9fff]/g, '');
  if (cjk.length === 0) return false;
  if (ln.length > 200) return false;
  return cjk.replace(/([\u4e00-\u9fff]+)/g, (m) => (m.length <= 12 ? '' : m)) === '';
}
// 列边界：每行里「空格段之前」的 token（及其显示列），按列位置聚类成列槽
function columnsOf(rows) {
  const starts = [];
  for (const r of rows) {
    for (const m of r.matchAll(/\S+/g)) starts.push(displayCol(r, m.index));
  }
  starts.sort((a, b) => a - b);
  const cols = [];
  for (const x of starts) if (!cols.length || x - cols[cols.length - 1] > 1) cols.push(x);
  return cols;
}
function alignedToTable(rows) {
  const cols = columnsOf(rows);
  const grid = rows.map((r) => {
    const cells = cols.map(() => '');
    for (const m of r.matchAll(/\S+/g)) {
      const c = displayCol(r, m.index);
      let k = 0;
      for (let j = 0; j < cols.length; j += 1) if (c >= cols[j]) k = j;
      cells[k] += m[0];
    }
    return cells;
  });
  return grid;
}
function parseAlignedBlock(lines, i) {
  if (!isAlignedRow(lines[i]) || !isAlignedRow(lines[i + 1] || '') || !isAlignedRow(lines[i + 2] || '')) return null;
  const rows = [];
  while (i < lines.length && isAlignedRow(lines[i])) { rows.push(lines[i].replace(/\s+$/, '')); i += 1; }
  if (rows.length < 3) return null;
  if (columnsOf(rows).length < 3) return null; // 两列不像表格，像「时刻：数据」这种行内列表
  return { rows, next: i };
}

// ── md → HTML（只认题目实际会用到的那几种子集）──────────────
// 认：`# 标题` / `## 标题` / 空行分段 / `1. 项` 有序列表 / ``` 代码块 /
//     `| a | b |` 表格 / `---` 分隔。其余原样当段落——**不解析行内强调、链接、图片语法**，
//     因为工人交的是无格式纯文本，出现 md 标记本身就该当正文印出来（W8/W12 会报）。
function mdToBlocks(md) {
  const lines = md.split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i];
    if (/^\s*$/.test(ln)) { i += 1; continue; }
    const fence = ln.match(/^\s*```/);
    if (fence) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i += 1; }
      i += 1;
      blocks.push({ t: 'code', text: buf.join('\n') });
      continue;
    }
    const h = ln.match(/^(#{1,3})\s+(.*)$/);
    if (h) { blocks.push({ t: 'h', level: h[1].length, text: h[2] }); i += 1; continue; }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(ln)) { blocks.push({ t: 'hr' }); i += 1; continue; }
    if (/^\s*\|.*\|\s*$/.test(ln)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) rows.push(cells);
        i += 1;
      }
      blocks.push({ t: 'table', rows });
      continue;
    }
    if (/^\s*\d+[.)]\s+\S/.test(ln)) {
      const items = [];
      let start = null;
      while (i < lines.length && /^\s*\d+[.)]\s+\S/.test(lines[i])) {
        const m = lines[i].match(/^\s*(\d+)[.)]\s+\S/);
        if (start === null && m) start = Number(m[1]);
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i += 1;
      }
      // start＝原始首个序号：md 的列表序号是作者写死的（题号前缀「7. a.」、跨行续数），
      // 从 1 重编号会把 q7 的「7.」印成「1.」（2026-11-27 第八次作业 P1 实翻）。
      blocks.push({ t: 'ol', items, start: start || 1 });
      continue;
    }
    const aligned = parseAlignedBlock(lines, i);
    if (aligned) {
      const grid = alignedToTable(aligned.rows);
      blocks.push({ t: 'aligned', rows: grid, cols: grid[0].length });
      i = aligned.next;
      continue;
    }
    // 段落：吃到空行 / 块级语法为止（续行直接接上，句间不补空格是中文的常态）
    const buf = [ln.trim()];
    i += 1;
    while (i < lines.length && !/^\s*$/.test(lines[i])
      && !/^\s*```/.test(lines[i]) && !/^\s*#{1,3}\s+/.test(lines[i])
      && !/^\s*\|.*\|\s*$/.test(lines[i]) && !/^\s*\d+[.)]\s+\S/.test(lines[i])
      && !/^\s*(-{3,}|\*{3,})\s*$/.test(lines[i])
      && !parseAlignedBlock(lines, i)) {
      buf.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ t: 'p', text: buf.join('\n') });
  }
  return blocks;
}

function blocksToHtml(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.t === 'h') out.push(`<h${b.level}>${esc(b.text)}</h${b.level}>`);
    else if (b.t === 'code') out.push(`<pre class="${b.text.split('\n').length <= 40 ? 'short' : ''}"><code>${esc(b.text)}</code></pre>`);
    else if (b.t === 'hr') out.push('<hr>');
    else if (b.t === 'ol') out.push(`<ol start="${b.start}">${b.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>`);
    else if (b.t === 'aligned') {
      const [head, ...body] = b.rows;
      // 列宽固定 13.4mm（＝13 列刚好铺满版心）：同一张时空图拆成两段时段时，两半的格子等宽
      const wmm = Math.min(174, (b.cols || (head || []).length) * 13.4);
      out.push(`<table class="aligned" style="width:${wmm}mm"><thead><tr>`
        + (head || []).map((c) => `<th>${esc(c)}</th>`).join('')
        + '</tr></thead><tbody>'
        + body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
        + '</tbody></table>');
    }
    else if (b.t === 'table') {
      const [head, ...body] = b.rows;
      out.push('<table><thead><tr>'
        + (head || []).map((c) => `<th>${esc(c)}</th>`).join('')
        + '</tr></thead><tbody>'
        + body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')
        + '</tbody></table>');
    } else out.push(`<p>${esc(b.text).replace(/\n/g, '<br>')}</p>`);
  }
  return out;
}

// 图的归属：`q<题号>-<序号>.dot` 的题号段决定它属于哪一份 md（md 首行题号），
// 归属定的图只在该任务里找「图<题号>-<序号>」引用；找不到就追加到该任务末尾。
// 一份 md 只放自己那几张——不按顺序猜、也不许一张图在相邻任务里各印一次。
function taskNumberOf(md) {
  const first = md.split('\n').map((x) => x.trim()).find(Boolean) || '';
  const m = first.match(/^(\d+(?:[.\-]\d+)*)/);
  return m ? m[1].split(/[.\-]/)[0] : null;
}
function placeFigures(blocks, fignums, mine) {
  const html = blocksToHtml(blocks);
  for (const f of mine) {
    const fig = `<figure>${renderSvg(f)}</figure>`;
    let placed = false;
    if (f.no) {
      const re = new RegExp(`图\\s*${f.no.replace('-', '\\s*[-－]\\s*')}(?![0-9])`);
      for (let k = 0; k < html.length; k += 1) {
        if (fignums.has(k)) continue;
        if (re.test(html[k].replace(/<[^>]+>/g, ''))) { fignums.add(k); html.splice(k + 1, 0, fig); placed = true; break; }
      }
    }
    if (!placed) {
      html.push(fig);
      console.error(`hw-render: 图 ${basename(f.file)} 在正文里没有「图${f.no ?? '?'}」引用——已追加到任务末尾（协调应补题注引用）`);
    }
  }
  return html;
}

const CSS = `
@page { size: A4; margin: 20mm 18mm }
html { color: #000; background: #fff }
body { font-family: "Source Han Serif CN","思源宋体 CN","Noto Serif CJK SC",serif;
       font-size: 11pt; line-height: 1.65; margin: 0; text-align: justify }
h1,h2,h3 { font-family: "Source Han Sans CN","思源黑体 CN",sans-serif; font-weight: 600;
           line-height: 1.35; margin: 16pt 0 8pt }
h1 { font-size: 15pt } h2 { font-size: 13pt } h3 { font-size: 12pt }
p { margin: 0 0 7pt }
ol { margin: 0 0 7pt; padding-left: 2em }
li { margin: 0 0 3pt }
pre { margin: 0 0 8pt; padding: 0 }
pre code { font-family: "DejaVu Sans Mono",monospace; font-size: 9.5pt; line-height: 1.45;
           white-space: pre-wrap; word-break: break-all }
/* 代码块允许跨页：page-break-inside avoid 会让长代码被整块推到下一页，
   留下半页空白（博弈报告附录实测：标题压在 p3 末行、代码整段跳到 p4）。
   只对短块（短代码类）避免内部断页，长块正常分页。 */
pre.short { page-break-inside: avoid }
table { border-collapse: collapse; margin: 0 0 8pt; page-break-inside: avoid }
table.aligned { margin: 0 0 8pt; table-layout: fixed; }
table.aligned th, table.aligned td { border: 0.6pt solid #000; padding: 2pt 0; text-align: center;
  font-family: "DejaVu Sans Mono",monospace; font-size: 9pt; overflow-wrap: anywhere; }
th, td { border: 0.6pt solid #000; padding: 3pt 5pt; text-align: center; font-size: 10pt }
figure { margin: 8pt 0 10pt; text-align: center; page-break-inside: avoid }
figure svg { max-width: 100%; height: auto }
.badfig { color: #000; border: 0.6pt dashed #000; padding: 6pt }
hr { border: 0; border-top: 0.6pt solid #000; margin: 10pt 0 }
.task + .task { break-before: page }
`;

const parts = [];
const fignums = new Set();
// 先算每份 md 的题号，再把图按题号段派给对应任务；没有归属的图（题号对不上）派给最后一份并报一句
const taskNos = mdList.map((m) => taskNumberOf(readFileSync(m, 'utf8')));
const byTask = mdList.map(() => []);
for (const f of figures) {
  const lead = f.no ? f.no.split('-')[0] : null;
  const idx = taskNos.findIndex((n) => n !== null && n === lead);
  byTask[idx >= 0 ? idx : mdList.length - 1].push(f);
  if (idx < 0) console.error(`hw-render: 图 ${basename(f.file)} 的题号对不上任何答案源（题号 ${lead ?? '?'}）——按最后一份处理`);
}
mdList.forEach((m, idx) => {
  let raw = readFileSync(m, 'utf8').replace(/\r\n/g, '\n');
  // 首行题号前缀是 worker 的路由标识（写入答案源供网页入框用），成品 PDF 里不该出现。
  // 单份 md ＝ 一任务一成品 → 剥掉（`1 五子棋…` → `五子棋…`，`# 1 五子棋…` → `# 五子棋…`）。
  // 多份 md 合并件 → 保留，题号是各任务的分页标识（第四章作业 5 题合一份 PDF）。
  if (mdList.length === 1) {
    raw = raw.replace(/^(#+\s*)?\d+(?:[.\-]\d+)*\s+/, '$1');
  }
  const blocks = mdToBlocks(raw);
  parts.push(`<section class="task${idx === 0 ? ' first' : ''}">${placeFigures(blocks, fignums, byTask[idx]).join('\n')}</section>`);
});
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">`
  + `<title>${esc(title || basename(out, '.pdf'))}</title><style>${CSS}</style></head>`
  + `<body>${parts.join('\n')}</body></html>`;

const tmp = mkdtempSync(join(tmpdir(), 'hw-render-'));
const htmlPath = join(tmp, 'r.html');
writeFileSync(htmlPath, html, 'utf8');

const CHROME = process.env.HW_RENDER_CHROME || 'chromium';
try {
  execFileSync(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer',
    '--virtual-time-budget=5000', `--print-to-pdf=${OUT}`, `file://${htmlPath}`,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
} catch (e) {
  console.error(`hw-render: chromium 出件失败：${String(e.stderr || e.message).trim().split('\n').slice(-3).join(' | ')}`);
  if (keepHtml) console.error(`hw-render: 调试用 HTML 留在 ${htmlPath}`);
  else rmSync(tmp, { recursive: true, force: true });
  process.exit(1);
}

// ── 出件自检：页数 ≥1 且抽得出文本（不判内容对不对，那是复核的事）──
let pages = 0;
let chars = 0;
try {
  pages = Number((execFileSync('pdfinfo', [OUT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .match(/^Pages:\s+(\d+)/m) || [])[1] || 0);
  chars = execFileSync('pdftotext', [OUT, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s/g, '').length;
} catch { /* 下面统一判 */ }
if (keepHtml) console.error(`hw-render: HTML 留在 ${htmlPath}`); else rmSync(tmp, { recursive: true, force: true });
if (pages < 1 || chars < 10) {
  console.error(`hw-render: 出件异常 pages=${pages} chars=${chars}（${OUT}）`);
  process.exit(1);
}
console.log(`hw-render: ${OUT} pages=${pages} chars=${chars} figures=${figures.length}`);
