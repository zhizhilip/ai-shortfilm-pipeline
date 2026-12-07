#!/usr/bin/env node
// storyboard 自测：不调模型、不花额度，只验确定性逻辑。
// 每道质量门都有击穿用例——证明它真的会拦，不是一个永远为真的假测试。
// 本管线不出关键帧：任何断言都不再碰 frame / 配方 / outline。

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAMERA_MOVES,
  DEFAULT_PARAMS,
  GATE_LOG,
  MAGI_FMT,
  SEEDANCE_NEGATIVE,
  SEEDANCE_NO_SUBTITLES,
  SEEDANCE_NO_TWINS,
  SHOT_SIZES,
  STABILITY,
  computeStats,
  cutSpans,
  cutStarts,
  expandScript,
  exportPack,
  gateLogEntries,
  gateReport,
  h3Remainder,
  magiCutSlices,
  magiHeader,
  paramsOf,
  renderHtml,
  renderMarkdown,
  seedancePrompt,
  seedFromScript,
  segSeconds,
  slug,
  summarizeGateLog,
  validateStoryboard,
} from './storyboard.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const readJson = (rel) => JSON.parse(readFileSync(join(here, rel), 'utf8'));
const FIXTURE = readJson('../examples/The-Crossing-storyboard.json');
const SCRIPT = readJson('../references/test-fixtures/upstream/The-Crossing-script.json');
const CAST = readJson('../references/test-fixtures/upstream/The-Crossing-cast.json');
const ART = readJson('../references/test-fixtures/upstream/The-Crossing-art.json');
const CTX = { script: SCRIPT, cast: CAST, art: ART };

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed += 1;
}
function eq(actual, expected, label) {
  assert.equal(actual, expected, `${label} — 期望 ${expected}，实际 ${actual}`);
  passed += 1;
}
const clone = (x) => structuredClone(x);
const gate = (doc, id, ctx = CTX) => gateReport(doc, ctx).find((g) => g.id === id);

/* ---------------- 参数与字段契约（references/*.json） ---------------- */

{
  for (const f of ['fields.json', 'defaults.json', 'platforms.json', 'script-contract.md']) {
    ok(existsSync(join(here, `../references/${f}`)), `references/${f} 存在`);
  }
  const fields = readJson('../references/fields.json');
  const defaults = readJson('../references/defaults.json');
  const platforms = readJson('../references/platforms.json');

  ok(fields.cut?.outfit && fields.cut.outfit.required === false, '字段表给 outfit 留了位置且不强制');
  ok(/占位/.test(fields.cut.outfit.desc), 'outfit 明确标为占位');
  eq(defaults.aspectRatio, '16:9', '默认画幅 16:9');
  eq(defaults.promptLang, 'en', '默认 MAGI 提示词语言 en');
  eq(platforms.magi?.protocol, 'magi', '平台模板含 MAGI');
  eq(platforms.seedance?.protocol, 'seedance', '平台模板含 Seedance');

  eq(fields.cut.size.values.join(','), Object.keys(SHOT_SIZES).join(','), '字段表景别与脚本枚举一一对应');
  eq(fields.cut.camera.values.join(','), Object.keys(CAMERA_MOVES).join(','), '字段表运镜与脚本词表一一对应');
  eq(fields.cut.stability.values.join(','), Object.keys(STABILITY).join(','), '字段表稳定性与脚本枚举一一对应');
  ok(Object.keys(fields.aliases.camera).length > 0, '运镜中文别名表非空');
}

/* ---------------- expandScript ---------------- */

const expanded = expandScript(SCRIPT);
eq(expanded.size, 6, '剧本六集全部展开');
const e1 = expanded.get(1);
eq(e1.scenes.length, 2, '第 1 集两场');
eq(e1.scenes[0].beats.length, 13, '第 1 场 13 拍');
eq(e1.scenes[1].beats.length, 22, '第 2 场 22 拍');
eq(e1.scenes[0].beats[0].kind, 'action', '第 1 拍是动作');
eq(e1.scenes[0].beats[0].seconds, 2.5, '动作按 2.5 秒计');
eq(e1.scenes[0].beats[2].speaker, 'C03', '台词带说话人');
eq(e1.targetSeconds, 120, '目标秒数带出来');
eq(expandScript(null).size, 0, '空剧本不崩');

/* ---------------- MAGI 骨架推导 ---------------- */

eq(magiHeader([{ seconds: 3 }, { seconds: 3 }, { seconds: 4 }], '16:9'), 'Create a 10-second 3-shot video in 16:9, HARD CUT between shots,', '首行时长画幅声明从分镜结构推导（多镜）');
eq(magiHeader([{ seconds: 4 }], '16:9'), 'Create a 4-second shot in 16:9,', '单镜仍是 shot 口径');
eq(cutStarts([{ seconds: 3 }, { seconds: 4 }, { seconds: 3 }]).join(','), '0,3,7', '切点 = 前面分镜秒数累计');
eq(JSON.stringify(cutSpans([{ seconds: 3 }, { seconds: 4 }, { seconds: 3 }])), JSON.stringify([[0, 3], [3, 7], [7, 10]]), '时间段 = [切点, 切点+秒数] 区间');
eq(MAGI_FMT.span(0, 3), '0.00–3.00s.', '时间段行格式 起.00–止.00s.');
eq(MAGI_FMT.soundHead, 'Sound:', '声音行头');
{
  const slices = magiCutSlices('Create a 6.00-second shot in 16:9,\n\n0.00–3.00s. first line\n3.00–6.00s. second line\n\nSound: x', 2);
  ok(slices[0].includes('first line') && !slices[0].includes('second line'), '时间段行切片互不越界');
  ok(slices[1].includes('second line') && !slices[1].includes('Sound'), '切片不吃到 Sound 行');
}
ok(h3Remainder('He says "你好" softly.').includes('He says') && !h3Remainder('He says "你好" softly.').includes('你好'), '台词从正文剥离（引号逐字）');
eq(segSeconds({ cuts: [{ seconds: 3 }, { seconds: 4.5 }] }), 7.5, '段秒数 = 分镜求和');

/* ---------------- computeStats ---------------- */

const stats = computeStats(FIXTURE, SCRIPT);
eq(stats.totals.segments, 5, '样例五段（每段 1–4 镜）');
eq(stats.totals.cuts, 17, '样例十七个分镜');
eq(stats.totals.seconds, 121, '总秒数');
eq(stats.totals.targetSeconds, 120, '目标秒数');
ok(stats.totals.avgCutSeconds >= 5 && stats.totals.avgCutSeconds <= 8, '平均一切 5–8 秒——文戏节奏');
eq(stats.batches.length, 2, '两个生成批次（S02 浓雾清晨 / S01 晨雾）');
ok(stats.batches[0].segments.length + stats.batches[1].segments.length === 5, '批次覆盖全部段');
eq(stats.dialogue.length, 19, '第 1 集 19 句台词全部对到段和切');
ok(stats.dialogue.every((d) => /^E01-\d{2}$/.test(d.segment) && d.cut >= 1), '对齐单带段号和切序');
eq(stats.episodes[0].withLines, 5, '五段都带台词（纯画面收在镜级）');
eq(paramsOf({}).maxSegmentSeconds, DEFAULT_PARAMS.maxSegmentSeconds, '默认段上限 30 秒');
eq(paramsOf({}).maxCutSeconds, 8, '默认分镜上限 8 秒');
eq(paramsOf({}).maxCuts, 4, '默认每段最多 4 镜');
eq(paramsOf({ params: { maxCutSeconds: 4 } }).maxCutSeconds, 4, '分镜上限可调');

/* ---------------- 参数覆盖：--fields / --gates / seed 继承 ---------------- */

{
  const fields = readJson('../references/fields.json');
  const custom = clone(fields);
  custom.cut.size.values = [...custom.cut.size.values, 'custom-size'];
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].size = 'custom-size';
  ok(!gateReport(doc, CTX).find((g) => g.id === 'size-phrase').ok, '不覆盖字段表时自定义景别被拦');
  ok(gateReport(doc, { ...CTX, fields: custom }).find((g) => g.id === 'size-phrase').ok, '--fields 覆盖后自定义景别放行');

  const only = gateReport(FIXTURE, { ...CTX, onlyGates: ['coverage', 'cast'] });
  eq(only.map((g) => g.id).join(','), 'coverage,cast', '--gates 只跑点名的门');

  const seeded = seedFromScript(SCRIPT, [1, 1], '9:16', { promptLang: 'zh', params: { maxSegmentSeconds: 10 } });
  eq(seeded.aspectRatio, '9:16', 'seed 画幅');
  eq(seeded.promptLang, 'zh', 'seed 继承 promptLang');
  eq(seeded.params.maxSegmentSeconds, 10, 'seed 继承 params');
}

/* ---------------- 质量门：全绿基线 ---------------- */

eq(gateReport(FIXTURE, CTX).length, 27, '二十七道门（补 blocking 禁人名门后）');
ok(gateReport(FIXTURE, CTX).every((g) => g.ok), '样例带上游全部门通过');
{
  const gates = gateReport(FIXTURE, {});
  ok(gates.every((g) => g.ok), '不带上游也通过（对账门跳过）');
  ok(gates.find((g) => g.id === 'coverage').detail.includes('跳过'), '跳过要明说，不静默');
}
eq(gateReport(FIXTURE, CTX).map((g) => g.id).join(','),
  'coverage,segment-cap,segment-cuts,cut-length,dialogue-fit,ep-duration,crowd,segment-id,size-phrase,size-consistency,camera-phrase,h3-structure,h3-dialogue,h3-lang,prompt-no-names,blocking-no-names,id-codes,shot-variation,emotion-physical,no-simile,no-wardrobe,no-eye-color,ref-image-pure,composition,seedance-shot,refs,cast',
  '门清单与顺序稳定（27 道）');

/* ---------------- 质量门：逐门击穿 ---------------- */

// coverage — 没人认领 / 重复认领 / 区间不合法 / 整场没分镜 / 顺序倒退
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments.find((s) => s.id === 'E01-04').cuts[0].beats = [5, 5];
  const g = gate(doc, 'coverage');
  ok(!g.ok, '有节拍没人认领被拦');
  ok(g.detail.includes('没人认领'), '点名到拍');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments.find((s) => s.id === 'E01-04').cuts[0].beats = [3, 5];
  ok(gate(doc, 'coverage').detail.includes('重复认领'), '重复认领点得出切号');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].beats = [1, 99];
  ok(!gate(doc, 'coverage').ok, '节拍区间越界被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments = doc.episodes[0].segments.filter((s) => s.sceneIndex !== 1);
  ok(gate(doc, 'coverage').detail.includes('整场没有分镜'), '整场空白被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[1].sceneIndex = 2;
  ok(!gate(doc, 'coverage').ok, '场次顺序穿插被拦');
}
// segment-cap / segment-cuts / cut-length
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 31;
  const g = gate(doc, 'segment-cap');
  ok(!g.ok, '段超 30 秒被拦');
  ok(g.detail.includes('E01-01'), '点名到段');
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.cuts = [clone(seg.cuts[0]), clone(seg.cuts[0]), clone(seg.cuts[0]), clone(seg.cuts[0]), clone(seg.cuts[0])];
  ok(!gate(doc, 'segment-cuts').ok, '段内五个分镜被拦（最多 4 个）');
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  const c = clone(seg.cuts[0]);
  seg.cuts.push(c);
  ok(gate(doc, 'segment-cuts').ok, '段内两镜放行——镜间 HARD CUT');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 2.5;
  ok(!gate(doc, 'cut-length').ok, '分镜短于 3 秒被拦');
}
{
  const doc = clone(FIXTURE);
  doc.params = { maxCutSeconds: 3 };
  ok(!gate(doc, 'cut-length').ok, '上限收紧到 3 秒后原样例不再达标');
}
// dialogue-fit / ep-duration
{
  const doc = clone(FIXTURE);
  const d = stats.dialogue.slice().sort((a, b) => String(b.line).length - String(a.line).length)[0];
  const seg = doc.episodes[0].segments.find((s) => s.id === d.segment);
  seg.cuts[d.cut - 1].seconds = 3;
  const g = gate(doc, 'dialogue-fit');
  ok(!g.ok, '台词装不进分镜被拦');
  ok(g.detail.includes(`${d.segment}#${d.cut}`), '点名到切');
}
{
  const doc = clone(FIXTURE);
  for (const s of doc.episodes[0].segments) for (const c of s.cuts) c.seconds = Math.min(25, c.seconds + 2);
  ok(gate(doc, 'ep-duration').detail.includes('超'), '写超总时长被拦');
}
{
  const doc = clone(FIXTURE);
  for (const s of doc.episodes[0].segments) for (const c of s.cuts) c.seconds = 2;
  ok(gate(doc, 'ep-duration').detail.includes('欠'), '写欠总时长被拦');
}
// crowd / segment-id
{
  const doc = clone(FIXTURE);
  const cut = doc.episodes[0].segments.find((s) => s.id === 'E01-01').cuts[0];
  cut.characters = ['C01', 'C02', 'C03', 'C04'];
  ok(!gate(doc, 'crowd').ok, '四人同框无拆解说明被拦');
  cut.note = '全景交代后立刻切正反打';
  ok(gate(doc, 'crowd').ok, '带拆解说明就放行');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[3].id = 'E01-99';
  const g = gate(doc, 'segment-id');
  ok(!g.ok, '断号被拦');
  ok(g.detail.includes('E01-04'), '报出应有的段号');
}
// size-phrase / camera-phrase
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].size = '大远景';
  ok(!gate(doc, 'size-phrase').ok, '景别不在枚举里被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].camera = '推';
  ok(!gate(doc, 'camera-phrase').ok, '运镜不在 MAGI 词表里被拦');
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('a tracking shot follows her', 'the camera follows her');
  const g = gate(doc, 'camera-phrase');
  ok(!g.ok, '运镜词没写进自己的时间段行被拦');
  ok(g.detail.includes('E01-01#1'), '点名到切');
}
// size-consistency
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[3].cuts[1].shot = '固定远望，她站在店门，嘴角抿成一条线';
  const g = gate(doc, 'size-consistency');
  ok(!g.ok, '极远景写嘴角细节被拦');
  ok(g.detail.includes('嘴角'), '点名是哪个词');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[4].cuts[1].shot = '特写推近，她攥着箱沿的手指发白，远处整条街沉在雾里';
  ok(!gate(doc, 'size-consistency').ok, '特写写全景内容被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot = '中景跟拍，女子沿石板街小跑，鞋底溅起水花';
  ok(gate(doc, 'size-consistency').ok, '中景正常放行');
}
// h3-structure — 首行声明与时间段由分镜结构推导，逐字对账
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 4;
  ok(gate(doc, 'h3-structure').detail.includes('对不上'), '分镜秒数一改，首行时长画幅声明立刻对不上');
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('0.00–6.00s.', '0.00–6.50s.');
  const g = gate(doc, 'h3-structure');
  ok(!g.ok, '时间段行和分镜秒数累计不一致被拦');
  ok(g.detail.includes('时间段'), '报出哪一段时间段错了');
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('Sound:', 'Audio:');
  ok(gate(doc, 'h3-structure').detail.includes('缺 Sound 行'), '缺 Sound 行被拦');
}
// h3-dialogue / h3-lang
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments.find((s) => s.id === 'E01-01');
  seg.h3Prompt = seg.h3Prompt.replace('"The shop opens at dawn. Mind the step, the stone is wet."', 'the shopkeeper calls out.');
  const g = gate(doc, 'h3-dialogue');
  ok(!g.ok, '台词没进引号被拦');
  ok(gate(doc, 'h3-dialogue', {}).detail.includes('跳过'), '没给剧本时本门跳过并明说');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].h3Prompt += ' 浓雾弥漫。';
  ok(!gate(doc, 'h3-lang').ok, '英文提示词在引号之外混中文被拦');
}
{
  const doc = clone(FIXTURE);
  doc.promptLang = 'zh';
  ok(!gate(doc, 'h3-lang').ok, '设定中文、正文却是英文被拦——语言开关双向都管');
}
// prompt-no-names
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments.find((s) => s.id === 'E01-01');
  seg.h3Prompt = seg.h3Prompt.replace('the old shopkeeper squatting', 'Silas squatting');
  ok(!gate(doc, 'prompt-no-names').ok, 'MAGI 提示词里的人名被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot += '，Mira回头看了一眼';
  const g = gate(doc, 'prompt-no-names');
  ok(!g.ok, 'Seedance 镜头正文出现角色名被拦');
  ok(g.detail.includes('E01-01#1'), '点名到切');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot += '，Old Silas crouches';
  ok(!gate(doc, 'prompt-no-names').ok, '角色别名也拦');
}
// blocking-no-names — 走位会被原样拼进 Seedance「空间与站位声明」，写角色名就违反提示词禁人名
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].blocking = '开场只有Mira一人：她背对镜头沿石板街向前跑。';
  const g = gate(doc, 'blocking-no-names');
  ok(!g.ok, 'blocking 里出现角色名被拦');
  ok(g.detail.includes('Mira'), '点名到角色');
}
// id-codes — 不依赖 cast
ok(gate(FIXTURE, 'id-codes').ok, '干净样例代号门通过');
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].blocking = 'P01 在桌面正中，两人隔行相对相距约一米';
  const g = gate(doc, 'id-codes');
  ok(!g.ok, '走位里的 P0x 代号被拦');
  ok(g.detail.includes('blocking'), '代号门点名到字段');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot += '，镜头里没有 C03';
  ok(!gate(doc, 'id-codes').ok, '镜头正文里的代号同样拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot += '，机位 C 平移——字母后缀不构成编号模式，放行';
  ok(gate(doc, 'id-codes').ok, '普通字词里的孤立字母/年份等不误伤');
}
// composition
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].segments[2].blocking;
  const g = gate(doc, 'composition');
  ok(!g.ok, '段缺 blocking 被拦——纯参考图出片时它是唯一说清人在哪的地方');
  ok(g.detail.includes('E01-03'), '点名到段');
}
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].segments[0].cuts[0].lens;
  delete doc.episodes[0].segments[0].cuts[0].eyeline;
  const g = gate(doc, 'composition');
  ok(!g.ok && g.detail.includes('E01-01#1') && g.detail.includes('lens / eyeline'), '缺哪几项逐项点名');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].stability = '晃';
  ok(!gate(doc, 'composition').ok, 'stability 不在枚举里被拦');
}
// seedance-shot
for (const [bad, why] of [
  ['', '缺镜头正文'],
  ['A young woman runs through the fog.', '英文'],
  ['年轻女子跑了 3 秒', '写了秒数'],
  ['00:03 年轻女子停下', '写了时间码'],
  ['【镜头1】年轻女子停下', '写了镜头编号'],
  ['年轻女子停下（构图参考 @图片2）', '写了图片引用'],
  ['[Shot 2] 年轻女子停下', '写了引用标记'],
  ['年轻女子说{不劳烦}', '台词自己写了 {}'],
]) {
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot = bad;
  ok(!gate(doc, 'seedance-shot').ok, `Seedance 镜头正文${why}被拦`);
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].soundscape = '<脚步声>';
  doc.episodes[0].segments[0].music = '（低音弦乐）';
  const g = gate(doc, 'seedance-shot');
  ok(!g.ok && g.detail.includes('soundscape') && g.detail.includes('music'), '声景与配乐自带符号被拦——程序会套');
}
// refs / cast
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].characters = ['C05'];
  ok(!gate(doc, 'refs').ok, '不在该场的人物被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].props = ['P02'];
  ok(!gate(doc, 'refs').ok, '不在该场的道具被拦');
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].sceneIndex = 9;
  ok(!gate(doc, 'refs').ok, '不存在的场次被拦');
}
{
  const cast2 = clone(CAST);
  cast2.characters = cast2.characters.filter((c) => c.id !== 'C02');
  const doc = clone(FIXTURE);
  doc.episodes[0].segments.find((s) => s.cuts.some((c) => (c.characters ?? []).includes('C02'))).cuts[0].characters = ['C02'];
  const g = gate(doc, 'cast', { ...CTX, cast: cast2 });
  ok(!g.ok, 'cast.json 里没有的人物被拦——json 与 cast 脱节');
  ok(g.detail.includes('C02'), '点名到人');
}

/* ---------------- 门失败累积（日志） ---------------- */

{
  const gates = gateReport(FIXTURE, CTX);
  const entries = gateLogEntries(gates, { doc: 'e1.json', at: '2026-12-02T00:00:00Z' });
  eq(entries[0].kind, 'run', '日志首行是本次运行汇总');
  eq(entries[0].gates, 27, '汇总记录门数');
  eq(entries.length, 1, '全绿只写一行 run');
  const badDoc = clone(FIXTURE);
  badDoc.episodes[0].segments[0].cuts[0].seconds = 1;
  const badEntries = gateLogEntries(gateReport(badDoc, CTX), { doc: 'e1.json' });
  ok(badEntries.some((e) => e.kind === 'fail' && e.gate === 'cut-length'), '失败写 fail 行');
  const sum = summarizeGateLog(badEntries, gateReport(FIXTURE, CTX).map((g) => g.id));
  eq(sum.runs, 1, '汇总统计运行次数');
  eq(sum.cleanRuns, 0, '汇总统计干净运行');
  ok(sum.ranked.some((r) => r.gate === 'cut-length' && r.count >= 1), '汇总按门计数');
  ok(sum.silent.length > 0 && !sum.silent.includes('cut-length'), '没响过的门能找出来');
  eq(GATE_LOG, '.gates.jsonl', '日志文件名固定');
}

/* ---------------- Seedance 拼装 ---------------- */

{
  const segOf = (id) => FIXTURE.episodes[0].segments.find((s) => s.id === id);
  const sceneOf = (id) => expanded.get(1).scenes[segOf(id).sceneIndex - 1];
  const names = {
    char: (id) => CAST.characters.find((c) => c.id === id)?.name ?? id,
    scene: (id) => ART.scenes.find((x) => x.id === id)?.name ?? id,
    prop: (id) => ART.props.find((x) => x.id === id)?.name ?? id,
  };
  const build = (id, opts = {}) => seedancePrompt(segOf(id), { scene: sceneOf(id), names, ...opts });
  const e01 = build('E01-01');
  ok(e01.prompt.includes('[STYLE LOCK]'), 'V8 五段式：STYLE LOCK');
  ok(e01.prompt.includes('Live action, not animation, not CGI'), 'STYLE LOCK 默认物理风格锁');
  ok(e01.prompt.includes('[参考图锚定]'), 'V8 五段式：参考图锚定');
  ok(e01.prompt.includes('@图片1 = Bookshop Front'), '参考图映射用场景真名');
  ok(e01.prompt.includes('仅提供场景空间结构与光照') && e01.prompt.includes('以该图为准'), '锚定行写「仅提供…」与「以该图为准」');
  ok(e01.prompt.includes('① 时代与地点：'), 'STYLE LOCK 首子段写时代与地点');
  ok(e01.promptNoTimecode.includes('起始：') && e01.promptNoTimecode.includes('末态：'), '无时间码版用起始/末态状态链');
  ok(!e01.prompt.includes('（无参考图）'), '不写「（无参考图）」占位');
  ok(e01.prompt.includes('[空间与站位声明]'), 'V8 五段式：空间与站位');
  ok(e01.prompt.includes('GEO：'), '空间段带 GEO 地板锁');
  ok(e01.prompt.includes('[CLIP 正文]'), 'V8 五段式：CLIP 正文');
  ok(/Shot 1（[^）]*）\n【0\.00s-6\.00s】/.test(e01.prompt), '每镜一行 Shot N（景别，运镜）+ 【起-止s】时段');
  ok(e01.prompt.includes('[声音设计]'), 'V8 五段式：声音设计');
  ok(e01.prompt.includes('环境音：') && e01.prompt.includes('配乐：'), '声音段写环境音与配乐');
  ok(e01.prompt.includes('[NEGATIVE]'), 'V8 五段式：NEGATIVE');
  ok(e01.prompt.includes(SEEDANCE_NEGATIVE[0]), '负面带通用词池');

  // 多镜：段内两镜 → 两段 Shot 行 + HARD CUT
  {
    const seg = clone(segOf('E01-01'));
    const c2 = clone(seg.cuts[0]);
    c2.seconds = 3.5;
    c2.size = 'wide';
    c2.camera = 'Slow Push In';
    c2.cameraPosition = '女子 + 侧后方平视';
    c2.shot = '缓慢推近，女子跑到店门口停下，雾气从她脚边掠过';
    seg.cuts.push(c2);
    const multi = seedancePrompt(seg, { scene: sceneOf('E01-01'), names });
    ok(multi.prompt.includes('【6.00s-14.00s】'), '第二镜时间码接着第一镜');
    ok(multi.prompt.includes('HARD CUT'), '镜间 HARD CUT');
  }

  // 参考图：只有设定图一条路（sheets=all / existing）
  {
    const all = build('E01-01', { image: () => null });
    eq(all.refs.map((r) => r.kind).join(','), 'sheet,sheet,sheet,sheet,sheet', 'sheets=all：场景/人物/道具设定图无条件列出，缺失由 sheetExists 标注');
    eq(all.refs.map((r) => r.label).join('/'), 'Bookshop Front/Mira/Silas/Pell/Old Wooden Case', '映射行用真名');
  }
  {
    const part = build('E01-01', { sheets: 'existing', image: (kind, rel) => (kind === 'sheet' && rel === 'Mira-sheet.png' ? rel : null) });
    eq(part.refs.map((r) => r.kind).join(','), 'sheet,sheet,sheet,sheet,sheet', 'sheets=existing：锚定行始终列出（V8 每条 CLIP 都要挂锚）');
    eq(part.refs.filter((r) => r.missing).length, 4, '没有设定图的四条标「待出图后挂载」');
    ok(part.prompt.includes('设定图待出图后挂载'), '缺图标注在提示词里能看见');
    ok(part.prompt.includes('@图片2 = Mira'), '真实存在的设定图进映射');
  }

  // 台词与符号
  ok(build('E01-01').prompt.includes('台词：正嘴状态（嘴巴正常闭合，不说话）'), '无台词镜自动写正嘴状态');
  ok(build('E01-01').prompt.includes('台词："The shop opens at dawn. Mind the step, the stone is wet."'), '台词进引号');
  ok(build('E01-01').prompt.includes('配乐：'), '配乐写成声音设计行');
  ok(build('E01-03').prompt.includes('配乐：无配乐——以环境声与动作声为节奏。'), '没有配乐就写无配乐（并说明以环境声为节奏）');
  ok(build('E01-03').prompt.includes(SEEDANCE_NO_SUBTITLES), '单人段只加无字幕');
  ok(build('E01-01').prompt.includes(SEEDANCE_NO_TWINS), '多人同框加禁双胞胎');
  ok(!build('E01-03').prompt.includes('画风'), '不写画风——视觉风格由调用方附加');
  ok(build('E01-05').prompt.includes('台词：画外音"Nobody touches it.'), '画外音标在台词前');
  ok(build('E01-05').prompt.includes('光影：远处一点暖黄灯光熄灭后只剩锁扣的冷光'), '镜级光影有才出');
  ok(!['Mira', 'Pell', 'Silas'].some((n) => build('E01-04').prompt.split('[CLIP 正文]')[1].split('[NEGATIVE]')[0].replace(/"[^"]*"/g, '').includes(n)), '逐镜正文（台词除外）不含角色名');
}

/* ---------------- exportPack（MAGI 投产包） ---------------- */

{
  const pack = exportPack(FIXTURE);
  eq(pack.files.length, 6, '5 段 prompt.md + 一份 manifest');
  ok(pack.files.some((f) => f.path === 'E01-01/prompt.md'), '每段一个文件夹里的 prompt.md');
  const p01 = pack.files.find((f) => f.path === 'E01-01/prompt.md');
  ok(p01.content.startsWith('# E01-01 · MAGI 提示词'), 'prompt.md 带标题');
  ok(!p01.content.includes('首帧'), '不再声明首帧——本管线不出关键帧');
  ok(!p01.content.includes('关键帧'), 'prompt.md 没有关键帧说明');
  ok(p01.content.includes('---\n\nCreate a 20-second 3-shot video'), '分隔线以下是 MAGI 提示词原样');
  ok(!Object.keys(pack.manifest[0]).some((k) => k.includes('frame')), 'manifest 没有 frame 字段');
  ok(!pack.files.some((f) => f.path.includes('f1.png')), '投产包不再要 f1.png');
  const m = pack.manifest.find((x) => x.segment === 'E01-01');
  eq(m.cutStarts.join(','), '0,6,14', 'manifest 带切点时刻表（三切 = 0/6/14 秒）');
  eq(m.seconds, 20, 'manifest 记段秒数');
}
{
  const pack = exportPack(FIXTURE, { dir: 'out' });
  ok(pack.files.some((f) => f.path === 'out/manifest.json'), '--out 改导出目录');
  ok(pack.files.some((f) => f.path === 'out/E01-01/prompt.md'), '段文件夹跟着 --out 走');
}

/* ---------------- validate ---------------- */

{
  eq(validateStoryboard(FIXTURE, CTX).length, 0, '样例 validate 零问题');
  const doc = clone(FIXTURE);
  delete doc.episodes[0].segments[2].blocking;
  ok(validateStoryboard(doc, CTX).some((p) => p.includes('blocking')), '缺 blocking 在 validate 里报出来');
  const bad = clone(FIXTURE);
  bad.aspectRatio = '4:3';
  ok(validateStoryboard(bad, CTX).some((p) => p.includes('aspectRatio')), '非法画幅报出来');
}

/* ---------------- seed ---------------- */

{
  const seeded = seedFromScript(SCRIPT, [1, 1], '16:9');
  eq(seeded.episodes.length, 1, '只出第 1 集');
  eq(seeded.episodes[0].seedScenes.length, 2, '两场底稿');
  eq(seeded.episodes[0].seedScenes[0].beats.length, 13, '节拍底稿照剧本');
  eq(seeded.aspectRatio, '16:9', '画幅写进底稿');
  assert.throws(() => seedFromScript(SCRIPT, [1, 1], '4:3'), /aspectRatio/);
}

/* ---------------- slug / 枚举 ---------------- */

eq(slug('战场·泥泞战线'), '战场-泥泞战线', '场景名里的「·」变 -');
eq(slug('  Gate / Bell  '), 'Gate-Bell', '空白与斜杠归一');
eq(slug(''), 'storyboard', '空名兜底');
ok(SHOT_SIZES.medium && SHOT_SIZES.medium.zh === '中景', '景别表带中文名');
ok(CAMERA_MOVES['Push In'] && STABILITY['slight-shake'], '运镜与稳定性枚举可用');

/* ---------------- renderMarkdown ---------------- */

{
  const md = renderMarkdown(FIXTURE, CTX);
  ok(md.includes('## E01'), 'Markdown 带集标题');
  ok(md.includes('**MAGI 视频提示词**') && md.includes('**Seedance 视频提示词 · 时间码版**') && md.includes('**Seedance 视频提示词 · 无时间码版**'), '两套提示词都在（SD 两版）');
  ok(md.includes('| #1 | 0.00s |'), '分镜行带起点');
  ok(!md.includes('配方'), '分镜表没有配方列');
  ok(!md.includes('关键帧') && !md.includes('首帧'), 'Markdown 不提关键帧/首帧');
  const mdEn = renderMarkdown(FIXTURE, { ...CTX, lang: 'en' });
  ok(mdEn.includes('MAGI video prompt') && !mdEn.includes('关键帧'), '界面语言可切英文');
}

/* ---------------- renderHtml ---------------- */

{
  const html = renderHtml(FIXTURE, CTX);
  ok(html.includes('质量门 27 / 27'), '报告页眉质量门 27/27');
  ok(html.includes('配音对齐单') && !html.includes('分镜节奏带') && !html.includes('生成批次单'), '配音对齐单在，节奏带与批次单已移除');
  ok(html.includes('vp-aux'), '段卡有参考图行');
  ok(!html.includes('kf-aux') && !html.includes('kf-ph') && !html.includes('kf-done'), '段卡没有关键帧区');
  ok(!html.includes('关键帧') && !html.includes('f1.png'), '报告不出现关键帧');
  ok(!html.includes('配方'), '报告不出现配方');

  const withImg = renderHtml(FIXTURE, { ...CTX, image: (kind) => (kind === 'sheet' ? 'img/x.png' : null) });
  ok(withImg.includes('aux-in'), '给了设定图才嵌参考图');

  const en = renderHtml(FIXTURE, { ...CTX, lang: 'en' });
  ok(en.includes('Quality gates 27 / 27'), '英文报告门数同步');
  assert.throws(() => renderHtml(FIXTURE, { ...CTX, lang: 'fr' }), /zh \/ en/, '非法界面语言报错');

  // 多镜段：段头显示切数，Seedance 页签出现第二个 Shot 时间段
  const multi = clone(FIXTURE);
  const seg = multi.episodes[0].segments.find((s) => s.id === 'E01-01');
  const second = clone(seg.cuts[1]);
  second.seconds = 4;
  second.size = 'close';
  second.camera = 'Push In';
  second.cameraPosition = '男人 + 平视正面';
  seg.cuts = [seg.cuts[0], second];
  const mhtml = renderHtml(multi, CTX);
  ok(mhtml.includes('10s · 2 切'), '多镜段头显示 2 切');
  ok(mhtml.includes('【6.00s-10.00s】'), 'Seedance 页签出现第二个 Shot');
  ok(mhtml.includes('MAGI'), 'MAGI 页签仍在（多镜不影响）');
}

/* ---------------- SKILL.md 与脚本一致 ---------------- */

{
  const skill = readFileSync(join(here, '../SKILL.md'), 'utf8');
  ok(skill.includes('27 道质量门'), 'SKILL.md 写的是 27 道门');
  ok(/本管线不出分镜图/.test(skill), 'SKILL.md 写明不出分镜图');
  ok(skill.includes('script-contract.md'), 'SKILL.md 指向上游契约');
  ok(!skill.includes('novel-script'), 'SKILL.md 不再引用 novel-script');
  ok(!skill.includes('prompts.md'), 'SKILL.md 不再提全剧提示词汇总');
  ok(!skill.includes('C 垫图'), 'SKILL.md 的审计五类已改新口径');
}

console.log(`✓ ${passed} 项自测全部通过`);
