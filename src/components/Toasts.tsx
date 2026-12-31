import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useUiStore } from "../features/player/uiStore";

export function Toasts() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = toast.tone === "error" ? CircleAlert : toast.tone === "success" ? CircleCheck : Info;
        return (
          <div key={toast.id} className={`toast glass-strong toast--${toast.tone}`} role="status">
            <Icon size={18} className="toast__icon" aria-hidden="true" />
            <span className="toast__text">{toast.message}</span>
            <button
              type="button"
              className="icon-btn icon-btn--sm toast__close"
              onClick={() => dismiss(toast.id)}
              aria-label="Скрыть уведомление"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
