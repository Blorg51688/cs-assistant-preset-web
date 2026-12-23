// 开卷线内容口径：装配去重、G1 账实与已确认细目表解析共用一处。
// 不解释内容、不替人裁决；只把可机械比较的部分规范化。

const norm = (v) => String(v === undefined || v === null ? '' : v)
  .normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const SEP = '\u0000';
const UNIT = '\u0001';
const ROW = '\u0002';

function tableKey(t) {
  if (!Array.isArray(t)) return '';
  return t.map((row) => Array.isArray(row)
    ? row.map(norm).join(UNIT)
    : norm(row)).join(ROW);
}

function sectionsKey(sections) {
  if (!Array.isArray(sections)) return '';
  return sections.map((s) => [
    norm(s && s.name), norm(s && s.text), tableKey(s && s.table),
  ].join(UNIT)).join(ROW);
}

function figuresKey(figures) {
  if (!Array.isArray(figures)) return '';
  return figures.map((g) => [
    norm(g && g.id), norm(g && g.source), norm(g && g.note),
  ].join(UNIT)).join(ROW);
}

function formulasKey(formulas) {
  if (!Array.isArray(formulas)) return '';
  return formulas.map((f) => norm(f)).join(ROW);
}

// 渲染内容一致＝同一主题、同一正文、同一图表节与公式；sources 不参与，
// 但丢弃记账会单独带 sources，避免同源信息丢失。
export function contentKey(e) {
  return [norm(e && e.topic), norm(e && e.text), tableKey(e && e.table),
    sectionsKey(e && e.sections), figuresKey(e && e.figures), formulasKey(e && e.formulas)].join(SEP);
}

// 账实核对＝渲染内容＋类别＋溯源；internal.items 与 entries 必须逐字段对上。
export function accountKey(e) {
  const src = Array.isArray(e && e.sources) ? e.sources.slice().sort() : [];
  return [contentKey(e), norm(e && e.category), src.map(norm).join(UNIT)].join(SEP);
}

function cells(line) {
  return String(line).trim().replace(/^\|/, '').replace(/\|$/, '')
    .split('|').map((s) => s.trim());
}
const isSepRow = (cs) => cs.length > 0 && cs.every((c) => /^:?-{2,}:?$/.test(c));
const pick = (cs, names) => {
  const i = cs.findIndex((c) => names.some((n) => n.test(c)));
  return i < 0 ? -1 : i;
};

const TOPIC_COLS = {
  id: [/^id$/i, /编号/, /主题号/],
  name: [/^主题名?$/, /名称/],
  priority: [/优先级/, /级别/],
  answer: [/需成品级答案/, /成品级答案/, /需答案/],
};
const PART_COLS = {
  id: [/^分区$/, /^区$/, /partition/i],
  topics: [/^主题$/, /涉及主题/, /主题清单/],
};
function findHeader(lines, cols) {
  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*\|/.test(lines[i])) continue;
    const cs = cells(lines[i]);
    const map = {};
    let ok = true;
    for (const [k, names] of Object.entries(cols)) {
      map[k] = pick(cs, names);
      if (map[k] < 0) { ok = false; break; }
    }
    if (ok) return { i, map };
  }
  return null;
}
function tableRows(lines, start) {
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!/^\s*\|/.test(lines[i])) break;
    const cs = cells(lines[i]);
    if (isSepRow(cs)) continue;
    out.push(cs);
  }
  return out;
}
function truthy(v) {
  return /^(是|需要|yes|true|1|✓|√)$/i.test(String(v).trim());
}
function parseIds(s) {
  return [...String(s).matchAll(/[A-Za-z]{1,3}\d+/g)].map((m) => m[0]);
}

// 旧中文已确认表：标题、主题表、分区表、人工批注段。只认结构化表，
// 批注原文不改也不执行；无法机械比较的字段逐条记明。
export function parseConfirmedBlueprint(text) {
  const raw = String(text).replace(/^\uFEFF/, '');
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data = JSON.parse(trimmed);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('顶层不是对象');
      return { data, notes: [], format: 'JSON' };
    } catch (e) {
      return { data: null, notes: ['无法比较：已确认表不是合法 JSON（' + e.message + '）'], format: 'JSON' };
    }
  }

  const lines = raw.split(/\r?\n/);
  const notes = [];
  const data = { _format: '旧中文 Markdown', _unavailable: {} };
  const heading = lines.find((l) => /^#\s+\S/.test(l));
  if (heading) {
    const course = heading.replace(/^#\s+/, '').split(/[·•（(]/)[0].trim();
    if (course) data.course = course;
  }
  const mode = /模式[：:]\s*(standard|single-sheet)/i.exec(raw);
  if (mode) data.length_mode = mode[1];
  else data._unavailable.length_mode = true;

  const th = findHeader(lines, TOPIC_COLS);
  if (!th) {
    data._unavailable.topics = true;
    notes.push('无法比较：旧表没有可识别的主题表（需含 ID、主题、优先级列）');
  } else {
    const topics = [];
    let noAnswer = false;
    for (const cs of tableRows(lines, th.i)) {
      const id = (cs[th.map.id] || '').trim();
      if (!id) continue;
      const name = (cs[th.map.name] || '').trim();
      const priority = (cs[th.map.priority] || '').trim();
      const t = { id, name, priority };
      if (th.map.answer >= 0) t.needs_answer = truthy(cs[th.map.answer]);
      else noAnswer = true;
      topics.push(t);
    }
    if (!topics.length) { data._unavailable.topics = true; notes.push('无法比较：旧表主题表没有数据行'); }
    else data.topics = topics;
    // 旧表只给「源单元数」，没有任何源单元 ID；按 ID 对照不可用。
    data._unavailable.sources = true;
    notes.push('无法比较主题 sources：旧表只给源单元数，没有源单元 ID');
    if (noAnswer) {
      data._unavailable.needs_answer = true;
      notes.push('无法比较 needs_answer：旧表没有成品级答案列');
    }
  }

  const ph = findHeader(lines, PART_COLS);
  data._unavailable.partition_units = true; // 旧表只给源单元数，不给 ID
  if (!ph) {
    data._unavailable.partitions = true;
    notes.push('无法比较分区：旧表没有可识别的分区表');
  } else {
    const partitions = [];
    for (const cs of tableRows(lines, ph.i)) {
      const id = (cs[ph.map.id] || '').trim();
      if (!id) continue;
      partitions.push({ id, topics: parseIds(cs[ph.map.topics] || '') });
    }
    if (partitions.length) data.partitions = partitions;
    else { data._unavailable.partitions = true; notes.push('无法比较分区：旧表分区表没有数据行'); }
  }

  const noteStart = lines.findIndex((l) => /^##\s*用户审定要点/.test(l));
  if (noteStart >= 0) {
    const annotated = [];
    for (let i = noteStart + 1; i < lines.length && !/^##\s/.test(lines[i]); i += 1) {
      if (/^[-*]\s/.test(lines[i]) && parseIds(lines[i]).length) annotated.push(lines[i].trim());
    }
    data._annotations = annotated;
    if (annotated.length) notes.push('人工批注 ' + annotated.length + ' 条仅记录，不自动覆盖表格判定');
  }
  if (data._unavailable.topics && data._unavailable.partitions && !data.course && !data.length_mode) {
    return { data: null, notes: ['无法比较：已确认表既不是 JSON，也没有可识别的课程标题/主题表/分区表'], format: '旧中文 Markdown' };
  }
  data._notes = notes;
  return { data, notes, format: '旧中文 Markdown' };
}
