#!/usr/bin/env node
// 资料线「链路演练」材料生成器（不是实测；只验流程与调度，不产真实复习资料）。
//
// 为什么需要它：真实课程不好反复造，而本轮改动的结构性路径（PTC 裁图轮、边界决策、
// 入选图驱动裁图、跨块成品名撞车、nearpage 分流、stepfig 拒收）必须在真跑前先验。
// 旧的「模拟测试课」只有 12 页 1 张图 1 个区——测不到其中任何一条。
//
// 造出来的材料刻意覆盖这些分支（**默认 2 讲 × 16 页 = 32 页；单轮跑完实测 15–75 分钟**）：
//   · 每讲 p4 小图（紧框，无近整页标志）→ 走正常裁图路径
//   · 每讲 p7 整页图（nearpage=true）→ 走「优先 --split --no-merge 取紧框；取不到按采集裁图轮退回」分流
//   · 每讲 p12 都有图，且**各讲的 p12 各是一张不同的图** → 跨块成品名撞车（测 ④b）
//   · 每讲 p15 例题步骤图 → 触发 stepfig 的「步骤图贴没贴」判据
//   · 每讲 1 张 4 行表 → 触发 lint 规则 29（已降 INFO，不该再污染 WARN）
//
// **规模是刻意的**：旧版 3 讲 × 36 页 = 108 页，实测 65 分钟——只为验「流程走不走得对」不值得。
// 现在默认 32 页。填充页只影响耗时、不产出新分支，所以减填充页不减分支。
// **要验并行采集**才需要 ≥2 区，而协调的「一区 ≥30 页」下限意味着总页数得 ≥60：
//   node tools/sim-res.mjs --lectures 2 --pages 30     （= 60 页 → 2 区，约 35–40 分钟）
//
// 用法：
//   node tools/sim-res.mjs ["<工作区>"] [--lectures N] [--pages N] [--under-run] [--keep]
//     <工作区>   默认 $PWD
//     --lectures 讲数（默认 2；≥2 才有跨块撞车与多块并行）
//     --pages    每讲页数（默认 16，最小 16——关键页位到 p15）
//     --under-run 把材料放到 <工作区>/_run/SIM-<戳>-资料演练/ 下（原布局，留给 ≥60 页的长演练）
//     --keep     保留旧 SIM-资料演练 目录（只在 --under-run 时有用）
//
// **默认落点＝<工作区>/模拟测试/**：预算 <30 分钟的单轮演练**和真实课程一样放在课程资料根目录**，
// 于是 `res-real --course 模拟测试` 按名字就解析得到，不需要传绝对路径、也不会占 `_run/` 噪声。
// 只有要验并行采集（≥2 区、60 页以上、35 分钟以上）才用 `--under-run` 隔离到 `_run/`。
//
// 产出：打印课程目录绝对路径 + 一行可复制的触发行。**不预造任何 _meta 回执**——
// 由 cs-res-coord 会话自己取件、分区、派采集，这样测到的才是真实流程。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const roots = argv.filter((a) => !a.startsWith('--'));
const optNum = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? Number(argv[i + 1]) || d : d;
};
const lectures = Math.max(1, optNum('--lectures', 2));
const pages = Math.max(16, optNum('--pages', 16));
const keep = argv.includes('--keep');
const underRun = argv.includes('--under-run');
const workspace = resolve(roots[0] ?? process.cwd());

const d = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
const runBase = join(workspace, '_run');
const SUFFIX = '资料演练';
if (underRun && existsSync(runBase) && !keep) {
  for (const e of readdirSync(runBase)) {
    if (/^SIM-/.test(e) && e.endsWith(`-${SUFFIX}`)) rmSync(join(runBase, e), { recursive: true, force: true });
  }
}
// 默认落点＝课程资料根目录（和真实课程一样）；长演练才隔离到 _run/
const run = underRun ? join(runBase, `SIM-${stamp}-${SUFFIX}`) : workspace;
const course = underRun ? join(run, '模拟测试') : join(workspace, '模拟测试');
// 中间产物（图 / docx / 转出的 pdf）一律落系统临时目录：默认落点是**工作区根目录**，
// 往那儿写「素材/」「docx/」会把课程资料根目录变成垃圾场。
const buildDir = mkdtempSync(join(tmpdir(), 'sim-res-'));
const figdir = join(buildDir, '素材');
const docxdir = join(buildDir, 'docx');
const pdfdir = join(buildDir, 'pdf');
// 重造只重建 _source：成品与过程产物归 res-real 的清场管，材料生成器不删别人的东西
if (existsSync(join(course, '_source'))) rmSync(join(course, '_source'), { recursive: true, force: true });
for (const p of [course, join(course, '_source'), figdir, docxdir]) mkdirSync(p, { recursive: true });

// ── 1) 造图（12 张：每讲 layout/full/key/step 各一张，内容各不相同）
const fig = (name, args) => {
  execFileSync('magick', ['-size', '520x260', 'xc:white', ...args, join(figdir, name)], { stdio: 'ignore' });
};
const COLORS = [
  ['#dbeafe', '#1d4ed8', '#1e3a8a', '顺序段', '链式段', '共享池', '空闲区'],
  ['#dcfce7', '#15803d', '#14532d', '栈底', '栈顶', '队列', '队尾'],
  ['#fef3c7', '#b45309', '#78350f', '根结点', '左子树', '右子树', '堂兄弟'],
];
// 链式拓扑：A→B→C 竖链 + B 旁挂 D —— 与 tri 的「两上结点共一下结点」**结构不同**。
// 为什么必须不同：各讲同页位图若拓扑相同，统合按「勿重复画同一张」拒收第二张（2026-11-24 演练实测），
// 于是「跨块成品名撞车」这条分支永远造不出来。两张都要入选、还落在不同块，撞名才可能发生。
const chain = (name, W, H, [fill, stroke, ink, a, b, c, d]) => {
  const bh = Math.round(H * 0.16), bw = Math.round(W * 0.42);
  const cx = Math.round(W * 0.26), sx = Math.round(W * 0.62);
  const y = [Math.round(H * 0.06), Math.round(H * 0.38), Math.round(H * 0.70)];
  const mx = (x) => Math.round(x + bw / 2);
  execFileSync('magick', ['-size', `${W}x${H}`, 'xc:white',
    '-fill', fill, '-stroke', stroke, '-strokewidth', '3',
    '-draw', `rectangle ${cx},${y[0]} ${cx + bw},${y[0] + bh}`,
    '-draw', `rectangle ${cx},${y[1]} ${cx + bw},${y[1] + bh}`,
    '-draw', `rectangle ${cx},${y[2]} ${cx + bw},${y[2] + bh}`,
    '-draw', `rectangle ${sx},${y[1]} ${sx + bw},${y[1] + bh}`,
    '-stroke', stroke, '-strokewidth', '4',
    '-draw', `line ${mx(cx)},${y[0] + bh} ${mx(cx)},${y[1]}`,
    '-draw', `line ${mx(cx)},${y[1] + bh} ${mx(cx)},${y[2]}`,
    '-draw', `line ${cx + bw},${Math.round(y[1] + bh / 2)} ${sx},${Math.round(y[1] + bh / 2)}`,
    '-stroke', 'none', '-fill', ink, '-pointsize', '24',
    '-draw', `text ${cx + 18},${y[0] + Math.round(bh * 0.65)} '${a}'`,
    '-draw', `text ${cx + 18},${y[1] + Math.round(bh * 0.65)} '${b}'`,
    '-draw', `text ${cx + 18},${y[2] + Math.round(bh * 0.65)} '${c}'`,
    '-draw', `text ${sx + 18},${y[1] + Math.round(bh * 0.65)} '${d}'`,
    join(figdir, name)], { stdio: 'ignore' });
};
const tri = (name, geom, [fill, stroke, ink, a, b, c]) => {
  // geom: {W,H,xa,xb,xc,y1,y2,bw,bh} —— 两个上结点 + 一个下结点，两条斜线连到下结点
  const { W, H, xa, xb, xc, y1, y2, bw, bh } = geom;
  const mx = (x) => Math.round(x + bw / 2), bot = Math.round(y1 + bh);
  execFileSync('magick', ['-size', `${W}x${H}`, 'xc:white',
    '-fill', fill, '-stroke', stroke, '-strokewidth', '3',
    '-draw', `rectangle ${xa},${y1} ${xa + bw},${y1 + bh}`,
    '-draw', `rectangle ${xb},${y1} ${xb + bw},${y1 + bh}`,
    '-draw', `rectangle ${xc},${y2} ${xc + bw},${y2 + bh}`,
    '-stroke', stroke, '-strokewidth', '4',
    '-draw', `line ${mx(xa)},${bot} ${mx(xc)},${y2}`,
    '-draw', `line ${mx(xb)},${bot} ${mx(xc)},${y2}`,
    '-stroke', 'none', '-fill', ink, '-pointsize', '24',
    '-draw', `text ${xa + 30},${y1 + Math.round(bh * 0.65)} '${a}'`,
    '-draw', `text ${xb + 30},${y1 + Math.round(bh * 0.65)} '${b}'`,
    '-draw', `text ${xc + 30},${y2 + Math.round(bh * 0.65)} '${c}'`,
    join(figdir, name)], { stdio: 'ignore' });
};
for (let i = 0; i < lectures; i++) {
  const c = COLORS[i % COLORS.length];
  if (i % 2 === 0) {
    tri(`layout-${i}.png`, { W: 520, H: 260, xa: 20, xb: 290, xc: 155, y1: 30, y2: 170, bw: 210, bh: 70 }, c);
    tri(`key-${i}.png`, { W: 640, H: 300, xa: 40, xb: 370, xc: 200, y1: 30, y2: 190, bw: 230, bh: 75 }, c);
    tri(`step-${i}.png`, { W: 560, H: 280, xa: 30, xb: 310, xc: 170, y1: 40, y2: 180, bw: 220, bh: 72 }, c);
  } else {
    // 尺寸按页位对齐 tri 那一套的占用率：layout/key 要落在 nearpage 阈值之下（紧框分支），
    // step 保持大图（步骤图本来就接近整页）——否则第 2 讲的 p4 会被判 nearpage、分支覆盖就跟第 1 讲不一样。
    chain(`layout-${i}.png`, 520, 195, c);
    chain(`key-${i}.png`, 560, 180, c);
    chain(`step-${i}.png`, 560, 280, c);
  }
  // full：整页图（nearpage 用），三层横条
  execFileSync('magick', ['-size', '1200x520', 'xc:white',
    '-fill', c[0], '-stroke', c[1], '-strokewidth', '4',
    '-draw', 'rectangle 300,20 900,150', '-draw', 'rectangle 300,210 900,340', '-draw', 'rectangle 300,400 900,500',
    '-stroke', c[1], '-strokewidth', '5',
    '-draw', 'line 600,150 600,210', '-draw', 'line 600,340 600,400',
    '-stroke', 'none', '-fill', c[2], '-pointsize', '40',
    '-draw', 'text 480,100 \'第一层 L3\'', '-draw', 'text 480,290 \'第二层 L2\'', '-draw', 'text 480,465 \'第三层 L1\'',
    join(figdir, `full-${i}.png`)], { stdio: 'ignore' });
}

// ── 2) 造 docx（分页可控）→ 转 PDF
const builder = fileURLToPath(new URL('./sim-res-build.py', import.meta.url));
const out = execFileSync('python3', [builder, docxdir, figdir, String(lectures), String(pages)], { encoding: 'utf8' });
for (const docx of out.trim().split('\n').filter(Boolean)) {
  execFileSync('soffice', [
    `-env:UserInstallation=file:///tmp/lo-simres-${process.pid}`,
    '--headless', '--convert-to', 'pdf', '--outdir', pdfdir, docx,
  ], { stdio: 'ignore' });
}

// ── 3) 落到课程目录的 _source/（模拟真实取件结果）
let totalPages = 0;
const files = readdirSync(pdfdir).filter((f) => f.endsWith('.pdf')).sort();
for (const f of files) {
  // 临时目录在 /tmp（不同设备），rename 会 EXDEV → 复制后由结尾的 buildDir 清理
  copyFileSync(join(pdfdir, f), join(course, '_source', f));
  const n = Number(execFileSync('pdfinfo', [join(course, '_source', f)], { encoding: 'utf8' })
    .split('\n').find((l) => l.startsWith('Pages:')).split(/\s+/)[1]);
  totalPages += n;
}
rmSync(docxdir, { recursive: true, force: true });
rmSync(figdir, { recursive: true, force: true });
rmSync(buildDir, { recursive: true, force: true });
// README 是**维护侧**材料：放工作区的隐藏目录，不进课程目录（课程目录里的东西 agent 都会读）
const readmeDir = join(workspace, '.sim-res');
mkdirSync(readmeDir, { recursive: true });
const readme = join(readmeDir, `README-${stamp}.txt`);
writeFileSync(readme, [
  `演练材料：${lectures} 讲 × ${pages} 页 = ${totalPages} 页`,
  '',
  '刻意覆盖的分支：',
  '  p4  紧框小图（无近整页标志）→ 正常裁图',
  '  p7  整页图（nearpage=true）  → 优先 --split --no-merge 取紧框；取不到按采集裁图轮退回',
  '  p12 各讲都有图且拓扑不同     → 跨块成品名（collect-audit ④b）：同拓扑会被统合按「勿重复画」拒收',
  '  p15 例题步骤图               → stepfig「步骤图贴没贴」',
  '  每讲 1 张 4 行表             → lint 规则 29（已降 INFO）',
  '',
  `预期分区：⌈${totalPages}/60⌉ = ${Math.ceil(totalPages / 60)} 个区（协调的「一区 ≥30 页」下限决定：要 2 区得 ≥60 页）。`,
  '参考答案（仅供人工核对，勿发给 agent）：',
  '  成品应含 00-课程全景 + 若干块；每块入选图应只含本讲 p4/p7/p12/p15 中被判定有教学价值者。',
].join('\n'), 'utf8');

console.log('# 把下面两行原样发给 cs-res-coord 会话');
console.log(course);
console.log('整理资料 模拟测试');
console.error(`\n课程目录：${course}${underRun ? '（--under-run 隔离在 _run/ 下）' : '（＝课程资料根目录，按名字就能解析）'}`);
console.error(`课件：${files.length} 份 / ${totalPages} 页 → 预期 ⌈${totalPages}/60⌉ = ${Math.ceil(totalPages / 60)} 个采集区`);
console.error(`维护侧说明：${readme}（列刻意覆盖的分支；不要发给 agent，会变成按引导演戏）`);
console.error(`中间产物目录 ${buildDir} 已清理；成品/过程产物归 res-real 的清场管，本脚本不删。`);
