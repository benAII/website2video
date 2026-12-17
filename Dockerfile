FROM mcr.microsoft.com/playwright:v1.49.1-jammy

# 境内构建可覆盖：--build-arg NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm config set registry ${NPM_REGISTRY}

# ffmpeg（音频处理）+ Noto Sans CJK（分镜标题允许中文，缺字体会出豆腐块）
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000

EXPOSE 3000

CMD ["sh", "-c", "next start -p ${PORT:-3000}"]
