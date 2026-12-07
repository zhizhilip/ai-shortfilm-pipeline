#!/usr/bin/env node
// storyboard — deterministic helpers for the storyboard skill (分镜).
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */
/*
 * AI 短剧的前提刻在骨子里（本技能口径）：
 *
 *   段（segment）＝ 一次视频生成调用，2–30 秒；段内 1–4 个分镜
 *   分镜（cut）  ＝ 一个镜头，3.5–8 秒；镜与镜之间是 HARD CUT——
 *                  同一次生成里完成，不再拆段拼接
 *
 * 一段的画面由一条 MAGI 提示词（时间轴 + 主体连续性 + 声音）和一条
 * Seedance V8 提示词（STYLE LOCK → 参考图锚定 → 空间站位 → CLIP 正文
 * → BGM 声音 → NEGATIVE）共同描述；本管线不出分镜图，构图锚是 blocking、
 * 六个构图量化字段与镜头正文。
 */

export const DEFAULT_PARAMS = {
  maxSegmentSeconds: 30, // 视频模型单条生成上限（秒）
  minCutSeconds: 3,    // 单个分镜下限
  maxCutSeconds: 8,      // 单个分镜上限
  maxCuts: 4,            // 每段最多几个镜头
  maxOnScreen: 3,        // 单个分镜同框人数上限，超了必须带拆解说明
  tolerance: 0.15,       // 每集总时长对剧本目标的容差
};

export function paramsOf(doc) {
  return { ...DEFAULT_PARAMS, ...(doc?.params ?? {}) };
}

/** 景别枚举：中文词必须出现在该分镜的分镜图提示词里（分镜图提示词是中文）。 */
export const SHOT_SIZES = {
  'extreme-wide': { zh: '大远景', phrase: 'extreme wide shot' },
  wide: { zh: '全景', phrase: 'wide shot' },
  medium: { zh: '中景', phrase: 'medium shot' },
  close: { zh: '特写', phrase: 'close-up' },
  'extreme-close': { zh: '大特写', phrase: 'extreme close-up' },
};

/** 运镜枚举：写进该分镜自己的时间段段落（MAGI 口语写法见 MAGI_CAMERA）。 */
export const CAMERA_MOVES = {
  'Static Shot': '固定',
  'Push In': '推',
  'Pull Out': '拉',
  'Zoom In': '变焦推',
  'Zoom Out': '变焦拉',
  'Pan Left': '左摇',
  'Pan Right': '右摇',
  'Truck Left': '左移',
  'Truck Right': '右移',
  'Tilt Up': '仰摇',
  'Tilt Down': '俯摇',
  'Pedestal Up': '升',
  'Pedestal Down': '降',
  'Arc Shot': '环绕',
  'Tracking Shot': '跟拍',
  'Shake Slightly': '轻微晃动',
  'Shake Strongly': '强烈晃动',
  'POV': '主观视角',
  'Roll Clockwise': '顺旋',
  'Roll Counterclockwise': '逆旋',
};

/** 稳定性枚举：跟运镜是两件事——固定机位也可以微晃。 */
export const STABILITY = { stable: '稳定', 'slight-shake': '微晃', handheld: '手持' };

/**
 * 构图量化字段（每镜必填）。纯参考图出片时没有分镜图替正文说清
 * 「多近、谁在哪、眼睛看哪」，这些信息要么写成字，要么就地消失。
 */
export const COMPOSITION_FIELDS = ['lens', 'cameraPosition', 'composition', 'eyeline', 'focus', 'stability'];

const CJK = /[㐀-鿿぀-ヿ가-힯]/;
const r1 = (n) => Math.round(n * 10) / 10;

/* ------------------------------------------------------------------ */
/* MAGI 提示词的确定性骨架                                               */
/* ------------------------------------------------------------------ */
/*
 * 格式对齐 Sand AI MAGI-2 的官方写法（references/magi-prompt.md）：
 *   首行   → Create a {总秒}-second shot in {画幅}, photorealistic, …
 *   连续性 → Keep … consistent throughout.
 *   时间段 → 0.00–4.00s. Close shot, static camera. …（每分镜一段）
 *   声音   → Sound: …
 *   收尾   → Keep the … steady throughout.
 * 时间段起止与首行时长都由分镜结构推导，validate 逐字对账。
 */

export const MAGI_FMT = {
  // 单镜：Create a X-second shot in 16:9,
  // 多镜：Create a X-second N-shot video in 16:9, HARD CUT between shots,
  header: (total, ratio, n = 1) =>
    n > 1
      ? `Create a ${total}-second ${n}-shot video in ${ratio}, HARD CUT between shots,`
      : `Create a ${total}-second shot in ${ratio},`,
  soundHead: 'Sound:',
  span: (a, b) => `${(+a).toFixed(2)}–${(+b).toFixed(2)}s.`,
};

/** MAGI 正文里的运镜写法：比枚举词表更口语，validate 按此逐段对账。 */
export const MAGI_CAMERA = {
  'Static Shot': 'static camera',
  'Push In': 'push in',
  'Pull Out': 'pull out',
  'Zoom In': 'zoom in',
  'Zoom Out': 'zoom out',
  'Pan Left': 'pan left',
  'Pan Right': 'pan right',
  'Truck Left': 'truck left',
  'Truck Right': 'truck right',
  'Tilt Up': 'tilt up',
  'Tilt Down': 'tilt down',
  'Pedestal Up': 'pedestal up',
  'Pedestal Down': 'pedestal down',
  'Arc Shot': 'arc shot',
  'Tracking Shot': 'tracking shot',
  'Shake Slightly': 'shake slightly',
  'Shake Strongly': 'shake strongly',
  POV: 'pov',
  'Roll Clockwise': 'roll clockwise',
  'Roll Counterclockwise': 'roll counterclockwise',
};

/** 段内切点时刻表：[0, c1, c1+c2, …]（不含结尾）。 */
export function cutStarts(cuts) {
  const starts = [];
  let t = 0;
  for (const c of cuts ?? []) {
    starts.push(r1(t));
    t += c?.seconds ?? 0;
  }
  return starts;
}

/** 段内切点区间表：[[起点, 终点], …]（终点＝下一段起点或段尾）。 */
export function cutSpans(cuts) {
  const spans = [];
  let t = 0;
  for (const c of cuts ?? []) {
    const a = r1(t);
    t += c?.seconds ?? 0;
    spans.push([a, r1(t)]);
  }
  return spans;
}

/** 首行时长画幅声明：总秒数与画幅从分镜结构推导，validate 逐字对账。 */
export function magiHeader(cuts, ratio = '16:9') {
  const total = r1((cuts ?? []).reduce((s, c) => s + (c?.seconds ?? 0), 0));
  return MAGI_FMT.header(total, ratio, (cuts ?? []).length || 1);
}

/** 台词/画面文字之外的部分——MAGI 正文要求全英文，人名只许出现在引号台词里。 */
export function h3Remainder(prompt) {
  return String(prompt ?? '')
    .replace(/<d>[\s\S]*?<\/d>/g, ' ')
    .replace(/"[^"\n]*"/g, ' ');
}

/** 把提示词按时间段行切出每个分镜自己的段落（行首是 0.00–4.00s.）。 */
export function magiCutSlices(prompt) {
  return String(prompt ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^\d+\.\d{2}–\d+\.\d{2}s\./.test(l));
}

/* ------------------------------------------------------------------ */
/* Seedance 提示词：程序按官方结构拼                                       */
/* ------------------------------------------------------------------ */
/*
 * 写法见 references/seedance-prompt.md。模型只写每一切的镜头正文（cut.shot），
 * 其余全由这里拼：参考图声明、段级走位、逐镜量化字段、台词 {}、音效 <>、
 * 配乐（）、编号约束。时间层用镜头顺序表达，不写秒数——官方说精确时间不稳定。
 * 画风层（视觉风格）不在这里：它由调用方在提交时附加。
 */

// 运镜行用完整的中文说法；词表里本来就完整的原样用
const SEEDANCE_CAMERA = { 'Static Shot': '固定镜头', 'Push In': '推镜', 'Pull Out': '拉镜' };
export const seedanceCamera = (camera) => SEEDANCE_CAMERA[camera] ?? CAMERA_MOVES[camera] ?? '';

/** 镜头正文里不许出现的东西：这些由程序按真实结构加，正文写了就会重复或错位。 */
export const SEEDANCE_FORBIDDEN = [
  [/\d+(?:\.\d+)?\s*(?:[–\-~至到]\s*\d+(?:\.\d+)?\s*)?秒|\d{1,2}:\d{2}/, '时间'],
  [/【镜头|镜头\s*\d/, '镜头编号'],
  [/@\s*\[?图片|<Picture|\[Shot|<\/?d>/i, '图片引用或协议标记（<Picture/[Shot/<d>）'],
  [/[{}<>（）]/, '协议符号（台词 {} 从剧本取，音效 <> 与配乐（）由程序套）'],
];

export const SEEDANCE_NO_SUBTITLES = 'subtitles, captions, on-screen text, watermarks（无字幕、无文字、无水印）';
export const SEEDANCE_NO_TWINS = 'duplicate identical characters（双胞胎/复制人）';

// V8 的默认负面：英文短语 + 中文括注，3–8 条，宁少勿多
export const SEEDANCE_NEGATIVE = [
  'blurry（模糊）', 'low quality（低画质）', 'distorted anatomy（肢体扭曲）',
  'extra fingers（多余手指）', 'text overlay（文字叠加）', 'watermark（水印）',
  'flickering（画面闪烁）', 'morphing（人物形变）',
];

/**
 * 一段一条 Seedance V8 提示词（STYLE LOCK → 参考图锚定 → 空间与站位 →
 * CLIP 正文 → 声音设计 → NEGATIVE）。中文主体、英文 STYLE LOCK、台词按原文，
 * 台词优先取 cut.dialogue（原文），没填才回退剧本原文。
 * 本管线不出分镜图：附件只有场景／人物／道具的设定图。
 *
 * @param scene  expandScript 展开后的那一场（取台词原文）
 * @param names  { scene(id), char(id), prop(id) } → 显示名
 * @param image  (kind, rel) → src|null，判断设定图在不在；kind 只会有 'sheet'
 * @param constraints 调用方的全局约束，逐条追加进 NEGATIVE
 * @param sheets 'all'（附件清单列全）| 'existing'（只列真有的图）
 * @param style  可选的整体风格块 { world, type, tone, grade, texture, physics, cinematic, lighting, motion, scenePhysics }
 * @param world  时代与地点（如「1930 年代民国·The Crossing清晨」）；style.world 优先
 * @param cast   角色表 [{ id, name }]，用于「严格 N 人」与人物声明
 * @returns {{ prompt: string, refs: {kind, label, file}[] }}
 */
export function seedancePrompt(seg, {
  scene = null, names = {}, image = null, constraints = [], sheets = 'all',
  style = null, world = '', cast = null,
} = {}) {
  const nm = {
    scene: names.scene ?? ((id) => id),
    char: names.char ?? ((id) => id),
    prop: names.prop ?? ((id) => id),
  };
  const cuts = seg?.cuts ?? [];
  // 剧本两种形态：expandScript 的 beats[] 与原始 script 的 flow[]。直接调用时也要能拼
  const beats = scene?.beats ?? (scene?.flow ?? []).map((f) => (f.line
    ? { kind: 'line', speaker: f.character ?? '', text: f.line }
    : { kind: 'action', text: f.action ?? '' }));
  const refs = [];
  const roles = new Map();
  const sheet = (label, role, missing = false) => {
    roles.set(label, role);
    return { kind: 'sheet', label, file: `${slug(label)}-sheet.png`, missing };
  };
  const hasImg = (label) => Boolean(image && image('sheet', `${slug(label)}-sheet.png`));
  // 场景设定图按 art 场景找：script 场景名与 art 场景名不同体系，artSceneId 才是桥。
  // 锚定行始终输出（V8 要求每条 CLIP 都挂锚），sheets:'existing' 只决定「待出图」标注。
  const sceneLabel = scene ? nm.scene(scene.artSceneId ?? scene.sceneId) : null;
  if (sceneLabel) refs.push(sheet(sceneLabel, 'scene', sheets === 'existing' && !hasImg(sceneLabel)));
  for (const id of new Set(cuts.flatMap((c) => c?.characters ?? []))) {
    if (id === 'VO') continue;
    const label = nm.char(id);
    refs.push(sheet(label, 'char', sheets === 'existing' && !hasImg(label)));
  }
  for (const id of new Set(cuts.flatMap((c) => c?.props ?? []))) {
    const label = nm.prop(id);
    refs.push(sheet(label, 'prop', sheets === 'existing' && !hasImg(label)));
  }

  const people = new Set();
  for (const c of cuts) for (const id of c?.characters ?? []) if (id !== 'VO') people.add(id);
  const roleNote = (label) => {
    const role = roles.get(label);
    if (role === 'scene') return '场景空间结构与光照（空场参考，人物不进参考图）';
    if (role === 'char') return '同一角色的四视角定妆参考（character sheet）——面部、发型、体型与服装，状态差异归正文';
    return '道具外形与材质';
  };

  const spans = cutSpans(cuts).map(([a, b]) => [a, b]);
  // 每镜中文正文：Seedance 主体中文；shot 是必填正文，beats 只用来挂台词
  const bodyOf = (cut) => String(cut?.shot ?? '').trim();
  const worldLine = String(style?.world ?? world ?? '').trim();
  const peopleN = people.size || 1;
  const out = [
    '[STYLE LOCK]',
    `① 时代与地点：${worldLine || '按剧本所属时代与地点，不混入其他年代'}`,
    `② 色调：${style?.tone ?? '低饱和冷蓝灰，深阴影，肤色略暖，无暖色补光'}`,
    `③ 质感：${style?.texture ?? '35mm 胶片颗粒，浅景深，柔和自然光'}`,
    style?.cinematic ?? '④ 电影质感锁定：Live action, not animation, not CGI, not game engine. Physical camera, anamorphic lens, shallow depth of field, 180-degree shutter angle, 24fps cinematic motion blur',
    `⑤ 物理照明锁定：${style?.lighting ?? 'Practical light only——画面内每盏光都有物理来源（窗、灯、天光），无无源环境光'}`,
    `⑥ 人物运动物理：${style?.motion ?? '所有运动有惯性与重量，布料随质量与空气阻力，无匀速滑行'}`,
    `⑦ 场景特定物理：${style?.scenePhysics ?? '水、雾、尘、烟按真实物理扩散与沉降，无漂浮感'}`,
    `⑧ 人物声明：严格 ${peopleN} 人${peopleN === 1 ? '（只此一人）' : '（只此数人）'}，无任何额外人物`,
    '',
    '[参考图锚定]',
    ...(refs.length
      ? refs.map((r, i) => `@图片${i + 1} = ${r.label}${r.missing ? '（设定图待出图后挂载）' : ''} — 仅提供${roleNote(r.label)}，以该图为准；机位由正文定义（camera angle defined by the shot text only），禁止复刻参考图角度。`)
      : ['参考图：本段无设定图可挂——按正文与 STYLE LOCK 生成。']),
    '',
    '[空间与站位声明]',
    String(seg?.blocking ?? '').trim() || '同一地板平面，人物左右以镜头视角为准。',
    'GEO：本段发生在同一地板平面上，左右以镜头视角为准；不跨空间跳切。',
    '',
    '[CLIP 正文]',
  ];
  const outNT = [...out];

  cuts.forEach((cut, ci) => {
    const [a, b] = spans[ci];
    const head = `Shot ${ci + 1}（${SHOT_SIZES[cut?.size]?.zh ?? cut?.size ?? ''}，${seedanceCamera(cut?.camera) || '固定镜头'}）`;
    const shot = String(cut?.shot ?? '').trim();
    const dlg = String(cut?.dialogue ?? '').trim();
    const [from, to] = cut?.beats ?? [];
    const spoken = beats && Number.isInteger(from) && Number.isInteger(to)
      ? beats.slice(from - 1, to).filter((x) => x.kind === 'line')
      : [];
    // 台词/音效/光影：时间码版与无时间码版共用（正文里的演出由 shot 承担）
    const extra = [];
    if (dlg) extra.push(`台词：${dlg.split('\n').map((l) => `"${l.trim()}"`).join(' ')}`);
    else if (spoken.length) extra.push(`台词：${spoken.map((x) => `${x.speaker === 'VO' ? '画外音' : ''}"${x.text}"`).join(' ')}`);
    else extra.push('台词：正嘴状态（嘴巴正常闭合，不说话）');
    if (String(cut?.sfx ?? '').trim()) extra.push(`音效：${String(cut.sfx).trim()}`);
    if (String(cut?.lighting ?? '').trim()) extra.push(`光影：${String(cut.lighting).trim()}`);
    const line = [shot, ...extra].filter(Boolean).join('；');
    out.push(`${head}\n【${(+a).toFixed(2)}s-${(+b).toFixed(2)}s】${line}。`);
    // 无时间码版：V8 用「起始/末态」状态链，不是只删秒。cut 没写 start/end 就取正文首句/末句
    const sents = shot.split(/(?<=[。；;!?！？])\s*/).map((s) => s.trim()).filter(Boolean);
    const first = String(cut?.start ?? '').trim() || sents[0] || shot;
    const last = String(cut?.end ?? '').trim() || sents[sents.length - 1] || shot;
    outNT.push(`${head}\n起始：${first}\n末态：${last}${extra.length ? `\n${extra.join('；')}` : ''}`);
    if (ci < cuts.length - 1) out.push('HARD CUT');
    if (ci < cuts.length - 1) outNT.push('HARD CUT');
  });

  const soundscape = String(seg?.soundscape ?? '').trim();
  const music = String(seg?.music ?? '').trim();
  const keySfx = [...new Set(cuts.map((c) => String(c?.sfx ?? '').trim()).filter(Boolean))];
  for (const arr of [out, outNT]) arr.push('', '[声音设计]');
  for (const arr of [out, outNT]) arr.push(`环境音：${soundscape || '与场景一致的真实环境声，不额外加音乐。'}`);
  if (keySfx.length) for (const arr of [out, outNT]) arr.push(`关键音效：${keySfx.join('；')}`);
  for (const arr of [out, outNT]) arr.push(`配乐：${music || '无配乐——以环境声与动作声为节奏。'}`);

  // NEGATIVE：3–8 条。调用方约束（含字幕/双胞胎）优先，默认条目补足，超 8 条截断
  const rules = [...constraints.map((c) => String(c).trim()).filter(Boolean)];
  if (!rules.includes(SEEDANCE_NO_SUBTITLES)) rules.push(SEEDANCE_NO_SUBTITLES);
  const crowded = cuts.some((c) => (c?.characters ?? []).filter((id) => id !== 'VO').length >= 2);
  if (crowded && !rules.includes(SEEDANCE_NO_TWINS)) rules.push(SEEDANCE_NO_TWINS);
  const wanted = [...new Set(rules)];
  const negatives = [...wanted, ...SEEDANCE_NEGATIVE.filter((n) => !wanted.includes(n))].slice(0, 8);
  for (const arr of [out, outNT]) arr.push('', '[NEGATIVE]', ...negatives.map((r, i) => `${i + 1}. ${r}`));
  return { prompt: out.join('\n'), promptNoTimecode: outNT.join('\n'), refs };
}

/* ------------------------------------------------------------------ */
/* 剧本节拍展开                                                          */
/* ------------------------------------------------------------------ */
/*
 * 上游两个剧本 skill（long-form-writing / novel-shortfilm）共用这一份节拍契约：
 * params.charsPerSecond + episodes[].scenes[].flow[]，字段见 references/script-contract.md。
 * 计秒规则在这里刻意重新实现而不是跨目录 import——每个 skill 必须自包含、
 * 可以单独拷走。参数从 script.json 的 params 里读，两边天然一致。
 */

const SCRIPT_DEFAULTS = { charsPerSecond: 4.5, actionSeconds: 2.5 };
const lineChars = (line) => String(line ?? '').replace(/\s+/g, '').length;
/** 拉丁字母台词按「词」估时（约 3 词/秒），中文按字估时（charsPerSecond）。 */
const isLatinLine = (line) => {
  const s = String(line ?? '');
  return /[A-Za-z]/.test(s) && !/[\u3400-\u9fff]/.test(s);
};
const lineSeconds = (line, cps) => {
  const s = String(line ?? '');
  if (isLatinLine(s)) {
    const words = s.trim().split(/\s+/).filter(Boolean).length;
    return r1(Math.max(0.6, words / 3));
  }
  return r1(lineChars(s) / cps);
};

/** 把 script.json 展开成分镜要认领的节拍清单：ep → scenes → beats。 */
export function expandScript(script) {
  const p = { ...SCRIPT_DEFAULTS, ...(script?.params ?? {}) };
  const eps = new Map();
  for (const ep of script?.episodes ?? []) {
    const scenes = (ep?.scenes ?? []).map((sc, i) => ({
      sceneIndex: i + 1,
      sceneId: sc.sceneId,
      artSceneId: sc.artSceneId,
      lighting: sc.lighting ?? '',
      characters: sc.characters ?? [],
      props: sc.props ?? [],
      beats: (sc.flow ?? []).map((b, j) => {
        const isLine = typeof b?.line === 'string';
        return {
          n: j + 1,
          kind: isLine ? 'line' : 'action',
          seconds: r1(isLine ? lineSeconds(b.line, p.charsPerSecond) : p.actionSeconds),
          speaker: isLine ? b.speaker : undefined,
          delivery: isLine ? (b.delivery ?? '') : undefined,
          text: isLine ? b.line : b.action,
        };
      }),
    }));
    eps.set(ep.ep, { ep: ep.ep, targetSeconds: ep.targetSeconds, scenes });
  }
  return eps;
}

export const segSeconds = (segment) => r1((segment?.cuts ?? []).reduce((n, c) => n + (c?.seconds ?? 0), 0));

/* ------------------------------------------------------------------ */
/* 门失败累积                                                           */
/* ------------------------------------------------------------------ */
/*
 * 每次 validate / checkup 的结果本来跑完就没了，于是「模型最常违反哪条规则」
 * 只能靠印象。这里把每次运行与每条失败追加到工作目录的 .gates.jsonl，
 * stats 子命令再读回来，回答三个问题：
 *   哪道门最常响   → 那条规则模型最常无视，措辞该改
 *   哪道门从没响过 → 可能是死门，或者规则已经被模型内化了
 *   失败详情长什么样 → 反复出现却没有门的那类问题，只能靠人看这些自由文本
 *
 * 刻意做成纯函数 + CLI 负责 IO：自测不落盘也能验。
 * 写不进去就静默跳过——日志是附加价值，不能让它挡住主流程。
 */

export const GATE_LOG = '.gates.jsonl';

/** 一次运行产生的日志行（对象数组，CLI 负责序列化落盘）。 */
export function gateLogEntries(gates, { doc = '', at = '' } = {}) {
  const list = Array.isArray(gates) ? gates : [];
  if (!list.length) return [];
  const failed = list.filter((g) => !g.ok);
  const rows = [{ kind: 'run', at, doc, gates: list.length, failed: failed.length }];
  for (const g of failed) {
    rows.push({ kind: 'fail', at, doc, gate: g.id, label: g.label, detail: g.detail ?? '' });
  }
  return rows;
}

/** 汇总日志行。allGates 给全量门 id，用来找出「从没响过」的那些。 */
export function summarizeGateLog(entries, allGates = []) {
  const rows = (Array.isArray(entries) ? entries : []).filter((e) => e && typeof e === 'object');
  const runs = rows.filter((e) => e.kind === 'run');
  const fails = rows.filter((e) => e.kind === 'fail');
  const byGate = new Map();
  for (const f of fails) {
    if (!byGate.has(f.gate)) byGate.set(f.gate, { gate: f.gate, label: f.label ?? f.gate, count: 0, samples: [] });
    const rec = byGate.get(f.gate);
    rec.count += 1;
    if (rec.samples.length < 3 && f.detail) rec.samples.push(f.detail);
  }
  const ranked = [...byGate.values()].sort((a, b) => b.count - a.count || a.gate.localeCompare(b.gate));
  const silent = allGates.filter((id) => !byGate.has(id));
  return {
    runs: runs.length,
    cleanRuns: runs.filter((r) => !r.failed).length,
    fails: fails.length,
    ranked,
    silent,
  };
}

/* ------------------------------------------------------------------ */
/* stats                                                               */
/* ------------------------------------------------------------------ */

/** 报告与质量门共用的确定性统计。script 是硬前提——分镜离开剧本没有意义。 */
export function computeStats(board, script) {
  const params = paramsOf(board);
  const expanded = expandScript(script);
  const episodes = [];
  const batches = new Map(); // sceneId|lighting → 生成批次
  const dialogue = [];       // 配音对齐单：段 × 分镜 × 说话人 × 台词

  for (const ep of board?.episodes ?? []) {
    const sEp = expanded.get(ep.ep);
    let total = 0;
    let cutCount = 0;
    let withLines = 0;
    for (const seg of ep?.segments ?? []) {
      const scene = sEp?.scenes?.[seg.sceneIndex - 1];
      const secs = segSeconds(seg);
      total += secs;
      let segHasLine = false;
      (seg?.cuts ?? []).forEach((cut, ci) => {
        cutCount++;
        if (!scene) return;
        const [from, to] = cut.beats ?? [];
        for (const b of scene.beats.slice((from ?? 1) - 1, to ?? 0)) {
          if (b.kind !== 'line') continue;
          segHasLine = true;
          dialogue.push({ segment: seg.id, cut: ci + 1, ep: ep.ep, speaker: b.speaker, line: b.text, seconds: b.seconds });
        }
      });
      if (segHasLine) withLines++;
      if (scene) {
        const key = `${scene.sceneId}|${scene.lighting}`;
        if (!batches.has(key)) {
          batches.set(key, { sceneId: scene.sceneId, lighting: scene.lighting, segments: [], characters: new Set(), props: new Set() });
        }
        const batch = batches.get(key);
        batch.segments.push(seg.id);
        for (const cut of seg?.cuts ?? []) {
          for (const c of cut.characters ?? []) batch.characters.add(c);
          for (const pr of cut.props ?? []) batch.props.add(pr);
        }
      }
    }
    episodes.push({
      ep: ep.ep,
      target: sEp?.targetSeconds ?? 0,
      segments: (ep?.segments ?? []).length,
      cuts: cutCount,
      totalSeconds: r1(total),
      avgCutSeconds: cutCount ? r1(total / cutCount) : 0,
      withLines,
    });
  }

  const totals = {
    segments: episodes.reduce((n, e) => n + e.segments, 0),
    cuts: episodes.reduce((n, e) => n + e.cuts, 0),
    seconds: r1(episodes.reduce((n, e) => n + e.totalSeconds, 0)),
    targetSeconds: episodes.reduce((n, e) => n + e.target, 0),
    withLines: episodes.reduce((n, e) => n + e.withLines, 0),
    avgCutSeconds: 0,
  };
  totals.avgCutSeconds = totals.cuts ? r1(totals.seconds / totals.cuts) : 0;

  return {
    params,
    episodes,
    totals,
    dialogue,
    batches: [...batches.values()].map((b) => ({
      sceneId: b.sceneId, lighting: b.lighting, segments: b.segments,
      characters: [...b.characters], props: [...b.props],
    })),
  };
}

/* ------------------------------------------------------------------ */
/* 质量门                                                               */
/* ------------------------------------------------------------------ */

// 写法纪律的确定性词表：情绪、比喻、衣物——命中即报，要求改写成物理动作/事实
const EMOTION_ZH = ['开心', '难过', '悲伤', '愤怒', '生气', '恐惧', '害怕', '紧张', '焦虑', '兴奋', '惊讶', '震惊', '疑惑', '困惑', '得意', '失落', '沮丧', '尴尬', '无奈', '犹豫', '温柔', '冷漠', '期待', '失望', '感动', '心疼', '慌张', '轻松', '沉重', '压抑', '快乐', '幸福', '痛苦', '绝望', '欣喜', '暴躁', '害羞', '羞涩', '委屈', '不甘', '担忧', '好奇', '无聊', '疲惫', '激动', '微笑', '大笑', '苦笑', '冷笑', '轻笑', '哭', '流泪', '颤抖', '发抖'];
const EMOTION_EN = ['happy', 'sad', 'angry', 'furious', 'afraid', 'scared', 'terrified', 'nervous', 'anxious', 'excited', 'surprised', 'shocked', 'confused', 'proud', 'disappointed', 'hesitant', 'relieved', 'upset', 'grin', 'smile', 'smiling', 'frown', 'cry', 'crying', 'tears', 'tremble', 'trembling', 'calm'];
const SIMILE_ZH = ['像', '仿佛', '犹如', '宛如', '好似', '如同', '像是'];
const SIMILE_EN = ['like', 'as if', 'as though'];
const WARDROBE_ZH = ['外套', '衣服', '裙子', '长袍', '衣袖', '西装', '旗袍', '制服'];
const SIZE_DETAIL_ZH = ['脸', '眼周', '眼角', '眼尾', '嘴唇', '嘴角', '眉毛', '睫毛', '指节', '手指', '瞳孔', '虹膜', '细纹', '喉咙', '下巴', '鼻尖', '耳朵', '发丝', '眉梢'];
const SIZE_BROAD_ZH = ['全景', '远景', '整条', '整座', '全貌', '天际线', '山脊'];
const WARDROBE_EN = ['wear', 'wears', 'wearing', 'dressed', 'coat', 'dress', 'robe', 'cloak', 'uniform', 'suit', 'jacket', 'shirt'];

export function gateReport(board, ctx = {}) {
  const gates = [];
  // --gates：只跑点名的门（调试/分阶段验收用），默认全跑
  const only = Array.isArray(ctx.onlyGates) && ctx.onlyGates.length ? new Set(ctx.onlyGates) : null;
  const add = (id, label, ok, detail = '') => {
    if (only && !only.has(id)) return;
    gates.push({ id, label, ok, detail });
  };
  // 字段表（references/fields.json）可以覆盖枚举门——外部字段表就是数据，不是硬编码
  const fields = ctx.fields ?? null;
  const params = paramsOf(board);
  const script = ctx.script ?? null;
  const expanded = script ? expandScript(script) : null;
  const eps = Array.isArray(board?.episodes) ? board.episodes : [];
  const bad = {
    coverage: [], segCap: [], cuts: [], cutLen: [], fit: [], duration: [], crowd: [],
    id: [], size: [], camera: [], names: [], refs: [],
    h3s: [], h3d: [], h3e: [], comp: [], sd: [], cast: [],
    emotion: [], simile: [], wardrobe: [], eyecolor: [], variation: [], mediumChain: [], refImg: [], sizeConsist: [], blockingNames: [],
  };
  // 提示词语言：默认英文——MAGI 官方口径（台词以引号保留原文）；'zh' 可切整条中文
  const promptLang = board?.promptLang ?? 'en';

  // 视频提示词禁人名：cast 的名字与别名。这是 MAGI 与 Seedance 规范的要求，不跟着语言变。
  // 报告里的人名显示也靠这份 cast（不再读 outline.json）。
  const banned = [];
  for (const c of ctx.cast?.characters ?? []) {
    if (c?.name) banned.push(c.name);
    for (const a of c?.aliases ?? []) banned.push(a);
  }
  // 剧本里的 characters 可以写 cast id，也可以写角色名（两个剧本 skill 的契约）：
  // 对账前统一归一成 cast id；没有 cast 时原样返回。
  const castIds = new Set((ctx.cast?.characters ?? []).map((c) => c?.id).filter(Boolean));
  const byName = new Map();
  for (const c of ctx.cast?.characters ?? []) {
    for (const n of [c?.name, ...(c?.aliases ?? [])].filter(Boolean)) byName.set(n, c.id);
  }
  const toCharId = (v) => byName.get(v) ?? v;
  const propIds = new Set((ctx.art?.props ?? []).map((p) => p?.id).filter(Boolean));
  const propByName = new Map((ctx.art?.props ?? []).map((p) => [p?.name, p?.id]));
  const toPropId = (v) => propByName.get(v) ?? v;

  for (const ep of eps) {
    const label = `E${String(ep?.ep).padStart(2, '0')}`;
    const sEp = expanded?.get(ep?.ep);
    if (expanded && !sEp) bad.refs.push(`${label} 在剧本里不存在`);

    // 段号纪律：格式、集号一致、连号
    (ep?.segments ?? []).forEach((seg, i) => {
      const want = `${label}-${String(i + 1).padStart(2, '0')}`;
      if (seg?.id !== want) bad.id.push(`第 ${i + 1} 段应为 ${want}，实际「${seg?.id}」`);
    });

    let prevSceneIndex = 0;
    for (const [si, seg] of (ep?.segments ?? []).entries()) {
      const sid = seg?.id ?? '?';
      const cuts = seg?.cuts ?? [];
      const total = segSeconds(seg);

      if (!(total > 0) || total > params.maxSegmentSeconds) {
        bad.segCap.push(`${sid} 共 ${total} 秒（上限 ${params.maxSegmentSeconds}）`);
      }
      // 段内 1–4 镜：镜间 HARD CUT，切换在同一次生成里完成
      if (!(cuts.length >= 1) || cuts.length > params.maxCuts) {
        bad.cuts.push(`${sid} 有 ${cuts.length} 个分镜（每段 1–${params.maxCuts} 个）`);
      }

      const h3 = String(seg?.h3Prompt ?? '');
      // MAGI 结构：首行时长画幅声明逐字对账（由分镜结构推导），时间段行逐个对切点，
      // Sound 行必须在，正文语言与设定一致
      const ratio = board?.aspectRatio ?? '16:9';
      const wantLine = magiHeader(cuts, ratio);
      if (!h3.trimStart().startsWith(wantLine)) {
        bad.h3s.push(`${sid} 首行时长画幅声明和分镜结构对不上（应为「${wantLine}」开头）`);
      }
      const spans = cutSpans(cuts);
      const spanLines = magiCutSlices(h3);
      if (spanLines.length < cuts.length) {
        bad.h3s.push(`${sid} 时间段行只有 ${spanLines.length} 条，少于分镜数 ${cuts.length}`);
      } else {
        spans.forEach(([a, b], i) => {
          const want = MAGI_FMT.span(a, b);
          if (!spanLines[i].startsWith(want)) {
            bad.h3s.push(`${sid} 第 ${i + 1} 段时间段写的是「${spanLines[i].slice(0, 16)}…」，应为「${want}」`);
          }
        });
      }
      if (!/^Sound:/m.test(h3)) bad.h3s.push(`${sid} 缺 Sound 行（声音绑在画面事件上）`);
      const rest = h3Remainder(h3);
      if (promptLang === 'en') {
        if (CJK.test(rest)) bad.h3e.push(`${sid} 的 h3Prompt 设定英文却在引号台词之外混入了中文`);
      } else if (!CJK.test(rest)) {
        bad.h3e.push(`${sid} 设定中文提示词（promptLang=${promptLang}），正文却写成了英文`);
      }
      for (const name of banned) {
        if (rest.includes(name)) bad.names.push(`${sid} 的 h3Prompt 在台词之外出现角色名「${name}」`);
      }

      // 段级：走位是整段的空间地基；Seedance 的音效与配乐由程序套符号，字段里不许自带
      if (!String(seg?.blocking ?? '').trim()) bad.comp.push(`${sid} 缺 blocking（人物关系与构图逻辑）`);
      // blocking 会被原样拼进 Seedance「空间与站位声明」，写角色名就违反了提示词禁人名
      for (const name of banned) {
        if (String(seg?.blocking ?? '').includes(name)) bad.blockingNames.push(`${sid} 的 blocking 出现角色名「${name}」`);
      }
      if (/[<>]/.test(String(seg?.soundscape ?? ''))) bad.sd.push(`${sid} 的 soundscape 自带了 <>——程序会套`);
      if (/[（）()]/.test(String(seg?.music ?? ''))) bad.sd.push(`${sid} 的 music 自带了括号——程序会套（）`);

      const slices = spanLines;
      const scene = sEp ? sEp.scenes[seg?.sceneIndex - 1] : null;
      if (sEp && !scene) bad.refs.push(`${sid} 的 sceneIndex ${seg?.sceneIndex} 在剧本第 ${ep.ep} 集里不存在`);
      if (scene) {
        if (seg.sceneIndex < prevSceneIndex) bad.coverage.push(`${sid} 场次顺序倒退`);
        prevSceneIndex = Math.max(prevSceneIndex, seg.sceneIndex);
      }

      cuts.forEach((cut, ci) => {
        const cid = `${sid}#${ci + 1}`;

        if (!(cut?.seconds >= params.minCutSeconds) || cut.seconds > params.maxCutSeconds) {
          bad.cutLen.push(`${cid} ${cut?.seconds ?? '?'} 秒`);
        }
        if ((cut?.characters ?? []).length > params.maxOnScreen && !String(cut?.note ?? seg?.note ?? '').trim()) {
          bad.crowd.push(`${cid} 同框 ${cut.characters.length} 人且没有拆解说明`);
        }
        const sizeVals = fields?.cut?.size?.values;
        if (sizeVals ? !sizeVals.includes(cut?.size) : !SHOT_SIZES[cut?.size]) {
          bad.size.push(`${cid} 景别「${cut?.size}」不在枚举里`);
        }
        const camVals = fields?.cut?.camera?.values;
        if (camVals ? !camVals.includes(cut?.camera) : !CAMERA_MOVES[cut?.camera]) {
          bad.camera.push(`${cid} 运镜「${cut?.camera}」不在运镜词表里`);
        } else {
          const slice = slices[ci];
          const term = promptLang === 'en' ? (MAGI_CAMERA[cut.camera] ?? String(cut.camera).toLowerCase()) : CAMERA_MOVES[cut.camera];
          if (slice == null) {
            bad.camera.push(`${cid} 在 h3Prompt 里找不到对应的时间段段落`);
          } else if (!(promptLang === 'en' ? slice.toLowerCase() : slice).includes(term)) {
            bad.camera.push(`${cid} 的第 ${ci + 1} 个时间段缺运镜词「${term}」`);
          }
        }
        // 构图量化字段：每镜六项齐全，稳定性在枚举里
        const missing = COMPOSITION_FIELDS.filter((f) => !String(cut?.[f] ?? '').trim());
        if (missing.length) bad.comp.push(`${cid} 缺 ${missing.join(' / ')}`);
        else {
          const stabVals = fields?.cut?.stability?.values;
          if (!(stabVals ? stabVals.includes(cut.stability) : STABILITY[cut.stability])) bad.comp.push(`${cid} 的 stability「${cut.stability}」不在枚举里（${Object.keys(STABILITY).join(' / ')}）`);
        }

        // Seedance 镜头正文：中文、非空、通用身份，不写程序会加的东西
        const shot = String(cut?.shot ?? '');
        if (!shot.trim()) bad.sd.push(`${cid} 缺 shot（Seedance 镜头正文）`);
        else {
          if (!CJK.test(shot)) bad.sd.push(`${cid} 的 shot 不是中文`);
          for (const [re, what] of SEEDANCE_FORBIDDEN) {
            if (re.test(shot)) bad.sd.push(`${cid} 的 shot 写了${what}`);
          }
          for (const name of banned) {
            if (shot.includes(name)) bad.names.push(`${cid} 的 Seedance 镜头正文出现角色名「${name}」`);
          }
        }

        // 景别—画面一致：远景只写轮廓/光点，近景不写全景内容
        if (['extreme-wide', 'wide'].includes(cut?.size)) {
          const w = SIZE_DETAIL_ZH.find((x) => shot.includes(x));
          if (w) bad.sizeConsist.push(`${cid} 是 ${cut.size}，正文却写「${w}」这类细节（远景只写轮廓/光点）`);
        }
        if (['close', 'extreme-close'].includes(cut?.size)) {
          const w = SIZE_BROAD_ZH.find((x) => shot.includes(x));
          if (w) bad.sizeConsist.push(`${cid} 是 ${cut.size}，正文却写「${w}」这类全景内容`);
        }

        // —— 写法纪律：情绪写物理动作、三反、参考图纯净（正文与锚点一起查） ——
        const body = `${rest} ${shot} ${cut?.anchor ?? ''}`;
        for (const w of EMOTION_ZH) if (body.includes(w)) bad.emotion.push(`${cid} 出现情绪词「${w}」（改成具体的肌肉/身体动作）`);
        for (const w of EMOTION_EN) if (new RegExp(`\\b${w}\\b`, 'i').test(body)) bad.emotion.push(`${cid} 出现情绪词「${w}」（改成具体的肌肉/身体动作）`);
        for (const w of SIMILE_ZH) if (body.includes(w)) bad.simile.push(`${cid} 出现比喻词「${w}」（只写物理事实）`);
        for (const w of SIMILE_EN) if (new RegExp(`\\b${w}\\b`, 'i').test(body)) bad.simile.push(`${cid} 出现比喻词「${w}」（只写物理事实）`);
        for (const w of WARDROBE_ZH) if (body.includes(w)) bad.wardrobe.push(`${cid} 出现衣物描写「${w}」（服装归 cast 设定图）`);
        for (const w of WARDROBE_EN) if (new RegExp(`\\b${w}(?![a-z])`, 'i').test(body)) bad.wardrobe.push(`${cid} 出现衣物描写「${w}」（服装归 cast 设定图）`);
        if (/(瞳孔|虹膜|眼里闪过|眼里的光)/.test(body)) bad.eyecolor.push(`${cid} 写了眼色（瞳孔颜色/眼里闪过）`);
        if (/(参考图|首帧|f1\.png|image\s*\d|@\s*图片)/i.test(`${shot} ${cut?.anchor ?? ''}`)) bad.refImg.push(`${cid} 的正文提到参考图/首帧（构图靠文字，不写附件）`);

        // 相邻镜至少变 2 项（景别/运镜/机位）；中景后必须换景别
        if (ci > 0) {
          const prev = cuts[ci - 1];
          let diff = 0;
          if (prev?.size !== cut?.size) diff++;
          if (prev?.camera !== cut?.camera) diff++;
          if (String(prev?.cameraPosition) !== String(cut?.cameraPosition)) diff++;
          if (diff < 2) bad.variation.push(`${cid} 与上一镜只变了 ${diff} 项（景别/运镜/机位至少变 2 项）`);
          if (prev?.size === 'medium' && cut?.size === 'medium') bad.mediumChain.push(`${cid} 上一镜是中景、这一镜还是中景（中景后必须换景别）`);
        }

        // 引用对账 + 台词装得下 + 台词逐字进引号（MAGI 自然语言：说话者：\"台词\"）
        if (scene) {
          const cast = new Set(scene.characters.map(toCharId));
          for (const c of cut?.characters ?? []) {
            const id = toCharId(c);
            if (!cast.has(id)) bad.refs.push(`${cid} 的 ${c} 不在剧本该场人物里`);
            if (castIds.size && !castIds.has(id)) bad.cast.push(`${cid} 的 ${c} 不在 cast.json 里`);
          }
          const propSet = new Set(scene.props.map(toPropId));
          for (const pr of cut?.props ?? []) {
            if (!propSet.has(toPropId(pr))) bad.refs.push(`${cid} 的 ${pr} 不在剧本该场道具里`);
          }
          const [from, to] = cut?.beats ?? [];
          if (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= scene.beats.length && from <= to) {
            let dlg = 0;
            for (const b of scene.beats.slice(from - 1, to)) {
              if (b.kind !== 'line') continue;
              dlg += b.seconds;
            }
            // 台词：cut.dialogue 有内容就逐句对账原文；没填退回剧本原文
            const enLines = String(cut?.dialogue ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
            if (enLines.length) {
              for (const line of enLines) {
                if (!h3.includes(`"${line}"`)) bad.h3d.push(`${sid} 的 h3Prompt 缺台词「${line.slice(0, 24)}…」（cut.dialogue 要逐句进引号）`);
              }
            } else {
              for (const b of scene.beats.slice(from - 1, to)) {
                if (b.kind !== 'line') continue;
                if (!h3.includes(`"${b.text}"`)) bad.h3d.push(`${sid} 的 h3Prompt 缺台词「${b.text.slice(0, 12)}…」（逐字进引号；或填 cut.dialogue 写原文）`);
              }
            }
            if (dlg > cut.seconds) bad.fit.push(`${cid} 台词 ${r1(dlg)} 秒装不进 ${cut.seconds} 秒`);
          }
        }
      });
    }

    // 节拍全覆盖：每场的节拍被恰好一次、按顺序、连续认领（分镜级）
    if (sEp) {
      for (const scene of sEp.scenes) {
        const claims = [];
        for (const seg of ep?.segments ?? []) {
          if (seg?.sceneIndex !== scene.sceneIndex) continue;
          (seg?.cuts ?? []).forEach((cut, ci) => {
            const [from, to] = cut?.beats ?? [];
            if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > scene.beats.length || from > to) {
              bad.coverage.push(`${seg.id}#${ci + 1} 的节拍区间 [${from}, ${to}] 不合法（该场共 ${scene.beats.length} 拍）`);
              return;
            }
            claims.push([from, to, `${seg.id}#${ci + 1}`]);
          });
        }
        let cursor = 1;
        for (const [from, to, id] of claims) {
          if (from !== cursor) {
            bad.coverage.push(`${label} 第 ${scene.sceneIndex} 场第 ${cursor} 拍${from > cursor ? '没人认领' : `被 ${id} 重复认领`}`);
          }
          cursor = Math.max(cursor, to + 1);
        }
        if (claims.length && cursor <= scene.beats.length) {
          bad.coverage.push(`${label} 第 ${scene.sceneIndex} 场第 ${cursor}–${scene.beats.length} 拍没人认领`);
        }
        if (!claims.length && scene.beats.length) {
          bad.coverage.push(`${label} 第 ${scene.sceneIndex} 场整场没有分镜`);
        }
      }

      // 每集总时长对齐剧本目标
      if (sEp.targetSeconds > 0) {
        const total = (ep?.segments ?? []).reduce((n, s) => n + segSeconds(s), 0);
        const lo = sEp.targetSeconds * (1 - params.tolerance);
        const hi = sEp.targetSeconds * (1 + params.tolerance);
        if (total < lo) bad.duration.push(`${label} 欠 ${r1(lo - total)} 秒（${r1(total)}s / 目标 ${sEp.targetSeconds}s）`);
        if (total > hi) bad.duration.push(`${label} 超 ${r1(total - hi)} 秒（${r1(total)}s / 目标 ${sEp.targetSeconds}s）`);
      }
    }
  }

  const SKIP_SCRIPT = '未提供 script.json，本门跳过（视为通过）';
  const SKIP_NAMES = '未提供 cast.json，本门跳过（视为通过）';

  // 代号门：C0x/P0x 这类剧本内部编号不得混进任何喂给模型的文本。
  // 人名门拦「Silas」需要 cast；代号不用——模式确定，没挂 cast 也照样拦。
  bad.codes = [];
  const CODE_RE = /(?<![A-Za-z0-9])[CP]\d{2}(?![A-Za-z0-9])/;
  for (const ep of eps) for (const seg of ep?.segments ?? []) {
    const sid = seg?.id ?? '?';
    const fields = [['h3Prompt', seg?.h3Prompt], ['blocking', seg?.blocking], ['soundscape', seg?.soundscape]];
    for (const c of seg?.cuts ?? []) {
      fields.push(['shot', c?.shot], ['sfx', c?.sfx]);
    }
    for (const [k, v] of fields) {
      const m = String(v ?? '').match(CODE_RE);
      if (m) bad.codes.push(`${sid} 的 ${k} 混进内部代号「${m[0]}」——喂给模型前必须换成通用身份`);
    }
  }

  add('coverage', '剧本节拍被恰好一次、按顺序、连续认领（分镜级）', bad.coverage.length === 0, script ? bad.coverage.join('；') : SKIP_SCRIPT);
  add('segment-cap', `每段 0 < 总秒数 ≤ ${params.maxSegmentSeconds}（一次生成的上限）`, eps.length > 0 && bad.segCap.length === 0, bad.segCap.join('；'));
  add('segment-cuts', `每段 1–${params.maxCuts} 个分镜（镜间 HARD CUT，同一次生成里完成）`, eps.length > 0 && bad.cuts.length === 0, bad.cuts.join('；'));
  add('cut-length', `每个分镜 ${params.minCutSeconds}–${params.maxCutSeconds} 秒`, eps.length > 0 && bad.cutLen.length === 0, bad.cutLen.join('；'));
  add('dialogue-fit', '认领节拍的台词装得进分镜秒数', bad.fit.length === 0, script ? bad.fit.join('；') : SKIP_SCRIPT);
  add('ep-duration', `每集总时长在剧本目标 ±${Math.round(params.tolerance * 100)}% 内`, bad.duration.length === 0, script ? bad.duration.join('；') : SKIP_SCRIPT);
  add('crowd', `单个分镜同框 ≤ ${params.maxOnScreen} 人，超了必须带拆解说明`, bad.crowd.length === 0, bad.crowd.join('；'));
  add('segment-id', '段号 E01-01 格式、按顺序连号', bad.id.length === 0, bad.id.join('；'));
  add('size-phrase', '景别是枚举值（中文景别词不再往分镜里写——本管线不出分镜图）', bad.size.length === 0, bad.size.join('；'));
  add('size-consistency', '景别与正文所见范围一致（远景写轮廓、近景写细节）', bad.sizeConsist.length === 0, bad.sizeConsist.join('；'));
  add('camera-phrase', '运镜用词表枚举，且以 MAGI 口语写法出现在自己的时间段段落里', bad.camera.length === 0, bad.camera.join('；'));
  add('h3-structure', 'MAGI 首行时长画幅声明与时间段行由分镜结构推导逐字对账，Sound 行必须在', eps.length > 0 && bad.h3s.length === 0, bad.h3s.join('；'));
  add('h3-dialogue', '认领节拍的台词逐字进 MAGI 提示词的引号（填 cut.dialogue 时按 dialogue 版对账）', bad.h3d.length === 0, script ? bad.h3d.join('；') : SKIP_SCRIPT);
  add('h3-lang', `MAGI 提示词语言与设定一致（promptLang=${promptLang}，正文${promptLang === 'en' ? '全英文' : '中文'}）`, bad.h3e.length === 0, bad.h3e.join('；'));
  add('prompt-no-names', '视频提示词不含角色名（MAGI 正文与 Seedance 镜头正文）', bad.names.length === 0, banned.length ? bad.names.join('；') : SKIP_NAMES);
  add('blocking-no-names', '空间与站位声明（blocking）不写角色名——它会被原样拼进 Seedance', bad.blockingNames.length === 0, banned.length ? bad.blockingNames.join('；') : SKIP_NAMES);
  add('id-codes', '剧本内部编号（C0x/P0x）不混进提示词文本——不依赖 cast，没 cast 也拦', bad.codes.length === 0, bad.codes.join('；'));
  add('shot-variation', '相邻镜在景别／运镜／机位里至少变 2 项；中景后不许接中景', bad.variation.length + bad.mediumChain.length === 0, [...bad.variation, ...bad.mediumChain].join('；'));
  add('emotion-physical', '情绪不写词：开心／紧张／微笑等一律拆成具体的肌肉与身体动作', bad.emotion.length === 0, bad.emotion.join('；'));
  add('no-simile', '不写比喻（像／仿佛／犹如／like／as if），只写物理事实', bad.simile.length === 0, bad.simile.join('；'));
  add('no-wardrobe', '不写衣物（服装归 cast 设定图），提示词里不描述穿搭', bad.wardrobe.length === 0, bad.wardrobe.join('；'));
  add('no-eye-color', '不写眼色（瞳孔颜色／眼里闪过）', bad.eyecolor.length === 0, bad.eyecolor.join('；'));
  add('ref-image-pure', '提示词正文不提参考图／首帧／图片编号（构图靠文字与 blocking）', bad.refImg.length === 0, bad.refImg.join('；'));
  add('composition', '构图量化字段齐全（每段 blocking；每镜焦距／机位／构图／视线落点／焦点／稳定性）', eps.length > 0 && bad.comp.length === 0, bad.comp.join('；'));
  add('seedance-shot', 'Seedance 镜头正文中文非空，不写时间、镜头编号、图片引用和协议符号', eps.length > 0 && bad.sd.length === 0, bad.sd.join('；'));
  add('refs', '场次／人物／道具对账剧本', bad.refs.length === 0, script ? bad.refs.join('；') : SKIP_SCRIPT);
  add('cast', '分镜里的人物在 cast.json 里（给了 cast 才查，查不到说明 json 与 cast 脱节）', bad.cast.length === 0, castIds.size ? bad.cast.join('；') : SKIP_NAMES);

  return gates;
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */

export function validateStoryboard(board, ctx = {}) {
  const problems = [];
  const p = (msg) => problems.push(msg);
  if (!board || typeof board !== 'object') return ['storyboard.json 不是对象'];

  if (!String(board.source ?? '').trim()) p('缺少 source（剧名）');
  if (board.aspectRatio != null && !ASPECT_RATIOS.has(board.aspectRatio)) {
    p(`aspectRatio 只能是 16:9 或 9:16，实际是「${board.aspectRatio}」`);
  }
  const eps = board.episodes;
  if (!Array.isArray(eps) || eps.length === 0) {
    p('episodes 为空');
    return problems;
  }
  const seen = new Set();
  for (const ep of eps) {
    const label = `第 ${ep?.ep ?? '?'} 集`;
    if (!Number.isInteger(ep?.ep) || ep.ep < 1) p(`${label}的 ep 必须是正整数`);
    if (seen.has(ep?.ep)) p(`集号 ${ep.ep} 重复`);
    seen.add(ep?.ep);
    if (!Array.isArray(ep?.segments) || ep.segments.length === 0) {
      p(`${label}没有段`);
      continue;
    }
    for (const seg of ep.segments) {
      const sid = seg?.id ?? '?';
      if (typeof seg?.id !== 'string') p(`${label}有段缺 id`);
      if (!Number.isInteger(seg?.sceneIndex) || seg.sceneIndex < 1) p(`${sid} 缺 sceneIndex（剧本里第几场）`);
      if (typeof seg?.h3Prompt !== 'string') p(`${sid} 缺 h3Prompt（MAGI 视频提示词，写法见 references/magi-prompt.md）`);
      if (!Array.isArray(seg?.cuts) || seg.cuts.length === 0) {
        p(`${sid} 没有分镜`);
        continue;
      }
      seg.cuts.forEach((cut, ci) => {
        const cid = `${sid}#${ci + 1}`;
        if (!Array.isArray(cut?.beats) || cut.beats.length !== 2) p(`${cid} 的 beats 必须是 [起, 止] 两个数`);
        if (typeof cut?.seconds !== 'number') p(`${cid} 缺 seconds`);
        if (!Array.isArray(cut?.characters)) p(`${cid} 缺 characters（空镜给空数组）`);
      });
    }
  }

  for (const g of gateReport(board, ctx)) {
    if (!g.ok) p(`质量门未过：${g.label}${g.detail ? `（${g.detail}）` : ''}`);
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* seed — 从 script.json 确定性预填                                      */
/* ------------------------------------------------------------------ */

export function seedFromScript(script, epRange = null, aspectRatio = '16:9', defaults = null) {
  if (!ASPECT_RATIOS.has(aspectRatio)) {
    throw new Error(`aspectRatio 只能是 16:9 或 9:16，实际是「${aspectRatio}」`);
  }
  const expanded = expandScript(script);
  const inRange = (n) => !epRange || (n >= epRange[0] && n <= epRange[1]);
  const episodes = [];
  for (const [epNo, sEp] of expanded) {
    if (!inRange(epNo)) continue;
    episodes.push({
      ep: epNo,
      segments: [],
      seedScenes: sEp.scenes.map((sc) => ({
        sceneIndex: sc.sceneIndex,
        sceneId: sc.sceneId,
        lighting: sc.lighting,
        characters: sc.characters,
        props: sc.props,
        beats: sc.beats.map((b) => ({
          n: b.n,
          kind: b.kind,
          seconds: b.seconds,
          ...(b.speaker ? { speaker: b.speaker } : {}),
          text: b.text,
        })),
      })),
    });
  }
  const seeded = { source: script?.source ?? '', aspectRatio, episodes };
  // 默认值文件 / 上一部片的底稿可以带 promptLang 与 params（--defaults / --from）
  if (defaults?.promptLang) seeded.promptLang = defaults.promptLang;
  if (defaults?.params) seeded.params = { ...defaults.params };
  return seeded;
}

/* ------------------------------------------------------------------ */
/* export — MAGI 投产包                                                  */
/* ------------------------------------------------------------------ */
/*
 * 固定投产结构：每段一个文件夹，MAGI 提示词原样躺在里面，整个文件夹就是一次生成。
 *
 * - E01-01/prompt.md（h3Prompt 原样），根部 manifest.json
 *
 * 纯函数返回文件清单，落盘在 CLI 层——可测性。
 *
 * @param opts.dir  输出目录前缀（'' 表示当前目录）
 */
export function exportPack(board, { dir = '.' } = {}) {
  const prefix = dir === '.' ? '' : `${dir}/`;
  const files = [];
  const manifest = [];
  for (const ep of board?.episodes ?? []) {
    for (const seg of ep?.segments ?? []) {
      // prompt.md 就是 MAGI 提示词原样：分隔线以下整段复制就能用
      const promptMd = `# ${seg.id} · MAGI 提示词\n\n---\n\n${seg.h3Prompt ?? ''}\n`;
      files.push({ path: `${prefix}${seg.id}/prompt.md`, content: promptMd });
      manifest.push({
        segment: seg.id,
        seconds: segSeconds(seg),
        cuts: (seg.cuts ?? []).length,
        cutStarts: cutStarts(seg.cuts),
        prompt: `${seg.id}/prompt.md`,
      });
    }
  }
  files.push({ path: `${prefix}manifest.json`, content: JSON.stringify(manifest, null, 2) + '\n' });
  return { files, manifest, missingTotal: 0, copies: [] };
}

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|·]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'storyboard';
}

/* ------------------------------------------------------------------ */
/* render — 界面文案                                                    */
/* ------------------------------------------------------------------ */

/*
 * 界面文案表：内置 zh / en 两套。语言优先级 --lang > JSON 顶层 lang 字段 > 'zh'，
 * 经 ctx.lang 传给渲染器。只管报告界面标签——与 promptLang（MAGI 提示词语言）
 * 互相独立：界面切英文不改提示词，提示词切中文不改界面。
 * 数据（MAGI 提示词、画面摘要、台词、质量门 detail）不在此表，原样透传。
 */
/* 门标签与「跳过」提示的英文映射：质量门面板是报告的一部分，出英文报告时
 * 这里做展示层翻译——gateReport 的逻辑与中文诊断文案一行不动（CLI 仍是中文）。
 * 动态阈值由门自己算，映射里只写固定语义；未命中的 id 回落到原标签。 */
const GATE_LABELS_EN = {
  'coverage': 'Every script beat claimed exactly once, in order, contiguous (cut level)',
  'segment-cap': 'Each segment 0 < total ≤ {1}s (the single-generation cap)',
  'segment-cuts': 'Each segment 1–{1} cuts; cuts are HARD CUTs inside one generation',
  'cut-length': 'Every cut {0}–{1}s — the short-drama attention rhythm',
  'dialogue-fit': 'Dialogue of the claimed beats fits within the cut duration',
  'ep-duration': 'Episode total within ±{0}% of the script\'s target',
  'crowd': 'At most {0} characters on screen per cut; more requires a breakdown note',
  'segment-id': 'Segment IDs in E01-01 format, sequential',
  'size-phrase': 'Shot size is one of the enumerated values',
  'size-consistency': 'Shot size matches what the text can actually see',
  'camera-phrase': 'Camera move from the vocabulary, written as MAGI prose inside its own time span',
  'h3-structure': 'MAGI header and time spans derived from the cut structure, audited verbatim; Sound line present',
  'h3-dialogue': 'Claimed dialogue appears verbatim inside MAGI quotes (dialogue via cut.dialogue)',
  'h3-lang': 'Prompt language matches the promptLang setting',
  'prompt-no-names': 'Video prompts carry no character names (MAGI body and Seedance shot text)',
  'shot-variation': 'Adjacent cuts differ in at least 2 of size / camera / camera position; no medium after medium',
  'emotion-physical': 'No emotion words — every feeling is broken into concrete muscle and body action',
  'no-simile': 'No similes (like / as if); physical facts only',
  'no-wardrobe': 'No wardrobe description (costume belongs to the cast sheet)',
  'no-eye-color': 'No eye colour or flicker-in-the-eyes writing',
  'ref-image-pure': 'Prompt body never mentions reference images, first frames or image numbers',
  'composition': 'Composition fields complete (blocking per segment; lens / camera position / composition / eyeline / focus / stability per cut)',
  'seedance-shot': 'Seedance shot text is Chinese and non-empty, with no timings, shot numbers, image references or protocol symbols',
  'refs': 'Scenes / characters / props audited against the script',
  'cast': 'Characters in the cuts exist in cast.json (checked when a cast is supplied)',
};
const GATE_SKIPS_EN = {
    '未提供 script.json，本门跳过（视为通过）': 'script.json not provided — gate skipped (treated as passing)',
    '未提供 cast.json，本门跳过（视为通过）': 'cast.json not provided — gate skipped (treated as passing)',
};
/** 报告里的门文案：英文界面取映射，未命中或中文界面回落原文。 */
const gateText = (g, lang) => {
  if (lang !== 'en') return { label: g.label, detail: g.detail };
  const en = GATE_LABELS_EN[g.id];
  // 阈值仍由门自己算：把中文标签里出现的数字按序填进 {0} {1}
  const nums = String(g.label).match(/\d+(?:\.\d+)?/g) ?? [];
  const label = en ? en.replace(/\{(\d)\}/g, (m, i) => nums[Number(i)] ?? m) : g.label;
  return { label, detail: GATE_SKIPS_EN[g.detail] ?? g.detail };
};

const I18N = {
  zh: {
    langCode: 'zh',
    kicker: '分镜',
    docTitle: (s, a, b) => `${s} · 分镜${a === b ? `（第 ${a} 集）` : `（第 ${a}–${b} 集）`}`,
    epRange: (a, b) => (a === b ? `第 ${a} 集` : `第 ${a}–${b} 集`),
    gatesPass: '全部通过',
    gatesFail: (n) => `${n} 项未过`,
    gatePill: (okN, total) => `质量门 ${okN} / ${total}`,
    kpi: {
      segments: '生成段', segmentsSub: (cap) => `一段一次调用，上限 ${cap} 秒`,
      cuts: '分镜', cutsSub: (avg) => `平均 ${avg} 秒一镜`,
      time: '预估总时长', timeSub: (t) => `目标 ${t}`,
      lines: '台词段', linesSub: '其余是纯画面段',
    },
    secSegments: '分集分镜表',
    secDialogue: '配音对齐单',
    secGates: '质量门',
    segmentsNote: '一段 = 一次生成 = 2–30 秒；段内 1–4 个镜头，镜间 HARD CUT、同一次生成里完成；不出分镜图',
    dialogueNote: '自动汇总 · TTS 音频对到哪一段',
    directorNote: (obj, tac, st) => `这场戏 要什么：${obj} ｜ 怎么做：${tac} ｜ 输不起：${st}`,
    epHead: (nSeg, nCut, total, target) => `${nSeg} 段 · 共 ${total} 秒 / 目标 ${target} 秒`,
    segHead: (total, n) => (n === 1 ? `${total} 秒 · 一镜到底` : `${total} 秒 · ${n} 个分镜`),
    secBadge: (secs, n) => (n === 1 ? `${secs}s · 一镜` : `${secs}s · ${n} 切`),
    beatsLabel: (s, from, to) => `第 ${s} 场 ${from === to ? `第 ${from} 拍` : `第 ${from}–${to} 拍`}`,
    auxTitle: '辅助图',
    auxScene: '场景',
    auxChar: '人物',
    auxProp: '道具',
    vpTitle: '视频提示词',
    vpNote: '整段一条 · 生成视频用',
    vpAux: '生成这段视频需要（场景／人物／道具设定图）',
    h3Prompt: 'MAGI 提示词',
    h3Section: 'MAGI 视频提示词',
    seedancePrompt: 'Seedance 提示词',
    seedanceTimecoded: '时间码版',
    seedanceNoTimecode: '无时间码版',
    seedanceSection: 'Seedance 视频提示词',
    blockingLabel: '走位',
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `视线 ${c.eyeline}`, c.focus && `焦点 ${c.focus}`, STABILITY[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ 展开全部段',
    hideSegs: '▴ 收起',
    copy: '复制', copied: '已复制', copyFailed: '复制失败',
    dialogueCols: ['段 · 切', '说话人', '台词', '台词秒数'],
    cutCols: ['切', '起点', '秒', '景别', '运镜', '画面', '人物'],
    atSec: (t) => `${t.toFixed(2)}s 起`,
    voiceOver: '画外音',
    listSep: '、',
    sizeName: (size) => SHOT_SIZES[size]?.zh ?? size,
    cameraLabel: (camera) => `${camera}（${CAMERA_MOVES[camera] ?? '?'}）`,
    speakerLine: (name, text) => `${name}：「${text}」`,
    withLighting: (name, lighting) => (lighting ? `${name}（${lighting}）` : name),
    fmtMin: (sec) => `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`,
    unitSeg: '段',
    unitCut: '切',
    colophon: '分镜由模型依据剧本切分：段 = 一次生成调用 = 2–30 秒，段内 1–4 镜，镜间 HARD CUT；镜内不切换，需要换镜就段内切，段落之间靠剪辑拼接。本管线不出分镜图，构图靠走位、构图量化字段与镜头正文交代。对齐指令、秒数、台词、提示词纪律全部由脚本确定性对账。',
  },
  en: {
    langCode: 'en',
    kicker: 'Storyboard',
    docTitle: (s, a, b) => `${s} · Storyboard (${a === b ? `Episode ${a}` : `Episodes ${a}–${b}`})`,
    epRange: (a, b) => (a === b ? `Episode ${a}` : `Episodes ${a}–${b}`),
    gatesPass: 'All passed',
    gatesFail: (n) => `${n} failed`,
    gatePill: (okN, total) => `Quality gates ${okN} / ${total}`,
    kpi: {
      segments: 'Segments', segmentsSub: (cap) => `one generation call each, capped at ${cap}s`,
      cuts: 'Cuts', cutsSub: (avg) => `${avg}s per shot on average`,
      time: 'Estimated total', timeSub: (t) => `target ${t}`,
      lines: 'Dialogue segments', linesSub: 'the rest are picture-only',
    },
    secSegments: 'Segment cards',
    secDialogue: 'Audio alignment',
    secGates: 'Quality gates',
    segmentsNote: 'one segment = one generation = 2–30s; 1–4 cuts inside, HARD CUTs within the same generation; no stills are rendered',
    dialogueNote: 'auto-computed · which segment each TTS clip lands on',
    directorNote: (obj, tac, st) => `Objective: ${obj} | Tactics: ${tac} | Stakes: ${st}`,
    epHead: (nSeg, nCut, total, target) => `${nSeg} segments · ${total}s total / ${target}s target`,
    segHead: (total, n) => (n === 1 ? `${total}s · one continuous shot` : `${total}s · ${n} cuts`),
    secBadge: (secs, n) => (n === 1 ? `${secs}s · one shot` : `${secs}s · ${n} cuts`),
    beatsLabel: (s, from, to) => `Scene ${s} · ${from === to ? `beat ${from}` : `beats ${from}–${to}`}`,
    auxTitle: 'Reference images',
    auxScene: 'scene',
    auxChar: 'character',
    auxProp: 'prop',
    vpTitle: 'Video prompt',
    vpNote: 'one per segment — for video generation',
    vpAux: 'This video needs (scene / character / prop sheets)',
    h3Prompt: 'MAGI prompt',
    h3Section: 'MAGI video prompt',
    seedancePrompt: 'Seedance prompt',
    seedanceTimecoded: 'Timecoded version',
    seedanceNoTimecode: 'No-timecode version',
    seedanceSection: 'Seedance video prompt',
    blockingLabel: 'Blocking',
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `eyeline ${c.eyeline}`, c.focus && `focus ${c.focus}`, ({ stable: 'stable', 'slight-shake': 'slight shake', handheld: 'handheld' })[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ Show all segments',
    hideSegs: '▴ Collapse',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed',
    dialogueCols: ['Segment · cut', 'Speaker', 'Line', 'Seconds'],
    cutCols: ['Cut', 'Start', 'Sec', 'Size', 'Camera', 'Picture', 'Characters'],
    atSec: (t) => `from ${t.toFixed(2)}s`,
    voiceOver: 'Voice-over',
    listSep: ', ',
    sizeName: (size) => SHOT_SIZES[size]?.phrase ?? size,
    cameraLabel: (camera) => camera,
    speakerLine: (name, text) => `${name}: “${text}”`,
    withLighting: (name, lighting) => (lighting ? `${name} (${lighting})` : name),
    fmtMin: (sec) => `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`,
    unitSeg: 'seg',
    unitCut: 'cuts',
    colophon: 'Cut by the model from the script: a segment = one generation call = 2–30 seconds, 1–4 shots inside, HARD CUT between shots; nothing switches inside a shot, cut within a segment when the scene needs it, stitch segments in the edit. No stills are rendered; composition is carried by blocking, the quantized composition fields and the shot text. Alignment lines, durations, dialogue and prompt discipline are all audited deterministically by the script.',
  },
};

const tOf = (lang) => {
  if (lang && !I18N[lang]) throw new Error('报告界面语言目前内置 zh / en');
  return I18N[lang ?? 'zh'];
};

/* ------------------------------------------------------------------ */
/* render 公共                                                          */
/* ------------------------------------------------------------------ */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function namer(ctx = {}, t = I18N.zh) {
  // 人名只从 cast（人物卡）来：上游不再经 outline.json
  const charName = new Map((ctx.cast?.characters ?? []).map((c) => [c.id, c.name]));
  const sceneName = new Map((ctx.art?.scenes ?? []).map((s) => [s.id, s.name]));
  const propName = new Map((ctx.art?.props ?? []).map((p) => [p.id, p.name]));
  return {
    char: (id) => (id === 'VO' ? t.voiceOver : charName.get(id) ?? id),
    scene: (id) => sceneName.get(id) ?? id,
    prop: (id) => propName.get(id) ?? id,
  };
}

/** 分镜认领的节拍 → 画面摘要（动作原文 + 台词行），模型不重写。 */
function cutBeats(cut, scene) {
  if (!scene) return [];
  const [from, to] = cut.beats ?? [];
  return scene.beats.slice((from ?? 1) - 1, to ?? 0);
}

/* ------------------------------------------------------------------ */
/* render — markdown                                                   */
/* ------------------------------------------------------------------ */

const mdRow = (cells) => `| ${cells.map((c) => String(c ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
const mdHead = (cols) => [mdRow(cols), mdRow(cols.map(() => '---'))].join('\n');

export function renderMarkdown(board, ctx = {}) {
  const t = tOf(ctx.lang ?? board?.lang);
  const n = namer(ctx, t);
  const expanded = expandScript(ctx.script);
  const stats = computeStats(board, ctx.script);
  const eps = board.episodes;
  const out = [`# ${t.docTitle(board.source, eps[0]?.ep, eps[eps.length - 1]?.ep)}`, ''];

  for (const [i, ep] of eps.entries()) {
    const st = stats.episodes[i];
    const sEp = expanded.get(ep.ep);
    out.push(`## E${String(ep.ep).padStart(2, '0')}`, '', `> ${t.epHead(st.segments, st.cuts, st.totalSeconds, st.target)}`, '');
    for (const seg of ep.segments) {
      const scene = sEp?.scenes?.[seg.sceneIndex - 1];
      out.push(`### ${seg.id} · ${scene ? t.withLighting(n.scene(scene.sceneId), scene.lighting) : '?'} · ${t.segHead(segSeconds(seg), seg.cuts.length)}`, '');
      if (seg.blocking) out.push(`> ${t.blockingLabel}：${seg.blocking}`, '');
      out.push(mdHead(t.cutCols));
      const starts = cutStarts(seg.cuts);
      seg.cuts.forEach((cut, ci) => {
        const summary = cutBeats(cut, scene)
          .map((b) => (b.kind === 'line' ? t.speakerLine(n.char(b.speaker), b.text) : b.text))
          .join(' ');
        out.push(mdRow([
          `#${ci + 1}`, `${starts[ci].toFixed(2)}s`, cut.seconds,
          t.sizeName(cut.size), t.cameraLabel(cut.camera),
          summary, (cut.characters ?? []).map(n.char).join(t.listSep),
        ]));
      });
      const sd = seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], sheets: 'existing', world: board._meta?.world ?? ctx.bible?.dynasty ?? '', style: board._meta?.style ?? null, cast: ctx.cast?.characters ?? null });
      out.push('', `**${t.h3Section}**`, '', '```text', seg.h3Prompt ?? '', '```', '');
      out.push(`**${t.seedanceSection} · ${t.seedanceTimecoded}**`, '', '```text', sd.prompt, '```', '');
      out.push(`**${t.seedanceSection} · ${t.seedanceNoTimecode}**`, '', '```text', sd.promptNoTimecode, '```', '');
    }
  }

  out.push('', `## ${t.secDialogue}`, '', mdHead(t.dialogueCols));
  for (const d of stats.dialogue) out.push(mdRow([`${d.segment}#${d.cut}`, n.char(d.speaker), d.line, d.seconds]));
  out.push('');
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 与另外四份报告同一套视觉语言。设计约定见 references/report-style.md。
 * 图片是用户在下游出好的素材，位置由 CLI 注入的 ctx.image(kind, rel) 决定：
 * kind 只有 'sheet'（设定图 <slug>-sheet.png），返回 src 或 null。有就内嵌显示 + 点击放大，
 * 没有就不显示——不猜、不骗。本管线不出分镜图。
 */

const ASPECT_RATIOS = new Set(['16:9', '9:16', '21:9']);

function embedDoc(doc) {
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}
export function renderHtml(board, ctx = {}) {
  const lang = ctx.lang ?? board?.lang ?? 'zh';
  const t = tOf(lang);
  const n = namer(ctx, t);
  const expanded = expandScript(ctx.script);
  const stats = computeStats(board, ctx.script);
  const gates = gateReport(board, ctx);
  const failed = gates.filter((g) => !g.ok);
  const eps = board.episodes;
  const params = stats.params;
  const fmtMin = t.fmtMin;

  // ---- 01 分集分镜表：段卡（走位 + 参考图 + 提示词 + 分镜行） ----
  const epBlocks = eps
    .map((ep, i) => {
      const st = stats.episodes[i];
      const sEp = expanded.get(ep.ep);
      const cards = ep.segments
        .map((seg) => {
          const scene = sEp?.scenes?.[seg.sceneIndex - 1];
          const starts = cutStarts(seg.cuts);

          // 这一段生成需要哪几张设定图：场景 → 人物 → 道具。只列真实存在的图，
          // 顺序与 Seedance 提示词开头的 @[图片k] 映射行完全一致
          const sheetOf = (name) => (ctx.image && name ? ctx.image('sheet', `${slug(name)}-sheet.png`) : null);
          const artScene = scene ? (scene.artSceneId ?? scene.sceneId) : null;
          const auxIn = (names) => names.map((nm) => `<img class="aux-in" src="${esc(sheetOf(nm))}" alt="${esc(nm)}" title="${esc(nm)}" loading="lazy">`).join('');
          const vpScene = artScene && sheetOf(n.scene(artScene)) ? [n.scene(artScene)] : [];
          const vpChars = [...new Set(seg.cuts.flatMap((c) => c.characters ?? []))].map((id) => n.char(id)).filter((l) => sheetOf(l));
          const vpProps = [...new Set(seg.cuts.flatMap((c) => c.props ?? []))].map((id) => n.prop(id)).filter((l) => sheetOf(l));
          const vpNames = [...vpScene, ...vpChars, ...vpProps];

          const cutRows = seg.cuts
            .map((cut, ci) => {
              const beats = cutBeats(cut, scene);
              const summary = beats
                .map((b) =>
                  b.kind === 'line'
                    ? `<p class="sline"><b>${esc(n.char(b.speaker))}</b>${esc(b.text)}</p>`
                    : `<p class="sact">${esc(b.text)}</p>`,
                )
                .join('');
              return `<li class="cut">
  <div class="cut-h">
    <b>#${ci + 1}</b>
    <span class="cut-t">${esc(t.atSec(starts[ci]))} · ${cut.seconds}s</span>
    <span class="cut-sc">${esc(t.sizeName(cut.size))} · ${esc(cut.camera)}</span>
    ${(cut.characters ?? []).map((id) => `<span class="chip">${esc(n.char(id))}</span>`).join('')}
    ${(cut.props ?? []).map((id) => `<span class="chip prop">${esc(n.prop(id))}</span>`).join('')}
  </div>
  ${t.compLine(cut) ? `<p class="scomp">${esc(t.compLine(cut))}</p>` : ''}
  ${summary}
</li>`;
            })
            .join('\n');

          return `<article class="segcard" id="seg-${esc(seg.id)}">
  <header class="seg-h">
    <b>${esc(seg.id)}</b>
    <span class="sec-badge">${esc(t.secBadge(segSeconds(seg), seg.cuts.length))}</span>
    <span class="chip">${esc(scene ? (scene.sceneId === n.scene(artScene) ? scene.sceneId : `${scene.sceneId} ${n.scene(artScene)}`) : '?')}</span>
    ${scene?.lighting ? `<span class="chip lite">${esc(scene.lighting)}</span>` : ''}
    <span class="beatsref">${esc(t.beatsLabel(seg.sceneIndex, seg.cuts[0]?.beats?.[0], seg.cuts[seg.cuts.length - 1]?.beats?.[1]))}</span>
  </header>
  ${seg.blocking ? `<p class="seg-block"><b>${esc(t.blockingLabel)}</b>${esc(seg.blocking)}</p>` : ''}
  <p class="vp-aux"><b>${esc(t.vpAux)}</b>${vpNames.length ? `${esc(vpNames.join(' ＋ '))}${auxIn(vpNames)}` : '—'}</p>
  <div class="ppanel">
    <div class="pp-h">
      <span class="ptabs"><button class="ptab on" data-i="0">${esc(t.h3Prompt)}</button><button class="ptab" data-i="1">${esc(t.seedanceTimecoded)}</button><button class="ptab" data-i="2">${esc(t.seedanceNoTimecode)}</button></span>
      <button class="copy" data-copy="${esc(seg.h3Prompt ?? '')}">${esc(t.copy)}</button>
    </div>
    <pre class="pp on">${esc(seg.h3Prompt ?? '')}</pre>
    <pre class="pp">${esc(seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], sheets: 'existing', world: board._meta?.world ?? ctx.bible?.dynasty ?? '', style: board._meta?.style ?? null, cast: ctx.cast?.characters ?? null }).prompt)}</pre>
    <pre class="pp">${esc(seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], sheets: 'existing', world: board._meta?.world ?? ctx.bible?.dynasty ?? '', style: board._meta?.style ?? null, cast: ctx.cast?.characters ?? null }).promptNoTimecode)}</pre>
  </div>
  <ol class="cuts">
${cutRows}
  </ol>
  ${seg.note ? `<p class="seg-note">${esc(seg.note)}</p>` : ''}
</article>`;
        })
        .join('\n');
      return `<section class="ep" id="ep-${ep.ep}">
  <header class="ep-h">
    <span class="ep-n">E${String(ep.ep).padStart(2, '0')}</span>
    <span class="ep-est">${esc(t.epHead(st.segments, st.cuts, st.totalSeconds, st.target))}</span>
  </header>
  ${board?._meta?.director ? `<p class="ep-dir">${esc(t.directorNote(board._meta.director.objective ?? '', board._meta.director.tactics ?? '', board._meta.director.stakes ?? ''))}</p>` : ''}
  <div class="shots clip">
    <div class="seggrid">
${cards}
    </div>
  </div>
  <button class="shmore">${esc(t.showSegs)}</button>
</section>`;
    })
    .join('\n');

  // ---- 02 配音对齐单 ----
  const dlgRows = stats.dialogue
    .map((d) => `<tr><td><a href="#seg-${esc(d.segment)}">${esc(d.segment)}</a> #${d.cut}</td><td>${esc(n.char(d.speaker))}</td><td class="serif">${esc(d.line)}</td><td>${d.seconds}</td></tr>`)
    .join('\n');

  const gateList = `<ul class="gate">
  ${gates
    .map(
      // 通过的门只有跳过说明与「没有引用配方」这类备注带 detail——都要显示出来，不静默
      (g) => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="m">${g.ok ? '✓' : '✗'}</span><span>${esc(gateText(g, t.langCode).label)}${
        g.detail ? `<small>${esc(gateText(g, t.langCode).detail)}</small>` : ''
      }</span></li>`,
    )
    .join('\n  ')}
</ul>`;

  return `<!doctype html>
<html lang="${esc(lang)}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(board.source, eps[0]?.ep, eps[eps.length - 1]?.ep))}</title>
<style>
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-2:#c56a4e; --seal-soft:#8a332412; --ok:#3d6b4f;
  --serif:"Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",Georgia,serif;
  --sans:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.7 var(--sans);-webkit-font-smoothing:antialiased}
.page{max-width:1600px;margin:0 auto;padding:24px 32px 90px}
h1,h2,h3{margin:0;font-weight:400}

.hd{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;border-bottom:2px solid var(--ink);padding-bottom:12px}
.hd h1{font:400 28px/1.1 var(--serif);letter-spacing:.06em}
.hd .sub{font-size:13px;color:var(--ink-2)}
.hd .right{margin-left:auto;display:flex;align-items:center;gap:10px}
.gatepill{display:inline-flex;align-items:center;gap:6px;font:500 12px/1 var(--sans);border-radius:99px;padding:6px 12px}
.gatepill.pass{color:var(--ok);border:1px solid var(--ok)}
.gatepill.fail{color:var(--seal);border:1px solid var(--seal);background:var(--seal-soft)}
.expo{font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--panel);
  border:1px solid var(--rule-2);border-radius:2px;padding:7px 11px;cursor:pointer;transition:.15s}
.expo:hover{border-color:var(--seal);color:var(--seal)}
.expo:focus-visible{outline:2px solid var(--seal);outline-offset:2px}

.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:18px 0 6px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}}
.kpi{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:11px 14px 9px}
.kpi .l{font:500 10px/1 var(--sans);letter-spacing:.18em;color:var(--ink-3)}
.kpi .v{font:400 28px/1.15 var(--serif);margin-top:5px}
.kpi .v small{font:400 14px var(--serif);color:var(--ink-2)}
.kpi .d{font-size:11px;color:var(--ink-2);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kpi.accent{border-top:2px solid var(--seal)}
.galert{margin:14px 0 0;border:1px solid var(--seal);background:var(--seal-soft);border-radius:2px;
  padding:10px 14px;font-size:13px}
.galert b{color:var(--seal)}
.galert span{display:block;font-size:12px;color:var(--ink-2)}

section.top-sec{margin-top:34px}
.sec-h{display:flex;align-items:baseline;gap:12px;border-bottom:1px solid var(--rule-2);padding-bottom:8px;margin-bottom:16px}
.sec-h .no{font:500 12px/1 var(--mono);color:var(--seal)}
.sec-h h2{font:400 20px/1.2 var(--serif);letter-spacing:.05em}
.sec-h .note{margin-left:auto;font-size:12px;color:var(--ink-3)}

/* 02 segment cards */
.ep{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:18px 22px;margin-bottom:16px}
.ep-h{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--rule-2);padding-bottom:10px;margin-bottom:14px}
.ep-dir{font-size:12px;line-height:1.7;color:var(--ink-2);background:var(--paper);border-left:2px solid var(--rule-2);padding:6px 10px;margin:0 0 14px;border-radius:0 6px 6px 0}
.ep-n{font:400 22px/1 var(--serif);letter-spacing:.04em;color:var(--seal)}
.ep-est{font-size:12.5px;color:var(--ink-2)}
.shots{position:relative}
.shots.clip{max-height:760px;overflow:hidden}
.shots.clip::after{content:'';position:absolute;left:0;right:0;bottom:0;height:80px;
  background:linear-gradient(180deg,transparent,var(--panel));pointer-events:none}
.shmore{display:block;width:100%;margin-top:8px;font:500 11.5px/1 var(--sans);letter-spacing:.06em;
  color:var(--ink-2);background:var(--paper);border:1px solid var(--rule-2);border-radius:2px;
  padding:7px 0;cursor:pointer;transition:.15s}
.shmore:hover{border-color:var(--seal);color:var(--seal)}
.shmore:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.seggrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
@media(max-width:1100px){.seggrid{grid-template-columns:minmax(0,1fr)}}
.segcard{background:var(--paper);border:1px solid var(--rule);border-radius:2px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.seg-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.seg-h b{font:500 14px/1 var(--mono);color:var(--seal)}
.sec-badge{font:500 11px/1 var(--mono);border:1px solid var(--seal);color:var(--seal);border-radius:99px;padding:2px 8px}
.beatsref{margin-left:auto;font-size:10.5px;color:var(--ink-3)}
.ppanel{border:1px solid var(--rule);border-radius:2px;background:var(--panel);margin-top:7px}
.pp-h{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--rule)}
.pp{display:none;margin:0;padding:9px 12px;font:400 12px/1.8 var(--sans);color:var(--ink);
  white-space:pre-wrap;word-break:break-word;max-height:400px;overflow-y:auto;
  scrollbar-width:thin;scrollbar-color:var(--rule-2) transparent}
.pp.on{display:block}
.pp::-webkit-scrollbar{width:6px}
.pp::-webkit-scrollbar-thumb{background:var(--rule-2);border-radius:3px}
.cuts{margin:0;padding:0;list-style:none}
.cut{padding:7px 0;border-bottom:1px solid var(--rule)}
.cut:first-child{padding-top:11px}
.cut:last-child{border-bottom:0}
.cut-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.cut-h b{font:500 12px/1 var(--mono);color:var(--seal)}
.cut-t{font:500 10.5px/1.6 var(--mono);color:var(--ink-3)}
.cut-sc{font-size:11.5px;color:var(--ink-2)}
.cut-h .copy{margin-left:auto;opacity:0;transition:.15s}
.cut:hover .copy{opacity:1}
.cut p{margin:3px 0 0;font-size:12px;line-height:1.6}
.sact{color:var(--ink-2)}
.sline{font-family:var(--serif)}
.sline b{font-weight:500;margin-right:6px;color:var(--seal)}
.chip{font:400 10.5px/1.6 var(--mono);border:1px solid var(--rule-2);border-radius:2px;
  padding:0 6px;background:var(--panel);color:var(--ink-2);text-decoration:none}
.chip.lite{border-color:var(--seal-2);color:var(--seal-2)}
.chip.prop{border-color:var(--seal);color:var(--seal)}
.chip.mono{font-family:var(--mono)}
a.chip:hover{border-color:var(--seal);color:var(--seal)}
.prompts{display:flex;gap:6px}
.seg-note{margin:0;font-size:11px;color:var(--ink-3)}
.seg-block{margin:0;font-size:11.5px;line-height:1.7;color:var(--ink-2)}
.seg-block b{font:500 10.5px/1 var(--sans);letter-spacing:.08em;color:var(--seal);margin-right:8px}
.cut p.scomp{font:400 10.5px/1.6 var(--sans);color:var(--ink-3)}
.ptabs{display:flex;gap:2px;margin-right:auto}
.ptab{font:500 11px/1 var(--sans);letter-spacing:.08em;color:var(--ink-3);background:none;border:0;
  border-bottom:1.5px solid transparent;padding:4px 6px;cursor:pointer}
.ptab.on{color:var(--ink);border-bottom-color:var(--seal)}
.ptab:focus-visible{outline:2px solid var(--seal);outline-offset:2px}

/* 段卡 · 辅助图条：场景/人物/道具参考图 */
.vp-aux{margin:0;font:400 11px/1.8 var(--sans);color:var(--ink-2);display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.sg .vp-aux{margin-top:6px}
.vp-aux b{font:500 10.5px/1.6 var(--sans);letter-spacing:.1em;color:var(--seal);margin-right:4px}
.aux-in{width:44px;height:26px;object-fit:cover;border-radius:1px;border:1px solid var(--rule-2);display:block;cursor:zoom-in;margin-left:2px}
.aux-todo{font:400 10px/1.6 var(--sans);font-style:normal;color:var(--ink-3);border:1px dashed var(--rule-2);border-radius:1px;padding:0 5px;white-space:nowrap}
.vp-sep{color:var(--ink-3);padding:0 2px}
/* 段卡 · 视频提示词区的分区标题 */
.vp-h{display:flex;align-items:baseline;gap:10px;border-top:1px solid var(--rule);padding-top:9px;margin-top:1px}
.vp-h b{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--seal)}
.vp-h span{font-size:10.5px;color:var(--ink-3)}

/* 02 audio alignment */
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--rule);font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
th{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:var(--side)}
tr:last-child td{border-bottom:0}
td:first-child{font-family:var(--mono);font-size:12px;white-space:nowrap}
td a{color:var(--seal);text-decoration:none}
td.serif{font-family:var(--serif)}

.copy{flex:none;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--panel);
  border:1px solid var(--rule-2);border-radius:2px;padding:5px 10px;cursor:pointer;transition:.15s}
.copy:hover{border-color:var(--seal);color:var(--seal)}
.copy:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.copy[data-done]{border-color:var(--seal);color:var(--seal)}
.copy.mini{padding:3px 7px;font-size:10px}
.copy.h3{border-color:var(--seal-2);color:var(--seal-2);width:100%}
.copy.h3:hover,.copy.h3[data-done]{border-color:var(--seal);color:var(--seal)}

.gate{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:2px 28px}
@media(max-width:900px){.gate{grid-template-columns:1fr}}
.gate li{display:flex;gap:8px;padding:5px 0;font-size:12.5px;line-height:1.55}
.gate .m{flex:none;font-weight:700}
.gate li.ok .m{color:var(--ok)}
.gate li.bad .m{color:var(--seal)}
.gate li.bad{background:var(--seal-soft);border-radius:2px;padding-left:6px}
.gate small{display:block;color:var(--ink-3)}
.gsum{margin:10px 0 0;font-size:12px;color:var(--ink-2)}
.gsum b{color:var(--seal)}

.lightbox{position:fixed;inset:0;background:rgba(20,22,24,.88);display:none;align-items:center;
  justify-content:center;z-index:9;cursor:zoom-out;padding:32px}
.lightbox.on{display:flex}
.lightbox img{max-width:96%;max-height:96%;border:1px solid #555;border-radius:2px}

.foot{margin-top:40px;font-size:11px;color:var(--ink-3);border-top:1px solid var(--rule);padding-top:14px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media print{
  .expo,.copy,.shmore{display:none!important}
  .pp{max-height:none;overflow:visible}
  .shots.clip{max-height:none}
  .shots.clip::after{display:none}
  .seggrid{grid-template-columns:minmax(0,1fr)}
  .page{max-width:none;padding:0}
  section.top-sec,.segcard{page-break-inside:avoid}
  body{background:#fff}
}
</style></head><body>
<div class="page">

<header class="hd">
  <h1>${esc(board.source)}</h1>
  <span class="sub">${esc(t.kicker)} · ${esc(t.epRange(eps[0]?.ep, eps[eps.length - 1]?.ep))}</span>
  <span class="right">
    <span class="gatepill ${failed.length ? 'fail' : 'pass'}">${failed.length ? '✗' : '✓'} ${esc(t.gatePill(gates.length - failed.length, gates.length))}</span>
  </span>
</header>

<div class="kpis">
  <div class="kpi accent"><div class="l">${esc(t.kpi.segments)}</div><div class="v">${stats.totals.segments} <small>${esc(t.unitSeg)}</small></div><div class="d">${esc(t.kpi.segmentsSub(params.maxSegmentSeconds))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.cuts)}</div><div class="v">${stats.totals.cuts} <small>${esc(t.unitCut)}</small></div><div class="d">${esc(t.kpi.cutsSub(stats.totals.avgCutSeconds))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.time)}</div><div class="v">${esc(fmtMin(stats.totals.seconds))}</div><div class="d">${esc(t.kpi.timeSub(fmtMin(stats.totals.targetSeconds)))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.lines)}</div><div class="v">${stats.totals.withLines} <small>${esc(t.unitSeg)}</small></div><div class="d">${esc(t.kpi.linesSub)}</div></div>
</div>
${failed.length ? `<div class="galert"><b>✗ ${esc(t.gatesFail(failed.length))}</b>${failed.map((g) => `<span>${esc(gateText(g, t.langCode).label)}${g.detail ? ` — ${esc(gateText(g, t.langCode).detail)}` : ''}</span>`).join('')}</div>` : ''}

<section class="top-sec" id="sec-segments">
  <div class="sec-h"><span class="no">01</span><h2>${esc(t.secSegments)}</h2><span class="note">${esc(t.segmentsNote)}</span></div>
${epBlocks}
</section>

<section class="top-sec" id="sec-dialogue">
  <div class="sec-h"><span class="no">02</span><h2>${esc(t.secDialogue)}</h2><span class="note">${esc(t.dialogueNote)}</span></div>
  <table><thead><tr>${t.dialogueCols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
  <tbody>
${dlgRows}
  </tbody></table>
</section>

<section class="top-sec" id="sec-gates">
  <div class="sec-h"><span class="no">03</span><h2>${esc(t.secGates)}</h2></div>
  ${gateList}
  <p class="gsum">${failed.length ? `<b>${esc(t.gatesFail(failed.length))}</b>` : esc(t.gatesPass)}</p>
</section>

<p class="foot">${esc(t.colophon)}</p>
</div>

<div class="lightbox" id="lightbox"><img alt=""></div>

<script type="application/json" id="storyboard-data">${embedDoc(board)}</script>
<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed, show: t.showSegs, hide: t.hideSegs })};

// 分集分镜表：段卡区默认最多 760px。不超高的集直接放开；超高的集点开/收起
document.querySelectorAll('.shmore').forEach((btn) => {
  const zone = btn.previousElementSibling;
  if (zone.scrollHeight <= 780) {
    zone.classList.remove('clip');
    btn.remove();
    return;
  }
  btn.addEventListener('click', () => {
    const clipped = zone.classList.toggle('clip');
    btn.textContent = clipped ? L.show : L.hide;
    if (clipped) zone.closest('.ep').scrollIntoView({ block: 'nearest' });
  });
});

// 点图放大（批次场景图 / 辅助图缩略）
const lb = document.getElementById('lightbox');
document.addEventListener('click', (e) => {
  const img = e.target.closest('img.aux-in');
  if (img) {
    lb.querySelector('img').src = img.src;
    lb.classList.add('on');
    return;
  }
  if (e.target.closest('#lightbox')) lb.classList.remove('on');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') lb.classList.remove('on');
});

// 提示词面板：MAGI / Seedance 页签，复制键复制当前激活的那一份
document.addEventListener('click', (e) => {
  const tab = e.target.closest('.ptab');
  if (!tab) return;
  const panel = tab.closest('.ppanel');
  const i = Number(tab.dataset.i);
  panel.querySelectorAll('.ptab').forEach((b, k) => b.classList.toggle('on', k === i));
  panel.querySelectorAll('.pp').forEach((pre, k) => pre.classList.toggle('on', k === i));
  panel.querySelector('.pp-h .copy').dataset.copy = panel.querySelectorAll('.pp')[i].textContent;
});

// 复制提示词
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copy');
  if (!btn) return;
  e.preventDefault();
  const label = btn.textContent;
  try {
    await navigator.clipboard.writeText(btn.dataset.copy);
    btn.textContent = L.copied;
    btn.dataset.done = '1';
  } catch {
    btn.textContent = L.failed;
  }
  setTimeout(() => { btn.textContent = label; delete btn.dataset.done; }, 1600);
});

// 导出：报告自己带着完整的 storyboard.json，下载的是它原样
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('storyboard-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // 别立刻回收——Safari 会抢在下载读完之前撤掉 blob
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `storyboard.mjs — storyboard skill 的确定性工具（分镜）

  seed <script.json> [--eps 1-3]              从剧本预填节拍工作底稿（默认打印到 stdout，--out 写文件）
         [--aspect 16:9|9:16]                 正式画幅字段（默认 16:9）
         [--from <board.json>]                沿上一部片的 params / promptLang
         [--defaults <defaults.json>]         默认参数（references/defaults.json）
         [--out <file>]                       直接写 UTF-8 文件
  validate <sb.json> --script <script.json>   校验；有违规逐条打印并 exit 1
           [--bible <art-bible.json>]         美术设定集（角色 + 场景 + 道具），查提示词人名 / 分镜人物对账
           [--cast] [--art]                   旧写法，兼容保留（--bible 优先）
           [--fields <fields.json>]           字段表（references/fields.json），覆盖枚举门
           [--gates a,b,c]                    只跑点名的门
  checkup <sb.json> --script <script.json>    只打印质量门 ✓/✗，有未过项 exit 1（可加 --fields / --gates）
  render <sb.json> --script <script.json>     渲染报告到 stdout（默认 --md）
         [--html|--md] [--bible <art-bible.json>] [--out <file>]
                                                --out 由 node 直接写 UTF-8 文件（推荐：PowerShell 重定向会把中文 stdout 转成乱码）
         [--images <dir>]                     设定图目录，找 <dir>/<场景 slug>-sheet.png（默认 ./images）
                                              
         [--lang zh|en]                       报告界面语言（默认 zh；未指定时读取 JSON 顶层 lang 字段）
         [--constraints <file>]               Seedance 全局约束，一行一条（程序补上无字幕、多人禁双胞胎）
  export <sb.json>                           导出 MAGI 投产包，每段一个文件夹
         [--out .]                            输出目录
  stats                                       读当前目录的 .gates.jsonl，汇总哪道门最常响、
                                              哪道门从没响过（validate/checkup 会自动累积）
  slug <name>                                 剧名转安全文件名

validate 与 checkup 每次都会把门的结果追加到当前目录的 .gates.jsonl。
积累几十次之后跑 stats，就知道模型最常违反哪条规则——那条规则的措辞该改。
不想记就加 --no-log；写不进去会静默跳过，不影响校验本身。`;

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

function loadCtx(rest) {
  const get = (name) => {
    const path = flag(rest, name);
    return path ? readJson(path) : null;
  };
  // 上游美术设定集：一份 art-bible.json 同时供角色与场景道具。
  // --cast / --art 保留兼容（旧写法），--bible 优先。
  const bible = get('--bible');
  const cast = bible ? { characters: bible.characters ?? [] } : get('--cast');
  const art = bible ? { scenes: bible.scenes ?? [], props: bible.props ?? [] } : get('--art');
  // Seedance 的全局约束：一行一条，行首编号可有可无（程序会重新编号）
  const cons = flag(rest, '--constraints');
  const constraints = cons
    ? readFileSync(resolve(cons), 'utf8').split('\n').map((l) => l.trim().replace(/^\d+\s*[.、)）]\s*/, '')).filter(Boolean)
    : [];
  return {
    script: get('--script'), cast, art, bible,
    fields: get('--fields'),
    onlyGates: flag(rest, '--gates')?.split(',').map((s) => s.trim()).filter(Boolean) || undefined,
    constraints,
  };
}

function main(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'seed') {
    const [path] = rest;
    if (!path) throw new Error('使用方法：seed <script.json> [--eps 1-3] [--aspect 16:9|9:16] [--from <board.json>] [--defaults <defaults.json>]');
    const range = flag(rest, '--eps');
    const defaultsPath = flag(rest, '--defaults');
    const fromPath = flag(rest, '--from');
    const defaults = defaultsPath ? readJson(defaultsPath) : null;
    const fromBoard = fromPath ? readJson(fromPath) : null;
    // 优先级：显式 --aspect > --from 的底稿 > --defaults > 内置 16:9
    const base = fromBoard
      ? {
        ...defaults,
        aspectRatio: fromBoard.aspectRatio ?? defaults?.aspectRatio,
        promptLang: fromBoard.promptLang ?? defaults?.promptLang,
        params: { ...(defaults?.params ?? {}), ...(fromBoard.params ?? {}) },
      }
      : defaults;
    const aspectRatio = flag(rest, '--aspect', base?.aspectRatio ?? '16:9');
    let epRange = null;
    if (range) {
      const m = String(range).match(/^(\d+)-(\d+)$/) ?? String(range).match(/^(\d+)$/);
      if (!m) throw new Error('--eps 形如 3 或 1-6');
      epRange = m[2] ? [Number(m[1]), Number(m[2])] : [Number(m[1]), Number(m[1])];
    }
    const seeded = seedFromScript(readJson(path), epRange, aspectRatio, base);
    const outFlag = flag(rest, '--out');
    if (outFlag) {
      writeFileSync(resolve(outFlag), JSON.stringify(seeded, null, 2) + '\n', 'utf8');
      console.log(`✓ 已写入 ${resolve(outFlag)}`);
    } else {
      process.stdout.write(JSON.stringify(seeded, null, 2) + '\n');
    }
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error(`用法：${cmd} <storyboard.json> --script <script.json> [--cast]`);
    const board = readJson(path);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('分镜离开剧本没有意义——必须给 --script <script.json>');
    if (!ctx.cast) console.error('⚠️ 没给 --cast，跳过提示词人名检查与分镜人物对账');

    // 门的结果追加到 .gates.jsonl——validate 与 checkup 都记，
    // 这样「跑过多少次」这个分母才是全的
    const logGates = (gates) => {
      if (rest.includes('--no-log')) return;
      try {
        const rows = gateLogEntries(gates, { doc: basename(path), at: new Date().toISOString() });
        if (rows.length) appendFileSync(GATE_LOG, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      } catch { /* 写不进去就算了，日志不能挡住主流程 */ }
    };

    if (cmd === 'checkup') {
      const gates = gateReport(board, ctx);
      logGates(gates);
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${g.detail ? ` — ${g.detail}` : ''}`);
      const overRefs = [];
      for (const ep of board.episodes ?? []) {
        const sEp = (ctx.script.episodes ?? []).find((e) => e.ep === ep.ep);
        for (const seg of ep.segments ?? []) {
          const scene = sEp?.scenes?.[(seg.sceneIndex ?? 0) - 1];
          if (!scene) continue;
          const n = 1 + (scene.characters ?? []).filter((c) => c !== 'VO').length + (scene.props ?? []).length;
          if (n > 6) overRefs.push(`${seg.id}（${n} 张）`);
        }
      }
      if (overRefs.length) {
        console.log(`\n⚠️ 参考图超过 6 张（≤5，分段可 6）：${overRefs.slice(0, 10).join('、')}${overRefs.length > 10 ? ' …' : ''}\n   可把次要人物/道具改成文字描述，或拆段。`);
      }
      const failedN = gates.filter((g) => !g.ok).length;
      console.log(failedN ? `\n✗ ${failedN} 项未过` : '\n✓ 全部通过');
      if (failedN) process.exit(1);
      return;
    }

    logGates(gateReport(board, ctx));
    const problems = validateStoryboard(board, ctx);
    if (problems.length) {
      console.error(`✗ ${problems.length} 处违规：\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    const st = computeStats(board, ctx.script);
    console.log(`✓ ${st.episodes.length} 集 / ${st.totals.segments} 段 / ${st.totals.cuts} 个分镜全部通过校验（共 ${st.totals.seconds}s / 目标 ${st.totals.targetSeconds}s / ${st.batches.length} 个生成批次）`);
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('用法：render <storyboard.json> --script <script.json> [--html|--md] [--lang zh|en] [--cast] [--art]');
    const board = readJson(path);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('分镜离开剧本没有意义——必须给 --script <script.json>');
    // 界面语言：--lang > JSON 顶层 lang 字段 > 'zh'（后两级在渲染器里兜底）
    const langFlag = flag(rest, '--lang');
    if (langFlag) ctx.lang = langFlag;
    // 设定图放哪由用户定；src 写成相对当前目录的路径（报告默认就写在这里）
    const sheetsDir = resolve(flag(rest, '--images', 'images'));
    ctx.image = (kind, rel) => {
      const abs = join(kind === 'sheet' ? sheetsDir : '', rel);
      return existsSync(abs) ? relative(process.cwd(), abs).split(sep).join('/') : null;
    };
    const rendered = (rest.includes('--html') ? renderHtml(board, ctx) : renderMarkdown(board, ctx)) + '\n';
    // --out：直接由 node 写文件（UTF-8），避开 PowerShell 重定向的编码转换（中文 stdout 经 pwsh 会被 GBK 解码成乱码）
    const outFlag = flag(rest, '--out');
    if (outFlag) {
      writeFileSync(resolve(outFlag), rendered, 'utf8');
      console.log(`✓ 已写入 ${resolve(outFlag)}`);
    } else {
      process.stdout.write(rendered);
    }
    return;
  }

  if (cmd === 'export') {
    const [path] = rest;
    if (!path) throw new Error('用法：export <storyboard.json> [--out export]');
    const board = readJson(path);
    const dir = flag(rest, '--out', '.');
    const pack = exportPack(board, { dir });
    for (const f of pack.files) {
      mkdirSync(resolve(f.path, '..'), { recursive: true });
      writeFileSync(resolve(f.path), f.content, 'utf8');
    }
    console.log(`✓ ${pack.manifest.length} 段 MAGI 投产包 → ${resolve(dir)}/（每段一个文件夹：prompt.md；根部 manifest.json）`);
    return;
  }

  if (cmd === 'stats') {
    let entries = [];
    try {
      entries = readFileSync(GATE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
    } catch {
      console.log(`还没有 ${GATE_LOG}——先在这个目录里跑几次 validate 或 checkup，门的失败会累积到这里。`);
      return;
    }
    const allGates = gateReport({ episodes: [] }, {}).map((g) => g.id);
    const s = summarizeGateLog(entries, allGates);
    console.log(`跑过 ${s.runs} 次，其中 ${s.cleanRuns} 次全过 · 累计 ${s.fails} 条失败\n`);
    if (s.ranked.length) {
      console.log('最常响的门（那条规则模型最常无视，措辞该改）：');
      for (const r of s.ranked) {
        console.log(`  ${String(r.count).padStart(3)} 次  ${r.gate.padEnd(16)} ${r.label}`);
        for (const x of r.samples) console.log(`         ${x.length > 90 ? x.slice(0, 90) + '…' : x}`);
      }
      console.log();
    }
    if (s.silent.length) {
      console.log(`从没响过的门（${s.silent.length} / ${allGates.length}）——可能是死门，也可能规则已经被模型内化：`);
      console.log('  ' + s.silent.join(' / '));
    }
    return;
  }

  if (cmd === 'slug') {
    if (!rest[0]) throw new Error('用法：slug <name>');
    console.log(slug(rest[0]));
    return;
  }

  throw new Error(`未知命令 ${cmd}\n\n${USAGE}`);
}

// 软链安装时 argv[1] 是链接路径，两边都取 realpath 才能比得上
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  // `render ... | head` 这类管道提前关闭时安静退出，别甩 EPIPE 堆栈
  process.stdout.on('error', (e) => {
    if (e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
