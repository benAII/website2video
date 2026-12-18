import path from "node:path";
import { bundle } from "@remotion/bundler";

/**
 * 构建期预打包 Remotion 组合（Dockerfile 与本机共用）。
 * 特意不 import lib/*：Dockerfile 只 COPY remotion/ 进 bundle 层，
 * 让 bundle 缓存不随业务代码失效（bundle ~470s，预热 ~155s）。
 */
async function main() {
  const out = await bundle({
    entryPoint: path.join(process.cwd(), "remotion", "index.ts"),
    outDir: path.join(process.cwd(), ".remotion-bundle"),
    webpackOverride: (config) => config,
  });
  console.log("bundle ready:", path.relative(process.cwd(), out));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
