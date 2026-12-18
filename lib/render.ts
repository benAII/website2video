import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bundle } from "@remotion/bundler";
import { makeCancelSignal, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { dataDir } from "./env";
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

// ---------- 素材服务 ----------
// Remotion 只接受 http(s) 资源，file:// 会被拒绝；这里起一个只读本地静态服务，
// 把 data 目录下的截图/音频/logo 映射成 URL。

let assetServerUrl: string | null = null;

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
};

async function ensureAssetServer(): Promise<string> {
  if (assetServerUrl) return assetServerUrl;

  const http = await import("node:http");
  const root = path.resolve(dataDir());

  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const filePath = path.resolve(path.join(root, urlPath));
    if (!filePath.startsWith(root)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.setHeader("Content-Type", MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream");
      res.setHeader("Content-Length", stat.size);
      fs.createReadStream(filePath).pipe(res);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  assetServerUrl = `http://127.0.0.1:${port}`;
  log({ stage: "render.asset_server", url: assetServerUrl });
  return assetServerUrl;
}

/** 落盘路径 → 素材服务 URL；越界或缺失返回 undefined。 */
function toAssetUrl(p: string | undefined, base: string): string | undefined {
  if (!p) return undefined;
  // profile.json 里的路径可能来自另一个平台（Windows 反斜杠），先归一化分隔符
  const normalized = p.split(/[\\/]+/).join(path.sep);
  const abs = path.isAbsolute(normalized) ? normalized : path.resolve(process.cwd(), normalized);
  if (!fs.existsSync(abs)) return undefined;
  const rel = path.relative(path.resolve(dataDir()), abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  return `${base}/${rel.split(path.sep).join("/")}`;
}

/** 读 PNG 尺寸（只解析 IHDR），用于判断 logo 是否真的是 logo。 */
function pngSize(absPath: string): { width: number; height: number } | null {
  try {
    const buf = fs.readFileSync(absPath).subarray(0, 24);
    if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch {
    return null;
  }
}

/** og:image 这类大图不适合当 logo（渲染成 120px 高会像一张缩略海报），退回文字标识。 */
function usableLogo(p: string | undefined): boolean {
  if (!p) return false;
  const normalized = p.split(/[\\/]+/).join(path.sep);
  const abs = path.isAbsolute(normalized) ? normalized : path.resolve(process.cwd(), normalized);
  const size = pngSize(abs);
  if (!size) return true; // 非 PNG（svg 等）交给浏览器
  const ratio = size.width / size.height;
  return size.width <= 512 && size.height <= 512 && ratio > 0.5 && ratio < 4;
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
  baseUrl: string,
  audioPath?: string,
  logoPath?: string
) {
  return {
    profile: {
      ...profile,
      screenshots: {
        hero: toAssetUrl(profile.screenshots.hero, baseUrl) ?? "",
        feature: toAssetUrl(profile.screenshots.feature, baseUrl) ?? "",
        cta: toAssetUrl(profile.screenshots.cta, baseUrl) ?? "",
      },
      logoPath: toAssetUrl(profile.logoPath, baseUrl),
      heroImagePath: toAssetUrl(profile.heroImagePath, baseUrl),
    },
    script,
    audioSrc: toAssetUrl(audioPath, baseUrl),
    logoSrc: usableLogo(logoPath ?? profile.logoPath) ? toAssetUrl(logoPath ?? profile.logoPath, baseUrl) : undefined,
    shotSize: { width: 3840, height: 2160 },
  };
}

// ---------- 渲染 ----------

/**
 * 超时保护：到点用 Remotion 的取消信号打断渲染/选帧，避免机器内存紧张时
 * renderMedia 无限挂死占住串行队列（2026-12-18 实测：宿主内存耗尽时
 * Remotion 内部 25% 停滞 20+ 分钟，checkpoint 式超时无法覆盖渲染中段）。
 */
function armCancelTimer(timeoutMs: number | undefined, label: string) {
  const { cancelSignal, cancel } = makeCancelSignal();
  const timer = setTimeout(() => {
    log({ stage: "render.timeout_cancel", label, timeoutMs });
    cancel();
  }, timeoutMs ?? 6 * 60_000);
  return {
    cancelSignal,
    done: () => clearTimeout(timer),
  };
}

export async function renderVideo(opts: {
  jobId: string;
  profile: SiteProfile;
  script: VideoScript;
  audioPath?: string;
  logoPath?: string;
  outPath: string;
  concurrency?: number;
  timeoutMs?: number;
}): Promise<string> {
  const bundlePath = await bundleOnce(opts.jobId);
  const baseUrl = await ensureAssetServer();
  const inputProps = buildInputProps(opts.profile, opts.script, baseUrl, opts.audioPath, opts.logoPath);
  const started = Date.now();

  const cancel = armCancelTimer(opts.timeoutMs, `renderMedia:${opts.jobId}`);
  try {
    const composition = await selectComposition({
      serveUrl: bundlePath,
      id: "LaunchVideo",
      inputProps,
      browserExecutable: browserExecutable(),
      chromeMode: chromeMode(),
      cancelSignal: cancel.cancelSignal,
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
      cancelSignal: cancel.cancelSignal,
      onProgress: ({ progress }) => {
        if (Math.round(progress * 100) % 25 === 0) {
          log({ jobId: opts.jobId, stage: "render.progress", pct: Math.round(progress * 100) });
        }
      },
    });
  } finally {
    cancel.done();
  }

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
  timeoutMs?: number;
}): Promise<string> {
  const bundlePath = await bundleOnce(opts.jobId);
  const baseUrl = await ensureAssetServer();
  const inputProps = buildInputProps(opts.profile, opts.script, baseUrl, opts.audioPath, opts.logoPath);
  const cancel = armCancelTimer(opts.timeoutMs, `renderStill:${opts.jobId}`);
  const composition = await selectComposition({
    serveUrl: bundlePath,
    id: "LaunchVideo",
    inputProps,
    browserExecutable: browserExecutable(),
    chromeMode: chromeMode(),
    cancelSignal: cancel.cancelSignal,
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

  try {
    await renderStill({
      composition,
      serveUrl: bundlePath,
      frame,
      inputProps,
      browserExecutable: browserExecutable(),
      chromeMode: chromeMode(),
      output: opts.outPath,
      cancelSignal: cancel.cancelSignal,
    });
  } finally {
    cancel.done();
  }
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
