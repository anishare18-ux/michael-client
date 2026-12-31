import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Cover, EmptyState, Spinner, Toggle } from "../src/shared/components";
import { LyricsPanel } from "../src/components/LyricsPanel";
import { player } from "../src/features/player/controller";
import { usePlayerStore } from "../src/features/player/playerStore";
import type { LyricsResult, Track } from "../src/shared/types";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("../src/shared/ipc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/shared/ipc")>();
  return {
    ...actual,
    isTauriRuntime: () => true,
    invokeCommand: (...args: unknown[]) => invokeMock(...args),
  };
});

const sampleTrack: Track = {
  id: "local:track-1",
  provider: "local",
  title: "Тестовый трек",
  artist: "Исполнитель",
  album: "Альбом",
  albumArtist: "Исполнитель",
  genre: "",
  durationMs: 20_000,
  year: 2024,
  trackNo: 1,
  sourceUrl: "C:\\Music\\track.mp3",
  coverUrl: null,
  bitrate: 320,
  format: "mp3",
  addedAt: 1_700_000_000_000,
};

function result(partial: Partial<LyricsResult>): LyricsResult {
  return {
    source: "none",
    syncedLyrics: null,
    plainLyrics: null,
    instrumental: false,
    found: false,
    cached: false,
    ...partial,
  };
}

describe("shared components", () => {
  it("Toggle переключается и отражает состояние для скринридера", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<Toggle checked={false} onChange={onChange} label="Тест" />);
    const toggle = screen.getByRole("switch", { name: "Тест" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
    rerender(<Toggle checked onChange={onChange} label="Тест" />);
    expect(toggle).toHaveAttribute("aria-checked", "true");
  });

  it("Toggle не срабатывает в disabled", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Выкл" disabled />);
    await user.click(screen.getByRole("switch", { name: "Выкл" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Cover показывает обложку и заменяет её заглушкой при ошибке", () => {
    render(<Cover src="https://example.test/cover.jpg" title="Трек" />);
    const image = screen.getByRole("img", { name: "Обложка: Трек" });
    fireEvent.error(image);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(document.querySelector(".cover__fallback")).toBeInTheDocument();
  });

  it("EmptyState и Spinner рендерят доступные подписи", () => {
    render(
      <>
        <EmptyState title="Пусто" description="Нет данных" />
        <Spinner label="Загрузка" />
      </>,
    );
    expect(screen.getByRole("heading", { name: "Пусто" })).toBeInTheDocument();
    expect(screen.getByText("Нет данных")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Загрузка" })).toBeInTheDocument();
  });
});

describe("LyricsPanel", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    usePlayerStore.setState({ current: null, positionMs: 0, durationMs: 0, queue: [], index: -1 });
  });

  it("показывает приглашение, если трек не выбран", () => {
    render(<LyricsPanel track={null} onClose={() => undefined} />);
    expect(screen.getByText("Текст появится при воспроизведении")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("показывает пустое состояние, если текст не найден", async () => {
    invokeMock.mockResolvedValue(result({}));
    render(<LyricsPanel track={sampleTrack} />);
    expect(screen.getByText("Ищем текст…")).toBeInTheDocument();
    expect(await screen.findByText("Текст не найден")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Искать снова" })).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("fetch_lyrics", { track: sampleTrack });
    expect(screen.queryByText("Смещение")).not.toBeInTheDocument();
  });

  it("показывает ошибку и повторяет запрос по кнопке", async () => {
    const user = userEvent.setup();
    invokeMock.mockRejectedValueOnce(new Error("LRCLIB недоступен"));
    invokeMock.mockResolvedValueOnce(
      result({ found: true, source: "lrc", cached: true, plainLyrics: "Раз\nДва" }),
    );
    render(<LyricsPanel track={sampleTrack} />);
    expect(await screen.findByText("LRCLIB недоступен")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText(/Раз/)).toBeInTheDocument();
    expect(screen.getByText("LRC-файл · кэш")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it("показывает обычный текст без синхронизации и без управления смещением", async () => {
    invokeMock.mockResolvedValue(
      result({ found: true, source: "lrclib", plainLyrics: "Первая строка\nВторая строка" }),
    );
    render(<LyricsPanel track={sampleTrack} onClose={() => undefined} />);
    const text = await screen.findByText(/Первая строка/);
    expect(text.closest("pre")).toHaveTextContent("Вторая строка");
    expect(screen.queryByRole("button", { name: /раньше/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Автопрокрутка/)).not.toBeInTheDocument();
  });

  it("подсвечивает активную строку, перематывает по клику, меняет смещение и закрывается", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const seekSpy = vi.spyOn(player, "seek");
    usePlayerStore.setState({ current: sampleTrack, positionMs: 6_000, durationMs: 20_000 });
    invokeMock.mockResolvedValue(
      result({
        found: true,
        source: "lrclib",
        syncedLyrics: [
          "[00:01.00]Первая строка",
          "[00:05.00]Вторая строка",
          "[00:09.00]Третья строка",
          "[00:13.00]Четвёртая строка",
        ].join("\n"),
      }),
    );

    render(<LyricsPanel track={sampleTrack} onClose={onClose} />);
    const second = await screen.findByRole("button", { name: "Вторая строка" });
    expect(second).toHaveClass("is-active");
    const offsetValue = () => document.querySelector(".lyrics__offset-value")?.textContent;
    expect(offsetValue()).toBe("0,0 с");
    expect(screen.getByRole("checkbox", { name: "Автопрокрутка" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Четвёртая строка" }));
    expect(seekSpy).toHaveBeenCalledWith(13_000);

    await user.click(screen.getByRole("button", { name: "Показывать текст позже на 0,5 секунды" }));
    expect(offsetValue()).toBe("+0,5 с");
    await user.click(screen.getByRole("button", { name: "Четвёртая строка" }));
    expect(seekSpy).toHaveBeenLastCalledWith(13_500);

    await user.click(screen.getByRole("button", { name: "Показывать текст раньше на 0,5 секунды" }));
    await user.click(screen.getByRole("button", { name: "Показывать текст раньше на 0,5 секунды" }));
    expect(offsetValue()).toBe("−0,5 с");
    await user.click(screen.getByRole("button", { name: "Сбросить смещение текста" }));
    expect(offsetValue()).toBe("0,0 с");

    await user.click(screen.getByRole("checkbox", { name: "Автопрокрутка" }));
    expect(screen.getByRole("checkbox", { name: "Автопрокрутка" })).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: "Закрыть текст песни" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    seekSpy.mockRestore();
  });

  it("показывает сообщение для инструментальной композиции", async () => {
    invokeMock.mockResolvedValue(
      result({ found: true, instrumental: true, source: "lrclib", plainLyrics: "♪" }),
    );
    render(<LyricsPanel track={sampleTrack} />);
    expect(await screen.findByText("Инструментальная композиция")).toBeInTheDocument();
    expect(screen.queryByText("♪")).not.toBeInTheDocument();
    expect(screen.queryByText("Смещение")).not.toBeInTheDocument();
  });
});
