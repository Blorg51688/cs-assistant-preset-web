// 开卷生产的文件与回执操作。协调与叶子共用，无开发侧依赖。
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { check, emit } from '../handoff/engine.mjs';
import { OB_ARTIFACTS } from '../handoff/ob-schemas.mjs';

export function requireThat(ok, reason) { if (!ok) throw new Error(reason); }
export const json = p => JSON.parse(fs.readFileSync(p, 'utf8'));
export const sha = data => createHash('sha256').update(data).digest('hex');
export const digest = p => sha(fs.readFileSync(p));
export function save(p, data) {
  fs.mkdirSync(dirname(p), {recursive:true});
  const tmp = p + '.' + randomUUID();
  fs.writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, p);
  return p;
}
export function run(name, ...args) {
  try {
    return execFileSync(process.execPath, [join(import.meta.dirname, '..', 'ob-' + name + '.mjs'), ...args],
      {encoding:'utf8', stdio:['ignore','pipe','pipe'], maxBuffer:16*1024*1024}).trim();
  } catch(e) { throw new Error(name + ' exit=' + e.status + ' ' + (e.stdout || '') + (e.stderr || e.message)); }
}
export function receipt(kind, file) {
  const r = check(kind, file);
  requireThat(r.status === 'PASS', kind + ' ' + r.status + ' ' + r.violations.join(' / '));
  return json(file);
}
export function sign(kind, facts, key, out) {
  const result = emit(kind, facts, {key, out});
  requireThat(result.ok, kind + ' ' + result.violations?.join(' / '));
  return receipt(kind, out);
}
// 由生产者签出时绑定实际交付的内容，避免同路径换稿后复用旧判定。
export function resultKey(task, facts) {
  // 产物字段名统一取自 OB_ARTIFACTS（审计 P1：原先这里与 ob-production 各抄一份）。
  const artifacts = Object.values(OB_ARTIFACTS).flat();
  const files = artifacts.map((k) => facts[k]).filter(Boolean);
  return sha(JSON.stringify([task.key, facts, files.map(digest)]));
}
export function fileIndex(paths) {
  return Object.fromEntries([...new Set(paths)].map(p => [p, digest(p)]));
}
export function unchanged(index) {
  for (const [p, hash] of Object.entries(index)) requireThat(digest(p) === hash, '版本已变 ' + p);
}
export const unique = xs => [...new Set(xs)];
export const hasAnswer = t => t.needs_answer || t.presentation === 'full';
// 嫌疑稳定键（叶子做实与 production 对账同一口径，一处改两处生效）。
export const suspectKey = s => s.kind + ':' + (s.word ?? '-') + '@' + (s.line ?? s.pdf_line ?? s.draft_line ?? '-');
export const figureFiles = items => items.flatMap(e => (e.figures || []).map(g => g.source).filter(p => !p.startsWith('速描')));
