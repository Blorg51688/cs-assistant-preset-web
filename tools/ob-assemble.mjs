#!/usr/bin/env node
// 开卷线装配：按细目表排序、完整内容去重、按优先级裁剪，产出草稿与内部记录（零依赖）。
// 用法：node tools/ob-assemble.mjs --entries <json…> --blueprint bp.json
//        [--length-mode standard|single-sheet] [--max-pages 2] [--trim-count N] [--discard ids.json]
//        --draft draft.md --internal draft-internal.json [--ingest i.json] [--title 标题]
//
// 规则（与 ob-check.mjs 共用的契约，字段名不得改）：
//   1. 顺序：蓝图主题 priority P1→P2→P3；同优先级按蓝图主题顺序；同主题按 entry id 自然序稳定排序。
//   2. 去重：同一 topic 内渲染内容（正文＋table＋sections＋figures，NFKC/去空白/小写）完全一致才丢，
//      dropped 记 kept_id 与 sources 保溯源；正文相同但图表节不同不得互删。
//   3. 先执行复核 --discard（字符串 ID 数组，只丢非 P1/必答），再去重，最后裁剪。
//   4. 裁剪：仅 single-sheet。给了 --trim-count 就按调度端真实超页逐条裁（替代字符估算），
//      仍从 P3 起、再到 P2 逐条丢，P1 与必答不丢；未给则用 max-pages × 3200 字符估算。
//      可裁条目不够时报错退出 1，不写输出。standard 不丢 P2。
//   5. 校验（一次列全，退出 1，不写输出）：entry.topic ∈ 所属分区 topics、category 合法、
//      sources 在 --ingest 的单元里存在；另查 id 重复、分区重复、蓝图内部引用。
//   6. draft.md：无空行（末行不带结尾换行）；首行可有一行极简标题；每条一行「**<短主题名>**｜正文」，
//      可选 class 字段在类切换处产出独占行「## 类名」（不是条目、不进 internal.items、不计行号定位）；
//      带 figures 的条目紧跟「[图]（锚：<entry-id>/<figure-id>）<note或source>」占位行（锚在前，render/check 同口径）。
//      internal.items[].line_start / line_count 为 1 起、含条目标题行的草稿定位（跳过类标题行）。
// 退出码：0 成功；1 校验/预算失败；2 用法错误。

import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { contentKey } from './lib/ob-content.mjs';

const CATEGORIES = new Set(['公式', '定义', '步骤', '实例', '规则', '原则', '局限', '答案']);
const PRIORITY_RANK = { P1: 0, P2: 1, P3: 2 };
const PRIORITY_ORDER = ['P3', 'P2'];
const CHARS_PER_PAGE = 3200;

const FIG_ANCHOR_RE = /（图S[^）]*）/;   // 正文里的悬空图锚：不允许，figures 是唯一图声明处
const ENTRY_KEYS = new Set(['id', 'topic', 'category', 'text', 'sources', 'figures', 'table', 'sections', 'formulas', 'class']);
const USAGE = '用法: node tools/ob-assemble.mjs --entries <json…> --blueprint bp.json ' +
  '[--length-mode standard|single-sheet] [--max-pages 2] [--trim-count N] [--discard ids.json] ' +
  '--draft draft.md --internal draft-internal.json [--ingest i.json] [--title 标题]';

function die(msg, code = 2) {
  console.error('ob-assemble: ' + msg);
  process.exit(code);
}

function fail(violations) {
  console.error('ob-assemble: 校验未通过（' + violations.length + ' 项），未写输出：');
  for (const m of violations) console.error(' - ' + m);
  process.exit(1);
}

function readJson(file) {
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (e) { die('读不到 ' + file + '（' + (e.code || e.message) + '）'); }
  try { return JSON.parse(raw); } catch (e) { die(file + ' 不是合法 JSON：' + e.message); }
}

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const opts = { entries: [] };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--entries') {
    while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opts.entries.push(argv[++i]);
  } else if (a === '--blueprint') opts.blueprint = argv[++i];
  else if (a === '--length-mode') opts.lengthMode = argv[++i];
  else if (a === '--max-pages') opts.maxPages = argv[++i];
  else if (a === '--trim-count') opts.trimCount = argv[++i];
  else if (a === '--discard') opts.discard = argv[++i];
  else if (a === '--draft') opts.draft = argv[++i];
  else if (a === '--internal') opts.internal = argv[++i];
  else if (a === '--ingest') opts.ingest = argv[++i];
  else if (a === '--title') opts.title = argv[++i];
  else if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
  else die('未知参数：' + a + '\n' + USAGE);
}
if (!opts.entries.length || !opts.blueprint || !opts.draft || !opts.internal) {
  die('缺少 --entries / --blueprint / --draft / --internal\n' + USAGE);
}
if (opts.lengthMode && !['standard', 'single-sheet'].includes(opts.lengthMode)) {
  die('--length-mode 只能是 standard 或 single-sheet', 2);
}

let maxPages = 2;
if (opts.maxPages !== undefined) {
  maxPages = Number(opts.maxPages);
  if (!Number.isInteger(maxPages) || maxPages < 1) die('--max-pages 必须是 ≥1 的整数', 2);
}
let trimCount = null;
if (opts.trimCount !== undefined) {
  trimCount = Number(opts.trimCount);
  if (!Number.isInteger(trimCount) || trimCount < 0) die('--trim-count 必须是 ≥0 的整数', 2);
}
if (opts.discard !== undefined && (!opts.discard || opts.discard.startsWith('--'))) {
  die('--discard 缺少取值', 2);
}

// ---------- 载入 ----------
const bp = readJson(resolve(opts.blueprint));
if (!bp || typeof bp !== 'object' || Array.isArray(bp)) die('蓝图顶层必须是对象');
// table 形状校验（2026-12-13 审计 P1）：顶层与节级共用一处，防两份规则漂移。
// ≥2 列与 persona「至少三列」的口径：机械只保形状（≥2 列可读），三列是内容判据归编写/复核。
function checkTable(where, t) {
  if (!Array.isArray(t) || t.length < 2) { v(where + '：table 至少 2 行（表头＋数据行）'); return; }
  const w = Array.isArray(t[0]) ? t[0].length : 0;
  if (w < 2) v(where + '：table 至少 2 列');
  for (const [ri, row] of t.entries()) {
    if (!Array.isArray(row) || row.length !== w) { v(where + '：table 第 ' + (ri + 1) + ' 行列数不是 ' + w); continue; }
    for (const cell of row) {
      if (typeof cell !== 'string' || !cell.trim()) v(where + '：table 有空单元格');
      else if (/[|\n]/.test(cell)) v(where + '：table 单元格含 | 或换行');
    }
  }
}

const violations = [];
const v = (m) => violations.push(m);

const lengthMode = opts.lengthMode || bp.length_mode;
if (!['standard', 'single-sheet'].includes(lengthMode)) {
  v('length_mode 缺失或不合法（需 standard|single-sheet）');
}
if (trimCount !== null && trimCount > 0 && lengthMode !== 'single-sheet') {
  die('--trim-count 只能用于 single-sheet 裁剪（standard 不裁 P2）', 2);
}
if (typeof bp.course !== 'string' || !bp.course.trim()) v('蓝图 course 缺失或为空');

const topicById = new Map();
const topicOrder = new Map();
if (!Array.isArray(bp.topics) || !bp.topics.length) {
  v('蓝图 topics 缺失或为空');
} else {
  bp.topics.forEach((t, i) => {
    const where = '蓝图 topics[' + i + ']';
    if (!t || typeof t !== 'object') { v(where + ' 不是对象'); return; }
    if (typeof t.id !== 'string' || !t.id.trim()) { v(where + ' 缺 id'); return; }
    if (topicById.has(t.id)) { v('蓝图主题 id 重复：' + t.id); return; }
    if (typeof t.name !== 'string' || !t.name.trim()) v('主题 ' + t.id + ' 缺 name');
    if (!(t.priority in PRIORITY_RANK)) v('主题 ' + t.id + ' 的 priority 不合法：' + t.priority);
    if (typeof t.needs_answer !== 'boolean') v('主题 ' + t.id + ' 的 needs_answer 不是布尔值');
    if (!Array.isArray(t.sources) || t.sources.some((s) => typeof s !== 'string' || !s)) {
      v('主题 ' + t.id + ' 的 sources 必须是字符串数组');
    }
    topicById.set(t.id, t);
    topicOrder.set(t.id, i);
  });
}

const partitionById = new Map();
if (!Array.isArray(bp.partitions) || !bp.partitions.length) {
  v('蓝图 partitions 缺失或为空');
} else {
  bp.partitions.forEach((p, i) => {
    const where = '蓝图 partitions[' + i + ']';
    if (!p || typeof p !== 'object') { v(where + ' 不是对象'); return; }
    if (typeof p.id !== 'string' || !p.id.trim()) { v(where + ' 缺 id'); return; }
    if (partitionById.has(p.id)) { v('蓝图分区 id 重复：' + p.id); return; }
    if (!Array.isArray(p.units) || p.units.some((u) => typeof u !== 'string' || !u)) {
      v('分区 ' + p.id + ' 的 units 必须是非空字符串数组');
    }
    if (!Array.isArray(p.topics)) { v('分区 ' + p.id + ' 的 topics 必须是数组'); return; }
    for (const tid of p.topics) {
      if (!topicById.has(tid)) v('分区 ' + p.id + ' 引用了蓝图里不存在的主题：' + tid);
    }
    partitionById.set(p.id, p);
  });
}

let ingestUnitIds = null;
if (opts.ingest) {
  const ing = readJson(resolve(opts.ingest));
  if (!ing || !Array.isArray(ing.files)) die('ingest.json 结构不对（缺 files 数组）');
  ingestUnitIds = new Set();
  for (const f of ing.files) {
    for (const u of f.units || []) ingestUnitIds.add(u.id);
  }
}

// 复核裁决：只接受字符串 ID 数组；凭据就是这份文件本身，记账时写绝对路径。
let reviewDiscardIds = [];
if (opts.discard !== undefined) {
  const doc = readJson(resolve(opts.discard));
  if (!Array.isArray(doc) || doc.some((x) => typeof x !== 'string' || !x.trim())) {
    die('--discard 必须是字符串 ID 数组', 2);
  }
  reviewDiscardIds = [...new Set(doc.map((x) => x.trim()))];
}
const isProtected = (e) => {
  const t = topicById.get(e && e.topic);
  return Boolean(t && (t.priority === 'P1' || t.needs_answer === true)) || e.category === '答案';
};

let entryRecords = [];
const seenIds = new Set();
const seenPartitions = new Set();
for (const file of opts.entries) {
  const doc = readJson(resolve(file));
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) die(file + ' 顶层必须是对象');
  const pid = doc.partition;
  let part = null;
  if (typeof pid !== 'string' || !pid.trim()) {
    v(file + '：partition 缺失或为空');
  } else {
    if (seenPartitions.has(pid)) v('分区被多个 entries 文件重复声明：' + pid + '（' + file + '）');
    seenPartitions.add(pid);
    part = partitionById.get(pid) || null;
    if (!part) v(file + '：分区 ' + pid + ' 不在蓝图 partitions 里');
  }
  if (!Array.isArray(doc.entries)) { v(file + '：entries 必须是数组'); continue; }
  doc.entries.forEach((e, i) => {
    const where = file + ' entries[' + i + ']';
    if (!e || typeof e !== 'object') { v(where + ' 不是对象'); return; }
    if (typeof e.id !== 'string' || !e.id.trim()) { v(where + ' 缺 id'); return; }
    if (seenIds.has(e.id)) v('entry id 重复：' + e.id + '（' + file + '）');
    seenIds.add(e.id);
    if (typeof e.topic !== 'string' || !e.topic.trim()) v(e.id + '：topic 缺失或为空');
    else if (part) {
      if (!part.topics.includes(e.topic)) {
        v(e.id + '：topic=' + e.topic + ' 不在分区 ' + pid + ' 的 topics 里（' + part.topics.join('/') + '）');
      } else if (!topicById.has(e.topic)) {
        v(e.id + '：topic=' + e.topic + ' 不在蓝图主题里');
      }
    }
    // table（2026-12-13）：同构多属性的真 markdown 表；形状校验与节级共用 checkTable。
    if (e.table !== undefined) checkTable(e.id + '：', e.table);
    // sections（2026-12-13）：full 条目内分节。数组行 {name, text}：name 必填（≤16 字标题），
    // text 必填非空；有 sections 时 text 作为首节（导语/结论），sections 依次作为后续节。
    // 装配产出「**节名**｜正文」独立行（紧跟条目行），G1 按条目计数（节行跳过、账在 items[].sections）。
    if (e.sections !== undefined) {
      if (!Array.isArray(e.sections) || !e.sections.length) v(e.id + '：sections 必须是非空数组');
      else for (const [si, sec] of e.sections.entries()) {
        const sw = e.id + ' sections[' + si + ']';
        if (!sec || typeof sec !== 'object') { v(sw + ' 不是对象'); continue; }
        for (const k of Object.keys(sec)) if (!['name', 'text', 'table'].includes(k)) v(sw + '：不允许的字段 ' + k);
        if (typeof sec.name !== 'string' || !sec.name.trim()) v(sw + '：缺 name');
        else if ([...sec.name].length > 16) v(sw + '：name 超长（>16 字）');
        if (typeof sec.text !== 'string' || !sec.text.trim()) v(sw + '：缺 text');
        else if (FIG_ANCHOR_RE.test(sec.text)) v(sw + '：正文含悬空图锚');
        if (sec.table !== undefined) checkTable(sw + '：', sec.table);
      }
    }
    if (!CATEGORIES.has(e.category)) {
      v(e.id + '：category 不合法：' + String(e.category) + '（允许 ' + [...CATEGORIES].join('/') + '）');
    }
    // class（可选）：G 结构的类归属。只约束是文本；类标题行的空格折叠在发射处做。
    if (e.class !== undefined && (typeof e.class !== 'string' || !e.class.trim())) {
      v(e.id + '：class 必须是非空文本（不填则不输出类标题行）');
    }
    if (typeof e.text !== 'string' || !e.text.trim()) v(e.id + '：text 缺失或为空');
    for (const k of Object.keys(e)) if (!ENTRY_KEYS.has(k)) v(e.id + '：不允许的字段 ' + k);
    if (FIG_ANCHOR_RE.test(e.text || '')) {
      v(e.id + '：正文含悬空图锚「' + (e.text.match(FIG_ANCHOR_RE) || [])[0] + '」——图一律走 figures 字段，正文只留文字');
    }
    if (e.figures !== undefined) {
      if (!Array.isArray(e.figures) || !e.figures.length) v(e.id + '：figures 必须是非空数组（不嵌图就别带这个字段）');
      else {
        const figIds = new Set();
        for (const [fi, g] of e.figures.entries()) {
          const fw = e.id + ' figures[' + fi + ']';
          if (!g || typeof g !== 'object') { v(fw + ' 不是对象'); continue; }
          for (const k of Object.keys(g)) if (!['id', 'source', 'note'].includes(k)) v(fw + '：不允许的字段 ' + k);
          if (typeof g.id !== 'string' || !g.id.trim()) v(fw + '：缺 id');
          else if (figIds.has(g.id)) v(fw + '：figure id 重复 ' + g.id);
          else figIds.add(g.id);
          if (typeof g.source !== 'string' || !g.source.trim()) v(fw + '：source 缺失或为空');
          else if ([...oneLine(g.source)].length > 120) v(fw + '：source 超长（>120 字）');
          if (g.note !== undefined && (typeof g.note !== 'string' || [...oneLine(g.note)].length > 120)) v(fw + '：note 超长或非文本（>120 字）');
        }
      }
    }
    // formulas（2026-12-21）：独立显示公式，装配发射 $$…$$ 行，render 渲成 KaTeX display 块。
    // 每条是非空字符串、不含换行/定界符；行内公式写在 text 用 $…$，不走这里。
    if (e.formulas !== undefined) {
      if (!Array.isArray(e.formulas) || !e.formulas.length) v(e.id + '：formulas 必须是非空数组');
      else for (const [fi, fm] of e.formulas.entries()) {
        const fw = e.id + ' formulas[' + fi + ']';
        if (typeof fm !== 'string' || !fm.trim()) v(fw + '：缺公式或非文本');
        else if (/[\r\n]/.test(fm)) v(fw + '：公式含换行（每条公式一行）');
        else if (fm.trim().startsWith('$$') || fm.trim().endsWith('$$')) v(fw + '：公式不要带 $$ 定界符（装配统一加）');
        else if ([...fm.trim()].length > 400) v(fw + '：公式超长（>400 字）');
      }
    }
    if (!Array.isArray(e.sources) || !e.sources.length ||
      e.sources.some((s) => typeof s !== 'string' || !s)) {
      v(e.id + '：sources 必须是非空字符串数组');
    } else if (ingestUnitIds) {
      for (const s of e.sources) {
        if (!ingestUnitIds.has(s)) v(e.id + '：source=' + s + ' 在 ingest.json 里不存在');
      }
    }
    if (part && topicById.has(e.topic)) {
      entryRecords.push({
        e,
        partition: pid,
        priority: topicById.get(e.topic).priority,
        topicOrder: topicOrder.get(e.topic),
        seq: entryRecords.length,
      });
    }
  });
}

if (violations.length) fail(violations);
if (!entryRecords.length) fail(['没有任何可装配的条目']);

// ---------- 复核裁决丢弃（先于去重/裁剪） ----------
const dropped = [];
if (reviewDiscardIds.length) {
  const problems = [];
  const droppedRecords = [];
  for (const id of reviewDiscardIds) {
    const r = entryRecords.find((x) => x.e.id === id);
    if (!r) problems.push('--discard 里的 ID 不在 entries：' + id);
    else if (isProtected(r.e)) problems.push('--discard 不得丢 P1/必答：' + id);
    else droppedRecords.push(r);
  }
  if (problems.length) fail(problems);
  const ids = new Set(droppedRecords.map((r) => r.e.id));
  entryRecords = entryRecords.filter((r) => !ids.has(r.e.id));
  for (const r of droppedRecords) {
    dropped.push({
      id: r.e.id,
      reason: 'discard',
      decision: 'review',
      evidence: resolve(opts.discard),
      topic: r.e.topic,
      sources: [...r.e.sources],
    });
  }
}
if (!entryRecords.length) fail(['复核裁决后没有可装配的条目']);

// ---------- 排序 ----------
function cmpNatural(a, b) {
  const ax = String(a).match(/\d+|\D+/g) || [];
  const bx = String(b).match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.min(ax.length, bx.length); i++) {
    if (ax[i] === bx[i]) continue;
    const an = /^\d+$/.test(ax[i]);
    const bn = /^\d+$/.test(bx[i]);
    if (an && bn) return Number(ax[i]) - Number(bx[i]) || ax[i].localeCompare(bx[i]);
    return ax[i] < bx[i] ? -1 : 1;
  }
  return ax.length - bx.length || String(a).localeCompare(String(b));
}

entryRecords.sort((a, b) => {
  const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (pr) return pr;
  const to = a.topicOrder - b.topicOrder;
  if (to) return to;
  const id = cmpNatural(a.e.id, b.e.id);
  if (id) return id;
  return a.seq - b.seq;
});

// ---------- 去重 ----------
const kept = [];
const seenContent = new Map();
for (const r of entryRecords) {
  const key = contentKey(r.e);
  const twin = seenContent.get(key);
  if (twin) {
    dropped.push({
      id: r.e.id,
      reason: 'dedupe',
      kept_id: twin.e.id,
      topic: r.e.topic,
      sources: [...r.e.sources],
    });
    continue;
  }
  seenContent.set(key, r);
  kept.push(r);
}

// ---------- 渲染行 ----------
function oneLine(s) {
  return String(s).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function shortTopic(name) {
  // 不硬截：长主题名题头残缺会诱导复核误判 repair，且条目层够不着（2026-12-18 图像处理第一跑）。
  // 渲染层 entry-head 是 float+换行，完整题名可两行显示；题名由装配统一加，编写 text 仍不带前缀。
  return oneLine(name);
}
// 条目行：装配统一加「**短主题名**｜」；编写员若在 text 里又自带了「**题名**｜」前缀，
// 剥掉一次再拼——否则成品题名重复两次（2026-12-15 人机交互成品 T23 实测）。
const LEAD_TITLE_RE = /^\*\*[^*]+\*\*\s*[｜|]\s*/;
function lineOf(r) {
  const body = oneLine(r.e.text).replace(LEAD_TITLE_RE, '');
  return '**' + shortTopic(topicById.get(r.e.topic).name || r.e.topic) + '**｜' + body;
}
// 图行：紧跟其所属条目行（票 10 修复①；2026-12-13 图值迭代双态化）。
// figures.source 是已存在的图片文件 → 真图行「![note](file)（锚：E/F）」（render 嵌灰度图）；
// 否则 → 速描行「[图]（锚：E/F） note」（一行文字注记，无框）。两种行锚都在前，
// ob-check g3 按 ID 与本文件记账配对。判定只看 source 指向的文件在不在磁盘上，
// 不改记账字段（internal.items[].figures 仍是 id/source/note）。
function figureFile(g) {
  const src = typeof g.source === 'string' ? g.source.trim() : '';
  if (!src || src.startsWith('速描')) return null;
  const abs = resolve(src);
  try {
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
  } catch { /* 路径不可解析 = 无源图 */ }
  return null;
}
function figureLines(r) {
  return (r.e.figures || []).map((g) => {
    const note = oneLine(g.note || g.source);
    const anchor = '（锚：' + r.e.id + '/' + g.id + '）';
    const file = figureFile(g);
    return file ? `![${note}](${file})${anchor}` : `[图]${anchor}${note}`;
  });
}
// 独立显示公式行：紧跟条目行、在图之前（公式独占整行，不参与图绕排——render 里 clear:both）。
function formulaLines(r) {
  return (r.e.formulas || []).map((fm) => '$$' + oneLine(fm) + '$$');
}

const title = oneLine(opts.title !== undefined ? opts.title : bp.course);
const titleLine = title ? '# ' + title : '';
// 每条记录自带行组（条目行＋图占位行）：裁剪按记录整体进出，
// 不再维护 kept/lines 平行数组——占位行会让两数组索引错位，trim 会裁掉错行并留孤儿占位行。
// 表行：标准 markdown 表——首行数据作表头，第二行分隔，其余逐行；
// 单元格转义换行，列宽由 render 决定（两列版面里表格单独成块、不塞进条目正文）。
// 节行：full 条目内分节——「**节名**｜正文」紧跟条目行；节内可带自己的表（表格行直接展开）。
// render 已把「**名**｜正文」渲染为独立小条目样式，节名即扫读锚。
function sectionLines(r) {
  if (!r.e.sections || !Array.isArray(r.e.sections) || !r.e.sections.length) return [];
  const out = [];
  for (const sec of r.e.sections) {
    out.push('**' + oneLine(sec.name) + '**｜' + oneLine(sec.text));
    if (Array.isArray(sec.table) && sec.table.length >= 2) {
      const one = (cell) => String(cell).replace(/\r?\n/g, ' ').trim();
      out.push('|' + sec.table[0].map(one).join('|') + '|');
      out.push('|' + sec.table[0].map(() => '---').join('|') + '|');
      for (const row of sec.table.slice(1)) out.push('|' + row.map(one).join('|') + '|');
    }
  }
  return out;
}
function tableLines(r) {
  if (!r.e.table || !Array.isArray(r.e.table) || r.e.table.length < 2) return [];
  const one = (cell) => String(cell).replace(/\r?\n/g, ' ').trim();
  const head = '|' + r.e.table[0].map(one).join('|') + '|';
  const sep = '|' + r.e.table[0].map(() => '---').join('|') + '|';
  return [head, sep, ...r.e.table.slice(1).map((row) => '|' + row.map(one).join('|') + '|')];
}
// G 结构：类标题行独占一行（## 类名），不是条目、不进 internal.items；只在 class 切换处发射。
// 用「## 」前缀而非门禁正则：ob-check/render 都以字面前缀跳过/识别，零空行与双列不跨栏不变。
function classOf(r) {
  const c = r.e.class;
  return typeof c === 'string' && c.trim() ? oneLine(c.trim()) : '';
}
function assignClassHeads() {
  let prev = '';
  for (const r of kept) {
    const c = classOf(r);
    r.classHead = c && c !== prev ? c : '';
    prev = c;
  }
}
function linesOf(r) {
  return [...(r.classHead ? ['## ' + r.classHead] : []),
    lineOf(r), ...formulaLines(r), ...figureLines(r), ...tableLines(r), ...sectionLines(r)];
}
// 同一对调用出现两次是必要的：裁剪前算预算、裁剪后按最终条目重算，不是重复代码。
assignClassHeads();
for (const r of kept) r.lines = linesOf(r);
if (kept.length && kept.every((r) => !classOf(r)))
  console.error('ob-assemble: 无 class：G 分级未落，编写应按 persona 填 class');
const cpLen = (s) => [...s].length;
const recChars = (r) => r.lines.reduce((n, l) => n + cpLen(l), 0);

// ---------- 裁剪（仅 single-sheet） ----------
let totalChars = (titleLine ? cpLen(titleLine) : 0) + kept.reduce((n, r) => n + recChars(r), 0);
const budget = maxPages * CHARS_PER_PAGE;
const dropTrim = (r) => {
  totalChars -= recChars(r);
  dropped.push({
    id: r.e.id,
    reason: 'trim',
    topic: r.e.topic,
    sources: [...r.e.sources],
  });
};
if (trimCount !== null) {
  // 调度端按真实超页逐条裁：只按 P3→P2 计数，不再用字符估算判达标。
  let left = trimCount;
  for (const pr of PRIORITY_ORDER) {
    for (let i = kept.length - 1; i >= 0 && left > 0; i -= 1) {
      if (kept[i].priority !== pr || isProtected(kept[i].e)) continue;
      dropTrim(kept[i]);
      kept.splice(i, 1);
      left -= 1;
    }
  }
  if (left > 0) {
    fail(['--trim-count ' + trimCount + ' 超过可裁的 P3/P2 条目数（尚余 ' + left +
      '；P1 与必答不丢）']);
  }
} else if (lengthMode === 'single-sheet') {
  for (const pr of PRIORITY_ORDER) {
    if (totalChars <= budget) break;
    for (let i = kept.length - 1; i >= 0 && totalChars > budget; i -= 1) {
      if (kept[i].priority !== pr || isProtected(kept[i].e)) continue;
      dropTrim(kept[i]);
      kept.splice(i, 1);
    }
  }
  if (totalChars > budget) {
    fail(['single-sheet 超出预算：' + totalChars + ' > ' + budget +
      ' 字符（' + maxPages + ' 页 × ' + CHARS_PER_PAGE + '）；P3、P2 与可裁项已全裁，P1 与必答不丢']);
  }
}
// 裁剪后按最终条目重算类标题：被裁条目带走的标题转给同类下一条，不留孤儿标题、不丢类标题。
assignClassHeads();
for (const r of kept) r.lines = linesOf(r);
totalChars = (titleLine ? cpLen(titleLine) : 0) + kept.reduce((n, r) => n + recChars(r), 0);

// ---------- 写输出 ----------
const outLines = [];
if (titleLine) outLines.push(titleLine);
let nextLine = titleLine ? 2 : 1;
for (const r of kept) {
  // 类标题行在条目行之前且独占行，不进 line_start/line_count（check/render 仍按条目行定位）。
  const headLines = r.classHead ? 1 : 0;
  r.line_start = nextLine + headLines;
  r.line_count = r.lines.length - headLines;
  nextLine += r.lines.length;
  outLines.push(...r.lines);
}
// 不写结尾换行：空行按「行内容为空」判时也不会多出一行
const draft = outLines.join('\n');

const internal = {
  items: kept.map((r) => ({
    id: r.e.id,
    topic: r.e.topic,
    priority: r.priority,
    category: r.e.category,
    line_start: r.line_start,
    line_count: r.line_count,
    // 与 draft 正文同一口径（单行），便于回读核对
    text: oneLine(r.e.text),
    sources: [...r.e.sources],
    ...(r.e.figures ? { figures: r.e.figures } : {}),
    ...(r.e.table ? { table: r.e.table } : {}),
    ...(r.e.sections ? { sections: r.e.sections } : {}),
    // formulas 必须回写：accountKey 含 formulasKey，漏写＝带公式条目 G1 一律「账实不符」
    // （2026-12-21 审计 P0：字段按发射路径逐点接入，漏了记账回读路径）。
    ...(r.e.formulas ? { formulas: r.e.formulas } : {}),
  })),
  dropped,
};

mkdirSync(dirname(resolve(opts.draft)), { recursive: true });
mkdirSync(dirname(resolve(opts.internal)), { recursive: true });
writeFileSync(resolve(opts.draft), draft);
writeFileSync(resolve(opts.internal), JSON.stringify(internal, null, 2) + '\n');

const trimmed = dropped.filter((d) => d.reason === 'trim').length;
const dedupeCount = dropped.filter((d) => d.reason === 'dedupe').length;
const discardCount = dropped.filter((d) => d.reason === 'discard').length;
console.log('ob-assemble: 收录 ' + kept.length + ' 条（去重 ' + dedupeCount + ' / 裁剪 ' + trimmed +
  ' / 裁决丢弃 ' + discardCount +
  '）' + (lengthMode === 'single-sheet' ? '，字符 ' + totalChars + '/' + budget : '') +
  ' → ' + resolve(opts.draft) + ' , ' + resolve(opts.internal));
