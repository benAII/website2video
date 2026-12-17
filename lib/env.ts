import fs from "node:fs";
import path from "node:path";

// tsx 直跑的脚本不经过 Next，不会自动加载 .env；这里补一个极简加载器。
// 已存在的进程环境变量优先，便于容器/CI 覆盖。
(function loadDotEnv() {
  try {
    const p = path.join(process.cwd(), ".env");
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const key = m[1];
      const value = m[2].replace(/^["']|["']$/g, "").trim();
      if (process.env[key] === undefined && value !== "") process.env[key] = value;
    }
  } catch {
    // .env 读取失败不阻断启动
  }
})();

/** 集中读取环境变量；缺失关键项在启动时报错，而不是运行到一半才炸。 */
export function dataDir(): string {
  return process.env.DATA_DIR || path.join(process.cwd(), "data");
}

export function dashScopeKey(): string {
  const k = process.env.DASHSCOPE_API_KEY;
  if (!k) throw new Error("DASHSCOPE_API_KEY is not set");
  return k;
}

export function dashScopeBaseUrl(): string {
  return process.env.DASHSCOPE_BASE_URL || "https://dashscope.aliyuncs.com/compatible-mode/v1";
}

export function visionModel(): string {
  return process.env.VISION_MODEL || "qwen-vl-max";
}

export function textModel(): string {
  return process.env.TEXT_MODEL || "qwen-max";
}

export function maxJobMinutes(): number {
  return Number(process.env.MAX_JOB_MINUTES || 8);
}

export function jobDir(jobId: string): string {
  return path.join(dataDir(), jobId);
}
