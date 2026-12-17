import fs from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ALLOWED: Record<string, { file: string; type: string }> = {
  "video.mp4": { file: "video.mp4", type: "video/mp4" },
  "poster.png": { file: "poster.png", type: "image/png" },
  "caption.txt": { file: "caption.txt", type: "text/plain; charset=utf-8" },
};

export async function GET(req: Request, { params }: { params: { id: string; file: string } }) {
  const entry = ALLOWED[params.file];
  if (!entry) return new Response("not found", { status: 404 });

  // 防路径穿越：id 只允许安全字符
  if (!/^[A-Za-z0-9_-]+$/.test(params.id)) return new Response("bad request", { status: 400 });

  const inline = new URL(req.url).searchParams.get("inline") === "1";

  const filePath = path.join(dataDir(), params.id, "out", entry.file);
  if (!fs.existsSync(filePath)) return new Response("not ready", { status: 404 });

  const stat = fs.statSync(filePath);
  const stream = fs.createReadStream(filePath);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream.on("data", (chunk) => controller.enqueue(new Uint8Array(chunk as Buffer)));
      stream.on("end", () => controller.close());
      stream.on("error", (e) => controller.error(e));
    },
    cancel() {
      stream.destroy();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": entry.type,
      "Content-Length": String(stat.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${entry.file}"`,
      "Cache-Control": "private, max-age=3600",
    },
  });
}
