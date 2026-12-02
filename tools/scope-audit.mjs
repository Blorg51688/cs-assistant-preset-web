#!/usr/bin/env node
// 范围对账：小节清单（覆盖 y 基准） × 重构说明（权重+取舍留痕）
// 用途：让复核一眼看出「漏了」还是「决策丢弃」。
// 用法: node tools/scope-audit.mjs <小节清单.md> <重构说明.md> [块号，如 B1] [--product <成品.md>] [--design <设计单.md>]
//   --design：再核「设计单 ④ 每节一行考法」——成品该节末尾必须有 `**考法**：` 标记，缺一节即失败。
//     考法原来靠人眼逐节核，实测设计单写了 12 行、成品只落 7 节而两轮复核都没抓到；改成固定标记＋机械核。
//   --product：再核「每个落点小节号在成品里真实存在」——把覆盖从"人读"变成"机械"，复核不必逐节对账。
// 退出码: 0=全节有交代；1=有节既没进成品也没声明丢弃（即遗漏或未做权重分析）
import { readFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const pIdx = argv.indexOf('--product');
const productPath = pIdx >= 0 ? argv[pIdx + 1] : null;
const dIdx = argv.indexOf('--design');
const designPath = dIdx >= 0 ? argv[dIdx + 1] : null;
const skip = new Set([pIdx + 1, dIdx + 1].filter((i) => i > 0));
const pos = argv.filter((a, i) => !a.startsWith('--') && !skip.has(i));
const [listPath, notePath, onlyBlock] = pos;
if (!listPath || !notePath) {
  console.error('用法: node tools/scope-audit.mjs <小节清单.md> <重构说明.md> [B1]');
  process.exit(2);
}
const list = readFileSync(listPath, 'utf8');
const note = readFileSync(notePath, 'utf8');
const isDropped = (s) => /丢弃|删除|降级|降为|降成|降作|合并/.test(s);
// 跨块指针：落点指向**别块**的小节（`→ B2.3`、`交对抗搜索 2.3`、`属第 2 章`）。
// 这类落点不该拿到本块成品里查节号——实测把跨块 `2.3` 当本地小节，报「成品无 ## 2.3」，整块被误判未裁定。
const isPointer = (s) => /→\s*B\d|跨块|跨讲|交\s*B\d|属第\s*\d+\s*章|见\s*B\d/.test(s);

// 成品小节号集合（`## 7.16 xxx`）——只在给了 --product 时求值
// 名称核验阈值：经验值（见用法注释）
const NAME_SIM_MIN = 0.34;

let heads = null;
let prodText = null;
if (productPath) {
  try {
    prodText = readFileSync(productPath, 'utf8');
    heads = new Set([...prodText.matchAll(/^##\s+(\d+(?:\.\d+)+)\s+\S/mg)].map((m) => m[1]));
  } catch { heads = null; }
}

// 1) 小节清单：按 `## Bx（n 节）` 分段（可带块名：`## B4 规范化理论与模式设计（18 节）`）
//    行格式 | # | 小节 | 源/页 |，# 为**块内编号**从 1 起（覆盖 x/y 的 y 就按块计）
const sections = {};
let cur = null;
for (const ln of list.split('\n')) {
  const h = ln.match(/^##\s*(B\d+)\b[^（(]*[（(]\s*(\d+)\s*节/);
  if (h) { cur = h[1]; sections[cur] = { expect: +h[2], items: [] }; continue; }
  const r = ln.match(/^##\s*(R\d+)\b/);
  if (r) { cur = null; continue; }
  if (!cur) continue;
  const m = ln.match(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|/);
  if (m) sections[cur].items.push({ no: +m[1], name: m[2].trim() });
}

// 2) 重构说明：权重分析行 | # | 小节 | 级别 | 依据 | 落点 |
const rows = [];
for (const ln of note.split('\n')) {
  // 级别格允许复合写法（`A（GRANT/授权图）＋B（安全定义…）`）：严格只认单字母会把整行丢掉，
  // 于是合法的权重表反被判"未做权重分析"（B5 实测两节假红）。
  const m = ln.match(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*((?:A|B|C)[^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]+?)\s*\|/);
  if (m) rows.push({ no: +m[1], name: m[2].trim(), level: m[3].trim(), basis: m[4].trim(), landing: m[5].trim() });
  // 不接受 `| # | 小节 | 丢弃 |` 三列简写：那等于允许跳过 A/B/C 分级就宣称"有交代"，
  // 正好放过了权重分析这一步（原本该被抓住的「未做分级」会静默通过）。
  const short = ln.match(/^\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*(丢弃|删除|降级|合并)[^|]*\|\s*$/);
  if (short && !m) rows.push({ no: +short[1], name: short[2].trim(), level: '', basis: '', landing: '', shortForm: true });
}

// 块号大小写归一：回执里的 block 是小写 `b4`，小节清单标题是 `## B4`。
// 不归一就会出现「照回执直填→报『清单里没有这个块』→被当成覆盖虚报判 ng」的假红（审计 P0）。
const normBlock = (x) => String(x ?? '').trim().toUpperCase();
const blockCmp = (a, b) => normBlock(a) === normBlock(b);
const blocks = onlyBlock ? [normBlock(onlyBlock)] : Object.keys(sections);
if (!blocks.length) {
  console.log('\n✗ 小节清单里没有「## B<n>（<k> 节）」分段');
  console.log('  → 覆盖 y 是按块消费的：清单须**按块分段**（`## B4 规范化（18 节）`），块内 # 从 1 起。');
  console.log('  → 按采集区（`## R3（24）`）组织时，块与区不是一一对应（B2 = R1#11-13＋R2#1-7），任何对账都得人工重算。');
  process.exit(1);
}
let bad = 0;
for (const b of blocks) {
  const key = Object.keys(sections).find((k) => blockCmp(k, b)) ?? b;
  const sec = sections[key];
  if (!sec) {
    console.log(`\n✗ [${b}] 小节清单里没有这个块（现有块：${Object.keys(sections).join('/') || '无'}）`);
    bad = 1;
    continue;
  }
  // 配对：优先**小节名**（两文件编号习惯历史上不统一：块内 1..n 与区内全局编号都出现过），
  // 名字对不上再退回编号。旧实现 `a && b || c` 优先级错误，导致全表行都进匹配集（匹配永远"成功"）。
  // 编号优先（块内 # 从 1，两份文件须同一套编号）；名称只做**核验**，不做匹配依据——
  // 模糊名匹配会误配（「3NF」撞「BCNF」），那就是新造一个假绿。
  const norm = (s) => s.replace(/^R\d+\s*#\d+\s*/, '').replace(/[\s§．.·、，,（）()：:／/]/g, '');
  // 名称核验用 2-gram 重叠率：说明表对节名做缩写是合法的（「代数§1 特点与分类」→「代数特点与分类」），
  // 严格子串会把合法缩写判成错位；但真错位（#3 换成了别的知识点）重叠率会掉到接近 0。
  const grams = (s) => { const c = norm(s); const g = new Set(); for (let i = 0; i + 1 < c.length; i++) g.add(c.slice(i, i + 2)); return g; };
  const sim = (a, b) => {
    const A = grams(a), B = grams(b);
    if (!A.size || !B.size) return 1;
    // 极短名（少于 3 字，二元组 <2 个）重叠不可信：`内连接`/`外连接` 共享「连接」即 0.5，
    // 会被当成同一节放过去。这一类改要求整串相等。
    if (Math.min(A.size, B.size) < 2) return norm(a) === norm(b) ? 1 : 0;
    let hit = 0; for (const x of A) if (B.has(x)) hit++;
    return hit / Math.min(A.size, B.size);
  };
  const mine = rows.filter((r) => r.no >= 1);
  const byNo = new Map();
  for (const r of mine) if (!byNo.has(r.no)) byNo.set(r.no, r);
  const missingAnalysis = [];
  const missingLanding = [];
  const nameMismatch = [];
  const used = new Set();
  for (const it of sec.items) {
    const r = byNo.get(it.no);
    if (!r) { missingAnalysis.push(it); continue; }
    used.add(r);
    if (!r.landing || !r.landing.trim()) missingLanding.push(it);
    // 名称核验：2-gram 重叠低于阈值判错位——防「编号错位但看起来全覆盖」。
    // NAME_SIM_MIN 是按两门课样本校准的经验值（合法缩写通常 ≥0.4，真错位接近 0）；
    // 换课时先跑一次看分布再调，不要把它当普适常数。
    if (sim(it.name, r.name) < NAME_SIM_MIN) nameMismatch.push({ no: it.no, list: it.name, note: r.name, sim: sim(it.name, r.name).toFixed(2) });
  }
  const dropped = [...used].filter(r => isDropped(r.landing));
  const stray = mine.filter(r => !used.has(r));
  console.log(`\n[${b}] 基准 ${sec.expect} 节 / 清单实际 ${sec.items.length} 条 / 权重表 ${mine.length} 条（配上 ${used.size}）/ 决策丢弃或降级 ${dropped.length} 条`);
  if (stray.length) console.log(`  · 权重表里多出 ${stray.length} 条未对上本块任何节：${stray.slice(0, 6).map(x => x.no + ' ' + x.name).join(' / ')}`);
  if (nameMismatch.length) {
    bad = 1;
    console.log(`  ✗ 编号对上了但名称不符 ${nameMismatch.length} 条（多半是两份文件编号错位）：`);
    for (const x of nameMismatch.slice(0, 6)) console.log(`      #${x.no} 清单「${x.list}」 vs 说明「${x.note}」(重叠 ${x.sim})`);
  }
  if (missingAnalysis.length) {
    bad = 1;
    console.log(`  ✗ 未做权重分析 ${missingAnalysis.length} 节：${missingAnalysis.slice(0, 8).map(x => x.no + ' ' + x.name).join(' / ')}`);
  }
  const noLevel = [...used].filter((r) => !r.level);
  if (noLevel.length) {
    bad = 1;
    console.log(`  ✗ 有行没写级别（A/B/C）${noLevel.length} 条：${noLevel.slice(0, 6).map((x) => '#' + x.no + ' ' + x.name).join(' / ')}`);
    console.log('      「丢弃/合并」不能代替分级：先判 A/B/C 再写落点。');
  }
  if (missingLanding.length) {
    bad = 1;
    console.log(`  ✗ 有级别但没写「落点」${missingLanding.length} 节：${missingLanding.slice(0, 8).map(x => x.no).join(',')}（落点应为 成品小节号 或 丢弃/降级/合并）`);
  }
  // 落点存在性：落点里写的「成品 7.16」必须在成品里有 `## 7.16 …` 标题。
  // 覆盖 x/y 由此变机械——复核不必再逐节人读对照（B4 曾为人工对 18 行多花 29 分钟）。
  if (productPath && heads) {
    const missingHead = [];
    for (const r of used) {
      for (const m of r.landing.matchAll(/(\d+(?:\.\d+)+)/g)) {
        const no = m[1];
        if (!heads.has(no) && !isDropped(r.landing) && !isPointer(r.landing)) missingHead.push({ no, name: r.name, landing: r.landing });
      }
    }
    if (missingHead.length) {
      bad = 1;
      console.log(`  ✗ 落点指向的成品小节不存在 ${missingHead.length} 处：`);
      for (const x of missingHead.slice(0, 8)) console.log(`      ${x.name} → 「${x.landing}」但成品无 ## ${x.no}`);
      console.log('      （可能：① 漏写该节 ② 落点写错号 ③ **传错了成品文件**）');
    } else if (used.size) {
      console.log(`  ✓ 落点小节号在成品里全部存在（覆盖 x/y 可机械查，不必人读）`);
    }
    // 反向核：成品里编号小节若没有任何一节认领，说明落点系统性错位或成品多写了节
    const claimed = new Set();
    for (const r of used) for (const m of r.landing.matchAll(/(\d+(?:\.\d+)+)/g)) claimed.add(m[1]);
    const orphan = [...heads].filter((h) => !claimed.has(h));
    if (orphan.length) {
      bad = 1;
      console.log(`  ✗ 成品有 ${orphan.length} 个编号小节没有任何一节认领：${orphan.sort().slice(0, 8).map((h) => '## ' + h).join(' / ')}`);
      console.log('      （可能：① 漏写落点 ② 成品多写了不该有的节 ③ **传错了成品文件**（别块的成品不会认领本块节号））');
    }
  }
  // ④ 每节一行考法：设计单 ④ 有 N 行 → 成品那 N 节末尾各要有 `**考法**：` 标记。
  // 原来靠人眼逐节核；实测设计单 12 行、成品只落 7 节，两轮复核都没抓到 → 改成固定标记＋机械核。
  if (designPath && prodText) {
    let dtext = '';
    try { dtext = readFileSync(designPath, 'utf8'); } catch { console.log(`  ✗ 读不到设计单 ${designPath}`); bad = 1; }
    const i4 = dtext.search(/^##\s*④/m);
    if (dtext && i4 < 0) { console.log('  ✗ 设计单里没有「## ④ 每节一行考法」段'); bad = 1; }
    else if (dtext) {
      // ④ 段的边界＝下一个 `## ` 标题（显式切，别用带 lookahead 的 split：\s* 可匹配零字符，会在段首自匹配）
      const after = dtext.slice(i4);
      const nl = after.indexOf('\n');
      const rest = nl < 0 ? '' : after.slice(nl + 1);
      const nx = rest.search(/^##\s+/m);
      const seg = nx < 0 ? after : after.slice(0, nl + 1 + nx);
      // ④ 段两种写法都真实存在：列表 `- 1.1：…` 与表格 `| 1.1 | … |`。
      // 只认列表会让表格写法 want=0 → 整段静默跳过（实测 3/5 块假绿），所以两种都收。
      const want = [...new Set([
        // 列表写法实测两种都有：`- 1.1：…` 与 `- 1.1 名词解释…`（无冒号）。节号必须是小数形式，
        // 否则把普通编号列表当成考法行。
        ...[...seg.matchAll(/^-\s*\**((?:\d+\.\d+(?:\.\d+)*)|块综合|块小结)\**\s*[：:]?\s?/gm)].map((m) => m[1]),
        ...[...seg.matchAll(/^\|\s*((?:\d+(?:\.\d+)*)|块综合|块小结)\s*\|/gm)].map((m) => m[1]),
      ])];
      const bodies = new Map();
      const hd = [...prodText.matchAll(/^##\s+(.+)$/gm)];
      for (let i = 0; i < hd.length; i++) {
        const end = i + 1 < hd.length ? hd[i + 1].index : prodText.length;
        bodies.set(hd[i][1].trim(), prodText.slice(hd[i].index, end));
      }
      const missing = [];
      for (const w of want) {
        const key = [...bodies.keys()].find((k) => k.startsWith(w + ' ') || k === w);
        if (!key) { missing.push(`${w}（成品无此节）`); continue; }
        if (!/\*\*考法\*\*\s*[：:]/.test(bodies.get(key))) missing.push(w);
      }
      if (missing.length) {
        bad = 1;
        console.log(`  ✗ 考法缺 ${missing.length}/${want.length} 节：${missing.slice(0, 10).join(' / ')}`);
        console.log('      每节末尾须一行 `**考法**：<题型/采分点>`（写法统一才可机械核；散文变体请改成这个标记）');
      } else if (want.length) {
        console.log(`  ✓ 考法逐节齐（设计单 ④ ${want.length} 行 → 成品 ${want.length} 节各有一行）`);
      }
    }
  }
  // ①与③互校：③ 重排映射若存在，它对「成品小节 ← 来源节号」的陈述必须与 ① 一致。
  // 这是唯一能抓「两行落点互换」的机械手段——互换后两行仍存在、仍被认领，只有自相矛盾露馅。
  const thirdAt = note.indexOf('## ③');
  if (thirdAt > 0 && used.size) {
    const l2f = new Map();
    for (const ln of note.slice(thirdAt).split('\n')) {
      const m = ln.match(/^\|\s*(\d+(?:\.\d+)+)[^|]*\|([^|]+)\|/);
      if (!m) continue;
      const ns = [...m[2].matchAll(/#(\d+)/g)].map((x) => +x[1]);
      if (!ns.length) continue;
      if (!l2f.has(m[1])) l2f.set(m[1], new Set());
      for (const n of ns) l2f.get(m[1]).add(n);
    }
    const conflict = [];
    for (const r of used) {
      const land = (r.landing.match(/(\d+(?:\.\d+)+)/) || [])[1];
      if (!land || !l2f.has(land)) continue;
      if (!l2f.get(land).has(r.no)) conflict.push({ no: r.no, land, claims: [...l2f.get(land)] });
    }
    if (l2f.size && conflict.length) {
      bad = 1;
      console.log(`  ✗ ①权重表与③重排映射自相矛盾 ${conflict.length} 条：`);
      for (const x of conflict.slice(0, 6)) console.log(`      #${x.no} ①说 → 成品 ${x.land}，③说成品 ${x.land} ← #${x.claims.join('/#')}`);
      console.log('      （两表对同一映射说法不一致：多半是落点互换或编号没对齐）');
    } else if (l2f.size) {
      console.log(`  ✓ ①权重表与③重排映射一致（${l2f.size} 个成品小节被互校）`);
    }
  }
  if (!missingAnalysis.length && !missingLanding.length) console.log('  ✓ 每节都有级别与落点：复核可据此区分「漏了」与「决策丢弃」');
}
if (productPath && !heads) {
  console.log(`\n✗ 读不到成品或成品无「## N.M」标题：${productPath}`);
  process.exit(1);
}
process.exit(bad);
