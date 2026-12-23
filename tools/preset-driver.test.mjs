#!/usr/bin/env node
/**
 * preset-driver 的纯函数单测（P4 备料，**尚未接入 check.sh**）。
 *
 * 为什么单独一个文件：驱动最容易错的地方不是网络层，而是「什么时候算收工」这类
 * 纯判断——它们全在 P2/P3 实测里出过错（看已完成目录、只看顶层、把 .facts.json
 * 当回执、成品目录名写死）。这里用临时目录把这些判据钉住，不启动任何 dsh 进程。
 *
 * 用法：node tools/preset-driver.test.mjs   （exit 0 = 全过）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

let pass = 0
const t = (name, fn) => { try { fn(); pass++; console.log(`  ok  ${name}`) } catch (e) { console.error(`  FAIL ${name}\n    ${e.message}`); process.exitCode = 1 } }
// 异步用例必须 await 断言后才计数，否则 Promise 里的 assert 抛在计数之后＝假绿。
const ta = async (name, fn) => { try { await fn(); pass++; console.log(`  ok  ${name}`) } catch (e) { console.error(`  FAIL ${name}\n    ${e.message}`); process.exitCode = 1 } }

// 被测判据从 driver 源码里以纯函数形式导入；driver 未导出时退化为内联断言会假绿，
// 所以这里显式 require 具名导出（导出缺失即失败）。
const mod = await import('./preset-driver.mjs').catch(() => ({}))
const res = await import('./lib/res-line.mjs')
const er = await import('./lib/entry-route.mjs')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdrv-test-'))
const mk = (rel, content = 'x') => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); return p }

t('报告文件过滤器：真回执 vs .facts.json 中间产物', () => {
  assert.equal(typeof mod.isReportFile, 'function', 'preset-driver 必须导出 isReportFile')
  assert.equal(mod.isReportFile('HW-report-X.json'), true)
  assert.equal(mod.isReportFile('HW-report-X.facts.json'), false, '.facts.json 是草稿，不是回执')
  assert.equal(mod.isReportFile('HW-answer-G1.json'), false)
})

t('运行目录发现：递归找到 HW-report，不假设层级', () => {
  assert.equal(typeof mod.findReportDirs, 'function', 'preset-driver 必须导出 findReportDirs')
  const base = path.join(tmp, 'run1')
  mk('run1/SIM-x/X/回执/HW-report-X.json', '{}')
  mk('run1/SIM-x/Y/回执/HW-report-Y.json', '{}')
  const found = mod.findReportDirs(base, 0).map((r) => path.basename(r.dir)).sort()
  assert.deepEqual(found, ['X', 'Y'])
})

t('成品目录：复习资料/ 与 复习资料-<stamp>/ 都认', () => {
  assert.equal(typeof mod.findProductDirs, 'function', 'preset-driver 必须导出 findProductDirs')
  const course = path.join(tmp, 'course')
  mk('course/复习资料/01-a.md', '# a')
  mk('course/复习资料-20261124-1900/01-b.md', '# b')
  const got = mod.findProductDirs(course).map((p) => path.basename(p)).sort()
  assert.deepEqual(got, ['复习资料', '复习资料-20261124-1900'])
})

t('成品目录：只有空目录（无 .md）不算成品', () => {
  const course = path.join(tmp, 'course-empty')
  fs.mkdirSync(path.join(course, '复习资料'), { recursive: true })
  assert.deepEqual(mod.findProductDirs(course), [])
})

t('漂移方向：stale / ghost / both', () => {
  assert.equal(typeof mod.driftDirection, 'function', 'preset-driver 必须导出 driftDirection')
  assert.equal(mod.driftDirection('a\nb\nc', 'a\nb'), 'stale', '磁盘多行 = stale')
  assert.equal(mod.driftDirection('a\nb', 'a\nb\nc'), 'ghost', '进程多行 = ghost')
  assert.equal(mod.driftDirection('a\nb', 'a\nc'), 'both')
})

t('触发语解析：单课 / 多课 / 分隔符', () => {
  assert.deepEqual(res.parseCourseQueue('模拟测试'), ['模拟测试'])
  assert.deepEqual(res.parseCourseQueue('资料线自驱动 模拟测试'), ['模拟测试'])
  assert.deepEqual(res.parseCourseQueue('资料线自驱动 计算机网络、数据库原理'), ['计算机网络', '数据库原理'])
  // 重复是「跑多次」的意图，不许去重（旧断言 '计算机网络' 只出现一次，编码的是错的语义）
  assert.deepEqual(res.parseCourseQueue('资料线自驱动：计算机网络 数据库原理 计算机网络'), ['计算机网络', '数据库原理', '计算机网络'])
})

t('课程解析：绝对路径入参的课程名取末段（不把路径当课程名）', () => {
  const c = path.join(tmp, '模拟测试')
  fs.mkdirSync(path.join(c, '_source'), { recursive: true }); fs.writeFileSync(path.join(c, '_source', 'a.pdf'), 'x')
  const [byPath] = res.resolveCourses([c])
  assert.equal(byPath.ok, true)
  assert.equal(byPath.name, '模拟测试', 'prompt 里必须是课程名，不是路径')
  assert.equal(byPath.dir, c)
  const [byName] = res.resolveCourses(['模拟测试'], tmp)
  assert.equal(byName.name, '模拟测试')
  assert.equal(byName.dir, c)
})

t('成品戳：目录名带戳优先，否则取最晚 md mtime', () => {
  const d1 = path.join(tmp, '复习资料-20261123-2310'); fs.mkdirSync(d1, { recursive: true }); fs.writeFileSync(path.join(d1, 'a.md'), 'x')
  assert.equal(res.productStamp(d1), '20261123-2310')
  const d2 = path.join(tmp, '复习资料'); fs.mkdirSync(d2, { recursive: true }); fs.writeFileSync(path.join(d2, 'a.md'), 'x')
  assert.match(res.productStamp(d2), /^\d{8}-\d{4}$/)
})

t('清场计划：成品→基线槽、过程产物删、_source 留；keepParts 留 _parts/_meta', () => {
  const c = path.join(tmp, 'course-plan')
  fs.mkdirSync(path.join(c, '复习资料-20261123-2310'), { recursive: true }); fs.writeFileSync(path.join(c, '复习资料-20261123-2310', '01.md'), 'x')
  for (const d of ['_source', '_parts', '_meta', '_extract']) fs.mkdirSync(path.join(c, d), { recursive: true })
  const p1 = res.planClean(c)
  assert.equal(p1.moves.length, 1)
  assert.match(p1.moves[0].to, /_baseline-20261123-2310$/)
  assert.deepEqual(p1.deletes.map((d) => path.basename(d)).sort(), ['_extract', '_meta', '_parts'])
  assert.equal(p1.keeps.length, 1)
  const p2 = res.planClean(c, { keepParts: true })
  assert.deepEqual(p2.deletes.map((d) => path.basename(d)).sort(), ['_extract'])
})

t('清场执行：先复制后删；dry-run 不动磁盘', () => {
  const c = path.join(tmp, 'course-apply')
  fs.mkdirSync(path.join(c, '复习资料-20261123-2310'), { recursive: true }); fs.writeFileSync(path.join(c, '复习资料-20261123-2310', '01.md'), 'x')
  fs.mkdirSync(path.join(c, '_parts'), { recursive: true }); fs.writeFileSync(path.join(c, '_parts', 'u.md'), 'x')
  fs.mkdirSync(path.join(c, '_source'), { recursive: true })
  const plan = res.planClean(c, { baselineRoot: path.join(tmp, 'base') })
  const dry = res.applyClean(c, plan, { dryRun: true })
  assert.equal(fs.existsSync(path.join(c, '_parts')), true, 'dry-run 不许删')
  assert.equal(fs.existsSync(dry.baselineSlots[0].dir), false, 'dry-run 不许复制')
  const real = res.applyClean(c, plan)
  assert.equal(fs.existsSync(path.join(real.baselineSlots[0].dir, '01.md')), true, '基线槽要有成品 md')
  assert.equal(fs.existsSync(path.join(c, '_parts')), false, '真跑要删过程产物')
  assert.equal(fs.existsSync(path.join(c, '_source')), true, '源件必须留')
  // 基线是「搬」不是「抄」：成品必须离开课程目录，否则下一轮 A4 会把旧成品当本轮证据
  assert.deepEqual(res.productDirs(c), [], '成品搬走后课程目录不许再有成品目录')
})

t('清场执行：无戳旧成品（复习资料）先改名再搬，且搬得走', () => {
  const c = path.join(tmp, 'course-rename')
  fs.mkdirSync(path.join(c, '复习资料'), { recursive: true }); fs.writeFileSync(path.join(c, '复习资料', '01.md'), 'x')
  fs.mkdirSync(path.join(c, '_source'), { recursive: true })
  const plan = res.planClean(c, { baselineRoot: path.join(tmp, 'base2') })
  assert.equal(plan.renames.length, 1, '无戳名要改名')
  assert.equal(plan.moves.length, 1)
  assert.equal(plan.moves[0].from, plan.renames[0].to, 'moves.from 必须是改名后的路径（改名先执行）')
  const real = res.applyClean(c, plan)
  assert.match(path.basename(real.baselineSlots[0].dir), /^_baseline-\d{8}-\d{4}$/)
  assert.equal(fs.existsSync(path.join(real.baselineSlots[0].dir, '01.md')), true)
  assert.deepEqual(res.productDirs(c), [], '改名 + 搬走后课程目录不许再有成品目录')
})

t('触发语：课程名原样保留（不猜、不削括号），对不上的交给开工前检查', () => {
  const ws = path.join(tmp, 'ws-known2')
  for (const n of ['数字图像处理', '人工智能导论Ⅰ', '人工智能导论（上）']) {
    fs.mkdirSync(path.join(ws, n, '_source'), { recursive: true })
    fs.writeFileSync(path.join(ws, n, '_source', 'a.pdf'), 'x')
  }
  assert.deepEqual(res.parseSelfDriveTrigger('资料线自驱动 人工智能导论（上） 计算机网络').courses,
    ['人工智能导论（上）', '计算机网络'], '括号是名字的一部分，解析不改写')
  const [byName] = res.resolveCourses(['人工智能导论'], ws)
  assert.equal(byName.ok, false, '不全的名字不模糊匹配，直接报「没有这门课」——由我按工作区现状补全')
  assert.match(byName.reason, /不存在/)
})

t('触发语：课程清单 + 附加要求（`；` 之后）', () => {
  const a = res.parseSelfDriveTrigger('资料线自驱动 模拟测试；不派责任审计')
  assert.deepEqual(a.courses, ['模拟测试'])
  assert.deepEqual(a.extra, ['不派责任审计'])
  const b = res.parseSelfDriveTrigger('资料线自驱动 计算机网络、数据库原理；留采集和分块；只跑机检')
  assert.deepEqual(b.courses, ['计算机网络', '数据库原理'])
  assert.deepEqual(b.extra, ['留采集和分块', '只跑机检'])
  const c = res.parseSelfDriveTrigger('资料线自驱动 模拟测试')
  assert.deepEqual(c.extra, [])
  // 重复＝跑多次：队列项按出现次数展开，不许去重
  const d = res.parseSelfDriveTrigger('资料线自驱动 模拟测试 模拟测试 计算机网络')
  assert.deepEqual(d.courses, ['模拟测试', '模拟测试', '计算机网络'], '同一课程写两次＝两份任务')
})

t('清场：队列内多份任务的基线槽全留，只删队列起点之前的', () => {
  const c = path.join(tmp, 'course-slots')
  fs.mkdirSync(path.join(c, '_source'), { recursive: true })
  fs.writeFileSync(path.join(c, '_source', 'a.pdf'), 'x')
  fs.mkdirSync(path.join(c, '复习资料-20261125-1400'), { recursive: true })
  fs.writeFileSync(path.join(c, '复习资料-20261125-1400', '00.md'), '#')
  const root = path.join(tmp, 'bl-slots')
  // 槽目录按**课程路径**分区（工作区外 → _external/<名>-<hash8>）；跨路径同名课程互不影响
  const slotDir = res.slotDirFor(c, root)
  assert.match(slotDir, /_external[\\/]course-slots-[0-9a-f]{8}$/, '工作区外课程落 _external/<名>-<hash8>')
  const older = path.join(slotDir, '_baseline-20261124-0900')
  fs.mkdirSync(older, { recursive: true })
  fs.writeFileSync(path.join(older, '00.md'), '#')
  const inQueue = path.join(slotDir, '_baseline-20261125-1310')
  fs.mkdirSync(inQueue, { recursive: true })
  fs.writeFileSync(path.join(inQueue, '00.md'), '#')
  const manual = res.planClean(c, { baselineRoot: root })
  assert.equal(manual.oldSlots.length, 2, '手动清场：只留最近一槽（其余全删）')
  // 队列 13:05 开跑 → 13:10 那一槽是本队列上一次跑的产物，留；09:00 那槽是上一轮的，删
  const queued = res.planClean(c, { baselineRoot: root, since: '20261125-1305' })
  assert.deepEqual(queued.oldSlots.map((p) => path.basename(p)), ['_baseline-20261124-0900'],
    '本队列内先前跑出的槽必须留（同课多跑的对比证据），队列起点之前的删')
  // 他源槽（origin 指向别的课程目录，如同名的演练课程/临时目录）一律不删
  const foreign = path.join(slotDir, '_baseline-20261124-0700')
  fs.mkdirSync(foreign, { recursive: true })
  fs.writeFileSync(path.join(foreign, '00.md'), '#')
  fs.writeFileSync(path.join(foreign, '.origin'), JSON.stringify({ courseDir: path.join(tmp, '别处', 'course-slots') }))
  const guarded = res.planClean(c, { baselineRoot: root })
  assert.deepEqual(guarded.oldSlots.map((p) => path.basename(p)).sort(),
    ['_baseline-20261124-0900', '_baseline-20261125-1310'], '他源槽不进删除清单')
  assert.ok(guarded.notes.some((n) => n.includes('保留他源槽')), '保留他源槽要说出来')
})

t('wait.tick 只在状态变化/心跳时记（日志不是逐秒录像）', () => {
  assert.equal(typeof mod.tickDecision, 'function', 'preset-driver 必须导出 tickDecision')
  const a = { elapsedS: 30, running: 2, sessions: 8, products: 0, idleStreak: 0 }
  assert.equal(mod.tickDecision(null, a), true, '首条要记')
  assert.equal(mod.tickDecision(a, { ...a, elapsedS: 60 }), false, '同值重复不记')
  assert.equal(mod.tickDecision(a, { ...a, elapsedS: 60, running: 1 }), true, '在跑会话数变了要记')
  assert.equal(mod.tickDecision(a, { ...a, elapsedS: 60, products: 1 }), true, '成品出现要记')
  assert.equal(mod.tickDecision(a, { ...a, elapsedS: 60, idleStreak: 1 }), true, '树刚变 idle 要记')
  assert.equal(mod.tickDecision(a, { ...a, elapsedS: 630 }), true, '10 分钟心跳要记')
})

t('会话树闭包：根 + 全部子孙，不串到别人的树', () => {
  assert.equal(typeof mod.collectTree, 'function', 'preset-driver 必须导出 collectTree（树 idle 判据）')
  const rows = [
    { sessionId: 'root', running: true },
    { sessionId: 'c1', parentSessionId: 'root', running: true },
    { sessionId: 'c2', parentSessionId: 'root', running: false },
    { sessionId: 'g1', parentSessionId: 'c1', running: true },
    { sessionId: 'other', running: true },
    { sessionId: 'otherchild', parentSessionId: 'other', running: true },
  ]
  const tree = mod.collectTree(rows, 'root')
  assert.deepEqual(tree.map((r) => r.sessionId).sort(), ['c1', 'c2', 'g1', 'root'])
  assert.equal(tree.every((r) => r.running === false), false, '有子孙在跑时整棵树不算 idle')
  const quiet = tree.map((r) => ({ ...r, running: false }))
  assert.equal(quiet.every((r) => r.running === false), true)
})

t('会话指标扫描：角色只认 agentPreset、只数 tool/call 行（两条都在 2026-11-27 误判过）', () => {
  assert.equal(typeof mod.scanSessionMetrics, 'function', 'preset-driver 必须导出 scanSessionMetrics')
  // 采集员会话：正文提到 cs-res-synth（回执/台账），但自己不是统合 → 它的 magick 不算试修
  const collect = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-collect"}}}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"magick in.png -crop 100x100+0+0 a.png"}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"magick in.png -crop 200x80+5+5 b.png"}}',
    '{"type":"tool/result","data":{"text":"见 cs-res-synth 的入选图"}}',
  ].join('\n')
  const a = mod.scanSessionMetrics(collect)
  assert.equal(a.preset, 'cs-res-collect')
  assert.equal(a.crops, 0, '非统合不得计 crop')

  // 统合会话：4 次 -crop 全在 tool/call 行；日志里再出现 3 次同样的字符串（结果回显）不该被计入
  const synth = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"magick a.png -crop 1x1+0+0 a1.png"}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"magick a.png -crop 2x2+1+1 a2.png"}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"magick a.png -crop 3x3+2+2 a3.png"}}',
    '{"type":"tool/result","data":{"text":"magick a.png -crop 1x1+0+0 a1.png magick a.png -crop 2x2+1+1 a2.png"}}',
  ].join('\n')
  const b = mod.scanSessionMetrics(synth)
  assert.equal(b.preset, 'cs-res-synth')
  assert.equal(b.crops, 3, '只数 tool/call 行；结果回显不计')

  // 2026-12-08 实测回归：write/edit 行引述的命令文案不是影像操作（溯源记录里抄一遍重建命令是合法内容）
  const quoted = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"{\\"command\\":\\"magick p72hi-72.png -crop 100x100+0+0 crop72.png\\"}"}}',
    '{"type":"tool/call","data":{"name":"write","arguments":"{\\"content\\":\\"重建：magick p72hi-72.png -crop 1310x690+22+198 crop72b.png（已执行）\\"}"}}',
    '{"type":"tool/call","data":{"name":"edit","arguments":"{\\"new_string\\":\\"旧文 magick a.png -crop 5x5+0+0 x.png 新文 magick a.png -crop 6x6+0+0 y.png\\"}"}}',
  ].join('\n')
  const d = mod.scanSessionMetrics(quoted)
  assert.equal(d.crops, 1, 'write/edit 引述不计，只数 bash 命令本身')
  assert.deepEqual(d.cropsByImage, [['p72hi-72.png', 1]], '图名取自实际命令')

  // bash 里非影像段的「-crop」字样（grep 溯源 / printf 调试日志）不算影像操作（2026-12-09 审计 P2）
  const benign = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"{\\"command\\":\\"grep -n \'-crop\' /tmp/x.log | head -3\\"}"}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"{\\"command\\":\\"printf \\\\"magick a.png -crop 1x1+0+0\\\\" >> /tmp/dbg.log\\"}"}}',
    '{"type":"tool/call","data":{"name":"bash","arguments":"{\\"command\\":\\"magick a.png -resize 1200x b.png; magick c.png -crop 2x2+0+0 d.png\\"}"}}',
  ].join('\n')
  const e = mod.scanSessionMetrics(benign)
  assert.equal(e.crops, 1, '只数以 magick/convert 起头段里的 -crop；grep/printf 段不计')
  // read_image 只数 tool/call；目录声明/结果里的图名不计
  const ri = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-collect"}}}}',
    '{"type":"tool/call","data":{"name":"read_image","arguments":"{\\"path\\":\\"FIG-9-1.png\\"}"}}',
    '{"type":"tool/call","data":{"name":"read_image","arguments":"{\\"path\\":\\"FIG-9-1.png\\"}"}}',
    '{"type":"tool/result","data":{"text":"FIG-9-1.png FIG-9-1.png FIG-9-1.png"}}',
  ].join('\n')
  const c = mod.scanSessionMetrics(ri)
  assert.equal(c.images.length, 1)
  assert.equal(c.images[0][1], 2, '两次调用＝2 次；结果回显不计')
})

t('回合内静默检测器：wake-stall 看不到的 15min+ 事件空档要被扫到', () => {
  const ev = (t, type) => JSON.stringify({ type, time: t, data: {} })
  const t0 = 1795000000000
  const txt = [
    '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}',
    ev(t0, 'step/start'), ev(t0 + 16 * 60000, 'tool/call'), ev(t0 + 17 * 60000, 'step/end'),
  ].join('\n')
  const sc = mod.scanSessionMetrics(txt)
  assert.equal(sc.preset, 'cs-res-synth')
  assert.ok(sc.maxGapMin >= 15.9, `maxGapMin=${sc.maxGapMin}`)
  const short = [ev(t0, 'step/start'), ev(t0 + 5 * 60000, 'step/end')].join('\n')
  assert.ok(mod.scanSessionMetrics(short).maxGapMin < 15)
})

t('单图回看按角色分桶：三角色各看 4/4/3 次同一图＝无人违规', () => {
  const buckets = [
    { name: 'cs-res-collect|FIG-9-1.png', n: 4 },
    { name: 'cs-res-synth|FIG-9-1.png', n: 4 },
    { name: 'cs-res-verify|FIG-9-1.png', n: 3 },
  ]
  assert.equal(mod.figureRepeatCheck(buckets).exit, 0, '合计 11 但每桶 ≤10，不该判红')
  const bad = [{ name: 'cs-res-collect|FIG-9-1.png', n: 11 }, { name: 'cs-res-synth|FIG-9-1.png', n: 4 }]
  assert.equal(mod.figureRepeatCheck(bad).exit, 1, '单角色 11 次必须判红')
})

t('会话扫描按课程名筛：别的课的会话（只是提到本课名）不得计入', () => {
  const other = '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}\n{"type":"tool/call","data":{"name":"bash","arguments":"magick a.png -crop 1x1+0+0 a1.png"}}'
  assert.equal(mod.scanSessionMetrics(other, '/课程资料/操作系统原理').skipped, true, '只提到课名的会话应跳过（别的课的目录清单里也有这个名）')
  const mine = '{"type":"request/header","data":{"header":{"config":{"agentPreset":"cs-res-synth"}}}}\n{"type":"tool/call","data":{"name":"bash","arguments":"magick /课程资料/操作系统原理/_parts/a.png -crop 1x1+0+0 a1.png"}}'
  assert.equal(mod.scanSessionMetrics(mine, '/课程资料/操作系统原理').skipped, undefined)
})

t('单图回看超阈：>10 次判红（measure-run 口径），未扫到会话则 skip', () => {
  assert.equal(typeof mod.figureRepeatCheck, 'function', 'preset-driver 必须导出 figureRepeatCheck')
  assert.equal(mod.figureRepeatCheck(null).exit, 0, '未扫到会话不应判红')
  assert.equal(mod.figureRepeatCheck([{ name: 'FIG-1-1.png', n: 10 }]).exit, 0, '10 次是阈值内')
  const bad = mod.figureRepeatCheck([{ name: 'FIG-26-1.png', n: 40 }, { name: 'FIG-48-1.png', n: 37 }, { name: 'F2.png', n: 41 }, { name: 'ok.png', n: 3 }])
  assert.equal(bad.exit, 1)
  assert.ok(bad.detail.includes('3 张 >10 次'), bad.detail)
})

t('留采集落盘标记：--keep-parts 写 _meta/保留采集.json，不留则清掉旧标记', () => {
  assert.equal(typeof res.keepPartsMarker, 'function', 'res-line 必须导出 keepPartsMarker')
  const course = path.join(tmp, 'reuse-course')
  mk('reuse-course/_parts/R1/UNIT-1.md', 'x')
  mk('reuse-course/_parts/R2/UNIT-2.md', 'x')
  const a = res.keepPartsMarker(course, { keepParts: true, queueId: '20261126-2228' })
  assert.equal(a.wrote, true)
  assert.equal(a.cards, 2, '枢数按 _parts/*/UNIT-*.md 计')
  assert.ok(fs.existsSync(a.marker), '标记必须真的落盘（协调只认盘上文件）')
  assert.equal(JSON.parse(fs.readFileSync(a.marker, 'utf8')).cards, 2)
  // 留采集是白名单：`_meta/handoff`（上一轮回执）必须照删，否则 crosscheck 会把上轮块当本轮块
  mk('reuse-course/_meta/handoff/synth-to-coord-B1.json', '{}')
  mk('reuse-course/_meta/台账.md', 'x')
  mk('reuse-course/_meta/区域概览-R1.md', 'x')
  mk('reuse-course/_meta/设计-B1.md', 'x')
  const plan = res.planClean(course, { keepParts: true })
  const dels = plan.deletes.map((d) => d.replace(course + '/', '')).sort()
  assert.ok(dels.includes('_meta/handoff'), `keepParts 下 _meta/handoff 必须删，实际删除：${dels.join(',')}`)
  assert.ok(dels.includes('_meta/台账.md'), 'keepParts 下台账必须删（本轮证据，不跨轮）')
  assert.ok(!dels.some((d) => /区域概览-R1|设计-B1/.test(d)), '白名单内的复用输入不许删')
  const b = res.keepPartsMarker(course, { keepParts: false })
  assert.equal(b.wrote, false)
  assert.ok(!fs.existsSync(a.marker), '不留采集时必须清掉旧标记，否则协调会复用上一轮的卡')
})

t('收尾记录：peak 走显式入参（块内 const 引用会在收尾行抛 ReferenceError、吃掉整份 verdict）', () => {
  assert.equal(typeof mod.courseRecord, 'function', 'preset-driver 必须导出 courseRecord')
  const r = mod.courseRecord({ n: 1, course: 'X', checks: [{ cmd: 'lint', exit: 0 }, { cmd: 'rc', exit: 1 }], reason: 'idle', elapsedS: 12, peak: { sessions: 65, running: 5 } })
  assert.deepEqual(r.checks, ['lint:0', 'rc:1'])
  assert.equal(r.peakSessions, 65)
  assert.equal(r.peakRunning, 5)
  // 峰值缺省时必须仍然能写出记录（记录是旁路，不许因缺字段炸掉）
  const bare = mod.courseRecord({ course: 'X', checks: [], elapsedS: 0 })
  assert.equal(bare.peakSessions, 0)
  assert.equal(bare.n, null)
})

t('运行记录：init / append / summary 可回放', async () => {
  const { execFileSync } = await import('node:child_process')
  const dir = path.join(tmp, 'queue-log')
  const tool = path.join(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), 'self-drive-log.mjs')
  // init 守卫会按课程名找目录：用自带的临时课程（绝对路径入参，resolveCourses 取末段名），不依赖真实课程资料工作区。
  const sim = path.join(tmp, '模拟测试')
  fs.mkdirSync(path.join(sim, '_source'), { recursive: true })
  fs.writeFileSync(path.join(sim, '_source', 'a.pdf'), 'x')
  execFileSync('node', [tool, 'init', '--dir', dir, '--trigger', `资料线自驱动 ${sim}；不派责任审计`])
  execFileSync('node', [tool, 'append', '--dir', dir, '--event', JSON.stringify({ event: 'fix.applied', what: '测试' })])
  const sum = execFileSync('node', [tool, 'summary', '--dir', dir, '--json'], { encoding: 'utf8' })
  const rows = JSON.parse(sum)
  assert.equal(rows[0].event, 'queue.start')
  assert.equal(rows[1].event, 'queue.plan')
  assert.equal(rows[1].total, 1)
  assert.equal(rows.at(-1).event, 'fix.applied')
  assert.ok(fs.existsSync(path.join(dir, 'debug.jsonl')))
  assert.ok(!fs.existsSync(path.join(dir, 'state.json')), '记录只留 debug.jsonl 一份')
})

t('O5 审计：只调 ob-run audit，--single-sheet 透传，exit/JSON 任一红即失败', () => {
  assert.deepEqual(mod.obAuditArgs('/subject', { singleSheet: false }), ['audit', '--subject', '/subject'])
  assert.deepEqual(mod.obAuditArgs('/subject', { singleSheet: true }), ['audit', '--subject', '/subject', '--single-sheet'])
  const ok = mod.obAuditVerdict(0, JSON.stringify({ verdict: 'pass', checks: [{ cmd: 'G3', exit: 0 }, { cmd: 'receipts', ok: true }] }))
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.checks.map((c) => [c.cmd, c.exit]), [['G3', 0], ['receipts', 0]])
  assert.equal(mod.obAuditVerdict(1, '{"verdict":"fail"}').ok, false, 'exit 非 0 即失败')
  assert.equal(mod.obAuditVerdict(0, '{"verdict":"fail"}').ok, false, 'JSON 明说 fail 时 exit 0 也不假绿')
  assert.equal(mod.obAuditVerdict(0, 'not json').ok, false, '要求输出 JSON，缺 JSON 也失败')
  const nullExit = mod.obAuditVerdict(0, '{"checks":[{"cmd":"G3","exit":null}]}')
  assert.equal(nullExit.checks[0].exit, 1, 'exit:null 不是 0，不许当假绿')
})

t('收口三分：idle 才进 O5；incomplete / error 立即停机不归档', () => {
  assert.equal(typeof mod.obStopDecision, 'function')
  const idle = mod.obStopDecision({ waitReason: 'idle', idle: true, idleStreak: 2 })
  assert.equal(idle.status, 'idle')
  assert.equal(idle.okToAudit, true)
  assert.equal(mod.obStopDecision({ waitReason: 'idle', idle: true, idleStreak: 1 }).status, 'incomplete')
  assert.equal(mod.obStopDecision({ waitReason: 'input-required', idle: false, idleStreak: 0 }).status, 'incomplete')
  assert.equal(mod.obStopDecision({ waitReason: 'idle', idle: true, idleStreak: 2, budgetExhausted: true }).okToAudit, false)
  const err = mod.obStopDecision({ error: 'boom' })
  assert.equal(err.status, 'error')
  assert.equal(err.okToAudit, false)
})

t('开卷入口默认注入「启用debug」，--debug-dir 只写维护侧', () => {
  const prompt = mod.obPrompt({ subjectDir: '/subject', subjectName: 'X', debugDir: '/tmp/dbg' })
  assert.match(prompt, /^\/subject\n开卷资料 X，启用debug\n/)
  assert.doesNotMatch(prompt, /调试目录/)
  assert.match(prompt, /本轮模式：自驱动（ob-real）/)
})

t('归档目标：只接受唯一成品目录，不猜最新', () => {
  const subject = path.join(tmp, 'ob-target')
  assert.equal(mod.obArchiveTarget(subject).ok, false)
  mk('ob-target/开卷手册-20261216-1000/开卷手册.pdf', 'x')
  const one = mod.obArchiveTarget(subject)
  assert.equal(one.ok, true)
  assert.equal(path.basename(one.dir), '开卷手册-20261216-1000')
  mk('ob-target/开卷手册-20261216-1100/开卷手册.pdf', 'y')
  const two = mod.obArchiveTarget(subject)
  assert.equal(two.ok, false)
  assert.match(two.reason, /不猜最新/)
})

t('收工归档：本轮新成品搬进基线槽，复用同槽且校验不一致不覆盖', () => {
  assert.equal(typeof mod.archiveObProduct, 'function', 'preset-driver 必须导出 archiveObProduct')
  const base = path.join(tmp, 'obarchive')
  const subject = path.join(base, 'subject')
  const prod = path.join(subject, '开卷手册-20261215-1200')
  const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c) }
  w(path.join(prod, '开卷手册.pdf'), 'x'.repeat(100))
  w(path.join(prod, 'sub', 'x.txt'), 'y')
  const root = path.join(base, 'baselines')
  const r = mod.archiveObProduct(subject, prod, { baselineRoot: root, queueId: 'q1' })
  assert.equal(r.ok, true)
  assert.ok(fs.existsSync(path.join(r.slot, '开卷手册.pdf')))
  assert.equal(fs.statSync(path.join(r.slot, '开卷手册.pdf')).size, 100)
  const origin = JSON.parse(fs.readFileSync(path.join(r.slot, '.origin'), 'utf8'))
  assert.equal(origin.queueId, 'q1')
  const again = mod.archiveObProduct(subject, prod, { baselineRoot: root, since: 'q2' })
  assert.equal(again.reused, true, '同槽内容一致应复用不重写')
  w(path.join(prod, '开卷手册.pdf'), 'z'.repeat(200))
  const conflict = mod.archiveObProduct(subject, prod, { baselineRoot: root, since: 'q3' })
  assert.equal(conflict.ok, false, '同槽内容不一致不覆盖')
  assert.equal(mod.archiveObProduct(subject, null, { baselineRoot: root }).ok, false, '无成品目录不伪装成功')
})

t('入口路由解析：<provider>/<model> 只在第一个 / 切开', () => {
  assert.deepEqual(er.parseRoute('magpie/group/role-fast'), { provider: 'magpie', model: 'group/role-fast' })
  assert.deepEqual(er.parseRoute('magpie-responses/group/gpt-6-2-sol'), { provider: 'magpie-responses', model: 'group/gpt-6-2-sol' })
  assert.throws(() => er.parseRoute('role-fast'), /路由格式/)
  assert.throws(() => er.parseRoute('magpie/'), /路由格式/)
})

t('入口路由 overlay：只覆盖 B 的 agent-default-model，不写 profile', () => {
  const yaml = er.routeOverlayYaml('magpie/group/role-fast')
  assert.match(yaml, /^- id: agent-default-model$/m)
  assert.match(yaml, /provider: magpie$/m)
  assert.match(yaml, /model: group\/role-fast$/m)
  assert.doesNotMatch(yaml, /group\/gpt-6-2-sol/, '不许落回用户手动线路')
  const f = er.writeRouteOverlay(tmp, 'magpie/group/role-reason', 'route.yml')
  assert.equal(fs.readFileSync(f, 'utf8'), yaml.replace('role-fast', 'role-reason'))
})

await ta('入口路由断言：读首个 request/header 的实际模型，不一致即不许过', async () => {
  // 造一份最小会话日志（只含 request/header），不启动 dsh、不消耗模型调用
  const { execFileSync } = await import('node:child_process')
  const oldHome = process.env.HOME
  try {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'er-home-'))
    process.env.HOME = fakeHome
    const wsRoot = path.join(fakeHome, '.dsh', 'sessions', 'ws-x')
    const sid = 'session-test'
    const dir = path.join(wsRoot, sid)
    fs.mkdirSync(dir, { recursive: true })
    const line = JSON.stringify({ type: 'request/header', data: { header: { config: { provider: 'magpie', model: 'group/role-fast' } } } })
    fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), execFileSync('zstd', ['-q', '-c'], { input: line + '\n' }))
    const got = await er.assertSessionRoute({ sessionId: sid, expect: 'magpie/group/role-fast', pollMs: 10, timeoutMs: 1000 })
    assert.equal(got.ok, true)
    const bad = await er.assertSessionRoute({ sessionId: sid, expect: 'magpie-responses/group/gpt-6-2-sol', pollMs: 10, timeoutMs: 1000 })
    assert.equal(bad.ok, false, '落回用户手动线路必须拦住')
    fs.rmSync(fakeHome, { recursive: true, force: true })
  } finally { process.env.HOME = oldHome }
})

t('基线资格：eligible=false 的成品不入基线、入 rejects、直接删', () => {
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'be-false-'))
  const base = path.join(c, 'base')
  fs.mkdirSync(path.join(c, '_source'))
  fs.mkdirSync(path.join(c, '复习资料-20261217-0016'))
  fs.writeFileSync(path.join(c, '复习资料-20261217-0016', '01.md'), 'x')
  fs.mkdirSync(path.join(c, '_meta'))
  fs.writeFileSync(path.join(c, '_meta', '基线资格.json'), JSON.stringify({ eligible: false, reason: 'stepfig-audit:1', source: 'driver' }))
  const p = res.planClean(c, { baselineRoot: base })
  assert.equal(p.moves.length, 0, '不合格成品不进 moves')
  assert.equal(p.rejects.length, 1, '进 rejects')
  assert.equal(p.rejects[0].reason, 'stepfig-audit:1')
  assert.ok(p.deletes.includes(path.join(c, '复习资料-20261217-0016')), 'reject 成品要被删出课程目录')
  const real = res.applyClean(c, p)
  assert.equal(real.rejected.length, 1)
  assert.equal(fs.existsSync(path.join(c, '复习资料-20261217-0016')), false, '拒绝成品已从磁盘删除')
  fs.rmSync(c, { recursive: true, force: true })
})

t('基线资格：缺文件/坏文件默认合格；无成品时老槽一个不删', () => {
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'be-default-'))
  const base = path.join(c, 'base')
  const slot = res.slotDirFor(c, base)
  const old = path.join(slot, '_baseline-20261101-0900')
  fs.mkdirSync(old, { recursive: true })
  fs.writeFileSync(path.join(old, '.origin'), JSON.stringify({ courseDir: c }))
  fs.mkdirSync(path.join(c, '_source'))
  // 无资格文件 → 默认合格；无成品 → moves=0 → oldSlots 必须空
  const p = res.planClean(c, { baselineRoot: base, since: '20261217-0000' })
  assert.equal(res.readBaselineEligibility(c).eligible, true, '缺文件默认合格')
  assert.equal(p.moves.length, 0)
  assert.deepEqual(p.oldSlots, [], '无合格成品入槽时老基线全留')
  assert.equal(fs.existsSync(old), true)
  // 坏文件同样默认合格
  fs.mkdirSync(path.join(c, '_meta'))
  fs.writeFileSync(path.join(c, '_meta', '基线资格.json'), '{broken')
  assert.equal(res.readBaselineEligibility(c).eligible, true, '坏文件默认合格')
  fs.rmSync(c, { recursive: true, force: true })
})

t('基线资格：合格成品仍入槽，旧槽照单清理', () => {
  const c = fs.mkdtempSync(path.join(os.tmpdir(), 'be-ok-'))
  const base = path.join(c, 'base')
  const slot = res.slotDirFor(c, base)
  const old = path.join(slot, '_baseline-20261101-0900')
  fs.mkdirSync(old, { recursive: true })
  fs.writeFileSync(path.join(old, '.origin'), JSON.stringify({ courseDir: c }))
  fs.mkdirSync(path.join(c, '_source'))
  fs.mkdirSync(path.join(c, '复习资料-20261217-1000'))
  fs.writeFileSync(path.join(c, '复习资料-20261217-1000', '01.md'), 'ok')
  const p = res.planClean(c, { baselineRoot: base, since: '20261201-0000' })
  assert.equal(p.moves.length, 1, '合格成品入槽')
  assert.deepEqual(p.oldSlots.map((x) => path.basename(x)), ['_baseline-20261101-0900'], '有新槽时旧槽照删')
  fs.rmSync(c, { recursive: true, force: true })
})

t('stepfig 摘要：红项取首条 MISSING，绿项取末行', () => {
  const out = '卡里步骤图 25 张：OK 6 ／ 漏贴 9\n  MISSING p57 步骤2\n  MISSING p14 步骤1\n⚠ 声明无图但引了题面图卡 1 条'
  assert.match(mod.stepfigVerdictDetail(out, 1), /^MISSING p57/)
  assert.match(mod.stepfigVerdictDetail(out, 0), /声明无图/)
  assert.equal(mod.stepfigVerdictDetail('', 1), '')
})

t('基线资格判定：无成品/机检红 → 不合格；全绿 → 合格', () => {
  const noProduct = mod.baselineEligibility({ productDir: null, checks: [], failed: false })
  assert.equal(noProduct.eligible, false)
  assert.match(noProduct.reason, /未产出成品/)
  const red = mod.baselineEligibility({ productDir: '/x', checks: [{ cmd: 'stepfig-audit', exit: 1 }], failed: true })
  assert.equal(red.eligible, false)
  assert.match(red.reason, /stepfig-audit:1/)
  const green = mod.baselineEligibility({ productDir: '/x', checks: [{ cmd: 'lint', exit: 0 }], failed: false })
  assert.equal(green.eligible, true)
})

// 假绿守卫：profile 的标准调用走 ${DSH_PROFILE_DIR}/node_modules/... 符号链接。
// 旧 invokedDirectly 判定在链接下恒 false → 全部分发跳过、静默 exit 0。
t('符号链接路径调用仍执行分发（静默假绿守卫）', () => {
  const driver = fileURLToPath(new URL('./preset-driver.mjs', import.meta.url))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-link-'))
  try {
    const link = path.join(dir, 'preset-driver.mjs')
    fs.symlinkSync(driver, link)
    const r = spawnSync(process.execPath, [link, 'unknown-cmd'], { encoding: 'utf8' })
    assert.equal(r.status, 2, 'usage 应 exit 2；静默 exit 0 = 分发被跳过')
    assert.match(r.stderr, /用法:/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

fs.rmSync(tmp, { recursive: true, force: true })
console.log(process.exitCode ? 'preset-driver.test: FAIL' : `preset-driver.test: ${pass} assertions passed`)
