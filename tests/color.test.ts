import { describe, expect, it } from "vitest";
import {
  bestTextOn,
  contrastRatio,
  ensureContrast,
  hexToRgba,
  isLightColor,
  mixHex,
  normalizeHex,
  parseHex,
  rgbToHex,
  rgbToHsl,
} from "../src/shared/color";

describe("color utilities", () => {
  it("parseHex понимает #rgb, #rrggbb и мусор", () => {
    expect(parseHex("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex("8b7cff")).toEqual({ r: 139, g: 124, b: 255 });
    expect(parseHex("#12")).toBeNull();
    expect(parseHex("zzzzzz")).toBeNull();
  });

  it("normalizeHex и rgbToHex возвращают нижний регистр", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("zzz", "#123456")).toBe("#123456");
    expect(rgbToHex({ r: 300, g: -5, b: 16 })).toBe("#ff0010");
  });

  it("mixHex смешивает цвета с ограничением доли", () => {
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixHex("#000000", "#ffffff", 5)).toBe("#ffffff");
    expect(mixHex("#000000", "#ffffff", -1)).toBe("#000000");
  });

  it("hexToRgba формирует CSS-цвет", () => {
    expect(hexToRgba("#8b7cff", 0.2)).toBe("rgba(139, 124, 255, 0.2)");
  });

  it("контраст чёрного и белого равен 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  });

  it("isLightColor и bestTextOn выбирают читаемый текст", () => {
    expect(isLightColor("#e9edfb")).toBe(true);
    expect(isLightColor("#080b1a")).toBe(false);
    expect(bestTextOn("#080b1a")).toBe("#ffffff");
    expect(bestTextOn("#ffffff")).toBe("#080b14");
  });

  it("ensureContrast поднимает контраст до WCAG AA", () => {
    const fixed = ensureContrast("#333333", "#111111", 4.5);
    expect(contrastRatio(fixed, "#111111")).toBeGreaterThanOrEqual(4.5);
    expect(ensureContrast("#ffffff", "#000000")).toBe("#ffffff");
    const lightFixed = ensureContrast("#dddddd", "#ffffff", 4.5);
    expect(contrastRatio(lightFixed, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("rgbToHsl переводит красный и серый", () => {
    const red = rgbToHsl({ r: 255, g: 0, b: 0 });
    expect(red.h).toBeCloseTo(0, 3);
    expect(red.s).toBeCloseTo(1, 3);
    expect(red.l).toBeCloseTo(0.5, 3);
    const gray = rgbToHsl({ r: 128, g: 128, b: 128 });
    expect(gray.s).toBe(0);
    expect(gray.h).toBe(0);
  });
});
