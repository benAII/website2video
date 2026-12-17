import React from "react";
import { AbsoluteFill } from "remotion";
import type { SceneProps } from "./Hook";
import { Headline, Subline } from "./Hook";
import { rgba } from "../theme";

/** type-only / ui-mock：无截图时的类型化版式（degraded 路径的主视觉）。 */
export function TypeOnly({ theme, scene }: SceneProps) {
  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(1200px 800px at 70% 25%, ${rgba(theme.colors.accent, 0.1)} 0%, transparent 70%)`,
        }}
      />
      <AbsoluteFill style={{ justifyContent: "center", padding: `0 ${theme.safe.x}px` }}>
        <div style={{ maxWidth: 1500 }}>
          <Headline theme={theme} text={scene.headline} size={theme.type.headline(scene.headline)} />
          {scene.subline ? (
            <div style={{ marginTop: 28 }}>
              <Subline theme={theme} text={scene.subline} delay={10} />
            </div>
          ) : null}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
