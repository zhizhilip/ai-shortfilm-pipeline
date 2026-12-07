#!/usr/bin/env node
/**
 * art-bible 自测：合成 / 校验 / 渲染的确定性逻辑，不调模型。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { combine, validateBible, renderMarkdown, renderHtml, seedScript } from './art-bible.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
let passed = 0;
let failed = 0;
const ok = (cond, label) => { if (cond) { passed += 1; } else { failed += 1; console.log(`✗ ${label}`); } };
const eq = (a, b, label) => ok(JSON.stringify(a) === JSON.stringify(b), `${label}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);

const bible = JSON.parse(readFileSync(join(HERE, '..', 'examples', 'The-Crossing-bible.json'), 'utf8'));

/* --- combine --- */
const cast = { source: 'The Crossing', lang: 'zh', summary: '短故事', characters: [{ name: '甲', importance: 'protagonist' }] };
const art = { source: 'The Crossing', dynasty: '民国', scenes: [{ id: 'S01', name: 'The Crossing' }], props: [] };
const merged = combine(cast, art);
eq(merged.source, 'The Crossing', 'combine 保留 source');
eq(merged.dynasty, '民国', 'combine 保留 dynasty');
eq(merged.characters[0].id, 'C01', 'combine 给缺 id 的角色补 C01');
eq(combine(cast, art, { dynasty: '北宋' }).dynasty, '北宋', 'combine --dynasty 覆盖');
eq(merged.scenes.length, 1, 'combine 合并场景');

/* --- validate --- */
eq(validateBible(bible).length, 0, '样例 bible 零违规');
const badChar = JSON.parse(JSON.stringify(bible));
badChar.characters[0].oneLiner = '';
ok(validateBible(badChar).some((p) => p.includes('oneLiner')), '角色缺 oneLiner 会报');
const badScene = JSON.parse(JSON.stringify(bible));
badScene.scenes[0].anchors = badScene.scenes[0].anchors.slice(0, 1);
ok(validateBible(badScene).some((p) => p.includes('锚点')), '场景锚点不足会报');
const badProp = JSON.parse(JSON.stringify(bible));
badProp.props[0].image.sheet = badProp.props[0].image.sheet.replace(/white background/gi, 'gray background');
ok(validateBible(badProp).some((p) => p.includes('白底') || p.includes('纯白')), '道具设定图非白底会报');
const badSheet = JSON.parse(JSON.stringify(bible));
badSheet.characters[0].image.sheet = badSheet.characters[0].image.sheet
  .replace(/9:16 vertical canvas/, 'ONE square canvas')
  .replace(/from the front/, 'from camera-left');
ok(validateBible(badSheet).some((p) => p.includes('旧模板') || p.includes('缺「')), '四宫格旧模板会被拦');
const badSceneSheet = JSON.parse(JSON.stringify(bible));
badSceneSheet.scenes[0].image.sheet = 'Environment reference sheet on ONE 16:9 landscape canvas, panels separated by thin hairline rules.';
ok(validateBible(badSceneSheet).some((p) => p.includes('三区式') || p.includes('空板')), '场景旧三区式设定图会被拦');
const npcBible = JSON.parse(JSON.stringify(bible));
npcBible.characters.push({ id: 'C09', name: '挑夫', importance: 'minor', aliases: [] });
ok(validateBible(npcBible).length === 0, '龙套只登记 id/name/importance 也能通过校验');

/* --- seed-script --- */
const scriptLike = {
  source: 'The Crossing',
  episodes: [
    { ep: 1, scenes: [{ sceneId: 'S02', characters: ['C01', 'C03'], props: ['P01'] }] },
    { ep: 2, scenes: [{ sceneId: 'S01', characters: ['C02'] }] },
  ],
};
const seeded = seedScript(scriptLike);
eq(seeded.cast.characters.length, 3, 'seed-script 收全角色码');
eq(seeded.cast.characters[0].id, 'C01', 'seed-script 保留角色码');
eq(seeded.cast.characters[0].importance, 'supporting', 'seed-script 默认 supporting');
eq(seeded.art.scenes.map((s) => s.id), ['S02', 'S01'], 'seed-script 收场景 id');
eq(seeded.art.props.length, 0, 'seed-script 默认不生成道具');
eq(seedScript(scriptLike, { withProps: true }).art.props.length, 0, 'script 无道具表时 --props 仍为空');

/* --- render --- */
const md = renderMarkdown(bible);
ok(md.includes('四宫格'), 'markdown 含四宫格');
ok(md.includes('空景'), 'markdown 含空景');
ok(md.includes('白底'), 'markdown 含白底');
ok(md.includes('Mira'), 'markdown 含角色名');

const html = renderHtml(bible);
ok(html.includes('Mira'), 'html 含角色名');
ok(html.includes('质量门'), 'html 含质量门');
ok(html.includes('四宫格'), 'html 含四宫格');
ok(!html.includes('导出 JSON') && !html.includes('Export JSON'), 'html 不含导出 JSON');

console.log(`\n${failed ? '✗' : '✓'} ${passed} 项自测${failed ? `，${failed} 项失败` : '全部通过'}`);
process.exit(failed ? 1 : 0);
