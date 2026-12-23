#!/usr/bin/env node
// 开卷线·分区候选图清单：从摄取结果（ingest.json）按分区单元导出「本区可用的源图」清单。
// 用途（2026-12-13 图值迭代）：编写员要按「图值判据」挑图，先得知道本区有哪些图可挑。
// 输出 JSON：{partition, generated_at, units:[{id,title,images:[{path,bytes,w?,h?}]}], count}
//
// 用法：node tools/ob-figures.mjs --ingest <ingest.json> --partition <分区id>
//                     --units <单元id,单元id…> --out <清单.json>
//                     [--from <blueprint.json> --partition-id <id>]   ← 两种取单元的方式
// 退出码：0 成功；1 输入缺失或单元查不到；2 用法错误。
//
// 只读不写源；清单里的 path 是绝对路径（编写员把它填进 entry.figures[].source，装配据此嵌灰度真图）。
// 图质粗筛：平均亮度 <0.06 或 >0.97 的纯黑/纯白图判废，剔出候选、记进顶层 blank[]。
// 「不可灰度打印」筛：见 tools/lib/ob-printable.mjs（剔出候选、记进 unprintable[]）。
// 分区零图时取同文件图池＋摄取标记的未定位图兜底（均标 fallback:true），兜底同样过空白图筛选。
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkPrintable } from './lib/ob-printable.mjs';

const USAGE = '用法: node tools/ob-figures.mjs --ingest <ingest.json> --partition <分区id> ' +
  '--units <id,id…> --out <清单.json>   或   --ingest <ingest.json> --from <blueprint.json> ' +
  '--partition-id <id> --out <清单.json>';

const argv = process.argv.slice(2);
const opts = { units: [] };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--ingest') opts.ingest = argv[++i];
  else if (a === '--partition') opts.partition = argv[++i];
  else if (a === '--partition-id') opts.partitionId = argv[++i];
  else if (a === '--units') opts.units = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  else if (a === '--from') opts.from = argv[++i];
  else if (a === '--out') opts.out = argv[++i];
  else if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
  else { console.error('ob-figures: 未知参数 ' + a + '\n' + USAGE); process.exit(2); }
}
if (!opts.ingest || !opts.out || (!opts.units.length && !(opts.from && opts.partitionId))) {
  console.error('ob-figures: 缺 --ingest/--out 或单元来源\n' + USAGE);
  process.exit(2);
}

function readJson(p, label) {
  try { return JSON.parse(readFileSync(resolve(p), 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { console.error(`ob-figures: 读不到 ${label}：${p}（${e.message}）`); process.exit(1); }
}

const ingest = readJson(opts.ingest, 'ingest.json');
// 单元 → 单元对象（跨文件合并）
const unitById = new Map();
const fileByUnitId = new Map();
for (const f of ingest.files || []) {
  for (const u of f.units || []) { unitById.set(u.id, u); fileByUnitId.set(u.id, f); }
}
function fileIdOf(f) {
  const first = (f.units || [])[0];
  return first ? String(first.id).replace(/-u\d+$/, '') : basename(String(f.path || ''));
}

// 单元集合：显式 --units，或从蓝图分区取 units
let unitIds = opts.units.slice();
if (!unitIds.length && opts.from && opts.partitionId) {
  const bp = readJson(opts.from, 'blueprint.json');
  const part = (bp.partitions || []).find((p) => p.id === opts.partitionId);
  if (!part) { console.error(`ob-figures: 蓝图里没有分区 ${opts.partitionId}`); process.exit(1); }
  unitIds = (part.units || []).slice();
}
const missing = unitIds.filter((id) => !unitById.has(id));
if (missing.length) {
  console.error('ob-figures: 摄取结果里没有这些单元（' + missing.length + ' 个）：' + missing.slice(0, 5).join('、'));
  process.exit(1);
}

// 图质粗筛（2026-12-13 实测）：源里有整张纯黑/纯白的废图（image29 平均亮度 0.011，进成品是块黑砖）。
// 用 magick 取平均亮度，<0.06 或 >0.97 判废；magick 缺失或读不出＝不筛（不阻塞，交给编写员看图判）。
function imageMean(p) {
  try {
    // [0]＝只看首帧：多帧 GIF 会把每帧的 mean 连着输出（"0.5790.496"），
    // Number() 解析成 NaN、废图筛选静默失效（2026-12-13 实测 image28.GIF）。
    const out = execFileSync('magick', ['identify', '-format', '%[fx:mean]', p + '[0]'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 });
    const v = Number(String(out).trim());
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}
const BLANK_MEAN_LO = 0.06;
const BLANK_MEAN_HI = 0.97;

const units = [];
const blank = [];
// 不可灰度打印：判据与校准见 tools/lib/ob-printable.mjs。
const unprintable = [];
const seen = new Set();
let count = 0;

// 主路径与兜底共用一套粗筛：路径失效/零字节剔除，纯黑纯白记账不留作候选。
function addCandidate(p, unit) {
  if (!p || seen.has(p)) return null;
  seen.add(p);
  let bytes = null;
  try { bytes = statSync(p).size; } catch { return null; }
  if (!bytes) return null;
  const mean = imageMean(p);
  if (mean !== null && (mean < BLANK_MEAN_LO || mean > BLANK_MEAN_HI)) {
    blank.push({
      path: p, mean: Number(mean.toFixed(3)), unit: unit.id ?? null,
      ...(unit.fallback ? { fallback: true } : {}),
    });
    return null;
  }
  const pr = checkPrintable(p);
  if (!pr.ok) {
    unprintable.push({
      path: p, big_block: Number((pr.bigBlockFrac ?? 0).toFixed(3)), unit: unit.id ?? null,
      reason: pr.reason,
      ...(unit.fallback ? { fallback: true } : {}),
    });
    return null;
  }
  count++;
  return { path: p, bytes, ...(mean !== null ? { mean: Number(mean.toFixed(3)) } : {}) };
}

for (const id of unitIds) {
  const u = unitById.get(id);
  const f = fileByUnitId.get(id);
  const images = [];
  for (const p of u.images || []) { const c = addCandidate(p, u); if (c) images.push(c); }
  units.push({
    id: u.id, title: u.title ?? null,
    file: f ? f.path : null, file_id: f ? fileIdOf(f) : null,
    text_len: (u.text || '').length, images,
  });
}

// 兜底：分区零图时取同文件图池＋摄取时未定位到段落的图，均标 fallback:true。
// 只列不改判，图值（教学 vs 成品）仍归编写员；空白图同样过滤并记进 blank[]。
if (count === 0 && units.length) {
  const memberFiles = new Set();
  for (const id of unitIds) {
    for (const f of ingest.files || []) {
      if ((f.units || []).some((u) => u.id === id)) { memberFiles.add(f); break }
    }
  }
  for (const f of memberFiles) {
    const fileId = fileIdOf(f);
    for (const u of f.units || []) {
      if (unitIds.includes(u.id)) continue // 分区自己的单元已扫过（无图才走到这）
      const fb = {
        id: u.id, title: u.title ?? null, file: f.path, file_id: fileId,
        text_len: (u.text || '').length, fallback: true, images: [],
      };
      for (const p of u.images || []) { const c = addCandidate(p, fb); if (c) fb.images.push(c); }
      if (fb.images.length) units.push(fb);
    }
    for (const x of f.unlocated_images || []) {
      if (!x || !x.path) continue;
      const fb = {
        id: null, title: '未定位图（' + basename(String(f.path || '')) + '）',
        file: f.path, file_id: fileId, text_len: 0,
        fallback: true, unlocated: true,
        locator: x.locator ?? null, reason: x.reason ?? null, images: [],
      };
      const c = addCandidate(x.path, fb);
      if (c) fb.images.push(c);
      if (fb.images.length) units.push(fb);
    }
  }
}

const out = {
  partition: opts.partition ?? opts.partitionId ?? null,
  generated_at: new Date().toISOString(),
  ingest: resolve(opts.ingest),
  units,
  count,
  blank,
  unprintable,
};
mkdirSync(dirname(resolve(opts.out)), { recursive: true });
writeFileSync(resolve(opts.out), JSON.stringify(out, null, 2) + '\n');
const fallbackUnits = units.filter((u) => u.fallback).length;
console.log('ob-figures: 分区 ' + (out.partition ?? '?') + ' 单元 ' + units.length +
  ' / 候选图 ' + count + (fallbackUnits ? ' / 兜底单元 ' + fallbackUnits + '（分区零图，取同文件图池）' : '') +
  (blank.length ? ' / 废图 ' + blank.length + '（纯黑/纯白，已剔除）' : '') +
  (unprintable.length ? ' / 不可灰度打印 ' + unprintable.length + '（大面积彩底，已剔除）' : '') +
  ' → ' + resolve(opts.out));
