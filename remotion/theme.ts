import type { SiteProfile } from "../lib/schemas";

// ---------- 颜色工具 ----------

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = hex.replace("#", "");
  const s = m.length === 3 ? m.split("").map((c) => c + c).join("") : m;
  return {
    r: parseInt(s.slice(0, 2), 16),
    g: parseInt(s.slice(2, 4), 16),
    b: parseInt(s.slice(4, 6), 16),
  };
}

export function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function mix(a: string, b: string, t: number): string {
  const ca = hexToRgb(a), cb = hexToRgb(b);
  const f = (x: number, y: number) => Math.round(x + (y - x) * t);
  return (
    "#" +
    [f(ca.r, cb.r), f(ca.g, cb.g), f(ca.b, cb.b)]
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
      .join("")
  );
}

// ---------- 主题 ----------

/**
 * 站点字体 → 内置两款字体之一。渲染期不加载站点字体（远程字体易失败）。
 * 衬线特征的标题字体（消费/编辑类品牌）→ Playfair Display；其余（B2B/SaaS）→ Inter。
 */
const SERIF_HINTS =
  /georgia|times|serif|playfair|ivy|freight|sectra|canela|tiempos|didot|garamond|baskerville|geograph/i;

export type Theme = ReturnType<typeof buildTheme>;

export function buildTheme(profile: SiteProfile) {
  const serif = SERIF_HINTS.test(profile.fonts.heading || "");
  return {
    colors: {
      bg: profile.palette.bg,
      surface: mix(profile.palette.bg, profile.palette.fg, 0.06),
      fg: profile.palette.fg,
      accent: profile.palette.accent,
      accent2: profile.palette.accent2,
      muted: profile.palette.muted,
      border: rgba(profile.palette.fg, 0.14),
      overlay: rgba(profile.palette.bg, 0.6),
    },
    fonts: {
      heading: serif ? "Playfair Display" : "Inter",
      body: "Inter",
    },
    // 安全区与栅格（1920×1080）
    safe: { x: 96, y: 72 },
    grid: 12,
    radius: 24,
    type: {
      headline: headlineSize,
      h2: 64,
      body: 34,
      label: 28,
      domain: 40,
    },
    lineHeights: {
      headline: 1.12,
      body: 1.45,
    },
  };
}

/** 标题字号级联：长标题自动降档，保证 ≥72px 且不溢出。 */
export function headlineSize(text: string): number {
  const len = text.length;
  if (len <= 14) return 96;
  if (len <= 22) return 88;
  if (len <= 32) return 80;
  return 72;
}
