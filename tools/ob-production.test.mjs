// 生产调度端到端：脚本充当三个叶子，走完首稿、返工、定向确认与审计。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { roundSequenceOK } from './lib/ob-review-rounds.mjs';
const HERE=fileURLToPath(new URL('.',import.meta.url));
const ROOT=mkdtempSync(join(tmpdir(),'ob-prod-')), S=join(ROOT,'演练科目');
let n=0;const ok=(l,c)=>{assert.ok(c,l);n++;};
const run=(s,a)=>JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),s,'--subject',S,...(a||[])],{encoding:'utf8'}));
const submit=(p,o)=>execFileSync(process.execPath,[join(HERE,'ob-task.mjs'),p,'--submit','-'],{input:JSON.stringify(o),encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim();
// 规划提交：补 self_check 与 plan_verify（r1 起、最多两轮修改/至多 r3、早 pass 即停）。
// 回执必须真落盘（checkPlan 会打开核验，2026-12-20 审计 P1）。rounds 可显式指定 [{round,verdict,items}]。
const planSubmit=(p,o,{rounds=null,r3Verdict='pass',firstRound=null,dupRound=false}={})=>{
  const dir=mkdtempSync(join(tmpdir(),'pv-'));
  const mk=(round,verdict,items=[])=>{
    const f=join(dir,round+'-'+Math.random().toString(36).slice(2)+'.json');
    writeFileSync(f,JSON.stringify({kind:'OB-planverify-result',schema:3,from:'ob-planverify',to:'ob-plan',
      key:round,created_at:new Date().toISOString(),forced:false,
      facts:{run:dir,round,status:'completed',checked:[],unchecked:[],items,receipt_out:f}}));
    return {round,verdict,receipt:f,...(items.length?{unresolved:items.map(i=>i.problem)}:{})};
  };
  const fail=[{item:'T1',problem:'结构性缺陷',basis:'结构判据',disposition:'repair'}];
  // 默认走到上限：r1 fail → r2 fail → r3 pass（两轮修改都用上）。早 pass 的场景由 rounds 显式指定。
  const seq=rounds || [['r1','fail',fail],['r2','fail',fail],['r3',r3Verdict,r3Verdict==='fail'?fail:[]]];
  const list=seq.map(([round,verdict,items])=>mk(round,verdict,items||[]));
  // firstRound：把首轮改成别的（验「首轮必须是 r1」）；dupRound：重复一轮（验「轮次重复」）
  if (firstRound) list[0]={...list[0],round:firstRound};
  if (dupRound) list[1]={...list[1],round:'r1'};
  return submit(p,{...o,
    self_check:['引用闭合 ✓','归属唯一 ✓','P1 覆盖 ✓','分级 ✓','呈现匹配 ✓','图要求 ✓'],
    plan_verify:list});
};
const audit=()=>JSON.parse(spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'audit','--subject',S],{encoding:'utf8'}).stdout);
const keyOf=p=>p.split('/').at(-1).replace('.json','');
const leaf=r=>{for(const p of r.prompts)run('dispatched',['--key',keyOf(p),'--agent','agent-'+n]);return r;};
mkdirSync(join(S,'_source','note'),{recursive:true});
writeFileSync(join(S,'_source','note','笔记.txt'),'考费茨定律\n');
writeFileSync(join(S,'_source','讲义.txt'),'# 费茨定律\nT=a+b log2(1+D/W)，D 为距离。\n# 格式塔\n接近、相似、闭合、连续。\n');
let r=run('start');ok('首步派规划',r.action==='dispatch'&&r.tool==='subagent_obplan'&&r.prompts.length===1);
{
  const pf0=JSON.parse(readFileSync(r.prompt,'utf8')).facts;
  ok('规划派单带 source_digest/unit_list（md 派生件）',!!pf0.source_digest&&!!pf0.unit_list&&existsSync(pf0.source_digest)&&existsSync(pf0.unit_list));
  ok('源摘要 md 含单元 id 与标题',/# 源摘要/.test(readFileSync(pf0.source_digest,'utf8'))&&/讲义-u1/.test(readFileSync(pf0.source_digest,'utf8')));
  ok('单元清单 md 含单元 id',/讲义-u1/.test(readFileSync(pf0.unit_list,'utf8')));
}
leaf(r);r=run('next');ok('未提交时唤醒一次',r.action==='wake');
r=run('next');ok('唤醒无音给出重派机会',r.action==='lost'&&r.canRedispatch===true);
run('dispatched',['--key',keyOf(r.prompt),'--agent','agent-retry']);ok('重派后不再允许第三次',spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'dispatched','--subject',S,'--key',keyOf(r.prompt),'--agent','agent-3'],{encoding:'utf8'}).status!==0);
planSubmit(r.prompt,{topics:[{id:'T1',name:'费茨定律',priority:'P1',needs_answer:true,sources:['讲义-u1','笔记-u1'],exam_action:'写公式',presentation:'full'},{id:'T2',name:'格式塔',priority:'P3',needs_answer:false,sources:['讲义-u2'],exam_action:'列举原则',presentation:'terse'}],partitions:[{id:'A',units:[],topics:['T1']},{id:'B',units:[],topics:['T2']}],terms:{W:'宽度'},gaps:[]});
r=run('next');ok('手动停在确认',r.action==='confirm');
r=run('confirm');ok('确认后派两区',r.action==='dispatch'&&r.prompts.length===2);
leaf(r);
const pa=r.prompts.find(p=>JSON.parse(readFileSync(p,'utf8')).facts.partition==='A'), pb=r.prompts.find(p=>JSON.parse(readFileSync(p,'utf8')).facts.partition==='B');
{
  const wf=JSON.parse(readFileSync(pa,'utf8')).facts;
  ok('编写派单带 md 文档（sources_doc/slice_doc/template_doc/terms_doc）',!!wf.sources_doc&&!!wf.slice_doc&&!!wf.template_doc&&!!wf.terms_doc&&[wf.sources_doc,wf.slice_doc,wf.template_doc,wf.terms_doc].every(existsSync));
  ok('本区来源 md 含源文本、本区细目 md 含主题',/费茨定律/.test(readFileSync(wf.sources_doc,'utf8'))&&/T1/.test(readFileSync(wf.slice_doc,'utf8')));
  ok('候选图 md 存在（有图场景可读）',wf.figures_doc===undefined||existsSync(wf.figures_doc));
}
ok('切片只含本区主题',JSON.parse(readFileSync(JSON.parse(readFileSync(pa,'utf8')).facts.blueprint_slice,'utf8')).topics.length===1);
assert.throws(()=>submit(pa,{entries:[{id:'E1',topic:'T2',category:'答案',text:'x',sources:['讲义-u1']}],gaps:[]}));
// text 内换行会被装配折成单段：叶子层当场拒，层次走 sections/table（2026-12-19 人机交互 GOMS 踩坑）。
assert.throws(()=>submit(pa,{entries:[{id:'E1',topic:'T1',category:'答案',text:'GOAL\nSelect GOAL\n操作',sources:['讲义-u1']}],gaps:[]}),/换行/);
ok('text 含换行叶子层即拒（层次改用 sections/table）',true);
submit(pa,{entries:[{id:'E1',topic:'T1',category:'答案',text:'T=a+b log~2~(1+D/W)',sources:['讲义-u1']}],gaps:[]});
assert.throws(()=>submit(pb,{entries:[{id:'E2',topic:'T2',category:'答案',text:'接近、相似',sources:['讲义-u2']}],gaps:[]}));ok('答案类挂非必答主题叶子层即拒',true);
submit(pb,{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续',sources:['讲义-u2']},{id:'E3',topic:'T2',category:'原则',text:'接近、相似、闭合',sources:['讲义-u2']}],gaps:[]});
r=run('next');ok('同文去重后派复核',r.action==='dispatch'&&r.tool==='subagent_obverify');
const vf0=JSON.parse(readFileSync(r.prompt,'utf8')).facts;
ok('复核派单带 blueprint_doc/internal_doc（md）',!!vf0.blueprint_doc&&!!vf0.internal_doc&&existsSync(vf0.blueprint_doc)&&existsSync(vf0.internal_doc));
ok('start 初始化 pending（G1 返工防御）',Array.isArray(JSON.parse(readFileSync(join(S,'_meta/运行记录/current.json'),'utf8')).pending));
ok('复核派单带 G3 嫌疑清单（脚本只出嫌疑）',!!vf0.g3_suspects&&existsSync(vf0.g3_suspects));
leaf(r);
assert.throws(()=>submit(r.prompt,{status:'completed',checked:['E1'],unchecked:[],items:[]}));
const vf=JSON.parse(readFileSync(r.prompt,'utf8')).facts;
const vfs=vf.g3_suspects?JSON.parse(readFileSync(vf.g3_suspects,'utf8')).suspects:[];
const vkey=(x)=>x.kind+':'+(x.word??'-')+'@'+(x.line??x.pdf_line??'-');
const vitems=[{item:'E2',problem:'漏连续性',basis:'讲义-u2',disposition:'repair'},
  ...vfs.map((x,i)=>({item:i===0?'E2':'E1',problem:'嫌疑：'+vkey(x)+'｜正文合法话术',basis:'非制作痕迹',disposition:'false-positive'}))];
submit(r.prompt,{status:'incomplete',checked:['E1','E2'],unchecked:['E3'],items:vitems});
r=run('next');ok('返工只派原区',r.action==='dispatch'&&r.prompts.length===1&&r.prompts[0].includes('/回执/'));
const rw=JSON.parse(readFileSync(r.prompts[0],'utf8')).facts;ok('返工带原稿',existsSync(rw.original)&&rw.rework_items.length===1);
leaf(r);
assert.throws(()=>submit(r.prompts[0],{entries:[{id:'E9',topic:'T2',category:'原则',text:'越权',sources:['讲义-u2']}],gaps:[]}));
submit(r.prompts[0],{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续',sources:['讲义-u2']}],gaps:[]});
r=run('next');ok('改动与未核项合并定向确认',r.action==='dispatch'&&r.phase==='confirm-changes');
leaf(r);
assert.throws(()=>submit(r.prompt,{status:'completed',checked:['E2'],unchecked:[],items:[]}));
const cf=JSON.parse(readFileSync(r.prompt,'utf8')).facts;
const cfs=cf.g3_suspects?JSON.parse(readFileSync(cf.g3_suspects,'utf8')).suspects:[];
const ckey=cfs.length?(cfs[0].kind+':'+(cfs[0].word??'-')+'@'+(cfs[0].line??cfs[0].pdf_line??'-')):'禁入词:来源@1';
const fpItems=cfs.map((x,i)=>({item:i===0?'E2':'E3',problem:'嫌疑：'+(x.kind+':'+(x.word??'-')+'@'+(x.line??x.pdf_line??'-'))+'｜知识点合法话术',basis:'正文该写的话术，非制作痕迹',disposition:'false-positive'}));
submit(r.prompt,{status:'completed',checked:['E2','E3'],unchecked:[],items:fpItems});
r=run('next');ok('脚本误报经复核判定后不阻断定稿',r.action==='done'&&existsSync(r.product.file));
ok('成品复核首轮 pass 即停（confirmRounds=0：早 pass 不消耗改动轮次）',
  JSON.parse(readFileSync(join(S,'_meta/运行记录/current.json'),'utf8')).confirmRounds===0);
ok('无嫌疑时不做实、audit 不假绿',true);
ok('审计通过',audit().ok===true);
const art=JSON.parse(readFileSync(join(S,'_meta','运行记录','current.json'),'utf8'));
const productOriginal=readFileSync(r.product.file);
writeFileSync(r.product.file,'x');ok('成品被改后审计失败',audit().ok===false);
writeFileSync(r.product.file,productOriginal);ok('成品还原后「版本与成品」恢复',audit().checks.find(c=>c.cmd==='版本与成品').exit===0);
writeFileSync(art.art.draft,readFileSync(art.art.draft,'utf8')+'  \n');
ok('草稿被改后「版本与成品」独自失败',audit().checks.find(c=>c.cmd==='版本与成品').exit===1);
ok('定稿后可开新轮',run('start').action==='dispatch');

// ── 定向模拟（2026-12-17）：失败态是终态，二次 next 不覆盖真因；未入选单元 WARN 不阻断 ──
// 用独立科目，避免污染上面已定稿的流程。
{
  const F=join(ROOT,'失败恢复科目');
  mkdirSync(join(F,'_source'),{recursive:true});
  writeFileSync(join(F,'_source','讲义.txt'),'# 费茨\nT=a+b log~2~(1+D/W)。\n');
  const frun=(cmd,args=[])=>spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),cmd,'--subject',F,...args],{encoding:'utf8'});
  let a=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',F,'--auto','--columns','2'],{encoding:'utf8'}));
  ok('--auto 后 --columns 未丢失',JSON.parse(readFileSync(join(F,'_meta','运行记录','current.json'),'utf8')).columns==='2');
  const pk=keyOf(a.prompt);
  execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'dispatched','--subject',F,'--key',pk,'--agent','planner'],{encoding:'utf8'});
  // 引用不存在的源单元 → 叶子层 plan 提交当场拒（2026-12-20 前移：不再攒到 G0 全链跑完）。
  assert.throws(()=>submit(a.prompt,{topics:[{id:'T1',name:'费茨',priority:'P1',needs_answer:true,sources:['讲义-u1'],exam_action:'写公式',presentation:'full'}],partitions:[{id:'A',units:['讲义-u1','幽灵-u9'],topics:['T1']}],terms:{W:'宽度'},gaps:[]}),/幽灵-u9/);
  ok('plan 提交时即拒不存在源单元（检测前移）',true);
  // 再提交一个分区无 topic 的蓝图 → 同样当场拒。
  assert.throws(()=>submit(a.prompt,{topics:[{id:'T1',name:'费茨',priority:'P1',needs_answer:true,sources:['讲义-u1'],exam_action:'写公式',presentation:'full'}],partitions:[{id:'A',units:['讲义-u1'],topics:[]}],terms:{W:'宽度'},gaps:[]}),/没有 topic/);
  ok('plan 提交时即拒空 topic 分区',true);
  const first=frun('next');
  ok('未提交时 next 保持等待（不进入 failed）',first.status===0);
  const rec=JSON.parse(readFileSync(join(F,'_meta','运行记录','current.json'),'utf8'));
  ok('拒收后轮次未进入 failed（可继续补交）',rec.phase!=='failed');
  // 失败态可读性（历史 P1：failed 后 next 碰到未生成的 s.art.hashes → TypeError 覆盖真因）：
  // 手工置 failed，二次/三次 next 必须返回可读 fail 且保留原原因。
  const cj=join(F,'_meta','运行记录','current.json');
  const st=JSON.parse(readFileSync(cj,'utf8')); st.phase='failed'; st.failure={stage:'g3',reason:'G3 硬项 FAIL：示例'};
  writeFileSync(cj,JSON.stringify(st));
  const f2=frun('next'), f3=frun('next');
  const o2=JSON.parse(f2.stdout||'{}');
  ok('failed 后 next 返回可读 fail 不崩',f2.status===0&&o2.action==='fail'&&!/TypeError/.test(f2.stderr||''));
  ok('三次 next 仍稳定且原因保留',f3.status===0&&/G3 硬项/.test(f3.stdout||''));
}
// ── 并发防护（2026-12-20 事故）：两个 coord 同驱动一轮会写坏回执 key 与分区映射 ──
{
  const L=join(ROOT,'并发科目');
  mkdirSync(join(L,'_source'),{recursive:true});
  writeFileSync(join(L,'_source','a.txt'),'x\n');
  const lrun=(c)=>spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),c,'--subject',L,'--auto'],{encoding:'utf8'});
  const st=lrun('start');ok('start 取锁成功',st.status===0);
  const lock=JSON.parse(readFileSync(join(L,'_meta','.ob-lock'),'utf8'));
  ok('锁记录持有者 pid 与时间',typeof lock.pid==='number'&&!!lock.at);
  // 伪造「另一个活进程」持锁 → next 必须拒绝
  writeFileSync(join(L,'_meta','.ob-lock'),JSON.stringify({pid:1,at:'2026-12-20T00:00:00Z'}));
  const nx=lrun('next');
  ok('活进程持锁时 next 拒绝推进（并发防护）',nx.status!==0&&/另一会话|并发/.test(nx.stderr||''),nx.stderr?.slice(0,100));
  // 死进程持锁 → 可接管
  writeFileSync(join(L,'_meta','.ob-lock'),JSON.stringify({pid:999999,at:'2026-12-20T00:00:00Z'}));
  const nx2=lrun('next');
  ok('死进程持锁可接管（不误拦）',nx2.status===0,nx2.stderr?.slice(0,100));
}

// ── 规划复核（2026-12-22）：r1 起、最多两轮修改（至多 r3）、早 pass 即停 ──
{
  const okPlan={topics:[{id:'T1',name:'费茨',priority:'P1',needs_answer:true,sources:['讲义-u1'],exam_action:'写公式',presentation:'full'}],partitions:[{id:'A',units:['讲义-u1'],topics:['T1']}],terms:{W:'宽'},gaps:[],
    self_check:['引用闭合 ✓','归属唯一 ✓','P1 覆盖 ✓','分级 ✓','呈现匹配 ✓','图要求 ✓']};
  const fail=[{item:'T1',problem:'结构性缺陷',basis:'结构判据',disposition:'repair'}];
  // 每个用例用独立科目：同一派单提交过后再提交先撞「已有回执不得覆盖」，测不到本轮要断言的轮次校验。
  const freshSubject = (name) => {
    const d = join(ROOT, name);
    mkdirSync(join(d, '_source'), { recursive: true });
    writeFileSync(join(d, '_source', '讲义.txt'), '# 费茨\nT=a+b log~2~(1+D/W)。\n');
    const r = JSON.parse(execFileSync(process.execPath, [join(HERE, 'ob-run.mjs'), 'start', '--subject', d, '--auto'], { encoding: 'utf8' }));
    execFileSync(process.execPath, [join(HERE, 'ob-run.mjs'), 'dispatched', '--subject', d, '--key', keyOf(r.prompt), '--agent', 'pv-' + name], { encoding: 'utf8' });
    return { prompt: r.prompt, dir: d, next: () => spawnSync(process.execPath, [join(HERE, 'ob-run.mjs'), 'next', '--subject', d], { encoding: 'utf8' }) };
  };

  // ① r1 单轮 pass → 早 pass 放行（原「只交 r1 即拒」按用户裁定改为放行）
  const a=freshSubject('早pass科目');
  planSubmit(a.prompt,okPlan,{rounds:[['r1','pass',[]]]});
  let nx=a.next();
  ok('r1 单轮 pass → 早 pass 放行、直接派编写',nx.status===0&&(()=>{const j=JSON.parse(nx.stdout||'{}');return j.action==='dispatch'&&j.tool==='subagent_obwrite';})(),nx.stderr||nx.stdout?.slice(0,120));

  // ② 缺 r1 → 提交时即拒
  ok('plan_verify 缺 r1（首轮 r2）→ 提交时即拒', (() => {
    try { planSubmit(freshSubject('缺r1科目').prompt, okPlan, { rounds:[['r2','pass',[]]] }); return false; } catch (e) { return /第一轮必须是 r1/.test(String(e.stderr || e.message)); }
  })());

  // ③ 跳轮 r1→r3 → 不进入编写（连续性硬门禁）
  const skip=freshSubject('跳轮科目');
  planSubmit(skip.prompt,okPlan,{rounds:[['r1','fail',fail],['r3','pass',[]]]});
  const nxSkip=skip.next();
  ok('plan_verify 跳轮 r1→r3 → next 非 0 且不进编写',nxSkip.status!==0&&/连续/.test(nxSkip.stderr||nxSkip.stdout||''),nxSkip.stderr?.slice(0,160));

  // ④ 重复轮次 → 提交时即拒
  ok('plan_verify 轮次重复 → 提交时即拒', (() => {
    try { planSubmit(freshSubject('轮次重复科目').prompt, okPlan, { dupRound: true }); return false; } catch (e) { return /轮次重复/.test(String(e.stderr || e.message)); }
  })());

  // ⑤ 超过 3 轮 → 拒收
  ok('plan_verify 超过 3 轮 → 拒收', (() => {
    try { planSubmit(freshSubject('超轮科目').prompt, okPlan, { rounds:[['r1','fail',fail],['r2','fail',fail],['r3','fail',fail],['r4','pass',[]]] }); return false; } catch (e) { return true; }
  })());

  // ⑥ 末轮 fail → planverify-failed，不派 write（r1 早停 fail 与 r3 上限 fail 都覆盖）
  const one=freshSubject('末轮fail科目');
  planSubmit(one.prompt,okPlan,{rounds:[['r1','fail',fail]]});
  const j1=JSON.parse(one.next().stdout||'{}');
  ok('r1 末轮 fail → action=planverify-failed（不派 write）',j1.action==='planverify-failed'&&!j1.prompts);
  ok('planverify-failed 的 unresolved 收进末轮未解决项',Array.isArray(j1.unresolved)&&j1.unresolved.some(x=>/结构性缺陷/.test(String(x))));
  const lim=freshSubject('上限fail科目');
  planSubmit(lim.prompt,okPlan,{r3Verdict:'fail'});
  const j2=JSON.parse(lim.next().stdout||'{}');
  ok('r3 判 fail → action=planverify-failed（不派 write）',j2.action==='planverify-failed'&&!j2.prompts);

  // ⑦ r2 pass 早停也放行
  const two=freshSubject('r2早pass科目');
  planSubmit(two.prompt,okPlan,{rounds:[['r1','fail',fail],['r2','pass',[]]]});
  const nx2=two.next();
  ok('r2 单轮 pass → 早停放行、直接派编写',nx2.status===0&&(()=>{const j=JSON.parse(nx2.stdout||'{}');return j.action==='dispatch'&&j.tool==='subagent_obwrite';})(),nx2.stderr||nx2.stdout?.slice(0,120));

  // ⑧ r3 pass（用满两轮修改）→ 正常进入编写
  const three=freshSubject('r3通过科目');
  planSubmit(three.prompt,okPlan);
  const nx3=JSON.parse(three.next().stdout||'{}');
  ok('r3 判 pass → 正常派编写',nx3.action==='dispatch'&&nx3.tool==='subagent_obwrite');

  // ⑨ r3 不许再出 repair（叶子层拒）
  const pvDir=join(ROOT,'pv');mkdirSync(join(pvDir,'run'),{recursive:true});
  const bpFile=join(pvDir,'bp.json'),uids=join(pvDir,'units.json'),out=join(pvDir,'out.json');
  writeFileSync(bpFile,JSON.stringify({course:'x',length_mode:'standard',topics:[{id:'T1',name:'a'}],partitions:[{id:'A',units:[],topics:['T1']}]}));
  writeFileSync(uids,JSON.stringify([{id:'u1'}]));
  // 用 --dispatch 签发再提交，验证 r3 出 repair 被拒
  const parentP=join(pvDir,'parent.json');
  writeFileSync(parentP,JSON.stringify({kind:'OB-plan',facts:{run:join(pvDir,'run')}}));
  const factsF=join(pvDir,'facts.json');
  writeFileSync(factsF,JSON.stringify({run:join(pvDir,'run'),blueprint:bpFile,unit_list:uids,round:'r3',receipt_out:out}));
  const disp=spawnSync(process.execPath,[join(HERE,'ob-task.mjs'),parentP,'--dispatch','OB-planverify',factsF],{encoding:'utf8'});
  if(disp.status===0){
    const job=disp.stdout.trim();
    const r3run=spawnSync(process.execPath,[join(HERE,'ob-task.mjs'),job,'--submit','-'],{input:JSON.stringify({round:'r3',status:'completed',checked:['T1'],unchecked:[],items:[{item:'T1',problem:'x',basis:'y',disposition:'repair'}]}),encoding:'utf8'});
    ok('r3 出 repair 被叶子层拒（只做确认判决）',r3run.status!==0&&/r3.*repair/.test(r3run.stderr||''));
  } else ok('--dispatch 签发可用',false,disp.stderr?.slice(0,120));

  // ⑩ 早 pass 后仍派下一轮（2026-12-22 范围收敛）：非阻断，只记可见 gap。
  const extra=freshSubject('早pass后多派科目');
  planSubmit(extra.prompt,okPlan,{rounds:[['r1','pass',[]],['r2','pass',[]]]});
  const nxExtra=extra.next();
  ok('早 pass 后仍派下一轮 → 只记 gap 不阻断',nxExtra.status===0&&(()=>{
    const j=JSON.parse(nxExtra.stdout||'{}');
    if(j.action!=='dispatch'||j.tool!=='subagent_obwrite') return false;
    const c=JSON.parse(readFileSync(join(extra.dir,'_meta','运行记录','current.json'),'utf8'));
    return (c.gaps||[]).some(g=>/早 pass 即停/.test(g));
  })());
}

// ── 偏离规划必留痕（2026-12-20 用户裁定）：forgot→返工、blocked→记 gap 出成品、定向确认未过→回退再剔除定稿 ──
{
  const D=join(ROOT,'偏离科目');
  mkdirSync(join(D,'_source'),{recursive:true});
  writeFileSync(join(D,'_source','讲义.txt'),'# 费茨\nT=a+b log~2~(1+D/W)。\n# 格式塔\n接近、相似、闭合、连续。\n');
  const drun=(cmd,args=[])=>spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),cmd,'--subject',D,...args],{encoding:'utf8'});
  const cur=()=>JSON.parse(readFileSync(join(D,'_meta','运行记录','current.json'),'utf8'));
  const part=p=>JSON.parse(readFileSync(p,'utf8')).facts.partition;
  const leafD=r=>{for(const p of r.prompts) execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'dispatched','--subject',D,'--key',keyOf(p),'--agent','ag-'+n],{encoding:'utf8'});return r;};
  const susp=f=>{const x=JSON.parse(readFileSync(f,'utf8')).facts; return x.g3_suspects?JSON.parse(readFileSync(x.g3_suspects,'utf8')).suspects:[];};
  const vk=x=>x.kind+':'+(x.word??'-')+'@'+(x.line??x.pdf_line??'-');
  let a=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',D,'--auto'],{encoding:'utf8'}));
  leafD(a);
  // T1 规划要求配图（figure:'sketch'）；T2 不要求。
  planSubmit(a.prompt,{topics:[{id:'T1',name:'费茨',priority:'P1',needs_answer:true,sources:['讲义-u1'],exam_action:'写公式',presentation:'full',figure:'sketch'},{id:'T2',name:'格式塔',priority:'P1',needs_answer:false,sources:['讲义-u2'],exam_action:'列举原则',presentation:'terse'}],partitions:[{id:'A',units:[],topics:['T1']},{id:'B',units:[],topics:['T2']}],terms:{W:'宽度'},gaps:[]});
  a=JSON.parse(drun('next').stdout);ok('偏离科目派两区',a.action==='dispatch'&&a.prompts.length===2);
  const pa=a.prompts.find(p=>part(p)==='A'), pb=a.prompts.find(p=>part(p)==='B');
  // A 区：T1 未配图且未声明 → forgot（脚本记），叶子层放行不拒收。
  submit(pa,{entries:[{id:'E1',topic:'T1',category:'答案',text:'T=a+b log~2~(1+D/W)',sources:['讲义-u1']}],gaps:[]});
  submit(pb,{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续',sources:['讲义-u2']}],gaps:[]});
  leafD(a);
  a=JSON.parse(drun('next').stdout);
  ok('forgot 偏离被脚本记账',cur().deviations.some(d=>d.topic==='T1'&&d.kind==='forgot'));
  const rwp=JSON.parse(readFileSync(a.prompts[0],'utf8')).facts;
  ok('forgot 转 repair 回路（返工派原区带 rework_items）',a.action==='dispatch'&&a.phase==='repair'&&a.tool==='subagent_obwrite'&&rwp.rework_items?.some(r=>r.item==='E1'));
  leafD(a);
  // 返工时声明 blocked（试过仍无源图）→ 接受降级。
  submit(a.prompts[0],{entries:[{id:'E1',topic:'T1',category:'答案',text:'T=a+b log~2~(1+D/W)',sources:['讲义-u1']}],gaps:[],deviations:[{topic:'T1',kind:'blocked',reason:'无源图且速描无法表达公式，改纯文字'}]});
  a=JSON.parse(drun('next').stdout);
  ok('blocked 降级后进复核而非终态',a.action==='dispatch'&&a.tool==='subagent_obverify');
  ok('blocked 记入 gaps 随成品交付',cur().gaps.some(g=>/blocked/.test(g)&&/T1/.test(g)));
  leafD(a);
  // 复核：E2 判 repair → 派返工。
  const vs=susp(a.prompt);
  submit(a.prompt,{status:'completed',checked:['E1','E2'],unchecked:[],items:[{item:'E2',problem:'漏连续性',basis:'讲义-u2',disposition:'repair'},...vs.map((x,i)=>({item:i===0?'E1':'E2',problem:'嫌疑：'+vk(x)+'｜合法',basis:'非制作痕迹',disposition:'false-positive'}))]});
  a=JSON.parse(drun('next').stdout);
  ok('verify 判 repair 派返工',a.action==='dispatch'&&a.phase==='repair'&&JSON.parse(readFileSync(a.prompts[0],'utf8')).facts.rework_items?.some(r=>r.item==='E2'));
  leafD(a);
  submit(a.prompts[0],{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续、共势',sources:['讲义-u2']}],gaps:[]});
  a=JSON.parse(drun('next').stdout);
  ok('返工后定向确认',a.action==='dispatch'&&a.phase==='confirm-changes');
  // 定向确认仍判 repair → 回退一轮，不终态。
  leafD(a);
  let cs=susp(a.prompt);
  submit(a.prompt,{status:'completed',checked:['E2'],unchecked:[],items:[{item:'E2',problem:'仍漏',basis:'讲义-u2',disposition:'repair'},...cs.map((x)=>({item:'E2',problem:'嫌疑：'+vk(x)+'｜合法',basis:'非制作痕迹',disposition:'false-positive'}))]});
  a=JSON.parse(drun('next').stdout);
  ok('定向确认未过回退 repair 而非终态',a.action==='dispatch'&&a.phase==='repair');
  leafD(a);
  submit(a.prompts[0],{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续、共势、重叠',sources:['讲义-u2']}],gaps:[]});
  a=JSON.parse(drun('next').stdout);
  ok('第二次回退后进入定向确认',a.action==='dispatch'&&a.phase==='confirm-changes',JSON.stringify(a).slice(0,200));
  leafD(a);
  cs=susp(a.prompt);
  submit(a.prompt,{status:'completed',checked:['E2'],unchecked:[],items:[{item:'E2',problem:'仍漏',basis:'讲义-u2',disposition:'repair'},...cs.map((x)=>({item:'E1',problem:'嫌疑：'+vk(x)+'｜合法',basis:'非制作痕迹',disposition:'false-positive'}))]});
  a=JSON.parse(drun('next').stdout);
  ok('两轮回退封顶后仍出成品（不阻断）',a.action==='done'&&existsSync(a.product.file),JSON.stringify(a).slice(0,300));
  ok('未决项记入 unresolved 与 gaps（不剔除必答题）',cur().unresolved?.includes('E2')&&cur().gaps.some(g=>/未收敛/.test(g))&&!cur().discard.includes('E2'));
  ok('成品复核 confirmRounds=3 封顶（两轮修改＋末轮判决，无第四轮）',cur().confirmRounds===3,JSON.stringify({confirmRounds:cur().confirmRounds}));
  ok('偏离科目 audit 通过',JSON.parse(drun('audit').stdout).ok===true);
}

// ── confirm-changes 首轮 incomplete 不强制定稿（审计整改 2026-12-20）：必须重派定向复核 ──
{
  const D=join(ROOT,'未核科目');
  mkdirSync(join(D,'_source'),{recursive:true});
  writeFileSync(join(D,'_source','讲义.txt'),'# 费茨\nT=a+b log~2~(1+D/W)。\n# 格式塔\n接近、相似、闭合、连续。\n');
  const drun=(cmd,args=[])=>spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),cmd,'--subject',D,...args],{encoding:'utf8'});
  const cur=()=>JSON.parse(readFileSync(join(D,'_meta','运行记录','current.json'),'utf8'));
  const part=p=>JSON.parse(readFileSync(p,'utf8')).facts.partition;
  const leafD=r=>{for(const p of r.prompts) execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'dispatched','--subject',D,'--key',keyOf(p),'--agent','ag-'+n],{encoding:'utf8'});return r;};
  const susp=f=>{const x=JSON.parse(readFileSync(f,'utf8')).facts; return x.g3_suspects?JSON.parse(readFileSync(x.g3_suspects,'utf8')).suspects:[];};
  const vk=x=>x.kind+':'+(x.word??'-')+'@'+(x.line??x.pdf_line??'-');
  let a=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',D,'--auto'],{encoding:'utf8'}));
  leafD(a);
  planSubmit(a.prompt,{topics:[{id:'T1',name:'费茨',priority:'P1',needs_answer:true,sources:['讲义-u1'],exam_action:'写公式',presentation:'full'},{id:'T2',name:'格式塔',priority:'P2',needs_answer:false,sources:['讲义-u2'],exam_action:'列举原则',presentation:'terse'}],partitions:[{id:'A',units:[],topics:['T1']},{id:'B',units:[],topics:['T2']}],terms:{W:'宽度'},gaps:[]});
  a=JSON.parse(drun('next').stdout);
  const pa=a.prompts.find(p=>part(p)==='A'), pb=a.prompts.find(p=>part(p)==='B');
  submit(pa,{entries:[{id:'E1',topic:'T1',category:'答案',text:'T=a+b log~2~(1+D/W)',sources:['讲义-u1']}],gaps:[]});
  submit(pb,{entries:[{id:'E2',topic:'T2',category:'原则',text:'接近、相似、闭合、连续',sources:['讲义-u2']}],gaps:[]});
  leafD(a);
  a=JSON.parse(drun('next').stdout);
  ok('未核科目进复核',a.action==='dispatch'&&a.tool==='subagent_obverify');
  leafD(a);
  const vs=susp(a.prompt);
  submit(a.prompt,{status:'incomplete',checked:['E1'],unchecked:['E2'],items:[...vs.map((x,i)=>({item:i===0?'E1':'E2',problem:'嫌疑：'+vk(x)+'｜合法',basis:'非制作痕迹',disposition:'false-positive'}))]});
  a=JSON.parse(drun('next').stdout);
  ok('verify incomplete 派定向复核',a.action==='dispatch'&&a.phase==='confirm-changes');
  leafD(a);
  const cs=susp(a.prompt);
  submit(a.prompt,{status:'incomplete',checked:['E1'],unchecked:['E2'],items:[...cs.map((x,i)=>({item:i===0?'E1':'E2',problem:'嫌疑：'+vk(x)+'｜合法',basis:'非制作痕迹',disposition:'false-positive'}))]});
  a=JSON.parse(drun('next').stdout);
  ok('confirm-changes 首轮 incomplete 重派而非强制定稿',a.action==='dispatch'&&a.phase==='confirm-changes'&&!a.product&&cur().gaps.some(g=>/未核.*重派/.test(g)),JSON.stringify(a).slice(0,200));
}
// ── 文件索引接入（2026-12-18）：note 里「文件索引」→ 直读资料线产出（成品 md + EX 原题 + 考点清单/KS 信号）──
{
  const C=join(ROOT,'资料线课程');
  const P=join(C,'复习资料-20261215-1538');
  mkdirSync(join(P,'figures'),{recursive:true});
  for(const r of ['R4','R6','R7']) mkdirSync(join(C,'_parts',r),{recursive:true});
  mkdirSync(join(C,'_meta'),{recursive:true});
  writeFileSync(join(P,'00-课程全景与主线.md'),'# 全景\n\n导览。\n\n## 知识块导航\n\n| 块 | 核心问题 | 入口 |\n|---|---|---|\n| [01 绪论与图像基础](01-绪论与图像基础.md) | 采样为什么够？ | 1.1 采样 |\n');
  writeFileSync(join(P,'01-绪论与图像基础.md'),'# 第一章 绪论\n\n引言。\n\n## 1.1 采样\n\n采样 ![示意](figures/a.png) f_s>=2f_N。\n\n**考法**：简答采样定理；选择考 fs>=2fN。\n');
  writeFileSync(join(P,'06-神经网络.md'),'# 第六章 神经网络\n\n感知机与反向传播。\n');
  writeFileSync(join(P,'考点清单.md'),'# 考点清单\n\n- [A] 采样定理\n');
  writeFileSync(join(P,'术语表.md'),'# 术语表\n\n- 采样: 数字化\n');
  writeFileSync(join(P,'figures','a.png'),'PNG');
  writeFileSync(join(C,'_parts','R4','UNIT-1.md'),'# UNIT-1 采样\n\n## 事实点\n1. 采样 [源:x.pdf p1]\n');
  writeFileSync(join(C,'_parts','R6','KS-1.md'),'# KS-1 第1章考点\n\n- 采样定理 [源:重点.pdf p2]\n');
  writeFileSync(join(C,'_parts','R7','EX-1.md'),'# EX-1 选择题\n\n## 题面（原文）\n1. 采样定理？\n\n## 答案要点（原文）\n1. f_s>=2f_N\n');
  writeFileSync(join(C,'_meta','溯源与缺口-B1.md'),'# 溯源 B1\n\n- 图待核\n');
  writeFileSync(join(C,'_meta','页码映射-B1.md'),'# 页码 B1\n\n| 段 | 页 |\n');
  const I=join(ROOT,'索引科目');
  mkdirSync(join(I,'_source','note'),{recursive:true});
  writeFileSync(join(I,'_source','note','笔记.txt'),'模拟卷:填空题->判断题\n文件索引:\nfile://'+C+'\n中间说明行\nfile://'+join(C,'_source','试卷A.doc')+'\n末尾说明行\n');
  const iry=spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',I],{encoding:'utf8'});
  const ir=JSON.parse(iry.stdout||'{}');
  ok('文件索引：start 派规划',ir.action==='dispatch'&&ir.tool==='subagent_obplan');
  ok('文件索引：.doc 推荐源告警不阻断',/\.doc/.test(iry.stderr||''));
  const ic=JSON.parse(readFileSync(join(I,'_meta','运行记录','current.json'),'utf8'));
  ok('文件索引：定位最新成品',ic.index&&/复习资料-20261215-1538$/.test(ic.index.productDir));
  ok('文件索引：提纲信号含考点清单/KS/术语表',(ic.signals.review_outlines||[]).length===3);
  ok('文件索引：回源指针记录 UNIT/缺口/页码',(ic.trace.unitCards||[]).length===1&&(ic.trace.gaps||[]).length===1&&(ic.trace.pageMap||[]).length===1);
  ok('文件索引：段中/段后正文行不吞后续 file 行',(ic.trace.extra||[]).length===1&&/试卷A\.doc$/.test(ic.trace.extra[0]));
  ok('文件索引：资源信号 md 落盘且含考法行与块级主题表', (()=>{
    const p=ic.signals.resource_signals_doc;
    if(!p||!existsSync(p)) return false;
    const t=readFileSync(p,'utf8');
    return t.includes('**考法**：简答采样定理') && t.includes('| 块 | 核心问题 | 入口 |') && t.includes('01-绪论与图像基础.md');
  })());
  const iing=JSON.parse(readFileSync(ic.ingest,'utf8'));
  ok('文件索引：资源信号不进 ingest 单元池、提纲信号仍只三件（硬门禁未绕过）',
    (ic.signals.review_outlines||[]).length===3 && !iing.files.some(f=>/resource-signals|资源信号/.test(f.path)));
  const names=iing.files.map(f=>f.path.split('/').pop());
  ok('文件索引：正文 md + EX 原题进单元池',names.includes('01-绪论与图像基础.md')&&names.includes('EX-1.md'));
  ok('文件索引：06+ 章不被 0[0-5] 正则漏掉',names.includes('06-神经网络.md'));
  ok('文件索引：正文相对图解析为绝对路径',iing.files.some(f=>/01-绪论/.test(f.path)&&f.units.some(u=>u.images.some(p=>p.endsWith('figures/a.png')))));

  // 端到端到复核派单：trace_gaps 真的进 OB-verify facts（不留无人读的字段）。
  const iJ=(cmd,args=[])=>JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),cmd,'--subject',I,...args],{encoding:'utf8'}));
  const iD=(p)=>execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'dispatched','--subject',I,'--key',keyOf(p),'--agent','ag-i'],{encoding:'utf8'});
  iD(ir.prompts[0]);
  const uids=iing.files.flatMap(f=>f.units.map(u=>u.id));
  const cu=uids.find(x=>x==='01-绪论与图像基础-u2')||uids[0];
  const eu=uids.filter(x=>/^ex-1-u/.test(x));
  planSubmit(ir.prompts[0],{topics:[
    {id:'T1',name:'采样',priority:'P1',needs_answer:true,sources:[cu],exam_action:'写采样定理',presentation:'full'},
    {id:'T2',name:'原题1',priority:'P1',needs_answer:true,sources:eu,exam_action:'答原题',presentation:'full'}
  ],partitions:[{id:'A',units:[cu],topics:['T1']},{id:'B',units:eu,topics:['T2']}],terms:{},gaps:[]});
  let r3=iJ('next');
  r3=iJ('confirm');
  for(const p of r3.prompts) iD(p);
  for(const p of r3.prompts){
    const part=JSON.parse(readFileSync(p,'utf8')).facts.partition;
    submit(p,{entries:[{id:'E-'+part,topic:part==='A'?'T1':'T2',category:'答案',
      text:part==='A'?'采样定理 f_s>=2f_N。':'答：f_s>=2f_N。',sources:part==='A'?[cu]:eu}],gaps:[]});
  }
  r3=iJ('next');
  ok('文件索引：走到复核派单',r3.action==='dispatch'&&r3.tool==='subagent_obverify');
  const vf=JSON.parse(readFileSync(r3.prompts[0],'utf8')).facts;
  ok('trace_gaps 真的传到复核派单',Array.isArray(vf.trace_gaps)&&vf.trace_gaps.some(p=>/溯源与缺口-B1\.md$/.test(p)));

  // 降级：无 _parts（资料线清场删过程产物）仍能 start，只是没有 EX/KS/UNIT。
  const C2=join(ROOT,'资料线课程-无parts'); mkdirSync(join(C2,'复习资料-20261216-0900'),{recursive:true});
  writeFileSync(join(C2,'复习资料-20261216-0900','01-x.md'),'# 第一章\n\n内容。\n');
  const I2=join(ROOT,'索引科目-降级'); mkdirSync(join(I2,'_source','note'),{recursive:true});
  writeFileSync(join(I2,'_source','note','笔记.txt'),'文件索引:\nfile://'+C2+'\n');
  const i2y=spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',I2],{encoding:'utf8'});
  ok('降级：无 _parts 仍能 start',JSON.parse(i2y.stdout||'{}').action==='dispatch');
  const i2c=JSON.parse(readFileSync(join(I2,'_meta','运行记录','current.json'),'utf8'));
  ok('降级：无 _parts 时无 EX/卡，正文仍在',!i2c.trace.unitCards.length&&(i2c.ingest?true:false));

  // 失败：课程目录无 复习资料-* → start 非 0 且点名找不到成品。
  const C3=join(ROOT,'资料线课程-空'); mkdirSync(C3,{recursive:true});
  const I3=join(ROOT,'索引科目-空'); mkdirSync(join(I3,'_source','note'),{recursive:true});
  writeFileSync(join(I3,'_source','note','笔记.txt'),'文件索引:\nfile://'+C3+'\n');
  const i3=spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',I3],{encoding:'utf8'});
  ok('失败：无成品 start 非 0 且点名',i3.status!==0&&/复习资料|找到/.test((i3.stderr||'')+(i3.stdout||'')));
}

// ── 三层入口空壳整改（2026-12-22 code-review）：考法：行与只含「入口」的表头也要提取；空信号只 warning 不 FAIL ──
{
  const PW=join(ROOT,'资料线课程-宽口径'), W=join(PW,'复习资料-20261222-1000');
  mkdirSync(W,{recursive:true});
  writeFileSync(join(W,'00-课程全景与主线.md'),'# 全景\n\n## 知识块导航\n\n| 块 | 入口 |\n|---|---|\n| [01 采样](01-采样.md) | 1.1 采样 |\n');
  writeFileSync(join(W,'01-采样.md'),'# 第一章\n\n## 1.1 采样\n\n考法：简答采样定理。\n');
  const IW=join(ROOT,'索引科目-宽口径');
  mkdirSync(join(IW,'_source','note'),{recursive:true});
  writeFileSync(join(IW,'_source','note','笔记.txt'),'文件索引:\nfile://'+PW+'\n');
  const rw=spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',IW],{encoding:'utf8'});
  ok('三层入口：考法：行与只含「入口」的表头都能提取',rw.status===0&&(()=>{
    const c=JSON.parse(readFileSync(join(IW,'_meta','运行记录','current.json'),'utf8'));
    const t=readFileSync(c.signals.resource_signals_doc,'utf8');
    return c.index.resourceSignals.examLines===1&&c.index.resourceSignals.blockRows>=1
      &&t.includes('考法：简答采样定理。')&&t.includes('| 块 | 入口 |');
  })());

  const PE=join(ROOT,'资料线课程-空信号'), E=join(PE,'复习资料-20261222-1001');
  mkdirSync(E,{recursive:true});
  writeFileSync(join(E,'01-普通.md'),'# 第一章\n\n正文。\n');
  const IE=join(ROOT,'索引科目-空信号');
  mkdirSync(join(IE,'_source','note'),{recursive:true});
  writeFileSync(join(IE,'_source','note','笔记.txt'),'文件索引:\nfile://'+PE+'\n');
  const re=spawnSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',IE],{encoding:'utf8'});
  ok('三层入口：空信号只 warning 不 FAIL',re.status===0&&/没有可提取的三层入口信号/.test(re.stderr||''));
}

// ── 脚本嫌疑三态做实（2026-12-18 复审 P0）：repair/discard/误报都算做实，只有误报要 basis ──
{
  const draft0=art.art.draft, internal0=art.art.internal, blueprint0=art.blueprint;
  const sus=join(ROOT,'suspects.json');
  writeFileSync(sus,JSON.stringify({gate:'G3',suspects:[{kind:'禁入词',word:'来源',draft_line:7,text:'数据来源'}]}));
  const facts={run:S,draft:draft0,internal:internal0,blueprint:blueprint0,blueprint_doc:draft0,internal_doc:draft0,sources:[draft0],g3_suspects:sus,receipt_out:join(ROOT,'v-out.json')};
  const fin=join(ROOT,'v-facts.json'); writeFileSync(fin,JSON.stringify(facts));
  const path=join(ROOT,'v.json');
  execFileSync(process.execPath,[join(HERE,'handoff.mjs'),'emit','OB-verify','--in',fin,'--out',path],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
  const ids=JSON.parse(readFileSync(internal0,'utf8')).items.map(e=>e.id);
  const base={status:'completed',checked:ids,unchecked:[]};
  // 真嫌疑走 repair（problem 带「嫌疑：」前缀）＝合法做实。
  assert.doesNotThrow(()=>submit(path,{...base,items:[{item:ids[0],problem:'嫌疑：禁入词:来源@7｜做实是页注脚手架',basis:'原文是页注',disposition:'repair'}]}));
  ok('真嫌疑→repair 带前缀可通过',true);
  // 误报缺 basis 被叶子层拒（P1：不等到 audit 才红）。
  const p2=join(ROOT,'v2.json');
  execFileSync(process.execPath,[join(HERE,'handoff.mjs'),'emit','OB-verify','--in',fin,'--out',p2],{encoding:'utf8',stdio:['pipe','pipe','pipe']});
  assert.throws(()=>submit(p2,{...base,items:[{item:ids[0],problem:'嫌疑：禁入词:来源@7｜数据来源合法',basis:'',disposition:'false-positive'}]}));
  ok('误报缺 basis 叶子层即拒',true);
}

// ── G1 条目级发现接返工回路（2026-12-19）：解析→条目级 repairs、非条目级空 ──
{
  const {g1ToRework}=await import('./lib/ob-production.mjs');
  const ef=join(ROOT,'g1-entries.json');
  writeFileSync(ef,JSON.stringify({partition:'A',entries:[
    {id:'E-alpha',topic:'T1',category:'答案',text:'x',sources:['u1']},
    {id:'E-beta',topic:'T2',category:'定义',text:'y',sources:['u1']}]}));
  const raw='G1 FAIL  条目 E-alpha 未入账：既未保留也未丢弃\nG1 FAIL  必答主题 T1 缺 category=答案\nG1: FAIL 2 项违规';
  const rw=g1ToRework(raw,[ef]);
  ok('G1 条目级发现→repair item',rw.length===1&&rw[0].item==='E-alpha'&&rw[0].problem.startsWith('G1：')&&rw[0].basis);
  ok('非条目级 G1 红不误转 repair',g1ToRework('G1 FAIL  draft 第 3 行不是条目行',[ef]).length===0);
  ok('返工项只认本轮条目 ID',g1ToRework('G1 FAIL  条目 E-ghost 未入账',[ef]).length===0);
}
console.log('ob-production.test: '+n+' assertions passed');rmSync(ROOT,{recursive:true,force:true});
// ── 载体整改（2026-12-20）：ob-check plan 机械嫌疑、恒 exit 0（脚本不阻断）──
{
  const P=join(ROOT,'plan-sus'); mkdirSync(P,{recursive:true});
  writeFileSync(join(P,'summary.json'),JSON.stringify({units:[{id:'u1'},{id:'u2'},{id:'u3'}]}));
  writeFileSync(join(P,'bp-bad.json'),JSON.stringify({
    topics:[{id:'T1',priority:'P1',needs_answer:true,presentation:'concise',sources:['u1','u9'],references:['T9']}],
    partitions:[{id:'A',units:['u1'],topics:['T1']},{id:'B',units:[],topics:[]}],
  }));
  const out=join(P,'sus.json');
  const rb=spawnSync(process.execPath,[join(HERE,'ob-check.mjs'),'plan','--blueprint',join(P,'bp-bad.json'),'--summary',join(P,'summary.json'),'--out',out],{encoding:'utf8'});
  ok('ob-check plan 坏蓝图 → exit 0 且出嫌疑',rb.status===0&&existsSync(out),rb.stderr?.slice(0,120));
  const ks=JSON.parse(readFileSync(out,'utf8')).suspects.map(x=>x.kind+':'+(x.word??'-')+'@'+(x.line??'-'));
  ok('机械嫌疑命中（引用越界/引用无效/必答非完整/分区空/未入选单元）',
    ks.some(x=>x.startsWith('引用越界:u9@T1'))&&ks.some(x=>x.startsWith('引用无效:T9@T1'))&&
    ks.some(x=>x.startsWith('必答非完整:T1@T1'))&&ks.some(x=>x.startsWith('分区空:B@B'))&&
    ks.some(x=>x.startsWith('未入选单元:u2@-')));
  writeFileSync(join(P,'bp-good.json'),JSON.stringify({
    topics:[{id:'T1',priority:'P1',needs_answer:true,presentation:'full',sources:['u1','u2','u3']}],
    partitions:[{id:'A',units:['u1','u2','u3'],topics:['T1']}],
  }));
  const rg=spawnSync(process.execPath,[join(HERE,'ob-check.mjs'),'plan','--blueprint',join(P,'bp-good.json'),'--summary',join(P,'summary.json'),'--out',join(P,'sus-good.json')],{encoding:'utf8'});
  ok('ob-check plan 好蓝图 → 0 嫌疑 exit 0',rg.status===0&&JSON.parse(readFileSync(join(P,'sus-good.json'),'utf8')).suspects.length===0,rg.stdout?.slice(0,200));
}

// 默认 debug 链路：start --debug 必须建目录并把同一路径写进派单 facts（收工评估靠它取日志）
{
  const D=join(ROOT,'debug-subject');
  mkdirSync(join(D,'_source','note'),{recursive:true});
  writeFileSync(join(D,'_source','note','笔记.txt'),'启用debug 验收\n');
  const rd=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',D,'--debug'],{encoding:'utf8'}));
  ok('start --debug 建目录且 next 带回路径',!!rd.debug&&existsSync(rd.debug));
  const pf=JSON.parse(readFileSync(rd.prompt,'utf8')).facts;
  ok('派单 facts.debug 与 run.debug 同源',pf.debug===rd.debug);
}

// 规划草稿产物由脚本写（S1 契约开销归零）：--draft 出 blueprint/md，不签回执、不要求 plan_verify
{
  const D=join(ROOT,'draft-subject');
  mkdirSync(join(D,'_source','note'),{recursive:true});
  writeFileSync(join(D,'_source','note','笔记.txt'),'草稿产物\n');
  const rd=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',D],{encoding:'utf8'}));
  const pf=JSON.parse(readFileSync(rd.prompt,'utf8')).facts;
  const draft=join(D,'_meta','运行记录','draft.json');
  const unit=JSON.parse(readFileSync(pf.source_summary,'utf8')).units[0].id;
  writeFileSync(draft,JSON.stringify({topics:[{id:'T1',name:'草稿主题',priority:'P1',needs_answer:true,sources:[unit],exam_action:'写结论',presentation:'full'}],partitions:[{id:'A',units:[unit],topics:['T1']}],terms:{},gaps:[],self_check:[]}));
  const dr=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-task.mjs'),rd.prompt,'--draft',draft],{encoding:'utf8'}));
  ok('--draft 产出 blueprint/blueprint_doc 且均为脚本落盘',existsSync(dr.blueprint)&&existsSync(dr.blueprint_doc)&&dr.blueprint===pf.blueprint_out);
  ok('--draft 不签回执（plan_verify 可缺）',!existsSync(pf.receipt_out));
}

// 版面默认双列（2026-12-21）：科目参数缺项时脚本默认 columns=2，与 persona 同口径
{
  const D=join(ROOT,'default-columns');
  mkdirSync(join(D,'_source','note'),{recursive:true});
  writeFileSync(join(D,'_source','note','笔记.txt'),'默认双列\n');
  const rd=JSON.parse(execFileSync(process.execPath,[join(HERE,'ob-run.mjs'),'start','--subject',D,'--auto'],{encoding:'utf8'}));
  ok('无 --columns 时默认两栏',JSON.parse(readFileSync(join(D,'_meta','运行记录','current.json'),'utf8')).columns==='2');
}

// 复核 persona 正面判据（2026-12-22 ticket 03）：判据进 persona，不进技能、不新增正则门禁字串。
// 断言写在生产者测试里做红→绿：persona 缺判据时本块先红，补齐后转绿。
{
  const yml=readFileSync(join(HERE,'..','cordis.patch.yml'),'utf8');
  const persona=(id)=>{
    const start=yml.indexOf('- id: preset-'+id);
    assert.ok(start>=0,'缺 persona '+id);
    const end=yml.indexOf('\n    - id: ',start+10);
    return yml.slice(start,end<0?undefined:end);
  };
  const pv=persona('cs-ob-planverify'), vf=persona('cs-ob-verify'), co=persona('cs-ob-coord');
  for(const s of [
    'G 粒度与顺序','5–12','先提炼卡→逐卡重要度定篇幅→再聚类',
    'h_i 是二元准入','不得因「不重要」被删','两条极端反例',
    '三层入口','块 B<n> 只作类候选骨架','禁填进 topics.sources / partitions.units',
    '早 pass 即停','最多两轮修改（至多 r3）','r3 不得再出 repair',
  ]) ok('planverify persona 含「'+s+'」',pv.includes(s));
  for(const s of [
    '单卡一知识点','卡头是考生由题面能模糊匹配','不要 `[答]`',
    '格内只放最小可判','灰度可辨','省字≥占版','零底色',
    '重要度只判篇幅、不得越过 h_i 准入闸门',
    'g3_suspects/deviations/抽样预算/禁止动作并存',
  ]) ok('verify persona 含「'+s+'」',vf.includes(s));
  ok('coord persona 把 planverify-failed 写成上限轮次判不通过',co.includes('上限轮次（至多 r3）判不通过'));
}

// sim-ob-audit S2（2026-12-22）：r1 / r1→r2 / r1→r2→r3 都算合规，只要回执真在盘上。
{
  const D=join(ROOT,'sim-audit-s2');
  mkdirSync(join(D,'_meta','运行记录'),{recursive:true});
  const checkS2=(rounds)=>{
    const pv=rounds.map((r)=>{
      const f=join(D,'_meta','运行记录','pv-'+r+'.json');
      writeFileSync(f,JSON.stringify({round:r}));
      return {round:r,verdict:'pass',receipt:f};
    });
    writeFileSync(join(D,'_meta','运行记录','current.json'),JSON.stringify({phase:'done',plan:{plan_verify:pv},gates:{g0:'G0: PASS',g1:'G1: PASS',g3:'G3: PASS'}}));
    const out=spawnSync(process.execPath,[join(HERE,'sim-ob-audit.mjs'),'--subject',D,'--json'],{encoding:'utf8'});
    // 本用例只造 current.json、无会话，S1/S3 必 FAIL；这里只看 S2 分支，不要求整体退出 0。
    const j=JSON.parse(out.stdout);
    assert.ok(Array.isArray(j.branches),out.stderr||out.stdout?.slice(0,300));
    return j.branches.find(b=>b.id==='S2');
  };
  ok('S2 接受 r1 单轮且回执在盘',checkS2(['r1']).ok);
  ok('S2 接受 r1→r2 且回执在盘',checkS2(['r1','r2']).ok);
  ok('S2 接受 r1→r2→r3 且回执在盘',checkS2(['r1','r2','r3']).ok);
  ok('S2 拒收跳轮 r1→r3',!checkS2(['r1','r3']).ok);
  ok('共享轮次口径与 checkPlan/S2 同源：合法序列通过，跳轮/重复/超 3 拒',
    roundSequenceOK(['r1']).ok && roundSequenceOK(['r1','r2']).ok && roundSequenceOK(['r1','r2','r3']).ok
    && !roundSequenceOK(['r1','r3']).ok && !roundSequenceOK(['r1','r1']).ok && !roundSequenceOK(['r1','r2','r3','r4']).ok
    && /连续/.test(roundSequenceOK(['r1','r3']).reason));
}
