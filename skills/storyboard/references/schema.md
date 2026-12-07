# storyboard.json 结构

两层：**集 → 段（segment）**。段内 1–4 个分镜（`cuts`）。

- **段** = 一次视频生成调用，总时长 2–30 秒（`maxSegmentSeconds` 默认 30），不跨场次——换景必开新段
- **分镜** = 段内一个镜头（单镜 3–8 秒；文戏 5–8、打斗 3–5），认领剧本节拍、带景别运镜与构图量化字段；镜与镜之间 HARD CUT，靠剪辑拼成成片
- **本结构不含关键帧**——构图锚是 `blocking` 与镜头正文

```json
{
  "source": "示例剧名",
  "aspectRatio": "16:9",
  "promptLang": "en",
  "params": { "maxSegmentSeconds": 30, "minCutSeconds": 3, "maxCutSeconds": 8, "maxCuts": 4, "maxOnScreen": 3, "tolerance": 0.15 },
  "episodes": [ { "ep": 1, "segments": [ ... ] } ]
}
```

`aspectRatio` 是分镜与下游出图共同遵守的正式画幅合同，只接受 `"16:9"`、`"9:16"` 或 `"21:9"`；可省略，默认 `"16:9"`。旧数据里的 `_meta.orientation` 只作兼容，不要在新数据里继续写。

`promptLang` 可省略（**默认 `en`**）：整条英文，台词保留英文原文。设成 `zh` 可切整条中文——偏离默认的备选项。**禁角色名不跟着语言变**：两种模式的 MAGI 正文都用通用身份。

`_meta` 可选：`director` 写导演三答（`objective` / `tactics` / `stakes`），报告每集抬头显示一行；`world` 写时代与地点（Seedance `[STYLE LOCK]` ① 用；缺省回退 art-bible 的 `dynasty`，再缺省写「按剧本所属时代」）；`style` 可覆盖 `tone` / `texture` / `lighting` / `motion` / `scenePhysics`。说明性内容也可放这里。

**Seedance 视频提示词不存在 JSON 里**：它由程序从 `shot`、构图量化字段、`blocking`、`soundscape`、`music`、`dialogue` 和剧本台词现拼 V8 五段式（见 `references/seedance-prompt.md`），报告页签用它，**不导包**。

字段清单与中文别名以 `references/fields.json` 为准；默认值见 `references/defaults.json`；平台口径见 `references/platforms.json`。下面只写结构性字段。

## segment（段）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 段号 `E01-01`：集号 + 两位序号，**按顺序连号**。它就是视频素材文件名（`E01-01.mp4`） |
| `sceneIndex` | int | 这一段在剧本该集的第几场（1 起）。段内全部分镜同场 |
| `cuts` | cut[] | **1–4 个分镜**（`segment-cuts` 门）。段总秒数 = 各镜秒数之和，**不单独存** |
| `h3Prompt` | string | **一段一条 MAGI 视频提示词**（分镜单式自然语言），语言跟 `promptLang`（默认英文），结构见 `references/magi-prompt.md`（多镜=多条时间段行） |
| `blocking` | string | **空间与站位声明**：开场那一瞬谁在画面左、谁在右、面朝哪、相距多远（厘米或步数），光源/道具/门坑的方位。一段一份，各镜从它出发。**必填**（`composition` 门） |
| `soundscape` | string | **Seedance 用的音景**（中文）：环境声、动作声、非语言人声，不复述台词。程序拼进 `[声音设计]` |
| `music` | string | **Seedance 用的配乐**（中文），写配器与速度。没有就省略这个字段 |
| `note` | string | 备注，可选 |

## cut（分镜）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `beats` | [int, int] | 认领该场第几拍到第几拍（含两端）。**每个节拍必须被恰好一个分镜认领**，按顺序、连续 |
| `seconds` | number | 分镜时长，3–8 秒（文戏 5–8、打斗 3–5）。认领节拍的台词秒数必须装得下 |
| `size` | enum | 景别：`extreme-wide` 大远景 / `wide` 全景 / `medium` 中景 / `close` 特写 / `extreme-close` 大特写 |
| `camera` | enum | 运镜，官方词表枚举：`Static Shot` `Push In` `Pull Out` `Zoom In/Out` `Pan Left/Right` `Truck Left/Right` `Tilt Up/Down` `Pedestal Up/Down` `Arc Shot` `Tracking Shot` `Shake Slightly/Strongly` `POV` `Roll Clockwise/Counterclockwise` |
| `characters` | string[] | 画内人物（C 编号或名字），必须 ⊆ 剧本该场人物；空镜给空数组。> `maxOnScreen` 时必须带 `note` |
| `props` | string[] | 画内道具（P 编号或名字），必须 ⊆ 剧本该场道具。可省略 |
| `anchor` | string | **这镜真正拍什么**：一句人话（如「她还没走到，车已经在等她」），报告显示，可选 |
| `dialogue` | string | **这一镜的台词**，逐句换行；中文照中文、英文照英文，写进 MAGI 引号与 Seedance `台词：`。可选；没填时 validate 退回剧本原文台词对账 |
| `outfit` | string | 【占位】人物服装状态。**当前不强制、不校验**——服装归 cast 设定图 |
| `shot` | string | **镜头正文**（中文）：这一镜发生什么——运镜 → 主体动作与表情 → 位置变化，写法见 `shot-writing.md`。**用通用身份，不写角色名**；不写秒数、镜头编号、图片引用、台词和 `{}` `<>` `（）`——这些由程序加 |
| `lens` | string | 焦距 + 景深：`50mm 标准，中浅景深` / `85mm 长焦，极浅景深`。六个构图字段**每镜必填**（`composition` 门） |
| `cameraPosition` | string | 机位：对着谁 + 什么角度，`双人 + 平视正面` / `双人 + 俯视 30°` |
| `composition` | string | 构图法：`三分法` / `中心构图` / `对角线` / `对称` |
| `eyeline` | string | 视线落点：`对方面部` / `手中之物` / `闭眼` |
| `focus` | string | 焦点锁定什么：`锁定人物上半身` |
| `stability` | enum | `stable` 稳定 / `slight-shake` 微晃 / `handheld` 手持 |
| `sfx` | string | 这一镜自己的音效，段级音景之外，可选 |
| `lighting` | string | 这一镜特有的光影（主光方向与受光部位），可选 |
| `note` | string | 备注，可选 |

## h3Prompt 的结构（逐字对账）

写法见 `references/magi-prompt.md`。骨架（多镜时 N>1）：

```text
Create a {总秒}-second {N}-shot video in {aspectRatio}, HARD CUT between shots, …（声明画幅与质感；单镜退回 shot 单数）

{主体连续性段：谁在画面、跨镜保持的特征、环境锚点}

0.00–3.00s. Close shot, static camera. …（第 1 镜）
3.00–6.50s. Close shot, push in. …（第 2 镜，起点接上一镜终点）
6.50–9.50s. Wide shot, static camera. …（第 3 镜）

Sound: …（环境声与动作声，绑画面事件；无台词写 no dialogue）
```

确定性检查：

1. **首行 `Create a {总秒}-second {N}-shot video in {aspect}, HARD CUT between shots,` 由分镜结构推导**（`magiHeader`），validate **逐字对账**；单镜时首行是 `Create a {总秒}-second shot in {aspect},`
2. **时间段行每镜 1 条、按顺序连续**，起点接上一条终点，总跨度 = 段秒数（`cutSpans`）；不写 `Same frame`／`Cut to` 这类切镜措辞
3. `Sound:` 行必须存在（无台词写 no dialogue）
4. 认领节拍的台词**逐字**写自然语言引号；有 `dialogue` 字段时以它为准（英文），validate 逐字对账；画外音用 `says in an off-screen voiceover` 并注明唇形闭合
5. 正文语言与 `promptLang` 一致；两种模式都禁角色名；每镜的运镜口语词必须出现在**自己的时间段行**里
6. 镜间相邻至少变 2 项（景别/运镜/机位）、中景后禁接中景（`shot-variation` 门）

## 时长约束链

台词秒数（按剧本语速折算）≤ 分镜 `seconds`（3–8 秒）≤ 段秒数（2–30 秒）；集 Σ段 落在剧本 `targetSeconds` ±15%。全部由 validate 逐级对账。
