/** 查询任务状态：node scripts/job-status.mjs <jobId> [baseUrl] */
const id = process.argv[2];
const base = process.argv[3] || "http://127.0.0.1:3000";
if (!id) {
  console.error("usage: node scripts/job-status.mjs <jobId>");
  process.exit(1);
}
for (let i = 0; i < 200; i++) {
  try {
    const r = await fetch(`${base}/api/jobs/${id}`, { cache: "no-store" });
    const j = await r.json();
    console.log(`${String(j.elapsedSec).padStart(4)}s ${j.status}/${j.stage} ${j.progress}%`);
    if (j.status === "done" || j.status === "failed") {
      console.log("timings:", JSON.stringify(j.timings));
      if (j.error) console.log("error:", j.error);
      process.exit(j.status === "done" ? 0 : 1);
    }
  } catch (e) {
    console.log(`poll error: ${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
