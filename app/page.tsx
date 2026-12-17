export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-6 px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Site → Launch Video</h1>
      <p className="text-sm leading-6 text-zinc-400">
        输入网站 URL，服务端自动生成 20–30 秒竖版以外的横版发布视频、封面图与社媒配文。
      </p>
      <div className="grid w-full gap-3 text-left text-sm text-zinc-300">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-3">
          <span className="font-mono text-xs text-zinc-500">video.mp4</span> · 1920×1080 · 20–30s · H.264 + 音轨
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-3">
          <span className="font-mono text-xs text-zinc-500">poster.png</span> · 1920×1080 封面
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-3">
          <span className="font-mono text-xs text-zinc-500">caption.txt</span> · 社媒配文
        </div>
      </div>
      <p className="text-xs text-zinc-500">生成界面将在 M3 接入，当前为 M0 骨架。健康检查：/api/health</p>
    </main>
  );
}
