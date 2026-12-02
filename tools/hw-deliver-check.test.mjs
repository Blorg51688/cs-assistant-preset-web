#!/usr/bin/env node
// hw-deliver-check 回归测试（造临时 run 目录，跑真脚本，断言 HARD 码）。
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const SCRIPT = fileURLToPath(new URL('./hw-deliver-check.mjs', import.meta.url));
let pass = 0;
const ok = (label, fn) => { fn(); pass += 1; console.log(`  ok ${label}`); };

function makeRun({ delivery = '文件', questions = [1, 2] } = {}) {
  const run = mkdtempSync(join(tmpdir(), 'hw-deliver-'));
  mkdirSync(join(run, '回执'), { recursive: true });
  writeFileSync(join(run, '回执', 'HW-job-x.json'), JSON.stringify({
    facts: { delivery, questions: questions.map((no) => ({ no: String(no) })) },
  }));
  return run;
}
function manifest(run, files) {
  const rels = files.map((f) => relative(run, f)).join('\n') + '\n';
  writeFileSync(join(run, '交付清单.txt'), rels);
}
function runCheck(run) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, run], { encoding: 'utf8' }) };
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
}
function mk(run, p, content = 'x') {
  const full = join(run, p);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
  return full;
}
// 单页纯文本 PDF（Helvetica/ASCII，够 W11/W12 假体用）；text 按 ~85 字符一行自动换行
function genTextPdf(run, name, text) {
  mkdirSync(join(run, '交付'), { recursive: true });
  const gen = join(run, `gen-${name.replace(/[^\w]/g, '_')}.py`);
  const esc = (s) => s.replace(/([()\\])/g, '\\$1');
  const lines = [];
  for (let i = 0; i < text.length; i += 85) lines.push(text.slice(i, i + 85));
  writeFileSync(gen, [
    'import sys',
    'objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", None,',
    '  b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]',
    "parts = []",
    ...lines.map((ln, i) => `parts.append(b"BT /F1 11 Tf 1 0 0 1 60 ${780 - i * 18} Td (${esc(ln)}) Tj ET")`),
    "body = b'\\n'.join(parts)",
    'objs[3] = b"<< /Length %d >>\\nstream\\n" % len(body) + body + b"\\nendstream"',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', name);
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  return pdf;
}
// 单页位图 PDF（100x100 灰度图放大到 200pt ≈ 36ppi）
function genBitmapPdf(run, name = 'lowdpi.pdf') {
  mkdirSync(join(run, '交付'), { recursive: true });
  const gen = join(run, `gen-${name.replace(/[^\w]/g, '_')}.py`);
  writeFileSync(gen, [
    'import sys, zlib',
    'raw = b"\\x00" * 100 * 100',
    'img = zlib.compress(raw)',
    'body = b"q 200 0 0 200 50 500 cm /Im1 Do Q"',
    'objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>",',
    '  b"<< /Length %d >>\\nstream\\n" % len(body) + body + b"\\nendstream",',
    '  b"<< /Type /XObject /Subtype /Image /Width 100 /Height 100 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length %d >>\\nstream\\n" % len(img) + img + b"\\nendstream"]',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', name);
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  return pdf;
}
function setStem(run, stem) {
  writeFileSync(join(run, '回执', 'HW-job-x.json'), JSON.stringify({
    facts: { delivery: '文件', questions: [{ no: '1', stem }] },
  }));
}

// 正例：清单 = 交付夹文件
{
  const run = makeRun();
  const a = mk(run, '交付/1/a.md', '# 1\n');
  const b = mk(run, '交付/2/b.md', '# 2\n');
  manifest(run, [a, b]);
  const r = runCheck(run);
  ok('正例 HARD 0', () => assert.equal(r.code, 0));
  ok('正例输出', () => assert.match(r.out, /HARD 0/));
  rmSync(run, { recursive: true, force: true });
}

// D0 缺清单
{
  const run = makeRun();
  mk(run, '交付/1/a.md');
  const r = runCheck(run);
  ok('缺清单 → D0', () => assert.match(r.out, /D0/));
  rmSync(run, { recursive: true, force: true });
}

// D7 清单外文件（散图）
{
  const run = makeRun({ questions: [1] });
  const a = mk(run, '交付/1/a.md');
  mk(run, '交付/1/figures/x.png', 'png');
  manifest(run, [a]);
  const r = runCheck(run);
  ok('清单外散图 → D7', () => assert.match(r.out, /D7/));
  rmSync(run, { recursive: true, force: true });
}

// D8 清单声明但不存在
{
  const run = makeRun({ questions: [1] });
  const a = mk(run, '交付/1/a.md');
  manifest(run, [a, join(run, '交付/1/missing.pdf')]);
  const r = runCheck(run);
  ok('清单缺文件 → D8', () => assert.match(r.out, /D8/));
  rmSync(run, { recursive: true, force: true });
}

// D9 __pycache__
{
  const run = makeRun({ questions: [1] });
  const a = mk(run, '交付/1/a.md');
  mk(run, '交付/1/__pycache__/a.cpython-313.pyc', 'pyc');
  manifest(run, [a]);
  const r = runCheck(run);
  ok('pycache → D9', () => assert.match(r.out, /D9/));
  rmSync(run, { recursive: true, force: true });
}

// D3 空文件（清单内）
{
  const run = makeRun({ questions: [1] });
  const a = mk(run, '交付/1/a.md', '');
  manifest(run, [a]);
  const r = runCheck(run);
  ok('空文件 → D3', () => assert.match(r.out, /D3/));
  rmSync(run, { recursive: true, force: true });
}

// D6 坏 docx
{
  const run = makeRun({ questions: [1] });
  const a = mk(run, '交付/1/x.docx', 'not a zip');
  manifest(run, [a]);
  const r = runCheck(run);
  ok('坏 docx → D6', () => assert.match(r.out, /D6/));
  rmSync(run, { recursive: true, force: true });
}

// W6 空白页（真实统计，造一份 2 页 PDF：p1 有字、p2 空白）
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '交付'), { recursive: true });
  const gen = join(run, 'gen.py');
  writeFileSync(gen, [
    'import sys',
    'objs = [',
    '  b"<< /Type /Catalog /Pages 2 0 R >>",',
    '  b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R >>",',
    '  None, None,',
    '  b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",',
    ']',
    'st = b"BT /F1 12 Tf 72 720 Td (page one has enough text to pass the threshold check) Tj ET"',
    'objs[4] = b"<< /Length %d >>\\nstream\\n" % len(st) + st + b"\\nendstream"',
    'objs[5] = b"<< /Length 0 >>\\nstream\\n\\nendstream"',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', 'x.pdf');
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W6 空白页被抓', () => assert.match(r.out, /W6.*空白页/));
  rmSync(run, { recursive: true, force: true });
}

// W7 有序列表编号跨题接续（造 2 页 PDF：第1页 1./2.、标题、3./4.；第2页 7./8. 接续）
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '交付'), { recursive: true });
  const gen = join(run, 'gen7.py');
  writeFileSync(gen, [
    'import sys',
    'objs = [',
    '  b"<< /Type /Catalog /Pages 2 0 R >>",',
    '  b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",',
    '  None,',
    '  b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",',
    ']',
    "items = ['1. first item of list A', '2. second item of list A', '## Section B', '3. first item of list B', '4. second item of list B']",
    "body = b'BT /F1 11 Tf'",
    "y = 780",
    "for t in items:",
    "    body += b' 1 0 0 1 60 %d Tm (' % y + t.encode() + b') Tj'",
    "    y -= 20",
    "body += b' ET'",
    'objs[3] = b"<< /Length %d >>\\nstream\\n" % len(body) + body + b"\\nendstream"',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', 'x.pdf');
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W7 抓「标题后编号接续」', () => assert.match(r.out, /W7.*跨题接续/));
  rmSync(run, { recursive: true, force: true });
}

// W8 md 表格未渲染（PDF 里含 | a | b | 行）
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '交付'), { recursive: true });
  const gen = join(run, 'gen8.py');
  writeFileSync(gen, [
    'import sys',
    'objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", None,',
    '  b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]',
    "body = b'BT /F1 11 Tf 1 0 0 1 60 780 Tm (| op | seg1 | seg2 |) Tj ET'",
    'objs[3] = b"<< /Length %d >>\\nstream\\n" % len(body) + body + b"\\nendstream"',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', 'x.pdf');
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W8 抓「md 表格未渲染」', () => assert.match(r.out, /W8.*管道符/));
  rmSync(run, { recursive: true, force: true });
}

// W9 图源码语法错误
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '交付'), { recursive: true });
  mkdirSync(join(run, '答案', 'figures'), { recursive: true });
  const a = mk(run, '交付/1/a.md', '# 1\n');
  writeFileSync(join(run, '答案', 'figures', 'q1.dot'), 'digraph { a -> b\n'); // 缺右括号
  manifest(run, [a]);
  const r = runCheck(run);
  ok('W9 抓「图源码语法错误」', () => assert.match(r.out, /W9.*语法错误/));
  rmSync(run, { recursive: true, force: true });
}

// W10 题面要求「代码附最后」但成品无代码
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '交付'), { recursive: true });
  // 题面含「将代码附在课程报告的最后」
  writeFileSync(join(run, '回执', 'HW-job-x.json'), JSON.stringify({
    facts: { delivery: '文件', questions: [{ no: '1', stem: '要求：完成课程报告。2、将实现的代码附在课程报告的最后。' }] },
  }));
  const gen = join(run, 'gen10.py');
  writeFileSync(gen, [
    'import sys',
    'objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",',
    '  b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", None,',
    '  b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]',
    "body = b'BT /F1 11 Tf 1 0 0 1 60 780 Tm (just report text no code at all here) Tj ET'",
    'objs[3] = b"<< /Length %d >>\\nstream\\n" % len(body) + body + b"\\nendstream"',
    'out = bytearray(b"%PDF-1.4\\n"); offs = []',
    'for i, o in enumerate(objs, 1):',
    '    offs.append(len(out)); out += b"%d 0 obj\\n" % i + o + b"\\nendobj\\n"',
    'xref = len(out)',
    'out += b"xref\\n0 %d\\n0000000000 65535 f \\n" % (len(objs) + 1)',
    'for off in offs: out += b"%010d 00000 n \\n" % off',
    'out += b"trailer\\n<< /Size %d /Root 1 0 R >>\\nstartxref\\n%d\\n%%%%EOF\\n" % (len(objs) + 1, xref)',
    'open(sys.argv[1], "wb").write(out)',
  ].join('\n'));
  const pdf = join(run, '交付', 'x.pdf');
  execFileSync('python3', [gen, pdf], { stdio: 'ignore' });
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W10 抓「题面要求附码但成品无代码」', () => assert.match(r.out, /W10.*附录代码缺失/));
  rmSync(run, { recursive: true, force: true });
}

// 网页目标跳过
{
  const run = makeRun({ delivery: '网页' });
  const r = runCheck(run);
  ok('网页目标跳过', () => assert.match(r.out, /非文件目标/));
  rmSync(run, { recursive: true, force: true });
}

console.log(`hw-deliver-check.test: ${pass}/${pass} assertions passed`);
// ── W11 位图分辨率 ─────────────────────────────────────────
{
  const run = makeRun({ questions: [1] });
  const pdf = genBitmapPdf(run, 'lowdpi.pdf');
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W11 抓「位图 ppi < 150」', () => assert.match(r.out, /W11.*36ppi/));
  rmSync(run, { recursive: true, force: true });
}

// ── W12 内容保真 ──────────────────────────────────────────
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '答案'), { recursive: true });
  const md = mk(run, '答案/1.md', `1. 本题解答如下。${'正文内容一句话接着一句话往下写，足够长以超过归一化阈值。'.repeat(12)}`);
  const pdf = genTextPdf(run, 'cover.pdf',
    `cover page abstract acknowledgement introduction preface ${'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor '.repeat(6)}${'x'.repeat(40)}`);
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W12 抓「成品比答案源多出内容」', () => assert.match(r.out, /W12.*多/));
  rmSync(run, { recursive: true, force: true });
}
{
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '答案'), { recursive: true });
  mk(run, '答案/1.md', `1. 本题解答。${'这句结论必须出现在成品里否则就是漏印，重复多遍凑足归一化长度阈值。'.repeat(8)}`);
  const pdf = genTextPdf(run, 'short.pdf', 'only a tiny fragment here');
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('W12 抓「答案源没进成品（漏印）」', () => assert.match(r.out, /W12.*少/));
  rmSync(run, { recursive: true, force: true });
}
// W12 干净：hw-render 出件（同源 md + 矢量图）→ 无 W12、无 W5、无 W11
{
  const RENDER = fileURLToPath(new URL('./hw-render.mjs', import.meta.url));
  const run = makeRun({ questions: [1] });
  mkdirSync(join(run, '答案', 'figures'), { recursive: true });
  mkdirSync(join(run, '交付'), { recursive: true });
  const md = mk(run, '答案/1.md', '1. 用极大极小搜索求五子棋落子，评估函数取连子数与活性的加权和。\n\n'
    + '1. 根节点枚举全部空位，取评估值最大者。2. 每层做 α-β 剪枝，剪掉不可能更优的分支。'
    + '3. 深度三时节点数约千万级，需要置换表去重控制规模。\n\n'
    + '图1-1 给出深度三的博弈树结构，根节点对应当前局面。\n\n'
    + '```python\ndef minimax(node, depth):\n    if depth == 0 or node.is_terminal():\n        return node.evaluate()\n    return max(minimax(c, depth - 1) for c in node.children())\n```\n');
  writeFileSync(join(run, '答案', 'figures', 'q1-1.dot'),
    'digraph G { rankdir=LR; A [label="根"]; B [label="层一"]; C [label="层二"]; A -> B; B -> C; }');
  const pdf = join(run, '交付', '1', '报告.pdf');
  mkdirSync(join(run, '交付', '1'), { recursive: true });
  execFileSync(process.execPath, [RENDER, '--out', pdf, '--md', join(run, '答案', '1.md'),
    '--figures', join(run, '答案', 'figures'), '--title', '博弈'], { stdio: 'pipe' });
  setStem(run, '完成课程报告，将实现的代码附在课程报告的最后。');
  manifest(run, [pdf]);
  const r = runCheck(run);
  ok('hw-render 出件：无 W5/W11/W12', () => {
    assert.doesNotMatch(r.out, /W5/);
    assert.doesNotMatch(r.out, /W11/);
    assert.doesNotMatch(r.out, /W12/);
  });
  rmSync(run, { recursive: true, force: true });
}
