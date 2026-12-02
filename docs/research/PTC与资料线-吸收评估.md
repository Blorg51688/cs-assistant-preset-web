# PTC 与资料线 · 吸收评估（一次性调研，不参与生产加载）

> 目的：判断 DSH 自带 `ptc` 预设（程序化工具执行：`run_code` + 生成式 SDK）有哪些优点值得「资料整理线」吸收，用来提高效率与质量；并把**明确不吸收**的项连同理由记下来，防止日后反复讨论。
> 状态：2026-11-23 调研。对象＝本机 `dsh-web-app/presets/ptc.patch.yml`（`order: 2`）与 7 个包（`dsh-tool-executor-ptc` / `dsh-ptc-runtime` / `dsh-ptc-runtime-node` / `dsh-tool-executor-native` / `dsh-tool-workflow` / `dsh-workflow-ptc` / `dsh-workflow`）。**结论：不引入插件；吸收 3 条思想，其中 2 条本仓已用脚本实现。**
> 事实校正：任务给的「268 条门禁锚」现为 **272**（`bash tools/gate-survival.sh` →「272 条判据全存活」）。

## 1. 结论先行

1. **机制上唯一必须先钉死的事实：图能回到模型，但进不了程序。** `read_image` / `read_pdf` / mineru 的图块在子调用成功后变成 deferred user message（`source.kind=ptc-mode`），**程序结束后、下一步**附着；程序内只拿到 `{path, image:{attachmentId,width,height,bytes}}` 元数据。所以「看图判四维／教学取舍／跨块一致性」必须留在程序外——这条恰好与本仓「机械 vs 判断」的分工同构。
2. **收益上，PTC 相对「已落地的新流程」只剩小增量**：裁图轮与机械收尾的模型步数、10–20KB 中间 JSON、以及把登记写进程序消掉的 10 处/课对账错。782→66 次看图、656→0 手画、165→45–55min 那个大头**不归 PTC**，归「入选图驱动按需裁 + 禁手画 + 看图预算 + 看—写配对」。
3. **建议：不引入插件，吸收三条思想**——①中间值不回上下文 → 用一次性脚本承接；②机械步骤程序化、判断步骤留模型 → 分工不动；③额度用代码断言（程序自己数 `read_image` 次数）。若仍要试，只挂 `cs-res-collect` 一个预设做裁图轮 A/B，且**先让 `multitalk-audit` 认 `tool/ptc-dispatch`**，否则嵌套 `send_message` 会从多嘴账里消失。

## 2. 机制（一手：包源码与 README）

**PTC 是什么**：把「模型逐步发工具调用」换成「模型写一段程序，程序里调工具」。执行器整批接管工具面，只暴露一个 `run_code` 传输；可见工具被渲染成生成式 SDK（TS/Python），程序里的 `await tools.name(args)` 走与原生调用同一条注册表管线（`README.md:12,55,59`；`index.ts:16,51-58`；`ptc.ts:662`）。只有程序的**外层结果**（logs + JSON value）进模型历史，中间值留在执行期（`README.md:59,110`）。

> 引用简写：本节与 §3 里无包名前缀的 `README.md` / `index.ts` / `ptc.ts` / `config.ts` / `errors.ts` / `types.ts` 均指 `@deepseek-ai/dsh-tool-executor-ptc/`；`docs:` ＝ `docs/preset-family-现状与门禁清单.md`；`cs-lessons:` ＝ `skills/cs-lessons/SKILL.md`。

### 2.1 调用面：只有 `run_code` 能直接调

- `ptc` 预设只挂执行器 `dsh-tool-executor-ptc`（`ptc.patch.yml:127-128`）。执行器把**调用者可见的工具集**（`tools.schemas(exec.agent, exec.toolSet)`，`ptc.ts:662`）一次性渲染成 SDK 声明；程序里用 `await tools.name(args)` 调。
- 模型直接点名其它工具 → 被拒为 `UNKNOWN_TOOL` / `ToolNotFoundError`（`index.ts:16,40-43`；`README.md:12,59`）。prompt 里先给 `tools:ptc-only` 一条规则（`index.ts:16,36`）。
- SDK 语言跟运行时（TS / Python）；TS 是「可擦除语法」，类型注解只作提示、运行前剥掉（`README.md:101`；`ptc-runtime-node:68`）。**SDK 不做运行时参数校验**：绑定先把实参快照成无损 JSON（`jsonNormalizeArgs`，`ptc.ts:141-157`），再走 `defineTool` 的 JSON-Schema 校验（`dsh-tools/src/schema.ts:580`；`dsh-tools/README.md:34`）＋ `tools/pre-execute` 守卫/审批。非法参数是普通错误结果（程序可 `catch`），但**也计入配额**（`ptc.ts:512`）。

### 2.2 图片返回值（本问题成败关键）

- `read_image` 的成功值＝`{path, image:{attachmentId,mediaType,bytes,width,height}}`（`read-image.ts:64-103`），模型面内容是「文字信封 + image block」（`read-image.ts:200-205`）；`read_pdf` 的图同形（`dsh-pdf-mineru/lib/index.js:10500-10520`，一次最多 6 张见 `cordis.patch.yml:1343-1345`）。
- 子调用成功且 content 含 image block → 执行器 `exec.deferContext(createUserMessage({content, source:{kind:'ptc-mode'}}))`（`ptc.ts:612-617`）；deferred 并入结果的 `additionalContexts`（`dsh-tools/src/pipeline.ts:311-322`），再由 agent loop 投到 **next-step inbox**（`dsh-agent-loop/src/agent.ts:600-602`）——**程序结束后、下一步**模型才看到图。
- 程序里拿到的是 `result.value`（元数据）；**像素不进程序空间**（`ptc.ts:537-546`；`README.md:110`）。程序不能按图内容分支。
- 推论：一次程序里调多次 `read_image`，图会在程序结束后**成批**附着（提交序）——适合「一台程序裁 4–8 张 → 下一步一次判完」；不适合「看一张改一框再看」。

### 2.3 并发 / 限流 / 超限

| 项 | 一手事实 | 证据 |
|---|---|---|
| 并发 | `maxParallelSubCalls` 默认 10；只对 **parallel-safe** 调用重叠；exclusive 调用成屏障、按提交序独占；`1`＝串行 | `config.ts:16-19`；`README.md:37,109`；`ptc.ts:385-399` |
| 速率 | `maxSubCallsPerMinute` 默认 1024；**不是滚动窗口** | `config.ts:17`；`README.md:39` |
| 每程序总配额 | `floor(解决后 timeoutMs ÷ 60000 × maxSubCallsPerMinute)`；默认 Node 120s → **2048** 次 | `ptc.ts:698-699`；`README.md:39` |
| 超限行为 | 第 N+1 次**不派发**，整个程序 abort → `CODE_RUN_FAILED`；在飞子调用取消、排队放弃；**已完成副作用保留**、运行时状态丢弃 | `ptc.ts:512-516`；`errors.ts:8-24,33-40`；`README.md:39,118` |
| 运行时限流 | 运行时 `maxPendingCalls` 128；`timeoutMs` 默认 120s / 上限 600s，含等嵌套工具与审批 | `ptc-runtime-node:52-60,108` |
| 配额与 token | 改 `maxSubCallsPerMinute` 不改 prompt/schema token | `README.md:127` |

### 2.4 上下文经济

- 中间值 execution-local：seam 不流式、不落盘，会话重放也重建不了（`ptc-runtime:129-130`；`ptc-runtime-node:205`）；只有外层 `run_code` 结果进上下文，且有硬上限（`maxOutputBytes` 64MB，过限报 `output-limit`，`ptc-runtime-node:52-60,112`；`README.md:137`）。
- 本仓 `tool-result-pruner` 阈值 8192 字符（`cordis.patch.yml:1288-1291`）：外层结果被裁剪只留头尾——**程序必须返回紧凑表，不返回长文本**。

### 2.5 与外层 bash/fs 的关系

- 程序里 `await tools.bash(...)` 与直接调 bash **走同一条注册表管线**：同 policy、guard、审批、结果渲染、日志（`README.md:55,59`；`ptc.ts:597-611`）；子调用 id 形如 `<parent>:ptc:<n>`（`README.md:61`）。
- 差别：① 程序自己还能 `import node:fs` / `child_process` 直接干——只受进程文件沙箱约束，**不进 tool 事件、也可能绕开 `tool-filter` 的 DENY**（`ptc-runtime-node:70`）；② 程序进程 `process.env` 被清空（`ptc-runtime-node:128`）；③ 程序内 `cd` 不跨程序保留；④ 已完成的副作用不回滚（`README.md:39,65`）。
- 对本仓：persona 里 `${DSH_PROFILE_DIR:?}` 的命令串经 `tools.bash` 仍可用；但别在程序里直接读 env 拼路径。

### 2.6 可审计性

- 每个子调用两条 log-only 事件：`tool/ptc-dispatch-start`（真起跑时）与 `tool/ptc-dispatch`（settle，带 name/args/content/error/meta）（`types.ts:12-58`；`ptc.ts:560-573,587-593`）。`PtcDispatchLog` 只替换「写入会话的内容副本」，不改程序值（`README.md:43,59`；`ptc.ts:287-297`）。
- 与现有审计的关系：**不是替代，是冲突**。`multitalk-audit` 只读 `tool/call`（`tools/multitalk-audit.mjs:76`）；PTC 嵌套的 `send_message` 记为 `tool/ptc-dispatch`，会从多嘴账里消失。debug 盘上文件（协调/人能看）也不等于 session 事件（协调读不到）。要用就得先扩审计读事件。

### 2.7 挂载条件与两行 `disabled`

- 需要 `ctx.ptcRuntime`（node provider `dsh-ptc-runtime-node`）；执行器声明 `tools/systemPrompt/ptcRuntime` 为必需注入，缺 runtime 会阻断启动；**一个 scope 只允许一个 executor**，最近 scope 生效（`index.ts:105,112-113`；`README.md:28,41`；`dsh-tools/src/index.ts:325-336`；`tool-executor-native/README.md:28`）。
- runtime 要 `fs` / `subprocess` / `sandbox` / `sandboxPolicy`；默认 per-call 新进程、`timeoutMs 120s`/上限 `600s`、`maxOutputBytes 64MB`、`maxOldGenerationSizeMb 512`、`maxPendingCalls 128`（`ptc-runtime-node:28-60`）。
- `ptc.patch.yml:108-115` 把 `workflow-ptc` 与 `tool-workflow` 显式 `disabled: true`：它们是「用 JS 脚本编排子代理」的引擎/工具（`workflow-ptc:12`；`tool-workflow:12,28`），一个 context 只允许一个 workflow engine（`workflow:71`），工具 schema 固定成本大（`tool-workflow:143`）。**对照**：`standard.patch.yml:111-116` 这两行是**启用**的——所以「关掉」是 `ptc` 预设自己的取舍，不是引擎硬限制。**事实**＝预设置这两行关；**推论**＝PTC 只给「程序调工具」，不默认给「程序编排代理」。
- 对照 `standard` / `minimal`：两者都不挂 executor 行；根层 `dsh-base/cordis.patch.yml:519-524` 挂 `tool-executor-native`（启用）与 `tool-executor-ptc`（根层 `disabled: true`）。`ptc` 的做法是在**预设 scope** 挂 `tool-executor-ptc`，用「最近 scope 生效」覆盖默认（`dsh-tools/src/index.ts:325-336`；`tool-executor-native/README.md:28`）。

### 2.8 边界速记（一句话版）

1. 只有 `run_code` 可直接调，其它工具都必须在程序内调（§2.1）。
2. 图只到模型、不到程序（§2.2）——判图必须留在程序外。
3. 中间值不落盘、会话重放也重建不了；外层结果有硬上限（§2.4）。
4. 程序里 `tools.*` 与原生调用同一条管线；程序自己的 `node:*` 不走管线（§2.5）。
5. 一个 scope 只允许一个 executor；脚本编排子代理的两行在预设里关着（§2.7）。

## 3. 吸收矩阵

| 环节 | 现状痛点（证据） | PTC 能给什么 | 落地成本 | 建议 |
|---|---|---|---|---|
| 采集·文本轮（`read_pdf` 抽卡） | 540 页靠模型读文本；卡是判断产物（`cordis.patch.yml:1192-1194`） | 近零：中间文本虽不回上下文，模型也读不到 → 无法判断 | — | **不吸收** |
| 采集·裁图轮（`pdf-figure`/`ppt-crop`→trim→回填） | 旧流程一区 280 次手画、单图看 56 次；79 裁→33 用；一跑里 2 张登记不存在、8 张切了没登记（`cs-lessons:1318,1323`） | 一台程序按 `F5-fig` 派单循环：裁→读 JSON bbox→trim→写回填表→返回紧凑表；bbox 由构造来自工具 JSON；中间 JSON 不进上下文；失败即停、已裁文件留存可幂等重跑 | 每预设 2 行插件（runtime-node + executor-ptc）+ 重启；1 段 persona（何时用/禁手画/预算）+ 1 个配方技能；`collect-audit` 补「程序返回的登记表 vs 盘上 PNG」；**验收**＝单区裁图轮步数/墙钟、`collect-audit --crop` FAIL=0、登记错 0 | **待定**（先脚本，见 §6） |
| 采集·判四维图 | 四维判必须人看（`cs-lessons:1108`；`docs:96`） | 图**不进程序**；只能批量回传到下一步 | — | **不吸收**（PTC 无此能力） |
| 采集·看图预算 | 软 4/硬 10 靠纪律（`cordis.patch.yml:1226`；复核 ≤3，`docs:100`） | 程序自数调用次数，超额即停并返回「哪张到顶」——预算变代码断言 | 需把 `read_image` 包进配方；**验收**＝同一图第 11 次必被程序拒绝 | **吸收（思想）** |
| 采集·收尾（`collect-audit`+`emit`+`check`） | 3 条命令 + 空跑一次防漏 `--out`（`cordis.patch.yml:1233-1239`） | 一台程序跑完三条、校验 exit、只返回路径与计数；失败带 stderr | 与上行同一配方；**验收**＝emit 后 `check` PASS、路径在盘 | **待定**（脚本已能做） |
| 统合·贴图步（cp+`test -s`+INDEX+归一） | 逐行 cp、缺文件才等（`cordis.patch.yml:1434-1437`） | 一台程序批量 cp/缩放/写 INDEX，返回缺文件清单 | 低；但 synth 是判断角色，为一步机械动作写程序不划算 | **不吸收**（写脚本更便宜） |
| 统合/协调·机械对账 | `scope-audit`/sha/`crosscheck`/`collect-audit` 已是命令（`docs:66,108`） | 一台程序串起来返回一行结论 | 低收益；协调是 root，步数不是瓶颈 | **不吸收** |
| 审计 / debug | multitalk 读 `tool/call`；debug 写盘给协调看（`docs:125`） | 子调用事件可重建「谁调了什么」 | 需改 `multitalk-audit` 读 `ptc-dispatch`；否则嵌套 `send_message` 失明 | **不吸收**（当前冲突） |
| 子代理编排（workflow） | 派发＝一行路径＋回执＋`wait_agent`（`docs:53,93`） | workflow 脚本扇出子代理 | 与回执/唤醒纪律冲突；`ptc` 预设自己 `disabled` | **不吸收** |

## 4. 明确不吸收（带理由）

| 项 | 理由 |
|---|---|
| 整包引入 PTC 到资料线四层 | 每预设 2 行插件 + 重启 + persona/技能 + 测试；收益见 §5 只有小增量；SDK 文本换工具 schema 并不普遍省 token（`README.md:123`） |
| `workflow-ptc` / `tool-workflow`（脚本编排子代理） | 与「派发消息只有一行路径」「回执 emit」「合成层留回合等下级」冲突（`docs:53,93`）；`ptc` 预设自己把它们关掉（`ptc.patch.yml:108-115`）；schema 固定成本大（`tool-workflow:143`） |
| 把 `read_pdf` 文本塞进程序「提纯」 | 文本只有模型能判断；放进程序后模型看不到，等于把判断交给代码——四维判、取舍、缝合都会失真 |
| 用 PTC 替代回执/审计 | 回执有 schema＋指令防火墙（`schemas.mjs:264-274`）＋收口按 `created_at` 抓手写（`docs:106`），比 session 事件更硬、且跨代理可读；PTC 事件协调读不到 |
| 程序里直接 `node:fs` / `child_process` 裁图 | 绕开注册表日志与 `tool-filter`，只受 OS sandbox 约束（`ptc-runtime-node:70`）；手画 `-crop` 正是要禁的（`cordis.patch.yml:1225`） |
| 用 PTC 做并发读页 | `read_pdf` 已是服务端解析＋缓存，模型仍要读文本；并发不减少阅读量 |
| 把「软 4/硬 10」改成 PTC 的 1024/分钟配额 | 两者不是一回事：配额数的是调用，预算数的是**同一张图**的看法；看图次数不因配额下降 |

## 5. 收益估算（本仓实测数字）

**归因先分清**（`cs-lessons:1316,1318,1323,1328,1329`）：

| 指标 | 旧流程（计算机网络） | 新流程目标 | 谁带来的 |
|---|---|---|---|
| 看裁图 | 782 次（全课；R5 一区占 290/16 图，单图最多 56 次） | ~66（33×2） | 入选图驱动 + 软 4/硬 10 + 看—写配对 |
| 手画 `magick -crop` | 656 次（R5 280） | 0 | 禁手画 + `bbox=` 必须照抄工具 JSON（`cordis.patch.yml:1225,1228`；`collect-audit:164-166`） |
| 实裁 | 79 张（候选 80） | 33 张 | 裁图推迟到入选图之后 |
| R5 单区墙钟 | 165 min（看图 63%、bash 31%） | 45–55 min | 以上三条的和 |

**PTC 可计的增量**（估算；假设 4 块/课、每块 4–8 图、20–40s/模型步）：

1. 裁图轮：程序融合「裁→验→回填」，每块省 2–5 步 → **8–20 步/课 ≈ 3–13 min**。
2. 中间 JSON：33 页 × ~0.4KB ≈ **13KB ≈ 3–4k tokens** 不进上下文。
3. 登记对账：程序边裁边写映射，消掉实测的 **2＋8＝10 处/课**登记错（脚本同样可得）。

**结论**：每课 3–13 min 摊到 5–7 个采集区约 **0.5–3 min/区**，即单区目标（45–55min）的 **1–6%**（几个百分点），其中第 3 条还是脚本能拿的。引入成本（2 行/预设、重启、persona＋技能、测试、272 条门禁锚的措辞风险）大于收益，**性价比不成立**。回头看条件：裁图量再翻倍（如 33→80 张/课），或需要「程序内条件重裁」的融合时再评估。

## 6. 落地结论（2026-11-23 更新：已按试点执行）

本节原写「先脚本、别装插件」。收工评估后按用户裁定改为**试点**，已完成：

1. **探针先跑**（`dsh --profile headless --patch` 打开 base 的 `tool-executor-ptc`，跑一次 `run_code` 内 `tools.read_image`）：程序返回值 `{keys:['path','image'], dim:[400,200]}`，**下一步**模型读出图上文字「PTC PROBE 42」——§2.2 的机制判断全部实测成立（图回模型、不进程序、程序结束后附着）。
2. **只挂 `cs-res-collect`**（其余 11 个预设继续继承 native，`dump-config` 逐预设核对过）：`ptc-runtime-node` 由 `dsh-base` 全局提供，预设侧只需一行 executor。
3. **审计先扩**：`multitalk-audit` 事件集从 `{tool/call}` 扩为 `{tool/call, tool/ptc-dispatch}`，否则嵌套 `send_message` 从多嘴账里整段消失（已加 `check.sh` 断言）。
4. **persona 只改裁图轮**：一台程序裁→读 bbox→trim→登记，只 return 紧凑表；图不进程序所以「只裁不看」，判四维在程序外。
5. `preset-lint` 加规则 ④（同预设不得挂两个 `tool-executor-*`）。

**§5 的收益估算因此下调**：本轮实测 107 次手画全落 `/tmp`（最终图 0 张来自手画），PTC 拿不到「裁图登记错」那 10 处/课的大头，只剩「中间 JSON 不回上下文」这一项。**试点的真正价值是拿到一份对照数据**，而不是预期提速。

---

## 6b. 若试点回退：更便宜的替代

- **只借「中间值不回上下文」的思想**：写一个 `tools/crop-batch.mjs`（或给 `pdf-figure` 加 `--from-receipt`）：读 `F5-fig` 派单 → 逐图调 `pdf-figure`/`ppt-crop` → 只许用返回 JSON 的 bbox → 两式 trim → 输出一张「图号｜文件｜bbox｜尺寸｜失败原因」的紧凑表，模型只读这张表。
- **预算变断言**：脚本里数每图调用次数，第 11 次拒绝；表里直接给 `图质` 待填位。
- **登记即产出**：脚本写回填行（`文件=`/`bbox=`），`collect-audit --crop` 只做「表 vs 盘」对账——从「人记」变「程序记」。
- **不动的东西**：四维判、选图、教学取舍、跨块一致性仍归模型；persona 现有判据一条不减。

**若仍要试点 PTC（最小、可回退）**：只挂 `cs-res-collect`；先让 `multitalk-audit` 认 `tool/ptc-dispatch`；persona 加一条「裁图轮可用一次 `run_code`，只许 `tools.bash` 调 `pdf-figure`/`ppt-crop`/两式 trim，禁 `node:fs` 直裁」；配方技能写 3 个模板。验收四项：裁图轮模型步数、裁图轮墙钟、`collect-audit --crop` FAIL=0、登记表双向一致；外加一次真实 `run_code`+`read_image` 确认图确实回到下一步（`pipeline.ts:311-322` 只保 accepted 结果的 deferred 上下文，`post-execute` 钩子若替换 content 可能把图换掉）。回退＝删 2 行插件＋那段 persona。

## 7. 一手来源清单

**DSH 侧**
- 预设：`@deepseek-ai/dsh-web-app/presets/ptc.patch.yml`（`order: 2`、`:108-115` workflow 两行 `disabled`、`:127-128` 执行器）；对照 `standard.patch.yml` / `minimal.patch.yml`。
- `dsh-tool-executor-ptc`：`README.md`「Summary / Use this package / PTC mode / Model Experience / Known Limitations」；`src/index.ts:16,40-43,51-58,88-92,112-113`；`src/ptc.ts:141-157,287-297,385-399,506-518,537-546,560-573,587-617,662,698-699`；`src/config.ts:16-19`；`src/errors.ts:8-40`；`src/types.ts:12-67`。
- `dsh-ptc-runtime`：`README.md` L12/L32/L45/L55/L129-132（seam、一次性 `run()`、失败 kind、retained state）。
- `dsh-ptc-runtime-node`：`README.md`「Configuration / Execution and results / In-memory modes / Deadlines and cancellation / Failures / Launch and control」；`:52-60,68-72,98-100,108,112,128,136,205`。
- `dsh-tool-executor-native`：`README.md` L12/L28/L34（一个 scope 一个 executor、最近 scope 生效）。
- `dsh-tools`：`README.md:34`；`src/schema.ts:580`；`src/index.ts:325-336`（`setExecutor` 一个 scope 一个）；`src/pipeline.ts:311-322,489`。
- `dsh-agent-loop`：`src/agent.ts:600-602`（deferred 上下文进 next-step inbox）。
- `dsh-tool-fs`：`src/read-image.ts:64-103,200-205,337`（值＝元数据、content＝文字＋image block、路由必须声明 image 输入）。
- `dsh-pdf-mineru`：`lib/index.js:10500-10520`（`renderResult`＝文字＋图块）；`maxInlineImages` 见 `cordis.patch.yml:1343-1345`。
- `dsh-tool-workflow` / `dsh-workflow-ptc` / `dsh-workflow`：三份 `README.md` 的 Summary、`tool-workflow:28,49-50,143,153-157`、`workflow-ptc:28,36-47,53-61`、`workflow:71,126-130`。

**本仓侧（只读）**
- `cordis.patch.yml`：`cs-res-collect`（`:1154-1248`，重点 `1196` 图只占位、`1225` 禁手画、`1226` 预算、`1227` 看—写配对、`1228` bbox、`1233-1239` 自检与 emit）、`cs-res-synth`（`:1354-1507`，重点 `1387` 入选图、`1434-1437` 贴图步）、`cs-res-coord`（`:934-1027`，重点 `985-989` 概览/裁图轮/收口）、压缩裁剪 `:1288-1291`。
- `tools/collect-audit.mjs:13-23,129,159-172`（四轴、文本轮零 PNG、crop 的 `文件=`/`bbox=`/`图质=`/双向对账）。
- `tools/pdf-figure.mjs:8-13,229-233,245`（输出契约、`nearpage`、`--split`）；`tools/ppt-crop.mjs:1-9,118-130`。
- `tools/handoff.mjs:36-58,59-91`（批量 emit、emit、check）；`tools/handoff/schemas.mjs:101-149`（`F5-fig`/`R5-fig`/`R1-collect`）。
- `docs/preset-family-现状与门禁清单.md:29,66,72,96,100,105,125`（采集流三段式、crosscheck、图、四维判、复核图取证上限、未核不得 PASS、multitalk）。
- `skills/cs-lessons/SKILL.md:1281-1329`（L157–L160：378 次 `read_image`／290 次看裁图／280 次手画／63% 墙钟；79 裁→33 用；782→66、656→0、165→45–55min 的目标账）。
- `tools/gate-survival.sh`（`bash` 输出「272 条判据全存活」）；`tools/multitalk-audit.mjs:76`（只读 `tool/call`）。