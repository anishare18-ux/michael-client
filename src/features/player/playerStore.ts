import { create } from "zustand";
import type { RepeatMode, Track } from "../../shared/types";
import type { CoverPalette } from "../themes/palette";

export interface PlayerState {
  current: Track | null;
  queue: Track[];
  index: number;
  isPlaying: boolean;
  isLoading: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  palette: CoverPalette | null;
  error: string | null;
  contextLabel: string;
  micActive: boolean;
  micError: string | null;
}

export const usePlayerStore = create<PlayerState>(() => ({
  current: null,
  queue: [],
  index: -1,
  isPlaying: false,
  isLoading: false,
  positionMs: 0,
  durationMs: 0,
  volume: 0.82,
  muted: false,
  shuffle: false,
  repeat: "off",
  palette: null,
  error: null,
  contextLabel: "",
  micActive: false,
  micError: null,
}));
