import { useMemo, useState } from "react";
import { FolderOpen, FolderPlus, HardDrive, RefreshCw, Search, Shuffle, Trash2, Upload, X } from "lucide-react";
import { EmptyState, SectionHeading, Spinner } from "../../shared/components";
import { formatDate, formatTotalDuration, pluralRu } from "../../shared/format";
import type { Track } from "../../shared/types";
import { TrackList } from "../../components/TrackList";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";

type SortKey = "added" | "title" | "artist" | "album" | "duration";

const SORT_LABELS: Record<SortKey, string> = {
  added: "Сначала новые",
  title: "По названию",
  artist: "По исполнителю",
  album: "По альбому",
  duration: "По длительности",
};

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function normalize(value: string): string {
  return value.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
}

export function LibraryView() {
  const tracks = useLibraryStore((s) => s.tracks);
  const folders = useLibraryStore((s) => s.folders);
  const scanning = useLibraryStore((s) => s.scanning);
  const importing = useLibraryStore((s) => s.importing);
  const addFolder = useLibraryStore((s) => s.addFolder);
  const rescan = useLibraryStore((s) => s.rescan);
  const removeFolder = useLibraryStore((s) => s.removeFolder);
  const importOfflineFiles = useLibraryStore((s) => s.importOfflineFiles);
  const removeLocalTrack = useLibraryStore((s) => s.removeLocalTrack);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("added");
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Track | null>(null);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const track = pendingDelete;
    const ok = await removeLocalTrack(track);
    setPendingDelete(null);
    if (ok) player.removeTrackFromLibrary(track.id);
  };

  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    const list = q
      ? tracks.filter((track) =>
          normalize(`${track.title} ${track.artist} ${track.album} ${track.genre} ${track.format ?? ""}`).includes(q),
        )
      : tracks;
    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sort) {
        case "title":
          return a.title.localeCompare(b.title, "ru");
        case "artist":
          return a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru");
        case "album":
          return a.album.localeCompare(b.album, "ru") || (a.trackNo ?? 0) - (b.trackNo ?? 0);
        case "duration":
          return b.durationMs - a.durationMs;
        default:
          return b.addedAt - a.addedAt;
      }
    });
    return sorted;
  }, [tracks, query, sort]);

  const totalMs = useMemo(() => tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0), [tracks]);
  const label = query.trim() ? `Офлайн-библиотека: ${query.trim()}` : "Офлайн-библиотека";

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Локальные файлы · работают без интернета</p>
          <h1 className="view-title">Офлайн-библиотека</h1>
          <p className="view-subtitle">
            {tracks.length > 0
              ? `${tracks.length} ${pluralRu(tracks.length, "трек", "трека", "треков")} · ${formatTotalDuration(totalMs)} · папок: ${folders.length}`
              : "Загрузите свои песни или добавьте папки с музыкой — Michael CLIENT просканирует их и считает теги и обложки."}
          </p>
        </div>
        <div className="view-head__actions">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void rescan()}
            disabled={scanning || importing || folders.length === 0}
          >
            {scanning ? <Spinner size={16} /> : <RefreshCw size={16} aria-hidden="true" />}
            {scanning ? "Сканирование…" : "Пересканировать"}
          </button>
          <button
            type="button"
            className="btn btn--glass"
            onClick={() => void addFolder()}
            disabled={scanning || importing}
          >
            <FolderPlus size={17} aria-hidden="true" />
            Добавить папку
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void importOfflineFiles()}
            disabled={scanning || importing}
          >
            {importing ? <Spinner size={16} /> : <Upload size={17} aria-hidden="true" />}
            {importing ? "Загрузка…" : "Загрузить песни"}
          </button>
        </div>
      </header>

      <div className="offline-note glass">
        <span className="offline-note__icon" aria-hidden="true">
          <HardDrive size={18} />
        </span>
        <p>
          <strong>Музыка для офлайна хранится на этом компьютере.</strong> «Загрузить песни» копирует выбранные
          MP3, FLAC, OGG, Opus, M4A, AAC или WAV в папку данных приложения — их можно слушать без интернета.
          Корзина в строке трека удаляет его из библиотеки: загруженная копия стирается с диска, а файлы из
          добавленных папок остаются на месте. Песни из онлайн-поиска тоже можно сохранить сюда — кнопкой со
          стрелкой в строке трека (для Spotify сохраняется найденная версия на YouTube).
        </p>
      </div>

      {pendingDelete ? (
        <div className="confirm-bar offline-confirm" role="alertdialog" aria-label="Подтверждение удаления трека">
          <span>
            Удалить «{pendingDelete.title}» — {pendingDelete.artist} из офлайн-библиотеки? Загруженная копия файла
            будет удалена с диска; файл из добавленной папки останется на месте.
          </span>
          <button type="button" className="btn btn--danger btn--sm" onClick={() => void confirmDelete()}>
            Удалить трек
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPendingDelete(null)}>
            Отмена
          </button>
        </div>
      ) : null}

      {folders.length > 0 ? (
        <section className="folders">
          <SectionHeading
            title="Папки библиотеки"
            subtitle="Файлы читаются с диска при каждом сканировании; удаление трека не стирает файлы в этих папках"
          />
          <div className="folder-grid">
            {folders.map((folder) => (
              <article key={folder.path} className="folder-card glass">
                <span className="folder-card__icon" aria-hidden="true">
                  <FolderOpen size={20} />
                </span>
                <div className="folder-card__meta">
                  <span className="folder-card__name" title={folder.path}>
                    {baseName(folder.path)}
                  </span>
                  <span className="folder-card__path" title={folder.path}>
                    {folder.path}
                  </span>
                  <span className="folder-card__info">
                    {folder.trackCount} {pluralRu(folder.trackCount, "трек", "трека", "треков")} · добавлена{" "}
                    {formatDate(folder.addedAt)}
                  </span>
                </div>
                {pendingRemove === folder.path ? (
                  <div className="folder-card__confirm" role="group" aria-label="Подтверждение удаления папки">
                    <span className="folder-card__confirm-text">Убрать из библиотеки?</span>
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      onClick={() => {
                        setPendingRemove(null);
                        void removeFolder(folder.path);
                      }}
                    >
                      Убрать
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPendingRemove(null)}>
                      Отмена
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    onClick={() => setPendingRemove(folder.path)}
                    aria-label={`Убрать папку ${baseName(folder.path)} из библиотеки`}
                    title="Убрать папку из библиотеки (файлы на диске не удаляются)"
                  >
                    <Trash2 size={17} aria-hidden="true" />
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {tracks.length === 0 ? (
        <EmptyState
          icon={<Upload size={28} />}
          title="В офлайн-библиотеке пока нет треков"
          description={
            folders.length > 0
              ? "В добавленных папках не нашлось поддерживаемых аудиофайлов (.mp3, .flac, .ogg, .oga, .opus, .m4a, .aac, .wav). Загрузите свои песни — они сохранятся в папке данных приложения и будут играть без интернета."
              : "Загрузите свои песни (MP3, FLAC, OGG, Opus, M4A, AAC, WAV) — они сохранятся в папке данных приложения и будут играть без интернета. Или добавьте существующую папку с музыкой."
          }
          action={
            <div className="empty-state__buttons">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void importOfflineFiles()}
                disabled={scanning || importing}
              >
                {importing ? <Spinner size={16} /> : <Upload size={17} aria-hidden="true" />}
                {importing ? "Загрузка…" : "Загрузить песни"}
              </button>
              <button
                type="button"
                className="btn btn--glass"
                onClick={() => void addFolder()}
                disabled={scanning || importing}
              >
                <FolderPlus size={17} aria-hidden="true" />
                Добавить папку с музыкой
              </button>
              {folders.length > 0 ? (
                <button type="button" className="btn btn--ghost" onClick={() => void rescan()} disabled={scanning}>
                  <RefreshCw size={16} aria-hidden="true" />
                  Пересканировать
                </button>
              ) : null}
            </div>
          }
        />
      ) : (
        <section className="glass-list glass-list--pad">
          <div className="list-toolbar list-toolbar--wrap">
            <div className="filter-field">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Фильтр по библиотеке…"
                aria-label="Фильтр треков библиотеки"
              />
              {query ? (
                <button type="button" className="icon-btn icon-btn--sm" onClick={() => setQuery("")} aria-label="Очистить фильтр">
                  <X size={15} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div className="list-toolbar__actions">
              <label className="select-field">
                <span className="sr-only">Сортировка</span>
                <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} aria-label="Сортировка треков">
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
                    <option key={key} value={key}>
                      {SORT_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => player.playTracks(filtered, 0, label)}
                disabled={filtered.length === 0}
              >
                Слушать всё
              </button>
              <button
                type="button"
                className="btn btn--glass btn--sm"
                onClick={() => player.playShuffled(filtered, label)}
                disabled={filtered.length === 0}
              >
                <Shuffle size={15} aria-hidden="true" />
                Перемешать
              </button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              compact
              icon={<Search size={26} />}
              title="Ничего не найдено"
              description={`В библиотеке нет треков, содержащих «${query.trim()}».`}
              action={
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setQuery("")}>
                  Сбросить фильтр
                </button>
              }
            />
          ) : (
            <>
              <p className="list-toolbar__count list-toolbar__count--under">
                Показано: <strong>{filtered.length}</strong> из {tracks.length}
              </p>
              <TrackList tracks={filtered} contextLabel={label} showAlbum onRemove={setPendingDelete} />
            </>
          )}
        </section>
      )}
    </div>
  );
}

