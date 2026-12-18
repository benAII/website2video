/**
 * 用当前代码为已有任务重新生成配文（不重渲染视频）。
 * 用途：caption 归一化逻辑升级后，刷新历史任务的 caption.txt。
 * 用法：npx tsx scripts/recaption.ts <jobId>
 */
import fs from "node:fs";
import { buildCaption } from "../lib/caption";
import type { SiteProfile } from "../lib/schemas";

async function main() {
  const jobId = process.argv[2];
  if (!jobId) throw new Error("usage: tsx scripts/recaption.ts <jobId>");
  const dir = process.env.DATA_DIR ?? "./data";
  const profile = JSON.parse(fs.readFileSync(`${dir}/${jobId}/site/profile.json`, "utf-8")) as SiteProfile;
  const script = JSON.parse(fs.readFileSync(`${dir}/${jobId}/script.json`, "utf-8")) as { tone: string };
  const { text, degraded } = await buildCaption(profile, { tone: script.tone, jobId });
  fs.writeFileSync(`${dir}/${jobId}/out/caption.txt`, text, "utf-8");
  console.log(`recaption done (degraded=${degraded}):\n${text}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
