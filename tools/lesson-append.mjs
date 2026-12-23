#!/usr/bin/env node
// 带锁的教训追加命令：一次调用完成「取锁 → 扫根档与全部分片算全局 max(L) → 发 L(max+1)
// → 写本线分片（必要时建分片）→ 更新根档机器索引块 → finally 释放锁」。
// 替代 L192 的人肉协议「改 lessons 前先 grep 当前最大编号」，消除并发撞号根因。
import { readFileSync, writeFileSync, openSync, closeSync, unlinkSync, existsSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';

const LINES = ['作业线', '资料线', '开卷线', '开发线'];
const BEGIN = '<!-- LESSON-INDEX:BEGIN -->';
const END = '<!-- LESSON-INDEX:END -->';

function die(msg) { console.error('lesson-append: ' + msg); process.exit(1); }
function nap(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
         p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + process.pid;
}
function flatten(rel) { return rel.split(/[\\/]/).join('_'); }

function parseArgs(argv) {
  const o = { line: null, title: null, body: null, bodyFile: null,
              root: process.cwd(), lessonsDir: null, backup: true, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['--line', '--title', '--body', '--body-file', '--root', '--lessons-dir'].includes(a)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) die(a + ' 缺值');
      if (a === '--line') o.line = v;
      else if (a === '--title') o.title = v;
      else if (a === '--body') o.body = v;
      else if (a === '--body-file') o.bodyFile = v;
      else if (a === '--root') o.root = resolve(v);
      else o.lessonsDir = resolve(v);
    } else if (a === '--backup') o.backup = true;
    else if (a === '--no-backup') o.backup = false;
    else if (a === '--force') o.force = true;
    else die('未知参数 ' + a);
  }
  if (!LINES.includes(o.line)) die('--line 必须是 ' + LINES.join('/') + ' 之一');
  if (!o.title || !o.title.trim()) die('--title 不能为空');
  if (o.body === null && o.bodyFile === null) die('需给 --body 或 --body-file');
  if (o.body !== null && o.bodyFile !== null) die('--body 与 --body-file 只能给一个');
  if (o.bodyFile !== null && !existsSync(o.bodyFile)) die('正文文件不存在：' + o.bodyFile);
  return o;
}

const o = parseArgs(process.argv.slice(2));
const lessonsDir = o.lessonsDir || join(o.root, 'skills/cs-lessons');
const rootFile = join(lessonsDir, 'SKILL.md');
const entriesDir = join(lessonsDir, 'entries');
const shardRel = 'skills/cs-lessons/entries/' + o.line + '.md';
const shardPath = join(entriesDir, o.line + '.md');
const lockPath = join(lessonsDir, '.append.lock');
if (!existsSync(rootFile)) die('缺根档 ' + rootFile);

function acquireLock() {
  for (let attempt = 0; attempt < 200; attempt++) {
    let fd;
    try { fd = openSync(lockPath, 'wx'); }
    catch (e) {
      if (e.code !== 'EEXIST') die('取锁失败：' + e.message);
      let info = null;
      try { info = JSON.parse(readFileSync(lockPath, 'utf8')); } catch {}
      const pid = info && Number(info.pid);
      if (pid > 0 && alive(pid)) {
        die('锁被活进程占用（pid ' + pid + '，' + lockPath + '）；活锁不得强抢');
      }
      // 仅无主/陈旧锁（pid 已退出或锁内容损坏）可回收；--force 不覆盖活进程锁
      try { unlinkSync(lockPath); } catch {}
      nap(20);
      continue;
    }
    writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    closeSync(fd);
    return;
  }
  die('取锁超时');
}

function scanNumbers(text) {
  const found = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^### (L(\d+))\s+(.*)$/);
    if (m) found.push({ id: m[1], num: Number(m[2]) });
  }
  return found;
}

let locked = false;
try {
  acquireLock();
  locked = true;

  const all = scanNumbers(readFileSync(rootFile, 'utf8'));
  if (existsSync(entriesDir)) {
    for (const f of readdirSync(entriesDir).sort()) {
      if (!f.endsWith('.md')) continue;
      all.push(...scanNumbers(readFileSync(join(entriesDir, f), 'utf8')));
    }
  }
  const max = all.reduce((m, x) => Math.max(m, x.num), 0);
  const next = max + 1;
  const title = o.title.trim();
  const body = o.bodyFile !== null ? readFileSync(o.bodyFile, 'utf8').replace(/\s+$/, '') : o.body;

  if (!existsSync(shardPath)) {
    mkdirSync(entriesDir, { recursive: true });
    writeFileSync(shardPath,
      '---\n' +
      'name: cs-lessons-entries-' + o.line + '\n' +
      'description: cs-lessons ' + o.line + ' 线教训分片；由 tools/lesson-append.mjs 机器维护，勿手工改 L 号；跨线规则只在根档单源维护，不复制进分片。\n' +
      '---\n\n' +
      '# ' + o.line + ' 线教训分片\n\n');
  }

  // 每次调用都给两个被写文件各留一份扁平名备份；新分片先建骨架再备份，故回滚点是「追加前」而非「建骨架前」。
  if (o.backup) {
    const ts = stamp();
    mkdirSync(join(o.root, '.scratch', 'backup'), { recursive: true });
    copyFileSync(rootFile, join(o.root, '.scratch', 'backup', flatten('skills/cs-lessons/SKILL.md') + '.' + ts));
    copyFileSync(shardPath, join(o.root, '.scratch', 'backup', flatten(shardRel) + '.' + ts));
  }
  let shardText = readFileSync(shardPath, 'utf8');
  if (shardText && !shardText.endsWith('\n')) shardText += '\n';
  shardText += '\n### L' + next + ' ' + title + '\n\n' + body + '\n';
  writeFileSync(shardPath, shardText);

  let rootText = readFileSync(rootFile, 'utf8');
  const lineOut = 'L' + next + ' | ' + title + ' | entries/' + o.line + '.md';
  const bi = rootText.indexOf(BEGIN), ei = rootText.indexOf(END);
  if (bi !== -1 && ei !== -1 && ei > bi) {
    const block = rootText.slice(bi + BEGIN.length, ei).replace(/\s+$/, '');
    rootText = rootText.slice(0, bi + BEGIN.length) + '\n' +
      (block ? block + '\n' : '') + lineOut + '\n' + rootText.slice(ei);
  } else {
    const block = '\n' + BEGIN + '\n' + lineOut + '\n' + END + '\n';
    if (rootText.includes('## 解析阶段')) rootText = rootText.replace('## 解析阶段', block + '\n## 解析阶段');
    else rootText = rootText.trimEnd() + '\n' + block;
  }
  writeFileSync(rootFile, rootText);

  console.log('lesson-append: 分配 L' + next + ' → ' + shardRel + '（' + title + '）');
} finally {
  if (locked) { try { unlinkSync(lockPath); } catch {} }
}
