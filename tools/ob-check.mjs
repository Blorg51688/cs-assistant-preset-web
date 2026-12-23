#!/usr/bin/env node
// 开卷线机检门禁：G0（源与结构信号）/ G1（细目表覆盖与装配对照）/ G3（成品 PDF）。
//
// 三个门禁都只读盘上产物、只按参数读写，不隐式写 cwd，不猜路径。契约字段见
// _meta 下的 ingest/blueprint/entries/draft-internal；字段名由协调与三个内部角色共用，
// 这里只做校验，不改写任何输入。
//
// 用法：
//   node tools/ob-check.mjs --help
//   node tools/ob-check.mjs g0 --ingest i.json [--source-only]
//   node tools/ob-check.mjs g0 --ingest i.json --blueprint bp.json [--notes p] [--outline p]
//   node tools/ob-check.mjs g1 --entries e1.json [--entries e2.json …] --blueprint bp.json
//        [--ingest i.json] --draft d.md --internal internal.json
//        [--confirmed-blueprint bp2.json]
//   node tools/ob-check.mjs g3 --pdf o.pdf --draft d.md
//        [--length-mode standard|single-sheet] [--max-pages 2]
//
// 退出码：0=通过；1=有违规（逐条打印，前缀 G0/G1/G3 FAIL）；2=用法错误。
// WARN 只提示不改变退出码。g1 带 --confirmed-blueprint 时只输出对照报告并 exit 0。
import { readFileSync, writeFileSync, existsSync, statSync, mkdtempSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { contentKey, accountKey, parseConfirmedBlueprint } from './lib/ob-content.mjs';

const USAGE = `开卷线机检门禁

  node tools/ob-check.mjs g0 --ingest <ingest.json> [--source-only]
    G0 源检查：源可读、单元 id 唯一、text 可读；规划前可在没有蓝图时先跑。

  node tools/ob-check.mjs g0 --ingest <ingest.json> --blueprint <blueprint.json>
       [--notes <笔记.md>] [--outline <提纲.md>]
    G0 完整：源可读、单元/主题/分区引用闭合、每个单元至少属一区、每区至少一主题、
        每个主题恰有一个主写区、笔记与提纲非空（给了才查）。

  node tools/ob-check.mjs g1 --entries <分区条目.json> [--entries <…>] --blueprint <bp.json>
       [--ingest <ingest.json>] --draft <draft.md> --internal <draft-internal.json>
       [--confirmed-blueprint <已确认 bp>]
    G1：条目字段齐、category 合法、P1/P2 全覆盖、必答主题有 category=答案、
        完整内容去重、无重复 id、sources 属于源单元、输入与保留/丢弃逐项对账、
        draft 与 internal.items 一一对应、dropped 只允许 dedupe|trim|discard，
        P1 与必答不丢，trim 仅 single-sheet，discard 必须有凭据。
        G 结构：类标题后必须有卡（空类 FAIL）、每类卡数 3–12（越界 WARN）、class 混用 FAIL。
    --confirmed-blueprint：支持 JSON 或旧中文 Markdown（含人工批注）；只输出对照报告，
        无法机械比较的字段逐条记明，exit 0。

  node tools/ob-check.mjs plan --blueprint <bp.json> --summary <summary.json> [--out <suspects.json>]
    规划嫌疑：机械可判的结构问题（引用越界/无效引用/主题未归属/多分区归属/分区空/必答非完整/未入选单元）
    写成嫌疑清单交规划复核做实；**只出嫌疑，恒 exit 0（脚本不阻断）**。

  node tools/ob-check.mjs g3 --pdf <成品.pdf> --draft <draft.md>
       [--internal <draft-internal.json>] [--length-mode standard|single-sheet] [--max-pages <N>]
       [--sheet-budget <双面纸张数>] [--suspects <嫌疑清单.json>] [--hard <硬项清单.json>]
    G3：PDF 非空可读；single-sheet（或给了 --max-pages）页数不超限；
        --sheet-budget：双面打印纸张数——页数 ≤ 2×张数即过（偶数页边界为硬预算），
        未用满的半张（奇数页）只 WARN：最后一面填充 <50% 提示压 P3/index 省纸（压不动不强求），
        否则提示可加重要内容不增纸；
        draft 无空行；像素彩检饱和度不大于 0.15；禁入词/伪表格/课堂口吻按「背后要防的事」做实
        （draft 里出嫌疑清单 --suspects，不终判；PDF 抽文本丢格式故禁入词只扫 draft，装配注入的痕迹靠复核通读兜底）；
        图锚闭合（出现图锚/占位标记必须有真实图对象；--internal 时升级为按 ID 配对：
        占位行锚必须对上记账里的 条目id/图id，带 figures 的条目必须有对应占位行）；
        无课堂口吻残留。
        正文「详见 T34」类内部编号只 WARN，「详见〈条目标题〉」合法。

退出码 0=通过，1=违规，2=用法错误。`;

const CATEGORIES = ['公式', '定义', '步骤', '实例', '规则', '原则', '局限', '答案'];
const PRIORITIES = ['P1', 'P2', 'P3'];
const KINDS = ['pptx', 'docx', 'txt', 'md'];
const LENGTH_MODES = ['standard', 'single-sheet'];
// 成品里不该出现的词：制作过程、导航、来源标注、占位。
// 判的是「制作痕迹/脚手架漏进成品」，不是字面命中：真表格行里的「数据来源」是正文话术，不报。
const BANNED = ['目录', '索引', '页码', '来源', '分级', '制作提示', '待核', '缺图', '占位', '[源:', '考卷用原话'];
const COLOR_MAX = 0.15;

// 课堂口吻（2026-12-12 修复清单③）：成品是考场参考资料，不是课堂讲义，
// 正文命中即违规（逐条给行）。搜索词也是课堂话术的信号词。
const CLASSROOM_WORDS = ['课堂练习', '课堂作业', '课后作业', '课后练习', '随堂练习', '同学们', '大家看',
  '我们在课堂上', '这门课', '本课程', '本节课', '本课', '本课件', '课件中', '课件里', '课件未给出', '课件没有', '课件只', '看课件', '课堂上', '上课时', '老师'];

// 内链卫生（2026-12-12 修复清单③）：
// - 合法：「详见〈条目标题〉」——指向成品内真实条目标题。
// - 违规（WARN，不算硬违规）：正文里直接引用内部编号，如「详见 T34」。
//   锚定编号是制作侧账目，读者在成品里对不上号。
const INTERNAL_LINK_RE = /详见\s*[A-Za-z]*\s*[TS]\s*[-–—]?\s*\d+/g;

// 图锚闭合（2026-12-12 修复清单②）：正文出现图锚/占位标记时，必须有真实图对象兜底。
// 锚定标记：正文里引用「（图S…」；占位标记：行首「[图]（锚：…）」。
// 真实图对象：draft 里有 note 非空的 [图] 占位行，或 PDF 里 pdfimages 数出图。
const FIG_ANCHOR_RE = /（图S[^）]{0,24}）/g;
const FIG_PLACE_RE = /^\[图\]\s*（锚：[^）]*）\s*(.*)$/;
// 真图行：![note](file)（锚：E/F）——与速描行同口径，锚在行尾（2026-12-13 图值迭代双态化）。
const FIG_IMG_RE = /^!\[([^\n]*?)\]\(([^)\s]+)\)（锚：([^）]+)）/;
// 占位行锚「（锚：<entry-id>/<figure-id>）」的精确取锚（图锚闭合按 ID 配对用）。
const FIG_ANCHOR_ID_RE = /^\[图\]\s*（锚：([^）]+)）/;
// 真表格行（markdown 标准表）：|a|b| 与 |---|---|。与 ob-render 的 isTableRow/isTableSep 同口径。
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_SEP_RE = /^\s*\|[\s:|-]+\|\s*$/;
// 伪表格：防「对照类内容用管道拼成假表格、读起来像表格却无格线」。
// 伪表格防的是「正文用 | 拼对照列」：特征是 ≥3 个竖线把行切成 ≥3 个中文短语段。
// 数学绝对值 |F(u,v)|、|x−s|、|F| 是紧跟 ASCII/公式的成对记号，不构成中文列——不报。
function isPseudoTable(line) {
  const segs = line.split('|').slice(1); // 每个半角竖线后跟一段；段数＝竖线数
  if (segs.length < 3) return false;     // 少于 3 个竖线不构成对照列
  // 片段里 ASCII 数学符号少、中文多＝对照列；夹着 F(20,30) 这类公式的片段不算。
  const cn = segs.filter((s) => {
    const ascii = (s.match(/[A-Za-z0-9_^~()'"=−+*/.<>,\-]/g) || []).length;
    const han = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
    return han >= 2 && han > ascii;
  }).length;
  return cn >= 3;
}
// 图锚闭合的记账形态（ob-assemble --internal 产出的 draft-internal.json）。
// 只为配对读取：items[].id + items[].figures[].id（不重跑 G1 的字段校验）。
const FIG_LEDGER_KEYS = ['items', 'dropped'];

class UsageError extends Error {}

// ── 输出 ────────────────────────────────────────────────────
function makeReport(gate) {
  const fails = [];
  const warns = [];
  return {
    fail(msg) { fails.push(msg); },
    warn(msg) { warns.push(msg); },
    get failed() { return fails.length; },
    finish(detail) {
      for (const w of warns) console.log(`${gate} WARN  ${w}`);
      for (const f of fails) console.log(`${gate} FAIL  ${f}`);
      if (fails.length) {
        console.log(`${gate}: FAIL ${fails.length} 项违规${detail ? '（' + detail + '）' : ''}`);
      } else {
        console.log(`${gate}: PASS ${detail || ''}`.trim());
      }
      return fails.length ? 1 : 0;
    },
  };
}

// ── 参数 ────────────────────────────────────────────────────
const SPECS = {
  g0: { '--ingest': 'one', '--blueprint': 'one', '--notes': 'one', '--outline': 'one', '--source-only': 'flag' },
  g1: {
    '--entries': 'many', '--blueprint': 'one', '--ingest': 'one', '--draft': 'one',
    '--internal': 'one', '--confirmed-blueprint': 'one', '--deviations': 'one',
  },
  g3: { '--pdf': 'one', '--draft': 'one', '--internal': 'one', '--length-mode': 'one', '--max-pages': 'one', '--sheet-budget': 'one', '--suspects': 'one', '--hard': 'one' },
  plan: { '--blueprint': 'one', '--summary': 'one', '--out': 'one' },
};

function parseArgs(gate, argv) {
  const spec = SPECS[gate];
  const one = {};
  const many = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (!Object.prototype.hasOwnProperty.call(spec, k)) throw new UsageError(`${gate} 不认识的参数：${k}`);
    if (spec[k] === 'flag') {
      if (one[k]) throw new UsageError(`${k} 重复给出`);
      one[k] = true;
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new UsageError(`${k} 缺少取值`);
    i += 1;
    if (spec[k] === 'many') {
      (many[k] = many[k] || []).push(v);
    } else if (k in one) {
      throw new UsageError(`${k} 重复给出`);
    } else {
      one[k] = v;
    }
  }
  return { one, many };
}

function needOne(one, k, gate) {
  const v = one[k];
  if (!v) throw new UsageError(`${gate} 缺少必需参数 ${k}`);
  return v;
}

function readText(file, label, rep) {
  try {
    if (!existsSync(file)) { rep.fail(`${label} 不存在：${file}`); return null; }
    if (!statSync(file).isFile()) { rep.fail(`${label} 不是文件：${file}`); return null; }
    return readFileSync(file, 'utf8');
  } catch (e) {
    rep.fail(`${label} 读不出：${file}（${e.message}）`);
    return null;
  }
}

function readJson(file, label, rep) {
  const text = readText(file, label, rep);
  if (text === null) return null;
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    rep.fail(`${label} 不是合法 JSON：${file}（${e.message}）`);
    return null;
  }
}

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isArr = (v) => Array.isArray(v);
const show = (xs, n = 6) => (xs.length <= n ? xs.join('、') : xs.slice(0, n).join('、') + ` 等 ${xs.length} 项`);

// ── G0 ─────────────────────────────────────────────────────
function checkSources(ingest, rep) {
  const unitIds = new Set();
  const unitText = new Map();
  if (!isArr(ingest.files) || ingest.files.length === 0) {
    rep.fail('ingest.files 为空或不是数组');
  } else {
    for (const [fi, f] of ingest.files.entries()) {
      const where = `files[${fi}]${isStr(f && f.path) ? '（' + f.path + '）' : ''}`;
      if (!f || typeof f !== 'object') { rep.fail(`${where} 不是对象`); continue; }
      if (!isStr(f.path)) rep.fail(`${where} 缺 path`);
      if (!KINDS.includes(f.kind)) rep.fail(`${where} kind 非法：${JSON.stringify(f.kind)}（可用 ${KINDS.join('/')}）`);
      if (!isArr(f.units) || f.units.length === 0) { rep.fail(`${where} units 为空`); continue; }
      for (const [ui, u] of f.units.entries()) {
        const uw = `${where} units[${ui}]`;
        if (!u || typeof u !== 'object') { rep.fail(`${uw} 不是对象`); continue; }
        if (!isStr(u.id)) { rep.fail(`${uw} 缺 id`); continue; }
        if (unitIds.has(u.id)) rep.fail(`源单元 id 重复：${u.id}`);
        unitIds.add(u.id);
        // 无标题的正文块在 ingest 里会以 null 落盘，不算缺件；只有 text 是硬项。
        if (!isStr(u.title)) rep.warn(`单元 ${u.id} 没有 title（无小标题的正文块）`);
        if (typeof u.text !== 'string') rep.fail(`单元 ${u.id} 缺 text`);
        else if (u.text.trim() === '') rep.warn(`单元 ${u.id} text 为空`);
        if (u.images !== undefined && !isArr(u.images)) rep.fail(`单元 ${u.id} images 不是数组`);
        unitText.set(u.id, (u.text || '').trim());
      }
    }
    if (![...unitText.values()].some((t) => t !== '')) {
      rep.fail('全部源单元 text 都为空，源不可读');
    }
  }
  return { unitIds, unitText };
}

function gate0(argv) {
  const { one } = parseArgs('g0', argv);
  const ingestPath = needOne(one, '--ingest', 'g0');
  const sourceOnly = Boolean(one['--source-only']);
  if (sourceOnly && one['--blueprint']) throw new UsageError('g0 --source-only 不接受 --blueprint');
  const rep = makeReport('G0');

  const ingest = readJson(ingestPath, 'ingest', rep);
  if (!ingest) return rep.finish();
  const { unitIds } = checkSources(ingest, rep);
  if (sourceOnly) return rep.finish(`仅源检查：源单元 ${unitIds.size}`);

  const bpPath = needOne(one, '--blueprint', 'g0');
  const bp = readJson(bpPath, 'blueprint', rep);
  if (!bp) return rep.finish();

  // 细目表骨架
  if (!isArr(bp.topics) || bp.topics.length === 0) rep.fail('blueprint.topics 为空或不是数组');
  if (!isArr(bp.partitions) || bp.partitions.length === 0) rep.fail('blueprint.partitions 为空或不是数组');
  if (!isStr(bp.course)) rep.warn('blueprint.course 缺失');
  if (!LENGTH_MODES.includes(bp.length_mode)) {
    rep.fail(`blueprint.length_mode 非法：${JSON.stringify(bp.length_mode)}（可用 ${LENGTH_MODES.join('/')}）`);
  }

  const topics = new Map();
  for (const [ti, t] of (isArr(bp.topics) ? bp.topics : []).entries()) {
    const tw = `topics[${ti}]`;
    if (!t || typeof t !== 'object') { rep.fail(`${tw} 不是对象`); continue; }
    if (!isStr(t.id)) { rep.fail(`${tw} 缺 id`); continue; }
    if (topics.has(t.id)) rep.fail(`主题 id 重复：${t.id}`);
    topics.set(t.id, t);
    if (!isStr(t.name)) rep.fail(`主题 ${t.id} 缺 name`);
    if (!PRIORITIES.includes(t.priority)) {
      rep.fail(`主题 ${t.id} priority 非法：${JSON.stringify(t.priority)}（可用 ${PRIORITIES.join('/')}）`);
    }
    if (typeof t.needs_answer !== 'boolean') rep.warn(`主题 ${t.id} needs_answer 不是布尔`);
    if (!isArr(t.sources)) {
      rep.fail(`主题 ${t.id} sources 不是数组`);
    } else {
      const missing = t.sources.filter((s) => !unitIds.has(s));
      if (missing.length) rep.fail(`主题 ${t.id} 引用了不存在的源单元：${show(missing)}`);
      if (t.sources.length === 0) rep.warn(`主题 ${t.id} 没有源单元`);
    }
  }

  // 分区；主题只能有一个主写区，避免同一段源知识被两个并行分区各写一遍。
  const partIds = new Set();
  const covered = new Map();
  const topicOwners = new Map();
  for (const [pi, p] of (isArr(bp.partitions) ? bp.partitions : []).entries()) {
    const pw = `partitions[${pi}]`;
    if (!p || typeof p !== 'object') { rep.fail(`${pw} 不是对象`); continue; }
    if (!isStr(p.id)) { rep.fail(`${pw} 缺 id`); continue; }
    if (partIds.has(p.id)) rep.fail(`分区 id 重复：${p.id}`);
    partIds.add(p.id);
    if (!isArr(p.units) || p.units.length === 0) {
      rep.fail(`分区 ${p.id} units 为空`);
    } else {
      const bad = p.units.filter((u) => !unitIds.has(u));
      if (bad.length) rep.fail(`分区 ${p.id} 引用了不存在的源单元：${show(bad)}`);
      for (const u of p.units) if (unitIds.has(u)) covered.set(u, (covered.get(u) || 0) + 1);
    }
    if (!isArr(p.topics) || p.topics.length === 0) {
      rep.fail(`分区 ${p.id} 没有 topic`);
    } else {
      const seen = new Set();
      for (const tid of p.topics) {
        if (!topics.has(tid)) { rep.fail(`分区 ${p.id} 引用了不存在的主题：${tid}`); continue; }
        if (seen.has(tid)) { rep.fail(`分区 ${p.id} 重复列入主题 ${tid}`); continue; }
        seen.add(tid);
        if (!topicOwners.has(tid)) topicOwners.set(tid, []);
        topicOwners.get(tid).push(p.id);
      }
    }
  }
  for (const [tid, owners] of topicOwners) {
    if (owners.length > 1) rep.fail(`主题 ${tid} 有多个主写区：${show(owners)}`);
  }
  for (const tid of topics.keys()) {
    if (!topicOwners.has(tid)) rep.fail(`主题 ${tid} 没有主写区（未被任何分区声明）`);
  }

  // 未入选单元（2026-12-17）：新约定「分区 units ＝ 主题 sources 派生」，规划员有意不选的
  // 单元不再入区；G0 只列出供复核抽查，不阻断（用户裁定）。真错误仍是「分区引用不存在的单元」
  // 与「主题无主写区」，那些保持 FAIL。
  const orphans = [...unitIds].filter((u) => !covered.has(u));
  if (orphans.length) rep.warn(`未入选源单元 ${orphans.length} 个（规划未归入任何主题，复核可抽查是否漏选）：${show(orphans)}`);

  // 信号输入
  if (one['--notes'] || one['--outline']) {
    for (const [flag, label] of [['--notes', '笔记'], ['--outline', '提纲']]) {
      const p = one[flag];
      if (!p) { rep.warn(`未提供 ${flag}（${label}），跳过该项`); continue; }
      const text = readText(p, label, rep);
      if (text !== null && text.trim() === '') rep.fail(`${label}为空：${p}`);
    }
  } else {
    rep.warn('未提供 --notes / --outline，跳过信号输入检查');
  }

  return rep.finish(`源单元 ${unitIds.size}、主题 ${topics.size}、分区 ${partIds.size}、主写区 ${topicOwners.size}`);
}

// ── G1 ─────────────────────────────────────────────────────
const DRAFT_LINE = /^\*\*(.+?)\*\*\s*[｜|]\s*(.+)$/;
// 与 ob-assemble 的去重口径一致：NFKC、去全部空白、小写。
const norm = (s) => String(s).normalize('NFKC').replace(/\s+/g, '').toLowerCase();

function readEntries(files, bp, unitIds, rep) {
  const entries = [];
  for (const file of files) {
    const data = readJson(file, 'entries', rep);
    if (!data) continue;
    if (!isStr(data.partition)) { rep.fail(`${file} 缺 partition`); continue; }
    if (bp && isArr(bp.partitions) && !bp.partitions.some((p) => p && p.id === data.partition)) {
      rep.fail(`${file} 的 partition ${data.partition} 不在 blueprint 分区表里`);
    }
    if (!isArr(data.entries)) { rep.fail(`${file} entries 不是数组`); continue; }
    if (data.entries.length === 0) rep.warn(`${file} entries 为空`);
    for (const [i, e] of data.entries.entries()) {
      const w = `${file} entries[${i}]`;
      if (!e || typeof e !== 'object') { rep.fail(`${w} 不是对象`); continue; }
      entries.push({ ...e, __where: w, __partition: data.partition });
    }
  }
  return entries;
}

function checkEntry(e, bpTopics, unitIds, rep, prefix) {
  const w = prefix;
  if (!isStr(e.id)) rep.fail(`${w} 缺 id`);
  if (!isStr(e.topic)) rep.fail(`${w} 缺 topic`);
  else if (bpTopics && !bpTopics.has(e.topic)) rep.fail(`${w} 的 topic ${e.topic} 不在细目表`);
  if (!CATEGORIES.includes(e.category)) {
    rep.fail(`${w} category 非法：${JSON.stringify(e.category)}（可用 ${CATEGORIES.join('|')}）`);
  }
  if (!isStr(e.text)) rep.fail(`${w} 缺 text`);
  if (!isArr(e.sources)) rep.fail(`${w} sources 不是数组`);
  else if (e.sources.length === 0) rep.fail(`${w} sources 为空`);
  else if (unitIds) {
    const bad = e.sources.filter((s) => !unitIds.has(s));
    if (bad.length) rep.fail(`${w} 的 sources 不在源单元里：${show(bad)}`);
  }
}

function compareBlueprints(cur, ref) {
  const lines = [];
  const notes = Array.isArray(ref._notes) ? ref._notes.slice() : [];
  const addNote = (s) => { if (!notes.some((n) => n.includes(s.slice(0, 8)))) notes.push(s); };
  const miss = ref._unavailable || {};
  const cmp = (label, a, b) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      lines.push(`~ ${label}：本轮 ${JSON.stringify(a)} → 已确认 ${JSON.stringify(b)}`);
    }
  };
  if (miss.course) addNote('无法比较 course：已确认表没有课程名');
  else cmp('course', cur.course, ref.course);
  if (miss.length_mode) addNote('无法比较 length_mode：已确认表没有篇幅模式');
  else cmp('length_mode', cur.length_mode, ref.length_mode);

  if (miss.topics) {
    addNote('无法比较主题明细：已确认表没有可解析的主题表');
  } else {
    const tCur = new Map((isArr(cur.topics) ? cur.topics : []).filter((t) => t && isStr(t.id)).map((t) => [t.id, t]));
    const tRef = new Map((isArr(ref.topics) ? ref.topics : []).filter((t) => t && isStr(t.id)).map((t) => [t.id, t]));
    for (const id of tRef.keys()) if (!tCur.has(id)) lines.push(`- 主题 ${id}「${tRef.get(id).name}」已确认，本轮缺少`);
    for (const id of tCur.keys()) if (!tRef.has(id)) lines.push(`+ 主题 ${id}「${tCur.get(id).name}」本轮新增，已确认版没有`);
    for (const id of tCur.keys()) {
      if (!tRef.has(id)) continue;
      const a = tCur.get(id);
      const b = tRef.get(id);
      if (a.name !== b.name) lines.push(`~ 主题 ${id} 名：本轮「${a.name}」→ 已确认「${b.name}」`);
      if (a.priority !== b.priority) lines.push(`~ 主题 ${id} 优先级：${a.priority} → ${b.priority}`);
      if (!miss.needs_answer && a.needs_answer !== b.needs_answer) {
        lines.push(`~ 主题 ${id} needs_answer：${a.needs_answer} → ${b.needs_answer}`);
      }
      if (!miss.sources) {
        const sa = (isArr(a.sources) ? a.sources : []).slice().sort();
        const sb = (isArr(b.sources) ? b.sources : []).slice().sort();
        if (JSON.stringify(sa) !== JSON.stringify(sb)) lines.push(`~ 主题 ${id} 源：${sa.join('、')} → ${sb.join('、')}`);
      }
    }
  }

  if (miss.partitions) {
    addNote('无法比较分区：已确认表没有可解析的分区表');
  } else {
    const pCur = new Map((isArr(cur.partitions) ? cur.partitions : []).filter((p) => p && isStr(p.id)).map((p) => [p.id, p]));
    const pRef = new Map((isArr(ref.partitions) ? ref.partitions : []).filter((p) => p && isStr(p.id)).map((p) => [p.id, p]));
    for (const id of pRef.keys()) if (!pCur.has(id)) lines.push(`- 分区 ${id} 已确认，本轮缺少`);
    for (const id of pCur.keys()) if (!pRef.has(id)) lines.push(`+ 分区 ${id} 本轮新增`);
    for (const id of pCur.keys()) {
      if (!pRef.has(id)) continue;
      const a = pCur.get(id);
      const b = pRef.get(id);
      // 旧表不给源单元 ID，只比主题归属；units 缺失时不制造假差异。
      if (!miss.partition_units) {
        const ua = new Set(isArr(a.units) ? a.units : []);
        const ub = new Set(isArr(b.units) ? b.units : []);
        const addU = [...ua].filter((u) => !ub.has(u));
        const delU = [...ub].filter((u) => !ua.has(u));
        if (addU.length || delU.length) lines.push(`~ 分区 ${id} units：+${addU.join('、') || '无'} -${delU.join('、') || '无'}`);
      }
      const ta = new Set(isArr(a.topics) ? a.topics : []);
      const tb = new Set(isArr(b.topics) ? b.topics : []);
      const addT = [...ta].filter((t) => !tb.has(t));
      const delT = [...tb].filter((t) => !ta.has(t));
      if (addT.length || delT.length) lines.push(`~ 分区 ${id} topics：+${addT.join('、') || '无'} -${delT.join('、') || '无'}`);
    }
  }
  return { lines, notes };
}

// G 结构（票 06）：确定性结构检查，只看结构事实，[题]/[解] 质量等判断题仍留 persona 与复核。
// 类标题继续用字面前缀 startsWith('## ')，不新增基于内容的正则门禁字串。
// 口径：空类 FAIL；每类卡数 <3 或 >12 WARN（典型值，不是硬闸门）；
// 同批 internal.items 一旦出现 class，就不允许无 class 的卡混入（FAIL）。
function checkClassStructure(lines, body, items, rep, lineOffset = 0) {
  const cards = items.filter((it) => it && typeof it === 'object');
  const withClass = cards.filter((it) => isStr(it.class));
  if (withClass.length && withClass.length !== cards.length) {
    const missing = cards.filter((it) => !isStr(it.class)).map((it) => it.id || '?');
    rep.fail(`class 混用：同批 ${cards.length} 张卡中 ${withClass.length} 张有 class、${missing.length} 张无 class（${show(missing)}）——不允许无 class 的卡混入`);
  }

  const entryLines = new Set(body.map((b) => b.no + lineOffset));
  const classes = [];
  let cur = null;
  let ungrouped = 0;
  for (const [i, line] of lines.entries()) {
    const no = i + 1 + lineOffset;
    const t = line.trim();
    if (t.startsWith('## ')) {
      cur = { name: t.slice(3).trim(), line: no, cards: 0 };
      classes.push(cur);
    } else if (entryLines.has(no)) {
      if (cur) cur.cards += 1;
      else ungrouped += 1;
    }
  }
  for (const c of classes) {
    if (c.cards === 0) {
      rep.fail(`类「${c.name}」（草稿第 ${c.line} 行「## ${c.name}」）后没有卡：空类（后接另一个类标题或到文件结束）`);
    } else if (c.cards < 3 || c.cards > 12) {
      rep.warn(`类「${c.name}」卡数 ${c.cards}（典型 3–12，不是硬闸门）`);
    }
  }
  if (classes.length && ungrouped) {
    rep.fail(`有 ${ungrouped} 张卡出现在第一个类标题之前、未归入任何类（class 混用）`);
  }
}

function gate1(argv) {
  const { one, many } = parseArgs('g1', argv);
  const bpPath = needOne(one, '--blueprint', 'g1');
  const rep = makeReport('G1');
  const bp = readJson(bpPath, 'blueprint', rep);
  if (!bp) return rep.finish();

  // 对照模式：JSON 或旧中文 Markdown（含人工批注）；只出报告，exit 0。
  if (one['--confirmed-blueprint']) {
    const path = one['--confirmed-blueprint'];
    const rawText = readText(path, '已确认 blueprint', rep);
    if (rawText === null) return rep.finish();
    const parsed = parseConfirmedBlueprint(rawText);
    const ref = parsed.data;
    if (!ref) {
      console.log(`G1 对照报告：本轮 ${bpPath} vs 已确认 ${path}`);
      for (const note of parsed.notes) console.log('  · ' + note);
      console.log('g1: PASS 对照模式（无法比较，已记明）');
      return 0;
    }
    const { lines, notes } = compareBlueprints(bp, ref);
    console.log(`G1 对照报告：本轮 ${bpPath} vs 已确认 ${path}（${parsed.format}）`);
    for (const note of notes) console.log('  · ' + note);
    if (lines.length === 0) console.log('  可比较字段一致');
    for (const l of lines) console.log('  ' + l);
    console.log(`g1: PASS 对照模式（差异 ${lines.length} 项，不判违规）`);
    return 0;
  }

  const entriesFiles = many['--entries'] || [];
  if (entriesFiles.length === 0) throw new UsageError('g1 至少需要一个 --entries');
  const draftPath = needOne(one, '--draft', 'g1');
  const internalPath = needOne(one, '--internal', 'g1');
  // 偏离账本（2026-12-20）：已声明 blocked/improved 的必答主题缺答案时降 WARN，不再终判。
  // 安全闸：必答题被丢弃、P1 缺条目仍 FAIL——偏离只豁免「声明在案的缺答案条目」。
  const declaredDev = one['--deviations'] ? (readJson(one['--deviations'], 'deviations', rep) || []) : [];
  const devTopics = new Set(declaredDev.filter(d => d && d.kind !== 'forgot' && d.missing?.some(m => m.startsWith('答案'))).map(d => d.topic));

  let unitIds = null;
  if (one['--ingest']) {
    const ingest = readJson(one['--ingest'], 'ingest', rep);
    if (ingest) {
      unitIds = new Set();
      for (const f of (isArr(ingest.files) ? ingest.files : [])) {
        for (const u of (isArr(f && f.units) ? f.units : [])) if (u && isStr(u.id)) unitIds.add(u.id);
      }
      if (unitIds.size === 0) rep.fail('ingest 里没有可用源单元（sources 无法校验）');
    }
  } else {
    rep.warn('未给 --ingest，跳过 sources ⊆ 源单元检查');
  }

  const topics = new Map();
  for (const t of (isArr(bp.topics) ? bp.topics : [])) if (t && isStr(t.id)) topics.set(t.id, t);

  // 条目：输入集合内查重；完整内容一致才算真重复，正文相同但图表节不同不得互删。
  const entries = readEntries(entriesFiles, bp, unitIds, rep);
  const entryIds = new Map();
  const entryByContent = new Map();
  const duplicateContent = [];
  const entryTopic = new Map();
  const entryById = new Map();
  for (const e of entries) {
    checkEntry(e, topics, unitIds, rep, e.__where);
    if (isStr(e.id)) {
      if (entryIds.has(e.id)) rep.fail(`重复条目 id：${e.id}（${entryIds.get(e.id)} 与 ${e.__where}）`);
      else { entryIds.set(e.id, e.__where); entryById.set(e.id, e); }
    }
    if (isStr(e.topic)) entryTopic.set(e.id, e.topic);
    const key = contentKey(e);
    if (entryByContent.has(key)) duplicateContent.push({ id: e.id, first: entryByContent.get(key), topic: e.topic });
    else entryByContent.set(key, e.id);
  }

  // 内部细目：保留项必须与输入逐项账实一致（内容＋类别＋溯源）。
  const internal = readJson(internalPath, 'draft-internal', rep);
  let items = [];
  const retainedIds = new Set();
  const dropById = new Map();
  if (internal) {
    if (!isArr(internal.items)) rep.fail('draft-internal.items 不是数组');
    else items = internal.items;
    const itemIds = new Map();
    const itemByContent = new Map();
    for (const [i, it] of items.entries()) {
      const w = `internal.items[${i}]`;
      if (!it || typeof it !== 'object') { rep.fail(`${w} 不是对象`); continue; }
      checkEntry(it, topics, unitIds, rep, w);
      // 分节行为判据（2026-12-13 审计 P1）：250 字以上的答案条目（full）应分节；
      // 只 WARN——呈现质量归编写/复核，机检不替人判内容。
      if (typeof it.text === 'string' && [...it.text].length > 250 && !isArr(it.sections)) {
        rep.warn(`${w} 正文 ${[...it.text].length} 字未分节——按 full 判据应给 sections（节名＝考生翻找的问题）`);
      }
      if (!PRIORITIES.includes(it.priority)) {
        rep.fail(`${w} priority 非法：${JSON.stringify(it.priority)}（可用 ${PRIORITIES.join('/')}）`);
      }
      if (isStr(it.id)) {
        if (itemIds.has(it.id)) rep.fail(`重复条目 id：${it.id}（${itemIds.get(it.id)} 与 ${w}）`);
        else itemIds.set(it.id, w);
        retainedIds.add(it.id);
        const src = entryById.get(it.id);
        if (!src) rep.fail(`${w} 的 id ${it.id} 不在任何 entries 里`);
        else if (accountKey(src) !== accountKey(it)) rep.fail(`${w} 与 entries 里的 ${it.id} 账实不符（内容/类别/溯源被改）`);
        const tp = isStr(it.topic) ? topics.get(it.topic) : null;
        if (tp && it.priority !== tp.priority) rep.fail(`${w} priority=${it.priority} 与主题 ${it.topic} 的 ${tp.priority} 不一致`);
      }
      const key = contentKey(it);
      if (itemByContent.has(key)) rep.fail(`同主题同文重复：${it.id} 与 ${itemByContent.get(key)}（主题 ${it.topic}，完整内容一致）`);
      else itemByContent.set(key, it.id);
    }

    // 丢弃记账：每条输入必须恰好落在保留或丢弃一处；理由、凭据与保护对象都可回查。
    const droppedIds = new Set();
    if (!isArr(internal.dropped)) {
      if (internal.dropped !== undefined) rep.fail('draft-internal.dropped 不是数组');
    } else {
      for (const [i, d] of internal.dropped.entries()) {
        const w = `internal.dropped[${i}]`;
        if (!d || typeof d !== 'object') { rep.fail(`${w} 不是对象`); continue; }
        if (!isStr(d.id)) { rep.fail(`${w} 缺 id`); continue; }
        if (droppedIds.has(d.id)) rep.fail(`${w} 重复丢弃同一条目：${d.id}`);
        droppedIds.add(d.id);
        dropById.set(d.id, d);
        if (!['dedupe', 'trim', 'discard'].includes(d.reason)) {
          rep.fail(`${w} 的丢弃理由非法：${JSON.stringify(d.reason)}（只允许 dedupe|trim|discard）`);
          continue;
        }
        const src = entryById.get(d.id);
        const tp = src && topics.get(entryTopic.get(d.id));
        if (!src) { rep.fail(`${w}（${d.id}）在 entries 里查不到，无法证明被丢的不是 P1/必答`); continue; }
        const p1 = Boolean(tp && tp.priority === 'P1');
        const mustAnswer = Boolean((tp && tp.needs_answer === true) || src.category === '答案');
        if ((p1 || mustAnswer) && d.reason !== 'dedupe') {
          if (p1) rep.fail(`P1 条目被丢弃：${d.id}（${d.reason}）`);
          else rep.fail(`必答条目被丢弃：${d.id}（${d.reason}）`);
        }
        if (d.reason === 'trim' && bp.length_mode !== 'single-sheet') {
          rep.fail(`${w} 非 single-sheet 不允许 trim（${d.id}）`);
        }
        if (d.reason === 'discard') {
          if (!isStr(d.evidence)) rep.fail(`${w} discard 缺 evidence 凭据（${d.id}）`);
          else if (!existsSync(resolve(d.evidence))) rep.fail(`${w} evidence 文件不存在：${d.evidence}`);
        }
        if (d.reason === 'dedupe') {
          const key = contentKey(src);
          const keptId = isStr(d.kept_id) ? d.kept_id : items.find((it) => it && retainedIds.has(it.id) && contentKey(it) === key)?.id;
          const kept = keptId && entryById.get(keptId);
          if (!keptId || !retainedIds.has(keptId) || !kept || contentKey(kept) !== key) {
            rep.fail(`${w} dedupe 没有同内容保留项可回查：${d.id}`);
          }
        }
      }
    }
    for (const id of entryById.keys()) {
      if (!retainedIds.has(id) && !droppedIds.has(id)) rep.fail(`条目 ${id} 未入账：既未保留也未丢弃`);
    }
  }

  // 输入里的同内容副本允许装配按 dedupe 丢弃，但必须有记账且指向保留项；否则仍判重复。
  for (const dup of duplicateContent) {
    const d = dropById.get(dup.id);
    const keptId = d && d.reason === 'dedupe' ? (d.kept_id || dup.first) : null;
    if (keptId && retainedIds.has(keptId) && contentKey(entryById.get(keptId) || {}) === contentKey(entryById.get(dup.id) || {})) continue;
    rep.fail(`同主题同文重复：${dup.id} 与 ${dup.first}（主题 ${dup.topic}，完整内容一致且无有效 dedupe 记账）`);
  }

  // 覆盖：P1、P2 必须全部有条目；必答主题必须有 category=答案 的保留项。
  const coveredTopics = new Set();
  for (const it of items) if (it && isStr(it.topic)) coveredTopics.add(it.topic);
  for (const p of ['P1', 'P2']) {
    const missing = [...topics.values()].filter((t) => t.priority === p && !coveredTopics.has(t.id));
    for (const t of missing) rep.fail(`${p} 主题没有条目：${t.id}「${t.name}」`);
  }
  for (const it of items) {
    if (!it || it.category !== '答案') continue;
    const t = isStr(it.topic) ? topics.get(it.topic) : null;
    // 口径与叶子层一致：要成品答案＝needs_answer 或 presentation=full（单看 needs_answer 会把 full 主题误红）。
    if (!t || !(t.needs_answer === true || t.presentation === 'full')) {
      rep.fail(`答案类条目 ${it.id} 的主题 ${it.topic} 不要求成品答案`);
    }
  }
  const answerTopics = [...topics.values()].filter((t) => t.needs_answer === true || t.presentation === 'full');
  for (const t of answerTopics) {
    const hasAnswer = items.some((it) => it && it.topic === t.id && it.category === '答案');
    if (hasAnswer) continue;
    if (devTopics.has(t.id)) rep.warn(`必答主题 ${t.id}「${t.name}」缺答案条目，但已声明偏离（blocked/improved）——交复核裁决定是否接受降级`);
    else rep.fail(`必答主题 ${t.id}「${t.name}」缺 category=答案 条目（needs_answer=true）`);
  }
  const p3 = [...topics.values()].filter((t) => t.priority === 'P3');
  const p3Missing = p3.filter((t) => !coveredTopics.has(t.id)).length;
  if (p3Missing) rep.warn(`P3 主题未覆盖 ${p3Missing}/${p3.length}（允许裁剪，需记账）`);
  // 节名集合（full 条目内分节，2026-12-13）：这些名字的「**名**｜正文」行是节行，不算独立条目。
  const sectionNames = new Set();
  if (internal && isArr(internal.items)) {
    for (const it of internal.items) {
      if (it && isArr(it.sections)) for (const sec of it.sections) {
        if (sec && isStr(sec.name)) sectionNames.add(sec.name.trim());
      }
    }
  }

  // draft 与 internal.items 一一对应
  const draftText = readText(draftPath, 'draft', rep);
  if (draftText !== null) {
    let lines = draftText.replace(/^\uFEFF/, '').split(/\r?\n/);
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    const rawLines = lines.slice(); // 1 起行号含可能的标题行
    // 首行标题：类标题行（## 类名）不算文档题名，手工草稿也能被下面的类标题跳过规则接住。
    if (lines.length && !DRAFT_LINE.test(lines[0].trim()) && !lines[0].trim().startsWith('## ')) lines = lines.slice(1);
    const body = [];
    for (const [i, l] of lines.entries()) {
      if (l.trim() === '') continue; // 空行归 G3
      // 图行不是条目（速描行与真图行都跳过），不参与条目计数对账；图的账在 G3 --internal 配对。
      if (FIG_PLACE_RE.test(l.trim())) continue;
      if (FIG_IMG_RE.test(l.trim())) continue;
      if (TABLE_ROW_RE.test(l.trim())) continue; // 真表格行不是条目；表的账在 internal.items[].table
      // 独立显示公式行（$$…$$）不是条目：装配按 formulas[] 发射，账在 internal.items[].formulas。
      // 漏这一条会让带公式的条目在 G1 一律报「不是条目」（2026-12-21 审计 P0 连带缺陷）。
      if (/^\$\$[^\n]+\$\$$/.test(l.trim())) continue;
      // 类标题行（G 结构）：装配在 class 切换处输出的独占行「## 类名」，不是条目，
      // 账在草稿自身（internal.items 不含类标题），字面前缀判断——不新增门禁正则字串。
      if (l.trim().startsWith('## ')) continue;
      // 节行（full 条目内分节）不是独立条目：名字与 internal.items[].sections[].name 相同即跳过。
      const dm = DRAFT_LINE.exec(l.trim());
      if (dm && sectionNames.has(dm[1].trim())) continue;
      const m = dm;
      if (!m) { rep.fail(`draft 第 ${i + 1} 行不是「**短主题名**｜正文」：${l.trim().slice(0, 40)}`); continue; }
      body.push({ no: i + 1, name: m[1].trim(), text: m[2].trim() });
    }
    checkClassStructure(lines, body, items, rep, rawLines.length - lines.length);
    if (body.length !== items.length) {
      rep.fail(`draft 条目数 ${body.length} 与 internal.items 数 ${items.length} 不一致`);
    } else if (internal && isArr(internal.items)) {
      for (let i = 0; i < body.length; i += 1) {
        const it = items[i];
        if (!it || typeof it !== 'object') continue;
        const t = isStr(it.topic) ? topics.get(it.topic) : null;
        if (!t || !isStr(t.name)) continue;
        const a = norm(t.name);
        const b = norm(body[i].name);
        if (a !== b && !a.includes(b) && !b.includes(a)) {
          rep.warn(`draft 第 ${body[i].no} 行主题名「${body[i].name}」与条目 ${it.id} 的主题「${t.name}」对不上，检查顺序`);
        }
        if (isStr(it.text) && norm(it.text) !== norm(body[i].text)) {
          rep.warn(`draft 第 ${body[i].no} 行正文与条目 ${it.id} 的 text 不一致`);
        }
      }
    }
    // 行号定位：1 起、含条目标题行；给了就必须是落在该条目首行上的合法闭区间。
    let lastStart = 0;
    for (const [i, it] of items.entries()) {
      if (!it || it.line_start === undefined || it.line_count === undefined) continue;
      const w = `internal.items[${i}]`;
      const start = it.line_start;
      const count = it.line_count;
      if (!Number.isInteger(start) || start < 1 || !Number.isInteger(count) || count < 1) {
        rep.fail(`${w} line_start/line_count 必须是 ≥1 的整数`);
        continue;
      }
      if (start <= lastStart) rep.fail(`${w} line_start ${start} 未随草稿顺序递增`);
      lastStart = start;
      if (start + count - 1 > rawLines.length) rep.fail(`${w} 行号区间 ${start}+${count}-1 超出草稿 ${rawLines.length} 行`);
      if (!DRAFT_LINE.test((rawLines[start - 1] || '').trim())) {
        rep.fail(`${w} line_start ${start} 不是条目标题行`);
      }
    }
  }

  return rep.finish(`条目 ${entries.length}、保留 ${items.length}、丢弃 ${internal && isArr(internal.dropped) ? internal.dropped.length : 0}、主题 ${topics.size}`);
}

// ── G3 ─────────────────────────────────────────────────────
function run(cmd, args, opts) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000, ...opts });
}

function pdfPages(pdf, rep) {
  let out;
  try {
    out = execFileSync('pdfinfo', [pdf], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    rep.fail(`PDF 读不出（pdfinfo）：${String(e.stderr || e.message).trim()}`);
    return null;
  }
  const m = /^Pages:\s*(\d+)/m.exec(out);
  if (!m) { rep.fail('pdfinfo 输出里没有 Pages 行'); return null; }
  return Number(m[1]);
}

// 最后一面的内容填充率（0..1）：低 dpi 转位图 → magick trim 去白边 → 内容高度/页高。
// 只用于双面纸张预算的「吸附回退」提示：最后一面太空才建议压低优先级省纸。
// 量不出来返回 null（不阻塞、不新增硬门禁）。
function lastPageFill(pdf, pages) {
  let dir = null;
  try {
    dir = mkdtempSync(join(tmpdir(), 'ob-fill-'));
    const prefix = join(dir, 'p');
    run('pdftoppm', ['-r', '50', '-png', '-f', String(pages), '-l', String(pages), pdf, prefix]);
    const pngs = readdirSync(dir).filter((n) => n.endsWith('.png'));
    if (!pngs.length) return null;
    const img = join(dir, pngs[0]);
    const pageH = Number(run('magick', ['identify', '-format', '%h', img]).trim());
    const box = run('magick', [img, '-fuzz', '5%', '-trim', '-format', '%@', 'info:']).trim();
    const m = /\d+x(\d+)\+/.exec(box);
    if (!m || !Number.isFinite(pageH) || pageH <= 0) return null;
    const fill = Number(m[1]) / pageH;
    return Number.isFinite(fill) ? Math.max(0, Math.min(1, fill)) : null;
  } catch { return null; }
  finally { if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* 临时目录清理失败不阻塞 */ } } }
}

function gate3(argv) {
  const { one } = parseArgs('g3', argv);
  const pdf = needOne(one, '--pdf', 'g3');
  const draft = needOne(one, '--draft', 'g3');
  const rep = makeReport('G3');
  const rawFail = rep.fail.bind(rep);
  rep.fail = (msg) => { hardFails.push(msg); rawFail(msg); };
  let pdfText = null;
  // 判据按「背后要防的事」分流（不是再看一遍字面命中）：
  //   SUSPECT＝字串型命中，只是「像不像制作痕迹」，交复核做实；
  //   HARD   ＝结构/物理违规（PDF/页数/图锚/彩检/空行），落硬项清单供生产回路消费。
  const suspects = [];
  const hardFails = [];

  const mode = one['--length-mode'];
  if (mode && !LENGTH_MODES.includes(mode)) throw new UsageError(`--length-mode 非法：${mode}`);
  let maxPages = null;
  if (one['--max-pages'] !== undefined) {
    maxPages = Number(one['--max-pages']);
    if (!Number.isInteger(maxPages) || maxPages < 1) throw new UsageError(`--max-pages 非法：${one['--max-pages']}`);
  } else if (mode === 'single-sheet') {
    maxPages = 2;
  }
  let sheetBudget = null;
  if (one['--sheet-budget'] !== undefined) {
    sheetBudget = Number(one['--sheet-budget']);
    if (!Number.isInteger(sheetBudget) || sheetBudget < 1) throw new UsageError(`--sheet-budget 非法：${one['--sheet-budget']}`);
  }

  // PDF 本体
  let pages = null;
  if (!existsSync(pdf)) {
    rep.fail(`PDF 不存在：${pdf}`);
  } else if (!statSync(pdf).isFile()) {
    rep.fail(`PDF 不是文件：${pdf}`);
  } else if (statSync(pdf).size === 0) {
    rep.fail(`PDF 为空文件：${pdf}`);
  } else {
    pages = pdfPages(pdf, rep);
  }

  // 页数
  if (pages !== null && maxPages !== null && pages > maxPages) {
    rep.fail(`页数 ${pages} 超过上限 ${maxPages}（${mode || '按 --max-pages'}）`);
  }
  // 双面纸张预算（2026-12-13 用户实测）：纸张数＝ceil(页数/2)，硬边界在偶数页——
  // 2 页多 5 行与 4 页少 3 行同为 2 张纸；超偶数边界才多花一张，奇数页只提示不硬拦。
  if (pages !== null && sheetBudget !== null) {
    const sheets = Math.ceil(pages / 2);
    if (sheets > sheetBudget) {
      rep.fail(`双面纸张超预算：${pages} 页需 ${sheets} 张，预算 ${sheetBudget} 张（硬边界＝${sheetBudget * 2} 页；` +
        `2 页多几行与 4 页少几行同为 2 张，但 ${sheetBudget * 2 + 1} 页就要第 ${sheetBudget + 1} 张）`);
    } else if (pages % 2 === 1 && pages < sheetBudget * 2) {
      // 吸附回退（2026-12-13 用户补正）：奇数页有两种相反处置——
      // 最后一面太空 → 提示可压 P3/index 省一张纸（压不动不强求）；
      // 最后一面已较满 → 提示可再加 1 页不增纸（只有重要内容才补，不灌水凑页）。
      // pages=1 时没有「压到 0 页」这种操作，只有 ≥3 页才谈得上少用一张纸。
      const fill = pages >= 3 ? lastPageFill(pdf, pages) : null;
      if (fill !== null && fill < 0.5) {
        rep.warn(`双面吸附：${pages} 页（奇数），最后一面只填充 ${Math.round(fill * 100)}%——` +
          `优先看 P3/index 类低优先级条目能否再压缩到 ${pages - 1} 页省一张纸；` +
          `结论是不可压就不强求，不动 P1/full（WARN 不是失败）`);
      } else {
        rep.warn(`双面打印：${pages} 页（奇数）用 ${sheets} 张，还可再加 1 页不增纸张——` +
          `只有尚未收进的重要 P1/full 内容才补，没重要内容就不硬凑`);
      }
    }
  }

  // 禁入词
  if (pages !== null) {
    let text = null;
    try {
      text = run('pdftotext', ['-enc', 'UTF-8', pdf, '-']);
    } catch (e) {
      rep.fail(`pdftotext 抽不出文字：${String(e.stderr || e.message).trim()}`);
    }
    if (text !== null) {
      if (text.trim() === '') rep.warn('PDF 抽不出任何文字（纯图？）');
      pdfText = text;
    }
  }

  // 草稿空行
  const draftText = readText(draft, 'draft', rep);
  if (draftText !== null) {
    const lines = draftText.replace(/^\uFEFF/, '').split(/\r?\n/);
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    // 按「空行组」报一次，避免同一条重复计数。
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() !== '') continue;
      let end = i;
      while (end + 1 < lines.length && lines[end + 1].trim() === '') end += 1;
      const n = end - i + 1;
      if (n >= 2) rep.fail(`draft 第 ${i + 1}–${end + 1} 行是连续空行（共 ${n} 行）`);
      else rep.fail(`draft 第 ${i + 1} 行是空行（成品要求无空行）`);
      i = end;
    }
  }

  // 图锚闭合（2026-12-12 修复清单②；2026-12-13 票 10 遗留①收紧为按 ID 配对）：
  // draft/PDF 里出现图锚「（图S…」或占位标记「[图]（锚：…）」时，必须有真实图对象兜底——
  // draft 里 note 非空的 [图] 行，或 PDF 里 pdfimages 数出的图对象。纯文字引用在场外图＝违规。
  // 给了 --internal（装配记账）时升级为按 ID 配对：
  //   ① 每行占位行的锚必须对上记账里的 条目id/图id（防错行、防拼错、防编造）；
  //   ② 记账里带 figures 的条目在 draft 里必须有对应占位行（防漏排）；
  //   ③ 不带 --internal 保留存在级判据（兼容 G1 路径与旧调用）。
  // 文件名「图Sxx」只是提示信息，不构成图锚。
  const draftLines = (draftText !== null ? draftText.replace(/^\uFEFF/, '') : '').split(/\r?\n/);

  // 禁入词嫌疑：扫 draft 保留管道结构；同一词多行都收（上限 12 防膨胀），表格行只豁免「正文口径类」词，
  // 脚手架词（制作提示/待核/占位/[源:）即使在表格行也报——它们本不该出现在成品任何位置。
  const BANNED_TABLE_OK = new Set(['目录', '索引', '页码', '来源', '分级']);
  for (const w of BANNED) {
    let n = 0;
    for (let i = 0; i < draftLines.length && n < 12; i++) {
      const l = draftLines[i];
      if (!l.includes(w)) continue;
      if (TABLE_ROW_RE.test(l.trim()) && BANNED_TABLE_OK.has(w)) continue;
      const ctx = l.trim().slice(0, 50);
      suspects.push({ kind: '禁入词', word: w, draft_line: i + 1, text: ctx });
      rep.warn(`draft 第 ${i + 1} 行有禁入词嫌疑「${w}」（交复核做实是否制作痕迹）：「${ctx}」`);
      n++;
    }
  }

  const internalArg = one['--internal'];
  const ledger = internalArg ? readJson(internalArg, 'internal', rep) : null;
  const ledgerItems = (ledger && isArr(ledger.items)) ? ledger.items : null;
  if (internalArg && ledgerItems === null) {
    rep.fail(`--internal 记账读不出 items 数组：${internalArg}`);
  }
  const figPlace = [];
  const placeAnchors = [];
  for (const [i, l] of draftLines.entries()) {
    const fm = FIG_PLACE_RE.exec(l.trim());
    if (fm) {
      figPlace.push({ no: i + 1, note: fm[1].trim() });
      const am = FIG_ANCHOR_ID_RE.exec(l.trim());
      if (am) placeAnchors.push({ no: i + 1, anchor: am[1].trim() });
      continue;
    }
    // 真图行同样带锚，也进 ID 配对（否则真图行的图在账上“对不上”）。
    const im = FIG_IMG_RE.exec(l.trim());
    if (im) placeAnchors.push({ no: i + 1, anchor: im[3].trim(), image: true });
  }
  const placeClosed = figPlace.length > 0 && figPlace.every((f) => f.note !== '');
  let pdfImgCount = null;
  if (pages !== null) {
    try {
      const out = run('pdfimages', ['-list', pdf]);
      pdfImgCount = out.split(/\r?\n/)
        // 数据行：页号 图号 类型（image/smask…）——表头与分隔线都不以数字开头。
        .filter((l) => /^\s*\d+\s+\d+\s+\S/.test(l)).length;
    } catch (e) {
      rep.warn(`pdfimages 数不出图对象：${String(e.stderr || e.message).trim().slice(0, 80)}`);
    }
  }
  const anchorHits = [];
  for (const [i, l] of draftLines.entries()) {
    FIG_ANCHOR_RE.lastIndex = 0;
    const am = FIG_ANCHOR_RE.exec(l);
    if (am) anchorHits.push({ where: `draft 第 ${i + 1} 行`, ctx: l.trim().slice(0, 60) });
  }
  if (pdfText !== null) {
    const pdfLines = pdfText.split(/\r?\n/);
    for (const [i, l] of pdfLines.entries()) {
      FIG_ANCHOR_RE.lastIndex = 0;
      const am = FIG_ANCHOR_RE.exec(l);
      if (am) anchorHits.push({ where: `PDF 第 ${i + 1} 行`, ctx: l.trim().slice(0, 60) });
    }
  }
  if (anchorHits.length > 0 && !placeClosed && !(pdfImgCount > 0)) {
    for (const h of anchorHits.slice(0, 12)) {
      rep.fail(`图锚闭合失败：${h.where}出现图锚「${h.ctx}」但没有真实图对象` +
        `（无 note 非空的 [图] 占位行，pdfimages 图对象数 ${pdfImgCount ?? '未知'}）`);
    }
    if (anchorHits.length > 12) rep.fail(`图锚闭合失败：还有 ${anchorHits.length - 12} 处图锚同样悬空`);
  }

  // 真图行的存在级闭合（2026-12-13）：draft 里写了真图行，PDF 里就得真有图对象落地；
  // 渲染丢图（图没进 PDF）＝悬空，跟速描行的存在级判据同一条口径。
  const imgRows = placeAnchors.filter((p) => p.image);
  if (imgRows.length > 0 && !(pdfImgCount > 0)) {
    for (const p of imgRows.slice(0, 12)) {
      rep.fail(`图闭合失败：draft 第 ${p.no} 行声明真图「${p.anchor}」，但 PDF 里没有图对象` +
        `（pdfimages 图对象数 ${pdfImgCount ?? '未知'}）——渲染丢图或路径失效`);
    }
    if (imgRows.length > 12) rep.fail(`图闭合失败：还有 ${imgRows.length - 12} 处真图同样没落地`);
  }

  // 伪表格 WARN（2026-12-13 用户实测：一行正文用管道分隔写成假表格，读起来像表格却无格线）。
  for (const [i, l] of draftLines.entries()) {
    if (FIG_PLACE_RE.test(l.trim()) || FIG_IMG_RE.test(l.trim())) continue;
    if (TABLE_ROW_RE.test(l.trim())) continue; // 真表格不报伪表格 WARN
    if (isPseudoTable(l)) {
      const ctx = l.trim().slice(0, 50);
      suspects.push({ kind: '伪表格', line: i + 1, text: ctx });
      rep.warn(`draft 第 ${i + 1} 行像伪表格（正文里用「|」分隔多列）：` +
        `${ctx}——对照类内容改成短行列表或真表格（交复核做实）`);
    }
  }

  // 按 ID 配对（给了 --internal 且记账可读时执行）：
  // 在场占位锚 ⊆ 记账 figures；记账 figures ⊆ 在场占位锚。
  if (ledgerItems !== null) {
    const expected = new Map(); // 'entry/fig' → entry id（供报错定位）
    let ledgerFigCount = 0;
    for (const it of ledgerItems) {
      if (!it || typeof it !== 'object' || !isStr(it.id) || !isArr(it.figures)) continue;
      for (const g of it.figures) {
        if (!g || typeof g !== 'object' || !isStr(g.id)) continue;
        expected.set(it.id + '/' + g.id, it.id);
        ledgerFigCount += 1;
      }
    }
    const present = new Set(placeAnchors.map((p) => p.anchor));
    // ① 每行占位锚必须在记账里（拼错、错行、编造即抓）
    for (const p of placeAnchors) {
      if (!expected.has(p.anchor)) {
        rep.fail(`图锚配对失败：draft 第 ${p.no} 行占位锚「${p.anchor}」在装配记账里不存在` +
          `（记账共 ${ledgerFigCount} 个图，锚必须是 <条目id>/<图id>）`);
      }
    }
    // ② 记账里登记的图必须在草稿里有一行占位（漏排即抓）
    for (const [anchor, entryId] of expected) {
      if (!present.has(anchor)) {
        rep.fail(`图锚配对失败：条目 ${entryId} 的图「${anchor}」登记在装配记账里，draft 中没有对应占位行`);
      }
    }
  }

  // 课堂口吻（2026-12-12 修复清单③）：成品是考场参考资料，不是课堂讲义。
  // draft 与 PDF 文本逐词扫，命中即违规，逐条给行。
  for (const w of CLASSROOM_WORDS) {
    const hit = draftLines.findIndex((l) => l.includes(w));
    if (hit >= 0) {
      suspects.push({ kind: '课堂口吻', word: w, line: hit + 1, text: draftLines[hit].trim().slice(0, 60) });
      rep.warn(`draft 第 ${hit + 1} 行有课堂口吻嫌疑「${w}」（交复核做实）：「${draftLines[hit].trim().slice(0, 60)}」`);
    }
    if (pdfText !== null) {
      const pdfLines = pdfText.split(/\r?\n/);
      const hitPdf = pdfLines.findIndex((l) => l.includes(w));
      if (hitPdf >= 0) {
        suspects.push({ kind: '课堂口吻', word: w, line: hitPdf + 1, text: pdfLines[hitPdf].trim().slice(0, 60) });
        rep.warn(`PDF 第 ${hitPdf + 1} 行有课堂口吻嫌疑「${w}」（交复核做实）：「${pdfLines[hitPdf].trim().slice(0, 60)}」`);
      }
    }
  }

  // 内链卫生（2026-12-12 修复清单③）：正文「详见 T34」类内部编号只 WARN（不算硬违规）；
  // 「详见〈条目标题〉」形式合法，不报。
  for (const [i, l] of draftLines.entries()) {
    INTERNAL_LINK_RE.lastIndex = 0;
    let im;
    while ((im = INTERNAL_LINK_RE.exec(l))) {
      rep.warn(`draft 第 ${i + 1} 行内链用了内部编号「${im[0].trim()}」，建议改成「详见〈条目标题〉」`);
    }
  }
  if (pdfText !== null) {
    const pdfLines = pdfText.split(/\r?\n/);
    for (const [i, l] of pdfLines.entries()) {
      INTERNAL_LINK_RE.lastIndex = 0;
      let im;
      while ((im = INTERNAL_LINK_RE.exec(l))) {
        rep.warn(`PDF 第 ${i + 1} 行内链用了内部编号「${im[0].trim()}」，建议改成「详见〈条目标题〉」`);
      }
    }
  }

  // 像素彩检
  let satMax = null;
  if (pages !== null && pages > 0) {
    const dir = mkdtempSync(join(tmpdir(), 'ob-check-'));
    try {
      let prefix = join(dir, 'pg');
      try {
        run('pdftoppm', ['-r', '100', '-png', pdf, prefix]);
      } catch (e) {
        rep.fail(`pdftoppm 转位图失败：${String(e.stderr || e.message).trim()}`);
        prefix = null;
      }
      if (prefix) {
        const pngs = readdirSync(dir).filter((n) => n.endsWith('.png')).sort((a, b) => {
          const na = Number((a.match(/(\d+)\.png$/) || [])[1] || 0);
          const nb = Number((b.match(/(\d+)\.png$/) || [])[1] || 0);
          return na - nb;
        });
        if (pngs.length === 0) rep.fail('pdftoppm 没有产出位图');
        for (const [i, name] of pngs.entries()) {
          let out;
          try {
            out = execFileSync('magick',
              [join(dir, name), '-colorspace', 'HSL', '-channel', 'G', '-format', '%[fx:maxima]', 'info:'],
              { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          } catch (e) {
            rep.fail(`magick 读位图失败（第 ${i + 1} 页）：${String(e.stderr || e.message).trim()}`);
            continue;
          }
          const sat = Number(String(out).trim());
          if (!Number.isFinite(sat)) { rep.fail(`magick 输出不是数字（第 ${i + 1} 页）：${out}`); continue; }
          if (satMax === null || sat > satMax) satMax = sat;
          if (sat > COLOR_MAX) {
            rep.fail(`第 ${i + 1} 页有彩色像素（HSL 饱和度最大 ${sat.toFixed(3)} > ${COLOR_MAX}）`);
          }
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  if (one['--suspects'] || one['--hard']) {
    // 一次跑 g3 出两份结构化结果：嫌疑交复核做实，硬项供生产回路消费，finish 复用不再重跑。
    const snap = (p, data) => { if (p) { const a = resolve(p); mkdirSync(dirname(a), { recursive: true }); writeFileSync(a, JSON.stringify(data, null, 2) + '\n'); } };
    snap(one['--suspects'], { gate: 'G3', suspects });
    snap(one['--hard'], { gate: 'G3', hard_fails: hardFails });
  }

  return rep.finish(`${pages === null ? '页数未知' : '页数 ' + pages}` +
    `${satMax === null ? '' : '，饱和度最大 ' + satMax.toFixed(3)}` +
    `${maxPages === null ? '' : '，上限 ' + maxPages}`);
}

// ── plan（2026-12-20）：规划阶段机械嫌疑 ─────────────────────────
// 脚本无权阻断：只把机械可判的结构问题写成嫌疑，交规划复核逐条做实（与 G3 嫌疑同口径）。
// 判不了的（分级合理性 / 呈现匹配 / 图要求是否成立）留给复核判断，不在这里冒充。
function gatePlan(argv) {
  const { one } = parseArgs('plan', argv);
  const bpPath = needOne(one, '--blueprint', 'plan');
  const sumPath = needOne(one, '--summary', 'plan');
  const rep = makeReport('PLAN');
  const bp = readJson(bpPath, 'blueprint', rep);
  const summary = readJson(sumPath, 'summary', rep);
  const suspects = [];
  if (bp && summary) {
    const unitIds = new Set((summary.units || []).map((u) => u.id));
    const topics = Array.isArray(bp.topics) ? bp.topics : [];
    const partitions = Array.isArray(bp.partitions) ? bp.partitions : [];
    const tids = new Set(topics.map((t) => t.id));
    const seen = new Set();
    const covered = new Set();
    for (const t of topics) {
      if (!t || !t.id) continue;
      if (seen.has(t.id)) suspects.push({ kind: '主题重复', word: t.id, line: t.id });
      seen.add(t.id);
      for (const s of Array.isArray(t.sources) ? t.sources : []) {
        covered.add(s);
        if (!unitIds.has(s)) suspects.push({ kind: '引用越界', word: s, line: t.id });
      }
      for (const r of Array.isArray(t.references) ? t.references : []) {
        if (!tids.has(r) || r === t.id) suspects.push({ kind: '引用无效', word: r, line: t.id });
      }
      if (t.needs_answer === true && t.presentation !== 'full') suspects.push({ kind: '必答非完整', word: t.id, line: t.id });
    }
    const owners = new Map();
    for (const p of partitions) {
      if (!p || !p.id) continue;
      for (const u of Array.isArray(p.units) ? p.units : []) {
        covered.add(u);
        if (!unitIds.has(u)) suspects.push({ kind: '分区越界', word: u, line: p.id });
      }
      const pts = Array.isArray(p.topics) ? p.topics : [];
      if (!pts.length) suspects.push({ kind: '分区空', word: p.id, line: p.id });
      for (const tid of pts) {
        if (!tids.has(tid)) suspects.push({ kind: '分区主题缺失', word: tid, line: p.id });
        owners.set(tid, (owners.get(tid) || []).concat(p.id));
      }
    }
    for (const t of topics) {
      if (!t || !t.id) continue;
      const os = owners.get(t.id) || [];
      if (os.length === 0) suspects.push({ kind: '主题未归属', word: t.id, line: t.id });
      if (os.length > 1) suspects.push({ kind: '主题多分区', word: os.join('+'), line: t.id });
    }
    for (const u of unitIds) if (!covered.has(u)) suspects.push({ kind: '未入选单元', word: u, line: '-' });
  } else {
    // 输入不可读也按「嫌疑」呈现、不阻断（退出 0）。
    console.log(`PLAN WARN  输入不可读，嫌疑清单为空（${bpPath} / ${sumPath}）`);
  }
  if (one['--out']) {
    const a = resolve(one['--out']);
    mkdirSync(dirname(a), { recursive: true });
    writeFileSync(a, JSON.stringify({ gate: 'PLAN', suspects }, null, 2) + '\n');
  }
  for (const x of suspects) console.log(`PLAN 嫌疑  ${x.kind}:${x.word ?? '-'}@${x.line ?? '-'}`);
  console.log(`PLAN: ${suspects.length} 条嫌疑（不阻断，交规划复核做实）`);
  return 0;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    process.stdout.write(USAGE + '\n');
    return argv.length === 0 ? 2 : 0;
  }
  const gate = argv[0];
  if (!SPECS[gate]) {
    process.stderr.write(`ob-check: 不认识的子命令：${gate}\n${USAGE}\n`);
    return 2;
  }
  const rest = argv.slice(1);
  if (rest.includes('--help') || rest.includes('-h')) {
    process.stdout.write(USAGE + '\n');
    return 0;
  }
  try {
    if (gate === 'g0') return gate0(rest);
    if (gate === 'g1') return gate1(rest);
    if (gate === 'plan') return gatePlan(rest);
    return gate3(rest);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(`ob-check: ${e.message}\n${USAGE}\n`);
      return 2;
    }
    process.stderr.write(`ob-check: ${(e && e.stack) || e}\n`);
    return 1;
  }
}

process.exitCode = main();
