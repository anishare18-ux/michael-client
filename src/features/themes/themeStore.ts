import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  PRESETS,
  PRESET_IDS,
  cloneTheme,
  parseThemeFile,
  serializeTheme,
  upgradeTheme,
  type PresetThemeId,
  type ThemeId,
  type ThemeSettings,
} from "./themes";

interface ThemeState {
  activeId: ThemeId;
  custom: ThemeSettings | null;
  setActive: (id: ThemeId) => void;
  forkCustom: () => void;
  updateCustom: (patch: Partial<Omit<ThemeSettings, "id">>) => void;
  resetCustom: () => void;
  importTheme: (raw: string) => ThemeSettings;
  exportTheme: () => string;
  activeTheme: () => ThemeSettings;
}

function defaultCustom(): ThemeSettings {
  return { ...cloneTheme(PRESETS.dark), id: "custom", name: "Моя тема" };
}

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (PRESET_IDS.includes(value as PresetThemeId) || value === "custom");
}

/**
 * Приводит сохранённое хранилище темы к актуальному формату.
 * Нужна для миграции v1 → v2: в старых пользовательских темах не было обоев и текстур пузырей.
 */
export function upgradePersistedTheme(persisted: unknown): { activeId: ThemeId; custom: ThemeSettings | null } {
  if (!persisted || typeof persisted !== "object") {
    return { activeId: "dark", custom: null };
  }
  const raw = persisted as { activeId?: unknown; custom?: unknown };
  const custom =
    raw.custom && typeof raw.custom === "object" && !Array.isArray(raw.custom)
      ? upgradeTheme(raw.custom as ThemeSettings)
      : null;
  const activeId = isThemeId(raw.activeId) ? raw.activeId : "dark";
  return { activeId, custom };
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      activeId: "dark",
      custom: null,
      activeTheme: () => {
        const { activeId, custom } = get();
        if (activeId === "custom") return custom ? upgradeTheme(custom) : defaultCustom();
        return PRESETS[activeId as PresetThemeId] ?? PRESETS.dark;
      },
      setActive: (id) => {
        if (id === "custom") {
          set((state) => ({ activeId: "custom", custom: state.custom ? upgradeTheme(state.custom) : defaultCustom() }));
        } else {
          set({ activeId: id });
        }
      },
      forkCustom: () => {
        const base = get().activeTheme();
        set({ custom: { ...cloneTheme(base), id: "custom", name: "Моя тема" }, activeId: "custom" });
      },
      updateCustom: (patch) => {
        const current = get().custom ? upgradeTheme(get().custom as ThemeSettings) : cloneTheme(get().activeTheme());
        const merged: ThemeSettings = {
          ...current,
          ...patch,
          wallpaper: patch.wallpaper ? { ...current.wallpaper, ...patch.wallpaper } : current.wallpaper,
          bubbleTexture: patch.bubbleTexture
            ? { ...current.bubbleTexture, ...patch.bubbleTexture }
            : current.bubbleTexture,
          id: "custom",
        };
        set({ custom: upgradeTheme(merged), activeId: "custom" });
      },
      resetCustom: () => set({ custom: defaultCustom(), activeId: "custom" }),
      importTheme: (raw) => {
        const parsed = parseThemeFile(raw);
        const theme: ThemeSettings = { ...parsed, id: "custom", name: parsed.name || "Импортированная тема" };
        set({ custom: theme, activeId: "custom" });
        return theme;
      },
      exportTheme: () => serializeTheme(get().activeTheme()),
    }),
    {
      name: "sphera-theme",
      version: 2,
      migrate: (persisted) => upgradePersistedTheme(persisted) as ThemeState,
      partialize: (state) => ({ activeId: state.activeId, custom: state.custom }),
    },
  ),
);

/** Реактивный селектор активной темы (пресет или пользовательская). */
export function useActiveTheme(): ThemeSettings {
  const activeId = useThemeStore((state) => state.activeId);
  const custom = useThemeStore((state) => state.custom);
  if (activeId === "custom") {
    return custom ?? { ...cloneTheme(PRESETS.dark), id: "custom", name: "Моя тема" };
  }
  return PRESETS[activeId as PresetThemeId] ?? PRESETS.dark;
}

export { PRESET_IDS };
