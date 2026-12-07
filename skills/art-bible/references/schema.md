# art-bible.json 结构

一份美术设定集：角色 + 场景 + 叙事道具。它是 `storyboard` 的 `--bible` 输入，也是本 skill 报告/校验的唯一数据源。

```json
{
  "source": "示例剧名",
  "lang": "zh",
  "dynasty": "民国",
  "summary": "示例：一部民国背景短片的摘要，3–5 句，报告顶部显示。",
  "characters": [ /* 角色卡 */ ],
  "scenes": [ /* 场景 */ ],
  "props": [ /* 叙事道具 */ ]
}
```

## 顶层

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `source` | 是 | 剧名/书名，报告标题用 |
| `lang` | 是 | 报告语言，默认 `zh` |
| `dynasty` | 否 | 具体朝代/年代（`明`/`北宋`/`民国`），场景与道具的形制按它写；不填就跳过 |
| `summary` | 是 | 故事摘要，3–5 句，报告顶部显示 |
| `characters` | 是 | 角色卡数组 |
| `scenes` | 是 | 场景数组 |
| `props` | 是 | 叙事道具数组（可为空） |

## 角色卡

```json
{
  "id": "C01",
  "name": "Mira",
  "aliases": ["Miss"],
  "importance": "protagonist",
  "oneLiner": "拎着一只旧箱子、独自赶路的年轻女子。",
  "persona": {
    "gender": "女",
    "ageRange": "二十出头",
    "identity": "旅人/寻亲者",
    "appearance": "身形清瘦，短发贴额……",
    "personality": ["克制", "警觉", "倔"],
    "temperament": "说话前先停半拍。",
    "motivation": "确认父亲是否还活着。",
    "arc": "从躲藏到开口。",
    "relationships": [{ "name": "Cole", "relation": "同路的陌生人" }],
    "evidence": ["她把箱子换到另一只手上。"]
  },
  "image": {
    "prompt": "正面定妆照，英文，禁止出现人名",
    "promptLocal": "上面那条的本地语言译文",
    "negativePrompt": "英文逗号分隔",
    "tags": ["character sheet", "1920s China"],
    "sheet": "四宫格设定图整版提示词，英文，禁止出现人名"
  },
  "voice": {
    "timbre": "偏低的女声，尾音轻",
    "pitch": "中低",
    "pace": "慢",
    "accent": "轻微地方口音",
    "emotion": "克制",
    "referenceHint": "像在雾里压着嗓子问路的人",
    "prompt": "A low female voice, early twenties, English only."
  }
}
```

`id` 建议必填：`C01` 这种角色码，下游分镜用它对账；缺了 `combine` 会按顺序补。

## 场景

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | `S01`，全局唯一 |
| `name` | 是 | 中文场景名 |
| `primary` | 是 | 是否主场景 |
| `summary` | 是 | 设计意图，不是户型说明 |
| `anchors` | 3–5 | `{name, desc}`，可画可认可核对 |
| `lighting` | ≥1 | `{state, prompt}`，state 中文、prompt 英文 |
| `image.prompt` | 是 | 空景主视角，英文，**必须无人** |
| `image.negativePrompt` | 是 | 英文，**必须禁人** |
| `image.sheet` | 是 | 空板/9 宫格整版指令，英文 |
| `image.tags` | 是 | 英文标签 |
| `variantOf` / `changes` | 否 | 变体母场景 id + 改了什么 |
| `usage` | 否 | `{episodes, beats}` |

## 道具

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | `P01` |
| `name` | 是 | 中文道具名 |
| `scale` | 是 | `手持级`/`桌面级`/`家具级`，对应英文必须进提示词 |
| `summary` | 是 | 戏剧功能 |
| `anchors` | 3–5 | 经得起特写的特征 |
| `states` | ≥1 | `{state, prompt}`，每个状态一张参考 |
| `relatedScenes` / `carriedBy` | 否 | 场景 id / 谁带着 |
| `image.prompt` | 是 | 白底主视角，英文，**无手**、带尺度短语 |
| `image.negativePrompt` | 是 | 英文，**禁人禁手** |
| `image.sheet` | 是 | 白底 hero 资产整版，英文，**pure white background** |
| `image.tags` | 是 | 英文标签 |
| `usage` | 否 | `{episodes, beats}` |

## 语言分工

| 字段 | 语言 |
| --- | --- |
| `name` / `aliases` / `persona.*` / `voice` 六项 / `summary` / `anchors` / `states.state` / `lighting.state` | 本地语言（`lang`） |
| `persona.evidence` | 原文语言，**逐字引用** |
| `image.*` / `voice.prompt` / `lighting.prompt` / `states.prompt` / `tags` | **永远英文** |

## 质量门

角色：结构、`importance` 枚举、引文逐字、出图提示词不含人名、语言分工、同批提示词不雷同。

场景道具：锚点 3–5、光照 ≥1、空景禁人、提示词全英文、不含角色名、变体完整、道具状态 ≥1、尺度短语、禁手、纯白背景。

校验：

```bash
node scripts/art-bible.mjs validate <剧名>-bible.json [<book.txt>]
node scripts/art-bible.mjs checkup <剧名>-bible.json
```
