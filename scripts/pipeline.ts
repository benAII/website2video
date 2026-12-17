import { captureSite } from "../lib/capture";
import { analyzeSite, writeProfile } from "../lib/analyze";
import { jobDir } from "../lib/env";
import { log } from "../lib/log";

function newJobId(): string {
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function main() {
  const url = process.argv[2];
  if (!url) {
    console.error("usage: npm run pipeline -- <url>");
    process.exit(1);
  }

  const jobId = newJobId();
  const t0 = Date.now();
  log({ jobId, stage: "pipeline.start", url });

  const outcome = await captureSite(url, jobId);
  log({
    jobId,
    stage: "capture.done",
    ms: Date.now() - t0,
    degraded: outcome.raw.degraded,
    shots: Object.values(outcome.raw.screenshots).filter(Boolean).length,
    logo: Boolean(outcome.raw.logoPath),
    heroImage: Boolean(outcome.raw.heroImagePath),
  });

  const profile = await analyzeSite(outcome, jobId);
  const profilePath = writeProfile(profile, jobDir(jobId));

  log({ jobId, stage: "pipeline.done", ms: Date.now() - t0, profilePath });
  console.log("\n=== profile.json ===");
  console.log(JSON.stringify(profile, null, 2));
  console.log(`\njob dir: ${jobDir(jobId)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
