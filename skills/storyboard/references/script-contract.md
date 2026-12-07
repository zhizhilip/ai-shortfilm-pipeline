# 上游 script.json 契约

storyboard 的 `seed` / `validate` 吃的是两个剧本 skill 产出的同一份结构：

- `long-form-writing`（长篇 / 多集）→ `<剧名>-script.json`
- `novel-shortfilm`（≤ 3 分钟短片）→ `<剧名>-script.json`

两者结构相同，分镜一视同仁。本文件是分镜这一侧的**消费契约**：剧本改了哪几个字段、分镜会怎么跟着变。

## 顶层

```json
{
  "source": "示例剧名",
  "params": { "charsPerSecond": 4.5, "actionSeconds": 2.5 },
  "episodes": [ { "ep": 1, "targetSeconds": 120, "scenes": [ … ] } ]
}
```

- `params.charsPerSecond`：台词秒数折算系数（long-form-writing 默认 4.5，novel-shortfilm 固定 3.5）。**分镜不写死系数**——validate 的「台词装得下」按这里的值算。
- `params.actionSeconds`：无台词动作拍默认秒数（默认 2.5）。seed 用它给每拍算预估秒数。
- `episodes[].targetSeconds`：**每集**目标时长；每集 ±15% 是 `ep-duration` 门（不是顶层字段）。

## 场与拍

```json
{
  "sceneId": "S02",
  "lighting": "浓雾清晨",
  "characters": ["C01", "C03"],
  "props": ["P01"],
  "flow": [
    { "action": "冷开场：一个年轻女人抱着旧箱子，在雾里的土路上跑……" },
    { "speaker": "C03", "line": "All aboard! Hold tight, the fog is turning foul.", "delivery": "voice raised" }
  ]
}
```

- 拍在 `flow[]` 里：带 `line` 的是台词拍（配 `speaker`、可带 `delivery`），其余是动作拍（`action`）。**没有 `beats[]` 数组**；分镜的 `beats:[起,止]` 是 `flow` 下标（1 起），由 `expandScript` 自动编号。
- `scenes[].characters`：**可写 cast id（`C01`），也可写角色名**。分镜对账时先按 id、再按 cast 的 name/alias 归一；两边对不上就报 `refs` 或 `cast` 门。
- `scenes[].props`：同理，`P01` 或道具名。
- `scenes[].lighting`：光照状态，分镜原样带进段卡与批次单；`scenes[].artSceneId` 可选，用来对 art-bible 的场景 id。
- 台词拍的秒数由剧本按 `charsPerSecond` 算好，分镜**不重新估**。

## 分镜读哪些字段

`episodes[].ep` / `targetSeconds`、`scenes[].sceneId` / `artSceneId` / `lighting` / `characters` / `props` / `flow[]`（`action`、`line`、`speaker`、`delivery`）、`params.charsPerSecond` / `actionSeconds`。

分镜**不读**：`novel-outline` 的 outline.json（本管线已不接）、旧版 `novel-script` 的任何字段。两版剧本 skill 的样例字段若不一致，以它们各自的 `SKILL.md` 与 `schema.md` 为准——分镜只消费上面这些。
