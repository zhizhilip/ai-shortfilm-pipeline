---
name: art-bible
description: |
  给 AI 短剧出美术设定集（角色 + 场景 + 叙事道具，一份 JSON 管到底）：
  角色四宫格设定图（跨集一致性锚）、场景空板与 9 宫格（空间 + 光照）、叙事道具白底无手资产。
  产物一份 <剧名>-bible.json + Markdown + 单页评审报告。
  写提示词按本技能内化的工艺：角色走四宫格、场景走空板/9 宫格、道具走白底 hero 资产；
  文字直出版四宫格不需要参考图，出的四宫格本身当下游锚图。
  质量门全部由脚本确定性检查（锚点 3–5、无人无手、白底可抠、尺度短语、提示词英文、引文逐字……）。
  有 script.json 就 `seed-script` 预填角色/场景清单（道具默认不生成，需要时加 `--props`）。
  零依赖、零 API key、不出图——交付的是提示词，出图在下游。
  Use when asked to 美术设定、角色设定图、四宫格、场景设定、出场景、道具设定、scene bible、character sheet。
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
metadata:
  version: 1.0.0
  triggers:
    - art-bible
    - 美术设定
    - 角色设定图
    - 四宫格
    - 拆角色
    - 人物画像
    - 场景设定
    - 出场景
    - 道具设定
    - scene bible
    - character sheet
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18，只用标准库，无 npm 依赖
  runtimes:
    - claude-code
    - codex
---

## art-bible

输入一篇小说 / 剧本，输出**一份美术设定集**：角色卡、场景、叙事道具。**本 skill 不出图，只产提示词与数据**——出图是下游的事（模型、画风、画幅在下游定）。

`{baseDir}` = 本文件所在目录。脚本 `{baseDir}/scripts/art-bible.mjs`（合成/校验/渲染）+ 两个引擎 `_person.mjs`（角色扫描）、`_art.mjs`（场景道具 seed）。零依赖，`node` 直接跑。

产物一份：

```
<输出目录>/
├── <剧名>-bible.json      ← 数据层，storyboard 用 --bible 吃它
├── <剧名>-bible.md
├── bible-report.html      ← 双击就能开
└── images/                ← 本 skill 不写；下游出完图放这儿，render 会捡
    ├── <角色 slug>-sheet.png
    ├── <场景 slug>-sheet.png
    └── <道具 slug>-sheet.png
```

---

### Step 0 — 定输入与语言

输入按优先级：

1. **long-form-writing 的配套产物**（`script.json` + 美术 docx `art.docx` + `art.json`）——最稳：
   - `script.json`：角色名、场次、场景 id、拍（`seed-script` 的输入）
   - `art.json`：`characters[]`（id / name / aliases / importance / persona 的 gender / ageRange / identity / appearance / temperament）与 `scenes[]`（id / name / episodes / lighting）——**直接当清单用，不重新归纳**；`persona.identity`、`persona.temperament` 是底座人物设定的投影，`persona.appearance` 为空就按身份推断并标「推断」
   - 美术 docx（`art.docx`）：外貌细节（脸型五官、发型发色、体型、服装），与 `art.json` 的 `appearance` 互补
2. **小说原文 / 用户手写清单**——自己归纳

脚本不直接吃 `art.json` 时，把它的 `characters` / `scenes` 抄进第二趟输入（角色卡、场景卡），别让模型从零编。`art.json` 与 `script.json` 的 `sceneId` 同号、角色名对得上，是下游对账的前提。

报告语言 `--lang` 默认中文；`zh`/`en`/`ja` 内置，其他语言要跑 `node {baseDir}/scripts/_person.mjs ui-template <lang>` 翻一份放进 `ui`。

### Step 1 — seed 骨架

输入是剧本 `script.json`（long-form-writing / novel-shortfilm 的产物）时，直接生成角色/场景底稿：

```bash
node {baseDir}/scripts/art-bible.mjs seed-script <script.json> --out <workdir>
```

得到 `<workdir>/cast.json`（角色码、tier 底稿）与 `<workdir>/art.json`（场景 id、出现集底稿）。**默认不生成道具**；需要时加 `--props`（仅当 script 自带 `props` 表才有内容）。

输入是旧版 `outline.json`（已弃用，遗留项目）时，仍可用两条 `_person.mjs seed` / `_art.mjs seed`。

**这些事实不要让模型重新想一遍**：角色 id/分档/弧光、场景 id/出现集。`seed` 出来是骨架不是成品，后面填设计字段（名字、别名、画像、提示词、音色）；直接 validate 会报字段缺失，那是预期。

### Step 2 — 第一趟扫角色

```bash
node {baseDir}/scripts/_person.mjs chunk <book.txt> <workdir>
```

- N == 1：直接在当前会话读原文，写 `<workdir>/roster-00.json`
- N > 1：每块一个子代理，读 `{baseDir}/references/roster-pass.md`，写 `roster-NN.json`

### Step 3 — 归并 + 复核

```bash
node {baseDir}/scripts/_person.mjs merge <workdir> | tee <workdir>/merged.json
```

`mergeCandidates` 逐条复核；要合就写 merges.json 再 `--apply`。按名字+别名精确收敛，候选来自名字包含关系，语义判断仍由模型做。

### Step 4 — 第二趟出角色卡（四宫格）

**NPC（`importance: minor`）只登记、不出卡**：只写 `id`/`name`/`importance`，不写 persona/image/voice；validate 对 minor 放行，报告里显示为龙套、无图。前三档（protagonist/major/supporting）照常出卡。

每个角色一份，能并发就并发。每份任务读：

- `{baseDir}/references/character-sheet.md`（四宫格模板，**逐字照它写**）
- `{baseDir}/references/schema.md`（字段与语言分工）

**四宫格文字直出版**（默认，无参考图）：不写 `@Image` 锚定，把外貌、发型、服装、体态全部写进描述；出的四宫格本身当下游锚图。有参考图时才走双参考分供版（Image1 供脸、Image2 供无头服装）。

角色卡写 `<workdir>/card-<slug>.json`，然后：

```bash
node {baseDir}/scripts/_person.mjs assemble <workdir> --source <剧名> --lang <lang> \
  --out <workdir>/cast.json
```

同时写 3–5 句故事摘要到 `<workdir>/summary.txt`（报告顶部用）。

### Step 5 — 场景与道具（空板 / 9 宫格 / 白底）

每个场景一份，能并发就并发。读：

- `{baseDir}/references/scene-plate.md`（空板 + 9 宫格工艺）
- `{baseDir}/references/prop-plate.md`（白底 hero 资产）
- `{baseDir}/references/schema.md`

核心：锚点要**可画可认可核对**；光照状态从分集反推；**能做变体就别开新景**；场景提示词必须空景无人；道具只收叙事道具（有特写、跨集、承载剧情，3–8 件），白底、无手、带尺度短语。

### Step 6 — 合成一份 bible

```bash
node {baseDir}/scripts/art-bible.mjs combine <workdir>/cast.json <workdir>/art.json \
  --dynasty <年代> --out <输出目录>/<剧名>-bible.json
```

`combine` 把角色、场景、道具并成一份；角色缺 `id` 时按顺序补 `C01…`（下游对账要用）。合完把 `summary` 写进 bible 顶层（从 summary.txt 抄）。

### Step 7 — 校验 ⛔ 不能跳

```bash
node {baseDir}/scripts/art-bible.mjs validate <剧名>-bible.json [<book.txt>]
```

第二个参数是小说原文，**可选**：有原文才跑引文逐字门；剧本/art.json 来的没有原文，省略即可。

一次跑完两套门：

- 角色：结构、importance 枚举、**引文逐字**、**出图提示词不含人名**、**语言分工**、同批提示词不雷同
- 场景道具：锚点 3–5、光照 ≥1、**空景禁人**、提示词全英文、不含角色名、变体完整、道具状态 ≥1、尺度短语、**禁手**、**纯白背景**

**有违规逐条修，改完重跑，直到通过。** 只想看门用 `checkup`。

### Step 8 — 输出与汇报

```bash
node {baseDir}/scripts/art-bible.mjs render <剧名>-bible.json --md   --out <剧名>-bible.md
node {baseDir}/scripts/art-bible.mjs render <剧名>-bible.json --html --out bible-report.html --images images
```

报告：KPI 带、角色段、场景段、道具段、质量门面板。图在 `images/<slug>-sheet.png`，下游出完重跑 render 就嵌进去。

汇报一句话：几个角色、几个场景（主/变体）、几件道具、报告路径；没过的门明说。**不要说「已出图」**。

---

## 与下游出图的分工

本 skill 产**数据与提示词**，工艺模板内化在本仓库：

- 角色 → 四宫格
- 场景 → 空板 / 9 宫格
- 道具 → 白底 hero 资产
- 从零出图、换画风、改单张图 → 用任意图像提示词工具
- 已有一条图像提示词要精化 → 用任意提示词工具

## 下游

`storyboard` 用 `--bible <剧名>-bible.json` 吃这一份（角色做对账、场景道具做显示名），不再分 `--cast` / `--art`。

## 边界

- 不做分镜、不写剧本、不排大纲
- 道具只收叙事道具；场景陈设归场景锚点
- 本 skill 不出图；`image.sheet` 是版面指令
- 人类可读字段跟随 `--lang`；图像/TTS 提示词**永远英文**

## 自测

```bash
node {baseDir}/scripts/selftest.mjs
```

覆盖合成 / 校验 / 渲染的确定性逻辑，不调模型、不花额度。改完脚本先跑。

## 自带样例

`{baseDir}/examples/The-Crossing-bible.json`：《The Crossing》4 角色 + 3 场景 + 2 道具，四宫格/空板/白底提示词齐全，可当质量基准与自测夹具。
