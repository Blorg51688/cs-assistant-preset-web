# cs-assistant-preset-web

计科助手（Web 版）预设族的 **DSH 插件包**：四级作业线、资料整理线、开卷线三套并行生产流程，外加一条开发维护线。
一个包内含 **19 个 agent 预设**（persona）、每条线的校验工具（`tools/`）、生产技能（`skills/`）、
开发专属技能（`dev-skills/`，含 `cs-dev-line-{hw,res,ob,dev}` 四份线别 skill）与门禁校验（`tools/check.sh`）。

> 这些预设按「学习过程中的真实作业/课程资料」设计：作业线从网页作业解析 → 协调 → 工人解题 → 复核；
> 资料线从课件 PDF 采集 → 统合教学化重构 → 复核；开卷线从科目资料规划 → 编写 → 复核 → 装配成品 PDF。
> 判据都来自真实翻车，逐条记在 `skills/cs-lessons/SKILL.md`（正文按线分片在 `skills/cs-lessons/entries/`）。

> **本仓库是发布仓，只供下载使用**：不是开发环境，也不承担工单/协作跟踪；开发与票面在维护工作区进行。

## 安装

要求 DSH `>= 0.2.2-rc.1`（`engines.dsh`）。DSH 的插件由 profile 挂载，本包以本地路径或 git 源接入：

```bash
# 1) 放进 profile 的 node_modules（与 @local 作用域同名即可）
git clone <this-repo> ~/.dsh/profiles/web/node_modules/@local/dsh-cs-assistant-preset-web

# 2) 在 profile 的 bundle 列表里加一条（路径以你的 profile 为准）
#    ~/.dsh/profiles/web/package.json  →  dsh.profile.bundles 追加 @local/dsh-cs-assistant-preset-web

# 3) 重启 dsh web，确认 preset 已加载
dsh --profile web --dump-config | grep cs-res-coord
```

挂载后 **19 个预设**出现在预设选择器里（order 20–38）。开发入口始终只有单一 `cs-dev`：
开场声明「你负责<某个线>」后，只加载通用层与该线的线别 skill，不新增按线 dev 预设。

## 需要自备的外部资源

预设里引用了一些**不在本包内**的依赖，按需装：

| 依赖 | 用途 | 说明 |
|---|---|---|
| `js-yaml` | 本包工具链（`tools/*.mjs`、`check.sh`） | 一般随 DSH 自带；缺失时工具按 `DSH_ROOT` / `~/.npm-global/...` 兜底 |
| `dsh-office-tools` / `dsh-pdf-mineru` | 预设 `plugins:` 显式挂载 | 默认不进全局 bundles，需自行安装 |
| `archify` 技能包 | `cs-dev` 的结构图渲染 | **路径按你的安装位置改**：`cordis.patch.yml` 里 `bundledSkillDir`，本机原值为 profile 下 `@tt-a1i/archify-dsh/skills` |
| 学习通/超星账号与浏览器扩展 | 作业线填答 | `fill-bridge/` 与 `cs-chaoxing-fill` 需要本地端点 + 油猴脚本 |

## 预设一览（19 个，order 20–38）

| 线路 | 入口 | 内部角色 |
|---|---|---|
| 作业线 | `cs-hw-parse`(20) | `cs-hw-coord`(24) → `cs-hw-worker`(25) / `cs-hw-verify`(26) |
| 资料线 | `cs-res-coord`(21) | `cs-res-collect`(27) / `cs-res-synth`(28) → `cs-res-verify`(29) / `cs-res-solve`(30) |
| 开卷线 | `cs-ob-coord`(22) | `cs-ob-plan`(34) / `cs-ob-write`(35) / `cs-ob-verify`(36) / `cs-ob-planverify`(38) |
| 开发 | `cs-dev`(23) | `cs-res-grade`(31) / `cs-dev-audit`(32) / `cs-hw-grade`(33) / `cs-ob-grade`(37) |

## 自检

```bash
bash tools/check.sh                        # 一键验收：YAML / 工具单测 / fixtures / 门禁存活（674 条锚点）
bash tools/check.sh --line hw|res|ob|dev   # 只跑共用核心 + 该线子集
node tools/preset-driver.mjs freshness     # 零模型调用：验证运行中的 dsh 加载的预设就是磁盘上的
```

`tools/check.sh` 里的部分断言依赖本机工作区（`~/dsh-workspaces/...`）的夹具；在别的机器上跑，
失败项多半是「找不到工作区」而不是规则问题——见 `docs/preset-family-现状与门禁清单.md`。

## 目录

```
cordis.patch.yml     预设与 persona（唯一入口，dsh.bundle.patch 指向它）
filters/tool-filter.mjs   按预设裁剪工具（DENY / BROWSER 分级）
skills/              生产技能（各角色按需加载；cs-lessons 是事故档案，正文按线分片）
dev-skills/          仅 cs-dev 使用的开发技能（含四份线别 skill）
tools/               校验与驱动（check.sh / preset-driver / product-lint / receipt-crosscheck …）
docs/                门禁清单与交接回执规范
```

## 许可

未声明。转载/复用前请联系仓库作者。
