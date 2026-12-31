import { describe, expect, it } from "vitest";
import {
  cleanFallbackTitle,
  cleanSpotifyClientId,
  fallbackQueries,
  isPlausibleSpotifyClientId,
  pickYouTubeFallback,
} from "../src/features/catalog/youtubeFallback";
import type { Track } from "../src/shared/types";

function yt(id: string, title: string, artist: string, durationMs: number): Track {
  return {
    id: `youtube:${id}`,
    provider: "youtube",
    title,
    artist,
    album: "",
    albumArtist: "",
    genre: "",
    durationMs,
    year: null,
    trackNo: null,
    sourceUrl: `https://www.youtube.com/watch?v=${id}`,
    coverUrl: null,
    bitrate: null,
    format: null,
    addedAt: 0,
  };
}

describe("Client ID Spotify", () => {
  const id = "0123456789abcdef0123456789abcdef";

  it("извлекает Client ID из кавычек, пробелов и окружающего текста", () => {
    expect(cleanSpotifyClientId(`  ${id}  `)).toBe(id);
    expect(cleanSpotifyClientId(`"${id}"`)).toBe(id);
    expect(cleanSpotifyClientId(`Client ID: ${id}`)).toBe(id);
    expect(cleanSpotifyClientId(`«${id}»`)).toBe(id);
  });

  it("не ломает короткие и нестандартные идентификаторы", () => {
    expect(cleanSpotifyClientId("abc-DEF_12345678")).toBe("abc-DEF_12345678");
    expect(cleanSpotifyClientId("  'my-client-id-1234' ")).toBe("my-client-id-1234");
    expect(cleanSpotifyClientId("   ")).toBe("");
    expect(cleanSpotifyClientId("")).toBe("");
  });

  it("проверяет формат так же строго, как бэкенд", () => {
    expect(isPlausibleSpotifyClientId(id)).toBe(true);
    expect(isPlausibleSpotifyClientId("a".repeat(64))).toBe(true);
    expect(isPlausibleSpotifyClientId("a".repeat(15))).toBe(false);
    expect(isPlausibleSpotifyClientId("a".repeat(65))).toBe(false);
    expect(isPlausibleSpotifyClientId("abc def abc def abc def")).toBe(false);
    expect(isPlausibleSpotifyClientId("абвгдеёжзийклмнопр")).toBe(false);
  });
});

describe("pickYouTubeFallback", () => {
  const original = { artist: "Imagine Dragons", title: "Believer" };

  it("предпочитает студийную версию часовому миксу", () => {
    const mix = yt("mix00000001", "Best of Imagine Dragons — 1 Hour Mix", "Radio", 60 * 60_000);
    const audio = yt("audio000001", "Imagine Dragons - Believer (Official Audio)", "Imagine Dragons", 3 * 60_000 + 24_000);
    const cover = yt("cover000001", "Believer — piano cover", "Someone", 4 * 60_000);
    expect(pickYouTubeFallback(original, [mix, audio, cover])?.id).toBe("youtube:audio000001");
  });

  it("не выбирает неподходящий длинный ролик", () => {
    const unrelated = yt("long0000001", "Relaxing Rain Sounds for Sleep", "Nature", 3 * 60 * 60_000);
    expect(pickYouTubeFallback(original, [unrelated])).toBeNull();
  });

  it("возвращает null при пустой выдаче и при совпадении длительности", () => {
    expect(pickYouTubeFallback(original, [])).toBeNull();
    const short = yt("short000001", "Believer", "Imagine Dragons", 3 * 60_000);
    const another = yt("other000001", "Believer (Live)", "Imagine Dragons", 3 * 60_000);
    expect(pickYouTubeFallback(original, [short, another])?.id).toBe("youtube:short000001");
  });

  it("работает с кириллицей и словами «feat.»", () => {
    const results = [
      yt("bad00000001", "Ночной город — 10 часов", "Random", 10 * 60 * 60_000),
      yt("good0000001", "Ночной город (feat. Анна) — официальная песня", "Исполнитель", 3 * 60_000),
    ];
    expect(
      pickYouTubeFallback({ artist: "Исполнитель", title: "Ночной город" }, results)?.id,
    ).toBe("youtube:good0000001");
  });

  it("отбрасывает ролики без единого совпадения по словам, даже если длительность правдоподобная", () => {
    const unrelated = yt("unrelated01", "Совершенно другой клип", "Другой канал", 3 * 60_000);
    expect(pickYouTubeFallback(original, [unrelated])).toBeNull();
  });
});

describe("подготовка запроса к YouTube для трека Spotify", () => {
  it("очищает служебные уточнения названия", () => {
    expect(cleanFallbackTitle("Enemy (with JID) - from the series Arcane League of Legends")).toBe("Enemy");
    expect(cleanFallbackTitle("Bohemian Rhapsody - 2011 Remaster")).toBe("Bohemian Rhapsody");
    expect(cleanFallbackTitle("Blinding Lights (Official Audio)")).toBe("Blinding Lights");
    expect(cleanFallbackTitle("Shape of You (Acoustic)")).toBe("Shape of You");
    expect(cleanFallbackTitle("Песня (feat. Анна)")).toBe("Песня");
    expect(cleanFallbackTitle("Обычное название")).toBe("Обычное название");
    // Скобки без служебных слов — часть названия, их не трогаем.
    expect(cleanFallbackTitle("(Intro)")).toBe("(Intro)");
    // Если после чистки не осталось текста, возвращается исходное название.
    expect(cleanFallbackTitle("(Remastered)")).toBe("(Remastered)");
  });

  it("строит точный и запасной варианты запроса", () => {
    expect(
      fallbackQueries({
        artist: "Imagine Dragons, JID, Arcane, League of Legends",
        title: "Enemy (with JID) - from the series Arcane League of Legends",
      }),
    ).toEqual([
      "Imagine Dragons Enemy",
      "Imagine Dragons, JID, Arcane, League of Legends Enemy (with JID) - from the series Arcane League of Legends",
    ]);
    // Если очистка ничего не изменила, второй вариант — обратный порядок слов.
    expect(fallbackQueries({ artist: "Imagine Dragons", title: "Believer" })).toEqual([
      "Imagine Dragons Believer",
      "Believer Imagine Dragons",
    ]);
    expect(fallbackQueries({ artist: "", title: "Believer" })).toEqual(["Believer"]);
    expect(fallbackQueries({ artist: "Imagine Dragons", title: "   " })).toEqual([]);
    expect(fallbackQueries({ artist: "  ", title: "  " })).toEqual([]);
    // Повторяющиеся варианты не дублируются.
    expect(fallbackQueries({ artist: "Believer", title: "Believer" })).toEqual(["Believer Believer"]);
  });

  it("точный запрос выбирает нужный ролик среди шумных результатов", () => {
    const track = { artist: "Imagine Dragons, JID", title: "Enemy (with JID) - from the series Arcane League of Legends" };
    const results = [
      yt("noise000001", "Arcane League of Legends — полный саундтрек 2 часа", "Fan", 2 * 60 * 60_000),
      yt("enemy000001", "Imagine Dragons – Enemy (Official Audio)", "Imagine Dragons", 2 * 60_000 + 53_000),
    ];
    expect(pickYouTubeFallback(track, results)?.id).toBe("youtube:enemy000001");
  });
});
