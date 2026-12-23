#!/usr/bin/env node
// cs-lessons 编号唯一性 + 索引↔分片标题对应检查（机械，debug-free）。
// 事故：同一事故档案里两次出现重复编号（L144 撞两次、L146/L147/L148 与并发会话再撞一次），
// 外部按编号引用会指向两条不同教训。约定：`### L<n> <标题>` 在根档与所有分片中全局唯一；
// 根档索引块（LESSON-INDEX）的每行 `L<n> | <标题> | entries/<线>.md` 与分片标题一一对应。
// 旧布局（全部 L 号在根档、无分片、无索引块）按原样通过，不破坏按 L 号 backlink。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const BEGIN = '<!-- LESSON-INDEX:BEGIN -->';
const END = '<!-- LESSON-INDEX:END -->';

function parseArgs(argv) {
  let root = process.cwd(), lessonsDir = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root' || a === '--lessons-dir') {
      const v = argv[++i];
      if (!v) { console.error('check-lesson-ids: ' + a + ' 缺值'); process.exit(1); }
      if (a === '--root') root = resolve(v); else lessonsDir = resolve(v);
    } else {
      console.error('check-lesson-ids: 未知参数 ' + a); process.exit(1);
    }
  }
  return { lessonsDir: lessonsDir || join(root, 'skills/cs-lessons') };
}

const { lessonsDir } = parseArgs(process.argv.slice(2));
const rootFile = join(lessonsDir, 'SKILL.md');
if (!existsSync(rootFile)) { console.error('check-lesson-ids: 缺根档 ' + rootFile); process.exit(1); }
const rootText = readFileSync(rootFile, 'utf8');
const entriesDir = join(lessonsDir, 'entries');
const shards = existsSync(entriesDir)
  ? readdirSync(entriesDir).filter(f => f.endsWith('.md')).sort()
      .map(f => ({ rel: 'entries/' + f, text: readFileSync(join(entriesDir, f), 'utf8') }))
  : [];

const seen = new Map();
const dup = [];
const shardHeadings = [];
let max = 0;
function scan(text, label, collect) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^### (L(\d+))\s+(.*)$/);
    if (!m) continue;
    const id = m[1], num = Number(m[2]), title = m[3].trim();
    if (seen.has(id)) dup.push('第 ' + (i + 1) + ' 行 ' + id + ' 与 ' + seen.get(id) + ' 重复');
    else seen.set(id, label + ':' + (i + 1));
    if (num > max) max = num;
    if (collect) collect.push({ id, num, title, shard: label });
  }
}
scan(rootText, 'SKILL.md', null);
for (const s of shards) scan(s.text, s.rel, shardHeadings);

if (dup.length) { console.error('check-lesson-ids: 编号重复\n - ' + dup.join('\n - ')); process.exit(1); }

const errors = [];
const bi = rootText.indexOf(BEGIN);
const ei = rootText.indexOf(END);
if (bi !== -1) {
  if (ei === -1 || ei < bi) {
    errors.push('索引块缺 ' + END);
  } else {
    const index = [];
    for (const raw of rootText.slice(bi + BEGIN.length, ei).split('\n')) {
      const t = raw.trim();
      if (!t) continue;
      const m = t.match(/^L(\d+) \| (.+) \| (.+)$/);
      if (!m) { errors.push('索引行格式错误：' + t); continue; }
      index.push({ id: 'L' + m[1], num: Number(m[1]), title: m[2].trim(), shard: m[3].trim() });
    }
    if (index.length !== new Set(index.map(x => x.id)).size) errors.push('索引块内 L 号重复');
    const keyOf = x => x.id + '|' + x.title + '|' + x.shard;
    const idxKeys = new Set(index.map(keyOf));
    const shardKeys = new Set(shardHeadings.map(keyOf));
    for (const x of shardHeadings) if (!idxKeys.has(keyOf(x))) errors.push('分片标题无索引条目：' + x.id + ' ' + x.title + ' ' + x.shard);
    for (const x of index) if (!shardKeys.has(keyOf(x))) errors.push('索引条目无分片标题：' + x.id + ' ' + x.title + ' ' + x.shard);
  }
} else if (shards.length) {
  errors.push('存在分片但根档无索引块');
}

if (errors.length) { console.error('check-lesson-ids: 索引↔分片不一致\n - ' + errors.join('\n - ')); process.exit(1); }
console.log('check-lesson-ids: ' + seen.size + ' 条编号唯一（最大 L' + max + '），分片标题 ' + shardHeadings.length + ' 条');
