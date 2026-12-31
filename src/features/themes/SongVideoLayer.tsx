import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invokeCommand, isTauriRuntime } from "../../shared/ipc";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { usePlayerStore } from "../player/playerStore";
import { useUiStore } from "../player/uiStore";
import { cacheSongVideo, getCachedSongVideo, supportsSongVideo } from "./songVideo";
import { useActiveTheme } from "./themeStore";

interface ActiveVideo {
  url: string;
  trackId: string;
}

function isPlayableUrl(value: unknown): value is string {
  return typeof value === "string" && (value.startsWith("https://") || value.startsWith("http://127.0.0.1:"));
}

/**
 * Видеоряд текущей песни поверх пользовательских обоев.
 * Для роликов YouTube (включая версию, найденную для трека Spotify) и локальных песен
 * с видеофайлом-соседом фоном становится само видео. Если видео нет, не загрузилось
 * или воспроизведение стоит на паузе, остаётся выбранный фон; в мини-плеере правило то же.
 * Видео всегда без звука и синхронизировано с позицией трека.
 */
export function SongVideoLayer() {
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const windowHidden = useUiStore((s) => s.windowHidden);
  const gameActive = useUiStore((s) => s.gameActive);
  const miniMode = useUiStore((s) => s.miniMode);
  const reducedMotion = useReducedMotion();
  const theme = useActiveTheme();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [active, setActive] = useState<ActiveVideo | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [readyUrl, setReadyUrl] = useState<string | null>(null);

  // Ищем видеоряд при смене трека: YouTube — через yt-dlp, локальные — видеофайл рядом с аудио.
  useEffect(() => {
    let cancelled = false;
    setReadyUrl(null);
    setFailedUrl(null);

    if (!current || !supportsSongVideo(current)) {
      setActive(null);
      return;
    }
    const cached = getCachedSongVideo(current);
    if (cached !== undefined) {
      setActive(cached ? { url: cached, trackId: current.id } : null);
      return;
    }
    setActive(null);
    if (!isTauriRuntime()) {
      cacheSongVideo(current, null);
      return;
    }

    const requested = current;
    void invokeCommand<string | null>("resolve_background_video", { track: requested })
      .then((url) => {
        const valid = isPlayableUrl(url) ? url : null;
        cacheSongVideo(requested, valid);
        if (!cancelled) setActive(valid ? { url: valid, trackId: requested.id } : null);
      })
      .catch(() => {
        cacheSongVideo(requested, null);
        if (!cancelled) setActive(null);
      });
    return () => {
      cancelled = true;
    };
  }, [current]);

  const hidden = windowHidden || gameActive;
  const unavailable = Boolean(active && failedUrl === active.url);
  const show = Boolean(active && active.trackId === current?.id && !hidden && !reducedMotion && !unavailable);
  const videoUrl = active?.url ?? null;

  // После возврата окна из фона/режима «Игра» ждём свежий кадр, а не показываем старый.
  useEffect(() => {
    if (!show) setReadyUrl(null);
  }, [show]);

  // Плавное воспроизведение/пауза синхронно с аудио.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !show) return;
    if (!isPlaying) {
      video.pause();
      return;
    }
    const syncAndPlay = () => {
      if (videoRef.current !== video) return;
      const target = usePlayerStore.getState().positionMs / 1000;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        if (target >= video.duration - 0.25) return;
        if (Math.abs(video.currentTime - target) > 1.25) {
          try {
            video.currentTime = target;
          } catch {
            /* поток ещё не готов к перемотке */
          }
        }
      }
      void video.play().catch(() => undefined);
    };
    syncAndPlay();
    if (video.readyState < 2) video.addEventListener("canplay", syncAndPlay);
    return () => video.removeEventListener("canplay", syncAndPlay);
  }, [isPlaying, show, videoUrl]);

  // Догоняем звук при перемотке и переходе на следующую часть очереди.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !show || !Number.isFinite(video.duration) || video.duration <= 0) return;
    const target = positionMs / 1000;
    if (target < 0 || target >= video.duration - 0.25) return;
    if (Math.abs(video.currentTime - target) <= 1.25) return;
    try {
      video.currentTime = target;
      if (isPlaying && video.paused) void video.play().catch(() => undefined);
    } catch {
      /* some streams are not seekable yet */
    }
  }, [positionMs, show, isPlaying, videoUrl]);

  if (!show || !active) return null;

  const style = {
    "--wallpaper-dim": String(Math.min(0.85, Math.max(0, theme.wallpaper.dim / 100))),
    "--wallpaper-blur": `${Math.min(24, Math.max(0, theme.wallpaper.blur))}px`,
  } as CSSProperties;

  return (
    <div
      className={`song-video-layer ${miniMode ? "song-video-layer--mini" : ""} ${
        readyUrl === active.url ? "is-ready" : ""
      }`}
      style={style}
      aria-hidden="true"
      data-song-video=""
    >
      <div className="song-video-layer__visual">
        <video
          key={active.url}
          ref={videoRef}
          className="song-video-layer__media"
          src={active.url}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          tabIndex={-1}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            const target = usePlayerStore.getState().positionMs / 1000;
            if (!Number.isFinite(video.duration) || video.duration <= 0) return;
            const clamped = Math.min(Math.max(0, target), Math.max(0, video.duration - 0.25));
            if (Math.abs(video.currentTime - clamped) > 0.25) {
              try {
                video.currentTime = clamped;
              } catch {
                /* поток ещё не готов к перемотке */
              }
            }
          }}
          onLoadedData={() => setReadyUrl(active.url)}
          onCanPlay={() => setReadyUrl(active.url)}
          onError={() => {
            setReadyUrl(null);
            setFailedUrl(active.url);
          }}
        />
      </div>
      <div className="song-video-layer__scrim" />
    </div>
  );
}
