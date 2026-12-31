import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  normalizeHotkeys,
  useSettingsStore,
} from "../src/features/settings/settingsStore";
import {
  clamp,
  fileUrlToPath,
  formatDuration,
  formatTotalDuration,
  pluralRu,
  providerLabel,
} from "../src/shared/format";
import { player } from "../src/features/player/controller";
import { usePlayerStore } from "../src/features/player/playerStore";
import { useUiStore } from "../src/features/player/uiStore";
import type { Track } from "../src/shared/types";

function makeTrack(id: string, title: string, durationMs = 120_000): Track {
  return {
    id,
    provider: "local",
    title,
    artist: "Исполнитель",
    album: "",
    albumArtist: "",
    genre: "",
    durationMs,
    year: null,
    trackNo: null,
    sourceUrl: `C:\\Music\\${title}.mp3`,
    coverUrl: null,
    bitrate: null,
    format: "mp3",
    addedAt: 0,
  };
}

describe("useSettingsStore", () => {
  beforeEach(() => {
    useSettingsStore.setState({
      volume: 0.82,
      muted: false,
      closeToTray: true,
      hotkeys: DEFAULT_HOTKEYS,
      gameModeEnabled: false,
      gameModeMode: "pause",
      gameProcesses: [],
      motion: "system",
    });
  });

  it("ограничивает громкость диапазоном 0…1", () => {
    useSettingsStore.getState().setVolume(2);
    expect(useSettingsStore.getState().volume).toBe(1);
    useSettingsStore.getState().setVolume(-3);
    expect(useSettingsStore.getState().volume).toBe(0);
    useSettingsStore.getState().setVolume(0.35);
    expect(useSettingsStore.getState().volume).toBeCloseTo(0.35, 5);
  });

  it("меняет флаги и настройки режима «Игра»", () => {
    const store = useSettingsStore.getState();
    store.setMuted(true);
    store.setCloseToTray(false);
    store.setGameModeEnabled(true);
    store.setGameModeMode("mute");
    store.setGameProcesses(["dota2.exe"]);
    store.setMotion("reduced");
    const state = useSettingsStore.getState();
    expect(state.muted).toBe(true);
    expect(state.closeToTray).toBe(false);
    expect(state.gameModeEnabled).toBe(true);
    expect(state.gameModeMode).toBe("mute");
    expect(state.gameProcesses).toEqual(["dota2.exe"]);
    expect(state.motion).toBe("reduced");
  });

  it("стандартные горячие клавиши описывают все действия и не конфликтуют", () => {
    const actions = HOTKEY_ACTIONS.map((item) => item.action);
    for (const action of actions) {
      expect(DEFAULT_HOTKEYS.some((binding) => binding.action === action)).toBe(true);
    }
    const normalized = DEFAULT_HOTKEYS.map((binding) => binding.accelerator.toLowerCase());
    expect(new Set(normalized).size).toBe(normalized.length);
    for (const binding of DEFAULT_HOTKEYS) {
      expect(binding.accelerator).toMatch(/^CommandOrControl\+Alt\+/);
    }
  });

  it("сохраняет пользовательские горячие клавиши", () => {
    const custom = [{ action: "play_pause", accelerator: "Alt+Space" }];
    useSettingsStore.getState().setHotkeys(custom);
    expect(useSettingsStore.getState().hotkeys).toEqual(custom);
  });

  it("normalizeHotkeys переносит старые настройки и добавляет новые действия", () => {
    const legacy = [
      { action: "play_pause", accelerator: "Alt+Space" },
      { action: "next", accelerator: "Alt+Right" },
      { action: "soundcloud_old", accelerator: "Alt+Q" },
      { action: "next", accelerator: "Alt+Duplicate" },
      "bad",
      { action: "previous" },
    ];
    const normalized = normalizeHotkeys(legacy);
    expect(normalized.find((item) => item.action === "play_pause")?.accelerator).toBe("Alt+Space");
    expect(normalized.find((item) => item.action === "next")?.accelerator).toBe("Alt+Right");
    expect(normalized.some((item) => item.action === "soundcloud_old")).toBe(false);
    expect(normalized.filter((item) => item.action === "next")).toHaveLength(1);
    expect(normalized.some((item) => item.action === "mini_visible")).toBe(true);
    expect(normalized.some((item) => item.action === "lyrics")).toBe(true);
    expect(normalized).toHaveLength(HOTKEY_ACTIONS.length);
    for (const action of HOTKEY_ACTIONS.map((item) => item.action)) {
      expect(normalized.some((item) => item.action === action)).toBe(true);
    }
  });

  it("normalizeHotkeys устойчив к мусору вместо массива", () => {
    expect(normalizeHotkeys(undefined)).toEqual(DEFAULT_HOTKEYS);
    expect(normalizeHotkeys({ action: "play_pause" })).toEqual(DEFAULT_HOTKEYS);
    expect(normalizeHotkeys("[]")).toEqual(DEFAULT_HOTKEYS);
  });
});

describe("format helpers", () => {
  it("formatDuration форматирует минуты, часы и некорректные значения", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(-100)).toBe("0:00");
    expect(formatDuration(Number.NaN)).toBe("0:00");
    expect(formatDuration(65_000)).toBe("1:05");
    expect(formatDuration(3_723_000)).toBe("1:02:03");
  });

  it("formatTotalDuration округляет до минут и часов", () => {
    expect(formatTotalDuration(59_000)).toBe("1 мин");
    expect(formatTotalDuration(3_600_000)).toBe("1 ч");
    expect(formatTotalDuration(5_400_000)).toBe("1 ч 30 мин");
  });

  it("pluralRu выбирает русскую форму", () => {
    expect(pluralRu(1, "трек", "трека", "треков")).toBe("трек");
    expect(pluralRu(2, "трек", "трека", "треков")).toBe("трека");
    expect(pluralRu(5, "трек", "трека", "треков")).toBe("треков");
    expect(pluralRu(11, "трек", "трека", "треков")).toBe("треков");
    expect(pluralRu(21, "трек", "трека", "треков")).toBe("трек");
    expect(pluralRu(112, "трек", "трека", "треков")).toBe("треков");
  });

  it("providerLabel и fileUrlToPath", () => {
    expect(providerLabel("local")).toBe("Локальная");
    expect(providerLabel("youtube")).toBe("YouTube");
    expect(providerLabel("spotify")).toBe("Spotify");
    expect(providerLabel("soundcloud")).toBe("soundcloud");
    expect(providerLabel("other")).toBe("other");
    expect(fileUrlToPath("file:///C:/Music/%D0%BF%D0%B5%D1%81%D0%BD%D1%8F.mp3")).toBe("C:/Music/песня.mp3");
    expect(fileUrlToPath("not a url")).toBe("not a url");
    expect(clamp(5, 0, 3)).toBe(3);
  });
});

describe("uiStore и очередь плеера", () => {
  beforeEach(() => {
    useUiStore.setState({
      view: "home",
      playlistId: null,
      queueOpen: false,
      lyricsOpen: false,
      miniMode: false,
      gameActive: false,
      gameProcess: null,
      windowHidden: false,
      addToPlaylistTrack: null,
      toasts: [],
      searchFocusNonce: 0,
    });
    usePlayerStore.setState({
      current: null,
      queue: [],
      index: -1,
      isPlaying: false,
      isLoading: false,
      positionMs: 0,
      durationMs: 0,
      error: null,
      contextLabel: "",
    });
  });

  it("навигация сбрасывает выбранный плейлист и умеет запрашивать фокус поиска", () => {
    const ui = useUiStore.getState();
    ui.openPlaylist("pl-1");
    expect(useUiStore.getState()).toMatchObject({ view: "playlists", playlistId: "pl-1" });
    useUiStore.getState().navigate("search");
    expect(useUiStore.getState()).toMatchObject({ view: "search", playlistId: null, queueOpen: false, lyricsOpen: false });
    useUiStore.getState().requestSearchFocus();
    expect(useUiStore.getState().searchFocusNonce).toBe(1);
  });

  it("очередь и текст взаимоисключаются, мини-режим закрывает панели", () => {
    const ui = useUiStore.getState();
    ui.setQueueOpen(true);
    expect(useUiStore.getState()).toMatchObject({ queueOpen: true, lyricsOpen: false });
    useUiStore.getState().setLyricsOpen(true);
    expect(useUiStore.getState()).toMatchObject({ queueOpen: false, lyricsOpen: true });
    useUiStore.getState().setQueueOpen(true);
    useUiStore.getState().setMiniMode(true);
    expect(useUiStore.getState()).toMatchObject({ miniMode: true, queueOpen: false, lyricsOpen: false });
  });

  it("уведомления добавляются и закрываются по id, не более четырёх одновременно", () => {
    const ui = useUiStore.getState();
    ui.toast("Привет", "success");
    ui.toast("Ошибка", "error");
    const toasts = useUiStore.getState().toasts;
    expect(toasts).toHaveLength(2);
    expect(toasts[0]).toMatchObject({ message: "Привет", tone: "success" });
    const firstId = toasts[0]?.id;
    if (firstId) useUiStore.getState().dismissToast(firstId);
    expect(useUiStore.getState().toasts.map((toast) => toast.message)).toEqual(["Ошибка"]);
    for (const index of [1, 2, 3, 4, 5]) useUiStore.getState().toast(`Сообщение ${index}`);
    expect(useUiStore.getState().toasts).toHaveLength(4);
    expect(useUiStore.getState().toasts[0]?.message).toBe("Сообщение 2");
  });

  it("режим «Игра» включает и выключает активность по имени процесса", () => {
    useUiStore.getState().setGameActive("dota2.exe");
    expect(useUiStore.getState()).toMatchObject({ gameActive: true, gameProcess: "dota2.exe" });
    useUiStore.getState().setGameActive(null);
    expect(useUiStore.getState()).toMatchObject({ gameActive: false, gameProcess: null });
  });

  it("очередь: добавление в конец, вставка следующей, удаление и очистка", () => {
    const a = makeTrack("local:a", "A");
    const b = makeTrack("local:b", "B");
    const c = makeTrack("local:c", "C");
    usePlayerStore.setState({ current: a, queue: [a, b], index: 0, contextLabel: "Тест" });

    player.addToQueue(c);
    expect(usePlayerStore.getState().queue.map((track) => track.id)).toEqual(["local:a", "local:b", "local:c"]);
    expect(useUiStore.getState().toasts.at(-1)?.message).toContain("«C» добавлен в очередь");

    player.removeFromQueue(1);
    expect(usePlayerStore.getState().queue.map((track) => track.id)).toEqual(["local:a", "local:c"]);

    player.playNext(b);
    expect(usePlayerStore.getState().queue.map((track) => track.id)).toEqual(["local:a", "local:b", "local:c"]);
    expect(usePlayerStore.getState().index).toBe(0);

    player.clearQueue();
    expect(usePlayerStore.getState().queue.map((track) => track.id)).toEqual(["local:a"]);
    expect(usePlayerStore.getState().index).toBe(0);
  });

  it("нельзя удалить текущий трек из очереди", () => {
    const a = makeTrack("local:a", "A");
    const b = makeTrack("local:b", "B");
    usePlayerStore.setState({ current: a, queue: [a, b], index: 0 });
    player.removeFromQueue(0);
    expect(usePlayerStore.getState().queue).toHaveLength(2);
  });

  it("переключение shuffle и repeat меняет состояние плеера", () => {
    usePlayerStore.setState({ shuffle: false, repeat: "off" });
    player.toggleShuffle();
    expect(usePlayerStore.getState().shuffle).toBe(true);
    player.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe("all");
    player.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe("one");
    player.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe("off");
  });

  it("громкость и mute синхронизируются с настройками", () => {
    useSettingsStore.setState({ volume: 0.82, muted: false });
    player.setVolume(1.7);
    expect(usePlayerStore.getState().volume).toBe(1);
    expect(useSettingsStore.getState().volume).toBe(1);
    player.setMuted(true);
    expect(usePlayerStore.getState().muted).toBe(true);
    expect(useSettingsStore.getState().muted).toBe(true);
    player.toggleMute();
    expect(useSettingsStore.getState().muted).toBe(false);
  });
});
