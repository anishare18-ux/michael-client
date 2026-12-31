import type { Track } from "../../shared/types";

/** Ссылка на видеопоток YouTube живёт несколько часов; кэшируем меньше, чтобы не получить 403. */
export const SONG_VIDEO_URL_TTL_MS = 3 * 60 * 60 * 1000;
/** Неудачный поиск видео (или отсутствие клипа) не повторяем слишком часто. */
export const SONG_VIDEO_MISS_TTL_MS = 5 * 60 * 1000;

interface CacheEntry {
  url: string | null;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

/** Видеоряд для фона возможен у роликов YouTube и у локальных песен с видеофайлом-соседом. */
export function supportsSongVideo(track: Track | null | undefined): boolean {
  return Boolean(track && (track.provider === "youtube" || track.provider === "local"));
}

export function songVideoCacheKey(track: Track): string {
  return `${track.provider}|${track.id}|${track.sourceUrl ?? ""}`;
}

/** `undefined` — кэш пуст, `null` — видео нет, строка — готовый URL. */
export function getCachedSongVideo(track: Track, now = Date.now()): string | null | undefined {
  const key = songVideoCacheKey(track);
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= now) {
    cache.delete(key);
    return undefined;
  }
  return entry.url;
}

export function cacheSongVideo(track: Track, url: string | null, now = Date.now()): void {
  const ttl = url ? SONG_VIDEO_URL_TTL_MS : SONG_VIDEO_MISS_TTL_MS;
  cache.set(songVideoCacheKey(track), { url, expiresAt: now + ttl });
}

export function clearSongVideoCache(): void {
  cache.clear();
}
