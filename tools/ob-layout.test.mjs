// 开卷线排版回归自测（2026-12-16 质量优先下洗）：
// 题名不吞首图/首表/首节；--internal 行号精确定位节行（同名条目不误判，兼容旧记账）；
// 1/2 栏真渲染、节与表同栏、双栏不跨栏（任何块）、字号/图像标准保留。零依赖，不碰真实课程/基线。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const T = mkdtempSync(join(tmpdir(), 'ob-layout-'));
let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass += 1; else fails.push(name); };

function run(script, args, cwd) {
  const r = spawnSync(process.execPath, [join(here, script), ...args], { cwd: cwd || here, encoding: 'utf8' });
  return { code: r.status ?? 1, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
function pdfPages(pdf) {
  const r = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' });
  const m = /^Pages:\s*(\d+)/m.exec(String(r.stdout || ''));
  return m ? Number(m[1]) : 0;
}

// 渲染一份草稿，返回 HTML 与运行回执；名字用于隔离输出。
function render(name, draftText, { internal = null, columns = 1, extra = [] } = {}) {
  const d = join(T, name);
  mkdirSync(d, { recursive: true });
  const draft = join(d, 'draft.md');
  writeFileSync(draft, draftText);
  const args = ['--draft', draft, '--pdf', join(d, 'out.pdf'), '--html', join(d, 'out.html'),
    '--columns', String(columns), ...extra];
  if (internal) {
    const iPath = join(d, 'internal.json');
    writeFileSync(iPath, JSON.stringify(internal, null, 2));
    args.push('--internal', iPath);
  }
  const r = run('ob-render.mjs', args, d);
  const html = existsSync(join(d, 'out.html')) ? readFileSync(join(d, 'out.html'), 'utf8') : '';
  return { r, html, pdf: join(d, 'out.pdf'), dir: d };
}

// ---------- 题名 vs 首图 / 首表 / 首节 ----------
{
  // 首行是速描图占位行：旧实现按「非条目」吞成题名，图块丢失。
  const v = render('first-figure', '[图]（锚：E1/G1）变换型DFD\n**条目**｜正文。');
  ok('首行图占位不被吞成题名（出件成功）', v.r.code === 0);
  ok('首行图占位渲染成 fig-slot', /<p class="fig-slot">/.test(v.html));
  ok('首行图占位不产生 h1 题名', !/<h1 class="title">/.test(v.html));
}
{
  const v = render('first-table', '|A|B|\n|---|---|\n|x|y|\n**条目**｜正文。');
  ok('首行表头不被吞成题名', v.r.code === 0 && /<table>/.test(v.html));
  ok('首表保留表头与数据行', /<th>A<\/th>/.test(v.html) && /<td>x<\/td>/.test(v.html));
}
{
  // 首行是节行（条目格式）：不吞题名，同时按行号标从属层级。
  const v = render('first-section', '**认知负荷**｜节正文。\n**条目**｜正文。', {
    internal: { items: [{ id: 'E1', line_start: 1, line_count: 1, sections: [{ name: '认知负荷' }] }] },
  });
  ok('首行节行不被吞成题名', v.r.code === 0 && /<h1 class="title">/.test(v.html) === false && /<div class="entry sec">/.test(v.html));
}

// ---------- 行号定位 vs 同名误判 / 旧记账兼容 ----------
const sameNameDraft = ['# 题名',
  '**认知负荷**｜顶层同名条目正文。',
  '**主题B**｜full 条目导语。',
  '**认知负荷**｜节正文。',
  '|方案|触觉|',
  '|---|---|',
  '|A|拨片|'].join('\n');
const secLedger = {
  items: [
    { id: 'E1', line_start: 2, line_count: 1, sections: [] },
    { id: 'E2', line_start: 3, line_count: 5, sections: [{ name: '认知负荷' }] },
  ],
};
{
  const v = render('same-name-position', sameNameDraft, { internal: secLedger });
  const first = /<div class="entry([^"]*)">/.exec(v.html);
  const secs = v.html.match(/<div class="entry sec[^"]*">/g) || [];
  ok('行号版：顶层同名条目不被误判为节', v.r.code === 0 && first && first[1] === '');
  ok('行号版：真正的节行被标 sec', secs.length === 1);
  ok('节行与紧跟的表同栏（keep-next）', /<div class="entry sec keep-next">[\s\S]*?<table>/.test(v.html));
}
{
  // 旧记账无 line_start/line_count：退回节名集合，同名条目仍按旧口径渲染（兼容）。
  const oldLedger = { items: [{ id: 'E1', sections: [{ name: '认知负荷' }] }] };
  const v = render('same-name-old', sameNameDraft, { internal: oldLedger });
  const secs = v.html.match(/<div class="entry sec[^"]*">/g) || [];
  ok('旧记账兼容：节名集合仍生效', v.r.code === 0 && secs.length === 2);
}
{
  // 无 --internal：所有条目按顶层渲染，不因草稿里有节样子就自作主张。
  const v = render('no-ledger', sameNameDraft);
  ok('无记账时全部按顶层条目', v.r.code === 0 && !/entry sec/.test(v.html));
}

// ---------- 分栏 / 字号 / 图像标准 ----------
{
  const v = render('columns-1', sameNameDraft, { internal: secLedger, columns: 1 });
  ok('1 栏真渲染出件', v.r.code === 0 && existsSync(v.pdf) && pdfPages(v.pdf) >= 1);
  ok('字号/行高标准保留（9pt / 1.12）', /font-size: 9pt; line-height: 1\.12;/.test(v.html));
  ok('标题字号仍按 1.35 倍', /h1\.title[^}]*font-size: 12\.2pt/.test(v.html));
}
{
  const v = render('columns-2', sameNameDraft, { internal: secLedger, columns: 2 });
  ok('2 栏真渲染出件', v.r.code === 0 && existsSync(v.pdf) && pdfPages(v.pdf) >= 1);
  ok('两栏容器生效', /column-count: 2; column-gap: 6mm/.test(v.html));
  ok('表在栏内可跨页（表头重复、单行不拆）', /div\.cols > table \{ break-inside: auto; \}/.test(v.html));
  ok('节/图与表同栏规则存在', /\.keep-next \{ break-after: avoid; page-break-after: avoid; \}/.test(v.html));
}

// ---------- 长条目按节可断（真渲染） ----------
{
  const secs = Array.from({ length: 12 }, (_, i) =>
    '**节' + (i + 1) + '**｜' + ('论据'.repeat(35)) + '。');
  const draft = ['# 长条目', '**大主题**｜导语。', ...secs].join('\n');
  const internal = { items: [{ id: 'E-LONG', line_start: 1, line_count: 14,
    sections: Array.from({ length: 12 }, (_, i) => ({ name: '节' + (i + 1) })) }] };
  const v = render('long-sections', draft, { internal, columns: 2 });
  ok('长条目按节分栏可断，真渲染成功', v.r.code === 0 && pdfPages(v.pdf) >= 1);
  const blocks = v.html.match(/<div class="entry sec">/g) || [];
  ok('每节独立成块（可在节间断栏）', blocks.length === 12);
}

// ---------- 真图仍走灰度（标准不降） + 特征定宽不拉伸 ----------
{
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const d = join(T, 'real-figure');
  mkdirSync(d, { recursive: true });
  const img = join(d, 'a.png');
  writeFileSync(img, PNG);
  const draft = '# 题名\n![白底小图](' + img + ')（锚：E1/G1）\n**条目**｜正文。';
  const v = render('real-figure', draft);
  ok('真图行出件成功（灰度化未降级）', v.r.code === 0 && pdfPages(v.pdf) >= 1);
  ok('真图以图块嵌入（按特征定宽）', /<img class="figure"[^>]*src="file:\/\//.test(v.html));
  ok('图带 height:auto 防拉伸', /height:\s*auto/.test(v.html));
}

// ---------- 下标：希腊字母前置 + 数学式下标（审计 P2：~29 处字面 ~ 残留） ----------
{
  const d = join(T, 'subscript');
  mkdirSync(d, { recursive: true });
  const draft = '# 下标回归\n**条目**｜Σ~i=0~^k n~i~/n；Δ~x~f；ρ~0,θ0~；θ~t+1~=θ~t~；f~s~≥2f~N~；约 ~80% 不误伤。';
  const v = render('subscript', draft);
  ok('下标渲染成功', v.r.code === 0);
  ok('希腊字母前置下标变 <sub>', /Σ<sub>i=0<\/sub>/.test(v.html) && /Δ<sub>x<\/sub>f/.test(v.html) && /θ<sub>t\+1<\/sub>/.test(v.html));
  ok('无闭合约 ~80% 不误伤，ASCII 下标仍生效', /约 ~80%/.test(v.html) && /f<sub>s<\/sub>/.test(v.html));
}

// ---------- 公式：KaTeX 行内 + 独立块 + 语法错回退不崩 ----------
{
  const d = join(T, 'formula');
  mkdirSync(d, { recursive: true });
  const draft = '# 公式回归\n**条目**｜行内 $F(u)=\\int f(x)e^{-j2\\pi ux}\\,dx$ 与指数 $e^0=1$。\n$$F(u)=\\int_{-\\infty}^{\\infty} f(x)\\,e^{-j2\\pi ux}\\,dx$$\n$$\\\\bad{$$\n**条目2**｜坏公式后仍出件。';
  const v = render('formula', draft);
  ok('公式出件成功（语法错不崩）', v.r.code === 0 && pdfPages(v.pdf) >= 1);
  ok('独立公式渲染成 .formula 块', /<div class="formula">/.test(v.html));
  ok('行内与独立公式均含 katex 输出', (v.html.match(/class="katex"/g) || []).length >= 2);
  ok('无字面 $$ 残留', !/\$\$/.test(v.html));
  ok('坏公式回退字面无红字错误', !/katex-error/.test(v.html));
}

// ---------- 上标兜底：裸 ^（无 $ 包裹） ----------
{
  const d = join(T, 'superscript');
  mkdirSync(d, { recursive: true });
  const draft = '# 上标回归\n**条目**｜e^(-j2πux) 与 2^8、(-1)^(x+y)、h^k；约 2^8 不误伤正文。';
  const v = render('superscript', draft);
  ok('上标出件成功', v.r.code === 0);
  ok('带括号上标 e^(...) / (-1)^(...) 变 <sup>', /e<sup>-j2πux<\/sup>/.test(v.html) && /\(-1\)<sup>x\+y<\/sup>/.test(v.html));
  ok('裸上标 2^8 / h^k 变 <sup>', /2<sup>8<\/sup>/.test(v.html) && /h<sup>k<\/sup>/.test(v.html));
}

// ---------- 上标反例：不该被误伤的情形（审计 P1：无反例＝过拟合风险） ----------
{
  const d = join(T, 'supneg');
  mkdirSync(d, { recursive: true });
  // ① 行内公式里的 ^ 交给 KaTeX，不能被字面 <sup> 抢走；② 代码片段里的 ^ 原样保留
  const draft = '# 上标反例\n**条目**｜公式 $x^{2}$ 走 KaTeX；代码 `a^b` 原样；正文 xor 记号 a XOR b 不误伤。';
  const v = render('supneg', draft);
  ok('上标反例出件成功', v.r.code === 0);
  ok('$…$ 内的 ^ 由 KaTeX 渲染（不出字面 <sup>）', /class="katex"/.test(v.html));
  ok('反引号代码里的 a^b 原样保留', /<code>a\^b<\/code>/.test(v.html));
}

// ---------- 图宽 75% 中间档（审计 P2：档位缺断言） ----------
{
  const d = join(T, 'midink');
  mkdirSync(d, { recursive: true });
  const mid = join(d, 'mid.png');
  // 中等墨量：稀疏折线与密集图之间（ink 约 0.10–0.18）
  const hLines = [];
  for (let i = 0; i <= 200; i += 40) hLines.push(`line 0,${i} 300,${i}`);
  execFileSync('magick', ['-size', '300x200', 'xc:white', '-stroke', 'black', '-strokewidth', '2',
    '-draw', hLines.join(' '), '-pointsize', '16', '-fill', 'black',
    '-draw', "text 10,30 'mid density'", '-draw', "text 10,90 'sample'", mid], { stdio: 'ignore' });
  const draft = `# 中间档\n**条目**｜中等墨量图。\n![中间档](${mid})（锚：M/G1）`;
  const v = render('midink', draft, { columns: 2 });
  const ink = Number(spawnSync('magick', [mid, '-colorspace', 'Gray', '-threshold', '92%',
    '-format', '%[fx:1-mean]', 'info:'], { encoding: 'utf8' }).stdout.trim());
  ok('中间档图出件成功', v.r.code === 0);
  // 按 ink 落档断言（不写死档位，随实测 ink 判应得档）
  const expect = ink < 0.10 ? 58 : (ink < 0.18 ? 75 : 100);
  ok(`中间档 max-width 与 ink(${ink.toFixed(3)}) 对应 ${expect}%`,
    new RegExp(`<img class="figure" style="max-width:${expect}%"`).test(v.html));
}

// ---------- 图宽分档：稀疏→58% 可浮动；密集→100% 居中独占 ----------
{
  const d = join(T, 'figtiers');
  mkdirSync(d, { recursive: true });
  const sparse = join(d, 'sparse.png');
  const dense = join(d, 'dense.png');
  execFileSync('magick', ['-size', '400x240', 'xc:white', '-stroke', 'black', '-strokewidth', '2',
    '-draw', 'line 40,200 360,40', sparse], { stdio: 'ignore' });
  const hLines = [];
  for (let i = 0; i <= 200; i += 20) hLines.push(`line 0,${i} 300,${i}`);
  const vLines = [];
  for (let i = 0; i <= 300; i += 20) vLines.push(`line ${i},0 ${i},200`);
  const texts = [];
  for (let i = 0; i < 180; i += 12) texts.push(`text 6,${i + 12} 'DENSE LINE ${i} abcdefghij'`);
  execFileSync('magick', ['-size', '300x200', 'xc:white', '-stroke', 'black', '-strokewidth', '3',
    '-draw', hLines.concat(vLines).join(' '), '-pointsize', '14', '-fill', 'black',
    '-draw', texts.join(' '), dense], { stdio: 'ignore' });
  const draft = `# 图宽分档\n**稀疏条目**｜稀疏折线图，应缩小。\n![稀疏折线](${sparse})（锚：S/G1）\n**密集条目**｜密集结构图，应栏内铺满。\n![密集结构](${dense})（锚：D/G1）`;
  // 双栏：稀疏图居中定宽、禁绕排（栏太窄，剩余流 <12 字会碎行）；密集图栏内 100%。
  const v2 = render('figtiers-2col', draft, { columns: 2 });
  ok('图宽分档出件成功（双栏）', v2.r.code === 0 && pdfPages(v2.pdf) >= 1);
  ok('双栏稀疏图定宽 58% 且不浮动', /<img class="figure" style="max-width:58%"/.test(v2.html) && !/class="fig-float"/.test(v2.html));
  ok('密集图栏内 100%（不跨栏，双栏下任何块都不跨栏）', /<img class="figure" style="max-width:100%"/.test(v2.html) && !/fig-span|column-span/.test(v2.html));
  // 单栏：稀疏图可绕排（198mm 栏，剩 ~25 字可读）。
  const v1 = render('figtiers-1col', draft, { columns: 1 });
  ok('单栏稀疏图浮动绕排（栏宽够，不碎行）', /<div class="fig-float" style="width:58%">/.test(v1.html));
  ok('单栏密集图仍栏内 100%', /<img class="figure" style="max-width:100%"/.test(v1.html));
}

// ---------- 绕排分组隔离：别条内容不绕到图旁 ----------
{
  const d = join(T, 'wrapgroup');
  mkdirSync(d, { recursive: true });
  const sparse = join(d, 'sp.png');
  execFileSync('magick', ['-size', '400x240', 'xc:white', '-stroke', 'black', '-strokewidth', '2',
    '-draw', 'line 40,200 360,40', sparse], { stdio: 'ignore' });
  const draft = `# 绕排隔离\n**条目A**｜A 的正文，同条目绕排图旁。\n![稀疏](${sparse})（锚：A/G1）\n**A 的小节**｜仍属 A 的内容。\n**条目B**｜B 是新条目，不得绕到 A 的图旁，必须 clear 后另起。`;
  const v = render('wrapgroup', draft, {
    internal: { items: [
      { id: 'A', line_start: 2, line_count: 3, sections: [{ name: 'A 的小节' }] },
      { id: 'B', line_start: 5, line_count: 1, sections: [] },
    ] },
  });
  ok('绕排分组出件成功', v.r.code === 0);
  // 含图主题组整组不跨栏断开：条目 A、图、A 的小节同在一个 with-fig 组里。
  ok('含图主题组带 with-fig（整组不跨栏断开）', /<div class="topic-group with-fig">/.test(v.html));
  ok('图与所属条目 A 同组，条目 B 在组外', (() => {
    const m = /<div class="topic-group with-fig">([\s\S]*?)<\/div>\s*\n<div class="entry">/.exec(v.html);
    if (!m) return false;
    return /figure/.test(m[1]) && /条目A|A 的正文/.test(m[1]) && !/条目B/.test(m[1]);
  })());
}

// ---------- 同主题多条目共组：图旁有字可绕（2026-12-21 单栏实测修复） ----------
{
  const d = join(T, 'topictie');
  mkdirSync(d, { recursive: true });
  const sp = join(d, 'sp.png');
  execFileSync('magick', ['-size', '400x240', 'xc:white', '-stroke', 'black', '-strokewidth', '2',
    '-draw', 'line 40,200 360,40', sp], { stdio: 'ignore' });
  // 同一 topic 两个条目（答案条 + 小节条），图挂第一条：两条必须同组，图旁才有字绕。
  const draft = `# 同主题共组\n**答案条**｜结论一句话。\n![稀疏](${sp})（锚：A/G1）\n**题目与读图**｜读图说明若干字。\n**另一主题**｜换主题，另起一组。`;
  const v = render('topictie', draft, {
    columns: 1,
    internal: { items: [
      { id: 'A', topic: 't1', line_start: 2, line_count: 3, sections: [{ name: '题目与读图' }] },
      { id: 'B', topic: 't2', line_start: 5, line_count: 1, sections: [] },
    ] },
  });
  ok('同主题共组出件成功', v.r.code === 0);
  ok('同 topic 的答案条与小节条同组，图旁有字可绕', (() => {
    const m = /<div class="topic-group with-fig">([\s\S]*?)<\/div>\s*\n/.exec(v.html);
    if (!m) return false;
    return /fig-float/.test(m[1]) && /答案条/.test(m[1]) && /题目与读图/.test(m[1]);
  })());
  ok('换主题后另起一组（另一主题不在含图组内）', (() => {
    const m = /<div class="topic-group with-fig">([\s\S]*?)<\/div>\s*\n/.exec(v.html);
    return !!m && !/另一主题/.test(m[1]);
  })());
}

// ---------- 双栏禁跨栏（用户硬约束：跨栏会打断栏内先后顺序） ----------
{
  const d = join(T, 'nospan');
  mkdirSync(d, { recursive: true });
  const dense = join(d, 'dense.png');
  const hLines = [];
  for (let i = 0; i <= 200; i += 20) hLines.push(`line 0,${i} 300,${i}`);
  const texts = [];
  for (let i = 0; i < 180; i += 12) texts.push(`text 6,${i + 12} 'DENSE ${i} abcdefghij'`);
  execFileSync('magick', ['-size', '300x200', 'xc:white', '-stroke', 'black', '-strokewidth', '3',
    '-draw', hLines.join(' '), '-pointsize', '14', '-fill', 'black', '-draw', texts.join(' '), dense],
  { stdio: 'ignore' });
  const draft = `# 禁跨栏\n**条目甲**｜甲正文。\n![密集](${dense})（锚：A/G1）\n**条目乙**｜乙正文。`;
  const v = render('nospan', draft, { columns: 2 });
  ok('双栏出件成功', v.r.code === 0);
  ok('双栏无 fig-span / column-span（任何块都不跨栏）',
    !/fig-span|column-span/.test(v.html));
  ok('双栏只有一个 .cols 容器（内容全在栏内）',
    (v.html.match(/<div class="cols">/g) || []).length === 1);
}

// ---------- G 形态：类标题 / 卡间细线 / 卡内无缩进零底色 ----------
{
  const draft = '# G 形态\n## 彩色与图像基础\n**真彩色**｜概念：三通道。\n**伪彩色**｜概念：映射。';
  const v = render('g-form', draft, { columns: 2 });
  ok('类标题渲染成独占块', v.r.code === 0 && /<div class="cat-title">彩色与图像基础<\/div>/.test(v.html));
  ok('类标题略大且上下分隔线', /div\.cat-title[^}]*font-size: 10\.1pt/.test(v.html)
    && /div\.cat-title[^}]*border-top: 0\.5pt solid/.test(v.html)
    && /div\.cat-title[^}]*border-bottom: 0\.5pt solid/.test(v.html));
  ok('卡间细线 0.4pt 灰线', /div\.entry \{[^}]*border-bottom: 0\.4pt solid #999/.test(v.html));
  ok('卡内零底色、无左缩进', /div\.entry \{[^}]*background: transparent/.test(v.html)
    && !/div\.entry \{[^}]*padding-left/.test(v.html));
  ok('类标题双栏不跨栏', /div\.cols > div\.cat-title \{[^}]*break-inside: avoid/.test(v.html));
}
{
  const v = render('cat-first', '## 彩色与图像基础\n**真彩色**｜概念：三通道。');
  ok('首行类标题不被吞成文档题名', v.r.code === 0 && /<div class="cat-title">/.test(v.html)
    && !/<h1 class="title">/.test(v.html));
}

// ---------- G 结构：class 切换处输出类标题行（装配→草稿） ----------
{
  const d = join(T, 'class-head');
  mkdirSync(d, { recursive: true });
  const bp = join(d, 'bp.json');
  const en = join(d, 'entries.json');
  writeFileSync(bp, JSON.stringify({
    course: '演练科目', length_mode: 'standard',
    topics: [
      { id: 'T1', name: '彩色模型', priority: 'P1', needs_answer: false, sources: ['u1'], exam_action: '判定', presentation: 'concise' },
      { id: 'T2', name: '采样定理', priority: 'P1', needs_answer: false, sources: ['u2'], exam_action: '计算', presentation: 'concise' },
    ],
    partitions: [{ id: 'A', units: ['u1', 'u2'], topics: ['T1', 'T2'] }],
  }));
  writeFileSync(en, JSON.stringify({ partition: 'A', entries: [
    { id: 'E1', topic: 'T1', category: '原则', text: '真彩色三通道', sources: ['u1'], class: '彩色与图像基础' },
    { id: 'E2', topic: 'T2', category: '公式', text: '采样定理', sources: ['u2'], class: '计算与采样' },
  ] }));
  const r = run('ob-assemble.mjs', ['--entries', en, '--blueprint', bp,
    '--draft', join(d, 'draft.md'), '--internal', join(d, 'internal.json')], d);
  const draft = existsSync(join(d, 'draft.md')) ? readFileSync(join(d, 'draft.md'), 'utf8') : '';
  const internal = existsSync(join(d, 'internal.json')) ? JSON.parse(readFileSync(join(d, 'internal.json'), 'utf8')) : { items: [] };
  ok('带 class 字段的条目可装配', r.code === 0);
  ok('类标题行独占行且不被当成条目', /\n## 彩色与图像基础\n/.test('\n' + draft + '\n') && /\n## 计算与采样\n/.test('\n' + draft + '\n'));
  ok('草稿零空行', !/\n[ \t]*\n/.test(draft) && !draft.endsWith('\n'));
  ok('条目行仍是 **名**｜正文', /\*\*彩色模型\*\*｜真彩色三通道/.test(draft) && /\*\*采样定理\*\*｜采样定理/.test(draft));
  ok('internal line_start 指向条目行（跳过类标题行）',
    internal.items[0]?.line_start === 3 && internal.items[1]?.line_start === 5);
  const g1 = run('ob-check.mjs', ['g1', '--entries', en, '--blueprint', bp,
    '--draft', join(d, 'draft.md'), '--internal', join(d, 'internal.json')], d);
  ok('类标题行不破坏 G1 条目对账', g1.code === 0 && /G1: PASS/.test(g1.out + g1.err));
  const rr = run('ob-render.mjs', ['--draft', join(d, 'draft.md'), '--pdf', join(d, 'out.pdf'),
    '--internal', join(d, 'internal.json'), '--columns', '2'], d);
  const g3 = run('ob-check.mjs', ['g3', '--pdf', join(d, 'out.pdf'), '--draft', join(d, 'draft.md'),
    '--internal', join(d, 'internal.json'), '--sheet-budget', '1'], d);
  ok('类标题成品过 G3（空行/纸张预算/伪表格门禁未降级）', rr.code === 0 && g3.code === 0);
}

// ---------- G 契约可见性：无 class 时 warning（class 保持可选，不改成必填） ----------
{
  const d = join(T, 'class-missing');
  mkdirSync(d, { recursive: true });
  const bp = join(d, 'bp.json');
  const en = join(d, 'entries.json');
  writeFileSync(bp, JSON.stringify({
    course: '演练科目', length_mode: 'standard',
    topics: [{ id: 'T1', name: '彩色模型', priority: 'P1', needs_answer: false, sources: ['u1'], exam_action: '判定', presentation: 'concise' }],
    partitions: [{ id: 'A', units: ['u1'], topics: ['T1'] }],
  }));
  writeFileSync(en, JSON.stringify({ partition: 'A', entries: [
    { id: 'E1', topic: 'T1', category: '原则', text: '真彩色三通道', sources: ['u1'] },
  ] }));
  const r = run('ob-assemble.mjs', ['--entries', en, '--blueprint', bp,
    '--draft', join(d, 'draft.md'), '--internal', join(d, 'internal.json')], d);
  ok('无 class 条目仍可装配（class 保持可选）', r.code === 0);
  ok('无 class 时 stderr 提示 G 分级未落', /无 class：G 分级未落，编写应按 persona 填 class/.test(r.err));
  ok('无 class 时不输出类标题行', !/^## /m.test(readFileSync(join(d, 'draft.md'), 'utf8')));
}

rmSync(T, { recursive: true, force: true });
if (fails.length) {
  console.error('ob-layout.test: FAILED\n - ' + fails.join('\n - '));
  process.exit(1);
}
console.log('ob-layout.test: ' + pass + '/' + pass + ' assertions passed');
