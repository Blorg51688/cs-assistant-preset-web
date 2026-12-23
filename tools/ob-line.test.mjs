#!/usr/bin/env node
/**
 * ob-line 纯函数单测（check.sh 12d 跑）。
 * 口径：.scratch/cs-preset-openbook/成品目录形态-v2.md（唯一口径，取代 v1）。
 * 覆盖：解析 / 科目校验 / 槽位注入 / 目录成品识别(多个取最新) / 复制校验(文件数+字节) /
 *       复制不完整中止不删 / 清场保留三项与 _meta 全删 / 旧槽默认只留最近一槽 / 队列内多槽保留。
 * 不起 dsh 进程、不访问真实工作区，全部在 mkdtemp 临时目录里做。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import {
  parseObTrigger, resolveSubjects, obProductDirs, obProduct, obTreeStats, obProcessArtifacts,
  slotDirForOb, planObClean, applyObClean,
} from './lib/ob-line.mjs'

let pass = 0, fail = 0
function t(name, fn) {
  try { fn(); console.log('  PASS ' + name); pass++ }
  catch (e) { console.error('  FAIL ' + name + ': ' + (e?.message ?? e)); fail++ }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ob-line-'))
const ws = path.join(tmp, '开卷资料')
const base = path.join(tmp, 'baselines')

/** 建一个含非空 _source/ 的科目根 */
function mkSubject(name) {
  const d = path.join(ws, name)
  fs.mkdirSync(path.join(d, '_source'), { recursive: true })
  fs.writeFileSync(path.join(d, '_source', 'a.pdf'), 'SOURCE-ORIGINAL')
  return d
}
/** 建一个时间戳成品目录（目录内只放非空的 开卷手册.pdf） */
function mkProduct(subjectDir, stamp, content = '%PDF-1.4\n') {
  const d = path.join(subjectDir, '开卷手册-' + stamp)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, '开卷手册.pdf'), content)
  return d
}

// ── 解析 ──────────────────────────────────────────────────────
t('触发语解析：标准前缀 / 顿号 / 空格 / 重复 / 附加要求', () => {
  assert.deepEqual(parseObTrigger('开卷线自驱动 人机交互'), { subjects: ['人机交互'], extra: '' })
  assert.deepEqual(parseObTrigger('开卷线自驱动：人机交互、数据库原理'), { subjects: ['人机交互', '数据库原理'], extra: '' })
  assert.deepEqual(parseObTrigger('开卷线自驱动 人机交互 人机交互；只跑机检'), { subjects: ['人机交互', '人机交互'], extra: '只跑机检' })
  assert.deepEqual(parseObTrigger('开卷资料 人机交互'), { subjects: ['人机交互'], extra: '' })
})

t('科目校验：_source/ 必须存在且非空', () => {
  mkSubject('人机交互')
  const noSrc = path.join(ws, '无源')
  fs.mkdirSync(noSrc, { recursive: true })
  const emptySrc = path.join(ws, '空源')
  fs.mkdirSync(path.join(emptySrc, '_source'), { recursive: true })
  const r = resolveSubjects(['人机交互', '无源', '空源', '不存在'], ws)
  assert.equal(r[0].ok, true)
  assert.equal(r[0].name, '人机交互')
  assert.ok(r[1].reason.includes('_source'))
  assert.equal(r[2].reason, '_source/ 为空')
  assert.equal(r[3].reason, '科目目录不存在')
})

// ── 槽位 ──────────────────────────────────────────────────────
t('槽位注入 baselineRoot：裸科目名 / 工作区外哈希分区', () => {
  const inside = slotDirForOb(path.join(ws, '人机交互'), base, ws)
  assert.equal(inside, path.join(base, '人机交互'))
  const outside = slotDirForOb(path.join(tmp, '外部科目'), base, ws)
  assert.ok(outside.startsWith(path.join(base, '_external', '外部科目-')))
})

// ── 过程产物与成品识别 ────────────────────────────────────────
t('过程产物：_meta 递归 + 其它 _ 前缀 + 根污染；_source/白名单/成品目录不入列', () => {
  const d = mkSubject('过程测试')
  fs.mkdirSync(path.join(d, '_meta', '回执'), { recursive: true })
  fs.writeFileSync(path.join(d, '_meta', '回执', 'r.json'), '{}')
  fs.mkdirSync(path.join(d, '_extract'), { recursive: true })
  fs.writeFileSync(path.join(d, 'err.txt'), 'x')
  fs.writeFileSync(path.join(d, '科目参数.md'), 'p')
  fs.writeFileSync(path.join(d, '已确认细目表.md'), 'c')
  fs.writeFileSync(path.join(d, '开卷手册.pdf'), '裸 PDF 是污染')
  mkProduct(d, '20261210-1000')
  const arts = obProcessArtifacts(d)
  assert.ok(arts.some((p) => p.endsWith(path.join('_meta', '回执', 'r.json'))))
  assert.ok(arts.some((p) => p.endsWith('_extract')))
  assert.ok(arts.some((p) => p.endsWith('err.txt')))
  assert.ok(arts.some((p) => p.endsWith('开卷手册.pdf')), '裸 开卷手册.pdf 算污染')
  assert.equal(arts.some((p) => p.includes('开卷手册-20261210')), false, '成品目录不属污染')
  assert.equal(arts.some((p) => p.includes('_source')), false)
  assert.equal(arts.some((p) => p.endsWith('科目参数.md')), false)
  assert.equal(arts.some((p) => p.endsWith('已确认细目表.md')), false)
})

t('成品识别：只认 开卷手册-<戳>/ 内含非空 PDF，多个取最新', () => {
  const d = mkSubject('成品测试')
  let p = obProduct(d)
  assert.equal(p.exists, false)
  assert.deepEqual(obProductDirs(d), [])
  fs.writeFileSync(path.join(d, '开卷手册.pdf'), '%PDF-1.4\n')
  assert.deepEqual(obProductDirs(d), [], '科目根裸 PDF 不算成品')
  const empty = path.join(d, '开卷手册-20261201-0000')
  fs.mkdirSync(empty, { recursive: true })
  fs.writeFileSync(path.join(empty, '开卷手册.pdf'), '')
  assert.deepEqual(obProductDirs(d), [], '空 PDF 不算成品')
  const old = mkProduct(d, '20261210-0900', 'OLD-PDF')
  const latest = mkProduct(d, '20261211-1500', 'LATEST-PDF')
  const dirs = obProductDirs(d)
  assert.deepEqual(dirs, [old, latest])
  p = obProduct(d, dirs)
  assert.equal(p.exists, true)
  assert.equal(p.dir, latest)
  assert.equal(p.path, path.join(latest, '开卷手册.pdf'))
  assert.equal(p.stamp, '20261211-1500')
  assert.equal(p.size, Buffer.byteLength('LATEST-PDF'))
  assert.equal(obProduct(d, [latest, old]).dir, latest, '入参顺序颠倒仍取最新戳')
})

t('复制校验口径：文件数 + 字节', () => {
  const d = mkProduct(mkSubject('统计测试'), '20261211-0000', '12345')
  assert.deepEqual(obTreeStats(d), { files: 1, bytes: 5 })
})

// ── 清场计划与执行 ─────────────────────────────────────────────
t('清场计划：每个成品目录一槽，列删过程产物，留 _source/参数/细目表', () => {
  const d = mkSubject('清场计划')
  fs.writeFileSync(path.join(d, '科目参数.md'), 'param')
  fs.writeFileSync(path.join(d, '已确认细目表.md'), 'confirmed')
  mkProduct(d, '20261210-0900', 'OLD')
  mkProduct(d, '20261211-1500', 'NEW')
  fs.mkdirSync(path.join(d, '_meta', '细目表'), { recursive: true })
  fs.writeFileSync(path.join(d, '_meta', '细目表', 'bp.json'), '{}')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  assert.equal(plan.copies.length, 2)
  assert.deepEqual(plan.copies.map((c) => path.basename(c.to)), ['_baseline-20261210-0900', '_baseline-20261211-1500'])
  assert.equal(plan.copies[1].kind, 'product-dir')
  assert.equal(plan.copies[1].bytes, 3)
  assert.ok(plan.deletes.some((p) => p.endsWith('bp.json')))
  assert.equal(plan.keeps.length, 3)
  assert.equal(plan.productPath, undefined, '旧口径单文件字段已移除')
})

t('清场执行：复制目录到槽再删；_source/参数/已确认细目表保留、_meta 全删', () => {
  const d = mkSubject('清场执行')
  fs.mkdirSync(path.join(d, '_source', 'note'), { recursive: true })
  fs.writeFileSync(path.join(d, '_source', 'note', 'n.md'), 'SOURCE-UNCHANGED')
  fs.writeFileSync(path.join(d, '科目参数.md'), 'PARAM-UNCHANGED')
  fs.writeFileSync(path.join(d, '已确认细目表.md'), 'CONFIRMED-UNCHANGED')
  const p = mkProduct(d, '20261211-1500', 'NEW-PDF')
  fs.mkdirSync(path.join(d, '_meta', '运行记录'), { recursive: true })
  fs.writeFileSync(path.join(d, '_meta', '运行记录', 'log.md'), 'old log')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  const log = applyObClean(d, plan)
  assert.equal(fs.readFileSync(path.join(d, '_source', 'note', 'n.md'), 'utf8'), 'SOURCE-UNCHANGED')
  assert.equal(fs.readFileSync(path.join(d, '科目参数.md'), 'utf8'), 'PARAM-UNCHANGED')
  assert.equal(fs.readFileSync(path.join(d, '已确认细目表.md'), 'utf8'), 'CONFIRMED-UNCHANGED')
  assert.equal(fs.existsSync(p), false, '科目根成品目录已删')
  assert.equal(fs.existsSync(path.join(d, '_meta')), false, '_meta 全删')
  const slot = plan.copies[0].to
  assert.equal(fs.readFileSync(path.join(slot, '开卷手册.pdf'), 'utf8'), 'NEW-PDF', '槽内直接放 PDF')
  assert.ok(fs.existsSync(path.join(slot, '.origin')))
  assert.ok(log.copied[0].bytes > 0)
})

t('清场执行：多个成品目录各自入槽并全部从科目根移走', () => {
  const d = mkSubject('多成品')
  const p1 = mkProduct(d, '20261210-0900', 'OLD')
  const p2 = mkProduct(d, '20261211-1500', 'NEW')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  const log = applyObClean(d, plan)
  assert.equal(log.copied.length, 2)
  assert.equal(fs.existsSync(p1), false)
  assert.equal(fs.existsSync(p2), false)
  assert.equal(fs.readFileSync(path.join(plan.copies[0].to, '开卷手册.pdf'), 'utf8'), 'OLD')
  assert.equal(fs.readFileSync(path.join(plan.copies[1].to, '开卷手册.pdf'), 'utf8'), 'NEW')
})

t('复制不完整即中止：目标 PDF 路径被目录占用 → 抛错且什么都不删', () => {
  const d = mkSubject('复制中止')
  fs.writeFileSync(path.join(d, '_source', 'a.pdf'), 'SRC')
  fs.writeFileSync(path.join(d, '科目参数.md'), 'P')
  fs.writeFileSync(path.join(d, '已确认细目表.md'), 'CONF')
  const p = mkProduct(d, '20261211-1600', 'PDF')
  fs.mkdirSync(path.join(d, '_meta'), { recursive: true })
  fs.writeFileSync(path.join(d, '_meta', 'old.json'), '{}')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  fs.mkdirSync(path.join(plan.copies[0].to, '开卷手册.pdf'), { recursive: true })
  let threw = false
  try { applyObClean(d, plan) } catch (e) { threw = true; assert.match(e.message, /中止|复制不完整/) }
  assert.equal(threw, true, '必须抛错')
  assert.equal(fs.readFileSync(path.join(d, '_source', 'a.pdf'), 'utf8'), 'SRC')
  assert.equal(fs.readFileSync(path.join(d, '科目参数.md'), 'utf8'), 'P')
  assert.equal(fs.readFileSync(path.join(d, '已确认细目表.md'), 'utf8'), 'CONF')
  assert.equal(fs.existsSync(p), true, '成品目录未删')
  assert.equal(fs.existsSync(path.join(d, '_meta', 'old.json')), true, '过程产物未删')
})

t('复制字节不足即中止：copyFileSync 少写字节 → 抛错且成品目录未删', () => {
  const d = mkSubject('字节不足')
  const p = mkProduct(d, '20261211-1700', 'ABCDEFGH')
  fs.writeFileSync(path.join(d, '已确认细目表.md'), 'CONF')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  const realCopy = fs.copyFileSync
  fs.copyFileSync = (src, dst) => fs.writeFileSync(dst, 'ABC')
  let threw = false
  try { applyObClean(d, plan) } catch (e) { threw = true; assert.match(e.message, /复制不完整/) }
  finally { fs.copyFileSync = realCopy }
  assert.equal(threw, true, '字节不符必须抛错')
  assert.equal(fs.existsSync(p), true, '成品目录未删')
  assert.equal(fs.readFileSync(path.join(d, '已确认细目表.md'), 'utf8'), 'CONF')
})

// ── 旧槽保留策略 ──────────────────────────────────────────────
t('旧槽保留：默认只留最近一槽（旧槽删）', () => {
  const d = mkSubject('旧槽默认')
  const slotRoot = slotDirForOb(d, base, ws)
  const keep = path.join(slotRoot, '_baseline-20261211-1800')
  const old1 = path.join(slotRoot, '_baseline-20261209-1000')
  const old2 = path.join(slotRoot, '_baseline-20261210-1000')
  for (const s of [keep, old1, old2]) {
    fs.mkdirSync(s, { recursive: true })
    fs.writeFileSync(path.join(s, '.origin'), JSON.stringify({ subjectDir: d }))
  }
  mkProduct(d, '20261211-1800', 'LATEST')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  assert.deepEqual(plan.oldSlots.slice().sort(), [old1, old2].sort())
  applyObClean(d, plan)
  assert.equal(fs.existsSync(keep), true, '本轮槽保留')
  assert.equal(fs.existsSync(old1), false, '旧槽删')
  assert.equal(fs.existsSync(old2), false, '旧槽删')
  assert.equal(fs.readFileSync(path.join(keep, '开卷手册.pdf'), 'utf8'), 'LATEST')
})

t('旧槽保留：since=队列起点时队列内槽全留，只删起点之前', () => {
  const d = mkSubject('队列槽')
  const slotRoot = slotDirForOb(d, base, ws)
  const before = path.join(slotRoot, '_baseline-20261208-1000')
  const q1 = path.join(slotRoot, '_baseline-20261210-1000')
  const q2 = path.join(slotRoot, '_baseline-20261211-1000')
  for (const s of [before, q1, q2]) {
    fs.mkdirSync(s, { recursive: true })
    fs.writeFileSync(path.join(s, '.origin'), JSON.stringify({ subjectDir: d }))
  }
  mkProduct(d, '20261211-1800', 'NEW')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws, since: '20261210-0000' })
  assert.deepEqual(plan.oldSlots, [before])
  assert.equal(plan.queueId, '20261210-0000')
  applyObClean(d, plan)
  assert.equal(fs.existsSync(before), false, '起点之前的槽删')
  assert.equal(fs.existsSync(q1), true, '队列内槽保留')
  assert.equal(fs.existsSync(q2), true, '队列内槽保留')
  assert.equal(fs.existsSync(path.join(slotRoot, '_baseline-20261211-1800')), true)
})

// ── 下洗后的安全闸门 ────────────────────────────────────────────
t('queueId 是不透明标签：同队列槽全留，不拿 q1 和成品戳比字典序', () => {
  const d = mkSubject('队列ID')
  const root = slotDirForOb(d, base, ws)
  const q1a = path.join(root, '_baseline-20261209-0900')
  const q1b = path.join(root, '_baseline-20261210-0900')
  const q0 = path.join(root, '_baseline-20261208-0900')
  for (const [s, qid] of [[q1a, 'q1'], [q1b, 'q1'], [q0, 'q0']]) {
    fs.mkdirSync(s, { recursive: true })
    fs.writeFileSync(path.join(s, '.origin'), JSON.stringify({ subjectDir: d, queueId: qid }))
  }
  mkProduct(d, '20261212-0900', 'NEW')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws, queueId: 'q1' })
  assert.deepEqual(plan.oldSlots, [q0])
  assert.equal(plan.queueId, 'q1')
  applyObClean(d, plan)
  assert.equal(fs.existsSync(q1a), true, '同队列旧槽保留')
  assert.equal(fs.existsSync(q1b), true, '同队列旧槽保留')
  assert.equal(fs.existsSync(q0), false, '别的队列槽删')
  assert.equal(JSON.parse(fs.readFileSync(path.join(plan.copies[0].to, '.origin'), 'utf8')).queueId, 'q1')
})

t('空跑无成品：唯一旧槽不误删', () => {
  const d = mkSubject('空跑')
  const root = slotDirForOb(d, base, ws)
  const only = path.join(root, '_baseline-20261101-0101')
  fs.mkdirSync(only, { recursive: true })
  fs.writeFileSync(path.join(only, '开卷手册.pdf'), 'ONLY-OLD')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  assert.deepEqual(plan.oldSlots, [], '空跑不许把旧槽列入删除清单')
  const log = applyObClean(d, plan)
  assert.equal(log.copied.length, 0)
  assert.equal(fs.readFileSync(path.join(only, '开卷手册.pdf'), 'utf8'), 'ONLY-OLD')
})

t('全部副本校验后才删：第二个成品复制失败时第一个源成品仍在', () => {
  const d = mkSubject('全校验后删')
  const p1 = mkProduct(d, '20261212-0900', 'FIRST')
  const p2 = mkProduct(d, '20261212-1000', 'SECOND')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  const realCopy = fs.copyFileSync
  let threw = false
  fs.copyFileSync = (src, dst) => {
    if (dst.includes('20261212-1000')) fs.writeFileSync(dst, 'BAD')
    else realCopy(src, dst)
  }
  try { applyObClean(d, plan) } catch (e) { threw = true; assert.match(e.message, /复制不完整/) }
  finally { fs.copyFileSync = realCopy }
  assert.equal(threw, true)
  assert.equal(fs.existsSync(p1), true, '第一个副本已校验也不能先删源件')
  assert.equal(fs.existsSync(p2), true, '失败副本的源件更不能删')
  assert.equal(fs.existsSync(plan.copies[0].to), false, '半成品槽要清掉，不能留假基线')
})

t('同名槽已有不同内容：不覆盖、不删源成品', () => {
  const d = mkSubject('覆盖守卫')
  const p = mkProduct(d, '20261212-1100', 'NEW-PDF')
  const to = path.join(slotDirForOb(d, base, ws), '_baseline-20261212-1100')
  fs.mkdirSync(to, { recursive: true })
  fs.writeFileSync(path.join(to, '开卷手册.pdf'), 'OLD-SLOT')
  const plan = planObClean(d, { baselineRoot: base, workspace: ws })
  assert.equal(plan.conflicts.length, 1)
  let threw = false
  try { applyObClean(d, plan) } catch (e) { threw = true; assert.match(e.message, /不覆盖/) }
  finally {}
  assert.equal(threw, true)
  assert.equal(fs.readFileSync(path.join(to, '开卷手册.pdf'), 'utf8'), 'OLD-SLOT', '旧槽不许被覆盖')
  assert.equal(fs.existsSync(p), true, '源成品不许被删')
})

console.log('ob-line: ' + pass + ' passed, ' + fail + ' failed')
process.exitCode = fail ? 1 : 0
