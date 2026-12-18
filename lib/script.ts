import { VideoScriptSchema, ScriptDraftSchema, type SiteProfile, type VideoScript, type ScriptDraft, type Scene, type SceneDraft } from "./schemas";
import { callStructured } from "./llm";
import { textModel } from "./env";
import { log } from "./log";

const FPS = 30;
const MIN_DURATION = 20;
const MAX_DURATION = 30;
const DEFAULT_DURATION = 24;
/** 收尾镜停留下限（秒），保证封面可截、CTA 读得完 */
const MIN_CTA_SEC = 2;

const SYSTEM = `你是一条 24 秒产品发布视频的导演。基于站点画像输出分镜草稿。

硬约束：
- 第一镜必须是 hook（痛点/反差/提问），绝不以 logo 或公司名开场。
- 必须有一镜 proof：用页面上真实存在的数字/客户/评分；若画像 proofPoints 为空，则这一镜用真实界面截图特写作为证据。
- 最后一镜必须是 cta：落在域名 + 一句行动号召。
- 每镜只讲一件事，不要在一镜里堆多个卖点。
- 共 4–6 镜，durationSec 取 20–30。
- kind 只能是这五个值之一：hook、value、proof、feature、cta（不要自造 benefit/problem 这类词）。
- visual 只能是这六个值之一：screenshot-zoom、screenshot-pan、type-only、ui-mock、logo-lockup、stat。
- 文案必须复用站点自己的名词与动词，优先从 headings / ctas / benefits 里挑词，不要换成通用营销套话。
- headline：≤ 6 个英文单词或 ≤ 12 个汉字，要短、要有信息量。
- subline：可选，≤ 14 个英文单词，补充而非重复 headline。
- visual 从 screenshot-zoom / screenshot-pan / type-only / ui-mock / logo-lockup / stat 里选；有真实界面时优先用截图类。
- focus 用 0–1 归一化坐标标出截图里最该看的位置，scale 取 1.2–2.0。
- transition 只用 cut 或 fade（全片最多两种）。
- weight 表示这一镜相对其他镜的时长权重（0.5–3）。

只输出 JSON：{ durationSec, tone, musicMood, scenes: [{ id, kind, visual, headline, subline?, focus?, transition, weight }] }
tone 取 confident|playful|technical|premium|warm；musicMood 取 uplifting|calm-tech|energetic|cinematic。`;

// ---------- 文案约束 ----------

function isCjk(s: string) {
  return /[\u4e00-\u9fa5]/.test(s);
}

/** 超限时截断到第一个从句边界，再去掉尾随标点。 */
function clipHeadline(text: string): string {
  const t = text.trim().replace(/\s+/g, " ");
  if (isCjk(t)) {
    const chars = Array.from(t);
    if (chars.length <= 12) return t;
    const cut = chars.slice(0, 12).join("");
    const clause = cut.split(/[，,；;。！？!?]/)[0];
    return (clause.length >= 4 ? clause : cut).replace(/[，,；;。、]+$/, "");
  }
  if (t.split(" ").length <= 6) return t;
  const clause = t.split(/[,;:—–]/)[0].trim();
  const words = clause.split(" ").slice(0, 6).join(" ");
  return words.replace(/[.,;:]+$/, "");
}

function clipSubline(text?: string): string | undefined {
  if (!text) return undefined;
  const t = text.trim().replace(/\s+/g, " ");
  if (isCjk(t)) {
    const chars = Array.from(t);
    return chars.length <= 22 ? t : Array.from(chars.slice(0, 22).join("")).join("");
  }
  return t.split(" ").slice(0, 14).join(" ");
}

// ---------- 时间轴（程序侧，确定性） ----------

/**
 * 按 weight 分配帧数：先按比例取整，再把误差补给最后一镜，
 * 保证 Σ 帧数 === durationSec * FPS（首尾严丝合缝）。
 */
function allocate(draft: ScriptDraft, durationSec: number): Array<{ startSec: number; endSec: number }> {
  const totalFrames = Math.round(durationSec * FPS);
  const weights = draft.scenes.map((s) => s.weight);
  const sumW = weights.reduce((a, b) => a + b, 0);

  const frames = weights.map((w) => Math.max(Math.round(FPS * 0.8), Math.round((w / sumW) * totalFrames)));
  const diff = totalFrames - frames.reduce((a, b) => a + b, 0);
  frames[frames.length - 1] = Math.max(Math.round(FPS * MIN_CTA_SEC), frames[frames.length - 1] + diff);

  // 若最后一镜被抬高导致超出，从最长的中间镜扣回
  let overshoot = frames.reduce((a, b) => a + b, 0) - totalFrames;
  for (let i = frames.length - 2; i >= 0 && overshoot !== 0; i--) {
    const take = Math.min(frames[i] - Math.round(FPS * 0.8), Math.abs(overshoot)) * Math.sign(overshoot);
    frames[i] -= take;
    overshoot -= take;
  }

  let cursor = 0;
  return frames.map((f) => {
    const startSec = cursor / FPS;
    cursor += f;
    return { startSec, endSec: cursor / FPS };
  });
}

// ---------- 结构补齐 ----------

const KIND_ORDER = ["hook", "value", "proof", "feature", "cta"] as const;

/** 不足 4 镜或缺少关键节拍时，用画像里现成的素材补齐。 */
function ensureBeats(draft: ScriptDraft, profile: SiteProfile): ScriptDraft {
  const scenes = [...draft.scenes];

  if (scenes[0]?.kind !== "hook") {
    scenes.unshift({
      id: "s-hook",
      kind: "hook",
      visual: "screenshot-zoom",
      headline: clipHeadline(profile.tagline || profile.valueProp || profile.name),
      subline: clipSubline(profile.category || undefined),
      focus: { x: 0.5, y: 0.4, scale: 1.25 },
      transition: "cut",
      weight: 1.2,
    });
  }

  const has = (k: string) => scenes.some((s) => s.kind === k);

  if (!has("proof")) {
    const proof = profile.proofPoints[0];
    scenes.splice(Math.max(1, scenes.length - 1), 0, {
      id: "s-proof",
      kind: "proof",
      visual: proof ? "stat" : "screenshot-zoom",
      headline: clipHeadline(proof ?? profile.benefits[0] ?? profile.valueProp ?? profile.name),
      subline: proof ? clipSubline(profile.name) : undefined,
      focus: { x: 0.5, y: 0.45, scale: 1.7 },
      transition: "cut",
      weight: 1.1,
    });
  }

  if (!has("cta")) {
    scenes.push({
      id: "s-cta",
      kind: "cta",
      visual: "logo-lockup",
      headline: clipHeadline(profile.ctas[0] ?? `Start with ${profile.name}`),
      transition: "cut",
      weight: 1,
    });
  }

  if (scenes.length < 4) {
    scenes.splice(1, 0, {
      id: "s-value",
      kind: "value",
      visual: "screenshot-pan",
      headline: clipHeadline(profile.headings[0] ?? profile.valueProp ?? profile.name),
      subline: clipSubline(profile.benefits[1] ?? profile.category ?? undefined),
      focus: { x: 0.4, y: 0.45, scale: 1.4 },
      transition: "cut",
      weight: 1.3,
    });
  }

  // 组装：非 cta 场景按 kind 去重后最多 5 个，cta 永远压轴（不允许被截断）
  const ctaScene: SceneDraft =
    scenes.find((s) => s.kind === "cta") ?? {
      id: "s-cta",
      kind: "cta",
      visual: "logo-lockup",
      headline: clipHeadline(profile.ctas[0] ?? `Start with ${profile.name}`),
      transition: "cut",
      weight: 1,
    };

  const seenKinds = new Set<string>();
  const body = scenes
    .filter((s) => s.kind !== "cta")
    .filter((s) => {
      if (seenKinds.has(s.kind)) return false;
      seenKinds.add(s.kind);
      return true;
    })
    .slice(0, 5);

  const finalScenes = [...body, ctaScene];
  const deduped = dedupeHeadlines(finalScenes, profile);
  return { ...draft, scenes: deduped.map((s, i) => ({ ...s, id: `s${i + 1}-${s.kind}` })) };
}

/** 相邻镜文案撞车时，从画像里换一条没用过的候选，避免两屏说同一句话。 */
function dedupeHeadlines(scenes: SceneDraft[], profile: SiteProfile): SceneDraft[] {
  const candidates = [
    ...profile.headings,
    ...profile.benefits,
    profile.valueProp,
    profile.tagline,
  ]
    .map((c) => clipHeadline(c ?? ""))
    .filter((c) => c.length > 0);

  const used = new Set<string>();
  return scenes.map((s) => {
    const key = s.headline.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      return s;
    }
    const next = candidates.find((c) => !used.has(c.toLowerCase()));
    if (!next) return s;
    used.add(next.toLowerCase());
    return { ...s, headline: next };
  });
}

/** 全片转场种类压到 ≤2，多余的统一成主导类型。 */
function limitTransitions(scenes: SceneDraft[]): SceneDraft[] {
  const counts = new Map<string, number>();
  for (const s of scenes) counts.set(s.transition, (counts.get(s.transition) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const allowed = new Set(ranked.slice(0, 2).map(([k]) => k));
  const fallback = ranked[0]?.[0] ?? "cut";
  return scenes.map((s) => (allowed.has(s.transition) ? s : { ...s, transition: fallback as SceneDraft["transition"] }));
}

// ---------- 归一化 ----------

/** 裸域名/URL（可带路径）：CTA 场景里会与画面上的域名重复。 */
const BARE_DOMAIN_RE = /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\/\S*)?$/i;

export function normalizeScript(draft: ScriptDraft, profile: SiteProfile): VideoScript {
  let d: ScriptDraft = {
    ...draft,
    durationSec: Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(draft.durationSec || DEFAULT_DURATION))),
    scenes: draft.scenes.map((s) => ({
      ...s,
      // LLM 偶发把 CTA headline 写成裸域名（域名在 Cta 场景已单独渲染一遍，会重复展示）
      headline:
        s.kind === "cta" && BARE_DOMAIN_RE.test(s.headline.trim())
          ? clipHeadline(`Explore ${profile.name}`)
          : clipHeadline(s.headline),
      subline: clipSubline(s.subline),
      weight: Math.min(3, Math.max(0.5, s.weight || 1)),
    })),
  };

  d = ensureBeats(d, profile);
  d = { ...d, scenes: limitTransitions(d.scenes) };

  const timeline = allocate(d, d.durationSec);
  const scenes: Scene[] = d.scenes.map((s, i) => ({
    id: s.id,
    kind: s.kind,
    visual: s.visual,
    startSec: Number(timeline[i].startSec.toFixed(3)),
    endSec: Number(timeline[i].endSec.toFixed(3)),
    headline: s.headline,
    subline: s.subline,
    focus: s.focus,
    transition: s.transition,
  }));

  return VideoScriptSchema.parse({
    durationSec: d.durationSec,
    tone: d.tone,
    musicMood: d.musicMood,
    scenes,
  });
}

/** 程序侧二次校验：任何一条不满足都不允许进入渲染。 */
export function validateScript(script: VideoScript): string[] {
  const problems: string[] = [];
  const total = script.scenes.reduce((sum, s) => sum + (s.endSec - s.startSec), 0);
  if (total < MIN_DURATION - 0.01 || total > MAX_DURATION + 0.01) problems.push(`total ${total.toFixed(2)}s out of [20,30]`);

  for (let i = 1; i < script.scenes.length; i++) {
    if (Math.abs(script.scenes[i].startSec - script.scenes[i - 1].endSec) > 0.001) {
      problems.push(`gap/overlap between ${script.scenes[i - 1].id} and ${script.scenes[i].id}`);
    }
  }
  if (Math.abs(script.scenes[0].startSec) > 0.001) problems.push("first scene must start at 0");
  if (Math.abs(script.scenes[script.scenes.length - 1].endSec - script.durationSec) > 0.001) {
    problems.push("last scene must end at durationSec");
  }

  const last = script.scenes[script.scenes.length - 1];
  if (last.kind !== "cta") problems.push("last scene must be cta");
  if (last.endSec - last.startSec < MIN_CTA_SEC) problems.push("cta shorter than 2s");
  if (script.scenes[0].kind !== "hook") problems.push("first scene must be hook");
  if (!script.scenes.some((s) => s.kind === "proof")) problems.push("missing proof beat");

  const transitions = new Set(script.scenes.map((s) => s.transition));
  if (transitions.size > 2) problems.push(`too many transition types: ${[...transitions].join(",")}`);

  return problems;
}

// ---------- 兜底 ----------

/** LLM 全失败时的确定性脚本：title + 首个 heading + 页面首段拼 4 镜。 */
export function fallbackScript(profile: SiteProfile): VideoScript {
  const draft: ScriptDraft = {
    durationSec: DEFAULT_DURATION,
    tone: "confident",
    musicMood: "calm-tech",
    scenes: [
      {
        id: "s1-hook",
        kind: "hook",
        visual: "screenshot-zoom",
        headline: clipHeadline(profile.tagline || profile.headings[0] || profile.name),
        subline: clipSubline(profile.description),
        focus: { x: 0.5, y: 0.4, scale: 1.25 },
        transition: "cut",
        weight: 1.2,
      },
      {
        id: "s2-value",
        kind: "value",
        visual: "screenshot-pan",
        headline: clipHeadline(profile.benefits[0] ?? profile.headings[1] ?? profile.valueProp ?? profile.name),
        subline: clipSubline(profile.category ?? profile.headings[0]),
        focus: { x: 0.4, y: 0.45, scale: 1.4 },
        transition: "cut",
        weight: 1.3,
      },
      {
        id: "s3-proof",
        kind: "proof",
        visual: profile.proofPoints.length > 0 ? "stat" : "screenshot-zoom",
        headline: clipHeadline(profile.proofPoints[0] ?? profile.benefits[0] ?? profile.name),
        focus: { x: 0.5, y: 0.45, scale: 1.7 },
        transition: "cut",
        weight: 1.1,
      },
      {
        id: "s4-cta",
        kind: "cta",
        visual: "logo-lockup",
        headline: clipHeadline(profile.ctas[0] ?? `Start with ${profile.name}`),
        transition: "cut",
        weight: 1,
      },
    ],
  };
  return normalizeScript(draft, profile);
}

// ---------- 主入口 ----------

export async function buildScript(profile: SiteProfile, jobId: string): Promise<{ script: VideoScript; degraded: boolean }> {
  const started = Date.now();
  const digest = [
    `NAME: ${profile.name}`,
    `CATEGORY: ${profile.category}`,
    `AUDIENCE: ${profile.audience}`,
    `VALUE PROP: ${profile.valueProp}`,
    `TAGLINE: ${profile.tagline}`,
    `HEADINGS: ${profile.headings.join(" | ")}`,
    `BENEFITS: ${profile.benefits.join(" | ")}`,
    `PROOF: ${profile.proofPoints.join(" | ") || "(none on page)"}`,
    `CTAS: ${profile.ctas.join(" | ")}`,
    `DOMAIN: ${profile.finalUrl}`,
    `HAS REAL SCREENSHOTS: ${Boolean(profile.screenshots.hero && !profile.degraded)}`,
  ].join("\n");

  try {
    const result = await callStructured(ScriptDraftSchema, {
      model: textModel(),
      temperature: 0.6,
      system: SYSTEM,
      user: `站点画像：\n${digest}\n\n请输出 4–6 镜的分镜草稿。`,
      jobId,
      stage: "script",
    });
    const script = normalizeScript(result.data, profile);
    const problems = validateScript(script);
    if (problems.length > 0) throw new Error(`script validation failed: ${problems.join("; ")}`);
    log({ jobId, stage: "script.ok", ms: Date.now() - started, tokens: result.tokens, scenes: script.scenes.length });
    return { script, degraded: false };
  } catch (e) {
    const script = fallbackScript(profile);
    log({
      jobId,
      stage: "script.fallback",
      ms: Date.now() - started,
      error: e instanceof Error ? e.message.slice(0, 300) : String(e),
    });
    return { script, degraded: true };
  }
}
