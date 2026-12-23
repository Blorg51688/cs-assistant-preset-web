// 开卷线「给模型读」的渲染层（2026-12-20 载体整改）：把脚本用的机器 JSON 渲染成 md。
// 判据（用户裁定）：回执＝通讯层（小 JSON、只索引路径，不动）；JSON＝脚本对账的真相（不动）；
// 模型要读的内容＝md（本模块从同一 JSON 确定性派生）。JSON 仍是唯一真相，渲染件只读不回填。
// 改版的源头是 JSON，所以渲染函数只依赖 JSON 的形状；每次 JSON 落盘后由生产侧重新渲染。

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const list = (xs) => (Array.isArray(xs) ? xs : []);

/** 源摘要（规划读）：按文件分组，每单元 id｜标题｜定位｜图数｜强调｜摘录。 */
export function summaryMd(summary) {
  const units = list(summary?.units);
  const out = ['# 源摘要', '', `共 ${units.length} 个单元。`, ''];
  let cur = null;
  for (const u of units) {
    if (u.file !== cur) {
      cur = u.file;
      out.push(`## ${u.file_id || ''}（${u.file || ''}）`, '');
    }
    out.push(`### ${u.id}｜${u.title || ''}`);
    const meta = [];
    if (u.locator) meta.push('定位：' + u.locator);
    if (u.image_count) meta.push('图 ' + u.image_count + ' 张');
    if (list(u.emphasis).length) meta.push('强调：' + u.emphasis.join(' / '));
    if (meta.length) out.push('- ' + meta.join('；'));
    if (u.excerpt) out.push(u.excerpt);
    out.push('');
  }
  return out.join('\n');
}

/** 单元清单（规划复核读）：id｜标题｜文件，紧凑一行一个，用于引用闭合与取舍判断。 */
export function unitListMd(summary) {
  const units = list(summary?.units);
  const out = ['# 单元清单', '', '引用 sources / partitions.units 只能取下列 id。', ''];
  for (const u of units) out.push(`- ${u.id}｜${u.title || ''}｜${u.file_id || ''}`);
  return out.join('\n') + '\n';
}

/** 资料线信号 md（OB-plan 读）：索引模式确定性提取的「考法行＋块级主题表」。
 * 只承载题型/采分点信号与类候选骨架，不是源单元、不进 ingest 单元池。 */
export function resourceSignalsMd(sig) {
  const exam = list(sig?.examLines);
  const blocks = list(sig?.blockRows);
  const out = [
    '# 资料线信号（考法行 + 块级主题表）',
    '',
    '- 来源：' + (sig?.source || ''),
    '- 用途：考法行作知识点卡候选池与动作初稿；块级主题表作类的候选骨架。两者都只是信号，须按三问归一四类动作后才过 h_i；块名/块数不直接继承。',
    '- 硬门禁：本文件里的单元 id 不是正文源单元，禁填进 partitions.units 或 topics.sources（G0 按 ingest.files 核对，填了即 FAIL）。',
    '',
    '## 考法行',
    '',
  ];
  if (!exam.length) out.push('（未提取到考法行）', '');
  let cur = '';
  for (const e of exam) {
    const head = (e.file || '') + (e.section ? '｜' + e.section : '');
    if (head !== cur) { cur = head; out.push('### ' + head, ''); }
    out.push(e.text || '', '');
  }
  out.push('', '## 块级主题表（类候选骨架）', '');
  if (!blocks.length) out.push('（未提取到块级主题表）', '');
  else {
    out.push('来源：' + (sig?.overview || '00-课程全景与主线.md'), '');
    for (const b of blocks) out.push(typeof b === 'string' ? b : (b.text || ''));
  }
  return out.join('\n') + '\n';
}

/** 细目表 md（规划复核/内容复核读）：按分区列主题与字段。blueprint 与 slice 同形。 */
export function blueprintMd(bp) {
  const topics = list(bp?.topics);
  const partitions = list(bp?.partitions);
  const tmap = new Map(topics.map((t) => [t.id, t]));
  const out = ['# 细目表', '', `- 科目：${bp?.course || ''}｜篇幅：${bp?.length_mode || ''}`, `- 主题 ${topics.length} 个｜分区 ${partitions.length} 个`, ''];
  const placed = new Set();
  for (const p of partitions) {
    const ids = list(p.topics);
    out.push(`## 分区 ${p.id}（${ids.length} 主题）`, '');
    if (!ids.length) out.push('（无主题）', '');
    for (const id of ids) {
      const t = tmap.get(id);
      if (!t) { out.push(`### ${id}｜（topics 里没有此主题）`, ''); continue; }
      placed.add(id);
      const flags = [t.priority || '?', t.presentation || '?', t.needs_answer ? '必答' : '非必答'];
      if (t.figure) flags.push('图:' + t.figure);
      out.push(`### ${t.id}｜${t.name || ''}`);
      out.push('- ' + flags.join('｜'));
      if (t.exam_action) out.push('- 考场动作：' + t.exam_action);
      if (list(t.sources).length) out.push('- 源：' + t.sources.join('、'));
      if (list(t.references).length) out.push('- 引用：' + t.references.join('、'));
      out.push('');
    }
  }
  const loose = topics.filter((t) => !placed.has(t.id));
  if (loose.length) {
    out.push('## 未归入任何分区的主题', '');
    for (const t of loose) out.push(`- ${t.id}｜${t.name || ''}｜${t.priority || '?'}`);
  }
  return out.join('\n') + '\n';
}

/** 本区来源 md（编写读）：每个单元的全文，按文件分组。 */
export function sourcesMd(files) {
  const out = ['# 本区来源', ''];
  for (const f of list(files)) {
    out.push(`## 文件 ${f.path || ''}`, '');
    for (const u of list(f.units)) {
      out.push(`### ${u.id}｜${u.title || ''}`);
      if (list(u.images).length) out.push(`（该单元有图 ${u.images.length} 张）`);
      out.push(u.text || '');
      out.push('');
    }
  }
  return out.join('\n') + '\n';
}

/** 记账 md（复核读）：条目 id、行号、主题、优先级、类别、源，便于对照草稿定位。 */
export function internalMd(internal) {
  const items = list(internal?.items);
  const out = ['# 草稿记账（draft internal）', '', `共 ${items.length} 条。`, ''];
  for (const it of items) {
    const line = it.line_start ? `行 ${it.line_start}${it.line_count ? '+' + it.line_count : ''}` : '行 ?';
    out.push(`- ${it.id}｜${line}｜${it.topic}｜${it.priority || ''}｜${it.category || ''}｜源 ${list(it.sources).join(',')}`);
  }
  return out.join('\n') + '\n';
}

/** 候选图 md（编写读）：本区可用源图清单。 */
export function figuresMd(fig) {
  const units = list(fig?.units);
  const out = [`# 候选图（分区 ${fig?.partition || ''}）`, '', `共 ${fig?.count ?? units.length} 张候选。`, ''];
  for (const u of units) {
    if (!list(u.images).length) continue;
    out.push(`## ${u.id}｜${u.title || ''}`);
    for (const im of list(u.images)) {
      out.push(`- ${im.path}（${im.bytes ?? '?'}B${im.w ? '，' + im.w + '×' + im.h : ''}）`);
    }
    out.push('');
  }
  if (list(fig?.blank).length) {
    out.push('## 已剔除（纯黑/纯白）', '');
    for (const b of fig.blank) out.push(`- ${typeof b === 'string' ? b : JSON.stringify(b)}`);
  }
  return out.join('\n') + '\n';
}

/** 术语表 md（编写读）。 */
export function termsMd(terms) {
  const out = ['# 术语', ''];
  for (const [k, v] of Object.entries(terms || {})) out.push(`- ${k}：${v}`);
  return out.join('\n') + '\n';
}

/** 模板 md（编写读）。 */
export function templateMd(template) {
  const out = ['# 条目模板', ''];
  const t = template || {};
  for (const [k, v] of Object.entries(t)) {
    out.push(`## ${k}`, '');
    out.push('```json');
    out.push(JSON.stringify(v));
    out.push('```', '');
  }
  return out.join('\n') + '\n';
}

// CLI：node tools/lib/ob-md.mjs <kind> <in.json> [out.md]   （不给 out 时打到 stdout）
import { isMain } from './is-main.mjs';
if (isMain(import.meta.url)) {
  const [kind, inPath, outPath] = process.argv.slice(2);
  const render = { summary: summaryMd, units: unitListMd, blueprint: blueprintMd, sources: sourcesMd,
    internal: internalMd, figures: figuresMd, terms: termsMd, template: templateMd, signals: resourceSignalsMd }[kind];
  if (!render || !inPath) {
    console.error('用法: node tools/lib/ob-md.mjs <summary|units|blueprint|sources|internal|figures|terms|template|signals> <in.json> [out.md]');
    process.exit(2);
  }
  const md = render(JSON.parse(readFileSync(inPath, 'utf8')));
  if (outPath) { mkdirSync(dirname(outPath), { recursive: true }); writeFileSync(outPath, md); console.log(outPath); }
  else process.stdout.write(md);
}
