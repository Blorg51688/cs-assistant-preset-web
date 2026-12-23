#!/usr/bin/env node
// 开卷线唯一渲染器：手册草稿 md → 打印 HTML → PDF。
//
// 为什么是脚本而不是让编写/协调自己写 HTML：能力提升必须耦合「自由度收回」。
// chromium 能把 CJK 字体嵌进 PDF、按 A4 版心排满——这是保真度；但同一套能力也能
// 一行 CSS 加封面/页眉页脚/页码/颜色。模板固定在这里，调用方只选「哪份草稿、什么纸」，
// 写不出装饰。成品因此只能是草稿的文字，G3 才敢用「禁入词 + 像素彩检」判它。
//
// 用法：
//   node tools/ob-render.mjs --draft <草稿.md> --pdf <out.pdf>
//     [--paper A4] [--margin-mm 6] [--font-size 9] [--html <out.html>] [--title <标题>]
//
// 版面（固定）：@page margin 6mm / 9pt / line-height 1.12 /
// 字体 '思源黑体 CN','Noto Sans CJK SC',sans-serif / 正文纯黑、无封面、无页眉页脚、无页码。
//
// 输入格式：无空行；首行可有一行极简标题；每条一行「**<短主题名>**｜正文」；
// G 结构：装配在 class 切换处发射独占行「## 类名」，渲染为略大字＋上下分隔线的类标题块。
// 行内支持 **粗体**、下标 ~x~ → <sub>x</sub>（2026-12-15，数学下标不写基线字符）、
// 行内 code（反引号）、![alt](绝对路径) 图（灰度＋对比拉伸、白底、不超版心）、| 表格（可选）。
//
// 条目排版（2026-12-12 修复清单②）：每条之间 5pt 间距；条目由标题段（行首 **…**｜
// 到第一个全角竖线，可自然换行成两行）与正文段组成，正文悬挂缩进与标题首字对齐——
// 标题不再截断，长标题换行后正文仍在同一左缘对齐。
// 图占位：行首「[图]（锚：…）note 文字」渲染成图位行（黑框细线、白底），
// note 非空时占位行直接带出说明文字；无 note 时框内显示锚文本。
// 文件名「图Sxx」只是提示信息，不构成图锚。
// 内链规范：正文「详见 T<数字>」类内部编号互链渲染时 WARN 到 stderr（不算硬违规，
// 退出码不变）；「详见〈条目标题〉」合法，不报。与 ob-check.mjs G3 同一口径。
//
// 退出码：0=出件并打印页数；1=失败（诊断写 stderr）；2=参数错误。
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

// KaTeX 可选依赖：装了就用完整数学排版（行内 $…$ / 独立 $$…$$）；没装则公式回退字面文本，
// 不阻断出件（生产装在本仓库 node_modules，symlink 进 profile，必然可达；这里只做防御）。
// 字体不引 CDN（打印/离线要稳）：katex.min.css 里的相对 url(fonts/…) 重写成绝对 file://，
// chromium 打印会把本地 webfont 嵌进 PDF，黑白稳定。
const _require = createRequire(import.meta.url);
let KATEX = null;
let KATEX_CSS = '';
try {
  KATEX = _require('katex');
  const cssPath = _require.resolve('katex/dist/katex.min.css');
  let css = readFileSync(cssPath, 'utf8');
  css = css.replace(/url\(fonts\//g, `url(${pathToFileURL(dirname(cssPath)).href}/fonts/`);
  KATEX_CSS = css;
} catch { /* katex 不可用：公式走字面回退，不阻塞渲染 */ }
function renderMath(expr, display) {
  if (!KATEX) return esc(expr);
  try {
    const html = KATEX.renderToString(expr, { displayMode: display, throwOnError: false, output: 'html' });
    if (html.includes('katex-error')) return esc(expr); // 语法错：回退字面，不让红字进成品
    return html;
  } catch { return esc(expr); }
}

const USAGE = `用法: node tools/ob-render.mjs --draft <草稿.md> --pdf <out.pdf>
  [--paper A4|A5|A3|B5|Letter|Legal] [--margin-mm 6] [--font-size 9]
  [--columns 1|2] [--internal <draft-internal.json>] [--html <out.html>] [--title <标题>]

  --draft      手册草稿 md（无空行；首行可为一行标题；每条一行「**短主题名**｜正文」）
  --pdf        输出 PDF 路径（父目录必须已存在）
  --paper      纸张，缺省 A4
  --margin-mm  页边距毫米，缺省 6
  --font-size  正文字号 pt，缺省 9
  --columns    版面栏数，1（低层单独调用缺省）或 2；生产入口 ob-run start 显式传 2，两栏时条目不跨栏断开
  --internal   装配记账（可选）：读 items[].sections[].name 把节标题行渲染为从属层级（标题缩进+侧线，正文顶格）；
               有 items[].line_start/line_count（1 起、含文档标题行）时按行号精确定位节行，避免同名误判
  --html       同时保存中间 HTML（排查用）
  --title      覆盖草稿首行标题

固定版面：9pt / 行高 1.12 / 思源黑体 CN / 无页眉页脚无页码 / 正文与图纯白底。
真图行「![note](文件)（锚：…）」灰度＋按图分档对比拉伸嵌入（灰度均值<0.7→5%x5%，否则 3%x3%；2026-12-15 用户裁定）；速描行「[图]（锚：…） note」渲染为缩进小字。
退出码 0=成功（stdout 打印页数），1=渲染失败，2=参数错误。`;

class ArgError extends Error {}
class RenderError extends Error {}

const PAPER = { A4: 'A4', A5: 'A5', A3: 'A3', B5: 'B5', LETTER: 'Letter', LEGAL: 'Legal' };

function parseArgs(argv) {
  const need = (k) => {
    const i = argv.indexOf(k);
    if (i < 0) return null;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new ArgError(`${k} 缺少取值`);
    return v;
  };
  const draft = need('--draft');
  const pdf = need('--pdf');
  const paper = (need('--paper') || 'A4').toUpperCase();
  const marginMm = Number(need('--margin-mm') || 6);
  const fontSize = Number(need('--font-size') || 9);
  const htmlOut = need('--html');
  const title = need('--title');
  const columns = Number(need('--columns') || 1);
  const internal = need('--internal');

  if (!draft || !pdf) throw new ArgError('缺少 --draft 或 --pdf');
  if (!PAPER[paper]) throw new ArgError(`--paper 不支持：${paper}（可用 ${Object.keys(PAPER).join('/')}）`);
  if (!Number.isFinite(marginMm) || marginMm < 0 || marginMm > 40) throw new ArgError(`--margin-mm 非法：${marginMm}`);
  if (!Number.isFinite(fontSize) || fontSize < 5 || fontSize > 30) throw new ArgError(`--font-size 非法：${fontSize}`);
  if (!Number.isInteger(columns) || columns < 1 || columns > 2) throw new ArgError(`--columns 非法：${columns}（只支持 1 或 2）`);
  return {
    draft: resolve(draft), pdf: resolve(pdf), paper: PAPER[paper],
    marginMm, fontSize, columns,
    htmlOut: htmlOut ? resolve(htmlOut) : null,
    title: title || null,
    internal: internal ? resolve(internal) : null,
  };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const BT = String.fromCharCode(96);
const IMG_RE = /!\[([^\n]*?)\]\(([^)\s]+)\)/g;
const ENTRY_RE = /^\*\*(.+?)\*\*\s*[｜|]\s*(.*)$/;
// 整行单图（无锚）也属内容行：题名识别必须排除，否则首图/首表/首节会被吞成标题。
const ONLY_IMG_RE = /^!\[([^\n]*?)\]\(([^)\s]+)\)$/;

// 真图行：![note](file)（锚：E/F）——整行图，锚在行尾（与速描行同口径，便于门禁按 ID 配对）。
const IMG_ROW_RE = /^!\[([^\n]*?)\]\(([^)\s]+)\)（锚：([^）]+)）/;
// 灰度化缓存：同一张源图只转一次（转产物落临时目录，出件即清）。
// [0]＝只取首帧——多帧 GIF 不加会写出 g-0.png/g-1.png，g.png 不存在（2026-12-13 样张实测）。
// 对比拉伸按图分档（2026-12-15 用户二次裁定）：整图偏暗的彩底大色块图（灰度均值<0.7）
// 用 5%x5%——深底趋白、字趋黑；整图偏白的图（含局部红底黑字小框）用 3%x3%——
// 保住局部字（5% 实测把红字框压成纯黑块、字全丢），白底主体基本不变。
// 判据取灰度均值（实测深底图≈0.50、白底图≈0.85–0.88，阈值 0.7 有余量）；
// 深色像素占比在两类图上不单调，不可用。gamma 提亮整体偏浅、反相更糟，均排除。
// 成品质量优先：不为省两次 magick 调用而牺牲可读性。
//
// 彩底黑字图不在渲染层修补：灰度化即丢信息，由 tools/lib/ob-printable.mjs 在入口判废（见 cs-lessons L268）。
// 转换后校验产物存在；不存在就抛错——静默回退彩色原图会从 G3 彩检漏进成品。
const grayCache = new Map();
function grayImage(abs) {
  if (grayCache.has(abs)) return grayCache.get(abs);
  const dir = mkdtempSync(join(tmpdir(), 'ob-gray-'));
  const base = join(dir, 'base.png');
  const target = join(dir, 'g.png');
  const exec = (args) => execFileSync('magick', args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  // 第一步：灰度归一化（无拉伸），读均值定档。
  exec([abs + '[0]', '-colorspace', 'Gray', '-background', 'white', '-alpha', 'remove', '-alpha', 'off', base]);
  const mean = Number(execFileSync('magick', [base, '-format', '%[fx:mean]', 'info:'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 }).trim());
  const stretch = Number.isFinite(mean) && mean < 0.7 ? '5%x5%' : '3%x3%';
  // 第二步：按档拉伸；base 由出件时的 tmpDir 清理带走。
  exec([base, '-contrast-stretch', stretch, target]);
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new RenderError(`灰度化未产出：${abs} → ${target}（多帧/格式异常）`);
  }
  grayCache.set(abs, target);
  return target;
}

// 图内容特征 → 渲染宽度档：按非白像素占比（灰度阈值 92%）分档，不看像素数：
// ink<0.10→58%、<0.18→75%、≥0.18→栏内 100%。校准样本与由来见 cs-lessons L267。
// 双栏下**任何图都不跨栏**（硬约束，见 canFloatFigure 上方说明）。
const FEATURE_CACHE = new Map();
function figureFeatures(abs) {
  if (FEATURE_CACHE.has(abs)) return FEATURE_CACHE.get(abs);
  let ink = null;
  try {
    const v = execFileSync('magick',
      [abs + '[0]', '-colorspace', 'Gray', '-threshold', '92%', '-format', '%[fx:1-mean]', 'info:'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 }).trim();
    ink = Number(v);
  } catch { ink = null; }
  let widthPct;
  if (!Number.isFinite(ink)) widthPct = 70;          // 测不出：安全中间值，不绕排
  else if (ink < 0.10) widthPct = 58;
  else if (ink < 0.18) widthPct = 75;
  else widthPct = 100;
  const feat = { ink, widthPct };
  FEATURE_CACHE.set(abs, feat);
  return feat;
}

// 可绕排判据（按栏宽算，不看图自身）：A4 版心 198mm；双栏 gap 6mm → 每栏 96mm，单栏 198mm。
// 9pt 汉字 ≈3.18mm，一行可读下限取 12 字 ≈40mm（再加图右侧 2mm 间距留余量，需 ≥45mm）。
//   单栏：198×58%=115mm 图，剩 83mm ≈25 字 → 可绕排；
//   双栏：96×58%=56mm 图，剩 40mm ≈12 字 → **临界且实测碎行**，禁绕排（2026-12-21 用户实测）。
// 结论：**双栏一律不绕排**（居中 + 特征定宽）；单栏才启用同条目绕排。
// 绕排的定位（2026-12-21 用户裁定）：它是**可选的省页手段**，不是目标——省不出页数就不必绕，
// 居中反而更整齐可预测。故只在单栏且剩余流够读时绕，其余一律居中；不为绕排增加复杂度。
const TEXT_WIDTH_MM = 198;
const COLUMN_GAP_MM = 6;
const MIN_MEASURE_MM = 45;
function canFloatFigure(widthPct, columns) {
  const colWidth = columns > 1 ? (TEXT_WIDTH_MM - COLUMN_GAP_MM) / columns : TEXT_WIDTH_MM;
  const rest = colWidth * (1 - widthPct / 100) - 2; // 减图右侧间距
  return widthPct <= 60 && rest >= MIN_MEASURE_MM;
}

function imgTag(alt, target, cls, draftDir, { gray = false } = {}) {
  let p = target;
  if (/^file:\/\//i.test(p)) p = decodeURIComponent(p.replace(/^file:\/\//i, ''));
  const abs = p.startsWith('/') ? p : resolve(draftDir, p);
  if (!existsSync(abs)) throw new RenderError(`图不存在：${target}（解析为 ${abs}）`);
  if (!statSync(abs).isFile()) throw new RenderError(`图不是文件：${abs}`);
  const src = gray ? grayImage(abs) : abs;
  return `<img class="${cls}" src="${esc(pathToFileURL(src).href)}" alt="${esc(alt)}">`;
}

// 真图行 → 含特征宽度的图块：canFloat 时右浮动、同条目文字绕排；否则居中独占。
// 宽度必须约束在 img 自身（浮动容器定宽 pct%，img width:100% 填满；
// 居中 img 直接 max-width:pct%），否则 img 按原始像素渲染、溢出栏宽被裁切并压住后续内容
// （2026-12-21 样本实测）。height:auto 保长宽比（按宽度缩放时不会拉伸）。
// **不跨栏**（2026-12-21 用户硬约束）：双栏下任何内容都不跨两列——跨栏会打断栏内先后顺序。
function figureBlock(alt, target, draftDir, { gray = false, columns = 1 } = {}) {
  let p = target;
  if (/^file:\/\//i.test(p)) p = decodeURIComponent(p.replace(/^file:\/\//i, ''));
  const abs = p.startsWith('/') ? p : resolve(draftDir, p);
  const feat = figureFeatures(abs);
  const src = gray ? grayImage(abs) : abs;
  const srcAttr = esc(pathToFileURL(src).href);
  const altAttr = esc(alt);
  if (canFloatFigure(feat.widthPct, columns)) {
    return `<div class="fig-float" style="width:${feat.widthPct}%"><img class="figure" src="${srcAttr}" alt="${altAttr}"></div>`;
  }
  return `<p class="figure"><img class="figure" style="max-width:${feat.widthPct}%" src="${srcAttr}" alt="${altAttr}"></p>`;
}

// **粗体** 只作用在已转义的文本上，避免把 code 标签再解析一遍。
// 下标 ~x~ → <sub>x</sub>（2026-12-15 用户实测：数学下标写成基线字符难读且费空间；
// 字体实测不含 Unicode 下标字形，必须走 HTML <sub>）。前置可为字母/数字/希腊字母（Σ~i=0~、θ~t+1~），
// 内容可含希腊字母与数学符号，长度上限 16（Σ~i=0~^k n~i~/n 这类求和下标实测）；
// 正文里的波浪号（如「~80%」无闭合）不误伤。
const SUB_RE = /([\p{L}\p{N}])~([^~<>]{1,16})~/gu;
// 上标兜底：e^(-j2πux)、(-1)^(x+y)、2^8、h^k → <sup>。与下标同口径（前置字母/数字/右括号），
// 内容上限 24（多级求和下标实测）。这是防旧稿/漏写的字面 ^ 残留；persona 引导编写员用 $…$ 真渲染。
const SUP_PAREN_RE = /([\p{L}\p{N}\)])\^\(([^()\n]{1,24})\)/gu;
const SUP_BARE_RE = /([\p{L}\p{N}\)])\^([A-Za-z0-9\-+])/gu;
const boldify = (s) => s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
// 行内公式 $…$ 先整段切出渲染（KaTeX），公式内部的 ~ ^ ** 都不再被 decorate 误吃；
// 公式外的文本才走下标/上标/粗体。无 KaTeX 时 renderMath 返回字面 esc。
const MATH_INLINE_RE = /\$([^$\n]{1,240})\$/g;
function decorate(s) {
  const out = [];
  let last = 0;
  MATH_INLINE_RE.lastIndex = 0;
  let m;
  while ((m = MATH_INLINE_RE.exec(s))) {
    out.push(decoratePlain(s.slice(last, m.index)));
    out.push(renderMath(m[1], false));
    last = MATH_INLINE_RE.lastIndex;
  }
  out.push(decoratePlain(s.slice(last)));
  return out.join('');
}
function decoratePlain(s) {
  return boldify(esc(s)).replace(SUB_RE, '$1<sub>$2</sub>')
    .replace(SUP_PAREN_RE, '$1<sup>$2</sup>').replace(SUP_BARE_RE, '$1<sup>$2</sup>');
}

function inlineSeg(raw, draftDir) {
  const out = [];
  let last = 0;
  IMG_RE.lastIndex = 0;
  let m;
  while ((m = IMG_RE.exec(raw))) {
    out.push(decorate(raw.slice(last, m.index)));
    out.push(imgTag(m[1], m[2], 'inline', draftDir));
    last = IMG_RE.lastIndex;
  }
  out.push(decorate(raw.slice(last)));
  return out.join('');
}

// 行内 code 先切出来，里面的 ** 不当粗体。
const CODE_SPLIT = new RegExp('(' + BT + '[^' + BT + ']*' + BT + ')');

function inline(raw, draftDir) {
  return raw.split(CODE_SPLIT).map((seg) => {
    if (seg.length >= 2 && seg.startsWith(BT) && seg.endsWith(BT)) {
      return `<code>${esc(seg.slice(1, -1))}</code>`;
    }
    return inlineSeg(seg, draftDir);
  }).join('');
}

const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l) && l.includes('-');

function tableCells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

function renderTable(rows, draftDir) {
  const head = tableCells(rows[0]).map((c) => `<th>${inline(c, draftDir)}</th>`).join('');
  const body = rows.slice(1)
    .map((r) => `<tr>${tableCells(r).map((c) => `<td>${inline(c, draftDir)}</td>`).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

// 行首「[图]（锚：…）」开头的行 → 图占位行（不算条目标题）。
// note = 占位标记之后的文字：非空时随占位行带出（G3 图锚闭合要求 note 非空）。
const FIG_PLACE_RE = /^\[图\]\s*（锚：[^）]*）\s*(.*)$/;
// 独立显示公式行：整行 $$…$$（装配为 formulas[] 发射，不含内部换行）。
const MATH_BLOCK_RE = /^\$\$([^\n]+?)\$\$$/;
// 类标题行（G 结构）：装配在 class 切换处发射的独占行「## 类名」。用字面前缀而非门禁正则。
const isCatLine = (t) => t.startsWith('## ');
// 任一已知块行都不是题名：首行是图/表/节/公式/类标题时也照常渲染，不丢第一块内容。
const isContentLine = (t) => ENTRY_RE.test(t) || IMG_ROW_RE.test(t) || FIG_PLACE_RE.test(t)
  || isTableRow(t) || ONLY_IMG_RE.test(t) || MATH_BLOCK_RE.test(t) || isCatLine(t);

// 内部编号互链：「详见 T34」「详见 S2」等，渲染时 WARN；「详见〈条目标题〉」不匹配。
const SEE_ID_RE = /详见\s*[A-Za-z]{0,3}\s*[TS]\s*[-–—]?\s*\d+/g;

// 条目行 → entry 容器：标题段作为段内左浮动（可自然换成两行，不截断），
// 正文从「｜」后起排，绕排完回到标题首字左缘——悬挂缩进观感，无定宽标题列。
function renderEntry(name, bodyText, draftDir, { section = false, keepNext = false } = {}) {
  // 节行（full 条目内分节）：从属层级只落在**节标题行**——标题前缩进＋左竖线＋略小字，
  // 正文与节内表回到栏左缘（2026-12-15 用户实测：整段缩进浪费版面）。
  // 标题 float 仍让正文首行绕排，后续行回栏左缘——与顶层条目的悬挂观感一致。
  const headCls = section ? 'entry-head sec-head' : 'entry-head';
  return `<div class="entry${section ? ' sec' : ''}${keepNext ? ' keep-next' : ''}">`
    + `<p class="entry-body"><span class="${headCls}">${boldify(esc(name))}｜</span>${inline(bodyText, draftDir)}</p>`
    + `</div>`;
}

// 记账里的节行定位：优先用 items[].line_start/line_count（1 起、含文档标题行）精确匹配行号，
// 避免别条同名条目被节名集合误判；旧记账没有行号时退回节名集合（向后兼容）。
// topic：同一主题的多条目（答案条 + 各小节条）属一个内容单元——含图时整组绕排、不跨栏断开，
// 否则「题目与读图」这类紧随条目会各自成组、图旁无字可绕（2026-12-21 单栏实测）。
function readSectionLedger(path) {
  const out = { hasPositional: false, items: [], names: new Set() };
  if (!path) return out;
  try {
    const led = JSON.parse(readFileSync(path, 'utf8'));
    for (const it of (Array.isArray(led?.items) ? led.items : [])) {
      if (!it || typeof it !== 'object') continue;
      const names = [];
      for (const sec of (Array.isArray(it.sections) ? it.sections : [])) {
        const n = typeof sec?.name === 'string' ? sec.name.trim() : '';
        if (n) { out.names.add(n); names.push(n); }
      }
      const start = Number(it.line_start);
      const count = Number(it.line_count);
      const positional = Number.isInteger(start) && start >= 1 && Number.isInteger(count) && count >= 1;
      if (positional) out.hasPositional = true;
      const topic = typeof it.topic === 'string' ? it.topic.trim() : '';
      out.items.push({ start, count, names, positional, topic });
    }
  } catch { /* 记账读不到＝按无节渲染，不阻塞出件 */ }
  return out;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function sectionLineNumbers(lines, lineNoOffset, ledger) {
  const exact = new Set();
  const ranges = [];
  for (const item of ledger.items) {
    if (!item.positional) continue;
    ranges.push([item.start, item.start + item.count - 1]);
    for (const name of item.names) {
      const re = new RegExp('^\\*\\*' + escapeRe(name) + '\\*\\*\\s*[｜|]');
      for (let ln = item.start; ln <= item.start + item.count - 1; ln += 1) {
        const idx = ln - lineNoOffset;
        if (idx < 0 || idx >= lines.length) continue;
        if (re.test(lines[idx].trim())) { exact.add(ln); break; }
      }
    }
  }
  return { exact, ranges };
}

function buildHtml(md, opts) {
  const draftDir = dirname(opts.draft);
  const text = md.replace(/^\uFEFF/, '');
  let lines = text.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();

  let title = opts.title;
  let lineNoOffset = 1;
  // 首行不是任何已知内容行（条目/图/表/节）才当题名：首图、首表、首节不再被吞。
  if (lines.length && !isContentLine(lines[0].trim())) {
    const first = lines[0].trim().replace(/^#+\s*/, '');
    if (!title) title = first;
    lines = lines.slice(1);
    lineNoOffset = 2;
  }
  const ledger = readSectionLedger(opts.internal);
  const { exact: secLines } = sectionLineNumbers(lines, lineNoOffset, ledger);
  // 行号 → 所属主题：同一主题的条目并进一组（含图时整组绕排），
  // 让「答案条 + 题目与读图 + 判定过程」这些同主题条目共享图旁的版面。
  const topicOfLine = new Map();
  for (const it of ledger.items) {
    if (!it.positional || !it.topic) continue;
    for (let ln = it.start; ln <= it.start + it.count - 1; ln += 1) topicOfLine.set(ln, it.topic);
  }
  // 下一块是不是表：节/条目/图与紧随的表同栏，不让表头成孤儿（分栏质量）。
  const nextIsTable = (i) => i + 2 < lines.length && isTableRow(lines[i + 1]) && isTableSep(lines[i + 2]);

  // 先把每行解析成 atom（带类型与 html），再按顶层条目分组：组内可浮动的图前置，
  // 同条目的正文/小节绕排图旁；组结束 clear，下一顶层条目另起，绝不把别条内容绕到图旁。
  const atoms = [];
  let blanks = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (t === '') { blanks += 1; continue; }
    // 内链卫生：「详见 T<数字>」在渲染时 WARN（不算硬违规，退出码不变）。
    SEE_ID_RE.lastIndex = 0;
    let sm;
    while ((sm = SEE_ID_RE.exec(t))) {
      process.stderr.write(`ob-render: WARN 第 ${i + lineNoOffset} 行内链用了内部编号「${sm[0].trim()}」，建议改成「详见〈条目标题〉」` + '\n');
    }
    const ln = i + lineNoOffset;
    // 图占位：行首「[图]（锚：…）」→ 速描注记行（缩进小字，不绕排）。
    const figp = FIG_PLACE_RE.exec(t);
    if (figp) {
      const note = figp[1].trim();
      const inner = note !== '' ? inline(note, draftDir) : inline(t, draftDir);
      atoms.push({ type: 'block', html: `<p class="fig-slot${nextIsTable(i) ? ' keep-next' : ''}">${inner}</p>` });
      continue;
    }
    // 独立显示公式：整行 $$…$$ → KaTeX display 块，居中独占（绕排时需全宽，clear:both）。
    const mb = MATH_BLOCK_RE.exec(t);
    if (mb) {
      atoms.push({ type: 'formula', html: `<div class="formula">${renderMath(mb[1], true)}</div>` });
      continue;
    }
    // 表格：连续 | 行，第二行是分隔线才算
    if (isTableRow(t) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const rows = [t];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) { rows.push(lines[i].trim()); i += 1; }
      i -= 1;
      atoms.push({ type: 'block', html: renderTable(rows, draftDir) });
      continue;
    }
    // 真图行：![note](file)（锚：E/F）→ 按特征定宽；可浮动归 figfloat（组内前置）、
    // 可绕排归 figfloat、其余居中块。
    const imrow = IMG_ROW_RE.exec(t);
    if (imrow) {
      let p = imrow[2];
      if (/^file:\/\//i.test(p)) p = decodeURIComponent(p.replace(/^file:\/\//i, ''));
      const abs = p.startsWith('/') ? p : resolve(draftDir, p);
      const feat = figureFeatures(abs);
      const float = canFloatFigure(feat.widthPct, opts.columns);
      const html = figureBlock(imrow[1], imrow[2], draftDir, { gray: true, columns: opts.columns });
      atoms.push({ type: float ? 'figfloat' : 'block', html, isFig: true });
      continue;
    }
    // 整行单图 → 图块（不绕排，居中）
    const only = ONLY_IMG_RE.exec(t);
    if (only) {
      atoms.push({ type: 'block', html: figureBlock(only[1], only[2], draftDir, { columns: opts.columns }), isFig: true });
      continue;
    }
    // 类标题：「## 类名」→ 独占块，不参与条目分组（类边界断开同主题绕排组）。
    if (isCatLine(t)) {
      atoms.push({ type: 'cat', html: `<div class="cat-title">${inline(t.slice(3), draftDir)}</div>` });
      continue;
    }
    // 条目：「**名**｜正文」→ entry 容器；节行（secLines）不算新组，附在当前组。
    const em = ENTRY_RE.exec(t);
    if (em) {
      const isSec = secLines.has(ln) || (!ledger.hasPositional && ledger.names.has(em[1].trim()));
      atoms.push({ type: isSec ? 'sec' : 'entry', isSec, topic: topicOfLine.get(ln) || null,
        html: renderEntry(em[1].trim(), em[2].trim(), draftDir, { section: isSec, keepNext: nextIsTable(i) }) });
      continue;
    }
    atoms.push({ type: 'block', html: `<p class="item${nextIsTable(i) ? ' keep-next' : ''}">${inline(t, draftDir)}</p>` });
  }
  if (blanks > 0) {
    process.stderr.write(`ob-render: 草稿含 ${blanks} 个空行（成品要求无空行，已忽略）\n`);
  }

  // 分组：顶层条目（非节）开新组；浮动图提到组首，其余按原序；无主组的零散块直接出。
  // 组内含图时整组不跨栏断开（with-fig）：否则条目留在左栏、图被换栏甩到右栏顶部，读者对不上号
  // （2026-12-21 用户实测「图仅被右移挤到隔壁」）。
  const blocks = [];
  let group = null;
  const flush = () => {
    if (!group) return;
    // 有浮动图或有图块时整组包起来（with-fig 让整组不跨栏断开）；纯文字组直接摊平，省一层容器。
    if (!group.floats.length && !group.hasFig) { blocks.push(...group.items); group = null; return; }
    const cls = group.hasFig ? 'topic-group with-fig' : 'topic-group';
    blocks.push(`<div class="${cls}">` + group.floats.join('') + group.items.join('') + '</div>');
    group = null;
  };
  for (const a of atoms) {
    if (a.type === 'entry') {
      // 同一主题的后续条目并进当前组（图旁有字可绕）；换主题才 flush。
      if (group && a.topic && group.topic && a.topic === group.topic) { group.items.push(a.html); }
      else { flush(); group = { floats: [], items: [a.html], hasFig: false, topic: a.topic || null }; }
    }
    else if (a.type === 'cat') { flush(); blocks.push(a.html); }
    else if (a.type === 'figfloat' && group) { group.floats.push(a.html); group.hasFig = true; }
    else if (group) { group.items.push(a.html); if (a.type === 'block' && a.isFig) group.hasFig = true; }
    else blocks.push(a.html);
  }
  flush();

  const pageTitle = esc(title || '开卷手册');
  const css = `
@page { size: ${opts.paper}; margin: ${opts.marginMm}mm; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: '思源黑体 CN', 'Noto Sans CJK SC', 'Source Han Sans CN', sans-serif;
  font-size: ${opts.fontSize}pt; line-height: 1.12;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
h1.title { margin: 0 0 1.4mm 0; font-size: ${(opts.fontSize * 1.35).toFixed(1)}pt;
  line-height: 1.15; font-weight: 700; }
/* G 形态·类标题：独占一行、略大、上下分隔线；黑白只用线，不填底色。
   类是检索锚，不与条目同组绕排（类边界由 buildHtml 的 flush 断开）。 */
div.cat-title { margin: 1.2mm 0 0.8mm 0; padding: 0.6mm 0;
  border-top: 0.5pt solid #666; border-bottom: 0.5pt solid #666;
  font-size: ${(opts.fontSize * 1.12).toFixed(1)}pt; font-weight: 700;
  background: transparent; break-inside: avoid; break-after: avoid; }
/* 条目：容器只负责条目间距（4–6pt 要求，取 5pt）＋卡间细线 0.4pt 灰线；
   标题段段内左浮动，宽度自适应、可自然换成两行；正文绕排，回到标题首字左缘。
   卡内零底色、无正文缩进：body 顶格，层级只用 sections/table。 */
div.entry { margin: 0 0 5pt 0; padding-bottom: 0.8mm; border-bottom: 0.4pt solid #999;
  background: transparent; break-inside: avoid; }
div.entry:last-child { margin-bottom: 0; border-bottom: 0; }
div.entry::after { content: ''; display: block; clear: both; }
/* 含图主题组内：条目只清标题的左浮（clear:left），不清右浮图——否则每个条目一结束就把图清掉，
   同主题后续条目全被推到图下方、绕排失效（2026-12-21 单栏实测）。组末 flow-root 统一收口。 */
div.topic-group.with-fig div.entry::after { clear: left; }
/* 同条目主题组：浮动图在组内前置，组内条目/小节绕排图旁；display:flow-root 建立 BFC，
   组内浮动绝不外溢、组外（别条）文字绝不绕入——下一顶层条目另起，绝不把别条内容绕到图旁（防混淆）。 */
div.topic-group { margin: 0 0 5pt 0; display: flow-root; }
/* 含图主题组整组不跨栏断开：否则条目留左栏、图被甩到右栏顶部，读者对不上号。 */
div.topic-group.with-fig { break-inside: avoid; }
div.fig-float { float: right; margin: 0 0 1mm 2mm; background: #fff; }
div.fig-float img.figure { display: block; width: 100%; max-width: 100%; height: auto; background: #fff; }
/* 两列（--columns 2）：概念堆叠在单栏里是一长条，两栏后每栏行宽减半、可扫读；
   标题在 .cols 外，条目/图/表都不跨栏断开（用户硬约束：跨栏会打断栏内先后顺序）。
   长表可在栏内跨页，表头重复、单行不拆。 */
div.cols { column-count: ${opts.columns}; column-gap: 6mm; }
div.cols > div.entry, div.cols > p.figure, div.cols > p.fig-slot, div.cols > p.item,
div.cols > div.topic-group, div.cols > div.formula { break-inside: avoid; }
div.cols > div.cat-title { break-inside: avoid; }
div.cols > table { break-inside: auto; }  /* 栏内可跨页，不跨栏 */
/* 节/条目/图紧跟表时同栏：标题不成孤儿，表头与首行同页。 */
.keep-next { break-after: avoid; page-break-after: avoid; }
p.entry-body { margin: 0; padding: 0; text-align: justify; }
span.entry-head { font-weight: 700; float: left; padding-right: 0.25em; }
/* 节行（full 条目内分节）：从属标记只落在节标题行——标题前 1.2pt 竖线＋缩进＋小字；
   正文与节内表回栏左缘，不跟着缩进（2026-12-15 用户实测：全缩进浪费版面）。
   黑白打印约束下只用位置/粗细/线，不用颜色。 */
div.entry.sec { margin-bottom: 3pt; padding-bottom: 0; border-bottom: 0; }
span.entry-head.sec-head { margin-left: 1.5em; padding-left: 0.8em;
  border-left: 1.2pt solid #000; font-size: ${(opts.fontSize - 0.3).toFixed(1)}pt; }
div.entry.sec + table { margin-left: 0; width: 100%; }
p.item { margin: 0; padding: 0; }
p.figure { margin: 1mm 0; padding: 0; text-align: center; background: #fff; break-inside: avoid; }
/* 速描行：缩进小字注记，不再画黑框——黑框短行会被读成「单元素表格」（2026-12-13 用户实测反馈）。 */
p.fig-slot { margin: 0.6mm 0; padding: 0; background: #fff; break-inside: avoid;
  color: #000; font-size: ${(opts.fontSize - 0.5).toFixed(1)}pt; padding-left: 2em; }
/* 图宽由特征分档给 max-width（行内 style）；height:auto 保长宽比，绝不拉伸。
   max-height:120mm 防超高图顶破页。浮动图由容器定宽（width:pct%），img 必须填满容器，
   这里不能再写 width:auto——后置规则会覆盖 width:100%，图退回原始像素撑破栏宽（2026-12-21 实测）。 */
p.figure img.figure { max-height: 120mm; height: auto; max-width: 100%; background: #fff; }
div.fig-float img.figure { max-height: 120mm; height: auto; width: 100%; background: #fff; }
img.inline { max-width: 100%; vertical-align: middle; background: #fff; }
/* 独立显示公式：居中独占一行，不参与图绕排（clear:both），断页不拆。 */
div.formula { text-align: center; margin: 1.2mm 0; clear: both; break-inside: avoid; }
div.formula .katex { font-size: 1.05em; }
code { font-family: 'DejaVu Sans Mono', 'Noto Sans Mono CJK SC', monospace; font-size: 0.92em; }
/* 表（2026-12-13 真表格）：比条目大，允许在栏/页间断开，但表头重复、单行不拆。 */
table { border-collapse: collapse; width: 100%; margin: 1mm 0;
  font-size: ${(opts.fontSize - 0.5).toFixed(1)}pt; break-inside: auto; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 0.4pt solid #000; padding: 0.5mm 1mm; text-align: left; vertical-align: top; }
th { font-weight: 700; }
strong { font-weight: 700; }
${KATEX_CSS}`;

  // 双栏：全部内容都在 .cols 内，**任何块都不跨栏**（用户硬约束：跨栏会打断先后顺序）。
  const bodyHtml = opts.columns > 1
    ? `<div class="cols">${blocks.join('\n')}</div>`
    : blocks.join('\n');

  return ['<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    `<title>${pageTitle}</title>`,
    `<style>${css}</style></head>`,
    '<body>',
    title ? `<h1 class="title">${esc(title)}</h1>` : '',
    bodyHtml,
    '</body></html>',
    ''].join('\n');
}

function findChromium() {
  const explicit = process.env.CHROMIUM_BIN;
  if (explicit && existsSync(explicit)) return explicit;
  const candidates = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome'];
  for (const c of candidates) {
    try {
      const p = execFileSync('which', [c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (p) return p;
    } catch { /* 试下一个 */ }
  }
  throw new RenderError('找不到 chromium（可用 CHROMIUM_BIN 指定）');
}

function chromiumPrint(htmlAbs, pdfAbs, tmpDir) {
  const bin = findChromium();
  const profile = join(tmpDir, 'chromium-profile');
  mkdirSync(profile, { recursive: true });
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-pdf-header-footer',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    `--user-data-dir=${profile}`,
    `--print-to-pdf=${pdfAbs}`,
    pathToFileURL(htmlAbs).href,
  ];
  try {
    execFileSync(bin, args, { encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const diag = [e.stderr, e.stdout].map((s) => String(s || '').trim()).filter(Boolean).join('\n');
    throw new RenderError(`chromium 打印失败（${bin}，exit=${e.status ?? '?'}）${diag ? ':\n' + diag : ''}`);
  }
}

function pdfPages(pdfAbs) {
  let out;
  try {
    out = execFileSync('pdfinfo', [pdfAbs], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new RenderError(`pdfinfo 读不出页数：${String(e.stderr || e.message).trim()}`);
  }
  const m = /^Pages:\s*(\d+)/m.exec(out);
  if (!m) throw new RenderError('pdfinfo 输出里没有 Pages 行');
  return Number(m[1]);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE + '\n');
    return argv.length === 0 ? 2 : 0;
  }
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    if (e instanceof ArgError) { process.stderr.write(`ob-render: ${e.message}\n${USAGE}\n`); return 2; }
    throw e;
  }
  const t0 = Date.now();
  let tmpDir = null;
  try {
    if (!existsSync(opts.draft)) throw new RenderError(`草稿不存在：${opts.draft}`);
    if (!statSync(opts.draft).isFile()) throw new RenderError(`草稿不是文件：${opts.draft}`);
    const md = readFileSync(opts.draft, 'utf8');
    if (md.trim() === '') throw new RenderError(`草稿为空：${opts.draft}`);
    const pdfDir = dirname(opts.pdf);
    if (!existsSync(pdfDir)) throw new RenderError(`输出目录不存在：${pdfDir}`);

    const html = buildHtml(md, opts);
    tmpDir = mkdtempSync(join(tmpdir(), 'ob-render-'));
    const htmlAbs = join(tmpDir, 'manual.html');
    writeFileSync(htmlAbs, html);
    if (opts.htmlOut) {
      writeFileSync(opts.htmlOut, html);
      process.stderr.write(`ob-render: 中间 HTML → ${opts.htmlOut}\n`);
    }

    rmSync(opts.pdf, { force: true });
    chromiumPrint(htmlAbs, opts.pdf, tmpDir);
    if (!existsSync(opts.pdf) || statSync(opts.pdf).size === 0) {
      throw new RenderError(`chromium 没有写出 PDF（${opts.pdf}）`);
    }
    const pages = pdfPages(opts.pdf);
    const elapsed = Date.now() - t0;
    process.stdout.write(`页数: ${pages}\n`);
    process.stderr.write(`ob-render: ${opts.pdf}（${opts.paper}，${opts.fontSize}pt，${(statSync(opts.pdf).size / 1024).toFixed(1)} KB，${elapsed} ms）\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`ob-render: ${e instanceof RenderError ? e.message : (e && e.stack) || e}\n`);
    return 1;
  } finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  }
}

process.exitCode = main();
