import React from "react";
import { Img } from "remotion";
import { kenBurns } from "../motion";

type Props = {
  src: string;
  /** 原始像素尺寸（截图为 3840×2160 @2x） */
  iw: number;
  ih: number;
  /** 容器尺寸 */
  width: number;
  height: number;
  focus?: { x: number; y: number; scale?: number };
  /** 相对 cover 的放大倍数，≥1；<1 会露出黑边，程序侧已约束 */
  zoom?: number;
  /** 0–1 的场景进度，驱动 Ken Burns */
  progress: number;
  radius?: number;
  borderColor?: string;
  shadow?: string;
  className?: string;
};

/**
 * 截图卡：object-fit cover + focus 点居中裁剪 + Ken Burns 缓推。
 * 只允许放大局部（zoom ≥ 1），避免整页直塞导致文字发糊。
 */
export function SceneImage({
  src,
  iw,
  ih,
  width,
  height,
  focus,
  zoom = 1.25,
  progress,
  radius = 24,
  borderColor,
  shadow,
}: Props) {
  const kb = kenBurns(progress, focus);
  const cover = Math.max(width / iw, height / ih);
  const s = cover * Math.max(1, zoom ?? 1) * kb.scale;
  const fx = focus?.x ?? 0.5;
  const fy = focus?.y ?? 0.5;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const tx = iw * s > width ? clamp(-(fx * iw * s - width / 2), width - iw * s, 0) : (width - iw * s) / 2;
  const ty = ih * s > height ? clamp(-(fy * ih * s - height / 2), height - ih * s, 0) : (height - ih * s) / 2;

  return (
    <div
      style={{
        position: "relative",
        width,
        height,
        borderRadius: radius,
        overflow: "hidden",
        border: borderColor ? `1px solid ${borderColor}` : undefined,
        boxShadow: shadow,
        backgroundColor: "#0b0b0f",
      }}
    >
      <Img
        src={src}
        style={{
          position: "absolute",
          width: iw * s,
          height: ih * s,
          left: tx,
          top: ty,
        }}
      />
    </div>
  );
}
