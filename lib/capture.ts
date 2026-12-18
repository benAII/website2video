import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { jobDir } from "./env";
import { log } from "./log";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type RawColor = { r: number; g: number; b: number; count: number };

export type RawSite = {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  ogImage: string;
  headings: string[];
  buttons: string[];
  text: string;
  images: Array<{ src: string; area: number }>;
  palette: { bg: string; fg: string; accent: string; accent2: string; muted: string };
  fonts: { heading: string; body: string };
  logoPath?: string;
  heroImagePath?: string;
  screenshots: { hero: string; feature: string; cta: string };
  degraded: boolean;
};

export type CaptureOutcome = {
  raw: RawSite;
  /** 给 LLM 的压缩截图（≤1024px JPEG data URL），degraded 时为空数组 */
  analysisImages: Array<{ label: string; dataUrl: string }>;
  dir: string;
};

// ---------- 色彩工具（纯函数，确定性） ----------

function rgbToHsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb(h: number, s: number, l: number) {
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) return { r: Math.round(l * 255), g: Math.round(l * 255), b: Math.round(l * 255) };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

function relLuminance({ r, g, b }: { r: number; g: number; b: number }) {
  const f = (c: number) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) {
  const l1 = relLuminance(a), l2 = relLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function toHex({ r, g, b }: { r: number; g: number; b: number }) {
  return "#" + [r, g, b].map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0")).join("");
}

/** 逐步提亮/压暗直至对比度 ≥ 4.5:1，最多 20 次迭代。 */
function fixContrast(fg: { r: number; g: number; b: number }, bg: { r: number; g: number; b: number }) {
  let { h, s, l } = rgbToHsl(fg.r, fg.g, fg.b);
  const bgL = rgbToHsl(bg.r, bg.g, bg.b).l;
  const dir = l < bgL ? 1 : -1; // 远离背景明度方向
  for (let i = 0; i < 20; i++) {
    const cur = hslToRgb(h, s, l);
    if (contrastRatio(cur, bg) >= 4.5) return cur;
    l += dir * 0.05;
    l = Math.max(0, Math.min(1, l));
    if (l === 0 || l === 1) break;
  }
  return bgL >= 0.5 ? { r: 17, g: 17, b: 17 } : { r: 250, g: 250, b: 250 };
}

function parseCssColor(value: string): { r: number; g: number; b: number } | null {
  const m = value.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
}

// ---------- 主流程 ----------

export async function captureSite(url: string, jobId: string): Promise<CaptureOutcome> {
  const dir = jobDir(jobId);
  const shotsDir = path.join(dir, "site", "shots");
  const assetsDir = path.join(dir, "site", "assets");
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      // 显式用完整 Chromium：Playwright 1.49 默认的 headless shell
      // 在部分镜像里没被安装（只装了 chromium 时），会导致抓取静默降级
      channel: "chromium",
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 2,
      userAgent: DESKTOP_UA,
      locale: "en-US",
    });
    const page = await context.newPage();
    const started = Date.now();

    let loaded = false;
    for (let attempt = 1; attempt <= 2 && !loaded; attempt++) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
        loaded = true;
      } catch (e) {
        if (attempt === 2) throw e;
        log({ jobId, stage: "capture.goto_retry", error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});

    await assertNotChallengePage(page);

    // 登录墙：跳转到登录页说明真实内容不可见，走降级而不是给登录页做视频
    if (isLoginWall(url, page.url())) {
      throw new Error(`login wall detected (redirected to ${page.url()})`);
    }

    await dismissCookieBanners(page);
    const extracted = await extractPageData(page, url);
    const raw: RawSite = {
      ...extracted,
      palette: { bg: "#0a0a0e", fg: "#fafafa", accent: "#64748b", accent2: "#94a3b8", muted: "#71717a" },
      fonts: { heading: "", body: "" },
      screenshots: { hero: "", feature: "", cta: "" },
      degraded: false,
    };
    await takeShots(page, shotsDir, raw, jobId);
    raw.finalUrl = page.url();
    raw.palette = await extractPalette(page);
    raw.fonts = await extractFonts(page);
    await downloadAssets(context, raw, assetsDir);
    log({ jobId, stage: "capture", ms: Date.now() - started, degraded: false });

    const analysisImages = await compressShots(page, shotsDir);
    await browser.close();
    browser = null;
    return { raw, analysisImages, dir };
  } catch (e) {
    if (browser) await browser.close().catch(() => {});
    log({ jobId, stage: "capture.degraded", error: e instanceof Error ? e.message : String(e) });
    const raw = await fetchFallback(url);
    return { raw, analysisImages: [], dir };
  }
}

const CHALLENGE_RE =
  /just a moment|attention required|verify you are human|checking your browser|access (is )?(temporarily )?(denied|restricted)|unusual activity|px-captcha|perimeterx|datadome|cf-chl|captcha-delivery|请完成安全验证|人机验证/i;

/** 盾页检测：拦截页不能当内容截图，视为抓取失败走降级。 */
async function assertNotChallengePage(page: Page) {
  const js = `(function(){
    return {
      title: document.title || '',
      bodyText: ((document.body && document.body.innerText) || '').trim()
    };
  })()`;
  const { title, bodyText } = (await page.evaluate(js)) as { title: string; bodyText: string };
  const blob = `${title} ${bodyText.slice(0, 800)}`;
  // 盾页特征命中，或内容近乎为空（拦截页通常没有真实正文）
  if (CHALLENGE_RE.test(blob) || bodyText.length < 120) {
    throw new Error("challenge/block page detected (bot protection)");
  }
}

function isLoginWall(requested: string, final: string): boolean {
  try {
    const reqPath = new URL(requested).pathname.toLowerCase();
    const finPath = new URL(final).pathname.toLowerCase();
    const re = /\/(login|signin|sign-in|signup|register|auth)(\/|$)/;
    return re.test(finPath) && !re.test(reqPath);
  } catch {
    return false;
  }
}

async function dismissCookieBanners(page: Page) {
  const re = /^(accept( all)?|agree|got it|i understand|ok(ay)?|同意|接受|我知道了)$/i;
  for (let i = 0; i < 2; i++) {
    try {
      const btn = page.locator("button, a").filter({ hasText: re }).first();
      await btn.click({ timeout: 1500 });
      await page.waitForTimeout(400);
    } catch {
      break;
    }
  }
  // 地区选择/订阅类弹窗（Shopify 站常见，如 "Where are we shipping to?"）：
  // 容器是 Tailwind 组件（类名不含 modal/dialog 关键词，关闭钮是纯图标），
  // 按视觉特征定位：视口中心向上找"白底 + 中等尺寸"的定位面板 → 点其右上角
  // 最近的按钮 → 仍可见则连同全屏遮罩一起 display:none，保证截图干净
  await dismissOverlays(page);
  await page.waitForTimeout(300);
}

/**
 * 弹窗清除。注意 evaluate 一律用"赋值到 window 再取回"的两步式——
 * 单步 IIFE 的返回值在部分执行环境下会丢失（2026-12-18 实测）。
 */
async function dismissOverlays(page: Page) {
  // 1) 视觉定位中央面板
  await page.evaluate(`window.__w2vPanel = (function(){
    function lum(c) { var m = c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); return m ? (0.2126*m[1] + 0.7152*m[2] + 0.0722*m[3]) / 255 : 0; }
    var node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (node && node !== document.body) {
      var cs = getComputedStyle(node);
      var box = node.getBoundingClientRect();
      var white = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && lum(cs.backgroundColor) > 0.7;
      var sized = box.width >= 150 && box.height >= 80 && box.width <= innerWidth * 0.8 && box.height <= innerHeight * 0.8;
      if (white && sized) {
        return { left: box.left, top: box.top, width: box.width, height: box.height, cls: String(node.className || '').slice(0, 100) };
      }
      node = node.parentElement;
    }
    return null;
  })()`);
  const panel = (await page.evaluate("window.__w2vPanel")) as
    | { left: number; top: number; width: number; height: number }
    | null;

  // 2) 点面板右上角最近的按钮（× 关闭钮的位置特征；文本匹配对图标钮无效）
  if (panel) {
    await page.evaluate(
      `window.__w2vBtn = (function(box){
        var host = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        var panel = null, area = 0;
        for (var n = host; n && n !== document.body; n = n.parentElement) {
          var b = n.getBoundingClientRect();
          if (Math.abs(b.left - box.left) < 2 && Math.abs(b.top - box.top) < 2 && b.width * b.height <= box.width * box.height + 4) { panel = n; area = b.width * b.height; break; }
        }
        if (!panel) return null;
        var corner = { x: box.left + box.width, y: box.top };
        var btns = panel.querySelectorAll('button, [role="button"], a');
        var best = null, bestDist = Infinity;
        for (var i = 0; i < btns.length; i++) {
          var r = btns[i].getBoundingClientRect();
          if (r.width < 8 || r.height < 8) continue;
          var dx = r.left + r.width / 2 - corner.x, dy = r.top + r.height / 2 - corner.y;
          var d = dx * dx + dy * dy;
          if (d < bestDist) { bestDist = d; best = btns[i]; }
        }
        if (!best) return null;
        var br = best.getBoundingClientRect();
        return { x: br.left + br.width / 2, y: br.top + br.height / 2 };
      })(${JSON.stringify(panel)})`
    );
    const btn = (await page.evaluate("window.__w2vBtn")) as { x: number; y: number } | null;
    if (btn) {
      await page.mouse.click(btn.x, btn.y).catch(() => {});
      await page.waitForTimeout(350);
    }
  }

  await page.keyboard.press("Escape").catch(() => {});

  // 3) 仍可见的弹窗一律隐藏：中央面板（沿祖先找全屏 fixed 遮罩一起隐藏）+ 常见类名兜底
  await page.evaluate(`window.__w2vHidden = (function(){
    function lum(c) { var m = c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/); return m ? (0.2126*m[1] + 0.7152*m[2] + 0.0722*m[3]) / 255 : 0; }
    function isModalLike(el) {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      var box = el.getBoundingClientRect();
      return box.width >= 150 && box.height >= 80;
    }
    var hidden = 0;
    function hidePanelAndBackdrop(el) {
      el.style.display = 'none';
      hidden++;
      var p = el.parentElement;
      while (p && p !== document.body) {
        var cs = getComputedStyle(p);
        var box = p.getBoundingClientRect();
        if ((cs.position === 'fixed' || cs.position === 'absolute') && box.width > innerWidth * 0.8 && box.height > innerHeight * 0.6) {
          p.style.display = 'none';
          hidden++;
          break;
        }
        p = p.parentElement;
      }
    }
    var node = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    while (node && node !== document.body) {
      var cs = getComputedStyle(node);
      var box = node.getBoundingClientRect();
      var white = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && lum(cs.backgroundColor) > 0.7;
      var sized = box.width >= 150 && box.height >= 80 && box.width <= innerWidth * 0.8 && box.height <= innerHeight * 0.8;
      if (white && sized) { hidePanelAndBackdrop(node); break; }
      node = node.parentElement;
    }
    var sels = ['[role="dialog"]', '[class*="modal"]', '[class*="popup"]', '[class*="overlay"]', 'dialog'];
    for (var i = 0; i < sels.length; i++) {
      var els = document.querySelectorAll(sels[i]);
      for (var j = 0; j < els.length; j++) {
        if (isModalLike(els[j])) { hidePanelAndBackdrop(els[j]); }
      }
    }
    return hidden;
  })()`);
  const hiddenCount = (await page.evaluate("window.__w2vHidden")) as number;
  if (hiddenCount > 0) log({ stage: "capture.overlay_hidden", count: hiddenCount });
}

/**
 * 全部 evaluate 用字符串形式：tsx/esbuild 会向函数注入 __name 辅助，
 * 序列化进浏览器上下文后不可用（ReferenceError）。
 */
async function extractPageData(page: Page, url: string) {
  const js = `(function(){
    var url = ${JSON.stringify(url)};
    function meta(sel){ var el = document.querySelector(sel); return el ? (el.getAttribute('content') || '').trim() : ''; }
    function texts(sel){ return Array.prototype.slice.call(document.querySelectorAll(sel)).map(function(el){
      var t = el.innerText || ''; t = t.trim();
      return (t.length > 0 && t.length < 120) ? t : null;
    }).filter(Boolean); }
    function uniq(arr){ return Array.from(new Set(arr)); }
    var imgs = Array.prototype.slice.call(document.querySelectorAll('img')).map(function(img){
      var rect = img.getBoundingClientRect();
      return { src: img.currentSrc || img.src, area: Math.round(rect.width * rect.height) };
    }).filter(function(i){ return i.src && i.src.indexOf('data:') !== 0; })
      .sort(function(a,b){ return b.area - a.area; }).slice(0, 12);
    return {
      url: url,
      finalUrl: location.href,
      title: (document.title || '').trim(),
      description: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
      ogImage: meta('meta[property="og:image"]'),
      headings: uniq(texts('h1').concat(texts('h2'), texts('h3'))).slice(0, 12),
      buttons: uniq(texts('button').concat(texts('a[class*=btn]'), texts('a[class*=button]'), texts('a[class*=cta]'))).slice(0, 20),
      text: ((document.body.innerText || '').replace(/\\s+/g, ' ')).trim().slice(0, 3000),
      images: imgs
    };
  })()`;
  return (await page.evaluate(js)) as {
    url: string; finalUrl: string; title: string; description: string; ogImage: string;
    headings: string[]; buttons: string[]; text: string;
    images: Array<{ src: string; area: number }>;
  };
}

async function takeShots(
  page: Page,
  shotsDir: string,
  raw: { screenshots: { hero: string; feature: string; cta: string } },
  jobId?: string
) {
  const shot = async (name: "hero" | "feature" | "cta") => {
    const p = path.join(shotsDir, `${name}.png`);
    try {
      await page.screenshot({ path: p, type: "png", timeout: 45_000 });
    } catch (first) {
      // 重页面（Shopify 等）4K 光栅化在负载高的机器上会超时：
      // 关动画/隐藏光标再试一次；仍失败就放弃这一张，其余镜头与提取数据保留，
      // 场景层会回退到任何可用截图或 type-only 版式，不再整单降级
      try {
        await page.screenshot({
          path: p,
          type: "png",
          timeout: 45_000,
          animations: "disabled",
          caret: "hide",
        });
      } catch (second) {
        log({
          jobId,
          stage: "capture.shot_failed",
          name,
          error: (second instanceof Error ? second.message : String(second)).slice(0, 200),
        });
        return;
      }
    }
    raw.screenshots[name] = p;
  };

  await page.waitForTimeout(800); // 等首屏懒加载
  await shot("hero");

  await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 0.4)");
  await page.waitForTimeout(800);
  await shot("feature");

  const ctaHit = await page
    .locator("a, button")
    .filter({ hasText: /sign ?up|get started|start (free|now)|pricing|trial|注册|定价|免费|开始使用/i })
    .first()
    .scrollIntoViewIfNeeded({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!ctaHit) {
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 0.8)");
  }
  await page.waitForTimeout(800);
  await shot("cta");
}

async function extractPalette(page: Page): Promise<RawSite["palette"]> {
  const js = `(function(){
    var out = {};
    var els = Array.prototype.slice.call(document.body.querySelectorAll('*')).slice(0, 1500);
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el === document.body || el.tagName === 'HTML') continue;
      var cs = getComputedStyle(el);
      var vals = [cs.backgroundColor, cs.color];
      for (var j = 0; j < vals.length; j++) {
        var v = vals[j];
        if (!v || v === 'transparent' || /rgba\\(\\s*\\d+,\\s*\\d+,\\s*\\d+,\\s*0\\s*\\)/.test(v)) continue;
        out[v] = (out[v] || 0) + 1;
      }
    }
    return out;
  })()`;
  const counts = (await page.evaluate(js)) as Record<string, number>;

  const sorted = Object.entries(counts)
    .map(([value, count]) => ({ c: parseCssColor(value), count }))
    .filter((x): x is { c: { r: number; g: number; b: number }; count: number } => x.c !== null)
    .sort((a, b) => b.count - a.count);

  // 视频底色：站点主背景色的色相 → 深色中性面
  const siteBg =
    sorted.find(({ c }) => {
      const { l } = rgbToHsl(c.r, c.g, c.b);
      return l < 0.97 && l > 0.02;
    })?.c ?? { r: 10, g: 10, b: 14 };
  const bgHsl = rgbToHsl(siteBg.r, siteBg.g, siteBg.b);
  const bg = hslToRgb(bgHsl.h, Math.min(bgHsl.s, 0.15), 0.1);

  // 品牌色：饱和度 ≥ 12%、明度 8–92%，按出现频次取两个色相差足够大的
  const brand = sorted.filter(({ c }) => {
    const { s, l } = rgbToHsl(c.r, c.g, c.b);
    return s >= 0.12 && l >= 0.08 && l <= 0.92;
  });

  const picked: Array<{ r: number; g: number; b: number }> = [];
  for (const item of brand) {
    const h = rgbToHsl(item.c.r, item.c.g, item.c.b).h;
    const distinct = picked.every((p) => {
      const ph = rgbToHsl(p.r, p.g, p.b).h;
      const d = Math.abs(h - ph);
      return Math.min(d, 1 - d) > 0.12;
    });
    if (distinct) picked.push(item.c);
    if (picked.length >= 2) break;
  }

  const accentRaw = picked[0] ?? hslToRgb(0.58, 0.6, 0.55); // 兜底：中性蓝灰
  const accent2Raw = picked[1] ?? hslToRgb(rgbToHsl(accentRaw.r, accentRaw.g, accentRaw.b).h + 0.5, 0.5, 0.6);

  return {
    bg: toHex(bg),
    fg: toHex(fixContrast(hslToRgb(bgHsl.h, 0.08, 0.96), bg)),
    accent: toHex(fixContrast(accentRaw, bg)),
    accent2: toHex(fixContrast(accent2Raw, bg)),
    muted: toHex(hslToRgb(bgHsl.h, 0.05, 0.62)),
  };
}

async function extractFonts(page: Page) {
  const js = `(function(){
    function first(el){ var ff = getComputedStyle(el || document.body).fontFamily || ''; return ff.split(',')[0].replace(/["']/g, '').trim(); }
    return {
      heading: first(document.querySelector('h1, h2')),
      body: first(document.querySelector('p'))
    };
  })()`;
  return (await page.evaluate(js)) as { heading: string; body: string };
}

async function downloadAssets(context: BrowserContext, raw: RawSite, assetsDir: string) {
  const save = async (url: string, base: string) => {
    if (!url || url.startsWith("data:")) return undefined;
    try {
      const res = await context.request.get(url, { timeout: 10_000 });
      if (!res.ok()) return undefined;
      const type = res.headers()["content-type"] || "";
      const ext = type.includes("svg") ? "svg" : type.includes("png") ? "png" : type.includes("gif") ? "gif" : type.includes("webp") ? "webp" : "jpg";
      const p = path.join(assetsDir, `${base}.${ext}`);
      fs.writeFileSync(p, await res.body());
      return p;
    } catch {
      return undefined;
    }
  };

  const abs = (u: string) => {
    try {
      return new URL(u, raw.finalUrl).href;
    } catch {
      return "";
    }
  };

  // logo：favicon → header 内 img → og:image 兜底
  const js = `(function(){
    var base = ${JSON.stringify(raw.finalUrl)};
    function abs(u){ try { return new URL(u, base).href; } catch(e) { return ''; } }
    var favs = Array.prototype.slice.call(document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')).map(function(l){
      var sizes = l.getAttribute('sizes') || '16';
      return { href: abs(l.getAttribute('href') || ''), size: parseInt(sizes.split('x')[0], 10) || 16 };
    }).filter(function(f){ return f.href; }).sort(function(a,b){ return b.size - a.size; });
    var headerImg = document.querySelector('header img, nav img');
    return favs.length ? favs[0].href : (headerImg ? abs(headerImg.getAttribute('src') || '') : '');
  })()`;

  let logoUrl = "";
  const logoPage = await context.newPage();
  try {
    logoUrl = ((await logoPage.evaluate(js)) as string) || "";
  } catch { /* ignore */ }
  await logoPage.close();

  raw.logoPath =
    (await save(logoUrl, "logo")) ??
    (await save(abs(raw.ogImage), "logo")) ??
    undefined;

  // hero 图：渲染面积最大的内容图
  const heroImg = raw.images.find((i) => i.area > 300 * 200);
  raw.heroImagePath = heroImg ? ((await save(abs(heroImg.src), "hero")) ?? undefined) : undefined;
}

/** 用页面 canvas 把 PNG 缩到 ≤1024 宽的 JPEG（无原生依赖）。 */
async function compressShots(page: Page, shotsDir: string) {
  const out: Array<{ label: string; dataUrl: string }> = [];
  for (const name of ["hero", "feature", "cta"] as const) {
    const p = path.join(shotsDir, `${name}.png`);
    if (!fs.existsSync(p)) continue;
    try {
      await page.goto(pathToFileURL(p).href, { waitUntil: "load", timeout: 10_000 });
      const js = `(function(){
        var img = document.querySelector('img');
        if (!img) return '';
        var scale = Math.min(1, 1024 / img.naturalWidth);
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.8);
      })()`;
      const dataUrl = ((await page.evaluate(js)) as string) || "";
      if (!dataUrl) continue;
      out.push({ label: name, dataUrl });
      fs.writeFileSync(path.join(shotsDir, `${name}.jpg`), Buffer.from(dataUrl.split(",")[1], "base64"));
    } catch {
      // 单张压缩失败不影响其余
    }
  }
  return out;
}

/** 抓取失败降级：fetch HTML 解析公开元信息。 */
async function fetchFallback(url: string): Promise<RawSite> {
  const res = await fetch(url, {
    headers: { "User-Agent": DESKTOP_UA, Accept: "text/html" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`degraded fetch also failed: HTTP ${res.status}`);
  const html = (await res.text()).slice(0, 500_000);

  const pick = (re: RegExp) => html.match(re)?.[1]?.trim() || "";
  const decode = (s: string) =>
    s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

  const title = decode(pick(/<title[^>]*>([\s\S]*?)<\/title>/i).replace(/\s+/g, " "));
  const description =
    decode(pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i) ||
      pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i));
  const ogImage = pick(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i);

  if (CHALLENGE_RE.test(`${title} ${description}`)) {
    throw new Error("site blocked automated access (block page in fetched HTML)");
  }

  return {
    url,
    finalUrl: res.url || url,
    title,
    description,
    ogImage,
    headings: [],
    buttons: [],
    text: decode(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
    ).slice(0, 3000),
    images: [],
    palette: { bg: "#0a0a0e", fg: "#fafafa", accent: "#64748b", accent2: "#94a3b8", muted: "#71717a" },
    fonts: { heading: "", body: "" },
    screenshots: { hero: "", feature: "", cta: "" },
    degraded: true,
  };
}
