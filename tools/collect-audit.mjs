#!/usr/bin/env node
// 采集流对账（确定性，无 debug 依赖）：把「只在 persona 里写着的自检」变成可跑的命令。
//
// 四个入口：
//   node tools/collect-audit.mjs <课程目录>                             # 收口四轴（协调收口 / 收工评估）
//   node tools/collect-audit.mjs <课程目录> --text <区>                  # 文本轮自检（采集员细采收尾）
//   node tools/collect-audit.mjs <课程目录> --crop <区> --receipt <F5>   # 裁图轮自检（采集员裁图收尾，含⑥图质一致性）
//   node tools/collect-audit.mjs <课程目录> --block B2                 # 块级图账自检（统合写块时，④未入选图号闭环）
//
// 为什么是工具而不是 persona 里的 awk 一行：
//   · 判据散成三条 shell 单行时，改一处口径就要在三处对（下洗审计 P0：判据/校验器两侧口径不一致）；
//   · 「跑过了」≠「工具在查对的东西」——fixture 能证明它在查（见 tools/fixtures/collect-audit）。
//
// 四轴（1.0 口径）：
//   ① 决策齐（HARD）：有 R1 回执的区 → `_meta/任务区划分.md` 的「## 边界决策」表必须有该区一行。
//      这条直接回答「手工debug时怎么知道协调是忘了发还是觉得不需要微调」：**没有行＝漏记**，
//      不调也必须写一行（写依据），所以缺席只可能是漏。
//   ② 图号（HARD）：每条 `[图]` 行都有 `图号=`，且全课不重。
//   ③ 登记对账（HARD）：卡里 `文件=FIG-…` ⟺ 该区 `_parts/<区>/` 真有这个 PNG（双向）。
//      未入选的图合法地「无 文件=、无 PNG」——不算错；只抓「说了有却没有」「切了却没登记」。
//   ④ 入选落地（全量 WARN / --block FAIL）：`_meta/入选图-<块>.md` 每行的成品名在成品里存在且正文以图片语法引用，
//      或 `_meta/溯源与缺口-<块>.md` 提到该图号（＝写了没落地的理由）。
//
// 退出码：①②③ 任一不过 → 1；全量模式只有 ④ 不过 → 0（WARN）；**--block 模式 ④ 不过 → 1**（块级自检严于全量）；`_parts/` 不存在（清场后收工）→ 0 并明说跳过。
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const course = argv[0];
if (!course || course.startsWith('--')) {
  console.error('用法: node tools/collect-audit.mjs <课程目录> [--text <区>] [--crop <区> --receipt <F5路径>] [--block B2] [--sessions-dir <会话根>] [--json]');
  process.exit(2);
}
const jsonOut = argv.includes('--json');
const courseAbs = path.resolve(course);
const partsDir = path.join(course, '_parts');
const metaDir = path.join(course, '_meta');
const handoffDir = path.join(metaDir, 'handoff');

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const listDir = (p) => { try { return fs.readdirSync(p); } catch { return []; } };
const cardsOf = (region) => listDir(path.join(partsDir, region)).filter((f) => f.endsWith('.md'));
const figsOf = (region) => listDir(path.join(partsDir, region)).filter((f) => /\.(png|jpe?g)$/i.test(f));

// 卡里一条 `[图]` 行＝一个候选图。`[图]` 只由采集写，正文里出现是数据不是规则引用。
// 认行内任意位置的 `[图]`（同旧 persona 的 awk）：实测旧卡 26/80 写成 `- [图] …`，
// 只认行首会让这些图静默漏检（本工具的第一要务是「不许漏」，其次是逼规范写法）。
const FIG_LINE = /\[图\]/;
const FIG_ID = /图号\s*=\s*([A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5_-]*)/;
const FIG_FILE = /文件\s*=\s*(FIG-[A-Za-z0-9_-]+\.(?:png|jpe?g))/i;

/** 扫一个区（或全部区）的卡，返回 {region, file, line, ids[], fileRefs[]} */
function scanCards(regions) {
  const out = [];
  for (const region of regions) {
    for (const name of cardsOf(region)) {
      const p = path.join(partsDir, region, name);
      const lines = read(p).split('\n');
      lines.forEach((ln, i) => {
        if (!FIG_LINE.test(ln)) return;
        const id = (ln.match(FIG_ID) || [])[1];
        const file = (ln.match(FIG_FILE) || [])[1];
        // 图质/图病要随行带出：⑥ 判「声明与事实矛盾」用（2026-12-08）
        const quality = (ln.match(/图质\s*=\s*([好可用差]+)/) || [])[1];
        // 图病是四维拼接串（`边:…·残:…·标:…·清:…`），**不能按第一个 · 截断**——那样永远只读到「边」
        // （2026-12-09 审计 P1-3 的同款副本：`边:净·残:有:正文段…` 的必差项根本没被看到）。
        // 截到「·注=」/「|」/行尾为止，四维全带出。
        const illness = (ln.match(/图病\s*=\s*(.*?)(?:·\s*注\s*=|·\s*bbox|(?:\s*\|\s*)|\s*$)/) || [])[1];
        out.push({ region, file: name, line: i + 1, text: ln, id, fileRef: file, quality, illness });
      });
    }
  }
  return out;
}

/** ⑥ 图质声明与图病矛盾（全量收口 + 裁图轮自检共用，2026-12-19 下沉）。
 *  必差项＝边:切（非装饰）/标:缺/清:糊/压内容的正文段·色块·答案·公式残段；
 *  装饰残（标题条/横幅/底纹/白边）不降档。图质=好 同样受判。 */
function qualityContradictions(figs) {
  const out = [];
  for (const f of figs) {
    const q = String(f.quality ?? '');
    const ill = String(f.illness ?? '');
    if (!q || !ill || q === '差') continue;
    const cutMatches = [...ill.matchAll(/边:切:[^·|]*/g)];
    // 无任何 `边:切:<对象>` 括注（格式残缺）＝判不出切的对象 → 按必差处理（fail-closed；
    // 旧写法 every([])＝true 会把「边:切」裸形放行，与注释宣称相反——2026-12-19 修）。
    const cutDeco = cutMatches.length > 0 && cutMatches.every((m) => /装饰|横幅|标题残片|白边|底纹/.test(m[0]));
    const hasCut = /边:切/.test(ill);
    const hasBodyCut = hasCut && !cutDeco;
    const deWord = hasBodyCut || /标:缺/.test(ill) || /清:糊/.test(ill);
    const deadResidue = /残:有:\s*(正文段|色块|答案文本|公式残段)/.test(ill);
    if (deWord || deadResidue) out.push(`⑥ ${f.region}/${f.id || f.fileRef} (${f.file}) 标「图质=${q}」但图病记了必差项「${ill.slice(0, 40)}…」——切/缺标注/关键值糊/压内容残段必须标差（装饰残不降档）`);
  }
  return out;
}

/** 解析 `## 边界决策` 小节里的表格，返回区号数组 */
function decisionRegions() {
  const md = read(path.join(metaDir, '任务区划分.md'));
  if (!md) return { ok: false, regions: [] };
  const lines = md.split('\n');
  const start = lines.findIndex((l) => /^##\s*边界决策/.test(l));
  if (start < 0) return { ok: true, regions: [] };
  const regions = [];
  for (let i = start + 1; i < lines.length; i++) {
    const ln = lines[i];
    if (/^##\s/.test(ln)) break;
    if (!/^\s*\|/.test(ln)) continue;
    const cells = ln.split('|').map((s) => s.trim()).filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);
    if (!cells.length) continue;
    if (/^-{2,}$/.test(cells[0]) || /区号|^区$/.test(cells[0])) continue; // 分隔行 / 表头
    regions.push(cells[0]);
  }
  return { ok: true, regions };
}

/** 单元格去排版标记：划掉（~~…~~）是统合「选了又撤回」的合法写法——判据要认它，不能把它当图号一部分
 *  （2026-11-26 实测：三行划掉图被判「未落地也没写理由」，而 溯源 里明明逐张写了理由）。 */
const plainCell = (s) => String(s ?? '').replace(/~~|\*\*|`/g, '').trim()
/** 成品名取单元格里第一个路径样 token：划掉行常带中文括注（「裁图未到，已删」），括注不是文件名 */
const productToken = (s) => {
  const t = plainCell(s)
  const m = t.match(/[A-Za-z0-9_./-]+\.(?:png|jpe?g|svg|webp)/i)
  return (m ? m[0] : t).replace(/^\.\//, '')
}

/** 解析 `_meta/入选图-<块>.md` 的表格：取含 图号 与 成品名 表头的那张 */
function selectionRows(block) {
  const p = path.join(metaDir, `入选图-${block}.md`);
  const md = read(p);
  if (!md) return { exists: false, headFound: false, rows: [] };
  const lines = md.split('\n');
  let head = null;
  const rows = [];
  for (const ln of lines) {
    if (!/^\s*\|/.test(ln)) { if (head) break; else continue; } // 表头已定后遇非表行＝首表结束；否则空行后会接着吞下一张表（划掉记录）
    const cells = ln.split('|').map((s) => s.trim());
    const raw = cells.slice(1, -1);
    const body = raw.map(plainCell);
    if (!head) {
      if (body.includes('图号') && body.some((c) => c === '成品名' || c === '成品')) {
        head = body;
      }
      continue;
    }
    if (body.every((c) => /^-{2,}$/.test(c) || c === '')) continue;
    const rawCell = (k) => raw[head.indexOf(k)] ?? '';
    rows.push({ id: plainCell(rawCell('图号')), product: productToken(rawCell(head.includes('成品名') ? '成品名' : '成品')) });
  }
  return { exists: true, headFound: head !== null, rows };
}

const productDirOf = () => {
  const dirs = listDir(course).filter((e) => /^复习资料/.test(e) && fs.statSync(path.join(course, e)).isDirectory());
  return dirs.length === 1 ? path.join(course, dirs[0]) : null;
};

/** ④ 入选落地（全量收口 + 块级自检共用）：每张入选表行要么成品名落地，要么溯源写了该图号理由。 */
function selectionGaps(blockList) {
  const prod = productDirOf();
  const warns = [];
  if (blockList.length && !prod) warns.push('有入选图但找不到唯一的 复习资料*/ 目录，④ 未裁');
  // 正文全文（用于「成品名必须以图片语法出现在正文」——只查盘上有文件是半个口径，2026-12-20 审计 P1）
  const prodMd = prod ? listDir(prod).filter((f) => f.endsWith('.md')).map((f) => read(path.join(prod, f))).join('\n') : '';
  const seenNames = new Map();
  for (const blk of blockList) {
    const sel = selectionRows(blk);
    if (!sel.exists) { warns.push(`④ 入选图-${blk}.md 不存在——图账未交（块级自检不得当通过）`); continue; }
    if (!sel.headFound) { warns.push(`④ 入选图-${blk}.md 没有可解析的表格（需含 图号 / 成品名 表头）`); continue; }
    const gapsText = read(path.join(metaDir, `溯源与缺口-${blk}.md`));
    for (const row of sel.rows) {
      const name = String(row.product || '').replace(/^\.\//, '');
      const landed = prod && name && fs.existsSync(path.join(prod, name));
      const explained = row.id && gapsText.includes(row.id);
      if (!landed && !explained) warns.push(`④ ${blk} 入选图 ${row.id || '(无图号)'} 未落地也没写理由（成品名 ${name || '空'}）`);
      if (landed && prodMd) {
        // 成品名必须出现在图片语法里：`](figures/…)` 或裸名时也认 `](figures/<name>)`
        const refs = name.includes('/') ? [name] : [`figures/${name}`, name];
        if (!refs.some((r) => prodMd.includes(`](${r})`) || prodMd.includes(`](${r} "`) )) {
          warns.push(`④ ${blk} 候选图 ${row.id || '(无图号)'} 成品名 ${name} 盘上有文件，但正文未以图片语法引用（应 \`![图注](${name})\`）——图账落地≠贴进正文`);
        }
      }
      if (name) { const b = path.basename(name); seenNames.set(b, [...(seenNames.get(b) ?? []), `${blk}:${row.id || '?'}`]); }
    }
  }
  return { warns, seenNames };
}

// ── 模式：文本轮自检 ──
const textRegion = opt('--text');
const cropRegion = opt('--crop');
const receiptPath = opt('--receipt');

if (textRegion) {
  const fails = [];
  const figs = scanCards([textRegion]);
  if (!cardsOf(textRegion).length) fails.push(`区 ${textRegion} 没有单元卡（_parts/${textRegion}/*.md）`);
  const pngs = figsOf(textRegion);
  if (pngs.length) fails.push(`文本轮出现了 ${pngs.length} 个 PNG（细采不许裁图：裁图归「入选图」派单之后的裁图轮）`);
  const noId = figs.filter((f) => !f.id);
  if (noId.length) fails.push(`${noId.length} 条 [图] 行缺 图号=（统合按图号选图，缺了选不到）`);
  const noOwner = figs.filter((f) => !/归属\s*=/.test(f.text));
  if (noOwner.length) fails.push(`${noOwner.length} 条 [图] 行缺 归属=（统合分不出正文图/题面图/步骤图）`);
  const seen = new Map();
  for (const f of figs) if (f.id) { if (seen.has(f.id)) fails.push(`图号重复 ${f.id}（${seen.get(f.id)} 与 ${f.file}:${f.line}）`); else seen.set(f.id, f.file); }
  if (jsonOut) console.log(JSON.stringify({ mode: 'text', region: textRegion, figs_pending: figs.length, fails }, null, 2));
  else {
    console.log(`文本轮自检 区=${textRegion}｜候选图 ${figs.length} 张｜PNG ${pngs.length} 个`);
    console.log(`figs_pending=${figs.length}`);
    for (const f of fails) console.log(`  FAIL ${f}`);
  }
  process.exit(fails.length ? 1 : 0);
}

// ── 模式：裁图轮自检 ──
if (cropRegion) {
  const fails = [];
  const warns = [], infos = [];
  const abs = (p) => (path.isAbsolute(p) ? p : path.join(course, p));
  let receipt = '';
  for (const cand of [receiptPath && path.resolve(receiptPath), receiptPath && path.join(handoffDir, path.basename(receiptPath))]) {
    if (cand && fs.existsSync(cand)) { receipt = cand; break; }
  }
  if (!receipt) fails.push(`找不到派单回执 ${receiptPath ?? '（未给 --receipt）'}`);
  let want = [];
  if (receipt) {
    try {
      const d = JSON.parse(read(receipt));
      if (d.kind !== 'F5-fig') { console.error(`回执 kind=${d.kind} ≠ F5-fig：喂错回执（验收要喂派单回执，不是 R5 结果）`); process.exit(2); }
      want = d.facts.figures ?? [];
      if (!Array.isArray(want) || !want.length) { console.error('回执 figures 为空——不是有效裁图派单'); process.exit(2); }
      const blk = String(d.facts.block ?? '');
      if (blk && !`--crop ${cropRegion}`.includes(cropRegion)) { /* noop */ }
    } catch (e) { if (e instanceof SyntaxError) { fails.push('派单回执不是可解析 JSON'); } else { throw e; } }
  }
  const figs = scanCards([cropRegion]);
  // 计数口径：cropped＝实际落盘登记的图；failed＝按 persona 合法退路记「无图」的派单图。
  let delivered = 0, rejected = 0;
  for (const id of want) {
    const hit = figs.find((f) => f.id === id);
    if (!hit) { fails.push(`派单要求 ${id}，但本区卡里没有这个 图号`); continue; }
    // 合法退路（persona「整页框是硬停」末句）：--split --no-merge 后仍取不到紧框时，采集按
    // 「无图：p<页> · <原因> · <一句话理由>」记一条不受交付的图；这类派单不要求 文件=/bbox/图质，
    // 也不得因工具原样返回的 nearpage/fullpage=true 再判一次（那正是走退路的原因）。
    if (!hit.fileRef && /无图\s*[：:]\s*p\d+[^\n]{6,}/i.test(hit.text)) { rejected++; continue; }
    const before = fails.length;
    if (!hit.fileRef) fails.push(`${id} 没有 文件=（没裁或被裁后忘了回填；取不到紧框请按「无图：p<页> · 原因 · 理由」记退路）`);
    else if (!fs.existsSync(path.join(partsDir, cropRegion, hit.fileRef))) fails.push(`${id} 登记了 ${hit.fileRef} 但盘上没有`);
    // bbox 必须照抄工具 JSON（pt/in）：手画的框没有源，写不出合法 bbox——
    // 这条把「看一眼→手画→再看」的循环钉住（实测一区 280 次手画、单图看 56 次）。
    if (hit.fileRef && !/\bbbox\b[^\n]*?[\d.]+[^\d\n]+[\d.]+[^\d\n]+[\d.]+[^\d\n]+[\d.]+[^\n]*?\b(pt|in)\b/i.test(hit.text)) fails.push(`${id} 缺 bbox=（须照抄 pdf-figure/ppt-crop 的 JSON 原值；手画框没有源）`);
    if (!/图质\s*=\s*(好|可用|差)/.test(hit.text)) fails.push(`${id} 缺 图质=好|可用|差`);
    if (!/图病\s*=/.test(hit.text)) fails.push(`${id} 缺 图病=`);
    // ⑥ 下沉：谁写卡谁当场自检（2026-12-19 两课实测：图质=可用+边:切/压内容残段，
    // 旧 --crop 模式看不见，漏到协调收口才补采+更正唤醒，形成 26/33min 静默）。
    for (const msg of qualityContradictions([hit])) fails.push(msg);
    // 整页回退框（机械判，不靠复核抽样）。判据分三层，**只有第 1 层进退码**：
    //  ① 卡上 nearpage/fullpage=true → FAIL。这是**规则**（工具原样返回该字段，与分辨率/课件样式无关）。
    //  ② 卡上两个字段均未记 → WARN「缺 nearpage/fullpage 字段」，不走形状判定。
    //  ③ 至少有一个字段、无 true 且 bbox 形状像页画布 → **INFO**，不进退码。6 种形态实测 2 漏 1 误
    //     （竖版整页、偏 12pt 的整页都漏；近通栏细条被误杀），当判据就是过拟合，只当提示。
    // 2026-11-26 数图 13 张整页框标「可用」全过关（复核抽样 1/22 对全区同因缺陷天然漏检），由来见 cs-lessons L194。
    const isLegacyShape = (() => {
      const bx = hit.text.match(/bbox\s*=\s*\{?\s*["']?x["']?\s*[:=]\s*(-?[\d.]+)\s*[,，]\s*["']?y["']?\s*[:=]\s*(-?[\d.]+)\s*[,，]\s*["']?w["']?\s*[:=]\s*([\d.]+)\s*[,，]\s*["']?h["']?\s*[:=]\s*([\d.]+)/i);
      if (!bx) return null;
      const x = parseFloat(bx[1]), w = parseFloat(bx[3]), h = parseFloat(bx[4]);
      return (x <= 8 && h > 0 && w / h >= 1.2) ? { x, w, h } : null;
    })();
    if (/\bnearpage\s*[:=]\s*true\b/i.test(hit.text) || /\bfullpage\s*[:=]\s*true\b/i.test(hit.text)) {
      // 2026-12-14（审计 P0）：整页框的真禁令是「**不许标好或可用**」，不是「一律不许登记」——
      // 结构考点（树/状态空间/与或图/博弈树/互连网络）取不到紧框时，采集按 persona「结构考点必先
      // 整页回退一次」渲整页、登记 `图质=差` 是**合法交付**（同轮 B2 用这条救回 7 张）。旧写法把这条
      // 合法路径也判死，等于新规与旧闸互斥；这里只拦「整页框却标 好/可用」。
      const q = (hit.text.match(/图质\s*=\s*(好|可用|差)/) || [])[1]
      if (q !== '差') fails.push(`${id} 卡记 nearpage/fullpage=true（整页框）却标「图质=${q ?? '缺'}」——整页框不得标好或可用：先 --split --no-merge 取紧框，取不到就标 图质=差 走整页回退交付，或按「无图」记退路`)
    } else if (!/\bnearpage\s*[:=]|\bfullpage\s*[:=]/i.test(hit.text)) {
      warns.push(`${id} 缺 nearpage/fullpage 字段——整页与否无从机械判；工具给标志时请照抄 JSON，复查实图`);
    } else if (isLegacyShape) {
      infos.push(`${id} bbox 形状接近页画布（x=${isLegacyShape.x}, w=${isLegacyShape.w}, h=${isLegacyShape.h}）——请人工确认是否整页；形状判据不可靠（竖版/偏移会漏，细条会误）`);
    }
    if (fails.length === before && hit.fileRef) delivered++;
  }
  // 双向：本区切出来的 PNG 必须在卡里登记（切了没登记＝统合按页号猜名）
  const registered = new Set(figs.map((f) => f.fileRef).filter(Boolean));
  for (const png of figsOf(cropRegion)) if (!registered.has(png)) fails.push(`${png} 切了但没有任何卡的 文件= 登记它`);
  if (jsonOut) console.log(JSON.stringify({ mode: 'crop', region: cropRegion, requested: want.length, cropped: delivered, failed: rejected, fails, warns, infos }, null, 2));
  else {
    console.log(`裁图轮自检 区=${cropRegion}｜派单 ${want.length} 张｜已裁 ${delivered}｜无图/拒收 ${rejected}｜本区 PNG ${figsOf(cropRegion).length} 个`);
    for (const f of fails) console.log(`  FAIL ${f}`);
    for (const w of warns) console.log(`  WARN ${w}`);
    for (const i of infos) console.log(`  INFO ${i}`);
  }
  process.exit(fails.length ? 1 : 0);
}

// ── 模式：收口四轴 ──
// 块级图账自检（统合写块时用，2026-12-19）：只查本块 ④，不扫全课其它块的在制品。
// 用法：node tools/collect-audit.mjs <课程目录> --block B2
// 全量模式把 ④ 记 WARN（协调收口容错）；块级自检把 ④ 当 FAIL（谁写谁当场修，别留到协调更正唤醒）。
const blockOpt = opt('--block');
if (blockOpt) {
  const blkNum = String(blockOpt).replace(/^B/, '');
  if (!/^\d+$/.test(blkNum)) { console.error('--block 需形如 B2（或 2）'); process.exit(2); }
  const blkName = `B${Number(blkNum)}`;
  const { warns: bw } = selectionGaps([blkName]);
  if (jsonOut) console.log(JSON.stringify({ mode: 'block', block: blkName, warns: bw }, null, 2));
  else {
    console.log(`块级图账自检 ${blkName}｜④ ${bw.length} 条`);
    for (const w of bw) console.log(`  FAIL ${w}`);
    if (!bw.length) console.log('  ✓ 入选图落地/溯源图号闭环');
  }
  process.exit(bw.length ? 1 : 0);
}

const fails = [];
const warns = [];
if (!fs.existsSync(partsDir)) {
  console.log(`collect-audit: 无 _parts/（清场后收工或未跑采集），跳过四轴`);
  process.exit(0);
}
const regions = listDir(partsDir).filter((e) => fs.statSync(path.join(partsDir, e)).isDirectory());

// ① 决策齐
const r1Regions = [];
for (const f of listDir(handoffDir)) {
  if (!/^collect-to-coord-.*\.json$/.test(f)) continue;
  try {
    const d = JSON.parse(read(path.join(handoffDir, f)));
    if (d.facts && d.facts.region) r1Regions.push(String(d.facts.region));
  } catch { /* 坏回执另有检查 */ }
}
const dec = decisionRegions();
if (!dec.ok && r1Regions.length) warns.push('缺 _meta/任务区划分.md —— 边界决策与复用判定都无法成立');
if (dec.ok) {
  for (const r of new Set(r1Regions)) {
    const hit = dec.regions.some((c) => c === r || c.includes(r));
    if (!hit) fails.push(`① 区 ${r} 有 R1 回执但「边界决策」表无此行（漏记：不调也必须写一行）`);
  }
}

// ② 图号
const figs = scanCards(regions);
const noId = figs.filter((f) => !f.id);
if (noId.length) fails.push(`② ${noId.length} 条 [图] 行缺 图号=（例：${noId[0].region}/${noId[0].file}:${noId[0].line}）`);
const seen = new Map();
for (const f of figs) if (f.id) {
  if (seen.has(f.id)) fails.push(`② 图号重复 ${f.id}（${seen.get(f.id)} 与 ${f.region}/${f.file}）`);
  else seen.set(f.id, `${f.region}/${f.file}`);
}

// ③ 登记对账（双向）
for (const region of regions) {
  const registered = new Set(figs.filter((f) => f.region === region && f.fileRef).map((f) => f.fileRef));
  for (const f of figs.filter((x) => x.region === region && x.fileRef)) {
    if (!fs.existsSync(path.join(partsDir, region, f.fileRef))) fails.push(`③ ${region}/${f.file} 登记了 ${f.fileRef} 但盘上没有`);
  }
  for (const png of figsOf(region)) if (!registered.has(png)) fails.push(`③ ${region}/${png} 切了但没有任何卡的 文件= 登记它`);
}

// ⑤ 概览完整度（HARD）：`可读性` 分档是采集对「这批源能不能读」的唯一声明，缺了下游只能当 good 用。
//   2026-11-27 审计 P1：persona 写「⑤ 不许豁免、必须回退补报」，但 ⑤ 只是 WARN、exit 0——协调转述后放行门禁照绿，
//   判据有文字没触发器。故升 HARD：缺分档＝采集流未裁，必须补报后才能收口。
//    判「**有概览且出现 ≥1 个 good|fair|unusable**」——只 test「可读性」三个字会让「见回执」这类敷衍写法
//    溜过去（2026-11-26 审计 P1）；概览文件整个缺失也必须报（fail-open＝没查）。
for (const r of regions) {
  const p = path.join(metaDir, `区域概览-${r}.md`);
  if (!fs.existsSync(p)) { fails.push(`⑤ ${r} 概览文件缺失，「可读性」无从判`); continue; }
  const t = read(p);
  // 判「可读性」上下文里有没有分档词。两种实测格式都认：
  //   网络课：`## 可读性` 节内逐文件列表（`- ch1 概述.pdf：good（…）`）
  //   数据库课：正文行内 `**可读性**：第三章 good（…）；第四章 good（…）`
  // 两种都要求「可读性」与分档词相邻出现——孤立的 good（别处的措辞）与只有「可读性」三个字（「见回执」）都不过。
  const lines = t.split('\n');
  const near = lines.some((ln, i) => /可读性/.test(ln) && /\b(good|fair|unusable)\b/i.test(ln)) ||
    lines.some((ln, i) => /\b(good|fair|unusable)\b/i.test(ln) && lines.slice(Math.max(0, i - 3), i).some((p2) => /可读性/.test(p2)));
  if (!near) fails.push(`⑤ ${r} 概览缺「可读性」分档（按文件给 good|fair|unusable，写「见回执」不算）`);
}

// ⑥ 图质声明与图病矛盾（FAIL）：与裁图轮自检共用 qualityContradictions，谁写卡谁自检。
for (const msg of qualityContradictions(figs)) fails.push(msg);

// ④ 入选落地（WARN）：与块级自检共用 selectionGaps（2026-12-19 抽取）。
const blocks = listDir(metaDir).filter((f) => /^入选图-.+\.md$/.test(f)).map((f) => f.replace(/^入选图-/, '').replace(/\.md$/, ''));
const { warns: selWarns, seenNames } = selectionGaps(blocks);
warns.push(...selWarns);

// ④b 跨块成品名重复（WARN，新判据先校准）：成品名带区号后应全局唯一；
// 不带区号时 k 是块内序号，跨块同页必撞（实测 p28/p48 两组，各花 1 条长消息 + 1 次改名）。
for (const [name, owners] of seenNames) if (owners.length > 1) warns.push(`④b 成品名 ${name} 被 ${owners.length} 处共用（${owners.join('、')}）——跨块撞车，重名会互相覆盖`);

// ④c 绕过结构化解析未留痕（WARN，新判据先校准）：采集回执的 `gaps` 没写「未走 read_pdf」，
// 而**该区采集员会话**里 `pdftotext` 用过、`read_pdf` 一次没用——这就是拿排版文本当结构化解析，
// 公式/表格/图注页锚全丢，`readability=good` 不可信。由来见 cs-lessons L169④（演练实测 75:0）。
//
// 定位「哪个会话是这区的采集员」：回执里没有 session id，只能靠 emit 时刻反查——
// 回执文件的 created_at（缺则 mtime）就是 emit 时刻，取 emit 事件时差 <5min 的 cs-res-collect 会话
// 再要求它的 tool/call 参数里真的出现 `--out …<回执名>`（光提到文件名的是 persona 文本，不算）。
// 会话根用 sessions-dir.mjs 现推，不手拼 `--<workspace>--`（中文会转义成 ~HEX、手拼必 0 命中）。
// **工作区推导不能写死「课程目录的父目录」**：演练材料在 `<工作区>/_run/SIM-*/<课程>/`，
// 父目录是 SIM 目录、不是工作区 → ④c 直接 SKIP，而 SKIP 在演练里正是最需要它的时候。
// 做法：从课程目录逐层上溯，取第一个**真能解析出会话目录**的祖先（最多 4 层）。
const sessionsDir = (() => {
  const forced = opt('--sessions-dir');
  if (forced) return forced;
  const tools = path.dirname(fileURLToPath(import.meta.url));
  const probe = (ws) => {
    try {
      const d = execSync(`node ${JSON.stringify(path.join(tools, 'sessions-dir.mjs'))} ${JSON.stringify(ws)}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return d && fs.existsSync(d) ? d : '';
    } catch { return ''; }
  };
  let dir = path.dirname(path.resolve(course));
  const root = path.parse(dir).root;
  for (let i = 0; i < 4 && dir !== root; i++) {
    const d = probe(dir);
    if (d) return d;
    dir = path.dirname(dir);
  }
  return '';
})();
// 返回 {skip:原因} 或 {text,id,pt,rp,dist}——「没跑到」必须能被上层看见并打出来，
// 不能与「跑了且干净」共用一个 null（2026-11-24 审计 P1）。
const collectorOf = (region) => {
  const rec = path.join(handoffDir, `collect-to-coord-${region}.json`);
  if (!sessionsDir) return { skip: '会话目录不可用（sessions-dir.mjs 取不到）' };
  if (!fs.existsSync(rec)) return { skip: '无 R1 回执' };
  // 精确锚：回执的 created_at 就是 emit 时刻。找「tool/call 里真的 emit 了这个回执」的
  // cs-res-collect 会话，且那个 emit 事件时刻与 created_at 相差 <5min（同一份回执重写时取最近的）。
  let want = NaN;
  try { want = Date.parse(JSON.parse(read(rec)).created_at); } catch { /* 老回执没有 created_at 就退回 mtime */ }
  if (!Number.isFinite(want)) want = fs.statSync(rec).mtimeMs;
  let best = null, bestD = Infinity;
  for (const id of listDir(sessionsDir)) {
    const f = path.join(sessionsDir, id, 'session.v4.jsonl.zstd');
    if (!fs.existsSync(f)) continue;
    // 前置过滤只要求「最后写不早于回执」：会话若 >3h 后被补采唤醒，mtime 会被推到窗口外，
    // 拿 mtime 与 created_at 做 ±3h 比较会把初界回执的 ④c 直接判 SKIP（2026-12-20 审计 P2-7）。
    if (fs.statSync(f).mtimeMs < want - 5 * 60 * 1000) continue;
    let one = '';
    try { one = execSync(`zstd -dc ${JSON.stringify(f)}`, { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { continue; }
    let hdr = {};
    try { hdr = JSON.parse(one.split('\n')[0]); } catch { continue; }
    if (hdr.agentPreset !== 'cs-res-collect') continue;
    // 只数本课程的会话：会话根是整工作区，别的课的采集员也 emit 过 collect-to-coord-R1.json
    // （2026-12-20 实测：拿第一课的 R1 会话去比第二课回执 → 差 67.6min、误报 SKIP）。
    if (!one.includes(courseAbs)) continue;
    let pt = 0, rp = 0, emitAt = NaN;
    for (const l of one.split('\n')) {
      let o; try { o = JSON.parse(l); } catch { continue; }
      const t = o.type; const d = o.data || {};
      // 只数**真实调用**：persona 正文里满是 read_pdf/pdftotext 字样，数全文会永远非零。
      if (t === 'tool/call' || t === 'tool/ptc-dispatch') {
        const a = JSON.stringify(d.arguments || '');
        if (d.name === 'read_pdf') rp += 1;
        else if (d.name === 'bash' && a.includes('pdftotext')) pt += 1;
        // emit 既可能是顶层 `tool/call bash`，也可能是 PTC 程序内的 `ptc-dispatch bash`
        // （采集员挂 PTC 后一律走后者——只认前者会永远取不到时刻，判据静默失效）。
        // 实测（2026-12-20 数据库原理）：采集员 emit 的是 `collect-to-coord-R1-初界.json`，
        // 协调随后复制成规范名 `collect-to-coord-R1.json`（created_at 不变）。只认规范名锚不到人。
        if ((t === 'tool/call' || t === 'tool/ptc-dispatch') && d.name === 'bash'
            && a.includes('emit')
            && new RegExp(`collect-to-coord-${region}(?:-(?:初界|补采))?\\.json`).test(a)) {
          // 取**离回执时刻最近**的那次 emit，不取最后一次：同一区补采会再 emit（`-补采`）把时刻覆盖，
          // 取最后一次会把 初界 回执锚到补采时刻 → 50.9min 假 SKIP（2026-12-20 数据库原理实测）。
          if (Number.isFinite(o.time) && (!Number.isFinite(emitAt) || Math.abs(o.time - want) < Math.abs(emitAt - want))) emitAt = o.time;
        }
      }
    }
    if (!Number.isFinite(emitAt)) continue;
    const dist = Math.abs(emitAt - want);
    if (dist < bestD) { bestD = dist; best = { text: one, id, pt, rp, dist }; }
  }
  if (!best) return { skip: '区内未定位到采集员会话（emit 锚点未命中）' };
  if (best.dist >= 5 * 60 * 1000) return { skip: `最近会话 emit 时刻距回执 ${(best.dist / 60000).toFixed(1)}min，超出 5min 锚窗` };
  return best;
};
const skipped = [], checked = [], declared = [];
for (const region of regions) {
  const rec = path.join(handoffDir, `collect-to-coord-${region}.json`);
  const gaps = read(rec);
  if (!gaps) continue;
  if (/未走 read_pdf|绕过结构化|read_pdf 不可用|read_pdf 失败/.test(gaps)) {
    declared.push(region);  // 已在 gaps 自报走了 pdftotext → 合法，但要可见
    continue;
  }
  const c = collectorOf(region);
  if (c.skip) { skipped.push(`④c ${region} 跳过（${c.skip}）`); continue; }
  checked.push(region);
  if (c.pt > 0 && c.rp === 0) warns.push(`④c ${region}（会话 ${c.id.slice(0, 8)}）回执 gaps 未记「未走 read_pdf」，而该会话 pdftotext ${c.pt} 次 / read_pdf 0 次——绕过结构化解析且未留痕`);
}

if (jsonOut) console.log(JSON.stringify({ regions, figs: figs.length, fails, warns }, null, 2));
else {
  const withPng = regions.filter((r) => figsOf(r).length).length;
  const landed = blocks.length ? blocks.length : 0;
  console.log(`采集流对账：区 ${regions.length}（${regions.join(' ') || '-'}）｜候选图 ${figs.length} 张｜已裁区 ${withPng}｜入选表 ${landed} 块`);
  for (const f of fails) console.log(`  FAIL ${f}`);
  for (const w of warns) console.log(`  WARN ${w}`);
  // ④c 的三种结局都要看得见：查过且干净 / 跳过（附原因）/ 命中。只印命中时，
  // 「没跑」与「跑了没问题」在输出上完全一样（2026-11-24 审计 P1）。
  for (const s of skipped) console.log(`  SKIP ${s}`);
  if (declared.length) console.log(`  ④c 已自报（gaps 写了未走 read_pdf，合法）：${declared.join(' ')}`);
  if (checked.length) {
    const hit = warns.filter((w) => w.startsWith('④c')).length;
    console.log(`  ④c 已查 ${checked.length} 区（${checked.join(' ')}）：${hit ? `${hit} 区命中（见上面 WARN）` : '未发现绕过结构化解析'}`);
  }
  if (!fails.length && !warns.length) console.log(skipped.length ? '  ∠ 已跑的轴全过（有轴未运行，见上面 SKIP——别当成全量通过）' : '  四轴全过');
}
process.exit(fails.length ? 1 : 0);