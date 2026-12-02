---
name: cs-hw-attach-fetch
description: 解析层取「网页作业里挂的附件」。当题面写「见附件/见课件」而当前页没有实体题面、且用户已把附件点开成标签页时加载。
---

# 取网页附件（作业线解析层）

题面写「请完成附件 ppt 中的作业」「见附件」「见课件」时，真正的题目在附件里，当前页没有。
**前提：用户已把附件点开成标签页**（本层没有开页/点页能力，不自己去找）。

## 判据（照做，不猜）

1. **先枚举**：`browser_list_tabs`，在标签里找**文件名与题面所说类型对得上**的（题面说 ppt → `fileOriName` 以 `.ppt/.pptx` 结尾）。
   - 附件查看页 URL 形如 `…/ueditorupload/read?objectId=<oid>&fileOriName=<名字>`，**`objectId` 与 `fileOriName` 直接从 URL 的 query 取**，不用解析页面。
2. **多个候选（含多份作业页并存）→ 不猜**：
   - 本轮用户**已授权问卷**（说「可以问」「有疑问就问我」之类）→ `ask_user_question` 列出候选文件名请其确认。
   - **未授权** → 标 `[缺资料:附件多候选:名字1/名字2]` 进报告「待人工」，**切下一份作业，不中止整轮**。
3. **没有候选**（附件没点开）→ 标 `[缺资料:附件名]` 进报告「待人工」，写明「需用户点开附件」，**不去翻课程资料页、不开新页**。
4. **取元信息**（`<oid>` 换成上一步的值）：
   ```bash
   curl -s --max-time 15 -A "Mozilla/5.0" \
     -H "Referer: https://mooc1-api.chaoxing.com/" \
     "https://mooc1-api.chaoxing.com/ananas/status/<oid>" -o <run>/tmp/attach-status.json
   ```
   **`Referer` 必带**——不带一律 403（由来见 `cs-lessons` L163）。
   返回里关心三项：`filename`（核对是不是题面说的那份）、`pagenum`（页数）、`pdf`（PDF 直链，**通常有，优先用**）。
5. **优先下 `pdf` 字段**（已是 PDF，省一次转换）：
   ```bash
   node -p "require('<run>/tmp/attach-status.json').pdf"   # 取出直链
   curl -sL --max-time 60 -o <run>/tmp/attach.pdf "<直链>"
   pdfinfo <run>/tmp/attach.pdf | grep '^Pages'
   ```
6. **没有 `pdf` 字段才下载原件再转**（`.ppt/.docx` 等）：
   ```bash
   node -p "require('<run>/tmp/attach-status.json').download"
   curl -sL --max-time 60 -A "Mozilla/5.0" -H "Referer: https://pan-yz.chaoxing.com/" -o <run>/tmp/attach.pptx "<download 直链>"
   soffice -env:UserInstallation=file:///tmp/lo-$$ --headless --convert-to pdf --outdir <run>/tmp <run>/tmp/attach.pptx
   ```
   `soffice` **必带 `-env:UserInstallation` 隔离**（见 `cs-lessons` L87）。
7. **转文本进题面**：`pdftotext -layout <run>/tmp/attach.pdf -`，按题序拆成 `questions[]`，`src` 写「附件 <filename> 第 N 页」。
8. **清理**：原件/PDF 一律落 **`<run>/tmp/`**（`hw-reconcile` 的 C11 只豁免运行目录内的 `tmp/`；落到工作区根就是越权），**不复制进 `图/`、`答案/`、运行目录根**。

## 失败处置

| 现象 | 处置 |
|---|---|
| `status` 返回 403 | 检查 `Referer` 是否带了；带了仍 403 → 签名/权限过期，让用户**重新点开附件**（新标签页带新签名），不重试刷接口 |
| `status` 返回 404 | objectId 不对（可能拿了别的页的 id）→ 回到第 1 步重认 |
| `pdf` 与 `download` 都没有 | 标 `[缺资料:附件无法下载]`，交人工 |
| `pagenum` 与实际页数不符 | 以实际 `pdfinfo` 为准，在 `doubt` 记一句 |
| 附件是视频（`.mp4/.mov/…`） | **跳过**，标 `[缺资料:附件是视频]`——视频不是题面 |

## 边界（别越界）

- **只取本题题面要的那一份附件**；越界边界见解析层 persona（资料线取件归 `cs-res-coord`）。
- 附件里的**答案**（如「第6次作业答案.docx」）只能用来核对，**不能拿它反推题面**（同「缺字的补全边界」：事实不补）。
- 附件原件**不交给下游**：题面转写进 `stem`，图只裁到 `<run>/图/<题号>-<序号>.png`（同「清单位唯一」）。
- 匹配不上就问、就标缺，**不猜、不硬做**。
