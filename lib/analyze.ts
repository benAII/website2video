import fs from "node:fs";
import path from "node:path";
import { SiteProfileCoreSchema, type SiteProfile } from "./schemas";
import { callStructured } from "./llm";
import { visionModel } from "./env";
import { log } from "./log";
import type { CaptureOutcome } from "./capture";

const SYSTEM = `你是资深产品营销策略师。分析一个网站的首屏/中部/CTA 三张截图与页面文本，产出结构化站点画像。

硬规则：
- 只使用给定内容，禁止编造数字、客户名、评分或功能；页面上没有的 proofPoints 就返回空数组。
- valueProp 必须具体到「谁 + 得到什么 + 与替代方案的区别」，一句话，不写空话。
- category 用简短品类短语，如 "AI 笔记工具"、"DTC 护肤品牌"。
- tagline 优先用页面主标语原词，最多 20 字；没有就概括，不编造。
- headings 从给定标题里挑选最有信息量的，最多 8 条；可去掉换行与装饰字符。
- benefits 必须能在页面文本中找到依据，最多 5 条。
- ctas 从给定按钮文案里挑真正的行动号召，最多 4 条；导航类（Product/Resources 等）不算。
- 只输出一个 JSON 对象，字段为：name, tagline, description, category, audience, valueProp, headings, benefits, proofPoints, ctas。不要输出其他字段或解释文字。`;

function textDigest(raw: CaptureOutcome["raw"]): string {
  return [
    `URL: ${raw.finalUrl}`,
    `TITLE: ${raw.title}`,
    `DESCRIPTION: ${raw.description}`,
    `HEADINGS: ${raw.headings.join(" | ")}`,
    `BUTTONS: ${raw.buttons.join(" | ")}`,
    `PAGE TEXT: ${raw.text}`,
  ].join("\n");
}

/** analyze 失败时的确定性兜底：直接用抓取到的原文拼一份可用画像。 */
function fallbackCore(outcome: CaptureOutcome) {
  const { raw } = outcome;
  return SiteProfileCoreSchema.parse({
    name: raw.title.slice(0, 60) || raw.finalUrl,
    tagline: raw.title.slice(0, 40),
    description: raw.description || raw.text.slice(0, 120),
    category: "",
    audience: "",
    valueProp: raw.description || "",
    headings: raw.headings.slice(0, 8).map((h) => h.replace(/\s+/g, " ")),
    benefits: [],
    proofPoints: [],
    ctas: raw.buttons.slice(0, 4),
  });
}

function mergeProfile(core: ReturnType<typeof SiteProfileCoreSchema.parse>, outcome: CaptureOutcome): SiteProfile {
  const { raw } = outcome;
  return {
    ...core,
    url: raw.url,
    finalUrl: raw.finalUrl,
    palette: raw.palette,
    fonts: raw.fonts,
    logoPath: raw.logoPath,
    heroImagePath: raw.heroImagePath,
    screenshots: raw.screenshots,
    degraded: raw.degraded || undefined,
  };
}

export async function analyzeSite(outcome: CaptureOutcome, jobId: string): Promise<SiteProfile> {
  const { raw, analysisImages } = outcome;
  const started = Date.now();

  const userParts: Array<
    { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
  > = [{ type: "text", text: `以下是站点文本与提取信息：\n${textDigest(raw)}` }];
  for (const img of analysisImages) {
    userParts.push({ type: "text", text: `截图（${img.label}）：` });
    userParts.push({ type: "image_url", image_url: { url: img.dataUrl } });
  }

  try {
    const result = await callStructured(SiteProfileCoreSchema, {
      model: visionModel(),
      temperature: 0.3,
      system: SYSTEM,
      user: userParts,
      jobId,
      stage: "analyze",
    });
    const profile = mergeProfile(result.data, outcome);
    log({ jobId, stage: "analyze.ok", ms: Date.now() - started, tokens: result.tokens });
    return profile;
  } catch (e) {
    const profile = mergeProfile(fallbackCore(outcome), outcome);
    log({
      jobId,
      stage: "analyze.fallback",
      ms: Date.now() - started,
      error: e instanceof Error ? e.message.slice(0, 300) : String(e),
    });
    return profile;
  }
}

export function writeProfile(profile: SiteProfile, dir: string): string {
  const p = path.join(dir, "site", "profile.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(profile, null, 2), "utf-8");
  return p;
}
