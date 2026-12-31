import { describe, expect, it } from "vitest";
import { buildSyncedPayload, findActiveLineIndex, parseLrc } from "../src/shared/lrc";

describe("parseLrc", () => {
  it("разбирает метки времени, доли секунды и несколько меток на строку", () => {
    const raw = [
      "[ar:Исполнитель]",
      "[ti:Песня]",
      "[00:01.50]Первая строка",
      "[00:12.345][00:24.9]Припев",
      "[01:02]Без долей",
    ].join("\r\n");

    const parsed = parseLrc(raw);
    expect(parsed.hasTiming).toBe(true);
    expect(parsed.meta).toEqual({ ar: "Исполнитель", ti: "Песня" });
    expect(parsed.lines).toEqual([
      { timeMs: 1500, text: "Первая строка" },
      { timeMs: 12345, text: "Припев" },
      { timeMs: 24900, text: "Припев" },
      { timeMs: 62000, text: "Без долей" },
    ]);
  });

  it("учитывает [offset] и сортирует строки по времени", () => {
    const raw = ["[00:10.00]Вторая", "[offset:500]", "[00:05.00]Первая"].join("\n");
    const parsed = parseLrc(raw);
    expect(parsed.meta.offset).toBe("500");
    expect(parsed.lines).toEqual([
      { timeMs: 5500, text: "Первая" },
      { timeMs: 10500, text: "Вторая" },
    ]);
  });

  it("удаляет пословные метки <mm:ss.xx> и пустые строки", () => {
    const parsed = parseLrc("[00:03.00]<00:03.00>Привет <00:03.50>мир\n[00:04.00]\nпросто текст");
    expect(parsed.lines).toEqual([{ timeMs: 3000, text: "Привет мир" }]);
  });

  it("не принимает обычный текст за синхронизированный", () => {
    const parsed = parseLrc("Первая строка\nВторая строка");
    expect(parsed.hasTiming).toBe(false);
    expect(parsed.lines).toEqual([]);
  });

  it("не допускает отрицательное время после offset", () => {
    const parsed = parseLrc("[offset:-5000]\n[00:01.00]Строка");
    expect(parsed.lines[0]?.timeMs).toBe(0);
  });
});

describe("findActiveLineIndex", () => {
  const lines = [
    { timeMs: 1000, text: "a" },
    { timeMs: 5000, text: "b" },
    { timeMs: 9000, text: "c" },
  ];

  it("возвращает -1 до первой строки", () => {
    expect(findActiveLineIndex(lines, 0)).toBe(-1);
    expect(findActiveLineIndex(lines, 999)).toBe(-1);
  });

  it("находит активную строку на границах и в промежутках", () => {
    expect(findActiveLineIndex(lines, 1000)).toBe(0);
    expect(findActiveLineIndex(lines, 4999)).toBe(0);
    expect(findActiveLineIndex(lines, 5000)).toBe(1);
    expect(findActiveLineIndex(lines, 50_000)).toBe(2);
  });

  it("учитывает ручное смещение: положительное задерживает текст", () => {
    expect(findActiveLineIndex(lines, 2000, 1500)).toBe(-1);
    expect(findActiveLineIndex(lines, 5000, 1000)).toBe(0);
    expect(findActiveLineIndex(lines, 5000, -500)).toBe(1);
  });

  it("корректно работает с пустым списком", () => {
    expect(findActiveLineIndex([], 10_000)).toBe(-1);
  });
});

describe("buildSyncedPayload", () => {
  it("формирует LRC, который читается обратно", () => {
    const payload = buildSyncedPayload(
      [
        { timeMs: 65_430, text: "Строка" },
        { timeMs: 3_600_000, text: "Час" },
      ],
      { ar: "Артист" },
    );
    expect(payload).toContain("[ar:Артист]");
    expect(payload).toContain("[01:05.43]Строка");
    expect(payload).toContain("[60:00.00]Час");
    const reparsed = parseLrc(payload);
    expect(reparsed.lines).toEqual([
      { timeMs: 65_430, text: "Строка" },
      { timeMs: 3_600_000, text: "Час" },
    ]);
  });
});
