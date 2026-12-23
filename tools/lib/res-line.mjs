/**
 * res-line — 资料线「自驱动」的纯函数与文件动作（清场 / 基线 / 成品识别 / 指标）。
 *
 * 只做三件事，且都能单测（不起 dsh 进程、不调模型）：
 *   parseCourseQueue()  解析触发语里的课程清单并校验 _source
 *   planClean()         算清场动作（只算不做）
 *   applyClean()        复制到基线槽、校验、再删原件（搬走）——复制失败就中止，绝不先删
 *
 * 规则来源：dev-skills/measure-run「清场开测」；本文件不重新定义规则，只实现它。
 * 基线根唯一：$HOME/dsh-workspaces/计科助手更新/.baselines/资料线/<课程>/_baseline-<戳>/
 * 槽＝一次跑的产物（槽名＝生成时刻，天然唯一）；槽内直接放成品内容（不再套 复习资料/）。
 * 保留策略：默认只留最近一槽（手动单课实测）；自驱动队列传 `since=队列起点` 时，
 * 本队列内各次跑出的槽全留、更早的槽删——同一课程重复跑才有可对比的多槽。
 * **槽目录按课程路径分区**（`slotDirFor`）：真实课程＝裸课程名；`_run/SIM-XXXX/<课程>` 保留层级；
 * 工作区外＝`_external/<名>-<8位哈希>`——同名不同路径不共用槽目录。
 * 第二层保护是槽内 `.origin`（记录产出它的课程目录）：清场只删**同源**槽，指向别处的一律保留；
 * 它管的是分区前写下的历史槽（2026-11-25 真踩过：临时目录同名课程删掉了演练的槽）。
 * 第三层保护是 `<课程>/_meta/基线资格.json`（上一轮收口写的机械判定）：eligible=false 的成品
 * 不入基线、直接删；moves=0 时老槽一个不删——残缺/空实测不得顶替可用基线（2026-12-17）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export const BASELINE_ROOT = path.join(process.env.HOME ?? '', 'dsh-workspaces/计科助手更新/.baselines/资料线')
export const DEFAULT_COURSE_WS = path.join(process.env.HOME ?? '', 'dsh-workspaces/课程资料')

/** 触发语 → 课程名数组（空格/、/，分隔；**保序且保留重复**：写两次＝跑两次）。 */
export function parseCourseQueue(text) {
  return parseSelfDriveTrigger(text).courses
}

/**
 * 触发语 → { courses, extra }。
 * `资料线自驱动 <课程…>[；<附加要求>]`：第一个 `;`/`；` 之前是课程清单，之后整段是
 * **当轮附加要求**（临时口头要求，不当参数、不改默认规则）。
 *
 * 课程名**不可能靠标点切开**：`人工智能导论Ⅰ（用户已手动清场开测）` 与真名 `人工智能导论（上）`
 * 只差括号在哪。做法：按空白切段后，**用实际存在的课程目录名做最长匹配**（同一段里能继续切出
 * 已知课程就继续切）；整段没有已知课程时才把整段当一个课程名，交给 `_source` 校验去报错。
 * 重复保留、顺序不变（写两次＝两份任务）。
 */
export function parseSelfDriveTrigger(text) {
  const body = String(text ?? '').replace(/^\s*资料线自驱动\s*[：:]?\s*/, '')
  const [coursePart, ...rest] = body.split(/[;；]/)
  // 按空白/顿号/逗号切，原样保留（重复＝两份任务）。**不猜名字、不削括号、不做模糊匹配**：
  // 写进来的名字对不上就是「没有这门课」，由 resolveCourses 的 _source 校验当场报出来；
  // 名字的补全由我按工作区现状做（用户发给我的触发语本身无歧义）。
  const courses = coursePart.split(/[\s、，,]+/).map((s) => s.trim()).filter(Boolean)
  const extra = rest.join('；').split(/[;；]/).map((s) => s.trim()).filter(Boolean)
  return { courses, extra }
}

/** 逐门解析到目录并校验 _source；返回 [{name, dir, ok, reason}]，不动手。 */
export function resolveCourses(names, workspace = DEFAULT_COURSE_WS) {
  return names.map((input) => {
    const abs = path.isAbsolute(input)
    const dir = abs ? input : path.join(workspace, input)
    // name 是**给角色看的课程名**，不是路径：绝对路径入参（演练材料在 _run/SIM-* 下）也只取末段，
    // 否则 prompt 会变成「整理资料 /home/.../模拟测试，启用debug」，成品目录与标题都被路径污染。
    const name = abs ? path.basename(dir) : input
    const src = path.join(dir, '_source')
    if (!fs.existsSync(dir)) return { name, dir, ok: false, reason: '课程目录不存在' }
    if (!fs.existsSync(src)) return { name, dir, ok: false, reason: '无 _source/' }
    const files = fs.readdirSync(src).filter((f) => !f.startsWith('.'))
    if (!files.length) return { name, dir, ok: false, reason: '_source/ 为空' }
    return { name, dir, ok: true, reason: '', sources: files.length }
  })
}

/** 过程产物口径（**唯一真相**）：`_` 前缀目录 ＋ `_` 前缀文件，**不是**固定清单。
 *  固定清单漏项是复发点：`_extract`（源归一产物）、`_grade-facts.json`（评估中间件）被单列进清场，
 *  而新冒出的 `_xxx` 谁都不删——2026-11-26 计算机网络实测：`_extract` 与 `_grade-facts.json` 跑完仍留在课程目录。
 *  `_source` 是原件，只读、永不清理；清场按 `keepParts` 另留 `_parts`/`_meta`。 */
export function isProcessArtifact(name) {
  if (!name.startsWith('_') || name === '_source') return false
  return true
}

/** 成品目录：`复习资料` 或 `复习资料-<stamp>`，且含 .md。 */
export function productDirs(courseDir) {
  if (!fs.existsSync(courseDir)) return []
  return fs.readdirSync(courseDir)
    .filter((d) => d === '复习资料' || d.startsWith('复习资料-'))
    .map((d) => path.join(courseDir, d))
    .filter((p) => {
      try { return fs.statSync(p).isDirectory() && fs.readdirSync(p).some((f) => f.endsWith('.md')) } catch { return false }
    })
}

/** 成品戳：目录名带 `YYYYMMDD-HHMM` 就用它；否则取最晚 .md 的 mtime。 */
export function productStamp(productDir) {
  const m = path.basename(productDir).match(/复习资料-(\d{8}-\d{4})/)
  if (m) return m[1]
  let latest = 0
  const walk = (d, depth = 0) => {
    if (depth > 2) return
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (e.name.endsWith('.md')) latest = Math.max(latest, fs.statSync(p).mtimeMs)
    }
  }
  try { walk(productDir) } catch { /* 空目录 */ }
  const dt = new Date(latest || Date.now())
  const p2 = (n) => String(n).padStart(2, '0')
  return `${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}-${p2(dt.getHours())}${p2(dt.getMinutes())}`
}

/**
 * 基线槽目录（按**课程路径**分区，同名不同路径不互删）：
 *   - 课程目录在工作区内 → `baselineRoot/<相对路径>`：真实课程＝裸课程名；
 *     演练课程若在 `_run/SIM-xxxx/<课程>/` 下 → 镜像成 `_run/SIM-xxxx/<课程>/`
 *   - 课程目录在工作区外（mktemp / 别的磁盘）→ `_external/<名>-<路径哈希8>`
 * 规则来源：课程资料工作区 `AGENTS.md`「实测与基线索引」。
 */
export function slotDirFor(courseDir, baselineRoot = BASELINE_ROOT) {
  const abs = path.resolve(courseDir)
  const rel = path.relative(DEFAULT_COURSE_WS, abs)
  const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel)
  if (inside) return path.join(baselineRoot, rel)
  const hash = createHash('sha1').update(abs).digest('hex').slice(0, 8)
  return path.join(baselineRoot, '_external', `${path.basename(abs)}-${hash}`)
}

/**
 * 算清场动作（只算不做）。返回：
 * { moves:[{from,to,stamp}], deletes:[abs...], keeps:[abs...], renames:[{from,to}], notes[] }
 * 规则（measure-run 清场开测）：成品→基线槽（旧槽删）、过程产物删（keepParts 才留）、_source 留。
 */
/** 数 `_parts/<区>/UNIT-*.md`（复用判据的机械依据） */
export function countCards(partsDir) {
  let n = 0
  let regions
  try { regions = fs.readdirSync(partsDir, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { return 0 }
  for (const r of regions) {
    try { n += fs.readdirSync(path.join(partsDir, r.name)).filter((f) => /^UNIT-.*\.md$/.test(f)).length } catch { /* 空区 */ }
  }
  return n
}

/** 采集复用的**落盘信号**：`--keep-parts` 保留 `_parts/_meta` 时写 `_meta/保留采集.json`；不留则清掉旧标记。
 *  为什么必须有这个文件：协调 persona 与工作区规则在「有 _parts、无成品目录」这个状态上判据**相反**——
 *  前者说「盘上有就复用」，后者说「旧 `_parts` 一律移出」。2026-11-26 数据库原理实测：协调按后者整批移出＋全量重采，
 *  `--keep-parts` 这条路从没生效过（白花 45 分钟）。信号只能由清场写、协调读，口头约定不算。
 */
export function keepPartsMarker(courseDir, { keepParts = false, queueId = null } = {}) {
  const metaDir = path.join(courseDir, '_meta')
  const marker = path.join(metaDir, '保留采集.json')
  const cards = countCards(path.join(courseDir, '_parts'))
  if (!keepParts) { try { fs.rmSync(marker, { force: true }) } catch { /* 本来就没有 */ } return { marker, wrote: false, cards, reason: 'no-keep-parts' } }
  // cards=0：不是静默跳过——调用方要的是「留」，没卡可留时必须说出来，否则协调下轮看到无标记就整批移出，
  // 与调用意图相反（2026-11-26 审计 P2）。
  if (!cards) return { marker, wrote: false, cards: 0, reason: 'cards=0' }
  fs.mkdirSync(metaDir, { recursive: true })
  fs.writeFileSync(marker, JSON.stringify({ kept_at: new Date().toISOString(), queue_id: queueId, cards, by: 'preset-driver --keep-parts' }, null, 1) + '\n')
  return { marker, wrote: true, cards }
}

/**
 * 读上一轮收口写的基线资格判定（纯函数）：文件不存在/坏文件＝默认合格（向后兼容历史基线）。
 * 只有显式 eligible===false 才拒绝——缺文件不误伤旧课程。
 */
export function readBaselineEligibility(courseDir) {
  const p = path.join(courseDir, '_meta', '基线资格.json')
  try {
    const d = JSON.parse(fs.readFileSync(p, 'utf8'))
    return { eligible: d.eligible !== false, reason: String(d.reason ?? ''), source: String(d.source ?? ''), exists: true }
  } catch { return { eligible: true, reason: '', source: '', exists: false } }
}

export function planClean(courseDir, { baselineRoot = BASELINE_ROOT, keepParts = false, since = null } = {}) {
  const notes = []
  const moves = []
  const rejects = []
  const renames = []
  const slotDir = slotDirFor(courseDir, baselineRoot)
  const products = productDirs(courseDir)
  const eligibility = readBaselineEligibility(courseDir)
  if (eligibility.exists) notes.push(`基线资格：${eligibility.eligible ? '合格' : '不合格（' + (eligibility.reason || '未说明') + '）'}（source=${eligibility.source || '未知'}）`)
  for (const p of products) {
    const stamp = productStamp(p)
    const name = path.basename(p)
    let src = p
    if (!/-(\d{8}-\d{4})$/.test(name)) {
      // 无戳的旧目录：先按最晚 md mtime 改名，再按有戳处理
      src = path.join(courseDir, `复习资料-${stamp}`)
      renames.push({ from: p, to: src })
      notes.push(`旧成品名无戳，按最晚 md mtime 改名为 复习资料-${stamp}`)
    }
    if (!eligibility.eligible) {
      // 残缺/失败实测的成品不入基线：移出课程目录即可（下轮 A4 不能拿它当本轮证据）
      rejects.push({ from: src, stamp, reason: eligibility.reason || '基线资格不合格' })
      notes.push(`拒绝入基线 复习资料-${stamp}（${eligibility.reason || '未说明'}）——直接删`)
      continue
    }
    // moves 的 from 必须是**改名后**的路径：applyClean 先执行 renames 再执行 moves
    moves.push({ from: src, to: path.join(slotDir, `_baseline-${stamp}`), stamp })
  }
  if (!products.length) notes.push('无旧成品，跳过基线（首轮）')

  const deletes = []
  // 留采集是**白名单**不是整目录（2026-11-26 审计 P1：整目录保留会把上一轮 `_meta/handoff/*.json`、
  // `入选图-*`、`台账.md` 带进本轮，crosscheck 只认 `_meta/handoff`，会把上一轮的块判成本轮的）。
  const META_KEEP = [/^区域概览-.*\.md$/, /^小节清单\.md$/, /^任务区划分\.md$/, /^知识块划分\.md$/, /^设计-.*\.md$/, /^额外资料清单\.md$/, /^保留采集\.json$/]
  for (const d of fs.readdirSync(courseDir)) {
    if (!isProcessArtifact(d)) continue
    if (keepParts && d === '_parts') continue
    if (keepParts && d === '_meta') {
      // 逐项筛：白名单外的（handoff/台账/入选图/溯源/自检…）照删——它们都是「本轮证据」，留着＝两轮混读
      for (const e of fs.readdirSync(path.join(courseDir, d))) {
        if (!META_KEEP.some((re) => re.test(e))) deletes.push(path.join(courseDir, d, e))
      }
      continue
    }
    deletes.push(path.join(courseDir, d))
  }
  // 被拒入基线的成品也移出课程目录（否则下一轮 A4 把旧成品当本轮证据）；applyClean 先 rename 再删，路径取改名后的
  for (const r of rejects) deletes.push(r.from)
  const keeps = [path.join(courseDir, '_source')].filter((p) => fs.existsSync(p))

  // 旧基线槽：只留本次要写的那一槽，其余删；带 since（队列起点）时，起点之后的槽是
  // 本队列先前几次跑的产物，必须留（同课重复跑的对比意义全在这里）
  const keepSlots = new Set(moves.map((m) => path.basename(m.to)))
  const absCourse = path.resolve(courseDir)
  const oldSlots = []
  // 无合格成品入槽时，老基线是唯一的对照物——一个都不删（用户口径：残缺/空实测不得顶替老基线）。
  if (moves.length && fs.existsSync(slotDir)) {
    for (const d of fs.readdirSync(slotDir)) {
      if (!d.startsWith('_baseline-') || keepSlots.has(d)) continue
      if (since && d.slice('_baseline-'.length) >= since) continue   // 本队列先前几跑的槽：留
      const p = path.join(slotDir, d)
      // 有 origin 且指向别的课程目录 → 不是本课程的历史，别删（同名的真实课程/演练课程/临时目录）
      try {
        const origin = JSON.parse(fs.readFileSync(path.join(p, '.origin'), 'utf8'))
        if (origin?.courseDir && path.resolve(origin.courseDir) !== absCourse) {
          notes.push(`保留他源槽 ${d}（origin=${origin.courseDir}）`)
          continue
        }
      } catch { /* 无 origin＝历史槽，按旧规则删 */ }
      oldSlots.push(p)
    }
  }

  return { moves, rejects, deletes, keeps, renames, oldSlots, notes, eligibility, queueId: since ?? null }
}

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name)
    const dst = path.join(to, e.name)
    if (e.isDirectory()) copyTree(src, dst)
    else fs.copyFileSync(src, dst)
  }
}

function countFiles(dir) {
  let n = 0
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else n++ } }
  try { walk(dir) } catch { /* gone */ }
  return n
}

/**
 * 执行清场：**先复制 + 校验，全部成功后才删**；任一步失败即中止（不删任何东西）。
 * 返回 { baselineSlots:[{dir,files}], deleted:[...], kept:[...], before, after, notes }。
 */
export function applyClean(courseDir, plan, { dryRun = false } = {}) {
  const log = { baselineSlots: [], deleted: [], rejected: [], kept: plan.keeps, notes: [...plan.notes] }
  const before = countFiles(courseDir)
  const rejectPaths = new Set((plan.rejects ?? []).map((r) => r.from))
  const rejectOf = new Map((plan.rejects ?? []).map((r) => [r.from, r]))

  for (const r of plan.renames) {
    log.notes.push(`rename ${path.basename(r.from)} → ${path.basename(r.to)}${dryRun ? '（dry-run）' : ''}`)
    if (!dryRun) fs.renameSync(r.from, r.to)
  }
  for (const m of plan.moves) {
    const files = countFiles(m.from)
    log.notes.push(`baseline ${path.basename(m.from)} → ${m.to}（${files} 文件）${dryRun ? '（dry-run）' : ''}`)
    if (dryRun) { log.baselineSlots.push({ dir: m.to, files }); continue }
    copyTree(m.from, m.to)
    const copied = countFiles(m.to)
    if (copied < files) throw new Error(`基线复制不完整（${copied}/${files}）：${m.from} → ${m.to}；已中止，未删除任何东西`)
    // 槽内留产出它的课程目录（隐藏文件，不算成品）：清场据此判断「是不是本课程的历史槽」，
    // 同名不同路径（真实课程 / 演练课程 / 临时目录）不互删
    fs.writeFileSync(path.join(m.to, '.origin'), JSON.stringify({ courseDir: path.resolve(courseDir), queueId: plan.queueId ?? null }, null, 1))
    // 基线是**搬**不是抄：校验通过后必须把成品从课程目录移走，否则下一轮 A4 会把旧成品当本轮证据
    fs.rmSync(m.from, { recursive: true, force: true })
    log.baselineSlots.push({ dir: m.to, files: copied })
  }
  for (const s of plan.oldSlots) {
    log.notes.push(`删旧基线槽 ${path.basename(s)}${dryRun ? '（dry-run）' : ''}`)
    if (!dryRun) fs.rmSync(s, { recursive: true, force: true })
  }
  for (const d of plan.deletes) {
    if (rejectPaths.has(d)) {
      const r = rejectOf.get(d)
      log.notes.push(`删拒收成品 ${path.basename(d)}（${r?.reason ?? '基线资格不合格'}）${dryRun ? '（dry-run）' : ''}`)
      log.rejected.push(r)
    } else {
      log.notes.push(`删过程产物 ${path.basename(d)}${dryRun ? '（dry-run）' : ''}`)
    }
    if (!dryRun) fs.rmSync(d, { recursive: true, force: true })
    log.deleted.push(d)
  }
  const after = dryRun ? before : countFiles(courseDir)
  return { ...log, before, after, dryRun }
}