FROM mcr.microsoft.com/playwright:v1.49.1-jammy

# 境内构建可覆盖：--build-arg NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm config set registry ${NPM_REGISTRY}

# ffmpeg/ffprobe（音频处理与断言）+ Noto Sans CJK（中文标题缺字体会出豆腐块）
# Chromium 运行库 Playwright 镜像已自带
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1

# 构建期预打包 Remotion 组合，产物固定到 /app/.remotion-bundle（运行时不再 bundle）
RUN npx tsx scripts/bundle.ts

# 构建期预热 Remotion 的 headless shell，避免首个任务在运行时下载浏览器
ENV REMOTION_BUNDLE_PATH=/app/.remotion-bundle
RUN node -e "require('@remotion/renderer').ensureBrowser().then((b) => console.log('browser ready', b.path))"

RUN npm run build

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000 \
    PATH=/app/node_modules/.bin:$PATH

EXPOSE 3000

CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
