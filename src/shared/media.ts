const ASSET_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Проверяет имя файла темы из ссылки `asset://<файл>`.
 * Возвращает имя или null, если ссылка не относится к импортированным файлам.
 */
export function parseAssetRef(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("asset://")) return null;
  const name = url.slice("asset://".length);
  if (name.length === 0 || name.length > 128 || name.includes("..") || !ASSET_NAME_RE.test(name)) {
    return null;
  }
  return name;
}

/**
 * Преобразует ссылку вида `asset://<файл>` в адрес локального медиасервера.
 * Обычные http(s)-ссылки возвращаются как есть; без порта медиасервера asset-ссылка не разрешается.
 */
export function resolveAssetUrl(
  url: string | null | undefined,
  mediaPort: number | null | undefined,
): string | null {
  if (!url) return null;
  if (!url.startsWith("asset://")) {
    return /^https?:\/\//i.test(url) ? url : null;
  }
  const name = parseAssetRef(url);
  if (!name || !mediaPort) return null;
  return `http://127.0.0.1:${mediaPort}/asset/${encodeURIComponent(name)}`;
}

/** Извлекает 11-символьный идентификатор видео из ссылки YouTube или «сырого» ID. */
export function extractYouTubeId(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;
  if (YOUTUBE_ID_RE.test(raw)) return raw;
  if (raw.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  if (host !== "youtube.com" && host !== "youtube-nocookie.com" && host !== "youtu.be") {
    return null;
  }

  let candidate: string | null = null;
  if (host === "youtu.be") {
    candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (parsed.pathname === "/watch") {
    candidate = parsed.searchParams.get("v");
  } else {
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0] ?? "")) {
      candidate = parts[1] ?? null;
    }
  }
  return candidate && YOUTUBE_ID_RE.test(candidate) ? candidate : null;
}

/** Безопасная сборка URL встраиваемого ролика YouTube (privacy-enhanced домен). */
export function youtubeEmbedUrl(videoId: string): string | null {
  if (!YOUTUBE_ID_RE.test(videoId)) return null;
  const params = new URLSearchParams({
    autoplay: "1",
    mute: "1",
    controls: "0",
    loop: "1",
    playlist: videoId,
    playsinline: "1",
    rel: "0",
    iv_load_policy: "3",
    modestbranding: "1",
  });
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}

export function youtubeThumbUrl(videoId: string): string | null {
  if (!YOUTUBE_ID_RE.test(videoId)) return null;
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
