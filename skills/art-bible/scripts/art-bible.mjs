#!/usr/bin/env node
/**
 * art-bible.mjs — 美术设定集（角色 + 场景 + 道具）的合成器与校验器。
 *
 * 产物一份 `<剧名>-bible.json`：
 *   { source, lang, dynasty, summary, characters[], scenes[], props[] }
 *
 * 角色卡沿用 _person.mjs 的结构（image.sheet 改为四宫格整版提示词），
 * 场景与道具沿用 _art.mjs 的结构（空景/9 宫格、白底 hero 资产）。
 *
 * 用法：
 *   node art-bible.mjs seed-script <script.json> [--out <dir>] [--props]
 *   node art-bible.mjs combine <cast.json> <art.json> [--out bible.json]
 *   node art-bible.mjs validate <bible.json> [book.txt]
 *   node art-bible.mjs checkup <bible.json>
 *   node art-bible.mjs render <bible.json> --md|--html [--out file] [--lang zh|en]
 *
 * 零依赖，只用 node 标准库。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateCast, seedFromOutline as seedCastFromOutline } from './_person.mjs';
import { gateReport, validateArt, castNamesOf, PROP_SCALES, seedFromOutline as seedArtFromOutline } from './_art.mjs';

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const writeText = (p, s) => writeFileSync(p, s, 'utf8');

/* ------------------------------------------------------------------ */
/* combine                                                             */
/* ------------------------------------------------------------------ */

export function combine(cast, art, { dynasty = null } = {}) {
  let seq = 0;
  const characters = (Array.isArray(cast?.characters) ? cast.characters : []).map((c) => {
    if (c?.id) return c;
    seq += 1;
    return { ...c, id: `C${String(seq).padStart(2, '0')}` };
  });
  // 短片流程把手写的 art.json 当美术总稿（角色 persona + 场景骨架）。这里按名字/别名
  // 把 art.json 的角色外观并进 cast 角色；不覆盖已有非空字段为空，也不引入剧本外角色。
  const keysOf = (c) => [c?.name, ...(Array.isArray(c?.aliases) ? c.aliases : [])]
    .map((k) => String(k ?? '').trim()).filter(Boolean);
  const mergeInto = (target, patch) => {
    if (!patch || typeof patch !== 'object') return target;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) {
        if (!v.length) continue;
        const base = Array.isArray(target[k]) ? target[k] : [];
        target[k] = [...new Set([...base, ...v])];
      } else if (typeof v === 'object') {
        const base = { ...(target[k] ?? {}) };
        for (const [kk, vv] of Object.entries(v)) {
          if (vv === undefined || vv === null || vv === '') continue;
          base[kk] = vv;
        }
        target[k] = base;
      } else {
        target[k] = v;
      }
    }
    return target;
  };
  const byKey = new Map();
  for (const c of characters) for (const k of keysOf(c)) byKey.set(k, c);
  for (const a of (Array.isArray(art?.characters) ? art.characters : [])) {
    if (!a || typeof a !== 'object') continue;
    let cur = null;
    for (const k of keysOf(a)) { if (byKey.has(k)) { cur = byKey.get(k); break; } }
    if (!cur) {
      seq += 1;
      cur = { ...a, id: a.id || `C${String(seq).padStart(2, '0')}`, name: a.name ?? '' };
      characters.push(cur);
    }
    mergeInto(cur, { importance: a.importance, oneLiner: a.oneLiner, aliases: a.aliases, persona: a.persona, image: a.image, voice: a.voice, evidence: a.evidence });
  }
  // 短片手写 art.json 的 scenes.lighting 是「一句话光照」字符串；bible 的 lighting 是
  // [{ state, prompt }] 数组。这里统一成数组，否则下游 validate/render 会崩。
  const scenes = (Array.isArray(art?.scenes) ? art.scenes : []).map((s) => {
    if (typeof s?.lighting === 'string' && s.lighting.trim()) {
      return { ...s, lighting: [{ state: '', prompt: s.lighting }] };
    }
    return s;
  });
  const props = Array.isArray(art?.props) ? art.props : [];
  return {
    source: art?.source || cast?.source || '',
    lang: cast?.lang || art?.lang || 'zh',
    ...(cast?.ui ? { ui: cast.ui } : {}),
    dynasty: dynasty || art?.dynasty || '',
    summary: cast?.summary || '',
    characters,
    scenes,
    props,
  };
}

export function seedScript(script, { withProps = false } = {}) {
  const eps = Array.isArray(script?.episodes) ? script.episodes : [];
  const chars = new Map();
  const scenes = new Map();
  const epSceneIds = new Map();
  for (const ep of eps) {
    const ids = [];
    for (const sc of ep?.scenes ?? []) {
      const raw = String(sc?.sceneId ?? '').trim();
      if (!raw) continue;
      ids.push(raw);
      if (!scenes.has(raw)) scenes.set(raw, /^S\d{2,}$/.test(raw) ? { id: raw, name: '' } : { id: '', name: raw });
      for (const c of sc?.characters ?? []) {
        const key = String(c).trim();
        if (!key) continue;
        if (!chars.has(key)) chars.set(key, /^C\d{2,}$/.test(key) ? { id: key, name: '' } : { name: key });
      }
    }
    epSceneIds.set(ep.ep, ids);
  }
  const outline = {
    source: script?.source ?? '',
    episodes: [...epSceneIds].map(([ep, sceneIds]) => ({ ep, sceneIds })),
    characters: [...chars.values()],
    scenes: [...scenes.values()],
    props: withProps ? (script?.props ?? []) : [],
  };
  return { cast: seedCastFromOutline(outline), art: seedArtFromOutline(outline) };
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */

export function validateBible(bible, sourceText = null) {
  const problems = [];
  if (!bible || typeof bible !== 'object') return ['bible 为空或不是对象'];
  if (!bible.source) problems.push('[顶层] 缺少 source');
  if (!Array.isArray(bible.characters)) problems.push('[顶层] characters 必须是数组');
  if (!Array.isArray(bible.scenes)) problems.push('[顶层] scenes 必须是数组');
  if (!Array.isArray(bible.props)) problems.push('[顶层] props 必须是数组');

  if (Array.isArray(bible.characters) && bible.characters.length) {
    problems.push(...validateCast(bible.characters, sourceText, bible.lang || 'zh'));
  }
  const castNames = castNamesOf(bible.characters);
  problems.push(...validateArt({ source: bible.source, scenes: bible.scenes ?? [], props: bible.props ?? [] }, castNames));
  return problems;
}

/* ------------------------------------------------------------------ */
/* render — markdown                                                   */
/* ------------------------------------------------------------------ */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slugOf = (s) => String(s ?? '').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 40) || 'bible';

export function renderMarkdown(bible) {
  const out = [];
  out.push(`# ${bible.source || '美术设定集'}·角色与场景设定集`, '');
  if (bible.dynasty) out.push(`年代：${bible.dynasty}`, '');
  if (bible.summary) out.push(bible.summary, '');

  out.push('## 角色', '');
  for (const c of bible.characters ?? []) {
    out.push(`### ${c.name}${c.aliases?.length ? `（${c.aliases.join('、')}）` : ''}`, '');
    out.push(`- 定位：${c.importance}`, '');
    if (c.oneLiner) out.push(c.oneLiner, '');
    if (c.persona?.appearance) out.push(`- 外形：${c.persona.appearance}`, '');
    if (c.image?.sheet) {
      out.push('**四宫格设定图**：', '', '```', c.image.sheet, '```', '');
    }
    if (c.voice?.timbre) out.push(`- 音色：${c.voice.timbre}`, '');
  }

  out.push('## 场景', '');
  for (const s of bible.scenes ?? []) {
    out.push(`### ${s.id} ${s.name}${s.variantOf ? `（${s.variantOf} 的变体）` : ''}`, '');
    if (s.summary) out.push(s.summary, '');
    if (s.anchors?.length) out.push(`- 锚点：${s.anchors.map((a) => a.name).join('、')}`, '');
    if (s.image?.prompt) out.push('**空景提示词**：', '', '```', s.image.prompt, '```', '');
  }

  out.push('## 道具', '');
  for (const p of bible.props ?? []) {
    out.push(`### ${p.id} ${p.name}`, '');
    if (p.summary) out.push(p.summary, '');
    if (p.scale) out.push(`- 尺度：${p.scale}（${PROP_SCALES[p.scale] ?? ''}）`, '');
    if (p.image?.prompt) out.push('**白底提示词**：', '', '```', p.image.prompt, '```', '');
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */

const CSS = `
:root{--bg:#f6f5f2;--card:#fff;--ink:#1f2328;--muted:#6b7280;--line:#e4e0d8;--accent:#7a5a2e}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.65 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
header{padding:28px 32px;background:#23201c;color:#f2ede4}
header h1{margin:0 0 6px;font-size:24px;letter-spacing:.04em}
header p{margin:0;color:#c9c0b2;font-size:13px}
main{max-width:1180px;margin:0 auto;padding:24px 20px 60px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0 26px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.kpi b{display:block;font-size:24px;line-height:1.1}
.kpi span{color:var(--muted);font-size:12px}
h2{margin:28px 0 10px;font-size:18px;border-left:4px solid var(--accent);padding-left:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:10px 0}
.card h3{margin:0 0 6px;font-size:15px}
.meta{color:var(--muted);font-size:12px;margin-bottom:6px}
pre{background:#f4f1ea;border:1px solid var(--line);border-radius:8px;padding:10px;white-space:pre-wrap;word-break:break-word;font:12px/1.55 ui-monospace,Consolas,monospace;position:relative}
.copy{position:absolute;top:6px;right:6px;border:1px solid var(--line);background:#fff;border-radius:6px;padding:2px 8px;font-size:11px;cursor:pointer}
.gate{display:flex;gap:8px;align-items:flex-start;padding:4px 0;font-size:13px;border-bottom:1px dashed var(--line)}
.gate:last-child{border-bottom:0}
.ok{color:#2f7d4f;font-weight:600}.bad{color:#b3261e;font-weight:600}
.detail{color:var(--muted);font-size:12px}
`;

function uiText(lang) {
  if (lang === 'en') {
    return { roles: 'Characters', scenes: 'Scenes', props: 'Props', gates: 'Quality gates', sheet: 'Character sheet prompt', voice: 'Voice', light: 'Lighting', anchors: 'Anchors' };
  }
  return { roles: '角色', scenes: '场景', props: '道具', gates: '质量门', sheet: '四宫格设定图', voice: '音色', light: '光照变体', anchors: '一致性锚点' };
}

export function renderHtml(bible, { imagesDir = null, lang = null } = {}) {
  const t = uiText(lang || bible.lang || 'zh');
  const gates = [
    ...gateReport({ scenes: bible.scenes ?? [], props: bible.props ?? [] }, castNamesOf(bible.characters)).map((g) => ({ ...g, group: 'art' })),
  ];
  const sheets = (dir, name) => {
    if (!dir) return null;
    const p = join(dir, `${slugOf(name)}-sheet.png`);
    return existsSync(p) ? p.replace(/\\/g, '/') : null;
  };
  const cardImg = (dir, name) => {
    const src = sheets(dir, name);
    return src ? `<img src="${esc(src)}" alt="${esc(name)}" style="max-width:100%;border-radius:8px;border:1px solid var(--line)">` : '';
  };

  const roles = (bible.characters ?? []).map((c) => `
    <article class="card">
      <h3>${esc(c.name)}${c.aliases?.length ? `<span class="meta"> · ${esc(c.aliases.join('、'))}</span>` : ''}</h3>
      <div class="meta">${esc(c.importance ?? '')}${c.oneLiner ? ` · ${esc(c.oneLiner)}` : ''}</div>
      ${c.persona?.appearance ? `<p>${esc(c.persona.appearance)}</p>` : ''}
      ${cardImg(imagesDir, c.name)}
      ${c.image?.sheet ? `<div class="meta">${t.sheet}</div><pre data-copy="${esc(c.image.sheet)}">${esc(c.image.sheet)}<button class="copy" onclick="cp(this)">复制</button></pre>` : ''}
      ${c.voice?.timbre ? `<p class="meta">${t.voice}：${esc(c.voice.timbre)}</p>` : ''}
    </article>`).join('');

  const scenes = (bible.scenes ?? []).map((s) => `
    <article class="card">
      <h3>${esc(s.id)} ${esc(s.name)}${s.variantOf ? `<span class="meta"> · ${esc(s.variantOf)} 的变体</span>` : ''}</h3>
      ${s.summary ? `<p>${esc(s.summary)}</p>` : ''}
      ${s.anchors?.length ? `<div class="meta">${t.anchors}：${esc(s.anchors.map((a) => a.name).join('、'))}</div>` : ''}
      ${cardImg(imagesDir, s.name)}
      ${s.image?.prompt ? `<div class="meta">空景</div><pre data-copy="${esc(s.image.prompt)}">${esc(s.image.prompt)}<button class="copy" onclick="cp(this)">复制</button></pre>` : ''}
    </article>`).join('');

  const props = (bible.props ?? []).map((p) => `
    <article class="card">
      <h3>${esc(p.id)} ${esc(p.name)}</h3>
      ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
      ${p.scale ? `<div class="meta">${esc(p.scale)} · ${esc(PROP_SCALES[p.scale] ?? '')}</div>` : ''}
      ${cardImg(imagesDir, p.name)}
      ${p.image?.prompt ? `<pre data-copy="${esc(p.image.prompt)}">${esc(p.image.prompt)}<button class="copy" onclick="cp(this)">复制</button></pre>` : ''}
    </article>`).join('');

  const gateRows = gates.length
    ? gates.map((g) => `<div class="gate"><span class="${g.ok ? 'ok' : 'bad'}">${g.ok ? '✓' : '✗'}</span><div><b>${esc(g.label)}</b><div class="detail">${esc(g.detail || '')}</div></div></div>`).join('')
    : '<div class="detail">未跑门</div>';

  return `<!doctype html>
<html lang="${esc(lang || bible.lang || 'zh')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(bible.source || '美术设定集')}·设定集</title>
<style>${CSS}</style></head>
<body>
<header><h1>${esc(bible.source || '美术设定集')}·角色与场景设定集</h1><p>${esc(bible.dynasty || '')}　${bible.characters?.length ?? 0} 角色　${bible.scenes?.length ?? 0} 场景　${bible.props?.length ?? 0} 道具</p></header>
<main>
  <div class="kpis">
    <div class="kpi"><b>${bible.characters?.length ?? 0}</b><span>${t.roles}</span></div>
    <div class="kpi"><b>${bible.scenes?.length ?? 0}</b><span>${t.scenes}</span></div>
    <div class="kpi"><b>${bible.props?.length ?? 0}</b><span>${t.props}</span></div>
    <div class="kpi"><b>${gates.filter((g) => g.ok).length}/${gates.length}</b><span>${t.gates}</span></div>
  </div>
  <h2>${t.roles}</h2>${roles || '<p class="detail">—</p>'}
  <h2>${t.scenes}</h2>${scenes || '<p class="detail">—</p>'}
  <h2>${t.props}</h2>${props || '<p class="detail">—</p>'}
  <h2>${t.gates}</h2>${gateRows}
</main>
<script>
function cp(el){ /* 传按钮：复制同 pre 的 data-copy 或 textContent 去按钮 */
  const p = el.closest('pre'); const s = p?.dataset?.copy ?? p?.textContent ?? '';
  navigator.clipboard?.writeText(s.replace('复制','').trim()).then(()=>{el.textContent='已复制';setTimeout(()=>el.textContent='复制',1200)},{});
}
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function main(argv) {
  const cmd = argv[0];
  const rest = argv.slice(1);
  const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const VALUE_FLAGS = new Set(['--out', '--lang', '--images']);
  const pos = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a.startsWith('--')) {
      if (VALUE_FLAGS.has(a)) i += 1; // 跳过参数值
      continue;
    }
    pos.push(a);
  }

  if (cmd === 'seed-script') {
    const [scriptPath] = pos;
    if (!scriptPath) { console.error('用法：node art-bible.mjs seed-script <script.json> [--out <dir>] [--props]'); process.exit(2); }
    const { cast, art } = seedScript(readJson(scriptPath), { withProps: rest.includes('--props') });
    const out = flag('--out');
    if (out) {
      mkdirSync(out, { recursive: true });
      writeText(join(out, 'cast.json'), JSON.stringify(cast, null, 2) + '\n');
      writeText(join(out, 'art.json'), JSON.stringify(art, null, 2) + '\n');
      console.log(`✓ 已写入 ${out}/cast.json（${cast.characters.length} 角色）与 ${out}/art.json（${art.scenes.length} 场景 / ${art.props.length} 道具）`);
    } else {
      process.stdout.write(JSON.stringify({ cast, art }, null, 2));
    }
    return;
  }

  if (cmd === 'combine') {
    const [castPath, artPath] = pos;
    if (!castPath || !artPath) {
      console.error('用法：node art-bible.mjs combine <cast.json> <art.json> [--out bible.json]');
      process.exit(2);
    }
    const bible = combine(readJson(castPath), readJson(artPath), { dynasty: flag('--dynasty') });
    const out = flag('--out');
    if (out) { writeText(out, JSON.stringify(bible, null, 2)); console.log(`✓ 已写入 ${out}（${bible.characters.length} 角色 / ${bible.scenes.length} 场景 / ${bible.props.length} 道具）`); }
    else process.stdout.write(JSON.stringify(bible, null, 2));
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [biblePath, bookPath] = pos;
    if (!biblePath) { console.error('用法：node art-bible.mjs validate <bible.json> [book.txt]'); process.exit(2); }
    const bible = readJson(biblePath);
    const sourceText = bookPath ? readFileSync(bookPath, 'utf8') : null;
    const problems = validateBible(bible, sourceText);
    if (cmd === 'checkup') {
      const castProblems = validateCast(bible.characters ?? [], sourceText, bible.lang || 'zh');
      if (castProblems.length) {
        console.log(`✗ 角色卡 — ${castProblems.length} 条问题`);
        for (const p of castProblems) console.log(`    · ${p}`);
      } else {
        console.log('✓ 角色卡 — 引文逐字 / 英文 / 语言分工');
      }
      const gates = [
        ...gateReport({ scenes: bible.scenes ?? [], props: bible.props ?? [] }, castNamesOf(bible.characters)),
      ];
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${g.detail ? `　${g.detail}` : ''}`);
      const passed = gates.filter((g) => g.ok).length + (castProblems.length ? 0 : 1);
      console.log(`\n${passed}/${gates.length + 1} 门通过`);
      return;
    }
    if (problems.length) {
      for (const p of problems) console.error(`✗ ${p}`);
      console.error(`\n共 ${problems.length} 条违规。`);
      process.exit(1);
    }
    console.log(`✓ ${bible.characters?.length ?? 0} 角色 / ${bible.scenes?.length ?? 0} 场景 / ${bible.props?.length ?? 0} 道具通过校验`);
    return;
  }

  if (cmd === 'render') {
    const [biblePath] = pos;
    if (!biblePath) { console.error('用法：node art-bible.mjs render <bible.json> --md|--html [--out file]'); process.exit(2); }
    const bible = readJson(biblePath);
    const out = flag('--out');
    const lang = flag('--lang') || bible.lang || 'zh';
    const md = rest.includes('--md');
    const html = rest.includes('--html');
    if (!md && !html) { console.error('要 --md 或 --html'); process.exit(2); }
    const text = md ? renderMarkdown(bible) : renderHtml(bible, { imagesDir: flag('--images'), lang });
    if (out) writeText(out, text);
    else process.stdout.write(text);
    return;
  }

  console.log('用法：node art-bible.mjs seed-script|combine|validate|checkup|render ...');
}

const isCli = (() => {
  if (!process.argv[1]) return false;
  return process.argv[1].replace(/\\/g, '/').endsWith('/art-bible.mjs');
})();
if (isCli) main(process.argv.slice(2));
