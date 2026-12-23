#!/usr/bin/env node
// 回执交叉校验：块成品的 R4-synth.verify 必须有对应 R3-verify 回执支撑。
// 用法: node tools/receipt-crosscheck.mjs <课程目录>   （找 <课程目录>/_meta/handoff）
// 判据（2026-11-24 定稿）：
//   ① verify 值 == 该块最新一份 verify-to-synth-<块>-*.json 的 verdict；无回执 = 未裁定。
//      **最终 R3 = FAIL 一律未裁定**——「一致」不等于「通过」：R4 如实抄了 FAIL，块仍是没交付资格。
//   ② 最新 R3 的 status=budget-stopped 却 verdict=PASS = 未核项被算成通过（硬拦）。
//   ③ **单轮免确认**：单份 R3 且 PASS 时，须「产物最后修改时刻 ≤ 最终 R3.created_at」才免确认轮。
//      产物＝成品 md ＋ `_meta/入选图-<块>.md` 列出的 figures。**两半证据都要**：mtime 证「先后」
//      （主判，修复只落在图上时 md 不动、sha 不变，只比 sha 会漏掉那一轮复核）；sha 证「内容同一」
//      （只在明确不符时否决，防 cp -p / touch -r 把 mtime 停在过去）。**单轮路径下缺第二半证据
//      （R3 没记 sha / md 解析不到 / 读不出）⇒ 判未裁定（fail-closed）**；两轮块不走免确认，不受影响。
//   ④ **预审后成品被改**：F4-verify(phase=预审).product_sha 必须 == 首份 R3 实际读到的 sha。
//      不等＝回执发出后统合又改了成品，复核评的不是同一份。
//   ⑤ **终局时序**：最终 PASS 时，最后一份确认/裁决 F4 的文件 mtime 必须 ≥ 该块产物最后修改时刻。
//      早于＝定稿前已发终局复核；中间轮后的修复属于正常流程。
// 退出码：① 有块未裁定 / ② 预算止损却 PASS / ③ 单轮缺「未动」证据 / ④ 预审后成品被改 /
//         ⑤ 确认轮早于修复 / 手写回执 / 自解嫌疑 / 越权引图 → 1。
//         （④⑤ 是「判据另计」，与「块级不合格」分开计数——同一块可能既未裁定又违反时序判据。）
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const sha256 = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const dir = process.argv[2];
if (!dir) { console.error('用法: node tools/receipt-crosscheck.mjs <课程目录>'); process.exit(2); }
const hd = path.join(dir, '_meta', 'handoff');
if (!fs.existsSync(hd)) { console.error(`找不到 ${hd}`); process.exit(2); }

const files = fs.readdirSync(hd);
// 三轮上限计数器：第一个循环（块级表）就会用到，必须声明在它之前，否则 TDZ ReferenceError。
let overRounds = 0; const overRoundEx = [];
const dupConfirmEx = [];   // 两次确认无裁决：只提示不定罪（历史形态）
const synths = files.filter((f) => /^synth-to-coord-B.+\.json$/.test(f)).sort();
// SUSPECT 做实覆盖（2026-12-18 审计 P1）：块号 → 该块最终 R3 的 suspect_disposition.rule 集合。
const suspectDone = new Map();
if (!synths.length) { console.log('没有 synth-to-coord-*.json，跳过'); process.exit(0); }

const mtimeMs = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return null; } };
// 块产物文件全集：成品 md（回执记的原路径，逐级兜底）＋ 入选表里列出的 figures 成品名。
const ambiguous = [];
const blockArtifacts = (blk, productRel, onMissingMd) => {
  const out = [];
  if (typeof productRel !== 'string' || !productRel) { /* 老回执没记 product：只靠入选图列的 figures 判 */ }
  const direct = typeof productRel === 'string' && productRel ? (path.isAbsolute(productRel) ? productRel : path.join(dir, productRel)) : '';
  let md = direct;
  // `复习资料/xx.md` 是**产品内相对路径**（收口时目录才改名带戳），不是课程目录下的路径——
  // 按直拼解析永远 ENOENT，2026-11-27 实测它把 B5 的「单轮未动」证据整段判成「产物未解析到」。
  {
    const m0 = typeof productRel === 'string' ? productRel.match(/^(?:\.\/)?复习资料(?:-[\d-]+)?\/(.+)$/) : null;
    if (m0) {
      const hits = fs.readdirSync(dir).filter((e) => /^复习资料/.test(e) && fs.statSync(path.join(dir, e)).isDirectory())
        .map((e) => path.join(dir, e, m0[1])).filter((f) => fs.existsSync(f));
      if (hits.length === 1) md = hits[0];
      else if (hits.length > 1) ambiguous.push(`${blk}（复习资料* 目录不止一个）`);
    }
  }
  if (md && !fs.existsSync(md)) {
    const base = path.basename(productRel);
    try {
      const dirs = fs.readdirSync(dir).filter((e) => /^复习资料/.test(e) && fs.statSync(path.join(dir, e)).isDirectory());
      if (dirs.length === 1) { const c = path.join(dir, dirs[0], base); if (fs.existsSync(c)) md = c; }
      // 多个复习资料* 目录并存（课程留了旧槽）时，按文件名解析可能取到旧稿——不猜，只降级，
      // 而且**必须说出来**：静默降级会让判据覆盖面悄悄变小而退出码照常（2026-11-23 审计 P2）。
      else if (dirs.length > 1) ambiguous.push(`${blk}（${dirs.length} 个 复习资料* 目录）`);
    } catch { /* 读不到就不加 md，只靠 figures 判 */ }
  }
  if (md && fs.existsSync(md)) out.push(md);

  // 解析不到 md 时必须说出来（审计 P2）：正文引用那一半收不齐＝时序判据覆盖面缩水，不是「没问题」。
  // 但**只在真要用它的时候报**：单轮免确认的块本来就有「md 未解析到」的既有分支，报两遍＝同一件事两条账。
  if (!md || !fs.existsSync(md)) {
    if (typeof onMissingMd === 'function') onMissingMd(`${blk}（md 未解析到：${direct ? '回执记的路径失效' : '回执未记 product'}）`)
  }
  const sel = path.join(dir, '_meta', `入选图-${blk}.md`);
  if (fs.existsSync(sel)) {
    // ① 本块的图：入选表「成品名」列里登记的，或正文里引用的；② 表外的别块图**不并入**。
    // 2026-11-26 计算机网络实测：各块入选表都把全课 figures 列了一遍，于是「产物最后修改时刻」
    // 被**别块**的修复顶到确认轮之后——B3 被判两次「确认轮早于修复」，而它自己的 md 早在 21 分钟前定稿。
    // 判据读的不是它要判的那件事，红得再准也是误报。正文引用一并算：图上修复不进 md 也影响本块。
    const selText = fs.readFileSync(sel, 'utf8');
    const own = new Set();
    for (const ln of selText.split('\n')) {
      if (!/^\s*\|/.test(ln)) continue;
      const cells = ln.split('|').map((c) => c.replace(/~~|\*\*/g, '').trim());
      const prod = cells.find((c) => /figures\/[A-Za-z0-9_.-]+\.png/.test(c));
      if (prod) own.add(prod.match(/[A-Za-z0-9_.-]+\.png/)[0]);
    }
    const mdText = fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : '';
    for (const m of mdText.matchAll(/([A-Za-z0-9_.\/-]+\.png)/g)) own.add(m[1].split('/').pop());
    for (const name of own) {
      // 目录名必须拼成绝对路径：readdirSync 返回的是裸名，`path.join('复习资料-...', ...)` 会按 cwd 解析，
      // 只有恰好在课程目录里运行时才命中（实测 2026-11-23：B1 因此只算到 md、漏掉 6 张图，判据没触发）。
      const cands = [dir, ...(() => { try { return fs.readdirSync(dir).filter((e) => /^复习资料/.test(e)).map((e) => path.join(dir, e)); } catch { return []; } })()];
      for (const d of cands) {
        const f = path.join(d, 'figures', name);
        if (fs.existsSync(f)) { out.push(f); break; }
      }
    }
  }
  return out;
};
let fail = 0, warn = 0, noStatus = 0, badBudget = 0;
let preShaMissing = 0; const preShaMissingEx = [];
const shaHalfOnly = [];
const preCovered = new Set(), preNotComparable = new Set(), preMismatch = new Set();
console.log('块    R4.verify  最终R3.verdict      轮次  status           一致  可交付');
for (const f of synths) {
  const j = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8'));
  const blk = j.facts.block;
  const vs = files.filter((x) => x.startsWith(`verify-to-synth-${blk}-`) && x.endsWith('.json'));
  let last = null;
  for (const v of vs) {
    const d = JSON.parse(fs.readFileSync(path.join(hd, v), 'utf8'));
    if (!last || String(d.created_at) > String(last.created_at)) last = d;
  }
  const want = j.facts.verify;
  const got = last ? last.facts.verdict : '（无 R3-verify）';
  // 收 SUSPECT 做实集合（取预审份；确认/裁决轮沿用，不重开嫌疑）
  {
    // 预审份＝created_at 最早的一份（2026-12-19 审计 P2-5：原来 pre[0] 取 readdir 序，不稳定）
    const all = vs.map((v) => ({ v, d: JSON.parse(fs.readFileSync(path.join(hd, v), 'utf8')) }))
      .sort((a, b) => String(a.d.created_at).localeCompare(String(b.d.created_at)));
    const first = all[0]?.d || last;
    const src = first.facts.suspect_disposition || [];
    suspectDone.set(blk, new Set(src.map((x) => x.rule).filter(Boolean)));
  }
  const st = last ? last.facts.status : undefined;
  if (last && !st) noStatus++;
  // 未跑 ≠ 零发现：预算止损却判 PASS，等于把「没查」当成「没问题」；
  // PASS 却缺 status 同理——没有 status 就无法证明本轮必核项都核过（老回执按未裁定，别据此改历史成品）。
  const budgetPass = !!last && st === 'budget-stopped' && got === 'PASS';
  if (budgetPass) badBudget++;
  const noStatusPass = !!last && !st && got === 'PASS';
  const consistent = last && got === want && !budgetPass && !noStatusPass;
  const rounds = vs.length;
  // 轮次上限（2026-11-26 用户口径）：预审 → 确认 → 裁决 最多三轮；>3 轮＝多轮拖成瓶颈。
  // 数验回执即可（不依赖 F4 是否齐）；两次 phase=确认 而无 裁决 属历史形态，只提示、不定罪。
  // 按**相位序列**判，不只数份数：`预审+确认+确认2` 也是 3 份，但序列非法。
  const f4p = files.filter((x) => x.startsWith(`synth-to-verify-${blk}-`) && x.endsWith('.json'))
    .map((x) => {
      const o = JSON.parse(fs.readFileSync(path.join(hd, x), 'utf8'));
      // created_at 缺失时退回**文件 mtime**——按空串排序会把没写 created_at 的回执排到最前，
      // 从而伪造出「确认→确认→预审」这种不存在的序列（2026-11-26 实测 B6 的预审回执就没有该字段）。
      const at = o.created_at ?? new Date(fs.statSync(path.join(hd, x)).mtimeMs).toISOString();
      return { phase: o.facts.phase, at };
    })
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))
    .map((x) => x.phase);
  if (rounds > 3 || f4p.length > 3) { overRounds++; overRoundEx.push(`${blk}(${rounds} 轮)`); }
  else if (f4p.filter((p) => p === '确认').length >= 2 && !f4p.includes('裁决')) {
    // 两次 phase=确认 而无 裁决：**只提示不定罪**（2026-11-26 判断，与审计建议相反，理由如下）：
    // 它实质是「3 轮、每轮都有验回执、末轮 PASS」，缺的只是第三轮的**标签**；追溯判红会把一个
    // 证据完整的已交付块打成未裁定，而新流程下要用 裁决 命名才生效期。所以：历史块提示，新块照新流程。
    dupConfirmEx.push(blk);
  }
  // 相位序列硬判：确认必须有预审在前、裁决必须有确认在前——顺序错＝复核读的不是该读的那版。
  // 只在**有 F4 派单回执**时才判序列：没有 F4 的块（老 fixture / 只留验回执的历史块）无从判断顺序，
  // 判成 -1 ≠ 0 会把所有这类块打成非法（2026-11-26 实测 good fixture 被误报）。
  const firstPre = f4p.indexOf('预审'), firstConf = f4p.indexOf('确认'), firstAdj = f4p.indexOf('裁决');
  // 只判**明确倒置**：确认早于预审、裁决早于确认。缺某轮回执不在这里定罪——
  // 「预审 F4 缺失」已由 preShaMissing/preNotComparable 单独计数（同一件事不判两遍）。
  if (firstPre > -1 && firstConf > -1 && firstConf < firstPre) {
    overRounds++; overRoundEx.push(`${blk}(相位序列非法:${f4p.join('→')})`);
  } else if (firstAdj > -1 && firstConf < 0) {
    overRounds++; overRoundEx.push(`${blk}(相位序列非法:${f4p.join('→')})`);
  }
  // 条件两轮：单份 R3 免确认，**前提是成品在预审后没被动过**。
  // 取证口径必须与下面的「确认轮早于修复」同源：**产物文件的最后修改时刻 ≤ 最终 R3 的 created_at**
  // （产物＝md ＋ 入选图列出的 figures）。只比 md 的 sha 会漏掉「修复只落在图上」——md 不动、sha 不变
  // → 判成「未动」→ 单轮就交付，而那轮复核读的是改前的图（2026-11-24 审计 P1：与本轮刚修掉的
  // 「确认轮漏派」是同一盲点，只差一个判据）。
  let untouched = false; const untouchedWhy = [];
  if (last && Number.isFinite(Date.parse(last.created_at))) {
    const art = blockArtifacts(blk, j.facts.product);
    const maxM = art.length ? Math.max(...art.map(mtimeMs).filter((v) => v !== null)) : null;
    if (maxM === null) untouchedWhy.push('产物未解析到(md/入选图均缺)');
    else {
      // 两半证据都要：mtime 证「先后」（改动是否发生在复核之后），sha 证「内容同一」
      // （cp -p / touch -r / 同秒内改写会让 mtime 停在过去，光看 mtime 会把「动过」判成「没动」）。
      // 2026-11-24 审计 P2：口径统一到 mtime 时把 sha 这一半丢了，属矫枉过正。
      const mtimeOk = maxM <= Date.parse(last.created_at);
      let shaSame = null;   // null＝没有可比对的 md（老回执不填 product 时）
      const mdPath = (() => {
        const p0 = typeof j.facts.product === 'string' && j.facts.product
          ? (path.isAbsolute(j.facts.product) ? j.facts.product : path.join(dir, j.facts.product)) : null;
        if (p0 && fs.existsSync(p0)) return p0;
        if (!p0) return null;
        const base = path.basename(j.facts.product);
        try {
          const ds = fs.readdirSync(dir).filter((e) => /^复习资料/.test(e) && fs.statSync(path.join(dir, e)).isDirectory());
          if (ds.length === 1) { const c = path.join(dir, ds[0], base); if (fs.existsSync(c)) return c; }
        } catch { /* 读不到 */ }
        return null;
      })();
      // 三种「缺第二半证据」的原因必须分开表述，别一律说成「R3 没记 sha」。
      let why = null;
      if (!mdPath) why = 'md 未解析到（回执 product 路径失效）';
      else if (!last.facts.product_sha) why = 'R3 没记 product_sha';
      else { try { shaSame = sha256(mdPath) === last.facts.product_sha; } catch { why = 'md 读不出'; } }
      untouched = mtimeOk && shaSame !== false;   // sha 明确不同 ⇒ 一定被动过
      if (!mtimeOk) untouchedWhy.push('产物在 R3 之后被改');
      else if (shaSame === false) untouchedWhy.push('md 内容与 R3 记的 sha 不符');
      else if (why) {
        // **只在单轮路径**才影响判定（两轮块根本不走免确认，列进来是噪声——2026-11-24 审计 P1 实测
        // 六课列出的 13 块轮次全是 2）。单轮且缺第二半证据 ⇒ **fail-closed**（按 L94/L661 的立场：
        // 证据缺失＝必须确认）。实测单轮缺 sha 的真实样本为 0，所以这条路不会追溯否掉任何历史块。
        if (rounds < 2) { untouched = false; shaHalfOnly.push(`${blk}(${why})`); untouchedWhy.push(`缺第二半证据：${why}`); }
      }
    }
  } else untouchedWhy.push('R3 缺 created_at');
  const badRounds = rounds < 2 && !(got === 'PASS' && untouched);
  // 逐块「可交付」与块级不合格计数使用同一个结论。
  const deliverable = consistent && got === 'PASS' && !badRounds;
  const notes = `${badRounds ? `  ← 单轮缺「成品未改」证据(${untouchedWhy.join('/') || '预审后产物被改'})` : ''}${budgetPass ? '  ← 预算止损却判 PASS(未核项不得计 PASS)' : ''}${noStatusPass ? '  ← 缺 status 却判 PASS(无法证明核完)' : ''}`;
  if (!deliverable) fail++;
  if (badRounds) warn++;
  console.log(`${String(blk).padEnd(5)} ${String(want).padEnd(11)} ${String(got).padEnd(18)} ${String(rounds).padEnd(5)} ${String(st ?? '—').padEnd(16)} ${consistent ? '是' : '否'}    ${deliverable ? 'OK' : '未裁定'}${notes}`);
}
// 解题引用的图必须来自**同一块** F3.figures（HARD，计入退出码）：解题不读图，图名只能抄回执给的。
// 按块比而不是全课并集——并集会让「A 块解题引用了只在 B 块给过的图」静默放过。
let badFigRef = 0;
{
  const blockOf = (name) => (name.match(/^(?:synth-to-solve|solve-to-synth)-([^-]+)-/) || [])[1];
  const givenByBlock = new Map();
  const givenAll = new Set();
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    let d; try { d = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')); } catch { continue; }
    if (d.kind !== 'F3-solve') continue;
    const blk = blockOf(f);
    const set = givenByBlock.get(blk) ?? new Set();
    for (const p2 of d.facts.figures || []) {
      const base = path.basename(p2);
      if (base === '无') continue; // 显式"本题无图"哨兵不是图名
      set.add(base); givenAll.add(base);
    }
    // **派单 cards 指向的卡文件里的图号也算「发给它的材料」**（2026-12-14 人工智能导论Ⅰ 实测）：
    // 解题员读到的卡里本来就写着 `[图] 图号=R5-U7-f1`，引用它做题干冲突证据不是「自己找图」；
    // 判据只认 figures 会把「材料里给的」误判成越权。越权的本义是**离开派单去别处找图**。
    for (const c of d.facts.cards || []) {
      const rel = String(c);
      const abs = path.isAbsolute(rel) ? rel : path.join(path.dirname(hd), rel)
      const cands = [abs, path.join(path.dirname(hd), '..', rel), path.join(path.dirname(hd), '..', '..', rel)]
      for (const cand of cands) {
        let txt = ''; try { txt = fs.readFileSync(cand, 'utf8') } catch { continue }
        for (const g of txt.matchAll(/图号\s*=\s*([A-Za-z0-9]+-U\d+(?:-[a-z])?-f\d+)/g)) { set.add(g[1]); givenAll.add(g[1]) }
        break
      }
    }
    givenByBlock.set(blk, set);
  }
  for (const f of files) {
    if (!/^solve-to-synth-.*\.md$/.test(f)) continue;
    let md = ''; try { md = fs.readFileSync(path.join(hd, f), 'utf8'); } catch { continue; }
    // 两种引用都认：老回执写文件名（FIG-p5-1.png），新回执写图号（R3-U7-f2）——
    // F3.figures 已从「路径」改成「图号」（裁图在入选图之后才发生，路径必假）。
    // 图号前的中文（`图R5-U9-f3`、`见图 R5-U9-f3`）不是图号的一部分，先剥掉再比
    const refs = [...(md.match(/FIG-[^\s`）)]+\.(?:png|jpe?g|svg)/gi) || []),
                  ...(md.match(/[A-Za-z0-9\u4e00-\u9fa5]{1,12}-U\d+(?:-[a-z])?-f\d+/g) || [])
                    .map((r) => r.replace(/^[\u4e00-\u9fa5]+/, ''))];
    const own = givenByBlock.get(blockOf(f)) ?? givenAll; // 块号解析不出才退回全课并集
    for (const r of refs) if (!own.has(path.basename(r))) { badFigRef++; console.log(`⚠ ${f} 引用了 ${r}，但该块 F3-solve.figures 里没有——解题不得自己找图`); }
  }
}

// 自解题检测（WARN）：成品例题块数 > 该块 F3-solve 派单题数 → 统合可能自己写了题。
// 责任切分后统合不持有解题方法（见 cs-lessons L101），所以每个 ### 例题 都应有派单支撑。
let selfSolved = 0;
for (const f of synths) {
  let j; try { j = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')); } catch { continue; }
  const blk = j.facts.block;
  const prod = j.facts.product;
  if (!prod) continue;
  const base = path.basename(prod);
  let pp = path.isAbsolute(prod) ? prod : path.join(dir, prod);
  if (!fs.existsSync(pp)) {
    try {
      const dirs = fs.readdirSync(dir).filter((e) => /^复习资料/.test(e) && fs.statSync(path.join(dir, e)).isDirectory());
      if (dirs.length === 1 && fs.existsSync(path.join(dir, dirs[0], base))) pp = path.join(dir, dirs[0], base);
    } catch { /* 解析不到就跳过这一块 */ }
  }
  let md = '';
  try { md = fs.readFileSync(pp, 'utf8'); } catch { continue; }
  const ex = (md.match(/^###\s*例题/gm) || []).length;
  let asked = 0;
  for (const g of files) {
    if (!g.startsWith(`synth-to-solve-${blk}-`) || !g.endsWith('.json')) continue;
    try { const d = JSON.parse(fs.readFileSync(path.join(hd, g), 'utf8')); asked += (d.facts.questions || []).length; } catch { /* 坏回执另有检查 */ }
  }
  // 一题拆成「例题1/例题2」会让计数虚高：只在「一道没派」或「超过派单 2 倍」时判自解。
  if (asked === 0 ? ex > 0 : ex > asked * 2) {
    selfSolved++;
    console.log(`⚠ ${blk} 例题 ${ex} 道 vs F3-solve 派单 ${asked} 题——可能有题由统合自写（每题必派）`);
  }
}

// phase 字段：F4-verify（synth→verify）应显式填 预审/确认。R3-verify schema 无 phase，不查
// （旧实现误扫 R3 → 恒报「未填 phase」，纯噪声）。
let noPhase = 0;
for (const f of files) {
  if (!f.endsWith('.json')) continue;
  let d; try { d = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')); } catch { continue; }
  if (d.kind === 'F4-verify' && !(d.facts && d.facts.phase)) noPhase++;
}
// 软检查：F2 debug 一致性 / 台账缺「块状态」
// debug 是**本轮开关**（用户消息含「启用debug」才开），不是每轮必带：全都不带＝本轮没开，合法。
// 但「一半带一半不带」是漏传——按一致性判，不按绝对缺失判（实测：某轮 5 块全缺该字段，而规则写着「必须带」）。
let f2NoDebug = 0;
{
  const f2s = files.filter((x) => /^coord-to-synth-B.+\.json$/.test(x))
    .map((f) => JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')));
  const withDebug = f2s.filter((d) => d.facts.debug).length;
  if (withDebug > 0 && withDebug < f2s.length) f2NoDebug = f2s.length - withDebug;
}
// 手写回执检测：`handoff emit` 的 created_at 恒为 ISO-8601 带 Z；手写（python `isoformat()` / 直接 write）
// 没有 Z——绕过字段校验与指令防火墙（由来见 cs-lessons L96：27 条手写、8 次返工）。
let handRolled = 0; const handRolledEx = [];
for (const f of files) {
  if (!f.endsWith('.json')) continue;
  let d; try { d = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')); } catch { continue; }
  const ca = String(d.created_at || '');
  if (!ca) continue;                       // 精简夹具可省 created_at，不据此判
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(ca)) {
    handRolled++; if (handRolledEx.length < 5) handRolledEx.push(f);
  }
}
// 复核读的版本必须就是统合声明的版本（HARD，计入退出码）。由来见 cs-lessons L169①②。判据两侧各管一件事：
//   ① 预审轮：F4-verify(phase=预审).product_sha 必须 == 首份 R3-verify.product_sha——不等＝回执发出后
//      成品又被动过，复核读的不是声明的那份。
//   ② 确认轮（裁决同口径）：发出时刻必须 ≥ 该块成品全部文件（md ＋ `入选图-<块>.md` 列出的 figures）
//      的最后修改时刻，早于＝没修就发确认。取 mtime 不取 md 的 sha：修复落在图上时 md 不动、sha 不变。
let badConfirmOrder = 0; const badConfirmEx = [];
const unresolved = [];
let stalePre = 0; const stalePreEx = [];
let preTwoRound = 0;
// sha 比对前必须**归一**：emit 侧的 product_sha 常带 `sha256:` 前缀、R3 侧不带（2026-11-24 演练：
// B1 两侧是同一个哈希，只差前缀，被判「预审后成品被改」→ 恒红）。恒红的判据等于没有判据。
const normSha = (v) => String(v ?? '').replace(/^sha256:/i, '').trim();
for (const f of synths) {
  const blk = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')).facts.block;
  // 带文件名：确认轮判据比的是**文件 mtime**（盘上事实），不是回执里的 created_at（emit 时刻）
  const f4s = files.filter((x) => x.startsWith(`synth-to-verify-${blk}-`) && x.endsWith('.json'))
    .map((x) => ({ f: x, ...JSON.parse(fs.readFileSync(path.join(hd, x), 'utf8')) }))
    .filter((d) => d.kind === 'F4-verify');
  if (!f4s.length) continue;
  const r3s = files.filter((x) => x.startsWith(`verify-to-synth-${blk}-`) && x.endsWith('.json'))
    .map((x) => JSON.parse(fs.readFileSync(path.join(hd, x), 'utf8')))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const art = blockArtifacts(blk, JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')).facts.product);
  const maxMtime = art.length ? Math.max(...art.map(mtimeMs).filter((v) => v !== null)) : null;
  for (const d of f4s) {
    const sha = d.facts.product_sha;
    if (d.facts.phase === '预审') {
      // 比较对象固定**首轮** R3：预审声明交出的就是那一版，后续确认/裁决读新稿属合法修复，
      // 不拿它们比。多轮块同样适用（旧实现遇确认/裁决整块跳过，等于「预审后成品被改」在
      // 三轮块上永远不查——2026-12-11 下洗 review 指出的取证缺口）。
      const r1 = r3s.length ? normSha(r3s[0].facts.product_sha) : undefined;
      const sc = normSha(sha);
      if (sc && r1 && sc !== r1) { stalePre++; preMismatch.add(blk); if (stalePreEx.length < 5) stalePreEx.push(`${blk}(预审 ${sc.slice(0, 8)} ≠ 复核读到 ${r1.slice(0, 8)})`); }
      else if (!sc || !r1) {
        // 判据④ 靠「预审回执声明的 sha vs 复核实读的 sha」取证，任一侧缺就**整条跳过**——
        // 必须显式计数，否则「0 命中」会被读成「没发生」（实测 30 份预审 F4 有 26 份缺 sha，
        // 这条判据在 5/6 课等于没跑）。2026-11-24 审计 P2。
        preShaMissing++; preNotComparable.add(blk);
        if (preShaMissingEx.length < 5) preShaMissingEx.push(`${blk}(预审${!sha ? '无' : '有'} sha / R3${!r1 ? '无' : '有'} sha)`);
      } else preCovered.add(blk);
    } else if (d.facts.phase === '确认' || d.facts.phase === '裁决') {
      // **只判终局 F4**：最终 verdict=PASS 时，最后一份 确认/裁决 回执必须在产物最后一次修改**之后**发出——
      // 放行的前提是复核读到的就是盘上这份。早先的 F4 不判：预审 FAIL→修→确认 是合法路径，确认 FAIL→修→
      // 裁决也是，中间那次修复本来就该晚于上一份 F4（2026-11-26 计算机网络 B3 实测：按「每份 F4 各判一次」
      // 把合法路径判成 2 条时序违规；B3 终局 FAIL，终局后的编辑 L197 已允许、由「最终 FAIL⇒未裁定」兜住）。
      // 最终 FAIL 的块不在此计：它已经未裁定，再计时序只是多背一条不用修的账。
      // 比**文件 mtime**不比 created_at：后者是 emit 时刻，「改动发生在回执之后」本来就是个文件系统事实。
      const finalVerdict = r3s.length ? r3s[r3s.length - 1].facts.verdict : null;
      const posts = f4s.filter((x) => x.facts.phase === '确认' || x.facts.phase === '裁决')
        .sort((a, b) => (mtimeMs(path.join(hd, a.f)) ?? 0) - (mtimeMs(path.join(hd, b.f)) ?? 0));
      if (maxMtime === null) unresolved.push(`${blk}（md 与入选图都没解析到）`);
      if (finalVerdict === 'PASS' && posts.length && d === posts[posts.length - 1]) {
        const sent = mtimeMs(path.join(hd, posts[posts.length - 1].f));
        if (maxMtime != null && sent != null && maxMtime > sent) {
          const late = ((maxMtime - sent) / 1000).toFixed(0);
          badConfirmOrder++; if (badConfirmEx.length < 5) badConfirmEx.push(`${blk}(成品在其后 ${late}s 才改)`);
        }
      }
      // 确认轮的 sha 不收：它的判据是时刻（见上），收了不判＝自造一个「必须填但没人用」的字段
      // （2026-11-23 审计 P2）。预审轮仍要它——那是「回执声明的版本 vs 复核读到的版本」的另一半证据。
    }
  }
}

// 台账收口：**认表不认标题**（标题可以是 `## 块`/`## 块状态`/`## 统合`——按标题措辞判会两头都错：
// 2026-11-24 演练里台账用 `## 统合` 被误报「缺块状态」，而真正该查的「状态列还写着待回执」却一条没查）。
// 判据：找表头同时含「块」列与状态列（结论/状态/复核/R4/crosscheck）的那张表，逐行看状态是否仍为占位。
const tzp = path.join(dir, '_meta', '台账.md');
let tzMissing = 0;   // 找不到块状态表
let tzOpen = 0;      // 有表但状态列仍占位（＝没收口）
const OPEN_STATE = /^(待回执|待核|待定|待补|—|-|\s*)$/;
if (fs.existsSync(tzp)) {
  const lines = fs.readFileSync(tzp, 'utf8').split('\n');
  let hdr = -1;
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i])) continue;
    const cells = lines[i].split('|').map((c) => c.trim());
    if (/块/.test(cells.join('|')) && /结论|状态|复核|R4|crosscheck/.test(cells.join('|'))) { hdr = i; break; }
  }
  if (hdr < 0) tzMissing = 1;
  else {
    const cells0 = lines[hdr].split('|').map((c) => c.trim());
    const stateCols = cells0.map((c, k) => ({ c, k })).filter(({ c }) => /结论|状态|复核|R4|crosscheck/.test(c)).map(({ k }) => k);
    for (let i = hdr + 2; i < lines.length; i++) {
      if (!/^\s*\|/.test(lines[i])) break;
      const cells = lines[i].split('|').map((c) => c.trim());
      const states = stateCols.map((k) => cells[k] ?? '');
      if (states.every((v) => OPEN_STATE.test(v))) tzOpen += 1;
    }
  }
}
const tz = tzMissing + tzOpen;
// 按**块**去重计（同一块重发两次预审回执不该算 2 块）；「不符」是判据真的跑出来的结论，
// 不能既不算可比对也不算跳过（2026-11-24 审计 P2：演练 4 块里 B3 不符却显示「可比对 3 块」）。
if (preCovered.size || preNotComparable.size) {
  const parts = [`可比对且一致 ${[...preCovered].filter((b) => !preMismatch.has(b)).length} 块`,
    `不符 ${preMismatch.size} 块${preMismatch.size ? `（${[...preMismatch].join('、')}）` : ''}`,
    `因缺 sha 跳过 ${preNotComparable.size} 块${preNotComparable.size ? `（${[...preNotComparable].join('、')}）` : ''}`];
  console.log(`\n→ 预审后成品被改（判据④）按块计：${parts.join('｜')}——跳过≠没发生，只是没有证据。`);
}
if (shaHalfOnly.length) console.log(`\n→ 单轮但缺第二半证据 ${shaHalfOnly.length} 块（${shaHalfOnly.join('、')}）：只有 mtime 证「先后」，没有「内容同一」那一半 ⇒ 按 fail-closed 判未裁定（证据缺失＝必须确认）。这条只影响单轮块；两轮块不走免确认，不在此列。`)
if (unresolved.length) console.log(`\n→ 产物未解析到 ${unresolved.length} 处（${unresolved.join('、')}）：这些块的确认轮判据整段跳过——不是「没问题」，是「没查」。`);
if (ambiguous.length) console.log(`\n→ 产物路径歧义 ${ambiguous.length} 处（${ambiguous.join('、')}）：回执记的 product 已不存在且 复习资料* 目录不止一个，md 不参与判据、只按 figures 取证——判据覆盖面小于正常情况，别当全量通过。`);
console.log(`\n=== 块级（决定「可交付」）===`);
console.log(`合计 ${synths.length} 块｜不合格 ${fail}（缺轮次证据 ${warn}、预算止损却 PASS ${badBudget}、缺 status 却 PASS ${noStatus}）`);
console.log(`=== 判据级（决定退出码，不并入块数：同一块可能既未裁定又违反时序判据）===`);
if (preTwoRound) console.log(`\n→ 多轮块（预审后有确认/裁决） ${preTwoRound} 块不比预审 sha（预审 FAIL→修→确认，成品本就该变；归「确认轮时刻」判据）。`);
console.log(`确认轮早于修复 ${badConfirmOrder}｜预审后成品被改 ${stalePre}｜手写回执 ${handRolled}｜自解嫌疑 ${selfSolved}｜越权引图 ${badFigRef}｜台账未收口 ${tzOpen}｜台账无块状态表 ${tzMissing}｜超出三轮上限 ${overRounds}`);
console.log(`=== 软提示（不影响判定）===`);
console.log(`verify 回执未填 phase ${noPhase}｜未填 status ${noStatus}｜F2 debug 不一致 ${f2NoDebug}｜缺 sha ${preShaMissing}`);
if (handRolled) {
  console.log(`\n→ 手写回执 ${handRolled} 条（例：${handRolledEx.join('、')}）：created_at 不是 emit 格式＝绕过 emit 的字段校验与指令防火墙。改用 \`handoff.mjs emit\` 或 \`emit --batch\`（批量一条命令多条，逐条同一校验）。`);
}
if (overRounds) console.log(`\n→ 轮次越界 ${overRounds} 块（例：${overRoundEx.slice(0, 5).join('、')}）：复核上限＝预审→确认→裁决三轮（2026-11-26 用户口径：质量门在 r1，多轮只做修净确认，多开轮次＝把预审重做一遍、拖成瓶颈）。`);
if (dupConfirmEx.length) console.log(`\n→ 两次 phase=确认 而无 裁决 ${dupConfirmEx.length} 块（${dupConfirmEx.join('、')}）：旧形态，未追溯定罪（实质是 3 轮、证据完整，只差第三轮的标签）；新流程第三轮请写 phase=裁决。`);
if (badConfirmOrder) {
  console.log(`\n→ 确认轮早于修复 ${badConfirmOrder} 条（例：${badConfirmEx.join('、')}）：确认轮回执发出时，该块成品（md 或其 figures）还在被改——复核必然读到改前文本。顺序固定：改完 → 才 emit + send_message。（主判是产物的最后修改时刻：修复落在图上时 md 的 sha 不会变，只比 sha 会把「改了图」误判成「没改」；md 的 sha 作第二半，只在明确不符时否决。）`);
}
if (fail) console.log('→ 有块 verify 无支撑 / 单轮缺「成品未改」证据（该确认轮而没有）/ 预算止损却判 PASS / 缺 status 却判 PASS：不得计入 PASS，按「未裁定/没收口」处理。');
if (stalePre) {
  console.log(`\n→ 预审后成品被改 ${stalePre} 条（例：${stalePreEx.join('、')}）：预审回执声明的 product_sha 与复核实际读到的不一致＝回执发出后统合又改了成品，复核评的不是同一份。顺序固定：改完 → 算 sha → 才 emit + send_message，发出后不再动成品。`);
}
if (preShaMissing) {
  console.log(`\n→ 预审回执缺 product_sha ${preShaMissing} 条（例：${preShaMissingEx.join('、')}）：判据④「预审后成品被改」无可取证。它只让**判据④（预审后成品被改）**跳过——判据③「成品未动」看的是 R3-verify.product_sha，另一份回执。新写的预审回执由 emit 强制带该字段。`);
}
// unresolved＝「产物没解析到」：单轮块的免确认证据与每份 F4 的时序判据都靠它，缺了就是没查（审计 P2）
if (unresolved.length) console.log(`\n→ 产物未解析到 ${unresolved.length} 处（${unresolved.join('、')}）：这些块的时序/未动判据整段跳过——不是「没问题」，是「没查」。`);

// SUSPECT 做实覆盖：收口-check.txt 里 `? [Sxx]` 报出的规则，必须在对应块 R3.suspect_disposition 里有做实记录。
// 收口-check.txt 不存在＝历史课程，跳过（不倒查旧回执）。块号映射：段头 `■ NN-*.md` → B<NN 的整数>。
{
  const chk = path.join(dir, '_meta', '收口-check.txt');
  if (!fs.existsSync(chk)) {
    // 新式回执带 suspect_disposition 却缺 收口-check.txt＝忘留档，SUSPECT 覆盖无从对账（不得静默跳过）
    let newStyle = false;
    for (const v of files) {
      if (!/^verify-to-synth-.*\.json$/.test(v)) continue;
      try { const d = JSON.parse(fs.readFileSync(path.join(hd, v), 'utf8')); if (d.facts && 'suspect_disposition' in d.facts) newStyle = true; } catch { /* 坏回执另查 */ }
    }
    if (newStyle) { console.log('⚠ 缺 _meta/收口-check.txt：SUSPECT 覆盖无从对账（新式回执在场＝不得静默免检）'); fail += 1; }
  } else {
    const txt = fs.readFileSync(chk, 'utf8');
    let cur = null; const need = new Map();
    for (const ln of txt.split('\n')) {
      const hd2 = ln.match(/^■\s*([^\s\[]+)/);
      if (hd2) {
        const m = hd2[1].match(/^(\d{2})-/);
        // 块成品＝NN-(01..99)；00 全景与合并件（术语表/考点清单）不归属任何块，不继承上一块号
        cur = m && m[1] !== '00' ? 'B' + Number(m[1]) : null;
        continue;
      }
      const r = ln.match(/\?\s*\[(S\d+|S\?)\]/);
      if (r && cur) { if (!need.has(cur)) need.set(cur, new Set()); need.get(cur).add(r[1]); }
    }
    let missing = 0;
    for (const [blk, rules] of need) {
      const have = suspectDone.get(blk) || new Set();
      const gap = [...rules].filter((r) => !have.has(r));
      if (gap.length) { missing += gap.length; console.log(`⚠ ${blk} SUSPECT ${gap.join('/')} 在收口-check.txt 报出，但 R3-verify.suspect_disposition 无做实记录——嫌疑静默交付`); }
    }
    if (missing) { console.log(`→ ${missing} 条 SUSPECT 未做实：不得计入 PASS（逐条填 suspect_disposition 再收口）`); fail += missing; }
  }
}
process.exit(fail || badConfirmOrder || stalePre || handRolled || selfSolved || badFigRef || tzOpen || tzMissing || overRounds || unresolved.length ? 1 : 0);
