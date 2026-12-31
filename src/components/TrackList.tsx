import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, Download, Heart, ListMusic, ListPlus, Play, Trash2 } from "lucide-react";
import type { Track } from "../shared/types";
import { Cover, Spinner } from "../shared/components";
import { formatDuration, providerLabel } from "../shared/format";
import { useLibraryStore } from "../features/library/libraryStore";
import { player } from "../features/player/controller";
import { usePlayerStore } from "../features/player/playerStore";
import { useUiStore } from "../features/player/uiStore";

interface TrackListProps {
  tracks: Track[];
  contextLabel: string;
  showAlbum?: boolean;
  showIndex?: boolean;
  playlistId?: string;
  onRemove?: (track: Track) => void;
  onDownload?: (track: Track) => void;
  downloadingIds?: Record<string, true>;
  onMove?: (track: Track, delta: number) => void;
  onPlayOverride?: (index: number) => void;
}

export function TrackList({
  tracks,
  contextLabel,
  showAlbum = true,
  showIndex = true,
  playlistId,
  onRemove,
  onDownload,
  downloadingIds,
  onMove,
  onPlayOverride,
}: TrackListProps) {
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const play = (index: number) => {
    if (onPlayOverride) {
      onPlayOverride(index);
      return;
    }
    player.playTracks(tracks, index, contextLabel);
  };

  return (
    <div className={`track-table ${showAlbum ? "" : "track-table--no-album"}`} role="table" aria-label={`Список треков: ${contextLabel}`}>
      <div className="track-row track-row--head" role="row">
        <span className="track-cell track-cell--index" role="columnheader">
          {showIndex ? "№" : ""}
        </span>
        <span className="track-cell track-cell--title" role="columnheader">
          Название
        </span>
        {showAlbum ? (
          <span className="track-cell track-cell--album" role="columnheader">
            Альбом
          </span>
        ) : null}
        <span className="track-cell track-cell--duration" role="columnheader">
          Время
        </span>
        <span className="track-cell track-cell--actions" role="columnheader">
          <span className="sr-only">Действия</span>
        </span>
      </div>

      <div className="track-table__body" role="rowgroup">
        {tracks.map((track, index) => {
          const isCurrent = current?.id === track.id;
          const isFavorite = Boolean(favoriteIds[track.id]);
          const online = track.provider !== "local";
          const downloading = Boolean(downloadingIds?.[track.id]);
          const spotifyExternal = track.provider === "spotify" && !track.previewUrl;
          return (
            <div
              key={`${track.id}-${index}`}
              className={`track-row ${isCurrent ? "is-current" : ""}`}
              role="row"
              onDoubleClick={() => play(index)}
            >
              <span className="track-cell track-cell--index" role="cell">
                <button
                  type="button"
                  className="track-row__play"
                  onClick={() => play(index)}
                  aria-label={
                    spotifyExternal
                      ? `Воспроизвести «${track.title}» — ${track.artist}: найти на YouTube или открыть в Spotify`
                      : `Воспроизвести «${track.title}» — ${track.artist}`
                  }
                  title={
                    spotifyExternal
                      ? "Найти версию на YouTube, а если не получится — открыть в Spotify"
                      : "Воспроизвести"
                  }
                >
                  <span className="track-row__num">{showIndex ? index + 1 : ""}</span>
                  <span className="track-row__play-icon" aria-hidden="true">
                    {isCurrent && isPlaying ? (
                      <span className="eq eq--small">
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      <Play size={15} fill="currentColor" />
                    )}
                  </span>
                </button>
              </span>

              <span className="track-cell track-cell--title" role="cell">
                <Cover src={track.coverUrl} title={track.title} rounded="sm" className="track-row__cover" />
                <span className="track-row__meta">
                  <span className="track-row__title" title={track.title}>
                    {track.title}
                    {online ? (
                      <span
                        className={`badge badge--${track.provider}`}
                        title={
                          track.provider === "spotify"
                            ? track.previewUrl
                              ? "Доступно 30-секундное превью"
                              : "Полная версия: поиск на YouTube, иначе открытие в Spotify"
                            : undefined
                        }
                      >
                        {providerLabel(track.provider)}
                        {track.provider === "spotify" && track.previewUrl ? " · 30 с" : ""}
                      </span>
                    ) : null}
                  </span>
                  <span className="track-row__artist" title={track.artist}>
                    {track.artist}
                  </span>
                </span>
              </span>

              {showAlbum ? (
                <span className="track-cell track-cell--album" role="cell" title={track.album}>
                  {track.album || "—"}
                </span>
              ) : null}

              <span className="track-cell track-cell--duration" role="cell">
                {track.durationMs > 0 ? formatDuration(track.durationMs) : "—"}
              </span>

              <span className="track-cell track-cell--actions" role="cell">
                {onMove ? (
                  <>
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      onClick={() => onMove(track, -1)}
                      disabled={index === 0}
                      aria-label={`Переместить «${track.title}» выше`}
                      title="Выше"
                    >
                      <ArrowUp size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      onClick={() => onMove(track, 1)}
                      disabled={index === tracks.length - 1}
                      aria-label={`Переместить «${track.title}» ниже`}
                      title="Ниже"
                    >
                      <ArrowDown size={15} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className={`icon-btn icon-btn--sm ${isFavorite ? "is-favorite" : ""}`}
                  onClick={() => void toggleFavorite(track)}
                  aria-label={isFavorite ? `Убрать «${track.title}» из избранного` : `Добавить «${track.title}» в избранное`}
                  aria-pressed={isFavorite}
                  title={isFavorite ? "В избранном" : "В избранное"}
                >
                  <Heart size={16} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  onClick={() => openAddToPlaylist(track)}
                  aria-label={`Добавить «${track.title}» в плейлист`}
                  title="Добавить в плейлист"
                >
                  <ListPlus size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm track-row__queue"
                  onClick={() => player.addToQueue(track)}
                  aria-label={`Добавить «${track.title}» в очередь`}
                  title="В очередь"
                >
                  <ListMusic size={16} aria-hidden="true" />
                </button>
                {onDownload && online ? (
                  <button
                    type="button"
                    className={`icon-btn icon-btn--sm track-row__download ${downloading ? "is-busy" : ""}`}
                    onClick={() => onDownload(track)}
                    disabled={downloading}
                    aria-label={
                      downloading
                        ? `Скачивание «${track.title}» в офлайн…`
                        : `Скачать «${track.title}» в офлайн-библиотеку`
                    }
                    title={downloading ? "Скачивание в офлайн…" : "Скачать в офлайн"}
                    aria-busy={downloading || undefined}
                  >
                    {downloading ? <Spinner size={15} /> : <Download size={16} aria-hidden="true" />}
                  </button>
                ) : null}
                {onRemove ? (
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm icon-btn--danger"
                    onClick={() => onRemove(track)}
                    aria-label={
                      playlistId
                        ? `Убрать «${track.title}» из плейлиста`
                        : `Удалить «${track.title}» из офлайн-библиотеки`
                    }
                    title={playlistId ? "Убрать из плейлиста" : "Удалить из офлайн-библиотеки"}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Небольшая подсказка-переключатель для пустых списков. */
export function TrackListHint({ children }: { children: ReactNode }) {
  return <p className="track-list-hint">{children}</p>;
}

