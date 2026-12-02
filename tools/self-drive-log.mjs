#!/usr/bin/env node
/**
 * self-drive-log — 资料线「自驱动」的运行记录（dev 侧，**不是** `cs-debug-*` 那套生产调试）。
 *
 * 用途：跑完自驱动后回放「哪个阶段慢 / 哪次判断错 / 为什么停」，供改进协议本身。
 * init 同时把触发语展开成 `queue.plan`（出现几次＝几份任务，重复不去重）；
 * 课程名原样记下，能不能解析成目录由开工前检查（`resolveCourses` 的 _source）判断。
 * 每次 append 一行 JSONL：{ts, event, ...fields}。
 *
 * 用法：
 *   node tools/self-drive-log.mjs init    --dir <队列目录> --trigger "<触发语>"
 *   node tools/self-drive-log.mjs append  --dir <队列目录> --event '<json>'
 *   node tools/self-drive-log.mjs append  --dir <队列目录> --event-file <f.json>
 *   node tools/self-drive-log.mjs summary --dir <队列目录> [--json]
 *
 * 目录约定：<维护工作区>/.self-drive/<queue-id>/debug.jsonl（**唯一一份记录**）
 * 退出码：0 成功 · 2 用法错。
 */
import fs from 'node:fs'
import path from 'node:path'
import { parseSelfDriveTrigger, resolveCourses } from './lib/res-line.mjs'

const argv = process.argv.slice(2)
const cmd = argv[0]
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined }
const dir = opt('--dir')
if (!dir) { console.error('self-drive-log: 需要 --dir <队列目录>'); process.exit(2) }
const logFile = path.join(dir, 'debug.jsonl')

const append = (event) => {
  fs.mkdirSync(dir, { recursive: true })
  fs.appendFileSync(logFile, `${JSON.stringify({ ts: new Date().toISOString(), ...event })}\n`)
}

if (cmd === 'init') {
  const trigger = opt('--trigger') ?? ''
  // 队列项＝课程名在触发语里的**出现次数**（写两次＝两份任务，各从清场开测跑到成品评估）；顺序即执行顺序
  const { courses, extra } = parseSelfDriveTrigger(trigger)
  const items = courses.map((course, i) => ({ n: i + 1, course }))
  // 守卫：**先验证再落盘**。课程名对不上就不建队列、一个字不写——
  // 2026-11-26 实测：把说明拼进触发语（`人工智能导论（=人工智能导论Ⅰ；上轮…重跑）`），
  // 括号里的 `；` 把附加要求切断、课程名变成不存在的串，队列项从此和 course.done 对不上，
  // 3h46m 后才发现。带 `_source` 的课程目录名是唯一真相，解析不去猜。
  const bad = resolveCourses(courses).filter((c) => !c.ok)
  if (!courses.length) { console.error('self-drive-log: 触发语里解析不出课程名'); process.exit(2) }
  if (bad.length) {
    console.error(`self-drive-log: 课程名对不上课程目录 → ${bad.map((b) => `${b.name}（${b.reason}）`).join('；')}`)
    console.error('  触发语只写课程名（可补全到完整目录名）＋ `；` 之后的附加要求；说明/注释写 append 的 note 事件，不拼进触发语')
    process.exit(2)
  }
  fs.mkdirSync(dir, { recursive: true })
  append({ event: 'queue.start', trigger, queueId: path.basename(dir) })
  append({ event: 'queue.plan', total: items.length, extra, items })
  console.log(dir)
} else if (cmd === 'append') {
  const raw = opt('--event-file') ? fs.readFileSync(opt('--event-file'), 'utf8') : opt('--event')
  if (!raw) { console.error('self-drive-log: 需要 --event 或 --event-file'); process.exit(2) }
  append(JSON.parse(raw))
  console.log('ok')
} else if (cmd === 'summary') {
  if (!fs.existsSync(logFile)) { console.error(`self-drive-log: 无记录 ${logFile}`); process.exit(1) }
  const rows = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  if (argv.includes('--json')) { console.log(JSON.stringify(rows, null, 2)); process.exit(0) }
  const t0 = Date.parse(rows[0]?.ts ?? Date.now())
  for (const r of rows) {
    const t = Math.round((Date.parse(r.ts) - t0) / 1000)
    const rest = Object.fromEntries(Object.entries(r).filter(([k]) => !['ts', 'event'].includes(k)))
    console.log(`+${String(t).padStart(5)}s  ${r.event}${Object.keys(rest).length ? `  ${JSON.stringify(rest)}` : ''}`)
  }
} else {
  console.error('用法: self-drive-log.mjs init|append|summary --dir <队列目录> ...')
  process.exit(2)
}