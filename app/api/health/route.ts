import { NextResponse } from "next/server";
import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

export async function GET() {
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  return NextResponse.json({
    ok: true,
    time: new Date().toISOString(),
    dataDir,
    dataDirReady: fs.existsSync(dataDir),
    env: {
      hasDashScopeKey: Boolean(process.env.DASHSCOPE_API_KEY),
      visionModel: process.env.VISION_MODEL || null,
      textModel: process.env.TEXT_MODEL || null,
      maxJobMinutes: Number(process.env.MAX_JOB_MINUTES || 8),
    },
  });
}
