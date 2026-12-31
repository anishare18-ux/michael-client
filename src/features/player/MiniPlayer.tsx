import { useEffect, useMemo, useState } from "react";
import { Heart, Maximize2, MicVocal, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Cover, Spinner } from "../../shared/components";
import { formatDuration } from "../../shared/format";
import { findActiveLineIndex } from "../../shared/lrc";
import { useLyrics } from "../lyrics/useLyrics";
import { useLibraryStore } from "../library/libraryStore";
import { setMiniMode, toggleMiniMode } from "./actions";
import { player } from "./controller";
import { usePlayerStore } from "./playerStore";
import { useUiStore } from "./uiStore";

/** Компактный мини-плеер: то же окно, уменьшенное бэкендом и закреплённое поверх остальных. */
export function MiniPlayer() {
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const storeDuration = usePlayerStore((s) => s.durationMs);
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const [drag, setDrag] = useState<number | null>(null);

  const { result, loading: lyricsLoading, error: lyricsError, syncedLines, plainText } = useLyrics(current);

  useEffect(() => {
    setDrag(null);
  }, [current?.id]);

  const duration = storeDuration > 0 ? storeDuration : (current?.durationMs ?? 0);
  const shownPosition = drag ?? positionMs;
  const progress = duration > 0 ? Math.min(100, (shownPosition / duration) * 100) : 0;
  const isFavorite = current ? Boolean(favoriteIds[current.id]) : false;

  const activeIndex = useMemo(() => {
    if (syncedLines.length === 0) return -1;
    return findActiveLineIndex(syncedLines, shownPosition);
  }, [syncedLines, shownPosition]);

  const currentLine = activeIndex >= 0 ? syncedLines[activeIndex] : syncedLines[0];
  const nextLine = activeIndex >= 0 ? syncedLines[activeIndex + 1] : syncedLines[1];
  const plainLines = useMemo(
    () =>
      plainText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    [plainText],
  );

  const openFullLyrics = () => {
    useUiStore.getState().setLyricsOpen(true);
    void setMiniMode(false);
  };

  let lyricsContent;
  if (!current) {
    lyricsContent = <span className="mini-player__lyrics-status">Текст песни появится при воспроизведении</span>;
  } else if (lyricsLoading) {
    lyricsContent = <span className="mini-player__lyrics-status">Ищем текст песни…</span>;
  } else if (lyricsError) {
    lyricsContent = <span className="mini-player__lyrics-status">Текст недоступен</span>;
  } else if (result?.instrumental) {
    lyricsContent = <span className="mini-player__lyrics-status">Инструментальная композиция</span>;
  } else if (syncedLines.length > 0) {
    lyricsContent = (
      <>
        <span className="mini-player__lyrics-current">{currentLine?.text || "♪"}</span>
        <span className="mini-player__lyrics-next">{nextLine ? nextLine.text : "\u00A0"}</span>
      </>
    );
  } else if (plainLines.length > 0) {
    lyricsContent = (
      <>
        <span className="mini-player__lyrics-current">{plainLines[0]}</span>
        <span className="mini-player__lyrics-next">{plainLines[1] ?? "\u00A0"}</span>
      </>
    );
  } else {
    lyricsContent = <span className="mini-player__lyrics-status">Текст песни не найден</span>;
  }

  return (
    <div className="mini-player">
      <div className="mini-player__top">
        <div className="mini-player__info" data-tauri-drag-region>
          <Cover src={current?.coverUrl} title={current?.title ?? "Michael CLIENT"} rounded="md" className="mini-player__cover" />
          <div className="mini-player__meta" data-tauri-drag-region>
            <span className="mini-player__title" data-tauri-drag-region title={current?.title ?? undefined}>
              {current ? current.title : "Ничего не играет"}
            </span>
            <span className="mini-player__artist" data-tauri-drag-region title={current?.artist ?? undefined}>
              {current ? current.artist : "Выберите трек в основном окне"}
            </span>
          </div>
        </div>

        <div className="mini-player__controls">
          {current ? (
            <button
              type="button"
              className={`icon-btn icon-btn--sm mini-player__fav ${isFavorite ? "is-favorite" : ""}`}
              onClick={() => void toggleFavorite(current)}
              aria-label={isFavorite ? "Убрать из избранного" : "Добавить в избранное"}
              aria-pressed={isFavorite}
            >
              <Heart size={15} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className="icon-btn icon-btn--sm" onClick={() => void player.previous()} aria-label="Предыдущий трек">
            <SkipBack size={18} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="play-btn play-btn--sm"
            onClick={() => void player.togglePlay()}
            aria-label={isPlaying ? "Пауза" : "Воспроизвести"}
          >
            {isLoading && !isPlaying ? (
              <Spinner size={18} />
            ) : isPlaying ? (
              <Pause size={18} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={18} fill="currentColor" aria-hidden="true" />
            )}
          </button>
          <button type="button" className="icon-btn icon-btn--sm" onClick={() => void player.next()} aria-label="Следующий трек">
            <SkipForward size={18} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm mini-player__restore"
            onClick={() => void toggleMiniMode()}
            aria-label="Вернуться в основное окно"
            title="Развернуть «Michael CLIENT»"
          >
            <Maximize2 size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mini-player__progress">
        <span className="mini-player__time">{formatDuration(shownPosition)}</span>
        <input
          type="range"
          className="slider slider--mini"
          min={0}
          max={Math.max(1, duration)}
          step={250}
          value={Math.min(shownPosition, Math.max(1, duration))}
          disabled={!current || duration <= 0}
          style={{ ["--fill" as string]: `${progress}%` }}
          onChange={(event) => setDrag(Number(event.target.value))}
          onPointerUp={(event) => {
            const value = Number((event.target as HTMLInputElement).value);
            if (duration > 0) player.seek(value);
            setDrag(null);
          }}
          onKeyUp={(event) => {
            const value = Number((event.target as HTMLInputElement).value);
            if (duration > 0) player.seek(value);
            setDrag(null);
          }}
          onBlur={() => {
            if (drag !== null) {
              if (duration > 0) player.seek(drag);
              setDrag(null);
            }
          }}
          aria-label="Позиция воспроизведения"
          aria-valuetext={`${formatDuration(shownPosition)} из ${formatDuration(duration)}`}
        />
        <span className="mini-player__time">{formatDuration(duration)}</span>
      </div>

      <button
        type="button"
        className="mini-player__lyrics"
        onClick={openFullLyrics}
        title="Открыть текст песни в основном окне"
        aria-label="Текст песни. Открыть в основном окне"
      >
        <MicVocal size={14} aria-hidden="true" />
        <span className="mini-player__lyrics-lines">{lyricsContent}</span>
      </button>
    </div>
  );
}
