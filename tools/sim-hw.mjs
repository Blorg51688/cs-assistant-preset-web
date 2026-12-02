#!/usr/bin/env node
// 作业线「链路演练」材料生成器（不是实测；只验流程与调度，不产真实答案）。
//
// 为什么需要它：真实作业页不好反复造，而「四层链 + 唤醒纪律 + 回执闭环」这些
// 结构性问题必须在真跑前先验。本工具造一份**离线可答、异构题**的 HW-job，
// 目的是让协调层**真的分组**（题同质时它会合并成单组，并行收割就测不到）。
//
// 用法：
//   node tools/sim-hw.mjs ["<工作区>"] [--questions N] [--keep]
//     <工作区> 默认 $PWD；运行目录建在该工作区 _run/SIM-<时间戳>-链路演练/
//     --questions N  题量（默认 3，最少 2）
//     --keep         不清旧 SIM 目录（默认清掉上一轮的 SIM-*）
//
//   node tools/sim-hw.mjs ["<工作区>"] --file [--keep]
//     --file  「从文件输出到文件」真跑材料：生成**附件文件**并打印它们的绝对路径 +
//             一行可复制的触发行。**不预造 HW-job**——由 cs-hw-parse 会话自己读附件建包，
//             这样测到的才是「来源=文件」的真实获取流程（附件按路径给，不是上传）。
//             附件用 md/txt，解析层用 fs 就能读；不附带任何流程提示（无引导）。
//
// 产出（默认）：打印 HW-job 回执的绝对路径。把它交给 cs-hw-parse 会话即可开局。
import { mkdirSync, rmSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { emit } from './handoff/engine.mjs';

const argv = process.argv.slice(2);
const roots = argv.filter((a) => !a.startsWith('--'));
const qIdx = argv.indexOf('--questions');
const wantQ = qIdx >= 0 ? Math.max(2, Number(argv[qIdx + 1]) || 3) : 3;
const keep = argv.includes('--keep');
const fileMode = argv.includes('--file');   // --file：来源=文件 / 目标=文件；生成附件+触发行，不预造 job
const workspace = resolve(roots[0] ?? process.cwd());

const runBase = join(workspace, '_run');
const suffix = fileMode ? '文件演练' : '链路演练';
if (existsSync(runBase) && !keep) {
  // 只清同模式的旧 SIM 目录：别把另一种模式刚生成的附件/演练材料顺手删掉。
  for (const d of readdirSync(runBase)) {
    if (/^SIM-/.test(d) && d.endsWith(`-${suffix}`)) rmSync(join(runBase, d), { recursive: true, force: true });
  }
}
const d = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
const run = join(runBase, `SIM-${stamp}-${fileMode ? '文件演练' : '链路演练'}`);

// ── --file：生成「附件给路径」的真跑材料，交给解析层自己建包 ──────────────
if (fileMode) {
  const att = join(run, '附件');
  mkdirSync(att, { recursive: true });
  const xPath = join(att, 'X.md');
  const yPath = join(att, 'Y.txt');
  // 只放题面，不放任何流程提示；题号连续，X 一题要「多个文件」、Y 一题要 docx。
  writeFileSync(xPath, [
    '1. 写一个 C++ 程序：读入两个正整数，输出它们的最大公约数（欧几里得算法）。',
    '另附不超过 3 行的算法说明；本题交付源码与说明两个文件。',
    '',
  ].join('\n'));
  writeFileSync(yPath, [
    '2. 用不超过 3 行说明「集合的幂集」是什么，并给出 3 元集幂集的元素个数；本题交付一份 docx。',
    '',
  ].join('\n'));

  // 触发行：来源/目标 + 两个附件按出现顺序归属 + 逐任务交付格式。
  const trigger = '从文件输出到文件;f1为X资料;f2为Y资料;X交付多个文件;Y交付docx';
  console.log('# 把下面三行原样发给 cs-hw-parse 会话（前两行＝附件路径，不是上传）');
  console.log(xPath);
  console.log(yPath);
  console.log(trigger);
  console.error(`附件目录：${att}`);
  console.error('参考答案（仅供人工核对，勿发给 agent）：1 题 gcd(12,18)=6，源码+说明两文件；2 题幂集 8 个元素，docx。');
  process.exit(0);
}

// ── 默认：预造一份离线可答、异构题的 HW-job（链路演练） ──────────────────
for (const sub of ['回执', '答案', 'debug', 'tmp']) mkdirSync(join(run, sub), { recursive: true });

// 异构题池：题型/思维形态都不同，协调层才有理由拆成多组并行
const POOL = [
  { type: '简答', stem: '只写阿拉伯数字：2+3=?', hint: '算术' },
  { type: '简答', stem: '只写「是」或「否」：若所有 A 都是 B、x 是 A，则 x 一定是 B 吗？', hint: '逻辑' },
  { type: '计算', stem: '把 abc 倒序写出来（只写结果，不要步骤）。', hint: '字符串' },
  { type: '简答', stem: '只写数字：一个集合有 3 个元素，它的幂集有几个元素？', hint: '集合' },
  { type: '简答', stem: '只写「真」或「假」：命题「P→Q」与「¬Q→¬P」等价。', hint: '命题' },
];
const qs = [];
for (let i = 0; i < wantQ; i++) {
  const p = POOL[i % POOL.length];
  qs.push({
    no: String(i + 1), type: p.type, fig: false,
    stem: p.stem, src: '演练', doubt: '无',
  });
}

const job = {
  work: 'SIM1',
  run,
  course: '链路演练',
  source: '网页',
  delivery: '网页',
  url: 'about:blank',
  tab: 0,
  frames: qs.length,
  boxes: qs.map((q, i) => ({ target: i, qnos: [q.no] })),
  questions: qs,
  // 只给一条「不碰网页」的护栏，其余一律不给——演练要测的是**规则自己能不能把事办对**，
  // 不是「照提示办事」。任何状态/流程提示都会把被测判据变成自我实现（尤其 C9）。
  extra_user: '不要操作网页（不调 browser_*）、不要填作答区、不要起填充端点。',
  extra_topic: '无',
  debug: join(run, 'debug'),
};

const out = join(run, '回执', 'HW-job-SIM1.json');
emit('HW-job', job, { key: 'HW-job-SIM1', out });
writeFileSync(join(run, 'tmp', '.keep'), '');
console.log(out);
console.error(`演练目录：${run}（${qs.length} 题 / ${qs.length} 框，异构：${qs.map((q) => q.type + '·' + POOL[(+q.no - 1) % POOL.length].hint).join(' / ')}）`);
