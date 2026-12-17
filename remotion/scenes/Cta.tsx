import React from "react";
import { AbsoluteFill, Img, useCurrentFrame, useVideoConfig } from "remotion";
import type { SceneProps } from "./Hook";
import { Subline, wordEntry } from "./Hook";
import { rgba } from "../theme";
import type { SiteProfile } from "../../lib/schemas";

export type CtaProps = SceneProps & {
  profile: SiteProfile;
  logoSrc?: string;
};

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Cta：logo lockup + 域名 + 一句 CTA，画面略压暗便于截封面。停留 ≥2s 由脚本侧保证。 */
export function Cta({ theme, scene, profile, logoSrc }: CtaProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <AbsoluteFill style={{ backgroundColor: rgba(theme.colors.bg, 0.96) }}>
      {/* 极淡的 accent 辉光，压暗画面 */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(1400px 900px at 50% 45%, ${rgba(theme.colors.accent, 0.1)} 0%, transparent 65%)`,
        }}
      />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 40 }}>
          {logoSrc ? (
            <Img
              src={logoSrc}
              style={{
                height: 120,
                objectFit: "contain",
                ...wordEntry(frame, 0, fps),
              }}
            />
          ) : (
            <div
              style={{
                fontFamily: theme.fonts.heading,
                fontSize: 88,
                fontWeight: 700,
                color: theme.colors.fg,
                letterSpacing: "-0.02em",
                ...wordEntry(frame, 0, fps),
              }}
            >
              {profile.name}
            </div>
          )}
          <div
            style={{
              fontFamily: theme.fonts.body,
              fontSize: 56,
              fontWeight: 600,
              color: theme.colors.accent,
              letterSpacing: "-0.01em",
              ...wordEntry(frame, 8, fps),
            }}
          >
            {domainOf(profile.finalUrl)}
          </div>
          <div>
            <Subline theme={theme} text={scene.headline} delay={16} size={40} color={theme.colors.fg} />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
