# AI 短剧流水线（ai-shortfilm-pipeline）

> English: [README.en.md](README.en.md)

> English summary: a four-skill AI short-film pipeline — script (long-form / short-form) → art bible (character sheets, scene plates, prop assets) → storyboard with MAGI / Seedance prompts. Pure Markdown + Node scripts, no API keys, no bundled models. See the Chinese sections below for details.

四个技能组成的 AI 短剧生产管线：从剧本到分镜、美术设定、图像与视频提示词。技能本身是纯 Markdown + Node 脚本，不绑定某个 AI 工具：DSH、Claude Code 等支持「技能/指令文件」的 agent 可以自动加载，也可以手动把 `SKILL.md` 喂给任意模型。

## 流程图

```mermaid
flowchart TD
    A["剧本梗概 / 小说"] --> B{"篇幅"}
    B -->|"长篇"| C["long-form-writing"]
    B -->|"≤3 分钟"| D["novel-shortfilm"]
    C --> E["script.json<br/>只装戏：场次、拍、台词"]
    C --> F["art.json<br/>只装设定：人物、场景、道具"]
    D --> E
    D --> F
    E --> G["storyboard"]
    F --> H["art-bible"]
    G --> I["storyboard.json<br/>分镜 + MAGI / Seedance 提示词"]
    H --> J["剧名-bible.json<br/>角色四宫格 / 场景空板 / 道具白底"]
    I --> K["视频生成"]
    J --> L["图像生成"]
    J -.->|"设定图挂到分镜参考"| G
```

文字版：

```
剧本梗概
  ├─ /long-form-writing（长篇）  或  /novel-shortfilm（短片）
  │     → script.json（剧本数据） + art.json（美术清单）
  ├─ art.json    → /art-bible        → 角色四宫格 / 场景空板 / 道具白底提示词 → 出图
  └─ script.json → /storyboard → 分镜 + MAGI / Seedance 视频提示词 → 出视频
```

两个 json 各管一段：`script.json` 只装戏（场次、拍、台词），`art.json` 只装设定清单（人物、场景、道具）。两条支线可以并行，也可以先美术后分镜（分镜要挂设定图）。

## 四个技能

| 技能                   | 输入                              | 产出                                           | 不做什么                   |
| -------------------- | ------------------------------- | -------------------------------------------- | ---------------------- |
| `long-form-writing` | 长篇梗概 / 小说                       | 剧本 docx + `script.json`，美术 docx + `art.json` | 不写分镜、不出图               |
| `novel-shortfilm`    | 一句话想法（≤3 分钟）                    | `script.json` + `art.json`                   | 长篇走 long-form-writing |
| `art-bible`          | 小说 / 剧本 / `art.json`            | `<剧名>-bible.json` + Markdown + 评审报告          | 不出图，只产提示词              |
| `storyboard`   | `script.json` + 可选 `bible.json` | `storyboard.json` + 分镜报告 + MAGI/Seedance 提示词 | 不写剧本、不出分镜图             |

## 快速开始

- **A. 支持技能的 agent（DSH / Claude Code 等）**：把 `skills/` 下的四个目录放进它的技能目录（如项目里的 `.agents/skills/`），会自动加载；
- **B. 任意 AI 对话工具**：把对应技能目录里的 `SKILL.md` 粘贴给模型，脚本手动跑；
- **C. 纯手动**：按 `SKILL.md` 的步骤自己走，脚本照样能跑。

至少需要 Node.js（跑脚本用）。然后跑自测：

```bash
node skills/art-bible/scripts/selftest.mjs
node skills/storyboard/scripts/selftest.mjs
```

跑示例《The Crossing》：

```bash
# 校验设定集
node skills/art-bible/scripts/art-bible.mjs validate \
  skills/art-bible/examples/The-Crossing-bible.json

# 校验分镜（挂剧本 + 设定集）
node skills/storyboard/scripts/storyboard.mjs validate \
  skills/storyboard/examples/The-Crossing-storyboard.json \
  --script skills/storyboard/references/test-fixtures/upstream/The-Crossing-script.json \
  --bible  skills/art-bible/examples/The-Crossing-bible.json
```

## 示例：The Crossing

一部虚构的约两分钟民国河渡短剧（中文正文、英文提示词），用来演示整条管线：

- `skills/art-bible/examples/The-Crossing-bible.json` — 4 角色 + 3 场景 + 2 道具的完整美术设定集；
- `skills/storyboard/examples/The-Crossing-storyboard.json` — 1 集 / 5 段 / 17 镜 / 121 秒；
- `skills/storyboard/references/test-fixtures/upstream/` — 上游剧本、选角、美术、大纲数据，自测也吃这一份；
- `skills/art-bible/examples/The-Crossing-bible-report.html` — 设定集评审报告，浏览器直接打开；
- `skills/storyboard/examples/The-Crossing-storyboard-report.html` — 分镜报告（分集段卡 / 配音对齐 / MAGI 与 Seedance 复制按钮）。

## 质量门

所有质量门都是脚本确定性检查，不调模型、不花额度：

- `art-bible`：锚点 3–5、无人无手、白底可抠、提示词英文、引文逐字、变体完整；
- `storyboard`：节拍全覆盖、段 2–30 秒、镜 3–8 秒、景别一致、台词逐字、禁人名/禁衣物/禁眼色、27 道门。

## 关于工艺

各技能的纪律与模板都内化在自身的 `references/` 里，运行本仓库不需要任何外部工具。

## English Summary

A pipeline of four skills for producing AI short films:

- **long-form-writing** — long-form script writing (docx + `script.json`, art docx + `art.json`);
- **novel-shortfilm** — a ≤3-minute short script (single-session, `script.json` + `art.json`);
- **art-bible** — art bible: character turnaround sheets, scene plates, prop assets (prompts only, no image generation);
- **storyboard** — storyboard segments (2–30s, 1–4 shots) with MAGI and Seedance V8 prompts, plus a review report.

Pure Markdown + Node.js scripts. No API keys, no third-party dependencies.

```bash
node skills/art-bible/scripts/selftest.mjs
node skills/storyboard/scripts/selftest.mjs
```

Sample: `skills/art-bible/examples/The-Crossing-bible.json` (4 characters / 3 scenes / 2 props) and `skills/storyboard/examples/The-Crossing-storyboard.json` (1 episode / 5 segments / 17 shots / 121s).

License: MIT.

## 目录

```
skills/
├── long-form-writing/     长篇写作（只含 SKILL.md）
├── novel-shortfilm/        短片剧本（只含 SKILL.md）
├── art-bible/              美术设定集（SKILL.md + references + scripts + examples）
└── storyboard/       分镜与视频提示词（SKILL.md + references + scripts + examples）
```

## 依赖

- Node.js（建议 20+；脚本零第三方依赖）
- 任意支持 Markdown 技能/指令的 AI 工具，或手动把 `SKILL.md` 给模型

## License

MIT
