// 规划复核轮次序列（2026-12-22 用户裁定收敛口径）：r1 起、连续、≤3、无重复。
// 纯函数、无 I/O：生产 checkPlan 与 sim-ob-audit S2 共用一处口径，避免两处各写一套序列集合。
// 早 pass 即停是流程口径（任一轮 pass 就停、末轮可为 r1/r2/r3），由调用方记可见提示，不在这里加硬门禁。
export function roundSequenceOK(rounds) {
  const list = Array.isArray(rounds) ? rounds : [];
  const ORDER = ['r1', 'r2', 'r3'];
  if (!list.length) return { ok: false, reason: '规划回执缺 plan_verify r1：细目表未经结构复核，不得进入编写' };
  if (list.length > 3) return { ok: false, reason: 'plan_verify 轮数超过上限 3（现有：' + list.join('→') + '）' };
  if (new Set(list).size !== list.length) return { ok: false, reason: 'plan_verify 轮次重复（现有：' + list.join('→') + '）' };
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] !== ORDER[i]) {
      return { ok: false, reason: 'plan_verify 轮次必须从 r1 连续（r2 需 r1、r3 需 r2，最多 3 轮；现有：' + list.join('→') + '）' };
    }
  }
  return { ok: true, reason: '' };
}
