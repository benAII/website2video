# Notes

输入一个公开 URL → 20–30 秒横版发布视频 + 封面 + 配文，全部服务端完成。

## 关键决策与取舍

**1. 时间轴归程序，不归模型。**
LLM 只输出每镜的**相对权重**（weight）和文案，秒数由 `lib/script.ts` 按权重分配帧数再补齐误差，
保证 `Σ(end-start) === durationSec` 且首尾严丝合缝。让模型直接吐 `startSec/endSec` 时，
实测三次里两次出现 0.3s 的重叠或缺口，修起来比一开始就分工更贵。

**2. 确定性事实不进 LLM 的 schema。**
第一版 `SiteProfileSchema` 把 `url/palette/fonts/screenshots` 一起交给模型，结果 3 次调用全部
zod 校验失败（模型漏 `url`、把 `fonts` 写成数组）。改成 `SiteProfileCoreSchema`（只含判断类字段），
颜色/字体/截图路径由 capture 侧合并，一次通过。

**3. 三种拦截页必须识别，不能当内容拍。**
实测遇到三类：Cloudflare 盾页（G2 的 "Access is temporarily restricted"）、
登录墙（知乎跳 `/signin`）、近空内容页。前两者都会让"理解站点"变成"理解拦截页"
（G2 那版画像的 valueProp 是 `N/A`，tagline 是 "Access is temporarily restricted"）。
现在 `capture.ts` 命中任一特征就走降级：`fetch(html)` 解析 og/title → `degraded: true`。

**4. Remotion 不接受 `file://` 资源。**
首帧渲染报 `Can only download URLs starting with http(s)`。改成在 `lib/render.ts` 里起一个只读
本地静态服务（随机端口）把 `/data` 映射成 URL，素材走 `http://127.0.0.1:PORT/...`。
bundle 保持构建期一次，不因每 job 素材不同而重打包。

**5. 跨平台路径要归一化。**
Windows 抓取写进 `profile.json` 的是 `data\job\shots\hero.png`，Linux 容器里
`path.isAbsolute` 判假、`path.resolve` 拼出 `/app/data\job\...` 这种不存在的路径，
导致截图和 logo 全部丢失（第一版 Hook 是一整屏纯黑）。`toAssetUrl` 现在先归一化分隔符。

**6. og:image 不当 logo 用。**
Linear 的 favicon 抓不到时 fallback 到 og:image（1200×630），渲染成 120px 高会像一张缩略海报。
`usableLogo()` 解析 PNG 的 IHDR，宽或高 > 512 或宽高比超出 0.5–4 就退回文字标识。

**7. 不为了"动效好看"牺牲渲染时间。**
第一版标题入场带 `filter: blur()`，每帧对文字做一次模糊光栅化。去掉后
同一容器里 24s/720 帧从 559s 降到 461s。

**8. Playwright 1.49 默认用 headless shell。**
`npx playwright install chromium` 只装完整 Chromium，不装 `chromium_headless_shell`，
`chromium.launch()` 会抛 "Executable doesn't exist" 并被 capture 的 try/catch 静默降级——
整条链路不报错，但成片没有任何截图（Hook 是一整屏纯色）。
现在 launch 显式 `channel: "chromium"`，并在抓取降级时打结构化日志（`capture.degraded`）。

**9. 每个 Next route 是独立 bundle。**
`lib/store.ts` 的模块级单例不跨 route 共享，三个接口各自 `new Database()` 打开同一个
SQLite 文件 → "database is locked"。连接改挂 `globalThis`。另外 `node-sqlite3-wasm`
用旁路 `.lock` 文件做互斥，进程被强杀会残留死锁，`getDb()` 检测到 locked 会自动清锁重连。

**10. Playwright 基础镜像不带 `node_modules/.bin` 到 PATH。**
`CMD ["sh","-c","next start"]` 直接报 `next: not found`，容器起来即退出。
现在 `ENV PATH=/app/node_modules/.bin:$PATH` 并改用 `npx next start`。

**11. 构建期的三个坑。**
`next build` 的 "Collecting build traces" 会扫整个 `node_modules`（含 Playwright 浏览器），
在这台机器的 Docker 卷上单项就吃掉十几分钟；不用 standalone 输出时该产物无用途，
`experimental.outputFileTracing: false` 关掉。另外 `build.log` 若留在项目根目录会被
`COPY . .` 带进镜像，且它的内容变化会让后续所有层缓存失效，必须写进 `.dockerignore`。

**12. 旁路锁可能是目录。**
Docker daemon 崩溃重启后，`node-sqlite3-wasm` 残留的 `jobs.db.lock` 是一个**目录**，
`rmSync(path, {force:true})` 抛 `EISDIR`，stale-lock 恢复失效、接口全部 500。
修复：`recursive: true` 同时兼容文件与目录两种形态。

## 时间与成本

**总耗时约 4 小时**，其中约 1.5 小时消耗在环境排障（见"已知限制"第 1 条）。

| 阶段 | 实测耗时 | 备注 |
|---|---|---|
| capture（linear.app） | 41s | 3 张 3840×2160 PNG |
| capture（allbirds.com） | 44s | |
| capture（supabase.com） | 28s | |
| capture（知乎，降级） | 18s | 登录墙 → og 元信息 |
| analyze（qwen3-vl-plus） | 6–15s | 单次调用，3294 tokens |
| script（qwen4-max） | 待测 | 单次调用 |
| render（24s / 720 帧） | 461s @concurrency 2 | 容器 4 vCPU 限额 |
| render（同片 @concurrency 3） | 617s | 反而更慢，内存压力下互相拖累，已回退到 2 |
| poster（renderStill） | 20s | |
| 音频处理 | 4–7s | 选曲 + 淡入淡出 + loudnorm |

模型成本：每次生成 3 次调用，单次 1.2k–3.3k tokens，远低于 1 元/条的目标。

## 验证方法与实测数据

**画像层（M1）**，四种站点各跑一次 `npm run pipeline -- <url>`：

| 站点 | 品类 | 结果 | 耗时 |
|---|---|---|---|
| linear.app | B2B SaaS | 抓到真实证明点 "POWERING MORE THAN 50,000 COMPANIES" 与 Coinbase/Sierra 引言 | 60s |
| allbirds.com | DTC 消费 | `proofPoints` 正确返回空数组（页面确实没有数字），未编造 | 61s |
| supabase.com | 开发者工具 | 品牌色 #3ecf8e 提取正确，字体 Manrope/Inter 分离正确 | 46s |
| 知乎（登录墙） | 中文社区 | 降级拿到 og 元信息，tagline "有问题，就会有答案" 正确 | 27s |
| g2.com（全拦） | 软件评测 | 盾页 + fetch 403，任务带明确原因失败，不产出垃圾成片 | 31s |

**分镜层**：`fallbackScript` + 归一化用例断言 `total=24.000s`、无重叠、CTA 压轴、
转场 ≤2 种；6 镜超长标题输入被裁到 5 镜、中文标题截到 12 字、CTA 未被截断。

**成片层（M2，linear.app）**，ffprobe 真实输出：

```json
{"width":1920,"height":1080,"durationSec":24,
 "videoCodec":"h264","hasAudio":true,"audioCodec":"aac"}
```

**端到端（M3，容器内 HTTP 提交 → 出片）**，`POST /api/jobs {url:"https://linear.app"}`：

| 阶段 | 耗时 |
|---|---|
| capture（真实抓取，3 张截图 + logo） | 29.7s |
| analyze（qwen3-vl-plus，带截图） | 9.6s |
| script（qwen4-max） | 11.6s |
| audio | 2.3s |
| render（24s / 720 帧） | 135.4s |
| package（封面 + 配文） | 17.5s |
| **端到端总耗时** | **323s（5.4 分钟）** |

`npm run verify -- <jobId>` 结果：**9/9 passed**（分辨率、时长、h264、音轨、
封面尺寸、配文句数、配文长度 275 字符、3 个 hashtag、三张关键帧）。

**生产镜像端到端（M4，`website2video:latest` 容器内提交 linear.app）**：

| 阶段 | 耗时 |
|---|---|
| capture | 136.3s |
| analyze | 11.2s |
| script | 10.2s |
| audio | 17.2s |
| render | 134.4s |
| package | 17.9s |
| **总耗时** | **334s（5.6 分钟）** |

`verify` 同样 **9/9 passed**（配文 279 字符）。产物：video 3.9MB / poster 171KB / caption 281B。

capture 在镜像内是 136s、在验证容器里是 29.7s，差异来自 Playwright 首次冷启动
与站点资源首次拉取；同一容器内第二次提交会明显更快。

关键帧逐张目检，发现并修掉的问题：

| 现象 | 根因 | 修法 |
|---|---|---|
| Hook 一整屏纯黑 | 反斜杠路径在 Linux 解析失败，截图没加载 | 路径归一化 |
| Proof 文字贴边被裁 | `AbsoluteFill` 嵌套时外层 padding 对绝对定位子元素无效 | 内层改普通 div + padding |
| Proof 首帧显示 "0" | countUp 从 0 起跳 | 起点改为目标值的 55% |
| CTA 显示一张缩略海报 | og:image 被当 logo | 解析 IHDR 判断尺寸 |
| 文字用硬编码白色 | 浅色站点会白字白底 | 改用 `theme.colors.fg`，蒙版用站点底色 |

## 已知限制

1. **本机 Windows 无法渲染。** 这台机器上 Chromium 的 DevTools 端口能 Listen 但连接被静默
   DROP（Playwright 自带 Chromium、系统 Edge、Remotion 官方 headless shell 三者一致；
   Node 自建端口可正常连接）。是主机安全策略而非代码问题，所有渲染验证都在 Docker 容器内完成。
   生产容器不受影响。
2. **渲染偶发偏慢。** 461s/24s 片在 4 vCPU 容器里，Docker Desktop 的虚拟化开销占一部分。
   若线上超过 6 分钟，优先降 `concurrency` 后重试一次（worker 已有该路径），再考虑 24fps。
3. **无真实 logo 时 CTA 退化为文字。** 部分站点的 favicon 是 16×16，放大即糊，宁可不用。
4. **降级版没有截图**，成片走 type-only / ui-mock 版式，视觉信息量明显低于正常路径。
5. **音乐固定三首**，按 mood 映射，同 mood 的站点听感相同。
6. **单并发串行队列**，两个用户同时提交时后者排队等前者出片。

## 后续可做的事

- 截图预缩到 2560 宽再进渲染，减少每帧缩放成本
- 用 `renderFrames` + ffmpeg 直接合成，替代 `renderMedia` 以便中断续渲
- 建立"候选帧打分"（文字覆盖率 + 局部对比度）自动挑封面，替代固定取 60%
- 按品类切换版式模板（B2B 留白风 / DTC 大图风），目前只做了字体衬线与否的区分
- 失败任务保留中间产物供人工介入，而不是 `pruneJobs` 一起删
