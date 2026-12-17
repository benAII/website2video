/**
 * 端到端自测：POST 一个 URL，轮询到完成，打印阶段、耗时与产物。
 * 用法：node scripts/e2e.mjs https://example.com [baseUrl]
 */
const url = process.argv[2];
const base = process.argv[3] || "http://127.0.0.1:3000";
if (!url) {
  console.error("usage: node scripts/e2e.mjs <url> [baseUrl]");
  process.exit(1);
}

const t0 = Date.now();
const res = await fetch(`${base}/api/jobs`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ url }),
});
const created = await res.json();
if (!res.ok || !created.jobId) {
  console.error("submit failed:", res.status, created);
  process.exit(1);
}
console.log(`submitted jobId=${created.jobId} reused=${Boolean(created.reused)}`);

const id = created.jobId;
let lastStage = "";
for (;;) {
  await new Promise((r) => setTimeout(r, 3000));
  const r = await fetch(`${base}/api/jobs/${id}`, { cache: "no-store" });
  const job = await r.json();
  if (job.stage !== lastStage) {
    console.log(`  [${job.elapsedSec}s] ${job.status} / ${job.stage} ${job.progress}%`);
    lastStage = job.stage;
  }
  if (job.status === "done" || job.status === "failed") {
    console.log(`\nstatus=${job.status} elapsed=${job.elapsedSec}s`);
    console.log("timings:", JSON.stringify(job.timings));
    if (job.status === "failed") {
      console.error("error:", job.error);
      process.exit(1);
    }
    for (const f of ["video.mp4", "poster.png", "caption.txt"]) {
      const h = await fetch(`${base}/api/jobs/${id}/${f}`, { method: "HEAD" }).catch(() => null);
      const len = h?.headers.get("content-length") ?? "?";
      console.log(`  ${f.padEnd(12)} ${Number(len).toLocaleString()} bytes  (status ${h?.status})`);
    }
    console.log(`\ntotal wall clock: ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    console.log(`jobId for verify: ${id}`);
    break;
  }
}
