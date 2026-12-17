import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import type { SceneProps } from "./Hook";
import { Headline, Subline } from "./Hook";
import { SceneImage } from "../components/SceneImage";
import { cardShadow } from "../motion";
import { rgba, type Theme } from "../theme";

/** Value：左文右图，截图卡圆角 + 细描边 + 柔和投影 + Ken Burns。 */
export function Value({ theme, scene, shotSrc, iw, ih, durationInFrames }: SceneProps) {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(1, durationInFrames);

  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
      <AbsoluteFill style={{ padding: theme.safe.y, paddingLeft: theme.safe.x, paddingRight: theme.safe.x }}>
        <div style={{ display: "flex", alignItems: "center", gap: 72, height: "100%" }}>
          <div style={{ flex: "0 0 640px" }}>
            <Headline theme={theme} text={scene.headline} size={theme.type.headline(scene.headline)} />
            {scene.subline ? (
              <div style={{ marginTop: 24 }}>
                <Subline theme={theme} text={scene.subline} delay={10} />
              </div>
            ) : null}
          </div>
          <div style={{ flex: 1, display: "flex", justifyContent: "center" }}>
            {shotSrc ? (
              <SceneImage
                src={shotSrc}
                iw={iw}
                ih={ih}
                width={880}
                height={600}
                focus={scene.focus}
                zoom={1.4}
                progress={progress}
                radius={theme.radius}
                borderColor={theme.colors.border}
                shadow={cardShadow(rgba("#000000", 0.5))}
              />
            ) : (
              <PlaceholderPanel theme={theme} width={880} height={600} />
            )}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

export function PlaceholderPanel({ theme, width, height }: { theme: Theme; width: number; height: number }) {
  return (
    <div
      style={{
        width,
        height,
        borderRadius: theme.radius,
        border: `1px solid ${theme.colors.border}`,
        backgroundColor: theme.colors.surface,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: theme.fonts.heading,
        fontSize: 56,
        fontWeight: 700,
        color: theme.colors.accent,
        letterSpacing: "-0.01em",
      }}
    >
      {""}
    </div>
  );
}
