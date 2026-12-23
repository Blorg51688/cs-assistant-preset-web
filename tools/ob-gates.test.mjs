#!/usr/bin/env node
// 开卷线门禁回归：合成数据 + 真渲染一页作 PASS 基线，五类必须被抓的负例各跑一遍。
// 2026-12-12 新增：条目排版（entry 间距/标题换行，[图] 占位行渲染）、图锚闭合、
// 课堂口吻、内链 WARN（详见 T34）/详见〈条目标题〉合法。
// 2026-12-16 质量优先重构：G0 源检查/主写区唯一、确认表 Markdown+JSON、完整内容去重、
// 必答与 P1 保护、复核丢弃与逐条裁剪、internal 行号定位。
//
// 为什么用真渲染而不是桩：G3 判的是 PDF 本体（页数、pdftotext、像素色彩），
// 只要不真出件，禁入词与彩检就测不到；这类门禁最怕「看起来在测，其实没跑」。
//
// 用法：node tools/ob-gates.test.mjs      （退出码 0=全过，1=有失败）
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { OB_FLAGS, parseObArgs } from './lib/ob-args.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const RENDER = join(HERE, 'ob-render.mjs');
const CHECK = join(HERE, 'ob-check.mjs');
const ASSEMBLE = join(HERE, 'ob-assemble.mjs');
const ROOT = mkdtempSync(join(tmpdir(), 'ob-gates-'));

let passed = 0;
const failed = [];
function test(label, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok ${label}`);
  } catch (e) {
    failed.push(label);
    console.log(`  FAIL ${label}`);
    console.log(String((e && e.message) || e).split('\n').map((l) => '    ' + l).join('\n'));
  }
}

// CLI 无值 flag 登记守卫（2026-12-19 审计 P1：--no-figures 漏登记 → 吃掉下一参数、禁图静默失效）。
// USAGE 里的裸 flag 必须全部在 OB_FLAGS；解析后各布尔 flag 不得污染后续参数。
test('ob-run USAGE 的全部无值 flag 都在 OB_FLAGS 白名单', () => {
  const src = readFileSync(join(HERE, 'ob-run.mjs'), 'utf8');
  const usage = (src.match(/const USAGE='([^']*)'/) ?? [])[1];
  assert.ok(usage, '找不到 USAGE 字符串');
  const bare = [...usage.matchAll(/\[--([a-z-]+)(?=\s*\||\])/g)].map((m) => '--' + m[1]);
  assert.ok(bare.length >= 4, `裸 flag 解析过少：${bare.join(',')}`);
  for (const flag of bare) assert.ok(OB_FLAGS.has(flag), `USAGE 的 ${flag} 未登记进 OB_FLAGS（会吃下一参数）`);
});
test('--no-figures 单独/连用都不吃后续参数', () => {
  assert.deepEqual(parseObArgs(['--no-figures']), { note: [], outline: [], 'no-figures': true });
  const mixed = parseObArgs(['--subject', '/tmp/x', '--no-figures', '--columns', '2', '--debug']);
  assert.equal(mixed['no-figures'], true);
  assert.equal(mixed.columns, '2', '--no-figures 不得吃掉 --columns 的值');
  assert.equal(mixed.debug, true, '--no-figures 不得吃掉 --debug');
});

function run(script, args) {
  try {
    return {
      code: 0,
      out: execFileSync(process.execPath, [script, ...args], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000,
      }),
    };
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout || '') + String(e.stderr || '') };
  }
}

const j = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n');

// ── 合成数据：一门课三个主题、两个分区、四条条目（S2-E2 被 dedupe 丢掉）──
function fixtures(name) {
  const d = join(ROOT, name);
  mkdirSync(d, { recursive: true });
  const p = {
    dir: d,
    ingest: join(d, 'ingest.json'),
    blueprint: join(d, 'bp.json'),
    notes: join(d, 'notes.md'),
    outline: join(d, 'outline.md'),
    s1: join(d, 'S1.json'),
    s2: join(d, 'S2.json'),
    internal: join(d, 'internal.json'),
    internalPair: join(d, 'internal-pair.json'),
    draft: join(d, 'draft.md'),
    pdf: join(d, 'manual.pdf'),
  };
  j(p.ingest, {
    generated_at: '2026-12-11T05:00:00Z',
    src_root: '/src/人机交互',
    files: [
      { path: '/src/人机交互/第2章.pptx', kind: 'pptx', units: [
        { id: 'ch2-u1', title: '可用性', text: '可用性包括有效性、效率与满意度。', images: [] }] },
      { path: '/src/人机交互/第4章.pptx', kind: 'pptx', units: [
        { id: 'ch4-u1', title: '格式塔', text: '接近、相似、闭合、连续、共同命运。', images: [] },
        { id: 'ch4-u2', title: '菲兹定律', text: 'T = a + b log2(D/W + 1)。', images: ['/src/人机交互/图/f1.png'] }] },
      { path: '/src/人机交互/笔记.txt', kind: 'txt', units: [
        { id: 'n1-u1', title: '笔记', text: '小目标更容易点中。', images: [] }] },
    ],
  });
  j(p.blueprint, {
    course: '人机交互',
    length_mode: 'standard',
    topics: [
      { id: 'T1', name: '菲兹定律', priority: 'P1', needs_answer: true, sources: ['ch4-u2'] },
      { id: 'T2', name: '格式塔原则', priority: 'P2', needs_answer: false, sources: ['ch4-u1'] },
      { id: 'T3', name: '可用性', priority: 'P3', needs_answer: false, sources: ['ch2-u1', 'n1-u1'] },
    ],
    partitions: [
      { id: 'S1', units: ['ch2-u1', 'ch4-u1'], topics: ['T1', 'T2'] },
      { id: 'S2', units: ['ch4-u2', 'n1-u1'], topics: ['T3'] },
    ],
  });
  writeFileSync(p.notes, '笔记：菲兹定律用于按钮尺寸取舍。\n');
  writeFileSync(p.outline, '提纲：1 菲兹定律 2 格式塔 3 可用性\n');

  const e1 = {
    id: 'S1-E1', topic: 'T1', category: '公式',
    text: '反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。', sources: ['ch4-u2'],
  };
  const e2 = {
    id: 'S1-E2', topic: 'T2', category: '原则',
    text: '接近、相似、闭合、连续、共同命运构成格式塔组织律。', sources: ['ch4-u1'],
  };
  const e3 = {
    id: 'S2-E1', topic: 'T3', category: '定义',
    text: '可用性等于有效性、效率、满意度三个维度。', sources: ['ch2-u1'],
  };
  const e4 = {
    id: 'S2-E2', topic: 'T3', category: '定义',
    text: e3.text, sources: ['ch2-u1'],
  };
  const e5 = {
    id: 'S1-E3', topic: 'T1', category: '答案',
    text: '原题：反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。', sources: ['ch4-u2'],
  };
  j(p.s1, { partition: 'S1', entries: [e1, e2, e5] });
  j(p.s2, { partition: 'S2', entries: [e3, e4] });
  j(p.internal, {
    items: [
      { ...e1, priority: 'P1' }, { ...e5, priority: 'P1' },
      { ...e2, priority: 'P2' }, { ...e3, priority: 'P3' },
    ],
    dropped: [{ id: 'S2-E2', reason: 'dedupe', kept_id: 'S2-E1', topic: 'T3', sources: ['ch2-u1'] }],
  });
  const draft = [
    '人机交互 开卷手册',
    `**菲兹定律**｜${e1.text}`,
    `**菲兹定律**｜${e5.text}`,
    `**格式塔原则**｜${e2.text}`,
    `**可用性**｜${e3.text}`,
  ];
  writeFileSync(p.draft, draft.join('\n') + '\n');
  return p;
}

const g0 = (p) => run(CHECK, ['g0', '--ingest', p.ingest, '--blueprint', p.blueprint,
  '--notes', p.notes, '--outline', p.outline]);

// 让 T2 从 P2 降成 P3，给排版负例用（negative fixtures 只给一条条目也能过覆盖检查）。
const relaxP2 = (p) => {
  const bp = JSON.parse(readFileSync(p.blueprint, 'utf8'));
  bp.topics = bp.topics.map((t) => (t.id === 'T2' ? { ...t, priority: 'P3' } : t));
  j(p.blueprint, bp);
};
const g1 = (p, extra = [], internal = null) => run(CHECK, ['g1',
  '--entries', p.s1, '--entries', p.s2, '--blueprint', p.blueprint, '--ingest', p.ingest,
  '--draft', p.draft, '--internal', internal || p.internal, ...extra]);
const g3 = (p, pdf, extra = []) => run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, ...extra]);

// ── 基线：合成数据全过 + 真渲染一页 ───────────────────────────
const F = fixtures('base');
let renderMs = 0;
let pageOne = null;

test('g0 合成数据 → PASS', () => {
  const r = g0(F);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G0: PASS/);
});

test('g1 合成数据 → PASS', () => {
  const r = g1(F);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G1: PASS/);
});

test('ob-render 真渲染一页 → 页数 1', () => {
  const t0 = Date.now();
  const r = run(RENDER, ['--draft', F.draft, '--pdf', F.pdf]);
  renderMs = Date.now() - t0;
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /页数: 1/, r.out);
  pageOne = F.pdf;
  console.log(`    渲染耗时 ${renderMs} ms`);
});

test('g3 一页成品 → PASS', () => {
  const r = g3(F, pageOne);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G3: PASS/);
});

test('g3 single-sheet 一页 → PASS（上限 2）', () => {
  const r = g3(F, pageOne, ['--length-mode', 'single-sheet']);
  assert.equal(r.code, 0, r.out);
});

test('g1 --confirmed-blueprint → 只出对照报告且 exit 0', () => {
  const r = run(CHECK, ['g1', '--blueprint', F.blueprint, '--confirmed-blueprint', F.blueprint]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /对照报告/);
});

test('两个脚本 --help → exit 0', () => {
  assert.equal(run(RENDER, ['--help']).code, 0);
  assert.equal(run(CHECK, ['--help']).code, 0);
});

// ── 负例 0：草稿空行 ─────────────────────────────────────
test('负例 draft 含空行 → g3 exit 1', () => {
  const p = fixtures('blank');
  const bad = join(p.dir, 'blank.md');
  writeFileSync(bad, '人机交互 开卷手册\n**菲兹定律**｜一。\n\n**格式塔原则**｜二。\n');
  const r = run(CHECK, ['g3', '--pdf', pageOne, '--draft', bad]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /空行/);
});

// ── 负例 1：缺 P1 ─────────────────────────────────────────
test('负例 缺 P1 → g1 exit 1 且点名主题', () => {
  const p = fixtures('no-p1');
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-E2', topic: 'T2', category: '原则', text: '接近、相似、闭合、连续、共同命运构成格式塔组织律。', sources: ['ch4-u1'] },
  ] });
  j(p.internal, {
    items: [{ id: 'S1-E2', topic: 'T2', priority: 'P2', category: '原则',
      text: '接近、相似、闭合、连续、共同命运构成格式塔组织律。', sources: ['ch4-u1'] }],
    dropped: [],
  });
  writeFileSync(p.draft, '人机交互 开卷手册\n**格式塔原则**｜接近、相似、闭合、连续、共同命运构成格式塔组织律。\n');
  const r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /P1 主题没有条目：T1/);
});

// ── 答案偏离（2026-12-20 审计整改）：必答主题缺答案条目，无声明 FAIL、有 blocked 声明降 WARN ──
// 基于 base 完整数据，只删 T1 的答案条目 S1-E3（其余区/账本不动，避免夹具自身脏）。
const omitAnswer = (name) => {
  const p = fixtures(name);
  const s1 = JSON.parse(readFileSync(p.s1,'utf8'));
  s1.entries = s1.entries.filter(e=>e.id!=='S1-E3');
  j(p.s1, s1);
  const it = JSON.parse(readFileSync(p.internal,'utf8'));
  it.items = it.items.filter(e=>e.id!=='S1-E3');
  j(p.internal, it);
  const lines = readFileSync(p.draft,'utf8').split('\n').filter(l=>!l.includes('原题：反应时间'));
  writeFileSync(p.draft, lines.join('\n'));
  return p;
};
test('答案偏离：必答主题无答案条目且未声明 → g1 FAIL', () => {
  const p = omitAnswer('answer-dev-nodecl');
  const r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /必答主题 T1.*缺 category=答案/);
});
test('答案偏离：声明 blocked 后 → g1 WARN 且 exit 0（交复核裁定）', () => {
  const p = omitAnswer('answer-dev-blocked');
  const dev = p.blueprint + '.deviations';
  j(dev, [{topic:'T1',kind:'blocked',reason:'源无完整推导，降级为定义式',missing:['答案条目']}]);
  const r = g1(p, ['--deviations', dev]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /已声明偏离.*交复核/);
});

// ── 负例 2：重复条目 ──────────────────────────────────────
test('负例 重复条目 → g1 exit 1 报重复 id 与同主题同文', () => {
  const p = fixtures('dup');
  const text = '反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。';
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-E1', topic: 'T1', category: '公式', text, sources: ['ch4-u2'] },
    { id: 'S1-E1', topic: 'T1', category: '公式', text, sources: ['ch4-u2'] },
    { id: 'S1-E2', topic: 'T2', category: '原则', text: '接近、相似、闭合、连续、共同命运构成格式塔组织律。', sources: ['ch4-u1'] },
  ] });
  const r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /重复条目 id：S1-E1/);
  assert.match(r.out, /同主题同文重复/);
});

// ── 嫌疑 3：禁入词/伪表格 → 只出嫌疑清单，交复核做实，g3 不终判（2026-12-18 用户裁定）──
test('禁入词「待核」/伪表格 → g3 出嫌疑清单、exit 0（复核裁决）', () => {
  const p = fixtures('banned');
  const bad = join(p.dir, 'bad-draft.md');
  writeFileSync(bad, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。',
    '**待核**｜这一条还没定。',
    '**数据来源对照**｜IP 客观世界 | CG 主观世界 | 区别在映射 | 应用在遥感。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'bad.pdf');
  assert.equal(run(RENDER, ['--draft', bad, '--pdf', pdf]).code, 0);
  const suspects = join(p.dir, 'suspects.json');
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', bad, '--suspects', suspects]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /禁入词嫌疑「待核」/);
  const data = JSON.parse(readFileSync(suspects, 'utf8'));
  assert.ok(data.suspects.some((s) => s.kind === '禁入词' && s.word === '待核'));
  assert.ok(data.suspects.some((s) => s.kind === '伪表格'));
});

// ── 负例 4：彩色 PDF（magick 造红图 → 渲染成 PDF）────────────
test('负例 彩色 PDF → g3 exit 1 报饱和度', () => {
  const p = fixtures('color');
  const red = join(p.dir, 'red.png');
  let hasMagick = true;
  try { execFileSync('magick', ['-size', '400x300', 'xc:red', red], { stdio: 'ignore' }); }
  catch { hasMagick = false; }
  assert.ok(hasMagick, '缺少 magick，无法造彩色样本');
  const draft = join(p.dir, 'red-draft.md');
  writeFileSync(draft, ['纯色块自检', `![](` + red + ')' ].join('\n') + '\n');
  const pdf = join(p.dir, 'red.pdf');
  assert.equal(run(RENDER, ['--draft', draft, '--pdf', pdf]).code, 0);
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', draft]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /有彩色像素/);
});

// ── 负例 5：single-sheet 超 2 页 ───────────────────────────
test('负例 single-sheet 超 2 页 → g3 exit 1', () => {
  const p = fixtures('overflow');
  const long = join(p.dir, 'long.md');
  const rows = ['长稿'];
  for (let i = 1; i <= 300; i += 1) {
    rows.push(`**条目${i}**｜这是用于测试页数上限的一条正文，长度适中，包含中文与数字 ${i}，写到行末后继续换行排版。`);
  }
  writeFileSync(long, rows.join('\n') + '\n');
  const pdf = join(p.dir, 'long.pdf');
  assert.equal(run(RENDER, ['--draft', long, '--pdf', pdf]).code, 0);
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', long, '--length-mode', 'single-sheet']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /超过上限 2/);
});

// ── 2026-12-12 新增：排版与口吻（修复清单②③）────────────────

// ①带 [图] 占位行的 draft（note 非空）渲染后 G3 过：
//    占位行本身进正文文字；note 非空即图锚闭合成立，图锚「（图S3）」不算悬空。
test('[图] 占位行（note 非空）渲染 → G3 PASS', () => {
  const p = fixtures('fig-ok');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，如图所示（图S3）。',
    '[图]（锚：S3）菲兹定律示意：目标距离 D 与宽度 W 决定反应时间。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'fig-ok.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G3: PASS/);
});

// ①b 草稿里直接带真实图（整行图）+ 图锚 → pdfimages 数出图对象，G3 过。
test('真实图 + 图锚 → G3 PASS', () => {
  const p = fixtures('fig-real');
  relaxP2(p);
  const png = join(p.dir, 'fig.png');
  execFileSync('magick', ['-size', '300x200', 'xc:white', png], { stdio: 'ignore' });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，如图所示（图S3）。',
    `![](${png})`,
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'fig-real.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 0, r.out);
});

// ①c 图锚闭合按 ID 配对（票 10 遗留①，2026-12-13）：给 g3 传 --internal（装配记账）后，
// 占位锚必须逐个对上记账里的 条目id/图id，记账里登记的图必须有对应占位行。
// 正例：锚「S1-E1/G1」对上记账 → PASS（不再只看「有没有占位行」）。
test('[图] 占位行 + --internal 记账锚配对 → G3 PASS', () => {
  const p = fixtures('fig-pair-ok');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，如图所示（图S3）。',
    '[图]（锚：S1-E1/G1）菲兹定律示意：目标距离 D 与宽度 W 决定反应时间。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internalPair, {
    items: [{ id: 'S1-E1', figures: [{ id: 'G1' }] }, { id: 'S2-E1' }],
    dropped: [],
  });
  const pdf = join(p.dir, 'fig-pair-ok.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf, ['--internal', p.internalPair]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G3: PASS/);
});

// 负例 5：占位锚拼错（记账里没有 S1-E9/G9）→ --internal 配对抓，存在级判据放行的假绿被关掉。
test('负例 占位锚对不上记账 → g3 --internal exit 1', () => {
  const p = fixtures('fig-pair-bad-anchor');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，如图所示（图S3）。',
    '[图]（锚：S1-E9/G9）错行锚：记账里没有这个条目。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internalPair, {
    items: [{ id: 'S1-E1', figures: [{ id: 'G1' }] }],
    dropped: [],
  });
  const pdf = join(p.dir, 'fig-pair-bad-anchor.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf, ['--internal', p.internalPair]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /在装配记账里不存在/);
});

// 负例 6：记账登记的图在草稿里漏排占位行 → --internal 配对抓（防漏排）。
test('负例 记账里的图缺占位行 → g3 --internal exit 1', () => {
  const p = fixtures('fig-pair-missing');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internalPair, {
    items: [
      { id: 'S1-E1', figures: [{ id: 'G1' }] },
      { id: 'S2-E1' },
    ],
    dropped: [],
  });
  const pdf = join(p.dir, 'fig-pair-missing.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf, ['--internal', p.internalPair]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /没有对应占位行/);
});

// ②含悬空「（图S07…）」、无图对象 → G3 抓（图锚闭合 HARD）。
test('负例 悬空图锚（图S07）无图 → g3 exit 1', () => {
  const p = fixtures('fig-dangling');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，操作过程见（图S07 流程图）。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'fig-dangling.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /图锚闭合失败/);
});

// ③含「课堂练习」→ G3 出嫌疑（课堂口吻也交复核做实，脚本不终判）。
test('课堂口吻「课堂练习」→ g3 出嫌疑、exit 0', () => {
  const p = fixtures('classroom');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)。',
    '**可用性**｜课堂练习里出现过：可用性等于有效性、效率、满意度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'classroom.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const suspects = join(p.dir, 'classroom-suspects.json');
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, '--suspects', suspects]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /课堂口吻嫌疑「课堂练习」/);
  assert.ok(JSON.parse(readFileSync(suspects, 'utf8')).suspects.some((s) => s.kind === '课堂口吻'));
});

// ④正文「详见 T34」→ WARN 不 FAIL（exit 0），但输出里要能看到提醒。
test('内链 详见 T34 → 仅 WARN 不算违规', () => {
  const p = fixtures('link-id');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，取舍细节详见 T34。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'link-id.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /内链用了内部编号「详见 T34」/);
});

// ⑤「详见〈条目标题〉」合法，不报。
test('内链 详见〈条目标题〉→ 不报', () => {
  const p = fixtures('link-title');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，按钮尺寸取舍详见〈菲兹定律〉。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'link-title.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /内部编号/);
  assert.doesNotMatch(r.out, /WARN/);
});

// ── 附加：结构门禁的边界 ──────────────────────────────────
test('g0 有单元未入选（不属于任何分区）→ WARN 列出但不阻断', () => {
  const p = fixtures('orphan');
  const bp = JSON.parse(readFileSync(p.blueprint, 'utf8'));
  bp.partitions[0].units = ['ch2-u1'];
  bp.partitions[1].units = ['ch4-u2'];
  j(p.blueprint, bp);
  const r = g0(p);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /未入选源单元/);
  assert.match(r.out, /WARN/);
  assert.doesNotMatch(r.out, /不属于任何分区/);
});

test('g1 draft 行数与 internal.items 不等 → exit 1', () => {
  const p = fixtures('count');
  writeFileSync(p.draft, '人机交互 开卷手册\n**菲兹定律**｜只有一条。\n');
  const r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /不一致/);
});

test('g1 dropped 丢 P1 → exit 1', () => {
  const p = fixtures('drop-p1');
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  data.items = data.items.filter((x) => x.id !== 'S1-E1');
  data.dropped = [{ id: 'S1-E1', reason: 'trim' }];
  j(p.internal, data);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜原题：反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。',
    '**格式塔原则**｜接近、相似、闭合、连续、共同命运构成格式塔组织律。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /P1 条目被丢弃：S1-E1/);
});

// ── 2026-12-13 图值迭代：真图行 / 两栏 / 伪表格 ───────────────
// ① 真图行「![note](file)（锚：E/F）」：渲染出真图对象（灰度），G3 按 ID 与记账配对通过。
test('真图行渲染 + --internal 配对 → G3 PASS（PDF 内有图对象）', () => {
  const p = fixtures('imgrow-ok');
  relaxP2(p);
  const png = join(p.dir, 'fig.png');
  execFileSync('magick', ['-size', '300x200', 'xc:red', png], { stdio: 'ignore' });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)。',
    `![菲兹定律示意](${png})（锚：S1-E1/G1）`,
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internalPair, {
    items: [{ id: 'S1-E1', figures: [{ id: 'G1' }] }, { id: 'S2-E1' }],
    dropped: [],
  });
  const pdf = join(p.dir, 'imgrow-ok.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf, ['--internal', p.internalPair]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /G3: PASS/);
  // 灰度：渲染后 PDF 里不再有彩色（彩检饱和度上限 0.15 已由 G3 覆盖，这里只证有图对象）
  const imgs = execFileSync('pdfimages', ['-list', pdf], { encoding: 'utf8' })
    .split('\n').filter((l) => /^\s*\d+\s+\d+\s+\S/.test(l));
  assert.ok(imgs.length >= 1, 'PDF 里应有图对象');
});

// ② 负例：真图行的图没落地（PDF 无图对象）→ G3 抓（渲染丢图/路径失效）。
// 记账里登记该图、draft 里也有真图行（锚对得上），但 PDF 里没图对象 → 命中「真图未落地」。
test('负例 真图行声明但 PDF 无图对象 → g3 exit 1', () => {
  const p = fixtures('imgrow-nofig');
  relaxP2(p);
  const png = join(p.dir, 'fig.png');
  execFileSync('magick', ['-size', '300x200', 'xc:red', png], { stdio: 'ignore' });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)。',
    `![菲兹定律示意](${png})（锚：S1-E1/G1）`,
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internalPair, {
    items: [{ id: 'S1-E1', figures: [{ id: 'G1' }] }, { id: 'S2-E1' }],
    dropped: [],
  });
  // 造一个「有真图行但 PDF 里无图对象」的成品：把图行渲成普通文字（模拟丢图）。
  const pdf = join(p.dir, 'imgrow-nofig.pdf');
  const badDraft = join(p.dir, 'bad.md');
  writeFileSync(badDraft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  assert.equal(run(RENDER, ['--draft', badDraft, '--pdf', pdf]).code, 0);
  // 用带真图行的 draft 去验，但 PDF 是无图那份 → 真图未落地
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, '--internal', p.internalPair]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /图闭合失败/);
});

// ③ 伪表格：正文用「|」分隔多列 → 只 WARN，不 FAIL。
test('伪表格 → 仅 WARN 不算违规', () => {
  const p = fixtures('pseudo-table');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**KLM操作符**｜按键|K|击键|等待|用户思考。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'pseudo-table.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = g3(p, pdf);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /伪表格/);
});

// ④ 两栏渲染：--columns 2 出件（默认双列下的渲染用例；低层单独调用缺省 1、生产显式传 2）。
test('--columns 2 渲染出件（两栏版面）', () => {
  const p = fixtures('columns2');
  relaxP2(p);
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**格式塔原则**｜接近、相似、闭合、连续、共同命运构成格式塔组织律。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'columns2.pdf');
  const r = run(RENDER, ['--draft', p.draft, '--pdf', pdf, '--columns', '2']);
  assert.equal(r.code, 0, r.out);
  assert.ok(statSync(pdf).size > 0);
});

// ①d 真表格：标准 markdown 表渲染成 <table>，G1 按条目计数跳过表行、G3 不报伪表格 WARN。
test('真表格：G1 对账跳过表行 + G3 不报伪表格 WARN', () => {
  const p = fixtures('real-table');
  relaxP2(p);
  const tableEntry = { id: 'S1-E1', topic: 'T1', priority: 'P1', category: '答案', text: '四种错觉的机制与界面启示。', sources: ['ch4-u1'], table: [['类型', '机制', '启示'], ['谬勒·莱尔', '箭头扭曲线长', '避免误导尺寸'], ['艾宾浩斯', '周围圆改中心感知', '相对比较影响判断']] };
  const tailEntry = { id: 'S2-E1', topic: 'T3', priority: 'P3', category: '定义', text: '可用性等于有效性、效率、满意度三个维度。', sources: ['ch2-u1'] };
  j(p.s1, { partition: 'S1', entries: [tableEntry] });
  j(p.s2, { partition: 'S2', entries: [tailEntry] });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**错觉对照**｜四种错觉的机制与界面启示。',
    '|类型|机制|启示|',
    '|---|---|---|',
    '|谬勒·莱尔|箭头扭曲线长|避免误导尺寸|',
    '|艾宾浩斯|周围圆改中心感知|相对比较影响判断|',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internal, {
    items: [
      tableEntry,
      tailEntry,
    ],
    dropped: [],
  });
  const g1r = g1(p);
  assert.equal(g1r.code, 0, g1r.out);
  const pdf = join(p.dir, 'real-table.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const g3r = g3(p, pdf);
  assert.equal(g3r.code, 0, g3r.out);
  assert.doesNotMatch(g3r.out, /伪表格/);
});

test('full 条目 sections：G1 节行不计条目、按 items 对账 PASS', () => {
  const p = fixtures('sections-g1');
  relaxP2(p);
  const answerEntry = { id: 'S1-E1', topic: 'T1', priority: 'P1', category: '答案', text: '结论：迁移到认知层，失去到位反馈。', sources: ['ch4-u1'],
    sections: [{ name: '认知负荷', text: '…' }, { name: '误触风险', text: '…' }] };
  const tailEntry = { id: 'S2-E1', topic: 'T3', priority: 'P3', category: '定义', text: '可用性等于有效性、效率、满意度三个维度。', sources: ['ch2-u1'] };
  j(p.s1, { partition: 'S1', entries: [answerEntry] });
  j(p.s2, { partition: 'S2', entries: [tailEntry] });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**原题Q1**｜结论：迁移到认知层，失去到位反馈。',
    '**认知负荷**｜滑动须视觉搜索→确认→执行，与观察路况争资源。',
    '**误触风险**｜盲按易错；高应激不可靠。',
    '**可用性**｜可用性等于有效性、效率、满意度三个维度。',
  ].join('\n') + '\n');
  j(p.internal, {
    items: [
      answerEntry,
      { id: 'S2-E1', topic: 'T3', priority: 'P3', category: '定义', text: '可用性等于有效性、效率、满意度三个维度。', sources: ['ch2-u1'] },
    ],
    dropped: [],
  });
  const r = g1(p);
  assert.equal(r.code, 0, r.out);
  // 节行被跳过：无「不是**名**｜正文」报错、无条目数不一致报错即对账成功。
  assert.doesNotMatch(r.out, /不是「\*\*短主题名\*\*｜正文」|条目数 .* 与 internal.items 数 .* 不一致/);
});

// 图行 alt 含方括号（![…[48,218]…](f.png)（锚：…））：渲染与图行识别都不能被内部 ] 截断（2026-12-18 图像处理实测 G1 假红）。
test('图行 alt 含方括号 [48,218] → 渲染出图对象、G3 配对通过', () => {
  const p = fixtures('imgrow-bracket');
  relaxP2(p);
  const png = join(p.dir, 'f.png');
  execFileSync('magick', ['-size', '300x200', 'xc:gray', png], { stdio: 'ignore' });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    '**菲兹定律**｜T = a + b·log2(1 + D/W)。',
    `![灰度变换：拐点[48,218]映到[0,255]](${png})（锚：S1-E1/G1）`,
  ].join('\n') + '\n');
  j(p.internalPair, { items: [{ id: 'S1-E1', figures: [{ id: 'G1' }] }], dropped: [] });
  const pdf = join(p.dir, 'imgrow-bracket.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const imgs = execFileSync('pdfimages', ['-list', pdf], { encoding: 'utf8' })
    .split('\n').filter((l) => /^\s*\d+\s+\d+\s+\S/.test(l));
  assert.ok(imgs.length >= 1, 'alt 含方括号的图行也应渲染出图对象');
  const r = g3(p, pdf, ['--internal', p.internalPair]);
  assert.equal(r.code, 0, r.out);
});

// 一行两图（行内图）：alt 必须懒惰匹配，贪婪会把两图并成一次、丢第一张（2026-12-19 跑后审计 P0）。
test('一行两行内图 → 两张都渲染，不丢第一张', () => {
  const p = fixtures('imgrow-two');
  relaxP2(p);
  const a = join(p.dir, 'a.png'), b = join(p.dir, 'b.png');
  execFileSync('magick', ['-size', '40x40', 'xc:gray', a], { stdio: 'ignore' });
  execFileSync('magick', ['-size', '40x40', 'xc:gray', b], { stdio: 'ignore' });
  writeFileSync(p.draft, [
    '人机交互 开卷手册',
    `**对照**｜左图与右图：![图一](${a}) 中间 ![图二](${b})。`,
  ].join('\n') + '\n');
  const pdf = join(p.dir, 'imgrow-two.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const imgs = execFileSync('pdfimages', ['-list', pdf], { encoding: 'utf8' })
    .split('\n').filter((l) => /^\s*\d+\s+\d+\s+\S/.test(l));
  assert.equal(imgs.length, 2, '一行两图应渲染出 2 个图对象');
});

// 双面纸张预算：偶数页硬边界；奇数页只 WARN（可再加一页不增纸）。
test('sheet-budget：1 页/预算 1 张 → PASS 且提示可加一页', () => {
  const p = fixtures('sheet-odd');
  relaxP2(p);
  writeFileSync(p.draft, ['人机交互 开卷手册', '**菲兹定律**｜ID=log2(A/W+1)。', '**可用性**｜有效性、效率、满意度。'].join('\n') + '\n');
  const pdf = join(p.dir, 'sheet-odd.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, '--sheet-budget', '1']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /还可再加 1 页不增纸张/);
});

test('sheet-budget：3 页/预算 1 张 → FAIL（要第 2 张纸）', () => {
  const p = fixtures('sheet-over');
  relaxP2(p);
  const long = Array.from({ length: 120 }, (_, i) => `**条目${i}**｜T = a + b log2(D/W + 1)，目标距离 ${i} 毫米，宽度 ${i / 2} 毫米，指向时间与难度成正比。`).join('\n');
  writeFileSync(p.draft, ['人机交互 开卷手册', long, '**可用性**｜有效性、效率、满意度。'].join('\n'));
  const pdf = join(p.dir, 'sheet-over.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const pages = Number(/Pages:\s*(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))[1]);
  assert.ok(pages >= 3, `准备 3 页以上（实际 ${pages}）`);
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, '--sheet-budget', '1']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /双面纸张超预算/);
});

test('sheet-budget：3 页末面稀疏(<50%) → 提示可压低优先级省纸、不 FAIL', () => {
  const p = fixtures('sheet-sparse');
  relaxP2(p);
  const lines = [];
  for (let i = 0; i < 105; i++) lines.push(`**条目${i}**｜费茨定律 ID=log2(A/W+1)，MT=a+b·ID；屏幕边缘等效目标宽度无限大，ID 最小指向最快。目标距离 ${i} 毫米，宽度 ${i / 2} 毫米。`);
  lines.push('**末条**｜收尾一句。');
  writeFileSync(p.draft, ['人机交互 开卷手册', ...lines].join('\n'));
  const pdf = join(p.dir, 'sheet-sparse.pdf');
  assert.equal(run(RENDER, ['--draft', p.draft, '--pdf', pdf]).code, 0);
  const pages = Number(/Pages:\s*(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))[1]);
  assert.equal(pages, 3, `预期 3 页（实际 ${pages}）`);
  const r = run(CHECK, ['g3', '--pdf', pdf, '--draft', p.draft, '--sheet-budget', '2']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /最后一面只填充 \d+%/);
  assert.match(r.out, /P3\/index 类低优先级条目/);
  assert.match(r.out, /结论是不可压就不强求/);
});

// ── 2026-12-16 质量优先重构：门禁接口与账实判据 ──────────────
const asmArgs = (p, extra = [], files = [p.s1, p.s2]) => [
  ...files.flatMap((f) => ['--entries', f]),
  '--blueprint', p.blueprint, '--ingest', p.ingest,
  '--draft', p.draft, '--internal', p.internal, ...extra,
];

test('g0 --source-only：无蓝图可验源，坏 ingest 仍 exit 1', () => {
  const p = fixtures('g0-source');
  const r = run(CHECK, ['g0', '--ingest', p.ingest, '--source-only']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /仅源检查/);
  const bad = join(p.dir, 'bad-ingest.json');
  const data = JSON.parse(readFileSync(p.ingest, 'utf8'));
  data.files[0].units.push({ ...data.files[0].units[0] });
  j(bad, data);
  const r2 = run(CHECK, ['g0', '--ingest', bad, '--source-only']);
  assert.equal(r2.code, 1, r2.out);
  assert.match(r2.out, /源单元 id 重复/);
});

test('g0 完整模式：主题被两个分区声明 → exit 1（唯一主写区）', () => {
  const p = fixtures('g0-owner');
  const bp = JSON.parse(readFileSync(p.blueprint, 'utf8'));
  bp.partitions[1].topics = ['T1', 'T3'];
  j(p.blueprint, bp);
  const r = g0(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /主题 T1 有多个主写区/);
});

test('g1 --confirmed-blueprint：旧中文 Markdown 人工批注可对照并记明不可比项', () => {
  const p = fixtures('confirmed-md');
  j(p.blueprint, {
    course: '人机交互', length_mode: 'standard',
    topics: [
      { id: 'T01', name: '格式塔', priority: 'P1', needs_answer: true, sources: ['u1'] },
      { id: 'T02', name: '可用性', priority: 'P2', needs_answer: false, sources: ['u2'] },
    ],
    partitions: [
      { id: 'Z1', units: ['u1'], topics: ['T01'] },
      { id: 'Z2', units: ['u2'], topics: ['T02'] },
    ],
  });
  const confirmed = join(p.dir, '已确认细目表.md');
  writeFileSync(confirmed, [
    '# 人机交互 · 已确认细目表',
    '',
    '模式：standard | 主题：2 | 分区：2',
    '',
    '## 主题',
    '| ID | 优先级 | 需成品级答案 | 主题 | 源单元数 |',
    '|---|---|---|---|---|',
    '| T01 | P1 | 是 | 格式塔 | 1 |',
    '| T02 | P2 | 否 | 可用性 | 1 |',
    '',
    '## 用户审定要点',
    '',
    '- **T01 格式塔（P1）**：保留。',
    '',
    '## 分区',
    '| 分区 | 源单元数 | 主题 |',
    '|---|---|---|',
    '| Z1 | 1 | T01 |',
    '| Z2 | 1 | T02 |',
  ].join('\n'));
  const r = run(CHECK, ['g1', '--blueprint', p.blueprint, '--confirmed-blueprint', confirmed]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /旧中文 Markdown/);
  assert.match(r.out, /无法比较主题 sources/);
  assert.match(r.out, /人工批注 1 条/);
  assert.match(r.out, /可比较字段一致/);
  writeFileSync(confirmed, '这不是 JSON 也不是 Markdown 表');
  const r2 = run(CHECK, ['g1', '--blueprint', p.blueprint, '--confirmed-blueprint', confirmed]);
  assert.equal(r2.code, 0, r2.out);
  assert.match(r2.out, /无法比较/);
  assert.match(r2.out, /PASS 对照模式（无法比较，已记明）/);
});

test('完整内容去重：正文相同但表格不同 → 两条都留且 G1 PASS', () => {
  const p = fixtures('content-dedupe');
  const base = { topic: 'T1', category: '规则', text: '四种错觉并列对照。', sources: ['ch4-u2'] };
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-A1', ...base, table: [['项', '值'], ['A', '1']] },
    { id: 'S1-A2', ...base, table: [['项', '值'], ['B', '2']] },
    { id: 'S1-ANS', topic: 'T1', category: '答案', text: '原题答案：按表逐项写出。', sources: ['ch4-u2'] },
    { id: 'S1-T2', topic: 'T2', category: '定义', text: '可用性定义。', sources: ['ch4-u1'] },
  ] });
  j(p.s2, { partition: 'S2', entries: [
    { id: 'S2-P3', topic: 'T3', category: '定义', text: '可用性三个维度。', sources: ['ch2-u1'] },
  ] });
  const a = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'standard']));
  assert.equal(a.code, 0, a.out);
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  assert.ok(data.items.some((x) => x.id === 'S1-A1') && data.items.some((x) => x.id === 'S1-A2'), a.out);
  assert.equal(data.dropped.length, 0);
  const g = g1(p);
  assert.equal(g.code, 0, g.out);
});

test('--discard：复核裁决丢弃 P2 有凭据，G1 账实 PASS；P1/必答被拒', () => {
  const p = fixtures('discard');
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-ANS', topic: 'T1', category: '答案', text: '原题答案。', sources: ['ch4-u2'] },
    { id: 'S1-KEEP', topic: 'T2', category: '定义', text: '保留的 P2。', sources: ['ch4-u1'] },
    { id: 'S1-DROP', topic: 'T2', category: '定义', text: '复核裁决丢弃的 P2。', sources: ['ch4-u1'] },
  ] });
  j(p.s2, { partition: 'S2', entries: [
    { id: 'S2-P3', topic: 'T3', category: '定义', text: 'P3 兜底。', sources: ['ch2-u1'] },
  ] });
  const ids = join(p.dir, 'discard.json');
  j(ids, ['S1-DROP']);
  const a = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'standard', '--discard', ids]));
  assert.equal(a.code, 0, a.out);
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  const drop = data.dropped.find((d) => d.id === 'S1-DROP');
  assert.ok(drop, a.out);
  assert.equal(drop.reason, 'discard');
  assert.equal(drop.decision, 'review');
  assert.ok(drop.evidence.endsWith('discard.json'));
  assert.ok(!data.items.some((x) => x.id === 'S1-DROP'));
  const g = g1(p);
  assert.equal(g.code, 0, g.out);

  const bad = fixtures('discard-protected');
  j(bad.s1, { partition: 'S1', entries: [
    { id: 'S1-ANS', topic: 'T1', category: '答案', text: '原题答案。', sources: ['ch4-u2'] },
  ] });
  j(bad.s2, { partition: 'S2', entries: [] });
  const badIds = join(bad.dir, 'discard-bad.json');
  j(badIds, ['S1-ANS']);
  const badRun = run(ASSEMBLE, asmArgs(bad, ['--length-mode', 'standard', '--discard', badIds]));
  assert.equal(badRun.code, 1, badRun.out);
  assert.match(badRun.out, /不得丢 P1\/必答/);
  assert.match(readFileSync(bad.draft, 'utf8'), /格式塔原则/, '失败装配不得覆盖原草稿');
});

test('formulas 条目账实相符：internal 回写 formulas，G1 PASS（2026-12-21 审计 P0）', () => {
  const p = fixtures('formulas-account');
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-ANS', topic: 'T1', category: '答案', text: '原题答案。', sources: ['ch4-u2'] },
    { id: 'S1-FX', topic: 'T2', category: '公式', text: '传递函数。', sources: ['ch4-u1'],
      formulas: ['H(u,v)=\\frac{1}{1+(D/D_0)^{2n}}'] },
  ] });
  j(p.s2, { partition: 'S2', entries: [
    { id: 'S2-PLAIN', topic: 'T3', category: '定义', text: '无公式条目。', sources: ['ch2-u1'] },
  ] });
  const a = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'standard']));
  assert.equal(a.code, 0, a.out);
  // 记账必须回写 formulas，否则 accountKey（含 formulasKey）对不上 → G1 账实不符
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  const fx = data.items.find((x) => x.id === 'S1-FX');
  assert.ok(fx, 'internal 缺 S1-FX');
  assert.deepEqual(fx.formulas, ['H(u,v)=\\frac{1}{1+(D/D_0)^{2n}}'], 'internal 未回写 formulas');
  // draft 里公式以 $$ 行出现
  const draft = readFileSync(p.draft, 'utf8');
  assert.match(draft, /^\$\$H\(u,v\)=/m, 'draft 未发射 $$ 公式行');
  // 账实核对：G1 必须 PASS（修复前这里会 FAIL）
  const g = g1(p);
  assert.equal(g.code, 0, g.out);
  assert.match(g.out, /G1: PASS/);
});

test('--trim-count：按真实超页 P3→P2 逐条裁，standard 拒绝', () => {
  const p = fixtures('trim-count');
  const bp = JSON.parse(readFileSync(p.blueprint, 'utf8'));
  bp.length_mode = 'single-sheet';
  j(p.blueprint, bp);
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-ANS', topic: 'T1', category: '答案', text: '原题答案。', sources: ['ch4-u2'] },
    { id: 'S1-P2A', topic: 'T2', category: '定义', text: 'P2 甲。', sources: ['ch4-u1'] },
    { id: 'S1-P2B', topic: 'T2', category: '定义', text: 'P2 乙。', sources: ['ch4-u1'] },
  ] });
  j(p.s2, { partition: 'S2', entries: [
    { id: 'S2-P3A', topic: 'T3', category: '定义', text: 'P3 甲。', sources: ['ch2-u1'] },
    { id: 'S2-P3B', topic: 'T3', category: '定义', text: 'P3 乙。', sources: ['ch2-u1'] },
  ] });
  const a = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'single-sheet', '--trim-count', '3']));
  assert.equal(a.code, 0, a.out);
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  assert.deepEqual(data.dropped.map((d) => d.id), ['S2-P3B', 'S2-P3A', 'S1-P2B']);
  assert.ok(data.items.some((x) => x.id === 'S1-ANS'));
  const g = g1(p);
  assert.equal(g.code, 0, g.out);
  const standard = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'standard', '--trim-count', '1']));
  assert.equal(standard.code, 2, standard.out);
  assert.match(standard.out, /只能用于 single-sheet/);
});

test('internal line_start/line_count：1 起含标题行，图表节计入且 G1 校验', () => {
  const p = fixtures('line-numbers');
  j(p.s1, { partition: 'S1', entries: [
    { id: 'S1-TBL', topic: 'T1', category: '答案', text: '原题答案。', sources: ['ch4-u2'],
      table: [['项', '值'], ['A', '1']] },
    { id: 'S1-T2', topic: 'T2', category: '定义', text: '可用性定义。', sources: ['ch4-u1'] },
  ] });
  j(p.s2, { partition: 'S2', entries: [
    { id: 'S2-P3', topic: 'T3', category: '定义', text: 'P3 兜底。', sources: ['ch2-u1'] },
  ] });
  const a = run(ASSEMBLE, asmArgs(p, ['--length-mode', 'standard']));
  assert.equal(a.code, 0, a.out);
  const draftLines = readFileSync(p.draft, 'utf8').split('\n');
  const data = JSON.parse(readFileSync(p.internal, 'utf8'));
  const first = data.items.find((x) => x.id === 'S1-TBL');
  const second = data.items.find((x) => x.id === 'S1-T2');
  assert.equal(first.line_start, 2);
  assert.equal(first.line_count, 4);
  assert.equal(second.line_start, 6);
  assert.ok(draftLines[first.line_start - 1].startsWith('**'));
  const g = g1(p);
  assert.equal(g.code, 0, g.out);
  data.items[0].line_start = 99;
  j(p.internal, data);
  const bad = g1(p);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /line_start .* 不是条目标题行|超出草稿/);
});

test('g1 必答与账实负例：答案类未标记、缺答案、未入账、非 single-sheet trim', () => {
  const p = fixtures('g1-answer-rule');
  const bad = { id: 'S1-BAD', topic: 'T2', category: '答案', text: 'P2 上写答案。', sources: ['ch4-u1'] };
  const p3 = { id: 'S2-P3', topic: 'T3', category: '定义', text: 'P3。', sources: ['ch2-u1'] };
  j(p.s1, { partition: 'S1', entries: [bad] });
  j(p.s2, { partition: 'S2', entries: [p3] });
  j(p.internal, { items: [{ ...bad, priority: 'P2' }, { ...p3, priority: 'P3' }], dropped: [] });
  writeFileSync(p.draft, ['人机交互 开卷手册', '**格式塔原则**｜P2 上写答案。', '**可用性**｜P3。'].join('\n'));
  let r = g1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /不要求成品答案/);
  assert.match(r.out, /必答主题 T1/);

  const missing = fixtures('g1-answer-missing');
  const p2e = { id: 'S1-P2', topic: 'T2', category: '定义', text: 'P2。', sources: ['ch4-u1'] };
  j(missing.s1, { partition: 'S1', entries: [p2e] });
  j(missing.s2, { partition: 'S2', entries: [p3] });
  j(missing.internal, { items: [{ ...p2e, priority: 'P2' }, { ...p3, priority: 'P3' }], dropped: [] });
  writeFileSync(missing.draft, ['人机交互 开卷手册', '**格式塔原则**｜P2。', '**可用性**｜P3。'].join('\n'));
  r = g1(missing);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /必答主题 T1「菲兹定律」缺 category=答案/);

  const acc = fixtures('g1-account');
  const data = JSON.parse(readFileSync(acc.internal, 'utf8'));
  data.items = data.items.filter((x) => x.id !== 'S2-E1');
  data.dropped = [];
  j(acc.internal, data);
  writeFileSync(acc.draft, ['人机交互 开卷手册', '**菲兹定律**｜反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。', '**菲兹定律**｜原题：反应时间 T = a + b·log2(D/W + 1)，D 为目标距离，W 为目标宽度。', '**格式塔原则**｜接近、相似、闭合、连续、共同命运构成格式塔组织律。'].join('\n'));
  r = g1(acc);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /条目 S2-E1 未入账/);

  const trim = fixtures('g1-standard-trim');
  const td = JSON.parse(readFileSync(trim.internal, 'utf8'));
  td.dropped = [{ id: 'S2-E2', reason: 'trim' }];
  j(trim.internal, td);
  r = g1(trim);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /非 single-sheet 不允许 trim/);
});

// ── 票 06：G 结构确定性检查（类标题 → 卡）────────────────────
// 接缝＝ob-check.mjs 的 g1 CLI（stdout + exit code）；类标题用字面前缀「## 」，
// 夹具与 ob-assemble 同口径：class 切换处发射独占标题行，卡仍是「**名**｜正文」。
function gStruct(name, cards) {
  const p = fixtures(name);
  const topics = cards.map((_, i) => ({
    id: `T${i + 1}`, name: `卡${i + 1}`, priority: 'P1', needs_answer: false, sources: ['ch4-u2'],
  }));
  j(p.blueprint, {
    course: '演练科目', length_mode: 'standard', topics,
    partitions: [{ id: 'S1', units: ['ch4-u2'], topics: topics.map((t) => t.id) }],
  });
  const at = (i) => ({
    id: `E${i + 1}`, topic: `T${i + 1}`, category: '原则',
    text: `第${i + 1}条内容（结构检查夹具）。`, sources: ['ch4-u2'],
  });
  const decorated = (v, i) => (v.class ? { ...at(i), class: v.class } : at(i));
  j(p.s1, { partition: 'S1', entries: cards.map(decorated) });
  j(p.internal, { items: cards.map((v, i) => ({ ...decorated(v, i), priority: 'P1' })), dropped: [] });
  const draft = ['开卷手册'];
  let prev = null;
  for (const [i, v] of cards.entries()) {
    if (v.class && v.class !== prev) draft.push(`## ${v.class}`);
    prev = v.class || null;
    draft.push(`**卡${i + 1}**｜第${i + 1}条内容（结构检查夹具）。`);
  }
  writeFileSync(p.draft, draft.join('\n') + '\n');
  return p;
}
const gc1 = (p) => run(CHECK, ['g1', '--entries', p.s1, '--blueprint', p.blueprint,
  '--ingest', p.ingest, '--draft', p.draft, '--internal', p.internal]);

test('G 结构：类标题后无卡（空类）→ G1 FAIL 且定位到类标题行', () => {
  const p = gStruct('g-empty-eof', Array.from({ length: 5 }, () => ({ class: '甲类' })));
  const lines = readFileSync(p.draft, 'utf8').trimEnd().split('\n');
  writeFileSync(p.draft, lines.concat(['## 空类']).join('\n') + '\n');
  const r = gc1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /类「空类」.*没有卡/);
  assert.match(r.out, /第 8 行/);

  const mid = gStruct('g-empty-mid', Array.from({ length: 5 }, () => ({ class: '乙类' })));
  const ml = readFileSync(mid.draft, 'utf8').trimEnd().split('\n');
  ml.splice(1, 0, '## 甲类'); // 甲类标题后紧跟另一个类标题
  writeFileSync(mid.draft, ml.join('\n') + '\n');
  const r2 = gc1(mid);
  assert.equal(r2.code, 1, r2.out);
  assert.match(r2.out, /类「甲类」.*没有卡/);
});

test('G 结构：每类 2 卡/13 卡 → WARN 且 exit 0；5 卡 → 无卡数告警', () => {
  const two = gc1(gStruct('g-two', Array.from({ length: 2 }, () => ({ class: '甲类' }))));
  assert.equal(two.code, 0, two.out);
  assert.match(two.out, /G1 WARN\s+类「甲类」卡数 2/);

  const thirteen = gc1(gStruct('g-thirteen', Array.from({ length: 13 }, () => ({ class: '甲类' }))));
  assert.equal(thirteen.code, 0, thirteen.out);
  assert.match(thirteen.out, /G1 WARN\s+类「甲类」卡数 13/);

  const five = gc1(gStruct('g-five', Array.from({ length: 5 }, () => ({ class: '甲类' }))));
  assert.equal(five.code, 0, five.out);
  assert.doesNotMatch(five.out, /卡数/);
});

test('G 结构：同批有 class 与无 class 混用 → G1 FAIL（选 FAIL 口径）', () => {
  const p = gStruct('g-class-mix', [
    { class: '甲类' }, {}, { class: '甲类' }, {}, { class: '甲类' },
  ]);
  const r = gc1(p);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /class 混用/);
  assert.match(r.out, /E2/);
});

// ── 汇总 ─────────────────────────────────────────────────
rmSync(ROOT, { recursive: true, force: true });
console.log(`\nob-gates: ${passed} 项通过，${failed.length} 项失败（渲染耗时 ${renderMs} ms）`);
if (failed.length) {
  console.log('失败：' + failed.join('、'));
  process.exitCode = 1;
}
