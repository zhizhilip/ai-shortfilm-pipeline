# 角色四宫格（character sheet）

角色设定图按四宫格工艺（模板见本文）：**2×2 四宫格、9:16 竖版**，一张图同时给正面脸、侧脸、无脸全身、背面。它是跨集一致性的锚图——后续每个镜头挂它当人物参考。

## 默认：文字直出版（无参考图）

从小说/剧本文字出发时，还没有任何图。**不写 `@Image` 锚定**，把外貌、发型、服装、体态全部写进描述。出的四宫格本身当下游锚图。

整版提示词模板（英文，逐字照抄，只替换方括号）：

```
CHARACTER SHEET — [NAME], [AGE], [one-line temperament]. 9:16 vertical canvas, 2x2 grid, four equal panels, thin gutters, same person in every panel. Small panel labels in corners: "FACE FRONT / FACE SIDE / BODY FRONT / BACK".

Panel 1 (top left) — FACE FRONT: head-and-shoulders close-up, redrawn fresh (not a copy of any existing photo), face directly toward camera, eyes looking straight into the lens, soft normal gaze.
Panel 2 (top right) — FACE SIDE: same head-and-shoulders scale, a slight three-quarter turn only, same face.
Panel 3 (bottom left) — BODY FRONT (NO FACE): front full-body view. The panel's top edge cuts horizontally just below the chin, so the head is outside the frame: no eyes, nose, mouth or face visible; only neck, shoulders, torso, legs and shoes down to the floor.
Panel 4 (bottom right) — BACK: full back view, same standing spot as Panel 3, no face visible, hair seen from behind.

The person: [SKIN], [EYES + BROWS], [LIPS], [HAIR]. Expression: none — a blank, cold, expressionless stand-by face, mouth closed. Skin matte and finely textured with visible pores. Their personality is carried only by clothing and accessories, never by facial expression.

Wearing: [OUTFIT: garment silhouette + colour + material + wear + shoes + signature prop].

Posture: [upright / naturally stooped], shoulders [level / rounded], hands relaxed at their sides, A-pose, no gesture.

Studio: seamless flat neutral mid-grey backdrop (#808080) in all panels. Soft even neutral-white light (5000K) from the front, low contrast, gentle natural shadow only under the feet. No colour cast, no warm or cool tint, no dramatic or directional lighting, no rim light, no vignette. Same exposure in every panel.

AVOID —
FACE: no smile, no laughing, no expression, no beauty-filter or glossy skin, no idol makeup, no enlarged eyes, no face change between panels, no face in Panel 3 or Panel 4.
BODY: no pose change, no clothing redesign, no added props, no height change.
LIGHT: no colour tint, no warm or cool grade, no strong shadows, no rim light, no spot lighting.
FORMAT: no environment background, no second person, no text other than the small panel labels, no watermark.

Photoreal, real skin texture, identical character identity across all four panels.
```

要替换的方括号：`[NAME]`、`[AGE]`、`[one-line temperament]`、`[SKIN]`、`[EYES + BROWS]`、`[LIPS]`、`[HAIR]`、`[OUTFIT]`、`Posture` 两处。其余承重句不要改。

**写进 FACE 的信息**：肤色与质感、眼型与眼神、眉、鼻、唇、发型发色、疤痕/痣/皱纹等可辨识特征。年龄感写进 `[AGE]`，不写进脸。
**写进 OUTFIT 的信息**：形制（民国长衫/粗布短打/西装）、颜色、材质、磨损（补丁、油渍、开线）、鞋、随身配饰。**只写这一层**——人物卡 `persona.appearance` 可以写气质，四宫格只写画得出来的东西。

## 承重句（一条都不能删）

- `9:16 vertical canvas, 2x2 grid`——画幅与排版，下游视频按 9:16 挂锚，方图会裁偏。
- `Small panel labels in corners: "FACE FRONT / FACE SIDE / BODY FRONT / BACK"`——下游靠标签认面板，P3 是无脸接口。
- `The panel's top edge cuts horizontally just below the chin`——P3 头出画，防模型给无脸格画脸。
- `blank, cold, expressionless stand-by face, mouth closed`——常态脸是设计，不是缺陷；表情漂移会污染全片。
- `matte ... visible pores`——真实皮肤，磨皮脸会孵出大白棚光。
- `neutral-white light (5000K) from the front`——正面白光，禁侧光/戏剧光/冷暖偏色。
- `#808080` + `no environment background`——平涂灰底可抠，禁墙/地/环境。
- `no second person`——人数锁死。
- `redrawn fresh (not a copy of any existing photo)`——防把参考图原样复刻（机位污染）。
- `same standing spot as Panel 3`——P4 与 P3 同站位，背面才对得上。

## 参数（四宫格硬参数）

| 参数 | 值 | 说明 |
|---|---|---|
| 画幅 | 9:16 | 竖版，四宫格顶满 |
| 分辨率 | 4K + 极致画质 | 下游平台定 |
| 背景 | `#808080` 中性灰 | 平涂无环境，可抠 |
| 光照 | 5000K 正面白光 + 低对比 | 只脚底有软影；禁色偏/暖调/冷调/强影/轮廓光/聚光/暗角 |
| 构图 | 2×2 等分 + thin gutters + 角上小标签 | 轻框律：重框/标题横幅会诱发模型多画框 |
| 面板 | P1 头肩特写 / P2 侧 3/4 / P3 无脸全身（下巴下切边）/ P4 背面全身 | P3 头出画，P4 同 P3 站位 |
| 参考图 | 最多 2 张（Image1 脸 / Image2 无头服装） | 双参考分供 |
| 负面 | AVOID 四分类（FACE/BODY/LIGHT/FORMAT） | 不多加、不乱加 |
| 权重语法 | **不用**（无 `::`、无 `()`） | 靠段序与浓度克制 |

## 有参考图时：双参考分供

手里已经有「正面定妆照」和「无头服装图」时，把上面模板开头替换成下面这段（其余不变）：

```
The reference images supply appearance only; pose, framing, lighting and background are set by these instructions.

{{Image 1}} is the ONLY source of the face, head and hair: facial structure, eye colour, hair and headpiece details. {{Image 2}} is a headless garment image and is the ONLY source of clothing, shoes, stockings and body proportion. It contains no face, so never take or invent a face from it. Every face, hair and headpiece detail in all four panels follows {{Image 1}} exactly; the face shape must match {{Image 1}} in every facial panel.
```

`image.sheet` 里要保留这两行；validate 会检查参考图行不描述参考图角度。

## AVOID（写进 `negativePrompt`，四分类）

```
no smile, no laughing, no expression, no beauty-filter or glossy skin, no idol makeup, no enlarged eyes, no face change between panels, no face in Panel 3 or Panel 4; no pose change, no clothing redesign, no added props, no height change; no colour tint, no warm or cool grade, no strong shadows, no rim light, no spot lighting; no environment background, no second person, no text other than the small panel labels, no watermark
```

角色四宫格**不写画风**——画风由下游出图时定；风格词（animation/illustration 等）也不许写进负面，同样会摊薄权重。

## 危险词替换（四宫格禁忌词 → 安全说法）

和主技能 6.6 同一张表，精化时遇到就换：

| ❌ 危险词 | ✅ 替换 |
|---|---|
| ultra detailed / hyper detailed | balanced detail / selective fine detail |
| micro detail everywhere | detail concentrated only on meaningful surfaces |
| wet glossy | subtle reflections with strict wet/dry boundaries |
| cinematic bokeh | clean blurred background |
| beautiful lighting | motivated key light, controlled bounce, protected highlight texture |
| no extra people | single clearly framed subject, empty surrounding space |
| 裸词 cinematic | 具名光学 + 时段 + grade + 参考行 |

四宫格模板本身已避开这些词，替换表用于补写 FACE/OUTFIT 时自检。

## 两阶段神态（别把 P1 做成蜡像）

四宫格只给「常态脸」（blank stand-by face），**不给戏剧瞬间**。戏剧性瞬间（哭/笑/怒/惊）属于正片或视频，不要往四宫格里塞——塞了既压不住表情又污染锚图。

模板有张力：`Expression: none` 但 P1 要「眼睛看镜头」。实操按「P1 允许极轻微正常凝视，整张脸保持 blank」执行，别做成空白蜡像；P2–P4 一律无表情、无戏剧感。

## fail-points（一票否决，出现即重生成，不修补）

1. 半身（只到腰/胸）→ 重生成。
2. 裁脚 / 裁鞋 → 重生成。
3. 粗框 / 标题横幅 / 多余文字 → 重生成。
4. 色偏（暖/冷/绿）→ 重生成。
5. 四面板不是同一人 / 脸漂移 → 重生成。
6. P3/P4 出现脸 / 所有面板都看得见完整头 → 重生成。
7. 背景有环境（房间/墙/地板纹理）→ 重生成。
8. 出现第二个人 / 手部动作 / 道具乱加 → 重生成。

补充：为了塞细节把人物压扁（四格等大，细节让位不压人）；服装与 `persona.appearance` 打架（以四宫格为准，别各写一套）；画成方图/横图（模板第一行写死 9:16）。
