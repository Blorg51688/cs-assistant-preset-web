// 作业线题号对账自测：三方对齐 + 六类缺口的抓取/不误报。退出码非 0 即失败。
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { emit } from './handoff/engine.mjs';
import { reconcile } from './hw-reconcile.mjs';

const T = mkdtempSync(join(tmpdir(), 'hwr-'));
let pass = 0; const fails = [];
const ok = (n, c) => { if (c) pass++; else fails.push(n); };
const sha12 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex').slice(0, 12);

function build({ taskNos = ['1', '2'], answerNos = ['1', '2'], boxes = [0, 1], mapTargets = [0, 1],
  ledger = true, summary = true, badSha = false, reportStatus = null, summaryDb = 'yes' } = {}) {
  const run = mkdtempSync(join(T, 'run-'));
  const rc = join(run, '回执'); mkdirSync(rc, { recursive: true });
  const ansDir = join(run, '答案'); mkdirSync(ansDir, { recursive: true });
  const files = {};
  for (const no of answerNos) { const p = join(ansDir, `q${no}.md`); files[no] = p; writeFileSync(p, `${no}. 答案\n`); }

  const mapTxt = join(run, 'map.txt');
  writeFileSync(mapTxt, mapTargets.map((t) => `${t}\t答案${t}\n`).join(''));
  if (ledger) writeFileSync(join(run, '台账.md'), '并行决策: groups=1 p=1 why=题少 budget=20min/1/2\nG1｜1｜w1｜已回｜r.json\n');
  if (summary) writeFileSync(join(run, '答案汇总.md'),
    boxes.map((t) => `框 ${t} | 题 ${t + 1} | answers/q${t + 1}.md | vc=ok | db=${summaryDb} | 差异=无`).join('\n') + '\n');

  emit('HW-job', {
    work: 'H1', run, course: '课', source: '网页', delivery: '网页', url: 'u', tab: 1, frames: boxes.length,
    boxes: boxes.map((t) => ({ target: t, qnos: [String(t + 1)] })),
    questions: [...new Set([...taskNos, ...answerNos])].map((no) => ({ no, type: '计算', fig: false, stem: `题 ${no}`, src: '无', doubt: '无' })),
    extra_user: '无', extra_topic: '无',
  }, { key: 'job', out: join(rc, 'HW-job-H1.json') });
  if (taskNos.length) emit('HW-task', {
    work: 'H1', run, group: 'T1', delivery: '网页', user_rule: '无',
    budget_time: '20min', budget_chars: '约400字',
    items: taskNos.map((no) => ({ no, type: '计算', fig: false, stem: `题 ${no}`, figure: '无', rule: '无', out: files[no] || join(ansDir, `q${no}.md`) })),
  }, { key: 'T1', out: join(rc, 'HW-task-T1.json') });
  if (answerNos.length) emit('HW-answer', {
    work: 'H1', run, group: 'T1', status: 'ok', checks: ['复核'], vf: '机判',
    answers: answerNos.map((no) => ({ no, path: files[no], vc: 'ok' })),
    run, run_mode: '样例通过', run_note: '样例一致', doubt: '无',
  }, { key: 'A1', out: join(rc, 'HW-answer-T1.json') });
  for (const no of answerNos) {
    const path = files[no];
    const sha = badSha ? 'ffffffffffff' : sha12(path);
    emit('HW-verdict', { no, run, answer_sha: sha, c: 'ok', f: '机判', locate: '无' },
      { key: `V${no}`, out: join(rc, `HW-verdict-${no}.json`) });
  }
  if (reportStatus) emit('HW-report', {
    work: 'H1', run, delivery: '网页', status: reportStatus, failed_boxes: ['无'], manual: '无', conflict: '无', submit: '未提交',
  }, { key: 'R1', out: join(rc, 'HW-report-H1.json') });
  return { run, map: mapTxt, ansDir };
}

{
  const g = build();
  const r = reconcile(g.run, { map: g.map });
  ok('三方齐 → 无硬项', r.hard.length === 0);
}
{
  const b = build({ taskNos: ['1'] });
  const r = reconcile(b.run, { map: b.map });
  ok('漏派被抓（C1）', r.hard.some((x) => x.startsWith('C1') && x.includes('2')));
}
{
  const b = build({ answerNos: ['1'] });
  const r = reconcile(b.run, { map: b.map });
  ok('漏答被抓（C2）', r.hard.some((x) => x.startsWith('C2') && x.includes('2')));
}
{
  const b = build({ mapTargets: [0] });
  const r = reconcile(b.run, { map: b.map });
  ok('map 未声明某框 → C3 只报 WARN（map 是输入不是写入证据）', r.warn.some((x) => x.startsWith('C3')) && !r.hard.some((x) => x.startsWith('C3')));
}
{
  const b = build({ mapTargets: [0, 1, 2] });
  const r = reconcile(b.run, { map: b.map });
  ok('多余框被抓（C4）', r.hard.some((x) => x.startsWith('C4')));
}
{
  const b = build(); writeFileSync(join(b.ansDir, 'q1.md'), '   \n');
  const r = reconcile(b.run, { map: b.map });
  ok('空答案被抓（C5）', r.hard.some((x) => x.startsWith('C5')));
}
{
  const b = build({ summary: false });
  const r = reconcile(b.run, { map: b.map });
  ok('没有答案汇总 → C6 只 WARN', r.warn.some((x) => x.startsWith('C6')) && !r.hard.some((x) => x.startsWith('C6')));
}
{
  const b = build();
  writeFileSync(join(b.run, '答案汇总.md'), '框 0 | 题 1 | vc=ok | 差异=无\n');
  const r = reconcile(b.run, { map: b.map });
  ok('汇总无 db=yes → C6 硬项（写入无证据）', r.hard.some((x) => x.startsWith('C6')));
}
{
  const b = build({ ledger: false });
  const r = reconcile(b.run, { map: b.map });
  ok('没有台账 → C7 WARN', r.warn.some((x) => x.startsWith('C7')));
}
{
  const b = build({ badSha: true });
  const r = reconcile(b.run, { map: b.map });
  ok('复核结论过期（sha 不符）→ C8 硬项', r.hard.some((x) => x.startsWith('C8')));
}
{
  const b = build();
  const r = reconcile(b.run, { mapCheck: false });
  ok('--no-map-check 时不因缺 map 报硬项', r.hard.every((x) => !x.startsWith('C3')));
}
{
  const b = build();
  const r = reconcile(b.run, { map: join(b.run, 'nope.txt') });
  ok('给了不存在的 map → C3 硬项', r.hard.some((x) => x.startsWith('C3')));
}

{
  const b = build({ reportStatus: '完成' });
  const r = reconcile(b.run, { map: b.map });
  ok('C9 不误报：全清 + status=完成 → 无 C9', !r.hard.some((x) => x.startsWith('C9')));
}
{
  const b = build({ reportStatus: '完成', summaryDb: 'no' });   // C6 会 HARD
  const r = reconcile(b.run, { map: b.map });
  ok('C9 抓自报完成：C6 硬项未清却写 status=完成', r.hard.some((x) => x.startsWith('C9') && x.includes('C6')));
}
{
  const b = build({ reportStatus: '部分', summaryDb: 'no' });
  const r = reconcile(b.run, { map: b.map });
  ok('C9 不误报：有 C6 硬项但如实写 status=部分', !r.hard.some((x) => x.startsWith('C9')));
}

{
  // C6 fail-open 回归：框0 两题全填（2 行 db=yes）、框1 整框未填 → 旧「数行数」会 2 >= 2 通过
  const run = mkdtempSync(join(T, 'c6-'));
  const rc = join(run, '回执'); mkdirSync(rc, { recursive: true });
  const ans = join(run, '答案'); mkdirSync(ans, { recursive: true });
  const f1 = join(ans, 'q1.md'), f2 = join(ans, 'q2.md'), f3 = join(ans, 'q3.md');
  for (const [p, t] of [[f1, '1. 2\n'], [f2, '2. 3\n'], [f3, '3. 4\n']]) writeFileSync(p, t);
  writeFileSync(join(run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际1m/预算1m\n');
  writeFileSync(join(run, '答案汇总.md'),
    '框 0 | 题 1 | q1 | vc=ok | db=yes | 差异=无\n框 0 | 题 2 | q2 | vc=ok | db=yes | 差异=无\n');
  emit('HW-job', { work: 'H6', run, course: '课', source: '网页', delivery: '网页', url: 'u', tab: 1, frames: 2,
    boxes: [{ target: 0, qnos: ['1', '2'] }, { target: 1, qnos: ['3'] }],
    questions: ['1', '2', '3'].map((no) => ({ no, type: '计算', fig: false, stem: 'x', src: '无', doubt: '无' })),
    extra_user: '无', extra_topic: '无' }, { key: 'job', out: join(rc, 'HW-job-H6.json') });
  emit('HW-task', { work: 'H6', run, group: 'T1', delivery: '网页', user_rule: '无',
    items: [['1', f1], ['2', f2], ['3', f3]].map(([no, out]) => ({ no, type: '计算', fig: false, stem: 'x', figure: '无', rule: '无', out })) },
    { key: 'T1', out: join(rc, 'HW-task-T1.json') });
  emit('HW-answer', { work: 'H6', run, group: 'T1', status: 'ok', checks: ['复核'], vf: '机判',
    answers: [['1', f1], ['2', f2], ['3', f3]].map(([no, path]) => ({ no, path, vc: 'ok' })),
    run_mode: '样例通过', run_note: 'x', doubt: '无' }, { key: 'A1', out: join(rc, 'HW-answer-T1.json') });
  const r = reconcile(run, { mapCheck: false });
  ok('C6 一框多题不 fail-open：框1 整框未填必须 HARD', r.hard.some((x) => x.startsWith('C6')));
}
{
  const b = build({ summary: false, reportStatus: '完成' });
  const r = reconcile(b.run, { mapCheck: false });
  ok('C10 完成但缺 答案汇总.md → HARD（C9 不再失明）', r.hard.some((x) => x.startsWith('C10')));
}

{
  const b = build();
  writeFileSync(join(b.run, '答案汇总.md'), '题 1 | q1 | vc=ok | db=yes | 差异=无\n');   // 有 db=yes 但没有「框 N」
  const r = reconcile(b.run, { mapCheck: false });
  ok('C6 框号解析不出的 db=yes 行 → HARD（不再并入哨兵放过）', r.hard.some((x) => x.startsWith('C6') && x.includes('无法核对')));
}

{
  // 图例行防误伤：表头写「db=yes 表示写入成功」不该被当成一行数据
  const b = build();
  const p = join(b.run, '答案汇总.md');
  writeFileSync(p, 'db=yes 表示写入成功\n' + readFileSync(p, 'utf8'));
  const r = reconcile(b.run, { mapCheck: false });
  ok('C6 不把图例行当数据行（无 C6 硬项）', !r.hard.some((x) => x.startsWith('C6')));
}

{
  // C11 越权：原图落进运行目录（历史事故形态）必须 HARD
  const b = build();
  mkdirSync(join(b.run, '资料'), { recursive: true });
  writeFileSync(join(b.run, '资料', 'p1.jpg'), 'x');
  const r = reconcile(b.run, { mapCheck: false });
  ok('C11 抓「资料/ 原图」越权', r.hard.some((x) => x.startsWith('C11') && x.includes('资料/')));
}
{
  // C11：根目录散落截图也 HARD；但 图/ 与 答案/figures/ 下的合法
  const b = build();
  writeFileSync(join(b.run, '整页截图.png'), 'x');
  mkdirSync(join(b.run, '图'), { recursive: true });
  writeFileSync(join(b.run, '图', '1-1.png'), 'x');
  const r = reconcile(b.run, { mapCheck: false });
  const c11 = r.hard.filter((x) => x.startsWith('C11'));
  ok('C11 只抓违规那张（图/ 下的合法）', c11.length === 1 && c11[0].includes('整页截图.png'));
}

// ── 文件目标：无 url/tab/frames/boxes、无 map；成品在 交付/<任务>/，C3/C4/C6 不适用 ──
{
  function buildFile({ deliveredMode = 'ok' } = {}) {
    const run = mkdtempSync(join(T, 'runf-'));
    const rc = join(run, '回执'); mkdirSync(rc, { recursive: true });
    const ansDir = join(run, '答案'); mkdirSync(ansDir, { recursive: true });
    const dlDir = join(run, '交付', 'q1');
    if (deliveredMode !== 'missing') {
      mkdirSync(dlDir, { recursive: true });
      writeFileSync(join(dlDir, '成品.docx'), deliveredMode === 'empty' ? '' : 'DOCXBYTES');
    }
    const src = join(ansDir, 'q1.md'); writeFileSync(src, '1. 成品答案\n');
    writeFileSync(join(run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际1m/预算1m\n');
    writeFileSync(join(run, '答案汇总.md'), '任务 q1 | docx | 交付/q1/成品.docx | vc=ok | 交付=ok\n');
    emit('HW-job', { work: 'F1', run, course: '课', source: '文件', delivery: '文件',
      questions: [{ no: 'q1', type: '简答', fig: false, stem: 'x', src: '用户附件1', doubt: '无', deliver: 'docx' }],
      extra_user: '无', extra_topic: '无' }, { key: 'job', out: join(rc, 'HW-job-F1.json') });
    emit('HW-task', { work: 'F1', run, group: 'T1', delivery: '文件', user_rule: '无',
      items: [{ no: 'q1', type: '简答', fig: false, stem: 'x', figure: '无', rule: '无', deliver: 'docx', out: src }] },
      { key: 'T1', out: join(rc, 'HW-task-T1.json') });
    const ansRow = { no: 'q1', path: src, vc: 'ok' };
    emit('HW-answer', { work: 'F1', run, group: 'T1', status: 'ok', checks: ['复核'], vf: '机判',
      answers: [ansRow], run_mode: '不适用', run_note: '文本题', doubt: '无' }, { key: 'A1', out: join(rc, 'HW-answer-T1.json') });
    emit('HW-verdict', { no: 'q1', run, answer_sha: sha12(src), c: 'ok', f: '机判', locate: '无' }, { key: 'V1', out: join(rc, 'HW-verdict-q1.json') });
    return { run, dlDir };
  }
  {
    const g = buildFile();
    const r = reconcile(g.run, {});
    ok('文件目标·成品齐全 → 无硬项（C3/C4/C6 不适用）', r.hard.length === 0);
  }
  {
    const g = buildFile({ deliveredMode: 'missing' });
    const r = reconcile(g.run, {});
    ok('文件目标·汇总声明的成品缺失 → C5 硬项', r.hard.some((x) => x.startsWith('C5')));
  }
  {
    const g = buildFile({ deliveredMode: 'empty' });
    const r = reconcile(g.run, {});
    ok('文件目标·成品空文件 → C5 空成品 HARD', r.hard.some((x) => x.startsWith('C5') && x.includes('空成品')));
  }
  {
    const g = buildFile();
    writeFileSync(join(g.dlDir, '图.png'), 'x');   // 交付目录里的图片合法
    const r = reconcile(g.run, {});
    ok('文件目标·交付/ 内图片不触 C11', !r.hard.some((x) => x.startsWith('C11')));
  }
  {
    // 合并交付：deliver 只给一个总成品（用户要「全部并入同一份 PDF」），C5 不得逼出单题文件
    const run = mkdtempSync(join(T, 'runm-'));
    const rc = join(run, '回执'); mkdirSync(rc, { recursive: true });
    const ansDir = join(run, '答案'); mkdirSync(ansDir, { recursive: true });
    const dl = join(run, '交付'); mkdirSync(dl, { recursive: true });
    const merged = join(dl, '全部.pdf'); writeFileSync(merged, 'PDFBYTES');
    const srcs = {};
    for (const no of ['1', '2']) { const p = join(ansDir, `q${no}.md`); writeFileSync(p, `${no}. 答案\n`); srcs[no] = p; }
    writeFileSync(join(run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际1m/预算1m\n');
    writeFileSync(join(run, '答案汇总.md'),
      `任务 1 | PDF | 交付/全部.pdf | vc=ok | 交付=ok\n任务 2 | PDF | 交付/全部.pdf | vc=ok | 交付=ok\n`);
    emit('HW-job', { work: 'F2', run, course: '课', source: '文件', delivery: '文件',
      questions: ['1', '2'].map((no) => ({ no, type: '计算', fig: false, stem: 'x', src: 'a', doubt: '无', deliver: 'PDF：并入同一份' })),
      extra_user: '无', extra_topic: '无' }, { key: 'job', out: join(rc, 'HW-job-F2.json') });
    emit('HW-task', { work: 'F2', run, group: 'T1', delivery: '文件', user_rule: '无',
      items: ['1', '2'].map((no) => ({ no, type: '计算', fig: false, stem: 'x', figure: '无', rule: '无', deliver: 'PDF', out: srcs[no] })) },
      { key: 'T1', out: join(rc, 'HW-task-T1.json') });
    emit('HW-answer', { work: 'F2', run, group: 'T1', status: 'ok', checks: ['复核'], vf: '机判',
      answers: ['1', '2'].map((no) => ({ no, path: srcs[no], vc: 'ok' })), run_mode: '不适用', run_note: 'x', doubt: '无' },
      { key: 'A1', out: join(rc, 'HW-answer-T1.json') });
    for (const no of ['1', '2']) {
      emit('HW-verdict', { no, run, answer_sha: sha12(srcs[no]), c: 'ok', f: '机判', locate: '无' },
        { key: `V${no}`, out: join(rc, `HW-verdict-${no}.json`) });
    }
    const r = reconcile(run, {});
    ok('文件目标·合并交付（一成品多题）→ 无 C5 硬项', !r.hard.some((x) => x.startsWith('C5')));
  }
  {
    // C7 收紧：表头占首行、决策写第二行 → 必须抓（旧实现查前 3 行会静默通过）
    const b = build();
    writeFileSync(join(b.run, '台账.md'), '# 台账\n并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际1m/预算1m\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C7 抓「表头占首行」', r.warn.some((x) => x.startsWith('C7')));
  }
  {
    const b = build();
    const r = reconcile(b.run, { mapCheck: false });
    ok('C7 不误报：首行就是并行决策', !r.warn.some((x) => x.startsWith('C7')));
  }
  {
    // C13：有 budget 但没收口行 → WARN
    const b = build();
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C13 抓「有预算无收口」', r.warn.some((x) => x.startsWith('C13') && x.includes('未核对')));
  }
  {
    // C13：实际超预算但没写超预算行 → WARN
    const b = build();
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际9m/预算1m\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C13 抓「超预算未记录」', r.warn.some((x) => x.startsWith('C13') && x.includes('超预算未记录')));
  }
  {
    const b = build();
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=1min\n收口: 实际9m/预算1m\n超预算: 9m/1m | 处置=未缩减\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C13 不误报：超预算已记录', !r.warn.some((x) => x.startsWith('C13')));
  }
  {
    // C14：台账有 budget=45m（不带 min 后缀，实测格式），HW-task 缺 budget_time → WARN
    const b = build({ taskNos: ['1'], answerNos: ['1'], ledger: false });
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=45m\n');
    // 去掉 build() 自带的 budget_time，模拟协调漏传
    const tp = join(b.run, '回执', 'HW-task-T1.json');
    const tj = JSON.parse(readFileSync(tp, 'utf8'));
    delete tj.facts.budget_time;
    writeFileSync(tp, JSON.stringify(tj));
    const r = reconcile(b.run, { mapCheck: false });
    ok('C14 认 budget=45m 格式并抓「未下沉」', r.warn.some((x) => x.startsWith('C14')));
  }
  {
    // C14 不误报：台账有 budget，HW-task 带 budget_time
    const b = build({ taskNos: ['1'], answerNos: ['1'], ledger: false });
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=45m\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C14 不误报：已下沉预算', !r.warn.some((x) => x.startsWith('C14')));
  }
  {
    // C13：budget=45m（不带 min）+ 收口行未超预算 → 不误报（原正则只认 min，会漏判这条）
    const b = build({ taskNos: ['1'], answerNos: ['1'], ledger: false });
    writeFileSync(join(b.run, '台账.md'), '并行决策: groups=1 p=1 why=x budget=45m\n收口: 实际40m/预算45m\n');
    const r = reconcile(b.run, { mapCheck: false });
    ok('C13 认 budget=45m + 收口行 → 不误报', !r.warn.some((x) => x.startsWith('C13')));
  }
  {
    // C12：vc=ok 但没有同题 verdict → 硬项（「每题必派复核」不能只写在 persona 里）
    const b = build();
    rmSync(join(b.run, '回执', 'HW-verdict-2.json'), { force: true });
    const r = reconcile(b.run, { mapCheck: false });
    ok('C12 抓「vc=ok 却无 verdict」', r.hard.some((x) => x.startsWith('C12') && x.includes('2')));
  }
  {
    const b = build();
    const r = reconcile(b.run, { mapCheck: false });
    ok('C12 不误报：每题都有 verdict → 无 C12', !r.hard.some((x) => x.startsWith('C12')));
  }
}

// C8 重派建模：同题号有历史 verdict（旧工人 / 旧轮）时，只对账最新一份 —— 历史 sha 不得把 C8 顶红。
// 由来：2026-12-02 第五章作业，题1 换过两轮工人，1b 的 verdict sha 与现行答案一致，
// 旧 HW-verdict-1 / -1-R2 两份历史 verdict 让 C8 假报 2 条 + C9 连锁假报。
{
  const b = build();
  const rc = join(b.run, '回执');
  // 造两份「更旧」的历史 verdict（指向同一题号的过期 sha），并把 mtime 压到最新 verdict 之前
  const stale1 = join(rc, 'HW-verdict-1-old.json');
  const stale2 = join(rc, 'HW-verdict-1-R2.json');
  for (const [p, sha] of [[stale1, 'aaaaaaaaaaaa'], [stale2, 'bbbbbbbbbbbb']]) {
    writeFileSync(p, JSON.stringify({ kind: 'HW-verdict', schema: 3, from: 'worker', to: 'coord', key: 'V1-old', created_at: '2026-12-02T02:00:00.000Z', facts: { no: '1', run: b.run, answer_sha: sha, c: 'ng', f: '机判', locate: '无' } }));
    utimesSync(p, new Date('2026-12-02T02:00:00Z'), new Date('2026-12-02T02:00:00Z'));
  }
  const cur = join(rc, 'HW-verdict-1.json');
  utimesSync(cur, new Date('2026-12-02T03:00:00Z'), new Date('2026-12-02T03:00:00Z'));
  const r = reconcile(b.run, { map: b.map });
  ok('C8 重派：历史 verdict 不比最新那份 → 不报过期', !r.hard.some((x) => x.startsWith('C8')));
}
{
  const b = build();
  const rc = join(b.run, '回执');
  // 反向：最新那份才是过期 sha（答案在复核后真被改过）→ 仍须抓
  const cur = join(rc, 'HW-verdict-1.json');
  writeFileSync(cur, JSON.stringify({ kind: 'HW-verdict', schema: 3, from: 'worker', to: 'coord', key: 'V1', created_at: '2026-12-02T04:00:00.000Z', facts: { no: '1', run: b.run, answer_sha: 'cccccccccccc', c: 'ok', f: '机判', locate: '无' } }));
  utimesSync(cur, new Date('2026-12-02T04:00:00Z'), new Date('2026-12-02T04:00:00Z'));
  const r = reconcile(b.run, { map: b.map });
  ok('C8 重派：最新那份过期仍报 C8', r.hard.some((x) => x.startsWith('C8')));
}



// C15 题号漂移：task.no 必须是 job.questions[].no 的子集（2026-12-03 Ch5 作业 30m 双做根因）
{
  const b = build({ taskNos: ['7', '15'], answerNos: ['7', '15'], boxes: [0, 1], mapTargets: [0, 1] });
  // 作业包 questions 是 1/2，而 task 用了教材号 7/15
  const rc = join(b.run, '回执');
  const jobFile = join(rc, 'HW-job-H1.json');
  const job = JSON.parse(readFileSync(jobFile, 'utf8'));
  job.facts.questions = [{ no: '1', type: '计算', fig: false, stem: '题1', src: '无', doubt: '无' },
                         { no: '2', type: '计算', fig: false, stem: '题2', src: '无', doubt: '无' }];
  writeFileSync(jobFile, JSON.stringify(job));
  const r = reconcile(b.run, { map: b.map });
  ok('C15 抓「题面包用了作业包没有的题号」', r.hard.some((x) => x.startsWith('C15')));
}
console.log(`hw-reconcile.test: ${pass}/${pass} assertions passed`);
rmSync(T, { recursive: true, force: true });
if (fails.length) { console.error('hw-reconcile.test: FAILED\n - ' + fails.join('\n - ')); process.exit(1); }