#!/usr/bin/env node
/**
 * 开卷线质量优先重构 · 文档接口契约自测（独立文件，由 check.sh 调用，不并入其他 .test.mjs）。
 * 只读：确认 dev-skills 与 cs-debug 开卷四层文档里保留唯一一份接口口径。
 * 退出码 0 = 全过。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

const selfDrive = read('dev-skills/self-drive-ob/SKILL.md')
const driver = read('dev-skills/preset-driver/SKILL.md')
const format = read('skills/cs-debug-format/SKILL.md')
const obDebug = [
  read('skills/cs-debug-obcoord/SKILL.md'),
  read('skills/cs-debug-obplan/SKILL.md'),
  read('skills/cs-debug-obwrite/SKILL.md'),
  read('skills/cs-debug-obverify/SKILL.md'),
].join('\n')

const has = (text, needle, msg) => assert.ok(text.includes(needle), msg)

let pass = 0
function t(name, fn) {
  try { fn(); console.log('  PASS ' + name); pass++ }
  catch (e) { console.error('  FAIL ' + name + ': ' + (e?.message ?? e)); process.exitCode = 1 }
}

t('O5 对账命令按用户给定接口', () => {
  has(selfDrive, 'node tools/ob-run.mjs audit --subject <科目根>', 'self-drive 缺 O5 audit 命令')
  has(driver, 'node tools/ob-run.mjs audit --subject <科目根>', 'driver 缺 O5 audit 命令')
  assert.equal(/tools\/ob-check\.mjs/.test(selfDrive), false, 'self-drive 不应把旧 ob-check 当 O5 权威')
})

t('D-obgrade 新字段按 schema 命名', () => {
  for (const f of ['receipt_out', 'baseline', 'cases', 'confirmed_blueprint']) {
    has(selfDrive, f, 'self-drive 缺 D-obgrade 字段 ' + f)
  }
  has(selfDrive, '旧成品 PDF 路径', 'baseline 未说明是 pdf 路径')
  has(selfDrive, '检索用例路径', 'cases 未说明是检索用例路径')
})

t('debug-dir 只写维护层，入口默认注入「启用debug」', () => {
  has(selfDrive, '`<队列目录>/debug.jsonl`（`--debug-dir` **只写这里**）', '四层落点未隔离 debug-dir')
  has(selfDrive, '入口默认「启用debug」', '自驱动未声明默认生产调试')
  has(driver, '`--debug-dir <dir>` **只写维护层**', 'driver 未声明 debug-dir 边界')
  has(driver, '入口默认含「启用debug」', 'driver 未声明入口默认注入')
  has(format, 'driver `--debug-dir` 只写维护侧 `<队列目录>/debug.jsonl`，不进 OB 回执', '共享格式未隔离 debug-dir')
  has(format, 'ob-run.mjs start --debug`（唯一路径', '共享格式未收敛 OB 协调唯一路径')
  const surface = format + selfDrive + driver + obDebug + read('cordis.patch.yml') + read('tools/preset-driver.mjs') + read('docs/research/开卷线-refactor.md')
  assert.equal(/--production-debug|自驱[动]?由 driver 传目录/.test(surface), false, '旧显式开关或旧注入说法残留（历史叙述归 cs-lessons，不进本扫描）')
})

t('single-sheet 明确透传', () => {
  has(driver, '`--single-sheet` **透传**给 `cs-ob-coord`', 'driver 未声明 single-sheet 透传')
  has(selfDrive, '`--single-sheet` 透传给 `cs-ob-coord`', 'self-drive 未声明 single-sheet 透传')
})

t('debug 值与临时路径落运行记录', () => {
  has(format, '<科目>/_meta/运行记录/<轮次>/debug/', '共享格式 debug 落点错误')
  has(format, '`<科目>/_meta/运行记录/tmp/`', '共享格式临时落点错误')
  has(obDebug, '<科目>/_meta/运行记录/<轮次>/debug/', 'obcoord 未改用新 debug 落点')
  assert.equal(obDebug.includes('_meta/debug/'), false, '开卷四层仍残留旧 _meta/debug/ 落点')
})

t('四层只保留独有采集信息', () => {
  const layers = [
    ['协调层独有', 'ingest', 'cs-debug-obcoord'],
    ['规划层独有', 'reviewed_blueprint', 'cs-debug-obplan'],
    ['编写层独有', '图值判据', 'cs-debug-obwrite'],
    ['复核层独有', 'repair-discard', 'cs-debug-obverify'],
  ]
  for (const [label, needle, file] of layers) {
    has(obDebug, needle, file + ' 缺独有信息：' + label)
  }
  has(format, '本文件只定义**格式与原则**', '共享格式边界丢失')
})

t('自测文件标注与 check.sh 调用点一致', () => {
  has(read('tools/ob-doc-contract.test.mjs'), '由 check.sh 调用', '未标注调用点')
})

t('cs-ob-write persona 含 G 形态与并列用表正面判据', () => {
  const yml = read('cordis.patch.yml')
  const a = yml.indexOf('- id: preset-cs-ob-write')
  const b = yml.indexOf('- id: preset-cs-ob-verify', a)
  assert.ok(a >= 0 && b > a, 'cordis.patch.yml 里找不到 cs-ob-write persona 段')
  const write = yml.slice(a, b)
  for (const needle of [
    '卡片头＝可被模糊匹配的知识点',
    '知识点名加粗内联、不独占行、不放大',
    '卡间细线',
    '卡内正文顶格、无卡内缩进、零底色',
    '概念够用就不配题',
    '`[题]`',
    '`[解]`',
    '不要 `[答]`',
    '共享同一组判别维度',
    '行=对象、列=维度、格=最小可判',
    '表优先、图次之、文字兜底',
    '灰度可辨＋省字≥占版',
    '异质概念不硬并表',
  ]) has(write, needle, 'cs-ob-write persona 缺 G/表判据：' + needle)
})

console.log('\n' + pass + ' 组文档契约通过')
