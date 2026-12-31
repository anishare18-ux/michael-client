import { useEffect, useMemo, useRef, useState } from "react";
import { MicVocal, RotateCcw, TriangleAlert, X } from "lucide-react";
import { EmptyState, Spinner } from "../shared/components";
import { findActiveLineIndex } from "../shared/lrc";
import type { LyricsResult, Track } from "../shared/types";
import { useReducedMotion } from "../shared/useReducedMotion";
import { useLyrics } from "../features/lyrics/useLyrics";
import { player } from "../features/player/controller";
import { usePlayerStore } from "../features/player/playerStore";

interface LyricsPanelProps {
  track: Track | null;
  compact?: boolean;
  onClose?: () => void;
}

const OFFSET_STEP = 500;
const OFFSET_LIMIT = 10_000;

function sourceLabel(result: LyricsResult): string {
  const base = result.source === "lrc" ? "LRC-файл" : result.source === "lrclib" ? "LRCLIB" : "Нет источника";
  return result.cached ? `${base} · кэш` : base;
}

export function LyricsPanel({ track, compact = false, onClose }: LyricsPanelProps) {
  const positionMs = usePlayerStore((s) => s.positionMs);
  const reducedMotion = useReducedMotion();
  const { result, loading, error, syncedLines, plainText, retry } = useLyrics(track);
  const [offsetMs, setOffsetMs] = useState(0);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const trackId = track?.id ?? null;

  useEffect(() => {
    setOffsetMs(0);
    setAutoScroll(true);
  }, [trackId]);

  const activeIndex = useMemo(() => {
    if (syncedLines.length === 0) return -1;
    return findActiveLineIndex(syncedLines, positionMs, offsetMs);
  }, [syncedLines, positionMs, offsetMs]);

  useEffect(() => {
    if (!autoScroll || activeIndex < 0) return;
    const container = scrollRef.current;
    if (!container) return;
    const line = container.querySelector<HTMLElement>(`[data-line-index="${activeIndex}"]`);
    if (!line) return;
    const target = line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: reducedMotion ? "auto" : "smooth" });
  }, [activeIndex, autoScroll, reducedMotion]);

  const hasSynced = syncedLines.length > 0;

  return (
    <section className={`lyrics ${compact ? "lyrics--compact" : ""}`} aria-label="Текст песни">
      <header className="lyrics__head">
        <div className="lyrics__title">
          <MicVocal size={18} aria-hidden="true" />
          <h3>Текст песни</h3>
          {result?.found ? <span className="chip chip--soft">{sourceLabel(result)}</span> : null}
        </div>
        {onClose ? (
          <button type="button" className="icon-btn icon-btn--sm" onClick={onClose} aria-label="Закрыть текст песни">
            <X size={17} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      <div className="lyrics__body" ref={scrollRef}>
        {!track ? (
          <EmptyState
            compact
            icon={<MicVocal size={26} />}
            title="Текст появится при воспроизведении"
            description="Включите трек — «Michael CLIENT» найдёт синхронизированный текст в LRCLIB или в .lrc рядом с файлом."
          />
        ) : loading ? (
          <div className="lyrics__loading">
            <Spinner size={22} />
            <span>Ищем текст…</span>
          </div>
        ) : error ? (
          <div className="lyrics__message">
            <TriangleAlert size={26} aria-hidden="true" />
            <p>{error}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={retry}>
              Повторить
            </button>
          </div>
        ) : result && !result.found ? (
          <EmptyState
            compact
            icon={<MicVocal size={26} />}
            title="Текст не найден"
            description="Попробуйте позже или положите файл с тем же именем и расширением .lrc рядом с аудиофайлом."
            action={
              <button type="button" className="btn btn--ghost btn--sm" onClick={retry}>
                Искать снова
              </button>
            }
          />
        ) : result?.instrumental ? (
          <EmptyState compact icon={<MicVocal size={26} />} title="Инструментальная композиция" description="Для этого трека текст не предусмотрен." />
        ) : hasSynced ? (
          <div
            className="lyrics__lines"
            onWheel={() => {
              if (autoScroll) setAutoScroll(false);
            }}
          >
            {syncedLines.map((line, index) => {
              const distance = activeIndex < 0 ? 99 : Math.abs(index - activeIndex);
              return (
                <button
                  key={`${line.timeMs}-${index}`}
                  type="button"
                  data-line-index={index}
                  className={`lyrics__line ${index === activeIndex ? "is-active" : ""} ${distance > 4 ? "is-far" : ""}`}
                  onClick={() => player.seek(Math.max(0, line.timeMs + offsetMs))}
                  title="Перейти к этому моменту"
                >
                  {line.text}
                </button>
              );
            })}
          </div>
        ) : plainText ? (
          <div className="lyrics__plain">
            <p className="lyrics__plain-note">Текст без синхронизации — строки не подсвечиваются по времени.</p>
            <pre>{plainText}</pre>
          </div>
        ) : (
          <EmptyState compact icon={<MicVocal size={26} />} title="Текст не найден" />
        )}
      </div>

      {track && result?.found && !result.instrumental && hasSynced ? (
        <footer className="lyrics__footer">
          <span className="lyrics__offset-label">Смещение</span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setOffsetMs((v) => Math.max(-OFFSET_LIMIT, v - OFFSET_STEP))}
            aria-label="Показывать текст раньше на 0,5 секунды"
          >
            −0,5 с
          </button>
          <span className="lyrics__offset-value" aria-live="polite">
            {offsetMs === 0 ? "0,0 с" : `${offsetMs > 0 ? "+" : "−"}${(Math.abs(offsetMs) / 1000).toFixed(1).replace(".", ",")} с`}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setOffsetMs((v) => Math.min(OFFSET_LIMIT, v + OFFSET_STEP))}
            aria-label="Показывать текст позже на 0,5 секунды"
          >
            +0,5 с
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={() => setOffsetMs(0)}
            disabled={offsetMs === 0}
            aria-label="Сбросить смещение текста"
            title="Сбросить смещение"
          >
            <RotateCcw size={14} aria-hidden="true" />
          </button>
          {hasSynced ? (
            <label className="lyrics__autoscroll">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(event) => setAutoScroll(event.target.checked)}
              />
              <span>Автопрокрутка</span>
            </label>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}
