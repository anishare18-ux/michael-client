import { create } from "zustand";
import type { Track } from "../../shared/types";

export type ViewId =
  | "home"
  | "search"
  | "online"
  | "library"
  | "playlists"
  | "favorites"
  | "history"
  | "settings"
  | "now-playing";

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
}

interface UiState {
  view: ViewId;
  playlistId: string | null;
  queueOpen: boolean;
  lyricsOpen: boolean;
  miniMode: boolean;
  gameActive: boolean;
  gameProcess: string | null;
  windowHidden: boolean;
  addToPlaylistTrack: Track | null;
  toasts: Toast[];
  searchFocusNonce: number;
  requestSearchFocus: () => void;
  navigate: (view: ViewId, playlistId?: string | null) => void;
  openPlaylist: (playlistId: string) => void;
  setQueueOpen: (open: boolean) => void;
  setLyricsOpen: (open: boolean) => void;
  setMiniMode: (mini: boolean) => void;
  setGameActive: (process: string | null) => void;
  setWindowHidden: (hidden: boolean) => void;
  openAddToPlaylist: (track: Track) => void;
  closeAddToPlaylist: () => void;
  toast: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 0;

export const useUiStore = create<UiState>((set, get) => ({
  view: "home",
  playlistId: null,
  queueOpen: false,
  lyricsOpen: false,
  miniMode: false,
  gameActive: false,
  gameProcess: null,
  windowHidden: typeof document !== "undefined" ? document.hidden : false,
  addToPlaylistTrack: null,
  toasts: [],
  searchFocusNonce: 0,
  requestSearchFocus: () => set((state) => ({ searchFocusNonce: state.searchFocusNonce + 1 })),

  navigate: (view, playlistId = null) =>
    set({
      view,
      playlistId: view === "playlists" ? playlistId : null,
      queueOpen: false,
      lyricsOpen: false,
    }),
  openPlaylist: (playlistId) =>
    set({ view: "playlists", playlistId, queueOpen: false, lyricsOpen: false }),
  setQueueOpen: (open) => set((state) => ({ queueOpen: open, lyricsOpen: open ? false : state.lyricsOpen })),
  setLyricsOpen: (open) => set((state) => ({ lyricsOpen: open, queueOpen: open ? false : state.queueOpen })),
  setMiniMode: (mini) => set({ miniMode: mini, queueOpen: false, lyricsOpen: false }),
  setGameActive: (process) => set({ gameActive: process !== null, gameProcess: process }),
  setWindowHidden: (hidden) => set({ windowHidden: hidden }),
  openAddToPlaylist: (track) => set({ addToPlaylistTrack: track }),
  closeAddToPlaylist: () => set({ addToPlaylistTrack: null }),

  toast: (message, tone = "info") => {
    const id = ++toastSeq;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, tone }] }));
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        if (get().toasts.some((toast) => toast.id === id)) {
          set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
        }
      }, 4200);
    }
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
