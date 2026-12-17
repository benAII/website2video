import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { VideoScriptSchema, type SiteProfile } from "../lib/schemas";
import { prepareAudio, ffmpegBin } from "../lib/audio";
import { renderVideo, renderPoster, probeVideo, assertVideoSpecs } from "../lib/render";
import { log } from "../lib/log";

const execFileAsync = promisify(execFile);

/** M2 验证用：linear.app 的真 profile + 手写脚本，端到端出片。 */
async function main() {
  const jobId = "m2_linear";
  const dir = path.join(process.cwd(), "data", jobId);
  fs.mkdirSync(dir, { recursive: true });

  // 读取 M1 产出的 linear.app 画像
  const profilePath = path.join(process.cwd(), "data", "job_mxregeip_1g2gt4", "site", "profile.json");
  if (!fs.existsSync(profilePath)) {
    throw new Error(`profile not found: ${profilePath} — 先跑 npm run pipeline -- https://linear.app`);
  }
  const profile = JSON.parse(fs.readFileSync(profilePath, "utf-8")) as SiteProfile;

  // 手写分镜（M3 才接 script.ts）；遵守 schema：时长 20–30、首尾相接、headline 限长
  const script = VideoScriptSchema.parse({
    durationSec: 24,
    tone: "confident",
    musicMood: "calm-tech",
    scenes: [
      {
        id: "s1-hook",
        kind: "hook",
        visual: "screenshot-zoom",
        startSec: 0,
        endSec: 6,
        headline: "Ship software with focus",
        subline: "The system for modern software teams",
        focus: { x: 0.5, y: 0.35, scale: 1.1 },
        transition: "cut",
      },
      {
        id: "s2-value",
        kind: "value",
        visual: "screenshot-pan",
        startSec: 6,
        endSec: 12,
        headline: "Plan, build, review",
        subline: "One connected workflow for your entire team",
        focus: { x: 0.35, y: 0.45, scale: 1.4 },
        transition: "cut",
      },
      {
        id: "s3-proof",
        kind: "proof",
        visual: "stat",
        startSec: 12,
        endSec: 18,
        headline: "Teams ship faster with Linear",
        subline: "Powering more than companies",
        transition: "cut",
      },
      {
        id: "s4-cta",
        kind: "cta",
        visual: "logo-lockup",
        startSec: 18,
        endSec: 24,
        headline: "Start building today",
        transition: "cut",
      },
    ],
  });

  const t0 = Date.now();

  const audio = await prepareAudio(jobId, script.musicMood, script.durationSec, dir);
  log({ jobId, stage: "audio.ready", fallback: audio.fallback });

  const videoPath = path.join(dir, "video.mp4");
  await renderVideo({
    jobId,
    profile,
    script,
    audioPath: audio.path,
    logoPath: profile.logoPath,
    outPath: videoPath,
    concurrency: Number(process.env.RENDER_CONCURRENCY || 2),
  });

  const posterPath = path.join(dir, "poster.png");
  await renderPoster({ jobId, profile, script, audioPath: audio.path, logoPath: profile.logoPath, outPath: posterPath });

  // ffprobe 断言
  const probe = await probeVideo(videoPath);
  console.log("ffprobe:", JSON.stringify(probe, null, 2));
  assertVideoSpecs(probe);

  // 关键帧导出 10% / 50% / 90%
  for (const pct of [10, 50, 90]) {
    const ts = (probe.durationSec * pct) / 100;
    await execFileAsync(ffmpegBin(), [
      "-y", "-ss", ts.toFixed(2), "-i", videoPath, "-frames:v", "1",
      path.join(dir, `frame-${pct}.jpg`),
    ]);
  }

  log({ jobId, stage: "m2.done", ms: Date.now() - t0 });
  console.log("\noutput:", dir);
  console.log("probe:", probe);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
