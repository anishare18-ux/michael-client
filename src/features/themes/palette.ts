import { hslToHex, rgbToHsl, type Rgb } from "../../shared/color";

export interface CoverPalette {
  a: string;
  b: string;
}

/**
 * Извлекает два выразительных цвета из обложки через canvas.
 * Для удалённых обложек без CORS вернёт null — тогда используются цвета темы.
 */
export function extractPaletteFromUrl(url: string): Promise<CoverPalette | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined" || typeof document === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const size = 36;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        resolve(pickPalette(data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

interface Bucket {
  weight: number;
  r: number;
  g: number;
  b: number;
  hue: number;
}

function pickPalette(data: Uint8ClampedArray): CoverPalette | null {
  const buckets = new Map<number, Bucket>();
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha < 160) continue;
    const rgb: Rgb = { r: data[i] ?? 0, g: data[i + 1] ?? 0, b: data[i + 2] ?? 0 };
    const hsl = rgbToHsl(rgb);
    if (hsl.l < 0.08 || hsl.l > 0.92) continue;
    const weight = 0.35 + hsl.s;
    const hueBucket = Math.floor(hsl.h / 24) % 15;
    const bucket = buckets.get(hueBucket) ?? { weight: 0, r: 0, g: 0, b: 0, hue: hsl.h };
    bucket.weight += weight;
    bucket.r += rgb.r * weight;
    bucket.g += rgb.g * weight;
    bucket.b += rgb.b * weight;
    buckets.set(hueBucket, bucket);
  }
  const sorted = [...buckets.values()].sort((a, b) => b.weight - a.weight);
  const first = sorted[0];
  if (!first) return null;
  const firstHsl = rgbToHsl({ r: first.r / first.weight, g: first.g / first.weight, b: first.b / first.weight });
  const second = sorted.find((bucket) => hueDistance(bucket.hue, firstHsl.h) > 38) ?? sorted[1];
  const secondHsl = second
    ? rgbToHsl({ r: second.r / second.weight, g: second.g / second.weight, b: second.b / second.weight })
    : { h: (firstHsl.h + 48) % 360, s: 0.7, l: 0.6 };

  const a = hslToHex(firstHsl.h, Math.max(0.55, firstHsl.s), clamp(firstHsl.l, 0.48, 0.68));
  const b = hslToHex(secondHsl.h, Math.max(0.5, secondHsl.s), clamp(secondHsl.l, 0.45, 0.68));
  return { a, b };
}

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
