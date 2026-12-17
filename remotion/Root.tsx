import React from "react";
import { Composition } from "remotion";
import { LaunchVideo, type LaunchVideoProps } from "./LaunchVideo";
import type { VideoScript } from "../lib/schemas";

const defaultProps: LaunchVideoProps = {
  profile: {
    url: "https://example.com",
    finalUrl: "https://example.com",
    name: "Example",
    tagline: "",
    description: "",
    category: "",
    audience: "",
    valueProp: "",
    headings: [],
    benefits: [],
    proofPoints: [],
    ctas: [],
    palette: { bg: "#0a0a0e", fg: "#fafafa", accent: "#64748b", accent2: "#94a3b8", muted: "#71717a" },
    fonts: { heading: "", body: "" },
    screenshots: { hero: "", feature: "", cta: "" },
  },
  script: {
    durationSec: 24,
    tone: "confident",
    musicMood: "uplifting",
    scenes: [
      { id: "s1", kind: "hook", visual: "screenshot-zoom", startSec: 0, endSec: 6, headline: "Your product deserves a launch", transition: "cut" },
      { id: "s2", kind: "value", visual: "screenshot-pan", startSec: 6, endSec: 12, headline: "Ship faster with less", subline: "Built for modern teams", transition: "cut" },
      { id: "s3", kind: "proof", visual: "stat", startSec: 12, endSec: 18, headline: "Trusted in production", transition: "cut" },
      { id: "s4", kind: "cta", visual: "logo-lockup", startSec: 18, endSec: 24, headline: "Start free today", transition: "cut" },
    ],
  } satisfies VideoScript,
  shotSize: { width: 3840, height: 2160 },
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="LaunchVideo"
      component={LaunchVideo}
      durationInFrames={Math.round(defaultProps.script.durationSec * 30)}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => ({
        durationInFrames: Math.max(1, Math.round(props.script.durationSec * 30)),
      })}
    />
  );
};
