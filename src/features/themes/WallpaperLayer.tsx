import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { resolveAssetUrl, youtubeEmbedUrl, youtubeThumbUrl } from "../../shared/media";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { useUiStore } from "../player/uiStore";
import { useAppInfoStore } from "../settings/appInfoStore";
import { useActiveTheme } from "./themeStore";

function looksLikeGif(url: string): boolean {
  const clean = url.split(/[?#]/)[0] ?? "";
  return /\.gif$/i.test(clean);
}

/**
 * Слой пользовательских обоев: встроенные анимированные пресеты, изображения и GIF,
 * локальные или сетевые видео, а также ролик YouTube на заднем плане.
 * Когда окно скрыто или активен режим «Игра», слой полностью выгружается, чтобы
 * не расходовать CPU/GPU и не проигрывать видео в фоне.
 */
export function WallpaperLayer() {
  const theme = useActiveTheme();
  const mediaPort = useAppInfoStore((s) => s.info?.mediaPort ?? null);
  const windowHidden = useUiStore((s) => s.windowHidden);
  const gameActive = useUiStore((s) => s.gameActive);
  const miniMode = useUiStore((s) => s.miniMode);
  const reducedMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const wallpaper = theme.wallpaper;
  const paused = windowHidden || gameActive;
  const kind = wallpaper.kind;

  // В мини-режиме оставляем обои, но приглушаем и не запускаем видео/YouTube ради экономии ресурсов:
  // локальное видео показываем статичным первым кадром, ролик YouTube — обложкой.
  const lightweight = miniMode;
  const active = kind !== "none" && !paused;

  useEffect(() => {
    if (!active || lightweight || reducedMotion || kind !== "video") return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = true;
    const play = () => {
      void video.play().catch(() => undefined);
    };
    if (video.readyState >= 2) play();
    else video.addEventListener("loadeddata", play, { once: true });
    return () => video.removeEventListener("loadeddata", play);
  }, [active, lightweight, reducedMotion, kind, wallpaper.url]);

  if (!active) return null;

  const style = {
    "--wallpaper-dim": String(Math.min(0.85, Math.max(0, wallpaper.dim / 100))),
    "--wallpaper-blur": `${Math.min(24, Math.max(0, wallpaper.blur))}px`,
    "--wallpaper-fit": wallpaper.fit,
  } as CSSProperties;

  let content: ReactNode = null;

  if (kind === "preset") {
    content = (
      <div
        className={`wallpaper-layer__preset wallpaper-layer__preset--${wallpaper.url} ${
          reducedMotion || lightweight ? "is-static" : ""
        }`}
        data-preset={wallpaper.url}
      />
    );
  } else if (kind === "youtube") {
    const embed = youtubeEmbedUrl(wallpaper.url);
    const thumb = youtubeThumbUrl(wallpaper.url);
    if (reducedMotion || lightweight) {
      content = thumb ? (
        <img className="wallpaper-layer__media" src={thumb} alt="" draggable={false} />
      ) : (
        <div className="wallpaper-layer__preset wallpaper-layer__preset--aurora is-static" />
      );
    } else if (embed) {
      content = (
        <iframe
          className="wallpaper-layer__youtube"
          src={embed}
          title="Фоновое видео YouTube"
          allow="autoplay; encrypted-media; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          tabIndex={-1}
          aria-hidden="true"
        />
      );
    }
  } else {
    const resolved = resolveAssetUrl(wallpaper.url, mediaPort);
    if (!resolved) {
      content = <div className="wallpaper-layer__preset wallpaper-layer__preset--nebula is-static" />;
    } else if (kind === "image") {
      if (reducedMotion && looksLikeGif(resolved)) {
        content = <div className="wallpaper-layer__preset wallpaper-layer__preset--aurora is-static" />;
      } else {
        content = <img className="wallpaper-layer__media" src={resolved} alt="" draggable={false} />;
      }
    } else if (kind === "video") {
      if (reducedMotion || lightweight) {
        content = (
          <video
            className="wallpaper-layer__media"
            src={resolved}
            muted
            playsInline
            preload="auto"
            disablePictureInPicture
          />
        );
      } else {
        content = (
          <video
            ref={videoRef}
            className="wallpaper-layer__media"
            src={resolved}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            disablePictureInPicture
          />
        );
      }
    }
  }

  if (!content) return null;

  return (
    <div className={`wallpaper-layer ${lightweight ? "wallpaper-layer--mini" : ""}`} style={style} aria-hidden="true">
      <div className={`wallpaper-layer__visual ${kind === "youtube" ? "wallpaper-layer__visual--youtube" : ""}`}>
        {content}
      </div>
      <div className="wallpaper-layer__scrim" />
    </div>
  );
}
