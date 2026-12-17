import { z } from "zod";
import type { SiteProfile } from "./schemas";
import { callStructured } from "./llm";
import { textModel } from "./env";
import { log } from "./log";

const CaptionSchema = z.object({
  /** 2–3 句正文，不含 hashtag */
  body: z.string(),
  /** 2–3 个 hashtag，不含 # 号 */
  hashtags: z.array(z.string()).min(2).max(3),
});

export type Caption = z.infer<typeof CaptionSchema>;

const SYSTEM = `你为一条刚生成的产品发布视频写社媒配文（X / LinkedIn / Product Hunt 通用）。

硬约束：
- 正文 2–3 句：第一句是价值钩子，第二句给具体证据（真实数字/客户/界面能力），第三句是 CTA + 域名。
- 只使用给定画像里的信息，禁止编造数字、客户名或功能；没有证据就给能力描述，不要假造成果。
- 语气跟随 tone，像一个懂产品的创始人写的，不是市场部套话。
- 禁止 emoji、禁止"重磅发布/颠覆/革命性/🚀"这类空话、禁止连续感叹号。
- 不要写 hashtag 在 body 里。
- hashtags 给 2–3 个，不带 # 号，全部小写，贴合品类（如 ai, devtools, saas）。

只输出 JSON：{ body, hashtags }`;

function fallbackCaption(profile: SiteProfile): Caption {
  const proof = profile.proofPoints[0];
  const domain = (() => {
    try {
      return new URL(profile.finalUrl).hostname.replace(/^www\./, "");
    } catch {
      return profile.finalUrl;
    }
  })();
  const value = (profile.valueProp || profile.description || profile.tagline || profile.name).replace(/\s+/g, " ").trim();
  const sentences = [value.endsWith(".") ? value : `${value}.`];
  if (proof) sentences.push(`Already proven on the page: ${proof.replace(/\s+/g, " ").trim()}.`);
  sentences.push(`${profile.ctas[0] ?? "Get started"} at ${domain}.`);

  const tagSource = `${profile.category} ${profile.name}`.toLowerCase();
  const tags = Array.from(
    new Set(
      (tagSource.match(/[a-z][a-z0-9]{2,}/g) ?? [])
        .filter((w) => !["the", "and", "for", "with", "your", "that", "this"].includes(w))
        .slice(0, 3)
    )
  );
  return { body: sentences.slice(0, 3).join(" "), hashtags: tags.length >= 2 ? tags : ["launch", "product"] };
}

export function formatCaption(c: Caption): string {
  const tags = c.hashtags.map((t) => `#${t.replace(/^#/, "").toLowerCase()}`).join(" ");
  return `${c.body.trim()}\n\n${tags}`;
}

export async function buildCaption(
  profile: SiteProfile,
  opts: { tone: string; jobId: string }
): Promise<{ caption: Caption; text: string; degraded: boolean }> {
  const started = Date.now();
  const digest = [
    `NAME: ${profile.name}`,
    `CATEGORY: ${profile.category}`,
    `AUDIENCE: ${profile.audience}`,
    `VALUE PROP: ${profile.valueProp}`,
    `BENEFITS: ${profile.benefits.join(" | ")}`,
    `PROOF: ${profile.proofPoints.join(" | ") || "(none on page)"}`,
    `CTAS: ${profile.ctas.join(" | ")}`,
    `DOMAIN: ${profile.finalUrl}`,
    `TONE: ${opts.tone}`,
  ].join("\n");

  try {
    const result = await callStructured(CaptionSchema, {
      model: textModel(),
      temperature: 0.5,
      system: SYSTEM,
      user: `站点画像：\n${digest}`,
      jobId: opts.jobId,
      stage: "caption",
    });
    log({ jobId: opts.jobId, stage: "caption.ok", ms: Date.now() - started, tokens: result.tokens });
    return { caption: result.data, text: formatCaption(result.data), degraded: false };
  } catch (e) {
    const caption = fallbackCaption(profile);
    log({
      jobId: opts.jobId,
      stage: "caption.fallback",
      ms: Date.now() - started,
      error: e instanceof Error ? e.message.slice(0, 300) : String(e),
    });
    return { caption, text: formatCaption(caption), degraded: true };
  }
}
