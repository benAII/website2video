import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import type { SiteProfile, VideoScript } from "./schemas";
import { log } from "./log";
import { ffprobeBin } from "./audio";

const execFileAsync = promisify(execFile);

const FPS = 30;

/**
 * Remotion 通过 --remote-debugging-port 驱动浏览器，而 Playwright 自带 Chromium
 * 关闭了该端口，不能复用。默认交给 Remotion 管理自己的 headless shell
 * （构建期 npx remotion browser ensure 预热），仅在需要时用 env 覆盖。
 */
function browserExecutable(): string | undefined {
  const p = process.env.BROWSER_EXECUTABLE;
  return p && fs.existsSync(p) ? p : undefined;
}

/**
 * 指定了外部 Chrome/Edge 时必须用新 headless 模式（旧模式已被移除）；
 * 用 Remotion 自带的 headless shell 时保持默认。
 */
function chromeMode(): "chrome-for-testing" | "headless-shell" {
  return browserExecutable() ? "chrome-for-testing" : "headless-shell";
}

// ---------- bundle（构建期一次，运行时复用） ----------

let cachedBundle: string | null = null;

export async function bundleOnce(jobId?: string): Promise<string> {
  if (process.env.REMOTION_BUNDLE_PATH && fs.existsSync(process.env.REMOTION_BUNDLE_PATH)) {
    return process.env.REMOTION_BUNDLE_PATH;
  }
  if (cachedBundle) return cachedBundle;
  const started = Date.now();
  const out = path.join(process.cwd(), ".remotion-bundle");
  cachedBundle = await bundle({
    entryPoint: path.join(process.cwd(), "remotion", "index.ts"),
    outDir: out,
    webpackOverride: (config) => config,
  });
  log({ jobId, stage: "render.bundle", ms: Date.now() - started, out: cachedBundle });
  return cachedBundle;
}

// ---------- props 组装 ----------

function toFileUrl(p?: string): string | undefined {
  if (!p) return undefined;
  const abs = path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
  return fs.existsSync(abs) ? pathToFileURL(abs).href : undefined;
}

function buildInputProps(
  profile: SiteProfile,
  script: VideoScript,
  audioPath?: string,
  logoPath?: string
) {
  return {
    profile: {
      ...profile,
      screenshots: {
        hero: toFileUrl(profile.screenshots.hero) ?? "",
        feature: toFileUrl(profile.screenshots.feature) ?? "",
        cta: toFileUrl(profile.screenshots.cta) ?? "",
      },
    },
    script,
    audioSrc: audioPath ? pathToFileURL(audioPath).href : undefined,
    logoSrc: toFileUrl(logoPath),
    shotSize: { width: 3840, height: 2160 },
  };
}

// ---------- 渲染 ----------

export async function renderVideo(opts: {
  jobId: string;
  profile: SiteProfile;
  script: VideoScript;
  audioPath?: string;
  logoPath?: string;
  outPath: string;
  concurrency?: number;
}): Promise<string> {
  const bundlePath = await bundleOnce(opts.jobId);
  const inputProps = buildInputProps(opts.profile, opts.script, opts.audioPath, opts.logoPath);
  const started = Date.now();

  const composition = await selectComposition({
    serveUrl: bundlePath,
    id: "LaunchVideo",
    inputProps,
    browserExecutable: browserExecutable(),
    chromeMode: chromeMode(),
  });

  await renderMedia({
    composition,
    serveUrl: bundlePath,
    codec: "h264",
    audioCodec: "aac",
    crf: 18,
    concurrency: opts.concurrency ?? 2,
    browserExecutable: browserExecutable(),
    chromeMode: chromeMode(),
    inputProps,
    outputLocation: opts.outPath,
    onProgress: ({ progress }) => {
      if (Math.round(progress * 100) % 25 === 0) {
        log({ jobId: opts.jobId, stage: "render.progress", pct: Math.round(progress * 100) });
      }
    },
  });

  log({ jobId: opts.jobId, stage: "render.done", ms: Date.now() - started, out: opts.outPath });
  return opts.outPath;
}

/** poster：第一个 value/proof 场景的 60% 处；无则全片 50%。 */
export async function renderPoster(opts: {
  jobId: string;
  profile: SiteProfile;
  script: VideoScript;
  audioPath?: string;
  logoPath?: string;
  outPath: string;
}): Promise<string> {
  const bundlePath = await bundleOnce(opts.jobId);
  const inputProps = buildInputProps(opts.profile, opts.script, opts.audioPath, opts.logoPath);
  const composition = await selectComposition({
    serveUrl: bundlePath,
    id: "LaunchVideo",
    inputProps,
    browserExecutable: browserExecutable(),
    chromeMode: chromeMode(),
  });

  const candidates = opts.script.scenes.filter((s) => s.kind === "value" || s.kind === "proof");
  let frame: number;
  if (candidates.length > 0) {
    const s = candidates[0];
    frame = Math.round((s.startSec + (s.endSec - s.startSec) * 0.6) * FPS);
  } else {
    frame = Math.round(opts.script.durationSec * 0.5 * FPS);
  }
  frame = Math.max(0, Math.min(composition.durationInFrames - 1, frame));

  await renderStill({
    composition,
    serveUrl: bundlePath,
    frame,
    inputProps,
    browserExecutable: browserExecutable(),
    chromeMode: chromeMode(),
    output: opts.outPath,
  });
  log({ jobId: opts.jobId, stage: "still.done", out: opts.outPath, frame });
  return opts.outPath;
}

// ---------- ffprobe 断言 ----------

export type ProbeResult = {
  width: number;
  height: number;
  durationSec: number;
  videoCodec: string;
  hasAudio: boolean;
  audioCodec?: string;
};

export async function probeVideo(file: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(ffprobeBin(), [
    "-v", "error",
    "-show_streams",
    "-show_format",
    "-of", "json",
    file,
  ]);
  const data = JSON.parse(stdout) as {
    streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
    format: { duration: string };
  };
  const v = data.streams.find((s) => s.codec_type === "video");
  const a = data.streams.find((s) => s.codec_type === "audio");
  return {
    width: v?.width ?? 0,
    height: v?.height ?? 0,
    durationSec: Number(data.format.duration),
    videoCodec: v?.codec_name ?? "",
    hasAudio: Boolean(a),
    audioCodec: a?.codec_name,
  };
}

export function assertVideoSpecs(p: ProbeResult): void {
  const problems: string[] = [];
  if (p.width !== 1920 || p.height !== 1080) problems.push(`resolution ${p.width}x${p.height} != 1920x1080`);
  if (p.durationSec < 20 || p.durationSec > 30) problems.push(`duration ${p.durationSec}s not in [20,30]`);
  if (p.videoCodec !== "h264") problems.push(`codec ${p.videoCodec} != h264`);
  if (!p.hasAudio) problems.push("no audio stream");
  if (problems.length > 0) {
    throw new Error(`video spec assertion failed: ${problems.join("; ")}`);
  }
}
