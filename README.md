# cs-assistant-preset-web

计科助手（Web 版）预设族的 **DSH 插件包**：四级作业线 + 资料整理线两套并行流程，外加一条开发维护线。
一个包内含 13 个 agent 预设（persona）、每条线的校验工具（`tools/`）、生产技能（`skills/`）、
开发专属技能（`dev-skills/`）与门禁校验（`tools/check.sh`）。

> 这些预设按「学习过程中的真实作业/课程资料」设计：作业线从网页作业解析 → 协调 → 工人解题 → 复核；
> 资料线从课件 PDF 采集 → 统合教学化重构 → 复核。判据都来自真实翻车，逐条记在 `skills/cs-lessons/SKILL.md`。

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

挂载后 13 个预设出现在预设选择器里（order 20–32）。

## 需要自备的外部资源

预设里引用了一些**不在本包内**的依赖，按需装：

| 依赖 | 用途 | 说明 |
|---|---|---|
| `js-yaml` | 本包工具链（`tools/*.mjs`、`check.sh`） | 一般随 DSH 自带；缺失时工具按 `DSH_ROOT` / `~/.npm-global/...` 兜底 |
| `dsh-office-tools` / `dsh-pdf-mineru` | 预设 `plugins:` 显式挂载 | 默认不进全局 bundles，需自行安装 |
| `archify` 技能包 | `cs-dev` 的结构图渲染 | **路径按你的安装位置改**：`cordis.patch.yml` 里 `bundledSkillDir`，本机原值为 profile 下 `@tt-a1i/archify-dsh/skills` |
| 学习通/超星账号与浏览器扩展 | 作业线填答 | `fill-bridge/` 与 `cs-chaoxing-fill` 需要本地端点 + 油猴脚本 |

## 预设一览

| 线路 | 入口 | 内部角色 |
|---|---|---|
| 作业线 | `cs-hw-parse`(20) | `cs-hw-coord`(23) → `cs-hw-worker`(24) / `cs-hw-verify`(25) |
| 资料线 | `cs-res-coord`(21) | `cs-res-collect`(26) / `cs-res-synth`(27) → `cs-res-solve`(29) / `cs-res-verify`(28) |
| 开发 | `cs-dev`(22) | `cs-res-grade`(30) / `cs-dev-audit`(31) / `cs-hw-grade`(32) |

## 自检

```bash
bash tools/check.sh          # 一键验收：YAML / 工具单测 / fixtures / 门禁存活（数百条锚点）
node tools/preset-driver.mjs freshness   # 零模型调用：验证运行中的 dsh 加载的预设就是磁盘上的
```

`tools/check.sh` 里的部分断言依赖本机工作区（`~/dsh-workspaces/...`）的夹具；在别的机器上跑，
失败项多半是「找不到工作区」而不是规则问题——见 `docs/preset-family-现状与门禁清单.md`。

## 目录

```
cordis.patch.yml     预设与 persona（唯一入口，dsh.bundle.patch 指向它）
filters/tool-filter.mjs   按预设裁剪工具（DENY / BROWSER 分级）
skills/              生产技能（各角色按需加载；cs-lessons 是事故档案）
dev-skills/          仅 cs-dev 使用的开发技能
tools/               校验与驱动（check.sh / preset-driver / product-lint / receipt-crosscheck …）
docs/                门禁清单、交接回执规范、研究与设计记录
```

## 许可

未声明。转载/复用前请联系仓库作者。
