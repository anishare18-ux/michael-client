import { useEffect, useMemo, useState } from "react";
import { Heart, History, ListPlus, Play, Trash2 } from "lucide-react";
import { Cover, EmptyState } from "../../shared/components";
import { formatDuration, formatRelativeTime, providerLabel } from "../../shared/format";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { useUiStore } from "../player/uiStore";

export function HistoryView() {
  const history = useLibraryStore((s) => s.history);
  const favoriteIds = useLibraryStore((s) => s.favoriteIds);
  const refreshHistory = useLibraryStore((s) => s.refreshHistory);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const clearHistory = useLibraryStore((s) => s.clearHistory);
  const navigate = useUiStore((s) => s.navigate);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const tracks = useMemo(() => history.map((entry) => entry.track), [history]);

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Коллекция</p>
          <h1 className="view-title">История</h1>
          <p className="view-subtitle">
            Последние прослушанные композиции — локальные и онлайн. Хранится до 500 записей в локальной базе.
          </p>
        </div>
        {history.length > 0 ? (
          <div className="view-head__actions">
            <button type="button" className="btn btn--primary" onClick={() => player.playTracks(tracks, 0, "История")}>
              Слушать всё
            </button>
            {confirming ? (
              <div className="confirm-bar confirm-bar--inline" role="alertdialog" aria-label="Подтверждение очистки истории">
                <span>Очистить историю?</span>
                <button
                  type="button"
                  className="btn btn--danger btn--sm"
                  onClick={() => {
                    setConfirming(false);
                    void clearHistory();
                  }}
                >
                  Очистить
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirming(false)}>
                  Отмена
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn--ghost" onClick={() => setConfirming(true)}>
                <Trash2 size={16} aria-hidden="true" />
                Очистить историю
              </button>
            )}
          </div>
        ) : null}
      </header>

      {history.length === 0 ? (
        <EmptyState
          icon={<History size={28} />}
          title="История пока пуста"
          description="Включите любой трек — он появится здесь с отметкой времени. Повторные прослушивания поднимают запись наверх."
          action={
            <button type="button" className="btn btn--primary" onClick={() => navigate("library")}>
              Выбрать музыку
            </button>
          }
        />
      ) : (
        <section className="glass-list glass-list--pad">
          <ol className="history-list">
            {history.map((entry, index) => {
              const track = entry.track;
              const isFavorite = Boolean(favoriteIds[track.id]);
              return (
                <li key={`${track.id}-${entry.playedAt}-${index}`} className="history-row">
                  <button
                    type="button"
                    className="history-row__main"
                    onClick={() => player.playTracks(tracks, index, "История")}
                    aria-label={`Воспроизвести «${track.title}» — ${track.artist}`}
                  >
                    <span className="history-row__index" aria-hidden="true">
                      <span className="history-row__num">{index + 1}</span>
                      <Play size={15} fill="currentColor" className="history-row__play" />
                    </span>
                    <Cover src={track.coverUrl} title={track.title} rounded="sm" className="history-row__cover" />
                    <span className="history-row__meta">
                      <span className="history-row__title">
                        {track.title}
                        {track.provider !== "local" ? (
                          <span className={`badge badge--${track.provider}`}>{providerLabel(track.provider)}</span>
                        ) : null}
                      </span>
                      <span className="history-row__artist">{track.artist}</span>
                    </span>
                    <span className="history-row__album" title={track.album}>
                      {track.album || "—"}
                    </span>
                    <span className="history-row__time">{formatRelativeTime(entry.playedAt)}</span>
                    <span className="history-row__duration">{formatDuration(track.durationMs)}</span>
                  </button>
                  <span className="history-row__actions">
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
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
