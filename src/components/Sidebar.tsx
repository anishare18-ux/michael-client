import {
  Clock3,
  Globe,
  Heart,
  History,
  House,
  LibraryBig,
  ListMusic,
  MicVocal,
  Search,
  Settings,
} from "lucide-react";
import { useLibraryStore } from "../features/library/libraryStore";
import { usePlayerStore } from "../features/player/playerStore";
import { useUiStore, type ViewId } from "../features/player/uiStore";

interface NavItem {
  view: ViewId;
  label: string;
  icon: typeof House;
  count?: number;
}

export function Sidebar() {
  const view = useUiStore((s) => s.view);
  const playlistId = useUiStore((s) => s.playlistId);
  const navigate = useUiStore((s) => s.navigate);
  const openPlaylist = useUiStore((s) => s.openPlaylist);
  const tracksCount = useLibraryStore((s) => s.tracks.length);
  const favoritesCount = useLibraryStore((s) => s.favorites.length);
  const playlists = useLibraryStore((s) => s.playlists);
  const current = usePlayerStore((s) => s.current);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const primary: NavItem[] = [
    { view: "home", label: "Главная", icon: House },
    { view: "search", label: "Поиск", icon: Search },
    { view: "online", label: "Онлайн-поиск", icon: Globe },
  ];

  const collection: NavItem[] = [
    { view: "library", label: "Библиотека", icon: LibraryBig, count: tracksCount },
    { view: "playlists", label: "Плейлисты", icon: ListMusic, count: playlists.length },
    { view: "favorites", label: "Избранное", icon: Heart, count: favoritesCount },
    { view: "history", label: "История", icon: History },
  ];

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const active = view === item.view && !(item.view === "playlists" && playlistId);
    return (
      <button
        key={item.view}
        type="button"
        className={`nav-item ${active ? "is-active" : ""}`}
        onClick={() => navigate(item.view)}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={18} aria-hidden="true" />
        <span className="nav-item__label">{item.label}</span>
        {typeof item.count === "number" && item.count > 0 ? (
          <span className="nav-item__count">{item.count}</span>
        ) : null}
      </button>
    );
  };

  return (
    <aside className="sidebar glass" aria-label="Навигация">
      <nav className="sidebar__nav">
        <p className="sidebar__caption">Обзор</p>
        {primary.map(renderItem)}
        <p className="sidebar__caption">Коллекция</p>
        {collection.map(renderItem)}

        {playlists.length > 0 ? (
          <div className="sidebar__playlists">
            {playlists.slice(0, 5).map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                className={`nav-item nav-item--sub ${view === "playlists" && playlistId === playlist.id ? "is-active" : ""}`}
                onClick={() => openPlaylist(playlist.id)}
                title={playlist.name}
              >
                <span className="nav-item__dot" aria-hidden="true" />
                <span className="nav-item__label">{playlist.name}</span>
              </button>
            ))}
          </div>
        ) : null}
      </nav>

      <div className="sidebar__footer">
        <button
          type="button"
          className={`now-card ${view === "now-playing" ? "is-active" : ""}`}
          onClick={() => navigate("now-playing")}
          aria-label="Открыть экран «Сейчас играет»"
        >
          <span className="now-card__icon" aria-hidden="true">
            {isPlaying ? <MicVocal size={17} /> : <Clock3 size={17} />}
          </span>
          <span className="now-card__text">
            <span className="now-card__caption">Сейчас играет</span>
            <span className="now-card__title">{current ? current.title : "Тишина в эфире"}</span>
          </span>
          {isPlaying ? <span className="now-card__eq" aria-hidden="true"><i /><i /><i /></span> : null}
        </button>
        <button
          type="button"
          className={`nav-item ${view === "settings" ? "is-active" : ""}`}
          onClick={() => navigate("settings")}
          aria-current={view === "settings" ? "page" : undefined}
        >
          <Settings size={18} aria-hidden="true" />
          <span className="nav-item__label">Настройки</span>
        </button>
      </div>
    </aside>
  );
}
