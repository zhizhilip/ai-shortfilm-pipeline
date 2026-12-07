---
name: storyboard
version: 2.4.0
description: |
  给 AI 短剧出分镜：段（一次视频生成，2–30 秒）→ 段内分镜（1–4 个镜头，单镜 3–8 秒、文戏 5–8、打斗 3–5，镜间硬切、剪辑成片）。
  每段自带两条视频提示词：MAGI 分镜单式自然语言（时长画幅声明 + 主体连续性段 + 逐镜时间段行 + Sound，默认英文，
  promptLang 可切中文），与 Seedance V8 五段式（STYLE LOCK → 参考图锚定 → 空间站位 → CLIP 正文 → 声音 → NEGATIVE，
  程序拼）。切分与写法纪律内化在本文档：情绪写物理动作、三反（比喻/衣物/眼色）、动力学链、环境动态、
  四层画面、密度预算、空间演算。
  产出 storyboard.json + Markdown + 单页评审报告（分集分镜表 / 配音对齐单）。
  不出图——交付的是每段的画面提示词和它该挂哪些设定图。
  27 道质量门全部由脚本确定性检查（第 16 道 blocking-no-names：走位不写角色名；
  第 27 道 cast：分镜里的人物能在 art-bible 里对上）；交付前另跑 report-audit（数据层→报告渲染层对账）。
  export 一键导出 MAGI 投产包（每段 prompt.md + 根部清单）。零依赖、零 API key，用当前会话额度。
  Use when asked to 分镜、出分镜、镜头表、切镜、storyboard for AI short drama。
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - storyboard
  - 分镜
  - 出分镜
  - 镜头表
  - 切镜
  - storyboard
  - shot list
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18，只用标准库，无 npm 依赖
  runtimes:
    - claude-code
    - codex
---

## storyboard

给 AI 短剧出**分镜**——管线里第一个直接面对视频模型的层。**一段 = 一次视频生成**，段内可以是一个连续镜头（一镜到底），也可以是 2–4 个镜头（镜间 HARD CUT，靠剪辑拼起来）。**能一镜演完就一镜，不为切而切**；正反打、动作爆点、插入特写这三类需要，才在段内切，最多 4 镜。

**切分与写法纪律**（已内化在 `references/`）：情绪写物理动作、三反（反比喻 / 反衣物 / 反眼色）、全身动力学链、环境动态、光照-表面、四层画面、密度预算、空间演算终审。**工程外壳来自本 skill**：JSON 数据合同、27 道确定性质量门、报告、投产包。导演推理（这场戏要什么/怎么拿/输不起）落成 Markdown，存进项目内 `导演推理/` 目录，不进 JSON；报告里每集显示一行。

**核心机制：镜头认领节拍。** 每段声明它覆盖剧本某场的哪几个连续节拍（`sceneIndex` + `beats: [起, 止]`），段不许跨场次——换景必换段。这让分镜和剧本的关系变成可机械对账的：

- 首拍认领必须从 1 开始、尾拍必须到该场最后一拍：**一场戏不许有拍没人认领**；
- 段与段首尾相接：上一段尾拍 + 1 = 下一段首拍，**不许留缝**；
- 段内每个镜头也能按各自 `beats` 再细分，但同一段的镜头不许抢同一拍。

台词秒数是按字数估的：`字数 ÷ params.charsPerSecond`。**写超了 validate 会拦**——宁可让演员说快一点，也不许悄悄改字数。

| 约束                      | 为什么                                |
| ----------------------- | ---------------------------------- |
| 每段 2–30 秒               | AI 视频超过 30 秒容易「软下来」、动作变慢           |
| 段内 1–4 个镜头              | 镜数一多，模型顾此失彼；4 镜是 30 秒内的上限          |
| 单镜 3–8 秒（文戏 5–8、打斗 3–5） | 文戏短于 5 秒戏展不开，长于 8 秒观众走神；打斗可以压到 3 秒 |
| 镜间 HARD CUT             | 转场是剪辑的活，不是生成的活                     |
| 段不跨场                    | 一次生成只能有一组空间与光照                     |
| 同框 ≤ 3 人                | 超过必须写拆解说明（`note`）                  |

做一集分镜，交付 **4+1 件**：

| 交付物                          | 内容                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storyboard.json`            | 机器合同：每段覆盖哪些拍、每镜秒数/景别/运镜/六个构图字段、`shot` 镜头正文、`anchor` 这镜真正拍什么、`dialogue` 台词（可选，中英按原文）、`h3Prompt`（MAGI）、`blocking`/`soundscape`/`music`                                                                                                                                                                                                               |
| **MAGI 视频提示词（每段一条）**         | 分镜单式自然语言：`Create a N-second shot/video in 16:9,` 声明 + 主体连续性段 + **逐镜时间段行**（`0.00–3.00s. 机位. 动作.`）+ `Sound:` 行。台词写自然语言引号**逐字**——中文台词进中文引号、英文台词进英文引号                                                                                                                                                                                                  |
| **Seedance 视频提示词（每段一条，程序拼）** | V8 五段式：`[STYLE LOCK]`（8 子段）→ `[参考图锚定]`（`@图片N = 名 — 仅提供…`）→ `[空间与站位声明]`（blocking + GEO）→ `[CLIP 正文]`（`Shot N（景别，运镜）` 标题 + 下一行 `【起s-止s】正文；台词；音效；光影`，镜间 `HARD CUT`）→ `[声音设计]` → `[NEGATIVE]`。**时间码版与无时间码版同时拼出**（无时间码版把每个镜头写成 `起始：…`/`末态：…` 状态链，cut 没写 `start`/`end` 时取正文首句/末句），报告里三个页签（MAGI + Seedance 时间码 + 无时间码）。模型只写每段 `shot` 与可选 `dialogue`，其余程序拼 |
| `storyboard-report.html`     | KPI、分集分镜表（段卡：切数/秒数/景别/运镜/画面，MAGI/Seedance 复制按钮）、配音对齐单、质量门                                                                                                                                                                                                                                                                        |
| `export-magi/`               | 每段一个文件夹，`prompt.md` 只放 MAGI 提示词；根部 `manifest.json`                                                                                                                                                                                                                                                                                                 |

**导演推理（不进 JSON，存 md）**：每场先写三答——`objective`（这场戏里人物要拿到什么）、`tactics`（打算怎么做）、`stakes`（拿不到会怎样）；再写张力曲线、演出弧线、文字俯视空间图（谁在左谁在右、距离几米）。落到 `<项目目录>/导演推理/<剧名>-<集>.md`。报告里每集抬头显示一行三答（JSON 的 `_meta.director` 字段，可选）。

---

## 输入

**剧本是硬前提**：`script.json` 必须已经存在，且每个场景有该场人物、道具和拍（`flow[]` 或 `beats[]`）。**本 skill 不读小说章节、不从梗概起稿**——写剧本是上游（`long-form-writing` 长篇 / `novel-shortfilm` 短剧 3 分钟）的活。两版剧本都接受，结构契约见 `{baseDir}/references/script-contract.md`。

推荐先具备：

1. **art-bible.json**（`art-bible` 出，一份管三样）：`characters` 每个角色有 `id`（`C01…`）、名字、形象提示词；`scenes` 有 `S0x…`；`props` 有 `P0x…`。报告把 `characters: ["C01"]` 映射成人名并找 `<slug>-sheet.png` 设定图；`sceneIndex`/`artSceneId`/`props` 都按它对账。**没有 bible 也能出分镜，但报告里只有裸 ID**，validate 的「人能不能对上」只能跳过。

**缺 id 是很常见的坑**：上游 cast/art 只给名字没给 id 时，报告会把 `C01` 原样显示。先补齐再出分镜；补齐后同一份分镜 JSON 不用重写，re-run 就活了。报告出现「未解析」优先查这个。

不带上游时，`validate` 也会把你分镜里的人物/台词先对一遍剧本——用了 cast/art 就多对一层。一次最多 3 集，超过别硬塞。

`aspectRatio`：`16:9` / `9:16` / `21:9`，默认 `16:9`。整部剧所有分镜和下游出的设定图都必须同一画幅。

---

## 流程

### Step 1. seed：给模型一个空壳，别让它自己编 id

```bash
node {baseDir}/scripts/storyboard.mjs seed <剧名>-script.json --eps 1-3 --aspect 16:9
```

`seedScenes` 底稿：场景顺序、场景 id、光照标签、出场角色、道具、精确的 `beats` 号码范围。seed 本身**不吃 `--bible`**：`characters` 直接沿用 script 里的名字或代号，场景只带 `sceneId`；要挂设定图与做 cast 对账，在填 `cuts` 时照用这些名字/id，validate/render 时再给 `--bible`。`--defaults` 可读 `references/defaults.json` 覆盖默认参数；`--from` 沿上一部片的 `params`/`promptLang`；`--out` 直接写文件（UTF-8）。

### Step 2. 导演推理与分段排镜（五步法）

1. **读本**：场次、人物、节拍、台词；写三答（objective/tactics/stakes）。
2. **导演推理**：单场五要素（目标/障碍/行动/转折/价值变化）；节拍类型→段长/镜数（铺垫 5–8 秒 1 镜、升级 5–16 秒 1–2 镜、转折 10–20 秒 2–3 镜、爆发 9–20 秒 3–4 镜、收尾 5–8 秒 1 镜）；张力曲线一张一弛；对话戏正反打骨架、关键台词特写最多 2–3 个；动作戏先建空间。
3. **分段**：按剧情单元切段（2–30 秒、不跨场），段内排 1–4 镜（单镜 3–8 秒、文戏 5–8、打斗 3–5）。**空间先钉**：`blocking` 先写光源/道具/门坑位置，再写人物（通用身份 + 左右 + 朝向），不写角色名、不写 C0x/P0x。分段与排镜的详细方法见 `{baseDir}/references/storyboard-pass.md`。
4. **写镜头**：每镜写 `shot`（中文正文，通用身份，动作带运动语法：抓取—路径—落点）、`anchor`（这镜真正拍什么，一句）、`size`/`camera`/`lens`/`cameraPosition`/`composition`/`eyeline`/`focus`/`stability` 六+三项；有台词写 `dialogue`（中文或英文，按原文，逐句换行）；`sfx`/`lighting` 有才写。
5. **写两套提示词**：`h3Prompt` 照 `{baseDir}/references/magi-prompt.md`（逐镜时间段行、台词逐字进引号、`Sound:` 行）；Seedance 不用手写，报告与投产包由 `seedancePrompt` 从同一份字段拼 V8（无台词自动写「正嘴状态」）。

**写法纪律（每一条都是门，见下）**：情绪词零容忍——写具体肌肉/身体动作；不写比喻（像/仿佛/如同）、不写衣物（服装归 cast 设定图）、不写眼色（瞳孔/虹膜）；远景只写轮廓与光点、近景只写细节（景别—画面一致）；相邻镜至少改 2 项（景别/运镜/机位）、中景后禁接中景；环境动态每镜 3–4 项；四层画面（前景 0–2m / 中景 2–8m / 背景 8m+ / 空气层）；台词英文、只说引号内、0.3 秒气口。

### Step 3. 自检：27 道门 + report-audit

```bash
node {baseDir}/scripts/storyboard.mjs checkup <剧名>-storyboard.json \
  --script <剧名>-script.json --bible <剧名>-bible.json [--fields <fields.json>] [--gates a,b]
```

跳过校验直接渲染，是这份工作流最常见的坑。全是代码检查，不调模型：

1. 节拍全覆盖（分镜级，恰好一次、按顺序、连续、不跨场）
2. 每段 0 < 总秒数 ≤ 30
3. 段内 1–4 个分镜（`segment-cuts`）
4. 每个分镜 3–8 秒（`params.min/maxCutSeconds`）
5. 台词装得进分镜（按 `params.charsPerSecond` 估）
6. 每集总时长在剧本目标 ±15% 内
7. 同框 ≤ 3 人（超了必须带拆解说明）
8. 段号 `E01-01` 格式连号
9. 景别是枚举值
10. 景别与正文所见范围一致（`size-consistency`，远景不写五官/手指）
11. 运镜用口语词且在自己的时间段行里
12. MAGI 首行声明由分镜结构推导逐字对账 + 每个时间段行逐个对
13. 台词引号逐字（英文 `dialogue` 或剧本中文原文）
14. 提示词语言与 `promptLang` 一致（双向查）
15. 视频提示词不含角色名
16. 内部编号不进提示词（`C0x`/`P0x`）
17. 相邻镜至少变 2 项、中景后禁接中景（`shot-variation`）
18. 情绪词零容忍（`emotion-physical`：写具体肌肉/身体动作）
19. 比喻词零容忍（`no-simile`）
20. 衣物描写零容忍（`no-wardrobe`：服装归 cast 设定图）
21. 眼色描写零容忍（`no-eye-color`：瞳孔/虹膜/眼里闪过）
22. 正文不写参考图/首帧/图片编号（`ref-image-pure`）
23. 构图量化字段齐全
24. Seedance 镜头正文合规（中文非空，不写时间/镜头编号/图片引用/协议符号）
25. 场次/人物/道具对账剧本
26. 分镜人物在 art-bible 里（`cast` 门，给了 bible 才查）

**第 16 道 `blocking-no-names`（给了 cast/bible 才查）**：`blocking` 会被原样拼进 Seedance「空间与站位声明」，写角色名就违反提示词禁人名——用通用身份 + 左右方位写。

**第 17 道 `id-codes`（永远开）**：内部编号 `C0x` / `P0x` 不许混进任何提示词文本——查每段 `h3Prompt`/`blocking`/`soundscape` 与每镜 `shot`/`sfx`。

**第 27 道 `cast`（给了 bible 才查）**：分镜里每个 `cut.characters`（id 或名字/别名）都要能在 art-bible 的角色表里解析到；解析不到说明 json 与 bible 脱节。

结构检查还会校验 `aspectRatio`（只接受 `16:9` / `9:16` / `21:9`）。

### Step 3.5. 报告级审计（别跳）

validate 过了不等于报告没问题：

```bash
node {baseDir}/scripts/report-audit.mjs <剧名>-storyboard.json \
  --report <剧名>-storyboard-report.html \
  [--script <剧名>-script.json] [--bible <剧名>-bible.json] [--images <目录>]
```

第一个参数是 **storyboard.json**（不是报告），`--report` 指渲染出的 HTML；`--bible` 让审计按整改后的美术设定集解析角色/场景/道具（旧 `--cast` / `--art` 仍兼容）。

五类：**A 数据层**（角色有 id、图存在、代号能解析）、**B 视频区**（每段人物/道具名齐全）、**C 段卡**（段卡数与 JSON 对得上）、**D 图引用**（报告里每张图真实存在）、**E UI 代号**（chip 无裸代号）。⚠️ 是「没出图的角色/场景」这类设计内情况，确认后放行；❌ 必须修完重跑。

### Step 4. render 与 export

```bash
node {baseDir}/scripts/storyboard.mjs render <剧名>-storyboard.json \
  --script <剧名>-script.json --bible <剧名>-bible.json \
  --html --out <剧名>-storyboard-report.html
node {baseDir}/scripts/storyboard.mjs export <剧名>-storyboard.json --out export-magi
```

|                                                             |                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--out` 由 node 直接写 UTF-8（PowerShell 重定向会把中文转乱码）。`--lang zh|en` 只切界面标签；`--images <目录>` 找段卡设定图（`<场景 slug>-sheet.png`，默认 `./images`）——本 skill 不产生这些图。报告含：KPI 带、分集分镜表（段卡：切数/秒数/景别/运镜/画面 + MAGI/Seedance 复制按钮）、配音对齐单、质量门。每集抬头有导演三答行（有 `_meta.director` 才显示）。 |

汇报说清：几集几段（段数＝生成次数）、总时长 vs 目标、报告路径；没过的门明说。

落地：

```
<剧名>-storyboard.json     ← 机器合同
<剧名>-storyboard.md       ← 人读快照（render --md）
<剧名>-storyboard-report.html
export-magi/
├── manifest.json          ← export 生成
└── E01-01/prompt.md       ← MAGI 提示词（export 生成）
```

---

## 注意

- 秒数是**下给视频模型的生成时长**不是估算——段上限 `params.maxSegmentSeconds`（默认 30）、单镜 3–8 秒（文戏 5–8、打斗 3–5）、最多 4 镜，改 `references/defaults.json` 或 `--defaults`。
- **一镜到底不是默认，是优先**：能一镜就一镜；确实需要正反打/爆点/插入时才段内切，切点写 `HARD CUT`。
- **本管线不出分镜图**：构图由 `blocking` + 六个量化字段 + 镜头正文钉死，不靠关键帧。
- `--constraints` 是 Seedance 全局约束，一行一条，会追加进 `[NEGATIVE]`。

## 踩坑

1. **不改剧本字段名**：`ep/episodes/characters/flow/line/props` 是契约；改了脚本不认，会报「该场人物对不上」而不是「字段名错了」。
2. **blocking 会被拼进 Seedance 的「空间与站位声明」**。写它的时候不许用角色名和内部代号——用通用身份 + 左右方位。
3. **内部编号分多轮才能清干净**：shot 一轮、blocking 一轮，人肉每次只清了一种。→ 第 16 道 id-codes 一次性兜住所有字段。
4. **改共享函数后必须 grep 全部调用点**：`seedancePrompt` 的参数语义改了（比如 `sheets` 模式），只改一处调用，其余调用点还会用旧口径。
5. **Seedance 的符号是程序套的**：`soundscape` 里不要自带 `<>`，`music` 里不要自带 `（）`，台词不要自己加 `{}`——V8 只用引号与中文标签。
6. **台词写不满 / 写超都算问题**：字数按 `charsPerSecond` 折算，调容差 = 自欺欺人。
7. **改门 / 加门后必须跑 selftest**：每道门都有击穿用例，新增门也要配一个「故意写坏」的断言；否则门可能永远为真。
8. **删除/改写数据字段的连锁反应要顺着查**：grep 全目录确认 script / storyboard / 报告三处都不再引用。
9. **删关键帧 / 删配方 / 换提示词结构都是连锁反应**：字段、门、文档、selftest、报告图位一处不改，报告就会半新半旧。

## 参数

| 参数                        | 用在哪                                        | 说明                                                                                   |
| ------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| `--script <file>`         | validate / checkup / report-audit          | 上游剧本，用于节拍/台词/人物/道具对账                                                                 |
| `--report <html>`         | report-audit                               | 渲染出的报告；report-audit 第一个参数是 storyboard.json                                           |
| `--bible <剧名>-bible.json` | validate / checkup / render / report-audit | 美术设定集：角色 + 场景 + 道具；没有就跳过 cast/refs 的 bible 对账，报告用裸 ID（旧 `--cast/--art` 仍兼容）。seed 不读它 |
| `--fields <fields.json>`  | validate / checkup                         | 字段表（默认 `references/fields.json`），覆盖 size/camera/stability 枚举门                        |
| `--gates a,b`             | validate / checkup                         | 只跑点名的门（调试/分阶段验收）                                                                     |
| `--from <board.json>`     | seed                                       | 沿上一部片的 `params` 与 `promptLang`                                                       |
| `--eps <范围>`              | seed                                       | 要 seed 的集号（`1`、`1-3`、`1,3`）                                                          |
| `--aspect <w:h>`          | seed                                       | 画幅，`16:9` / `9:16` / `21:9`                                                          |
| `--images <目录>`           | seed / render                              | 设定图目录（`<slug>-sheet.png`）                                                            |
| `--out <file>`            | seed / render / export                     | 写文件（UTF-8，别用 PowerShell 重定向）                                                         |
| `--lang zh\|en`           | render                                     | 报告界面语言（只切标签）                                                                         |
| `--constraints <文件>`      | validate / render                          | Seedance 全局约束，一行一条                                                                   |

默认口径：画幅 `16:9`、MAGI 提示词英文、段 2–30 秒、单镜 3–8 秒（文戏 5–8、打斗 3–5）、最多 4 镜、台词容差 15%、语速 4.5 字/秒（短剧 3.5）。数据在 `references/defaults.json`。


## 字段表

用户视角的「参数」= 每镜可填的字段。完整清单与中文别名见 `references/fields.json`；结构定义见 `references/schema.md`。每镜（cut）：

| 字段 | 中文名 | 必填 | 说明 |
|---|---|---|---|
| `beats` | 覆盖拍 | 是 | 该镜覆盖的剧本拍号 `[起, 止]` |
| `seconds` | 时长 | 是 | 3–8 秒 |
| `size` | 景别 | 是 | 枚举，见 fields.json |
| `camera` | 运镜 | 是 | 枚举，见 fields.json |
| `characters` | 出场人物 | 是 | cast id 或名字 |
| `props` | 出场道具 | 否 | art 的 `P0x` |
| `anchor` | 这镜拍什么 | 否 | 一句话，报告显示 |
| `dialogue` | 台词 | 否 | 逐句换行，中文/英文按原文；无台词时 Seedance 自动写「正嘴状态」 |
| `outfit` | 服装状态 | 否 | 【占位】服装归 cast 设定图，不强制 |
| `shot` | 镜头正文 | 是 | 中文，通用身份，动作/演出/环境 |
| `lens` | 焦距 | 是 | 如 `35mm 广角` |
| `cameraPosition` | 机位 | 是 | 如 `女人 + 背后平视跟随` |
| `composition` | 构图 | 是 | 见 fields.json 枚举 |
| `eyeline` | 视线落点 | 是 | |
| `focus` | 焦点 | 是 | |
| `stability` | 稳定性 | 是 | 枚举 |
| `sfx` | 音效 | 否 | 写进 Seedance `音效：` |
| `lighting` | 光影 | 否 | 镜级，写进 Seedance `光影：` |
| `note` | 备注 | 否 | 同框人数超限时的拆解说明 |

段级：`id`、`sceneIndex`、`cuts`（1–4 镜）、`h3Prompt`（MAGI）、`blocking`、`soundscape`、`music`、`note`。

## 自测

```bash
node {baseDir}/scripts/selftest.mjs
```

全量断言，不调模型、不花额度。27 道质量门每一道都有击穿用例。改完脚本先跑这个。

## 样例

`{baseDir}/examples/The-Crossing-storyboard.json`：《The Crossing》第 1 集完整分镜——5 段、17 个分镜（每段 1–4 镜，镜间 HARD CUT），认领剧本第 1 集全部 35 拍，单镜 5–8 秒，共 121 秒 / 目标 120 秒，2 个生成批次，每段带完整 MAGI 与 Seedance 提示词。当质量基准，也是自测夹具。

## 边界

- 写剧本、水台词 → `long-form-writing` / `novel-shortfilm`；
- 拆角色表、角色四宫格、场景/道具美术设定与提示词 → `art-bible`；
- 通用图像提示词精化 → 用任意提示词工具；
- 本 skill 只管：剧本 → 分镜 → 两套视频提示词 → 报告。
