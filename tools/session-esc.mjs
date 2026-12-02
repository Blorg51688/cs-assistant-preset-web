// session-esc.mjs — 工作区绝对路径 ↔ DSH 会话目录名，转义的唯一真相。
//
// 会话目录把路径里的非 ASCII 转成 `~HEX`（「课程资料」→ `~8BFE~7A0B~8D44~6599`），
// 手写 `--<workspace>--` 永远匹配不到 → 机械检查恒返回 0（假清白）。
// 需要这条规则的脚本一律 import 本文件，不要再抄一份公式。
import os from 'node:os';
import path from 'node:path';

/** 工作区绝对路径 → 会话目录名（不含 ~/.dsh/sessions/ 前缀），如 `--home-blorg-...--`。 */
export function sessionDirName(workspace) {
  const esc = path
    .resolve(workspace)
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\//g, '-')
    .replace(/[^\x00-\x7F]/g, (ch) => '~' + ch.codePointAt(0).toString(16).toUpperCase());
  return `--${esc}--`;
}

/** 工作区绝对路径 → 会话根目录绝对路径。 */
export function sessionsDirFor(workspace) {
  return path.join(os.homedir(), '.dsh', 'sessions', sessionDirName(workspace));
}
