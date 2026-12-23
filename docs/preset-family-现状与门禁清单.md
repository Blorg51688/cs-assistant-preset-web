# 预设族 · 现状与逐线门禁清单（项目状态文档）

> 本文所有 `node tools/…`、`bash tools/…` 命令**均以 bundle 根（`cs-assistant-preset-web/`）为 cwd**；在别的目录执行请先 `cd` 过去。

> 本文索引当前线路、责任和逐线验证入口。下洗方法见 [cs-dev 的下洗要点](../cordis.patch.yml#L94)，结构与工具面查 `cordis.patch.yml` 和 `node tools/preset-map.mjs facts`，事故由来查 [cs-lessons](../skills/cs-lessons/SKILL.md)。

## 线索引（当前）
| 线 | [用户]入口 | [内部]角色 | 权威技能 | 配套文档/测试 |
|---|---|---|---|---|
| 作业 | cs-hw-parse(20) | cs-hw-coord(24) / cs-hw-worker(25) / cs-hw-verify(26) | cs-chaoxing-fill（填入）、cs-hw-attach-fetch（网页附件取件）、cs-teach、cs-exam-run、cs-debug-* | 本文「作业线现状」、hw-lint / hw-reconcile / hw-deliver-check |
| 资料 | cs-res-coord(21) | cs-res-collect(27) / cs-res-synth(28) / cs-res-solve(30) / cs-res-verify(29) | cs-review-write（采集）、cs-review-assemble（统合）、cs-review-check（成品机检）、cs-debug-res* | 本文「资料线现状」、collect-audit / scope-audit / receipt-crosscheck |
| 开卷 | cs-ob-coord(22) | cs-ob-plan(34) / cs-ob-write(35) / cs-ob-verify(36) / cs-ob-planverify(38，规划复核) / cs-ob-grade(37，成品评估，开发线) | （装配、渲染与机检由脚本承担） | 本文「开卷线现状」、`OB-*` 回执、openbook 机检脚本 |
| 开发 | cs-dev(23) | cs-dev-audit(32，责任审计)、cs-hw-grade(33，作业成品评估)、cs-res-grade(31，资料成品评估) | preset-map、preset-tools、preset-driver、measure-hw、measure-run、self-drive-res | [预设维护](../../docs/agents/persona-maintenance.md)、[交接回执](handoff-receipts.md) |

> 现行 order 20–38：**用户入口 20–22（作业/资料/开卷）→ 开发 23 → 内部 24–38**（内部按所属入口顺序）。2026-12-12 修正过一次错位（开卷入口曾被排进内部尾段）；实际编号查 `preset-map.mjs facts`。

## 作业线现状

- **入口** `cs-hw-parse` 用 `从<来源>输出到<目标>` 触发。网页或文件作为来源与目标各自选定，四格用同一线路。解析层持有网页取题、附件清洗、稳定题号和派单判据。契约见 [来源×目标 ADR](../../docs/adr/0002-作业线来源×目标二维与文件交付.md)。
- **答案与复核**由 `cs-hw-worker` 产出一题一文件，`cs-hw-verify` 独立判内容。网页和文件目标的答案源均走 `hw-lint`，产出文件后由 `hw-deliver-check` 判成品形态。`HW-*` 字段查 `handoff describe`，跑 `hw-reconcile` 查逐题、回执和交付证据。见 [答案唯一来源 ADR](../../docs/adr/0001-作业线答案落文件-文件即真相源.md)。
- **交付**归 `cs-hw-coord`。网页走 `cs-chaoxing-fill` 填存，文件目标用 `hw-render` 渲染 PDF、`hw-deliver-check` 对交付夹与清单。生产协调用形态检查作放行门禁，`measure-hw` 在收工时针对盘上当时的文件独立取证。检查条目及级别以各工具为准。
- **成品评估**归开发收工的 `cs-hw-grade`，入口见 `measure-hw`。质量和覆盖基于交付抽查，生产复核结论仍来自复核员。

## 资料线现状

- **协调** `cs-res-coord` 负责取件、分区、采集边界、立块、派发和收口。采集复用从清场标记及产物证据判定，关卡检查在根提示「采集成果复用」「六、收口」。
- **采集** `cs-res-collect` 用 `cs-review-write` 取证。概览先到，文本完成交 `R1-collect`，入选图到齐后按 `F5-fig` 裁图。每张图的档位、图病和工具字段以采集根提示为准。裁图使用 PTC，程序内图片附件在程序结束后交回，图质判断在程序外做。
- **统合** `cs-res-synth` 使用 `cs-review-assemble` 重构，决定选材与贴图，按 `F3-solve` 派真实课件例题，并依 `F4-verify` 协议推动复核。`cs-res-solve` 返回可复算的做法。
- **复核** `cs-res-verify` 预审独立核证，按轮回读改动并判断。协调以 `receipt-crosscheck` 收口，三轮调度和未裁定流程见下文。
- **成品评估** `cs-res-grade` 由开发收工调用，按需比较基线、耗时及过程证据。评估结论供改进使用，生产结果取自复核与收口。
- **交接**见 [回执维护手册](handoff-receipts.md)。字段查 `node tools/handoff.mjs describe <kind>`。

## 开卷线现状

- **载体分层**（2026-12-20）：回执＝通讯（小 JSON）、JSON＝脚本对账真相、`tools/lib/ob-md.mjs`＝模型阅读的 md 渲染层（源摘要/单元清单/细目表/本区来源/记账/候选图，派单以 `*_doc` 字段下发）；`ob-check plan` 出机械结构嫌疑（恒 exit 0 不阻断）。判据见 `cs-lessons` L248。
- **契约零开销**（2026-12-20）：叶子查契约的**唯一入口**是 `ob-task.mjs describe <kind>`（也随读派单一起打印），契约由 `ob-schemas.mjs` 自动渲染成「你要写的 / 脚本写的」两段 + 一句语义补充，**不再手抄字段清单**。生产角色不读预设源码、不手写脚本产物（`blueprint` 等）。`HANDLERS` 与 schema 的派单 kind 双向对齐由 `handoff.test` 断言守住。由来见 `cs-lessons` L249。
- **模拟演练**（2026-12-20）：`tools/sim-ob.mjs` 造「模拟测试」科目（与真实科目同层），覆盖索引取源/信号单元/EX 原题/图候选/G0 WARN/2 分区并行；走正常自驱动口令真跑，用于结构性改动后的冒烟。由来见 `cs-lessons` L247。
- **超时归因**（2026-12-20）：`tools/sim-ob-audit.mjs` 把一轮实跑的耗时拆成**契约 / 流程 / 规模**三类，判据顺序固定（契约必须为 0 → 流程 → 只有规模类非零才准调材料），另有分支判据 S1–S4、S6（复核真回源占比只作参考、不进判据表）。防「砍材料掩盖缺陷」。由来见 `cs-lessons` L250；并行边界（宽进窄出环节不拆）见 L251。
- **规划复核**（2026-12-20；2026-12-22 用户裁定覆盖）：`cs-ob-planverify`(38) 由规划自己派出，r1 全量→r2 增量→r3 仅确认是**上限**（r1 起、轮次最多两轮修改、至多 r3），**早 pass 即停**——任一轮 pass 就收工，末轮可为 r1/r2/r3；每轮仍须真签发回执（口头回话不算、盘上文件为准），末轮 fail → `planverify-failed` 交协调重派或阻断。判据见 `cs-lessons` L246 / L256 / L261。
- **生产入口** `tools/ob-run.mjs`（2026-12-16 重构）：协调只执行 `start / next / dispatched / confirm` 给出的下一步（dispatch → 派单并登记、wake → 冷唤醒一次、confirm → 等用户、done / fail → 收口）。切片、候选图、装配、实页预算、G0/G1/G3、回执与版本核对、审计全在脚本；每轮状态在 `_meta/运行记录/current.json`，是续跑的唯一依据。
- **五个生产角色**：**协调** `cs-ob-coord` 管范围、确认、派发、恢复与交付；**规划** `cs-ob-plan` 只交一份决策稿（主题、优先级、呈现、考场动作、源、唯一主写分区、术语），分区表与切片由脚本派生；**编写** `cs-ob-write` 只读本区切片与证据，经 `ob-task.mjs --submit` 提交，出区前过装配校验，返工只交点名条目；**复核** `cs-ob-verify` 只读回源，答案逐条核对、普通条目按处抽样，交 checked / unchecked 与点名清单。手动模式先确认细目表（兼容旧 Markdown 表与 JSON），自驱动以已确认表做对照。
- **交接**走 `OB-plan`、`OB-write`、`OB-verify`、`OB-planverify` 及各自的结果回执，字段查 `node tools/handoff.mjs describe <kind>`，由 `ob-task.mjs` 统一签发与核收。返工一轮 + 定向确认回退至多两次后封顶：未收敛项带 `gaps`/`unresolved` 交付而非无成品；内容偏离（图/答案）按 `deviations` 三态对账，信号/结构类错误仍阻断。由来与判据见 `cs-lessons` L244 与 `tools/lib/ob-production.mjs`。
- **首跑代评（2026-12-12，人机交互）发现三处主改与修复落点**：①图体系缺席（全册 0 图、多处图锚悬空、U13 图作业漏检）→ 编写条目可带 figures，图作业与图承载条目必须给图（源图引用或「速描」），图锚闭合由装配机检 enforce；②文字墙（条目零分隔、加粗标题列定宽截断）→ 装配排版补条目分隔与标题列两行完整显示；③悬空内链「详见 T34」与课堂口吻残留 → 正文禁内部 T 编号内链（一律「详见〈条目标题〉」）与课堂口吻。装配草稿与终稿落 `运行记录/draft-<戳>.md`（返工 `-r1` 变体）。由来见 `cs-lessons` L211 与票 10。
- **figures 管线对账（2026-12-13，票 10 遗留①收紧）**：图占位行格式唯一口径「[图]（锚：<条目id>/<图id>）<说明>」（锚在前）；`ob-check g1` 逐行解析跳过占位行；`ob-check g3 --internal` 读装配记账按 ID 配对双向校验（占位锚⊆记账 figures、记账 figures⊆占位锚），`ob-real` 自动找 `运行记录/draft-internal*.json` 传入；single-sheet 裁剪按条目行组整体进出。复核另点同主题近似条目（机检只拦精确同文）。带图全链（装配→渲染→G1/G3）冒烟通过。由来见 `cs-lessons` L212。
- **图值判据＋debug＋HITL 决策卡（2026-12-13，手动轮实测反馈；2026-12-21 默认双列）**：图要挣到版面才配（空间/结构关系且省字 ≥ 占字），候选图经 `ob-figures.mjs` 从 ingest 导出并剔除纯黑/纯白废图；装配按 source 是否存在产真图行 `![note](file)（锚：E/F）`／速描行，`ob-render` 灰度嵌图（多帧 GIF 取首帧、产物存在才算成功）；**版面默认双列 columns=2**（`ob-run start` 显式传 `--columns 2`，科目参数显式 `columns=1` 才单栏；低层 `ob-render` 单独调用缺省 1，生产不依赖它），图在栏宽内缩放、不跨栏；协调向用户要决策走 `ask_user` 问卷（一问一决策、只给一个路径入口）；开卷线四层补 `cs-debug-ob*`（六个 OB 回执可选 `debug` 字段，空/缺省＝未启用）；freshness 不比不算过。由来见 `cs-lessons` L213；默认双列见 L263。
- **成品与基线**：权威成品是科目根 `开卷手册-YYYYMMDD-HHMM/`（戳＝收口定稿时刻，目录内只放 `开卷手册.pdf`，不手改）。基线在 `$HOME/dsh-workspaces/计科助手更新/.baselines/开卷线/<科目>/_baseline-YYYYMMDD-HHMM/`（槽名＝生成时刻，槽内直接放成品 PDF）；每科目默认**只留最近一槽**（旧槽删），自驱动队列内每份任务各自一槽（`--queue-id` 负责），只删队列起点之前的槽。基线只给维护与 `cs-ob-grade` 读，生产线不得读。
- **成品评估** `cs-ob-grade` 属开发线按需评估，不进生产链：只读运行目录与回执，按检索命中、信息密度、分级执行、打印稳定四维给 pass/fail 级结论 + P0/P1/P2；分级执行对照已确认细目表，缺已确认细目表记 N/A 并写「细目表未经人确认」。
- **自驱动**入口：`node tools/preset-driver.mjs ob-real --course <科目> [--queue-id <戳>] --route <provider/model>`（清场→B→收口判定→`ob-run audit`→归档）；O5 只认当前轮次清单：G0/G1/G3、独立复核与全部预期回执齐全才通过，input-required / 预算到点 / 运行异常直接停机不归档；G2 认生产归一化的 `s.verified`，带 `unresolved`/gaps 留痕的合规交付可放行，仍守「未核≠通过」；队列协议见 dev-skill `self-drive-ob`。首跑三份任务的迭代记录与遗留项见开卷线地图票 10（工作区、队列日志在 `计科助手更新/.self-drive/ob-firstrun-20261211-1525/`）。
- **emit≠dispatch（2026-12-13，人机交互自驱动首跑）**：协调流程第 6 步改为「同一回合内 emit 返工回执＋逐单派发」，只 emit 不派＝静默成功的失败；第 2 步 `OB-plan-result` 未 PASS 不派写（冷唤醒规划一次，再 FAIL 停在该阶段）；开卷四叶子开工 check 入站回执 FAIL 时把诊断写进回执并报缺口（plan/write→gaps、verify→unchecked），不按残缺回执行动。由来见 `cs-lessons` L216。
- **O5 证据识别与收工归档（2026-12-15，人机交互自驱动第 2 轮）**：`preset-driver` 的 G3 图账与所选草稿同戳配对并验 `items` 数组，不拿 `partitions.json` 顶数；回执按信封 `kind` 递归扫 `_meta/回执/`，平铺与 `<kind>/` 子目录都认；收工把本轮新成品复制进唯一基线槽（校验文件数＋字节、写 `.origin`、同槽复用不覆盖）。由来见 `cs-lessons` L218。
- **呈现四项（2026-12-15，用户对人机交互成品的质量观测）**：节标题行缩进、正文/表顶格；下标写 `~x~` 走 `<sub>`（字体无 Unicode 下标字形）；非 exam_action 的中英对照按教学背景删、index 禁扩多列表；真图灰度后按图分档对比拉伸（灰度均值<0.7→`5%x5%`，否则 `3%x3%` 保红字框字；用户二次裁定）。**口径：成品质量优先，不为制作成本轻易放弃易学易读**。由来见 `cs-lessons` L220。
- **题名去重与自给测试（2026-12-15，人机交互自驱动第 3 轮）**：装配 `lineOf` 剥掉 `text` 自带 `**题名**｜` 前缀再拼（编写员在 text 里重复写了题名），编写 persona 明说 text 只写正文；`preset-driver.test` 的「运行记录」用例自带临时课程目录，不依赖真实课程资料工作区。由来见 `cs-lessons` L221。
- **图只按两类入选（2026-12-15，用户裁「新闻布局不适合入选」）**：配图＝成品答案的组成部分（答案图/题面图、竞品对比、原题配图）或概念判定的唯一载体（分区/层级/空间关系）；纯教学示例（新闻截图、课堂练习素材、演示插图）一律不配图，规划/编写/复核三层同判据。`ob-figures` 分区零候选时取同文件图池兜底（`fallback:true`，docx 图全挂 u1 的实测缺口）。由来见 `cs-lessons` L223。
- **公式真渲染与图按特征定宽（2026-12-21，图像处理人工评估）**：开卷线接 KaTeX 离线渲染——行内 `$…$`、独立 `formulas[]`（装配发 `$$…$$` 行）渲成真排版（分式/矩阵/积分/多级求和），不许用裸 `^`/基线字符降级；上标兜底 `^(…)`/`^x`→`<sup>`。图不再一律铺满栏宽：`ob-render` 按非白像素占比分档定 `max-width`（稀疏~58% / 中~75% / 密集栏内 100%），`height:auto` 保长宽比不拉伸；仅图宽 ≤60% 栏宽（剩 ≥12 字流宽）才允许同条目文字绕排（`flow-root` BFC 隔离，别条不绕入），更宽居中独占。**双栏下任何内容都不跨栏**（跨栏会打断栏内先后顺序，用户硬约束）；可绕排按栏宽算剩余流 ≥45mm——单栏可绕、双栏一律不绕。由来见 `cs-lessons` L266/L267。
- **彩底黑字图入口判废（2026-12-21，图像处理人工评估）**：纯色底压黑字（如 `#FF0000` 红底黑字）灰度后底与字亮度几乎重合（76 vs 0–47），打印必糊，**像素级修补救不回来**（压白会连红色折线一起抹掉、收紧阈值啃字芯）。故渲染层不修补，改在 `ob-figures` 候选筛加 `tools/lib/ob-printable.mjs`：判据＝大面积高饱和色块（`saturation>0.6` 掩膜经 `Open Disk:5` 去细线后残留占比 ≥0.06 判废），剔出 `unprintable[]`，编写改用文字/表格/速描。由来见 `cs-lessons` L268。
- **重构首跑三处修复（2026-12-17，脚本调度首跑崩起点）**：① G0 未入选源单元降 WARN 并列出（分区 units 由主题 sources 派生，未入主题＝有意不选），分区引用不存在单元仍 FAIL；② `next()` 认 `phase=failed` 为终态、返回可读 fail，`processStage` 访问 `s.art` 前加守卫，协调 persona 明说「next 报错即停、不重复调用」，`failed` 轮可另开新轮；③ `ob-run` 布尔 flag 白名单补 `--auto`（漏登记会吃掉 `--columns` 的值致二栏静默回一栏）。定向模拟零模型覆盖失败恢复/参数解析/版本敏感性。由来见 `cs-lessons` L226。
- **脚本只出嫌疑、复核做实（2026-12-18）**：G3 字串型判据（禁入词/伪表格/课堂口吻）只出嫌疑清单交复核按「背后要防的事」做实，三态裁决（repair/discard/false-positive）皆可、只有误报要 basis；硬结构门禁保留且 g3 一次跑两用。用户裁定：脚本是复核辅具、无权终判。由来与细节见 `cs-lessons` L229。
- **门禁发现必须有修复路由（2026-12-19）**：五次零成品账=3 次脚本假红（源头修）+2 次可低成本修但发现送不到能修角色（题头截断/G1 标签）。G3 已走嫌疑三态，G1 条目级发现经 `g1ToRework()` 转返工回路（一轮，修不动才终态）；叶子可判的一致性前置。由来见 `cs-lessons` L235。
- **自驱动两科 G1 红根因（2026-12-19 图像处理/人机交互）**：图行 alt 含嵌套方括号→全仓图行正则 alt 用懒惰 `[^\n]*?`（贪婪串双图）；答案类条目须属 hasAnswer 主题→叶子层 ob-task write 提交即校、G1 口径统一 hasAnswer（needs_answer 或 full）；编写 persona 补 category 按内容判。由来见 `cs-lessons` L232。
- **直读资料线产出：note 文件索引 + md 摄取（2026-12-18，图像处理接入）**：`文件索引:` 定位最新成品，正文取 `复习资料-*/\d{2}-*.md`、原题取 `_parts/**/EX-*`（判据认 `file_id` 而非标题）、考点清单/KS/术语表作 `review_outlines`、`s.trace` 缺口清单经 `trace_gaps` 交给复核回源；无索引走旧 `_source`，无 `_parts` 降级、`.doc` 告警。由来与细节见 `cs-lessons` L228。

## 逐线安全门禁（删/改前评估后果，默认保留）
- **cs-dev 自身**：browser 可用（亲自核验各角色所见页面）、无 delegation 插件（不误改 production）、审计用只读子代理、`subagent_fork` 可用于开发编排。
- **唤醒纪律·作业线姿势**：解析层是 root → 派完 **park**；协调层/工人派完**留在回合内 `wait_agent` 收割**（`timeout_ms=1800000`），只在自身回执 emit 后结束；**解析层是清单位唯一出口**——题面转写成文字、必须保留的图只裁到 `<run>/图/`，禁把原页/原图/`资料/` 丢给下游（下游 `read_image` 只许读 `图/` 与自己的 `答案/figures/`，缺图判 `und` 不回源）；**回报只走「结算通知＋收尾文本（一行路径）」，末步不给父级发 `send_message`**——发了父级会被叫两次（消息＋结算），且收尾文本会被换成「省略」提示。资料线姿势见下文「资料线维护与回归入口」，唤醒机制见 `cs-lessons` L142/L143/L147。
- **作业线交付闸门**：网页目标只填存，协调以填存工具的写入、保存及适用的读回证据判定，框数和映射走 `hw-reconcile`；文件目标按 `hw-deliver-check` 核交付夹。事实以题号、台账、逐题答案文件和 `HW-*` 回执为准。协调负责交付与状态，工人负责最小实现和实跑，复核独立判内容。完成、部分和待人工的分流分别查对应根提示；机检见上文和一键检查。
- **资料线交付闸门**由统合自检、复核独立核证、协调全局收口组成。回执未裁定的块沿协调根提示交人工。采集只读本地，统合取卡，回源独立抽查归复核。逐项入口见下文。
- **通用判据**：删它会不会让某类错误「看起来成功」？会 → 不删（先写清后果与替代落点）。

## 资料线维护与回归入口

| 证据或故障 | 现行入口 | 维护核对 |
|---|---|---|
| 按页数装桶、边界、复用、导览与派发 | `cs-res-coord` 根提示的分区、立块及 DAG 段 | 分区和复用以协调根提示及清场标记为准，边界与图流查 `collect-audit` |
| 图号、图质与整页框 | `cs-res-collect` 根提示的裁图与图质段，`collect-audit --text/--crop` 和全课程对账 | 机械检查区分工具返回的整页字段、旧卡缺字段和仅供提示的框形状。图质冲突查 ⑥，独立抽查图与卡片声明归复核 |
| 块设计、每节考法、覆盖与取舍 | `cs-res-synth` 的块设计和产出，`scope-audit --product --design` | 查节级落点与设计考法，复核保有独立取样和取舍判断 |
| 例题、引用图与步骤图 | `cs-res-synth` 和 `cs-res-solve` 根提示，`handoff describe F3-solve`、`stepfig-audit`、`receipt-crosscheck` | 查派单、块内授权和图贴位。由来见 `cs-lessons` L131、L139 |
| 成品完整性与呈现 | `cs-res-synth` 成品规范、`cs-review-assemble` 写作技法、`cs-review-check` 规则和测试夹具 | 单块、预审、整目录的输入和时点各自核对。收口要求 HARD=0；字串型嫌疑（SUSPECT）不阻断，按规则背后意图由复核做实。由来见 `cs-lessons` L229、L230 |
| 复核派发、独立判定、最终收口 | 统合根提示「三轮上限」、复核根提示「三轮」、`receipt-crosscheck` | 检查升级触发、最后一轮与证据时效。协调采信脚本结论行。由来见 `cs-lessons` L197 |

### 常见回归入口

- `collect-audit` 收敛边界登记、候选图、裁图与落地证据；裁图自检含 ⑥ 图质↔图病一致，统合写块用 `--block <块号>` 核 ④ 未入选图号闭环与正文图片语法；④c 会话锚按课程筛 + 认 `-初界|-补采` + 取最近 emit。读图分诊＝请求页 vs 返回 `Page N` 差集页必须读图；R-grade 与 D-grade 同落工作区 `_meta/handoff/`（2026-12-19/20 下沉，见 `cs-lessons` L236、L242、L243）。`nearpage/fullpage=true` 按字段拦截，卡片缺字段报 WARN；已有字段且形状疑似时记 INFO。成品读图仍由复核在独立抽查额度内执行。
- `cs-review-check` 的规则 41 检查 `00` 与全部 Markdown 块的引用，孤文件=**HARD**。规则 46 表格行不豁免（2026-12-09）；该规则现为 SUSPECT，页码索引留过程目录。规则 40 的「待登记」同列为失真登记。**例题体例（2026-12-15 修订）**：`### 例题：…` 是目录里唯一一级，内部五模块写成独占一行的加粗标签 `**题干**/**综合思路**/**答题步骤**/**答案**/**易错**`，任何 `####`/`###` 模块标题报 SUSPECT（做实按 `check.mjs` 头部 [S23]；fixture `bad-exhead`/`good-exlabel`）。规则 49 考点清单按块标记组织时缺块＝**HARD**（2026-12-14 实测 6 块只汇总 4 块；按章节组织的清单只记 INFO）；规则 50 「见块内」字符替换残留＝**SUSPECT**（做实按 `check.mjs` 头部 [S50]；零页码只删整句、不改符号）。具体阈值与豁免查脚本及对应夹具。
- `receipt-crosscheck` 用 `R3-verify` 支撑 `R4-synth`，检查时间、版本、未核声明和最终结论；并核 SUSPECT 做实覆盖（`收口-check.txt` 的 `[Sxx]` 必须在该块 `R3-verify.suspect_disposition` 有记录，缺即未裁定）。越权引图认 `F3-solve.figures` ∪ 派单 `cards` 卡内图号（剥中文前缀），只有两边都没有才算自己找图（2026-12-14）。单轮缺内容同一的证据会标未裁定。统计值与退出码以脚本为准。
- `sim-res.mjs` 生成可复验的演练课，页位和生成参数查脚本与一键检查 11c。维护侧实测和清场入口见 `preset-driver` 与 `measure-run`。
- 唤醒纪律见各根提示和 `cs-lessons` L142/L143。常驻协调层派后可结束回合。统合是后台中间层，留在回合内收割，发出 `R4-synth` 才结束。裁图与补采由协调用回执路径唤醒采集员。
- [回执维护手册](handoff-receipts.md) 记录跨线校验和失败留痕。[多嘴计量](../skills/cs-debug-format/SKILL.md) 记录 `emit`/`send`，维护侧用 `multitalk-audit --workspace` 对账实际会话。


## 2026-11-25 自驱动与 driver 判据（新增，删改前先看这张表）


- **队列入口先验名**：`self-drive-log init` 按 `课程资料/` 下带 `_source/` 的目录校验触发语里的每个课程名，**对不上就 exit 2 且一个字不写**（不猜、不模糊匹配、不剥括号）。由来：2026-11-26 把说明拼进触发语，括号里的 `；` 切断附加要求、课程名成了不存在的串，队列项与 `course.done` 对不上。门禁：`tools/gate-survival.sh` 锚 `课程名对不上课程目录`。
- **不设墙钟预算**：收口只认「树 idle 连中两轮」；`--budget` 默认 null（仅调试可显式封顶）。墙钟截断会把「本该暴露的问题」变成废品并白烧时间（2026-11-26 实测：预算到点截断，5 块只收 2 块）。门禁：`preset-driver.mjs` 两处循环 `budgetMs == null ||`。
- **收口＝整棵会话树连续两轮都不在运行**（`collectTree` + `treeIdle`）：`session/list` 的 `running` 覆盖根 + 全部 `parentSessionId` 子孙；盘上证据（成品 / `HW-report`+`交付/`）只进机检判定，**不参与唤醒**。判据替代了旧的「成品 + 课程树静默 120s/60s」——那套对不写盘的线失效，且子代理还在跑时会被当成收口。门禁：`preset-driver.test.mjs:198`（树闭包：不串别人的树）+ `tools/gate-survival.sh` 锚 `collectTree`。
- **槽目录按课程路径分区 + `.origin` 兜底**：`slotDirFor` 决定槽目录（真实课程＝裸名 / `_run/SIM-XXXX/<课程>` / 工作区外 `_external/<名>-<8位哈希>`）；槽内 `.origin` 记产出它的课程目录，清场**只删同源槽**。门禁：`preset-driver.test.mjs:172-180`（他源槽不进删除清单、保留要出声）+ 锚 `slotDirFor`。
- **`wait.tick` 只在状态变化或心跳时记**（`tickDecision`）：在跑会话数变 / 成品数变 / 树刚 idle / 每 10 分钟心跳；改动它等于改「日志能不能回答流程问题」。门禁：`preset-driver.test.mjs:184-191`（六种情形）+ 锚 `tickDecision`。
- **agent 侧判断结论写 `item.done|fail`，不写 `course.done`**：后者是 driver 的机械记录，同名就是两个真相（2026-11-25 实测同一条日志里两条 `n=1` 的 `course.done`）。门禁：`tools/gate-survival.sh` 锚 `item.done`。

## 多嘴计量与 debug

- [cs-debug-format](../skills/cs-debug-format/SKILL.md) 定义共享日志、异常和计量。维护侧 `node tools/multitalk-audit.mjs --workspace <工作区绝对路径> --since "<YYYY-MM-DD HH:MM>"` 读实际会话，作业线 `【R2 增量复核】` 沿用技能定义的豁免，资料线确认轮传 F4/R3 回执路径。
- 复核预算、独立抽样与重跑 lint 的触发以复核根提示为准。块与整目录的验证入口见上文。

## 去强指向（2026-11-15 · 防过拟合）

多轮实测把两门课的内容写进了判据（哪几种图必须画、哪类题要重推、哪些树给骨架），换课会**静默跳过整项检查**（放跑比误杀危险：误杀会被统合顶回来，放跑没人知道）。现已改为：

| 判据 | 之前（点名） | 现在（自推导） |
|---|---|---|
| 图必须画 | `B/B+ 树、E-R、模式分解图、授权图、状态/时序` | 先列**本课**图/表清单 → 挑「图本身就是要背的结构」→ 必须有图；判据是"能否照着核对层次/指针/边界" |
| 演算题重推 | `合一/归结/Skolem/搜索/AO*/GA/闭包/无损判定` | 从 `考点清单`／教学要求页抽 A 级演算节；**确无则写「无演算类 A 级节」并列查过的节** |
| 树/图骨架 | `博弈树/搜索树/AO*解图/归结树` | 课件里有这类演算，考试就可能要自己画 |
| 表格核对 | `vlm 曾把 21 格并成 13 格` | 行列数一致、空位不得被吞（事故数字归 `cs-lessons`） |

- 维护阈值时区分引导值与硬上限，按对应角色根提示和机检脚本核对。改动门槛需重跑对应夹具。
- **不适用必须显式声明**：`N/A：<项>｜原因（列出查过的对象）`——这是把"静默跳过"变成可见的唯一通用出口。
- **`gate-survival.sh` 用 `hasnot()` 反向保护**：persona 再出现这些课程名单/事故数字直接 FAIL。

## 非 PDF 源与额外资料

- 格式归一、并区、横向信号及失败回退按 `cs-res-coord` 根提示。例题卡和源证据按 `cs-res-collect` 与 `cs-review-write`。
- 早期格式归一验证覆盖 pptx、ppt 转 PDF，两份均有 11 页和文本层。源文件直读回退未在该场景验证。


## 2026-12-16 自驱动入口路由（B 专属 `--patch`，不写 profile）

- 现象：资料线 + 开卷线并行自驱动同时零成品；入口会话 `request/header` 均是 `magpie-responses / group/gpt-6-2-sol`（用户手动线路），网关返回 502 且标「可重试」；每会话 2 turn ×5 次重试、退避 34–95s，空转约 8.4 分钟后才被树 idle 收口判 fail。
- 根因：driver 建会话只传 `agentPreset`，模型落 profile 默认；自驱动没有任何路由选择，而手动跑时人会用协调型 fast 组。
- 修法：① `tools/lib/entry-route.mjs` 默认 `magpie/group/role-fast`、解析/生成 B 专属 `--patch` overlay、读首个 `request/header` 断言；② `bootWeb()` 支持 `--patch`（dsh CLI 官方额外 patch 层，只作用于本 B）；③ `run`/`hw-file`/`res-real`/`ob-real` 加 `--route` 并在 prompt 后断言，不符即 fail；④ 不用 `session/selectModel`（内部 `saveSelection` 会写回 profile，等于替用户改手动默认）。
- 开发线在触发自驱动时**自行决定**入口路由（默认 fast，重推理换 role-reason），决策写进技能与队列日志；`profile` 默认值不再参与生产判定。
