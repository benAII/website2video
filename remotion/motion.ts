import { interpolate } from "remotion";

/** 帧纯函数：同样的输入永远得到同样的输出。禁止 Math.random / Date.now。 */

export function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

/** 标题错落入场：第 i 个元素相对场景开始的延迟帧数。 */
export function stagger(i: number, per = 3, base = 4): number {
  return base + i * per;
}

/** 通用淡入淡出不透明度。 */
export function fadeInOut(frame: number, durationInFrames: number, inF = 8, outF = 12): number {
  const fadeIn = interpolate(frame, [0, inF], [0, 1], { extrapolateRight: "clamp" });
  const fadeOut = interpolate(frame, [durationInFrames - outF, durationInFrames], [1, 0], {
    extrapolateLeft: "clamp",
  });
  return Math.min(fadeIn, fadeOut);
}

/**
 * Ken Burns：scale 1.06→1.14 缓推 + 依据 focus 象限的轻微位移。
 * 返回 transform 值；裁剪由 SceneImage 的 overflow+scale+translate 完成。
 */
export function kenBurns(progress: number, focus?: { x: number; y: number }) {
  const scale = interpolate(progress, [0, 1], [1.06, 1.14], {
    extrapolateRight: "clamp",
    easing: undefined,
  });
  const fx = focus?.x ?? 0.5;
  const fy = focus?.y ?? 0.5;
  const drift = 14;
  // 焦点在左半 → 画面向右漂（把左侧内容往中间带），反之亦然；y 同理
  const x = interpolate(progress, [0, 1], [(fx - 0.5) * drift, (0.5 - fx) * drift]);
  const y = interpolate(progress, [0, 1], [(fy - 0.5) * drift * 0.6, (0.5 - fy) * drift * 0.6]);
  return { scale, x, y };
}

/** 柔和投影样式（截图卡片用）。 */
export function cardShadow(color: string): string {
  return `0 24px 80px ${color}`;
}
