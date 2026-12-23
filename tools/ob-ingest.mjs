#!/usr/bin/env node
// 开卷线源摄取：pptx/docx/txt/md → ingest.json（零依赖，只用 node 内置模块）。
// 用法：node tools/ob-ingest.mjs --src <文件|目录> [--src ...] --out ingest.json [--workdir 提取图目录] [--summary 摘要.json]
// 契约（与 ob-check.mjs 共用，字段名不得改）：
//   {"generated_at":"ISO","src_root":"/abs|[/abs,…]","files":[{"path":"/abs/f.pptx","kind":"pptx|docx|txt|md",
//     "units":[{"id":"ch2-u1","title":"…","text":"…","images":["/abs/图/x.png"],
//       "locator":"docx:p3","emphasis":[…],"paragraphs":[…]}]}],
//     "unconvertible":["/abs/图/x.emf"]}]}
// 单元切分：pptx 按页；docx 按标题样式；txt 按标题行/空行。id = <slug>-u<n>，slug 取文件名去扩展名、
// 非字母数字换 -、小写、中文保留。图只抽到 <workdir>/图/（不给 --workdir 就不抽，images 为空）。
// DOCX 图按所在段落入单元；未引用的孤儿图进同文件 unlocated_images，不再全挂首单元。
// EMF/WMF 抽出后批量转 PNG（soffice 一次外呼；转不动者记进顶层 unconvertible 清单，不阻塞）。
// --summary 只出精简规划摘要（文件/单元 ID、标题、缩略文本、强调、定位、图数）；全文仍在 --out，笔记提纲全文另传。
// 退出码：0 成功；1 读取/解析失败或没有可摄取的源；2 用法错误。

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname, resolve, basename, extname, posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';

const USAGE = '用法: node tools/ob-ingest.mjs --src <文件|目录（递归）> [--src ...] --out ingest.json [--workdir 提取图目录] [--summary 摘要.json]';
const KINDS = new Map([['.pptx', 'pptx'], ['.docx', 'docx'], ['.txt', 'txt'], ['.md', 'md']]);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.emf', '.wmf']);

function die(msg, code = 1) {
  console.error('ob-ingest: ' + msg);
  process.exit(code);
}

// ---------- 极简 zip 读取（中央目录 + stored/deflate） ----------
function readZip(buf) {
  let eocd = -1;
  const floor = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip（找不到中央目录结尾）');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('暂不支持 ZIP64');
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 中央目录损坏');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('暂不支持 ZIP64');
    }
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    entries.push({ name, flags, method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    entries,
    read(entry) {
      if (entry.flags & 1) throw new Error('不支持加密的 zip 条目：' + entry.name);
      if (buf.readUInt32LE(entry.localOffset) !== 0x04034b50) throw new Error('zip 本地头损坏：' + entry.name);
      const nameLen = buf.readUInt16LE(entry.localOffset + 26);
      const extraLen = buf.readUInt16LE(entry.localOffset + 28);
      const start = entry.localOffset + 30 + nameLen + extraLen;
      const data = buf.subarray(start, start + entry.compSize);
      if (entry.method === 0) return data;
      if (entry.method === 8) return inflateRawSync(data);
      throw new Error('不支持的 zip 压缩方式 ' + entry.method + '：' + entry.name);
    },
  };
}

const XML_ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decodeXml(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
    }
    return Object.prototype.hasOwnProperty.call(XML_ENT, e) ? XML_ENT[e] : m;
  });
}

// ---------- DOCX 关系 / 强调辅助 ----------
function xmlAttr(tag, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = tag.match(new RegExp('(?:^|\\s)' + esc + '\\s*=\\s*"([^"]*)"'));
  return m ? decodeXml(m[1]) : '';
}
function isOn(v) { return v !== '' && !/^(?:0|false|off)$/i.test(v); }
function isRedColor(v) {
  if (!v) return false;
  if (/^(?:ff0000|f00|red)$/i.test(v)) return true;
  const m = v.match(/^([0-9a-f]{6})$/i);
  if (!m) return false;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return r >= 0x90 && r > g + 0x30 && r > b + 0x30 && g <= 0x90 && b <= 0x90;
}
function runKinds(rPr) {
  const kinds = [];
  if (!rPr) return kinds;
  const tagRe = /<w:(?:color|b|bCs|i|iCs|u|highlight|rStyle)\b[^>]*>/g;
  let m;
  while ((m = tagRe.exec(rPr))) {
    const tag = m[0];
    const name = (tag.match(/<w:([A-Za-z]+)/) || [])[1] || '';
    const val = xmlAttr(tag, 'w:val');
    if (name === 'color' && isRedColor(val)) kinds.push('red');
    else if (name === 'rStyle' && /emphasis|strong|强调/i.test(val)) kinds.push('emphasis');
    else if (name === 'highlight' && val && !/^(?:none|default)$/i.test(val)) kinds.push('highlight');
    else if ((name === 'b' || name === 'bCs') && (val === '' || isOn(val))) kinds.push('bold');
    else if ((name === 'i' || name === 'iCs') && (val === '' || isOn(val))) kinds.push('italic');
    else if (name === 'u' && val && !/^none$/i.test(val)) kinds.push('underline');
  }
  return [...new Set(kinds)];
}
function resolveRelTarget(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  return posix.normalize(posix.join(posix.dirname(base), target));
}
function docxRelMap(zip) {
  const map = new Map();
  const entry = zip.entries.find((e) => e.name === 'word/_rels/document.xml.rels');
  if (!entry) return map;
  const xml = zip.read(entry).toString('utf8');
  const re = /<Relationship\b[^>]*>/g;
  let m;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    const id = xmlAttr(tag, 'Id');
    const target = xmlAttr(tag, 'Target');
    if (!id || !target || /\bTargetMode="External"/i.test(tag)) continue;
    const type = xmlAttr(tag, 'Type');
    if (type && !/\/image$/i.test(type) && !/\/media\//i.test(target)) continue;
    const resolved = resolveRelTarget('word/document.xml', target);
    const candidates = [resolved];
    try {
      const decoded = decodeURIComponent(resolved);
      if (decoded !== resolved) candidates.push(decoded);
    } catch { /* 非法转义按原样 */ }
    const hit = candidates.find((n) => zip.entries.some((e) => e.name === n));
    if (hit) map.set(id, hit);
  }
  return map;
}
function locatorOf(paras) {
  if (!paras.length) return null;
  const first = paras[0].locator;
  const last = paras[paras.length - 1].locator;
  return first === last ? first : first + '–' + String(last).replace(/^docx:/, '');
}
function emphasisOf(paras) {
  const out = [];
  let offset = 0;
  for (const p of paras || []) {
    for (const e of p.emphasis || []) {
      out.push({
        kind: e.kind, text: e.text,
        start: e.start + offset, end: e.end + offset, locator: p.locator,
      });
    }
    offset += String(p.text || '').length + 1; // 段落间以一个换行拼接
  }
  return out;
}

// ---------- 文本清洗 ----------
function cleanText(s) {
  return String(s)
    .replace(/\r\n?/g, '\n')
    .split('\n').map((l) => l.replace(/[ \t\u00a0]+$/, '')).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function firstLine(s) {
  const line = s.split('\n').map((l) => l.trim()).find(Boolean);
  return line || '';
}

// ---------- pptx ----------
function collectPptxParagraphs(xml) {
  const paras = [];
  const pRe = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g;
  let m;
  while ((m = pRe.exec(xml))) {
    const inner = m[1];
    let text = '';
    const tok = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:(br|tab)\b[^>]*\/>|<a:(br|tab)\b[^>]*>[\s\S]*?<\/a:\3>/g;
    let k;
    while ((k = tok.exec(inner))) {
      if (k[1] !== undefined) text += decodeXml(k[1]);
      else if ((k[2] || k[3]) === 'br') text += '\n';
      else text += '\t';
    }
    paras.push(text);
  }
  if (!paras.length) {
    const all = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
    let t;
    while ((t = all.exec(xml))) paras.push(decodeXml(t[1]));
  }
  return paras;
}

function slideNumber(name) {
  const m = name.match(/ppt\/slides\/slide(\d+)\.xml$/i);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

function pptxSlideImages(zip, slideName) {
  const relName = slideName.replace(/slides\/(slide\d+\.xml)$/i, 'slides/_rels/$1.rels');
  const rel = zip.entries.find((e) => e.name === relName);
  if (!rel) return [];
  const xml = zip.read(rel).toString('utf8');
  const out = [];
  const re = /<Relationship\b[^>]*>/g;
  let m;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    const type = (tag.match(/\bType="([^"]*)"/) || [])[1] || '';
    if (!/\/image$/i.test(type)) continue;
    const target = (tag.match(/\bTarget="([^"]*)"/) || [])[1];
    if (!target || /\bTargetMode="External"/i.test(tag)) continue;
    let resolved;
    if (target.startsWith('/')) resolved = target.slice(1);
    else resolved = posix.normalize(posix.join(posix.dirname(slideName), target));
    // rel 里的 Target 是 URI 转义过的，zip 条目名是原文
    const candidates = [resolved];
    try {
      const decoded = decodeURIComponent(resolved);
      if (decoded !== resolved) candidates.push(decoded);
    } catch { /* 非法转义就按原样找 */ }
    const hit = candidates.find((n) => zip.entries.some((e) => e.name === n));
    if (hit) out.push(hit);
  }
  return out;
}

function parsePptx(file, zip) {
  const slideNames = zip.entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => slideNumber(a) - slideNumber(b) || a.localeCompare(b));
  if (!slideNames.length) throw new Error('pptx 里没有幻灯片（' + file + '）');
  const blocks = [];
  for (const name of slideNames) {
    const xml = zip.read(zip.entries.find((e) => e.name === name)).toString('utf8');
    const paras = collectPptxParagraphs(xml).map((p) => p.replace(/[ \t]+$/gm, ''));
    const text = cleanText(paras.join('\n'));
    const head = firstLine(text);
    blocks.push({
      title: head && [...head].length <= 60 ? head : null,
      text,
      images: pptxSlideImages(zip, name),
    });
  }
  const media = zip.entries.filter((e) => /^ppt\/media\/[^/]+$/i.test(e.name));
  return { blocks, media };
}

// ---------- docx ----------
function collectDocxParagraphs(xml, relMap) {
  const out = [];
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let m;
  let index = 0;
  while ((m = pRe.exec(xml))) {
    index += 1;
    const inner = m[1];
    let text = '';
    const emphasis = [];
    const runRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
    let r;
    let sawRun = false;
    while ((r = runRe.exec(inner))) {
      sawRun = true;
      const run = r[1];
      const rPr = (run.match(/<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/) || [''])[0];
      const kinds = runKinds(rPr);
      let runText = '';
      const tok = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g;
      let k;
      while ((k = tok.exec(run))) {
        if (k[1] !== undefined) runText += decodeXml(k[1]);
        else if (k[2] === 'tab') runText += '\t';
        else runText += '\n';
      }
      if (!runText) continue;
      const start = text.length;
      text += runText;
      if (kinds.length) emphasis.push({ kind: kinds.join('+'), text: runText, start, end: text.length });
    }
    if (!sawRun) {
      const tok = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g;
      let k;
      while ((k = tok.exec(inner))) {
        if (k[1] !== undefined) text += decodeXml(k[1]);
        else if (k[2] === 'tab') text += '\t';
        else text += '\n';
      }
    }
    const images = [];
    const unresolved = [];
    const imgRe = /<a:blip\b[^>]*>|<v:imagedata\b[^>]*>/g;
    let im;
    while ((im = imgRe.exec(inner))) {
      const tag = im[0];
      const rid = xmlAttr(tag, 'r:embed') || xmlAttr(tag, 'r:link') || xmlAttr(tag, 'r:id') ||
        xmlAttr(tag, 'embed') || xmlAttr(tag, 'id');
      if (!rid) continue;
      const hit = relMap.get(rid);
      if (!hit) { if (!unresolved.includes(rid)) unresolved.push(rid); continue; }
      if (!images.includes(hit)) images.push(hit);
    }
    const style = (inner.match(/<w:pStyle\b[^>]*\bw:val="([^"]*)"/) || [])[1] || '';
    const outline = (inner.match(/<w:outlineLvl\b[^>]*\bw:val="([^"]*)"/) || [])[1];
    const heading = /^(?:heading|title|标题|大纲)/i.test(style) ||
      (outline !== undefined && Number(outline) <= 2);
    out.push({
      index,
      locator: 'docx:p' + index,
      text: text.replace(/[ \t]+$/g, ''),
      heading,
      numbered: /<w:numPr\b/.test(inner),
      images,
      unresolved,
      emphasis,
    });
  }
  return out;
}

function parseDocx(file, zip) {
  const doc = zip.entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new Error('docx 里没有 word/document.xml（' + file + '）');
  const relMap = docxRelMap(zip);
  const paras = collectDocxParagraphs(zip.read(doc).toString('utf8'), relMap);
  // 首标题前的图段并入首个标题单元：不新增单元，保住既有 <slug>-u<n> 稳定 ID。
  const firstHeading = paras.findIndex((p) => p.heading && p.text.trim());
  const body = firstHeading > 0 ? paras.slice(firstHeading) : paras;
  const prelude = firstHeading > 0 ? paras.slice(0, firstHeading) : [];
  const blocks = [];
  let cur = null;
  for (const p of body) {
    if (p.heading && p.text.trim()) {
      if (cur) blocks.push(cur);
      cur = { title: p.text.trim(), lines: [p.text], paragraphs: [p] };
    } else {
      if (!cur) cur = { title: null, lines: [], paragraphs: [] };
      cur.lines.push(p.text);
      cur.paragraphs.push(p);
    }
  }
  if (cur) blocks.push(cur);
  if (prelude.length && blocks.length) {
    const b = blocks[0];
    b.paragraphs = prelude.concat(b.paragraphs);
    b.lines = prelude.map((p) => p.text).concat(b.lines);
  }
  // 没有标题样式时，退化为按空行切块；纯图段不因无文本被当空行丢掉。
  let raw;
  if (firstHeading === -1) {
    const chunks = [];
    let acc = [];
    for (const p of paras) {
      if (!p.text.trim() && !p.images.length) {
        if (acc.length) { chunks.push(acc); acc = []; }
      } else acc.push(p);
    }
    if (acc.length) chunks.push(acc);
    raw = chunks.map((ps) => ({ title: null, lines: ps.map((p) => p.text), paragraphs: ps }));
  } else {
    raw = blocks;
  }
  raw = raw.map((b) => {
    const ps = b.paragraphs || [];
    const images = [];
    for (const p of ps) for (const ref of p.images) if (!images.includes(ref)) images.push(ref);
    return {
      title: b.title,
      text: cleanText((b.lines || ps.map((p) => p.text)).join('\n')),
      images,
      paragraphs: ps,
      locator: locatorOf(ps),
      emphasis: emphasisOf(ps),
    };
  }).filter((b) => b.text || b.images.length);
  const unresolved = [...new Set(paras.flatMap((p) => p.unresolved || []))];
  const media = zip.entries.filter((e) => /^word\/media\/[^/]+$/i.test(e.name));
  return { blocks: raw, media, unresolved };
}

// ---------- txt ----------
function isTextHeading(line, nextLine) {
  const t = line.trim();
  if (!t) return false;
  if (/^#{1,6}\s+/.test(t)) return true;
  const short = [...t].length <= 30 &&
    !/[。！？；：，、.!?;:,]$/.test(t) &&
    !/^[-*+•·>]/.test(t);
  if (!short) return false;
  const numbered = /^(?:第[0-9一二三四五六七八九十百]+[章节讲部篇]|Chapter\s+\d+|\d+(?:\.\d+)*[、.．]\s*\S)/i.test(t);
  return numbered || nextLine === '';
}

function headingTitle(line) {
  return line.trim().replace(/^#{1,6}\s+/, '');
}

function parseTxt(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const hasHeading = lines.some((l, i) => isTextHeading(l, lines[i + 1]));
  if (hasHeading) {
    const blocks = [];
    let cur = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (isTextHeading(line, lines[i + 1])) {
        if (cur) blocks.push(cur);
        cur = { title: headingTitle(line), lines: [headingTitle(line)] };
      } else {
        if (!cur) cur = { title: null, lines: [] };
        cur.lines.push(line);
      }
    }
    if (cur) blocks.push(cur);
    return blocks.map((b) => ({ title: b.title, text: cleanText(b.lines.join('\n')), images: [] }))
      .filter((b) => b.text);
  }
  return text.replace(/\r\n?/g, '\n').split(/\n{2,}/)
    .map((chunk) => ({ title: null, text: cleanText(chunk), images: [] }))
    .filter((b) => b.text);
}

// ---------- markdown ----------
// md 单元按 #/##/### 标题切；图 ![alt](rel) 按 md 所在目录解析成绝对路径（就地引用、不重抽不复制）。
// 远程图（http/data）跳过；图片语法从正文字剔除，图仍记在 unit.images。
function parseMd(text, mdPath) {
  const mdDir = dirname(mdPath);
  const IMG_RE = /!\[[^\n]*?\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = null;
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const isHead = !inFence && /^#{1,3}\s+\S/.test(line);
    if (isHead) {
      if (cur) blocks.push(cur);
      cur = { title: line.replace(/^#{1,3}\s+/, '').trim(), lines: [] };
    } else {
      if (!cur) cur = { title: null, lines: [] };
      cur.lines.push(line);
    }
  }
  if (cur) blocks.push(cur);
  const out = [];
  for (const b of blocks) {
    const raw = b.lines.join('\n');
    const images = [];
    let m;
    IMG_RE.lastIndex = 0;
    while ((m = IMG_RE.exec(raw))) {
      const ref = m[1];
      if (/^[a-z]+:\/\//i.test(ref) || ref.startsWith('data:')) continue;
      const abs = resolve(mdDir, ref);
      if (!images.includes(abs)) images.push(abs);
    }
    IMG_RE.lastIndex = 0;
    const textOnly = cleanText(raw.replace(IMG_RE, ''));
    if (!textOnly && !images.length) continue;
    out.push({ title: b.title, text: textOnly, images, ...(b.title ? { locator: 'md:' + b.title } : {}) });
  }
  return out;
}

// ---------- slug / 单元 ----------
function slugify(file) {
  const base = basename(file, extname(file));
  const s = base.normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'unit';
}

function buildUnits(blocks, slug, displayName, usedSlugs) {
  let s = slug;
  if (usedSlugs.has(s)) {
    let n = 2;
    while (usedSlugs.has(s + '-' + n)) n++;
    s = s + '-' + n;
  }
  usedSlugs.add(s);
  const total = blocks.length;
  return blocks.map((b, i) => ({
    id: s + '-u' + (i + 1),
    title: b.title || displayName + ' · ' + (i + 1) + '/' + total,
    text: b.text,
    images: b.images || [],
    ...(b.locator ? { locator: b.locator } : {}),
    ...(b.emphasis && b.emphasis.length ? { emphasis: b.emphasis } : {}),
    ...(b.paragraphs ? { paragraphs: b.paragraphs } : {}),
  }));
}

function excerptWithMarks(text, emphasis, max = 120) {
  const raw = String(text || '');
  const end = Math.min(raw.length, max);
  let out = '';
  let pos = 0;
  for (const e of emphasis || []) {
    if (e.start >= end) break;
    const s = Math.max(pos, e.start);
    const t = Math.min(end, e.end);
    if (s >= t) continue;
    out += raw.slice(pos, s);
    const label = String(e.kind || '').includes('red') ? '红' : '强调';
    out += '【' + label + '】' + raw.slice(s, t) + '【/' + label + '】';
    pos = t;
  }
  out += raw.slice(pos, end);
  return out.replace(/\n+/g, ' ').trim() + (raw.length > end ? '…' : '');
}

// 规划摘要只给可定位的轻量索引；笔记提纲全文另传，--out 保留全文。
function buildSummaryDoc(outFiles, srcAbs, fullPath) {
  return {
    generated_at: new Date().toISOString(),
    src_root: srcAbs,
    full_text: false,
    full_text_in: fullPath,
    units: outFiles.flatMap((f) => (f.units || []).map((u) => ({
      file: f.path,
      file_id: String(u.id).replace(/-u\d+$/, ''),
      id: u.id,
      title: u.title ?? null,
      locator: u.locator ?? null,
      excerpt: excerptWithMarks(u.text, u.emphasis),
      emphasis: (u.emphasis || []).slice(0, 20)
        .map((e) => ({ kind: e.kind, text: e.text, locator: e.locator ?? null })),
      image_count: (u.images || []).length,
    }))),
  };
}

// ---------- 主流程 ----------
const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--src') (opts.srcs ||= []).push(argv[++i]);
  else if (a === '--out') opts.out = argv[++i];
  else if (a === '--workdir') opts.workdir = argv[++i];
  else if (a === '--summary') opts.summary = argv[++i];
  else if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0); }
  else die('未知参数：' + a + '\n' + USAGE, 2);
}
if (!opts.srcs || !opts.srcs.length || !opts.out) die('缺少 --src 或 --out\n' + USAGE, 2);

const srcAbsList = opts.srcs.map((s) => resolve(s));

const files = [];
function walk(dir) {
  const entries = readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (e.name.startsWith('~$')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.isFile() && KINDS.has(extname(e.name).toLowerCase())) files.push(p);
  }
}
for (const one of srcAbsList) {
  let st;
  try { st = statSync(one); } catch { die('源路径不存在：' + one); }
  if (st.isDirectory()) walk(one);
  else if (KINDS.has(extname(one).toLowerCase())) files.push(one);
  else die('不支持的源文件类型（只收 .pptx/.docx/.txt/.md）：' + one);
}
const srcAbs = srcAbsList.length === 1 ? srcAbsList[0] : srcAbsList;

if (!files.length) die('没有可摄取的源文件（.pptx/.docx/.txt/.md）：' + srcAbsList.join(', '));

const workdir = opts.workdir ? resolve(opts.workdir) : null;
const imageDir = workdir ? join(workdir, '图') : null;
const usedSlugs = new Set();
const usedImageNames = new Set();
const outFiles = [];
let skippedImages = 0;

function extractImage(slug, entry, zip, name) {
  const ext = extname(name).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return null;
  if (!imageDir) { skippedImages++; return null; }
  let target = slug + '-' + basename(name);
  if (usedImageNames.has(target)) {
    let n = 2;
    while (usedImageNames.has(slug + '-' + n + '-' + basename(name))) n++;
    target = slug + '-' + n + '-' + basename(name);
  }
  usedImageNames.add(target);
  mkdirSync(imageDir, { recursive: true });
  const abs = join(imageDir, target);
  writeFileSync(abs, zip.read(entry));
  return abs;
}

const VECTOR_EXT = new Set(['.emf', '.wmf']);

// EMF/WMF → PNG：soffice 一次批量外呼（每图一进程太慢）。全部失败/缺 soffice = 原样保留，
// 记 unconvertible；部分成功按产物清单记账。对 pptx 图窗体.emf 最稳。
function convertVectorsToPng(paths) {
  if (!paths.length) return { converted: new Map(), unconvertible: [] };
  const outDir = dirname(paths[0]);
  try {
    execFileSync('soffice', ['--headless', '--convert-to', 'png', '--outdir', outDir, ...paths],
      { timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { /* soffice 缺失或整体失败：全部进 unconvertible */ }
  const pngNames = new Map();
  for (const p of paths) {
    const png = p.slice(0, p.length - extname(p).length) + '.png';
    let ok = false;
    try { ok = statSync(png).isFile() && statSync(png).size > 0; } catch { ok = false; }
    if (ok) {
      pngNames.set(p, png);
      try { rmSync(p, { force: true }); } catch { /* 原件删不掉就留着，不影响 */ }
    }
  }
  return { converted: pngNames, unconvertible: paths.filter((p) => !pngNames.has(p)) };
}

const failed = [];
for (const file of files) {
  const kind = KINDS.get(extname(file).toLowerCase());
  const slug = slugify(file);
  const displayName = basename(file, extname(file));
  try {
    const buf = readFileSync(file);
    let blocks, media, zip, unresolved = [];
    if (kind === 'txt') {
      blocks = parseTxt(buf.toString('utf8'));
      media = [];
    } else if (kind === 'md') {
      blocks = parseMd(buf.toString('utf8'), file);
      media = [];
    } else {
      zip = readZip(buf);
      if (kind === 'pptx') ({ blocks, media } = parsePptx(file, zip));
      else ({ blocks, media, unresolved } = parseDocx(file, zip));
    }
    if (!blocks.length) throw new Error('没有解析出任何文本单元');
    const imagePaths = new Map();
    for (const entry of media) {
      const p = extractImage(slug, entry, zip, entry.name);
      if (p) imagePaths.set(entry.name, p);
    }
    if (kind === 'docx') {
      // DOCX：图跟着所在段落走；孤儿图只记账，不再全挂首单元。
      const located = new Set();
      for (const b of blocks) {
        const own = [];
        for (const ref of b.images || []) {
          const img = imagePaths.get(ref);
          if (img && !own.includes(img)) own.push(img);
          if (img) located.add(ref);
        }
        b.images = own;
        for (const p of b.paragraphs || []) {
          p.images = (p.images || []).map((ref) => imagePaths.get(ref)).filter(Boolean);
        }
      }
      const unlocatedImages = [];
      for (const [name, img] of imagePaths) {
        if (!located.has(name)) unlocatedImages.push({ path: img, locator: null, reason: '未定位到段落（docx）' });
      }
      const units = buildUnits(blocks, slug, displayName, usedSlugs);
      outFiles.push({
        path: file, kind, units,
        ...(unlocatedImages.length ? { unlocated_images: unlocatedImages } : {}),
        ...(unresolved.length ? { unlocated_refs: unresolved } : {}),
      });
    } else if (kind === 'md') {
      // md：图已是绝对路径（就地引用），不重抽不复制，直接建单元。
      const units = buildUnits(blocks, slug, displayName, usedSlugs);
      outFiles.push({ path: file, kind, units });
    } else {
      // pptx/无引用素材沿用旧兜底：母版/页脚图挂首单元，.id 与旧产物一致。
      const leftovers = [...imagePaths.keys()];
      for (const b of blocks) {
        const own = [];
        for (const ref of b.images) {
          const p = imagePaths.get(ref);
          if (p && !own.includes(p)) own.push(p);
          const idx = leftovers.indexOf(ref);
          if (idx >= 0) leftovers.splice(idx, 1);
        }
        b.images = own;
      }
      if (leftovers.length) {
        blocks[0].images.push(...leftovers.map((n) => imagePaths.get(n)).filter(Boolean));
      }
      const units = buildUnits(blocks, slug, displayName, usedSlugs);
      outFiles.push({ path: file, kind, units });
    }
  } catch (err) {
    failed.push(file + ': ' + (err && err.message ? err.message : String(err)));
  }
}
if (failed.length) die('源摄取失败（' + failed.length + ' 个文件）：\n - ' + failed.join('\n - '));

// 矢量图转位图（EMF/WMF → PNG）：整轮一次批量，产物路径回写进单元图、段落图与未定位图。
let unconvertible = [];
{
  const vectorPaths = [];
  const note = (p) => { if (p && VECTOR_EXT.has(extname(p).toLowerCase())) vectorPaths.push(p); };
  for (const f of outFiles) {
    for (const u of f.units || []) {
      for (const p of u.images || []) note(p);
      for (const para of u.paragraphs || []) for (const p of para.images || []) note(p);
    }
    for (const x of f.unlocated_images || []) note(x.path);
  }
  if (vectorPaths.length) {
    const { converted, unconvertible: unconv } = convertVectorsToPng([...new Set(vectorPaths)]);
    unconvertible = unconv;
    if (converted.size) {
      const remap = (p) => converted.get(p) ?? p;
      for (const f of outFiles) {
        for (const u of f.units || []) {
          u.images = (u.images || []).map(remap);
          for (const para of u.paragraphs || []) para.images = (para.images || []).map(remap);
        }
        for (const x of f.unlocated_images || []) if (x.path) x.path = remap(x.path);
      }
    }
  }
}

outFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
const fullPath = resolve(opts.out);
const doc = {
  generated_at: new Date().toISOString(),
  src_root: srcAbs,
  files: outFiles,
};
if (unconvertible.length) doc.unconvertible = unconvertible;
mkdirSync(dirname(fullPath), { recursive: true });
writeFileSync(fullPath, JSON.stringify(doc, null, 2) + '\n');
if (opts.summary) {
  const summaryPath = resolve(opts.summary);
  mkdirSync(dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, JSON.stringify(buildSummaryDoc(outFiles, srcAbs, fullPath), null, 2) + '\n');
}

if (skippedImages) console.error('ob-ingest: 未给 --workdir，' + skippedImages + ' 个图未抽取（images 为空）');
if (unconvertible.length) console.error('ob-ingest: ' + unconvertible.length + ' 个 EMF/WMF 转换失败（已记 unconvertible）：\n - ' + unconvertible.join('\n - '));
const unitCount = outFiles.reduce((n, f) => n + f.units.length, 0);
const imageCount = outFiles.reduce((n, f) => n + f.units.reduce((m, u) => m + u.images.length, 0) +
  (f.unlocated_images || []).length, 0);
console.log('ob-ingest: 文件 ' + outFiles.length + ' / 单元 ' + unitCount + ' / 图 ' + imageCount +
  ' → ' + fullPath);
if (opts.summary) console.log('ob-ingest: 精简规划摘要 → ' + resolve(opts.summary) + '（全文仍在 ' + fullPath + '）');
