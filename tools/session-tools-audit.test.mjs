#!/usr/bin/env node
/**
 * session-tools-audit 的单测。不联网、不调模型，只用固定 fixture 断言判定逻辑。
 *
 * 覆盖：声明与运行时一致 → PASS；不一致 → FAIL（退出码 1）；非 cs 预设 → 跳过；
 * 无模型回合 → SKIP。E1 的回归就锁在这四条上：以后谁把 toolName/agentPreset 弄丢，
 * 或委派行没真正注册，跑这个测试 + 一次真实会话审计就会红。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { symlinkSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const run = () => spawnSync(process.execPath, [join(here, 'session-tools-audit.mjs'), '--fixtures', join(here, 'fixtures')], { encoding: 'utf8' });

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
};

const r = run();
const out = `${r.stdout}${r.stderr}`;

check('退出码为 1（存在不符）', r.status === 1, `status=${r.status}`);
check('cs-bad 被判 FAIL 且指出声明与实际', /FAIL\s+cs-bad\s+preset=cs-hw-coord.*声明 subagent_worker，实际 subagent/.test(out));
check('cs-ok 被判 PASS', /PASS\s+cs-ok\s+preset=cs-hw-coord/.test(out));
check('worker-ok 用 subagent_verify 通过', /PASS\s+worker-ok\s+preset=cs-hw-worker.*deleg=\[subagent_verify\]/.test(out));
check('非 cs 预设跳过不报错', /PASS\s+host-default.*非 cs 预设/.test(out));
check('无回合会话 SKIP', /SKIP\s+.*no-turn\.jsonl/.test(out));
check('汇总计数正确（4 可审 / 1 不符）', /4 个可审计会话，1 个与声明不符/.test(out));

// 静默假绿守卫（2026-12-19 审计 P1）：经 profile 符号链接调用时，isMain 为 false →
// main() 不执行 → exit 0 且零输出。公共 isMain 用 realpath 兜底后链接调用须照常审计。
{
  const dir = mkdtempSync(join(tmpdir(), 'sta-link-'));
  const link = join(dir, 'session-tools-audit.mjs');
  try {
    symlinkSync(join(here, 'session-tools-audit.mjs'), link);
    const lr = spawnSync(process.execPath, [link, '--fixtures', join(here, 'fixtures')], { encoding: 'utf8' });
    const lout = `${lr.stdout}${lr.stderr}`;
    check('符号链接调用仍执行主流程（静默假绿守卫）', lr.status === 1 && /cs-bad/.test(lout), `status=${lr.status}, out=${lout.slice(0, 120)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\nsession-tools-audit: ${pass}/${pass + fail} assertions passed`);
process.exit(fail === 0 ? 0 : 1);
