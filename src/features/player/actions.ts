import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import type { MiniPlayerState } from "../../shared/types";
import { useLibraryStore } from "../library/libraryStore";
import { useUiStore } from "./uiStore";
import { player } from "./controller";
import { usePlayerStore } from "./playerStore";

/** Переключает мини-режим через бэкенд (окно меняет размер и закрепляется поверх). */
export async function setMiniMode(enabled: boolean): Promise<void> {
  try {
    if (isTauriRuntime()) {
      await invokeCommand("set_mini_mode", { enabled });
    }
    useUiStore.getState().setMiniMode(enabled);
    useUiStore.getState().setWindowHidden(false);
  } catch (error) {
    useUiStore.getState().toast(errorMessage(error), "error");
  }
}

export async function toggleMiniMode(): Promise<void> {
  await setMiniMode(!useUiStore.getState().miniMode);
}

/**
 * Действие горячей клавиши «Показать / скрыть мини-плеер»:
 * — в обычном окне включает мини-плеер;
 * — в мини-режиме прячет окно, а повторное нажатие показывает его снова.
 */
export async function toggleMiniPlayerVisible(): Promise<void> {
  if (!isTauriRuntime()) {
    await toggleMiniMode();
    return;
  }
  try {
    const state = await invokeCommand<MiniPlayerState>("toggle_mini_player");
    const ui = useUiStore.getState();
    ui.setMiniMode(state.mini);
    ui.setWindowHidden(!state.visible);
  } catch (error) {
    useUiStore.getState().toast(errorMessage(error), "error");
  }
}

export async function toggleFavoriteCurrent(): Promise<void> {
  const { current } = usePlayerStore.getState();
  if (!current) {
    useUiStore.getState().toast("Нет активного трека", "info");
    return;
  }
  await useLibraryStore.getState().toggleFavorite(current);
}

/** Обработка действий из горячих клавиш, трея и медиа-клавиш. */
export function runPlayerAction(action: string): void {
  const ui = useUiStore.getState();
  switch (action) {
    case "play_pause":
    case "toggle":
      void player.togglePlay();
      break;
    case "play":
      player.resume();
      break;
    case "pause":
      player.pause();
      break;
    case "stop":
      player.stop();
      break;
    case "next":
      void player.next();
      break;
    case "previous":
      void player.previous();
      break;
    case "mute":
      player.toggleMute();
      break;
    case "mic_toggle":
      void player.toggleMicBroadcast();
      break;
    case "favorite":
      void toggleFavoriteCurrent();
      break;
    case "mini":
      void toggleMiniMode();
      break;
    case "mini_visible":
      void toggleMiniPlayerVisible();
      break;
    case "lyrics":
      if (!ui.miniMode) ui.setLyricsOpen(!ui.lyricsOpen);
      break;
    case "queue":
      if (!ui.miniMode) ui.setQueueOpen(!ui.queueOpen);
      break;
    default:
      break;
  }
}
