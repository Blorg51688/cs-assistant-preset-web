#!/usr/bin/env node
// 开卷线「链路演练」材料生成器（不是实测；只验流程与调度，不产真实开卷手册）。
//
// 为什么需要它：真实科目不好反复造，而开卷线的结构性路径（文件索引取源、信号单元 vs 正文单元、
// EX 原题、trace_gaps、图候选、G0 WARN、2 分区并行编写、规划复核 r1→r2→r3）必须在真跑前先验。
// 更重要的盲区：tools/ob-production.test.mjs 的叶子由脚本 submit() 扮演——它验「状态机接线」，
// **验不到真代理行为**（2026-12-20 两事故都出在这里：复核 117 步扫源、两个 coord 并发写坏回执）。
//
// 材料刻意覆盖的分支（规模控制在单轮 <15 分钟的设计目标；不设硬限，耗时只报告不 gate）：
//   · 文件索引模式（默认）：note 里「文件索引:」→ 直读假资料线产出（成品 md + EX 卡 + 信号）
//   · 信号单元不当源单元：考点清单.md / KS 卡 / 术语表 走 review_outlines，**不在 ingest.files**
//   · EX 原题：_parts/R1/EX-1.md → ex-* 单元 → 必答主题（needs_answer=true）
//   · trace_gaps：_meta/溯源与缺口-B1.md → 派给复核回源
//   · 图候选：01-核心.md 里 ![](fig.png) → ob-ingest 解析相对路径
//   · G0 WARN：00-导览.md 有一个只有标题、text 为空的小节
//   · 2 分区并行：笔记点名两个方向，规划自然产 ≥2 分区 → 2 个 write 会话并发
//   · 额外推荐源 .doc：文件索引里的 .doc 行 → 触发「未支持，请转 docx」告警分支
//
// **名字即信号**（cs-lessons L153）：科目名「模拟测试」本身就是告知——角色不对小规模输入生疑；
// 但**不给期望行为/答案/规模提示**，给了就变成「按引导演戏」，实测一撤引导就露馅。
//
// 用法：
//   node tools/sim-ob.mjs ["<开卷资料工作区>"] [--raw] [--keep] [--selftest]
//     <工作区>   默认 $HOME/dsh-workspaces/开卷资料
//     --raw      另造原生模式布局（无文件索引 + 平铺 _source 原生文件），用于验非索引取源路径
//     --keep     保留旧材料目录（默认重造只重建 _source/，产物归清场管）
//     --selftest 生成到临时目录并跑一次 ob-ingest 真吃，断言单元与 kind 分布（供 check.sh 接入）
//
// 产出：打印科目目录绝对路径 + 一行可复制的触发行。**不预造任何 _meta 回执**——
// 由 cs-ob-coord 会话自己取件、分区、派编写，这样测到的才是真实流程。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const raw = argv.includes('--raw');
const keep = argv.includes('--keep');
const selftest = argv.includes('--selftest');
const wsArg = argv.find((a) => !a.startsWith('--'));
const WS = resolve(wsArg || join(process.env.HOME || '.', 'dsh-workspaces', '开卷资料'));
const SUBJECT = '模拟测试';

// 假资料线课程根（索引模式取源对象）。戳固定，重造覆盖，不累积。
const SIMRES = 'simres';
const PRODUCT = '复习资料-20260101-1200';

function write(p, text) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }

// 1×1 PNG（真图，供 ob-ingest 记录 image；不追求可读性——图值判据不在这条演练的目标里）
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function buildIndexLayout(root) {
  const src = join(root, '_source');
  // 笔记：点名两个方向（→2 分区）+ 文件索引段（目录行＝资料线课程根；file 行＝额外推荐源 .doc）
  write(join(src, 'note', '笔记.txt'), [
    '模拟卷:简答->计算',
    '重点两个方向：其一为变换与频域思路，其二为增强与滤波选择。',
    '文件索引:',
    `file://${join(src, SIMRES)}`,
    `file://${join(src, '额外推荐.doc')}`,
    '',
  ].join('\n'));
  write(join(src, '额外推荐.doc'), '占位：.doc 未支持，应触发「请转 docx」告警。\n');

  const prod = join(src, SIMRES, PRODUCT);
  write(join(prod, '00-导览.md'), [
    '# 课程全景与主线',
    '',
    '## 主线',
    '先建立表示与变换的基本视角，再讨论增强与滤波的取舍。',
    '',
    '## 空小节（只有标题）',
    '',
    '## 对照表',
    '',
    '| 方向 | 代表方法 | 用途 |',
    '| --- | --- | --- |',
    '| 变换 | 傅里叶变换 | 频域分析 |',
    '| 增强 | 直方图均衡 | 对比度提升 |',
    '',
  ].join('\n'));
  write(join(prod, '01-核心.md'), [
    '# 核心概念',
    '',
    '## 频域与滤波',
    '傅里叶变换把图像从空域映射到频域，低频对应整体亮度与轮廓，高频对应边缘与噪声。',
    '',
    '![频域示意](fig.png)',
    '',
    '## 增强手段',
    '直方图均衡通过累积分布函数重映射灰度，提升对比度；邻域平均抑制噪声但会模糊边缘。',
    '',
  ].join('\n'));
  write(join(prod, 'fig.png'), '');
  writeFileSync(join(prod, 'fig.png'), PNG_1PX);

  // 信号文件（→review_outlines；故意不在 ingest.files 里）
  write(join(prod, '考点清单.md'), [
    '# 考点清单',
    '',
    '## A 级',
    '傅里叶变换的定义与性质；直方图均衡的步骤。',
    '',
    '## B 级',
    '邻域平均与中值滤波的适用差异。',
    '',
  ].join('\n'));
  write(join(prod, '术语表.md'), [
    '# 术语表',
    '',
    '## 符号约定',
    'F(u,v) 表示频域；f(x,y) 表示空域。',
    '',
  ].join('\n'));

  // 资料线过程产物：EX 原题卡（→ex-* 单元）、KS 横向卡（→信号）、缺口清单（→trace_gaps）
  write(join(src, SIMRES, '_parts', 'R1', 'EX-1.md'), [
    '# 例题：给定 4×4 图像，求其二维 DFT 的直流分量。',
    '',
    '## 题面（原文）',
    '已知 4×4 灰度图像 f(x,y)，求 F(0,0)。',
    '',
    '## 参考答案',
    'F(0,0) 等于全部像素值之和（未归一化时），即直流分量反映平均亮度。',
    '',
    '## 评分标准',
    '写出求和式 2 分；说明直流分量物理意义 2 分。',
    '',
  ].join('\n'));
  write(join(src, SIMRES, '_parts', 'R1', 'KS-1.md'), [
    '# KS 横向卡：滤波与增强',
    '',
    '## 课程重点原文条目',
    '平滑滤波用于去噪，锐化滤波用于突出边缘；两者对频域的作用相反。',
    '',
  ].join('\n'));
  write(join(src, SIMRES, '_meta', '溯源与缺口-B1.md'), [
    '# 溯源与缺口 · B1',
    '',
    '## 缺口',
    '- 课件未给出中值滤波的复杂度分析，成品不必展开。',
    '',
  ].join('\n'));
}

function buildRawLayout(root) {
  const src = join(root, '_source');
  // 无「文件索引」段 → 走旧 _source 原生逻辑
  write(join(src, 'note', '笔记.txt'), '模拟卷:简答\n重点：变换与增强两个方向。\n');
  write(join(src, '讲义.txt'), [
    '# 频域与滤波',
    '傅里叶变换把图像映射到频域，低频对应整体亮度，高频对应边缘与噪声。',
    '',
    '# 增强手段',
    '直方图均衡通过累积分布函数重映射灰度，提升对比度。',
    '',
  ].join('\n'));
}

function build(root) {
  const subject = join(root, SUBJECT);
  const src = join(subject, '_source');
  if (!keep && existsSync(src)) rmSync(src, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  buildIndexLayout(subject);
  if (raw) buildRawLayout(subject);
  return subject;
}

function selftestRun() {
  const tmp = mkdtempSync(join(tmpdir(), 'sim-ob-'));
  try {
    const subject = build(tmp);
    const src = join(subject, '_source');
    const out = join(tmp, 'ingest.json');
    const prod = join(src, SIMRES, PRODUCT);
    const parts = join(src, SIMRES, '_parts', 'R1');
    // 与 ob-production 索引模式同一组入参：note + 成品 md + EX 卡
    const args = ['--src', join(src, 'note'), '--src', join(prod, '00-导览.md'),
      '--src', join(prod, '01-核心.md'), '--src', join(parts, 'EX-1.md'),
      '--out', out];
    execFileSync(process.execPath, [join(HERE, 'ob-ingest.mjs'), ...args], { stdio: 'pipe' });
    const ing = JSON.parse(execFileSync('cat', [out], { encoding: 'utf8' }));
    const files = ing.files || [];
    const units = files.flatMap((f) => f.units || []);
    const ids = units.map((u) => u.id);
    const kinds = [...new Set(files.map((f) => f.kind))].sort();
    const imgs = units.reduce((n, u) => n + (u.images || []).length, 0);
    const fails = [];
    if (files.length !== 4) fails.push(`期望 4 个文件（note+2 成品 md+EX），实得 ${files.length}`);
    if (!kinds.includes('txt')) fails.push('缺 txt 单元（笔记）');
    if (!kinds.includes('md')) fails.push('缺 md 单元（成品/EX）');
    if (units.length < 6) fails.push(`单元过少（${units.length}），材料可能没被真吃`);
    if (!ids.some((id) => /^ex-/i.test(id))) fails.push('缺 ex-* 原题单元（file_id 判据）');
    if (!imgs) fails.push('缺图（01-核心.md 的 ![](fig.png) 未被解析）');
    // 信号文件必须不在正文 ingest 里（它们是 review_outlines 单独摄取的）
    if (ids.some((id) => /考点清单|术语表|ks-/i.test(id))) fails.push('信号单元混进了正文 ingest.files');
    if (fails.length) {
      console.error('sim-ob --selftest FAIL:\n - ' + fails.join('\n - '));
      console.error('  单元样例: ' + ids.slice(0, 12).join(', '));
      process.exit(1);
    }
    console.log(`sim-ob --selftest: PASS（${files.length} 文件 / ${units.length} 单元 / kind=${kinds.join('+')} / 图 ${imgs}）`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (selftest) { selftestRun(); }
else {
  const subject = build(WS);
  console.log(subject);
  console.log(`开卷线自驱动 ${SUBJECT}${raw ? '   （--raw 原生模式：无文件索引，走 _source 原生取源）' : ''}`);
}
