import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  FolderPlus,
  Globe,
  Heart,
  History,
  ListMusic,
  Play,
  Shuffle,
  Sparkles,
  Upload,
} from "lucide-react";
import { Cover, EmptyState, SectionHeading, Spinner } from "../../shared/components";
import { formatDate, formatDuration, formatRelativeTime, pluralRu } from "../../shared/format";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { usePlayerStore } from "../player/playerStore";
import { useUiStore } from "../player/uiStore";
import { HomeMusicCatalog } from "./HomeMusicCatalog";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  if (hour >= 18 && hour < 23) return "Добрый вечер";
  return "Доброй ночи";
}

export function HomeView() {
  const [recommendationsReady, setRecommendationsReady] = useState(false);
  const tracks = useLibraryStore((s) => s.tracks);
  const favorites = useLibraryStore((s) => s.favorites);
  const playlists = useLibraryStore((s) => s.playlists);
  const history = useLibraryStore((s) => s.history);
  const initialLoading = useLibraryStore((s) => s.initialLoading);
  const scanning = useLibraryStore((s) => s.scanning);
  const importing = useLibraryStore((s) => s.importing);
  const addFolder = useLibraryStore((s) => s.addFolder);
  const importOfflineFiles = useLibraryStore((s) => s.importOfflineFiles);
  const refreshHistory = useLibraryStore((s) => s.refreshHistory);
  const navigate = useUiStore((s) => s.navigate);
  const openPlaylist = useUiStore((s) => s.openPlaylist);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  const recent = useMemo(() => [...tracks].sort((a, b) => b.addedAt - a.addedAt), [tracks]);
  const recentCards = recent.slice(0, 8);
  const historyTracks = useMemo(() => history.slice(0, 6).map((entry) => entry.track), [history]);
  const totalMs = useMemo(() => tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0), [tracks]);

  const preloading = initialLoading || !recommendationsReady;
  return (
    <div className="view home-view">
      <div className="home-view__content" aria-hidden={preloading}>
        <HomeMusicCatalog onInitialLoad={() => setRecommendationsReady(true)} />
        {!initialLoading ? (
          <>

      <section className="home-hero glass">
        <div className="home-hero__text">
          <p className="home-hero__eyebrow">
            <Sparkles size={14} aria-hidden="true" />
            {greeting()}
          </p>
          <h1 className="home-hero__title">
            Твоя музыка в <span className="text-gradient">Michael CLIENT</span>
          </h1>
          <p className="home-hero__subtitle">
            Офлайн-библиотека с загрузкой своих песен и скачиванием из онлайн-поиска, каталог YouTube и Spotify,
            видеоряд песни на фоне, синхронизированные тексты, свои обои и пузыри с настраиваемой текстурой.
          </p>
          <div className="home-hero__actions">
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
              {scanning ? <Spinner size={16} /> : <FolderPlus size={17} aria-hidden="true" />}
              Добавить папку
            </button>
            <button type="button" className="btn btn--glass" onClick={() => navigate("online")}>
              <Globe size={17} aria-hidden="true" />
              Онлайн-каталог
            </button>
            {tracks.length > 0 ? (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => player.playShuffled(tracks, "Вся библиотека")}
              >
                <Shuffle size={17} aria-hidden="true" />
                Перемешать всё
              </button>
            ) : null}
          </div>
        </div>

        <div className="home-hero__visual" aria-hidden="true">
          <div className="hero-orb hero-orb--back" />
          <div className="hero-orb hero-orb--mid" />
          <div className="hero-orb hero-orb--front">
            {current ? (
              <div className="hero-orb__now">
                <Cover src={current.coverUrl} title={current.title} rounded="lg" className="hero-orb__cover" />
                <div className="hero-orb__meta">
                  <span className="hero-orb__label">{isPlaying ? "Сейчас играет" : "На паузе"}</span>
                  <span className="hero-orb__title">{current.title}</span>
                  <span className="hero-orb__artist">{current.artist}</span>
                </div>
              </div>
            ) : (
              <div className="hero-orb__idle">
                <img className="hero-orb__logo" src="/logo.png" alt="" draggable={false} aria-hidden="true" />
                <span className="hero-orb__brand">Michael CLIENT</span>
                <span className="hero-orb__hint">звук в каждом пузыре</span>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="stat-grid" aria-label="Статистика библиотеки">
        <button type="button" className="stat-card glass" onClick={() => navigate("library")}>
          <span className="stat-card__label">Офлайн-библиотека</span>
          <span className="stat-card__value">{tracks.length}</span>
          <span className="stat-card__hint">
            {tracks.length > 0
              ? `${pluralRu(tracks.length, "трек", "трека", "треков")} · ${formatDuration(totalMs)}`
              : "загрузите песни или папку"}
          </span>
        </button>
        <button type="button" className="stat-card glass" onClick={() => navigate("favorites")}>
          <span className="stat-card__label">В избранном</span>
          <span className="stat-card__value">{favorites.length}</span>
          <span className="stat-card__hint">
            <Heart size={13} aria-hidden="true" /> любимые композиции
          </span>
        </button>
        <button type="button" className="stat-card glass" onClick={() => navigate("playlists")}>
          <span className="stat-card__label">Плейлисты</span>
          <span className="stat-card__value">{playlists.length}</span>
          <span className="stat-card__hint">
            <ListMusic size={13} aria-hidden="true" /> собственные подборки
          </span>
        </button>
        <button type="button" className="stat-card glass" onClick={() => navigate("history")}>
          <span className="stat-card__label">Прослушано</span>
          <span className="stat-card__value">{history.length}</span>
          <span className="stat-card__hint">
            <History size={13} aria-hidden="true" />
            {history[0] ? `последний ${formatRelativeTime(history[0].playedAt)}` : "история пуста"}
          </span>
        </button>
      </section>

      {tracks.length === 0 ? (
        <section className="onboarding glass">
          <SectionHeading
            title="С чего начать"
            subtitle="«Michael CLIENT» работает с вашими файлами и публичными онлайн-потоками. Ничего не нужно загружать в облако."
          />
          <div className="onboarding__steps">
            <div className="onboarding__step">
              <span className="onboarding__num">01</span>
              <Upload size={22} aria-hidden="true" />
              <h3>Загрузите песни для офлайна</h3>
              <p>
                MP3, FLAC, OGG, Opus, M4A, AAC и WAV. Копии сохранятся в папке данных приложения и будут играть без
                интернета; теги и обложки считываются автоматически.
              </p>
              <div className="onboarding__actions">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => void importOfflineFiles()}
                  disabled={scanning || importing}
                >
                  {importing ? <Spinner size={14} /> : <Upload size={14} aria-hidden="true" />}
                  {importing ? "Загрузка…" : "Загрузить песни"}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => void addFolder()}
                  disabled={scanning || importing}
                >
                  <FolderPlus size={14} aria-hidden="true" />
                  Добавить папку
                </button>
              </div>
            </div>
            <div className="onboarding__step">
              <span className="onboarding__num">02</span>
              <Globe size={22} aria-hidden="true" />
              <h3>Или найдите трек онлайн</h3>
              <p>Каталог YouTube и Spotify: подборки, топы, жанры и поиск. Потоки YouTube играют через yt-dlp, а кнопка со стрелкой в строке трека сохраняет песню в офлайн-библиотеку.</p>
              <button type="button" className="btn btn--glass btn--sm" onClick={() => navigate("online")}>
                Открыть онлайн-каталог
              </button>
            </div>
            <div className="onboarding__step">
              <span className="onboarding__num">03</span>
              <Sparkles size={22} aria-hidden="true" />
              <h3>Настройте под себя</h3>
              <p>Темы, свои обои и текстуры пузырей, режим «Игра», мини-плеер с текстом песни, горячие клавиши.</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate("settings")}>
                Открыть настройки
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {recentCards.length > 0 ? (
        <section className="home-section">
          <SectionHeading
            title="Недавно добавленные"
            subtitle="Свежие поступления в вашей библиотеке"
            actions={
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate("library")}>
                Вся библиотека <ArrowRight size={15} aria-hidden="true" />
              </button>
            }
          />
          <div className="card-grid">
            {recentCards.map((track, index) => {
              const active = current?.id === track.id;
              return (
                <article key={track.id} className={`album-card glass ${active ? "is-active" : ""}`}>
                  <div className="album-card__art">
                    <Cover src={track.coverUrl} title={track.title} rounded="md" className="album-card__cover" />
                    <button
                      type="button"
                      className="album-card__play"
                      onClick={() => player.playTracks(recent, index, "Недавно добавленные")}
                      aria-label={`Воспроизвести «${track.title}» — ${track.artist}`}
                    >
                      <Play size={19} fill="currentColor" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="album-card__meta">
                    <span className="album-card__title" title={track.title}>
                      {track.title}
                    </span>
                    <span className="album-card__artist" title={track.artist}>
                      {track.artist}
                    </span>
                    <span className="album-card__sub">
                      {track.album || "Без альбома"} · {formatDate(track.addedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm album-card__add"
                    onClick={() => openAddToPlaylist(track)}
                    aria-label={`Добавить «${track.title}» в плейлист`}
                    title="Добавить в плейлист"
                  >
                    <ListMusic size={15} aria-hidden="true" />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {historyTracks.length > 0 ? (
        <section className="home-section">
          <SectionHeading
            title="Недавно прослушанные"
            subtitle="Вернитесь к тому, что звучало последним"
            actions={
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate("history")}>
                Вся история <ArrowRight size={15} aria-hidden="true" />
              </button>
            }
          />
          <div className="glass-list">
            {historyTracks.map((track, index) => (
              <button
                key={`${track.id}-${index}`}
                type="button"
                className="mini-track"
                onClick={() => player.playTracks(historyTracks, index, "Недавно прослушанные")}
              >
                <Cover src={track.coverUrl} title={track.title} rounded="sm" className="mini-track__cover" />
                <span className="mini-track__meta">
                  <span className="mini-track__title">{track.title}</span>
                  <span className="mini-track__artist">{track.artist}</span>
                </span>
                <span className="mini-track__time">{formatDuration(track.durationMs)}</span>
                <span className="mini-track__play" aria-hidden="true">
                  <Play size={15} fill="currentColor" />
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {playlists.length > 0 ? (
        <section className="home-section">
          <SectionHeading
            title="Ваши плейлисты"
            subtitle="Быстрый доступ к подборкам"
            actions={
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate("playlists")}>
                Все плейлисты <ArrowRight size={15} aria-hidden="true" />
              </button>
            }
          />
          <div className="playlist-strip">
            {playlists.slice(0, 6).map((playlist, index) => (
              <button
                key={playlist.id}
                type="button"
                className="playlist-chip glass"
                onClick={() => openPlaylist(playlist.id)}
              >
                <span className={`playlist-chip__icon playlist-chip__icon--${index % 4}`} aria-hidden="true">
                  <ListMusic size={20} />
                </span>
                <span className="playlist-chip__meta">
                  <span className="playlist-chip__name">{playlist.name}</span>
                  <span className="playlist-chip__count">
                    {playlist.trackCount} {pluralRu(playlist.trackCount, "трек", "трека", "треков")}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {tracks.length > 0 && history.length === 0 && playlists.length === 0 ? (
        <EmptyState
          icon={<Sparkles size={28} />}
          title="Библиотека готова к музыке"
          description="Нажмите на карточку трека или «Перемешать всё», чтобы начать слушать."
        />
      ) : null}
          </>
        ) : null}
      </div>
      {preloading ? (
        <div className="home-preloader" role="status" aria-live="polite">
          <div className="home-preloader__content">
            <Spinner size={30} />
            <p className="home-preloader__title">
              {initialLoading ? "Загружаем библиотеку…" : "Подготавливаем музыку…"}
            </p>
            <p className="home-preloader__subtitle">
              {initialLoading
                ? "Проверяем локальные треки и сохранённые данные."
                : "Загружаем подборки и первые рекомендации. Это может занять немного времени."}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
