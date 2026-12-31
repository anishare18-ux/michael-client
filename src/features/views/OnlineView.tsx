import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Clipboard,
  ClipboardPaste,
  Clock,
  CloudOff,
  ExternalLink,
  Globe,
  Heart,
  History,
  ListMusic,
  LogIn,
  LogOut,
  Music2,
  Play,
  Search,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { Cover, EmptyState, SectionHeading, Spinner } from "../../shared/components";
import { errorMessage, invokeCommand, isTauriRuntime } from "../../shared/ipc";
import { pluralRu } from "../../shared/format";
import type {
  SpotifyAlbum,
  SpotifyAlbumDetail,
  SpotifyArtist,
  SpotifyArtistDetail,
  SpotifyPlaylist,
  SpotifyPlaylistDetail,
  SpotifySearchResult,
  SpotifySearchTotals,
  SpotifyStatus,
  Track,
} from "../../shared/types";
import { TrackList } from "../../components/TrackList";
import {
  GENRES,
  PERSONAL_SECTIONS,
  SPOTIFY_RANGES,
  SPOTIFY_TYPE_FILTERS,
  YOUTUBE_COLLECTIONS,
  spotifyGenreQuery,
  spotifyTypesParam,
  type CatalogTab,
  type GenreInfo,
  type PersonalSection,
  type SearchSource,
  type SpotifyRange,
  type SpotifyTypeFilter,
  type YouTubeCollection,
} from "../catalog/catalogData";
import { cleanSpotifyClientId, isPlausibleSpotifyClientId } from "../catalog/youtubeFallback";
import {
  DURATION_FILTERS,
  SEARCH_HISTORY_KEY,
  SPOTIFY_SEARCH_MAX_RESULTS,
  SPOTIFY_SEARCH_PAGE,
  YOUTUBE_SEARCH_MAX,
  YOUTUBE_SEARCH_PAGE,
  addSearchHistory,
  dedupeTracks,
  emptySpotifyResult,
  filterTracksByDuration,
  formatCount,
  mergeSpotifySearch,
  parseSearchHistory,
  spotifyHasMore,
  spotifyLimitReached,
  spotifyResultKeys,
  ytExhaustedAfter,
  ytNextLimit,
  type DurationFilter,
  type SpotifyResultKey,
} from "../catalog/search";
import { useLibraryStore } from "../library/libraryStore";
import { player } from "../player/controller";
import { useUiStore } from "../player/uiStore";
import { useAppInfoStore } from "../settings/appInfoStore";
import { HomeMusicCatalog } from "./HomeMusicCatalog";

const REDIRECT_URI = "http://127.0.0.1:8000/callback";

const TABS: { id: CatalogTab; label: string; hint: string }[] = [
  { id: "overview", label: "Обзор", hint: "Подборки и личное" },
  { id: "tops", label: "Топы", hint: "Ваша статистика Spotify" },
  { id: "genres", label: "Жанры", hint: "Музыка по настроению" },
  { id: "search", label: "Поиск", hint: "YouTube и Spotify" },
];

type DetailKind = "youtube" | "spotify-playlist" | "spotify-album" | "spotify-artist" | "spotify-genre";

interface DetailRequest {
  kind: DetailKind;
  id: string;
  title: string;
  subtitle: string;
}

interface CatalogDetail extends DetailRequest {
  tracks: Track[];
  albums: SpotifyAlbum[];
  loading: boolean;
  error: string | null;
  /** Только для kind === "youtube": пагинация подборки. */
  ytRequested?: number;
  ytLoadingMore?: boolean;
  ytMoreError?: string | null;
  ytExhausted?: boolean;
  ytMaxed?: boolean;
  /** Только для kind === "spotify-genre": пагинация поиска Spotify по жанру. */
  spOffset?: number;
  spTotals?: SpotifySearchTotals | null;
  spExhausted?: boolean;
  spLoadingMore?: boolean;
  spMoreError?: string | null;
}

function productLabel(product: string | null | undefined): string {
  if (!product) return "";
  switch (product.toLowerCase()) {
    case "premium":
      return "Premium";
    case "free":
      return "Free";
    case "open":
      return "Open";
    default:
      return product;
  }
}

function spotifyTrackCount(count: number): string {
  return `${count} ${pluralRu(count, "трек", "трека", "треков")}`;
}

function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return (
    <section className="glass-list glass-list--pad" aria-busy="true" aria-label="Загрузка">
      <div className="skeleton-list" aria-hidden="true">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="skeleton-row">
            <span className="skeleton skeleton--square" />
            <span className="skeleton-row__lines">
              <span className="skeleton skeleton--line" />
              <span className="skeleton skeleton--line skeleton--short" />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function SkeletonCards({ count = 6 }: { count?: number }) {
  return (
    <div className="catalog-grid" aria-busy="true" aria-label="Загрузка">
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="catalog-card catalog-card--skeleton glass" aria-hidden="true">
          <span className="skeleton catalog-card__cover" />
          <span className="skeleton skeleton--line" />
          <span className="skeleton skeleton--line skeleton--short" />
        </div>
      ))}
    </div>
  );
}

function RetryNotice({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <div className="notice notice--error" role="alert">
      <CloudOff size={18} aria-hidden="true" />
      <div className="notice__body">
        <strong>{title}</strong> {message}
      </div>
      <button type="button" className="btn btn--glass btn--sm" onClick={onRetry}>
        Повторить
      </button>
    </div>
  );
}

function PlaylistGrid({ items, onOpen }: { items: SpotifyPlaylist[]; onOpen: (item: SpotifyPlaylist) => void }) {
  return (
    <div className="catalog-grid">
      {items.map((item) => (
        <button key={item.id} type="button" className="catalog-card glass" onClick={() => onOpen(item)}>
          <Cover src={item.coverUrl} title={item.name} rounded="md" className="catalog-card__cover" />
          <span className="catalog-card__title" title={item.name}>
            {item.name}
          </span>
          <span className="catalog-card__meta">
            {item.owner || "Spotify"} · {spotifyTrackCount(item.trackCount)}
          </span>
        </button>
      ))}
    </div>
  );
}

function AlbumGrid({ items, onOpen }: { items: SpotifyAlbum[]; onOpen: (item: SpotifyAlbum) => void }) {
  return (
    <div className="catalog-grid">
      {items.map((item) => (
        <button key={item.id} type="button" className="catalog-card glass" onClick={() => onOpen(item)}>
          <Cover src={item.coverUrl} title={item.name} rounded="md" className="catalog-card__cover" />
          <span className="catalog-card__title" title={item.name}>
            {item.name}
          </span>
          <span className="catalog-card__meta">
            {item.artists}
            {item.releaseDate ? ` · ${item.releaseDate.slice(0, 4)}` : ""}
            {item.totalTracks > 0 ? ` · ${spotifyTrackCount(item.totalTracks)}` : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

function ArtistGrid({ items, onOpen }: { items: SpotifyArtist[]; onOpen: (item: SpotifyArtist) => void }) {
  return (
    <div className="catalog-grid catalog-grid--artists">
      {items.map((item) => (
        <button key={item.id} type="button" className="catalog-card catalog-card--artist glass" onClick={() => onOpen(item)}>
          <Cover src={item.imageUrl} title={item.name} rounded="lg" className="catalog-card__cover catalog-card__cover--round" />
          <span className="catalog-card__title" title={item.name}>
            {item.name}
          </span>
          <span className="catalog-card__meta">{item.genres.length > 0 ? item.genres.slice(0, 3).join(" · ") : "Исполнитель"}</span>
        </button>
      ))}
    </div>
  );
}

interface TracksBlockProps {
  tracks: Track[];
  contextLabel: string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle: string;
  emptyDescription?: string;
  emptyIcon?: ReactNode;
  loadingRows?: number;
  toolbarExtra?: ReactNode;
  note?: string;
}

function TracksBlock({
  tracks,
  contextLabel,
  loading = false,
  error = null,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyIcon,
  loadingRows = 5,
  toolbarExtra,
  note,
}: TracksBlockProps) {
  const downloadTrack = useLibraryStore((s) => s.downloadTrack);
  const downloadingIds = useLibraryStore((s) => s.downloadingIds);
  if (loading) return <SkeletonRows rows={loadingRows} />;
  if (error) {
    return <RetryNotice title="Не удалось загрузить треки." message={error} onRetry={onRetry ?? (() => undefined)} />;
  }
  if (tracks.length === 0) {
    return <EmptyState icon={emptyIcon ?? <Music2 size={28} />} title={emptyTitle} description={emptyDescription} />;
  }
  const showAlbum = tracks.some((track) => track.album.length > 0);
  return (
    <section className="glass-list glass-list--pad">
      <div className="list-toolbar">
        <p className="list-toolbar__count">
          Треков: <strong>{tracks.length}</strong>
        </p>
        {toolbarExtra}
      </div>
      <TrackList
        tracks={tracks}
        contextLabel={contextLabel}
        showAlbum={showAlbum}
        onDownload={(track) => void downloadTrack(track)}
        downloadingIds={downloadingIds}
      />
      {note ? <p className="online-note">{note}</p> : null}
    </section>
  );
}

const SPOTIFY_GROUP_LABELS: Record<SpotifyResultKey, string> = {
  tracks: "Треки",
  artists: "Исполнители",
  albums: "Альбомы",
  playlists: "Плейлисты",
};

interface SearchMoreProps {
  loading: boolean;
  error: string | null;
  exhausted: boolean;
  label: string;
  doneLabel: string;
  onMore: () => void;
}

/** Кнопка «Показать ещё» и состояния догрузки для поиска YouTube/Spotify и подборок. */
function SearchMore({ loading, error, exhausted, label, doneLabel, onMore }: SearchMoreProps) {
  if (error) {
    return (
      <div className="search-more">
        <div className="notice notice--error search-more__notice" role="alert">
          <CloudOff size={18} aria-hidden="true" />
          <div className="notice__body">
            <strong>Не удалось загрузить следующую порцию.</strong> {error}
          </div>
          <button type="button" className="btn btn--glass btn--sm" onClick={onMore}>
            Повторить
          </button>
        </div>
      </div>
    );
  }
  if (exhausted) {
    return (
      <p className="search-more__done" role="status">
        {doneLabel}
      </p>
    );
  }
  return (
    <div className="search-more">
      <button type="button" className="btn btn--glass search-more__btn" onClick={onMore} disabled={loading}>
        {loading ? <Spinner size={16} /> : <ChevronDown size={16} aria-hidden="true" />}
        {loading ? "Загружаем следующую порцию…" : label}
      </button>
    </div>
  );
}

const SPOTIFY_TRACKS_NOTE =
  "Треки с 30-секундным превью звучат прямо в «Michael CLIENT». Для остальных Spotify не отдаёт поток сторонним плеерам — «Michael CLIENT» сначала ищет подходящую версию на YouTube и запускает её через yt-dlp, а если не находит, открывает трек в Spotify. DRM и платные ограничения Spotify не обходятся. Кнопка со стрелкой в строке трека сохраняет песню в офлайн-библиотеку (для Spotify — найденную версию на YouTube).";
const YOUTUBE_TRACKS_NOTE =
  "Ссылки на потоки временные: если трек не запустился, нажмите «Воспроизвести» ещё раз. Кнопка со стрелкой в строке трека скачивает аудио в офлайн-библиотеку. Скачивайте только контент, на который у вас есть права, и соблюдайте правила YouTube.";

export function OnlineView() {
  const info = useAppInfoStore((s) => s.info);
  const toast = useUiStore((s) => s.toast);
  const tauri = isTauriRuntime();
  const ytdlpMissing = info !== null && !info.ytdlpAvailable;

  useEffect(() => {
    void useAppInfoStore.getState().load();
  }, []);

  // -------------------------------------------------------------------------
  // Spotify: статус и подключение
  // -------------------------------------------------------------------------
  const [spotify, setSpotify] = useState<SpotifyStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [spotifyRevision, setSpotifyRevision] = useState(0);
  const [clientId, setClientId] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);
  const [savingClientId, setSavingClientId] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const guideInit = useRef(false);

  const refreshSpotify = useCallback(async () => {
    if (!isTauriRuntime()) {
      setStatusLoading(false);
      return;
    }
    try {
      const status = await invokeCommand<SpotifyStatus>("spotify_status");
      setSpotify(status);
      if (status.clientId) setClientId((prev) => prev || status.clientId || "");
      if (!guideInit.current) {
        guideInit.current = true;
        // Client ID уже сохранён — не заставляем пользователя заново читать инструкцию.
        if (status.clientId) setShowGuide(false);
      }
      setConnectError(null);
    } catch (error) {
      setConnectError(errorMessage(error));
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSpotify();
  }, [refreshSpotify]);

  const openExternalUrl = async (url: string) => {
    if (!tauri) {
      toast("Ссылка откроется в системном браузере в настольном приложении «Michael CLIENT».", "info");
      return;
    }
    try {
      await invokeCommand("open_external", { url });
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const copyRedirect = async (silent = false): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(REDIRECT_URI);
      setCopiedRedirect(true);
      window.setTimeout(() => setCopiedRedirect(false), 2500);
      if (!silent) toast("Redirect URI скопирован — вставьте его в поле Redirect URI в панели Spotify", "success");
      return true;
    } catch {
      if (!silent) toast(`Скопируйте Redirect URI вручную: ${REDIRECT_URI}`, "info");
      return false;
    }
  };

  /** Один клик: копирует Redirect URI и открывает панель Spotify в браузере. */
  const openDashboard = async () => {
    await copyRedirect();
    await openExternalUrl("https://developer.spotify.com/dashboard");
  };

  const clientIdValue = cleanSpotifyClientId(clientId);
  const clientIdInvalid = clientId.trim().length > 0 && !isPlausibleSpotifyClientId(clientIdValue);

  const handlePasteClientId = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = cleanSpotifyClientId(text);
      if (!cleaned) {
        toast("В буфере обмена нет Client ID.", "info");
        return;
      }
      setClientId(cleaned);
      setConnectError(null);
      toast(
        isPlausibleSpotifyClientId(cleaned)
          ? "Client ID вставлен из буфера"
          : "Текст из буфера вставлен — проверьте, что это Client ID",
        isPlausibleSpotifyClientId(cleaned) ? "success" : "info",
      );
    } catch {
      toast("Не удалось прочитать буфер обмена. Вставьте Client ID вручную (Ctrl+V).", "info");
    }
  };

  const handleSaveClientId = async () => {
    const id = clientIdValue;
    if (!isPlausibleSpotifyClientId(id)) {
      setConnectError(
        clientId.trim().length === 0
          ? "Введите Client ID приложения Spotify."
          : "Client ID должен состоять из 16–64 латинских букв, цифр, дефиса или подчёркивания. Скопируйте именно Client ID (не Client Secret).",
      );
      return;
    }
    setSavingClientId(true);
    setConnectError(null);
    try {
      const next = await invokeCommand<SpotifyStatus>("spotify_save_client_id", { clientId: id });
      setSpotify(next);
      setClientId(next.clientId ?? id);
      setShowGuide(false);
      toast("Client ID сохранён — теперь вход занимает один клик", "success");
    } catch (error) {
      setConnectError(errorMessage(error));
    } finally {
      setSavingClientId(false);
    }
  };

  const handleLogin = async () => {
    const id = clientIdValue;
    if (!isPlausibleSpotifyClientId(id)) {
      setConnectError(
        clientId.trim().length === 0
          ? "Введите Client ID приложения Spotify."
          : "Client ID должен состоять из 16–64 латинских букв, цифр, дефиса или подчёркивания. Скопируйте именно Client ID (не Client Secret).",
      );
      return;
    }
    if (!tauri) {
      setConnectError("Вход в Spotify доступен только в настольном приложении.");
      return;
    }
    setLoggingIn(true);
    setConnectError(null);
    try {
      const next = await invokeCommand<SpotifyStatus>("spotify_login", { clientId: id });
      setSpotify(next);
      setSpotifyRevision((value) => value + 1);
      setClientId(next.clientId ?? id);
      setShowGuide(false);
      toast(`Spotify подключён: ${next.displayName ?? "ваш профиль"}`, "success");
    } catch (error) {
      setConnectError(errorMessage(error));
    } finally {
      setLoggingIn(false);
    }
  };

  const handleCancelLogin = () => {
    void invokeCommand("spotify_cancel_login").catch(() => undefined);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setConnectError(null);
    try {
      const next = await invokeCommand<SpotifyStatus>("spotify_logout");
      setSpotify(next);
      setSpotifyRevision((value) => value + 1);
      clearSpotifyData();
      setShowGuide(false);
      toast("Аккаунт Spotify отключён", "info");
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setLoggingOut(false);
    }
  };

  // -------------------------------------------------------------------------
  // Состояние каталога
  // -------------------------------------------------------------------------
  const [tab, setTab] = useState<CatalogTab>("overview");
  const [detail, setDetail] = useState<CatalogDetail | null>(null);
  const detailSeq = useRef(0);

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overviewTop, setOverviewTop] = useState<Track[]>([]);
  const [overviewPlaylists, setOverviewPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [overviewRecent, setOverviewRecent] = useState<Track[]>([]);
  const overviewSeq = useRef(0);

  const [personalSection, setPersonalSection] = useState<PersonalSection>("top");
  const [topRange, setTopRange] = useState<SpotifyRange>("medium_term");
  const [topsTracks, setTopsTracks] = useState<Track[]>([]);
  const [topsPlaylists, setTopsPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [topsLoading, setTopsLoading] = useState(false);
  const [topsError, setTopsError] = useState<string | null>(null);
  const topsSeq = useRef(0);

  const [searchSource, setSearchSource] = useState<SearchSource>("youtube");
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [spotifyFilter, setSpotifyFilter] = useState<SpotifyTypeFilter>("all");
  const [ytDuration, setYtDuration] = useState<DurationFilter>("any");
  const [ytResults, setYtResults] = useState<Track[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);
  const [ytRequested, setYtRequested] = useState(0);
  const [ytExhausted, setYtExhausted] = useState(false);
  const [ytMaxed, setYtMaxed] = useState(false);
  const [ytLoadingMore, setYtLoadingMore] = useState(false);
  const [ytMoreError, setYtMoreError] = useState<string | null>(null);
  const [spResult, setSpResult] = useState<SpotifySearchResult | null>(null);
  const [spLoading, setSpLoading] = useState(false);
  const [spError, setSpError] = useState<string | null>(null);
  const [spOffset, setSpOffset] = useState(0);
  const [spExhausted, setSpExhausted] = useState(false);
  const [spLoadingMore, setSpLoadingMore] = useState(false);
  const [spMoreError, setSpMoreError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>(() => {
    try {
      return parseSearchHistory(window.localStorage.getItem(SEARCH_HISTORY_KEY));
    } catch {
      return [];
    }
  });
  const ytSeq = useRef(0);
  const spSeq = useRef(0);

  const rememberQuery = useCallback((text: string) => {
    setHistory((prev) => {
      const next = addSearchHistory(prev, text);
      try {
        window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // История — необязательная функция: приватный режим или переполненное хранилище не должны ломать поиск.
      }
      return next;
    });
  }, []);

  const clearHistory = () => {
    setHistory([]);
    try {
      window.localStorage.removeItem(SEARCH_HISTORY_KEY);
    } catch {
      // см. rememberQuery
    }
  };

  function clearSpotifyData() {
    overviewSeq.current += 1;
    topsSeq.current += 1;
    spSeq.current += 1;
    setOverviewTop([]);
    setOverviewPlaylists([]);
    setOverviewRecent([]);
    setOverviewLoading(false);
    setOverviewError(null);
    setTopsTracks([]);
    setTopsPlaylists([]);
    setTopsLoading(false);
    setTopsError(null);
    setSpResult(null);
    setSpLoading(false);
    setSpError(null);
    setSpOffset(0);
    setSpExhausted(false);
    setSpLoadingMore(false);
    setSpMoreError(null);
  }

  const loadOverview = useCallback(async () => {
    const seq = ++overviewSeq.current;
    setOverviewLoading(true);
    setOverviewError(null);
    const [top, playlists, recent] = await Promise.allSettled([
      invokeCommand<Track[]>("spotify_top_tracks", { range: "medium_term" }),
      invokeCommand<SpotifyPlaylist[]>("spotify_playlists"),
      invokeCommand<Track[]>("spotify_recently_played"),
    ]);
    if (seq !== overviewSeq.current) return;
    const errors: string[] = [];
    if (top.status === "fulfilled") setOverviewTop(top.value);
    else {
      setOverviewTop([]);
      errors.push(errorMessage(top.reason));
    }
    if (playlists.status === "fulfilled") setOverviewPlaylists(playlists.value);
    else {
      setOverviewPlaylists([]);
      errors.push(errorMessage(playlists.reason));
    }
    if (recent.status === "fulfilled") setOverviewRecent(recent.value);
    else {
      setOverviewRecent([]);
      errors.push(errorMessage(recent.reason));
    }
    setOverviewLoading(false);
    setOverviewError(errors.length > 0 ? errors[0] ?? "Ошибка Spotify" : null);
  }, []);

  const connected = Boolean(spotify?.connected);

  useEffect(() => {
    if (!tauri) return;
    if (connected) {
      void loadOverview();
    } else {
      overviewSeq.current += 1;
      setOverviewTop([]);
      setOverviewPlaylists([]);
      setOverviewRecent([]);
      setOverviewLoading(false);
      setOverviewError(null);
    }
  }, [connected, spotifyRevision, loadOverview, tauri]);

  const loadTops = useCallback(async () => {
    const seq = ++topsSeq.current;
    setTopsLoading(true);
    setTopsError(null);
    setTopsTracks([]);
    setTopsPlaylists([]);
    try {
      if (personalSection === "playlists") {
        const list = await invokeCommand<SpotifyPlaylist[]>("spotify_playlists");
        if (seq !== topsSeq.current) return;
        setTopsPlaylists(list);
      } else {
        let tracks: Track[];
        if (personalSection === "top") {
          tracks = await invokeCommand<Track[]>("spotify_top_tracks", { range: topRange });
        } else if (personalSection === "saved") {
          tracks = await invokeCommand<Track[]>("spotify_saved_tracks");
        } else {
          tracks = await invokeCommand<Track[]>("spotify_recently_played");
        }
        if (seq !== topsSeq.current) return;
        setTopsTracks(tracks);
      }
    } catch (error) {
      if (seq === topsSeq.current) setTopsError(errorMessage(error));
    } finally {
      if (seq === topsSeq.current) setTopsLoading(false);
    }
  }, [personalSection, topRange]);

  useEffect(() => {
    topsSeq.current += 1;
    setTopsTracks([]);
    setTopsPlaylists([]);
    setTopsError(null);
    setTopsLoading(false);
    if (tauri && connected && tab === "tops") {
      void loadTops();
    }
  }, [tauri, connected, spotifyRevision, tab, loadTops]);

  useEffect(() => {
    if (searchSource === "spotify" && spotify !== null && !spotify.connected) {
      setSearchSource("youtube");
      setSpResult(null);
      setSpError(null);
      setSpOffset(0);
      setSpExhausted(false);
      setSpLoadingMore(false);
      setSpMoreError(null);
    }
  }, [searchSource, spotify]);

  // -------------------------------------------------------------------------
  // Действия каталога
  // -------------------------------------------------------------------------
  const openDetail = (request: DetailRequest) => {
    const seq = ++detailSeq.current;
    setDetail({
      ...request,
      tracks: [],
      albums: [],
      loading: true,
      error: null,
      ytRequested: request.kind === "youtube" ? YOUTUBE_SEARCH_PAGE : undefined,
      ytLoadingMore: false,
      ytMoreError: null,
      ytExhausted: false,
      ytMaxed: false,
      spOffset: request.kind === "spotify-genre" ? 0 : undefined,
      spTotals: null,
      spExhausted: false,
      spLoadingMore: false,
      spMoreError: null,
    });
    void (async () => {
      try {
        if (request.kind === "youtube") {
          const found = await invokeCommand<Track[]>("online_search", {
            query: request.id,
            source: "youtube",
            limit: YOUTUBE_SEARCH_PAGE,
          });
          if (seq !== detailSeq.current) return;
          const tracks = dedupeTracks([], found);
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  tracks,
                  loading: false,
                  ytRequested: YOUTUBE_SEARCH_PAGE,
                  ytExhausted: ytExhaustedAfter(YOUTUBE_SEARCH_PAGE, found.length, tracks.length),
                }
              : prev,
          );
        } else if (request.kind === "spotify-playlist") {
          const data = await invokeCommand<SpotifyPlaylistDetail>("spotify_playlist", { playlistId: request.id });
          if (seq !== detailSeq.current) return;
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  title: data.playlist.name || prev.title,
                  subtitle: `${data.playlist.owner || "Spotify"} · ${spotifyTrackCount(data.playlist.trackCount)}`,
                  tracks: data.tracks,
                  loading: false,
                }
              : prev,
          );
        } else if (request.kind === "spotify-album") {
          const data = await invokeCommand<SpotifyAlbumDetail>("spotify_album", { albumId: request.id });
          if (seq !== detailSeq.current) return;
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  title: data.album.name || prev.title,
                  subtitle: `${data.album.artists}${data.album.releaseDate ? ` · ${data.album.releaseDate.slice(0, 4)}` : ""} · ${spotifyTrackCount(data.album.totalTracks)}`,
                  tracks: data.tracks,
                  loading: false,
                }
              : prev,
          );
        } else if (request.kind === "spotify-artist") {
          const data = await invokeCommand<SpotifyArtistDetail>("spotify_artist", { artistId: request.id });
          if (seq !== detailSeq.current) return;
          const genres = data.artist.genres.slice(0, 4).join(" · ");
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  title: data.artist.name || prev.title,
                  subtitle: genres ? `Исполнитель Spotify · ${genres}` : "Исполнитель Spotify",
                  albums: data.albums,
                  loading: false,
                }
              : prev,
          );
        } else {
          const result = await invokeCommand<SpotifySearchResult>("spotify_search", {
            query: spotifyGenreQuery(request.id),
            types: "track,album",
            offset: 0,
          });
          if (seq !== detailSeq.current) return;
          const merged = mergeSpotifySearch(emptySpotifyResult(), result);
          setDetail((prev) =>
            prev
              ? {
                  ...prev,
                  tracks: merged.result.tracks,
                  albums: merged.result.albums,
                  spTotals: merged.result.totals,
                  spOffset: SPOTIFY_SEARCH_PAGE,
                  spExhausted: merged.added === 0,
                  loading: false,
                }
              : prev,
          );
        }
      } catch (error) {
        if (seq !== detailSeq.current) return;
        setDetail((prev) => (prev ? { ...prev, loading: false, error: errorMessage(error) } : prev));
      }
    })();
  };

  const closeDetail = () => {
    detailSeq.current += 1;
    setDetail(null);
  };

  const retryDetail = () => {
    if (!detail) return;
    openDetail({ kind: detail.kind, id: detail.id, title: detail.title, subtitle: detail.subtitle });
  };

  /** Догружает следующую страницу Spotify для жанровой подборки (треки и альбомы). */
  const loadMoreGenre = async () => {
    const current = detail;
    if (
      !current ||
      current.kind !== "spotify-genre" ||
      current.loading ||
      current.spLoadingMore ||
      current.spExhausted
    ) {
      return;
    }
    const seq = detailSeq.current;
    const offset = current.spOffset ?? 0;
    if (!spotifyHasMore(current.spTotals ?? null, offset, "all")) {
      setDetail((prev) => (prev ? { ...prev, spExhausted: true } : prev));
      return;
    }
    setDetail((prev) => (prev ? { ...prev, spLoadingMore: true, spMoreError: null } : prev));
    try {
      const page = await invokeCommand<SpotifySearchResult>("spotify_search", {
        query: spotifyGenreQuery(current.id),
        types: "track,album",
        offset,
      });
      if (seq !== detailSeq.current) return;
      setDetail((prev) => {
        if (!prev) return prev;
        const merged = mergeSpotifySearch(
          { ...emptySpotifyResult(), tracks: prev.tracks, albums: prev.albums },
          page,
        );
        return {
          ...prev,
          tracks: merged.result.tracks,
          albums: merged.result.albums,
          spTotals: merged.result.totals,
          spOffset: offset + SPOTIFY_SEARCH_PAGE,
          spLoadingMore: false,
          spMoreError: null,
          spExhausted: merged.added === 0,
        };
      });
    } catch (error) {
      if (seq !== detailSeq.current) return;
      setDetail((prev) => (prev ? { ...prev, spLoadingMore: false, spMoreError: errorMessage(error) } : prev));
    }
  };

  /** Догружает следующую порцию YouTube-подборки (детальная страница). */
  const loadMoreDetail = async () => {
    const current = detail;
    if (!current || current.kind !== "youtube" || current.loading || current.ytLoadingMore || current.ytExhausted) return;
    const seq = detailSeq.current;
    const requested = ytNextLimit(current.ytRequested ?? YOUTUBE_SEARCH_PAGE);
    if (requested <= (current.ytRequested ?? YOUTUBE_SEARCH_PAGE)) {
      setDetail((prev) => (prev ? { ...prev, ytExhausted: true, ytMaxed: true } : prev));
      return;
    }
    setDetail((prev) => (prev ? { ...prev, ytLoadingMore: true, ytMoreError: null } : prev));
    try {
      const found = await invokeCommand<Track[]>("online_search", {
        query: current.id,
        source: "youtube",
        limit: requested,
      });
      if (seq !== detailSeq.current) return;
      const clean = dedupeTracks([], found);
      const existing = detail?.tracks ?? current.tracks;
      const merged = dedupeTracks(existing, clean);
      const added = merged.length - existing.length;
      const exhausted = ytExhaustedAfter(requested, found.length, added);
      const hitCap = requested >= YOUTUBE_SEARCH_MAX;
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              tracks: dedupeTracks(prev.tracks, clean),
              ytRequested: requested,
              ytLoadingMore: false,
              ytMoreError: null,
              ytExhausted: exhausted || hitCap,
              ytMaxed: hitCap && !exhausted,
            }
          : prev,
      );
    } catch (error) {
      if (seq !== detailSeq.current) return;
      setDetail((prev) => (prev ? { ...prev, ytLoadingMore: false, ytMoreError: errorMessage(error) } : prev));
    }
  };

  const openCollection = (collection: YouTubeCollection) => {
    openDetail({
      kind: "youtube",
      id: collection.query,
      title: collection.title,
      subtitle: `Подборка YouTube · ${collection.subtitle}`,
    });
  };

  const openPlaylist = (playlist: SpotifyPlaylist) => {
    openDetail({
      kind: "spotify-playlist",
      id: playlist.id,
      title: playlist.name,
      subtitle: `${playlist.owner || "Spotify"} · ${spotifyTrackCount(playlist.trackCount)}`,
    });
  };

  const openAlbum = (album: SpotifyAlbum) => {
    openDetail({
      kind: "spotify-album",
      id: album.id,
      title: album.name,
      subtitle: `${album.artists}${album.releaseDate ? ` · ${album.releaseDate.slice(0, 4)}` : ""}`,
    });
  };

  const openArtist = (artist: SpotifyArtist) => {
    openDetail({
      kind: "spotify-artist",
      id: artist.id,
      title: artist.name,
      subtitle: "Исполнитель Spotify",
    });
  };

  const openGenre = (genre: GenreInfo) => {
    if (connected) {
      openDetail({
        kind: "spotify-genre",
        id: genre.tag,
        title: `Жанр: ${genre.name}`,
        subtitle: genre.description,
      });
    } else {
      openDetail({
        kind: "youtube",
        id: genre.ytQuery,
        title: `Жанр: ${genre.name}`,
        subtitle: `Подборка YouTube · ${genre.description}`,
      });
    }
  };

  /** Новый поиск с первой страницы: YouTube — 20 треков, Spotify — по 10 каждого типа. */
  const performSearch = async (rawQuery: string, source: SearchSource, filter: SpotifyTypeFilter) => {
    const text = rawQuery.trim();
    if (!text) return;
    if (source === "spotify" && !connected) {
      toast("Сначала подключите Spotify во вкладке «Обзор»", "info");
      return;
    }
    setSubmitted(text);
    rememberQuery(text);
    if (source === "youtube") {
      const seq = ++ytSeq.current;
      setYtLoading(true);
      setYtError(null);
      setYtResults([]);
      setYtRequested(0);
      setYtExhausted(false);
      setYtMaxed(false);
      setYtLoadingMore(false);
      setYtMoreError(null);
      try {
        const found = await invokeCommand<Track[]>("online_search", {
          query: text,
          source: "youtube",
          limit: YOUTUBE_SEARCH_PAGE,
        });
        if (seq !== ytSeq.current) return;
        const clean = dedupeTracks([], found);
        setYtResults(clean);
        setYtRequested(YOUTUBE_SEARCH_PAGE);
        setYtExhausted(ytExhaustedAfter(YOUTUBE_SEARCH_PAGE, found.length, clean.length));
      } catch (error) {
        if (seq === ytSeq.current) setYtError(errorMessage(error));
      } finally {
        if (seq === ytSeq.current) setYtLoading(false);
      }
    } else {
      const seq = ++spSeq.current;
      setSpLoading(true);
      setSpError(null);
      setSpResult(null);
      setSpOffset(0);
      setSpExhausted(false);
      setSpLoadingMore(false);
      setSpMoreError(null);
      try {
        const found = await invokeCommand<SpotifySearchResult>("spotify_search", {
          query: text,
          types: spotifyTypesParam(filter),
          offset: 0,
        });
        if (seq !== spSeq.current) return;
        const { result, added } = mergeSpotifySearch(emptySpotifyResult(), found);
        setSpResult(result);
        setSpOffset(SPOTIFY_SEARCH_PAGE);
        if (added === 0) setSpExhausted(true);
      } catch (error) {
        if (seq === spSeq.current) setSpError(errorMessage(error));
      } finally {
        if (seq === spSeq.current) setSpLoading(false);
      }
    }
  };

  /** Следующая порция YouTube: запрашиваем больше и доклеиваем только новые треки. */
  const loadMoreYouTube = async () => {
    if (ytLoading || ytLoadingMore || ytExhausted) return;
    const seq = ytSeq.current;
    const previousRequested = ytRequested;
    const requested = ytNextLimit(previousRequested);
    if (requested <= previousRequested) {
      setYtExhausted(true);
      setYtMaxed(true);
      return;
    }
    setYtLoadingMore(true);
    setYtMoreError(null);
    try {
      const found = await invokeCommand<Track[]>("online_search", {
        query: submitted,
        source: "youtube",
        limit: requested,
      });
      if (seq !== ytSeq.current) return;
      const clean = dedupeTracks([], found);
      const merged = dedupeTracks(ytResults, clean);
      const added = merged.length - ytResults.length;
      const exhausted = ytExhaustedAfter(requested, found.length, added);
      const hitCap = requested >= YOUTUBE_SEARCH_MAX;
      setYtResults(merged);
      setYtRequested(requested);
      setYtExhausted(exhausted || hitCap);
      setYtMaxed(hitCap && !exhausted);
    } catch (error) {
      if (seq === ytSeq.current) setYtMoreError(errorMessage(error));
    } finally {
      if (seq === ytSeq.current) setYtLoadingMore(false);
    }
  };

  /** Следующая страница Spotify (offset += 10) с доклейкой и дедупликацией. */
  const loadMoreSpotify = async () => {
    if (spLoading || spLoadingMore || spExhausted || !spResult) return;
    const seq = spSeq.current;
    const offset = spOffset;
    const filter = spotifyFilter;
    setSpLoadingMore(true);
    setSpMoreError(null);
    try {
      const page = await invokeCommand<SpotifySearchResult>("spotify_search", {
        query: submitted,
        types: spotifyTypesParam(filter),
        offset,
      });
      if (seq !== spSeq.current) return;
      const { result, added } = mergeSpotifySearch(spResult, page);
      setSpResult(result);
      setSpOffset(offset + SPOTIFY_SEARCH_PAGE);
      if (added === 0) setSpExhausted(true);
    } catch (error) {
      if (seq === spSeq.current) setSpMoreError(errorMessage(error));
    } finally {
      if (seq === spSeq.current) setSpLoadingMore(false);
    }
  };

  const switchSearchSource = (next: SearchSource) => {
    if (next === searchSource) return;
    if (next === "spotify" && !connected) {
      toast("Подключите Spotify в разделе «Обзор», чтобы искать по его каталогу", "info");
      return;
    }
    setSearchSource(next);
    if (submitted) void performSearch(submitted, next, spotifyFilter);
  };

  const onSubmitSearch = (event: FormEvent) => {
    event.preventDefault();
    void performSearch(query, searchSource, spotifyFilter);
  };

  /** Клик по запросу из истории: подставляет его в поле и сразу ищет. */
  const runHistoryQuery = (text: string) => {
    setQuery(text);
    void performSearch(text, searchSource, spotifyFilter);
  };

  const changeSpotifyFilter = (next: SpotifyTypeFilter) => {
    setSpotifyFilter(next);
    if (submitted && searchSource === "spotify") void performSearch(submitted, "spotify", next);
  };

  // -------------------------------------------------------------------------
  // Рендер: общие блоки
  // -------------------------------------------------------------------------
  const renderSpotifyBar = () => (
    <div className={`spotify-bar glass ${connected ? "is-connected" : ""}`}>
      <div className="spotify-bar__main">
        <span className="spotify-bar__logo" aria-hidden="true">
          <Music2 size={16} />
        </span>
        {statusLoading ? (
          <span className="spotify-bar__text">
            <Spinner size={14} /> Проверяем подключение к Spotify…
          </span>
        ) : connected ? (
          <span className="spotify-bar__text">
            <strong>Spotify подключён</strong>
            <span>
              {" "}
              · {spotify?.displayName ?? "ваш профиль"}
              {spotify?.product ? ` · ${productLabel(spotify.product)}` : ""}
            </span>
          </span>
        ) : (
          <span className="spotify-bar__text">
            <strong>Spotify не подключён</strong>
            <span> · доступны подборки YouTube; для каталога Spotify войдите в аккаунт</span>
          </span>
        )}
      </div>
      <div className="spotify-bar__actions">
        {connected ? (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void handleLogout()} disabled={loggingOut}>
            {loggingOut ? <Spinner size={14} /> : <LogOut size={14} aria-hidden="true" />}
            Отключить
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--glass btn--sm"
            onClick={() => {
              closeDetail();
              setTab("overview");
              setShowGuide(true);
              window.setTimeout(() => {
                document
                  .getElementById("spotify-connect-title")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
                document.getElementById("spotify-client-id")?.focus({ preventScroll: true });
              }, 80);
            }}
          >
            Настроить Spotify
          </button>
        )}
      </div>
    </div>
  );

  const renderConnectCard = () => {
    const savedClientId = Boolean(spotify?.clientId);
    const showIdForm = showGuide || !savedClientId;
    return (
      <section className="spotify-connect glass" aria-labelledby="spotify-connect-title">
        <div className="spotify-connect__head">
          <span className="spotify-connect__icon" aria-hidden="true">
            <Music2 size={24} />
          </span>
          <div>
            <h2 id="spotify-connect-title">Подключите Spotify</h2>
            <p>
              Поиск по каталогу, личные топы за месяц, полгода и год, сохранённые треки, недавняя история, ваши
              плейлисты и жанровые подборки. Вход — через официальный OAuth PKCE с вашим собственным Client ID: секрет
              приложения не требуется и нигде не хранится.
            </p>
          </div>
        </div>

        {!tauri ? (
          <div className="notice notice--warning" role="status">
            <TriangleAlert size={18} aria-hidden="true" />
            <div>Подключение Spotify работает только в настольном приложении «Michael CLIENT».</div>
          </div>
        ) : loggingIn ? (
          <div className="spotify-connect__waiting" role="status">
            <Spinner size={20} />
            <div>
              <strong>Ожидаем подтверждение в браузере…</strong>
              <p>
                Откройте вкладку Spotify, которая появилась в браузере по умолчанию, и разрешите доступ. После этого
                каталог обновится автоматически. Ожидание длится до трёх минут.
              </p>
            </div>
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleCancelLogin}>
              Отменить вход
            </button>
          </div>
        ) : (
          <>
            {savedClientId && !showGuide ? (
              <div className="spotify-quick" role="group" aria-label="Быстрый вход в Spotify">
                <div className="spotify-quick__text">
                  <strong>Client ID уже сохранён</strong>
                  <span>
                    Осталось нажать «Войти через Spotify» — браузер откроется сам, а каталог появится сразу после
                    подтверждения.
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void handleLogin()}
                  disabled={loggingIn || !isPlausibleSpotifyClientId(clientIdValue)}
                >
                  <LogIn size={16} aria-hidden="true" />
                  Войти через Spotify
                </button>
              </div>
            ) : null}

            <div className="spotify-guide-toggle-row">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-expanded={showGuide}
                onClick={() => setShowGuide((value) => !value)}
              >
                {showGuide ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                {showGuide
                  ? "Свернуть инструкцию"
                  : savedClientId
                    ? "Изменить Client ID или пересоздать приложение"
                    : "Как получить Client ID?"}
              </button>
              <span className="spotify-guide-toggle-row__hint">
                {savedClientId && !showGuide
                  ? "Официальный вход Spotify OAuth PKCE · Client Secret не нужен"
                  : "Один раз настройте приложение — дальше вход в один клик"}
              </span>
            </div>

            {showGuide ? (
              <div className="spotify-guide">
                <div className="spotify-guide__actions">
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => void openDashboard()}>
                    <ExternalLink size={15} aria-hidden="true" />
                    Открыть панель Spotify
                  </button>
                  <span className="settings-hint">
                    Redirect URI <code className="code-inline">{REDIRECT_URI}</code> скопируется в буфер автоматически —
                    вставьте его в поле <strong>Redirect URI</strong> при создании приложения.
                  </span>
                </div>
                <ol className="spotify-steps">
                  <li>
                    <strong>Создайте приложение.</strong> В открывшейся панели Spotify нажмите <em>Create app</em>,
                    укажите любое название и в поле <strong>Redirect URI</strong> вставьте{" "}
                    <code className="code-inline">{REDIRECT_URI}</code>{" "}
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copyRedirect()}>
                      {copiedRedirect ? <Check size={14} aria-hidden="true" /> : <Clipboard size={14} aria-hidden="true" />}
                      {copiedRedirect ? "Скопировано" : "Копировать"}
                    </button>
                    <span className="spotify-steps__note">
                      Адрес <code>127.0.0.1</code> и путь <code>/callback</code> обязательны. «Michael CLIENT» сначала пробует
                      порт 8000 (адрес совпадёт посимвольно), а если он занят — любой свободный порт: для loopback в
                      PKCE Spotify разрешает произвольный порт при том же пути.
                    </span>
                  </li>
                  <li>
                    <strong>Скопируйте Client ID.</strong> Откройте созданное приложение → <em>Settings</em> →{" "}
                    <strong>Client ID</strong>. Client Secret не нужен — не копируйте его.
                  </li>
                  <li>
                    <strong>Войдите в «Michael CLIENT».</strong> Вставьте Client ID в поле ниже и нажмите «Войти через Spotify».
                    Если приложение в режиме Development, заранее добавьте свой аккаунт в{" "}
                    <em>User Management</em> панели Spotify — иначе Spotify не пустит в приложение.
                  </li>
                </ol>
              </div>
            ) : null}

            {showIdForm ? (
              <div className="field spotify-connect__form">
                <label htmlFor="spotify-client-id">Client ID вашего приложения Spotify</label>
                <div className="inline-field spotify-connect__fields">
                  <input
                    id="spotify-client-id"
                    type="text"
                    className="input input--mono"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    onPaste={(event) => {
                      const pasted = event.clipboardData.getData("text");
                      const cleaned = cleanSpotifyClientId(pasted);
                      if (cleaned && cleaned !== pasted.trim()) {
                        event.preventDefault();
                        setClientId(cleaned);
                        setConnectError(null);
                      }
                    }}
                    placeholder="Вставьте Client ID (обычно 32 символа)"
                    maxLength={128}
                    spellCheck={false}
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    disabled={loggingIn}
                    aria-invalid={clientIdInvalid}
                    aria-describedby={clientIdInvalid ? "spotify-client-id-error" : undefined}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        if (isPlausibleSpotifyClientId(clientIdValue)) void handleLogin();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn--glass btn--sm"
                    onClick={() => void handlePasteClientId()}
                    disabled={loggingIn}
                    title="Вставить Client ID из буфера обмена"
                  >
                    <ClipboardPaste size={15} aria-hidden="true" />
                    Вставить
                  </button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => void handleLogin()}
                    disabled={loggingIn || !isPlausibleSpotifyClientId(clientIdValue)}
                  >
                    <LogIn size={16} aria-hidden="true" />
                    Войти через Spotify
                  </button>
                  <button
                    type="button"
                    className="btn btn--glass btn--sm"
                    onClick={() => void handleSaveClientId()}
                    disabled={savingClientId || !isPlausibleSpotifyClientId(clientIdValue)}
                    title="Запомнить Client ID, чтобы входить в один клик"
                  >
                    {savingClientId ? <Spinner size={14} /> : null}
                    Сохранить ID
                  </button>
                </div>
                {clientIdInvalid ? (
                  <p id="spotify-client-id-error" className="settings-hint settings-hint--warn" role="alert">
                    Client ID состоит из 16–64 латинских букв, цифр, дефиса или подчёркивания (обычно 32 шестнадцатеричных
                    символа). Проверьте, что скопирован именно Client ID, а не Client Secret.
                  </p>
                ) : null}
                <div className="spotify-connect__account">
                  <span>Нет аккаунта Spotify?</span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => void openExternalUrl("https://www.spotify.com/signup")}
                  >
                    Зарегистрироваться
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => void openExternalUrl("https://accounts.spotify.com/login")}
                  >
                    Войти на spotify.com
                  </button>
                </div>
                <p className="settings-hint">
                  Приложению нужны права на чтение профиля, топов, сохранённых треков, истории и плейлистов. «Michael CLIENT»
                  использует официальный Spotify Web API и не обходит DRM, платные ограничения и подписку. Треки без
                  превью сначала ищутся на YouTube, а если версия не найдена — открываются в Spotify.
                </p>
              </div>
            ) : null}
          </>
        )}

        {connectError ? (
          <div className="notice notice--error" role="alert">
            <CloudOff size={18} aria-hidden="true" />
            <div className="notice__body">
              <strong>Spotify:</strong> {connectError}
            </div>
          </div>
        ) : null}
      </section>
    );
  };

  const renderYouTubeCollections = () => (
    <section className="home-section">
      <SectionHeading
        title="Подборки YouTube"
        subtitle="Тематические подборки по поисковым запросам YouTube — это не официальные чарты. Выберите настроение — «Michael CLIENT» найдёт треки и запустит поток через yt-dlp."
      />
      <div className="collection-grid">
        {YOUTUBE_COLLECTIONS.map((collection) => (
          <button
            key={collection.id}
            type="button"
            className={`collection-card collection-card--${collection.tone}`}
            onClick={() => openCollection(collection)}
          >
            <span className="collection-card__badge">
              <Play size={11} fill="currentColor" aria-hidden="true" /> YouTube
            </span>
            <span className="collection-card__icon" aria-hidden="true">
              <Sparkles size={20} />
            </span>
            <span className="collection-card__title">{collection.title}</span>
            <span className="collection-card__subtitle">{collection.subtitle}</span>
          </button>
        ))}
      </div>
    </section>
  );

  // -------------------------------------------------------------------------
  // Рендер: вкладки
  // -------------------------------------------------------------------------
  const renderOverview = () => (
    <div className="catalog-pane">
      {!connected && !statusLoading ? renderConnectCard() : null}
      {connected ? (
        <>
          {overviewError ? (
            <RetryNotice title="Часть данных Spotify не загрузилась." message={overviewError} onRetry={() => void loadOverview()} />
          ) : null}
          <section className="home-section">
            <SectionHeading
              title="Ваши топ-треки Spotify"
              subtitle="За последние полгода — по данным Spotify"
              actions={
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setTab("tops")}>
                  Все топы
                </button>
              }
            />
            <TracksBlock
              tracks={overviewTop.slice(0, 5)}
              contextLabel="Spotify: топ треков за 6 месяцев"
              loading={overviewLoading}
              emptyTitle="Spotify пока не вернул топ треков"
              emptyDescription="Послушайте больше музыки в Spotify — статистика появится позже."
              emptyIcon={<Sparkles size={28} />}
              loadingRows={3}
              note={SPOTIFY_TRACKS_NOTE}
            />
          </section>

          <section className="home-section">
            <SectionHeading
              title="Ваши плейлисты"
              subtitle="Собственные плейлисты из вашего аккаунта Spotify"
              actions={
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setPersonalSection("playlists");
                    setTab("tops");
                  }}
                >
                  Все плейлисты
                </button>
              }
            />
            {overviewLoading ? (
              <SkeletonCards count={4} />
            ) : overviewPlaylists.length > 0 ? (
              <PlaylistGrid items={overviewPlaylists.slice(0, 6)} onOpen={openPlaylist} />
            ) : (
              <EmptyState
                icon={<ListMusic size={28} />}
                title="Плейлистов пока нет"
                description="Создайте плейлист в Spotify — он появится здесь, и его треки можно будет открыть в «Michael CLIENT»."
              />
            )}
          </section>

          <section className="home-section">
            <SectionHeading
              title="Недавно прослушанные в Spotify"
              subtitle="Последние треки из истории аккаунта"
              actions={
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setPersonalSection("recent");
                    setTab("tops");
                  }}
                >
                  Вся история
                </button>
              }
            />
            <TracksBlock
              tracks={overviewRecent.slice(0, 5)}
              contextLabel="Spotify: недавно прослушанные"
              loading={overviewLoading}
              emptyTitle="История прослушиваний пуста"
              emptyDescription="Послушайте что-нибудь в Spotify, и треки появятся здесь."
              emptyIcon={<History size={28} />}
              loadingRows={3}
              note={SPOTIFY_TRACKS_NOTE}
            />
          </section>
        </>
      ) : null}
      {renderYouTubeCollections()}
    </div>
  );

  const personalEmpty: Record<PersonalSection, { title: string; description: string }> = {
    top: {
      title: "Spotify пока не вернул топ треков",
      description: "Послушайте больше музыки в Spotify — статистика за выбранный период появится позже.",
    },
    saved: {
      title: "Сохранённых треков нет",
      description: "Добавляйте треки в «Медиатеку» Spotify, и они появятся в этом списке.",
    },
    recent: {
      title: "История прослушиваний пуста",
      description: "Послушайте что-нибудь в Spotify, и недавние треки появятся здесь.",
    },
    playlists: {
      title: "Плейлистов пока нет",
      description: "Создайте плейлист в Spotify — он появится здесь, и его треки можно будет открыть.",
    },
  };

  const renderTops = () => {
    if (!connected) {
      return (
        <div className="glass-list glass-list--pad">
          <EmptyState
            icon={<Sparkles size={28} />}
            title="Личные топы доступны после входа в Spotify"
            description="«Michael CLIENT» покажет ваши самые прослушиваемые треки за 4 недели, 6 месяцев и год, сохранённую музыку, недавнюю историю и ваши плейлисты. Пока можно слушать тематические подборки YouTube."
            action={
              <button type="button" className="btn btn--primary btn--sm" onClick={() => setTab("overview")}>
                Подключить Spotify
              </button>
            }
          />
        </div>
      );
    }
    const activeSection = PERSONAL_SECTIONS.find((item) => item.id === personalSection);
    const sectionLabel = activeSection?.label ?? "Топ треков";
    const rangeLabel = SPOTIFY_RANGES.find((item) => item.id === topRange)?.label ?? "";
    const contextLabel =
      personalSection === "top"
        ? `Spotify: топ треков за ${rangeLabel.toLowerCase()}`
        : `Spotify: ${sectionLabel.toLowerCase()}`;
    return (
      <div className="catalog-pane">
        <div className="tops-controls glass">
          <div className="segmented segmented--compact" role="tablist" aria-label="Личные разделы Spotify">
            {PERSONAL_SECTIONS.map((section) => (
              <button
                key={section.id}
                type="button"
                role="tab"
                aria-selected={personalSection === section.id}
                className={`segmented__item ${personalSection === section.id ? "is-active" : ""}`}
                onClick={() => setPersonalSection(section.id)}
              >
                <span>{section.label}</span>
              </button>
            ))}
          </div>
          {personalSection === "top" ? (
            <div className="tops-controls__range">
              <span className="tops-controls__label">Период:</span>
              <div className="segmented" role="radiogroup" aria-label="Период топа Spotify">
                {SPOTIFY_RANGES.map((range) => (
                  <button
                    key={range.id}
                    type="button"
                    role="radio"
                    aria-checked={topRange === range.id}
                    className={`segmented__item ${topRange === range.id ? "is-active" : ""}`}
                    onClick={() => setTopRange(range.id)}
                    title={range.hint}
                  >
                    <span>{range.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {personalSection === "playlists" ? (
          topsLoading ? (
            <SkeletonCards count={6} />
          ) : topsError ? (
            <RetryNotice title="Не удалось загрузить плейлисты Spotify." message={topsError} onRetry={() => void loadTops()} />
          ) : topsPlaylists.length > 0 ? (
            <section className="home-section">
              <SectionHeading
                title="Ваши плейлисты"
                subtitle="Нажмите на плейлист, чтобы открыть его треки. Spotify отдаёт треки только собственных плейлистов пользователя."
              />
              <PlaylistGrid items={topsPlaylists} onOpen={openPlaylist} />
            </section>
          ) : (
            <EmptyState
              icon={<ListMusic size={28} />}
              title={personalEmpty.playlists.title}
              description={personalEmpty.playlists.description}
            />
          )
        ) : (
          <section className="home-section">
            <SectionHeading
              title={personalSection === "top" ? `Топ треков · ${rangeLabel}` : sectionLabel}
              subtitle={
                personalSection === "top"
                  ? SPOTIFY_RANGES.find((item) => item.id === topRange)?.hint
                  : "Данные загружаются из вашего аккаунта Spotify"
              }
            />
            <TracksBlock
              tracks={topsTracks}
              contextLabel={contextLabel}
              loading={topsLoading}
              error={topsError}
              onRetry={() => void loadTops()}
              emptyTitle={personalEmpty[personalSection].title}
              emptyDescription={personalEmpty[personalSection].description}
              emptyIcon={personalSection === "saved" ? <Heart size={28} /> : personalSection === "recent" ? <History size={28} /> : <Sparkles size={28} />}
              note={SPOTIFY_TRACKS_NOTE}
            />
          </section>
        )}
      </div>
    );
  };

  const renderGenres = () => (
    <div className="catalog-pane">
      <SectionHeading
        title="Жанры"
        subtitle={
          connected
            ? "Карточка открывает треки и альбомы из каталога Spotify по выбранному жанру."
            : "Spotify не подключён — карточки откроют тематические подборки YouTube. Подключите Spotify в разделе «Обзор», чтобы смотреть жанры в каталоге."
        }
      />
      <div className="genre-grid">
        {GENRES.map((genre) => (
          <button
            key={genre.id}
            type="button"
            className={`genre-card genre-card--${genre.tone}`}
            onClick={() => openGenre(genre)}
          >
            <span className="genre-card__source">
              {connected ? (
                <>
                  <Music2 size={12} aria-hidden="true" /> Spotify
                </>
              ) : (
                <>
                  <Play size={11} fill="currentColor" aria-hidden="true" /> YouTube
                </>
              )}
            </span>
            <span className="genre-card__title">{genre.name}</span>
            <span className="genre-card__desc">{genre.description}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const hasSpotifyResults = Boolean(
    spResult &&
      (spResult.tracks.length > 0 ||
        spResult.albums.length > 0 ||
        spResult.artists.length > 0 ||
        spResult.playlists.length > 0),
  );

  const renderSearch = () => {
    const shownYt = filterTracksByDuration(ytResults, ytDuration);
    const durationLabel = DURATION_FILTERS.find((item) => item.id === ytDuration)?.label ?? "";
    const ytFilterActive = ytDuration !== "any";
    const spTotals: SpotifySearchTotals | null = spResult?.totals ?? null;
    const spCanLoadMore = Boolean(spResult) && !spExhausted && spotifyHasMore(spTotals, spOffset, spotifyFilter);
    const spCapped =
      Boolean(spResult) && spOffset >= SPOTIFY_SEARCH_MAX_RESULTS && spotifyLimitReached(spTotals, spotifyFilter);
    const spDoneLabel = spCapped
      ? `Spotify отдаёт не больше ${formatCount(SPOTIFY_SEARCH_MAX_RESULTS)} результатов каждого типа на один запрос. Пролистаны все доступные ${formatCount(SPOTIFY_SEARCH_MAX_RESULTS)} — уточните запрос, чтобы увидеть остальные совпадения.`
      : "Это все результаты, которые нашёл Spotify.";
    const ytDoneLabel = ytMaxed
      ? `Показаны первые ${YOUTUBE_SEARCH_MAX} результатов — это максимум для одного запроса в «Michael CLIENT». Уточните запрос, чтобы найти остальное.`
      : "Это все результаты, которые удалось найти на YouTube.";
    const spLoadedCounts: Record<SpotifyResultKey, number> = spResult
      ? {
          tracks: spResult.tracks.length,
          artists: spResult.artists.length,
          albums: spResult.albums.length,
          playlists: spResult.playlists.length,
        }
      : { tracks: 0, artists: 0, albums: 0, playlists: 0 };
    const spGroupTitle = (key: SpotifyResultKey) => {
      const loaded = spLoadedCounts[key];
      const total = spTotals?.[key] ?? loaded;
      return total > loaded
        ? `${SPOTIFY_GROUP_LABELS[key]} · показано ${formatCount(loaded)} из ${formatCount(total)}`
        : `${SPOTIFY_GROUP_LABELS[key]} · ${formatCount(loaded)}`;
    };

    return (
    <div className="catalog-pane">
      <div className="online-controls glass">
        <div className="segmented" role="tablist" aria-label="Источник поиска">
          <button
            type="button"
            role="tab"
            aria-selected={searchSource === "youtube"}
            className={`segmented__item ${searchSource === "youtube" ? "is-active" : ""}`}
            onClick={() => switchSearchSource("youtube")}
          >
            <span>
              <span className="source-dot source-dot--youtube" aria-hidden="true" />
              YouTube
            </span>
            <small>Видео и треки — воспроизведение через yt-dlp</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={searchSource === "spotify"}
            aria-disabled={!connected}
            className={`segmented__item ${searchSource === "spotify" ? "is-active" : ""} ${!connected ? "is-disabled" : ""}`}
            onClick={() => switchSearchSource("spotify")}
          >
            <span>
              <span className="source-dot source-dot--spotify" aria-hidden="true" />
              Spotify
            </span>
            <small>{connected ? "Треки, альбомы, исполнители и плейлисты" : "Нужно подключение во вкладке «Обзор»"}</small>
          </button>
        </div>

        <form className="online-form" onSubmit={onSubmitSearch}>
          <div className="search-field search-field--inline">
            <Search size={19} className="search-field__icon" aria-hidden="true" />
            <input
              type="search"
              className="search-field__input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                searchSource === "youtube"
                  ? "Трек, исполнитель, жанр, язык или настроение…"
                  : "Трек, исполнитель, альбом или плейлист в Spotify…"
              }
              aria-label="Поисковый запрос по каталогу"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
            />
            <button
              type="submit"
              className="btn btn--primary btn--sm online-form__submit"
              disabled={(searchSource === "youtube" ? ytLoading : spLoading) || !query.trim()}
            >
              {searchSource === "youtube" ? (ytLoading ? <Spinner size={16} /> : <Search size={16} aria-hidden="true" />) : spLoading ? <Spinner size={16} /> : <Search size={16} aria-hidden="true" />}
              Найти
            </button>
          </div>

          {searchSource === "youtube" ? (
            <div className="online-form__limits" role="group" aria-label="Фильтр результатов YouTube по длительности">
              <span>Длительность:</span>
              {DURATION_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`pill ${ytDuration === item.id ? "is-active" : ""}`}
                  onClick={() => setYtDuration(item.id)}
                  aria-pressed={ytDuration === item.id}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="online-form__limits" role="group" aria-label="Тип результатов Spotify">
              <span>Показывать:</span>
              {SPOTIFY_TYPE_FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  className={`pill ${spotifyFilter === filter.id ? "is-active" : ""}`}
                  onClick={() => changeSpotifyFilter(filter.id)}
                  aria-pressed={spotifyFilter === filter.id}
                >
                  {filter.label}
                </button>
              ))}
            </div>
          )}
        </form>

        {history.length > 0 ? (
          <div className="search-history" aria-label="Недавние запросы">
            <span className="search-history__label">
              <Clock size={13} aria-hidden="true" />
              Недавние:
            </span>
            <div className="search-history__chips">
              {history.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="pill search-history__chip"
                  onClick={() => runHistoryQuery(item)}
                  title={`Найти: ${item}`}
                >
                  {item}
                </button>
              ))}
            </div>
            <button type="button" className="search-history__clear" onClick={clearHistory}>
              Очистить
            </button>
          </div>
        ) : null}
      </div>

      {searchSource === "spotify" && !connected ? (
        <div className="notice notice--warning" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <div className="notice__body">
            <strong>Spotify не подключён.</strong> Поиск по каталогу Spotify станет доступен после входа в аккаунт.
          </div>
          <button type="button" className="btn btn--glass btn--sm" onClick={() => setTab("overview")}>
            Подключить
          </button>
        </div>
      ) : null}

      {searchSource === "youtube" ? (
        ytLoading ? (
          <SkeletonRows rows={6} />
        ) : ytError ? (
          <RetryNotice
            title="Поиск на YouTube не удался."
            message={ytError}
            onRetry={() => void performSearch(submitted || query, "youtube", spotifyFilter)}
          />
        ) : ytResults.length > 0 ? (
          <>
            <div className="search-summary" role="status">
              <span className="search-summary__source">
                <span className="source-dot source-dot--youtube" aria-hidden="true" />
                YouTube · «{submitted}»
              </span>
              <span className="search-summary__stat">
                Загружено: <strong>{formatCount(ytResults.length)}</strong>
              </span>
              {ytFilterActive ? (
                <span className="search-summary__stat">
                  «{durationLabel}»: <strong>{formatCount(shownYt.length)}</strong>
                </span>
              ) : null}
              <span className="search-summary__hint">
                {ytExhausted
                  ? ytMaxed
                    ? "Достигнут предел одного запроса"
                    : "Выдача YouTube закончилась"
                  : "YouTube не сообщает общее число совпадений — загружайте следующие порции"}
              </span>
            </div>
            {shownYt.length > 0 ? (
              <TracksBlock
                tracks={shownYt}
                contextLabel={`YouTube: ${submitted}`}
                emptyTitle="Ничего не найдено"
                toolbarExtra={
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => player.playTracks(shownYt, 0, `YouTube: ${submitted}`)}
                  >
                    <Play size={15} fill="currentColor" aria-hidden="true" />
                    Слушать всё
                  </button>
                }
                note={YOUTUBE_TRACKS_NOTE}
              />
            ) : (
              <EmptyState
                icon={<Globe size={28} />}
                title="Среди загруженных треков нет подходящих по длительности"
                description="Снимите фильтр по длительности или загрузите следующую порцию результатов."
              />
            )}
            <SearchMore
              loading={ytLoadingMore}
              error={ytMoreError}
              exhausted={ytExhausted}
              label={`Показать ещё ${YOUTUBE_SEARCH_PAGE}`}
              doneLabel={ytDoneLabel}
              onMore={() => void loadMoreYouTube()}
            />
          </>
        ) : submitted ? (
          <EmptyState
            icon={<Globe size={28} />}
            title={`По запросу «${submitted}» ничего не найдено`}
            description="Попробуйте изменить формулировку, уменьшить количество слов или переключиться на поиск по Spotify."
          />
        ) : (
          <HomeMusicCatalog />
        )
      ) : spLoading ? (
        <SkeletonRows rows={6} />
      ) : spError ? (
        <RetryNotice
          title="Поиск по Spotify не удался."
          message={spError}
          onRetry={() => void performSearch(submitted || query, "spotify", spotifyFilter)}
        />
      ) : spResult && hasSpotifyResults ? (
        <>
          <div className="search-summary" role="status">
            <span className="search-summary__source">
              <span className="source-dot source-dot--spotify" aria-hidden="true" />
              Spotify · «{submitted}»
            </span>
            {spotifyResultKeys(spotifyFilter).map((key) => {
              const loaded = spLoadedCounts[key];
              const total = spTotals?.[key] ?? 0;
              if (total === 0 && loaded === 0) return null;
              return (
                <span key={key} className="search-summary__stat">
                  {SPOTIFY_GROUP_LABELS[key]}: <strong>{formatCount(loaded)}</strong>
                  {total > loaded ? ` из ${formatCount(total)}` : ""}
                </span>
              );
            })}
            <span className="search-summary__hint">
              Spotify отдаёт до {SPOTIFY_SEARCH_PAGE} результатов каждого типа за запрос
            </span>
          </div>
          <div className="catalog-results">
            {spResult.tracks.length > 0 ? (
              <section className="catalog-result-group">
                <h3 className="catalog-result-group__title">{spGroupTitle("tracks")}</h3>
                <TracksBlock
                  tracks={spResult.tracks}
                  contextLabel={`Spotify: ${submitted}`}
                  emptyTitle="Треков не найдено"
                  note={SPOTIFY_TRACKS_NOTE}
                />
              </section>
            ) : null}
            {spResult.albums.length > 0 ? (
              <section className="catalog-result-group">
                <h3 className="catalog-result-group__title">{spGroupTitle("albums")}</h3>
                <AlbumGrid items={spResult.albums} onOpen={openAlbum} />
              </section>
            ) : null}
            {spResult.artists.length > 0 ? (
              <section className="catalog-result-group">
                <h3 className="catalog-result-group__title">{spGroupTitle("artists")}</h3>
                <ArtistGrid items={spResult.artists} onOpen={openArtist} />
              </section>
            ) : null}
            {spResult.playlists.length > 0 ? (
              <section className="catalog-result-group">
                <h3 className="catalog-result-group__title">{spGroupTitle("playlists")}</h3>
                <PlaylistGrid items={spResult.playlists} onOpen={openPlaylist} />
              </section>
            ) : null}
          </div>
          <SearchMore
            loading={spLoadingMore}
            error={spMoreError}
            exhausted={!spCanLoadMore}
            label={`Показать ещё ${SPOTIFY_SEARCH_PAGE}`}
            doneLabel={spDoneLabel}
            onMore={() => void loadMoreSpotify()}
          />
        </>
      ) : submitted ? (
        <EmptyState
          icon={<Music2 size={28} />}
          title={`По запросу «${submitted}» в Spotify ничего не найдено`}
          description="Проверьте раскладку и формулировку, выберите другой тип результатов или поищите на YouTube."
        />
      ) : (
        <EmptyState
          icon={<Music2 size={28} />}
          title="Поиск по каталогу Spotify"
          description="Найдите трек, альбом, исполнителя или плейлист. Spotify отдаёт результаты по 10 за запрос — «Показать ещё» догружает следующую страницу. Треки с превью звучат 30 секунд, для остальных «Michael CLIENT» ищет версию на YouTube или открывает трек в Spotify."
        />
      )}
    </div>
    );
  };

  // -------------------------------------------------------------------------
  // Рендер: детальная страница подборки / альбома / исполнителя / плейлиста
  // -------------------------------------------------------------------------
  const renderDetail = () => {
    if (!detail) return null;
    const eyebrow =
      detail.kind === "youtube"
        ? "Подборка YouTube"
        : detail.kind === "spotify-playlist"
          ? "Плейлист Spotify"
          : detail.kind === "spotify-album"
            ? "Альбом Spotify"
            : detail.kind === "spotify-artist"
              ? "Исполнитель Spotify"
              : "Жанр · Spotify";
    const spotifyOpenUrl =
      detail.kind === "spotify-playlist"
        ? `https://open.spotify.com/playlist/${detail.id}`
        : detail.kind === "spotify-album"
          ? `https://open.spotify.com/album/${detail.id}`
          : detail.kind === "spotify-artist"
            ? `https://open.spotify.com/artist/${detail.id}`
            : null;
    const note = detail.kind === "youtube" ? YOUTUBE_TRACKS_NOTE : SPOTIFY_TRACKS_NOTE;
    const contextLabel =
      detail.kind === "youtube" ? `YouTube: ${detail.title}` : `Spotify: ${detail.title}`;

    return (
      <div className="catalog-pane catalog-detail">
        <div className="catalog-detail__bar">
          <button type="button" className="btn btn--glass btn--sm" onClick={closeDetail}>
            <ArrowLeft size={15} aria-hidden="true" />
            Назад к каталогу
          </button>
          {spotifyOpenUrl ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void openExternalUrl(spotifyOpenUrl)}>
              <ExternalLink size={14} aria-hidden="true" />
              Открыть в Spotify
            </button>
          ) : null}
        </div>

        <header className="catalog-detail__head">
          <p className="view-eyebrow">{eyebrow}</p>
          <h1 className="view-title">{detail.title}</h1>
          <p className="view-subtitle">{detail.subtitle}</p>
        </header>

        {detail.loading ? (
          <SkeletonRows rows={6} />
        ) : detail.error ? (
          <RetryNotice title="Не удалось загрузить содержимое." message={detail.error} onRetry={retryDetail} />
        ) : detail.kind === "spotify-artist" ? (
          detail.albums.length > 0 ? (
            <section className="home-section">
              <SectionHeading
                title={`Альбомы и синглы${detail.albums.length > 0 ? ` · ${formatCount(detail.albums.length)}` : ""}`}
                subtitle="Spotify Web API больше не отдаёт список популярных треков исполнителя, поэтому здесь собраны его релизы."
              />
              <AlbumGrid items={detail.albums} onOpen={openAlbum} />
            </section>
          ) : (
            <EmptyState
              icon={<Music2 size={28} />}
              title="У исполнителя пока нет доступных релизов"
              description="Попробуйте открыть профиль исполнителя в Spotify."
            />
          )
        ) : detail.kind === "spotify-genre" ? (
          detail.tracks.length === 0 && detail.albums.length === 0 ? (
            <EmptyState
              icon={<Music2 size={28} />}
              title="В этом жанре ничего не нашлось"
              description="Попробуйте другой жанр или поищите исполнителя по имени."
            />
          ) : (
            <>
              {detail.tracks.length > 0 ? (
                <section className="home-section">
                  <SectionHeading
                    title={`Треки · показано ${formatCount(detail.tracks.length)}${(detail.spTotals?.tracks ?? 0) > detail.tracks.length ? ` из ${formatCount(detail.spTotals?.tracks ?? 0)}` : ""}`}
                    subtitle={`Поиск Spotify по запросу ${spotifyGenreQuery(detail.id)}`}
                  />
                  <TracksBlock
                    tracks={detail.tracks}
                    contextLabel={contextLabel}
                    emptyTitle="Треков не найдено"
                    note={note}
                  />
                </section>
              ) : null}
              {detail.albums.length > 0 ? (
                <section className="home-section">
                  <SectionHeading
                    title={`Альбомы · показано ${formatCount(detail.albums.length)}${(detail.spTotals?.albums ?? 0) > detail.albums.length ? ` из ${formatCount(detail.spTotals?.albums ?? 0)}` : ""}`}
                    subtitle="Релизы, найденные по жанру"
                  />
                  <AlbumGrid items={detail.albums} onOpen={openAlbum} />
                </section>
              ) : null}
              <SearchMore
                loading={Boolean(detail.spLoadingMore)}
                error={detail.spMoreError ?? null}
                exhausted={!spotifyHasMore(detail.spTotals ?? null, detail.spOffset ?? 0, "all") || Boolean(detail.spExhausted)}
                label={`Показать ещё ${SPOTIFY_SEARCH_PAGE}`}
                doneLabel={
                  detail.spOffset !== undefined &&
                  detail.spOffset >= SPOTIFY_SEARCH_MAX_RESULTS &&
                  spotifyLimitReached(detail.spTotals ?? null, "all")
                    ? `Spotify отдаёт не больше ${formatCount(SPOTIFY_SEARCH_MAX_RESULTS)} результатов каждого типа на один запрос. Пролистаны все доступные ${formatCount(SPOTIFY_SEARCH_MAX_RESULTS)} — уточните запрос, чтобы увидеть остальные совпадения.`
                    : "Это все результаты, которые нашёл Spotify по этому жанру."
                }
                onMore={() => void loadMoreGenre()}
              />
            </>
          )
        ) : detail.tracks.length === 0 ? (
          <EmptyState
            icon={<Music2 size={28} />}
            title={detail.kind === "spotify-playlist" ? "В плейлисте нет доступных треков" : "Треки не найдены"}
            description={
              detail.kind === "spotify-playlist"
                ? "Spotify не вернул треки этого плейлиста: он пуст, либо доступ к содержимому чужих и редакционных подборок ограничен. Откройте плейлист в Spotify или воспользуйтесь поиском."
                : "Попробуйте выбрать другую подборку или воспользоваться поиском."
            }
          />
        ) : (
          <>
            <TracksBlock
              tracks={detail.tracks}
              contextLabel={contextLabel}
              emptyTitle="Треки не найдены"
              toolbarExtra={
                detail.kind === "youtube" ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => player.playTracks(detail.tracks, 0, contextLabel)}
                  >
                    <Play size={15} fill="currentColor" aria-hidden="true" />
                    Слушать всё
                  </button>
                ) : undefined
              }
              note={note}
            />
            {detail.kind === "youtube" ? (
              <SearchMore
                loading={Boolean(detail.ytLoadingMore)}
                error={detail.ytMoreError ?? null}
                exhausted={Boolean(detail.ytExhausted)}
                label={`Показать ещё ${YOUTUBE_SEARCH_PAGE}`}
                doneLabel={
                  detail.ytMaxed
                    ? `Показаны первые ${YOUTUBE_SEARCH_MAX} результатов — это максимум для одного запроса в «Michael CLIENT». Уточните запрос, чтобы найти остальное.`
                    : "Это все результаты, которые удалось найти на YouTube."
                }
                onMore={() => void loadMoreDetail()}
              />
            ) : null}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="view catalog-view">
      <header className="view-head">
        <div>
          <p className="view-eyebrow">Каталог и онлайн-воспроизведение</p>
          <h1 className="view-title">Онлайн-каталог</h1>
          <p className="view-subtitle">
            Подборки и поиск YouTube с воспроизведением через встроенный yt-dlp, а также каталог Spotify: поиск,
            личные топы, плейлисты и жанры. Поиск показывает результаты порциями без фиксированного лимита: YouTube —
            по 20 треков до конца выдачи, Spotify — по 10 каждого типа. Полные треки, которые Spotify не отдаёт
            сторонним плеерам, «Michael CLIENT» ищет на YouTube или открывает в Spotify.
          </p>
        </div>
        {info?.ytdlpVersion ? (
          <span className="chip chip--soft" title="Версия встроенного yt-dlp">
            yt-dlp {info.ytdlpVersion}
          </span>
        ) : null}
      </header>

      {ytdlpMissing ? (
        <div className="notice notice--warning" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Компонент yt-dlp не найден.</strong> Он должен лежать рядом с приложением в папке resources.
            Переустановите «Michael CLIENT» или скачайте yt-dlp.exe заново. Каталог Spotify при этом продолжит работать.
          </div>
        </div>
      ) : null}

      {!tauri ? (
        <div className="notice notice--warning" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>Каталог, онлайн-поиск и подключение Spotify работают только в настольном приложении «Michael CLIENT».</div>
        </div>
      ) : null}

      {renderSpotifyBar()}

      {detail ? (
        renderDetail()
      ) : (
        <>
          <div className="catalog-tabs" role="tablist" aria-label="Разделы каталога">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`catalog-tab ${tab === item.id ? "is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                <span className="catalog-tab__label">{item.label}</span>
                <span className="catalog-tab__hint">{item.hint}</span>
              </button>
            ))}
          </div>
          {tab === "overview" ? renderOverview() : null}
          {tab === "tops" ? renderTops() : null}
          {tab === "genres" ? renderGenres() : null}
          {tab === "search" ? renderSearch() : null}
        </>
      )}
    </div>
  );
}
