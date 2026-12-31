import { useEffect, useMemo } from "react";
import { Heart, Shuffle } from "lucide-react";
import { EmptyState, Spinner } from "../../shared/components";
import { formatTotalDuration, pluralRu } from "../../shared/format";
import { TrackList } from "../../components/TrackList";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { useUiStore } from "../player/uiStore";

export function FavoritesView() {
  const favorites = useLibraryStore((s) => s.favorites);
  const refreshFavorites = useLibraryStore((s) => s.refreshFavorites);
  const scanning = useLibraryStore((s) => s.scanning);
  const navigate = useUiStore((s) => s.navigate);

  useEffect(() => {
    void refreshFavorites();
  }, [refreshFavorites]);

  const totalMs = useMemo(() => favorites.reduce((sum, track) => sum + (track.durationMs || 0), 0), [favorites]);

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Коллекция</p>
          <h1 className="view-title">Избранное</h1>
          <p className="view-subtitle">
            {favorites.length > 0
              ? `${favorites.length} ${pluralRu(favorites.length, "трек", "трека", "треков")} · ${formatTotalDuration(totalMs)}. Локальные и онлайн-композиции в одном списке.`
              : "Треки, которые вам нравятся, — локальные и онлайн. Нажмите на сердечко в любом списке, чтобы добавить сюда."}
          </p>
        </div>
        {favorites.length > 0 ? (
          <div className="view-head__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => player.playTracks(favorites, 0, "Избранное")}
            >
              Слушать всё
            </button>
            <button
              type="button"
              className="btn btn--glass"
              onClick={() => player.playShuffled(favorites, "Избранное")}
            >
              <Shuffle size={16} aria-hidden="true" />
              Перемешать
            </button>
          </div>
        ) : null}
      </header>

      {scanning && favorites.length === 0 ? (
        <div className="view view--loading">
          <Spinner size={24} />
          <p>Обновляем избранное…</p>
        </div>
      ) : favorites.length === 0 ? (
        <EmptyState
          icon={<Heart size={28} />}
          title="В избранном пока пусто"
          description="Отмечайте любимые треки сердечком — они появятся здесь и будут доступны даже для онлайн-композиций после перезапуска приложения."
          action={
            <button type="button" className="btn btn--primary" onClick={() => navigate("library")}>
              Перейти в библиотеку
            </button>
          }
        />
      ) : (
        <section className="glass-list glass-list--pad">
          <TrackList tracks={favorites} contextLabel="Избранное" showAlbum />
        </section>
      )}
    </div>
  );
}
