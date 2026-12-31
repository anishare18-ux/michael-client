import { Component, useCallback, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { Cable, ExternalLink, RefreshCw, TriangleAlert } from "lucide-react";
import { AddToPlaylistDialog } from "../components/AddToPlaylistDialog";
import { PlayerBar } from "../components/PlayerBar";
import { SidePanel } from "../components/SidePanel";
import { Sidebar } from "../components/Sidebar";
import { TitleBar } from "../components/TitleBar";
import { Toasts } from "../components/Toasts";
import { BubblesCanvas } from "../features/bubbles/BubblesCanvas";
import { MiniPlayer } from "../features/player/MiniPlayer";
import { player } from "../features/player/controller";
import { isVbCableInputDevice, listAudioOutputDevices } from "../features/player/micBroadcast";
import { SongVideoLayer } from "../features/themes/SongVideoLayer";
import { WallpaperLayer } from "../features/themes/WallpaperLayer";
import { useReducedMotion } from "../shared/useReducedMotion";
import { useUiStore } from "../features/player/uiStore";
import { FavoritesView } from "../features/views/FavoritesView";
import { HistoryView } from "../features/views/HistoryView";
import { HomeView } from "../features/views/HomeView";
import { LibraryView } from "../features/views/LibraryView";
import { LocalSearchView } from "../features/views/LocalSearchView";
import { NowPlayingView } from "../features/views/NowPlayingView";
import { OnlineView } from "../features/views/OnlineView";
import { PlaylistsView } from "../features/views/PlaylistsView";
import { SettingsView } from "../features/views/SettingsView";
import { errorMessage, invokeCommand, isTauriRuntime } from "../shared/ipc";
import { useSystemBridge } from "./useSystemBridge";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Sphera UI error", error, info);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="fatal">
          <div className="fatal__card glass-strong">
            <h1>Что-то пошло не так</h1>
            <p>Интерфейс столкнулся с непредвиденной ошибкой. Перезапустите «Michael CLIENT».</p>
            <pre>{this.state.error.message}</pre>
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
              Перезагрузить интерфейс
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") {
    return target.getAttribute("type") !== "range";
  }
  return false;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === "BUTTON" || target.tagName === "A" || target.tagName === "INPUT") return true;
  const role = target.getAttribute("role");
  return role === "switch" || role === "slider" || role === "tab" || role === "radio" || role === "button";
}

function useKeyboardShortcuts(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const ui = useUiStore.getState();
      const typing = isTypingTarget(event.target);

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        ui.navigate("search");
        ui.requestSearchFocus();
        return;
      }

      if (event.key === "Escape") {
        if (ui.addToPlaylistTrack) {
          ui.closeAddToPlaylist();
          return;
        }
        if (ui.queueOpen) {
          ui.setQueueOpen(false);
          return;
        }
        if (ui.lyricsOpen) {
          ui.setLyricsOpen(false);
          return;
        }
        return;
      }

      if (typing) return;

      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowRight") {
        event.preventDefault();
        void player.next();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "ArrowLeft") {
        event.preventDefault();
        void player.previous();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.code === "Space") {
        if (isInteractiveTarget(event.target)) return;
        event.preventDefault();
        void player.togglePlay();
        return;
      }

      if (isTypingTarget(event.target) || isInteractiveTarget(event.target)) return;

      if (event.key === "ArrowRight") {
        player.seekBy(event.shiftKey ? 15_000 : 5_000);
      } else if (event.key === "ArrowLeft") {
        player.seekBy(event.shiftKey ? -15_000 : -5_000);
      } else if (event.key.toLowerCase() === "m" || event.key.toLowerCase() === "ь") {
        player.toggleMute();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}

function CurrentView() {
  const view = useUiStore((s) => s.view);
  switch (view) {
    case "search":
      return <LocalSearchView />;
    case "online":
      return <OnlineView />;
    case "library":
      return <LibraryView />;
    case "playlists":
      return <PlaylistsView />;
    case "favorites":
      return <FavoritesView />;
    case "history":
      return <HistoryView />;
    case "settings":
      return <SettingsView />;
    case "now-playing":
      return <NowPlayingView />;
    case "home":
    default:
      return <HomeView />;
  }
}

function VbCableGate({ onReady }: { onReady: () => void }) {
  const [checking, setChecking] = useState(true);
  const [labelsHidden, setLabelsHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkDriver = useCallback(
    async (requestLabels: boolean) => {
      setChecking(true);
      setError(null);
      try {
        const result = await listAudioOutputDevices(requestLabels);
        if (result.devices.some(isVbCableInputDevice)) {
          onReady();
          return;
        }
        setLabelsHidden(result.labelsHidden);
      } catch (checkError) {
        setError(errorMessage(checkError));
      } finally {
        setChecking(false);
      }
    },
    [onReady],
  );

  useEffect(() => {
    void checkDriver(false);
  }, [checkDriver]);

  const openOfficialPage = async () => {
    try {
      await invokeCommand("open_external", { url: "https://vb-audio.com/Cable/" });
    } catch (openError) {
      setError(errorMessage(openError));
    }
  };

  return (
    <main className="driver-gate">
      <section className="driver-gate__card">
        <div className="driver-gate__icon" aria-hidden="true">
          <Cable size={25} />
        </div>
        <p className="view-eyebrow">Michael CLIENT</p>
        <h1 className="view-title">Требуется VB-CABLE</h1>
        <p className="view-subtitle">
          Для запуска плеера должен быть установлен системный аудиодрайвер VB-CABLE. После установки он создаёт
          устройства «CABLE Input» и «CABLE Output».
        </p>

        <ol className="driver-gate__steps">
          <li>Распакуй архив VB-CABLE.</li>
          <li>Запусти <code>VBCABLE_Setup_x64.exe</code> от имени администратора.</li>
          <li>Перезагрузи компьютер, затем нажми «Проверить драйвер».</li>
        </ol>

        {labelsHidden ? (
          <p className="driver-gate__hint">
            Windows скрыла названия устройств. Нажми проверку ещё раз и разреши доступ к аудиоустройствам, чтобы
            Michael CLIENT мог проверить VB-CABLE.
          </p>
        ) : null}
        {error ? <p className="driver-gate__error" role="alert">{error}</p> : null}

        <div className="driver-gate__actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void checkDriver(true)}
            disabled={checking}
          >
            {checking ? (
              <RefreshCw className="spinner__icon" size={16} aria-hidden="true" />
            ) : (
              <Cable size={16} aria-hidden="true" />
            )}
            {checking ? "Проверяем…" : "Проверить драйвер"}
          </button>
          <button type="button" className="btn btn--glass" onClick={() => void openOfficialPage()}>
            <ExternalLink size={16} aria-hidden="true" />
            Сайт VB-Audio
          </button>
        </div>

        <p className="driver-gate__notice">
          <TriangleAlert size={14} aria-hidden="true" />
          Установщик требует прав администратора и перезагрузки. Драйвер не входит в установщик Michael CLIENT и не
          устанавливается автоматически.
        </p>
      </section>
    </main>
  );
}

export default function App() {
  useSystemBridge();
  const [driverReady, setDriverReady] = useState(() => !isTauriRuntime());
  const markDriverReady = useCallback(() => setDriverReady(true), []);
  useKeyboardShortcuts(driverReady);
  const miniMode = useUiStore((s) => s.miniMode);
  const reducedMotion = useReducedMotion();
  const view = useUiStore((s) => s.view);
  const playlistId = useUiStore((s) => s.playlistId);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, playlistId]);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion ? "true" : "false";
  }, [reducedMotion]);

  if (!driverReady) {
    return (
      <ErrorBoundary>
        <VbCableGate onReady={markDriverReady} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className={`app-shell ${miniMode ? "is-mini" : ""}`}>
        <WallpaperLayer />
        <SongVideoLayer />
        <BubblesCanvas />
        {miniMode ? (
          <MiniPlayer />
        ) : (
          <>
            <a className="skip-link" href="#sphera-main">
              К основному содержимому
            </a>
            <TitleBar />
            <div className="app-body">
              <Sidebar />
              <main className="app-main" id="sphera-main" ref={mainRef} tabIndex={-1}>
                <CurrentView />
              </main>
            </div>
            <PlayerBar />
            <SidePanel />
            <AddToPlaylistDialog />
          </>
        )}
        <Toasts />
      </div>
    </ErrorBoundary>
  );
}
