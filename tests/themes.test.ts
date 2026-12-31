import { beforeEach, describe, expect, it } from "vitest";
import { contrastRatio, mixHex, normalizeHex } from "../src/shared/color";
import {
  BUBBLE_TEXTURES,
  DEFAULT_BUBBLE_TEXTURE,
  DEFAULT_WALLPAPER,
  PRESETS,
  PRESET_IDS,
  THEME_FORMAT_VERSION,
  WALLPAPER_PRESETS,
  applyThemeToDocument,
  parseThemeFile,
  sanitizeBubbleTexture,
  sanitizeWallpaper,
  serializeTheme,
  themeToCssVars,
  upgradeTheme,
  type ThemeSettings,
} from "../src/features/themes/themes";
import { useThemeStore } from "../src/features/themes/themeStore";

function effectivePanel(theme: ThemeSettings): string {
  const vars = themeToCssVars(theme);
  const [r, g, b] = (vars["--panel-rgb"] ?? "0,0,0").split(",").map((part) => Number(part.trim()));
  return `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

describe("темы: пресеты и контраст", () => {
  it("содержит четыре предустановленные темы", () => {
    expect(PRESET_IDS).toEqual(["dark", "light", "neon", "sunset"]);
    for (const id of PRESET_IDS) {
      expect(PRESETS[id].id).toBe(id);
      expect(PRESETS[id].name.length).toBeGreaterThan(0);
    }
  });

  it("все пресеты обеспечивают WCAG AA для основного, вторичного и акцентного текста", () => {
    for (const id of PRESET_IDS) {
      const vars = themeToCssVars(PRESETS[id]);
      const panel = effectivePanel(PRESETS[id]);
      expect(contrastRatio(vars["--text"] ?? "", panel), `${id}: text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--text-muted"] ?? "", panel), `${id}: muted`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--accent-text"] ?? "", panel), `${id}: accent-text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars["--on-accent"] ?? "", vars["--accent"] ?? ""), `${id}: on-accent`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("подбирает контрастный текст и для экстремальных пользовательских тем", () => {
    const custom: ThemeSettings = {
      ...PRESETS.dark,
      id: "custom",
      name: "Кислотная",
      background: "#f7f70a",
      accent: "#fffde0",
      accent2: "#101010",
      panelOpacity: 95,
      font: "serif",
      radius: 36,
      blur: 0,
      bubbleCount: 0,
      bubbleRadius: 36,
      bubbleSpeed: 0.2,
    };
    const vars = themeToCssVars(custom);
    const panel = effectivePanel(custom);
    expect(contrastRatio(vars["--text"] ?? "", panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars["--text-muted"] ?? "", panel)).toBeGreaterThanOrEqual(4.5);
    expect(vars["--radius"]).toBe("36px");
    expect(vars["--radius-sm"]).toBe("22px");
    expect(vars["--blur"]).toBe("0px");
    expect(vars["--is-light"]).toBe("1");
    expect(vars["--font-body"]).toContain("Georgia");
  });

  it("themeToCssVars ограничивает прозрачность панели", () => {
    const low = themeToCssVars({ ...PRESETS.dark, id: "custom", panelOpacity: 0 });
    const high = themeToCssVars({ ...PRESETS.dark, id: "custom", panelOpacity: 500 });
    expect(low["--panel-opacity"]).toBe("0.2");
    expect(high["--panel-opacity"]).toBe("0.95");
  });

  it("applyThemeToDocument записывает переменные и color-scheme", () => {
    applyThemeToDocument(PRESETS.light);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--bg")).toBe(PRESETS.light.background);
    applyThemeToDocument(PRESETS.dark);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });
});

describe("parseThemeFile и serializeTheme", () => {
  it("разбирает валидный JSON и отбрасывает лишние поля", () => {
    const raw = JSON.stringify({
      format: "sphera-theme",
      version: 1,
      name: "  Моя тема  ",
      background: "#101020",
      accent: "#ABCDEF",
      accent2: "#123456",
      panelOpacity: 55,
      blur: 12,
      radius: 18,
      font: "unbounded",
      bubbleCount: 7,
      bubbleSpeed: 1.7,
      bubbleRadius: 100,
      malicious: "<script>",
    });
    const parsed = parseThemeFile(raw);
    expect(parsed).toMatchObject({
      id: "custom",
      name: "Моя тема",
      background: "#101020",
      accent: "#abcdef",
      accent2: "#123456",
      panelOpacity: 55,
      blur: 12,
      radius: 18,
      font: "unbounded",
      bubbleCount: 7,
      bubbleSpeed: 1.7,
      bubbleRadius: 100,
    });
    expect(Object.keys(parsed)).not.toContain("malicious");
  });

  it("обрезает числа до допустимых границ и подставляет значения по умолчанию", () => {
    const parsed = parseThemeFile(
      JSON.stringify({
        name: "Границы",
        background: "#000000",
        accent: "#ffffff",
        panelOpacity: 1000,
        blur: -5,
        radius: "32",
        font: "comic-sans",
        bubbleCount: 999,
        bubbleSpeed: 0.01,
        bubbleRadius: 500,
      }),
    );
    expect(parsed.panelOpacity).toBe(95);
    expect(parsed.blur).toBe(0);
    expect(parsed.radius).toBe(24);
    expect(parsed.font).toBe("manrope");
    expect(parsed.bubbleCount).toBe(30);
    expect(parsed.bubbleSpeed).toBe(0.2);
    expect(parsed.bubbleRadius).toBe(160);
    expect(parsed.accent2).toBe(PRESETS.dark.accent2);
  });

  it("выдаёт понятные ошибки для некорректного файла", () => {
    expect(() => parseThemeFile("{")).toThrowError(/JSON/);
    expect(() => parseThemeFile("[]")).toThrowError(/JSON-объекта/);
    expect(() => parseThemeFile(JSON.stringify({ background: "#000000", accent: "#ffffff" }))).toThrowError(/name/);
    expect(() => parseThemeFile(JSON.stringify({ name: "x", accent: "#ffffff" }))).toThrowError(/background/);
    expect(() => parseThemeFile(JSON.stringify({ name: "x", background: "#000000", accent: "red" }))).toThrowError(
      /accent/,
    );
  });

  it("serializeTheme → parseThemeFile сохраняет тему", () => {
    const custom: ThemeSettings = { ...PRESETS.neon, id: "custom", name: "Неон 2" };
    const parsed = parseThemeFile(serializeTheme(custom));
    expect(parsed).toEqual(custom);
  });

  it("экспортирует тему версии 2 с обоями и текстурой пузырей", () => {
    expect(THEME_FORMAT_VERSION).toBe(2);
    const custom: ThemeSettings = {
      ...PRESETS.dark,
      id: "custom",
      name: "Обои",
      wallpaper: { kind: "youtube", url: "dQw4w9WgXcQ", name: "", dim: 40, blur: 6, fit: "cover" },
      bubbleTexture: { kind: "custom", url: "asset://abc123.png", name: "Шар.png", tint: 30 },
    };
    const exported = JSON.parse(serializeTheme(custom)) as Record<string, unknown>;
    expect(exported.version).toBe(2);
    expect(exported.wallpaper).toEqual(custom.wallpaper);
    expect(exported.bubbleTexture).toEqual(custom.bubbleTexture);
    expect(parseThemeFile(serializeTheme(custom))).toEqual(custom);
  });

  it("тема версии 1 без обоев получает значения по умолчанию", () => {
    const parsed = parseThemeFile(
      JSON.stringify({ format: "sphera-theme", version: 1, name: "Старая", background: "#101020", accent: "#aabbcc" }),
    );
    expect(parsed.wallpaper).toEqual(DEFAULT_WALLPAPER);
    expect(parsed.bubbleTexture).toEqual(DEFAULT_BUBBLE_TEXTURE);
  });

  it("upgradeTheme заполняет отсутствующие обои и текстуру, не теряя старые поля", () => {
    const legacy = { ...PRESETS.neon, id: "custom", name: "Старая" } as Partial<ThemeSettings>;
    delete legacy.wallpaper;
    delete legacy.bubbleTexture;
    const upgraded = upgradeTheme(legacy as unknown as ThemeSettings);
    expect(upgraded.wallpaper).toEqual(DEFAULT_WALLPAPER);
    expect(upgraded.bubbleTexture).toEqual(DEFAULT_BUBBLE_TEXTURE);
    expect(upgraded.accent).toBe(PRESETS.neon.accent);
  });

  it("sanitizeWallpaper проверяет пресеты, ссылки и YouTube", () => {
    expect(WALLPAPER_PRESETS.map((item) => item.id)).toEqual(["aurora", "nebula", "waves", "grid", "orbs", "stars"]);
    expect(sanitizeWallpaper({ kind: "preset", url: "aurora", dim: 200, blur: -4, fit: "contain" })).toEqual({
      kind: "preset",
      url: "aurora",
      name: "",
      dim: 85,
      blur: 0,
      fit: "contain",
    });
    expect(sanitizeWallpaper({ kind: "preset", url: "evil" }).kind).toBe("none");
    expect(sanitizeWallpaper({ kind: "image", url: "asset://abc123.webp", name: "Фон", dim: 30, blur: 4 }).url).toBe(
      "asset://abc123.webp",
    );
    expect(sanitizeWallpaper({ kind: "image", url: "asset://abc123.exe" }).kind).toBe("none");
    expect(sanitizeWallpaper({ kind: "video", url: "https://cdn.example.com/clip.mp4" }).kind).toBe("video");
    expect(sanitizeWallpaper({ kind: "video", url: "javascript:alert(1)" }).kind).toBe("none");
    expect(sanitizeWallpaper({ kind: "image", url: "http://insecure.example.com/a.png" }).kind).toBe("none");
    expect(
      sanitizeWallpaper({ kind: "youtube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10", name: "Клип" }),
    ).toMatchObject({ kind: "youtube", url: "dQw4w9WgXcQ", name: "Клип" });
    expect(sanitizeWallpaper({ kind: "youtube", url: "https://example.com/watch?v=dQw4w9WgXcQ" }).kind).toBe("none");
  });

  it("sanitizeBubbleTexture хранит свою картинку при переключении на встроенную текстуру", () => {
    expect(BUBBLE_TEXTURES.map((item) => item.id)).toEqual(["glass", "neon", "chrome", "holo", "custom"]);
    const custom = sanitizeBubbleTexture({ kind: "custom", url: "asset://tex.png", name: "Текстура", tint: 140 });
    expect(custom).toEqual({ kind: "custom", url: "asset://tex.png", name: "Текстура", tint: 100 });
    const builtin = sanitizeBubbleTexture({ kind: "neon", url: "asset://tex.png", name: "Текстура", tint: 20 });
    expect(builtin).toEqual({ kind: "neon", url: "asset://tex.png", name: "Текстура", tint: 20 });
    expect(sanitizeBubbleTexture({ kind: "chrome", url: "asset://tex.svg" }).url).toBe("");
    expect(sanitizeBubbleTexture({ kind: "custom", url: "https://example.com/a.png" }).kind).toBe("custom");
    expect(sanitizeBubbleTexture({ kind: "custom", url: "asset://a.txt" }).kind).toBe("glass");
    expect(sanitizeBubbleTexture({ kind: "custom" })).toEqual(DEFAULT_BUBBLE_TEXTURE);
  });

  it("палитра панели вычисляется без ошибок для смешения цветов", () => {
    expect(normalizeHex(mixHex("#000000", "#ffffff", 0.25))).toBe("#404040");
  });
});

describe("useThemeStore", () => {
  beforeEach(() => {
    useThemeStore.setState({ activeId: "dark", custom: null });
  });

  it("переключает пресеты", () => {
    useThemeStore.getState().setActive("neon");
    expect(useThemeStore.getState().activeId).toBe("neon");
    expect(useThemeStore.getState().activeTheme().name).toBe("Неон");
  });

  it("создаёт свою тему на основе активной и редактирует её", () => {
    useThemeStore.getState().setActive("light");
    useThemeStore.getState().forkCustom();
    expect(useThemeStore.getState().activeId).toBe("custom");
    expect(useThemeStore.getState().custom?.background).toBe(PRESETS.light.background);

    useThemeStore.getState().updateCustom({ name: "Светлая 2", accent: "#ff0000", bubbleCount: 3 });
    expect(useThemeStore.getState().custom).toMatchObject({ name: "Светлая 2", accent: "#ff0000", bubbleCount: 3 });
    expect(useThemeStore.getState().activeTheme().accent).toBe("#ff0000");
  });

  it("сбрасывает свою тему к тёмной", () => {
    useThemeStore.getState().setActive("sunset");
    useThemeStore.getState().forkCustom();
    useThemeStore.getState().updateCustom({ name: "Тест" });
    useThemeStore.getState().resetCustom();
    expect(useThemeStore.getState().custom).toMatchObject({ name: "Моя тема", background: PRESETS.dark.background });
  });

  it("импортирует и экспортирует тему", () => {
    const raw = JSON.stringify({
      name: "Импорт",
      background: "#112233",
      accent: "#44aaff",
      accent2: "#ffaa44",
      font: "system",
    });
    const imported = useThemeStore.getState().importTheme(raw);
    expect(imported.id).toBe("custom");
    expect(useThemeStore.getState().activeId).toBe("custom");
    expect(useThemeStore.getState().custom?.name).toBe("Импорт");

    const exported = JSON.parse(useThemeStore.getState().exportTheme()) as Record<string, unknown>;
    expect(exported.format).toBe("sphera-theme");
    expect(exported.version).toBe(2);
    expect(exported.wallpaper).toEqual(DEFAULT_WALLPAPER);
    expect(exported.bubbleTexture).toEqual(DEFAULT_BUBBLE_TEXTURE);
    expect(exported.name).toBe("Импорт");
    expect(exported).not.toHaveProperty("id");
    expect(() => useThemeStore.getState().importTheme("not-json")).toThrow();
    expect(useThemeStore.getState().custom?.name).toBe("Импорт");
  });

  it("activeTheme для custom без custom возвращает тему по умолчанию", () => {
    useThemeStore.setState({ activeId: "custom", custom: null });
    const theme = useThemeStore.getState().activeTheme();
    expect(theme.id).toBe("custom");
    expect(theme.name).toBe("Моя тема");
  });
});
