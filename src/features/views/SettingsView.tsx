import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import {
  Check,
  Clipboard,
  Download,
  Film,
  Gamepad2,
  Image as ImageIcon,
  Info,
  Keyboard,
  Palette,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Spinner, Toggle } from "../../shared/components";
import { isLightColor } from "../../shared/color";
import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import { extractYouTubeId } from "../../shared/media";
import {
  BUBBLE_TEXTURES,
  DEFAULT_BUBBLE_TEXTURE,
  DEFAULT_WALLPAPER,
  FONT_CHOICES,
  PRESETS,
  PRESET_IDS,
  WALLPAPER_PRESETS,
  type BubbleTextureKind,
  type BubbleTextureSettings,
  type FontChoice,
  type PresetThemeId,
  type ThemeSettings,
  type WallpaperFit,
  type WallpaperSettings,
} from "../themes/themes";
import { useActiveTheme, useThemeStore } from "../themes/themeStore";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  useSettingsStore,
  type GameModeMode,
  type MotionPreference,
} from "../settings/settingsStore";
import { useAppInfoStore } from "../settings/appInfoStore";
import { useUiStore } from "../player/uiStore";
import { player } from "../player/controller";
import { usePlayerStore } from "../player/playerStore";
import {
  listAudioOutputDevices,
  supportsAudioOutputSelection,
  type AudioOutputDevice,
} from "../player/micBroadcast";
import type { HotkeyBinding, ImportedAsset } from "../../shared/types";

type SettingsTab = "appearance" | "behavior" | "hotkeys" | "mic" | "game" | "about";

const TABS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: "appearance", label: "Оформление", icon: Palette },
  { id: "behavior", label: "Поведение", icon: SlidersHorizontal },
  { id: "hotkeys", label: "Горячие клавиши", icon: Keyboard },
  { id: "mic", label: "Микрофон", icon: Radio },
  { id: "game", label: "Режим «Игра»", icon: Gamepad2 },
  { id: "about", label: "О программе", icon: Info },
];

function RangeField({
  id,
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  const display = step < 1 ? value.toFixed(1).replace(".", ",") : String(Math.round(value));
  return (
    <div className="field">
      <div className="field__head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="field__value">
          {display}
          {suffix}
        </output>
      </div>
      <input
        id={id}
        type="range"
        className="slider slider--fill"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--fill" as string]: `${((value - min) / (max - min)) * 100}%` }}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function ColorField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (raw: string) => {
    if (/^#[0-9a-fA-F]{6}$/.test(raw)) onChange(raw.toLowerCase());
    else setText(value);
  };
  return (
    <div className="field field--color">
      <label htmlFor={`${id}-text`}>{label}</label>
      <div className="color-field">
        <input
          id={id}
          type="color"
          value={value}
          onChange={(event) => {
            const next = event.target.value.toLowerCase();
            setText(next);
            onChange(next);
          }}
          aria-label={`${label}: выбор цвета`}
        />
        <input
          id={`${id}-text`}
          type="text"
          className="input input--mono"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={(event) => commit(event.target.value.trim())}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit(text.trim());
          }}
          maxLength={7}
          spellCheck={false}
          aria-label={`${label}: HEX-код`}
        />
      </div>
    </div>
  );
}

function AppearanceTab() {
  const activeId = useThemeStore((s) => s.activeId);
  const custom = useThemeStore((s) => s.custom);
  const activeTheme = useActiveTheme();
  const setActive = useThemeStore((s) => s.setActive);
  const forkCustom = useThemeStore((s) => s.forkCustom);
  const updateCustom = useThemeStore((s) => s.updateCustom);
  const resetCustom = useThemeStore((s) => s.resetCustom);
  const importTheme = useThemeStore((s) => s.importTheme);
  const exportTheme = useThemeStore((s) => s.exportTheme);
  const toast = useUiStore((s) => s.toast);

  const [json, setJson] = useState("");
  const [copied, setCopied] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [busyAsset, setBusyAsset] = useState<"image" | "video" | "texture" | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const editing: ThemeSettings | null = activeId === "custom" ? (custom ?? activeTheme) : custom;
  const wallpaper = activeTheme.wallpaper;
  const bubbleTexture = activeTheme.bubbleTexture;

  const updateWallpaper = (patch: Partial<WallpaperSettings>) => {
    if (!custom && activeId === "custom") {
      updateCustom({ wallpaper: { ...DEFAULT_WALLPAPER, ...patch } });
      return;
    }
    updateCustom({ wallpaper: { ...wallpaper, ...patch } });
  };

  const updateTexture = (patch: Partial<BubbleTextureSettings>) => {
    updateCustom({ bubbleTexture: { ...bubbleTexture, ...patch } });
  };

  const chooseAsset = async (kind: "image" | "video", target: "wallpaper" | "texture") => {
    if (!isTauriRuntime()) {
      toast("Выбор файлов доступен только в настольном приложении", "error");
      return;
    }
    setBusyAsset(target === "texture" ? "texture" : kind);
    try {
      const asset = await invokeCommand<ImportedAsset | null>("pick_theme_asset", { kind });
      if (!asset) return;
      if (target === "texture") {
        updateCustom({
          bubbleTexture: { ...bubbleTexture, kind: "custom", url: asset.url, name: asset.name },
        });
        toast(`Текстура пузырей «${asset.name}» добавлена`, "success");
      } else {
        updateWallpaper({ kind: kind === "video" ? "video" : "image", url: asset.url, name: asset.name });
        toast(`Обои «${asset.name}» добавлены`, "success");
      }
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setBusyAsset(null);
    }
  };

  const applyYoutube = () => {
    const id = extractYouTubeId(youtubeUrl);
    if (!id) {
      toast("Не удалось распознать ссылку или ID ролика YouTube", "error");
      return;
    }
    updateWallpaper({ kind: "youtube", url: id, name: "" });
    setYoutubeUrl("");
    toast("Ролик YouTube установлен как фон", "success");
  };

  const applyMediaUrl = () => {
    const url = mediaUrl.trim();
    if (!/^https:\/\/[^\s"'<>\\]+$/i.test(url)) {
      toast("Укажите прямую https-ссылку на изображение, GIF или видео", "error");
      return;
    }
    const ytId = extractYouTubeId(url);
    if (ytId) {
      updateWallpaper({ kind: "youtube", url: ytId, name: "" });
      setMediaUrl("");
      toast("Ролик YouTube установлен как фон", "success");
      return;
    }
    const clean = (url.split(/[?#]/)[0] ?? "").toLowerCase();
    const ext = /\.([a-z0-9]{2,5})$/.exec(clean)?.[1] ?? "";
    const imageExts = ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp"];
    const videoExts = ["mp4", "webm", "mov", "m4v", "ogv"];
    let host = "ссылка";
    try {
      host = new URL(url).hostname;
    } catch {
      /* noop */
    }
    if (imageExts.includes(ext)) {
      updateWallpaper({ kind: "image", url, name: host });
    } else if (videoExts.includes(ext)) {
      updateWallpaper({ kind: "video", url, name: host });
    } else {
      toast("Поддерживаются ссылки на PNG, JPG, WebP, GIF, AVIF, BMP, MP4, WebM, MOV, M4V, OGV или YouTube", "error");
      return;
    }
    setMediaUrl("");
    toast("Ссылка добавлена в оформление", "success");
  };

  const wallpaperTitle =
    wallpaper.kind === "none"
      ? "Без обоев"
      : wallpaper.kind === "preset"
        ? `Пресет «${WALLPAPER_PRESETS.find((item) => item.id === wallpaper.url)?.name ?? wallpaper.url}»`
        : wallpaper.kind === "youtube"
          ? `YouTube · ${wallpaper.url}`
          : `${wallpaper.kind === "image" ? "Изображение" : "Видео"} · ${wallpaper.name || "файл"}`;

  const handleExport = async () => {
    const text = exportTheme();
    setJson(text);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast("JSON темы скопирован в буфер обмена", "success");
    } catch {
      toast("JSON темы сформирован — скопируйте его из текстового поля", "info");
    }
  };

  const handleImportText = (raw: string) => {
    try {
      const theme = importTheme(raw);
      toast(`Тема «${theme.name}» импортирована и применена`, "success");
      setJson("");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 128 * 1024) {
      toast("Файл темы слишком большой", "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => handleImportText(String(reader.result ?? ""));
    reader.onerror = () => toast("Не удалось прочитать файл", "error");
    reader.readAsText(file);
  };

  const patch = (value: Partial<Omit<ThemeSettings, "id">>) => updateCustom(value);
  const customTheme = custom ?? { ...PRESETS.dark, id: "custom" as const, name: "Моя тема" };

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">Тема оформления</h2>
        <p className="settings-section__desc">
          Готовые темы и собственная палитра. Цвета обложки текущего трека дополнительно подкрашивают пузыри и
          свечение вокруг artwork.
        </p>
        <div className="theme-grid">
          {PRESET_IDS.map((id: PresetThemeId) => {
            const preset = PRESETS[id];
            const active = activeId === id;
            const lightCard = isLightColor(preset.background);
            return (
              <button
                key={id}
                type="button"
                className={`theme-card ${active ? "is-active" : ""}`}
                onClick={() => setActive(id)}
                aria-pressed={active}
                style={{ background: preset.background, color: lightCard ? "#0f1324" : "#f5f7ff" }}
              >
                <span className="theme-card__swatches" aria-hidden="true">
                  <span style={{ background: preset.accent }} />
                  <span style={{ background: preset.accent2 }} />
                  <span style={{ background: preset.background, border: "1px solid rgba(255,255,255,0.35)" }} />
                </span>
                <span className="theme-card__name">{preset.name}</span>
                <span className="theme-card__meta">
                  {preset.font === "unbounded" ? "Unbounded" : "Manrope"} · {preset.bubbleCount} пузырей
                </span>
                {active ? (
                  <span className="theme-card__check" aria-hidden="true">
                    <Check size={14} />
                  </span>
                ) : null}
              </button>
            );
          })}
          <button
            type="button"
            className={`theme-card theme-card--custom ${activeId === "custom" ? "is-active" : ""}`}
            onClick={() => setActive("custom")}
            aria-pressed={activeId === "custom"}
            style={
              custom
                ? { background: custom.background, color: isLightColor(custom.background) ? "#0f1324" : "#f5f7ff" }
                : {
                    background: "linear-gradient(135deg, rgba(var(--accent-rgb), 0.28), rgba(var(--accent-2-rgb), 0.2))",
                    color: "var(--text)",
                  }
            }
          >
            <span className="theme-card__swatches" aria-hidden="true">
              <span style={{ background: customTheme.accent }} />
              <span style={{ background: customTheme.accent2 }} />
              <span style={{ background: customTheme.background, border: "1px solid rgba(255,255,255,0.35)" }} />
            </span>
            <span className="theme-card__name">{custom ? custom.name : "Своя тема"}</span>
            <span className="theme-card__meta">Настраиваемые цвета, шрифт и пузыри</span>
            {activeId === "custom" ? (
              <span className="theme-card__check" aria-hidden="true">
                <Check size={14} />
              </span>
            ) : null}
          </button>
        </div>

        <div className="settings-actions">
          {activeId !== "custom" ? (
            <button type="button" className="btn btn--glass btn--sm" onClick={forkCustom}>
              <Palette size={15} aria-hidden="true" />
              Создать свою тему на основе «{activeTheme.name}»
            </button>
          ) : (
            <button type="button" className="btn btn--ghost btn--sm" onClick={resetCustom}>
              <RotateCcw size={15} aria-hidden="true" />
              Сбросить свою тему
            </button>
          )}
        </div>
      </section>

      {activeId === "custom" && editing ? (
        <section className="settings-section">
          <h2 className="settings-section__title">Редактор темы</h2>
          <p className="settings-section__desc">Изменения применяются сразу и сохраняются автоматически.</p>

          <div className="editor-grid">
            <div className="field field--wide">
              <label htmlFor="theme-name">Название темы</label>
              <input
                id="theme-name"
                type="text"
                className="input"
                value={editing.name}
                maxLength={40}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </div>
            <ColorField
              id="theme-bg"
              label="Фон"
              value={editing.background}
              onChange={(background) => patch({ background })}
            />
            <ColorField
              id="theme-accent"
              label="Акцент"
              value={editing.accent}
              onChange={(accent) => patch({ accent })}
            />
            <ColorField
              id="theme-accent2"
              label="Второй акцент"
              value={editing.accent2}
              onChange={(accent2) => patch({ accent2 })}
            />
            <div className="field">
              <label htmlFor="theme-font">Шрифт</label>
              <select
                id="theme-font"
                className="input"
                value={editing.font}
                onChange={(event) => patch({ font: event.target.value as FontChoice })}
              >
                {(Object.keys(FONT_CHOICES) as FontChoice[]).map((font) => (
                  <option key={font} value={font}>
                    {FONT_CHOICES[font].label}
                  </option>
                ))}
              </select>
            </div>
            <RangeField
              id="theme-opacity"
              label="Плотность стекла"
              value={editing.panelOpacity}
              min={20}
              max={95}
              step={1}
              suffix="%"
              onChange={(panelOpacity) => patch({ panelOpacity })}
            />
            <RangeField
              id="theme-blur"
              label="Размытие фона"
              value={editing.blur}
              min={0}
              max={48}
              step={1}
              suffix=" px"
              onChange={(blur) => patch({ blur })}
            />
            <RangeField
              id="theme-radius"
              label="Скругление углов"
              value={editing.radius}
              min={8}
              max={36}
              step={1}
              suffix=" px"
              onChange={(radius) => patch({ radius })}
            />
            <RangeField
              id="theme-bubbles"
              label="Количество пузырей"
              value={editing.bubbleCount}
              min={0}
              max={30}
              step={1}
              suffix=" шт"
              onChange={(bubbleCount) => patch({ bubbleCount })}
            />
            <RangeField
              id="theme-speed"
              label="Скорость движения"
              value={editing.bubbleSpeed}
              min={0.2}
              max={2.5}
              step={0.1}
              suffix="×"
              onChange={(bubbleSpeed) => patch({ bubbleSpeed })}
            />
            <RangeField
              id="theme-bubble-radius"
              label="Размер пузырей"
              value={editing.bubbleRadius}
              min={36}
              max={160}
              step={2}
              suffix=" px"
              onChange={(bubbleRadius) => patch({ bubbleRadius })}
            />
          </div>

          <div className="theme-preview" aria-label="Предпросмотр темы">
            <div className="theme-preview__card">
              <span className="theme-preview__orb" aria-hidden="true" />
              <div>
                <strong>{editing.name || "Моя тема"}</strong>
                <p>Так будут выглядеть панели, акценты и пузыри.</p>
              </div>
              <span className="theme-preview__btn">Слушать</span>
            </div>
          </div>
        </section>
      ) : null}

      <section className="settings-section">
        <h2 className="settings-section__title">Обои и фон</h2>
        <p className="settings-section__desc">
          Замените фон на анимированный пресет, своё изображение или GIF, локальное видео, ролик YouTube либо
          прямую ссылку. Если у текущей песни есть видео (ролик YouTube, включая найденную версию для трека Spotify,
          или видеофайл с тем же именем рядом с локальным аудио), оно на время воспроизведения заменяет фон — в
          основном окне и в мини-плеере. У песен без видео остаются ваши обои. Обои останавливаются, когда окно
          скрыто или активен режим «Игра», а при включённом уменьшении движения показывается статичный вариант.
          Выбор обоев автоматически создаёт вашу тему на основе активной.
        </p>

        <div className="wallpaper-grid" role="group" aria-label="Встроенные обои">
          <button
            type="button"
            className={`wallpaper-card ${wallpaper.kind === "none" ? "is-active" : ""}`}
            aria-pressed={wallpaper.kind === "none"}
            onClick={() => updateWallpaper({ ...DEFAULT_WALLPAPER })}
          >
            <span className="wallpaper-thumb wallpaper-thumb--none" aria-hidden="true">
              <ImageIcon size={20} />
            </span>
            <span className="wallpaper-card__name">Без обоев</span>
            <span className="wallpaper-card__hint">Градиент темы</span>
          </button>
          {WALLPAPER_PRESETS.map((preset) => {
            const active = wallpaper.kind === "preset" && wallpaper.url === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`wallpaper-card ${active ? "is-active" : ""}`}
                aria-pressed={active}
                onClick={() => updateWallpaper({ kind: "preset", url: preset.id, name: "" })}
              >
                <span className={`wallpaper-thumb wallpaper-thumb--${preset.id}`} aria-hidden="true" />
                <span className="wallpaper-card__name">{preset.name}</span>
                <span className="wallpaper-card__hint">{preset.hint}</span>
              </button>
            );
          })}
        </div>

        <div className="wallpaper-status">
          <span className="chip chip--soft">Сейчас: {wallpaperTitle}</span>
          {wallpaper.kind !== "none" ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => updateWallpaper({ ...DEFAULT_WALLPAPER })}
            >
              <X size={14} aria-hidden="true" />
              Убрать обои
            </button>
          ) : null}
        </div>

        <div className="wallpaper-import-grid">
          <div className="wallpaper-import-card">
            <h3>
              <ImageIcon size={16} aria-hidden="true" />
              Картинка или GIF
            </h3>
            <p>PNG, JPG, WebP, AVIF, BMP или анимированный GIF до 30 МБ. Файл копируется в папку данных приложения.</p>
            <button
              type="button"
              className="btn btn--glass btn--sm"
              onClick={() => void chooseAsset("image", "wallpaper")}
              disabled={busyAsset !== null}
            >
              {busyAsset === "image" ? <Spinner size={15} /> : <Upload size={15} aria-hidden="true" />}
              Выбрать изображение
            </button>
          </div>
          <div className="wallpaper-import-card">
            <h3>
              <Film size={16} aria-hidden="true" />
              Видеофон
            </h3>
            <p>MP4, WebM, MOV, M4V или OGV до 160 МБ. Видео проигрывается без звука, зациклено и останавливается в фоне.</p>
            <button
              type="button"
              className="btn btn--glass btn--sm"
              onClick={() => void chooseAsset("video", "wallpaper")}
              disabled={busyAsset !== null}
            >
              {busyAsset === "video" ? <Spinner size={15} /> : <Upload size={15} aria-hidden="true" />}
              Выбрать видео
            </button>
          </div>
          <div className="wallpaper-import-card">
            <h3>
              <Play size={16} fill="currentColor" aria-hidden="true" />
              Ролик YouTube
            </h3>
            <p>Ссылка на видео или его 11-символьный ID. Ролик встраивается без звука и управления.</p>
            <div className="inline-field">
              <input
                id="wallpaper-youtube"
                type="url"
                className="input"
                placeholder="https://www.youtube.com/watch?v=…"
                value={youtubeUrl}
                onChange={(event) => setYoutubeUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyYoutube();
                  }
                }}
                aria-label="Ссылка на ролик YouTube для фона"
                spellCheck={false}
              />
              <button type="button" className="btn btn--primary btn--sm" onClick={applyYoutube} disabled={!youtubeUrl.trim()}>
                Поставить
              </button>
            </div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="wallpaper-direct-url">Прямая ссылка на изображение или видео</label>
          <div className="inline-field">
            <input
              id="wallpaper-direct-url"
              type="url"
              className="input"
              placeholder="https://example.com/background.mp4"
              value={mediaUrl}
              onChange={(event) => setMediaUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyMediaUrl();
                }
              }}
              spellCheck={false}
            />
            <button type="button" className="btn btn--glass btn--sm" onClick={applyMediaUrl} disabled={!mediaUrl.trim()}>
              Применить
            </button>
          </div>
          <p className="settings-hint">
            Тип определяется по расширению ссылки: изображения и GIF — PNG, JPG, WebP, GIF, AVIF, BMP; видео — MP4,
            WebM, MOV, M4V, OGV. Сервер должен разрешать прямую загрузку и CORS для видео.
          </p>
        </div>

        {wallpaper.kind !== "none" ? (
          <div className="editor-grid wallpaper-tuning">
            <RangeField
              id="wallpaper-dim"
              label="Затемнение фона"
              value={wallpaper.dim}
              min={0}
              max={85}
              step={1}
              suffix="%"
              onChange={(dim) => updateWallpaper({ dim })}
            />
            <RangeField
              id="wallpaper-blur"
              label="Размытие обоев"
              value={wallpaper.blur}
              min={0}
              max={24}
              step={1}
              suffix=" px"
              onChange={(blur) => updateWallpaper({ blur })}
            />
            <div className="field field--wide">
              <span className="field__label">Заполнение окна</span>
              <div className="segmented segmented--compact segmented--fit" role="radiogroup" aria-label="Заполнение окна обоями">
                {(
                  [
                    { id: "cover", label: "Заполнить", hint: "Обрезать края и закрыть всё окно" },
                    { id: "contain", label: "Вписать", hint: "Показать целиком на фоне темы" },
                  ] as { id: WallpaperFit; label: string; hint: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={wallpaper.fit === item.id}
                    className={`segmented__item ${wallpaper.fit === item.id ? "is-active" : ""}`}
                    onClick={() => updateWallpaper({ fit: item.id })}
                  >
                    <span>{item.label}</span>
                    <small>{item.hint}</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Текстура пузырей</h2>
        <p className="settings-section__desc">
          Вместо стеклянных сфер можно выбрать неон, хром, голограмму или загрузить собственную картинку — она
          будет обрезана по кругу и дополнена бликами и ободком. Пузыри по-прежнему реагируют на звук локальных
          треков и останавливаются, когда окно скрыто.
        </p>
        <div className="texture-grid" role="group" aria-label="Текстура пузырей">
          {BUBBLE_TEXTURES.map((item) => {
            const active = bubbleTexture.kind === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`texture-card ${active ? "is-active" : ""}`}
                aria-pressed={active}
                onClick={() => {
                  if (item.id === "custom") {
                    if (bubbleTexture.url) updateTexture({ kind: "custom" });
                    else void chooseAsset("image", "texture");
                    return;
                  }
                  updateTexture({ kind: item.id as BubbleTextureKind });
                }}
              >
                <span className={`texture-swatch texture-swatch--${item.id}`} aria-hidden="true" />
                <span className="texture-card__text">
                  <span className="texture-card__name">{item.label}</span>
                  <span className="texture-card__hint">{item.hint}</span>
                </span>
                {active ? (
                  <span className="texture-card__check" aria-hidden="true">
                    <Check size={13} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {bubbleTexture.kind === "custom" ? (
          <div className="texture-custom">
            <div className="texture-custom__row">
              <span className="texture-custom__file">
                {bubbleTexture.name ? `Текстура: ${bubbleTexture.name}` : "Своя текстура выбрана"}
              </span>
              <button
                type="button"
                className="btn btn--glass btn--sm"
                onClick={() => void chooseAsset("image", "texture")}
                disabled={busyAsset !== null}
              >
                {busyAsset === "texture" ? <Spinner size={15} /> : <Upload size={15} aria-hidden="true" />}
                Заменить картинку
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => updateTexture({ ...DEFAULT_BUBBLE_TEXTURE })}
              >
                <RotateCcw size={14} aria-hidden="true" />
                Сбросить текстуру
              </button>
            </div>
            <RangeField
              id="texture-tint"
              label="Тонировка цветами темы"
              value={bubbleTexture.tint}
              min={0}
              max={100}
              step={1}
              suffix="%"
              onChange={(tint) => updateTexture({ tint })}
            />
            <p className="settings-hint">
              0% — исходные цвета картинки, 100% — сильная тонировка акцентами и цветами обложки. Если файл не
              загрузится, пузыри автоматически станут стеклянными.
            </p>
          </div>
        ) : null}
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Экспорт и импорт</h2>
        <p className="settings-section__desc">
          Тема экспортируется в JSON-файл и переносится на другой компьютер. При импорте проверяются поля и цвета.
        </p>
        <div className="settings-actions">
          <button type="button" className="btn btn--glass btn--sm" onClick={() => void handleExport()}>
            {copied ? <Check size={15} aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
            {copied ? "Скопировано" : "Экспортировать активную тему"}
          </button>
          <button type="button" className="btn btn--glass btn--sm" onClick={() => fileRef.current?.click()}>
            <Upload size={15} aria-hidden="true" />
            Загрузить JSON-файл
          </button>
          <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" onChange={onFile} tabIndex={-1} />
        </div>
        <label htmlFor="theme-json" className="field__head settings-json-label">
          JSON темы (вставьте сюда для импорта или скопируйте экспорт)
        </label>
        <textarea
          id="theme-json"
          className="input textarea textarea--mono"
          value={json}
          onChange={(event) => setJson(event.target.value)}
          placeholder='{"format":"sphera-theme","version":2,"name":"Моя тема", ...}'
          rows={5}
          spellCheck={false}
        />
        <div className="settings-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => handleImportText(json)}
            disabled={!json.trim()}
          >
            <Clipboard size={15} aria-hidden="true" />
            Импортировать из текста
          </button>
        </div>
      </section>
    </div>
  );
}

function BehaviorTab() {
  const closeToTray = useSettingsStore((s) => s.closeToTray);
  const setCloseToTray = useSettingsStore((s) => s.setCloseToTray);
  const motion = useSettingsStore((s) => s.motion);
  const setMotion = useSettingsStore((s) => s.setMotion);

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">Окно и трей</h2>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Сворачивать в трей при закрытии</strong>
            <p>Кнопка закрытия прячет окно в системный трей, музыка продолжает играть. Выход — через меню трея.</p>
          </div>
          <Toggle checked={closeToTray} onChange={setCloseToTray} label="Сворачивать в трей при закрытии" />
        </div>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Мини-плеер</strong>
            <p>
              Компактное окно поверх остальных приложений с обложкой, управлением и синхронизированным текстом песни.
              Включить можно кнопкой в заголовке окна или комбинацией <kbd>Ctrl+Alt+M</kbd>. Комбинация{" "}
              <kbd>Ctrl+Alt+H</kbd> («Показать / скрыть мини-плеер») из любого режима включает мини-плеер, а затем
              прячет или снова показывает окно.
            </p>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Медиа-клавиши Windows</strong>
            <p>Кнопки Play/Pause, Next и Previous на клавиатуре и в системе работают через SMTC (System Media Transport Controls).</p>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Анимация и энергопотребление</h2>
        <p className="settings-section__desc">
          Пузыри рисуются на одном canvas и останавливаются, когда окно скрыто, свёрнуто или активен режим «Игра».
        </p>
        <div className="segmented segmented--compact" role="radiogroup" aria-label="Режим анимации">
          {(
            [
              { id: "system", label: "Как в системе", hint: "Учитывать настройку Windows" },
              { id: "full", label: "Всегда анимировать", hint: "Пузыри движутся постоянно" },
              { id: "reduced", label: "Уменьшить движение", hint: "Статичный фон без анимации" },
            ] as { id: MotionPreference; label: string; hint: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={motion === item.id}
              className={`segmented__item ${motion === item.id ? "is-active" : ""}`}
              onClick={() => setMotion(item.id)}
            >
              <span>{item.label}</span>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Клавиатура</h2>
        <ul className="kbd-list">
          <li><kbd>Пробел</kbd><span>воспроизведение / пауза</span></li>
          <li><kbd>Ctrl</kbd> + <kbd>→</kbd><span>следующий трек</span></li>
          <li><kbd>Ctrl</kbd> + <kbd>←</kbd><span>предыдущий трек</span></li>
          <li><kbd>Ctrl</kbd> + <kbd>K</kbd><span>поиск по библиотеке</span></li>
          <li><kbd>Esc</kbd><span>закрыть панель, диалог или поиск</span></li>
        </ul>
      </section>
    </div>
  );
}

function buildAccelerator(event: KeyboardEvent<HTMLInputElement>): string | null {
  const mods: string[] = [];
  if (event.ctrlKey) mods.push("CommandOrControl");
  else if (event.metaKey) mods.push("Super");
  if (event.altKey) mods.push("Alt");
  if (event.shiftKey) mods.push("Shift");
  if (mods.length === 0) return null;

  const code = event.code;
  let key: string | null = null;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (code === "Space") key = "Space";
  else if (code === "ArrowRight") key = "Right";
  else if (code === "ArrowLeft") key = "Left";
  else if (code === "ArrowUp") key = "Up";
  else if (code === "ArrowDown") key = "Down";
  else if (code === "Enter") key = "Enter";
  else if (code === "Tab") key = "Tab";
  else if (code === "MediaPlayPause") key = "MediaPlayPause";
  else if (code === "MediaTrackNext") key = "MediaTrackNext";
  else if (code === "MediaTrackPrevious") key = "MediaTrackPrevious";
  else if (code === "MediaStop") key = "MediaStop";
  if (!key) return null;
  return [...mods, key].join("+");
}

function HotkeysTab() {
  const hotkeys = useSettingsStore((s) => s.hotkeys);
  const setHotkeys = useSettingsStore((s) => s.setHotkeys);
  const toast = useUiStore((s) => s.toast);
  const [draft, setDraft] = useState<HotkeyBinding[]>(hotkeys);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(hotkeys), [draft, hotkeys]);

  useEffect(() => {
    setDraft(hotkeys);
  }, [hotkeys]);

  const valueFor = (action: string) => draft.find((item) => item.action === action)?.accelerator ?? "";

  const update = (action: string, accelerator: string) => {
    setDraft((current) => {
      const exists = current.some((item) => item.action === action);
      if (exists) {
        return current.map((item) => (item.action === action ? { ...item, accelerator } : item));
      }
      return [...current, { action, accelerator }];
    });
  };

  const apply = () => {
    const active = draft.filter((item) => item.accelerator.trim().length > 0);
    const seen = new Map<string, string>();
    const labelOf = (action: string) => HOTKEY_ACTIONS.find((item) => item.action === action)?.label ?? action;
    for (const item of active) {
      const normalized = item.accelerator.trim().toLowerCase();
      const conflict = seen.get(normalized);
      if (conflict) {
        toast(`Комбинация «${item.accelerator}» уже занята действием «${labelOf(conflict)}»`, "error");
        return;
      }
      seen.set(normalized, item.action);
    }
    setHotkeys(draft.map((item) => ({ ...item, accelerator: item.accelerator.trim() })));
    toast("Горячие клавиши применены", "success");
  };

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">Глобальные горячие клавиши</h2>
        <p className="settings-section__desc">
          Работают, даже когда окно «Michael CLIENT» свёрнуто в трей. Щёлкните по полю и нажмите сочетание с Ctrl или Alt либо
          введите его вручную, например <code>CommandOrControl+Alt+P</code>. Пустое поле отключает действие.
        </p>
        <div className="hotkey-list">
          {HOTKEY_ACTIONS.map((item) => {
            const id = `hotkey-${item.action}`;
            return (
              <div key={item.action} className="hotkey-row">
                <div className="hotkey-row__text">
                  <label htmlFor={id}>{item.label}</label>
                  <p>{item.description}</p>
                </div>
                <div className="hotkey-row__input">
                  <input
                    id={id}
                    type="text"
                    className="input input--mono"
                    value={valueFor(item.action)}
                    placeholder="Не назначено"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={(event) => update(item.action, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Backspace" || event.key === "Delete") return;
                      const accel = buildAccelerator(event);
                      if (accel) {
                        event.preventDefault();
                        update(item.action, accel);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm"
                    onClick={() => update(item.action, "")}
                    disabled={!valueFor(item.action)}
                    aria-label={`Очистить комбинацию для действия «${item.label}»`}
                    title="Очистить"
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="settings-actions">
          <button type="button" className="btn btn--primary btn--sm" onClick={apply} disabled={!dirty}>
            <Check size={15} aria-hidden="true" />
            Применить
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDraft(DEFAULT_HOTKEYS)}>
            <RotateCcw size={15} aria-hidden="true" />
            Вернуть стандартные
          </button>
        </div>
        <p className="settings-hint">
          Доступные клавиши: A–Z, 0–9, F1–F24, Space, Enter, Tab, стрелки, а также медиа-клавиши (MediaPlayPause,
          MediaTrackNext, MediaTrackPrevious, MediaStop). Модификаторы: CommandOrControl, Alt, Shift, Super. Если
          комбинацию уже занимает другая программа, Windows не даст её зарегистрировать — вы увидите уведомление.
        </p>
      </section>
    </div>
  );
}

function MicTab() {
  const micEnabled = useSettingsStore((s) => s.micEnabled);
  const micDeviceId = useSettingsStore((s) => s.micDeviceId);
  const micDeviceLabel = useSettingsStore((s) => s.micDeviceLabel);
  const micVolume = useSettingsStore((s) => s.micVolume);
  const micMuted = useSettingsStore((s) => s.micMuted);
  const micMonitor = useSettingsStore((s) => s.micMonitor);
  const micActive = usePlayerStore((s) => s.micActive);
  const micError = usePlayerStore((s) => s.micError);
  const toast = useUiStore((s) => s.toast);

  const [devices, setDevices] = useState<AudioOutputDevice[]>([]);
  const [labelsHidden, setLabelsHidden] = useState(false);
  const [loading, setLoading] = useState(false);
  const supported = useMemo(() => supportsAudioOutputSelection(), []);

  const refreshDevices = async (requestLabels = false) => {
    setLoading(true);
    try {
      const result = await listAudioOutputDevices(requestLabels);
      setDevices(result.devices);
      setLabelsHidden(result.labelsHidden);
    } catch (error) {
      toast(`Не удалось получить список устройств: ${errorMessage(error)}`, "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshDevices(false);
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onChange = () => {
      void refreshDevices(false);
    };
    md.addEventListener("devicechange", onChange);
    return () => md.removeEventListener("devicechange", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasVirtual = devices.some((d) => d.isVirtual);
  const selectedExists = !micDeviceId || devices.some((d) => d.deviceId === micDeviceId);

  const openVbCable = async () => {
    const url = "https://vb-audio.com/Cable/";
    if (isTauriRuntime()) {
      try {
        await invokeCommand("open_external", { url });
        return;
      } catch (error) {
        toast(errorMessage(error), "error");
        return;
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">Трансляция музыки в микрофон</h2>
        <p className="settings-section__desc">
          Отправляйте музыку из «Michael CLIENT» (локальные файлы, YouTube и версии для Spotify) прямо в Discord,
          Steam, Zoom или игру. Приложение направляет второй синхронный поток на выбранное устройство вывода —
          виртуальный аудиокабель (например, <strong>VB-Cable</strong> или <strong>VoiceMeeter</strong>).
        </p>

        {!supported ? (
          <div className="notice notice--warning" role="status">
            <Info size={18} aria-hidden="true" />
            <div>
              Текущий движок не поддерживает выбор устройства вывода (<code>setSinkId</code>). Используйте настольную
              сборку «Michael CLIENT» на Windows (WebView2).
            </div>
          </div>
        ) : null}

        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Транслировать музыку в микрофон</strong>
            <p>
              Быстрое переключение — кнопка <Radio size={13} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> в
              нижней панели или горячая клавиша <kbd>Ctrl+Alt+V</kbd>.
            </p>
          </div>
          <Toggle
            checked={micEnabled}
            onChange={(next) => void player.setMicEnabled(next)}
            label="Транслировать музыку в микрофон"
          />
        </div>

        <div className="field">
          <label htmlFor="mic-device-select">Устройство вывода (виртуальный кабель)</label>
          <div className="inline-field">
            <select
              id="mic-device-select"
              className="input"
              value={micDeviceId}
              onChange={(event) => {
                const id = event.target.value;
                const found = devices.find((d) => d.deviceId === id);
                void player.setMicDevice(id, found?.label ?? "");
              }}
            >
              <option value="">Не выбрано</option>
              {!selectedExists && micDeviceId ? (
                <option value={micDeviceId}>
                  {micDeviceLabel || "Недоступное устройство"} (отключено)
                </option>
              ) : null}
              {devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.isVirtual ? `★ ${device.label} (виртуальный кабель)` : device.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn--glass btn--sm"
              onClick={() => void refreshDevices(labelsHidden)}
              disabled={loading}
              title={labelsHidden ? "Запросить доступ и показать названия устройств" : "Обновить список устройств"}
            >
              {loading ? <Spinner size={15} /> : <RefreshCw size={15} aria-hidden="true" />}
              {labelsHidden ? "Показать названия" : "Обновить"}
            </button>
          </div>
          {labelsHidden ? (
            <p className="settings-hint">
              Названия устройств скрыты браузером. Нажмите «Показать названия», чтобы увидеть точные имена (например,{" "}
              <code>CABLE Input</code>).
            </p>
          ) : null}
        </div>

        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Громкость в микрофон</strong>
            <p>Независима от громкости в ваших наушниках — удобно, чтобы не оглушать собеседников.</p>
          </div>
          <div className="inline-field" style={{ minWidth: 220 }}>
            <button
              type="button"
              className={`icon-btn icon-btn--sm ${micMuted ? "is-active" : ""}`}
              onClick={() => player.setMicMuted(!micMuted)}
              aria-label={micMuted ? "Включить звук в микрофон" : "Заглушить звук в микрофон"}
              aria-pressed={micMuted}
              title={micMuted ? "Звук в микрофон выключен" : "Заглушить микрофон"}
            >
              {micMuted || micVolume === 0 ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
            </button>
            <input
              type="range"
              className="slider slider--fill"
              min={0}
              max={1}
              step={0.01}
              value={micVolume}
              style={{ ["--fill" as string]: `${Math.round((micMuted ? 0 : micVolume) * 100)}%`, flex: 1 }}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (value > 0 && micMuted) player.setMicMuted(false);
                player.setMicVolume(value);
              }}
              aria-label="Громкость музыки в микрофон"
            />
            <span className="field__value" style={{ minWidth: 38, textAlign: "right" }}>
              {micMuted ? "0%" : `${Math.round(micVolume * 100)}%`}
            </span>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Слышать музыку в наушниках (мониторинг)</strong>
            <p>Если выключить, музыка пойдёт только в виртуальный микрофон — собеседники её услышат, а вы нет.</p>
          </div>
          <Toggle
            checked={micMonitor}
            onChange={(next) => player.setMicMonitor(next)}
            label="Слышать музыку в наушниках"
          />
        </div>

        <div className="settings-actions">
          <span className={`status-pill ${micEnabled && micActive ? "status-pill--game" : ""}`}>
            <span className="status-pill__dot" aria-hidden="true" />
            {micError
              ? micError
              : micEnabled
                ? micActive
                  ? `В эфире: ${micDeviceLabel || "виртуальный микрофон"}`
                  : `Ожидание трека → ${micDeviceLabel || "выбранное устройство"}`
                : "Трансляция выключена"}
          </span>
        </div>
      </section>

      <section className="settings-section settings-section--note">
        <h2 className="settings-section__title">
          {hasVirtual ? "Как настроить в Discord / игре" : "Нужен виртуальный аудиокабель (один раз)"}
        </h2>
        <p>
          Windows не даёт обычным программам создавать виртуальный микрофон без драйвера. Чтобы собеседники слышали
          музыку как ваш голос:
        </p>
        <ol className="settings-steps">
          <li>
            Установите бесплатный драйвер <strong>VB-Cable</strong> (или VoiceMeeter) и при необходимости перезагрузите
            ПК.
          </li>
          <li>
            В списке выше выберите устройство <code>CABLE Input (VB-Audio Virtual Cable)</code> и включите трансляцию.
          </li>
          <li>
            В Discord, Steam, Zoom или игре выберите устройство ввода (микрофон) <code>CABLE Output</code>.
          </li>
        </ol>
        {!hasVirtual ? (
          <div className="settings-actions">
            <button type="button" className="btn btn--glass btn--sm" onClick={() => void openVbCable()}>
              <Download size={15} aria-hidden="true" />
              Открыть страницу VB-Cable
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function GameTab() {
  const enabled = useSettingsStore((s) => s.gameModeEnabled);
  const mode = useSettingsStore((s) => s.gameModeMode);
  const processes = useSettingsStore((s) => s.gameProcesses);
  const setEnabled = useSettingsStore((s) => s.setGameModeEnabled);
  const setMode = useSettingsStore((s) => s.setGameModeMode);
  const setProcesses = useSettingsStore((s) => s.setGameProcesses);
  const gameActive = useUiStore((s) => s.gameActive);
  const gameProcess = useUiStore((s) => s.gameProcess);
  const toast = useUiStore((s) => s.toast);
  const [draft, setDraft] = useState(processes.join("\n"));

  useEffect(() => {
    setDraft(processes.join("\n"));
  }, [processes]);

  const save = () => {
    const list = draft
      .split(/[\n,;]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean)
      .map((item) => (item.endsWith(".exe") ? item : `${item}.exe`));
    const unique = [...new Set(list)];
    setProcesses(unique);
    setDraft(unique.join("\n"));
    toast(`Список процессов сохранён: ${unique.length}`, "success");
  };

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">Режим «Игра»</h2>
        <p className="settings-section__desc">
          «Michael CLIENT» следит за запущенными процессами (опрос раз в 2 секунды, без внедрения в игры и без античит-хуков).
          Когда найдена выбранная игра, плеер приостанавливает воспроизведение или выключает звук, а после выхода всё
          возвращает как было. Анимация пузырей в это время полностью останавливается.
        </p>

        <div className="setting-row">
          <div className="setting-row__text">
            <strong>Включить режим «Игра»</strong>
            <p>Список процессов активен только при включённой опции.</p>
          </div>
          <Toggle checked={enabled} onChange={setEnabled} label="Включить режим «Игра»" />
        </div>

        <div className="segmented segmented--compact" role="radiogroup" aria-label="Действие в режиме «Игра»">
          {(
            [
              { id: "pause", label: "Ставить на паузу", hint: "После выхода из игры воспроизведение продолжится" },
              { id: "mute", label: "Выключать звук", hint: "Трек продолжает играть без звука, громкость вернётся" },
            ] as { id: GameModeMode; label: string; hint: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={mode === item.id}
              className={`segmented__item ${mode === item.id ? "is-active" : ""}`}
              onClick={() => setMode(item.id)}
            >
              <span>{item.label}</span>
              <small>{item.hint}</small>
            </button>
          ))}
        </div>

        <div className="field">
          <label htmlFor="game-processes">Имена процессов (по одному на строку)</label>
          <textarea
            id="game-processes"
            className="input textarea textarea--mono"
            rows={6}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={"dota2.exe\ncs2.exe\nGTA5.exe"}
            spellCheck={false}
          />
          <p className="settings-hint">
            Указывайте имя исполняемого файла, например <code>dota2.exe</code>. Можно вставлять несколько значений через
            запятую или с новой строки. Расширение .exe добавится автоматически.
          </p>
        </div>
        <div className="settings-actions">
          <button type="button" className="btn btn--primary btn--sm" onClick={save}>
            <Check size={15} aria-hidden="true" />
            Сохранить список
          </button>
          <span className={`status-pill ${gameActive ? "status-pill--game" : ""}`}>
            <span className="status-pill__dot" aria-hidden="true" />
            {gameActive ? `Игра обнаружена: ${gameProcess ?? "—"}` : "Активных игр не обнаружено"}
          </span>
        </div>
      </section>
    </div>
  );
}

function AboutTab() {
  const info = useAppInfoStore((s) => s.info);
  const load = useAppInfoStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="settings-pane">
      <section className="settings-section">
        <h2 className="settings-section__title">О приложении</h2>
        <div className="about-brand">
          <img className="about-brand__logo" src="/logo.png" alt="" draggable={false} />
          <div className="about-brand__text">
            <strong>Michael CLIENT</strong>
            <span>настольный музыкальный плеер для Windows</span>
          </div>
        </div>
        <p className="settings-section__desc">
          «Michael CLIENT» — настольный музыкальный плеер для Windows: локальная фонотека, каталог и онлайн-потоки,
          синхронизированные тексты, обои и пузыри с настраиваемой текстурой.
        </p>
        <dl className="about-grid">
          <div>
            <dt>Версия</dt>
            <dd>{info?.version ?? "0.1.0"}</dd>
          </div>
          <div>
            <dt>yt-dlp</dt>
            <dd>
              {info ? (info.ytdlpAvailable ? `доступен${info.ytdlpVersion ? ` · ${info.ytdlpVersion}` : ""}` : "не найден") : "проверяется…"}
            </dd>
          </div>
          <div>
            <dt>Локальный медиасервер</dt>
            <dd>{info ? `127.0.0.1:${info.mediaPort}` : "—"}</dd>
          </div>
          <div className="about-grid__wide">
            <dt>Папка данных</dt>
            <dd className="about-grid__path">{info?.dataDir ?? "—"}</dd>
          </div>
        </dl>
      </section>

      <section className="settings-section">
        <h2 className="settings-section__title">Возможности</h2>
        <ul className="about-list">
          <li>Офлайн-библиотека: загрузка своих песен (MP3, FLAC, OGG, OGA, Opus, M4A, AAC, WAV) с копированием в папку данных приложения, скачивание песен из онлайн-поиска кнопкой со стрелкой в строке трека (публичный поток YouTube; для Spotify — найденная версия на YouTube), удаление треков вместе с загруженной копией, подключение папок на диске; чтение тегов и обложек, поиск, плейлисты, избранное и история.</li>
          <li>Каталог: подборки и поиск YouTube с воспроизведением публичных потоков через встроенный yt-dlp, а также поиск, личные топы, плейлисты, исполнители, альбомы и жанры Spotify. Если Spotify не отдаёт превью, «Michael CLIENT» автоматически ищет и включает версию трека на YouTube, а если её не нашлось — открывает трек в Spotify.</li>
          <li>Синхронизированные тексты: LRCLIB и локальные .lrc рядом с аудиофайлом, подсветка, прокрутка, клик для перехода, ручное смещение и строки текущей/следующей фразы в мини-плеере.</li>
          <li>Трей, настраиваемые глобальные горячие клавиши, мини-плеер поверх окон с горячей клавишей показа/скрытия, медиа-клавиши Windows (SMTC).</li>
          <li>Темы и редактор, палитра из обложки, пузыри с реакцией на звук локальных треков, встроенные и свои обои (GIF, видео, YouTube, ссылки), текстуры пузырей. Если у песни есть видео (YouTube или видеофайл рядом с локальным аудио), оно заменяет фон в основном окне и мини-плеере; без видео остаются ваши обои.</li>
          <li>Режим «Игра»: пауза или без звука при запуске выбранных игр, остановка анимации и выгрузка обоев.</li>
        </ul>
      </section>

      <section className="settings-section settings-section--note">
        <h2 className="settings-section__title">Важно знать</h2>
        <p>
          Онлайн-воспроизведение и скачивание работают с общедоступными потоками и не обходят DRM, платные подписки
          или закрытые API сервисов. Потоки Spotify напрямую не скачиваются: для трека из Spotify в офлайн
          сохраняется найденная публичная версия на YouTube. Скачивайте только тот контент, на который у вас есть
          права. Spotify используется как каталог через официальный Web API: полные треки, которые Spotify не отдаёт
          сторонним плеерам, «Michael CLIENT» ищет на YouTube по названию и исполнителю либо открывает в приложении
          или браузере Spotify. Ответственность за соблюдение авторских прав и правил сервисов при прослушивании
          и скачивании контента лежит на пользователе.
        </p>
        <p>
          Технологии: Tauri 2, Rust, React 19, TypeScript, Vite, Tailwind CSS, Zustand, SQLite, yt-dlp. Приложение не
          является официальным клиентом YouTube или Spotify; SoundCloud не поддерживается.
        </p>
      </section>
    </div>
  );
}

export function SettingsView() {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const nativeNote = !isTauriRuntime();

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Конфигурация</p>
          <h1 className="view-title">Настройки</h1>
          <p className="view-subtitle">Оформление, поведение окна, горячие клавиши и режим «Игра».</p>
        </div>
      </header>

      {nativeNote ? (
        <div className="notice notice--warning" role="status">
          <Info size={18} aria-hidden="true" />
          <div>Открыт браузерный предпросмотр: системные функции (трей, горячие клавиши, онлайн-поиск, тексты) доступны в настольном приложении.</div>
        </div>
      ) : null}

      <div className="settings-layout">
        <nav className="settings-tabs glass" role="tablist" aria-label="Разделы настроек" aria-orientation="vertical">
          {TABS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`settings-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={17} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="settings-content glass" role="tabpanel">
          {tab === "appearance" ? <AppearanceTab /> : null}
          {tab === "behavior" ? <BehaviorTab /> : null}
          {tab === "hotkeys" ? <HotkeysTab /> : null}
          {tab === "mic" ? <MicTab /> : null}
          {tab === "game" ? <GameTab /> : null}
          {tab === "about" ? <AboutTab /> : null}
        </div>
      </div>
    </div>
  );
}
