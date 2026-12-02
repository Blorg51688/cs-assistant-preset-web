// 交接回执 · 通用引擎（很少改；规格在 schemas.mjs）
// 职责：按 kind 校验事实 / 渲染回执(JSON) / 校验回执(JSON 或 R2 md) / list / describe。
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { SCHEMAS as RES_SCHEMAS, BANNED_TOKENS, SOFT_BANNED_TOKENS } from './schemas.mjs';
import { HW_SCHEMAS } from './hw-schemas.mjs';

// 两线判据物理分离：引擎共用，规格各自成文件。HW-* 只来自 hw-schemas.mjs，
// 资料线 kind 只来自 schemas.mjs；任一侧改动都不牵连另一侧。
const SCHEMAS = { ...RES_SCHEMAS, ...HW_SCHEMAS };

const RANGE_RE = /^(?:无|none|p?[0-9]+(?:\s*[-–~至]\s*p?[0-9]+)?)$/i;
const ID_MAX = 40;

function isStr(v) { return typeof v === 'string'; }
// 成品目录在收口定稿时改名（复习资料 → 复习资料-<时间戳>），回执里记的仍是改名前的路径。
// 原路径不存在时，按文件名在「<课程>/复习资料*/」下找回唯一同名文件；只放宽路径解析，不放宽任何内容判据。
function resolveRenamedPath(p) {
  if (existsSync(p)) return p;
  try {
    const base = basename(p);
    const course = dirname(dirname(p)); // <课程>/复习资料/xx.md → <课程>
    // 只在该课程恰好一个 复习资料* 目录时兜底；多个并存说明有旧稿残留，按原路径判，宁可判缺也不取错。
    const dirs = readdirSync(course).filter((e) => /^复习资料/.test(e));
    if (dirs.length === 1) {
      const cand = join(course, dirs[0], base);
      if (existsSync(cand)) return cand;
    }
  } catch { /* 读不到就按原路径判 */ }
  return p;
}
function noNL(v) { return !/[\r\n]/.test(v); }

function scanBanned(v) {
  if (typeof v !== 'string') return null;
  for (const t of BANNED_TOKENS) if (v.includes(t)) return t;
  return null;
}
function scanSoftBanned(v) {
  if (typeof v !== 'string') return null;
  for (const t of SOFT_BANNED_TOKENS) if (v.includes(t)) return t;
  return null;
}
function rangeOk(p, allowNone) {
  return RANGE_RE.test(p) || (allowNone && (p === '无' || p === 'none' || p === '-'));
}
/** 显式「无」哨兵：只认单个元素，且不与其他路径混用（混用＝既说没有又要看图，语义不明）。 */
function isNoneOnly(v) {
  return v.length === 1 && (v[0] === '无' || v[0] === 'none' || v[0] === '-');
}

// 校验单个值；返回布尔，违规压入 violations（带字段路径）
function checkValue(spec, v, pathStr, violations) {
  const fail = (msg) => { violations.push(`${pathStr}: ${msg}`); return false; };
  switch (spec.type) {
    case 'id':
      if (!isStr(v) || v.length < 1 || v.length > ID_MAX || !noNL(v)) return fail(`期望 id(1..${ID_MAX} 无换行)`);
      break;
    case 'int':
      if (!Number.isInteger(v)) return fail('期望整数');
      break;
    case 'range':
      if (!isStr(v)) return fail('期望页段 pNN[-pNN] 或 无');
      else {
        const parts = spec.multi ? v.split(/[;；,，]/).map((s) => s.trim()).filter(Boolean) : [v];
        if (parts.length === 0 || !parts.every((p) => rangeOk(p, spec.allowNone))) return fail('期望页段 pNN[-pNN]（多段用；分隔）或 无');
      }
      break;
    case 'enum':
      if (!spec.values.includes(v)) return fail(`期望 ∈ {${spec.values.join('|')}}，得到 ${JSON.stringify(v)}`);
      break;
    case 'text':
      if (!isStr(v) || !noNL(v)) return fail('期望单行文本');
      else if (v.length > (spec.max ?? 200)) return fail(`超长 ${v.length}>${spec.max}`);
      break;
    case 'md':
      if (!isStr(v)) return fail('期望多行文本');
      else if (v.length > (spec.max ?? 4000)) return fail(`超长 ${v.length}>${spec.max}`);
      break;
    case 'path':
      if (!isStr(v) || v.length < 1 || !noNL(v)) return fail(`期望**单个路径串**（形如 "/abs/目录或文件"）；若是一组路径请用 paths 字段`);
      else if (spec.exists && !existsSync(resolveRenamedPath(v))) return fail(`路径不存在: ${v}`);
      break;
    case 'paths':
      if (!Array.isArray(v) || v.length < 1) return fail(`期望非空**路径数组**（形如 ["/abs/a.md","/abs/b.md"]，收到 ${Array.isArray(v) ? '空数组' : typeof v}）`);
      // allowNone：允许 ["无"] 显式声明"本题没有"。空数组仍拒——空数组＝没表态，不是"声明没有"。
      if (spec.allowNone) {
        if (isNoneOnly(v)) break;
        const sentinel = v.find((p) => p === '无' || p === 'none' || p === '-');
        if (sentinel !== undefined) return fail(`「${sentinel}」只能单独出现：说没有就别再列路径，要列路径就去掉「${sentinel}」`);
      }
      for (const [i, p] of v.entries()) {
        if (!isStr(p) || !noNL(p)) { violations.push(`${pathStr}[${i}]: 期望路径串`); }
        else if (spec.exists && !existsSync(resolveRenamedPath(p))) { violations.push(`${pathStr}[${i}]: 路径不存在 ${p}`); }
      }
      break;
    case 'list':
      if (!Array.isArray(v)) return fail('期望字符串数组');
      // allowNone：只允许单个「无」哨兵，且不许与真实条目混用（同 paths 的语义）。
      // 用在 F3-solve.figures 上：图号在裁图之前不存在于盘上，路径式 exists 校验必假。
      if (spec.allowNone && isNoneOnly(v)) break;
      if (spec.allowNone) {
        const sentinel = v.find((p) => p === '无' || p === 'none' || p === '-');
        if (sentinel !== undefined) return fail(`「${sentinel}」只能单独出现：说没有就别再列条目`);
      }
      if (spec.min !== undefined && v.length < spec.min) return fail(`至少 ${spec.min} 项（收到 ${v.length}）`);
      for (const [i, s] of v.entries()) {
        if (!isStr(s) || s.length > (spec.max ?? 80)) violations.push(`${pathStr}[${i}]: 期望短字符串(<=${spec.max ?? 80})`);
        else if (!spec.content) { const hit = scanBanned(s); if (hit) violations.push(`${pathStr}[${i}]: 元数据含禁止指令词 "${hit}"`); }
      }
      break;
    case 'bool':
      if (typeof v !== 'boolean') return fail('期望布尔');
      break;
    case 'rows':
      if (!Array.isArray(v)) {
        const keys = Object.keys(spec.row ?? {}).join(' / ');
        const req = Object.entries(spec.row ?? {}).filter(([, x]) => x.required).map(([k]) => k).join(' / ');
        return fail(`期望**数组行**（形如 [ {"${(Object.keys(spec.row ?? {})[0] ?? 'k')}": …} ]，每行字段 ${keys}，必填 ${req}；收到 ${typeof v}）`);
      }
      else if (v.length < (spec.min ?? 0)) return fail(`行数不足(需>=${spec.min ?? 0}，收到 ${v.length})`);
      else v.forEach((row, i) => checkRow(spec.row, row, `${pathStr}[${i}]`, violations));
      break;
    default:
      return fail(`未知类型 ${spec.type}`);
  }
  // 非 content 的字符串字段做指令防火墙；content 且 softBan 的字段只挡“定输出格式”的多嘴
  if (!spec.content) {
    const hit = scanBanned(v);
    if (hit) violations.push(`${pathStr}: 元数据含禁止指令词 "${hit}"`);
  } else if (spec.softBan) {
    const hit = scanSoftBanned(v);
    if (hit) violations.push(`${pathStr}: 事实字段含“定格式”多嘴词 "${hit}"（做法/格式归接收方 persona，勿写）`);
  }
  return true;
}

function checkRow(rowSpec, row, pathStr, violations) {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) { violations.push(`${pathStr}: 期望对象行`); return; }
  for (const k of Object.keys(row)) if (!(k in rowSpec)) violations.push(`${pathStr}.${k}: 多余字段(该行不允许)`);
  for (const [k, spec] of Object.entries(rowSpec)) {
    if (row[k] === undefined) { if (spec.required) violations.push(`${pathStr}.${k}: 必填缺失`); continue; }
    checkValue(spec, row[k], `${pathStr}.${k}`, violations);
    if (spec.required && typeof row[k] === 'string' && !row[k].trim()) violations.push(`${pathStr}.${k}: 必填但为空`);
  }
}

// strict=true 时额外执行 `requiredWhen`（条件必填）。
//   · emit / emitBatch → strict=true：**新写的**回执必须满足，缺了直接拒收。
//   · check           → strict=false：只校验老判据，**不把历史回执追溯判 FAIL**。
// 为什么必须分开（2026-11-24 审计 P1 实测）：check 与 emit 共用本函数，加了 requiredWhen 之后
// 6 课 47 份 F4-verify 里有 32 份当场 check FAIL——而协调开工第一件事就是 `check` 入站回执。
// 「新规则从今天起」与「旧回执继续有效」是两个不同的断言，不能共用一个开关。
// 回执结构版本。**加必填 / 改字段语义** → +1 并在 docs/handoff-receipts.md §8 记迁移（本文件 §6.1 第 4 条）。
// 2026-11-24：F4-verify 的 phase 与 product_sha（预审轮）改为必填 → 2。
// 2026-11-24：R-grade 加 dims（requiredOnEmit）→ 3。
export const SCHEMA_VERSION = 3;

export function validateFacts(kind, facts, { strict = false } = {}) {
  const schema = SCHEMAS[kind];
  if (!schema) return [`未知 kind: ${kind}`];
  if (schema.mode !== 'fill') return [`kind ${kind} 为 validate 模式，请用 check 校验 md`];
  const fields = schema.fields;
  const violations = [];
  if (typeof facts !== 'object' || facts === null || Array.isArray(facts)) return ['facts 必须是对象'];
  // 条件必填：字段可声明 requiredWhen:{field,equals}，仅当 facts[field]===equals 时才必填（strict 下生效）。
  // 无 requiredWhen 的字段行为逐字不变（既有 kind 零影响）。
  // 三种必填语义，各管一件事，别混：
  //   required          —— 任何时侯都必填（check 也管，老回执会红，改动前先想清楚）。
  //   requiredWhen      —— 条件必填，**只在 strict（emit）生效**：新回执守新规，老回执不追溯。
  //   requiredOnEmit    —— 无条件必填，但**只在 strict（emit）生效**：用来给「新加的字段」上必填，
  //                        而不至于把历史回执一夜判红（2026-11-24 实测：直接 required:true 让
  //                        6 课 32 份历史 F4 当场 check FAIL，协调开工第一件事就是 check 入站回执）。
  const effRequired = (spec) =>
    spec.required === true ||
    (strict && spec.requiredOnEmit === true) ||
    (strict && spec.requiredWhen !== undefined && facts[spec.requiredWhen.field] === spec.requiredWhen.equals);
  for (const k of Object.keys(facts)) if (!(k in fields)) violations.push(`${k}: 多余字段（${kind} 不允许）`);
  for (const [k, spec] of Object.entries(fields)) {
    if (facts[k] === undefined) { if (effRequired(spec)) violations.push(`${k}: 必填缺失`); continue; }
    checkValue(spec, facts[k], k, violations);
    // 必填字符串字段留空（空白串）等于没填——只查"字段存在"会放过它。
    if (effRequired(spec) && typeof facts[k] === 'string' && !facts[k].trim()) violations.push(`${k}: 必填但为空`);
  }
  return violations;
}

// 创建回执（fill）。返回 {ok, violations, out}
export function emit(kind, facts, { key, out, force = false, reason = '' } = {}) {
  const schema = SCHEMAS[kind];
  if (!schema) return { ok: false, violations: [`未知 kind: ${kind}`] };
  if (schema.mode !== 'fill') return { ok: false, violations: [`${kind} 为 validate 模式：请按模板写 md 后跑 check ${kind} <path>`] };
  if (!key) return { ok: false, violations: ['缺少 --key'] };
  const violations = validateFacts(kind, facts, { strict: true });
  if (violations.length && !force) return { ok: false, violations };
  if (!violations.length && force) return { ok: false, violations: ['无违规却用 --force：force 只用于强行放行真实违规；本回执无需 force，去掉 --force 重跑'] };
  if (violations.length && force && !reason) return { ok: false, violations: [...violations, '强制放行必须给 --reason'] };
  const receipt = {
    kind, schema: SCHEMA_VERSION, from: schema.from, to: schema.to, key,
    created_at: new Date().toISOString(),
    forced: force === true,
    ...(force ? { force_reason: reason, violations } : {}),
    facts,
  };
  // 防覆盖护栏：目标已存在且是**另一次填写**（created_at 不同）时拒写。
  // 事故来源：并发会话按旧 key 取名，直接覆盖了一份历史回执，engine 无备份、不可恢复。
  // 重发同一份回执（同 key、同秒级 created_at 不现实）一律要显式 --force，或换 out 名。
  if (existsSync(out)) {
    let prev = null;
    let parsed = true;
    try { prev = JSON.parse(readFileSync(out, 'utf8')); } catch { parsed = false; }
    if (!parsed) {
      return {
        ok: false,
        violations: [
          `目标已存在但不是可解析的回执（可能半写/截断），拒写以免吃掉现场：${out}`,
          '先备份该文件或换一个新的 out 名（推荐，out 名应由回执 key 推导）',
        ],
      };
    }
    // 判「是不是同一份回执」：同 kind + 同 key = 同一份的更新（如工人改完答案重发 HW-answer），放行；
    // kind/key 不同 = 两个不同回执撞了同一个文件名（真实事故形态），拒写。
    const sameReceipt = prev && prev.kind === receipt.kind && prev.key === receipt.key;
    if (prev && prev.created_at && !sameReceipt) {
      return {
        ok: false,
        violations: [
          `目标已存在另一份回执（${prev.kind}/${prev.key} created_at=${prev.created_at}），拒写以免覆盖：${out}`,
          '换一个新的 out 名（推荐，out 名应由回执 key 推导），或确认要覆盖时加 --force',
        ],
      };
    }
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', 'utf8');
  if (force) appendFileSync(join(dirname(out), '_force.log'), `${receipt.created_at} kind=${kind} key=${key} reason=${reason} violations=${violations.length}\n`, 'utf8');
  return { ok: true, out };
}

// R2 模板校验（简答用「答题要点」代替「答题步骤」；一单元多题用 `## 题 <号>` 分块，每块内分节重来）
const R2_ORDER = SCHEMAS['R2-solve'].sections;
function parseR2Sections(lines) {
  const secs = []; let cur = null;
  for (const l of lines) {
    const m = l.match(/^##\s+(.+?)\s*$/);
    if (m) { cur = { name: m[1].replace(/[（(][^）)]*[）)]\s*$/, '').trim(), body: [] }; secs.push(cur); }
    else if (cur) cur.body.push(l);
  }
  return secs;
}
function checkR2Block(secs, label, violations) {
  const names = secs.map((s) => s.name);
  for (const n of names) if (!R2_ORDER.includes(n)) violations.push(`${label}未知分节「${n}」（只允许 ${R2_ORDER.join('/')}）`);
  for (const req of ['题干', '综合思路', '答案']) {
    const s = secs.find((x) => x.name === req);
    if (!s) violations.push(`${label}缺分节「${req}」`);
    else if (!s.body.join('\n').trim()) violations.push(`${label}分节「${req}」为空`);
  }
  const hasStep = names.includes('答题步骤'), hasPoint = names.includes('答题要点');
  if (!hasStep && !hasPoint) violations.push(`${label}缺「答题步骤」或「答题要点」分节`);
  const idx = R2_ORDER.map((n) => names.indexOf(n)).filter((i) => i >= 0);
  for (let i = 1; i < idx.length; i++) if (idx[i] < idx[i - 1]) { violations.push(`${label}分节顺序错（题干→综合思路→答题步骤/要点→答案→易错）`); break; }
  if (hasStep) {
    const step = secs.find((x) => x.name === '答题步骤');
    let seenStep = false;
    for (const l of step.body) {
      if (/^\s*\d+\.\s+\S/.test(l)) {
        seenStep = true;
        if (/(为什么|因为|依据是|我们|注：|思路)/.test(l)) violations.push(`${label}答题步骤主行混入教学词（主行只写考试可照抄的步骤，讲解放缩进引用）`);
        continue;
      }
      if (l.includes('↳')) violations.push(`${label}用「↳」假缩进——讲解应改为缩进引用（以 > 开头）`);
    }
    if (!seenStep) violations.push(`${label}答题步骤无编号步骤行（N. …）`);
  }
  if (hasPoint) {
    const p = secs.find((x) => x.name === '答题要点');
    if (!/^\s*[-*•]\s+\S/m.test(p.body.join('\n'))) violations.push(`${label}答题要点需至少一条要点（- …）`);
  }
}
function validateR2(md) {
  const violations = [];
  const lines = md.split('\n');
  const isComment = (l) => /^\s*<!--/.test(l) || /-->\s*$/.test(l);
  const first = lines.find((l) => l.trim().length && !isComment(l));
  if (!first || !first.trim().startsWith('# 解题回执')) violations.push('首行须为「# 解题回执 · 块<B> 单元<U>」（HTML 注释行不计入首行）');
  for (const t of ['[缺:', '[源:', '[待补充]']) if (md.includes(t)) violations.push(`成品出现过程痕迹「${t}」`);
  const marks = [];
  lines.forEach((l, i) => { if (/^\s*##\s*题\s+/.test(l)) marks.push(i); });
  const blocks = [];
  if (marks.length === 0) blocks.push({ label: '', lines });
  else for (let k = 0; k < marks.length; k++) {
    const s = marks[k], e = k + 1 < marks.length ? marks[k + 1] : lines.length;
    blocks.push({ label: `[${lines[s].trim()}] `, lines: lines.slice(s + 1, e) });
  }
  for (const b of blocks) {
    const secs = parseR2Sections(b.lines);
    // 过程字样（校验/复算/命令）只在「答案/答题步骤/答题要点」正文里扫；题干/综合思路允许业务术语
    const scanBody = secs.filter((s) => ['答案', '答题步骤', '答题要点'].includes(s.name)).map((s) => s.body.join('\n')).join('\n');
    for (const t of ['校验', '复算', '命令']) if (scanBody.includes(t)) violations.push(`${b.label}成品出现禁用字样「${t}」`);
    checkR2Block(secs, b.label, violations);
  }
  return violations;
}

// 校验回执。返回 {status:'PASS'|'FAIL'|'FORCED', violations, forced}
// 批量 emit：逐条走同一校验；任一条失败则整体 ok=false（失败项不写盘）。
// 存在意义：把「批量」这条唯一的手写动机堵掉（实测协调为省事手写 20 条回执、绕过校验，返工 8 次）。
export function emitBatch(items, { force = false, reason = '' } = {}) {
  const results = []; const fails = [];
  for (const it of Array.isArray(items) ? items : []) {
    const out = String(it.out || '');
    const key = it.key || out.split('/').pop().replace(/\.json$/i, '');
    const r = emit(it.kind, it.facts, { key, out, force, reason });
    results.push({ out, key, ok: r.ok, violations: r.violations || [] });
    if (!r.ok) fails.push({ key, kind: it.kind, out, violations: r.violations });
  }
  return { ok: fails.length === 0, results, fails };
}

export function check(kind, file) {
  const schema = SCHEMAS[kind];
  if (!schema) return { status: 'FAIL', violations: [`未知 kind: ${kind}`] };
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (e) { return { status: 'FAIL', violations: [`读不到回执: ${file}`] }; }
  if (schema.mode === 'validate') {
    const v = validateR2(raw);
    return { status: v.length ? 'FAIL' : 'PASS', violations: v, forced: false };
  }
  let obj;
  try { obj = JSON.parse(raw); } catch { return { status: 'FAIL', violations: ['回执不是合法 JSON'] }; }
  const violations = [];
  if (obj.kind !== kind) violations.push(`回执 kind=${obj.kind} 与请求 ${kind} 不符`);
  // 手写扁平 JSON（缺 facts 信封）曾让 3 个角色各自诊断 5 次：`validateFacts({})` 只会报「每项必填缺失」，
  // 看起来像"字段名不对"或"工具读取有缺陷"。这里直接点明信封问题，并给出它实际带的键名。
  if (obj.facts === undefined || typeof obj.facts !== 'object' || obj.facts === null) {
    const shown = Object.keys(obj).filter((k) => !['kind', 'schema', 'from', 'to', 'key', 'created_at', 'forced'].includes(k));
    violations.push(`回执缺 facts 信封（本文件是扁平 JSON，把事实直接放在顶层）：应形如 {kind,schema,from,to,key,created_at,facts:{…}}；用 emit 生成，勿手写。顶层键=${shown.slice(0, 8).join(',') || '无'}`);
    return { status: 'FAIL', violations, forced: obj.forced === true };
  }
  violations.push(...validateFacts(kind, obj.facts));
  const forced = obj.forced === true;
  if (forced) return { status: 'FORCED', violations, forced: true };
  return { status: violations.length ? 'FAIL' : 'PASS', violations, forced };
}

export function listKinds() {
  return Object.keys(SCHEMAS);
}

export function describe(kind) {
  const s = SCHEMAS[kind];
  if (!s) return `未知 kind: ${kind}\n可用: ${listKinds().join(', ')}`;
  const lines = [`kind=${kind}  ${s.from}→${s.to}  mode=${s.mode}`];
  if (s.mode === 'fill') {
    for (const [k, f] of Object.entries(s.fields)) {
      const req = f.required ? '必填'
        : (f.requiredWhen ? `（${f.requiredWhen.field}=${f.requiredWhen.equals} 时必填）` : '可选');
      const c = f.content ? ' [content]' : '';
      let t = f.type + (f.values ? `{${f.values.join('|')}}` : '') + (f.max ? `(${f.max})` : '') + (f.exists ? ' exists' : '');
      if (f.allowNone) t += ' |["无"]';
      lines.push(`  - ${k}: ${t} ${req}${c}`);
    }
  } else {
    lines.push(`  模式=模板校验（md 分节：${R2_ORDER.join(' → ')}）`);
  }
  return lines.join('\n');
}
