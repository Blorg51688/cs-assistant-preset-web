/**
 * ob-line — 开卷线「自驱动」的纯函数与文件动作（解析 / 校验 / 槽位 / 清场 / 成品识别）。
 *
 * 只做可单测的事（不起 dsh 进程、不调模型）：
 *   parseObTrigger()        解析「开卷线自驱动 <科目…>[；附加要求]」→ {subjects, extra}
 *   resolveSubjects()       按 $HOME/dsh-workspaces/开卷资料 校验科目（含 _source/ 非空）
 *   obProductDirs()         科目根下成品目录 开卷手册-<YYYYMMDD-HHMM>/（可多个，按戳升序）
 *   obProduct()             多个成品目录取最新戳；返回目录内 PDF 的存在 / 大小 / 页数（可选）
 *   obProcessArtifacts()    过程产物枚举：_meta/* 与其它 _ 前缀，白名单外一律清
 *   planObClean()           算清场动作：每个成品目录→基线槽 _baseline-<戳>（复制校验后再删），列旧槽
 *   applyObClean()          执行：全部副本先复制+校验，全部成功才删；同槽只复用，不覆盖
 *   slotDirForOb()          基线槽根（可注入 baselineRoot，便于单测）
 *
 * 规则来源：.scratch/cs-preset-openbook/成品目录形态-v2.md（唯一口径，取代 v1）。
 * 本文件不重新定义规则，只实现它们；不碰 cordis.patch.yml。
 * 基线根唯一：$HOME/dsh-workspaces/计科助手更新/.baselines/开卷线/<科目>/_baseline-<戳>/。
 * 保留策略：默认只留最近一槽；since（时间戳起点）之后各槽全留；queueId 是不透明队列标签，
 * 同 queueId 的槽全留——绝不拿它和 YYYYMMDD-HHMM 戳比字典序。空跑无成品时旧槽一律保留。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

/** 开卷资料工作区（入口＝含 _source/ 的那一层） */
export const DEFAULT_OB_WS = path.join(process.env.HOME ?? '', 'dsh-workspaces/开卷资料')
/** 基线根（维护工作区，三线分开、唯一根） */
export const DEFAULT_OB_BASELINE_ROOT = path.join(process.env.HOME ?? '', 'dsh-workspaces/计科助手更新/.baselines/开卷线')
/** 科目根白名单（持久保留；成品目录 开卷手册-<YYYYMMDD-HHMM>/ 由下面的正则识别） */
export const OB_ROOT_KEEP = ['科目参数.md', '已确认细目表.md', '_source/', '_meta/', '开卷手册-<YYYYMMDD-HHMM>/']
/** 成品目录名（戳＝收口定稿那一刻）；目录内只放 开卷手册.pdf */
export const OB_PRODUCT_DIR_RE = /^开卷手册-(\d{8}-\d{4})$/
/** 成品目录内唯一文件名 */
export const OB_PRODUCT_PDF = '开卷手册.pdf'
/** _meta 子目录白名单（本轮过程产物；清场全删） */
export const OB_META_DIRS = ['源摘要', '分区条目', '细目表', '分区表', '回执', '运行记录']

const pad2 = (n) => String(n).padStart(2, '0')
function stampOfDate(dt) {
  return dt.getFullYear() + pad2(dt.getMonth() + 1) + pad2(dt.getDate()) + '-' + pad2(dt.getHours()) + pad2(dt.getMinutes())
}

/**
 * 解析触发语：「开卷线自驱动 <科目1> [科目2 …][；附加要求]」。
 * 分隔符：空格 / '、' / '，'；重复＝多份任务（不去重）；'；' 之后整段是 extra。
 * 返回 { subjects: string[], extra: string }。
 */
export function parseObTrigger(text) {
  if (typeof text !== 'string') return { subjects: [], extra: '' }
  const [head, ...tail] = text.split(/[；;]/)
  const extra = tail.join('；').trim()
  let body = head.trim()
  // 去掉触发前缀（冒号可选），与 self-drive-res 的 parseCourseQueue 同口径
  body = body.replace(/^开卷线自驱动[:：]?\s*/, '')
  // 兼容用户只写「开卷资料 <科目>」的简写（issue 10 首跑用词），仍归一为科目清单
  body = body.replace(/^开卷资料[:：]?\s*/, '')
  const subjects = body.split(/[\s、，,]+/).filter(Boolean)
  return { subjects, extra }
}

/**
 * 按工作区校验科目：目录必须存在、含 _source/、且 _source/ 非空。
 * 绝对路径入参直接取；相对名在 workspace 下解析；返回名一律取末段（prompt 用科目名，不用路径）。
 */
export function resolveSubjects(names, workspace = DEFAULT_OB_WS) {
  return names.map((raw) => {
    const name = String(raw).trim()
    const dir = path.isAbsolute(name) ? name : path.join(workspace, name)
    const short = path.basename(path.resolve(dir))
    try {
      const st = fs.statSync(dir)
      if (!st.isDirectory()) return { name: short, dir, ok: false, reason: '不是目录' }
    } catch { return { name: short, dir, ok: false, reason: '科目目录不存在' } }
    const src = path.join(dir, '_source')
    let entries
    try { entries = fs.readdirSync(src) } catch { return { name: short, dir, ok: false, reason: '无 _source/' } }
    if (!entries.length) return { name: short, dir, ok: false, reason: '_source/ 为空' }
    return { name: short, dir, ok: true, reason: '', sources: entries.length }
  })
}

/**
 * 成品目录识别：科目根下 开卷手册-<YYYYMMDD-HHMM>/，目录内含非空 开卷手册.pdf。
 * 一个科目可有多个成品目录；按戳升序返回绝对路径（[0] 最旧、末项最新）。
 */
export function obProductDirs(subjectDir) {
  let entries
  try { entries = fs.readdirSync(subjectDir, { withFileTypes: true }) } catch { return [] }
  return entries
    .filter((e) => e.isDirectory() && OB_PRODUCT_DIR_RE.test(e.name))
    .map((e) => path.join(subjectDir, e.name))
    .filter((p) => {
      try {
        const st = fs.statSync(path.join(p, OB_PRODUCT_PDF))
        return st.isFile() && st.size > 0
      } catch { return false }
    })
    .sort((a, b) => obProductStamp(a).localeCompare(obProductStamp(b)))
}

/** 成品戳：目录名带的 YYYYMMDD-HHMM；无戳的历史目录退回 PDF 的 mtime。 */
export function obProductStamp(productDir) {
  const m = path.basename(productDir).match(OB_PRODUCT_DIR_RE)
  if (m) return m[1]
  let ms = 0
  try { ms = fs.statSync(path.join(productDir, OB_PRODUCT_PDF)).mtimeMs } catch { /* 空目录 */ }
  return stampOfDate(new Date(ms || Date.now()))
}

/**
 * 最新成品（多个成品目录取戳最大者）。
 * 返回 { exists, dir, path, stamp, size, pages }；path 仍指向目录内 开卷手册.pdf（ob-check g3 吃 PDF 路径）。
 * 可传入已发现的 dirs 避免重复扫盘。
 */
export function obProduct(subjectDir, dirs = null) {
  const out = { exists: false, dir: null, path: null, stamp: null, size: 0, pages: null }
  const list = dirs ?? obProductDirs(subjectDir)
  if (!list.length) return out
  const dir = list.reduce((a, b) => (obProductStamp(b) >= obProductStamp(a) ? b : a))
  const pdf = path.join(dir, OB_PRODUCT_PDF)
  try {
    const st = fs.statSync(pdf)
    if (!st.isFile() || st.size <= 0) return out
    out.exists = true
    out.dir = dir
    out.path = pdf
    out.stamp = obProductStamp(dir)
    out.size = st.size
  } catch { return out }
  try {
    const txt = execFileSync('pdfinfo', [pdf], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const m = txt.match(/^Pages:\s*(\d+)/m)
    if (m) out.pages = Number(m[1])
  } catch { /* pdfinfo 不可用：页数留空，不阻断 */ }
  return out
}

/**
 * 过程产物枚举：_meta 下递归全部条目 ＋ 科目根其它 _ 前缀条目（_source 永不入列）。
 * 白名单外的顶层条目也一并列出（科目根污染，见工作区 AGENTS.md「根目录卫生」）。
 * 只列路径，不动手；清场全删（_meta 下无「留采集」例外）。
 */
export function obProcessArtifacts(subjectDir) {
  const out = []
  let top
  try { top = fs.readdirSync(subjectDir, { withFileTypes: true }) } catch { return out }
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { out.push(p); walk(p) }
      else out.push(p)
    }
  }
  for (const e of top) {
    if (e.name === '_source') continue
    if (e.name === '_meta') { walk(path.join(subjectDir, '_meta')); out.push(path.join(subjectDir, '_meta')); continue }
    if (OB_ROOT_KEEP.includes(e.name)) continue
    // 成品目录是搬进基线槽的对象，不是污染（其删除由 planObClean 的 copies 负责）
    if (e.isDirectory() && OB_PRODUCT_DIR_RE.test(e.name)) continue
    if (e.name.startsWith('_')) out.push(path.join(subjectDir, e.name))
    // 科目根白名单外一律污染：含裸 开卷手册.pdf、散落 md、渲染中间件
    else out.push(path.join(subjectDir, e.name))
  }
  return out
}

/**
 * 基线槽**根**：每科目独立分区；真正的槽是根下 _baseline-<戳>/（槽内直接放 开卷手册.pdf）。
 *   - 科目目录在工作区内 → baselineRoot/<相对路径>（真实科目＝裸科目名，演练层级保留）
 *   - 工作区外 → _external/<名>-<路径哈希8>（同名不同路径不互删）
 * 可注入 baselineRoot（单测用）；槽名由 obProductStamp + planObClean 拼出。
 */
export function slotDirForOb(subjectDir, baselineRoot = DEFAULT_OB_BASELINE_ROOT, workspace = DEFAULT_OB_WS) {
  const abs = path.resolve(subjectDir)
  const rel = path.relative(path.resolve(workspace), abs)
  const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel)
  if (inside) return path.join(baselineRoot, rel)
  const hash = createHash('sha1').update(abs).digest('hex').slice(0, 8)
  return path.join(baselineRoot, '_external', path.basename(abs) + '-' + hash)
}

/** 目录统计：文件数 + 总字节（复制校验的两个维度；隐藏文件也计入）。 */
export function obTreeStats(dir) {
  const out = { files: 0, bytes: 0 }
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else { out.files++; out.bytes += fs.statSync(p).size }
    }
  }
  try { walk(dir) } catch { /* gone */ }
  return out
}

/**
 * 基线槽内的**成品内容**统计（排除 .origin 元数据）。
 * 同槽复用只看这一份统计：空槽/仅 .origin 可安全填入；有内容且不一致一律不覆盖。
 */
export function obSlotContentStats(slot) {
  const all = obTreeStats(slot)
  const origin = path.join(slot, '.origin')
  if (!fs.existsSync(origin)) return all
  try {
    const st = fs.statSync(origin)
    if (!st.isFile()) return all
    return { files: Math.max(0, all.files - 1), bytes: Math.max(0, all.bytes - st.size) }
  } catch { return all }
}

/** 递归复制目录内容到目标槽根（槽内直接放 开卷手册.pdf，不再套一层成品目录）。 */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true })
  const out = { files: 0, bytes: 0 }
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name)
    const dst = path.join(to, e.name)
    if (e.isDirectory()) {
      const sub = copyTree(src, dst)
      out.files += sub.files
      out.bytes += sub.bytes
    } else {
      fs.copyFileSync(src, dst)
      out.files++
      out.bytes += fs.statSync(dst).size
    }
  }
  return out
}

/**
 * 算清场动作（只算不做）：
 *   1. 每个成品目录 开卷手册-<戳>/ → 基线槽 _baseline-<戳>/（复制，不是移动；槽内直接放 PDF）；
 *   2. 旧基线槽按第 3 条保留策略取舍（默认只留最近一槽；since 时间戳起点之后全留；
 *      同 queueId 的不透明队列槽全留；空跑无成品时旧槽全留）；
 *   3. 过程产物（_meta/* 与其它 _ 前缀、白名单外顶层污染）全删；
 *   4. _source/、科目参数.md、已确认细目表.md 永不删；成品目录复制校验通过后才从科目根移走。
 * 返回 { copies, moves, deletes, keeps, oldSlots, slotDir, notes, conflicts, queueId, since }。
 */
export function planObClean(subjectDir, { baselineRoot = DEFAULT_OB_BASELINE_ROOT, workspace = DEFAULT_OB_WS, queueId = null, since = null } = {}) {
  const slotDir = slotDirForOb(subjectDir, baselineRoot, workspace)
  const notes = []
  const copies = []
  const conflicts = []
  const products = obProductDirs(subjectDir)
  // since 是 YYYYMMDD-HHMM 时间戳；queueId 是不透明标签，只按 .origin.queueId 认亲，
  // 绝不拿 q1 / run-42 这类 ID 去和成品戳做字典序比较（会把起点算错、误删队列内槽）。
  const queueStart = since ?? null
  for (const p of products) {
    const stamp = obProductStamp(p)
    const stats = obTreeStats(p)
    const to = path.join(slotDir, '_baseline-' + stamp)
    const item = { from: p, to, stamp, kind: 'product-dir', files: stats.files, bytes: stats.bytes, reuse: false }
    if (fs.existsSync(to)) {
      const got = obSlotContentStats(to)
      if (got.files === 0 && got.bytes === 0) {
        // 空槽/只有 .origin 的历史占位：可安全填入，不算覆盖成品。
      } else if (got.files === stats.files && got.bytes === stats.bytes) {
        item.reuse = true
        notes.push('同名槽内容一致，复用不覆盖：' + path.basename(to))
      } else {
        conflicts.push({ from: p, to, reason: '同名槽已有不同内容，不覆盖' })
        notes.push('冲突：同名槽已有不同内容，不覆盖 ' + path.basename(to))
      }
    }
    copies.push(item)
    notes.push('成品目录 ' + path.basename(p) + ' → 基线槽 _baseline-' + stamp + '（' + stats.files + ' 文件 / ' + stats.bytes + ' 字节，复制校验后再删）')
  }
  if (!products.length) notes.push('无成品目录（首轮或已清场）；保留既有基线槽，空跑不删唯一旧槽')

  const deletes = obProcessArtifacts(subjectDir)
  const keeps = [
    path.join(subjectDir, '_source'),
    path.join(subjectDir, '科目参数.md'),
    path.join(subjectDir, '已确认细目表.md'),
  ].filter((p) => fs.existsSync(p))

  // 旧槽：本次要写的槽必留；同 queueId 的槽全留（ID 不透明，不比时间）；
  // since（时间戳）之后的槽也全留；无队列时默认只留本轮槽。跨源槽永不删。
  const keepSlots = new Set(copies.map((c) => path.basename(c.to)))
  const oldSlots = []
  const absSubject = path.resolve(subjectDir)
  if (fs.existsSync(slotDir)) {
    for (const d of fs.readdirSync(slotDir)) {
      if (!d.startsWith('_baseline-') || keepSlots.has(d)) continue
      const stamp = d.slice('_baseline-'.length)
      const p = path.join(slotDir, d)
      let origin = null
      try { origin = JSON.parse(fs.readFileSync(path.join(p, '.origin'), 'utf8')) } catch { /* 历史槽无 origin */ }
      if (origin?.subjectDir && path.resolve(origin.subjectDir) !== absSubject) {
        notes.push('保留他源槽 ' + d + '（origin=' + origin.subjectDir + '）')
        continue
      }
      // 空跑无成品：没有任何新槽可替代，旧槽（哪怕只剩一个）一律留。
      if (!products.length) { notes.push('保留旧槽 ' + d + '（空跑无成品）'); continue }
      if (queueId && origin?.queueId === queueId) { notes.push('保留同队列槽 ' + d + '（queueId=' + queueId + '）'); continue }
      if (queueStart && stamp >= queueStart) { notes.push('保留队列起点之后的槽 ' + d); continue }
      oldSlots.push(p)
    }
  }

  return { copies, moves: copies, deletes, keeps, oldSlots, slotDir, notes, conflicts, queueId: queueId ?? since ?? null, since: queueStart ?? null }
}

/**
 * 执行清场：**全部成品先复制 + 校验（文件数 + 字节），全部成功后才删**；任一步失败即中止（不删任何东西）。
 * 顺序：复制并校验全部成品目录→写 .origin→删科目根成品目录→删旧槽→删过程产物；同槽内容不一致不覆盖。
 * _source/、科目参数.md、已确认细目表.md 是持久输入，绝不从科目根删除；_meta/ 全删。
 * 返回 { baselineSlot, baselineSlots, copied, deleted, kept, before, after, notes }。
 */
export function applyObClean(subjectDir, plan, { dryRun = false } = {}) {
  const log = {
    baselineSlot: plan.slotDir, baselineSlots: plan.copies.map((c) => c.to),
    copied: [], deleted: [], deletedSlots: [], kept: plan.keeps, notes: [...plan.notes],
  }
  if (plan.conflicts?.length) {
    throw new Error('基线槽冲突，未复制/删除任何东西：' + plan.conflicts.map((c) => path.basename(c.to) + '（' + c.reason + '）').join('；'))
  }
  const before = obTreeStats(subjectDir).files
  const sources = []
  const createdSlots = []
  // 阶段一：全部副本先复制并校验；**此时不删任何东西**（源成品/旧槽/过程产物都留着）。
  try {
    for (const c of plan.copies) {
      const srcStats = obTreeStats(c.from)
      const existed = fs.existsSync(c.to)
      const got = existed ? obSlotContentStats(c.to) : null
      let reused = false
      if (got && (got.files > 0 || got.bytes > 0)) {
        if (got.files === srcStats.files && got.bytes === srcStats.bytes) reused = true
        else throw new Error('同名槽已有不同内容，不覆盖：' + c.to + '（已中止，未删除任何东西）')
      }
      log.notes.push('copy ' + path.basename(c.from) + ' → ' + c.to + '（' + srcStats.files + ' 文件 / ' + srcStats.bytes + ' 字节）' + (dryRun ? '（dry-run）' : reused ? '（同槽复用）' : ''))
      if (dryRun) { log.copied.push({ ...c, files: srcStats.files, bytes: srcStats.bytes, reuse: reused }); continue }
      if (!reused) {
        fs.mkdirSync(c.to, { recursive: true })
        if (!existed) createdSlots.push(c.to)
        const dstStats = copyTree(c.from, c.to)
        if (dstStats.files !== srcStats.files || dstStats.bytes !== srcStats.bytes) {
          throw new Error('基线复制不完整（' + dstStats.files + '/' + srcStats.files + ' 文件，' + dstStats.bytes + '/' + srcStats.bytes + ' 字节）：' + c.from + ' → ' + c.to + '；已中止，未删除任何东西')
        }
        fs.writeFileSync(path.join(c.to, '.origin'), JSON.stringify({
          subjectDir: path.resolve(subjectDir), queueId: plan.queueId ?? null, at: new Date().toISOString(),
        }, null, 1) + '\n')
      }
      sources.push(c.from)
      log.copied.push({ from: c.from, to: c.to, kind: c.kind, stamp: c.stamp, files: srcStats.files, bytes: srcStats.bytes, reuse: reused })
    }
  } catch (e) {
    // 只清掉本次新建的半成品槽；预先存在的槽（哪怕内容冲突）一律不碰。
    if (!dryRun) for (const s of createdSlots) fs.rmSync(s, { recursive: true, force: true })
    throw e
  }
  if (dryRun) return { ...log, before, after: before, dryRun }
  // 阶段二：**全部**副本校验成功后才删；顺序仍是先源成品、再旧槽、再过程产物。
  for (const s of sources) {
    fs.rmSync(s, { recursive: true, force: true })
    log.notes.push('成品目录 ' + path.basename(s) + ' 已从科目根移走（基线已有副本）')
  }
  for (const s of plan.oldSlots) {
    // 计划生成后状态可能变化：删除前再守一次跨源槽，绝不误删别人的基线。
    try {
      const origin = JSON.parse(fs.readFileSync(path.join(s, '.origin'), 'utf8'))
      if (origin?.subjectDir && path.resolve(origin.subjectDir) !== path.resolve(subjectDir)) {
        log.notes.push('跳过跨源旧槽 ' + path.basename(s))
        continue
      }
    } catch { /* 历史槽无 origin，按计划删 */ }
    log.notes.push('删旧基线槽 ' + path.basename(s))
    fs.rmSync(s, { recursive: true, force: true })
    log.deletedSlots.push(s)
  }
  for (const d of plan.deletes) {
    log.notes.push('删过程产物 ' + path.relative(subjectDir, d))
    fs.rmSync(d, { recursive: true, force: true })
    log.deleted.push(d)
  }
  const after = obTreeStats(subjectDir).files
  return { ...log, before, after, dryRun }
}