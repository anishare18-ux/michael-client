import type { Track } from "../../shared/types";

/**
 * Извлекает Client ID из текста, который пользователь вставил из буфера или ввёл вручную.
 * Spotify выдаёт Client ID из 32 шестнадцатеричных символов, но допускаем и общий формат
 * 16–64 символов [A-Za-z0-9_-]: если в тексте есть 32-символьный hex-идентификатор, берём его.
 */
export function cleanSpotifyClientId(raw: string): string {
  const trimmed = raw.trim().replace(/^["'«»]+|["'«»]+$/g, "");
  const hex = /\b[0-9a-f]{32}\b/i.exec(trimmed);
  if (hex) return hex[0];
  return trimmed.split(/\s+/)[0] ?? "";
}

/** Та же проверка, что и в бэкенде (`valid_client_id`), чтобы подсказывать ошибку до запроса. */
export function isPlausibleSpotifyClientId(value: string): boolean {
  return /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "feat",
  "ft",
  "with",
  "official",
  "video",
  "audio",
  "lyrics",
  "lyric",
  "remaster",
  "remastered",
  "version",
  "music",
  "клип",
  "песня",
  "премьера",
]);

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function tokens(value: string): string[] {
  return normalize(value)
    .split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

const BRACKET_NOISE =
  /(?:remaster|version|edit|mono|stereo|deluxe|explicit|clean|feat\.?|ft\.?|with\s|from\s|soundtrack|bonus|demo|anniversary|radio|extended|club\s+mix|acoustic|live|instrumental|sped\s+up|slowed|official|audio|video|lyrics?|клип|премьера)/i;

/**
 * Убирает из названия Spotify служебные уточнения, которые мешают найти версию на YouTube:
 * «Enemy (with JID) - from the series Arcane…» → «Enemy», «Song - 2011 Remaster» → «Song».
 * Если после чистки ничего не осталось, возвращается исходное название.
 */
export function cleanFallbackTitle(raw: string): string {
  const original = raw.replace(/\s+/g, " ").trim();
  let title = original.replace(/\s+[-–—]\s+from\s+.*$/i, " ");
  let previous = "";
  while (previous !== title) {
    previous = title;
    title = title.replace(/\s*[([][^)\]]*[)\]]/g, (match) => (BRACKET_NOISE.test(match) ? " " : match));
  }
  title = title
    .replace(
      /\s+[-–—]\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|digitally remastered|radio edit|single version|album version|explicit|clean|deluxe|bonus track|live|acoustic)\b.*$/i,
      " ",
    )
    .replace(/\s+/g, " ")
    .replace(/[\s\-–—]+$/g, "")
    .trim();
  return title || original;
}

/**
 * Варианты поисковых запросов на YouTube для трека Spotify.
 * Первый — самый точный (основной исполнитель + очищенное название), второй — запасной
 * (полные имена исполнителей и название либо обратный порядок слов).
 */
export function fallbackQueries(original: Pick<Track, "artist" | "title">): string[] {
  const artist = original.artist.replace(/\s+/g, " ").trim();
  const title = original.title.replace(/\s+/g, " ").trim();
  const primaryArtist = (artist.split(",")[0] ?? artist).trim() || artist;
  const cleanedTitle = cleanFallbackTitle(title);
  const queries: string[] = [];
  const add = (value: string) => {
    const query = value.replace(/\s+/g, " ").trim();
    if (query && !queries.some((existing) => existing.toLowerCase() === query.toLowerCase())) queries.push(query);
  };
  const exact = primaryArtist && cleanedTitle ? `${primaryArtist} ${cleanedTitle}` : cleanedTitle;
  const full = artist && title ? `${artist} ${title}` : "";
  if (exact) add(exact);
  // Если полный запрос совпал с точным (название и исполнитель уже чистые),
  // запасным вариантом становится обратный порядок слов.
  if (full && full.toLowerCase() !== (queries[0] ?? "").toLowerCase()) add(full);
  else if (cleanedTitle && primaryArtist) add(`${cleanedTitle} ${primaryArtist}`);
  return queries.slice(0, 2);
}

/**
 * Выбирает наиболее подходящий ролик YouTube для трека Spotify, который не отдаёт поток.
 * Это альтернативный публичный источник, а не обход DRM: если подходящего результата нет,
 * возвращается null, и интерфейс предлагает открыть трек в Spotify.
 */
export function pickYouTubeFallback(
  original: Pick<Track, "artist" | "title">,
  results: Track[],
): Track | null {
  if (results.length === 0) return null;
  const titleTokens = tokens(original.title);
  const artistTokens = tokens(original.artist);
  let best: Track | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let index = 0; index < results.length; index += 1) {
    const candidate = results[index];
    if (!candidate) continue;
    const haystack = normalize(`${candidate.title} ${candidate.artist}`);
    let score = 0;
    let matched = false;
    for (const token of artistTokens) {
      if (haystack.includes(token)) {
        score += 3;
        matched = true;
      }
    }
    for (const token of titleTokens) {
      if (haystack.includes(token)) {
        score += 2;
        matched = true;
      }
    }
    // Ролик, никак не пересекающийся с названием и исполнителем, — не тот трек.
    if (!matched) continue;
    const minutes = candidate.durationMs / 60_000;
    // Студийные треки и клипы — обычно 1–10 минут; длинные миксы и часовые стримы штрафуем.
    if (minutes >= 0.75 && minutes <= 10) score += 2;
    else if (minutes > 20) score -= 3;
    else if (minutes > 0 && minutes < 0.5) score -= 1;
    // При равенстве предпочитаем более высокий результат поисковой выдачи.
    score -= index * 0.01;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  if (!best) return null;
  // Длинный ролик с единственным случайным совпадением — скорее всего не тот трек.
  if (bestScore < 1.5 && best.durationMs > 20 * 60_000) return null;
  return best;
}
