// 开卷线「黑白可打印性」判据：识别**灰度化后必然糊掉**的图，供采集/图值判据提前剔除。
// 判据＝大面积高饱和色块（`saturation>0.6` 掩膜经 `Open Disk:5` 去细线后残留占比 ≥ 0.06）。
// 只认面积不认颜色：任何成块彩底压暗字都是同一问题。校准样本与翻车经过见 cs-lessons L268。
// 已知边界：本判据只看「有没有成块彩底」，不辨字色——深底**白字**可读却会被判废（宁可误杀，
// 交人工复核放行）；morphology 缺失等工具能力问题一律放行并写进 reason，不静默吞。
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const BIG_COLOR_BLOCK_LIMIT = 0.06;

/**
 * 测一张图的「大面积高饱和色块占比」。
 * @returns {{ok: boolean, coloredFrac: number|null, bigBlockFrac: number|null, reason: string}}
 *   ok=false 表示图不可灰度打印（应在采集/图值判据处剔除）。
 */
export function checkPrintable(abs) {
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    return { ok: false, coloredFrac: null, bigBlockFrac: null, reason: '图不存在或不是文件' };
  }
  let dir = null;
  try {
    dir = mkdtempSync(join(tmpdir(), 'ob-print-'));
    const mask = join(dir, 'mask.png');
    const exec = (args, opts = {}) => execFileSync('magick', args,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, ...opts });
    // 高饱和掩膜（[0] 只取首帧，多帧 GIF 同 grayImage 口径）
    exec([abs + '[0]', '-fx', '(saturation>0.6)?1:0', '-threshold', '50%', mask]);
    // 掩膜必须是**二值图**（只 1–2 种颜色，%k 为整数）。不满足就说明这个 magick 不支持
    // -fx/形态学（测试桩、精简版 ImageMagick），判据不可信——放行交人工看图，不误杀不阻塞。
    const coloredFrac = Number(exec([mask, '-format', '%[fx:mean]', 'info:']).trim());
    const uniqRaw = exec([mask, '-format', '%k', 'info:']).trim();
    const uniq = Number(uniqRaw);
    if (!Number.isFinite(coloredFrac) || !/^\d+$/.test(uniqRaw) || uniq > 2) {
      return { ok: true, coloredFrac: null, bigBlockFrac: null,
        reason: '掩膜非二值（magick 不支持 -fx 或为测试桩），不拦，交人工看图' };
    }
    // 开运算去掉细线/小点，只留成块彩底
    const bigBlockFrac = Number(exec([mask, '-morphology', 'Open', 'Disk:5', '-threshold', '50%',
      '-format', '%[fx:mean]', 'info:']).trim());
    if (!Number.isFinite(bigBlockFrac)) {
      return { ok: true, coloredFrac: null, bigBlockFrac: null, reason: '测不出（不拦，交人工看图）' };
    }
    const ok = bigBlockFrac < BIG_COLOR_BLOCK_LIMIT;
    return {
      ok,
      coloredFrac: Number.isFinite(coloredFrac) ? coloredFrac : null,
      bigBlockFrac,
      reason: ok
        ? `大面积彩底 ${(bigBlockFrac * 100).toFixed(1)}%（<${BIG_COLOR_BLOCK_LIMIT * 100}%，可灰度打印）`
        : `大面积彩底 ${(bigBlockFrac * 100).toFixed(1)}%（≥${BIG_COLOR_BLOCK_LIMIT * 100}%，灰度后底与字亮度重合、必然糊掉——剔除，改用文字/表格/速描）`,
    };
  } catch (e) {
    // 工具缺失/能力不足/读不出：放行（交人工看图），但**必须写明原因**——静默放行会让
    // 「检测没跑」和「图可打印」混为一谈（2026-12-21 审计 P1）。
    return { ok: true, coloredFrac: null, bigBlockFrac: null,
      reason: '检测未执行（放行交人工，不计入可打印判定）：' + ((e && e.message) || '未知') };
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

/** 批量筛：返回 {kept, rejected}，rejected 带原因供回执 gaps 记录。 */
export function filterPrintable(paths) {
  const kept = [];
  const rejected = [];
  for (const p of paths) {
    const r = checkPrintable(p);
    if (r.ok) kept.push(p);
    else rejected.push({ path: p, ...r });
  }
  return { kept, rejected };
}
