/** @type {import('next').NextConfig} */
const nextConfig = {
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
