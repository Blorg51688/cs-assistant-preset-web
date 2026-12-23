// 生产阶段的确定性工作。原件和各轮结果保留，协调只推进当前版本。
import fs from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { json, save, digest, run, receipt, sign, resultKey, unique, fileIndex, unchanged, figureFiles, suspectKey, requireThat as must } from './ob-work.mjs';
import { summaryMd, unitListMd, blueprintMd, sourcesMd, internalMd, figuresMd, termsMd, templateMd, resourceSignalsMd } from './ob-md.mjs';
import { roundSequenceOK } from './ob-review-rounds.mjs';
import { OB_ARTIFACTS } from '../handoff/ob-schemas.mjs';

const now = () => new Date().toISOString();
const exists = fs.existsSync;
const pathFor = (s, group, name) => join(s.subject,'_meta',group,s.id,name);
const confirmed = s => join(s.subject,'已确认细目表.md');
const current = s => s.jobs.filter(j=>j.phase === s.phase);
const output = job => json(job.out).facts;
const argsFor = entries => entries.flatMap(p=>['--entries',p]);
const version = s => digest(s.blueprint).slice(0,16);
export const record = dir => join(dir,'_meta','运行记录','current.json');
export function commit(s) { save(record(s.subject),s); }

function dispatch(s, kind, fields) {
  const key = s.id + '-' + s.jobs.length;
  const path = pathFor(s,'回执',key+'.json');
  const out = pathFor(s,'回执',key+'-result.json');
  const facts = {run:s.run, ...fields, receipt_out:out};
  if (s.debug) facts.debug = s.debug;
  sign(kind,facts,key,path);
  s.jobs.push({key,path,out,kind,phase:s.phase,created:now(),hash:digest(path)});
}
function preparePlan(s, reviewed) {
  s.phase = 'plan-' + s.jobs.length;
  const file = n => pathFor(s,'细目表',s.phase+'-'+n+'.json');
  dispatch(s,'OB-plan',{...s.signals, length_mode:s.mode, ...(reviewed ? {reviewed_blueprint:reviewed}:{}),
    blueprint_out:file('blueprint'), partitions_out:pathFor(s,'分区表',s.phase+'.json'),template_out:file('template'), terms_out:file('terms')});
}
// 读 subject/_source/note 下的 txt（自然语言笔记，含「文件索引」段）。
function readNoteTexts(src) {
  const noteDir = join(src,'note'); const out = [];
  try {
    for (const e of fs.readdirSync(noteDir)) {
      if (!/\.txt$/i.test(e)) continue;
      const p = join(noteDir,e);
      try { if (fs.statSync(p).isFile()) out.push(fs.readFileSync(p,'utf8')); } catch {}
    }
  } catch {}
  return out;
}
// 解析「文件索引:」段：目录行=资料线课程根；file 行=额外推荐源（回源指针）。
function parseFileIndex(texts) {
  const dirs = [], files = [];
  for (const text of texts) {
    const lines = text.replace(/\r\n?/g,'\n').split('\n');
    let on = false;
    for (const raw of lines) {
      const t = raw.trim();
      if (/^文件索引\s*[:：]?\s*$/.test(t)) { on = true; continue; }
      if (!on) continue;
      if (!t) continue;
      const m = t.match(/^file:\/\/(.+)$/i);
      if (m) {
        const p = m[1];
        let isDir = false; try { isDir = fs.statSync(p).isDirectory(); } catch {}
        (isDir ? dirs : files).push(p);
      }
      // 非 file:// 行不打断索引段：段后的正文/空行/第二个「文件索引:」都允许，
      // 遗漏行靠下面 start() 的显式 FAIL 点名，而不是静默回退旧 _source 路径。
    }
  }
  return { courseRoot: dirs[0] || null, extraFiles: files };
}
function latestDir(root, re) {
  try { return fs.readdirSync(root).filter(n=>re.test(n)).sort().pop() || null; } catch { return null; }
}
function listMd(dir, re) {
  try { return fs.readdirSync(dir).filter(n=>re.test(n)).sort().map(n=>join(dir,n)); } catch { return []; }
}
function walkMatch(dir, re, acc) {
  acc = acc || [];
  let entries; try { entries = fs.readdirSync(dir,{withFileTypes:true}); } catch { return acc; }
  for (const e of entries.sort((a,b)=>a.name<b.name?-1:1)) {
    const p = join(dir,e.name);
    if (e.isDirectory()) walkMatch(p,re,acc);
    else if (re.test(e.name)) acc.push(p);
  }
  return acc;
}
// 由文件索引定位资料线产出：正文=最新 复习资料-*/0[0-5]-*.md；原题单元=_parts/**/EX-*.md；
// 提纲信号=考点清单+KS 横向卡+术语表；回源指针=UNIT 卡/溯源缺口/页码映射/额外推荐源（仅记录不读）。
function resolveFromIndex(courseRoot, extraFiles) {
  const productName = latestDir(courseRoot, /^复习资料-\d{8}-\d{4}/);
  must(productName, '文件索引的课程目录下找不到资料线成品 复习资料-<戳>：'+courseRoot+
    (exists(courseRoot) ? '（目录下现有：'+fs.readdirSync(courseRoot).filter(n=>n.startsWith('复习资料')).map(n=>n).join('、')+'）' : ''));
  const productDir = join(courseRoot, productName);
  const contentMd = listMd(productDir, /^\d{2}-.+\.md$/);
  must(contentMd.length, '成品目录无章节 md（0[0-5]-*.md）：'+productDir);
  const partsDir = join(courseRoot,'_parts');
  const metaDir = join(courseRoot,'_meta');
  const hasParts = exists(partsDir);
  const examUnits = hasParts ? walkMatch(partsDir, /^EX-.+\.md$/) : [];
  const ksCards   = hasParts ? walkMatch(partsDir, /^KS-.+\.md$/) : [];
  const unitCards = hasParts ? walkMatch(partsDir, /^UNIT-.+\.md$/) : [];
  const figCards  = hasParts ? walkMatch(partsDir, /^FIG-.+\.(png|jpe?g|gif|webp|bmp)$/i) : [];
  const examPoints = exists(join(productDir,'考点清单.md')) ? [join(productDir,'考点清单.md')] : [];
  const termsFile  = exists(join(productDir,'术语表.md')) ? [join(productDir,'术语表.md')] : [];
  const gaps    = exists(metaDir) ? walkMatch(metaDir, /^溯源与缺口-.+\.md$/) : [];
  const pageMap = exists(metaDir) ? walkMatch(metaDir, /^页码映射-.+\.md$/) : [];
  return {
    productDir, hasParts, contentMd, examUnits,
    outlineFiles: unique([...examPoints, ...ksCards, ...termsFile]),
    trace: { unitCards, figCards, gaps, pageMap, extra: extraFiles },
  };
}
// 资料线信号提取（索引模式）：考法行来自 0N-*.md，块级「主题/核心问题/入口」表来自 00-课程全景与主线.md。
// 宽口径（2026-12-22 code-review）：考法行接受「**考法**」或「考法：」开头，块级表头含「核心问题」或「入口」之一。
// 纯字符串判断（startsWith/includes），不是正则门禁；只产 md 供规划读，不进 ingest 单元池、不进 review_outlines，
// 因此既有「资料线单元 id 禁填 partitions.units / topics.sources」的 G0 硬门禁原样保留。
function extractResourceSignals(productDir, contentMd) {
  const examLines = [], blockRows = [];
  const overview = join(productDir, '00-课程全景与主线.md');
  const hasOverview = exists(overview);
  if (hasOverview) {
    let inTable = false;
    for (const raw of fs.readFileSync(overview, 'utf8').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (line.startsWith('|') && (line.includes('核心问题') || line.includes('入口'))) {
        inTable = true; blockRows.push(line); continue;
      }
      if (inTable && line.startsWith('|')) { blockRows.push(line); continue; }
      if (inTable && line) inTable = false;
    }
  }
  for (const file of contentMd) {
    const name = basename(file);
    if (name === '00-课程全景与主线.md') continue;
    let section = '';
    for (const raw of fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n')) {
      const line = raw.trim();
      if (line.startsWith('## ')) { section = line.slice(3).trim(); continue; }
      if (line.startsWith('**考法**') || line.startsWith('考法：')) examLines.push({ file: name, section, text: line });
    }
  }
  return { source: productDir, overview: hasOverview ? '00-课程全景与主线.md' : '', examLines, blockRows };
}

// 并发防护（2026-12-20 事故）：两个 coord 会话同时驱动同一科目会写坏回执 key 与分区映射
// （实测 -3 结果落到 01-intro）。用 <subject>/_meta/.ob-lock 记持有者；活进程持锁时拒绝推进。
// 锁不是权限控制，是「同一轮次只能有一个驱动者」的机械保证；进程死了自动可接管。
function lockPath(subject) { return join(subject,'_meta','.ob-lock'); }
function procAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// 锁的判据：**锁里的 pid 还活着就拦**（不管它是不是「当初那个进程」——占着锁不放就是并发风险）。
// 记启动时刻只为诊断（区分「同一进程」与「pid 被复用后仍是别人的进程」），不改变拦截语义。
function procStart(pid) {
  try { return fs.readFileSync('/proc/' + pid + '/stat', 'utf8').split(' ')[21]; } catch { return null; }
}
function assertLockOwner(subject) {
  const p = lockPath(subject);
  if (!exists(p)) return; // 无锁：旧轮次或未 start，不拦（next 会因缺 current.json 报错）
  let lk; try { lk = json(p); } catch { return; }
  if (lk.pid === process.pid) return;             // 自己持有
  must(!procAlive(lk.pid), '本轮已由另一会话（pid ' + lk.pid + '，' + (lk.at || '?') + '）驱动且仍在运行：'
    + '并发写会错位回执与分区。停掉那个会话或等它结束后再推进；确认已死则删 ' + p + ' 接管。');
}
function takeLock(subject) {
  const p = lockPath(subject);
  if (exists(p)) { try { const lk = json(p); must(!procAlive(lk.pid) || lk.pid === process.pid,
    '本轮已被 pid ' + lk.pid + ' 驱动（' + (lk.at || '?') + '）：并发会写坏回执与分区映射。'); } catch (e) { if (/并发|驱动/.test(e.message)) throw e; } }
  save(p, { pid: process.pid, start: procStart(process.pid), at: now(), run: record(subject)?.id || null });
}

export function start(subject, opts) {
  const src = join(subject,'_source');
  must(fs.statSync(src).isDirectory(),'缺 _source');
  takeLock(subject);
  const previous = record(subject);
  // failed 是终态：保留旧轮目录作证据，但允许另起新轮（否则失败后无法重开实测）。
  must(!exists(previous) || ['done','failed'].includes(json(previous).phase),'已有未结束轮次，请 next 恢复');
  const id = randomUUID().slice(0,12);
  const dir = join(subject,'_meta','运行记录',id);
  fs.mkdirSync(dir,{recursive:true});
  const s = {subject,id,run:dir,started:now(),jobs:[],gates:{},gaps:[],pending:[],discard:[],deviations:[],confirmRounds:0,mode:opts['single-sheet']?'single-sheet':'standard',
    auto:!!opts.auto, columns:opts.columns || '2', sheet:opts['sheet-budget'], max:opts['max-pages'], noFigures:!!opts['no-figures']};
  must(['1','2'].includes(s.columns) && [s.sheet,s.max].every(v=>v===undefined || /^[1-9]\d*$/.test(v)), '栏数或页数参数非法');
  if (opts.debug || opts['debug-dir']) {
    s.debug = opts['debug-dir'] ? resolve(opts['debug-dir']) : join(dir,'debug');
    fs.mkdirSync(s.debug,{recursive:true});   // 脚本建目录：默认开启后不能靠协调猜路径才建
  }
  s.ingest = pathFor(s,'源摘要','ingest.json');
  const summary = pathFor(s,'源摘要','summary.json');
  const params = join(subject,'科目参数.md');
  s.signals = {source_summary:summary};
  if (exists(params)) s.signals.course_params = params;

  // 文件索引：note 里手写「文件索引:」段 → 直读资料线产出；无索引时走旧 _source 逻辑。
  const fi = parseFileIndex(readNoteTexts(src));
  let mainSrcs = [src];
  let outlineFiles = [];
  if (fi.courseRoot) {
    const R = resolveFromIndex(fi.courseRoot, fi.extraFiles);
    s.trace = R.trace;
    s.index = { courseRoot: fi.courseRoot, productDir: R.productDir };
    // 索引模式只读 note + 资料线成品/卡片，不重读 _source 里的生 pptx/docx（L228 判据①）。
    mainSrcs = [join(src,'note'), ...R.contentMd, ...R.examUnits];
    outlineFiles = R.outlineFiles;
    // 资料线信号：考法行＋块级主题表（索引模式确定性提取的 md，只供规划读）。
    // 不进 ingest.mainSrcs / review_outlines：G0 仍按 ingest.files 的源单元集合核「提纲单元 id 禁填」。
    const signals = extractResourceSignals(R.productDir, R.contentMd);
    s.signals.resource_signals_doc = save(pathFor(s,'源摘要','resource-signals.md'), resourceSignalsMd(signals));
    s.index.resourceSignals = { examLines: signals.examLines.length, blockRows: signals.blockRows.length };
    if (!signals.examLines.length || !signals.blockRows.length)
      console.error('ob: 该科目没有可提取的三层入口信号（考法行 ' + signals.examLines.length +
        '、块级表 ' + signals.blockRows.length + ' 行）→ 只提示不阻断，请检查资料线成品 md 写法');
    if (!R.hasParts) console.error('ob: 未找到 _parts/（资料线过程产物已清？）→ 无 EX 原题/KS 横向卡，降级用 成品 md + 考点清单');
    const docs = fi.extraFiles.filter(p=>/\.doc$/i.test(p));
    if (docs.length) console.error('ob: 文件索引含 .doc（未支持，请转 docx）：\n - ' + docs.join('\n - '));
  }

  run('ingest', ...mainSrcs.flatMap(p=>['--src',p]), '--out', s.ingest, '--summary', summary, '--workdir', pathFor(s,'源摘要','图'));
  const {files} = json(s.ingest);
  // 模型读 md、脚本读 JSON（载体整改 2026-12-20）：同一 summary 派生两份可读件，JSON 仍是唯一真相。
  const summaryDoc = json(summary);
  s.signals.source_digest = save(pathFor(s,'源摘要','源摘要.md'), summaryMd(summaryDoc));
  s.signals.unit_list = save(pathFor(s,'源摘要','单元清单.md'), unitListMd(summaryDoc));

  // 正文/原题单元源；notes 沿旧口径取 _source/note（新旧路径同一条校验：无有效单元＝信号源无效）。
  s.sources = files.map(f=>f.path);
  const noteFiles = files.filter(f=>f.path.startsWith(join(src,'note')+'/'));
  for (const f of noteFiles)
    must(f.units.some(u=>u.text?.trim() || u.images?.length),'信号源无效 '+f.path);
  if (noteFiles.length) s.signals.notes = noteFiles.map((f,i)=>save(pathFor(s,'源摘要','notes'+i+'.json'), f));

  // 提纲信号（考点清单 + KS 横向卡 + 术语表）单独摄取，避免污染正文单元池。
  if (outlineFiles.length) {
    const tmpIngest = pathFor(s,'源摘要','outline-ingest.json');
    run('ingest', ...outlineFiles.flatMap(p=>['--src',p]), '--out', tmpIngest);
    const of = json(tmpIngest).files;
    s.signals.review_outlines = of.map((f,i)=>save(pathFor(s,'源摘要','outline'+i+'.json'), f));
  }

  // 旧 --note/--outline 入参继续支持（手动指定时追加）。
  for (const [key, names] of [['notes',opts.note],['review_outlines',opts.outline]]) {
    const selected = (names || []).map(n=>resolve(src,n));
    if (!selected.length) continue;
    const extra = selected.map((p,i)=>{
      const file = files.find(f=>f.path===p);
      must(file && file.units.some(u=>u.text?.trim() || u.images?.length),'信号源无效 '+p);
      return save(pathFor(s,'源摘要',key+'-opt'+i+'.json'),file);
    });
    s.signals[key] = unique([...(s.signals[key]||[]), ...extra]);
  }

  // 笔记与提纲也渲染 md（载体整改 2026-12-20）：规划读 md，JSON 仍留给脚本。
  if (s.signals.notes?.length) s.signals.notes_doc = save(pathFor(s,'源摘要','notes.md'), sourcesMd(s.signals.notes.map(p=>json(p))));
  if (s.signals.review_outlines?.length) s.signals.review_outlines_doc = save(pathFor(s,'源摘要','outlines.md'), sourcesMd(s.signals.review_outlines.map(p=>json(p))));

  s.inputs = fileIndex([...s.sources,s.ingest,...Object.values(s.signals).flat()]);
  s.gates.source = run('check','g0','--ingest',s.ingest,'--source-only');
  preparePlan(s);
  commit(s);
  return next(subject);
}

function accept(job) {
  must(job.agent && digest(job.path)===job.hash,'缺派发确认或任务被改 '+job.key);
  const task = receipt(job.kind,job.path), f = task.facts;
  const result = receipt(job.kind+'-result',job.out), r = result.facts;
  must(task.key===job.key && job.out===f.receipt_out && r.run===f.run && r.debug===f.debug && result.key===resultKey(task,r),'结果版本或派单不符 '+job.key);
  if (job.kind==='OB-write') must(f.partition===r.partition && f.entries_out===r.entries,'编写结果越区');
  for (const field of OB_ARTIFACTS[job.kind] || []) must(f[field+'_out']===r[field],'产物路径不符 '+field);
  if (job.received) must(job.resultHash===digest(job.out),'已收结果被替换 '+job.key);
  return r;
}
function checkPlan(s, job) {
  const r = output(job);
  s.blueprint = r.blueprint;
  s.gates.g0 = run('check','g0','--ingest',s.ingest,'--blueprint',r.blueprint,...(s.signals.notes?['--notes',s.signals.notes[0]]:[]),...(s.signals.review_outlines?['--outline',s.signals.review_outlines[0]]:[]));
  const bp = json(r.blueprint);
  must(bp.course===basename(s.subject) && bp.length_mode===s.mode,'科目或篇幅版本错误');
  s.version = version(s);
  // 规划复核留痕校验（2026-12-22 用户裁定）：轮次序列用共享纯函数（r1 起、连续、≤3、无重复）；
  // r1→r2→r3 是上限序列，不是每轮必走；任一轮 verdict=pass 即停，末轮可为 r1/r2/r3。
  const pv = r.plan_verify || [];
  const rounds = pv.map(x => x.round);
  const seq = roundSequenceOK(rounds);
  must(seq.ok, seq.reason);
  // 每轮都要真打开回执核验（2026-12-20 审计 P1：只查 round 字段名可被空壳伪造；r2 跳过也发现不了）。
  for (const rec of pv) {
    must(rec.receipt && exists(rec.receipt), 'plan_verify ' + rec.round + ' 缺回执路径或文件不存在：' + (rec.receipt || '(空)'));
    const rr = receipt('OB-planverify-result', rec.receipt);
    must(rr.facts.round === rec.round, 'plan_verify ' + rec.round + ' 的回执轮次不符：' + rr.facts.round);
    must(rr.facts.status === 'completed', 'plan_verify ' + rec.round + ' 未完成（status=' + rr.facts.status + '）：复核没跑完不得进入编写');
    must(rec.verdict === (rr.facts.items?.some(i => i.disposition !== 'false-positive') ? 'fail' : 'pass'),
      'plan_verify ' + rec.round + ' 的 verdict 与回执不符（回执有未处理项即 fail）');
  }
  // 早 pass 即停是流程口径（用户裁定），不是脚本硬门禁：前轮已 pass 还派下一轮只留可见提示，不阻断。
  if (pv.slice(0,-1).some(x => x.verdict === 'pass'))
    s.gaps.push('plan_verify 早 pass 即停：前轮已 pass 仍派了下一轮（现有：' + rounds.join('→') + '）');
  // 末轮 fail 才进 planverify-failed（r1 早停 fail 与 r3 用尽两轮修改 fail 同口径）。
  const last = pv[pv.length - 1];
  if (last.verdict === 'fail') {
    s.phase = 'planverify-failed';
    s.planVerifyFailure = { verdict: 'fail', rounds: pv, unresolved: (r.gaps || []).concat(last?.unresolved || []) };
    return;
  }
  s.plan = r;
  if (!exists(confirmed(s))) save(confirmed(s),parse(s.blueprint)+'\n> 状态：候选版，待用户确认。\n');
  if (s.auto) {
    s.compare = exists(confirmed(s)) ? run('check','g1','--blueprint',s.blueprint,'--confirmed-blueprint',confirmed(s)) : '细目表未经人确认';
    return prepareWrites(s);
  }
  s.phase='confirm';
}
function prepareWrites(s, repairs) {
  const bp = json(s.blueprint), files = json(s.ingest).files;
  const parts = bp.partitions.slice().sort((a,b)=>b.load[0]-a.load[0] || b.load[1]-a.load[1] || b.load[2]-a.load[2]);
  s.phase = repairs ? 'repair':'write';
  for (const p of parts) {
    const old = repairs && json(s.entries[p.id]).entries;
    const selected = repairs?.filter(r=>old.some(e=>e.id===r.item));
    if (repairs && !selected.length) continue;
    const original = old && old.filter(e=>selected.some(r=>r.item===e.id));
    const topics = bp.topics.filter(t=>p.topics.includes(t.id) && (!old || original.some(e=>e.topic===t.id)));
    const targets = topics.flatMap(t=>t.references || []);
    const part = old ? {...p,topics:topics.map(t=>t.id),units:unique([...topics.flatMap(t=>t.sources),...original.flatMap(e=>e.sources)])} : p;
    const slice = {course:bp.course,length_mode:s.mode,no_figures:s.noFigures,topics,partitions:[part],
      references:bp.topics.filter(t=>targets.includes(t.id)).map(({id,name})=>({id,name}))};
    const file = name => pathFor(s,'分区条目',s.phase+'-'+p.id+'/'+name+'.json');
    const mdfile = name => pathFor(s,'分区条目',s.phase+'-'+p.id+'/'+name+'.md');
    const sources = files.map(f=>({...f, units:f.units.filter(u=>part.units.includes(u.id))})).filter(f=>f.units.length);
    // 模型读 md（载体整改 2026-12-20）：同一 JSON 派生可读件，json 字段仍保留给脚本/校验。
    const facts = {partition:p.id,sources:[save(file('sources'),sources)],blueprint_slice:save(file('slice'),slice),
      sources_doc:save(mdfile('sources'),sourcesMd(sources)),
      slice_doc:save(mdfile('slice'),blueprintMd(slice)),
      template:s.plan.template,terms:s.plan.terms,
      template_doc:save(mdfile('template'),templateMd(json(s.plan.template))),
      terms_doc:save(mdfile('terms'),termsMd(json(s.plan.terms))),
      length_mode:s.mode,entries_out:file('entries')};
    if (!s.noFigures) {
      facts.source_figures=file('figures');
      run('figures','--ingest',s.ingest,'--from',facts.blueprint_slice,'--partition-id',p.id,'--out',facts.source_figures);
      facts.figures_doc=save(mdfile('figures'),figuresMd(json(facts.source_figures)));
    }
    if (old) {
      facts.original=save(file('original'),original);
      facts.rework_items=selected.map(({item,problem,basis})=>({item,problem,basis}));
    }
    dispatch(s,'OB-write',facts);
  }
  must(current(s).length,'没有可派发的分区');
}

// G1 失败文本 → 条目级返工项（2026-12-19）：只认 raw 里出现的本轮条目 ID；非条目级返回空数组。
export function g1ToRework(raw, entries) {
  const fails = String(raw || '').split('\n').filter(l => /G1 FAIL/.test(l));
  const allIds = new Set(entries.flatMap(p => json(p).entries.map(x => x.id)));
  return [...allIds].filter(id => fails.some(l => l.includes(id))).map(id => ({
    item: id,
    problem: 'G1：' + (fails.find(l => l.includes(id)) || ('条目 ' + id + ' 未通过 G1 对账')).trim().slice(0, 280),
    basis: 'G1 门禁条目级发现',
  }));
}
function assemble(s, label) {
  const entries = Object.values(s.entries);
  const base = join(s.run,'draft-'+label);
  const draft = base+'.md', internal = base+'-internal.json', pdf = base+'.pdf';
  const shared = ['--blueprint',s.blueprint,'--ingest',s.ingest,...argsFor(entries),'--draft',draft,'--internal',internal];
  const discard = s.discard.length ? ['--discard',save(base+'-discard.json',s.discard)] : [];
  let count=s.trim || 0;
  while (true) {
    run('assemble',...shared,...discard,'--trim-count',String(count));
    const ledger=json(internal);
    // 内容偏离三态对账（见 cs-lessons L244）：forgot→返工，blocked/improved→记 gap 交复核；装配不终判。
    const forgot = [];
    for (const t of json(s.blueprint).topics) {
      const kept=ledger.items.filter(e=>e.topic===t.id);
      if (t.figure && kept.length && !kept.some(e=>e.figures?.some(g=>t.figure==='sketch' || !g.source.startsWith('速描')))) {
        const dev = s.deviations.find(d=>d.topic===t.id && d.missing?.some(m=>m.startsWith('必要图')));
        if (!dev || dev.kind==='forgot') forgot.push({item:kept[0].id, problem:'规划要求配图（'+t.figure+'）但条目未配：'+(dev?dev.reason:'未声明偏离'), basis:'规划 figure 对账'});
        else s.gaps.push('偏离规划（'+dev.kind+'）'+t.id+'：'+dev.reason);
      }
    }
    if (forgot.length && label==='initial') return {rework:forgot};
    if (forgot.length) s.gaps.push(...forgot.map(f=>'返工后仍未配图 '+f.item+'：'+f.problem));
    // 偏离账本交 G1：已声明 blocked/improved 的必答主题缺答案降 WARN（G1 内判），forgot 仍按缺答案 FAIL→返工。
    const devFile = s.deviations?.length ? save(join(s.run,'draft-'+label+'-deviations.json'),s.deviations) : null;
    // G1 条目级发现接返工回路：标签错/账实/未入账这类编写员改得动的转 repair 走既有返工；非条目级或返工后仍红才终态。
    try { s.gates.g1 = run('check','g1',...shared,...(devFile?['--deviations',devFile]:[])); }
    catch (e) {
      const raw = String(e?.message || e);
      const fails = raw.split('\n').filter(l => /G1 FAIL/.test(l));
      const rework = g1ToRework(raw, entries);
      s.gates.g1 = 'G1: FAIL ' + fails.length + ' 项\n' + fails.join('\n');
      if (label === 'initial' && rework.length) return { rework };
      must(false, 'G1 ' + (label === 'initial' ? '' : '返工后仍 ') + 'FAIL（' +
        (label === 'initial' ? '非条目级发现：结构/脚本层，生产不可修' : '一轮返工未消，条目级修复失败') + '）：\n - ' +
        (fails.length ? fails.join('\n - ') : raw.slice(0, 400)));
    }
    const rendered = run('render','--draft',draft,'--internal',internal,'--columns',s.columns,'--pdf',pdf);
    const pages = Number(/页数:\s*(\d+)/.exec(rendered)?.[1]);
    must(pages>0,'无法确定打印页数');
    if (s.mode==='single-sheet' && pages>2) {
      must(ledger.items.some(e=>e.priority!=='P1') && count<entries.reduce((n,p)=>n+json(p).entries.length,0),'一纸预算无法满足');
      count++; continue;
    }
    s.trim=count;
    s.art={draft,internal,pdf,pages,hashes:fileIndex([draft,internal,pdf,...figureFiles(ledger.items),...entries])};
    return ledger.items;
  }
}
function review(s,targets) {
  s.phase=targets?'confirm-changes':'verify';
  // trace_gaps：缺口清单路径，供复核回源时读（无 trace 的旧科目不带该字段）。
  const traceGaps = s.trace?.gaps?.length ? {trace_gaps:s.trace.gaps} : {};
  // G3 一次跑、两用（2026-12-18 审计 P1/⑨）：硬项结论与嫌疑清单同批落盘，
  // finish 复用不再重跑栅格化+彩检；硬项 FAIL 写进派单 g3_hard，复核不为物理违规背锅。
  const sp = pathFor(s,'嫌疑',s.phase+'-suspects.json');
  const hp = pathFor(s,'嫌疑',s.phase+'-hard.json');
  const g3args = ['--pdf',s.art.pdf,'--draft',s.art.draft,'--internal',s.art.internal,
    '--suspects',sp,'--hard',hp,
    ...(s.mode==='single-sheet'?['--length-mode','single-sheet']:[]),
    ...(s.max?['--max-pages',s.max]:[]),...(s.sheet?['--sheet-budget',s.sheet]:[])];
  let g3Text='';
  try { g3Text = run('check','g3',...g3args); }
  catch (e) {
    // 门禁红（exit 1）与门禁没跑（工具崩/缺失/用法错）是两回事：后者必须终态，
    // 否则 hp 不落盘→hard=[]→finish 报「G3: PASS」，未经机检就出厂（前轮同因复发）。
    must(exists(hp) && exists(sp),'G3 执行失败且未落嫌疑/硬项快照：'+String(e.message||e).slice(0,200));
  }
  must(exists(hp),'G3 硬项快照缺失，不得进复核');
  const hard = json(hp).hard_fails || [];
  s.g3_hard = hard;
  const suspectFields = {...(exists(sp) ? {g3_suspects:sp} : {}), ...(hard.length ? {g3_hard:hard} : {})};
  // 偏离账本落盘交复核评判（2026-12-20）：blocked/improved 是否成立由复核定，脚本不终判。
  const devFile = s.deviations?.length ? save(pathFor(s,'嫌疑',s.phase+'-deviations.json'),s.deviations) : null;
  // 模型读 md（载体整改 2026-12-20）：细目表与记账各派生一份可读件，json 字段保留给脚本/校验。
  const bpDoc = save(pathFor(s,'嫌疑',s.phase+'-blueprint.md'), blueprintMd(json(s.blueprint)));
  const internalDoc = save(pathFor(s,'嫌疑',s.phase+'-internal.md'), internalMd(json(s.art.internal)));
  dispatch(s,'OB-verify',{draft:s.art.draft,internal:s.art.internal,blueprint:s.blueprint,blueprint_doc:bpDoc,internal_doc:internalDoc,sources:s.sources,...traceGaps,...suspectFields,...(devFile?{deviations:devFile}:{}),...(targets?{targets}:{})});
}
function reassemble(s) {
  // G1 条目级返工首轮没有 initial 装配可对照（s.art 未设）：before 取空＝全部条目视为改动、定向全核。
  const before = s.art ? json(s.art.internal).items : [];
  const after=assemble(s,'r1');
  const byId=new Map(before.map(e=>[e.id,e]));
  const body = ({line_start,line_count,...item})=>item;
  const changed=after.filter(e=>!byId.has(e.id) || !isDeepStrictEqual(body(e),body(byId.get(e.id))));
  const touched = new Set([...changed,...before.filter(e=>s.discard.includes(e.id))].map(e=>e.topic));
  const topics=json(s.blueprint).topics;
  const affected=topics.filter(t=>t.references?.some(id=>touched.has(id))).map(t=>t.id);
  const targets=after.filter(e=>s.pending.includes(e.id) || affected.includes(e.topic) || changed.some(c=>c.id===e.id)).map(e=>e.id);
  if (targets.length) return review(s,targets);
  finish(s);
}

function finish(s) {
  must(s.verified && !s.verified.unchecked?.length && s.verified.status==='completed','独立复核未完成，不得定稿');
  // finish 复用 review 阶段同一次 g3 结果（不重跑栅格化/彩检）；硬项是脚本该管的物理事实，FAIL 即终判。
  must(Array.isArray(s.g3_hard),'缺 G3 硬项结论（未经 review 阶段检查）');
  if (s.g3_hard.length) {
    s.gates.g3='G3: FAIL '+s.g3_hard.length+' 项硬违规\n - '+s.g3_hard.join('\n - ');
    commit(s);
    must(false,'G3 硬项 FAIL：\n - '+s.g3_hard.join('\n - '));
  }
  s.gates.g3='G3: PASS 硬结构合规（嫌疑已交复核做实）';
  const stamp=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date()).replace(/[^0-9]/g,'').replace(/^(\d{8})(\d{4})$/,'$1-$2');
  const dir=join(s.subject,'开卷手册-'+stamp), file=join(dir,'开卷手册.pdf');
  must(!exists(dir),'成品目录已存在 '+dir);
  fs.mkdirSync(dir,{recursive:true});
  fs.copyFileSync(s.art.pdf,file);
  must(digest(file)===digest(s.art.pdf),'成品复制不完整');
  s.product={dir,file,stamp,hash:digest(file)};
  s.phase='done';s.finished=now();
  // 合并而非覆盖：装配/定向确认阶段 push 的偏离与剔除理由必须随成品交付（2026-12-20）。
  s.gaps=unique([...(s.gaps||[]),...(s.plan.gaps||[]),...s.jobs.flatMap(j=>{try{return output(j).gaps||[]}catch{return []}}),...s.discard.map(id=>'已剔除 '+id)]);
  commit(s);
}

export function dispatched(subject,key,agent) {
  assertLockOwner(subject);
  const s=json(record(subject)), job=s.jobs.find(j=>j.key===key);
  must(job && (!job.agent || (job.wakes||0)>=1 && (job.attempt||1)<2),'未知派单、重复登记或已用尽重派次数 '+key);
  must(digest(job.path)===job.hash,'派单被改写 '+key);
  if(job.agent)job.attempt=(job.attempt||1)+1;
  job.agent=agent;job.sent=now();job.wakes=0;commit(s);
  return {key,agent};
}

// 返回协调下一步要做的最小事实；产物细节留在盘上。
export function next(subject) {
  assertLockOwner(subject);
  const s=json(record(subject));
  // 失败态是终态（审计读取的唯一失败依据）：直接回报，不再进 processStage——
  // 否则会碰到尚未生成的 s.art（如 plan-0 失败后访问 s.art.hashes → TypeError）。
  if (s.phase==='failed') return out(s,{action:'fail',stage:'failed',reason:s.failure?.reason});
  // 规划复核 r3 判 fail（2026-12-20）：不自动继续、不降级下传，交协调决定重派新规划或阻断。
  if (s.phase==='planverify-failed') return out(s,{action:'planverify-failed',...s.planVerifyFailure});
  if (s.phase==='done') return out(s,{});
  const tool={'OB-plan':'subagent_obplan','OB-write':'subagent_obwrite','OB-verify':'subagent_obverify'};
  const pending=[];
  for (const job of current(s)) {
    if (exists(job.out)) {job.received=job.received||digest(job.out);continue;}
    if (!job.agent) return out(s,{action:'dispatch',tool:tool[job.kind],prompts:current(s).filter(j=>!j.agent&&!exists(j.out)).map(j=>j.path),inflight:current(s).filter(j=>j.agent).length});
    if ((job.wakes||0)<1) {job.wakes=(job.wakes||0)+1;commit(s);return out(s,{action:'wake',agent:job.agent,prompt:job.path});}
    // 冷唤醒无音：由协调核对代理是否仍在当前会话树。已消失且还有重派额度，可把同一张回执派给新代理。
    if ((job.attempt||1)<2) return out(s,{action:'lost',agent:job.agent,prompt:job.path,key:job.key,canRedispatch:true});
    return out(s,{action:'fail',stage:s.phase,reason:'代理无回执：'+job.agent});
  }
  if (s.phase==='confirm') return out(s,{action:'confirm',blueprint:s.blueprint});
  try {processStage(s);} catch(e) {s.phase='failed';s.failure={stage:s.phase,reason:e.message};commit(s);throw e;}
  commit(s);
  return next(subject);
}
function out(s,extra) {
  return {phase:s.phase,run:s.run,debug:s.debug,...(extra.prompts?.length===1?{prompt:extra.prompts[0]}:{}),...extra,...(s.phase==='done'?{action:'done',product:s.product,gaps:s.gaps}:{})};
}

export function confirm(subject,reviewed) {
  const s=json(record(subject));
  must(s.phase==='confirm','当前不在待确认阶段');
  if (reviewed) preparePlan(s,resolve(reviewed));
  else {const r=parse(s.blueprint);save(confirmed(s),r);s.compare='用户已确认本轮细目表';prepareWrites(s);}
  commit(s);
  return next(subject);
}
// 人能读的确认表；JSON 原件仍是生产依据。
function parse(file) {
  const bp=json(file);
  return '# '+bp.course+' · 已确认细目表\n\n确认时间：'+now()+'；模式：'+bp.length_mode+'\n\n## 主题\n\n| ID | 优先级 | 需成品级答案 | 主题 | 考场动作 | 源单元数 |\n|---|---|---|---|---|---|\n'
    +bp.topics.map(t=>'| '+[t.id,t.priority,t.needs_answer?'是':'否',t.name,t.exam_action,t.sources.length].join(' | ')+' |').join('\n')
    +'\n\n## 分区\n\n| 分区 | 源单元数 | 主题 |\n|---|---|---|\n'+bp.partitions.map(p=>'| '+[p.id,p.units.length,p.topics.join('、')].join(' | ')+' |').join('\n')+'\n';
}

const stageOf={'g0':null};
export function audit(subject,{singleSheet=false}={}) {
  const checks=[],add=(cmd,exit,detail='')=>checks.push({cmd,exit,detail});
  let s;try {s=json(record(subject));} catch {add('运行记录',1,'缺 current.json');return done(false);}
  if (s.phase!=='done') {add('收口',1,'阶段='+s.phase+(s.failure?' '+s.failure.reason:''));return done(false);}
  const pass=t=>typeof t==='string'&&/G\d: PASS/.test(t)&&!/G\d: FAIL|\bFAIL\b/.test(t);
  const gate=(name,g)=>add(name,pass(g)?0:1,String(g??'缺门禁结果').trim().split('\n').at(-1));
  gate('G0 源与规划',s.gates.g0);gate('G1 终稿对账',s.gates.g1);gate('G3 打印',s.gates.g3);
  const final=s.jobs.filter(j=>j.kind==='OB-verify').at(-1);
  try {
    const raw=final&&receipt('OB-verify-result',final.out).facts;
    // 定稿判据认生产已归一化的 s.verified：r3 判决「够不够好」时会把 incomplete+unchecked 收成
    // completed 并把未收敛项落 s.unresolved/gaps（见 confirm-changes 分支）。此时原始回执仍是
    // incomplete——审计若只看原始回执，会把「合规的带缺口交付」误判成复核未完成（2026-12-21 图像处理实测）。
    const v=s.verified;
    const rawOpen=raw&&(raw.status!=='completed'||raw.unchecked?.length);
    const unresolvedNote=(s.unresolved?.length>0)||(s.gaps||[]).some(g=>String(g).includes('未收敛项'));
    const g2ok=v&&v.status==='completed'&&!v.unchecked?.length&&Array.isArray(v.checked)&&raw&&(!rawOpen||unresolvedNote);
    add('G2 独立复核',g2ok?0:1,final?final.out:'缺复核');
    // 嫌疑做实对账：按稳定键 kind:word@line 一一对应，不用前缀计数（前轮同因复发）。
    const sv=final?json(final.path).facts?.g3_suspects:null;
    if (sv && exists(sv)) {
      const susp=json(sv).suspects||[];
      const problems=(v?.items||[]).map(i=>String(i.problem||''));
      const miss=susp.filter(x=>problems.filter(p=>p.startsWith('嫌疑：'+suspectKey(x))||p.includes('｜'+suspectKey(x)+'｜')).length!==1).map(suspectKey);
      const extra=problems.filter(p=>p.startsWith('嫌疑：')).length-susp.length;
      const fpNoBasis=(v?.items||[]).filter(i=>String(i.problem||'').startsWith('嫌疑：')&&i.disposition==='false-positive'&&!i.basis?.trim()).length;
      add('嫌疑逐条做实',(!miss.length&&extra===0&&!fpNoBasis)?0:1,
        '嫌疑 '+susp.length+' 条 / 未做实或重复 '+miss.join(',')+' / 夹带 '+extra+' / 误报缺依据 '+fpNoBasis);
    }
  }
  catch(e){add('G2 独立复核',1,e.message);}
  for (const j of s.jobs) {try {receipt(j.kind,j.path);receipt(j.kind+'-result',j.out);add('回执 '+j.key,0);} catch(e){add('回执 '+j.key,1,e.message);}}
  try {unchanged(s.art.hashes);must(digest(s.product.file)===s.product.hash,'成品被改动');add('版本与成品',0,s.product.file);} catch(e){add('版本与成品',1,e.message);}
  if (singleSheet) add('一纸模式',s.mode==='single-sheet'?0:1,s.mode);
  return done(!checks.some(c=>c.exit!==0));
  function done(ok){return {ok,verdict:ok?'PASS':'FAIL',checks,summary:ok?'当前轮次证据完整':'存在未过项',...(s?.product?{product:s.product.file,elapsedS:Math.round((Date.parse(s.finished)-Date.parse(s.started))/1000)}:{})};}
}

function processStage(s) {
  const jobs=current(s);
  if (s.phase.startsWith('plan-')) return checkPlan(s,jobs[0]);
  if (s.phase==='write') {
    s.entries=Object.fromEntries(jobs.map(j=>[output(j).partition,output(j).entries]));
    s.discard=[];
    // 偏离账本随 entries 文件走（ob-task write 写入）：forgot 待装配对账转 repair，blocked/improved 记 gap。
    s.deviations=jobs.flatMap(j=>json(output(j).entries).deviations || []);
    const res = assemble(s,'initial');
    if (res?.rework) { s.g1_rework = true; return prepareWrites(s, res.rework); }
    return review(s);
  }
  // 纵深防御：已装配就核版本；未装配（G1 返工首轮）才跳过——按 s.art 是否存在判断，
  // 不用 s.g1_rework 旗标（旗标不复位会让后续轮次永久跳过版本核对）。
  if (s.art) {
    unchanged(s.art.hashes);
  } else {
    must(s.g1_rework,'本轮尚未装配，无版本可核');
  }
  if (s.phase==='repair') {
    for (const job of jobs) {
      const {partition,entries}=output(job);
      const orig=json(s.entries[partition]);
      const patch=json(entries);
      const patches = new Map(patch.entries.map(e=>[e.id,e]));
      orig.entries=orig.entries.map(e=>patches.get(e.id) || e);
      // 返工若对同一主题重新声明偏离，以新声明为准（forgot→blocked 是合法升级：试过仍做不到）。
      if (patch.deviations?.length) {
        const byT=new Map((orig.deviations||[]).map(d=>[d.topic,d]));
        for (const d of patch.deviations) byT.set(d.topic,d);
        orig.deviations=[...byT.values()];
        s.deviations=[...new Map([...s.deviations,...patch.deviations].map(d=>[d.topic,d])).values()];
      }
      s.entries[partition]=save(pathFor(s,'分区条目','repair-'+partition+'/merged.json'),orig);
    }
    return reassemble(s);
  }
  const verdict=output(jobs[0]);
  must(Array.isArray(verdict.checked),'缺回源证据');
  s.verified=verdict;
  // 复核判「脚本误报」的项：记账留痕（含依据），不算 repair、不阻断定稿（脚本无权终判）。
  const fpItems=verdict.items.filter(i=>i.disposition==='false-positive');
  s.waived=unique([...(s.waived||[]),...fpItems.map(i=>({item:i.item,problem:i.problem,basis:i.basis}))]);
  if (s.phase==='confirm-changes') {
    const unhandled=verdict.items.filter(i=>i.disposition!=='false-positive');
    const open=unhandled.filter(i=>i.disposition==='repair' || i.disposition==='discard');
    if (verdict.status==='completed' && !verdict.unchecked.length && !unhandled.length) return finish(s);
    // 两轮改动口径（2026-12-20 用户裁定，与规划复核统一）：r1 全量 → 改 → r2 增量 → 改 → r3 仅确认。
    // r3 是判决不是新轮：只判「改动是否修妥、有无新错」，不再出新 repair；判决依据是「当前状态要不要重派/阻断」，
    // 不是「完美无瑕」——严重问题前两轮已收敛，小瑕疵每轮都能看出新的，以完美为准将永不通过。
    s.confirmRounds=(s.confirmRounds||0)+1;
    if (s.confirmRounds<=2 && open.length) {
      const repaired=unique([...open.filter(i=>i.disposition==='repair').map(i=>i.item)]);
      s.discard=unique([...s.discard,...open.filter(i=>i.disposition==='discard').map(i=>i.item)]);
      s.gaps.push('定向确认第 '+s.confirmRounds+' 轮未过，回退返工：'+open.map(i=>i.item).join('、'));
      if (repaired.length) return prepareWrites(s,open.filter(i=>i.disposition==='repair').map(i=>({item:i.item,problem:i.problem,basis:i.basis})));
      return reassemble(s);
    }
    // 应核未核（incomplete）不是偏离：有 unchecked 就重派定向复核，两轮内不强制完成（守住「未核≠通过」）。
    if (s.confirmRounds<=2 && verdict.unchecked.length) {
      s.gaps.push('定向确认第 '+s.confirmRounds+' 轮未核 '+verdict.unchecked.length+' 项，重派定向复核');
      return review(s,verdict.unchecked);
    }
    // r3 判决：改动轮用尽，剩余项只判「够不够好」——不通过则以 unresolved 定稿交人工，不无限重试。
    const rest=unique([...unhandled.map(i=>i.item),...verdict.unchecked]);
    s.gaps.push('两轮改动后仍有未收敛项，随成品交付待人工复核：'+rest.map(id=>id+'（'+(unhandled.find(i=>i.item===id)?.problem||'未核')+'）').join('；'));
    s.unresolved=rest;
    s.verified={...verdict,status:'completed',unchecked:[],items:verdict.items.filter(i=>i.disposition==='false-positive')};
    return finish(s);
  }
  must(s.phase==='verify','未知阶段 '+s.phase);
  s.discard=unique(verdict.items.filter(i=>i.disposition==='discard').map(i=>i.item));
  const repairs=verdict.items.filter(i=>i.disposition==='repair' && !s.discard.includes(i.item));
  s.pending=unique([...verdict.unchecked,...repairs.map(r=>r.item)]);
  if (repairs.length) return prepareWrites(s,repairs);
  if (s.discard.length) return reassemble(s);
  if (s.pending.length) return review(s,s.pending);
  must(verdict.status==='completed','复核缺失');
  finish(s);
}