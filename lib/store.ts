import fs from "node:fs";
import path from "node:path";
import { Database } from "node-sqlite3-wasm";
import { dataDir } from "./env";
import { log } from "./log";

export type JobStatus =
  | "queued"
  | "capturing"
  | "analyzing"
  | "scripting"
  | "rendering"
  | "packaging"
  | "done"
  | "failed";

export type JobRow = {
  id: string;
  url: string;
  status: JobStatus;
  progress: number;
  stage: string;
  created_at: number;
  updated_at: number;
  error: string | null;
  timings_json: string | null;
};

let db: Database | null = null;

function dbPath(): string {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "jobs.db");
}

export function getDb(): Database {
  if (db) return db;
  db = new Database(dbPath());
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      error TEXT,
      timings_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(url);
    CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
  `);
  return db;
}

export function newJobId(): string {
  return `job_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function createJob(url: string): JobRow {
  const d = getDb();
  const now = Date.now();
  const row: JobRow = {
    id: newJobId(),
    url,
    status: "queued",
    progress: 0,
    stage: "queued",
    created_at: now,
    updated_at: now,
    error: null,
    timings_json: null,
  };
  d.prepare(
    `INSERT INTO jobs (id, url, status, progress, stage, created_at, updated_at, error, timings_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run([row.id, row.url, row.status, row.progress, row.stage, row.created_at, row.updated_at, null, null]);
  return row;
}

export function getJob(id: string): JobRow | null {
  const d = getDb();
  const row = d.prepare(`SELECT * FROM jobs WHERE id = ?`).get([id]) as JobRow | undefined;
  return row ?? null;
}

export function updateJob(
  id: string,
  patch: Partial<Pick<JobRow, "status" | "progress" | "stage" | "error" | "timings_json">>
): void {
  const d = getDb();
  const fields: string[] = [];
  const values: Array<string | number | null> = [];
  for (const [k, v] of Object.entries(patch)) {
    fields.push(`${k} = ?`);
    values.push((v as string | number | null) ?? null);
  }
  fields.push("updated_at = ?");
  values.push(Date.now());
  values.push(id);
  d.prepare(`UPDATE jobs SET ${fields.join(", ")} WHERE id = ?`).run(values);
}

/** 幂等：同一 URL 在窗口内已有成功任务则直接复用，避免重复烧算力。 */
export function findReusableJob(url: string, withinMs: number): JobRow | null {
  const d = getDb();
  const row = d
    .prepare(`SELECT * FROM jobs WHERE url = ? AND status = 'done' AND updated_at > ? ORDER BY updated_at DESC LIMIT 1`)
    .get([url, Date.now() - withinMs]) as JobRow | undefined;
  return row ?? null;
}

/** 正在进行中的同一 URL 任务，避免并发重复提交。 */
export function findActiveJob(url: string): JobRow | null {
  const d = getDb();
  const row = d
    .prepare(
      `SELECT * FROM jobs WHERE url = ? AND status NOT IN ('done','failed') ORDER BY created_at DESC LIMIT 1`
    )
    .get([url]) as JobRow | undefined;
  return row ?? null;
}

/** 队列只保留最近 N 条，旧的连同落盘目录一起清理。 */
export function pruneJobs(keep = 20): string[] {
  const d = getDb();
  const rows = d.prepare(`SELECT id FROM jobs ORDER BY created_at DESC LIMIT -1 OFFSET ?`).all([keep]) as Array<{
    id: string;
  }>;
  for (const r of rows) {
    d.prepare(`DELETE FROM jobs WHERE id = ?`).run([r.id]);
    const dir = path.join(dataDir(), r.id);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 目录清理失败不影响队列
    }
  }
  if (rows.length > 0) log({ stage: "store.prune", removed: rows.length });
  return rows.map((r) => r.id);
}

export function addTiming(id: string, stage: string, ms: number): void {
  const row = getJob(id);
  const timings = row?.timings_json ? (JSON.parse(row.timings_json) as Record<string, number>) : {};
  timings[stage] = ms;
  updateJob(id, { timings_json: JSON.stringify(timings) });
}
