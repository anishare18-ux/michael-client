import { beforeEach, describe, expect, it } from "vitest";
import {
  SONG_VIDEO_MISS_TTL_MS,
  SONG_VIDEO_URL_TTL_MS,
  cacheSongVideo,
  clearSongVideoCache,
  getCachedSongVideo,
  songVideoCacheKey,
  supportsSongVideo,
} from "../src/features/themes/songVideo";
import type { ProviderId, Track } from "../src/shared/types";

function track(provider: ProviderId, id: string, sourceUrl: string | null = null): Track {
  return {
    id,
    provider,
    title: "Песня",
    artist: "Исполнитель",
    album: "",
    albumArtist: "",
    genre: "",
    durationMs: 180_000,
    year: null,
    trackNo: null,
    sourceUrl,
    coverUrl: null,
    bitrate: null,
    format: null,
    addedAt: 0,
  };
}

describe("видеоряд песни для фона", () => {
  beforeEach(() => clearSongVideoCache());

  it("поддерживается для YouTube и локальных треков, но не для Spotify-превью", () => {
    expect(supportsSongVideo(track("youtube", "youtube:abc", "https://www.youtube.com/watch?v=abc"))).toBe(true);
    expect(supportsSongVideo(track("local", "local:abc"))).toBe(true);
    expect(supportsSongVideo(track("spotify", "spotify:abc", "https://open.spotify.com/track/abc"))).toBe(false);
    expect(supportsSongVideo(null)).toBe(false);
  });

  it("кэширует ссылку на видео и уважает срок жизни", () => {
    const song = track("youtube", "youtube:abc", "https://www.youtube.com/watch?v=abc");
    expect(getCachedSongVideo(song, 1_000)).toBeUndefined();

    cacheSongVideo(song, "https://rr1.googlevideo.com/videoplayback?x=1", 1_000);
    expect(getCachedSongVideo(song, 1_000 + SONG_VIDEO_URL_TTL_MS - 1)).toBe(
      "https://rr1.googlevideo.com/videoplayback?x=1",
    );
    expect(getCachedSongVideo(song, 1_000 + SONG_VIDEO_URL_TTL_MS)).toBeUndefined();
  });

  it("отдельно запоминает отсутствие видео на короткий срок", () => {
    const local = track("local", "local:one");
    cacheSongVideo(local, null, 5_000);
    expect(getCachedSongVideo(local, 5_000 + SONG_VIDEO_MISS_TTL_MS - 1)).toBeNull();
    expect(getCachedSongVideo(local, 5_000 + SONG_VIDEO_MISS_TTL_MS)).toBeUndefined();
  });

  it("различает треки с разными ссылками и очищается", () => {
    const first = track("youtube", "youtube:abc", "https://www.youtube.com/watch?v=abc");
    const second = track("youtube", "youtube:abc", "https://youtu.be/xyz");
    expect(songVideoCacheKey(first)).not.toBe(songVideoCacheKey(second));

    cacheSongVideo(first, "https://example.test/one.mp4", 0);
    expect(getCachedSongVideo(second, 0)).toBeUndefined();
    expect(getCachedSongVideo(first, 0)).toBe("https://example.test/one.mp4");

    clearSongVideoCache();
    expect(getCachedSongVideo(first, 0)).toBeUndefined();
  });
});
