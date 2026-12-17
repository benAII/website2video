import { z } from "zod";

/**
 * 全局数据契约：capture / analyze / script / render 之间的边界。
 * 其余模块一律 import 这里的 schema 与 z.infer 类型，不各自散落定义。
 */

export const PaletteSchema = z.object({
  bg: z.string(),
  fg: z.string(),
  accent: z.string(),
  accent2: z.string(),
  muted: z.string(),
});

export const FontsSchema = z.object({
  heading: z.string(),
  body: z.string(),
});

export const ScreenshotsSchema = z.object({
  hero: z.string(),
  feature: z.string(),
  cta: z.string(),
});

export const SiteProfileSchema = z.object({
  url: z.string(),
  finalUrl: z.string(),
  name: z.string(),
  tagline: z.string(),
  description: z.string(),
  /** "AI 笔记工具" / "DTC 护肤品牌" 之类的品类短语 */
  category: z.string(),
  /** 谁、什么场景、什么痛点 */
  audience: z.string(),
  /** 谁 + 得到什么 + 与替代方案的区别 */
  valueProp: z.string(),
  headings: z.array(z.string()).max(8),
  benefits: z.array(z.string()).max(5),
  /** 页面上真实存在的数字/客户/评分；没有就空数组，禁止编造 */
  proofPoints: z.array(z.string()).max(4),
  ctas: z.array(z.string()).max(4),
  palette: PaletteSchema,
  fonts: FontsSchema,
  logoPath: z.string().optional(),
  heroImagePath: z.string().optional(),
  screenshots: ScreenshotsSchema,
  /** 抓取受限时的降级标记：true 时 UI 需提示"已使用公开元信息" */
  degraded: z.boolean().optional(),
});

export const SceneKindSchema = z.enum(["hook", "value", "proof", "feature", "cta"]);
export const SceneVisualSchema = z.enum([
  "screenshot-zoom",
  "screenshot-pan",
  "type-only",
  "ui-mock",
  "logo-lockup",
  "stat",
]);
export const SceneTransitionSchema = z.enum(["cut", "fade", "slide", "whip"]);

export const SceneSchema = z.object({
  id: z.string(),
  kind: SceneKindSchema,
  visual: SceneVisualSchema,
  startSec: z.number(),
  /** 首尾相接覆盖全片时长 */
  endSec: z.number(),
  /** ≤ 6 英文词 / ≤ 12 汉字，超限由程序侧截断 */
  headline: z.string(),
  /** ≤ 14 英文词 */
  subline: z.string().optional(),
  /** 0–1 归一化取景中心 + 放大倍数 */
  focus: z.object({ x: z.number(), y: z.number(), scale: z.number() }).optional(),
  transition: SceneTransitionSchema,
});

export const ToneEnum = z.enum(["confident", "playful", "technical", "premium", "warm"]);
export const MusicMoodEnum = z.enum(["uplifting", "calm-tech", "energetic", "cinematic"]);

export const VideoScriptSchema = z.object({
  durationSec: z.number().min(20).max(30),
  tone: ToneEnum,
  musicMood: MusicMoodEnum,
  scenes: z.array(SceneSchema).min(4).max(6),
});

export type Palette = z.infer<typeof PaletteSchema>;
export type Fonts = z.infer<typeof FontsSchema>;
export type SiteProfile = z.infer<typeof SiteProfileSchema>;

/**
 * LLM 只负责判断类字段；确定性事实（url/palette/fonts/截图路径）
 * 由 capture 侧提供、代码合并进完整 SiteProfile。
 */
export const SiteProfileCoreSchema = z.object({
  name: z.string(),
  tagline: z.string(),
  description: z.string(),
  /** "AI 笔记工具" / "DTC 护肤品牌" 之类的品类短语 */
  category: z.string(),
  /** 谁、什么场景、什么痛点 */
  audience: z.string(),
  /** 谁 + 得到什么 + 与替代方案的区别 */
  valueProp: z.string(),
  headings: z.array(z.string()).max(8),
  benefits: z.array(z.string()).max(5),
  /** 页面上真实存在的数字/客户/评分；没有就空数组，禁止编造 */
  proofPoints: z.array(z.string()).max(4),
  ctas: z.array(z.string()).max(4),
});

export type SiteProfileCore = z.infer<typeof SiteProfileCoreSchema>;
export type Scene = z.infer<typeof SceneSchema>;
export type VideoScript = z.infer<typeof VideoScriptSchema>;
export type Tone = z.infer<typeof ToneEnum>;
export type MusicMood = z.infer<typeof MusicMoodEnum>;

/**
 * LLM 侧分镜草稿：只给相对权重，不碰时间轴。
 * 时间轴由程序按权重精确分配（保证首尾相接、总时长可控），
 * 这样模型的时间感不会污染成片结构。
 */
export const SceneDraftSchema = z.object({
  id: z.string(),
  kind: SceneKindSchema,
  visual: SceneVisualSchema,
  /** ≤ 6 英文词 / ≤ 12 汉字，超限由程序截断到第一个从句 */
  headline: z.string(),
  /** ≤ 14 英文词 */
  subline: z.string().optional(),
  focus: z.object({ x: z.number(), y: z.number(), scale: z.number() }).optional(),
  transition: SceneTransitionSchema,
  /** 相对时长权重，程序据此分配秒数 */
  weight: z.number().min(0.5).max(3),
});

export const ScriptDraftSchema = z.object({
  durationSec: z.number().min(20).max(30),
  tone: ToneEnum,
  musicMood: MusicMoodEnum,
  scenes: z.array(SceneDraftSchema).min(4).max(6),
});

export type SceneDraft = z.infer<typeof SceneDraftSchema>;
export type ScriptDraft = z.infer<typeof ScriptDraftSchema>;
