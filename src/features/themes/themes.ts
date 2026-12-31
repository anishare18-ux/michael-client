import {
  bestTextOn,
  ensureContrast,
  hexToRgba,
  isLightColor,
  mixHex,
  normalizeHex,
  parseHex,
} from "../../shared/color";
import { extractYouTubeId, parseAssetRef } from "../../shared/media";

export type ThemeId = "dark" | "light" | "neon" | "sunset" | "custom";
export type PresetThemeId = Exclude<ThemeId, "custom">;
export type FontChoice = "manrope" | "unbounded" | "system" | "serif";

export type WallpaperKind = "none" | "preset" | "image" | "video" | "youtube";
export type WallpaperFit = "cover" | "contain";

export interface WallpaperSettings {
  kind: WallpaperKind;
  /** Для `preset` — id пресета, для `youtube` — id ролика, для `image`/`video` — asset:// или https-ссылка. */
  url: string;
  /** Отображаемое имя выбранного файла или ссылки. */
  name: string;
  /** Затемнение поверх обоев, 0–85 %. */
  dim: number;
  /** Размытие обоев, 0–24 px. */
  blur: number;
  fit: WallpaperFit;
}

export type BubbleTextureKind = "glass" | "neon" | "chrome" | "holo" | "custom";

export interface BubbleTextureSettings {
  kind: BubbleTextureKind;
  /** Ссылка на изображение для `custom` (asset:// или https://). */
  url: string;
  name: string;
  /** Насколько сильно тонировать свою текстуру цветами темы, 0–100 %. */
  tint: number;
}

export interface ThemeSettings {
  id: ThemeId;
  name: string;
  background: string;
  accent: string;
  accent2: string;
  panelOpacity: number;
  blur: number;
  radius: number;
  font: FontChoice;
  bubbleCount: number;
  bubbleSpeed: number;
  bubbleRadius: number;
  wallpaper: WallpaperSettings;
  bubbleTexture: BubbleTextureSettings;
}

export const FONT_CHOICES: Record<FontChoice, { label: string; body: string; display: string }> = {
  manrope: {
    label: "Manrope",
    body: "'Manrope Variable', 'Segoe UI', sans-serif",
    display: "'Unbounded Variable', 'Manrope Variable', sans-serif",
  },
  unbounded: {
    label: "Unbounded",
    body: "'Unbounded Variable', 'Segoe UI', sans-serif",
    display: "'Unbounded Variable', 'Segoe UI', sans-serif",
  },
  system: {
    label: "Системный",
    body: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    display: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
  },
  serif: {
    label: "С засечками",
    body: "Georgia, 'Times New Roman', serif",
    display: "Georgia, 'Times New Roman', serif",
  },
};

/** Встроенные анимированные обои (CSS-градиенты, без внешних файлов). */
export const WALLPAPER_PRESETS: { id: string; name: string; hint: string }[] = [
  { id: "aurora", name: "Северное сияние", hint: "Плавные волны цвета" },
  { id: "nebula", name: "Туманность", hint: "Глубокий космос" },
  { id: "waves", name: "Волны", hint: "Мягкие переливы" },
  { id: "grid", name: "Ретро-сетка", hint: "Неоновая перспектива" },
  { id: "orbs", name: "Орбы", hint: "Парящие блики" },
  { id: "stars", name: "Звёздное небо", hint: "Мерцающие огни" },
];

export const BUBBLE_TEXTURES: { id: BubbleTextureKind; label: string; hint: string }[] = [
  { id: "glass", label: "Стекло", hint: "Классические стеклянные сферы" },
  { id: "neon", label: "Неон", hint: "Светящийся контур" },
  { id: "chrome", label: "Хром", hint: "Металлический блик" },
  { id: "holo", label: "Голограмма", hint: "Радужный перелив" },
  { id: "custom", label: "Своя текстура", hint: "Ваше изображение внутри сферы" },
];

export const DEFAULT_WALLPAPER: WallpaperSettings = {
  kind: "none",
  url: "",
  name: "",
  dim: 35,
  blur: 0,
  fit: "cover",
};

export const DEFAULT_BUBBLE_TEXTURE: BubbleTextureSettings = {
  kind: "glass",
  url: "",
  name: "",
  tint: 55,
};

export const PRESETS: Record<PresetThemeId, ThemeSettings> = {
  dark: {
    id: "dark",
    name: "Тёмная",
    background: "#080b1a",
    accent: "#8b7cff",
    accent2: "#45d6ff",
    panelOpacity: 62,
    blur: 26,
    radius: 24,
    font: "manrope",
    bubbleCount: 12,
    bubbleSpeed: 1,
    bubbleRadius: 78,
    wallpaper: { ...DEFAULT_WALLPAPER },
    bubbleTexture: { ...DEFAULT_BUBBLE_TEXTURE },
  },
  light: {
    id: "light",
    name: "Светлая",
    background: "#e9edfb",
    accent: "#5457d6",
    accent2: "#0e8ca8",
    panelOpacity: 68,
    blur: 24,
    radius: 24,
    font: "manrope",
    bubbleCount: 10,
    bubbleSpeed: 0.8,
    bubbleRadius: 70,
    wallpaper: { ...DEFAULT_WALLPAPER },
    bubbleTexture: { ...DEFAULT_BUBBLE_TEXTURE },
  },
  neon: {
    id: "neon",
    name: "Неон",
    background: "#070313",
    accent: "#ff3bd4",
    accent2: "#2ff3ff",
    panelOpacity: 48,
    blur: 30,
    radius: 20,
    font: "unbounded",
    bubbleCount: 16,
    bubbleSpeed: 1.3,
    bubbleRadius: 84,
    wallpaper: { ...DEFAULT_WALLPAPER },
    bubbleTexture: { ...DEFAULT_BUBBLE_TEXTURE },
  },
  sunset: {
    id: "sunset",
    name: "Закат",
    background: "#1c0d1a",
    accent: "#ff8a4c",
    accent2: "#ff4d7d",
    panelOpacity: 56,
    blur: 28,
    radius: 28,
    font: "manrope",
    bubbleCount: 13,
    bubbleSpeed: 0.9,
    bubbleRadius: 80,
    wallpaper: { ...DEFAULT_WALLPAPER },
    bubbleTexture: { ...DEFAULT_BUBBLE_TEXTURE },
  },
};

export const PRESET_IDS: PresetThemeId[] = ["dark", "light", "neon", "sunset"];

export function cloneTheme(theme: ThemeSettings): ThemeSettings {
  return {
    ...theme,
    wallpaper: { ...DEFAULT_WALLPAPER, ...(theme.wallpaper ?? {}) },
    bubbleTexture: { ...DEFAULT_BUBBLE_TEXTURE, ...(theme.bubbleTexture ?? {}) },
  };
}

/** Дополняет тему из старого хранилища (v1) новыми полями обоев и текстур. */
export function upgradeTheme(theme: ThemeSettings): ThemeSettings {
  const raw = theme as Partial<ThemeSettings>;
  return {
    ...theme,
    font: theme.font in FONT_CHOICES ? theme.font : "manrope",
    wallpaper: sanitizeWallpaper(raw.wallpaper),
    bubbleTexture: sanitizeBubbleTexture(raw.bubbleTexture),
  };
}

function hexToRgbTriplet(hex: string): string {
  const rgb = parseHex(hex) ?? { r: 0, g: 0, b: 0 };
  return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
}

export function themeToCssVars(theme: ThemeSettings): Record<string, string> {
  const background = normalizeHex(theme.background);
  const accent = normalizeHex(theme.accent);
  const accent2 = normalizeHex(theme.accent2);
  const light = isLightColor(background);
  const panelBase = light ? mixHex(background, "#ffffff", 0.72) : mixHex(background, "#ffffff", 0.08);
  const panelStrong = light ? mixHex(background, "#ffffff", 0.88) : mixHex(background, "#ffffff", 0.13);
  const opacity = Math.min(0.95, Math.max(0.2, theme.panelOpacity / 100));
  const effectivePanel = mixHex(background, panelBase, opacity);
  const text = ensureContrast(bestTextOn(background), effectivePanel, 7);
  const muted = ensureContrast(mixHex(text, effectivePanel, 0.38), effectivePanel, 4.5);
  const accentText = ensureContrast(accent, effectivePanel, 4.5);
  const onAccent = bestTextOn(accent);
  const font = FONT_CHOICES[theme.font] ?? FONT_CHOICES.manrope;

  return {
    "--bg": background,
    "--bg-soft": mixHex(background, light ? "#ffffff" : "#000000", light ? 0.35 : 0.28),
    "--panel-rgb": hexToRgbTriplet(panelBase),
    "--panel-strong-rgb": hexToRgbTriplet(panelStrong),
    "--panel-opacity": String(opacity),
    "--text": text,
    "--text-muted": muted,
    "--accent": accent,
    "--accent-rgb": hexToRgbTriplet(accent),
    "--accent-2": accent2,
    "--accent-2-rgb": hexToRgbTriplet(accent2),
    "--accent-soft": hexToRgba(accent, light ? 0.16 : 0.2),
    "--accent-text": accentText,
    "--on-accent": onAccent,
    "--border": hexToRgba(text, light ? 0.16 : 0.14),
    "--border-strong": hexToRgba(text, light ? 0.26 : 0.24),
    "--blur": `${Math.round(theme.blur)}px`,
    "--radius": `${Math.round(theme.radius)}px`,
    "--radius-sm": `${Math.round(theme.radius * 0.62)}px`,
    "--font-body": font.body,
    "--font-display": font.display,
    "--shadow": light ? "0 24px 60px rgba(35, 45, 90, 0.16)" : "0 24px 70px rgba(0, 0, 0, 0.38)",
    "--scrim": light ? "rgba(233, 237, 251, 0.72)" : "rgba(4, 6, 16, 0.72)",
    "--is-light": light ? "1" : "0",
    "--danger-text": light ? "#b42335" : "#ff8a95",
    "--danger-bg": hexToRgba("#e5484d", light ? 0.12 : 0.18),
    "--success-text": light ? "#116b45" : "#5fe0a0",
  };
}

export function applyThemeToDocument(theme: ThemeSettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const vars = themeToCssVars(theme);
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  root.dataset.theme = theme.id;
  root.style.colorScheme = isLightColor(theme.background) ? "light" : "dark";
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const ASSET_IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"];
const ASSET_VIDEO_EXTENSIONS = ["mp4", "webm", "mov", "m4v", "ogv"];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readHex(value: unknown, fallback: string): string {
  if (typeof value === "string" && HEX_RE.test(value)) return value.toLowerCase();
  return fallback;
}

function extensionOf(url: string): string | null {
  const clean = url.split(/[?#]/)[0] ?? "";
  const match = /\.([a-z0-9]{2,5})$/i.exec(clean);
  return match ? (match[1] ?? "").toLowerCase() : null;
}

/** Допустимые источники файлов темы: импортированный asset:// или https-ссылка без пробелов и кавычек. */
export function isSafeMediaUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return false;
  if (trimmed.startsWith("asset://")) return parseAssetRef(trimmed) !== null;
  if (!/^https:\/\//i.test(trimmed)) return false;
  return !/[\s"'<>\\]/.test(trimmed);
}

export function sanitizeWallpaper(raw: unknown): WallpaperSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_WALLPAPER };
  const obj = raw as Record<string, unknown>;
  const dim = clampNumber(obj.dim, 0, 85, DEFAULT_WALLPAPER.dim);
  const blur = clampNumber(obj.blur, 0, 24, DEFAULT_WALLPAPER.blur);
  const fit: WallpaperFit = obj.fit === "contain" ? "contain" : "cover";
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 100) : "";
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  const kind = obj.kind;

  if (kind === "preset") {
    return WALLPAPER_PRESETS.some((preset) => preset.id === url)
      ? { kind, url, name: "", dim, blur, fit }
      : { ...DEFAULT_WALLPAPER };
  }
  if (kind === "image" || kind === "video") {
    if (!isSafeMediaUrl(url)) return { ...DEFAULT_WALLPAPER };
    if (url.startsWith("asset://")) {
      const ext = extensionOf(url);
      const allowed = kind === "image" ? ASSET_IMAGE_EXTENSIONS : ASSET_VIDEO_EXTENSIONS;
      if (!ext || !allowed.includes(ext)) return { ...DEFAULT_WALLPAPER };
    }
    return { kind, url, name, dim, blur, fit };
  }
  if (kind === "youtube") {
    const id = extractYouTubeId(url);
    return id ? { kind, url: id, name, dim, blur, fit } : { ...DEFAULT_WALLPAPER };
  }
  return { ...DEFAULT_WALLPAPER };
}

export function sanitizeBubbleTexture(raw: unknown): BubbleTextureSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...DEFAULT_BUBBLE_TEXTURE };
  const obj = raw as Record<string, unknown>;
  const tint = clampNumber(obj.tint, 0, 100, DEFAULT_BUBBLE_TEXTURE.tint);
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 100) : "";

  // Ссылку на свою картинку храним и при выбранной встроенной текстуре:
  // так пользователь может переключаться между «Стеклом» и своей картинкой без повторной загрузки.
  let savedUrl = "";
  let savedName = "";
  if (isSafeMediaUrl(obj.url)) {
    const candidate = (obj.url as string).trim();
    const ext = extensionOf(candidate);
    const assetOk = !candidate.startsWith("asset://") || (ext !== null && ASSET_IMAGE_EXTENSIONS.includes(ext));
    if (assetOk) {
      savedUrl = candidate;
      savedName = name;
    }
  }

  const kind = obj.kind;
  if (kind === "glass" || kind === "neon" || kind === "chrome" || kind === "holo") {
    return { kind, url: savedUrl, name: savedUrl ? savedName : "", tint };
  }
  if (kind === "custom" && savedUrl) {
    return { kind, url: savedUrl, name: savedName, tint };
  }
  return { ...DEFAULT_BUBBLE_TEXTURE };
}

/** Проверяет и нормализует тему из JSON. Бросает Error с понятным текстом. */
export function parseThemeFile(raw: string): ThemeSettings {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Файл не является корректным JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("В файле должна быть описана одна тема в виде JSON-объекта.");
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.name !== "string" || !obj.name.trim()) {
    throw new Error("В теме отсутствует поле name.");
  }
  if (typeof obj.background !== "string" || !HEX_RE.test(obj.background)) {
    throw new Error("Поле background должно быть цветом вида #rrggbb.");
  }
  if (typeof obj.accent !== "string" || !HEX_RE.test(obj.accent)) {
    throw new Error("Поле accent должно быть цветом вида #rrggbb.");
  }
  const font: FontChoice =
    typeof obj.font === "string" && obj.font in FONT_CHOICES ? (obj.font as FontChoice) : "manrope";
  return {
    id: "custom",
    name: obj.name.trim().slice(0, 40),
    background: readHex(obj.background, PRESETS.dark.background),
    accent: readHex(obj.accent, PRESETS.dark.accent),
    accent2: readHex(obj.accent2, PRESETS.dark.accent2),
    panelOpacity: clampNumber(obj.panelOpacity, 20, 95, 62),
    blur: clampNumber(obj.blur, 0, 48, 26),
    radius: clampNumber(obj.radius, 8, 36, 24),
    font,
    bubbleCount: clampNumber(obj.bubbleCount, 0, 30, 12),
    bubbleSpeed: clampNumber(obj.bubbleSpeed, 0.2, 2.5, 1),
    bubbleRadius: clampNumber(obj.bubbleRadius, 36, 160, 78),
    wallpaper: sanitizeWallpaper(obj.wallpaper),
    bubbleTexture: sanitizeBubbleTexture(obj.bubbleTexture),
  };
}

export const THEME_FORMAT_VERSION = 2;

export function serializeTheme(theme: ThemeSettings): string {
  const { id: _id, ...payload } = theme;
  void _id;
  return JSON.stringify(
    {
      format: "sphera-theme",
      version: THEME_FORMAT_VERSION,
      ...payload,
      wallpaper: sanitizeWallpaper(theme.wallpaper),
      bubbleTexture: sanitizeBubbleTexture(theme.bubbleTexture),
    },
    null,
    2,
  );
}
