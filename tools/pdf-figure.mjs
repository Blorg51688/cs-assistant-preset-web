#!/usr/bin/env node
// 纯 PDF 课件的图裁切：没有 PPT 源时用。原理——
//   ① pdftoppm 72dpi 出 PPM（1px = 1pt），pdftotext -bbox 出每个词的框；
//   ② 去掉白底与金色装饰底纹，得到"墨迹"；词框内的墨迹算文字，框外的算图形；
//   ③ 框外墨迹按 8x8 格聚合，取最大连通团 → 图区 bbox；
//   ④ 顶部通栏深色带（章节横幅）先切掉；图区太小可判无图；近似整页时返回标志供采集分流。
//   ⑤ 用 pdftoppm 的 -x/-y/-W/-H 直接按 bbox 出 150dpi 图，无需二次缩放。
// 用法：
//   node tools/pdf-figure.mjs --pdf <课件.pdf> --pages 4,8,17-20 --out <目录> [--dpi 150] [--audit] [--split [--no-merge]]
// 输出：默认 <out>/FIG-<页>-1.png，JSON {page,figure,graphic,bbox_pt,px[,file,fullpage][,nearpage]}；
//       --split 时每页多区，<out>/FIG-<页>-<序号>.png，JSON {page,graphic,regions:[{idx,pt,px[,nearpage]}]}
//       nearpage=true＝框通栏(w>0.85页宽)或图外墨迹≥0.5：这种框切出来读不清节点，
//       应改走 --split --no-merge 取最小区域，或按「整页照片」记无图——别手工画框去收紧。
//       --no-merge 保留被细线断开的相邻块（配 --split，用于「整树＋增量」取增量）
//   figure=false → 该页不落图（文字页/公式页/无图形页）；graphic=框外墨迹占比（0..1，越高越像图）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const argv = process.argv.slice(2)
const arg = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1] }
const has = (k) => argv.includes(k)
const pdf = arg('--pdf'), out = arg('--out'), dpi = +(arg('--dpi', '150')), audit = has('--audit'), split = has('--split'), noMerge = has('--no-merge')
const pagesArg = arg('--pages')
if (!pdf || !pagesArg) {
  console.error('用法: node tools/pdf-figure.mjs --pdf <pdf> --pages 4,8,17-20 --out <dir> [--dpi 150] [--audit]')
  process.exit(2)
}
const pages = []
for (const part of pagesArg.split(',')) {
  const m = part.match(/^(\d+)-(\d+)$/)
  if (m) for (let i = +m[1]; i <= +m[2]; i++) pages.push(i)
  else pages.push(+part)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-fig-'))
const G = 6 // 聚合格边长(px=pt)

// ---- 词框：整本一次
const bboxHtml = path.join(tmp, 'words.html')
execFileSync('pdftotext', ['-bbox', pdf, bboxHtml], { stdio: 'ignore' })
const html = fs.readFileSync(bboxHtml, 'utf8')
const pageBlocks = [...html.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].map((m) => m[1])
const wordsOf = (p) => {
  const blk = pageBlocks[p - 1] || ''
  return [...blk.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)"/g)]
    .map((m) => [+m[1], +m[2], +m[3], +m[4]])
}

function readPPM(fn) {
  const d = fs.readFileSync(fn)
  const m = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(d.subarray(0, 64).toString('latin1'))
  if (!m) throw new Error('不是 P6 PPM: ' + fn)
  const w = +m[1], h = +m[2]
  return { w, h, px: d.subarray(m[0].length) }
}
const isWhite = (r, g, b) => r > 200 && g > 200 && b > 200
// 金色装饰底纹（这些课件的金块/金钥匙）：亮黄、红绿高蓝低
const isGold = (r, g, b) => r > 150 && g > 110 && b < 170 && r - b > 45


// 多图分区：同一页可能并排放着"结构图 / h 值列 / 新阶段图"，按 8px 网格做连通团，返回各区域 bbox。

// 课件大标题（字号显著大于正文、位于上部）的下沿；用于把标题从图里裁掉
function titleBottom(words, pageH) {
  if (!words.length) return 0
  const hs = words.map(([, y0, , y1]) => y1 - y0).sort((a, b) => a - b)
  const med = hs[Math.floor(hs.length / 2)] || 0
  let bottom = 0
  for (const [, y0, , y1] of words) {
    const h = y1 - y0
    if (h >= 1.8 * med && y0 < 0.3 * pageH) bottom = Math.max(bottom, y1)
  }
  return bottom
}

function splitRegions(fn, words, top, bottom) {
  const { w, h, px } = readPPM(fn)
  const tb = titleBottom(words, h)
  const box = new Uint8Array(w * h)
  for (const [x0, y0, x1, y1] of words) {
    const ys = Math.max(0, Math.floor(y0)), ye = Math.min(h - 1, Math.ceil(y1))
    const xs = Math.max(0, Math.floor(x0)), xe = Math.min(w - 1, Math.ceil(x1))
    for (let y = ys; y <= ye; y++) { const b = y * w; for (let x = xs; x <= xe; x++) box[b + x] = 1 }
  }
  const G2 = 8
  const gw = Math.ceil(w / G2), gh = Math.ceil(h / G2)
  // 顶部章节横幅在 split 模式原先没切（tb 算了却没用 = 死变量），
  // 结果 regions 里第一块常是「横幅+logo」带，采集员只能手裁。这里补上夹紧。
  const topC = Math.max(top, Math.min(bottom - 1, tb + 4))
  // 先算每行墨迹占比：整行几乎全黑的横线/色带属装饰，不能让它把左右两个图连成一块
  const rowRatio = new Float64Array(h)
  for (let y = topC; y <= bottom; y++) {
    const b = y * w; let c = 0
    for (let x = 0; x < w; x++) { const i = (b + x) * 3; if (!isWhite(px[i], px[i + 1], px[i + 2]) && !isGold(px[i], px[i + 1], px[i + 2])) c++ }
    rowRatio[y] = c / w
  }
  const cnt = Array.from({ length: gh }, () => new Int32Array(gw))
  for (let y = topC; y <= bottom; y++) {
    if (rowRatio[y] > 0.55) continue
    const b = y * w, gy = (y / G2) | 0
    for (let x = 0; x < w; x++) {
      const i = (b + x) * 3, r = px[i], g = px[i + 1], bl = px[i + 2]
      if (isWhite(r, g, bl) || isGold(r, g, bl) || box[b + x]) continue
      cnt[gy][(x / G2) | 0]++
    }
  }
  const ink = cnt.map((row) => row.map((v) => (v >= 2 ? 1 : 0)))
  const seen = cnt.map((row) => new Uint8Array(row.length))
  const regs = []
  for (let yy = 0; yy < gh; yy++) for (let xx = 0; xx < gw; xx++) {
    if (!ink[yy][xx] || seen[yy][xx]) continue
    const q = [[yy, xx]]; seen[yy][xx] = 1
    let n = 0, x0 = xx, x1 = xx, y0 = yy, y1 = yy
    while (q.length) {
      const [cy, cx] = q.pop(); n++
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const ny = cy + dy, nx = cx + dx
        if (ny >= 0 && ny < gh && nx >= 0 && nx < gw && ink[ny][nx] && !seen[ny][nx]) { seen[ny][nx] = 1; q.push([ny, nx]) }
      }
    }
    const bw = (x1 - x0 + 1) * G2, bh = (y1 - y0 + 1) * G2
    if (bw < 120 || bh < 90 || bw * bh < 0.03 * w * h) continue
    regs.push({ x: x0 * G2, y: y0 * G2, w: bw, h: bh, area: bw * bh })
  }
  // 每个核心区左右能外扩的额度 = min(42, 与邻居间隙的一半)，吸标签时不许越过邻居
  const lim = regs.map((r) => {
    let l = 42, rr = 42
    for (const q of regs) {
      if (q === r) continue
      const vOverlap = Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y)
      if (vOverlap <= 0) continue
      if (q.x + q.w <= r.x) l = Math.min(l, (r.x - (q.x + q.w)) / 2)
      else if (q.x >= r.x + r.w) rr = Math.min(rr, (q.x - (r.x + r.w)) / 2)
    }
    return { l: Math.max(0, l), r: Math.max(0, rr) }
  })
  const pad = 12
  const grown = regs.map((r, k) => {
    const L = lim[k].l, R = lim[k].r
    let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h
    for (const [wx0, wy0, wx1, wy1] of words) {
      const cx = (wx0 + wx1) / 2, cy = (wy0 + wy1) / 2
      if (cx > x0 - L && cx < x1 + R && cy > y0 - 36 && cy < y1 + 36) {
        x0 = Math.min(x0, wx0); y0 = Math.min(y0, wy0); x1 = Math.max(x1, wx1); y1 = Math.max(y1, wy1)
      }
    }
    // 外扩不得越过邻居核心
    x0 = Math.max(x0, r.x - L); x1 = Math.min(x1, r.x + r.w + R)
    x0 = Math.max(0, Math.min(x0, r.x) - pad); y0 = Math.max(topC, Math.min(y0, r.y) - pad)
    x1 = Math.min(w, Math.max(x1, r.x + r.w) + pad); y1 = Math.min(h, Math.max(y1, r.y + r.h) + pad)
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, area: (x1 - x0) * (y1 - y0) }
  })
  regs.length = 0; regs.push(...grown)
  // 合并"同一张图被细线断开"的碎片：竖直重叠高且水平间隙 ≤100px 视为同一图
  regs.sort((a, b) => b.area - a.area)
  if (noMerge) return regs.slice(0, 4)
  const merged = []
  for (const r of regs) {
    const hit = merged.find((m) => {
      const vOverlap = Math.min(m.y + m.h, r.y + r.h) - Math.max(m.y, r.y)
      const gap = Math.max(m.x - (r.x + r.w), r.x - (m.x + m.w), 0)
      return vOverlap > 0.5 * Math.min(m.h, r.h) && gap <= 100
    })
    if (hit) {
      const x0 = Math.min(hit.x, r.x), y0 = Math.min(hit.y, r.y)
      hit.w = Math.max(hit.x + hit.w, r.x + r.w) - x0
      hit.h = Math.max(hit.y + hit.h, r.y + r.h) - y0
      hit.x = x0; hit.y = y0; hit.area = hit.w * hit.h
    } else merged.push({ ...r })
  }
  return merged.sort((a, b) => b.area - a.area).slice(0, 4)
}

function analyze(fn, words) {
  const { w, h, px } = readPPM(fn)
  const isPureWhite = (i) => px[i] > 245 && px[i + 1] > 245 && px[i + 2] > 245
  const rowWhite = (y) => {
    const b = y * w
    for (let x = 0; x < w; x++) if (!isPureWhite((b + x) * 3)) return false
    return true
  }
  // 内容区 = 顶部第一条整行纯白之后 → 底部最后一条整行纯白之前（页眉横幅/页脚页码在此被切掉）
  let top = 0
  for (let y = 1; y < Math.floor(h * 0.3); y++) if (rowWhite(y)) { top = y; break }
  let bottom = h - 1
  for (let y = h - 2; y > Math.floor(h * 0.75); y--) if (rowWhite(y)) { bottom = y; break }
  if (bottom - top < h * 0.2) { top = 0; bottom = h - 1 }

  const box = new Uint8Array(w * h)
  for (const [x0, y0, x1, y1] of words) {
    const ys = Math.max(0, Math.floor(y0)), ye = Math.min(h - 1, Math.ceil(y1))
    const xs = Math.max(0, Math.floor(x0)), xe = Math.min(w - 1, Math.ceil(x1))
    for (let y = ys; y <= ye; y++) { const b = y * w; for (let x = xs; x <= xe; x++) box[b + x] = 1 }
  }
  // 墨迹 bbox：内容区内、非白非金；同时并入落在内容区内的词框（图内标注/结论句常是文字）
  let inkIn = 0, inkOut = 0, x0 = w, x1 = -1, y0 = h, y1 = -1
  for (const [wx0, wy0, wx1, wy1] of words) {
    const cy = (wy0 + wy1) / 2
    if (cy < top || cy > bottom) continue
    if (wx0 < x0) x0 = wx0; if (wx1 > x1) x1 = wx1
    if (wy0 < y0) y0 = wy0; if (wy1 > y1) y1 = wy1
  }
  for (let y = top; y <= bottom; y++) {
    const b = y * w
    for (let x = 0; x < w; x++) {
      const i = (b + x) * 3, r = px[i], g = px[i + 1], bl = px[i + 2]
      if (isWhite(r, g, bl) || isGold(r, g, bl)) continue
      if (box[b + x]) { inkIn++; continue }
      inkOut++
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
    }
  }
  const graphic = inkOut / Math.max(1, inkIn + inkOut)
  const PAD = 12
  const cw = w, chh = bottom - top
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1
  // 过薄的长条多半是"表头/文字带"，不是图；图区占比过小也不是图
  const bad = x1 < 0 || graphic < 0.3 || bw < 140 || bh < 110 || bw > 2.6 * bh
  let bb = null
  if (!bad) {
    const tby = titleBottom(words, h)
    const bx = Math.max(0, x0 - PAD), by = Math.max(tby + 4, Math.max(top, y0 - PAD))
    bb = { x: Math.round(bx), y: Math.round(by), w: Math.round(Math.min(w - bx, (x1 - x0 + 1) + 2 * PAD)), h: Math.round(Math.min(bottom - by, (y1 - y0 + 1) + 2 * PAD)) }
  }
  // bbox 基本等于整页 → 标 fullpage。紧框和拒收按采集 persona「裁图轮」。
  const fullpage = !!bb && bb.w > 0.9 * w && bb.h > 0.9 * h
  // 近整页＝框通栏或图外墨迹过半。这种框在缩略图里读不清节点，硬切只会换来
  // 「看一眼→手画收紧→再看」的循环（实测一区 280 次手画 crop / 165min）。
  // 只是标记，不改变出图：采集员据此改走「--split --no-merge 取最小区域」或「整页照片按无图记」。
  const nearpage = !!bb && (bb.w > 0.85 * w || graphic >= 0.5)
  return { graphic: +graphic.toFixed(2), bbox: bb, fullpage, nearpage, w, content: { top, bottom } }
}

if (out) fs.mkdirSync(out, { recursive: true })
for (const p of pages) {
  const base = path.join(tmp, `pg${p}`)
  execFileSync('pdftoppm', ['-r', '72', '-f', String(p), '-l', String(p), '-singlefile', pdf, base], { stdio: 'ignore' })
  if (split) {
    const { graphic, content, w } = analyze(base + '.ppm', wordsOf(p))
    const regs = graphic < 0.3 ? [] : splitRegions(base + '.ppm', wordsOf(p), content.top, content.bottom)
    // 每个区各自标 nearpage（宽度通栏）——一页里可能只有一个区是通栏照
    const row = { page: p, graphic, regions: regs.map((r, k) => ({ idx: k + 1, pt: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, px: { w: Math.round(r.w * dpi / 72), h: Math.round(r.h * dpi / 72) }, nearpage: r.w > 0.85 * w ? true : undefined })) }
    if (out && !audit) {
      regs.forEach((r, k) => {
        const dst = path.join(out, `FIG-${p}-${k + 1}.png`)
        execFileSync('pdftoppm', ['-r', String(dpi), '-x', String(Math.round(r.x * dpi / 72)), '-y', String(Math.round(r.y * dpi / 72)),
          '-W', String(Math.round(r.w * dpi / 72)), '-H', String(Math.round(r.h * dpi / 72)), '-f', String(p), '-l', String(p),
          '-singlefile', '-png', pdf, path.join(out, `_s${p}_${k}`)], { stdio: 'ignore' })
        fs.renameSync(path.join(out, `_s${p}_${k}.png`), dst)
      })
    }
    console.log(JSON.stringify(row))
    continue
  }
  const { graphic, bbox, fullpage, nearpage } = analyze(base + '.ppm', wordsOf(p))
  const row = { page: p, figure: !!bbox, graphic }
  if (fullpage) row.fullpage = true
  if (nearpage) row.nearpage = true
  if (bbox) {
    row.bbox_pt = { x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h }
    row.px = { w: Math.round(bbox.w * dpi / 72), h: Math.round(bbox.h * dpi / 72) }
    if (!audit && out) {
      const dst = path.join(out, `FIG-${p}-1.png`)
      execFileSync('pdftoppm', ['-r', String(dpi), '-x', String(Math.round(bbox.x * dpi / 72)), '-y', String(Math.round(bbox.y * dpi / 72)),
        '-W', String(row.px.w), '-H', String(row.px.h), '-f', String(p), '-l', String(p), '-singlefile', '-png', pdf, path.join(out, `_p${p}`)], { stdio: 'ignore' })
      fs.renameSync(path.join(out, `_p${p}.png`), dst)
      row.file = dst
    }
  }
  console.log(JSON.stringify(row))
}
fs.rmSync(tmp, { recursive: true, force: true })
