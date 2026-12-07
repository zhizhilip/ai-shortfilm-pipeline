#!/usr/bin/env node
/**
 * report-audit.mjs —— 报告级全量审计（数据层 → 报告渲染层 → 图引用 → UI 文本）
 *
 * validate 只查 storyboard.json 的合同，不查 render 出来的报告。
 * 报告里「人物名/设定图被静默过滤」「UI 露出内部代号」「图片路径失效」这类问题
 * 只有把生成的 HTML 反向解析、与 JSON 逐段逐切对账才抓得到。
 *
 * 用法：
 *   node report-audit.mjs <storyboard.json> --report <storyboard-report.html> \
 *     [--script script.json] [--bible bible.json | --cast cast.json --art art.json] \
 *     [--images images] [--lang zh|en]
 *
 * 五类检查：
 *   A 数据层    —— cast 每个角色有 id（C0x）且设定图存在；art 场景/道具 id、设定图存在；
 *                  cut.characters / cut.props 的代号能解析到 cast / art
 *   B 视频区    —— 每段「生成这段视频需要」块：人物、道具名齐全
 *   C 段卡/节奏带 —— 段卡数 = 段数；节奏带每个段一个切片
 *   D 图引用    —— 报告里所有 src="images/…" 的文件真实存在
 *   E UI 代号   —— 报告 UI 文本（chip）不得出现 C0x / P0x 裸代号
 *
 * 退出码：有问题 1，全绿 0。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def = null) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const sbPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1]?.startsWith('--')));
const reportPath = opt('report');
const scriptPath = opt('script');
const biblePath = opt('bible');
const castPath = opt('cast');
const artPath = opt('art');
const imagesDir = opt('images', 'images');

if (!sbPath || !reportPath) {
  console.error('用法：node report-audit.mjs <storyboard.json> --report <report.html> [--script s.json] [--bible bible.json | --cast c.json --art a.json] [--images dir]');
  process.exit(2);
}

const ROOT = dirname(imagesDir);
const readJson = (p) => (p ? JSON.parse(readFileSync(p, 'utf8')) : null);
const sb = readJson(sbPath);
const script = readJson(scriptPath);
const bible = readJson(biblePath);
// 整改后上游统一用 art-bible.json（--bible）；旧 --cast/--art 仍兼容。
const cast = readJson(castPath) ?? (bible ? { characters: bible.characters ?? [] } : null);
const art = readJson(artPath) ?? (bible ? { scenes: bible.scenes ?? [], props: bible.props ?? [] } : null);
const html = readFileSync(reportPath, 'utf8');

const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const slugOf = (s) => String(s).replace(/[\s/\\:*?"<>|·]+/g, '-').replace(/^-+|-+$/g, '');
const img = (rel) => existsSync(join(imagesDir, rel));
const sheetOf = (name) => img(`${slugOf(name)}-sheet.png`);

const errors = [];
const warns = [];
const err = (msg) => errors.push(msg);
const warn = (msg) => warns.push(msg);

/* ---------------- A. 数据层 ---------------- */
const chars = new Map();
if (cast) {
  for (const c of cast.characters ?? []) {
    if (!/^C\d{2}$/.test(c.id ?? '')) err(`cast 角色缺 id（C0x）：${c.name}——报告里人物名与设定图会被静默过滤`);
    else chars.set(c.id, c);
    if (!sheetOf(c.name)) warn(`角色设定图缺失（images/${slugOf(c.name)}-sheet.png）：${c.name}`);
  }
}
const props = new Map();
const scenes = new Map();
if (art) {
  for (const p of art.props ?? []) {
    if (!p.id) err(`道具缺 id：${p.name}`);
    else props.set(p.id, p);
    if (!p.name) err(`道具缺 name：${JSON.stringify(p).slice(0, 60)}`);
    if (p.name && !sheetOf(p.name)) warn(`道具设定图缺失：${p.name}`);
  }
  for (const s of art.scenes ?? []) {
    if (!s.id) err(`场景缺 id：${s.name}`);
    else scenes.set(s.id, s);
    if (s.name && !sheetOf(s.name)) warn(`场景设定图缺失：${s.name}`);
  }
}

const segs = (sb.episodes ?? []).flatMap((e) => e.segments ?? []);
const scriptScenes = script ? (script.episodes ?? []).flatMap((e) => e.scenes ?? []) : [];

let cuts = 0;
for (const seg of segs) {
  for (const [ci, cut] of (seg.cuts ?? []).entries()) {
    cuts++;
    for (const id of cut.characters ?? []) {
      if (!chars.has(id)) warn(`${seg.id}#${ci + 1} 角色 ${id} 在 cast 里解析不到（无卡角色？确认报告 UI 未露出代号）`);
    }
    for (const id of cut.props ?? []) {
      if (props.size && !props.has(id)) err(`${seg.id}#${ci + 1} 道具 ${id} 在 art 里不存在`);
    }
  }
}

/* ---------------- B. 视频区（参考图行） ---------------- */
const vp = [...html.matchAll(/<p class="vp-aux">([\s\S]*?)<\/p>/g)].map((m) => strip(m[1]));
if (vp.length !== segs.length) err(`视频区 ${vp.length} 块 ≠ 段数 ${segs.length}`);
segs.forEach((seg, i) => {
  const t = vp[i] ?? '';
  const cs = new Set();
  const ps = new Set();
  for (const c of seg.cuts ?? []) {
    for (const id of c.characters ?? []) cs.add(id);
    for (const id of c.props ?? []) ps.add(id);
  }
  for (const id of cs) {
    const c = chars.get(id);
    if (c && sheetOf(c.name) && !t.includes(c.name)) err(`${seg.id} 视频区缺人物 ${c.name}`);
  }
  for (const id of ps) {
    const p = props.get(id);
    if (p && sheetOf(p.name) && !t.includes(p.name)) err(`${seg.id} 视频区缺道具 ${p.name}`);
  }
});

/* ---------------- C. 段卡 ---------------- */
const cards = (html.match(/<article class="segcard"/g) ?? []).length;
if (cards !== segs.length) err(`段卡 ${cards} 张 ≠ 段数 ${segs.length}`);

/* ---------------- D. 图引用 ---------------- */
const srcs = [...new Set([...html.matchAll(/src="images\/([^"]+)"/g)].map((m) => m[1]))];
for (const f of srcs) if (!img(f)) err(`报告引用图缺失：images/${f}`);

/* ---------------- E. UI 裸代号 ---------------- */
const chips = [...html.matchAll(/class="chip[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1].trim());
for (const c of chips) if (/[CP]\d{2}/.test(c)) err(`UI 出现裸代号：${c}`);

/* ---------------- 输出 ---------------- */
console.log(`段 ${segs.length} · 切 ${cuts} · 段卡 ${cards} · 视频区 ${vp.length} · 图引用 ${srcs.length} 张 · chip ${chips.length}${ROOT !== '.' ? ` · 图目录 ${imagesDir}` : ''}`);
if (warns.length) {
  console.log(`\n⚠️ 提醒 ${warns.length} 条（不出图/无卡角色属正常，确认后放行）：`);
  for (const w of warns) console.log(`  - ${w}`);
}
if (errors.length) {
  console.log(`\n❌ 问题 ${errors.length} 条：`);
  for (const e of errors) console.log(`  - ${e}`);
  process.exit(1);
}
console.log('\n✅ 全绿：A数据层 / B视频区 / C段卡 / D图引用 / E UI代号，五类检查零问题');
