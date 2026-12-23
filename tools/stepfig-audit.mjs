#!/usr/bin/env node
// 例题阶段图落地对账：采集卡里 `归属=…步骤<n>` 的图，成品是否贴在该步（或写了合法拒收理由）。
// 第二轴（WARN）：派单 F3-solve 声明"本题无图"（figures 缺失/["无"]）却引了带题面图的卡 —— 抓"该给图却写无"。
// 用法: node tools/stepfig-audit.mjs <成品目录> <_parts 目录> [--meta <_meta 目录>] [--json]
// 退出码: 0=无漏贴；1=有卡里列了、成品没贴也没写拒收理由的图。（第二轴只报 WARN，不计退出码）
import fs from 'node:fs'
import path from 'node:path'
const argv = process.argv.slice(2)
const pos = argv.filter((a, i) => !a.startsWith('--') && !(argv[i - 1] === '--meta'))
const [prodDir, partsDir] = pos
const mi = argv.indexOf('--meta')
const metaDir = mi >= 0 ? argv[mi + 1] : path.join(path.dirname(prodDir.replace(/\/$/, '')), '_meta')
if (!prodDir || !partsDir) { console.error('用法: node tools/stepfig-audit.mjs <成品目录> <_parts> [--meta <_meta>]'); process.exit(2) }
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else out.push(p) } return out }
const cn = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const num = (x) => (/^\d+$/.test(x) ? +x : (cn[x] ?? NaN))
// 卡里 `归属=` 的实际写法很杂（实测：题1题面 / 题「AO*举例」步骤1 / 题四皇后过程图 / 正文图），
// 所以只认「值里出现 题面 或 步骤<n>」这个语义，不锁题号格式；题号与「步骤」之间允许空格。
const STEP_RE = /归属\s*=[^·|\n]*?步骤\s*([0-9一二三四五六七八九十]+)/
const FACE_RE = /归属\s*=[^·|\n]*?题面/

// 1) 卡里的步骤图
const cards = []
for (const f of (fs.existsSync(partsDir) ? walk(partsDir) : [])) {
  if (!f.endsWith('.md')) continue
  for (const ln of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!/\[图\]/.test(ln)) continue
    const p = ln.match(/\bp(\d+)\b/); if (!p) continue
    const s = ln.match(STEP_RE)
    if (s) cards.push({ page: +p[1], step: num(s[1]), src: path.relative(partsDir, f) })
  }
}
// 2) 成品里：例题内挨着「第 n 步」的图，以及出现过的页号
const prodPages = new Set(); const placed = new Set()
for (const f of fs.readdirSync(prodDir).filter((x) => x.endsWith('.md'))) {
  const lines = fs.readFileSync(path.join(prodDir, f), 'utf8').split('\n')
  let inExam = false
  lines.forEach((ln, i) => {
    if (/^###\s/.test(ln)) inExam = /例题/.test(ln)
    else if (/^##\s/.test(ln)) inExam = false
    for (const m of ln.matchAll(/figures\/[^)\s]*?p(\d+)[-_]/g)) prodPages.add(+m[1])
    if (!inExam) return
    const m2 = ln.match(/!\[[^\n]*?\]\(figures\/[^)\s]*?p(\d+)[-_]/)
    if (!m2) return
    const near = lines.slice(Math.max(0, i - 4), i).join('\n')
    const st = near.match(/第\s*([0-9一二三四五六七八九十]{1,3})\s*步/) || ln.match(/第\s*([0-9一二三四五六七八九十]{1,3})\s*步/)
    if (st) placed.add(`${+m2[1]}#${num(st[1])}`)
  })
}
// 3) 拒收理由（_meta 里提到该页 + 文字/表）。两个合法落点：
//    a) 溯源与缺口-*.md（三件套主档，正文「不选要在溯源与缺口写理由」）
//    b) 入选图-*.md 的「未入选」节——实测 B5 把理由写在这里、溯源只留指针（2026-12-19 操作实测），
//       只读 a 会把已写明的理由判成漏贴。只取未入选节，避免入选表行里「表格」等词误判。
let metaText = ''
try {
  for (const f of walk(metaDir)) {
    if (/溯源与缺口.*\.md$/.test(f)) metaText += fs.readFileSync(f, 'utf8') + '\n'
    else if (/入选图.*\.md$/.test(f)) {
      const txt = fs.readFileSync(f, 'utf8')
      const lines = txt.split('\n')
      const k = lines.findIndex((l) => /^#{1,4}\s.*(未入选|不选|弃选|未收)/.test(l))
      if (k >= 0) metaText += lines.slice(k).join('\n') + '\n'
    }
  }
} catch { /* 没有就空 */ }
// 三类合法拒收（与 verify persona 判据 6 同口径）：① 已用文字/表在某节还原；② 采集标不清；
// ③ 同树逐帧不增信息（骨架/终态已贴）。允许的落点措辞：文字/表格/表｜已还原/已体现/已给出｜同拓扑/逐帧/骨架。
// 裸「表」会把「表示/表达/图表」判成合法拒收（fail-open）——只认明确搭配。
const REJ_WORD = '文字|表格|表里|用表|以表|表还原|已还原|已体现|已给出|同拓扑|逐帧|骨架|不清';
// 页段写法 `p13-24` 也要认：卡里一张不收理由常覆盖整段页。
// 窗口 200（原 100）：实测某轮 B3 的 p32 拒收理由写在页号后 138 字符处（先叙「三张位域表逐段还原」再点题），
// 100 窗口漏判成「未贴也没写理由」——理由写得越具体越容易被误报，是反向激励。
// 页段覆盖全部页：旧式只认「段起点／段终点」，段中页（p24-p32 里的 25..31）判不中 →
// 「p24-p32 已用文字还原」被报成 5 张 MISSING（2026-12-19 操作系统原理实测）。
// 现在扫出所有 pA-pB 段，page 落在 [A,B] 内且段后/段前 200 字内有拒收词即认。
const rangeAfter = new RegExp(`p\\s*(\\d+)\\s*[-–~至]\\s*p?\\s*(\\d+)\\b[^\\n]{0,200}(${REJ_WORD})`, 'g')
const rangeBefore = new RegExp(`(${REJ_WORD})[^\\n]{0,200}p\\s*(\\d+)\\s*[-–~至]\\s*p?\\s*(\\d+)`, 'g')
const inRange = (page) => {
  for (const m of metaText.matchAll(rangeAfter)) {
    const a = +m[1], b = +m[2]
    if (page >= Math.min(a, b) && page <= Math.max(a, b)) return true
  }
  for (const m of metaText.matchAll(rangeBefore)) {
    const a = +m[2], b = +m[3]
    if (page >= Math.min(a, b) && page <= Math.max(a, b)) return true
  }
  return false
}
const rejected = (page) => new RegExp(`p\\s*${page}(?:\\s*[-–~至]\\s*p?\\s*\\d+)?\\b[^\\n]{0,200}(${REJ_WORD})`).test(metaText)
  || new RegExp(`(${REJ_WORD})[^\\n]{0,200}p\\s*${page}\\b`).test(metaText)
  || inRange(page)

const rows = cards.map((c) => {
  if (placed.has(`${c.page}#${c.step}`)) return { ...c, verdict: 'OK' }
  if (prodPages.has(c.page)) return { ...c, verdict: 'OK' }
  if (rejected(c.page)) return { ...c, verdict: 'REJECTED' }
  return { ...c, verdict: 'MISSING' }
})
const missing = rows.filter((r) => r.verdict === 'MISSING')

// 4) 第二轴（WARN）：派单说"本题无图"，却引了带题面图的卡——"该给图却写无"的唯一正面抓手。
//    只报不断言：新轴先跑几轮看误报率，稳定后再升退出码。题面图/正文图没有文件名对账，
//    所以按「派单 cards 里出现过 归属=…题面」这个粗信号判，宁可少报也不误杀。
const noFigWarn = []
try {
  const hd = path.join(metaDir, 'handoff')
  const dumps = []
  for (const f of (fs.existsSync(hd) ? fs.readdirSync(hd) : [])) {
    if (!/^synth-to-solve-.*\.json$/.test(f)) continue
    let d; try { d = JSON.parse(fs.readFileSync(path.join(hd, f), 'utf8')) } catch { continue }
    const fac = d.facts || {}
    dumps.push({ f, fac, figs: fac.figures || [] })
  }
  // 一卡可能被拆成多个单元派（例：3.11-a 算 f(p)、3.11-b 用同一张题面图）——
  // 只要**同一块**里另有一份派单把这张卡连同图一起给了，就不算「该给图却写无」。
  const covered = new Set()
  for (const { fac, figs } of dumps) {
    if (!figs.length || (figs.length === 1 && figs[0] === '无')) continue
    for (const c of fac.cards || []) covered.add(`${fac.block}|${path.relative(metaDir, c)}`)
  }
  for (const { f, fac, figs } of dumps) {
    if (figs.length && !(figs.length === 1 && figs[0] === '无')) continue
    for (const c of fac.cards || []) {
      if (covered.has(`${fac.block}|${path.relative(metaDir, c)}`)) continue
      let t; try { t = fs.readFileSync(c, 'utf8') } catch { continue }
      if (!t.split('\n').some((ln) => /\[图\]/.test(ln) && FACE_RE.test(ln))) continue
      noFigWarn.push({ receipt: f, card: path.relative(metaDir, c) })
      break
    }
  }
} catch { /* 没有 _meta/handoff 就跳过这一轴 */ }

if (argv.includes('--json')) console.log(JSON.stringify({ rows, missing: missing.length, noFigWarn }, null, 2))
else {
  console.log(`卡里步骤图 ${cards.length} 张：OK ${rows.filter(r => r.verdict === 'OK').length} ／ 合法拒收 ${rows.filter(r => r.verdict === 'REJECTED').length} ／ 漏贴 ${missing.length}`)
  for (const m of missing) console.log(`  MISSING p${m.page} 步骤${m.step}（卡：${m.src}）——成品未贴，也没写拒收理由`)
  if (noFigWarn.length) {
    console.log(`\n⚠ 声明"本题无图"但引了带题面图的卡 ${noFigWarn.length} 条（WARN，不影响退出码）：`)
    for (const w of noFigWarn) console.log(`  ${w.receipt} → ${w.card} 里有 归属=…题面，核对是不是漏给了图`)
  }
}
process.exit(missing.length ? 1 : 0)
