/**
 * 开卷线 CLI 参数解析（ob-run.mjs 的入口层，抽成纯函数供单测直接调）。
 *
 * 无值布尔 flag 必须登记进 OB_FLAGS：漏一个就会把它的下一参数当值吃掉，静默改判
 * （2026-12-17 --auto 吃掉 --columns 值；2026-12-19 审计抓到 --no-figures 同类漏网）。
 * 新增无值 flag 时只改这里，USAGE 与本表必须同步；单测断言 USAGE 里每个无值 flag 都在表内。
 */

// 与 ob-run.mjs 的 USAGE 对齐：USAGE 中的 [--auto] [--single-sheet] [--no-figures] [--debug] 都在此。
export const OB_FLAGS = new Set(['--single-sheet', '--debug', '--auto', '--no-figures'])

export function parseObArgs(rest) {
  const o = { note: [], outline: [] }
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i]
    if (k === '--note' || k === '--outline') o[k.slice(2)].push(rest[++i])
    else if (OB_FLAGS.has(k)) o[k.slice(2)] = true
    else o[k.replace(/^--/, '')] = rest[++i]
  }
  return o
}
