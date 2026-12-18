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

ENV NEXT_TELEMETRY_DISABLED=1

# 预热 Remotion 的 headless shell：只依赖 node_modules，永远可缓存，
# 避免首个任务在运行时下载浏览器（102MB）
RUN node -e "require('@remotion/renderer').ensureBrowser().then((b) => console.log('browser ready', b.path))"

# bundle 只依赖 remotion/ 目录：业务代码（lib/app）改动不重跑这步
# （本机实测 bundle ~470s + 预热 ~155s，不隔离的话每次改代码都白等 10 分钟）
COPY remotion/ ./remotion/
COPY scripts/bundle.ts ./scripts/bundle.ts
RUN npx tsx scripts/bundle.ts
ENV REMOTION_BUNDLE_PATH=/app/.remotion-bundle

COPY . .

RUN npm run build

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000 \
    PATH=/app/node_modules/.bin:$PATH

EXPOSE 3000

CMD ["sh", "-c", "npx next start -p ${PORT:-3000}"]
