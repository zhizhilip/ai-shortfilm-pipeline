# 叙事道具白底资产（prop plate）

道具用**白底 hero 资产工艺**（与角色四宫格、场景空板同一套材质与洁净层）：白底、可抠、无手、带尺度。材质句与洁净层用本技能内化的材质模块，但四宫格/9 宫格/正片四层的模板不适用于道具。道具图要被贴进各种镜头，拿着它的手是最常见的污染。

## 选什么

只收**叙事道具**：有特写、跨集出现、承载剧情。通常 3–8 件，跟主要角色数量一个量级。

- 收：跟人走的箱子、决定结局的密信、反复出现的铜锁
- 不收：场景陈设（归场景锚点）、一次性手部道具（镜头级提示词解决）、纯装饰

## 白底主视角（`image.prompt`）

```
Product reference shot of [道具名与形制], [材质与颜色], [尺寸参照短语], [可见细节：磨损/划痕/铭文], pure white background, no hands, no people, no text, soft even light, centered, full object in frame.
```

**尺度短语必须出现**（validate 会查）：

| `scale` | 英文短语 |
| --- | --- |
| 手持级 | `handheld scale` |
| 桌面级 | `tabletop scale` |
| 家具级 | `furniture scale` |

`image.negativePrompt` 必须包含：

```
hands, fingers, holding, person, people, text, watermark, signature, shadow on background
```

## 设定图整版（`image.sheet`）

主视角 + 状态变体 + 细节特写，一张白底版面：

```
Prop design sheet on ONE canvas, pure white background, thin gutters, no text.
Main: [道具] at [尺度短语], [角度：正面/四分之三], full object.
States: [状态 1] — [状态 2]，same object, same light.
Details: 3–5 close-ups of [锚点：锁扣划痕/墨池月牙磨痕/锁舌缺口].
No hands, no people, no shadow on background, soft even studio light.
```

## 状态变体（`states`，≥1）

道具有状态弧：合上/打开、藏着/摊开、新/旧。**每个状态一张参考**，各配完整英文提示词。

## 材质模块（写进提示词，别只写「质感好」）

- 皮革：`worn dark leather with fine creases and a dull sheen`
- 金属：`aged brass with green patina in the recesses and polished edges`
- 木材：`oiled dark wood with visible grain and chipped corners`
- 布料：`coarse indigo cotton with uneven weave and faded patches`
- 纸：`yellowed rice paper with foxing spots and soft folded edges`
- 玻璃：`thick green glass with tiny bubbles and a worn rim`

## 常见崩点

1. 提示词没写尺度——AI 把手持箱子画成行李箱尺寸。
2. 反向没禁手——道具图上多一只手，整张废。
3. 白底不纯——带阴影/渐变，抠图失败。
4. 状态只写文字不生成——每个状态都要一张独立参考。
5. 道具塞进场景锚点——场景锚点管空间，道具管物件，别混。
