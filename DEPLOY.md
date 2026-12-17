# Deploy

单机 Docker 部署：一个容器 + 一个持久卷，所有产物落在 `/data`。

## 前置

- 一台 Linux 机器（建议 ≥2 vCPU / ≥2GB 内存 / ≥20GB 磁盘）
- Docker 20.10+
- DashScope API Key

## 构建

```bash
docker build -t website2video:latest \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
  .
```

镜像基于 `mcr.microsoft.com/playwright:v1.49.1-jammy`，已含 Chromium 与系统依赖；
构建期会额外做三件事：装 ffmpeg 与 Noto CJK 字体、预打包 Remotion 组合到
`/app/.remotion-bundle`、预热 Remotion 的 headless shell，避免首个任务在运行时下载。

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
  -p 3000:3000 -v w2v_data:/data --env-file /srv/w2v/.env website2video:latest
```

密钥只通过环境变量注入，`.env` 文件权限设 600，不进仓库。

## 升级

```bash
docker build -t website2video:latest . && docker rm -f website2video && docker run -d ... （同上）
```

`/data` 卷保留，历史任务与素材不丢。

## 上线自测

1. `curl -s http://<host>:3000/api/health` → `{"ok":true,...,"dataDirReady":true}`
2. 浏览器打开 `http://<host>:3000`，输入 `https://linear.app`，点生成
3. 观察阶段文案从"正在读取你的网站…"推进到"正在生成封面与配文…"
4. 完成后应能看到内联视频、三个下载按钮、可复制配文
5. 服务端核对产物与门禁：

```bash
docker exec website2video ls -la /data/<jobId>/out
docker exec website2video npm run verify -- <jobId>
```

## 反向代理（可选）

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

## 待填

- [ ] 部署主机 IP / 域名
- [ ] 对外访问地址（填入 `.env` 的 `APP_BASE_URL`）
- [ ] 上线后两个站点的实测耗时记录（补进 `NOTES.md`）
