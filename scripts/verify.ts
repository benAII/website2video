import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dataDir } from "../lib/env";
import { probeVideo } from "../lib/render";
import { ffprobeBin } from "../lib/audio";

const execFileAsync = promisify(execFile);

/** 产物质量门禁：分辨率/时长/codec/音轨/封面尺寸/配文结构，全部来源于真实文件。 */

type Check = { name: string; ok: boolean; detail: string };

async function imageSize(file: string): Promise<{ width: number; height: number } | null> {
  try {
    const { stdout } = await execFileAsync(ffprobeBin(), [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=width,height", "-of", "json", file,
    ]);
    const s = JSON.parse(stdout).streams?.[0];
    return s ? { width: s.width, height: s.height } : null;
  } catch {
    return null;
  }
}

function sentenceCount(text: string): number {
  const body = text.split(/\n\s*\n/)[0] ?? text;
  return body.split(/[.!?。！？]+/).map((s) => s.trim()).filter((s) => s.length > 8).length;
}

async function main() {
  const jobId = process.argv[2];
  if (!jobId) {
    console.error("usage: npm run verify -- <jobId>");
    process.exit(1);
  }

  const outDir = path.join(dataDir(), jobId, "out");
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const videoPath = path.join(outDir, "video.mp4");
  if (!fs.existsSync(videoPath)) {
    add("video.mp4", false, "文件不存在");
  } else {
    const p = await probeVideo(videoPath);
    add("分辨率 1920x1080", p.width === 1920 && p.height === 1080, `${p.width}x${p.height}`);
    add("时长 20–30s", p.durationSec >= 20 && p.durationSec <= 30, `${p.durationSec.toFixed(2)}s`);
    add("视频编码 h264", p.videoCodec === "h264", p.videoCodec);
    add("存在音轨", p.hasAudio, p.audioCodec ?? "none");
  }

  const posterPath = path.join(outDir, "poster.png");
  if (!fs.existsSync(posterPath)) {
    add("poster.png", false, "文件不存在");
  } else {
    const s = await imageSize(posterPath);
    add("封面 1920x1080", s?.width === 1920 && s?.height === 1080, s ? `${s.width}x${s.height}` : "unknown");
  }

  const captionPath = path.join(outDir, "caption.txt");
  if (!fs.existsSync(captionPath)) {
    add("caption.txt", false, "文件不存在");
  } else {
    const text = fs.readFileSync(captionPath, "utf-8");
    const chars = Array.from(text.trim()).length;
    const sentences = sentenceCount(text);
    const tags = (text.match(/#[\w\u4e00-\u9fa5]+/g) ?? []).length;
    add("配文 2–3 句", sentences >= 2 && sentences <= 3, `${sentences} 句`);
    add("配文长度合理", chars >= 40 && chars <= 400, `${chars} 字符`);
    add("含 2–3 个 hashtag", tags >= 2 && tags <= 3, `${tags} 个`);
  }

  const framesDir = path.join(outDir, "frames");
  const frames = fs.existsSync(framesDir) ? fs.readdirSync(framesDir).filter((f) => f.endsWith(".jpg")) : [];
  add("关键帧 10/50/90%", frames.length >= 3, `${frames.length} 张`);

  for (const c of checks) {
    console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(22)} ${c.detail}`);
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
