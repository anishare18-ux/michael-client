import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Play, RotateCw, Sparkles, UserRound } from "lucide-react";
import { Cover, SectionHeading, Spinner } from "../../shared/components";
import { pluralRu } from "../../shared/format";
import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import type { Track } from "../../shared/types";
import { player } from "../player/controller";
import { GENRES, YOUTUBE_COLLECTIONS, type YouTubeCollection } from "../catalog/catalogData";
import {
  YOUTUBE_SEARCH_MAX,
  YOUTUBE_SEARCH_PAGE,
  dedupeTracks,
  filterMusicSingles,
} from "../catalog/search";

const FEATURED_COLLECTIONS = YOUTUBE_COLLECTIONS.filter((collection) =>
  ["ru-hits", "world-hits", "lofi"].includes(collection.id),
);
const TRACKS_PER_COLLECTION = 10;
const MAX_RECOMMENDATION_SEARCH_RESULTS = 80;

const DISCOVERY_SEARCHES = [
  ...YOUTUBE_COLLECTIONS.map(({ id, title, query }) => ({ id, title, query })),
  ...GENRES.map(({ id, name, ytQuery }) => ({ id: `genre-${id}`, title: name, query: ytQuery })),
  ...YOUTUBE_COLLECTIONS.map(({ id, title, query }) => ({
    id: `${id}-new`,
    title: `${title} · новинки`,
    query: `${query} новинки`,
  })),
  ...GENRES.map(({ id, name, ytQuery }) => ({
    id: `genre-${id}-official`,
    title: `${name} · клипы`,
    query: `${ytQuery} official music video`,
  })),
];

interface CollectionState {
  tracks: Track[];
  loading: boolean;
  error: string | null;
}

interface CreatorSummary {
  name: string;
  tracks: Track[];
}

interface CreatorPage extends CreatorSummary {
  loading: boolean;
  error: string | null;
}

const EMPTY_COLLECTION: CollectionState = { tracks: [], loading: false, error: null };

async function searchMusicTracks(query: string, minimumTracks = 4, maximumTracks = TRACKS_PER_COLLECTION): Promise<Track[]> {
  let requested = YOUTUBE_SEARCH_PAGE;
  let matches: Track[] = [];

  while (true) {
    const page = await invokeCommand<Track[]>("online_search", {
      query,
      source: "youtube",
      limit: requested,
    });
    matches = filterMusicSingles(dedupeTracks(matches, page));
    if (
      matches.length >= minimumTracks ||
      page.length < requested ||
      requested >= Math.min(YOUTUBE_SEARCH_MAX, MAX_RECOMMENDATION_SEARCH_RESULTS)
    ) {
      return matches.slice(0, maximumTracks);
    }
    requested = Math.min(
      requested + YOUTUBE_SEARCH_PAGE,
      YOUTUBE_SEARCH_MAX,
      MAX_RECOMMENDATION_SEARCH_RESULTS,
    );
  }
}

async function searchCollection(collection: YouTubeCollection): Promise<Track[]> {
  return searchMusicTracks(collection.query);
}

function creatorKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
}

function DiscoveryFeed({
  extraTracks,
  tauri,
  onInitialLoad,
}: {
  extraTracks: Track[];
  tauri: boolean;
  onInitialLoad?: () => void;
}) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(tauri);
  const [creatorPage, setCreatorPage] = useState<CreatorPage | null>(null);
  const queryCursor = useRef({ index: 0, requested: 0 });
  const seenTrackIds = useRef(new Set<string>());
  const extraTrackIds = useRef(new Set<string>());
  extraTrackIds.current = new Set(extraTracks.map((track) => track.id));
  const loadingRef = useRef(false);
  const creatorCache = useRef(new Map<string, Track[]>());
  const creatorRequest = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const initialLoadNotified = useRef(false);
  const onInitialLoadRef = useRef(onInitialLoad);
  onInitialLoadRef.current = onInitialLoad;

  const allTracks = useMemo(() => dedupeTracks(extraTracks, tracks), [extraTracks, tracks]);
  const creators = useMemo(() => {
    const groups = new Map<string, CreatorSummary>();
    for (const track of allTracks) {
      const name = track.artist.trim();
      if (!name || name === "Неизвестный исполнитель") continue;
      const key = creatorKey(name);
      const current = groups.get(key);
      if (current) {
        current.tracks.push(track);
      } else {
        groups.set(key, { name, tracks: [track] });
      }
    }
    return [...groups.values()].sort((a, b) => b.tracks.length - a.tracks.length).slice(0, 24);
  }, [allTracks]);

  const loadMore = useCallback(async () => {
    if (!tauri || loadingRef.current || queryCursor.current.index >= DISCOVERY_SEARCHES.length) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const cursor = queryCursor.current;
        const search = DISCOVERY_SEARCHES[cursor.index];
        if (!search) {
          setHasMore(false);
          break;
        }

        const requested = Math.min(cursor.requested + YOUTUBE_SEARCH_PAGE, YOUTUBE_SEARCH_MAX);
        const page = await invokeCommand<Track[]>("online_search", {
          query: search.query,
          source: "youtube",
          limit: requested,
        });
        const queryExhausted = page.length < requested || requested >= YOUTUBE_SEARCH_MAX;
        queryCursor.current = queryExhausted
          ? { index: cursor.index + 1, requested: 0 }
          : { index: cursor.index, requested };

        const found = filterMusicSingles(page);
        const fresh: Track[] = [];
        for (const track of found) {
          if (seenTrackIds.current.has(track.id) || extraTrackIds.current.has(track.id)) continue;
          seenTrackIds.current.add(track.id);
          fresh.push(track);
        }
        if (fresh.length > 0) {
          setTracks((current) => [...current, ...fresh]);
          break;
        }
      }
      if (queryCursor.current.index >= DISCOVERY_SEARCHES.length) setHasMore(false);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      loadingRef.current = false;
      setLoading(false);
      if (!initialLoadNotified.current) {
        initialLoadNotified.current = true;
        onInitialLoadRef.current?.();
      }
    }
  }, [tauri]);

  useEffect(() => {
    if (tauri) {
      void loadMore();
    } else if (!initialLoadNotified.current) {
      initialLoadNotified.current = true;
      onInitialLoadRef.current?.();
    }
  }, [loadMore, tauri]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !tauri || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "500px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadMore, tauri, tracks.length]);

  const openCreator = async (creator: CreatorSummary) => {
    const key = creatorKey(creator.name);
    const cached = creatorCache.current.get(key);
    const requestId = ++creatorRequest.current;
    if (cached) {
      setCreatorPage({ name: creator.name, tracks: cached, loading: false, error: null });
      return;
    }
    setCreatorPage({ name: creator.name, tracks: creator.tracks, loading: true, error: null });
    try {
      const found = await searchMusicTracks(creator.name, 8, YOUTUBE_SEARCH_PAGE);
      if (requestId !== creatorRequest.current) return;
      const matching = found.filter((track) => creatorKey(track.artist) === key);
      const creatorTracks = dedupeTracks(creator.tracks, matching.length > 0 ? matching : found);
      creatorCache.current.set(key, creatorTracks);
      setCreatorPage({ name: creator.name, tracks: creatorTracks, loading: false, error: null });
    } catch (loadError) {
      if (requestId === creatorRequest.current) {
        setCreatorPage({
          name: creator.name,
          tracks: creator.tracks,
          loading: false,
          error: errorMessage(loadError),
        });
      }
    }
  };

  const renderTrack = (track: Track, playlist: Track[], index: number, context: string) => (
    <article className="home-discovery-track" key={track.id}>
      <button
        type="button"
        className="home-discovery-track__play"
        onClick={() => player.playTracks(playlist, index, context)}
        aria-label={`Воспроизвести «${track.title}»`}
      >
        <Cover src={track.coverUrl} title={track.title} rounded="sm" className="home-discovery-track__cover" />
        <span className="home-discovery-track__meta">
          <span className="home-discovery-track__title">{track.title}</span>
          <span className="home-discovery-track__artist">{track.artist}</span>
        </span>
        <Play size={15} fill="currentColor" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="home-discovery-track__creator"
        onClick={() => void openCreator({ name: track.artist, tracks: [track] })}
        title={`Открыть страницу автора ${track.artist}`}
      >
        <UserRound size={12} aria-hidden="true" />
        Автор
      </button>
    </article>
  );

  return (
    <section className="home-section home-discovery">
      <SectionHeading
        title="Каталог треков"
        subtitle="Листай ленту без названия песни — новые жанры и подборки подгружаются при прокрутке"
      />

      {creatorPage ? (
        <section className="home-creator-profile" aria-label={`Страница автора ${creatorPage.name}`}>
          <div className="home-creator-profile__head">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCreatorPage(null)}>
              <ArrowLeft size={15} aria-hidden="true" />
              Авторы и каналы
            </button>
            <div className="home-creator-profile__identity">
              <Cover
                src={creatorPage.tracks[0]?.coverUrl}
                title={creatorPage.name}
                rounded="lg"
                className="home-creator-profile__cover"
              />
              <div>
                <p className="home-creator-profile__eyebrow">Автор из результатов YouTube</p>
                <h3>{creatorPage.name}</h3>
                <span>{creatorPage.tracks.length} найденных треков</span>
              </div>
            </div>
          </div>
          {creatorPage.loading ? (
            <div className="home-mix__status" role="status">
              <Spinner size={16} />
              <span>Ищем треки автора…</span>
            </div>
          ) : creatorPage.error ? (
            <div className="home-mix__status home-mix__status--error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{creatorPage.error}</span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void openCreator({ name: creatorPage.name, tracks: creatorPage.tracks })}
              >
                Повторить
              </button>
            </div>
          ) : null}
          <div className="home-discovery-list">
            {creatorPage.tracks.map((track, index) =>
              renderTrack(track, creatorPage.tracks, index, `Автор: ${creatorPage.name}`),
            )}
          </div>
        </section>
      ) : (
        <>
          <section className="home-creators">
            <h3 className="home-creators__title">Авторы и каналы</h3>
            <div className="home-creators__list">
              {creators.map((creator) => (
                <button
                  type="button"
                  className="home-creator-card"
                  key={creatorKey(creator.name)}
                  onClick={() => void openCreator(creator)}
                  disabled={!tauri}
                  title={`Открыть треки автора ${creator.name}`}
                >
                  <Cover
                    src={creator.tracks[0]?.coverUrl}
                    title={creator.name}
                    rounded="lg"
                    className="home-creator-card__cover"
                  />
                  <span className="home-creator-card__name">{creator.name}</span>
                  <span className="home-creator-card__count">
                    {creator.tracks.length} {pluralRu(creator.tracks.length, "трек", "трека", "треков")}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <div className="home-discovery-list">
            {tracks.map((track, index) => renderTrack(track, tracks, index, "Каталог YouTube"))}
          </div>
          {!tauri ? (
            <p className="home-catalog-note">Онлайн-каталог доступен в настольном приложении.</p>
          ) : null}
          <p className="home-catalog-note">
            YouTube не сообщает общее число треков; yt-dlp ограничивает один поисковый запрос 200 результатами.
            Лента постепенно переключает жанры и подборки.
          </p>
          {error ? (
            <div className="home-mix__status home-mix__status--error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
              <button type="button" className="icon-btn icon-btn--sm" onClick={() => void loadMore()} aria-label="Повторить загрузку">
                <RotateCw size={14} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {loading ? (
            <div className="home-discovery-loading" role="status">
              <Spinner size={18} />
              <span>Загружаем следующие треки…</span>
            </div>
          ) : null}
          {tracks.length === 0 && !loading && !error && tauri ? (
            <p className="home-catalog-note">Пока нет результатов. Прокрути страницу или попробуй обновить ленту.</p>
          ) : null}
          {hasMore ? (
            <div ref={sentinelRef} className="home-discovery-sentinel">
              <button type="button" className="btn btn--glass btn--sm" onClick={() => void loadMore()} disabled={loading}>
                {loading ? <Spinner size={14} /> : <RotateCw size={14} aria-hidden="true" />}
                Показать ещё
              </button>
            </div>
          ) : (
            <p className="home-catalog-note">Все доступные подборки просмотрены. Выбери жанр или введи запрос для продолжения.</p>
          )}
        </>
      )}
    </section>
  );
}

export function HomeMusicCatalog({ onInitialLoad }: { onInitialLoad?: () => void } = {}) {
  const [results, setResults] = useState<Record<string, CollectionState>>({});
  const [featuredReady, setFeaturedReady] = useState(false);
  const [discoveryReady, setDiscoveryReady] = useState(false);
  const readyNotified = useRef(false);
  const tauri = isTauriRuntime();

  useEffect(() => {
    if (!tauri) {
      setFeaturedReady(true);
      return;
    }
    let active = true;
    setResults((current) => {
      const next = { ...current };
      for (const collection of FEATURED_COLLECTIONS) {
        next[collection.id] = { ...EMPTY_COLLECTION, loading: true };
      }
      return next;
    });

    void Promise.all(
      FEATURED_COLLECTIONS.map(async (collection) => {
        try {
          const tracks = await searchCollection(collection);
          if (active) {
            setResults((current) => ({
              ...current,
              [collection.id]: { tracks, loading: false, error: tracks.length ? null : "По запросу ничего не найдено." },
            }));
          }
        } catch (error) {
          if (active) {
            setResults((current) => ({
              ...current,
              [collection.id]: { tracks: [], loading: false, error: errorMessage(error) },
            }));
          }
        }
      }),
    ).finally(() => {
      if (active) setFeaturedReady(true);
    });
    return () => {
      active = false;
    };
  }, [tauri]);

  useEffect(() => {
    if (featuredReady && discoveryReady && !readyNotified.current) {
      readyNotified.current = true;
      onInitialLoad?.();
    }
  }, [discoveryReady, featuredReady, onInitialLoad]);

  const playCollection = async (collection: YouTubeCollection) => {
    const state = results[collection.id] ?? EMPTY_COLLECTION;
    if (state.loading) return;
    if (state.tracks.length > 0) {
      player.playTracks(state.tracks, 0, `Подборка «${collection.title}»`);
      return;
    }

    setResults((current) => ({
      ...current,
      [collection.id]: { ...state, loading: true, error: null },
    }));
    try {
      const tracks = await searchCollection(collection);
      setResults((current) => ({
        ...current,
        [collection.id]: {
          tracks,
          loading: false,
          error: tracks.length ? null : "По запросу ничего не найдено.",
        },
      }));
      if (tracks.length > 0) player.playTracks(tracks, 0, `Подборка «${collection.title}»`);
    } catch (error) {
      setResults((current) => ({
        ...current,
        [collection.id]: { tracks: [], loading: false, error: errorMessage(error) },
      }));
    }
  };

  return (
    <div className="home-music-catalog">
      <section className="home-section">
        <SectionHeading
          title="Миксы для тебя"
          subtitle="Свежие музыкальные находки из YouTube"
        />
        <div className="home-catalog-mixes">
          {FEATURED_COLLECTIONS.map((collection) => {
            const state = results[collection.id] ?? EMPTY_COLLECTION;
            return (
              <section className="home-mix" key={collection.id} aria-label={collection.title}>
                <div className="home-mix__head">
                  <div>
                    <h3 className="home-mix__title">{collection.title}</h3>
                    <p className="home-mix__subtitle">{collection.subtitle}</p>
                  </div>
                  {state.tracks.length > 0 ? (
                    <button
                      type="button"
                      className="icon-btn home-mix__play-all"
                      onClick={() => player.playTracks(state.tracks, 0, `Микс «${collection.title}»`)}
                      aria-label={`Воспроизвести микс «${collection.title}»`}
                      title="Воспроизвести микс"
                    >
                      <Play size={16} fill="currentColor" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>

                {state.loading ? (
                  <div className="home-mix__status" role="status">
                    <Spinner size={16} />
                    <span>Ищем треки…</span>
                  </div>
                ) : state.error ? (
                  <div className="home-mix__status home-mix__status--error" role="alert">
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>{state.error}</span>
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      onClick={() => void playCollection(collection)}
                      aria-label={`Повторить поиск: ${collection.title}`}
                      title="Повторить поиск"
                    >
                      <RotateCw size={14} aria-hidden="true" />
                    </button>
                  </div>
                ) : state.tracks.length > 0 ? (
                  <div className="home-mix__tracks">
                    {state.tracks.slice(0, 4).map((track, index) => (
                      <button
                        key={track.id}
                        type="button"
                        className="home-mix-track"
                        onClick={() =>
                          player.playTracks(state.tracks, index, `Микс «${collection.title}»`)
                        }
                        title={`${track.title} — ${track.artist}`}
                      >
                        <Cover
                          src={track.coverUrl}
                          title={track.title}
                          rounded="sm"
                          className="home-mix-track__cover"
                        />
                        <span className="home-mix-track__meta">
                          <span className="home-mix-track__title">{track.title}</span>
                          <span className="home-mix-track__artist">{track.artist}</span>
                        </span>
                        <Play className="home-mix-track__play" size={15} fill="currentColor" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      </section>

      <section className="home-section">
        <SectionHeading
          title="Подборки для тебя"
          subtitle="Выбери настроение — и запусти целый микс"
          actions={
            <span className="home-catalog-source">
              <Sparkles size={13} aria-hidden="true" /> Поиск YouTube
            </span>
          }
        />
        {!tauri ? (
          <p className="home-catalog-note">Онлайн-каталог доступен в настольном приложении.</p>
        ) : null}
        <div className="home-playlist-grid">
          {YOUTUBE_COLLECTIONS.map((collection) => {
            const state = results[collection.id] ?? EMPTY_COLLECTION;
            const cover = state.tracks[0]?.coverUrl;
            return (
              <button
                key={collection.id}
                type="button"
                className={`home-playlist-card home-playlist-card--${collection.tone}`}
                onClick={() => void playCollection(collection)}
                disabled={!tauri || state.loading}
                aria-label={`${state.loading ? "Ищем" : "Воспроизвести"} подборку «${collection.title}»`}
              >
                <span className="home-playlist-card__art">
                  <Cover
                    src={cover}
                    title={collection.title}
                    rounded="md"
                    className="home-playlist-card__cover"
                  />
                  <span className="home-playlist-card__play" aria-hidden="true">
                    {state.loading ? <Spinner size={19} /> : <Play size={19} fill="currentColor" />}
                  </span>
                </span>
                <span className="home-playlist-card__title">{collection.title}</span>
                <span className="home-playlist-card__subtitle">
                  {state.error ?? collection.subtitle}
                </span>
              </button>
            );
          })}
        </div>
        <p className="home-catalog-note">
          Подборки формируются поиском YouTube и не являются официальными чартами.
        </p>
      </section>
      <DiscoveryFeed
        tauri={tauri}
        extraTracks={Object.values(results).flatMap((collection) => collection.tracks)}
        onInitialLoad={() => setDiscoveryReady(true)}
      />
    </div>
  );
}
