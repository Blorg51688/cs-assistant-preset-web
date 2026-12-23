#!/usr/bin/env node
// 叶子只提交本职判断。产物展开、局部校验和结果信封共用一个入口。
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { parseConfirmedBlueprint } from './lib/ob-content.mjs';
import { blueprintMd } from './lib/ob-md.mjs';
import { OB_SCHEMAS, OB_PAYLOADS } from './handoff/ob-schemas.mjs';
import { json, save, run, receipt, sign, resultKey, requireThat as must, unique, hasAnswer, suspectKey } from './lib/ob-work.mjs';
import { describeSubmit, describeDispatch } from './handoff/engine.mjs';

// 契约两侧都讲：派单（要读什么）+ 提交（要交什么）；payload 主体形状以 OB_PAYLOADS 为唯一真相。
// 由来见 cs-lessons L252。
const template = {category:['公式','定义','步骤','实例','规则','原则','局限','答案'],sections:[{name:'节名',text:'本节正文',table:'可选二维数组'}], table:'首行为表头的二维数组', figures:[{id:'图号',source:'绝对路径或速描：结构',note:'可选图注'}], formulas:['独立显示公式（不含 $$，行内用 $…$）']};

// 提交契约（result 侧 + payload 主体）。
function contract(kind) {
  const resultKind = kind + '-result';
  const target = OB_SCHEMAS[resultKind] ? resultKind : kind;
  return describeSubmit(target, { payload: OB_PAYLOADS[kind] || null });
}
// 派单契约（派单侧）。
function dispatchContract(kind) {
  return describeDispatch(kind);
}
// 派单 kind → 处理函数。也是「合法 kind」的唯一清单（describe / --help / 提交校验共用）。
const HANDLERS = {'OB-plan':plan,'OB-write':write,'OB-verify':verify,'OB-planverify':verifyPlan};


function plan(f, data, {draft = false} = {}) {
  const {topics, partitions, terms} = data;
  must(Array.isArray(topics) && Array.isArray(partitions) && terms && typeof terms === 'object' && !Array.isArray(terms), contract('OB-plan'));
  // 用户审定的优先级、答案标记与题名优先于规划稿。
  if (f.reviewed_blueprint) {
    const {data}=parseConfirmedBlueprint(fs.readFileSync(f.reviewed_blueprint,'utf8'));
    must(Array.isArray(data?.topics),'审定表没有主题表');
    const own=new Map(topics.map(t=>[t.id,t]));
    for (const r of data.topics) {
      const cur=own.get(r.id);
      if (!cur) {if (r.name) topics.push({id:r.id,name:r.name,priority:r.priority,needs_answer:r.needs_answer===undefined?true:r.needs_answer,sources:[],exam_action:data._unavailable?.topics?'待补源':'审定新增',presentation:'full'});continue;}
      for (const k of ['name','priority','needs_answer','presentation']) if (r[k]!==undefined) cur[k]=r[k];
    }
  }
  const ids = new Set(topics.map(t => t.id));
  for (const t of topics) {
    must(t.exam_action?.trim() && t.sources?.length && ['full','concise','terse','index','table'].includes(t.presentation), '缺考场动作、源或呈现级别 ' + t.id);
    must(typeof t.needs_answer === 'boolean' && (t.presentation !== 'full' || t.needs_answer), '答案标记冲突 ' + t.id);
    must(!t.figure || ['image','sketch'].includes(t.figure), '图要求非法 ' + t.id);
    must((t.references || []).every(id => ids.has(id) && id !== t.id), '引用目标无效 ' + t.id);
  }
  const units = json(f.source_summary).units;
  const weights = new Map(units.map(u => [u.id, u.excerpt?.length || 1]));
  // 引用闭合在此当场查（2026-12-20 用户裁定：检测放最合适的位置）——规划层提交时就红，
  // 不攒到 G0 全链跑完才爆（2026-12-19 实测：00 分区塞 14 个信号 id，跑完 65 主题才 FAIL）。
  const unitIds = new Set(units.map(u => u.id));
  for (const p of partitions) {
    must(typeof p.id === 'string' && /^[\p{L}\p{N}_-]{1,40}$/u.test(p.id), '分区编号只能用文字、数字、_、-');
    const bad = (p.units || []).filter(u => !unitIds.has(u));
    must(!bad.length, '分区 ' + p.id + ' 引用了不存在的源单元：' + bad.slice(0, 8).join('、') + (bad.length > 8 ? ' 等 ' + bad.length + ' 项' : ''));
    must(Array.isArray(p.topics) && p.topics.length, '分区 ' + p.id + ' 没有 topic（每个分区至少挂一个主题）');
    const assigned = topics.filter(t => p.topics.includes(t.id));
    p.units = unique([...p.units, ...assigned.flatMap(t => t.sources)]);
    p.load = [assigned.filter(hasAnswer).length, assigned.filter(t => t.figure).length, p.units.reduce((n,id) => n+(weights.get(id)||0),0)];
  }
  const bp = {course:dirname(dirname(dirname(f.run))).split('/').pop(),length_mode:f.length_mode,topics,partitions};
  // 规划复核轮次提交时即校；回执存在性与 verdict 由 checkPlan 校（同一判据不跑两遍）。由来见 L253。
  // --draft 只出脚本产物给 ob-check / planverify 读，不签回执、不要求 plan_verify（当时还没复核）。
  const pv = data.plan_verify || [];
  if (!draft) {
    const rounds = pv.map((x) => x.round);
    must(rounds.length > 0, 'plan_verify 至少要有一轮（提交前必经规划复核，见 persona「提交前必经规划复核」）');
    must(rounds[0] === 'r1', 'plan_verify 第一轮必须是 r1（现有：' + rounds.join('→') + '）');
    must(new Set(rounds).size === rounds.length, 'plan_verify 轮次重复：' + rounds.join('→'));
  }
  const out = {blueprint:save(f.blueprint_out,bp), partitions:save(f.partitions_out,partitions),
    template:save(f.template_out,template), terms:save(f.terms_out,terms), gaps:data.gaps,
    self_check:data.self_check, plan_verify:pv};
  if (draft) {
    const mdPath = String(out.blueprint).replace(/\.json$/i, '') + '.md';
    out.blueprint_doc = save(mdPath, blueprintMd(bp));
  }
  return out;
}

function write(f, data) {
  const bp = json(f.blueprint_slice);
  const ids = new Set(bp.partitions[0].units);
  const entries = data.entries;
  must(Array.isArray(entries), contract('OB-write'));
  const tmap = new Map(bp.topics.map(t => [t.id, t]));
  for (const e of entries) {
    must(typeof e.id === 'string' && e.id.trim() && e.id.length <= 40 && !/[\r\n/]/.test(e.id), '条目 ID 无效');
    must(e.sources?.length && e.sources.every(s => ids.has(s)), '越区或缺来源 ' + e.id);
    // text 内换行会被装配 oneLine() 折成空格（每条目一行「名｜正文」）——层次结构必须走 sections/table，
    // 叶子层当场拒，不等定向复核发现「分层缩进在 PDF 里被压平」（2026-12-19 人机交互 T05-GOMS-ans）。
    must(typeof e.text === 'string' && !/[\r\n]/.test(e.text),
      '条目 ' + e.id + ' 的 text 含换行——装配会折成单段，层次改用 sections[{name,text}] 或 table，别在 text 内换行缩进');
    must(!e.figures?.length || !bp.no_figures, '本轮禁图');
    // 叶子层就拦：答案类＝考场要誊写的成品答案，只属「要成品答案」的主题（hasAnswer：needs_answer 或 full）——不到 G1 才红。
    if (e.category === '答案') must(hasAnswer(tmap.get(e.topic)),
      '答案类条目 ' + e.id + ' 的主题 ' + e.topic + ' 不要求成品答案（答案只用于 needs_answer=true 或 presentation=full 的主题，其余用 定义/规则/原则/公式/步骤）');
  }
  if (f.rework_items) {
    const original = json(f.original);
    const expected = new Map(original.map(e => [e.id,e.topic]));
    must(entries.length === expected.size && entries.every(e => expected.has(e.id) && expected.get(e.id) === e.topic), '只允许原题原 ID 点名返工');
  }
  // 内容偏离三态对账（见 cs-lessons L244）：声明 blocked/improved 入账放行、未声明记 forgot 转返工。
  // 答案/配图要求项未落地不再拒收；复核裁定偏离是否成立。
  const declared = new Map((data.deviations || []).map(d => [d.topic, d]));
  for (const d of data.deviations || []) must(tmap.has(d.topic), '偏离声明的主题不在本区：' + d.topic);
  const deviations = [];
  // 初稿：全主题对账（含「整题漏做」）；返工：只对提交条目涉及的主题对账（未点名的主题不在本轮范围）。
  const scope = f.original ? new Set(entries.map(e => e.topic)) : new Set(bp.topics.map(t => t.id));
  for (const t of bp.topics) {
    const own = entries.filter(e => e.topic === t.id);
    if (!f.original && (hasAnswer(t) || t.priority !== 'P3')) must(own.length, '缺主题 ' + t.id);
    if (!scope.has(t.id)) continue;
    const need = [];
    if (hasAnswer(t) && !own.some(e => e.category === '答案')) need.push('答案条目');
    if (t.figure && !own.some(e => e.figures?.some(g => t.figure === 'sketch' || !g.source.startsWith('速描')))) need.push('必要图（' + t.figure + '）');
    if (!need.length) continue;
    const d = declared.get(t.id);
    deviations.push(d ? {topic: t.id, kind: d.kind, reason: d.reason, missing: need}
                      : {topic: t.id, kind: 'forgot', reason: '规划要求未落地且未声明偏离：' + need.join('、'), missing: need});
  }
  const file = save(f.entries_out, {partition:f.partition, entries, deviations});
  run('assemble','--blueprint',f.blueprint_slice,'--entries',file,'--length-mode','standard',
    '--draft',file+'.preview.md','--internal',file+'.preview.json');
  return {partition:f.partition,entries:file,gaps:data.gaps,
    ...(data.deviations?.length ? {deviations: data.deviations} : {})};
}

function verify(f, data) {
  const {status, checked, unchecked, items} = data;
  const all = json(f.internal).items;
  const ids = new Set(all.map(e=>e.id));
  const seen = [...checked,...unchecked];
  must(seen.length === unique(seen).length && [...seen,...items.map(it=>it.item)].every(id=>ids.has(id)), '条目 ID 重复、冲突或不属于本稿');
  const answers = new Set(json(f.blueprint).topics.filter(hasAnswer).map(t=>t.id));
  const required = f.targets || all.filter(e=>answers.has(e.topic) || e.category === '答案' || e.figures?.length).map(e=>e.id);
  must(required.every(id=>seen.includes(id)), '应核项必须列入 checked 或 unchecked ' + required.filter(id=>!seen.includes(id)).join(','));
  if (!f.targets && all.some(e=>!required.includes(e.id))) must(seen.some(id=>!required.includes(id)), '缺普通条目回源抽样');
  must((status === 'completed') === (unchecked.length === 0), '未核项与完成状态不符');
  // 脚本嫌疑必须逐条做实（2026-12-18 审计 P1）：有 g3_suspects 却零 items＝假绿放行；
  // 每条嫌疑的归宿由复核写进 items（repair/discard 指向条目，false-positive 的 problem 以「嫌疑：」开头）。
  const susp = f.g3_suspects ? json(f.g3_suspects).suspects || [] : [];
  if (susp.length) {
    // 逐条对账（2026-12-19 审计 P1）：每条嫌疑的稳定键 kind:word@line 必须在某条 item 的 problem 里出现一次，
    // 不许同一 item 写多条前缀凑数、也不许一条 key 对应多条。三态皆可，只有 false-positive 要 basis。
    const keys = susp.map(suspectKey);
    const problems = items.map((it) => String(it.problem || ''));
    for (const k of keys) {
      const hits = problems.filter((p) => p.startsWith('嫌疑：' + k) || p.includes('｜' + k + '｜')).length;
      must(hits === 1, '嫌疑 ' + k + ' 必须且只能被一条 item 做实（现有 ' + hits + ' 条；problem 写「嫌疑：' + k + '｜结论」）');
    }
    const marked = problems.filter((p) => p.startsWith('嫌疑：')).length;
    must(marked === keys.length, '做实条数 ' + marked + ' 与嫌疑数 ' + keys.length + ' 不符（不许夹带无关「嫌疑：」项）');
    must(items.filter((it) => it.disposition === 'false-positive').every((it) => String(it.basis || '').trim()), 'false-positive 必须写 basis（为何嫌疑不成立）');
    const ids = items.map((it) => it.item);
    must(new Set(ids).size === ids.length, '复核 items 的条目 ID 不得重复');
    const dispo = new Set(items.map((it) => it.item + '|' + it.disposition));
    must(!items.some((it) => dispo.has(it.item + '|repair') && dispo.has(it.item + '|false-positive')), '同一条目不得同时 repair 与 false-positive');
  }
  return {status,checked,unchecked,items,gaps:data.gaps || []};
}

// 规划复核提交（2026-12-20）：判结构性 6 条，不判内容；r2/r3 必须只交点名项。
function verifyPlan(f, data) {
  const {status, checked, unchecked, items} = data;
  must(data.round === f.round, '轮次不符：派单 ' + f.round + '，提交 ' + data.round);
  // 结构判据的合法 item 集合＝本稿全部主题 id 与分区 id。
  const bp = json(f.blueprint);
  // 合法 item 集＝主题 id + 分区 id + 嫌疑清单里点到的键（g0_suspects 有单元级嫌疑，如「未入选单元」「引用越界」，
  // 单元 id 不在 blueprint 里；只认嫌疑清单自己给出的，不放开任意字符串）。
  const suspKeys = new Set((f.g0_suspects ? (json(f.g0_suspects).suspects || []) : []).flatMap(x => [x.word, x.line]).filter(Boolean).map(String));
  const legal = new Set([...(bp.topics || []).map(t => t.id), ...(bp.partitions || []).map(p => p.id), ...suspKeys]);
  const seen = [...checked, ...unchecked];
  must(seen.length === unique(seen).length && [...seen, ...items.map(it => it.item)].every(id => legal.has(id)),
    '条目 ID 重复、冲突或不属于本稿（只能是本稿主题或分区 id）');
  must((status === 'completed') === (unchecked.length === 0), '未核项与完成状态不符');
  // r2/r3 增量：只允许核派单点名的项（防「第二遍全量」）。
  if (f.targets?.length) must(seen.every(id => f.targets.includes(id)), '增量轮只核点名项：' + seen.filter(id => !f.targets.includes(id)).join(','));
  // r3 是确认不是新轮：只判改动是否修妥，不许再出新 repair（否则等于又一轮改动）。
  if (f.round === 'r3') must(!items.some(it => it.disposition === 'repair'),
    'r3 只做确认判决，不得再出 repair（两轮改动已用尽；判「够不够好」而非「完美」）');
  // 嫌疑逐条做实（与内容复核同口径）。
  const susp = f.g0_suspects ? json(f.g0_suspects).suspects || [] : [];
  if (susp.length) {
    const keys = susp.map(suspectKey);
    const problems = items.map(it => String(it.problem || ''));
    for (const k of keys) {
      const hits = problems.filter(p => p.startsWith('嫌疑：' + k) || p.includes('｜' + k + '｜')).length;
      must(hits === 1, '嫌疑 ' + k + ' 必须且只能被一条 item 做实（problem 写「嫌疑：' + k + '｜结论」）');
    }
    must(items.filter(it => it.disposition === 'false-positive').every(it => String(it.basis || '').trim()),
      'false-positive 必须写 basis');
  }
  const ids = items.map(it => it.item);
  must(new Set(ids).size === ids.length, '复核 items 的条目 ID 不得重复');
  const dispo = new Set(items.map(it => it.item + '|' + it.disposition));
  must(!items.some(it => dispo.has(it.item + '|repair') && dispo.has(it.item + '|false-positive')),
    '同一条目不得同时 repair 与 false-positive');
  return {round: data.round, status, checked, unchecked, items};
}

function main([path, flag, input]) {
  if (!path || path === '--help') return console.log(
    'ob-task.mjs <派单绝对路径>                     # 读派单：打印事实 + 派单契约 + 提交契约\n' +
    '       ob-task.mjs describe <kind>            # 查契约（kind 如 OB-plan）：派单侧 + 提交侧都讲\n' +
    '       ob-task.mjs <派单> --draft <文件|->      # 规划草稿：产出 blueprint/partitions/template/terms/md（不签回执）\n' +
    '       ob-task.mjs <派单> --submit <文件|->    # 提交（- 从 stdin 读）\n' +
    '       ob-task.mjs <本级派单> --dispatch <kind> <facts.json>   # 叶子签发下级派单');
  // 契约查询（2026-12-20 契约零开销）：模型不必再读源码或猜字段——这一条就是契约的唯一入口。
  if (path === 'describe') {
    const kind = flag;
    // 合法 kind 只认 HANDLERS（＝能真正提交的那几个）。若不校验，schema 有而 handler 没有的 kind
    // 也能"查得到契约"，叶子照着填却在提交时报「未知派单」——正是「漏 kind」事故的复发路径。
    must(Object.hasOwn(HANDLERS, kind), '未知派单 kind：' + kind + '（可用：' + Object.keys(HANDLERS).join(' / ') + '）');
    // 两侧都讲：派单侧（要读哪些文件/签发时要填哪些字段）＋ 提交侧（要写哪些字段）。
    // 上一版只讲 result 侧 → --dispatch 照着填报「多余字段」（审计 P0-B）。
    return console.log(dispatchContract(kind) + '\n\n' + '='.repeat(60) + '\n\n' + contract(kind));
  }
  // 叶子签发下级派单（2026-12-20）：规划派规划复核用它。facts 里的 run 必须与上级派单一致，
  // 防跨轮误签；key 由 run id + 时间戳生成，保证唯一。
  if (flag === '--dispatch') {
    const [kindD, factsFile] = process.argv.slice(4);
    // 白名单与 describe 同源（审计 P1）：能用 --dispatch 签发的 kind 集合＝HANDLERS 的键，
    // 而不是 OB_SCHEMAS 的全部键——两处口径不一致时，会出现「查得到契约却签不出去」。
    must(Object.hasOwn(HANDLERS, kindD), '未知派单 kind：' + kindD + '（可用：' + Object.keys(HANDLERS).join(' / ') + '）');
    must(factsFile, '需要 facts.json 路径');
    const parent = json(path), pf = parent.facts;
    const facts = json(factsFile);
    must(facts.run === pf.run, '签发派单的 run 必须与上级一致');
    for (const k of ['blueprint', 'unit_list', 'receipt_out']) must(facts[k], '签发缺字段 ' + k);
    // 规划复核读 md（载体整改 2026-12-20）：从 facts.blueprint 派生可读件 blueprint_doc（同目录 .md），
    // 规划只需给 blueprint 路径，不必自己渲染。
    if (kindD === 'OB-planverify' && !facts.blueprint_doc) {
      const mdPath = String(facts.blueprint).replace(/\.json$/i, '') + '.md';
      facts.blueprint_doc = save(mdPath, blueprintMd(json(facts.blueprint)));
    }
    // 派单与结果分离：派单写到 run 下的独立路径，receipt_out 仍是「结果」落点（与 ob-production.dispatch 同约定）。
    const key = String(pf.run).split('/').pop() + '-' + kindD.toLowerCase().replace(/[^a-z]/g, '') + '-' + Date.now().toString(36);
    const jobPath = join(pf.run, key + '.json');
    must(!fs.existsSync(jobPath), '派单已存在：' + jobPath);
    sign(kindD, {...facts, run: pf.run}, key, jobPath);
    return console.log(jobPath);
  }
  const kind = json(path).kind;
  must(Object.hasOwn(HANDLERS,kind), '未知派单');
  const task = receipt(kind,path), f = task.facts;
  if (!flag) return console.log(JSON.stringify({kind,...f,submit:contract(kind)},null,2));
  if (flag === '--draft') {
    must(kind === 'OB-plan' && input, '--draft 只用于 OB-plan 且需 <文件|->');
    let raw;
    if (input === '-') { raw=''; const b=Buffer.alloc(65536); for(;;){const n=fs.readSync(0,b); if(!n)break; raw+=b.toString('utf8',0,n);} }
    else raw=fs.readFileSync(input,'utf8');
    const draftOut = plan(f, JSON.parse(raw), {draft:true});
    return console.log(JSON.stringify(draftOut,null,2));
  }
  must(flag === '--submit' && input && !fs.existsSync(f.receipt_out),'需 --submit 文件或 -，已有回执不得覆盖');
  let raw;
  if (input === '-') { raw=''; const b=Buffer.alloc(65536); for(;;){const n=fs.readSync(0,b); if(!n)break; raw+=b.toString('utf8',0,n);} }
  else raw=fs.readFileSync(input,'utf8');
  const data=JSON.parse(raw);
  const output = HANDLERS[kind](f,data);
  // receipt_out 只在 schema 声明了它的 kind 上加（OB-planverify-result 必填；其余 kind 无此字段，加了会判多余）。
  const needOut = Object.hasOwn(OB_SCHEMAS[kind + '-result'].fields, 'receipt_out');
  const facts = {run:f.run,...(needOut ? {receipt_out:f.receipt_out} : {}),...(f.debug ? {debug:f.debug}:{}),...output};
  sign(kind+'-result',facts,resultKey(task,facts),f.receipt_out);
  console.log(f.receipt_out);
}
try { main(process.argv.slice(2)); } catch(e) { console.error(e.stack||e.message); process.exitCode=1; }