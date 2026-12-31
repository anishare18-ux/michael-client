import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TrackList } from "../src/components/TrackList";
import { useLibraryStore } from "../src/features/library/libraryStore";
import { useUiStore } from "../src/features/player/uiStore";
import type { Track } from "../src/shared/types";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("../src/shared/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/ipc")>();
  return {
    ...actual,
    isTauriRuntime: () => true,
    invokeCommand: (...args: unknown[]) => invokeMock(...args),
  };
});

function makeTrack(partial: Partial<Track> & Pick<Track, "id" | "provider" | "title">): Track {
  return {
    artist: "Imagine Dragons",
    album: "",
    albumArtist: "",
    genre: "",
    durationMs: 204_000,
    year: null,
    trackNo: null,
    sourceUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    coverUrl: null,
    bitrate: null,
    format: null,
    addedAt: 0,
    ...partial,
  };
}

const youtubeTrack = makeTrack({
  id: "youtube:abc",
  provider: "youtube",
  title: "Imagine Dragons - Thunder",
});
const spotifyTrack = makeTrack({
  id: "spotify:thunder",
  provider: "spotify",
  title: "Thunder",
  artist: "Imagine Dragons",
  album: "Evolve",
  sourceUrl: "https://open.spotify.com/track/thunder",
});
const localTrack = makeTrack({
  id: "local:1",
  provider: "local",
  title: "Локальная песня",
  sourceUrl: "C:\\Music\\local.mp3",
});

function mockDownloadBackend(overrides: { search?: (query: string) => Track[]; download?: unknown } = {}) {
  invokeMock.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    switch (command) {
      case "online_search":
        return overrides.search ? overrides.search(String(args?.query ?? "")) : [];
      case "download_offline_track":
        return (
          overrides.download ?? {
            added: true,
            title: "Thunder",
            artist: "Imagine Dragons",
            bytes: 4_400_000,
          }
        );
      case "list_tracks":
        return [];
      case "list_favorites":
        return [];
      case "list_playlists":
        return [];
      case "list_history":
        return [];
      default:
        throw new Error(`Неожиданная команда в тесте: ${command}`);
    }
  });
}

describe("скачивание из онлайн-поиска в офлайн-библиотеку", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useUiStore.setState({ toasts: [] });
    useLibraryStore.setState({
      tracks: [],
      favorites: [],
      favoriteIds: {},
      playlists: [],
      history: [],
      downloadingIds: {},
      playlistVersion: 0,
    });
  });

  it("YouTube-трек скачивается напрямую и показывает размер в уведомлении", async () => {
    mockDownloadBackend();
    const ok = await useLibraryStore.getState().downloadTrack(youtubeTrack);
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("download_offline_track", {
      track: youtubeTrack,
      metadata: null,
    });
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual(
      expect.arrayContaining(["list_tracks", "list_favorites", "list_playlists", "list_history"]),
    );
    const toast = useUiStore.getState().toasts.at(-1);
    expect(toast?.tone).toBe("success");
    expect(toast?.message).toContain("Thunder");
    expect(toast?.message).toContain("офлайн-библиотеку");
    expect(toast?.message).toContain("4.2 МБ");
    expect(useLibraryStore.getState().downloadingIds).toEqual({});
    expect(useLibraryStore.getState().playlistVersion).toBe(1);
  });

  it("для Spotify ищет публичную версию на YouTube и сохраняет её с метаданными Spotify", async () => {
    const found = makeTrack({
      id: "youtube:fallback",
      provider: "youtube",
      title: "Imagine Dragons - Thunder (Official Video)",
      artist: "ImagineDragons",
      durationMs: 206_000,
    });
    mockDownloadBackend({
      search: (query) => (query === "Imagine Dragons Thunder" ? [found] : []),
      download: { added: true, title: "Thunder", artist: "Imagine Dragons", bytes: 5_242_880 },
    });

    const ok = await useLibraryStore.getState().downloadTrack(spotifyTrack);
    expect(ok).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("online_search", {
      query: "Imagine Dragons Thunder",
      source: "youtube",
      limit: 10,
    });
    expect(invokeMock).toHaveBeenCalledWith("download_offline_track", {
      track: found,
      metadata: spotifyTrack,
    });
    const toast = useUiStore.getState().toasts.at(-1);
    expect(toast?.tone).toBe("success");
    expect(toast?.message).toContain("5.0 МБ");
  });

  it("если версия на YouTube не найдена, скачивание не запускается и показывается ошибка", async () => {
    mockDownloadBackend({ search: () => [] });
    const ok = await useLibraryStore.getState().downloadTrack(spotifyTrack);
    expect(ok).toBe(false);
    expect(invokeMock.mock.calls.some(([command]) => command === "download_offline_track")).toBe(false);
    const toast = useUiStore.getState().toasts.at(-1);
    expect(toast?.tone).toBe("error");
    expect(toast?.message).toContain("Не удалось найти");
    expect(useLibraryStore.getState().downloadingIds).toEqual({});
  });

  it("не запускает повторное скачивание того же трека и очищает состояние после ошибки", async () => {
    mockDownloadBackend();
    useLibraryStore.setState({ downloadingIds: { [youtubeTrack.id]: true } });
    expect(await useLibraryStore.getState().downloadTrack(youtubeTrack)).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();

    useLibraryStore.setState({ downloadingIds: {} });
    invokeMock.mockRejectedValueOnce(new Error("yt-dlp завершился с ошибкой"));
    expect(await useLibraryStore.getState().downloadTrack(youtubeTrack)).toBe(false);
    const toast = useUiStore.getState().toasts.at(-1);
    expect(toast?.tone).toBe("error");
    expect(toast?.message).toContain("yt-dlp завершился с ошибкой");
    expect(useLibraryStore.getState().downloadingIds).toEqual({});
  });

  it("TrackList показывает кнопку скачивания только у онлайн-треков и блокирует её во время загрузки", async () => {
    const user = userEvent.setup();
    const onDownload = vi.fn();
    render(
      <TrackList
        tracks={[localTrack, youtubeTrack, spotifyTrack]}
        contextLabel="Поиск"
        onDownload={onDownload}
        downloadingIds={{ [youtubeTrack.id]: true }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Скачать «Локальная песня» в офлайн-библиотеку" }),
    ).not.toBeInTheDocument();

    const busy = screen.getByRole("button", { name: "Скачивание «Imagine Dragons - Thunder» в офлайн…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");

    const spotifyButton = screen.getByRole("button", {
      name: "Скачать «Thunder» в офлайн-библиотеку",
    });
    await user.click(spotifyButton);
    expect(onDownload).toHaveBeenCalledWith(spotifyTrack);
  });

  it("без обработчика onDownload кнопки скачивания не отображаются", () => {
    render(<TrackList tracks={[youtubeTrack, spotifyTrack]} contextLabel="Избранное" />);
    expect(screen.queryByRole("button", { name: /в офлайн-библиотеку/ })).not.toBeInTheDocument();
  });
});
