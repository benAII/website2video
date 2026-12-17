/** @type {import('next').NextConfig} */
const nextConfig = {
  // 允许换构建输出目录：容器验证时可绕开被共享卷污染的 .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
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
