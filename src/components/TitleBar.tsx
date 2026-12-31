import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Maximize2, Minimize2, Minus, PictureInPicture2, Search, Square, X } from "lucide-react";
import { isTauriRuntime } from "../shared/ipc";
import { toggleMiniMode } from "../features/player/actions";
import { useUiStore } from "../features/player/uiStore";

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const navigate = useUiStore((s) => s.navigate);
  const view = useUiStore((s) => s.view);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win.isMaximized().then(setMaximized).catch(() => undefined);
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => undefined);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  const call = (action: "min" | "max" | "close") => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    if (action === "min") void win.minimize();
    else if (action === "max") void win.toggleMaximize();
    else void win.close();
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="titlebar__brand" data-tauri-drag-region>
        <img className="brand-logo" src="/logo.png" alt="" draggable={false} aria-hidden="true" />
        <span className="titlebar__name" data-tauri-drag-region>
          Michael CLIENT
        </span>
        <span className="titlebar__beta">beta</span>
      </div>

      <button
        type="button"
        className="titlebar__search"
        onClick={() => navigate("search")}
        aria-label="Перейти к поиску по локальной библиотеке"
        title="Поиск по библиотеке"
      >
        <Search size={15} aria-hidden="true" />
        <span>Поиск по библиотеке…</span>
        <kbd>Ctrl K</kbd>
      </button>

      <div className="titlebar__controls">
        <button
          type="button"
          className={`titlebar__btn ${view === "now-playing" ? "is-active" : ""}`}
          onClick={() => navigate("now-playing")}
          aria-label="Открыть экран «Сейчас играет»"
          title="Сейчас играет"
        >
          <Square size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="titlebar__btn"
          onClick={() => void toggleMiniMode()}
          aria-label="Перейти в мини-плеер"
          title="Мини-плеер поверх окон"
        >
          <PictureInPicture2 size={15} aria-hidden="true" />
        </button>
        <span className="titlebar__divider" aria-hidden="true" />
        <button
          type="button"
          className="titlebar__btn"
          onClick={() => call("min")}
          aria-label="Свернуть окно"
          title="Свернуть"
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="titlebar__btn"
          onClick={() => call("max")}
          aria-label={maximized ? "Восстановить окно" : "Развернуть окно"}
          title={maximized ? "Восстановить" : "Развернуть"}
        >
          {maximized ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="titlebar__btn titlebar__btn--close"
          onClick={() => call("close")}
          aria-label="Закрыть окно"
          title="Закрыть (свернётся в трей)"
        >
          <X size={17} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
