import type { SpotifySearchResult, SpotifySearchTotals, Track } from "../../shared/types";
import type { SpotifyTypeFilter } from "./catalogData";

/** Сколько результатов YouTube запрашивается за одну порцию. */
export const YOUTUBE_SEARCH_PAGE = 20;
/** Верхняя граница одного запроса к yt-dlp: дальше поиск уточняют запросом, а не листают. */
export const YOUTUBE_SEARCH_MAX = 200;
/** Spotify с февраля 2026 отдаёт не больше 10 результатов каждого типа за запрос. */
export const SPOTIFY_SEARCH_PAGE = 10;
/** Максимальный offset поиска Spotify по документации Web API. */
export const SPOTIFY_SEARCH_MAX_RESULTS = 1000;

export const SEARCH_HISTORY_KEY = "sphera-search-history";
export const SEARCH_HISTORY_LIMIT = 8;

export type DurationFilter = "any" | "short" | "medium" | "long";

export const DURATION_FILTERS: { id: DurationFilter; label: string }[] = [
  { id: "any", label: "Любая длительность" },
  { id: "short", label: "До 4 минут" },
  { id: "medium", label: "4–20 минут" },
  { id: "long", label: "Дольше 20 минут" },
];

const MINUTE_MS = 60_000;
const MIN_SINGLE_MS = 45_000;
const MAX_SINGLE_MS = 15 * MINUTE_MS;
const COMPILATION_TITLE =
  /\b(?:playlist|compilation|full album|full set|dj set|megamix|non[\s-]?stop|radio|longplay|top\s*\d+|music\s+mix)\b|сборник|подборка|дискотека|радио|полный альбом|час(?:а|ов)? музыки|музыка на весь/i;

/** Убирает повторы по `id`, сохраняя порядок первого появления. */
export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

/** Добавляет к уже загруженным трекам новые, отбрасывая совпавшие по id. */
export function dedupeTracks(existing: Track[], incoming: Track[]): Track[] {
  return dedupeById([...existing, ...incoming]);
}

/** Следующий размер порции YouTube с учётом верхней границы. */
export function ytNextLimit(requested: number): number {
  const base = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : 0;
  return Math.min(base + YOUTUBE_SEARCH_PAGE, YOUTUBE_SEARCH_MAX);
}

/**
 * Закончились ли результаты YouTube: yt-dlp вернул меньше запрошенного
 * или новая порция не добавила ни одного нового трека.
 */
export function ytExhaustedAfter(requested: number, returned: number, added: number): boolean {
  return returned < requested || added <= 0;
}

/** Фильтр по длительности для уже загруженных результатов YouTube. */
export function filterTracksByDuration(tracks: Track[], filter: DurationFilter): Track[] {
  switch (filter) {
    case "short":
      return tracks.filter((track) => track.durationMs > 0 && track.durationMs <= 4 * MINUTE_MS);
    case "medium":
      return tracks.filter((track) => track.durationMs > 4 * MINUTE_MS && track.durationMs <= 20 * MINUTE_MS);
    case "long":
      return tracks.filter((track) => track.durationMs > 20 * MINUTE_MS);
    case "any":
    default:
      return tracks;
  }
}

/** Keeps standalone songs for recommendation feeds, excluding long mixes and compilations. */
export function filterMusicSingles(tracks: Track[]): Track[] {
  return tracks.filter((track) => {
    const title = track.title.trim();
    const artist = track.artist.trim();
    return (
      track.durationMs >= MIN_SINGLE_MS &&
      track.durationMs <= MAX_SINGLE_MS &&
      title.length > 0 &&
      artist.length > 0 &&
      artist !== "Неизвестный исполнитель" &&
      !COMPILATION_TITLE.test(title)
    );
  });
}

export function emptySpotifyResult(): SpotifySearchResult {
  return {
    tracks: [],
    artists: [],
    albums: [],
    playlists: [],
    totals: { tracks: 0, artists: 0, albums: 0, playlists: 0 },
  };
}

export type SpotifyResultKey = keyof SpotifySearchTotals;

/** Какие счётчики относятся к выбранному фильтру типов Spotify. */
export function spotifyResultKeys(filter: SpotifyTypeFilter): SpotifyResultKey[] {
  switch (filter) {
    case "tracks":
      return ["tracks"];
    case "albums":
      return ["albums"];
    case "artists":
      return ["artists"];
    case "playlists":
      return ["playlists"];
    case "all":
    default:
      return ["tracks", "artists", "albums", "playlists"];
  }
}

/**
 * Склеивает страницы Spotify: новые элементы добавляются в конец без дублей,
 * totals берутся из последнего ответа (они могут немного меняться между страницами).
 */
export function mergeSpotifySearch(
  previous: SpotifySearchResult,
  page: SpotifySearchResult,
): { result: SpotifySearchResult; added: number } {
  const tracks = dedupeTracks(previous.tracks, page.tracks);
  const artists = dedupeById([...previous.artists, ...page.artists]);
  const albums = dedupeById([...previous.albums, ...page.albums]);
  const playlists = dedupeById([...previous.playlists, ...page.playlists]);
  const added =
    tracks.length -
    previous.tracks.length +
    (artists.length - previous.artists.length) +
    (albums.length - previous.albums.length) +
    (playlists.length - previous.playlists.length);
  return {
    result: {
      tracks,
      artists,
      albums,
      playlists,
      totals: page.totals ?? previous.totals,
    },
    added,
  };
}

/**
 * Есть ли у Spotify ещё страницы для выбранного фильтра.
 * `fetchedUpTo` — offset, с которого начнётся следующая загрузка (0 до первого запроса).
 */
export function spotifyHasMore(
  totals: SpotifySearchTotals | null | undefined,
  fetchedUpTo: number,
  filter: SpotifyTypeFilter,
): boolean {
  if (!totals) return false;
  if (fetchedUpTo >= SPOTIFY_SEARCH_MAX_RESULTS) return false;
  return spotifyResultKeys(filter).some((key) => (totals[key] ?? 0) > fetchedUpTo);
}

/**
 * Уперлись ли мы в документированный предел Spotify (offset ≤ 1000):
 * совпадений больше, чем можно пролистать, поэтому честно просим уточнить запрос.
 */
export function spotifyLimitReached(
  totals: SpotifySearchTotals | null | undefined,
  filter: SpotifyTypeFilter,
): boolean {
  if (!totals) return false;
  return spotifyResultKeys(filter).some((key) => (totals[key] ?? 0) > SPOTIFY_SEARCH_MAX_RESULTS);
}

/** Добавляет запрос в историю: свежие сверху, без дублей (регистр не важен), не больше limit. */
export function addSearchHistory(history: string[], rawQuery: string, limit = SEARCH_HISTORY_LIMIT): string[] {
  const query = rawQuery.trim().replace(/\s+/g, " ");
  if (!query) return history.slice(0, limit);
  const lowered = query.toLocaleLowerCase("ru-RU");
  const rest = history.filter((item) => item.trim() && item.trim().toLocaleLowerCase("ru-RU") !== lowered);
  return [query, ...rest.map((item) => item.trim())].slice(0, limit);
}

/** Безопасно разбирает историю поиска из localStorage. */
export function parseSearchHistory(raw: string | null | undefined, limit = SEARCH_HISTORY_LIMIT): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  let history: string[] = [];
  for (const item of parsed) {
    if (typeof item !== "string") continue;
    const query = item.trim().replace(/\s+/g, " ");
    if (!query || query.length > 200) continue;
    const lowered = query.toLocaleLowerCase("ru-RU");
    if (history.some((existing) => existing.toLocaleLowerCase("ru-RU") === lowered)) continue;
    history.push(query);
    if (history.length >= limit) break;
  }
  history = history.slice(0, limit);
  return history;
}

/** Число с разделителями разрядов по-русски: 12345 → «12 345». */
export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0";
  return Math.floor(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0");
}
