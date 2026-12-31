import { useEffect, useRef, useState, type FormEvent } from "react";
import { ListMusic, Plus, X } from "lucide-react";
import { Cover } from "../shared/components";
import { useLibraryStore } from "../features/library/libraryStore";
import { useUiStore } from "../features/player/uiStore";

export function AddToPlaylistDialog() {
  const track = useUiStore((s) => s.addToPlaylistTrack);
  const close = useUiStore((s) => s.closeAddToPlaylist);
  const playlists = useLibraryStore((s) => s.playlists);
  const addTrackToPlaylist = useLibraryStore((s) => s.addTrackToPlaylist);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!track) return;
    setName("");
    setBusy(false);
    const previous = document.activeElement as HTMLElement | null;
    if (playlists.length === 0) {
      inputRef.current?.focus();
    } else {
      dialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, close]);

  if (!track) return null;

  const addTo = async (playlistId: string) => {
    if (busy) return;
    setBusy(true);
    const ok = await addTrackToPlaylist(playlistId, track);
    setBusy(false);
    if (ok) close();
  };

  const createAndAdd = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const playlist = await createPlaylist(trimmed);
    if (playlist) {
      const ok = await addTrackToPlaylist(playlist.id, track);
      if (ok) close();
    }
    setBusy(false);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="modal glass-strong"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-playlist-title"
        ref={dialogRef}
      >
        <header className="modal__head">
          <h2 id="add-playlist-title">Добавить в плейлист</h2>
          <button type="button" className="icon-btn icon-btn--sm" onClick={close} aria-label="Закрыть окно">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="modal__track">
          <Cover src={track.coverUrl} title={track.title} rounded="sm" className="modal__cover" />
          <div className="modal__track-meta">
            <span className="modal__track-title">{track.title}</span>
            <span className="modal__track-artist">{track.artist}</span>
          </div>
        </div>

        <div className="modal__list" role="list">
          {playlists.length === 0 ? (
            <p className="modal__empty">Плейлистов пока нет. Создайте первый — трек сразу попадёт в него.</p>
          ) : (
            playlists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className="modal__playlist"
                onClick={() => void addTo(playlist.id)}
                disabled={busy}
              >
                <span className="modal__playlist-icon" aria-hidden="true">
                  <ListMusic size={17} />
                </span>
                <span className="modal__playlist-name">{playlist.name}</span>
                <span className="modal__playlist-count">{playlist.trackCount}</span>
              </button>
            ))
          )}
        </div>

        <form className="modal__create" onSubmit={createAndAdd}>
          <label htmlFor="new-playlist-name" className="sr-only">
            Название нового плейлиста
          </label>
          <input
            id="new-playlist-name"
            ref={inputRef}
            className="input"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Новый плейлист…"
            maxLength={80}
            autoComplete="off"
          />
          <button type="submit" className="btn btn--primary" disabled={!name.trim() || busy}>
            <Plus size={16} aria-hidden="true" />
            Создать и добавить
          </button>
        </form>
      </div>
    </div>
  );
}

