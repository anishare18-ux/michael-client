import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  Check,
  ListMusic,
  Pencil,
  Plus,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { Cover, EmptyState, Spinner } from "../../shared/components";
import { formatDate, formatTotalDuration, pluralRu } from "../../shared/format";
import type { Track } from "../../shared/types";
import { TrackList } from "../../components/TrackList";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { useUiStore } from "../player/uiStore";

function PlaylistCreateForm({ onDone }: { onDone: () => void }) {
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const playlist = await createPlaylist(name);
    setBusy(false);
    if (playlist) {
      setName("");
      onDone();
    }
  };

  return (
    <form className="playlist-form glass" onSubmit={submit}>
      <label htmlFor="playlist-create-name" className="playlist-form__label">
        Название нового плейлиста
      </label>
      <div className="playlist-form__row">
        <input
          id="playlist-create-name"
          className="input"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Например: Вечерний плейлист"
          maxLength={80}
          autoFocus
          autoComplete="off"
        />
        <button type="submit" className="btn btn--primary" disabled={!name.trim() || busy}>
          <Plus size={16} aria-hidden="true" />
          Создать
        </button>
        <button type="button" className="btn btn--ghost" onClick={onDone}>
          Отмена
        </button>
      </div>
    </form>
  );
}

function PlaylistsGrid() {
  const playlists = useLibraryStore((s) => s.playlists);
  const openPlaylist = useUiStore((s) => s.openPlaylist);
  const [creating, setCreating] = useState(false);

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Коллекция</p>
          <h1 className="view-title">Плейлисты</h1>
          <p className="view-subtitle">
            Собирайте локальные и онлайн-треки в собственные подборки. Плейлисты хранятся в локальной базе данных.
          </p>
        </div>
        <div className="view-head__actions">
          <button type="button" className="btn btn--primary" onClick={() => setCreating((v) => !v)}>
            {creating ? <X size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
            {creating ? "Скрыть форму" : "Новый плейлист"}
          </button>
        </div>
      </header>

      {creating ? <PlaylistCreateForm onDone={() => setCreating(false)} /> : null}

      {playlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title="Плейлистов пока нет"
          description="Создайте первую подборку, а затем добавляйте в неё треки кнопкой со знаком «плюс» в списках библиотеки, поиска и избранного."
          action={
            !creating ? (
              <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
                <Plus size={17} aria-hidden="true" />
                Создать плейлист
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="playlist-grid">
          {playlists.map((playlist, index) => (
            <button
              key={playlist.id}
              type="button"
              className="playlist-card glass"
              onClick={() => openPlaylist(playlist.id)}
              aria-label={`Открыть плейлист «${playlist.name}»`}
            >
              <span className={`playlist-card__art playlist-card__art--${index % 5}`} aria-hidden="true">
                <ListMusic size={34} />
                <span className="playlist-card__shine" />
              </span>
              <span className="playlist-card__meta">
                <span className="playlist-card__name">{playlist.name}</span>
                <span className="playlist-card__info">
                  {playlist.trackCount} {pluralRu(playlist.trackCount, "трек", "трека", "треков")} · изменён{" "}
                  {formatDate(playlist.updatedAt)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PlaylistDetail({ playlistId }: { playlistId: string }) {
  const playlist = useLibraryStore((s) => s.playlists.find((item) => item.id === playlistId));
  const playlistsLoaded = useLibraryStore((s) => s.playlists.length > 0);
  const version = useLibraryStore((s) => s.playlistVersion);
  const loadPlaylistTracks = useLibraryStore((s) => s.loadPlaylistTracks);
  const renamePlaylist = useLibraryStore((s) => s.renamePlaylist);
  const deletePlaylist = useLibraryStore((s) => s.deletePlaylist);
  const removeTrackFromPlaylist = useLibraryStore((s) => s.removeTrackFromPlaylist);
  const moveTrackInPlaylist = useLibraryStore((s) => s.moveTrackInPlaylist);
  const navigate = useUiStore((s) => s.navigate);

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadPlaylistTracks(playlistId).then((list) => {
      if (cancelled) return;
      setTracks(list);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [playlistId, version, loadPlaylistTracks]);

  const totalMs = useMemo(() => tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0), [tracks]);
  const label = playlist ? `Плейлист: ${playlist.name}` : "Плейлист";

  if (!playlist) {
    return (
      <div className="view">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate("playlists")}>
          <ArrowLeft size={16} aria-hidden="true" /> К плейлистам
        </button>
        {playlistsLoaded ? (
          <EmptyState
            icon={<ListMusic size={28} />}
            title="Плейлист не найден"
            description="Возможно, он был удалён. Откройте список плейлистов и выберите другой."
            action={
              <button type="button" className="btn btn--primary" onClick={() => navigate("playlists")}>
                Все плейлисты
              </button>
            }
          />
        ) : (
          <div className="view view--loading">
            <Spinner size={24} /> <p>Загружаем плейлист…</p>
          </div>
        )}
      </div>
    );
  }

  const startRename = () => {
    setNameDraft(playlist.name);
    setRenaming(true);
    setConfirmDelete(false);
  };

  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!nameDraft.trim()) return;
    if (await renamePlaylist(playlist.id, nameDraft)) setRenaming(false);
  };

  return (
    <div className="view">
      <button type="button" className="btn btn--ghost btn--sm playlist-back" onClick={() => navigate("playlists")}>
        <ArrowLeft size={16} aria-hidden="true" />
        Все плейлисты
      </button>

      <header className="playlist-hero glass">
        <div className="playlist-hero__art">
          {tracks[0] ? (
            <Cover src={tracks[0].coverUrl} title={playlist.name} rounded="lg" className="playlist-hero__cover" />
          ) : (
            <span className="playlist-hero__fallback" aria-hidden="true">
              <ListMusic size={42} />
            </span>
          )}
        </div>
        <div className="playlist-hero__info">
          <p className="view-eyebrow">Плейлист</p>
          {renaming ? (
            <form className="playlist-rename" onSubmit={submitRename}>
              <label htmlFor="playlist-rename-input" className="sr-only">
                Новое название плейлиста
              </label>
              <input
                id="playlist-rename-input"
                className="input input--lg"
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
                maxLength={80}
                autoFocus
                onKeyDown={(event) => {
                  if (event.key === "Escape") setRenaming(false);
                }}
              />
              <button type="submit" className="btn btn--primary btn--sm" disabled={!nameDraft.trim()}>
                <Check size={16} aria-hidden="true" /> Сохранить
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRenaming(false)}>
                Отмена
              </button>
            </form>
          ) : (
            <h1 className="playlist-hero__name">{playlist.name}</h1>
          )}
          <p className="view-subtitle">
            {tracks.length} {pluralRu(tracks.length, "трек", "трека", "треков")}
            {tracks.length > 0 ? ` · ${formatTotalDuration(totalMs)}` : ""} · создан {formatDate(playlist.createdAt)}
          </p>
          <div className="playlist-hero__actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={tracks.length === 0}
              onClick={() => player.playTracks(tracks, 0, label)}
            >
              Слушать всё
            </button>
            <button
              type="button"
              className="btn btn--glass"
              disabled={tracks.length === 0}
              onClick={() => player.playShuffled(tracks, label)}
            >
              <Shuffle size={16} aria-hidden="true" /> Перемешать
            </button>
            <button type="button" className="btn btn--ghost" onClick={startRename}>
              <Pencil size={15} aria-hidden="true" /> Переименовать
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--danger-text"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} aria-hidden="true" /> Удалить
            </button>
          </div>
          {confirmDelete ? (
            <div className="confirm-bar" role="alertdialog" aria-label="Подтверждение удаления плейлиста">
              <span>Удалить плейлист «{playlist.name}»? Треки останутся в библиотеке.</span>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => void deletePlaylist(playlist.id).then((ok) => ok && navigate("playlists"))}
              >
                Удалить плейлист
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmDelete(false)}>
                Отмена
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {loading ? (
        <div className="view view--loading">
          <Spinner size={22} /> <p>Загружаем треки…</p>
        </div>
      ) : tracks.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={28} />}
          title="В плейлисте пока нет треков"
          description="Откройте библиотеку, избранное или онлайн-поиск и нажмите значок «плюс» рядом с треком, чтобы добавить его сюда."
          action={
            <button type="button" className="btn btn--primary" onClick={() => navigate("library")}>
              Перейти в библиотеку
            </button>
          }
        />
      ) : (
        <section className="glass-list glass-list--pad">
          <TrackList
            tracks={tracks}
            contextLabel={label}
            showAlbum
            playlistId={playlist.id}
            onRemove={(track) => void removeTrackFromPlaylist(playlist.id, track.id)}
            onMove={(track, delta) => void moveTrackInPlaylist(playlist.id, track.id, delta)}
          />
        </section>
      )}
    </div>
  );
}

export function PlaylistsView() {
  const playlistId = useUiStore((s) => s.playlistId);
  return playlistId ? <PlaylistDetail playlistId={playlistId} /> : <PlaylistsGrid />;
}
