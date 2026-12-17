import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Scene } from "../../lib/schemas";
import type { Theme } from "../theme";
import { rgba } from "../theme";
import { SceneImage } from "../components/SceneImage";

export type SceneProps = {
  theme: Theme;
  scene: Scene;
  shotSrc?: string;
  iw: number;
  ih: number;
  durationInFrames: number;
};

/** 标题入场（纯函数）：opacity + translateY(12px)，逐词错落。
 *  刻意不用 filter: blur —— 每帧对文字做模糊会显著拖慢渲染。 */
export function wordEntry(frame: number, delay: number, fps: number): React.CSSProperties {
  const t = spring({ frame: frame - delay, fps, config: { damping: 200, mass: 0.6 }, durationInFrames: 10 });
  return {
    opacity: t,
    transform: `translateY(${(1 - t) * 12}px)`,
  };
}

export function Headline({
  theme,
  text,
  size,
  color,
  style,
  delay = 0,
}: {
  theme: Theme;
  text: string;
  size: number;
  color?: string;
  style?: React.CSSProperties;
  delay?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div
      style={{
        fontFamily: theme.fonts.heading,
        fontSize: size,
        fontWeight: 700,
        lineHeight: theme.lineHeights.headline,
        color: color ?? theme.colors.fg,
        letterSpacing: "-0.02em",
        ...wordEntry(frame, delay, fps),
        ...style,
      }}
    >
      {text}
    </div>
  );
}

export function Subline({
  theme,
  text,
  delay = 6,
  color,
  size = 34,
}: {
  theme: Theme;
  text: string;
  delay?: number;
  color?: string;
  size?: number;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return (
    <div
      style={{
        fontFamily: theme.fonts.body,
        fontSize: size,
        lineHeight: theme.lineHeights.body,
        color: color ?? theme.colors.muted,
        fontWeight: 400,
        ...wordEntry(frame, delay, fps),
      }}
    >
      {text}
    </div>
  );
}

/** Hook：大字 + 全出血截图微推 + 60% 黑渐变蒙版。 */
export function Hook({ theme, scene, shotSrc, iw, ih, durationInFrames }: SceneProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = frame / Math.max(1, durationInFrames);
  const cjk = !/\s/.test(scene.headline.trim());
  const parts = cjk ? [scene.headline] : scene.headline.trim().split(/\s+/).slice(0, 8);
  const wordSize = parts.length === 1 ? theme.type.headline(scene.headline) : 104;

  return (
    <AbsoluteFill>
      {shotSrc ? (
        <>
          <SceneImage
            src={shotSrc}
            iw={iw}
            ih={ih}
            width={1920}
            height={1080}
            focus={scene.focus}
            zoom={1.12}
            progress={progress}
            radius={0}
          />
          {/* 上半部保留界面可信度，文字区压到接近实色，避免与站点原文标题抢读 */}
          <AbsoluteFill
            style={{
              background: `linear-gradient(180deg, ${rgba(theme.colors.bg, 0.18)} 0%, ${rgba(theme.colors.bg, 0.4)} 42%, ${rgba(theme.colors.bg, 0.93)} 64%, ${rgba(theme.colors.bg, 0.97)} 100%)`,
            }}
          />
        </>
      ) : (
        <AbsoluteFill style={{ backgroundColor: theme.colors.bg }} />
      )}
      <AbsoluteFill style={{ justifyContent: "flex-end", padding: `${theme.safe.y + 40}px ${theme.safe.x}px` }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0 18px", maxWidth: 1560 }}>
          {parts.map((w, i) => (
            <span
              key={i}
              style={{
                display: "inline-block",
                fontFamily: theme.fonts.heading,
                fontSize: wordSize,
                fontWeight: 700,
                lineHeight: 1.12,
                color: theme.colors.fg,
                letterSpacing: "-0.02em",
                ...wordEntry(frame, 4 + i * 2, fps),
              }}
            >
              {w}
            </span>
          ))}
        </div>
        {scene.subline ? (
          <div style={{ marginTop: 18 }}>
            <Subline theme={theme} text={scene.subline} delay={10 + parts.length * 2} color={rgba(theme.colors.fg, 0.82)} />
          </div>
        ) : null}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
