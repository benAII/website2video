/** @type {import('next').NextConfig} */
const nextConfig = {
  // 允许换构建输出目录：容器验证时可绕开被共享卷污染的 .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    // 不用 standalone 输出，traces 没有用途；关掉可省掉容器里数分钟的 node_modules 扫描
    outputFileTracing: false,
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
