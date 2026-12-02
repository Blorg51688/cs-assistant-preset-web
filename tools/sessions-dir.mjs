// sessions-dir.mjs — 由工作区绝对路径推出 DSH 会话根目录（唯一转义真相见 session-esc.mjs）。
//
// 为什么需要它：手写 `--<workspace>--` 匹配不到中文转义名，机械检查会恒返回 0（假清白）。
//
// 用法：
//   node tools/sessions-dir.mjs <工作区绝对路径>
//   → /home/<user>/.dsh/sessions/--home-<user>-dsh-workspaces-~XXXX--/
import fs from 'node:fs';
import { sessionsDirFor } from './session-esc.mjs';

const ws = process.argv[2];
if (!ws) {
  console.error('用法: node tools/sessions-dir.mjs <工作区绝对路径>');
  process.exit(2);
}
const dir = sessionsDirFor(ws);
if (!fs.existsSync(dir)) {
  console.error(`会话目录不存在: ${dir}`);
  console.error('（该工作区可能还没跑过会话，或路径不是绝对路径）');
  process.exit(1);
}
process.stdout.write(dir);
