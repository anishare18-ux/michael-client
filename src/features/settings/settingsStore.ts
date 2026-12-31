import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { HotkeyBinding } from "../../shared/types";

export type GameModeMode = "pause" | "mute";
export type MotionPreference = "system" | "full" | "reduced";

export const HOTKEY_ACTIONS: { action: string; label: string; description: string }[] = [
  { action: "play_pause", label: "Плей / Пауза", description: "Запуск и пауза текущего трека" },
  { action: "next", label: "Следующий трек", description: "Перейти к следующему треку очереди" },
  { action: "previous", label: "Предыдущий трек", description: "Вернуться к началу или предыдущему треку" },
  { action: "mini", label: "Мини-плеер", description: "Свернуть окно в компактный режим поверх окон или вернуть полный вид" },
  {
    action: "mini_visible",
    label: "Показать / скрыть мини-плеер",
    description: "В обычном режиме включает мини-плеер, а в мини-режиме прячет или снова показывает окно",
  },
  { action: "lyrics", label: "Текст песни", description: "Открыть или закрыть панель текста" },
  { action: "favorite", label: "В избранное", description: "Добавить или убрать текущий трек из избранного" },
  { action: "mute", label: "Без звука", description: "Включить или выключить звук" },
  {
    action: "mic_toggle",
    label: "Трансляция в микрофон",
    description: "Включить или выключить отправку музыки в выбранный виртуальный микрофон",
  },
];

export const DEFAULT_HOTKEYS: HotkeyBinding[] = [
  { action: "play_pause", accelerator: "CommandOrControl+Alt+P" },
  { action: "next", accelerator: "CommandOrControl+Alt+Right" },
  { action: "previous", accelerator: "CommandOrControl+Alt+Left" },
  { action: "mini", accelerator: "CommandOrControl+Alt+M" },
  { action: "mini_visible", accelerator: "CommandOrControl+Alt+H" },
  { action: "lyrics", accelerator: "CommandOrControl+Alt+L" },
  { action: "favorite", accelerator: "CommandOrControl+Alt+F" },
  { action: "mute", accelerator: "CommandOrControl+Alt+U" },
  { action: "mic_toggle", accelerator: "CommandOrControl+Alt+V" },
];

/**
 * Приводит сохранённый список горячих клавиш к актуальному набору действий:
 * очищает некорректные записи и добавляет стандартную комбинацию для новых действий,
 * чтобы после обновления приложения у пользователя появилась, например, «Показать / скрыть мини-плеер».
 */
export function normalizeHotkeys(saved: unknown): HotkeyBinding[] {
  const known = new Set(HOTKEY_ACTIONS.map((item) => item.action));
  const result: HotkeyBinding[] = [];
  const seen = new Set<string>();
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (!item || typeof item !== "object") continue;
      const { action, accelerator } = item as { action?: unknown; accelerator?: unknown };
      if (typeof action !== "string" || typeof accelerator !== "string") continue;
      if (!known.has(action) || seen.has(action)) continue;
      seen.add(action);
      result.push({ action, accelerator: accelerator.slice(0, 80) });
    }
  }
  for (const fallback of DEFAULT_HOTKEYS) {
    if (!seen.has(fallback.action)) {
      result.push({ ...fallback });
    }
  }
  return result;
}

interface SettingsState {
  volume: number;
  muted: boolean;
  closeToTray: boolean;
  hotkeys: HotkeyBinding[];
  gameModeEnabled: boolean;
  gameModeMode: GameModeMode;
  gameProcesses: string[];
  motion: MotionPreference;
  micEnabled: boolean;
  micDeviceId: string;
  micDeviceLabel: string;
  micVolume: number;
  micMuted: boolean;
  micMonitor: boolean;

  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setCloseToTray: (enabled: boolean) => void;
  setHotkeys: (hotkeys: HotkeyBinding[]) => void;
  setGameModeEnabled: (enabled: boolean) => void;
  setGameModeMode: (mode: GameModeMode) => void;
  setGameProcesses: (processes: string[]) => void;
  setMotion: (motion: MotionPreference) => void;
  setMicEnabled: (enabled: boolean) => void;
  setMicDevice: (deviceId: string, label: string) => void;
  setMicVolume: (volume: number) => void;
  setMicMuted: (muted: boolean) => void;
  setMicMonitor: (monitor: boolean) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      volume: 0.82,
      muted: false,
      closeToTray: true,
      hotkeys: DEFAULT_HOTKEYS,
      gameModeEnabled: false,
      gameModeMode: "pause",
      gameProcesses: [],
      motion: "system",
      micEnabled: false,
      micDeviceId: "",
      micDeviceLabel: "",
      micVolume: 0.9,
      micMuted: false,
      micMonitor: true,

      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      setMuted: (muted) => set({ muted }),
      setCloseToTray: (closeToTray) => set({ closeToTray }),
      setHotkeys: (hotkeys) => set({ hotkeys }),
      setGameModeEnabled: (gameModeEnabled) => set({ gameModeEnabled }),
      setGameModeMode: (gameModeMode) => set({ gameModeMode }),
      setGameProcesses: (gameProcesses) => set({ gameProcesses }),
      setMotion: (motion) => set({ motion }),
      setMicEnabled: (micEnabled) => set({ micEnabled }),
      setMicDevice: (micDeviceId, micDeviceLabel) => set({ micDeviceId, micDeviceLabel }),
      setMicVolume: (micVolume) => set({ micVolume: Math.min(1, Math.max(0, micVolume)) }),
      setMicMuted: (micMuted) => set({ micMuted }),
      setMicMonitor: (micMonitor) => set({ micMonitor }),
    }),
    {
      name: "sphera-settings",
      version: 3,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<SettingsState>;
        const next: Partial<SettingsState> = { ...state };
        if (version < 2) {
          next.hotkeys = normalizeHotkeys(state.hotkeys);
        }
        if (version < 3) {
          next.hotkeys = normalizeHotkeys(next.hotkeys ?? state.hotkeys);
          next.micEnabled = state.micEnabled ?? false;
          next.micDeviceId = state.micDeviceId ?? "";
          next.micDeviceLabel = state.micDeviceLabel ?? "";
          next.micVolume = typeof state.micVolume === "number" ? Math.min(1, Math.max(0, state.micVolume)) : 0.9;
          next.micMuted = state.micMuted ?? false;
          next.micMonitor = state.micMonitor ?? true;
        }
        return next as SettingsState;
      },
      partialize: (state) => ({
        volume: state.volume,
        muted: state.muted,
        closeToTray: state.closeToTray,
        hotkeys: state.hotkeys,
        gameModeEnabled: state.gameModeEnabled,
        gameModeMode: state.gameModeMode,
        gameProcesses: state.gameProcesses,
        motion: state.motion,
        micEnabled: state.micEnabled,
        micDeviceId: state.micDeviceId,
        micDeviceLabel: state.micDeviceLabel,
        micVolume: state.micVolume,
        micMuted: state.micMuted,
        micMonitor: state.micMonitor,
      }),
    },
  ),
);
