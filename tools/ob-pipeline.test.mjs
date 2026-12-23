// 开卷线摄取/装配脚本（ob-ingest / ob-assemble）回归自测：零依赖，不联网。
// 夹具在 mktemp 目录里用 node:zlib 现场生成最小 pptx/docx（真 zip），再跑两条 CLI。
// 覆盖：pptx 按页抽文本/抽图、docx 按标题样式切分与段落图绑定/红字强调/段号、txt 切分、id 稳定、
//       优先级排序、同主题去重、single-sheet 从 P3→P2 裁剪且 P1 不丢、超预算报错不写输出、
//       非法条目一次列全并退出 1；精简规划摘要、未定位图兜底与空白图过滤。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const T = mkdtempSync(join(tmpdir(), 'ob-pipe-'));
let pass = 0;
const fails = [];
const ok = (name, cond) => { if (cond) pass++; else fails.push(name); };

function run(script, args, cwd, env) {
  const r = spawnSync(process.execPath, [join(here, script), ...args], {
    cwd, encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  return { code: r.status ?? 1, out: String(r.stdout || ''), err: String(r.stderr || '') };
}

// ---------- 最小 zip 写手（stored/deflate 都能读，这里统一 deflate） ----------
function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const comp = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    lh.writeUInt16LE(8, 8);      // deflate
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([ch, name]));
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, cd, eocd]);
}

const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/package/2006/relationships';

function slide(paras) {
  const body = paras.map((p) => '<a:p><a:r><a:t>' + p + '</a:t></a:r></a:p>').join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<p:sld xmlns:a="' + A + '" xmlns:p="' + P + '"><p:cSld><p:spTree><p:sp><p:txBody>' +
    body + '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>';
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');

function docxPara(text, style) {
  const pPr = style ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : '';
  return '<w:p>' + pPr + '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
}

const SRC = join(T, 'src');
mkdirSync(join(SRC, '子目录'), { recursive: true });

// pptx：两页，第 1 页引用一张图
writeFileSync(join(SRC, '人机交互 第1讲.pptx'), makeZip([
  { name: '[Content_Types].xml', data: '<Types/>' },
  { name: 'ppt/slides/slide1.xml', data: slide(['第一章 人机交互', '菲兹定律：T = a + b log2(1 + D/W)']) },
  { name: 'ppt/slides/slide2.xml', data: slide(['第二章 评估方法', '可用性测试至少需要 5 名用户。']) },
  { name: 'ppt/slides/_rels/slide1.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="' + R + '">' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>' +
      '</Relationships>' },
  { name: 'ppt/media/image1.png', data: PNG },
]));

// docx 放在子目录（验证递归）：Title + Heading1 + Heading2
writeFileSync(join(SRC, '子目录', '讲义.docx'), makeZip([
  { name: '[Content_Types].xml', data: '<Types/>' },
  { name: 'word/document.xml', data: '<?xml version="1.0"?><w:document xmlns:w="' + W + '"><w:body>' +
      docxPara('人机交互讲义', 'Title') +
      docxPara('第一章 概述', 'Heading1') +
      docxPara('人机交互研究人与计算机之间的交互。') +
      docxPara('它包括输入、输出与反馈。') +
      docxPara('1.1 历史', 'Heading2') +
      docxPara('从命令行界面发展到图形界面。') +
      '</w:body></w:document>' },
  { name: 'word/media/image9.png', data: PNG },
]));

writeFileSync(join(SRC, '复习提纲.txt'),
  '# 第一章 人机交互\n定义：人与计算机之间的交互。\n\n# 第二章 评估\n评估方法分为启发式评估与可用性测试。\n');
writeFileSync(join(SRC, '无标题.txt'),
  '第一段内容没有标题行但句子完整。\n第二行同属一段。\n\n第二段内容。\n');

const WORK = join(T, 'work');
const ING = join(T, 'ingest.json');
const ing = run('ob-ingest.mjs', ['--src', SRC, '--out', ING, '--workdir', WORK], T);
ok('ob-ingest 正常退出', ing.code === 0);
ok('ob-ingest 输出提示', /文件 4 \/ 单元 9 \/ 图 2/.test(ing.out));
const data = JSON.parse(readFileSync(ING, 'utf8'));
ok('contract: generated_at 是 ISO', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.generated_at));
ok('contract: src_root 是绝对路径', data.src_root === SRC);
ok('四个源文件都被摄取', data.files.length === 4);
const byBase = new Map(data.files.map((f) => [basename(f.path), f]));

const ppt = byBase.get('人机交互 第1讲.pptx');
ok('pptx kind', ppt && ppt.kind === 'pptx');
ok('pptx 按页切两单元', ppt && ppt.units.length === 2);
ok('pptx unit id 稳定（中文保留、空格转 -）', ppt && ppt.units[0].id === '人机交互-第1讲-u1' && ppt.units[1].id === '人机交互-第1讲-u2');
ok('pptx 首页标题取首行', ppt && ppt.units[0].title === '第一章 人机交互');
ok('pptx 文本按页拼接', ppt && ppt.units[0].text.includes('菲兹定律：T = a + b log2(1 + D/W)') && ppt.units[1].text.includes('5 名用户'));
ok('pptx 首页图抽到 workdir/图（绝对路径）', ppt && ppt.units[0].images.length === 1 &&
  ppt.units[0].images[0] === join(WORK, '图', '人机交互-第1讲-image1.png') && existsSync(ppt.units[0].images[0]));
ok('pptx 第二页无图', ppt && ppt.units[1].images.length === 0);

const doc = byBase.get('讲义.docx');
ok('docx 递归子目录被发现', !!doc && doc.kind === 'docx');
ok('docx 按标题样式切三单元', doc && doc.units.length === 3);
ok('docx unit id 用文件名 slug', doc && doc.units[0].id === '讲义-u1' && doc.units[2].id === '讲义-u3');
ok('docx 首单元标题取标题行', doc && doc.units[0].title === '人机交互讲义');
ok('docx 正文包含多段', doc && doc.units[1].text.includes('它包括输入、输出与反馈。'));
ok('docx 未引用图不再误挂首单元，记入 unlocated_images', doc &&
  doc.units.every((u) => u.images.length === 0) && Array.isArray(doc.unlocated_images) &&
  doc.unlocated_images.length === 1 && existsSync(doc.unlocated_images[0].path));

const txt = byBase.get('复习提纲.txt');
ok('txt 按标题行切两单元', txt && txt.kind === 'txt' && txt.units.length === 2);
ok('txt 标题去掉 #', txt && txt.units[0].title === '第一章 人机交互' && txt.units[1].title === '第二章 评估');

const txt2 = byBase.get('无标题.txt');
ok('txt 无标题时按空行切块', txt2 && txt2.units.length === 2);
ok('txt 无标题时标题回退为「文件名 · n/N」', txt2 && txt2.units[0].title === '无标题 · 1/2' && txt2.units[1].title === '无标题 · 2/2');

// 不给 --workdir 时不抽图
const ING2 = join(T, 'ingest-nowork.json');
const ing2 = run('ob-ingest.mjs', ['--src', join(SRC, '人机交互 第1讲.pptx'), '--out', ING2], T);
const data2 = JSON.parse(readFileSync(ING2, 'utf8'));
ok('无 --workdir 时不写图、images 为空并提示', ing2.code === 0 && data2.files.length === 1 &&
  data2.files[0].units.every((u) => u.images.length === 0) && !existsSync(join(T, '图')) &&
  /图未抽取/.test(ing2.err));

// 重复运行结果稳定（generated_at 除外）
const ING3 = join(T, 'ingest-again.json');
run('ob-ingest.mjs', ['--src', SRC, '--out', ING3, '--workdir', WORK], T);
const data3 = JSON.parse(readFileSync(ING3, 'utf8'));
const strip = (d) => JSON.stringify({ src_root: d.src_root, files: d.files });
ok('ob-ingest 重复运行结果稳定', strip(data) === strip(data3));

// 同名文件（不同目录）不撞 unit id
const DUP = join(T, 'dup');
mkdirSync(join(DUP, 'a'), { recursive: true });
mkdirSync(join(DUP, 'b'), { recursive: true });
writeFileSync(join(DUP, 'a', '同名.txt'), '# 甲\n内容甲。\n');
writeFileSync(join(DUP, 'b', '同名.txt'), '# 乙\n内容乙。\n');
const INGD = join(T, 'ingest-dup.json');
run('ob-ingest.mjs', ['--src', DUP, '--out', INGD], T);
const dupUnits = JSON.parse(readFileSync(INGD, 'utf8')).files.flatMap((f) => f.units.map((u) => u.id));
ok('同名源文件 unit id 自动加序号且唯一', dupUnits.length === 2 && new Set(dupUnits).size === 2 &&
  dupUnits.includes('同名-u1') && dupUnits.includes('同名-2-u1'));

// 空目录报错
const EMPTY = join(T, 'empty');
mkdirSync(EMPTY);
const ingEmpty = run('ob-ingest.mjs', ['--src', EMPTY, '--out', join(T, 'nope.json')], T);
ok('无源文件时退出 1', ingEmpty.code === 1 && /没有可摄取的源文件/.test(ingEmpty.err));

// ---------- 装配 ----------
const ASM = join(T, 'asm');
mkdirSync(ASM);
const writeJson = (name, obj) => { const p = join(ASM, name); writeFileSync(p, JSON.stringify(obj, null, 2)); return p; };

const bp = writeJson('bp.json', {
  course: '人机交互',
  length_mode: 'single-sheet',
  topics: [
    { id: 'T1', name: '菲兹定律', priority: 'P1', needs_answer: true, sources: ['ch2-u1'] },
    { id: 'T2', name: '可用性', priority: 'P2', needs_answer: false, sources: ['ch2-u2'] },
    { id: 'T3', name: '评估方法', priority: 'P3', needs_answer: false, sources: ['ch2-u2'] },
  ],
  partitions: [{ id: 'S1', units: ['ch2-u1', 'ch2-u2'], topics: ['T1', 'T2', 'T3'] }],
});

const ingestFixture = writeJson('ingest.json', {
  generated_at: '2026-12-11T00:00:00.000Z',
  src_root: '/tmp/src',
  files: [{ path: '/tmp/src/a.pptx', kind: 'pptx', units: [
    { id: 'ch2-u1', title: '一', text: '一', images: [] },
    { id: 'ch2-u2', title: '二', text: '二', images: [] },
  ] }],
});

const s1 = writeJson('s1.json', {
  partition: 'S1',
  entries: [
    { id: 'S1-E4', topic: 'T3', category: '定义', text: '评估方法包括启发式评估与可用性测试。', sources: ['ch2-u2'] },
    { id: 'S1-E1', topic: 'T1', category: '公式', text: '菲兹定律：T = a + b log2(1 + D/W)。', sources: ['ch2-u1'] },
    { id: 'S1-E2', topic: 'T2', category: '定义', text: '可用性是系统有效、高效、令人满意地达成目标的程度。', sources: ['ch2-u2'] },
    { id: 'S1-E3', topic: 'T1', category: '公式', text: '菲兹定律：T  =  a + b log2(1 + D/W)。', sources: ['ch2-u1'] },
    { id: 'S1-E5', topic: 'T2', category: '规则', text: '可用性测试至少需要 5 名用户。', sources: ['ch2-u2'] },
  ],
});

const outDraft = join(ASM, 'out', 'draft.md');
const outInternal = join(ASM, 'out', 'draft-internal.json');
const std = run('ob-assemble.mjs', ['--entries', s1, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', outDraft, '--internal', outInternal, '--ingest', ingestFixture, '--title', '人机交互（一纸）'], ASM);
ok('standard 装配正常退出', std.code === 0);
const draft = readFileSync(outDraft, 'utf8');
const lines = draft.split('\n');
ok('draft 首行是极简标题', lines[0] === '# 人机交互（一纸）');
ok('draft 无空行（含无结尾空行）', lines.every((l) => l.length > 0) && !/\n$/.test(draft));
ok('draft 每条一行「**短主题名**｜正文」', lines.slice(1).every((l) => /^\*\*[^*]+\*\*｜\S/.test(l)));
ok('按 P1→P2→P3 排序', lines[1].startsWith('**菲兹定律**') && lines[2].startsWith('**可用性**') &&
  lines[3].startsWith('**可用性**') && lines[4].startsWith('**评估方法**'));
const internal = JSON.parse(readFileSync(outInternal, 'utf8'));
ok('internal items 顺序与草稿一致', internal.items.map((x) => x.id).join(',') === 'S1-E1,S1-E2,S1-E5,S1-E4');
ok('同 topic 归一化去重（S1-E3 被丢）', internal.items.every((x) => x.id !== 'S1-E3') &&
  internal.dropped.some((d) => d.id === 'S1-E3' && d.reason === 'dedupe'));
ok('internal 带 priority/category/sources', internal.items[0].priority === 'P1' &&
  internal.items[0].category === '公式' && internal.items[0].sources[0] === 'ch2-u1');
ok('internal.text 与草稿正文同一口径', lines[1].split('｜').slice(1).join('｜') === internal.items[0].text);

// 重复运行结果稳定
const outDraft2 = join(ASM, 'out', 'draft2.md');
const outInternal2 = join(ASM, 'out', 'internal2.json');
run('ob-assemble.mjs', ['--entries', s1, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', outDraft2, '--internal', outInternal2, '--ingest', ingestFixture, '--title', '人机交互（一纸）'], ASM);
ok('ob-assemble 重复运行结果稳定', readFileSync(outDraft, 'utf8') === readFileSync(outDraft2, 'utf8') &&
  readFileSync(outInternal, 'utf8') === readFileSync(outInternal2, 'utf8'));

// single-sheet：预算 3200，P3→P2 逐条裁，P1 留
const big = writeJson('big.json', {
  partition: 'S1',
  entries: [
    { id: 'S1-E1', topic: 'T1', category: '公式', text: 'P1 必留：' + '甲'.repeat(52), sources: ['ch2-u1'] },
    { id: 'S1-E2', topic: 'T2', category: '定义', text: 'P2 甲：' + '乙'.repeat(1594), sources: ['ch2-u2'] },
    { id: 'S1-E5', topic: 'T2', category: '规则', text: 'P2 乙：' + '丙'.repeat(1594), sources: ['ch2-u2'] },
    { id: 'S1-E4', topic: 'T3', category: '定义', text: 'P3：' + '丁'.repeat(1597), sources: ['ch2-u2'] },
  ],
});
const ssDraft = join(ASM, 'ss', 'draft.md');
const ssInternal = join(ASM, 'ss', 'internal.json');
const ss = run('ob-assemble.mjs', ['--entries', big, '--blueprint', bp, '--length-mode', 'single-sheet',
  '--max-pages', '1', '--draft', ssDraft, '--internal', ssInternal], ASM);
ok('single-sheet 裁剪后成功', ss.code === 0 && /裁剪 2/.test(ss.out));
const ssInt = JSON.parse(readFileSync(ssInternal, 'utf8'));
ok('裁剪从 P3 起再 P2，P1 不丢', ssInt.items.map((x) => x.id).join(',') === 'S1-E1,S1-E2' &&
  ssInt.dropped.some((d) => d.id === 'S1-E4' && d.reason === 'trim') &&
  ssInt.dropped.some((d) => d.id === 'S1-E5' && d.reason === 'trim'));

// 超预算：P1 单独就超，报错且不写输出
const over = writeJson('over.json', {
  partition: 'S1',
  entries: [{ id: 'S1-E1', topic: 'T1', category: '公式', text: '甲'.repeat(4000), sources: ['ch2-u1'] }],
});
const overDraft = join(ASM, 'over', 'draft.md');
const overInternal = join(ASM, 'over', 'internal.json');
const overRun = run('ob-assemble.mjs', ['--entries', over, '--blueprint', bp, '--length-mode', 'single-sheet',
  '--max-pages', '1', '--draft', overDraft, '--internal', overInternal], ASM);
ok('超预算退出 1 并说明 P1 不丢', overRun.code === 1 && /超出预算/.test(overRun.err) && /P1/.test(overRun.err));
ok('超预算不写输出', !existsSync(overDraft) && !existsSync(overInternal));

// 校验：topic/category/text/source/重复 id 一次列全，退出 1，不写输出
const bad = writeJson('bad.json', {
  partition: 'S1',
  entries: [
    { id: 'S1-E1', topic: 'T9', category: '感悟', text: '', sources: ['nope-u1'] },
    { id: 'S1-E1', topic: 'T1', category: '公式', text: '重复 id 的第二条。', sources: ['ch2-u1'] },
    { id: 'S1-E6', topic: 'T1', category: '公式', text: '没有来源的一条。', sources: [] },
  ],
});
const badDraft = join(ASM, 'bad', 'draft.md');
const badInternal = join(ASM, 'bad', 'internal.json');
const badRun = run('ob-assemble.mjs', ['--entries', bad, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', badDraft, '--internal', badInternal, '--ingest', ingestFixture], ASM);
ok('非法条目退出 1', badRun.code === 1);
ok('违规一次列全（topic/category/text/source/重复 id）',
  /T9/.test(badRun.err) && /category/.test(badRun.err) && /text/.test(badRun.err) &&
  /nope-u1/.test(badRun.err) && /id 重复/.test(badRun.err) && /sources 必须是非空/.test(badRun.err));
ok('校验失败不写输出', !existsSync(badDraft) && !existsSync(badInternal));

// 多份 entries 合并 + 省略 --length-mode 时取蓝图值
const bp2 = writeJson('bp2.json', {
  course: '人机交互',
  length_mode: 'standard',
  topics: [
    { id: 'T1', name: '菲兹定律', priority: 'P1', needs_answer: true, sources: ['ch2-u1'] },
    { id: 'T2', name: '可用性', priority: 'P2', needs_answer: false, sources: ['ch2-u2'] },
  ],
  partitions: [
    { id: 'S1', units: ['ch2-u1'], topics: ['T1'] },
    { id: 'S2', units: ['ch2-u2'], topics: ['T2'] },
  ],
});
const s1b = writeJson('s1b.json', {
  partition: 'S1',
  entries: [{ id: 'S1-E1', topic: 'T1', category: '公式', text: '菲兹定律正文。', sources: ['ch2-u1'] }],
});
const s2b = writeJson('s2b.json', {
  partition: 'S2',
  entries: [{ id: 'S2-E1', topic: 'T2', category: '定义', text: '可用性定义。', sources: ['ch2-u2'] }],
});
const multiDraft = join(ASM, 'multi', 'draft.md');
const multiInternal = join(ASM, 'multi', 'internal.json');
const multi = run('ob-assemble.mjs', ['--entries', s1b, s2b, '--blueprint', bp2,
  '--draft', multiDraft, '--internal', multiInternal, '--ingest', ingestFixture], ASM);
ok('多份 entries 合并装配（length-mode 取蓝图）', multi.code === 0);
const multiLines = readFileSync(multiDraft, 'utf8').split('\n');
ok('跨分区按蓝图主题顺序排列', multiLines[1].startsWith('**菲兹定律**') && multiLines[2].startsWith('**可用性**') &&
  readFileSync(multiInternal, 'utf8').includes('"S2-E1"'));

// 蓝图自身引用错误也拦住
const bpBad = writeJson('bp-bad.json', {
  course: '人机交互',
  length_mode: 'standard',
  topics: [{ id: 'T1', name: '菲兹定律', priority: 'P1', needs_answer: true, sources: ['ch2-u1'] }],
  partitions: [{ id: 'S1', units: ['ch2-u1'], topics: ['T1', 'T9'] }],
});
const bpBadRun = run('ob-assemble.mjs', ['--entries', s1, '--blueprint', bpBad, '--length-mode', 'standard',
  '--draft', join(ASM, 'bp-bad', 'draft.md'), '--internal', join(ASM, 'bp-bad', 'internal.json')], ASM);
ok('蓝图分区引用不存在的主题 → 退出 1', bpBadRun.code === 1 && /T9/.test(bpBadRun.err));

// ── 票 10 修复①：figures 图占位行 + 悬空图锚禁入（2026-12-12）──
const figEntries = writeJson('fig.json', {
  partition: 'S1',
  entries: [
    { id: 'S1-F1', topic: 'T1', category: '答案', text: '图作业：三步精化。', sources: ['ch2-u1'],
      figures: [{ id: 'G1', source: '速描：物理输入→加工链→物理输出', note: '变换型DFD' }] },
    { id: 'S1-F2', topic: 'T1', category: '定义', text: '普通无图条目。', sources: ['ch2-u1'] },
  ],
});
const figDraft = join(ASM, 'fig', 'draft.md');
const figInternal = join(ASM, 'fig', 'internal.json');
const figRun = run('ob-assemble.mjs', ['--entries', figEntries, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', figDraft, '--internal', figInternal], ASM);
ok('带 figures 条目装配成功', figRun.code === 0);
const figLines = readFileSync(figDraft, 'utf8').split('\n');
ok('图占位行紧跟条目行且格式固定（锚在前，render/check 同口径）',
  figLines.includes('[图]（锚：S1-F1/G1）变换型DFD') &&
  figLines.indexOf('[图]（锚：S1-F1/G1）变换型DFD') === figLines.findIndex((l) => l.startsWith('**')) + 1);
ok('无图条目不产生图占位行', !figLines.some((l) => /锚：S1-F2/.test(l)));
ok('internal.items 记录 figures', JSON.parse(readFileSync(figInternal, 'utf8')).items
  .find((i) => i.id === 'S1-F1').figures[0].id === 'G1');

const anchorBad = writeJson('anchor-bad.json', {
  partition: 'S1',
  entries: [{ id: 'S1-A1', topic: 'T1', category: '定义', text: '见（图S04-T15-01）示意。', sources: ['ch2-u1'] }],
});
const anchorRun = run('ob-assemble.mjs', ['--entries', anchorBad, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', join(ASM, 'anchor', 'draft.md'), '--internal', join(ASM, 'anchor', 'internal.json')], ASM);
ok('正文悬空图锚被拒（图走 figures 字段）', anchorRun.code === 1 && /悬空图锚/.test(anchorRun.err) &&
  !existsSync(join(ASM, 'anchor', 'draft.md')));

const figBad = writeJson('fig-bad.json', {
  partition: 'S1',
  entries: [{ id: 'S1-B1', topic: 'T1', category: '定义', text: '有图条目。', sources: ['ch2-u1'],
    figures: [{ id: '', source: '' }, { note: '缺 id 与 source' }] }],
});
const figBadRun = run('ob-assemble.mjs', ['--entries', figBad, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', join(ASM, 'figbad', 'draft.md'), '--internal', join(ASM, 'figbad', 'internal.json')], ASM);
ok('figures 行缺 id/source 被拒', figBadRun.code === 1 && /figures\[0\]：缺 id/.test(figBadRun.err) && /source 缺失/.test(figBadRun.err));

// ── 2026-12-13 真表格：table 条目装配成标准 markdown 表（表头+分隔行+数据行）──
const tableEntries = writeJson('table.json', {
  partition: 'S1',
  entries: [{ id: 'S1-TB1', topic: 'T1', category: '规则', text: '四种错觉对照。', sources: ['ch2-u1'],
    table: [
      ['类型', '机制', '启示'],
      ['谬勒·莱尔', '箭头扭曲线长', '避免误导尺寸'],
      ['艾宾浩斯', '周围圆改中心感知', '相对比较影响判断'],
    ] }],
});
const tableDraft = join(ASM, 'table', 'draft.md');
const tableInternal = join(ASM, 'table', 'internal.json');
const tableRun = run('ob-assemble.mjs', ['--entries', tableEntries, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', tableDraft, '--internal', tableInternal], ASM);
ok('带 table 条目装配成功', tableRun.code === 0, tableRun.err);
const tblLines = readFileSync(tableDraft, 'utf8').split('\n');
ok('table 产出标准表头+分隔+数据行',
  tblLines.includes('|类型|机制|启示|') && tblLines.includes('|---|---|---|') && tblLines.includes('|谬勒·莱尔|箭头扭曲线长|避免误导尺寸|'));
ok('internal.items 记录 table', JSON.parse(readFileSync(tableInternal, 'utf8')).items.find((i) => i.id === 'S1-TB1').table.length === 3);
const tableBad = writeJson('table-bad.json', {
  partition: 'S1',
  entries: [{ id: 'S1-TB2', topic: 'T1', category: '规则', text: '坏表。', sources: ['ch2-u1'],
    table: [['A', 'B'], ['x|a']] }],
});
const tableBadRun = run('ob-assemble.mjs', ['--entries', tableBad, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', join(ASM, 'tablebad', 'draft.md'), '--internal', join(ASM, 'tablebad', 'internal.json')], ASM);
ok('table 列数不等/单元格含竖线被拒', tableBadRun.code === 1 && /table 第 2 行列数不是 2/.test(tableBadRun.err));

// ── 2026-12-13 full 条目内分节：sections 产出「**节名**｜正文」行 + 节内表 ──
const secEntries = writeJson('sec.json', {
  partition: 'S1',
  entries: [{ id: 'S1-SC1', topic: 'T1', category: '答案', text: '结论：迁移到认知层，失去到位反馈。', sources: ['ch2-u1'],
    sections: [
      { name: '认知负荷', text: '滑动须视觉搜索→确认→执行，与观察路况争资源。' },
      { name: '误触风险', text: '盲按易错；高应激不可靠；夜间眩光更慢。' },
      { name: '多模态方案', text: '两方案对照。', table: [['方案', '触觉', '视觉'], ['A', '拨片', '—'], ['B', '振动', '高亮']] },
    ] }],
});
const secDraft = join(ASM, 'sec', 'draft.md');
const secInternal = join(ASM, 'sec', 'internal.json');
const secRun = run('ob-assemble.mjs', ['--entries', secEntries, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', secDraft, '--internal', secInternal], ASM);
ok('sections 条目装配成功', secRun.code === 0, secRun.err);
const secLines = readFileSync(secDraft, 'utf8').split('\n');
ok('sections 产出节行+节内表',
  secLines.includes('**认知负荷**｜滑动须视觉搜索→确认→执行，与观察路况争资源。') &&
  secLines.includes('|方案|触觉|视觉|'));
ok('sections 记账进 internal.items', JSON.parse(readFileSync(secInternal, 'utf8')).items.find((i) => i.id === 'S1-SC1').sections.length === 3);
const secBad = writeJson('sec-bad.json', {
  partition: 'S1',
  entries: [{ id: 'S1-SC2', topic: 'T1', category: '答案', text: 'x。', sources: ['ch2-u1'],
    sections: [{ name: '', text: 'y' }, { name: '超长节名'.repeat(4) + '超', text: 'y' }] }],
});
const secBadRun = run('ob-assemble.mjs', ['--entries', secBad, '--blueprint', bp, '--length-mode', 'standard',
  '--draft', join(ASM, 'secbad', 'draft.md'), '--internal', join(ASM, 'secbad', 'internal.json')], ASM);
ok('sections 缺 name / name 超长被拒', secBadRun.code === 1 && /缺 name/.test(secBadRun.err) && /name 超长/.test(secBadRun.err));

// ob-figures 兜底（2026-12-15 实测：docx 图全挂 u1，分区单元零图 → 候选为空，编写员自摸）：
// 分区候选为 0 时取同文件图池并标 fallback:true，其余单元不混入。
{
  const FIG = join(T, 'figs'); mkdirSync(join(FIG, 'img'), { recursive: true })
  writeFileSync(join(FIG, 'img', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  writeFileSync(join(FIG, 'img', 'b.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const figIngest = { files: [{ path: join(FIG, '复习.docx'), kind: 'docx', units: [
    { id: 'u1', title: '封面', text: '', images: [join(FIG, 'img', 'a.png'), join(FIG, 'img', 'b.png')] },
    { id: 'u40', title: '作业', text: '图作业', images: [] },
    { id: 'u41', title: '别的', text: '', images: [] },
  ] }] }
  writeFileSync(join(FIG, 'ingest.json'), JSON.stringify(figIngest))
  writeFileSync(join(FIG, 'bp.json'), JSON.stringify({ course: 't', partitions: [{ id: 'Z8', units: ['u40'], topics: ['T11'] }] }))
  const r = run('ob-figures.mjs', ['--ingest', join(FIG, 'ingest.json'), '--from', join(FIG, 'bp.json'), '--partition-id', 'Z8', '--out', join(FIG, 'out.json')], FIG)
  const got = JSON.parse(readFileSync(join(FIG, 'out.json'), 'utf8'))
  ok('ob-figures 分区零图时取同文件图池兜底', r.code === 0 && got.count === 2 && got.units.some((u) => u.id === 'u1' && u.fallback === true))
  ok('ob-figures 兜底不混入无图单元', !got.units.some((u) => u.id === 'u41'))
}

// ---------- 2026-12-16 DOCX 段落图绑定与精简规划摘要（含反例） ----------
{
  const D = join(T, 'docx-bind');
  mkdirSync(D, { recursive: true });
  const docxPath = join(D, '段落图.docx');
  const para = (inner, style) => '<w:p>' +
    (style ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : '') + inner + '</w:p>';
  const textRun = (s) => '<w:r><w:t>' + s + '</w:t></w:r>';
  const imgRun = (rid) => '<w:r><w:drawing><a:blip r:embed="' + rid + '"/></w:drawing></w:r>';
  const tail = '铺垫'.repeat(160) + '不应出现在摘要里的全文尾句';
  const xml = '<?xml version="1.0"?><w:document xmlns:w="' + W + '" xmlns:a="' + A +
    '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' +
    para(textRun('第一章 概述'), 'Heading1') +
    para(textRun('普通段落。')) +
    para(textRun('重点是') +
      '<w:r><w:rPr><w:color w:val="FF0000"/><w:b/></w:rPr><w:t>红线强调</w:t></w:r>') +
    para(imgRun('rIdA')) +
    para(textRun('1.1 历史'), 'Heading2') +
    para(textRun('后续正文。' + tail) + imgRun('rIdB')) +
    '</w:body></w:document>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="' + R + '">' +
    '<Relationship Id="rIdA" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/a.png"/>' +
    '<Relationship Id="rIdB" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/b.png"/>' +
    '</Relationships>';
  writeFileSync(docxPath, makeZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: xml },
    { name: 'word/_rels/document.xml.rels', data: rels },
    { name: 'word/media/a.png', data: PNG },
    { name: 'word/media/b.png', data: PNG },
    { name: 'word/media/orphan.png', data: PNG },
  ]));
  const out = join(D, 'ingest.json');
  const summary = join(D, 'summary.json');
  const work = join(D, 'work');
  const r = run('ob-ingest.mjs', ['--src', docxPath, '--out', out, '--workdir', work, '--summary', summary], D);
  ok('DOCX 段落绑定：摄取与摘要均成功', r.code === 0 && existsSync(out) && existsSync(summary));
  const got = JSON.parse(readFileSync(out, 'utf8'));
  const f = got.files[0];
  const [u1, u2] = f.units;
  const aPath = join(work, '图', '段落图-a.png');
  const bPath = join(work, '图', '段落图-b.png');
  const orphanPath = join(work, '图', '段落图-orphan.png');
  ok('DOCX 稳定 ID 未因图段改变', f.units.map((u) => u.id).join(',') === '段落图-u1,段落图-u2');
  ok('DOCX 反例：图不再全挂首单元（A→u1、B→u2）',
    u1.images.length === 1 && u1.images[0] === aPath &&
    u2.images.length === 1 && u2.images[0] === bPath && !u1.images.includes(bPath));
  ok('DOCX 纯图段不丢且保留段号',
    u1.paragraphs.some((p) => p.locator === 'docx:p4' && p.text === '' && p.images.length === 1) &&
    u2.paragraphs.some((p) => p.locator === 'docx:p6' && p.images.length === 1));
  ok('DOCX 红字/强调与段号保留',
    u1.emphasis.some((e) => e.kind.includes('red') && e.kind.includes('bold') &&
      e.text === '红线强调' && e.locator === 'docx:p3') && u1.locator === 'docx:p1–p4');
  ok('DOCX 异常未定位图单独记账不冒充单元图', f.unlocated_images.length === 1 &&
    f.unlocated_images[0].path === orphanPath &&
    !u1.images.includes(orphanPath) && !u2.images.includes(orphanPath));
  const sum = JSON.parse(readFileSync(summary, 'utf8'));
  ok('精简摘要必备字段齐全且逐单元一条', sum.full_text === false && sum.full_text_in === out &&
    sum.units.length === 2 && sum.units.every((u) => u.file === docxPath && u.file_id === '段落图' &&
      u.id && u.title && u.locator && typeof u.excerpt === 'string' &&
      Array.isArray(u.emphasis) && Number.isInteger(u.image_count)));
  ok('摘要保留红字缩略文本但不含全文尾句', /【红】红线强调/.test(sum.units[0].excerpt) &&
    sum.units[0].excerpt.length <= 160 && !JSON.stringify(sum).includes('不应出现在摘要里的全文尾句'));
}

// ---------- 2026-12-16 未定位图兜底与空白图过滤（独立反例） ----------
{
  const G = join(T, 'fig-unlocated');
  const imgDir = join(G, 'img');
  const binDir = join(G, 'bin');
  mkdirSync(imgDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  const good = join(imgDir, 'good.png');
  const blank = join(imgDir, 'blank.png');
  const pool = join(imgDir, 'pool.png');
  for (const p of [good, blank, pool]) writeFileSync(p, PNG);
  const magick = join(binDir, 'magick');
  writeFileSync(magick, '#!/bin/sh\ncase "$*" in\n  *blank.png*) printf 0.010 ;;\n  *) printf 0.500 ;;\nesac\n');
  chmodSync(magick, 0o755);
  const ingestPath = join(G, 'ingest.json');
  const bpPath = join(G, 'bp.json');
  writeFileSync(ingestPath, JSON.stringify({ files: [{
    path: join(G, '复习.docx'), kind: 'docx', units: [
      { id: 'u40', title: '目标分区', text: '图作业', images: [] },
      { id: 'u1', title: '图池', text: '', images: [blank, pool] },
    ],
    unlocated_images: [{ path: good, locator: null, reason: '未定位到段落（docx）' }],
  }] }));
  writeFileSync(bpPath, JSON.stringify({ course: 't', partitions: [{ id: 'Z9', units: ['u40'], topics: ['T9'] }] }));
  const outPath = join(G, 'out.json');
  const env = { PATH: binDir + (process.env.PATH ? ':' + process.env.PATH : '') };
  const r = run('ob-figures.mjs', ['--ingest', ingestPath, '--from', bpPath, '--partition-id', 'Z9', '--out', outPath], G, env);
  ok('ob-figures 反例：分区零图时未定位图进兜底', r.code === 0 && existsSync(outPath));
  const out = JSON.parse(readFileSync(outPath, 'utf8'));
  ok('未定位图兜底带来源标记并可被编写员取用', out.count === 2 &&
    out.units.some((u) => u.unlocated === true && u.fallback === true &&
      u.images.some((i) => i.path === good)) &&
    out.units.some((u) => u.id === 'u1' && u.fallback === true &&
      u.images.some((i) => i.path === pool)));
  ok('兜底路径同样过滤纯黑图并记账',
    !out.units.some((u) => u.images.some((i) => i.path === blank)) &&
    out.blank.some((b) => b.path === blank && b.mean === 0.01 && b.unit === 'u1' && b.fallback === true));
}

// ---------- md 摄取：正文/卡片直读，多源合并，相对图解析 ----------
{
  const M = join(T, 'md');
  mkdirSync(join(M, 'figures'), { recursive: true });
  writeFileSync(join(M, 'figures', 'a.png'), PNG);
  writeFileSync(join(M, '01-x.md'), '# 第一章 绪论\n\n引言。\n\n## 1.1 采样\n\n采样 ![示意](figures/a.png) f_s>=2f_N。\n');
  writeFileSync(join(M, '02-y.md'), '# 第二章 变换\n\nDFT 定义。\n');
  const mi = join(M, 'ingest.json');
  const ms = join(M, 'summary.json');
  const r = run('ob-ingest.mjs', ['--src', join(M, '01-x.md'), '--src', join(M, '02-y.md'), '--out', mi, '--summary', ms], T);
  ok('ob-ingest md 多源正常退出', r.code === 0);
  ok('ob-ingest md 文件/单元计数', /文件 2 \/ 单元 3 \/ 图 1/.test(r.out));
  const d = JSON.parse(readFileSync(mi, 'utf8'));
  ok('md src_root 多源为数组', Array.isArray(d.src_root) && d.src_root.length === 2);
  ok('md 文件 kind=md', d.files.length === 2 && d.files.every((f) => f.kind === 'md'));
  const u = d.files.flatMap((f) => f.units).find((x) => x.images.length);
  ok('md 相对图解析成存在的绝对路径', u && existsSync(u.images[0]) && u.images[0].endsWith('figures/a.png'));
  ok('md 正文剔除图片语法', !d.files.flatMap((f) => f.units).some((x) => /!\[/.test(x.text)));
  ok('md 按标题切单元并带 locator', d.files[0].units.length === 2 && d.files[0].units[1].locator === 'md:1.1 采样');
}

// 长题名不硬截（2026-12-18 图像处理第一跑：16 字截断致题头残缺、复核误判 repair）
{
  const LONG = '原题·低频与高频分量的含义与频谱模的对应关系辨析';
  const bp2 = writeJson('bp-long.json', { course: 't', topics: [
    { id: 'TL', name: LONG, priority: 'P1', needs_answer: true, sources: ['ch2-u1'] },
  ], partitions: [{ id: 'ZL', units: ['ch2-u1'], topics: ['TL'] }] });
  const en = writeJson('en-long.json', { partition: 'ZL', entries: [
    { id: 'EL', topic: 'TL', category: '答案', text: '低频对应轮廓，高频对应细节。', sources: ['ch2-u1'] },
  ] });
  const dr = join(ASM, 'long-draft.md');
  const di = join(ASM, 'long-internal.json');
  const r = run('ob-assemble.mjs', ['--entries', en, '--blueprint', bp2, '--draft', dr,
    '--internal', di, '--ingest', ingestFixture, '--length-mode', 'standard', '--title', 't'], ASM);
  ok('长题名装配正常退出', r.code === 0, r.err || r.out);
  ok('长题名不被截成残缺题头', existsSync(dr) && readFileSync(dr, 'utf8').includes('**' + LONG + '**｜'));
}

rmSync(T, { recursive: true, force: true });
if (fails.length) {
  console.error('ob-pipeline.test: FAILED\n - ' + fails.join('\n - '));
  process.exit(1);
}
console.log('ob-pipeline.test: ' + pass + '/' + pass + ' assertions passed');
