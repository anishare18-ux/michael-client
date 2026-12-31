import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import { parseLrc, type LyricLine } from "../../shared/lrc";
import type { LyricsResult, Track } from "../../shared/types";

export interface LyricsState {
  result: LyricsResult | null;
  loading: boolean;
  error: string | null;
  syncedLines: LyricLine[];
  plainText: string;
  retry: () => void;
}

/**
 * Загружает текст песни (LRCLIB или .lrc рядом с файлом) и разбирает синхронизированные строки.
 * Используется панелью текста и мини-плеером, чтобы не дублировать логику.
 */
export function useLyrics(track: Track | null): LyricsState {
  const trackId = track?.id ?? null;
  const [result, setResult] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setResult(null);
    setError(null);
    if (!track || !trackId) {
      setLoading(false);
      return;
    }
    if (!isTauriRuntime()) {
      setLoading(false);
      setError("Тексты доступны только в настольном приложении.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    invokeCommand<LyricsResult>("fetch_lyrics", { track })
      .then((data) => {
        if (cancelled) return;
        setResult(data);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, attempt]);

  const syncedLines = useMemo(() => {
    if (!result?.syncedLyrics) return [];
    const parsed = parseLrc(result.syncedLyrics);
    return parsed.hasTiming ? parsed.lines : [];
  }, [result]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    result,
    loading,
    error,
    syncedLines,
    plainText: result?.plainLyrics?.trim() ?? "",
    retry,
  };
}
