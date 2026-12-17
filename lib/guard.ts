/** URL 入口校验：只允许 http/https，拒绝回环与私网地址，防 SSRF。 */

function parseV4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts;
}

function isPrivateV4(parts: number[]): boolean {
  const [a, b] = parts;
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0 || a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: string };

export function checkUrl(input: string): UrlCheck {
  const raw = (input || "").trim();
  if (!raw) return { ok: false, reason: "请输入一个网站 URL" };

  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return { ok: false, reason: "URL 格式不正确" };
  }

  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: "只支持 http/https 协议" };
  }

  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) {
    return { ok: false, reason: "不允许抓取本机地址" };
  }
  if (host === "" || host === "::1" || host === "0.0.0.0") {
    return { ok: false, reason: "不允许抓取回环地址" };
  }
  if (host.includes(":")) {
    // 其余 IPv6 一律拒绝，避免绕过私网判断
    return { ok: false, reason: "暂不支持 IPv6 目标" };
  }

  const v4 = parseV4(host);
  if (v4 && isPrivateV4(v4)) {
    return { ok: false, reason: "不允许抓取内网地址" };
  }
  if (!host.includes(".")) {
    return { ok: false, reason: "请输入完整域名，例如 example.com" };
  }

  // 丢弃 hash，统一小写主机名用于幂等判断
  u.hash = "";
  return { ok: true, url: u.toString() };
}
