import { NextResponse } from "next/server";
import { checkUrl } from "@/lib/guard";
import { createJob, findActiveJob, findReusableJob, getJob } from "@/lib/store";
import { enqueueJob } from "@/lib/worker";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;

export async function POST(req: Request) {
  let body: { url?: string };
  try {
    body = (await req.json()) as { url?: string };
  } catch {
    return NextResponse.json({ error: "请求体必须是 JSON" }, { status: 400 });
  }

  const checked = checkUrl(body.url ?? "");
  if (!checked.ok) {
    return NextResponse.json({ error: checked.reason }, { status: 400 });
  }

  // 幂等：10 分钟内同 URL 已有成品，直接复用
  const reusable = findReusableJob(checked.url, IDEMPOTENCY_WINDOW_MS);
  if (reusable) {
    log({ jobId: reusable.id, stage: "jobs.reuse", url: checked.url });
    return NextResponse.json({ jobId: reusable.id, reused: true });
  }

  // 同一 URL 正在生成中，挂到已有任务上
  const active = findActiveJob(checked.url);
  if (active) {
    return NextResponse.json({ jobId: active.id, reused: true });
  }

  const job = createJob(checked.url);
  enqueueJob(job.id, checked.url);
  log({ jobId: job.id, stage: "jobs.created", url: checked.url });

  const fresh = getJob(job.id);
  return NextResponse.json({ jobId: job.id, status: fresh?.status ?? "queued" }, { status: 202 });
}
