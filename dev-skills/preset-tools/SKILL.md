---
name: preset-tools
description: 计科助手预设族「工具裁剪与加载」的操作法（供 cs-dev 开发新/改预设时用）：怎么辨层（某工具家族在 Host 继承层还是预设层）、怎么写 tool-filter 的 DENY/BROWSER、怎么给预设挂 office/mineru/archify、怎么改测试与 preset-map、怎么验收与重启。当要给某个 cs 预设增删工具、或新开一条 cs 线路要配工具集时加载。
---

# preset-tools（工具裁剪与加载）

操作法技能。**硬判据已在 cs-dev persona「工具管理」段**（辨层法 / 验证盲区 / 测试样本三条）；本技能是它们的展开步骤。忘加载就按 persona 判据做，不许降质。

## 何时用
- 给某 cs 预设增/删工具；或新开一条 cs 线路要配工具集。
- 只改 persona / skill / docs、不碰工具 → 不用。

## 0. 先辨层（最关键，别跳）
工具注册表分层：Host(全局) / 预设(`plugins:`) / agent 自身层，`view(scope)` 合并三层。预设 `plugins:` **删不掉** Host 层工具，只能靠 `filters/tool-filter.mjs` 的 DENY/BROWSER 裁；反向，全局已 `disabled` 的特征插件**不显式挂就拿不到**。

判断某家族现在在哪一层——**三源对账**：
1. `node -e 'console.log(require("/home/blorg/.dsh/profiles/web/package.json").dsh.profile.bundles)'` 看当前加载的 bundle。
2. 读对应 bundle 的 patch：`web-app` 把所有 `tool-*` 全局 `disabled:true`；`@local/dsh-standard-2-preset` 的 patch 是 office/mineru 的挂载模板。
3. 用真实会话工具清单 / `dsh --profile web --dump-config` 复核实际可见。

> **别拿旧 DENY 表当「哪些还在全局层」的依据。** 撤全局的家族其 DENY 是「挡空气」，应删，不是保留。

当前（2026-11）事实：继承层只剩 `deck_ / session_ / terminal_ / anysearch_ / suggest_next_steps / browser_`（+ 范围外 `acp_/compress/decompress/search_context/working_directory`）。office / mineru(word_/excel_/ppt_/read_pdf/async_parse_pdf) / web / workflow / schedule_ / plugin_manager / jobs / present 均为预设层。

## 1. 裁剪：写 DENY / BROWSER
- `filters/tool-filter.mjs`：`DENY['cs-预设'] = { prefixes:[...], exact:[...] }`，**只写继承层工具名**（写预设层名字 → `restrict` 抛 `unknown global tool`）。
- 只禁「该预设流程永远碰不到」的家族；存疑不禁（宁可多留一个，也别让 agent 拿到 UNKNOWN_TOOL）。
- browser 三集合：`BROWSER_DENY_PRESETS`（禁写读）/`BROWSER_READONLY_PRESETS`（只读）/`BROWSER_READ_KEEP`；除明确要求外别动只读/保留语义。
- 某家族全局 `disabled` → 删它的 DENY 条目（挡空气）。

## 2. 加载：给预设挂插件
- **依据该预设 persona / 其 skill 是否真用到**再挂（例：只有 persona 提「交文档」才挂 office；只有提 `read_pdf`/`async_parse_pdf` 才挂 mineru）。别凭旧习惯。
- 挂载块（10 空格缩进，放该预设 `plugins:` 数组内、compaction group 之后作兄弟）：
  - office：`- id: dsh-office-tools` / `name: dsh-office-tools` / `config: { enablePptTools: false }`
  - mineru：`- id: dsh-pdf-mineru` / `name: dsh-pdf-mineru` / config **逐字节照 `@local/dsh-standard-2-preset` 的 dsh-pdf-mineru 段**（storage / schemaVersion:3 / activeProvider: mp_official / 3 providers / defaults / retry / polling / output）。
  - archify：`@deepseek-ai/dsh-skill-filesystem` + `providerName: archify-plugin` + `bundledSkillDir` 绝对路径。
- **必填 config（易漏）**：挂插件必须照 `@local/dsh-standard-2-preset` 写全 config，别只写 `name`。尤其 `tool-todo` **必带 `config: { allowParallelInProgress: true }`**（schemastery 必填布尔，漏了 → 预设「加载失败」）。此类插件 schema 错 `dump-config` **不报**，重启后开预设界面才现形。
- **browser 例外**：全局唯一，任何预设都别再挂 `dsh-browser-firefox`（重复挂载报错）。
- 插入锚点：预设内有多个 group 时，按「该预设范围里最后一个 `tailChars: 1024` 之后、10 空格同级」插入最稳（可用脚本按 preset id 定位区间）。

## 3. 同步测试（否则假绿）
- `filters/tool-filter.test.mjs`：HOST 样本**只放真实继承层工具名**（放预设层名会抛 `unknown global tool` 或假绿）；新预设 → 加场景 + DENY/BROWSER 断言；末尾 `N/N` 计数更新。
- 防回潮：现有场景 18 是回归守卫（DEAD 家族：ppt/word/excel/read_pdf/web/workflow/schedule/plugin_manager/present/job/subagent 不得出现在 DENY）。
- 加预设后跑 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/preset-lint.mjs`（modelDiscovery / toolName / order 唯一）。

## 4. preset-map 结构图
- 结构图由 `dev-skills/preset-map` 技能产出（两版 rich/simple）。改完结构后按该 SKILL 重写 candidate 并 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/preset-map.mjs render …` 重出；`tools/preset-map.mjs` 只给 facts+渲染+注入，布局在 candidate 里。

## 5. 验收 + 生效
- `bash tools/check.sh` 全绿（yaml / tool-filter / session-tools-audit / dump / skill / preset-lint）。
- `dsh --profile web --dump-config` 看新挂载合成落点。
- **验证盲区**：`dump-config` exit=0 **不 import 插件**，config schema 对不对它不报（所以 office/mineru config 逐字节照 standard-2）；真伪靠重启后 `node ${DSH_PROFILE_DIR:?}/node_modules/@local/dsh-cs-assistant-preset-web/tools/session-tools-audit.mjs --latest` 对账「声明 vs 实际注册」。
- **重启**：改 persona / tool-filter / 预设插件行需重启 `dsh web` 才在 production 加载；skills / docs 热加载。

## 常见坑（2026-11 实战）
1. 旧 DENY 128 条里大量挡空气 → 只留仍在继承层的 6 类。
2. dump 不 import 插件 → 别把「dump 绿」当「插件能加载」。
3. 测试 HOST 混入预设层名 → 假绿。
4. browser 重复挂 → 报错。
5. 漏挂 = 工具缺失（撤全局后不加载，`word_read`/`read_pdf` 就没了）。
6. 结构变动后忘记重出结构图 → `preset-map` 是**实时解析**（无登记表），但 `human-docs/` 里的两份 html 仍是旧快照。按 `dev-skills/preset-map` 重写 candidate 并 `render` 两版。

来历与判据见 `cs-lessons` L44 / L45 / L46。
