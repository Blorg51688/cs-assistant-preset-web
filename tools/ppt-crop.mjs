#!/usr/bin/env node
// 课件图真裁：从 PPT/PPTX 的形状几何算出图区 bbox，再从 PDF 页渲染上裁出。
// 解决"pdfimages 抽不到矢量图 → 退化成整页截图"的老毛病（图里带页眉横幅/装饰/无关正文）。
// 用法：
//   node tools/ppt-crop.mjs --deck <课件.ppt|.pptx> --pdf <转换后.pdf> --pages 6,13-15 --out <目录> [--dpi 150] [--audit]
//     --audit  只打印每页 bbox/形状统计，不裁图（用于挑页、核对）。
// 输出：<out>/FIG-<页>-1.png，并逐行打印 JSON：{page,bbox_in,px,groups,texts,figure}
// 判据：图区 = grpSp/pic/graphicFrame（+ 无文字的 Line/Rectangle/AutoShape）的并集；
//       再吸收"中心落在该并集内"的文本框（图内标注），排除顶部居中章节标题横幅、0 尺寸线、纯文本页。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const argv = process.argv.slice(2)
const arg = (k, d = null) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1] }
const has = (k) => argv.includes(k)
const deck = arg('--deck'), pdf = arg('--pdf'), out = arg('--out'), dpi = +(arg('--dpi', '150'))
const audit = has('--audit')
const pagesArg = arg('--pages')
if (!deck || !pagesArg) {
  console.error('用法: node tools/ppt-crop.mjs --deck <ppt|pptx> [--pdf <pdf>] --pages 6,13-15 --out <dir> [--dpi 150] [--audit]')
  process.exit(2)
}
const pages = []
for (const part of pagesArg.split(',')) {
  const m = part.match(/^(\d+)-(\d+)$/)
  if (m) for (let i = +m[1]; i <= +m[2]; i++) pages.push(i)
  else pages.push(+part)
}

// 1) 解出 pptx
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-crop-'))
let pptx = deck
if (/\.pptx$/i.test(deck)) {
  execFileSync('unzip', ['-q', '-o', deck, '-d', path.join(tmp, 'x')])
} else {
  execFileSync('soffice', ['--headless', '--convert-to', 'pptx', '--outdir', tmp, deck], { stdio: 'ignore' })
  pptx = fs.readdirSync(tmp).find((f) => /\.pptx$/i.test(f))
  execFileSync('unzip', ['-q', '-o', path.join(tmp, pptx), '-d', path.join(tmp, 'x')])
}
const root = path.join(tmp, 'x')

// 2) 页序：presentation.xml sldIdLst → rels → slideN.xml
const pres = fs.readFileSync(path.join(root, 'ppt/presentation.xml'), 'utf8')
const sz = pres.match(/<p:sldSz cx="(\d+)" cy="(\d+)"/)
const W = +sz[1] / 914400, H = +sz[2] / 914400 // inch
const rels = fs.readFileSync(path.join(root, 'ppt/_rels/presentation.xml.rels'), 'utf8')
const relMap = new Map([...rels.matchAll(/Id="([^"]+)"[^>]*Target="(slides\/slide\d+\.xml)"/g)].map((m) => [m[1], m[2]]))
const order = [...pres.matchAll(/<p:sldId[^>]*r:id="([^"]+)"/g)].map((m) => relMap.get(m[1]))

// 3) 取一页的形状 bbox
const TAG = /<p:(sp|pic|grpSp|graphicFrame|cxnSp)>|<\/p:(sp|pic|grpSp|graphicFrame|cxnSp)>/g
function shapesOf(xml) {
  const out = []
  const stack = []
  let m
  while ((m = TAG.exec(xml))) {
    if (m[1]) stack.push({ kind: m[1], start: m.index })
    else {
      const top = stack.pop()
      if (!top || stack.length) continue // 只收 spTree 直接子元素（组内元素已含在组 bbox 内）
      const body = xml.slice(top.start, m.index + m[0].length)
      const xf = body.match(/<a:off x="(-?\d+)" y="(-?\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"/)
      if (!xf) continue
      const name = (body.match(/name="([^"]*)"/) || [, ''])[1]
      const hasText = /<a:t>/.test(body)
      out.push({
        kind: top.kind, name,
        x: +xf[1] / 914400, y: +xf[2] / 914400, w: +xf[3] / 914400, h: +xf[4] / 914400,
        hasText,
        figure: top.kind !== 'sp' || (!hasText && /^(Line|Rectangle|AutoShape|Oval|Freeform)/.test(name)),
      })
    }
  }
  return out
}
// 顶部居中章节标题横幅：排除
const isBanner = (s) => s.y + s.h <= 1.05 && Math.abs(s.x + s.w / 2 - W / 2) <= 0.7 && s.w >= 2.0
const real = (s) => s.w >= 0.3 && s.h >= 0.2

function bboxOf(shapes) {
  const figs = shapes.filter((s) => s.figure && real(s) && !isBanner(s))
  if (!figs.length) return null
  let x0 = Math.min(...figs.map((s) => s.x)), y0 = Math.min(...figs.map((s) => s.y))
  let x1 = Math.max(...figs.map((s) => s.x + s.w)), y1 = Math.max(...figs.map((s) => s.y + s.h))
  // 吸收中心落在图区（外扩 0.45in）内的文本框——图内标注/分栏标签常是独立文本框
  const ab = 0.45
  for (const s of shapes) {
    if (!s.hasText || !real(s) || isBanner(s)) continue
    if (s.w > 0.7 * W) continue // 通栏段落（引言/结论句）不算图内标注
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2
    if (cx > x0 - ab && cx < x1 + ab && cy > y0 - ab && cy < y1 + ab) {
      x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x + s.w); y1 = Math.max(y1, s.y + s.h)
    }
  }
  const pad = 0.08
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad)
  x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad)
  const w = x1 - x0, h = y1 - y0
  // 太小的并集是噪声（箭头/装饰），不是图 → 判无图
  if (w < 2.0 || h < 1.5 || w * h < 0.08 * W * H) return null
  return { x0, y0, w, h }
}

// 4) 渲染 + 裁剪
const renderDir = out || tmp
if (out) fs.mkdirSync(out, { recursive: true })
const rows = []
for (const p of pages) {
  const rel = order[p - 1]
  if (!rel) { console.error(`page ${p}: 无对应 slide`); continue }
  const shapes = shapesOf(fs.readFileSync(path.join(root, 'ppt', rel), 'utf8'))
  const bb = bboxOf(shapes)
  const nGroups = shapes.filter((s) => s.figure && real(s) && !isBanner(s)).length
  const nTexts = shapes.filter((s) => s.hasText).length
  const isTable = /<a:tbl>/.test(fs.readFileSync(path.join(root, 'ppt', rel), 'utf8'))
  const row = { page: p, groups: nGroups, texts: nTexts, table: isTable, figure: !!bb, bbox_in: bb && {
    x: +bb.x0.toFixed(2), y: +bb.y0.toFixed(2), w: +bb.w.toFixed(2), h: +bb.h.toFixed(2) } }
  if (bb) {
    row.px = { w: Math.round(bb.w * dpi), h: Math.round(bb.h * dpi) }
    if (!audit && pdf) {
      const base = path.join(renderDir, `_pg${p}`)
      execFileSync('pdftoppm', ['-f', String(p), '-l', String(p), '-r', String(dpi), '-png', '-singlefile', pdf, base])
      const dst = path.join(renderDir, `FIG-${p}-1.png`)
      execFileSync('magick', [base + '.png', '-crop',
        `${row.px.w}x${row.px.h}+${Math.round(bb.x0 * dpi)}+${Math.round(bb.y0 * dpi)}`, '+repage', dst])
      fs.rmSync(base + '.png', { force: true })
      row.file = dst
    }
  }
  rows.push(row)
  console.log(JSON.stringify(row))
}
fs.rmSync(tmp, { recursive: true, force: true })
