// handoff 交接回执自测：规格/引擎/防火墙/R2/force/一致性（防悬空）。退出码非0即失败。
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMAS as RES_SCHEMAS } from './handoff/schemas.mjs';
import { HW_SCHEMAS } from './handoff/hw-schemas.mjs';
import { OB_SCHEMAS, OB_PAYLOADS, OB_ARTIFACTS } from './handoff/ob-schemas.mjs';
import { emit, emitBatch, check, validateFacts, listKinds, describe, describeSubmit, SUPPORTED_TYPES, SCRIPT_OWNED } from './handoff/engine.mjs';

const SCHEMAS = { ...RES_SCHEMAS, ...HW_SCHEMAS, ...OB_SCHEMAS };

const T = mkdtempSync(join(tmpdir(), 'hoff-'));
const md = join(T, 'dummy.md'); writeFileSync(md, 'x');
const pdf = join(T, 'dummy.pdf'); writeFileSync(pdf, 'x');
const ans = join(T, 'ans-1.md'); writeFileSync(ans, '1. 2\n');
const pvReceipt = join(T, 'pv-r1.json');
writeFileSync(pvReceipt, JSON.stringify({ kind: 'OB-planverify-result', schema: 3, facts: { run: T, round: 'r1', status: 'completed', checked: [], unchecked: [], items: [] } }));

let pass = 0, fails = [];
let hwPass = 0;
const ok = (n, c) => { if (c) pass++; else fails.push(n); };
// 作业线断言单独计数：一键验收里要能一眼看到「hw 那些判据跑了几条」。
const okHw = (n, c) => { ok(n, c); if (c) hwPass++; };
const emitTo = (kind, facts, name, opts = {}) => emit(kind, facts, { key: 'k', out: join(T, name + '.json'), ...opts });

// 每 kind 合规样本（fill）
const GOOD = {
  'F1-collect': { region: '区01', mode: '一次读完', course: '人工智能导论Ⅰ', page_range: 'p1-p10', overlap: 'p9-p10', files: [pdf], out: join(T, 'o1') },
  'F2-synth':   { block: 'B1', block_name: '绪论', page_range: 'p1-p85', cards: [md], section_list: md, out: join(T, 'o2'), core_question: '什么是人工智能' },
  'F3-solve':   { block: 'B4', unit: '6', questions: [{ no: '6-1', page: 'p21' }], cards: [md], out: join(T, 'o3'), stem: '求子句集', answer: '略', figures: ['无'] },  // figures＝图号（非路径）：裁图在入选图之后才发生
  // phase 与 product_sha 都已必填（预审轮）：fixture 必须带上，否则测不到「合规应能 emit」。
  'F4-verify':  { block: 'B4', block_name: '谓词逻辑', page_range: 'p1-p78', product: md, cards: [md], source_pdfs: [pdf], section_list: md, phase: '预审', product_sha: 'a'.repeat(64) },
  'F5-fig':     { region: '区01', block: 'B4', figures: ['区01-U2-f1', '区01-U7-f2'], cards: [md], out: join(T, 'o5') },
  'R1-collect': { region: '区01', src_kind: '主线', units: 5, figs_pending: 3, overview: md, cards: md, signal_cards: [md], readability: [{ file: 'a.pdf', grade: 'good' }], unread: '-' },
  'R5-fig':     { region: '区01', block: 'B4', requested: 2, cropped: 1, failed: [{ figure: '区01-U7-f2', reason: '源页糊，切不出结点值' }] },
  'R3-verify':  { block: 'B4', verdict: 'PASS', C: 'ok', F: 'ok' },
  'R4-synth':   { block: 'B4', units: 3, words: 1000, figs: 2, product: md, verify: 'PASS', coverage_x: 11, coverage_y: 11, summary_定位: 'x', summary_主线: 'y', summary_入口: 'z', terms: 'a,b' },
  'D-audit':    { changed_files: ['cordis.patch.yml'], goal: '审本轮改动' },
  'R-audit':    { verdict: 'PASS', items: [], uncovered: [] },
  'D-grade':    { product: md, meta: T },
  // dims 已 requiredOnEmit（新回执必填、老回执不追溯）：fixture 必须带上，否则测不到「合规应能 emit」。
  'R-grade':    { items: [], summary: 'ok', dims: [
    { dim: '体系化与易学', grade: '良', basis: '学习路径节序与正文同序，19/19 节有承接句' },
    { dim: '基线比对', grade: 'N/A', basis: '本轮无基线槽' },
    { dim: '耗时', grade: '中', basis: '3h22m，其中 1h45m 卡在采集' },
    { dim: '过程产物', grade: '良', basis: '抽核 15 张卡对源页一致' },
  ] },
  'D-hwgrade':  { run: T, job: T, delivery: '文件' },
  'R-hwgrade':  { items: [], summary: 'ok', quality: [] },
  // —— 作业线（hw-schemas.mjs）：六段传输，字段与资料线物理分开 ——
  'HW-job': {
    work: 'H1', run: T, course: '数据结构', source: '网页', delivery: '网页', url: 'https://mooc/作业1', tab: 3, frames: 1,
    boxes: [{ target: 0, qnos: ['1'] }],
    questions: [{ no: '1', type: '计算', fig: false, stem: '求 1+1 的值并给出步骤', src: '无', doubt: '无' }],
    extra_user: '无', extra_topic: '无', debug: md,
  },
  'HW-report': { work: 'H1', run: T, delivery: '网页', status: '完成', failed_boxes: ['无'], manual: '无', conflict: '无', submit: '未提交', debug: md },
  'HW-task': {
    work: 'H1', run: T, group: 'T1', delivery: '网页', user_rule: '无', budget_time: '30min', budget_chars: '约800字', debug: md,
    items: [{ no: '1', type: '计算', fig: false, stem: '求 1+1 的值', figure: '无', rule: '无', out: join(T, 'ans-1.md') }],
  },
  'HW-answer': {
    work: 'H1', run: T, group: 'T1', status: 'ok', checks: ['复核'], vf: '机判',
    answers: [{ no: '1', path: join(T, 'ans-1.md'), vc: 'ok' }], run_mode: '样例通过', run_note: '样例 1 输出一致', doubt: '无', debug: md,
  },
  'HW-review': { no: '1', run: T, type: '计算', stem: '求 1+1 的值', answer: join(T, 'ans-1.md'), fmt: 'hw-lint', debug: md },
  'HW-verdict': { no: '1', run: T, answer_sha: 'abc123def456', c: 'ok', f: '机判', locate: '无', debug: md },
  'OB-plan': {
    run: T, source_summary: md, source_digest: md, unit_list: md, notes: [md], review_outlines: [md],
    resource_signals_doc: md,
    length_mode: 'single-sheet', reviewed_blueprint: md,
    blueprint_out: join(T, 'blueprint.json'), partitions_out: join(T, 'partitions.json'),
    template_out: join(T, 'template.md'), terms_out: join(T, 'terms.json'),
    receipt_out: join(T, 'plan-result.json'),
  },
  'OB-plan-result': { run: T, blueprint: md, partitions: md, template: md, terms: md, gaps: [],
    self_check: ['引用闭合 ✓', '归属唯一 ✓'], plan_verify: [{ round: 'r1', verdict: 'fail', receipt: pvReceipt }, { round: 'r2', verdict: 'pass', receipt: pvReceipt }, { round: 'r3', verdict: 'pass', receipt: pvReceipt }] },
  'OB-planverify': { run: T, blueprint: md, blueprint_doc: md, unit_list: md, round: 'r1', receipt_out: join(T, 'pv-result.json') },
  'OB-planverify-result': { run: T, round: 'r1', status: 'completed', checked: ['T1'], unchecked: [],
    items: [{ item: 'T1', problem: '分区归属不唯一', basis: 'blueprint 分区表', disposition: 'repair' }],
    receipt_out: join(T, 'pv-result.json') },
  'OB-write': {
    run: T, partition: 'S1', sources: [pdf], sources_doc: md, slice_doc: md, template_doc: md, terms_doc: md,
    blueprint_slice: md, template: md, terms: md,
    length_mode: 'single-sheet', entries_out: join(T, 's1-entries.json'), receipt_out: join(T, 's1-result.json'),
  },
  'OB-write-result': { run: T, partition: 'S1', entries: md, gaps: [] },
  'OB-verify': { run: T, draft: md, internal: md, blueprint: md, blueprint_doc: md, internal_doc: md, sources: [pdf], receipt_out: join(T, 'verify-result.json') },
  'OB-verify-result': {
    run: T, status: 'completed', checked: ['S1-E2'], unchecked: [],
    items: [{ item: 'S1-E2', problem: '原题答案缺前置条件', basis: '课件第 3 页示例', disposition: 'repair' }],
  },
  // —— 开卷成品评估（schemas.mjs 里只追加的 kind）——
  'D-obgrade': { run: T, pdf, receipt_out: join(T, 'grade-result.json'), baseline: pdf, cases: md, product_root: T, blueprint: md, confirmed_blueprint: md, focus: '这轮细目表改动是否落到成品' },
  'R-obgrade': {
    verdict: 'PASS',
    items: [{ level: 'P2', dim: '检索命中', file: '复习资料-20261211-1200/章1.md',
      problem: '个别条目的检索词与细目表用词不同', basis: '细目表 E3 写“产生式系统”，成品写“规则系统”' }],
    dims: [
      { dim: '检索命中', grade: '良', basis: '抽 12 条关键词，11 条能在正文定位' },
      { dim: '信息密度', grade: '良', basis: '单页要点 3–5 条，无整段照搬课件' },
      { dim: '分级执行', grade: '优', basis: '成品逐条对齐已确认细目表的 P0/P1 标记' },
      { dim: '打印稳定', grade: '中', basis: 'A4 预览 2 处断页，跨页表格表头丢失' },
    ],
    uncovered: ['未逐页实打，仅看 A4 预览'],
    summary: '可作开卷复习材料，打印断页修好后再发',
  },
};

// 0) 不变量：schema 里声明的每个字段类型，引擎都必须实现。
//    这一条防的是「声明了却没实现」——上层只会看到含糊的拒收，于是反复改数据盲试（真实代价：9 分钟）。
//    加了新 type 忘了写 case、或写了 case 忘了登记，都在这里当场红。
{
  const declared = new Set();
  const walk = (spec) => {
    if (!spec || typeof spec !== 'object') return;
    if (spec.type) declared.add(spec.type);
    if (spec.row) Object.values(spec.row).forEach(walk);
  };
  for (const set of [RES_SCHEMAS, HW_SCHEMAS, OB_SCHEMAS]) {
    for (const s of Object.values(set)) if (s?.fields) Object.values(s.fields).forEach(walk);
  }
  const missing = [...declared].filter((t) => !SUPPORTED_TYPES.includes(t));
  ok(`schema 声明的字段类型引擎全实现（未实现：${missing.join(',') || '无'}）`, missing.length === 0);
  const unused = SUPPORTED_TYPES.filter((t) => !declared.has(t));
  ok(`引擎实现的类型都在用（闲置：${unused.join(',') || '无'}）`, unused.length === 0);
}

// 1) 每个 fill kind 合规样本 → emit + check PASS
for (const [kind, facts] of Object.entries(GOOD)) {
  const r = emitTo(kind, facts, kind + '-good');
  if (!r.ok) { fails.push(`${kind} 合规应能 emit: ${r.violations.join(';')}`); continue; }
  ok(`${kind} 合规 check PASS`, check(kind, r.out).status === 'PASS');
}

// 点名返工须同时提供条目定位、问题和依据。复核必须交代未核项，且判定只能返工或剔除。
const rework = { item: 'S1-E2', problem: '答案缺条件', basis: '源例第 3 页' };
ok('OB-write 点名返工通过', emitTo('OB-write', { ...GOOD['OB-write'], rework_items: [rework] }, 'ob-rework').ok);
ok('OB-write 空的返工单拒收', !emitTo('OB-write', { ...GOOD['OB-write'], rework_items: [] }, 'ob-rework-empty').ok);
ok('OB-verify-result 漏报未核项拒收', !emitTo('OB-verify-result', { ...GOOD['OB-verify-result'], unchecked: undefined }, 'ob-unchecked').ok);
ok('OB-verify-result 无效处置拒收', !emitTo('OB-verify-result', {
  ...GOOD['OB-verify-result'], items: [{ ...rework, disposition: 'ignore' }],
}, 'ob-disposition').ok);
ok('OB-plan 漏传篇幅模式拒收', !emitTo('OB-plan', { ...GOOD['OB-plan'], length_mode: undefined }, 'ob-plan-mode').ok);
// 规划复核留痕：r3 未解决项是字符串数组（曾误声明 number → 每次提交必被 engine「未知类型」打回，
// 规划侧只能盲试 8 次才凑对，白白烧掉 9 分钟）。这条断言守住「声明即能过引擎」。
ok('OB-plan-result plan_verify 带 unresolved 字符串数组 → PASS', emitTo('OB-plan-result', {
  ...GOOD['OB-plan-result'],
  plan_verify: [{ round: 'r1', verdict: 'fail', receipt: pvReceipt, unresolved: ['T02 位置约定未交代'] }, { round: 'r2', verdict: 'pass', receipt: pvReceipt }, { round: 'r3', verdict: 'pass', receipt: pvReceipt, unresolved: ['T03 记号自相矛盾'] }],
}, 'ob-pv-unresolved').ok);
ok('OB-plan-result plan_verify 的 unresolved 非数组 → 拒收', !emitTo('OB-plan-result', {
  ...GOOD['OB-plan-result'],
  plan_verify: [{ round: 'r1', verdict: 'fail', receipt: pvReceipt, unresolved: 2 }, { round: 'r2', verdict: 'pass', receipt: pvReceipt }, { round: 'r3', verdict: 'pass', receipt: pvReceipt }],
}, 'ob-pv-unresolved-bad').ok);
// plan_verify.receipt 是**路径**不是复核结论文字（2026-12-20 实测：模型把「r1 全量复核：…均通过」
// 写进这里，checkPlan 拿它当路径 → 整轮 failed）。声明成 text 时引擎不管，只有 checkPlan 才发现。
ok('OB-plan-result plan_verify.receipt 填结论文字 → 拒收', !emitTo('OB-plan-result', {
  ...GOOD['OB-plan-result'],
  plan_verify: [{ round: 'r1', verdict: 'pass', receipt: 'r1 全量复核：引用闭合均通过' }],
}, 'ob-pv-receipt-text').ok);
ok('OB-plan-result plan_verify.receipt 填不存在的路径 → 拒收', !emitTo('OB-plan-result', {
  ...GOOD['OB-plan-result'],
  plan_verify: [{ round: 'r1', verdict: 'pass', receipt: join(T, 'nope.json') }],
}, 'ob-pv-receipt-missing').ok);
// 嵌套 requiredOnEmit 必须真的执行（审计 P1：checkRow 原先只认 required，emit 放行、checkPlan 才红）
ok('OB-plan-result plan_verify 缺 receipt → emit 即拒（不等 checkPlan）', !emitTo('OB-plan-result', {
  ...GOOD['OB-plan-result'],
  plan_verify: [{ round: 'r1', verdict: 'pass' }],
}, 'ob-pv-receipt-missing-row').ok);
ok('OB-plan-result 缺产物拒收', !emitTo('OB-plan-result', { ...GOOD['OB-plan-result'], blueprint: join(T, 'missing.json') }, 'ob-missing').ok);
// 调试开关（2026-12-13 开卷线补 debug）：六 kind 都有可选 debug；空白串拒收、合法目录放行。
ok('OB-plan 带 debug 目录 → PASS', emitTo('OB-plan', { ...GOOD['OB-plan'], debug: T }, 'ob-debug').ok);
ok('OB-verify-result 带空白 debug 串 → 拒收', !emitTo('OB-verify-result', { ...GOOD['OB-verify-result'], debug: '  ' }, 'ob-debug-blank').ok);
ok('OB-write 带候选图清单 source_figures → PASS', emitTo('OB-write', { ...GOOD['OB-write'], source_figures: md }, 'ob-figs').ok);

// 开卷成品评估回执：正例已在 GOOD；反例覆盖缺 dims / 四维缺项 / verdict 越界 / items.level 越界。
ok('R-obgrade 缺 dims 应 rejected（四维结论必须表态）', (() => { const f = { ...GOOD['R-obgrade'] }; delete f.dims; return !emitTo('R-obgrade', f, 'obg-nodims').ok; })());
ok('R-obgrade dims 少一行（四维缺项）应 rejected', !emitTo('R-obgrade', { ...GOOD['R-obgrade'], dims: GOOD['R-obgrade'].dims.slice(0, 3) }, 'obg-dim3').ok);
ok('R-obgrade 四行同维拒收', !emitTo('R-obgrade', { ...GOOD['R-obgrade'], dims: Array(4).fill(GOOD['R-obgrade'].dims[0]) }, 'obg-dup').ok);
ok('D-obgrade 无回执落点拒发', !emitTo('D-obgrade', { ...GOOD['D-obgrade'], receipt_out: undefined }, 'obg-no-out').ok);
ok('R-obgrade verdict 越界应 rejected', !emitTo('R-obgrade', { ...GOOD['R-obgrade'], verdict: 'MAYBE' }, 'obg-verdict').ok);
ok('R-obgrade items.level 越界应 rejected', !emitTo('R-obgrade', { ...GOOD['R-obgrade'], items: [{ ...GOOD['R-obgrade'].items[0], level: 'P3' }] }, 'obg-level').ok);
ok('R-obgrade 缺 uncovered 应 rejected（未核项不能沉默）', (() => { const f = { ...GOOD['R-obgrade'] }; delete f.uncovered; return !emitTo('R-obgrade', f, 'obg-nouncovered').ok; })());
ok('R-obgrade 缺 summary 应 rejected', (() => { const f = { ...GOOD['R-obgrade'] }; delete f.summary; return !emitTo('R-obgrade', f, 'obg-nosummary').ok; })());
ok('R-obgrade dims 追加行应放行（四维各一行之外允许补同维依据）', (() => {
  const r = emitTo('R-obgrade', { ...GOOD['R-obgrade'], dims: [...GOOD['R-obgrade'].dims, { dim: '打印稳定', grade: '良', basis: '二次预览页眉未漂移' }] }, 'obg-extra');
  return r.ok && check('R-obgrade', r.out).status === 'PASS';
})());
ok('D-obgrade 缺 pdf 应 rejected', (() => { const f = { ...GOOD['D-obgrade'] }; delete f.pdf; return !emitTo('D-obgrade', f, 'obg-nopdf').ok; })());
ok('D-obgrade focus 超 200 字应 rejected', !emitTo('D-obgrade', { ...GOOD['D-obgrade'], focus: 'x'.repeat(201) }, 'obg-focus').ok);

// 2) 关键反例
ok('多余字段应 rejected', !emitTo('F3-solve', { ...GOOD['F3-solve'], format: 'x' }, 'b1').ok);
ok('元数据含禁止词应 rejected', !emitTo('F2-synth', { ...GOOD['F2-synth'], core_question: '请按以下格式输出' }, 'b2').ok);
ok('content 含"步骤"应放行（免防火墙）', (() => { const r = emitTo('F3-solve', { ...GOOD['F3-solve'], stem: '答案见如下步骤，逐步推导' }, 'b3'); return r.ok && check('F3-solve', r.out).status === 'PASS'; })());
ok('必填缺失应 rejected', !emitTo('F1-collect', { region: '区01', mode: '一次读完', course: 'x', page_range: 'p1', overlap: '无', out: join(T, 'o') }, 'b4').ok);
ok('F3 缺 stem 应 rejected（题干必须由统合交付，解题不得自拟）', (() => { const f = { ...GOOD['F3-solve'] }; delete f.stem; return !emitTo('F3-solve', f, 'b4stem').ok; })());
ok('F3 stem 空串应 rejected', !emitTo('F3-solve', { ...GOOD['F3-solve'], stem: '   ' }, 'b4stem2').ok);
// figures 必填＋allowNone（2026-11-22）：漏填要抓，真无图要能声明，不能逼着编假图
ok('F3 缺 figures 应 rejected（每道题都得表态有没有图）', (() => { const f = { ...GOOD['F3-solve'] }; delete f.figures; return !emitTo('F3-solve', f, 'b4fig0').ok; })());
ok('F3 figures 空数组应 rejected（空数组＝没表态，不是声明没有）', !emitTo('F3-solve', { ...GOOD['F3-solve'], figures: [] }, 'b4fig1').ok);
ok('F3 figures=["无"] 应放行（显式声明本题无图）', (() => { const r = emitTo('F3-solve', { ...GOOD['F3-solve'], figures: ['无'] }, 'b4fig2'); return r.ok && check('F3-solve', r.out).status === 'PASS'; })());
ok('F3 figures 哨兵混路径应 rejected（语义不明）', !emitTo('F3-solve', { ...GOOD['F3-solve'], figures: ['无', md] }, 'b4fig3').ok);
ok('F3 figures 图号应放行（不校验盘上存在：裁图在入选图之后）', (() => { const r = emitTo('F3-solve', { ...GOOD['F3-solve'], figures: ['R3-U7-f2'] }, 'b4fig4'); return r.ok && check('F3-solve', r.out).status === 'PASS'; })());
// F4-verify.product_sha（2026-11-23）：确认轮必须带「改完之后的 sha」——
// 实测 B1/B5 两块在修复落盘前就发了确认轮，复核读到改前文本→FAIL→两轮用尽。
ok('F4 带 product_sha 应放行', (() => { const r = emitTo('F4-verify', { ...GOOD['F4-verify'], product_sha: 'a'.repeat(64) }, 'f4sha'); return r.ok && check('F4-verify', r.out).status === 'PASS'; })());
ok('F4 product_sha 超 80 字应 rejected', !emitTo('F4-verify', { ...GOOD['F4-verify'], product_sha: 'a'.repeat(81) }, 'f4sha2').ok);
ok('R-grade 缺 dims 应被拒（新回执必填）', (() => { const f = { ...GOOD['R-grade'] }; delete f.dims; return !emitTo('R-grade', f, 'rg-nodims').ok; })());
ok('R-grade 老回执无 dims 仍 check PASS（requiredOnEmit 不追溯）', (() => {
  const f = { ...GOOD['R-grade'] }; delete f.dims;
  const p = join(T, 'rg-legacy.json');
  writeFileSync(p, JSON.stringify({ kind: 'R-grade', schema: 2, from: 'grade', to: 'dev', key: 'legacy', created_at: '2026-11-01T00:00:00Z', facts: f }));
  return check('R-grade', p).status === 'PASS';
})());
ok('F4 预审轮缺 product_sha 应被拒（判据④ 的取证前提）', (() => { const f = { ...GOOD['F4-verify'], phase: '预审' }; delete f.product_sha; return !emitTo('F4-verify', f, 'f4nophase').ok; })());
ok('F4 确认轮不带 product_sha 仍放行（该轮判据是时刻，不比 sha）', (() => { const f = { ...GOOD['F4-verify'], phase: '确认' }; delete f.product_sha; return emitTo('F4-verify', f, 'f4conf').ok; })());
ok('F4 不带 phase 应被拒（phase 必填，否则 requiredWhen 不触发＝判据④ 被整条跳过）', (() => { const f = { ...GOOD['F4-verify'] }; delete f.phase; return !emitTo('F4-verify', f, 'f4nophase2').ok; })());
ok('F3 figures 哨兵混图号应 rejected', !emitTo('F3-solve', { ...GOOD['F3-solve'], figures: ['无', 'R3-U7-f2'] }, 'b4fig5').ok);
ok('F3 figures 多条图号应 PASS', (() => { const r = emitTo('F3-solve', { ...GOOD['F3-solve'], figures: ['R3-U7-f2', 'R3-U7-f3'] }, 'b4fig6'); return r.ok; })());
ok('枚举越界应 rejected', !emitTo('R3-verify', { ...GOOD['R3-verify'], verdict: 'MAYBE' }, 'b5').ok);
ok('D-audit 带 scope 应 rejected（禁止范围上限）', !emitTo('D-audit', { changed_files: ['x'], goal: 'g', scope: 'y' }, 'b6').ok);
ok('R-audit 缺 uncovered 应 rejected', !emitTo('R-audit', { verdict: 'PASS', items: [] }, 'b7').ok);
ok('R-audit 可带 timing（审计员自定预算，原先 persona 要求写但 schema 无此字段）', (() => {
  const r = emitTo('R-audit', { verdict: 'PASS', items: [], uncovered: [], timing: '预算 20min/30 调用，实际 12min/18 调用' }, 'b7t');
  return r.ok && check('R-audit', r.out).status === 'PASS';
})());
ok('R-audit item.level 越界应 rejected', !emitTo('R-audit', { verdict: 'FAIL', items: [{ level: 'P3', file: 'f', problem: 'p', basis: 'b', suggest: 's' }], uncovered: [] }, 'b8').ok);
ok('rows 非 content 子字段夹带禁止词应 rejected（防火墙）', !emitTo('R3-verify', { ...GOOD['R3-verify'], items: [{ axis: 'F', loc: '格式要求：按模板', problem: 'p', basis: 'b' }] }, 'b9').ok);
ok('结论型 list 允许业务词（passed 含“答题步骤”不误杀）', (() => { const r = emitTo('R3-verify', { ...GOOD['R3-verify'], passed: ['答题步骤主行已合规'] }, 'b9b'); return r.ok; })());
ok('content 事实字段夹带“按…六节产出”多嘴应 rejected', !emitTo('F3-solve', { ...GOOD['F3-solve'], stem: '按「题干→综合思路→答案」六节产出' }, 'b10').ok);
ok('无违规却用 --force 应 rejected（force 只用于放行真实违规）', !emit('F3-solve', GOOD['F3-solve'], { key: 'k', out: join(T, 'b12.json'), force: true, reason: 'x' }).ok);
ok('page_range 多段应 PASS（块跨不连续课件）', (() => { const r = emitTo('F2-synth', { ...GOOD['F2-synth'], page_range: 'p11-p38；p86-p134' }, 'b13'); return r.ok; })());
ok('R1 src_kind 非枚举应拒', !emitTo('R1-collect', { ...GOOD['R1-collect'], src_kind: '横向' }, 'r1bad').ok);
ok('R1 配套材料（额外资料）应 PASS', (() => { const r = emitTo('R1-collect', { ...GOOD['R1-collect'], src_kind: '配套材料' }, 'r1sup'); return r.ok && check('R1-collect', r.out).status === 'PASS'; })());
ok('R1 横向元信息 + signal_cards 应 PASS', (() => { const r = emitTo('R1-collect', { ...GOOD['R1-collect'], src_kind: '横向元信息', signal_cards: [md, md] }, 'r1h'); return r.ok && check('R1-collect', r.out).status === 'PASS'; })());
ok('overlap 多段应 PASS', (() => { const r = emitTo('F1-collect', { ...GOOD['F1-collect'], overlap: 'p9-p10；p20-p21' }, 'b11'); return r.ok && check('F1-collect', r.out).status === 'PASS'; })());

// 2b) 作业线 schema：每字段表态 / 空数组拒收 / 多余字段拒收 / 题面原文不许被"防火墙"误杀
{
  const J = GOOD['HW-job'];
  const noBoxes = { ...J }; delete noBoxes.boxes;
  okHw('HW-job 缺 boxes 应 rejected（每字段表态）', !emitTo('HW-job', noBoxes, 'hw1').ok);
  okHw('HW-job boxes 空数组应 rejected（空数组＝沉默）', !emitTo('HW-job', { ...J, boxes: [] }, 'hw2').ok);
  okHw('HW-job boxes[0].qnos 空数组应 rejected（框里没有任何题号）', !emitTo('HW-job', { ...J, boxes: [{ target: 0, qnos: [] }] }, 'hw3').ok);
  okHw('HW-job questions 行缺 stem 应 rejected', (() => {
    const q = { ...J.questions[0] }; delete q.stem;
    return !emitTo('HW-job', { ...J, questions: [q] }, 'hw4').ok;
  })());
  okHw('HW-job questions 行多余字段应 rejected', !emitTo('HW-job', { ...J, questions: [{ ...J.questions[0], hint: '这题考什么' }] }, 'hw5').ok);
  okHw('HW-job 顶层多余字段应 rejected', !emitTo('HW-job', { ...J, plan: '先易后难' }, 'hw6').ok);
  okHw('HW-job doubt 空串应 rejected（必填但为空）', !emitTo('HW-job', { ...J, questions: [{ ...J.questions[0], doubt: '   ' }] }, 'hw7').ok);
  okHw('HW-job 省略可选 debug 应 PASS', (() => {
    const f = { ...J }; delete f.debug;
    const r = emitTo('HW-job', f, 'hw8');
    return r.ok && check('HW-job', r.out).status === 'PASS';
  })());
  okHw('HW-job 题面含「格式见附件」「按如下格式」应放行（原文照录，不是多嘴）',
    (() => { const r = emitTo('HW-job', { ...J, questions: [{ ...J.questions[0], stem: '（1）提交实验报告；格式见附件，按如下格式写结论。' }] }, 'hw9'); return r.ok; })());
  okHw('HW-job 缺字段的 check 应 FAIL 并点名缺哪个', (() => {
    const bad = join(T, 'hwbad.json');
    writeFileSync(bad, JSON.stringify({ kind: 'HW-job', facts: { work: 'H1' } }));
    const r = check('HW-job', bad);
    return r.status === 'FAIL' && r.violations.some((v) => v.includes('delivery'));
  })());
  okHw('HW-report 合规 PASS', (() => { const r = emitTo('HW-report', GOOD['HW-report'], 'hwr1'); return r.ok && check('HW-report', r.out).status === 'PASS'; })());
  okHw('HW-report submit 越界应 rejected', !emitTo('HW-report', { ...GOOD['HW-report'], submit: '已暂存' }, 'hwr2').ok);
  okHw('HW-report 含答案正文的多余字段应 rejected（报告只报状态）', !emitTo('HW-report', { ...GOOD['HW-report'], answers: ['1: 42'] }, 'hwr3').ok);

  const T1 = GOOD['HW-task'], A1 = GOOD['HW-answer'];
  okHw('HW-task 带软预算字段应 PASS', (() => {
    const f = { ...GOOD['HW-task'] };
    return emitTo('HW-task', f, 'hwt-budget').ok;
  })());
  okHw('HW-task 缺 items 应 rejected', (() => { const f = { ...T1 }; delete f.items; return !emitTo('HW-task', f, 'hwt1').ok; })());
  okHw('HW-task items 行缺 out 应 rejected（一题一文件，路径必须由协调层定）', (() => {
    const it = { ...T1.items[0] }; delete it.out;
    return !emitTo('HW-task', { ...T1, items: [it] }, 'hwt2').ok;
  })());
  okHw('HW-task 题面里出现「答题步骤」术语应放行（content 免防火墙）',
    (() => { const r = emitTo('HW-task', { ...T1, items: [{ ...T1.items[0], rule: '答案须按答题步骤写出，含校验步骤' }] }, 'hwt3'); return r.ok; })());
  okHw('HW-answer answers 空数组应 rejected', !emitTo('HW-answer', { ...A1, answers: [] }, 'hwa1').ok);
  okHw('HW-answer 带答案正文多余字段应 rejected（回执只放路径）', !emitTo('HW-answer', { ...A1, text: '1. 2' }, 'hwa2').ok);
  okHw('HW-answer answers[].vc 越界应 rejected（vc 下放到每题）', !emitTo('HW-answer', { ...A1, answers: [{ no: '1', path: A1.answers[0].path, vc: 'yes' }] }, 'hwa3').ok);
  okHw('HW-answer 缺 run 路径应 rejected（运行目录逐层照抄）', (() => { const f = { ...A1 }; delete f.run; return !emitTo('HW-answer', f, 'hwa3b').ok; })());
  okHw('HW-answer answers[].path 不存在应 rejected', !emitTo('HW-answer', { ...A1, answers: [{ no: '1', path: join(T, 'nope.md') }] }, 'hwa4').ok);
  okHw('HW-answer 合规 PASS', (() => { const r = emitTo('HW-answer', A1, 'hwa5'); return r.ok && check('HW-answer', r.out).status === 'PASS'; })());
  okHw('HW-answer 缺 run_mode 应 rejected（实跑结果必须表态）', (() => { const f = { ...A1 }; delete f.run_mode; return !emitTo('HW-answer', f, 'hwa6').ok; })());
  okHw('HW-answer run_mode 越界应 rejected', !emitTo('HW-answer', { ...A1, run_mode: '跑过了' }, 'hwa7').ok);
  okHw('HW-answer run_mode=未跑 可带原因应 PASS', (() => { const r = emitTo('HW-answer', { ...A1, run_mode: '未跑', run_note: '本机无 g++' }, 'hwa8'); return r.ok; })());
  okHw('HW-task 缺 user_rule 应 rejected（用户额外要求不能丢）', (() => { const f = { ...GOOD['HW-task'] }; delete f.user_rule; return !emitTo('HW-task', f, 'hwt4').ok; })());

  const R1 = GOOD['HW-review'], V1 = GOOD['HW-verdict'];
  okHw('HW-review 增加到题面/答案之外的字段应 rejected（禁止夹带：想查什么、期望答案都不许进包）',
    !emitTo('HW-review', { ...R1, hint: '重点查第 2 步' }, 'hwr4').ok);
  okHw('HW-review 待验答案路径不存在应 rejected', !emitTo('HW-review', { ...R1, answer: join(T, 'nope.md') }, 'hwr5').ok);
  okHw('HW-review 合规 PASS', (() => { const r = emitTo('HW-review', R1, 'hwr6'); return r.ok && check('HW-review', r.out).status === 'PASS'; })());
  okHw('HW-verdict 缺 locate 应 rejected（结论必须可定位）', (() => { const f = { ...V1 }; delete f.locate; return !emitTo('HW-verdict', f, 'hwv1').ok; })());
  okHw('HW-verdict c 越界应 rejected', !emitTo('HW-verdict', { ...V1, c: 'PASS' }, 'hwv2').ok);
  okHw('HW-verdict 合规 PASS', (() => { const r = emitTo('HW-verdict', V1, 'hwv3'); return r.ok && check('HW-verdict', r.out).status === 'PASS'; })());
  okHw('HW-verdict f 非「机判」应 rejected（格式不由复核判）', !emitTo('HW-verdict', { ...V1, f: 'ok' }, 'hwv4').ok);
  okHw('HW-review 缺 type 应 rejected（按题型复核要用）', (() => { const f = { ...R1 }; delete f.type; return !emitTo('HW-review', f, 'hwr7').ok; })());

  // —— 二维触发：source/delivery 必填 + 填充契约只绑 delivery=网页（requiredWhen）——
  okHw('HW-job 缺 source 应 rejected（题面出处必须表态）', (() => { const f = { ...J }; delete f.source; return !emitTo('HW-job', f, 'hw10').ok; })());
  okHw('HW-job 缺 delivery 应 rejected（成品去向必须表态）', (() => { const f = { ...J }; delete f.delivery; return !emitTo('HW-job', f, 'hw11').ok; })());
  okHw('HW-job 文件目标可不带 url/tab/frames/boxes 应 PASS', (() => {
    const f = { ...J, delivery: '文件' }; delete f.url; delete f.tab; delete f.frames; delete f.boxes;
    f.questions = [{ ...J.questions[0], deliver: 'docx' }];
    const r = emitTo('HW-job', f, 'hw12'); return r.ok && check('HW-job', r.out).status === 'PASS';
  })());
  okHw('HW-job 网页目标缺 boxes 仍 rejected（requiredWhen 生效）', (() => {
    const f = { ...J }; delete f.boxes; return !emitTo('HW-job', f, 'hw13').ok;
  })());
  okHw('HW-job 文件目标带多余字段仍 rejected（顶层白名单不变）', (() => {
    const f = { ...J, delivery: '文件', url: 'x' }; delete f.boxes; delete f.tab; delete f.frames;
    return !emitTo('HW-job', { ...f, plan: 'x' }, 'hw14').ok;
  })());
  okHw('HW-task 缺 delivery 应 rejected', (() => { const f = { ...T1 }; delete f.delivery; return !emitTo('HW-task', f, 'hwt5').ok; })());
  okHw('describe HW-job 标明 url 的 requiredWhen（delivery=网页 时必填）', describe('HW-job').includes('delivery=网页 时必填'));
}

// 3b) describe 是调用方唯一的契约入口：边界必须自解释，rows 必须展开。
//     曾把 list 的「单条长度」渲染成裸 (12)，读的人当条数用；rows 完全不展开 → 调用方只能去读源码
//     （2026-12-20 实测：规划侧读预设源码 26 次、15 分钟里的一大块耗在这）。
{
  ok('describe OB-plan 列出 resource_signals_doc（资料线信号 md）', /resource_signals_doc: path/.test(describe('OB-plan')));
  const d = describe('OB-plan-result');
  ok('describe 区分「条数」与「字数」（list 的 max 是单条长度）', /list\[≥1 条，每条≤60 字\]/.test(d));
  ok('describe 展开 rows 的每行字段', /每行字段：/.test(d) && /· round: enum\{r1\|r2\|r3\} 必填/.test(d));
  ok('describe 列出 rows 的必填字段', /必填字段：round \/ receipt \/ verdict/.test(d));
  // 必填口径统一（审计 P1）：requiredOnEmit 在 describe 与 emit 必须同向，别显示「可选」却在 emit 拒收。
  ok('describe 与 emit 的 requiredOnEmit 口径一致', /emit 必填（老回执不追溯）/.test(describe('OB-plan')));
  // 契约段不许重复打印同一字段（审计 P2：原 two 段重复 13 处）
  const d2 = describeSubmit('OB-verify-result', { payload: OB_PAYLOADS['OB-verify'] });
  const top = d2.split('提交 JSON 里的')[0];
  const body = (d2.split('提交 JSON 里的')[1] || '').split('脚本写的')[0];
  const topKeys = [...top.matchAll(/^  - ([a-z_]+):/gm)].map((m) => m[1]);
  const bodyKeys = [...body.matchAll(/^  - ([a-z_]+):/gm)].map((m) => m[1]);
  ok(`提交契约两段字段不重复（交集：${topKeys.filter((k) => bodyKeys.includes(k)).join(',') || '无'}）`,
    topKeys.every((k) => !bodyKeys.includes(k)));
  // text 的 max 是「字数」不是「条数」：拿含 text 字段的 kind 验（OB-plan-result 已无 text）
  ok('describe 的 text 边界标成字数而非条数', /problem: text \[≤300 字\]/.test(describe('OB-verify-result')));
  ok('describe 不再出现裸数字括号（歧义源）', !/\(\d+\)/.test(d));
}

// 3c) 提交契约（describeSubmit）是叶子唯一的契约入口：必须覆盖每个 OB 派单的**结果** schema，
//     且必须把「叶子要填的」与「脚本写的」分开，并讲出**payload 主体**。
//     由来：formats 手抄表漏了 OB-plan-result 整个 kind（模型无从得知 self_check/plan_verify 的形状，
//     只好 grep 预设源码：实测 plan 34 次 + verify 22 次）；整改后又漏了 payload 主体
//     （topics/entries 不在 schema 里）——照契约填仍 100% 被拒，模型还是得回去读源码。
{
  const DISPATCH = ['OB-plan', 'OB-write', 'OB-verify', 'OB-planverify'];
  for (const k of DISPATCH) {
    const d = describeSubmit(k + '-result', { payload: OB_PAYLOADS[k] });
    ok(`${k} 的提交契约可渲染且分三段`, /你要写的/.test(d) && /脚本写的/.test(d) && /主体/.test(d));
    // 叶子要填的必填字段必须出现在契约里；脚本写的那些（run/receipt_out/产物路径）本就不该出现
    const spec = OB_SCHEMAS[k + '-result'].fields;
    const yours = d.split('脚本写的（签名时自动填')[0];
    const missing = Object.entries(spec)
      .filter(([name, f]) => (f.required || f.requiredOnEmit) && !SCRIPT_OWNED.test(name))
      .map(([name]) => name)
      .filter((name) => !yours.includes(name));
    ok(`${k} 提交契约含全部「叶子要填的」必填字段（缺：${missing.join(',') || '无'}）`, missing.length === 0);
    // **payload 主体必须讲出来**（审计 P0-A）：不在回执 schema 里，但叶子要交，不讲就必被拒。
    // 判据落在 payload 那一段里（全文含 name 会被别处同名串骗过）。
    const payload = OB_PAYLOADS[k];
    // 字段可在「你要写的」或「主体字段」任一段：schema 内字段只在前段渲染一次（审计 P2 去重）
    const missingPayload = Object.entries(payload.fields)
      .filter(([, f]) => f.required)
      .map(([name]) => name)
      .filter((name) => !new RegExp(`(^|\\s)- ${name}:`, 'm').test(d));
    ok(`${k} 提交契约含全部 payload 必交字段（缺：${missingPayload.join(',') || '无'}）`, missingPayload.length === 0);
    // **叶子必交的 payload 形状不能是空表**：上面那条查的是「契约有没有渲染出来」，
    // 若 OB_PAYLOADS 本身被删空，两边同时变空 → 断言自证循环恒绿（注入验证实测）。
    // 所以再钉一条**与实现无关**的期望：每个派单 kind 至少有一个叶子必交的内容字段。
    ok(`${k} 的 payload 至少有一个叶子必交字段（防表被删空后自证循环）`,
      Object.values(payload.fields || {}).some((f) => f.required));
  }
  // 脚本写的字段不得混进「你要写的」——否则叶子会去手写产物（实测 blueprint 被手写 23 次）
  const planContract = describeSubmit('OB-plan-result', { payload: OB_PAYLOADS['OB-plan'] });
  const yourSection = planContract.split('提交 JSON 里的')[0];
  ok('OB-plan-result 契约把手写产物排除在「你要写的」之外', !/blueprint/.test(yourSection));
  // payload 形状是唯一真相：OB_PAYLOADS 的每个派单 kind 都得有，且 fields 非空
  const noPayload = DISPATCH.filter((k) => !OB_PAYLOADS[k] || !Object.keys(OB_PAYLOADS[k].fields || {}).length);
  ok(`每个派单 kind 都有 payload 形状（缺：${noPayload.join(',') || '无'}）`, noPayload.length === 0);

  // 产物字段名也是单一真相（审计 P1：原在 ob-work / ob-production / ob-task 各抄一份）：
  // OB_ARTIFACTS 声明的每个产物，必须在**派单 schema 有 <名>_out、在结果 schema 有 <名>**。
  for (const [k, arts] of Object.entries(OB_ARTIFACTS)) {
    const bad = arts.filter((a) => !OB_SCHEMAS[k]?.fields?.[a + '_out'] || !OB_SCHEMAS[k + '-result']?.fields?.[a]);
    ok(`${k} 的产物字段名在派单/结果两侧成对（缺：${bad.join(',') || '无'}）`, bad.length === 0);
  }

  // **锚源码文本**的硬断言（防自证循环）：上面几条读的是运行时对象，实现与断言同时变时恒绿。
  // 判据＝「OB_PAYLOADS 里每个派单 kind 的 fields 至少声明 N 个必交字段」——按**块**数，
  // 不按字段名（字段名在别处会重名：topics 同时出现在 payload 与 partitionRow 里，按名字查会假绿）。
  const schemaSrc = readFileSync(new URL('./handoff/ob-schemas.mjs', import.meta.url), 'utf8');
  const payloadBlock = schemaSrc.split('export const OB_PAYLOADS')[1] || '';
  const REQUIRED_MIN = { 'OB-plan': 3, 'OB-write': 1, 'OB-verify': 4, 'OB-planverify': 5 };
  for (const [k, n] of Object.entries(REQUIRED_MIN)) {
    const at = payloadBlock.indexOf(`'${k}':`);
    const seg = at >= 0 ? payloadBlock.slice(at, payloadBlock.indexOf("'OB-", at + 5) >>> 0 || undefined) : '';
    const declared = (seg.match(/required: true/g) || []).length;
    ok(`${k} 的 payload 在源码里声明 ≥${n} 个必交字段（实得 ${declared}）`, declared >= n);
  }
}

// 3d) 「派单 kind 清单」与「schema」必须双向对齐——这是 formats 漏 kind 事故的通用形式。
//     事故形态：schema 有 OB-plan-result、派单表没有 → 叶子查得到 schema 却提交不了，
//     或者反过来（派单表有、schema 没有）→ 提交必被引擎拒。两边任一失配都只能靠读源码发现。
{
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('./ob-task.mjs', import.meta.url), 'utf8');
  const m = /const HANDLERS = \{([^}]*)\}/.exec(src);
  ok('ob-task 的 HANDLERS 表可解析', !!m);
  const handlers = [...m[1].matchAll(/'(OB-[a-z]+)'/g)].map((x) => x[1]).sort();
  const schemas = Object.keys(OB_SCHEMAS).filter((k) => !k.endsWith('-result')).sort();
  ok(`HANDLERS 与 schema 的派单 kind 一致（HANDLERS=${handlers.join(',')} / schema=${schemas.join(',')}）`,
    JSON.stringify(handlers) === JSON.stringify(schemas));
  // 每个派单 kind 都必须有对应的 result schema（否则叶子提交无处落地）
  const noResult = handlers.filter((k) => !OB_SCHEMAS[k + '-result']);
  ok(`每个派单 kind 都有 result schema（缺：${noResult.join(',') || '无'}）`, noResult.length === 0);
}

// 3e) **三向不变量**（审计 P1 根因）：schema 声明 × describe 渲染 × emit 消费必须同向。
//     已复发多次：requiredOnEmit 显示可选但 emit 必填；嵌套 requiredOnEmit 不执行；
//     plan_verify 显示可选但 handler 强求；budget 写进 persona 但 schema 无字段。
//     判据：每个 fill kind 的 requiredOnEmit 字段，describe 必须标「emit 必填」，
//     且 emit 缺它必须拒收（strict），check 缺它必须放行（不追溯老回执）。
{
  const emitRequired = (kind) => Object.entries(SCHEMAS[kind]?.fields || {})
    .filter(([, f]) => f.requiredOnEmit)
    .map(([k]) => k);
  const checkFixtures = { 'OB-plan-result': GOOD['OB-plan-result'], 'R-grade': { ...GOOD['R-grade'] } };
  for (const [kind, fields] of Object.entries(checkFixtures)) {
    const decl = emitRequired(kind);
    if (!decl.length) continue;
    const d = describe(kind);
    for (const f of decl) {
      ok(`${kind}.${f} 的 declare→render 一致（标 emit 必填）`,
        new RegExp(`- ${f}: .*emit 必填`).test(d));
    }
  }
  // 嵌套 requiredOnEmit：describeSubmit 必须标出，emit 缺它必须拒（已由 receipt 断言覆盖，
  // 这里是通用形式：只要 schema 声明了 row 内 requiredOnEmit，就要有行为断言兜底）。
  const nested = Object.entries(OB_SCHEMAS).flatMap(([kind, sc]) =>
    Object.entries(sc.fields || {}).flatMap(([fk, f]) =>
      Object.entries(f.row || {}).filter(([, v]) => v.requiredOnEmit).map(([rk]) => `${kind}.${fk}.${rk}`)));
  ok(`嵌套 requiredOnEmit 有行为断言兜底（${nested.join(',') || '无'}）`,
    nested.length === 0 || nested.some((x) => x === 'OB-plan-result.plan_verify.receipt'));
}

// 3) 真实多嘴包 fixture → emit 必 FAIL
{
  const fx = 'tools/fixtures/handoff/bad-real-multitask-F3.json';
  const raw = JSON.parse(readFileSync(fx, 'utf8'));
  raw.cards = [md]; // 让唯一 exists 路径有效，隔离出"多嘴字段"这个失败原因
  const r = emitTo('F3-solve', raw, 'b-real');
  ok('真实多嘴包应 FAIL（拒收）', !r.ok);
}

// 4) R2 模板校验
const r2good = '# 解题回执 · 块B4 单元6\n\n## 题干\n求子句集\n\n## 综合思路\n先化前束范式，再消量词。\n\n## 答题步骤\n1. 去蕴含\n   > 讲解：用 A→B≡¬A∨B\n2. 消量词\n\n## 答案\n{p(a)}\n';
const w = (n, s) => { const p = join(T, n); writeFileSync(p, s); return p; };
ok('R2 合规 PASS', check('R2-solve', w('r2g.md', r2good)).status === 'PASS');
ok('R2 用 ↳ 假缩进应 FAIL', check('R2-solve', w('r2arrow.md', r2good.replace('> 讲解：用 A→B≡¬A∨B', '↳ 用 A→B≡¬A∨B'))).status === 'FAIL');
ok('R2 主行混教学词应 FAIL', check('R2-solve', w('r2teach.md', r2good.replace('1. 去蕴含', '1. 去蕴含，因为要用等价式'))).status === 'FAIL');
const r2tpl = '# 解题回执 · 块B4 单元6\n<!-- DEBUG-RUN: /tmp/dbg -->\n\n## 题 6-1\n## 题干\n写一条 SQL 命令并给出校验码。\n\n## 综合思路\n先化前束范式。\n\n## 答题步骤\n1. 去蕴含\n   > 讲解：用 A→B≡¬A∨B\n2. 消量词\n\n## 答案\n{p(a)}\n\n## 易错\n- 别混淆。\n';
ok('R2 模板原文（易错/debug注释/题干含命令校验）应 PASS', check('R2-solve', w('r2tpl.md', r2tpl)).status === 'PASS');
ok('R2 答案里出现“校验”应 FAIL', check('R2-solve', w('r2bad2.md', r2tpl.replace('{p(a)}', '校验：已核'))).status === 'FAIL');
ok('F1 phase=定界 应 PASS', (() => { const r = emitTo('F1-collect', { ...GOOD['F1-collect'], phase: '定界' }, 'ph1'); return r.ok; })());
// 旧名编码的是已删的「放行门」两段式：留着会让「枚举说三轮、persona 说一轮」重新分裂。
ok('F1 phase=概览 应 rejected（旧两段式已删）', !emitTo('F1-collect', { ...GOOD['F1-collect'], phase: '概览' }, 'ph1b').ok);
ok('F1 phase=细采 应 rejected（旧两段式已删）', !emitTo('F1-collect', { ...GOOD['F1-collect'], phase: '细采' }, 'ph1c').ok);
ok('R1 缺 figs_pending 应 rejected（文本完成轮必须报候选图数）', (() => { const f = { ...GOOD['R1-collect'] }; delete f.figs_pending; return !emitTo('R1-collect', f, 'r1np').ok; })());
ok('R1 figs_pending=0 应 PASS（本区确实无图）', (() => { const r = emitTo('R1-collect', { ...GOOD['R1-collect'], figs_pending: 0 }, 'r1z'); return r.ok && check('R1-collect', r.out).status === 'PASS'; })());
ok('F5 缺 figures 应 rejected（裁图派单不发空单）', (() => { const f = { ...GOOD['F5-fig'] }; delete f.figures; return !emitTo('F5-fig', f, 'f5nf').ok; })());
ok('F5 figures 空数组应 rejected', !emitTo('F5-fig', { ...GOOD['F5-fig'], figures: [] }, 'f5e').ok);
ok('F5 cards 路径不存在应 rejected', !emitTo('F5-fig', { ...GOOD['F5-fig'], cards: [join(T, 'nope.md')] }, 'f5c').ok);
ok('R5 缺 cropped 应 rejected（报不出裁了几张＝没做完）', (() => { const f = { ...GOOD['R5-fig'] }; delete f.cropped; return !emitTo('R5-fig', f, 'r5nc').ok; })());
ok('R5 cropped 非整数应 rejected', !emitTo('R5-fig', { ...GOOD['R5-fig'], cropped: '2' }, 'r5s').ok);
ok('F4 phase=补核 应 rejected（三轮制：预审→确认→裁决）', !emitTo('F4-verify', { ...GOOD['F4-verify'], phase: '补核' }, 'ph2').ok);
ok('F4 phase=裁决 应 accepted（第三轮合法）', emitTo('F4-verify', { ...GOOD['F4-verify'], phase: '裁决' }, 'ph3').ok);
ok('F4 phase=增量 应 rejected', !emitTo('F4-verify', { ...GOOD['F4-verify'], phase: '增量' }, 'ph2b').ok);
ok('F4 phase=确认 应 PASS', (() => { const r = emitTo('F4-verify', { ...GOOD['F4-verify'], phase: '确认' }, 'ph2c'); return r.ok; })());
const r2jd = '# 解题回执 · 块B1 单元1\n\n## 题干\n（简答）什么是产生式系统？\n\n## 综合思路\n定义＋清单。\n\n## 答题要点\n- 定义：一组产生式协同求解。\n\n## 答案\n见要点。\n';
ok('R2 简答（答题要点）PASS', check('R2-solve', w('r2jd.md', r2jd)).status === 'PASS');
ok('R2 步骤+要点并存 PASS（混合单元）', check('R2-solve', w('r2both.md', r2good.replace('## 答案', '## 答题要点\n- x\n\n## 答案'))).status === 'PASS');
const r2multi = '# 解题回执 · 块B4 单元6\n\n## 题 6-1\n## 题干\n求子句集\n\n## 综合思路\n先化前束范式。\n\n## 答题步骤\n1. 去蕴含\n\n## 答案\n{p(a)}\n\n## 题 6-2\n## 题干\n（简答）什么是子句集？\n\n## 综合思路\n定义。\n\n## 答题要点\n- 子句的集合\n\n## 答案\n见要点。\n';
ok('R2 一单元多题（## 题 分块）PASS', check('R2-solve', w('r2multi.md', r2multi)).status === 'PASS');
ok('R2 多题里某题缺答案 FAIL', check('R2-solve', w('r2multib.md', r2multi.replace('## 答案\n{p(a)}', '## 答案\n'))).status === 'FAIL');
ok('R2 缺分节 FAIL', check('R2-solve', w('r2m.md', '# 解题回执 · 块B4 单元6\n\n## 题干\n求\n\n## 答题步骤\nx\n')).status === 'FAIL');
ok('R2 含"校验" FAIL', check('R2-solve', w('r2c.md', r2good.replace('{p(a)}', '校验通过 {p(a)}'))).status === 'FAIL');
ok('R2 未知分节 FAIL', check('R2-solve', w('r2u.md', r2good + '\n## 备注\n多嘴\n')).status === 'FAIL');

// 5) force → FORCED
{
  const r = emitTo('F3-solve', { ...GOOD['F3-solve'], format: 'x' }, 'bf', { force: true, reason: '排障' });
  ok('force 可写入', r.ok);
  ok('force 回执 check=FORCED', r.ok && check('F3-solve', r.out).status === 'FORCED');
  ok('force 缺 reason 应拒绝', !emitTo('F3-solve', { ...GOOD['F3-solve'], format: 'x' }, 'bf2', { force: true }).ok);
}

// 6) 一致性：kind↔schema↔persona 引用（防悬空）
{
  const kinds = listKinds();
  ok('每个 schema kind 都有合规样本', kinds.every((k) => SCHEMAS[k].mode !== 'fill' || GOOD[k]));
  let cordis = '';
  try { cordis = readFileSync('cordis.patch.yml', 'utf8'); } catch { cordis = ''; }
  const refs = new Set();
  for (const m of cordis.matchAll(/handoff\.mjs\s+(?:emit|check)\s+([A-Za-z][A-Za-z0-9-]+)/g)) refs.add(m[1]);
  // 开卷线的派单与结果信封由 tools/ob-task.mjs 统一签发与核收，persona 只引用该入口。
  const obTask = readFileSync('tools/ob-task.mjs', 'utf8');
  for (const k of kinds.filter((k) => k.startsWith('OB-'))) ok(`OB kind 由 ob-task 派单或结果入口引用: ${k}`, obTask.includes(`'${k}'`) || obTask.includes("kind+'-result'"));
  for (const r of refs) ok(`persona 引用的 kind 存在: ${r}`, r in SCHEMAS);
  if (cordis) for (const k of kinds.filter((k) => !k.startsWith('OB-'))) ok(`kind 至少被一个角色引用: ${k}`, refs.has(k));
}

// 7) R2 模板分节 ⊆ schemas.sections（防分节级漂移）
{
  let cordis = '';
  try { cordis = readFileSync('cordis.patch.yml', 'utf8'); } catch {}
  const m = cordis.match(/# 解题回执[\s\S]*?```/);
  const secs = [];
  if (m) for (const ln of m[0].split('\n')) { const mm = ln.match(/^\s*##\s+(.+?)\s*$/); if (mm) { const nm = mm[1].replace(/（可选）$/, ''); if (!/^题\s/.test(nm)) secs.push(nm); } }
  const allowed = SCHEMAS['R2-solve'].sections;
  ok('R2 模板分节 ⊆ schemas.sections', secs.length > 0 && secs.every((s) => allowed.includes(s)));
  // 端到端：persona 里的 R2 模板原文必须逐字过 check（防模板/校验器接口错位）
  if (m) {
    const tmpl = m[0].replace(/```\s*$/, '').split('\n').map((l) => l.replace(/^ {16}/, '')).join('\n') + '\n';
    ok('R2 模板原文逐字过 check', check('R2-solve', w('r2tpl-end2end.md', tmpl)).status === 'PASS');
  }
  // 模板里没有「## 图」分节，而 persona 要求带图题在「题干」后写它——只测模板就永远测不到这条接口。
  const withFig = ['# 解题回执 · 块B1 单元1', '', '## 题 1', '## 题干', '题面。', '## 图',
    'FIG-p5-1.png —— 第 1 步 状态转移（课件 p5）', '## 综合思路', '先定 f 值。',
    '## 答题步骤', '1. 展开 n0。', '## 答案', 'S→A→D→B。', ''].join('\n');
  ok('R2 含「## 图」分节 → 不判未知分节', check('R2-solve', w('r2-with-fig.md', withFig)).status === 'PASS');
}

// 缺 facts 信封的手写扁平 JSON：必须给出"缺信封"这一条明确诊断，而不是逐项"必填缺失"
{
  const flat = w('flat.json', JSON.stringify({ kind: 'F1-collect', region: 'R1', course: 'x' }));
  const r = check('F1-collect', flat);
  ok('扁平 JSON 回执 → FAIL', r.status === 'FAIL');
  ok('扁平 JSON 回执 → 诊断点明缺 facts 信封', r.violations.some((v) => v.includes('缺 facts 信封')));
  ok('扁平 JSON 回执 → 不再逐项报"必填缺失"', !r.violations.some((v) => v.startsWith('region: 必填缺失')));
}

// 批量 emit：两条合规一次写两条；一条不合规则整批 ok=false 且失败项不写盘（手写回执的唯一动机就是批量，故必须行为覆盖）
{
  const b1 = join(T, 'bt1.json'), b2 = join(T, 'bt2.json'), b3 = join(T, 'bt3.json');
  const good = { ...GOOD['F1-collect'], out: b1 };
  const good2 = { ...GOOD['F1-collect'], region: '区02', out: b2 };
  const rb = emitBatch([{ kind: 'F1-collect', facts: good, out: b1 }, { kind: 'F1-collect', facts: good2, out: b2 }]);
  ok('emitBatch 两条合规 → ok', rb.ok && existsSync(b1) && existsSync(b2));
  const bad = { ...GOOD['F1-collect'], overlap: '尾部+4：P59-62 是重叠带', out: b3 };
  const rb2 = emitBatch([{ kind: 'F1-collect', facts: bad, out: b3 }]);
  ok('emitBatch 含违规项 → 整批 ok=false', rb2.ok === false && rb2.fails.length === 1);
  ok('emitBatch 违规项不写盘', !existsSync(b3));
  const bf = join(T, 'btf.json');
  const rf = emitBatch([{ kind: 'F1-collect', facts: bad, out: bf }], { force: true, reason: '测试强制' });
  ok('emitBatch 透传 force → 强制放行并标 FORCED', rf.ok && check('F1-collect', bf).status === 'FORCED');
}

// R3-verify.sampled：抽样清单可审计（每条 ≤80 字），超长必须被拒
{
  const base = { block: 'B1', verdict: 'PASS', status: 'completed', C: 'ok', F: 'ok' };
  const r1 = emitTo('R3-verify', { ...base, sampled: ['1.6 例题1（源 第二章 p10-12）'] }, 's1');
  ok('R3 sampled 正常清单 → 通过', r1.ok);
  const r2 = emitTo('R3-verify', { ...base, sampled: ['x'.repeat(120)] }, 's2');
  ok('R3 sampled 单条超长 → 拒收', !r2.ok);
}

{
  // 防覆盖护栏：同一路径第二次 emit 必须被拒（并发会话按旧 key 取名曾覆盖历史回执）
  const p = join(T, 'guard', 'HW-verdict-1.json');
  const f = { ...GOOD['HW-verdict'], no: '1' };
  const first = emit('HW-verdict', f, { key: 'V1', out: p });
  const upd = emit('HW-verdict', { ...f, answer_sha: 'ffffffffffff' }, { key: 'V1', out: p });  // 同 kind+key = 同一份更新 → 放行
  const clash = emit('HW-verdict', f, { key: 'V2', out: p });                                   // 不同 key 撞同一文件名 → 拒写
  ok('emit 同 kind+key 的更新放行（工人改完答案重发不被打断）', first.ok && upd.ok);
  ok('emit 拒写另一份回执撞同一文件名（防覆盖）', !clash.ok && (clash.violations || []).some((v) => /拒写以免覆盖/.test(v)));
}

{
  // 护栏 fail-open 回归：目标存在但内容非 JSON（半写/截断）时也必须拒写，不能吃掉现场
  const p = join(T, 'guard2', 'HW-verdict-1.json');
  mkdirSync(join(T, 'guard2'), { recursive: true });
  writeFileSync(p, '{"kind":"HW-verdict","schema":1,"facts":{"no":');   // 截断
  const r = emit('HW-verdict', { ...GOOD['HW-verdict'], no: '1' }, { key: 'V1', out: p });
  ok('emit 目标不可解析时拒写（不吃掉半写现场）', !r.ok && (r.violations || []).some((v) => /不是可解析的回执/.test(v)));
}

// 派单字段必须载得住真实载荷（审计 P1）：review() 下发的 g3_hard 是 G3 硬项长句，
// 单条 49 字；只测 type==='list' 会绿但 emit 拒写（L258→审计 P0 复发）。
{
  // 载荷必须真的超过旧上限 40；否则退化成 max:40 时这条断言仍绿。
  const LONG = '条目 42 正文含未剥离锚点标记，需在装配阶段按稳定键逐条做实并回写门禁结论，避免把制作痕迹带进成品';
  ok('g3_hard 样本确实长于旧上限', LONG.length > 40);
  ok('g3_hard 真实长句载荷过 validateFacts strict',
    validateFacts('OB-verify', { ...GOOD['OB-verify'], g3_hard: [LONG] }, true).length === 0);
  const dispatchFields = Object.keys(OB_SCHEMAS['OB-verify'].fields);
  ok('生产 review 下发的派单字段 ⊆ OB-verify schema', ['draft','internal','targets','trace_gaps','g3_suspects','g3_hard','deviations','blueprint','blueprint_doc','internal_doc','sources','receipt_out'].every(k => dispatchFields.includes(k)));
}

rmSync(T, { recursive: true, force: true });
if (fails.length) { console.error('handoff.test: FAILED\n - ' + fails.join('\n - ')); process.exit(1); }
console.log(`handoff.test: ${pass}/${pass + fails.length} assertions passed（含作业线 hw 断言 ${hwPass} 条）`);
