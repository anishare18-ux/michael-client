import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { isTauriRuntime, errorMessage, invokeCommand } from "../shared/ipc";
import type { GameModeEvent, NowPlayingInfo } from "../shared/types";
import { useLibraryStore } from "../features/library/libraryStore";
import { player } from "../features/player/controller";
import { usePlayerStore } from "../features/player/playerStore";
import { useUiStore } from "../features/player/uiStore";
import { runPlayerAction } from "../features/player/actions";
import { useAppInfoStore } from "../features/settings/appInfoStore";
import { useSettingsStore } from "../features/settings/settingsStore";
import { applyThemeToDocument } from "../features/themes/themes";
import { useActiveTheme } from "../features/themes/themeStore";

/**
 * Связывает React-приложение с системными событиями Tauri:
 * трей, глобальные горячие клавиши, режим «Игра», свёрнутость окна, SMTC.
 */
export function useSystemBridge(): void {
  const theme = useActiveTheme();
  const coverA = usePlayerStore((s) => s.palette?.a ?? null);
  const coverB = usePlayerStore((s) => s.palette?.b ?? null);
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const durationMs = usePlayerStore((s) => s.durationMs);

  const gameWasPlaying = useRef(false);
  const gamePrevMuted = useRef(false);
  const gamePausedByMode = useRef(false);

  // Тема и палитра обложки → CSS-переменные.
  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (coverA) root.style.setProperty("--cover-a", coverA);
    else root.style.removeProperty("--cover-a");
    if (coverB) root.style.setProperty("--cover-b", coverB);
    else root.style.removeProperty("--cover-b");
  }, [coverA, coverB]);

  // Первичная загрузка данных и системных обработчиков.
  useEffect(() => {
    void useLibraryStore.getState().init();
    void useAppInfoStore.getState().load();
    if (!isTauriRuntime()) return;

    const cleanups: Array<() => void> = [];
    let disposed = false;
    const register = async () => {
      const subscriptions = await Promise.all([
        listen<string>("tray-action", (event) => runPlayerAction(event.payload)),
        listen<string>("global-action", (event) => runPlayerAction(event.payload)),
        listen<{ action: string; positionMs?: number; deltaMs?: number }>("media-control", (event) => {
          const { action, positionMs, deltaMs } = event.payload;
          if (action === "seek" && typeof positionMs === "number") {
            player.seek(positionMs);
          } else if (action === "seek_by" && typeof deltaMs === "number") {
            player.seekBy(deltaMs);
          } else {
            runPlayerAction(action);
          }
        }),
        listen<GameModeEvent>("game-mode", (event) => {
          const { active, process } = event.payload;
          const ui = useUiStore.getState();
          const settings = useSettingsStore.getState();
          ui.setGameActive(active ? (process ?? "игра") : null);
          if (!settings.gameModeEnabled) return;

          if (active) {
            const state = usePlayerStore.getState();
            gameWasPlaying.current = state.isPlaying;
            if (settings.gameModeMode === "pause") {
              gamePausedByMode.current = state.isPlaying;
              if (state.isPlaying) player.pause();
            } else {
              gamePausedByMode.current = false;
              gamePrevMuted.current = state.muted;
              if (!state.muted) player.setMuted(true);
            }
            ui.toast(
              `Режим «Игра»: ${process ?? "игра"} — ${settings.gameModeMode === "pause" ? "воспроизведение приостановлено" : "звук выключен"}`,
              "info",
            );
          } else {
            if (settings.gameModeMode === "pause") {
              if (gamePausedByMode.current) player.resume();
            } else if (gamePrevMuted.current === false) {
              player.setMuted(false);
            }
            gamePausedByMode.current = false;
            ui.toast("Режим «Игра» завершён — звук восстановлен", "info");
          }
        }),
        listen("window-hidden", () => useUiStore.getState().setWindowHidden(true)),
        listen("window-shown", () => useUiStore.getState().setWindowHidden(false)),
      ]);
      if (disposed) {
        for (const unlisten of subscriptions) unlisten();
      } else {
        for (const unlisten of subscriptions) cleanups.push(unlisten);
      }
    };
    void register().catch(() => undefined);

    const onVisibility = () => {
      useUiStore.getState().setWindowHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      for (const cleanup of cleanups) cleanup();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Горячие клавиши → бэкенд.
  const hotkeys = useSettingsStore((s) => s.hotkeys);
  const hotkeysReady = useRef(false);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const first = !hotkeysReady.current;
    hotkeysReady.current = true;
    invokeCommand<string[]>("set_hotkeys", { bindings: hotkeys })
      .then((warnings) => {
        if (warnings.length > 0 && !first) {
          useUiStore.getState().toast(`Не удалось назначить: ${warnings.join("; ")}`, "error");
        }
      })
      .catch((error) => useUiStore.getState().toast(errorMessage(error), "error"));
  }, [hotkeys]);

  // Список процессов для режима «Игра».
  const gameEnabled = useSettingsStore((s) => s.gameModeEnabled);
  const gameProcesses = useSettingsStore((s) => s.gameProcesses);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void invokeCommand("set_game_watch", { processes: gameEnabled ? gameProcesses : [] }).catch(() => undefined);
  }, [gameEnabled, gameProcesses]);

  // Закрытие в трей.
  const closeToTray = useSettingsStore((s) => s.closeToTray);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    void invokeCommand("set_close_to_tray", { enabled: closeToTray }).catch(() => undefined);
  }, [closeToTray]);

  // Now Playing → Windows SMTC.
  useEffect(() => {
    if (!isTauriRuntime() || !current) return;
    const info: NowPlayingInfo = {
      title: current.title,
      artist: current.artist,
      album: current.album,
      coverUrl: current.coverUrl,
      durationMs: durationMs > 0 ? durationMs : current.durationMs,
      playing: isPlaying,
    };
    const timer = window.setTimeout(() => {
      void invokeCommand("update_now_playing", { info }).catch(() => undefined);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [current, isPlaying, durationMs]);
}
