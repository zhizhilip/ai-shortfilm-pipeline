# AI Short-Film Pipeline (ai-shortfilm-pipeline)

> 中文: [README.md](README.md)

A four-skill pipeline for producing AI short films: from script to storyboard, art bible, image prompts and video prompts. The skills themselves are plain Markdown + Node scripts and are not tied to any single AI tool: agents that support skill/instruction files (DSH, Claude Code, etc.) can load them automatically, or you can paste a `SKILL.md` into any model manually.

## Pipeline

```mermaid
flowchart TD
    A["Script outline / novel"] --> B{"Length"}
    B -->|"Long-form"| C["long-form-writing"]
    B -->|"≤ 3 min"| D["novel-shortfilm"]
    C --> E["script.json<br/>story only: scenes, beats, dialogue"]
    C --> F["art.json<br/>art only: characters, scenes, props"]
    D --> E
    D --> F
    E --> G["storyboard"]
    F --> H["art-bible"]
    G --> I["storyboard.json<br/>shots + MAGI / Seedance prompts"]
    H --> J["<title>-bible.json<br/>character sheets / scene plates / prop assets"]
    I --> K["Video generation"]
    J --> L["Image generation"]
    J -.->|"setting images become storyboard references"| G
```

Plain text:

```
Outline
  ├─ /long-form-writing (long-form)  or  /novel-shortfilm (short-form)
  │     → script.json (script data) + art.json (art list)
  ├─ art.json    → /art-bible        → character sheets / scene plates / prop prompts → images
  └─ script.json → /storyboard → shots + MAGI / Seedance video prompts → video
```

The two JSON files split responsibilities: `script.json` holds the story only (scenes, beats, dialogue); `art.json` holds the art list only (characters, scenes, props). The two branches can run in parallel, or art first (storyboards reference the setting images).

## The Four Skills

| Skill | Input | Output | Does not |
| --- | --- | --- | --- |
| `long-form-writing` | Long-form outline / novel | Script docx + `script.json`; art docx + `art.json` | No storyboard, no images |
| `novel-shortfilm` | One-line idea (≤ 3 min) | `script.json` + `art.json` | Long-form goes to `long-form-writing` |
| `art-bible` | Novel / script / `art.json` | `<title>-bible.json` + Markdown + review report | No images, prompts only |
| `storyboard` | `script.json` + optional `bible.json` | `storyboard.json` + review report + MAGI / Seedance prompts | No script writing, no storyboard images |

## Quick Start

- **A. Agents with skill support (DSH / Claude Code, etc.)**: drop the four directories under `skills/` into the agent's skill directory (e.g. `.agents/skills/` in a project) and they load automatically.
- **B. Any AI chat tool**: paste the relevant `SKILL.md` into the model and run the scripts manually.
- **C. Fully manual**: follow the steps in `SKILL.md` yourself; the scripts still work.

At minimum you need Node.js (to run the scripts). Then run the self-tests:

```bash
node skills/art-bible/scripts/selftest.mjs
node skills/storyboard/scripts/selftest.mjs
```

Run the sample "The Crossing":

```bash
# Validate the art bible
node skills/art-bible/scripts/art-bible.mjs validate \
  skills/art-bible/examples/The-Crossing-bible.json

# Validate the storyboard (with script + art bible)
node skills/storyboard/scripts/storyboard.mjs validate \
  skills/storyboard/examples/The-Crossing-storyboard.json \
  --script skills/storyboard/references/test-fixtures/upstream/The-Crossing-script.json \
  --bible  skills/art-bible/examples/The-Crossing-bible.json
```

## Sample: The Crossing

A fictional ~2-minute short film set at a river ferry in the Republican era (Chinese prose, English prompts), used to demonstrate the whole pipeline:

- `skills/art-bible/examples/The-Crossing-bible.json` — full art bible: 4 characters + 3 scenes + 2 props;
- `skills/storyboard/examples/The-Crossing-storyboard.json` — 1 episode / 5 segments / 17 shots / 121 seconds;
- `skills/storyboard/references/test-fixtures/upstream/` — upstream script, cast, art and outline data; the self-tests also use it;
- `skills/art-bible/examples/The-Crossing-bible-report.html` — art-bible review report, open it in a browser;
- `skills/storyboard/examples/The-Crossing-storyboard-report.html` — storyboard report (episode segment cards / audio alignment / copy buttons for MAGI and Seedance prompts).

## Quality Gates

All gates are deterministic script checks — no model calls, no quota spent:

- `art-bible`: 3–5 anchors, no people or hands in scene plates, white-background cut-outs, English prompts, verbatim quotes, complete variants;
- `storyboard`: full beat coverage, segments 2–30s, shots 3–8s, size consistency, verbatim dialogue, no character names / wardrobe / eye colour in prompts, 27 gates.

## About the Craft

Each skill's discipline and templates are internalized in its own `references/`; running this repository requires no external tools.

## Directory Layout

```
skills/
├── long-form-writing/     long-form writing (SKILL.md only)
├── novel-shortfilm/       short-form script (SKILL.md only)
├── art-bible/             art bible (SKILL.md + references + scripts + examples)
└── storyboard/            storyboard & video prompts (SKILL.md + references + scripts + examples)
```

## Requirements

- Node.js (20+ recommended; scripts have zero third-party dependencies)
- Any AI tool that supports Markdown skills/instructions, or paste `SKILL.md` into a model manually

## License

MIT
