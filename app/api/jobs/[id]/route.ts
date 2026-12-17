import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/env";
import { getJob } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const job = getJob(params.id);
  if (!job) return NextResponse.json({ error: "任务不存在" }, { status: 404 });

  const outDir = path.join(dataDir(), job.id, "out");
  const hasVideo = fs.existsSync(path.join(outDir, "video.mp4"));

  return NextResponse.json({
    id: job.id,
    url: job.url,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    elapsedSec: Math.round((Date.now() - job.created_at) / 1000),
    timings: job.timings_json ? JSON.parse(job.timings_json) : {},
    error: job.error,
    hasVideo,
    hasPoster: fs.existsSync(path.join(outDir, "poster.png")),
    hasCaption: fs.existsSync(path.join(outDir, "caption.txt")),
  });
}
