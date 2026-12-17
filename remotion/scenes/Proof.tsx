import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import type { SceneProps } from "./Hook";
import { Headline } from "./Hook";
import { SceneImage } from "../components/SceneImage";
import { cardShadow } from "../motion";
import { rgba, type Theme } from "../theme";
import type { SiteProfile } from "../../lib/schemas";

export type ProofProps = SceneProps & {
  profile: SiteProfile;
};

/** Proof：数字跃迁；无真实数字时退化为截图局部聚焦 + 高亮框。 */
export function Proof({ theme, scene, shotSrc, iw, ih, durationInFrames, profile }: ProofProps) {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(1, durationInFrames);
  const stat = profile.proofPoints[0];
  const numMatch = stat?.match(/[\d,.]+/);

  if (stat && numMatch) {
    return (
      <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
        {/* 背景装饰：accent 色柔光 */}
        <AbsoluteFill
          style={{
            background: `radial-gradient(1200px 800px at 75% 30%, ${rgba(theme.colors.accent, 0.12)} 0%, transparent 70%)`,
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: `${theme.safe.y}px ${theme.safe.x}px`,
          }}
        >
          <div style={{ fontFamily: theme.fonts.body, fontSize: theme.type.label, color: theme.colors.accent, letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 24 }}>
            {scene.subline ?? profile.name}
          </div>
          <div
            style={{
              fontFamily: theme.fonts.heading,
              fontSize: 220,
              fontWeight: 700,
              color: theme.colors.fg,
              letterSpacing: "-0.03em",
              lineHeight: 1,
            }}
          >
            {countUp(numMatch[0], frame)}
          </div>
          <div style={{ marginTop: 32 }}>
            <Headline theme={theme} text={scene.headline} size={64} />
          </div>
        </div>
      </AbsoluteFill>
    );
  }

  // 无数字：截图局部聚焦 + 高亮框
  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg, padding: theme.safe.y, paddingLeft: theme.safe.x, paddingRight: theme.safe.x }}>
      <div style={{ marginBottom: 32 }}>
        <Headline theme={theme} text={scene.headline} size={theme.type.headline(scene.headline)} />
      </div>
      <div style={{ position: "relative" }}>
        {shotSrc ? (
          <>
            <SceneImage
              src={shotSrc}
              iw={iw}
              ih={ih}
              width={1728}
              height={740}
              focus={scene.focus}
              zoom={1.75}
              progress={progress}
              radius={theme.radius}
              borderColor={theme.colors.border}
              shadow={cardShadow(rgba("#000000", 0.5))}
            />
            <HighlightBox theme={theme} focus={scene.focus} />
          </>
        ) : (
          <div
            style={{
              width: 1728,
              height: 740,
              borderRadius: theme.radius,
              border: `1px solid ${theme.colors.border}`,
              backgroundColor: theme.colors.surface,
            }}
          />
        )}
      </div>
    </AbsoluteFill>
  );
}

/** 数字跃迁：从目标值 55% 起跳，避免场景首帧出现刺眼的 "0"。 */
function countUp(stat: string, frame: number): string {
  const m = stat.match(/[\d,.]+/);
  if (!m) return stat;
  const target = parseFloat(m[0].replace(/,/g, ""));
  if (!isFinite(target)) return stat;
  const progress = interpolate(frame, [0, 24], [0.55, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const eased = 1 - Math.pow(1 - progress, 3);
  const current = target * eased;
  const decimals = m[0].includes(".") ? m[0].split(".")[1].length : 0;
  return current.toLocaleString("en-US", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
}

/** 高亮框：框住 focus 点周围的 UI 元素，accent 色细描边 + 微光。 */
function HighlightBox({ theme, focus }: { theme: Theme; focus?: { x: number; y: number } }) {
  const fx = (focus?.x ?? 0.5) * 1728;
  const fy = (focus?.y ?? 0.5) * 740;
  const w = 420, h = 200;
  return (
    <div
      style={{
        position: "absolute",
        left: Math.max(12, Math.min(1728 - w - 12, fx - w / 2)),
        top: Math.max(12, Math.min(740 - h - 12, fy - h / 2)),
        width: w,
        height: h,
        borderRadius: 16,
        border: `3px solid ${theme.colors.accent2}`,
        boxShadow: `0 0 40px ${rgba(theme.colors.accent2, 0.35)}`,
      }}
    />
  );
}
