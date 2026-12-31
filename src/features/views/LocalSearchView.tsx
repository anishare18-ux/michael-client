import { useEffect, useMemo, useRef, useState } from "react";
import { FolderPlus, Search, Shuffle, X } from "lucide-react";
import { EmptyState } from "../../shared/components";
import { pluralRu } from "../../shared/format";
import type { Track } from "../../shared/types";
import { TrackList } from "../../components/TrackList";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { useUiStore } from "../player/uiStore";

function normalize(value: string): string {
  return value.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").trim();
}

function searchTracks(tracks: Track[], query: string): Track[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const scored: { track: Track; score: number }[] = [];
  for (const track of tracks) {
    const title = normalize(track.title);
    const artist = normalize(track.artist);
    const album = normalize(track.album);
    const genre = normalize(track.genre);
    const haystack = `${title} ${artist} ${album} ${genre}`;
    if (!terms.every((term) => haystack.includes(term))) continue;
    let score = 0;
    const primary = normalize(terms[0] ?? "");
    if (title === primary) score += 12;
    else if (title.startsWith(primary)) score += 8;
    else if (title.includes(primary)) score += 4;
    if (artist.startsWith(primary)) score += 6;
    else if (artist.includes(primary)) score += 3;
    if (album.includes(primary)) score += 1;
    scored.push({ track, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.track.title.localeCompare(b.track.title, "ru"))
    .map((entry) => entry.track);
}

export function LocalSearchView() {
  const tracks = useLibraryStore((s) => s.tracks);
  const addFolder = useLibraryStore((s) => s.addFolder);
  const scanning = useLibraryStore((s) => s.scanning);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nonce = useUiStore((s) => s.searchFocusNonce);
  const navigate = useUiStore((s) => s.navigate);
  const [query, setQuery] = useState("");

  useEffect(() => {
    inputRef.current?.focus();
  }, [nonce]);

  const results = useMemo(() => searchTracks(tracks, query), [tracks, query]);
  const hasQuery = query.trim().length > 0;

  return (
    <div className="view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Локальная фонотека</p>
          <h1 className="view-title">Поиск по библиотеке</h1>
          <p className="view-subtitle">
            Ищем по названию, исполнителю, альбому и жанру. Всего в библиотеке {tracks.length}{" "}
            {pluralRu(tracks.length, "трек", "трека", "треков")}.
          </p>
        </div>
      </header>

      <div className="search-field glass">
        <Search size={20} className="search-field__icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="search-field__input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              if (query) setQuery("");
              else inputRef.current?.blur();
            } else if (event.key === "Enter" && results.length > 0) {
              event.preventDefault();
              player.playTracks(results, 0, `Поиск: ${query.trim()}`);
            }
          }}
          placeholder="Например: исполнитель, альбом или название трека…"
          aria-label="Поиск по локальной библиотеке"
          autoComplete="off"
          spellCheck={false}
        />
        {query ? (
          <button
            type="button"
            className="icon-btn icon-btn--sm"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            aria-label="Очистить поиск"
          >
            <X size={17} aria-hidden="true" />
          </button>
        ) : (
          <kbd className="search-field__kbd">Enter — играть</kbd>
        )}
      </div>

      {tracks.length === 0 ? (
        <EmptyState
          icon={<FolderPlus size={28} />}
          title="Библиотека пока пуста"
          description="Добавьте папку с музыкой — поиск заработает сразу после сканирования."
          action={
            <button type="button" className="btn btn--primary" onClick={() => void addFolder()} disabled={scanning}>
              Добавить папку
            </button>
          }
        />
      ) : !hasQuery ? (
        <EmptyState
          icon={<Search size={28} />}
          title="Введите запрос"
          description="Например, имя исполнителя или слово из названия. Поиск работает офлайн и не требует интернета."
        />
      ) : results.length === 0 ? (
        <EmptyState
          icon={<Search size={28} />}
          title={`Ничего не найдено по запросу «${query.trim()}»`}
          description="Проверьте написание или попробуйте более короткий запрос. Онлайн-поиск доступен в разделе «Онлайн-поиск»."
          action={
            <button type="button" className="btn btn--glass" onClick={() => navigate("online")}>
              Искать в интернете
            </button>
          }
        />
      ) : (
        <section className="glass-list glass-list--pad">
          <div className="list-toolbar">
            <p className="list-toolbar__count">
              Найдено: <strong>{results.length}</strong> {pluralRu(results.length, "трек", "трека", "треков")}
            </p>
            <div className="list-toolbar__actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => player.playTracks(results, 0, `Поиск: ${query.trim()}`)}
              >
                Слушать всё
              </button>
              <button
                type="button"
                className="btn btn--glass btn--sm"
                onClick={() => player.playShuffled(results, `Поиск: ${query.trim()}`)}
              >
                <Shuffle size={15} aria-hidden="true" />
                Перемешать
              </button>
            </div>
          </div>
          <TrackList tracks={results} contextLabel={`Поиск: ${query.trim()}`} showAlbum />
        </section>
      )}
    </div>
  );
}
