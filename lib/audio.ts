import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { MusicMood } from "./schemas";
import { log } from "./log";

const execFileAsync = promisify(execFile);

// ---------- 二进制解析：env 覆盖 → 本机 .tools → ffmpeg-static/ffprobe-static → 系统 PATH ----------

function staticPath(mod: string, sub?: string): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const resolved = require(mod);
    const p = sub ? resolved?.[sub] : resolved;
    return typeof p === "string" && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/** 本机开发用（scripts/setup-ffmpeg.mjs 下载到 .tools/），容器内走系统 ffmpeg。 */
function localTool(name: string): string | null {
  const p = path.join(process.cwd(), ".tools", process.platform === "win32" ? `${name}.exe` : name);
  return fs.existsSync(p) ? p : null;
}

function resolveBin(envValue: string | undefined, toolName: string, staticPath_: () => string | null): string {
  if (envValue) return path.isAbsolute(envValue) ? envValue : path.resolve(process.cwd(), envValue);
  return localTool(toolName) ?? staticPath_() ?? toolName;
}

export function ffmpegBin(): string {
  return resolveBin(process.env.FFMPEG_PATH, "ffmpeg", () => staticPath("ffmpeg-static"));
}

export function ffprobeBin(): string {
  return resolveBin(process.env.FFPROBE_PATH, "ffprobe", () => staticPath("ffprobe-static", "path"));
}

// ---------- 选曲 ----------

const MUSIC_DIR = path.join(process.cwd(), "assets", "music");

const MOOD_TO_FILE: Record<MusicMood, string> = {
  uplifting: "upbeat-120bpm.wav",
  energetic: "driving-128bpm.wav",
  "calm-tech": "chill-96bpm.wav",
  cinematic: "driving-128bpm.wav",
};

export function musicForMood(mood: MusicMood): string | null {
  const p = path.join(MUSIC_DIR, MOOD_TO_FILE[mood]);
  return fs.existsSync(p) ? p : null;
}

// ---------- 处理 ----------

/** 探测音频时长（秒）。 */
async function audioDuration(file: string): Promise<number> {
  const { stdout } = await execFileAsync(ffprobeBin(), [
    "-v", "error", "-show_entries", "format=duration", "-of", "json", file,
  ]);
  return JSON.parse(stdout).format?.duration ?? 0;
}

/**
 * 选曲取中段 + 淡入淡出 + loudnorm(-18 LUFS)，裁到视频时长。
 * 同一 mood 的曲目固定，同一时长结果稳定。
 */
export async function processMusic(
  mood: MusicMood,
  durationSec: number,
  outPath: string
): Promise<string> {
  const src = musicForMood(mood);
  if (!src) return synthPad(durationSec, outPath);

  const srcDur = await audioDuration(src);
  const start = Math.max(0, (srcDur - durationSec) / 2);

  const filters = [
    `afade=t=in:st=0:d=1`,
    `afade=t=out:st=${Math.max(0, durationSec - 1.5).toFixed(2)}:d=1.5`,
    `loudnorm=I=-18:TP=-2:LRA=11`,
  ];

  await execFileAsync(ffmpegBin(), [
    "-y",
    "-ss", start.toFixed(2),
    "-t", durationSec.toFixed(2),
    "-i", src,
    "-af", filters.join(","),
    "-ar", "44100",
    "-ac", "2",
    "-c:a", "pcm_s16le",
    outPath,
  ]);
  return outPath;
}

/** 音频素材缺失或声道异常时的兜底：五度叠置合成 pad，保证音轨存在。 */
export async function synthPad(durationSec: number, outPath: string): Promise<string> {
  await execFileAsync(ffmpegBin(), [
    "-y",
    "-f", "lavfi",
    "-i", `sine=frequency=220:duration=${durationSec.toFixed(2)}`,
    "-f", "lavfi",
    "-i", `sine=frequency=330:duration=${durationSec.toFixed(2)}`,
    "-filter_complex",
    `[0:a][1:a]amix=inputs=2:duration=first:weights=2 1,lowpass=f=1200,afade=t=in:st=0:d=1,afade=t=out:st=${Math.max(0, durationSec - 1.5).toFixed(2)}:d=1.5,loudnorm=I=-24:TP=-2:LRA=8[out]`,
    "-map", "[out]",
    "-ar", "44100",
    "-ac", "2",
    "-c:a", "pcm_s16le",
    outPath,
  ]);
  return outPath;
}

export async function prepareAudio(
  jobId: string,
  mood: MusicMood,
  durationSec: number,
  dir: string
): Promise<{ path: string; fallback: boolean }> {
  const outPath = path.join(dir, "audio.wav");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const started = Date.now();
  try {
    await processMusic(mood, durationSec, outPath);
    log({ jobId, stage: "audio", ms: Date.now() - started, fallback: false, mood });
    return { path: outPath, fallback: false };
  } catch (e) {
    log({
      jobId,
      stage: "audio.fallback",
      ms: Date.now() - started,
      error: e instanceof Error ? e.message.slice(0, 200) : String(e),
    });
    await synthPad(durationSec, outPath);
    return { path: outPath, fallback: true };
  }
}
