import { describe, expect, it } from "vitest";
import type { SpotifyAlbum, SpotifyArtist, SpotifyPlaylist, SpotifySearchResult, Track } from "../src/shared/types";
import {
  addSearchHistory,
  dedupeById,
  dedupeTracks,
  emptySpotifyResult,
  filterTracksByDuration,
  filterMusicSingles,
  formatCount,
  mergeSpotifySearch,
  parseSearchHistory,
  spotifyHasMore,
  spotifyLimitReached,
  spotifyResultKeys,
  ytExhaustedAfter,
  ytNextLimit,
  SPOTIFY_SEARCH_MAX_RESULTS,
  YOUTUBE_SEARCH_MAX,
  YOUTUBE_SEARCH_PAGE,
} from "../src/features/catalog/search";

function yt(id: string, durationMs: number): Track {
  return {
    id: `youtube:${id}`,
    provider: "youtube",
    title: `Track ${id}`,
    artist: "Artist",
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

function spotifyTrack(id: string): Track {
  return { ...yt(id, 180_000), id: `spotify:${id}`, provider: "spotify" };
}

function spotifyPage(partial: Partial<SpotifySearchResult>): SpotifySearchResult {
  return { ...emptySpotifyResult(), ...partial };
}

function album(id: string): SpotifyAlbum {
  return { id, name: `Album ${id}`, artists: "A", coverUrl: null, releaseDate: "2024", totalTracks: 10 };
}

function artist(id: string): SpotifyArtist {
  return { id, name: `Artist ${id}`, imageUrl: null, genres: [] };
}

function playlist(id: string): SpotifyPlaylist {
  return { id, name: `Playlist ${id}`, owner: "Me", coverUrl: null, trackCount: 5 };
}

describe("пагинация YouTube", () => {
  it("наращивает порцию по 20 и не выходит за предел запроса", () => {
    expect(YOUTUBE_SEARCH_PAGE).toBe(20);
    expect(ytNextLimit(0)).toBe(20);
    expect(ytNextLimit(20)).toBe(40);
    expect(ytNextLimit(180)).toBe(YOUTUBE_SEARCH_MAX);
    expect(ytNextLimit(200)).toBe(YOUTUBE_SEARCH_MAX);
    expect(ytNextLimit(10000)).toBe(YOUTUBE_SEARCH_MAX);
    expect(ytNextLimit(-5)).toBe(20);
    expect(ytNextLimit(Number.NaN)).toBe(20);
  });

  it("определяет конец выдачи по недобору или отсутствию новых треков", () => {
    expect(ytExhaustedAfter(20, 20, 20)).toBe(false);
    expect(ytExhaustedAfter(20, 19, 19)).toBe(true);
    expect(ytExhaustedAfter(20, 20, 0)).toBe(true);
    expect(ytExhaustedAfter(20, 0, 0)).toBe(true);
    expect(ytExhaustedAfter(40, 40, 5)).toBe(false);
  });

  it("dedupeTracks склеивает порции без повторов, сохраняя порядок", () => {
    const first = [yt("a", 1), yt("b", 2)];
    const second = [yt("b", 2), yt("c", 3), yt("c", 3)];
    expect(dedupeTracks(first, second).map((t) => t.id)).toEqual(["youtube:a", "youtube:b", "youtube:c"]);
    expect(first).toHaveLength(2);
  });

  it("dedupeById работает с любыми объектами с id", () => {
    expect(dedupeById([{ id: "1" }, { id: "2" }, { id: "1" }])).toEqual([{ id: "1" }, { id: "2" }]);
  });
});

describe("фильтр длительности YouTube", () => {
  const tracks = [
    yt("unknown", 0),
    yt("min", 60_000),
    yt("four", 4 * 60_000),
    yt("five", 5 * 60_000),
    yt("twenty", 20 * 60_000),
    yt("hour", 60 * 60_000),
  ];

  it("«Любая длительность» возвращает все результаты, включая неизвестную", () => {
    expect(filterTracksByDuration(tracks, "any")).toHaveLength(6);
  });

  it("короткие: от 0 (неизвестные отбрасываются) до 4 минут включительно", () => {
    expect(filterTracksByDuration(tracks, "short").map((t) => t.id)).toEqual(["youtube:min", "youtube:four"]);
  });

  it("средние: больше 4 и до 20 минут включительно", () => {
    expect(filterTracksByDuration(tracks, "medium").map((t) => t.id)).toEqual(["youtube:five", "youtube:twenty"]);
  });

  it("длинные: больше 20 минут", () => {
    expect(filterTracksByDuration(tracks, "long").map((t) => t.id)).toEqual(["youtube:hour"]);
  });
});

describe("фильтр рекомендаций YouTube", () => {
  it("оставляет песни нормальной длительности и исключает сборники, длинные ролики и неизвестные данные", () => {
    const tracks = [
      { ...yt("single", 210_000), title: "Artist - Song" },
      { ...yt("max", 15 * 60_000), title: "Long but valid song" },
      { ...yt("short", 30_000), title: "Short" },
      { ...yt("unknown", 0), title: "Unknown duration" },
      { ...yt("hour", 3_600_000), title: "One hour" },
      { ...yt("mix", 210_000), title: "Best Music Mix" },
      { ...yt("playlist", 210_000), title: "Top 20 Songs Playlist" },
      { ...yt("no-artist", 210_000), artist: "Неизвестный исполнитель" },
    ];

    expect(filterMusicSingles(tracks).map((track) => track.id)).toEqual(["youtube:single", "youtube:max"]);
  });
});

describe("пагинация Spotify", () => {
  it("mergeSpotifySearch доклеивает страницы без дублей и считает добавленные", () => {
    const first = spotifyPage({
      tracks: [spotifyTrack("t1"), spotifyTrack("t2")],
      artists: [artist("a1")],
      albums: [album("al1")],
      playlists: [playlist("p1")],
      totals: { tracks: 25, artists: 3, albums: 2, playlists: 1 },
    });
    const second = spotifyPage({
      tracks: [spotifyTrack("t2"), spotifyTrack("t3")],
      artists: [artist("a2")],
      albums: [],
      playlists: [],
      totals: { tracks: 26, artists: 3, albums: 2, playlists: 1 },
    });
    const { result, added } = mergeSpotifySearch(first, second);
    expect(result.tracks.map((t) => t.id)).toEqual(["spotify:t1", "spotify:t2", "spotify:t3"]);
    expect(result.artists.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(result.albums.map((a) => a.id)).toEqual(["al1"]);
    expect(result.playlists.map((p) => p.id)).toEqual(["p1"]);
    expect(result.totals.tracks).toBe(26);
    expect(added).toBe(2);
    // исходный объект не мутируется
    expect(first.tracks).toHaveLength(2);
  });

  it("mergeSpotifySearch сообщает added=0, если страница состояла только из дублей", () => {
    const page = spotifyPage({ tracks: [spotifyTrack("t1")], totals: { tracks: 1, artists: 0, albums: 0, playlists: 0 } });
    const { result, added } = mergeSpotifySearch(page, page);
    expect(added).toBe(0);
    expect(result.tracks).toHaveLength(1);
  });

  it("spotifyHasMore учитывает offset, totals и выбранный фильтр", () => {
    const totals = { tracks: 25, artists: 3, albums: 0, playlists: 0 };
    expect(spotifyHasMore(totals, 0, "all")).toBe(true);
    expect(spotifyHasMore(totals, 10, "all")).toBe(true);
    expect(spotifyHasMore(totals, 20, "all")).toBe(true);
    expect(spotifyHasMore(totals, 30, "all")).toBe(false);
    // фильтр «Альбомы»: total альбомов 0, чужие счётчики не важны
    expect(spotifyHasMore(totals, 0, "albums")).toBe(false);
    // фильтр «Исполнители»: 3 total, после первой страницы (offset=10) уже всё
    expect(spotifyHasMore(totals, 0, "artists")).toBe(true);
    expect(spotifyHasMore(totals, 10, "artists")).toBe(false);
    expect(spotifyHasMore(null, 0, "all")).toBe(false);
  });

  it("spotifyHasMore останавливается на документированном пределе offset 1000", () => {
    const totals = { tracks: 5000, artists: 0, albums: 0, playlists: 0 };
    expect(SPOTIFY_SEARCH_MAX_RESULTS).toBe(1000);
    expect(spotifyHasMore(totals, 990, "tracks")).toBe(true);
    expect(spotifyHasMore(totals, 999, "tracks")).toBe(true);
    expect(spotifyHasMore(totals, 1000, "tracks")).toBe(false);
  });

  it("spotifyLimitReached показывает, когда совпадений больше доступных 1000", () => {
    expect(spotifyLimitReached({ tracks: 1000, artists: 50, albums: 0, playlists: 0 }, "all")).toBe(false);
    expect(spotifyLimitReached({ tracks: 1001, artists: 0, albums: 0, playlists: 0 }, "tracks")).toBe(true);
    // для фильтра «Альбомы» большой счётчик треков не важен
    expect(spotifyLimitReached({ tracks: 1001, artists: 0, albums: 12, playlists: 0 }, "albums")).toBe(false);
    expect(spotifyLimitReached(null, "all")).toBe(false);
  });

  it("spotifyResultKeys перечисляет счётчики выбранного фильтра", () => {
    expect(spotifyResultKeys("all")).toEqual(["tracks", "artists", "albums", "playlists"]);
    expect(spotifyResultKeys("tracks")).toEqual(["tracks"]);
    expect(spotifyResultKeys("playlists")).toEqual(["playlists"]);
  });
});

describe("история поиска", () => {
  it("добавляет свежий запрос наверх, схлопывает пробелы и убирает дубли без учёта регистра", () => {
    let history: string[] = [];
    history = addSearchHistory(history, "  Imagine   Dragons  ");
    history = addSearchHistory(history, "Кино");
    history = addSearchHistory(history, "imagine dragons");
    expect(history).toEqual(["imagine dragons", "Кино"]);
  });

  it("игнорирует пустые запросы и ограничивает длину списка", () => {
    expect(addSearchHistory(["a"], "   ")).toEqual(["a"]);
    const history = Array.from({ length: 10 }, (_, i) => addSearchHistory([], `q${i + 1}`)[0]);
    const limited = history.reduce<string[]>((acc, q) => addSearchHistory(acc, q, 3), []);
    expect(limited).toEqual(["q10", "q9", "q8"]);
    expect(addSearchHistory(["a", "b"], "", 1)).toEqual(["a"]);
  });

  it("parseSearchHistory безопасно разбирает localStorage", () => {
    expect(parseSearchHistory(null)).toEqual([]);
    expect(parseSearchHistory("not json")).toEqual([]);
    expect(parseSearchHistory('{"a":1}')).toEqual([]);
    expect(parseSearchHistory('["Кино", 42, null, "  Кино  ", "Imagine   Dragons", "", "x"]')).toEqual([
      "Кино",
      "Imagine Dragons",
      "x",
    ]);
    expect(parseSearchHistory(JSON.stringify(Array.from({ length: 20 }, (_, i) => `q${i}`)), 3)).toEqual([
      "q0",
      "q1",
      "q2",
    ]);
    const long = "a".repeat(201);
    expect(parseSearchHistory(JSON.stringify([long, "ok"]))).toEqual(["ok"]);
  });
});

describe("formatCount", () => {
  it("разделяет разряды неразрывным пробелом", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1234)).toBe("1\u00A0234");
    expect(formatCount(1234567)).toBe("1\u00A0234\u00A0567");
    expect(formatCount(-5)).toBe("0");
    expect(formatCount(Number.NaN)).toBe("0");
    expect(formatCount(12.9)).toBe("12");
  });
});
