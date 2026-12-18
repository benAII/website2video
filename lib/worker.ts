import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dataDir, maxJobMinutes } from "./env";
import { log } from "./log";
import { captureSite } from "./capture";
import { analyzeSite, writeProfile } from "./analyze";
import { buildScript } from "./script";
import { buildCaption } from "./caption";
import { prepareAudio, ffmpegBin } from "./audio";
import { renderVideo, renderPoster, probeVideo, assertVideoSpecs } from "./render";
import { addTiming, pruneJobs, updateJob, failInterruptedJobs } from "./store";

const execFileAsync = promisify(execFile);

/**
 * 模块加载即恢复孤儿任务（globalThis 防跨 route bundle 重复执行）。
 * 必须早于 POST handler 的 findActiveJob——否则重启后第一次提交会被
 * 挂靠到上次进程留下的僵尸任务上，客户端永远等不到结果。
 */
{
  const g = globalThis as unknown as { __w2vRecovered?: boolean };
  if (!g.__w2vRecovered) {
    g.__w2vRecovered = true;
    try {
      const n = failInterruptedJobs();
      if (n > 0) log({ stage: "worker.recovered", interrupted: n });
    } catch {
      // DB 未就绪等情况不阻塞模块加载
    }
  }
}

/**
 * Remotion 的浏览器故障抛的是 ws 的 ErrorEvent（不是 Error），
 * String(e) 只会得到 "[object Object]"，这里把可读信息挖出来。
 */
function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null) {
    const o = e as { message?: unknown; error?: unknown; cause?: unknown };
    for (const v of [o.message, o.error, o.cause]) {
      if (typeof v === "string" && v) return v;
      if (v instanceof Error) return v.message;
    }
  }
  return String(e);
}

type QueueTask = { jobId: string; url: string };

type QueueState = {
  tasks: QueueTask[];
  running: boolean;
};

/** 进程内单例队列：单并发、串行，避免同一容器里同时跑两个渲染把内存打爆。 */
function queueState(): QueueState {
  const g = globalThis as unknown as { __w2vQueue?: QueueState };
  if (!g.__w2vQueue) g.__w2vQueue = { tasks: [], running: false };
  return g.__w2vQueue;
}

export function enqueueJob(jobId: string, url: string): void {
  const q = queueState();
  q.tasks.push({ jobId, url });
  if (!q.running) void drain();
}

async function drain(): Promise<void> {
  const q = queueState();
  if (q.running) return;
  q.running = true;
  try {
    while (q.tasks.length > 0) {
      const task = q.tasks.shift()!;
      await runOne(task).catch((e) => {
        log({ jobId: task.jobId, stage: "worker.crash", error: errText(e) });
      });
    }
  } finally {
    q.running = false;
  }
}

function fail(jobId: string, stage: string, message: string) {
  updateJob(jobId, { status: "failed", stage, error: message, progress: 0 });
  log({ jobId, stage: `${stage}.failed`, error: message.slice(0, 500) });
}

/**
 * 渲染并发：实测同一容器里 concurrency 3 比 2 慢 34%（内存压力下互相拖累，
 * 24s/720 帧从 461s 退化到 617s），所以默认保守取 2，只有小内存机器降到 1。
 * 本机 4 核实测并发 2 每帧 6.97s、并发 1 每帧 1.74s（慢 4 倍），本地用 env 压到 1。
 */
function renderConcurrency(): number {
  const override = Number(process.env.RENDER_CONCURRENCY);
  if (Number.isFinite(override) && override >= 1) return Math.floor(override);
  const gb = os.totalmem() / 1024 / 1024 / 1024;
  return gb < 2.5 ? 1 : 2;
}

async function runOne({ jobId, url }: QueueTask): Promise<void> {
  const started = Date.now();
  const dir = path.join(dataDir(), jobId);
  const outDir = path.join(dir, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const hardLimitMs = maxJobMinutes() * 60_000;

  const checkpoint = (label: string) => {
    const elapsed = Date.now() - started;
    if (elapsed > hardLimitMs) throw new Error(`hard timeout at ${label} (${Math.round(elapsed / 1000)}s)`);
  };

  try {
    // 1. capture
    updateJob(jobId, { status: "capturing", stage: "capturing", progress: 8 });
    const t1 = Date.now();
    const capture = await captureSite(url, jobId);
    addTiming(jobId, "capture", Date.now() - t1);
    checkpoint("capture");

    // 2. analyze
    updateJob(jobId, { status: "analyzing", stage: "analyzing", progress: 25 });
    const t2 = Date.now();
    const profile = await analyzeSite(capture, jobId);
    writeProfile(profile, dir);
    addTiming(jobId, "analyze", Date.now() - t2);
    checkpoint("analyze");

    // 3. script
    updateJob(jobId, { status: "scripting", stage: "scripting", progress: 38 });
    const t3 = Date.now();
    const { script } = await buildScript(profile, jobId);
    fs.writeFileSync(path.join(dir, "script.json"), JSON.stringify(script, null, 2), "utf-8");
    addTiming(jobId, "script", Date.now() - t3);
    checkpoint("script");

    // 4. audio + render
    updateJob(jobId, { status: "rendering", stage: "rendering", progress: 45 });
    const t4 = Date.now();
    const audio = await prepareAudio(jobId, script.musicMood, script.durationSec, dir);
    addTiming(jobId, "audio", Date.now() - t4);

    const videoPath = path.join(outDir, "video.mp4");
    const t5 = Date.now();
    let attempted1080 = true;
    // 渲染中段的挂死由 Remotion 取消信号打断（checkpoint 只能管阶段边界）
    const renderBudgetMs = () => Math.max(30_000, hardLimitMs - (Date.now() - started));
    try {
      await renderVideo({
        jobId,
        profile,
        script,
        audioPath: audio.path,
        logoPath: profile.logoPath,
        outPath: videoPath,
        concurrency: renderConcurrency(),
        timeoutMs: renderBudgetMs(),
      });
    } catch (e) {
      // 渲染超时/失败：降并发重试一次（规格里的降级链）。
      // 但预算见底时重试必然二次失败（曾实测 30s 预算连跑两次渲染各 30s 即崩），直接抛原因
      const budget = renderBudgetMs();
      if (budget <= 150_000) {
        log({ jobId, stage: "render.retry_skipped", reason: `remaining budget ${Math.round(budget / 1000)}s` });
        throw e;
      }
      log({ jobId, stage: "render.retry", error: errText(e).slice(0, 300) });
      updateJob(jobId, { stage: "rendering", progress: 55 });
      await renderVideo({
        jobId,
        profile,
        script,
        audioPath: audio.path,
        logoPath: profile.logoPath,
        outPath: videoPath,
        concurrency: 1,
        timeoutMs: budget,
      });
      attempted1080 = true;
    }
    addTiming(jobId, "render", Date.now() - t5);
    void attempted1080;
    checkpoint("render");

    // 5. 质量门禁：ffprobe 断言 + 关键帧
    const t6 = Date.now();
    const probe = await probeVideo(videoPath);
    fs.writeFileSync(path.join(dir, "ffprobe.json"), JSON.stringify(probe, null, 2), "utf-8");
    assertVideoSpecs(probe);

    const framesDir = path.join(outDir, "frames");
    fs.mkdirSync(framesDir, { recursive: true });
    for (const pct of [10, 50, 90]) {
      await execFileAsync(ffmpegBin(), [
        "-y",
        "-ss",
        ((probe.durationSec * pct) / 100).toFixed(2),
        "-i",
        videoPath,
        "-frames:v",
        "1",
        path.join(framesDir, `frame-${pct}.jpg`),
      ]);
    }

    // 6. poster + caption
    updateJob(jobId, { status: "packaging", stage: "packaging", progress: 88 });
    const posterPath = path.join(outDir, "poster.png");
    await renderPoster({
      jobId,
      profile,
      script,
      audioPath: audio.path,
      logoPath: profile.logoPath,
      outPath: posterPath,
      timeoutMs: Math.min(120_000, renderBudgetMs()),
    });

    const caption = await buildCaption(profile, { tone: script.tone, jobId });
    fs.writeFileSync(path.join(outDir, "caption.txt"), caption.text, "utf-8");
    addTiming(jobId, "package", Date.now() - t6);

    updateJob(jobId, { status: "done", stage: "done", progress: 100, error: null });
    log({ jobId, stage: "job.done", ms: Date.now() - started, duration: probe.durationSec });

    pruneJobs(20);
  } catch (e) {
    fail(jobId, "failed", errText(e));
  }
}
