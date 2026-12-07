# 上游产物夹具

这几份 JSON 是上游 skill 样例的**拷贝**，只给 `scripts/selftest.mjs` 当输入使用，让本 skill 单独拷走也能跑自测。

- `The-Crossing-art.json` / `The-Crossing-cast.json` ← 选角与美术样例，留作 `--cast` / `--art` 兼容路径的夹具；完整形态见 `art-bible/examples/The-Crossing-bible.json`
- `The-Crossing-script.json` ← 剧本样例（selftest 与示例 validate 共用；novel-shortfilm 的产物同样接受，见 `references/script-contract.md`）

- 它们不是本 skill 的样例，不要在文档里当样例引用
- 上游样例改了字段，这里不会自动跟上。需要时整份重新拷贝，再跑自测
- 本 skill 现在认 `--bible <剧名>-bible.json`（art-bible 的一份产物），也兼容旧的 `--cast`/`--art`；两个剧本 skill 的 script.json 照旧
