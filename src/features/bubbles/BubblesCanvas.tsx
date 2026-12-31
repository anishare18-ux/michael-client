import { useEffect, useRef } from "react";
import { mixHex, parseHex, isLightColor } from "../../shared/color";
import { resolveAssetUrl } from "../../shared/media";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { player } from "../player/controller";
import { usePlayerStore } from "../player/playerStore";
import { useUiStore } from "../player/uiStore";
import { useAppInfoStore } from "../settings/appInfoStore";
import type { BubbleTextureSettings, ThemeSettings } from "../themes/themes";
import { useActiveTheme } from "../themes/themeStore";

interface Bubble {
  x: number;
  y: number;
  radius: number;
  depth: number;
  phase: number;
  speedX: number;
  speedY: number;
  amplitude: number;
  sprite: number;
  alpha: number;
}

function seedRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function rgba(hex: string, alpha: number): string {
  const rgb = parseHex(hex) ?? { r: 139, g: 124, b: 255 };
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

/** Верхний светлый блик-полумесяц — общий для большинства текстур. */
function paintTopLight(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  light: boolean,
  strength = 1,
) {
  const topLight = ctx.createRadialGradient(c - r * 0.25, c - r * 0.52, r * 0.05, c - r * 0.15, c - r * 0.35, r * 0.95);
  topLight.addColorStop(0, `rgba(255, 255, 255, ${(light ? 0.72 : 0.6) * strength})`);
  topLight.addColorStop(0.55, `rgba(255, 255, 255, ${0.08 * strength})`);
  topLight.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = topLight;
  ctx.fillRect(0, 0, size, size);
}

/** Чёткий маленький блик в верхней левой части сферы. */
function paintSpec(ctx: CanvasRenderingContext2D, c: number, r: number, strength = 1) {
  ctx.save();
  ctx.translate(c - r * 0.36, c - r * 0.46);
  ctx.rotate(-32 * (Math.PI / 180));
  const spec = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.3);
  spec.addColorStop(0, `rgba(255, 255, 255, ${0.92 * strength})`);
  spec.addColorStop(0.45, `rgba(255, 255, 255, ${0.35 * strength})`);
  spec.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.scale(1, 0.58);
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function paintGlassBody(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  primary: string,
  secondary: string,
  light: boolean,
) {
  const base = ctx.createRadialGradient(c - r * 0.3, c - r * 0.38, r * 0.08, c + r * 0.12, c + r * 0.25, r * 1.15);
  base.addColorStop(0, rgba(mixHex(primary, "#ffffff", 0.55), light ? 0.7 : 0.82));
  base.addColorStop(0.42, rgba(primary, light ? 0.42 : 0.5));
  base.addColorStop(0.78, rgba(secondary, light ? 0.36 : 0.46));
  base.addColorStop(1, rgba(mixHex(secondary, "#000000", light ? 0.18 : 0.42), light ? 0.5 : 0.72));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // Внутреннее тёмное затемнение по нижнему краю (объём).
  const shade = ctx.createLinearGradient(c, c + r * 0.1, c, c + r);
  shade.addColorStop(0, "rgba(0, 0, 0, 0)");
  shade.addColorStop(1, rgba(mixHex(secondary, "#000000", 0.55), light ? 0.26 : 0.46));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  paintTopLight(ctx, c, r, size, light);

  // Нижний отражённый свет (каустика).
  const caustic = ctx.createRadialGradient(c + r * 0.1, c + r * 0.62, r * 0.02, c + r * 0.05, c + r * 0.55, r * 0.72);
  caustic.addColorStop(0, rgba(mixHex(secondary, "#ffffff", 0.55), light ? 0.36 : 0.34));
  caustic.addColorStop(0.5, rgba(secondary, 0.1));
  caustic.addColorStop(1, rgba(secondary, 0));
  ctx.fillStyle = caustic;
  ctx.fillRect(0, 0, size, size);

  paintSpec(ctx, c, r);
}

function paintNeonBody(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  primary: string,
  secondary: string,
) {
  // Тёмная сердцевина, сквозь которую просвечивает фон.
  const core = ctx.createRadialGradient(c, c, r * 0.05, c, c, r);
  core.addColorStop(0, rgba(primary, 0.08));
  core.addColorStop(0.62, rgba(mixHex(primary, "#000000", 0.55), 0.34));
  core.addColorStop(0.9, rgba(primary, 0.42));
  core.addColorStop(1, rgba(secondary, 0.58));
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  // Внутренние неоновые кольца.
  ctx.save();
  ctx.shadowColor = rgba(primary, 0.95);
  ctx.shadowBlur = size * 0.07;
  ctx.strokeStyle = rgba(mixHex(primary, "#ffffff", 0.35), 0.9);
  ctx.lineWidth = size * 0.024;
  ctx.beginPath();
  ctx.arc(c, c, r * 0.8, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  ctx.shadowColor = rgba(secondary, 0.95);
  ctx.strokeStyle = rgba(mixHex(secondary, "#ffffff", 0.35), 0.85);
  ctx.beginPath();
  ctx.arc(c, c, r * 0.64, Math.PI * 0.1, Math.PI * 0.9);
  ctx.stroke();
  ctx.restore();

  // Диагональный неоновый отблеск.
  const streak = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
  streak.addColorStop(0.2, rgba(secondary, 0));
  streak.addColorStop(0.42, rgba(mixHex(secondary, "#ffffff", 0.55), 0.34));
  streak.addColorStop(0.5, rgba(primary, 0.22));
  streak.addColorStop(0.62, rgba(primary, 0));
  ctx.fillStyle = streak;
  ctx.fillRect(0, 0, size, size);

  paintSpec(ctx, c, r, 0.8);
}

function paintChromeBody(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  primary: string,
  secondary: string,
) {
  const metal = ctx.createLinearGradient(c - r, c - r, c + r * 0.9, c + r);
  metal.addColorStop(0, mixHex(primary, "#ffffff", 0.72));
  metal.addColorStop(0.18, mixHex(primary, "#ffffff", 0.3));
  metal.addColorStop(0.32, mixHex("#ffffff", primary, 0.36));
  metal.addColorStop(0.47, mixHex(primary, "#000000", 0.52));
  metal.addColorStop(0.56, mixHex(secondary, "#ffffff", 0.22));
  metal.addColorStop(0.7, mixHex(secondary, "#000000", 0.45));
  metal.addColorStop(0.84, mixHex(secondary, "#ffffff", 0.48));
  metal.addColorStop(1, mixHex(primary, "#000000", 0.3));
  ctx.fillStyle = metal;
  ctx.fillRect(0, 0, size, size);

  // Зеркальный «горизонт» и резкие блики металла.
  const horizon = ctx.createRadialGradient(c - r * 0.28, c - r * 0.32, r * 0.02, c, c, r * 0.95);
  horizon.addColorStop(0, "rgba(255, 255, 255, 0.85)");
  horizon.addColorStop(0.22, "rgba(255, 255, 255, 0.12)");
  horizon.addColorStop(0.55, "rgba(0, 0, 0, 0)");
  horizon.addColorStop(1, "rgba(0, 0, 0, 0.42)");
  ctx.fillStyle = horizon;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.beginPath();
  ctx.ellipse(c + r * 0.26, c - r * 0.05, r * 0.52, r * 0.055, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  paintSpec(ctx, c, r, 1.1);
}

function paintHoloBody(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  primary: string,
  secondary: string,
  light: boolean,
) {
  const hue = mixHex(primary, "#ffffff", 0.18);
  const conic = ctx.createConicGradient ? ctx.createConicGradient(-0.9, c, c) : null;
  if (conic) {
    const stops = [
      mixHex(hue, "#ff7ad9", 0.55),
      mixHex(hue, "#ffd86b", 0.6),
      mixHex(hue, "#6bffb8", 0.55),
      mixHex(secondary, "#6bb8ff", 0.55),
      mixHex(secondary, "#a37aff", 0.6),
      mixHex(hue, "#ff7ad9", 0.55),
    ];
    stops.forEach((color, index) => conic.addColorStop(index / (stops.length - 1), rgba(color, light ? 0.72 : 0.78)));
    ctx.fillStyle = conic;
  } else {
    ctx.fillStyle = rgba(hue, 0.7);
  }
  ctx.fillRect(0, 0, size, size);

  // Радужная плёнка: радужный блик поверх основы.
  const film = ctx.createLinearGradient(c - r, c + r, c + r, c - r);
  film.addColorStop(0, "rgba(255, 255, 255, 0.42)");
  film.addColorStop(0.28, rgba(mixHex(primary, "#ffffff", 0.5), 0.22));
  film.addColorStop(0.5, "rgba(255, 255, 255, 0.04)");
  film.addColorStop(0.74, rgba(secondary, 0.28));
  film.addColorStop(1, "rgba(255, 255, 255, 0.3)");
  ctx.fillStyle = film;
  ctx.fillRect(0, 0, size, size);

  const shade = ctx.createLinearGradient(c, c - r * 0.1, c, c + r);
  shade.addColorStop(0, "rgba(0, 0, 0, 0)");
  shade.addColorStop(1, "rgba(12, 8, 34, 0.5)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  // Радужная каустика снизу.
  const caustic = ctx.createRadialGradient(c + r * 0.1, c + r * 0.62, r * 0.02, c + r * 0.05, c + r * 0.55, r * 0.72);
  caustic.addColorStop(0, rgba(mixHex(secondary, "#ffffff", 0.55), 0.52));
  caustic.addColorStop(0.52, rgba(primary, 0.14));
  caustic.addColorStop(1, rgba(primary, 0));
  ctx.fillStyle = caustic;
  ctx.fillRect(0, 0, size, size);

  paintTopLight(ctx, c, r, size, light);
  paintSpec(ctx, c, r);
}

function paintCustomBody(
  ctx: CanvasRenderingContext2D,
  c: number,
  r: number,
  size: number,
  primary: string,
  secondary: string,
  light: boolean,
  image: HTMLImageElement,
  tint: number,
) {
  const target = r * 2;
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  const scale = Math.max(target / iw, target / ih);
  const sw = Math.min(iw, target / scale);
  const sh = Math.min(ih, target / scale);
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(image, sx, sy, sw, sh, c - r, c - r, target, target);

  const strength = Math.min(1, Math.max(0, tint / 100));
  if (strength > 0) {
    const tintFill = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
    tintFill.addColorStop(0, rgba(primary, 0.72 * strength));
    tintFill.addColorStop(1, rgba(secondary, 0.62 * strength));
    ctx.fillStyle = tintFill;
    ctx.fillRect(0, 0, size, size);
  }

  // Сохраняем стеклянный объём: затемнение снизу и мягкий блик.
  const shade = ctx.createLinearGradient(c, c + r * 0.05, c, c + r);
  shade.addColorStop(0, "rgba(0, 0, 0, 0)");
  shade.addColorStop(1, rgba(mixHex(secondary, "#000000", 0.6), light ? 0.34 : 0.52));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, size, size);

  paintTopLight(ctx, c, r, size, light, 0.8);
  paintSpec(ctx, c, r, 0.85);
}

/** Рисует спрайт сферы выбранной текстуры на отдельном маленьком canvas. */
function makeSprite(
  primary: string,
  secondary: string,
  light: boolean,
  texture: BubbleTextureSettings,
  customImage: HTMLImageElement | null,
): HTMLCanvasElement {
  const size = 256;
  const sprite = document.createElement("canvas");
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;
  const c = size / 2;
  const r = size * 0.37;

  // Мягкое внешнее свечение.
  const glow = ctx.createRadialGradient(c, c, r * 0.55, c, c, size * 0.5);
  glow.addColorStop(0, rgba(primary, light ? 0.28 : 0.34));
  glow.addColorStop(0.62, rgba(secondary, light ? 0.12 : 0.15));
  glow.addColorStop(1, rgba(secondary, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.clip();

  switch (texture.kind) {
    case "neon":
      paintNeonBody(ctx, c, r, size, primary, secondary);
      break;
    case "chrome":
      paintChromeBody(ctx, c, r, size, primary, secondary);
      break;
    case "holo":
      paintHoloBody(ctx, c, r, size, primary, secondary, light);
      break;
    case "custom":
      if (customImage && customImage.naturalWidth > 0) {
        paintCustomBody(ctx, c, r, size, primary, secondary, light, customImage, texture.tint);
      } else {
        paintGlassBody(ctx, c, r, size, primary, secondary, light);
      }
      break;
    case "glass":
    default:
      paintGlassBody(ctx, c, r, size, primary, secondary, light);
      break;
  }
  ctx.restore();

  // Кромка-ободок.
  if (texture.kind === "neon") {
    ctx.save();
    ctx.shadowColor = rgba(primary, 0.95);
    ctx.shadowBlur = size * 0.045;
    const neonRim = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
    neonRim.addColorStop(0, rgba(mixHex(primary, "#ffffff", 0.45), 0.95));
    neonRim.addColorStop(0.5, rgba(secondary, 0.75));
    neonRim.addColorStop(1, rgba(mixHex(secondary, "#ffffff", 0.35), 0.95));
    ctx.strokeStyle = neonRim;
    ctx.lineWidth = size * 0.018;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.lineWidth = size * 0.012;
    const rim = ctx.createLinearGradient(c - r, c - r, c + r, c + r);
    rim.addColorStop(0, "rgba(255, 255, 255, 0.62)");
    rim.addColorStop(0.45, rgba(mixHex(primary, "#ffffff", 0.5), 0.22));
    rim.addColorStop(1, "rgba(255, 255, 255, 0.1)");
    ctx.strokeStyle = rim;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();

    // Тонкий внутренний ободок снизу.
    ctx.strokeStyle = rgba(mixHex(secondary, "#ffffff", 0.6), light ? 0.34 : 0.24);
    ctx.lineWidth = size * 0.007;
    ctx.beginPath();
    ctx.arc(c, c, r * 0.9, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }

  return sprite;
}

function createBubbles(theme: ThemeSettings): Bubble[] {
  const count = Math.max(0, Math.min(30, Math.round(theme.bubbleCount)));
  const random = seedRandom(Math.round(theme.bubbleRadius * 7919 + count * 104729 + 17));
  const bubbles: Bubble[] = [];
  for (let i = 0; i < count; i += 1) {
    const depth = 0.35 + random() * 0.65;
    const baseRadius = theme.bubbleRadius * (0.38 + depth * 0.78) * (0.78 + random() * 0.5);
    const edge = i < 2;
    bubbles.push({
      x: edge ? (random() < 0.5 ? 0.04 : 0.96) : 0.06 + random() * 0.88,
      y: edge ? 0.1 + random() * 0.8 : 0.06 + random() * 0.88,
      radius: edge ? baseRadius * 1.35 : baseRadius,
      depth,
      phase: random() * Math.PI * 2,
      speedX: 0.25 + random() * 0.55,
      speedY: 0.2 + random() * 0.5,
      amplitude: 14 + random() * 30,
      sprite: i % 3,
      alpha: 0.5 + depth * 0.42,
    });
  }
  return bubbles;
}

export function BubblesCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theme = useActiveTheme();
  const mediaPort = useAppInfoStore((s) => s.info?.mediaPort ?? null);
  const reducedMotion = useReducedMotion();
  const windowHidden = useUiStore((s) => s.windowHidden);
  const gameActive = useUiStore((s) => s.gameActive);
  const miniMode = useUiStore((s) => s.miniMode);
  const paletteA = usePlayerStore((s) => s.palette?.a ?? null);
  const paletteB = usePlayerStore((s) => s.palette?.b ?? null);

  const paused = windowHidden || gameActive;
  const staticOnly = reducedMotion || miniMode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const primary = paletteA ?? theme.accent;
    const secondary = paletteB ?? theme.accent2;
    const light = isLightColor(theme.background);
    const texture = theme.bubbleTexture;
    let customImage: HTMLImageElement | null = null;
    let disposed = false;

    const buildSprites = (): HTMLCanvasElement[] => [
      makeSprite(primary, secondary, light, texture, customImage),
      makeSprite(secondary, mixHex(primary, secondary, 0.45), light, texture, customImage),
      makeSprite(mixHex(primary, secondary, 0.35), primary, light, texture, customImage),
    ];
    let sprites = buildSprites();
    const bubbles = createBubbles(theme);

    let width = 0;
    let height = 0;
    const scale = 0.75;
    let raf = 0;
    let lastFrame = 0;
    let elapsed = 0;
    let lastTime = performance.now();
    let pointerX = 0;
    let pointerY = 0;
    let smoothX = 0;
    let smoothY = 0;
    let audio = { bass: 0, mid: 0, treble: 0, level: 0 };

    const resize = () => {
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
    };
    resize();

    const onPointerMove = (event: PointerEvent) => {
      pointerX = (event.clientX / Math.max(1, width) - 0.5) * 2;
      pointerY = (event.clientY / Math.max(1, height) - 0.5) * 2;
    };

    const draw = (time: number) => {
      const dt = Math.min(0.1, Math.max(0, (time - lastTime) / 1000));
      lastTime = time;
      elapsed += dt;
      smoothX += (pointerX - smoothX) * 0.06;
      smoothY += (pointerY - smoothY) * 0.06;

      const state = usePlayerStore.getState();
      const localPlaying = state.isPlaying && state.current?.provider === "local";
      const levels = localPlaying ? player.getAudioLevels() : null;
      if (levels) {
        audio = levels;
      } else {
        audio = { bass: 0, mid: 0, treble: 0, level: 0 };
      }
      // Плавное затухание уровней, чтобы пузыри не дёргались.
      const energy = 1 + audio.bass * 0.22 + audio.mid * 0.1;

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const speed = theme.bubbleSpeed;
      const parallaxScale = 26;
      for (const bubble of bubbles) {
        const t = elapsed * speed * bubble.speedX + bubble.phase;
        const driftX = Math.sin(t) * bubble.amplitude * bubble.depth;
        const driftY = Math.cos(t * 0.83 + bubble.phase) * bubble.amplitude * 0.8 * bubble.depth;
        const wrappedY = (((bubble.y * height + driftY) % (height + 400)) + height + 400) % (height + 400) - 200;
        const x = bubble.x * width + driftX + smoothX * parallaxScale * bubble.depth;
        const y = wrappedY + smoothY * parallaxScale * 0.7 * bubble.depth;
        const breath = 1 + Math.sin(t * 1.7) * 0.035;
        const r = bubble.radius * breath * (state.current?.provider === "local" ? energy : 1);
        const sprite = sprites[bubble.sprite]!;
        ctx.globalAlpha = bubble.alpha;
        ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
    };

    // Своя текстура подгружается асинхронно: до её загрузки рисуем стеклянные сферы,
    // затем пересобираем спрайты. Без crossOrigin canvas не «портится» для drawImage.
    if (texture.kind === "custom") {
      const resolved = resolveAssetUrl(texture.url, mediaPort);
      if (resolved) {
        const image = new Image();
        image.decoding = "async";
        image.onload = () => {
          if (disposed) return;
          customImage = image;
          sprites = buildSprites();
          if (staticOnly) draw(performance.now() + 4000);
        };
        image.onerror = () => {
          // Некорректное изображение — остаёмся на стеклянном варианте.
        };
        image.src = resolved;
      }
    }

    const loop = (time: number) => {
      raf = requestAnimationFrame(loop);
      // ~30 кадров в секунду достаточно для плавного «дыхания» и экономит CPU.
      if (time - lastFrame < 32) return;
      lastFrame = time;
      draw(time);
    };

    const onVisibility = () => {
      lastTime = performance.now();
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);

    if (staticOnly) {
      // Один статичный кадр: анимация не крутится в фоне.
      draw(performance.now() + 4000);
    } else {
      lastTime = performance.now();
      raf = requestAnimationFrame(loop);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, paletteA, paletteB, paused, staticOnly, mediaPort]);

  return <canvas ref={canvasRef} className="bubbles-canvas" aria-hidden="true" />;
}
