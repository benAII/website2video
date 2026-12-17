import React from "react";
import { AbsoluteFill, Audio, Sequence } from "remotion";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/playfair-display/700.css";
import type { SiteProfile, VideoScript } from "../lib/schemas";
import { buildTheme } from "./theme";
import { Hook, type SceneProps } from "./scenes/Hook";
import { Value } from "./scenes/Value";
import { Proof } from "./scenes/Proof";
import { Feature } from "./scenes/Feature";
import { Cta } from "./scenes/Cta";
import { TypeOnly } from "./scenes/TypeOnly";

export type LaunchVideoProps = {
  profile: SiteProfile;
  script: VideoScript;
  /** 处理后的音频文件路径（file:// URL） */
  audioSrc?: string;
  /** logo 文件路径（file:// URL） */
  logoSrc?: string;
  /** 截图像素尺寸（deviceScaleFactor=2 → 3840×2160） */
  shotSize: { width: number; height: number };
};

const SHOT_SIZE = { width: 3840, height: 2160 };

function sceneToShot(
  kind: string,
  screenshots: { hero: string; feature: string; cta: string }
): string | undefined {
  const preferred =
    kind === "hook" ? screenshots.hero : kind === "proof" ? screenshots.cta : screenshots.feature;
  return preferred || screenshots.hero || screenshots.feature || screenshots.cta || undefined;
}

export function LaunchVideo({ profile, script, audioSrc, logoSrc }: LaunchVideoProps) {
  const theme = buildTheme(profile);
  const fps = 30;

  const baseProps = {
    theme,
    iw: SHOT_SIZE.width,
    ih: SHOT_SIZE.height,
  };

  return (
    <AbsoluteFill style={{ backgroundColor: theme.colors.bg }}>
      {script.scenes.map((scene) => {
        const durationInFrames = Math.max(1, Math.round((scene.endSec - scene.startSec) * fps));
        const shotSrc = sceneToShot(scene.kind, profile.screenshots);
        const props: SceneProps = { ...baseProps, scene, shotSrc, durationInFrames };
        const from = Math.round(scene.startSec * fps);

        return (
          <Sequence key={scene.id} from={from} durationInFrames={durationInFrames} name={scene.id}>
            {scene.kind === "hook" ? (
              <Hook {...props} />
            ) : scene.kind === "value" ? (
              <Value {...props} />
            ) : scene.kind === "proof" ? (
              <Proof {...props} profile={profile} />
            ) : scene.kind === "feature" ? (
              <Feature {...props} />
            ) : scene.kind === "cta" ? (
              <Cta {...props} profile={profile} logoSrc={logoSrc} />
            ) : (
              <TypeOnly {...props} />
            )}
          </Sequence>
        );
      })}
      {audioSrc ? <Audio src={audioSrc} /> : null}
    </AbsoluteFill>
  );
}
