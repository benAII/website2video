/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  async rewrites() {
    // 本地预览 /data 下产物时使用；生产环境由 next 直接读取 DATA_DIR，无需改写。
    return [];
  },
};

export default nextConfig;
