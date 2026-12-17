"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type JobView = {
  id: string;
  url: string;
  status: string;
  stage: string;
  progress: number;
  elapsedSec: number;
  timings: Record<string, number>;
  error: string | null;
  hasVideo: boolean;
  hasPoster: boolean;
  hasCaption: boolean;
};

const STAGE_TEXT: Record<string, string> = {
  queued: "正在排队…",
  capturing: "正在读取你的网站…",
  analyzing: "正在理解产品与受众…",
  scripting: "正在编排分镜…",
  rendering: "正在渲染视频…",
  packaging: "正在生成封面与配文…",
  done: "已完成",
  failed: "生成失败",
};

export default function Home() {
  const [url, setUrl] = useState("");
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [caption, setCaption] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (timer.current) {
      clearInterval(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const poll = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/jobs/${id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as JobView;
        setJob(data);
        if (data.status === "done") {
          stopPolling();
          setBusy(false);
          if (data.hasCaption) {
            const c = await fetch(`/api/jobs/${id}/caption.txt?inline=1`, { cache: "no-store" });
            if (c.ok) setCaption(await c.text());
          }
        } else if (data.status === "failed") {
          stopPolling();
          setBusy(false);
        }
      } catch {
        // 轮询失败静默重试，下一次 tick 再试
      }
    },
    [stopPolling]
  );

  useEffect(() => {
    if (!jobId) return;
    stopPolling();
    timer.current = setInterval(() => void poll(jobId), 2000);
    void poll(jobId);
    return stopPolling;
  }, [jobId, poll, stopPolling]);

  async function start(target?: string) {
    const input = (target ?? url).trim();
    if (!input) {
      setError("请输入一个网站 URL");
      return;
    }
    setError(null);
    setCaption("");
    setJob(null);
    setBusy(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: input }),
      });
      const data = (await res.json()) as { jobId?: string; error?: string };
      if (!res.ok || !data.jobId) {
        setError(data.error ?? "提交失败，请重试");
        setBusy(false);
        return;
      }
      setJobId(data.jobId);
    } catch {
      setError("网络异常，请重试");
      setBusy(false);
    }
  }

  const generating = busy && job?.status !== "done" && job?.status !== "failed";
  const pct = job?.progress ?? 0;
  const stageText = job ? STAGE_TEXT[job.status] ?? job.stage : "准备中";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 px-5 py-14">
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">网站 → 发布视频</h1>
        <p className="text-sm leading-6 text-zinc-400">
          输入一个公开 URL，服务端会读取站点、理解产品、编排分镜，产出一条 20–30 秒横版发布视频、一张封面和一段配文。
        </p>
      </header>

      <form
        className="flex flex-col gap-3 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="example.com"
          inputMode="url"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm outline-none placeholder:text-zinc-600 focus:border-zinc-500"
        />
        <button
          type="submit"
          disabled={generating}
          className="rounded-lg bg-zinc-100 px-5 py-3 text-sm font-medium text-zinc-900 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {generating ? "生成中…" : "生成视频"}
        </button>
      </form>

      {error ? (
        <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-300">{error}</div>
      ) : null}

      {job ? (
        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
          <div className="flex items-baseline justify-between gap-4 text-sm">
            <span className="text-zinc-200">{stageText}</span>
            <span className="font-mono text-xs text-zinc-500">
              {job.elapsedSec}s · {pct}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-zinc-300 transition-all duration-700"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
          {job.status === "failed" ? (
            <div className="space-y-3">
              <p className="text-sm text-red-300">{job.error ?? "生成失败"}</p>
              <button
                onClick={() => void start(job.url)}
                className="rounded-lg border border-zinc-700 px-4 py-2 text-sm hover:bg-zinc-800"
              >
                重试
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {job?.status === "done" && job.hasVideo ? (
        <section className="space-y-5">
          <video
            controls
            autoPlay
            muted
            playsInline
            src={`/api/jobs/${job.id}/video.mp4?inline=1`}
            className="w-full rounded-xl border border-zinc-800 bg-black"
          />
          <div className="flex flex-wrap gap-3">
            {(
              [
                ["video.mp4", "下载视频"],
                ["poster.png", "下载封面"],
                ["caption.txt", "下载配文"],
              ] as const
            ).map(([file, label]) => (
              <a
                key={file}
                href={`/api/jobs/${job.id}/${file}`}
                className="rounded-lg border border-zinc-700 px-4 py-2 text-sm hover:bg-zinc-800"
              >
                {label}
              </a>
            ))}
          </div>
          {caption ? (
            <div className="space-y-2">
              <label className="text-xs uppercase tracking-wider text-zinc-500">配文</label>
              <textarea
                readOnly
                value={caption}
                rows={5}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-950 px-4 py-3 font-mono text-xs leading-6 text-zinc-300"
              />
            </div>
          ) : null}
        </section>
      ) : null}

      <footer className="mt-auto text-xs text-zinc-600">
        单次生成通常 2–5 分钟；被反爬拦截的站点会降级为公开元信息版本并在成品中标注。
      </footer>
    </main>
  );
}
