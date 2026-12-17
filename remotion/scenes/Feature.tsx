import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import type { SceneProps } from "./Hook";
import { Headline, Subline } from "./Hook";
import { SceneImage } from "../components/SceneImage";
import { cardShadow } from "../motion";
import { rgba } from "../theme";

/** Feature：通栏截图横移（pan）+ 顶部标题条。 */
export function Feature({ theme, scene, shotSrc, iw, ih, durationInFrames }: SceneProps) {
  const frame = useCurrentFrame();
  const progress = frame / Math.max(1, durationInFrames);

  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg, padding: theme.safe.y, paddingLeft: theme.safe.x, paddingRight: theme.safe.x }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 36 }}>
        <Headline theme={theme} text={scene.headline} size={64} />
        {scene.subline ? <Subline theme={theme} text={scene.subline} delay={8} size={30} /> : null}
      </div>
      {shotSrc ? (
        <SceneImage
          src={shotSrc}
          iw={iw}
          ih={ih}
          width={1728}
          height={820}
          focus={scene.focus}
          zoom={1.3}
          progress={progress}
          radius={theme.radius}
          borderColor={theme.colors.border}
          shadow={cardShadow(rgba("#000000", 0.5))}
        />
      ) : (
        <div
          style={{
            width: 1728,
            height: 820,
            borderRadius: theme.radius,
            border: `1px solid ${theme.colors.border}`,
            backgroundColor: theme.colors.surface,
          }}
        />
      )}
    </AbsoluteFill>
  );
}
