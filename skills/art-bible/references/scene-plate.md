# 场景空板与 9 宫格（scene plate）

场景按空板 / 9 宫格工艺做（模板见本文）：**先定空间与光照，再当参考图用**。环境是生成资产，不是实拍——每一次生成都要长一样，所以交付：空景主视角、一致性锚点、光照变体。

> 本文件是场景空板的施工版：流程、正文骨架、参数、失败点见本文；art-bible 只多了「锚点 3–5」「光照变体从分集反推」「变体复用」三项数据字段约束。

## 流程（六步，不可跳）

### 1. 先签核构图（写正文之前）

用 3–5 个关键词锁死，签核完再写空板：

| 维度 | 写什么 | 例子 |
|---|---|---|
| 景别 | wide / medium / close | `wide establishing shot` |
| 机位物理词 | eye-level、低机位、从地面高度、从檐下 | `low wide shot from the bank end` |
| 光学 | 24mm / 35mm / 50mm | `35mm lens` |
| 构图规则 | 负空间 30–50%、前景遮挡、焦点在九宫格交点 | `negative space 40% on the right` |
| 留白 | 给下游放人/放镜头运动的比例 | `empty foreground 30%` |
| 焦点 | 3–5 个关键词 | `focus on the patched canopy corner` |

### 2. 写空板（必须无人）

`deliberately empty, no people, no hands`——场景图必须无人，人留给下游。环境和角色是两层资产，参考图里混进人，一致性全毁。

### 3. 失败点预声明（≤10 项）

每个场景开写前先列「本场景最容易翻的车」：假天空 / 塑料草 / 过饱和 / 伪水印 / 建筑重复 / 光线方向与环境冲突 / 地面材质错 / 透视崩。这些进 `Avoid:`，逐条对应真踩过的坑，不贴通用 spam。

### 4. 复杂空间先出俯视图

多房间 / 楼梯 / 转角 / 大场面，先出俯视空间图（文字或辅助图），再出正视图；失败超 2 轮即停，改为给视频 prompt「分步调度」。

### 5. 单张 plate 还是 9 宫格

| 情况 | 用 |
|---|---|
| 这个空间只在一个时段/一个机位反复出现 | **单张空板 plate**（`image.prompt`） |
| 这个空间要在多个时段或方向反复出现 | **9 宫格**（`image.sheet`）：同一空间 9 个方向/时段 |
| 只是换天气/前景/撤道具 | **变体**：`variantOf` + `changes`，不开新景 |

单张 plate 拍「一个空间的正确光照与材质」；9 宫格拍「同一空间的 9 个方向/时段」。**能变体就别开新景。**

### 6. hero 资产先 3–5 方向签核

主场景先出 3–5 个设计方向让导演拍板，再出完整版——省 2–3 轮大改。签核记录进场景 `summary`。

## 空景主视角（`image.prompt`，正文骨架）

对齐主技能 7.3，逐项写全：

```
[场景类型 + 时段], [机位与光学], [构图规则 + 留白], [主体结构: 建筑/地形/家具], [材质: 石材/木/金属/织物 + 磨损细节], [光照: 光源方向 + 色温 + 表面反应], [空气层: 雾/尘/湿气], [色调 + grade], [画质: 4K + 极致画质 + film grain], deliberately empty, no people, no hands, no characters, no text, no watermark.
Avoid: people, hands, text, watermark, fake sky, plastic grass, oversaturated, repetitive pattern.
```

最小示例（旧宅 S01，前庭）：

```
Empty location plate, courtyard of an old grey-brick house at dawn, wide shot from the stone gate looking in along a covered wooden walkway, negative space in the mist beyond the pillars; weathered grey brick paving, patched indigo-canvas awning corner leaking a seam of light, verdigris bronze bell with its rope knot; soft even grey daylight filtering through the mist, low contrast, gentle haze and dust in the air; muted natural grade; 4K, fine film grain, deliberately empty, no people, no hands, no characters, no text, no watermark.
```

## 参数（场景图）

| 参数 | 值 |
|---|---|
| 画幅 | 按用途：16:9 / 21:9 宽景；9:16 竖屏短剧用 |
| 分辨率 | 4K + 极致画质 |
| 留白 | 30–50%（给下游放人/放镜头运动） |
| 参考图 | 多图参考：已有场景参考 + 俯视图 + 材质参考；≤5 张 |
| 光照 | 一个主光源 + 明确方向 + 色温 + 表面反应；禁无源暖光/多光源打架 |
| 负面 | ≤10 项失败点 + 通用（people/hands/text/watermark/fake sky/plastic） |

## 一致性锚点（`anchors`，3–5 个）

每个锚点要**可画、可认、可核对**：

- 好：`补丁雨棚`——靛蓝粗布上三块补丁，中间那块是月白
- 坏：`陈旧的氛围`——形容词，画不出来也核对不了

锚点是 QC 工具：生成镜头时逐条对照，少了就是漂了。

## 光照变体（`lighting`，≥1 个）

AI 换时段是**重新生成**，不是重新打灯。每个要用的时段落成完整英文提示词（不是一句「改成黄昏」）。写清：主光方向、色温、光斑/丁达尔、阴影硬度、雾/尘/水汽。

**从分集反推**：只写用得到的时段，别做全家桶。

## 9 宫格（`image.sheet`，可选）

主技能定义：同一空间 **9 个方向/时段**，不是 4 个细节面板。模板：

```
Scene lighting board, 3x3 grid, same location, same camera position, same framing, same furniture and anchors in every cell, thin gutters, no text.

Cell 1: [清晨] — [光线：低角度冷白，雾，长影]
Cell 2: [正午] — [顶光，硬阴影，高对比]
Cell 3: [黄昏] — [低角度暖橙，长影，逆光轮廓]
Cell 4: [夜] — [月光/油灯，深蓝阴影，局部暖光]
...
Cell 9: [方向/时段 9]

Keep identical architecture, materials, props and anchor details across all cells. Only the light changes.
```

单张空板就够时不用 9 宫格；只有「这个空间要在多个时段反复出现」才值得做。9 格必须是**同一个空间**的 9 个方向或时段，不是把细节特写拼成九宫格。

## 变体

能做变体就别开新景：换时间/天气/前景/撤掉某件道具，都是 `variantOf` + `changes`，复用母场景资产更一致。

## 易翻车点

1. 场景里出现人/手（空板失败）→ 重生成。
2. 锚点是形容词——QC 没法核对。
3. 光照只写一句「黄昏」——重新生成的粒度不够。
4. 光线方向与环境逻辑冲突（窗在左光在右）→ 重生成。
5. 材质统一塑料感 → 加 clean recipes（借主技能材质模块）。
6. 透视崩（多房间/夸张尺度）→ 先俯视图，再正视图。
7. 9 宫格色调不统一 → 统一色卡 + 固定 grade + 每格同光源。
8. 场景「太满」→ 留白 30–50%，给下游留空间。
9. 9 宫格拼成细节条（旧三区式）——那是旧模板，不是 9 宫格。
10. 变体没写 `changes`——生成出来和母场景分不清。
