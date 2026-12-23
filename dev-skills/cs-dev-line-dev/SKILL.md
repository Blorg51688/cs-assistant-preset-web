---
name: cs-dev-line-dev
description: 开发线 dev 专属内容：清场/评估/自驱动/派责任审计的旧口令精确映射、新增线路机械注册步骤、责任审计派发落点、开发线真相源与教训分片约定。开场声明「你负责开发线」时加载，与 cs-dev 通用层合用；其它线内容不在此。
---

# cs-dev-line-dev · 开发线

> 本 skill = 通用层 + 本文件。跨线规则只在 `cs-dev` 通用 persona 与 `docs/agents/persona-maintenance.md`，本文件不复制（清单见 ⑤）。

## ① 触发落点（旧口令精确映射；旧词已停用，不是别名，不得作为触发词使用）

| 通用触发（四条之一） | 开发线落点 / 旧口令精确映射 |
|---|---|
| 「清场 <内容>」 | 旧「**清场开测 <内容>**」在开发线**无落点**：cs-dev 不跑真实作业、不替用户填答、不整理课程。收到时说明并请用户切到负责该生产线的 dev 对话；不代跑、不建基线。 |
| 「评估 <内容>」 | 旧「**收工评估 <内容>**」在开发线**无落点**：同上，转对应生产线的收工评估；本线只做自己改动的验收（`check.sh` + 针对性 fixture）。 |
| 「<线名>自驱动 <内容>；<自然语言额外要求>」 | 开发线**无自驱动队列协议**（本次变更不新增）；收到时说明本线无此协议，不建 `.self-drive/` 队列。 |
| 「派责任审计」 | 通用一次性授权（只顶本轮）；本线是责任审计的主要使用方，下洗只经审计的减法方案，派发命令见 ③。 |

本线不登记任何别名；旧口令只在上表出现一次作为历史映射。

## ② 文件结构与真相源

- 开发线：`cs-dev`(23,[开发])；开发子代理 `cs-res-grade`(31,[内部·资料成品评估])、`cs-dev-audit`(32,[内部·责任审计])、`cs-hw-grade`(33,[内部·作业成品评估])、`cs-ob-grade`(37,[内部·开卷成品评估])；委派 `subagent_resgrade / subagent_audit / subagent_hwgrade / subagent_obgrade`。**grade 角色只是开发侧评估器，不进生产链**。
- 真相源＝`cordis.patch.yml`、`dev-skills/`（本预设专属技能）、`skills/`（生产技能，`cs-lessons` 必须同改）、`filters/tool-filter.mjs`、`tools/`、`.scratch/` 票与 `docs/preset-family-现状与门禁清单.md`；判据冲突以 persona 为准（维护判据见 ⑤）。
- 本线不持有生产成品目录与基线；`order` 为全局唯一编号，取号与排序见 `docs/agents/new-line-standard.md` ①（本文件不复制）。

## ③ 线别判据与开发子代理

- **measure / self-drive**：本线无实测两阶段、无自驱动队列脚本；工具入口是 `preset-map`（结构图）、`preset-driver`（验新鲜度/跑一轮）、`preset-tools`（裁剪+加载）三个 dev-skill 与 `check.sh`。
- **收工评估（本线无落点）**：开发线不跑真实作业/课程，无收工评估；按需评成品用 ② 的 grade 子代理，发单模板取对应生产线 skill ③。
- **责任审计派发**：`subagent_audit` → `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs emit D-audit --in <facts> --out _meta/handoff/dev-to-audit-<key>.json`（`changed_files` 只是起点、**非范围上限**）；收 `R-audit`（`node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs check <kind> <path>`）后按 items 处置。**派发消息正文只有一行＝回执绝对路径**，除此之外不得有任何其它文字；各 kind 字段以 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/handoff.mjs describe <kind>` 为准，本文件不复述。
- **新增线路（加法）机械步骤**：唯一权威见 `docs/agents/new-line-standard.md`（步骤不复制；先走 deck 地图＋子票，再按①–⑧机械注册，生产交付不吸收票面流程）。

## ④ 教训写入落点

- 本线教训正文只写 `skills/cs-lessons/entries/开发线.md`，每条保留**全局唯一 L 号**与原有跨线指针；根档 `skills/cs-lessons/SKILL.md` 只留索引与真正跨线规则，不把跨线规则复制进分片。
- 追加统一走带锁追加命令 `node tools/lesson-append.mjs --line <线> --title <标题> --body <正文>`（正文长用 `--body-file <路径>`；临时夹具用 `--root` / `--lessons-dir`）：取锁 → 扫根档＋全部分片算全局 max(L) → 发 L(max+1) → 写本线分片 → 更新根档机器索引块 → 释放锁，改前按扁平化口径备份；`node tools/check-lesson-ids.mjs` 校验全局唯一与索引↔分片 1-1，索引块见 `skills/cs-lessons/SKILL.md`。
- 分片备份按目录扁平化：`cs-lessons-entries-开发线.md.<戳>`，不写 basename 免互相覆盖。

## 更新发布包（发布同步）

**发布仓定位（只供下载使用）**：目标发布仓 `https://github.com/Blorg51688/cs-assistant-preset-web`（本地只读参考副本 `_release/cs-assistant-preset-web/`，remote `git@github.com:Blorg51688/cs-assistant-preset-web.git`）。该发布仓**只供下载使用**，**不是开发环境，也不是工单/跟踪后端**；维护工作区的本地 markdown 票、`.scratch/` 与 deck 后端一律不动，不把票面流程带进发布。

**方法（临时 clone，绝不把维护工作区变成 git 仓库）**：
1. `TMP="$(mktemp -d)"`；在线时 `git clone https://github.com/Blorg51688/cs-assistant-preset-web.git "$TMP/repo"`；离线时从只读副本 `cp -a _release/cs-assistant-preset-web "$TMP/repo"`（不得改写 `_release/`）。
2. 只从本地维护包 `cs-assistant-preset-web/` 同步可发布预设资产：`cordis.patch.yml`、`skills/`、`dev-skills/`、`tools/`、`filters/`、`docs/` 的可发布子集（如 `docs/handoff-receipts.md`、`docs/preset-family-现状与门禁清单.md`）。
3. 所有 `git` 操作只在 `$TMP/repo` 内进行；维护工作区保持非 git 目录，**绝不把维护工作区变成 git 仓库**（不 `git init`、不建 `.git/`、不在此提交或推送）。完成后清理 `$TMP`。

**排除集（发布仓 .gitignore + 本地备份/锁/缓存与过程排除）**：
- 沿用发布仓既有 `.gitignore` 的 8 条规则（只读，不改写）：`node_modules/`、`_backup/`、`.scratch/`、`_meta/`、`.dsh-*/`、`human-docs/`、`*.log`、`raw-docs/`。
- 本地追加备份/锁/缓存与过程排除 14 条：`.self-drive/`、`package-lock.json`、`*.lock`、`.append.lock`、`_run/`、`.baselines/`、`*.bak`、`.git/`、`_meta/handoff/`、`.scratch/alignment/`、`.scratch/handoff/`、`docs/research/`、`docs/plans/`、`package.json`（仓库独有的发布清单保留、不覆盖）。
- 明确不发布：本地 markdown 票与 `.scratch/`（含 spec/issues/backup/alignment/handoff）、deck 后端与对齐笔记、交接回执（`_meta/handoff/`、`.scratch/handoff/`）、开发线交接笔记、研究笔记（`docs/research/`）、本地计划与过程产物（`docs/plans/`、`_run/`、`.baselines/`、`.self-drive/`、锁与缓存）。

**仓库独有文件保留**：`README.md`、`.gitignore`、`.git/` 以及仓库独有的 `package.json` 必须**保留**，绝不因同步误删或被本地副本覆盖；只替换/新增可发布预设资产。

**Dry-run、用户确认与静态自检**：先用清单比对与 `git -C "$TMP/repo" status --short` / `add -A --dry-run` 列出待同步的新增/改动/删除，逐项核对排除集与仓库独有文件未被触碰，**经用户明确确认后**才在 `$TMP/repo` 内提交并推送；未确认不提交、不推送。静态自检命令 `node tools/check-release-sync.mjs`（无网络、无 git push，exit 0/1）；验收脚本只做静态断言，不真推送。

## ⑤ 共用层规则指针

- 跨线规则只在 `cs-dev` 通用 persona（`cordis.patch.yml`）与 `docs/agents/persona-maintenance.md`：结构性改动先问一轮、仓库地图、当前主结构、工具管理、变更纪律、沟通、下洗要点、何时派开发子代理、三层跨线边界。**本 skill 不复制**；术语见 `GLOSSARY.md`（负责线 / 线别 skill / 顺手处置）。
