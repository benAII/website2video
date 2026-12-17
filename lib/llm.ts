import type { z } from "zod";
import { dashScopeBaseUrl, dashScopeKey } from "./env";
import { log } from "./log";

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
};

export type StructuredResult<T> = {
  data: T;
  tokens: number;
  model: string;
  attempts: number;
};

function extractJson(text: string): unknown {
  // 模型偶尔会用 ```json 包裹；剥掉再解析。
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.search(/[{[]/);
  if (start === -1) throw new Error(`no JSON found in response: ${text.slice(0, 200)}`);
  return JSON.parse(raw.slice(start));
}

/**
 * 统一结构化调用：JSON mode + zod 校验，失败带校验错误重试，共至多 3 次。
 * 全部失败抛错，由调用方走确定性兜底，保证任务不因模型问题整体失败。
 */
export async function callStructured<T>(
  schema: z.ZodType<T>,
  opts: {
    model: string;
    temperature?: number;
    system: string;
    user: ChatMessage["content"];
    /** 回灌给模型的上一轮校验错误（内部使用） */
    previousErrors?: string;
    jobId?: string;
    stage?: string;
    maxAttempts?: number;
  }
): Promise<StructuredResult<T>> {
  const maxAttempts = opts.maxAttempts ?? 3;
  let lastError = "";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const messages: ChatMessage[] = [{ role: "system", content: opts.system }];
    if (attempt > 1 && lastError) {
      messages.push({ role: "user", content: opts.user });
      messages.push({
        role: "user",
        content: `你上一次的输出未通过校验，错误如下：\n${lastError}\n请严格按字段说明重新输出完整 JSON，不要附加任何解释文字。`,
      });
    } else {
      messages.push({ role: "user", content: opts.user });
    }

    const started = Date.now();
    const res = await fetch(`${dashScopeBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${dashScopeKey()}`,
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: opts.temperature,
        response_format: { type: "json_object" },
        messages,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const body = (await res.text()).slice(0, 500);
      lastError = `HTTP ${res.status}: ${body}`;
      log({ stage: `${opts.stage ?? "llm"}.http_error`, model: opts.model, ms: Date.now() - started, attempt, error: lastError });
      continue;
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { total_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content ?? "";
    const tokens = json.usage?.total_tokens ?? 0;

    try {
      const parsed = schema.safeParse(extractJson(content));
      if (parsed.success) {
        log({
          jobId: opts.jobId,
          stage: opts.stage ?? "llm",
          ms: Date.now() - started,
          model: opts.model,
          tokens,
          attempts: attempt,
        });
        return { data: parsed.data, tokens, model: opts.model, attempts: attempt };
      }
      lastError = parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    log({ jobId: opts.jobId, stage: `${opts.stage ?? "llm"}.invalid`, model: opts.model, ms: Date.now() - started, attempt, error: lastError.slice(0, 300) });
  }

  throw new Error(`callStructured failed after ${maxAttempts} attempts: ${lastError.slice(0, 500)}`);
}
