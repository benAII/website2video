/** @type {import('next').NextConfig} */
const nextConfig = {
  // 允许换构建输出目录：容器验证时可绕开被共享卷污染的 .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // 不用 standalone 输出，traces 没有用途；关掉可省掉容器里数分钟的 node_modules 扫描。
  // 注意：Next 14.2 起该项在顶层（放 experimental 会被静默忽略，构建时报
  // "Unrecognized key(s) ... at experimental"——2026-12-18 才发现，此前从未生效）
  outputFileTracing: false,
  experimental: {
    // 原生/wasm 依赖不能被打包进 server bundle
    serverComponentsExternalPackages: [
      "node-sqlite3-wasm",
      "playwright",
      "playwright-core",
      "remotion",
      "@remotion/bundler",
      "@remotion/renderer",
    ],
  },
};

export default nextConfig;
