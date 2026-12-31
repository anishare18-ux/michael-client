import { useEffect, useState } from "react";
import {
  Heart,
  ListMusic,
  MicVocal,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Cover, Spinner } from "../shared/components";
import { formatDuration } from "../shared/format";
import { useLibraryStore } from "../features/library/libraryStore";
import { player } from "../features/player/controller";
import { usePlayerStore } from "../features/player/playerStore";
import { useUiStore } from "../features/player/uiStore";
import { useSettingsStore } from "../features/settings/settingsStore";

export function PlayerBar() {
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const positionMs = usePlayerStore((s) => s.positionMs);
  const storeDuration = usePlayerStore((s) => s.durationMs);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const queueOpen = useUiStore((s) => s.queueOpen);
  const lyricsOpen = useUiStore((s) => s.lyricsOpen);
  const setQueueOpen = useUiStore((s) => s.setQueueOpen);
  const setLyricsOpen = useUiStore((s) => s.setLyricsOpen);
  const navigate = useUiStore((s) => s.navigate);
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const micEnabled = useSettingsStore((s) => s.micEnabled);
  const micDeviceLabel = useSettingsStore((s) => s.micDeviceLabel);
  const micActive = usePlayerStore((s) => s.micActive);

  const [dragValue, setDragValue] = useState<number | null>(null);
  const [volumeDrag, setVolumeDrag] = useState<number | null>(null);

  useEffect(() => {
    setDragValue(null);
  }, [current?.id]);

  const duration = storeDuration > 0 ? storeDuration : (current?.durationMs ?? 0);
  const shownPosition = dragValue ?? positionMs;
  const progress = duration > 0 ? Math.min(100, Math.max(0, (shownPosition / duration) * 100)) : 0;
  const isFavorite = current ? Boolean(favoriteIds[current.id]) : false;
  const shownVolume = volumeDrag ?? volume;
  const volumePercent = muted ? 0 : Math.round(shownVolume * 100);

  return (
    <footer className="playerbar glass" aria-label="Панель управления воспроизведением">
      <div className="playerbar__track">
        <button
          type="button"
          className="playerbar__cover-btn"
          onClick={() => navigate("now-playing")}
          aria-label="Открыть экран «Сейчас играет»"
          title="Сейчас играет"
        >
          <Cover src={current?.coverUrl} title={current?.title ?? "Michael CLIENT"} className="playerbar__cover" rounded="md" />
        </button>
        <div className="playerbar__meta">
          <div className="playerbar__title" title={current?.title ?? undefined}>
            {current ? current.title : "Ничего не играет"}
          </div>
          <div className="playerbar__artist" title={current?.artist ?? undefined}>
            {current ? current.artist : "Выберите трек, чтобы начать"}
          </div>
        </div>
        {current ? (
          <button
            type="button"
            className={`icon-btn playerbar__fav ${isFavorite ? "is-favorite" : ""}`}
            onClick={() => void toggleFavorite(current)}
            aria-label={isFavorite ? "Убрать из избранного" : "Добавить в избранное"}
            aria-pressed={isFavorite}
            title={isFavorite ? "В избранном" : "В избранное"}
          >
            <Heart size={17} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="playerbar__center">
        <div className="playerbar__controls">
          <button
            type="button"
            className={`icon-btn ${shuffle ? "is-active" : ""}`}
            onClick={() => player.toggleShuffle()}
            aria-label="Случайный порядок"
            aria-pressed={shuffle}
            title="Случайный порядок"
          >
            <Shuffle size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void player.previous()}
            aria-label="Предыдущий трек"
            title="Предыдущий"
          >
            <SkipBack size={20} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="play-btn"
            onClick={() => void player.togglePlay()}
            aria-label={isPlaying ? "Пауза" : "Воспроизвести"}
            title={isPlaying ? "Пауза" : "Воспроизвести"}
          >
            {isLoading && !isPlaying ? (
              <Spinner size={22} />
            ) : isPlaying ? (
              <Pause size={22} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={22} fill="currentColor" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void player.next()}
            aria-label="Следующий трек"
            title="Следующий"
          >
            <SkipForward size={20} fill="currentColor" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`icon-btn ${repeat !== "off" ? "is-active" : ""}`}
            onClick={() => player.cycleRepeat()}
            aria-label={
              repeat === "off" ? "Повтор выключен" : repeat === "all" ? "Повтор всей очереди" : "Повтор текущего трека"
            }
            title={repeat === "off" ? "Повтор: выкл" : repeat === "all" ? "Повтор: вся очередь" : "Повтор: один трек"}
          >
            {repeat === "one" ? <Repeat1 size={17} aria-hidden="true" /> : <Repeat size={17} aria-hidden="true" />}
          </button>
        </div>

        <div className="playerbar__seek">
          <span className="playerbar__time">{formatDuration(shownPosition)}</span>
          <input
            type="range"
            className="slider"
            min={0}
            max={Math.max(1, duration)}
            step={250}
            value={Math.min(shownPosition, Math.max(1, duration))}
            disabled={!current || duration <= 0}
            style={{ ["--fill" as string]: `${progress}%` }}
            onChange={(event) => setDragValue(Number(event.target.value))}
            onPointerUp={(event) => {
              const value = Number((event.target as HTMLInputElement).value);
              if (duration > 0) player.seek(value);
              setDragValue(null);
            }}
            onKeyUp={(event) => {
              const value = Number((event.target as HTMLInputElement).value);
              if (duration > 0) player.seek(value);
              setDragValue(null);
            }}
            onBlur={() => {
              if (dragValue !== null) {
                if (duration > 0) player.seek(dragValue);
                setDragValue(null);
              }
            }}
            aria-label="Позиция воспроизведения"
            aria-valuetext={`${formatDuration(shownPosition)} из ${formatDuration(duration)}`}
          />
          <span className="playerbar__time">{formatDuration(duration)}</span>
        </div>
      </div>

      <div className="playerbar__side">
        <button
          type="button"
          className={`icon-btn ${micEnabled ? "is-active" : ""} ${micEnabled && micActive ? "is-broadcasting" : ""}`}
          onClick={() => void player.toggleMicBroadcast()}
          aria-label={micEnabled ? "Выключить трансляцию в микрофон" : "Включить трансляцию в микрофон"}
          aria-pressed={micEnabled}
          title={
            micEnabled
              ? `В микрофон: ${micDeviceLabel || "включено"} (нажмите, чтобы выключить)`
              : "Транслировать музыку в микрофон (Ctrl+Alt+V)"
          }
        >
          <Radio size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`icon-btn ${lyricsOpen ? "is-active" : ""}`}
          onClick={() => setLyricsOpen(!lyricsOpen)}
          aria-label="Текст песни"
          aria-pressed={lyricsOpen}
          title="Текст песни"
        >
          <MicVocal size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`icon-btn ${queueOpen ? "is-active" : ""}`}
          onClick={() => setQueueOpen(!queueOpen)}
          aria-label="Очередь воспроизведения"
          aria-pressed={queueOpen}
          title="Очередь"
        >
          <ListMusic size={18} aria-hidden="true" />
        </button>
        <div className="playerbar__volume">
          <button
            type="button"
            className="icon-btn"
            onClick={() => player.toggleMute()}
            aria-label={muted ? "Включить звук" : "Выключить звук"}
            aria-pressed={muted}
            title={muted ? "Включить звук" : "Без звука"}
          >
            {muted || volume === 0 ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
          <input
            type="range"
            className="slider slider--volume"
            min={0}
            max={1}
            step={0.01}
            value={shownVolume}
            style={{ ["--fill" as string]: `${volumePercent}%` }}
            onChange={(event) => {
              const value = Number(event.target.value);
              setVolumeDrag(value);
              if (value > 0 && muted) player.setMuted(false);
              player.setVolume(value);
            }}
            onPointerUp={() => setVolumeDrag(null)}
            onKeyUp={() => setVolumeDrag(null)}
            onBlur={() => setVolumeDrag(null)}
            aria-label="Громкость"
            aria-valuetext={`${volumePercent}%`}
          />
        </div>
      </div>
    </footer>
  );
}
