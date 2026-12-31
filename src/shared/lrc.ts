export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface ParsedLrc {
  lines: LyricLine[];
  meta: Record<string, string>;
  hasTiming: boolean;
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG = /^\[([a-zA-Z#]+):(.*)\]$/;

function fractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  if (fraction.length === 1) return Number(fraction) * 100;
  if (fraction.length === 2) return Number(fraction) * 10;
  return Number(fraction.slice(0, 3));
}

/** Разбирает LRC: несколько меток времени на строку, метаданные [ar:...], [offset:...]. */
export function parseLrc(raw: string): ParsedLrc {
  const rawLines: LyricLine[] = [];
  const meta: Record<string, string> = {};
  let offsetMs = 0;

  for (const rawLine of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;

    const metaMatch = META_TAG.exec(line.trim());
    if (metaMatch && !/^\d/.test(metaMatch[1])) {
      const key = metaMatch[1].toLowerCase();
      meta[key] = metaMatch[2].trim();
      if (key === "offset") {
        const parsed = Number(metaMatch[2].trim());
        if (Number.isFinite(parsed)) offsetMs = parsed;
      }
      continue;
    }

    const timestamps: number[] = [];
    TIME_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    let lastIndex = 0;
    while ((match = TIME_TAG.exec(line)) !== null) {
      // Метки времени должны идти в начале строки (допускаем пробелы между ними).
      if (line.slice(lastIndex, match.index).trim() !== "") break;
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      timestamps.push(minutes * 60_000 + seconds * 1000 + fractionToMs(match[3]));
      lastIndex = TIME_TAG.lastIndex;
    }
    if (timestamps.length === 0) continue;

    const text = line
      .slice(lastIndex)
      .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "")
      .trim();
    if (!text) continue;
    for (const timeMs of timestamps) {
      rawLines.push({ timeMs, text });
    }
  }

  // [offset] может встретиться в любом месте файла — применяем его после разбора.
  const lines = rawLines
    .map((line) => ({ ...line, timeMs: Math.max(0, line.timeMs + offsetMs) }))
    .sort((a, b) => a.timeMs - b.timeMs);
  return { lines, meta, hasTiming: lines.length > 0 };
}

/**
 * Ищет активную строку. offsetMs — задержка текста: положительное значение
 * показывает строки позже (эквивалентно уменьшению времени позиции).
 */
export function findActiveLineIndex(lines: LyricLine[], positionMs: number, offsetMs = 0): number {
  const effective = positionMs - offsetMs;
  let low = 0;
  let high = lines.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const line = lines[mid];
    if (!line) break;
    if (line.timeMs <= effective) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
}

export function buildSyncedPayload(lines: LyricLine[], meta: Record<string, string> = {}): string {
  const head = Object.entries(meta).map(([key, value]) => `[${key}:${value}]`);
  const body = lines.map((line) => {
    const totalSeconds = line.timeMs / 1000;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    const centis = Math.floor((line.timeMs % 1000) / 10);
    return `[${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(centis).padStart(2, "0")}]${line.text}`;
  });
  return [...head, ...body].join("\n");
}
