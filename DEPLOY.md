# Deploy

本地 Docker 部署：一个容器 + 一个持久卷，所有产物落在 `/data`。
同一套命令也适用于云服务器——区别只在主机与端口是否对外开放。

## 前置

- 本机安装 Docker Desktop（Windows/macOS）或任意 Linux 主机上的 Docker 20.10+
  - 建议 ≥2 vCPU / ≥2GB 内存 / ≥20GB 磁盘（渲染吃内存，2GB 以下会自动降到单并发）
- DashScope API Key（在项目根目录 `.env` 里，参照 `.env.example`）

## 构建

```bash
docker build -t website2video:latest \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
  .
```

镜像基于 `mcr.microsoft.com/playwright:v1.49.1-jammy`，已含 Chromium 与系统依赖；
构建期会额外做三件事：装 ffmpeg 与 Noto CJK 字体、预打包 Remotion 组合到
`/app/.remotion-bundle`、预热 Remotion 的 headless shell，避免首个任务在运行时下载。

**已实测**：基础镜像 3.32GB，成品镜像 6.54GB；首次构建约 25 分钟（含 `npm ci`
与构建期 bundle），层缓存就绪后改动业务代码的增量构建只需 4 分钟左右。

若 `mcr.microsoft.com` 直连困难，可先拉镜像源再打 tag，Dockerfile 无需改动：

```bash
docker pull m.daocloud.io/mcr.microsoft.com/playwright:v1.49.1-jammy
docker tag m.daocloud.io/mcr.microsoft.com/playwright:v1.49.1-jammy mcr.microsoft.com/playwright:v1.49.1-jammy
```

## 运行

```bash
docker volume create w2v_data

docker run -d --name website2video \
  --restart=unless-stopped \
  -p 3000:3000 \
  -v w2v_data:/data \
  -e DASHSCOPE_API_KEY=<your-key> \
  -e DASHSCOPE_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1 \
  -e VISION_MODEL=qwen3-vl-plus \
  -e TEXT_MODEL=qwen4-max \
  -e MAX_JOB_MINUTES=8 \
  website2video:latest
```

用 `.env` 文件集中管理时：

```bash
docker run -d --name website2video --restart=unless-stopped \
  -p 3000:3000 -v w2v_data:/data --env-file .env website2video:latest
```

密钥只通过环境变量注入，`.env` 不进仓库（`.gitignore` 已覆盖）。

`--restart=unless-stopped` 保证重启机器后容器自动拉起；端口被占用时换一个
宿主端口即可（如 `-p 3100:3000`），容器内部永远是 3000。

## 升级

```bash
docker build -t website2video:latest . && docker rm -f website2video && docker run -d ... （同上）
```

`/data` 卷保留，历史任务与素材不丢。

## 本地自测

1. `curl -s http://localhost:3000/api/health` → `{"ok":true,...,"dataDirReady":true}`
2. 浏览器打开 `http://localhost:3000`，输入 `https://linear.app`，点生成
3. 观察阶段文案从"正在读取你的网站…"推进到"正在生成封面与配文…"
4. 完成后应能看到内联视频、三个下载按钮、可复制配文
5. 服务端核对产物与门禁：

```bash
docker exec website2video ls -la /data/<jobId>/out
docker exec website2video npx tsx scripts/verify.ts <jobId>
```

也可以不经过浏览器直接跑一遍端到端（`<jobId>` 从输出里取）：

```bash
docker exec website2video node scripts/e2e.mjs https://linear.app http://127.0.0.1:3000
docker exec website2video npx tsx scripts/verify.ts <jobId>
```

**已实测（本地生产镜像 `website2video:latest`）**：

| 站点 | 端到端 | verify | 产物 |
|---|---|---|---|
| linear.app（B2B SaaS） | 334s | 9/9 passed | video 3.9MB / poster 171KB / caption 279 字符 |
| allbirds.com（消费品牌） | 416s | 9/9 passed | video 6.6MB / poster 384KB / caption 268 字符 |

同 URL 10 分钟内重复提交直接复用已完成任务（`reused:true`）；强杀容器重启后
遗留任务自动转 failed，不会吞掉新提交。详见 NOTES.md 的 M4 验证表。

> 从宿主机访问 `localhost:<port>` 若超时，先用 `docker exec` 在容器内验证——
> 少数机器的安全策略会拦截宿主到 Docker 端口转发的本地回环连接；
> 换局域网 IP 访问或换一台机器通常正常。

## 发布到服务器（可选）

需要对外提供时，把同一镜像推到服务器并替换 `-p` 与域名即可：

```bash
# 本机导出 / 服务器导入（或推到任意 registry）
docker save website2video:latest | gzip > w2v.tar.gz
# 服务器上
docker load < w2v.tar.gz
docker run -d --name website2video --restart=unless-stopped \
  -p 80:3000 -v w2v_data:/data --env-file /srv/w2v/.env website2video:latest
```

```nginx
server {
  listen 80;
  server_name your-domain.com;
  client_max_body_size 8m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_read_timeout 600s;
  }
}
```

视频是在生成完成后才提供下载，请求本身不长时间占用连接，但 `proxy_read_timeout`
仍建议放宽，避免大文件下载被切断。
