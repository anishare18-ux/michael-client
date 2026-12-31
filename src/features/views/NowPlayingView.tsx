import { useEffect, useState } from "react";
import {
  Heart,
  ListPlus,
  MicVocal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { Cover, EmptyState, Spinner } from "../../shared/components";
import { formatDuration, providerLabel } from "../../shared/format";
import { LyricsPanel } from "../../components/LyricsPanel";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { usePlayerStore } from "../player/playerStore";
import { useUiStore } from "../player/uiStore";

export function NowPlayingView() {
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const storeDuration = usePlayerStore((s) => s.durationMs);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const navigate = useUiStore((s) => s.navigate);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const [drag, setDrag] = useState<number | null>(null);

  useEffect(() => {
    setDrag(null);
  }, [current?.id]);

  if (!current) {
    return (
      <div className="view">
        <EmptyState
          icon={<MicVocal size={28} />}
          title="Сейчас ничего не играет"
          description="Выберите трек в библиотеке, избранном, плейлисте или онлайн-поиске — здесь появятся крупная обложка, управление и синхронизированный текст песни."
          action={
            <button type="button" className="btn btn--primary" onClick={() => navigate("library")}>
              Открыть библиотеку
            </button>
          }
        />
      </div>
    );
  }

  const duration = storeDuration > 0 ? storeDuration : current.durationMs;
  const shownPosition = drag ?? positionMs;
  const progress = duration > 0 ? Math.min(100, (shownPosition / duration) * 100) : 0;
  const isFavorite = Boolean(favoriteIds[current.id]);
  const metaChips: string[] = [providerLabel(current.provider)];
  if (current.format) metaChips.push(current.format);
  if (current.bitrate) metaChips.push(`${Math.round(current.bitrate / 1000)} кбит/с`);
  if (current.year) metaChips.push(String(current.year));
  if (current.genre) metaChips.push(current.genre);

  const commitSeek = (value: number) => {
    if (duration > 0) player.seek(value);
    setDrag(null);
  };

  return (
    <div className="view now-view">
      <section className="now-stage glass">
        <div className="now-stage__art-wrap">
          <div className="now-stage__glow" aria-hidden="true" />
          <Cover src={current.coverUrl} title={current.title} rounded="lg" className="now-stage__art" />
        </div>

        <div className="now-stage__info">
          <p className="view-eyebrow">{isPlaying ? "Сейчас играет" : "Пауза"}</p>
          <h1 className="now-stage__title">{current.title}</h1>
          <p className="now-stage__artist">{current.artist}</p>
          <p className="now-stage__album">
            {current.album || "Без альбома"}
            {current.albumArtist && current.albumArtist !== current.artist ? ` · ${current.albumArtist}` : ""}
          </p>

          <div className="now-stage__chips">
            {metaChips.map((chip) => (
              <span key={chip} className="chip chip--soft">
                {chip}
              </span>
            ))}
          </div>

          <div className="now-progress">
            <input
              type="range"
              className="slider slider--lg"
              min={0}
              max={Math.max(1, duration)}
              step={250}
              value={Math.min(shownPosition, Math.max(1, duration))}
              disabled={duration <= 0}
              style={{ ["--fill" as string]: `${progress}%` }}
              onChange={(event) => setDrag(Number(event.target.value))}
              onPointerUp={(event) => commitSeek(Number((event.target as HTMLInputElement).value))}
              onKeyUp={(event) => commitSeek(Number((event.target as HTMLInputElement).value))}
              aria-label="Позиция воспроизведения"
              aria-valuetext={`${formatDuration(shownPosition)} из ${formatDuration(duration)}`}
            />
            <div className="now-progress__times">
              <span>{formatDuration(shownPosition)}</span>
              <span>{formatDuration(duration)}</span>
            </div>
          </div>

          <div className="now-stage__controls">
            <button
              type="button"
              className={`icon-btn icon-btn--lg ${shuffle ? "is-active" : ""}`}
              onClick={() => player.toggleShuffle()}
              aria-label="Случайный порядок"
              aria-pressed={shuffle}
              title="Случайный порядок"
            >
              <Shuffle size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--lg"
              onClick={() => void player.previous()}
              aria-label="Предыдущий трек"
              title="Предыдущий"
            >
              <SkipBack size={24} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="play-btn play-btn--xl"
              onClick={() => void player.togglePlay()}
              aria-label={isPlaying ? "Пауза" : "Воспроизвести"}
            >
              {isLoading && !isPlaying ? (
                <Spinner size={28} />
              ) : isPlaying ? (
                <Pause size={28} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={28} fill="currentColor" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--lg"
              onClick={() => void player.next()}
              aria-label="Следующий трек"
              title="Следующий"
            >
              <SkipForward size={24} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`icon-btn icon-btn--lg ${repeat !== "off" ? "is-active" : ""}`}
              onClick={() => player.cycleRepeat()}
              aria-label={repeat === "off" ? "Повтор выключен" : repeat === "all" ? "Повтор всей очереди" : "Повтор текущего трека"}
              title={repeat === "off" ? "Повтор: выкл" : repeat === "all" ? "Повтор: вся очередь" : "Повтор: один трек"}
            >
              {repeat === "one" ? <Repeat1 size={20} aria-hidden="true" /> : <Repeat size={20} aria-hidden="true" />}
            </button>
          </div>

          <div className="now-stage__actions">
            <button
              type="button"
              className={`btn btn--glass btn--sm ${isFavorite ? "is-favorite" : ""}`}
              onClick={() => void toggleFavorite(current)}
              aria-pressed={isFavorite}
            >
              <Heart size={16} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
              {isFavorite ? "В избранном" : "В избранное"}
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => openAddToPlaylist(current)}>
              <ListPlus size={16} aria-hidden="true" />
              В плейлист
            </button>
          </div>

          {current.provider !== "local" ? (
            <p className="now-stage__notice">
              Онлайн-поток воспроизводится напрямую из публичного источника. Анимация пузырей реагирует на состояние
              воспроизведения, а не на звук — аудиоанализ доступен только для локальных файлов.
            </p>
          ) : null}
        </div>
      </section>

      <section className="now-lyrics glass">
        <LyricsPanel track={current} />
      </section>
    </div>
  );
}
