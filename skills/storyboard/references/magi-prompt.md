# MAGI 视频提示词 · 写法规范（内化版）

MAGI 分镜单式规范**内化成本 skill 自带文档——不依赖任何外部 skill**。写每段的 `h3Prompt` 照这份做（字段名沿用 `h3Prompt` 以兼容工具链，内容一律是 MAGI 格式），结构部分有质量门逐字对账。

**正文内容怎么写（镜头怎么排、动作要做得完、情绪怎么物理化、声音怎么分层、不写画风）见 `shot-writing.md`，本文只讲 MAGI 特有的写法和结构。**

## 一句话打法

MAGI 吃的是**分镜单式自然语言**：先声明时长与画幅（多镜时声明总秒数与镜数），再交代谁在画面里（跨镜头保持的特征），然后**按镜头逐条写时间段行**——每条一个机位、一段连续动作，镜与镜之间用画面本身咬合（硬切由剪辑实现，正文里不写「Cut to」）；最后一句声音。**不要** H3 的字段名、`[Shot k]` 标记、`<Picture k>` 引用、时间码 `00:00.000`、`<d>` 台词块——那些是另一套协议的语法，MAGI 会当正文读进去。

## 语言分工

- **默认整条英文**（`promptLang: 'en'`）。禁角色名（用 an old man 这类通用身份），门盯着。
- **台词写自然语言**：`the old man says: "..."` —— 台词逐字进英文引号（一个标点都不许动，门逐字对账），说话人写身份不写编号。台词本身也写英文（`dialogue` 字段）。
- `promptLang: 'zh'` 可切整条中文（首行声明、时间段行、声音行都有中文版）。**禁角色名这一条不跟着语言变。**

## 结构（validate 逐字对账的部分）

```text
Create a {总秒}-second {N}-shot video in 16:9, HARD CUT between shots, {画幅/质感简句：photorealistic …}.
（空行）
{主体连续性段：谁在画面里、哪些特征跨镜头保持、环境锚点、画面里只允许什么在动}
（空行）
0.00–4.00s. Close shot, static camera. {这一镜发生什么：动作、谁做了什么、手落在哪}。
4.00–7.00s. Medium shot, slow push in. {下一镜：换景别/机位/动作，画面从上一镜的落点接上}。
7.00–10.00s. Wide shot, static camera. {收束镜}。
（空行）
Sound: {环境声、动作声，一句绑一个画面事件；没有台词就写 no dialogue}
```

- 首行 `Create a {总秒}-second {N}-shot video in {aspect}, HARD CUT between shots,` **由分镜秒数、镜数与顶层 aspectRatio 推导**（单镜时退回 `Create a {总秒}-second shot in {aspect},`）——改了秒数/镜数忘改提示词，validate 当场拦。
- 时间段行**每镜恰好 1 条、按顺序连续排**：前缀是「起点–终点s.」，起点接上一镜的终点，总跨度等于段秒数（`cutSpans` 逐段对账）。
- `Sound:` 行必须存在（可写 no dialogue）。
- 镜与镜之间**不写切镜措辞**（`Same frame`、`Cut to the…`、`[Shot 2]`）——硬切是剪辑与生成参数的事，正文只把每个镜头的起止与内容写清楚。运镜写在该镜自己的时间段行里。

## 运镜词用口语

内容规则（一镜一个主运镜、写成动作句）见 `shot-writing.md`。MAGI 吃自然语言，机位词用**口语写法**并落在自己的时间段行里：

static camera / slow push in / slow pull out / slow pan right / slow pan left / slow tilt up / slow pedestal up / tracking shot / handheld camera / arc shot

镜别用 close shot / medium shot / wide shot / extreme wide shot / close-up。**不要**用 H3 的大写词表写法（Static Shot 那种）当唯一运镜依据——门认的是口语串。

## 动作写法遵循 shot-writing.md 的动作语法

`shot-writing.md` 的「动作写运动语法」四条规则对 MAGI 同样强制：主动作三段式（抓取—路径—落点）、一镜一个主动作、节奏词绑定部位、物理约束写进动作。多镜时**每镜各写一个能做完的主动作**，不要在一镜里塞两个。示例：

```text
4.00–7.00s. Close shot, static camera. A hand reaches in, fingertips pinch the top of a dark stone piece, lifts it clean off the board, glides it along the rank line, settles it into the central square, then withdraws to the edge of the board; every other piece on the board stays perfectly still.
```

末句 `every other piece stays still` 是三段式的收尾件——不写它，模型会让整盘棋子跟着手一起动。

### 空间锚也要写进正文

`shot-writing.md` 的「必要元素钉死方位」对 MAGI 同样强制：每镜时间段行开头先锚空间——光源、桌面、人物侧位、门／坑口，用画面方位词钉死；一镜之内元素不许换边。多镜时**每一镜都重新锚一次**（切镜后机位变了，方位也跟着变）。

```text
0.00–4.00s. Wide shot, static camera. The pendant lamp hangs above the table, its narrow pool of cold white light pinning the chessboard dead-centre; the man in black sits on the south side facing north, the man in white opposite facing south, nothing else on the table, walls and floor swallowed in black. A hand reaches in and sets the first piece on an empty board, then withdraws; every other piece stays still.
```

## 说话人与台词

- 台词逐字、说话人身份写在引号外（见 `shot-writing.md`）。MAGI 没有专用标记：`the old man calls out: "Hold the door — the fog's coming."`
- **画外音**：`says in an off-screen voiceover, lips remain completely closed`
- 画面里真实可见的文字（招牌、字条）用英文双引号原样引用，不翻译
- 一整段没有任何台词时，首行或声音行写明 `no dialogue`

## 声音

环境与动作声进 `Sound:` 一句（可以有 1–2 句）；台词、歌声、剧内音乐写在对应时间段行里；配乐（角色听不见的）同样写在 `Sound:` 后或单起一句 `Music: …`，没有就不写。**声景也是动作指令，画面改了声景一起改。**

## 构图锚在 MAGI 里怎么落

本管线不出分镜图，MAGI 的构图锚只有文字：`blocking` 钉人物开场的左右与朝向，六个量化字段（焦距／机位／构图／视线／焦点／稳定性）钉每一镜，时间段行开头再钉空间（光源、桌面、人物侧位、门／坑口）。多镜时**每镜的机位与景别自己说清**，不靠图——没有图可指，就别依赖图。

## 常见错误

- 把 H3 字段名（`integrated_multimodal_description:` 等）写进提示词——MAGI 不认，效果不稳
- 时间段不写或写成秒数其他格式（`第 4 秒`、`00:04`）——按「起.止s.」两位小数写，多镜时序列连续
- 一镜塞两个动作（如先走子再握手）——拆成两镜，一镜一个主要动作
- 动作落点偏晚——MAGI 常见病，写清楚时间段边界；必要时用首尾帧锁
- 写了切镜措辞（`Cut to`、`[Shot 2]`）——硬切是剪辑实现的，正文写了会被当成画面内容
