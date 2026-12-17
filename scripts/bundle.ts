import path from "node:path";
import { bundleOnce } from "../lib/render";

/** 构建期预打包 Remotion 组合（Dockerfile 与本机共用）。 */
async function main() {
  const out = await bundleOnce();
  console.log("bundle ready:", path.relative(process.cwd(), out));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
