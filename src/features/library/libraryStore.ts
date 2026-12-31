import { create } from "zustand";
import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import type {
  Folder,
  HistoryEntry,
  OfflineDownloadResult,
  OfflineImportReport,
  Playlist,
  RemoveLocalTrackResult,
  ScanReport,
  Track,
} from "../../shared/types";
import { fallbackQueries, pickYouTubeFallback } from "../catalog/youtubeFallback";
import { useUiStore } from "../player/uiStore";

function describeReport(report: ScanReport): string {
  const parts = [`добавлено ${report.added}`, `обновлено ${report.updated}`];
  if (report.removed > 0) parts.push(`удалено ${report.removed}`);
  if (report.skipped > 0) parts.push(`пропущено ${report.skipped}`);
  return `Сканирование завершено: ${parts.join(", ")}.`;
}

interface LibraryState {
  tracks: Track[];
  folders: Folder[];
  playlists: Playlist[];
  favorites: Track[];
  favoriteIds: Record<string, true>;
  history: HistoryEntry[];
  initialLoading: boolean;
  scanning: boolean;
  importing: boolean;
  downloadingIds: Record<string, true>;
  playlistVersion: number;

  init: () => Promise<void>;
  refreshTracks: () => Promise<void>;
  refreshFolders: () => Promise<void>;
  refreshPlaylists: () => Promise<void>;
  refreshFavorites: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  clearHistory: () => Promise<void>;
  addFolder: () => Promise<void>;
  rescan: () => Promise<void>;
  removeFolder: (path: string) => Promise<void>;
  importOfflineFiles: () => Promise<void>;
  downloadTrack: (track: Track) => Promise<boolean>;
  removeLocalTrack: (track: Track) => Promise<boolean>;
  toggleFavorite: (track: Track) => Promise<boolean>;
  createPlaylist: (name: string) => Promise<Playlist | null>;
  renamePlaylist: (id: string, name: string) => Promise<boolean>;
  deletePlaylist: (id: string) => Promise<boolean>;
  loadPlaylistTracks: (id: string) => Promise<Track[]>;
  addTrackToPlaylist: (playlistId: string, track: Track) => Promise<boolean>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<boolean>;
  moveTrackInPlaylist: (playlistId: string, trackId: string, delta: number) => Promise<boolean>;
}

export const useLibraryStore = create<LibraryState>((set, get) => ({
  tracks: [],
  folders: [],
  playlists: [],
  favorites: [],
  favoriteIds: {},
  history: [],
  initialLoading: true,
  scanning: false,
  importing: false,
  downloadingIds: {},
  playlistVersion: 0,

  init: async () => {
    if (!isTauriRuntime()) {
      set({ initialLoading: false });
      return;
    }
    set({ initialLoading: true });
    await Promise.allSettled([
      get().refreshTracks(),
      get().refreshFolders(),
      get().refreshPlaylists(),
      get().refreshFavorites(),
    ]);
    set({ initialLoading: false });
  },

  refreshTracks: async () => {
    try {
      const tracks = await invokeCommand<Track[]>("list_tracks");
      set({ tracks });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  refreshFolders: async () => {
    try {
      const folders = await invokeCommand<Folder[]>("list_folders");
      set({ folders });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  refreshPlaylists: async () => {
    try {
      const playlists = await invokeCommand<Playlist[]>("list_playlists");
      set({ playlists });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  refreshFavorites: async () => {
    try {
      const favorites = await invokeCommand<Track[]>("list_favorites");
      const favoriteIds: Record<string, true> = {};
      for (const track of favorites) favoriteIds[track.id] = true;
      set({ favorites, favoriteIds });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  refreshHistory: async () => {
    try {
      const history = await invokeCommand<HistoryEntry[]>("list_history", { limit: 150 });
      set({ history });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  clearHistory: async () => {
    try {
      await invokeCommand("clear_history");
      set({ history: [] });
      useUiStore.getState().toast("История прослушиваний очищена", "info");
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    }
  },

  addFolder: async () => {
    try {
      const picked = await invokeCommand<{ path: string } | null>("pick_folder");
      if (!picked) return;
      set({ scanning: true });
      const report = await invokeCommand<ScanReport>("add_folder", { path: picked.path });
      await Promise.all([get().refreshTracks(), get().refreshFolders()]);
      useUiStore.getState().toast(describeReport(report), "success");
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    } finally {
      set({ scanning: false });
    }
  },

  rescan: async () => {
    set({ scanning: true });
    try {
      const report = await invokeCommand<ScanReport>("rescan_library");
      await Promise.all([get().refreshTracks(), get().refreshFolders(), get().refreshFavorites()]);
      useUiStore.getState().toast(describeReport(report), "success");
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    } finally {
      set({ scanning: false });
    }
  },

  removeFolder: async (path) => {
    set({ scanning: true });
    try {
      const removed = await invokeCommand<number>("remove_folder", { path });
      await Promise.all([
        get().refreshTracks(),
        get().refreshFolders(),
        get().refreshFavorites(),
        get().refreshPlaylists(),
        get().refreshHistory(),
      ]);
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      useUiStore.getState().toast(`Папка удалена из библиотеки. Убрано треков: ${removed}.`, "success");
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    } finally {
      set({ scanning: false });
    }
  },

  importOfflineFiles: async () => {
    try {
      const paths = await invokeCommand<string[]>("pick_audio_files");
      if (!paths || paths.length === 0) return;
      set({ importing: true });
      const report = await invokeCommand<OfflineImportReport>("import_audio_files", { paths });
      await Promise.all([
        get().refreshTracks(),
        get().refreshFavorites(),
        get().refreshPlaylists(),
        get().refreshHistory(),
      ]);
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      const parts: string[] = [];
      if (report.added > 0) parts.push(`добавлено ${report.added}`);
      if (report.existing > 0) parts.push(`уже в библиотеке ${report.existing}`);
      if (report.skipped > 0) parts.push(`пропущено ${report.skipped}`);
      let message = `Офлайн-библиотека: ${parts.length > 0 ? parts.join(", ") : "ничего не добавлено"}.`;
      if (report.errors.length > 0) message += ` ${report.errors[0]}`;
      useUiStore
        .getState()
        .toast(message, report.added > 0 ? "success" : report.skipped > 0 ? "error" : "info");
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
    } finally {
      set({ importing: false });
    }
  },

  downloadTrack: async (track) => {
    if (track.provider === "local") return false;
    if (get().downloadingIds[track.id]) return false;
    set((state) => ({ downloadingIds: { ...state.downloadingIds, [track.id]: true } }));
    try {
      // Для Spotify-трека скачиваем не поток Spotify (его нет), а найденную публичную
      // версию на YouTube; метаданные и обложку берём из карточки Spotify.
      let source: Track | null = track.provider === "youtube" ? track : null;
      if (!source && track.provider === "spotify") {
        for (const query of fallbackQueries(track)) {
          try {
            const results = await invokeCommand<Track[]>("online_search", {
              query,
              source: "youtube",
              limit: 10,
            });
            const match = pickYouTubeFallback(track, results);
            if (match) {
              source = match;
              break;
            }
          } catch {
            // Сеть/yt-dlp не ответили — пробуем следующий вариант запроса.
          }
        }
      }
      if (!source) {
        useUiStore
          .getState()
          .toast(`Не удалось найти «${track.title}» на YouTube для сохранения в офлайн.`, "error");
        return false;
      }
      const metadata = track.provider === "spotify" ? track : null;
      const result = await invokeCommand<OfflineDownloadResult>("download_offline_track", {
        track: source,
        metadata,
      });
      await Promise.all([
        get().refreshTracks(),
        get().refreshFavorites(),
        get().refreshPlaylists(),
        get().refreshHistory(),
      ]);
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      const size = result.bytes > 0 ? ` (${(result.bytes / (1024 * 1024)).toFixed(1)} МБ)` : "";
      useUiStore
        .getState()
        .toast(
          result.added
            ? `«${result.title}» — ${result.artist} сохранён в офлайн-библиотеку${size}.`
            : `«${result.title}» уже есть в офлайн-библиотеке.`,
          result.added ? "success" : "info",
        );
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    } finally {
      set((state) => {
        const next = { ...state.downloadingIds };
        delete next[track.id];
        return { downloadingIds: next };
      });
    }
  },

  removeLocalTrack: async (track) => {
    try {
      const result = await invokeCommand<RemoveLocalTrackResult>("remove_local_track", { trackId: track.id });
      await Promise.all([
        get().refreshTracks(),
        get().refreshFolders(),
        get().refreshFavorites(),
        get().refreshPlaylists(),
        get().refreshHistory(),
      ]);
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      useUiStore
        .getState()
        .toast(
          result.deletedFile
            ? `«${track.title}» удалён из офлайн-библиотеки вместе с файлом.`
            : `«${track.title}» убран из библиотеки; файл в исходной папке сохранён.`,
          "info",
        );
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },

  toggleFavorite: async (track) => {
    const wasFavorite = Boolean(get().favoriteIds[track.id]);
    try {
      await invokeCommand("set_favorite", { track, favorite: !wasFavorite });
      await get().refreshFavorites();
      useUiStore
        .getState()
        .toast(wasFavorite ? "Убрано из избранного" : "Добавлено в избранное", wasFavorite ? "info" : "success");
      return !wasFavorite;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return wasFavorite;
    }
  },

  createPlaylist: async (name) => {
    try {
      const playlist = await invokeCommand<Playlist>("create_playlist", { name });
      await get().refreshPlaylists();
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      return playlist;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return null;
    }
  },

  renamePlaylist: async (id, name) => {
    try {
      await invokeCommand("rename_playlist", { playlist: id, name });
      await get().refreshPlaylists();
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },

  deletePlaylist: async (id) => {
    try {
      await invokeCommand("delete_playlist", { playlist: id });
      await get().refreshPlaylists();
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      useUiStore.getState().toast("Плейлист удалён", "info");
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },

  loadPlaylistTracks: async (id) => {
    try {
      return await invokeCommand<Track[]>("list_playlist_tracks", { playlist: id });
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return [];
    }
  },

  addTrackToPlaylist: async (playlistId, track) => {
    try {
      await invokeCommand("add_to_playlist", { playlist: playlistId, track });
      await get().refreshPlaylists();
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      const playlist = get().playlists.find((item) => item.id === playlistId);
      useUiStore.getState().toast(`Добавлено в плейлист «${playlist?.name ?? "Плейлист"}»`, "success");
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },

  removeTrackFromPlaylist: async (playlistId, trackId) => {
    try {
      await invokeCommand("remove_from_playlist", { playlist: playlistId, trackId });
      await get().refreshPlaylists();
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },

  moveTrackInPlaylist: async (playlistId, trackId, delta) => {
    try {
      await invokeCommand("move_playlist_track", { playlist: playlistId, trackId, delta });
      set((state) => ({ playlistVersion: state.playlistVersion + 1 }));
      return true;
    } catch (error) {
      useUiStore.getState().toast(errorMessage(error), "error");
      return false;
    }
  },
}));
