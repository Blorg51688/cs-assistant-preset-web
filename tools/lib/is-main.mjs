import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 判定当前模块是否被直接执行（而非 import 当库用）。
 *
 * 经 ${DSH_PROFILE_DIR}/node_modules/... 符号链接调用时，argv[1] 是链接路径、
 * import.meta.url 是真实路径，直接比二者恒 false → 全部分发跳过、静默 exit 0（假绿）。
 * 先比解析路径，再用 realpath 兜底兼容链接调用；任一路径不存在即判非主调用。
 * 两个工具（preset-driver / session-tools-audit）共用这一处判据，避免副本各自漂移。
 */
export function isMain(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false
  const self = fileURLToPath(metaUrl)
  if (path.resolve(argv1) === self) return true
  try { return fs.realpathSync(argv1) === fs.realpathSync(self) } catch { return false }
}
