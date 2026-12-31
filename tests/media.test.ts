import { describe, expect, it } from "vitest";
import {
  extractYouTubeId,
  parseAssetRef,
  resolveAssetUrl,
  youtubeEmbedUrl,
  youtubeThumbUrl,
} from "../src/shared/media";

describe("asset-ссылки тем", () => {
  it("parseAssetRef принимает только безопасные имена файлов", () => {
    expect(parseAssetRef("asset://abc123.png")).toBe("abc123.png");
    expect(parseAssetRef("asset://my-file_1.webm")).toBe("my-file_1.webm");
    expect(parseAssetRef("asset://../secret.png")).toBeNull();
    expect(parseAssetRef("asset://a/b.png")).toBeNull();
    expect(parseAssetRef("asset://")).toBeNull();
    expect(parseAssetRef("https://example.com/a.png")).toBeNull();
    expect(parseAssetRef(null)).toBeNull();
  });

  it("resolveAssetUrl преобразует asset-ссылку через медиасервер и пропускает https", () => {
    expect(resolveAssetUrl("asset://abc.png", 5000)).toBe("http://127.0.0.1:5000/asset/abc.png");
    expect(resolveAssetUrl("asset://abc.png", null)).toBeNull();
    expect(resolveAssetUrl("asset://bad/name.png", 5000)).toBeNull();
    expect(resolveAssetUrl("https://cdn.example.com/v.mp4", 5000)).toBe("https://cdn.example.com/v.mp4");
    expect(resolveAssetUrl("http://example.com/a.png", 5000)).toBe("http://example.com/a.png");
    expect(resolveAssetUrl("javascript:alert(1)", 5000)).toBeNull();
    expect(resolveAssetUrl("", 5000)).toBeNull();
  });
});

describe("YouTube для обоев", () => {
  it("extractYouTubeId понимает разные форматы ссылок", () => {
    expect(extractYouTubeId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(extractYouTubeId("https://www.youtube.com/live/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("extractYouTubeId отклоняет чужие домены и некорректные ID", () => {
    expect(extractYouTubeId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(extractYouTubeId("javascript:alert(1)")).toBeNull();
    expect(extractYouTubeId("short")).toBeNull();
    expect(extractYouTubeId("https://youtu.be/abcdefghijkl")).toBeNull();
    expect(extractYouTubeId("dQw4w9WgXcQextra")).toBeNull();
    expect(extractYouTubeId("")).toBeNull();
    expect(extractYouTubeId(null)).toBeNull();
  });

  it("youtubeEmbedUrl и youtubeThumbUrl собирают безопасные адреса", () => {
    const embed = youtubeEmbedUrl("dQw4w9WgXcQ");
    expect(embed).toContain("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?");
    expect(embed).toContain("autoplay=1");
    expect(embed).toContain("mute=1");
    expect(embed).toContain("controls=0");
    expect(embed).toContain("playlist=dQw4w9WgXcQ");
    expect(youtubeEmbedUrl("bad")).toBeNull();
    expect(youtubeThumbUrl("dQw4w9WgXcQ")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(youtubeThumbUrl("bad")).toBeNull();
  });
});
