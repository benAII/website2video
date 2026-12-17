/**
 * 本机开发环境准备：从 npmmirror 取 ffmpeg + ffprobe 到 .tools/。
 * 生产容器不需要（Dockerfile 里 apt-get install ffmpeg）。
 * 用法：node scripts/setup-ffmpeg.mjs
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const RELEASE = "b6.1.1";
const BASE = "https://registry.npmmirror.com/-/binary/ffmpeg-static";

const platform = { win32: "win32-x64", linux: "linux-x64", darwin: "darwin-x64" }[process.platform];
if (!platform) throw new Error(`unsupported platform: ${process.platform}`);

const isWin = process.platform === "win32";
const outDir = path.join(process.cwd(), ".tools");
fs.mkdirSync(outDir, { recursive: true });

async function fetchOne(name) {
  const outPath = path.join(outDir, isWin ? `${name}.exe` : name);
  if (fs.existsSync(outPath)) {
    console.log(`already present: ${outPath}`);
    return;
  }
  const url = `${BASE}/${RELEASE}/${name}-${platform}.gz`;
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const gz = Buffer.from(await res.arrayBuffer());
  console.log(`  got ${(gz.length / 1024 / 1024).toFixed(1)} MB, inflating...`);
  fs.writeFileSync(outPath, zlib.gunzipSync(gz));
  if (!isWin) fs.chmodSync(outPath, 0o755);
  console.log(`  ready: ${outPath}`);
}

// 镜像目录里 ffprobe 与 ffmpeg 同名规则：ffmpeg-<platform>.gz / ffprobe-<platform>.gz
await fetchOne("ffmpeg");
await fetchOne("ffprobe");
