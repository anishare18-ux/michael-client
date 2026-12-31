import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Loader2, Music2 } from "lucide-react";

function hueFromText(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) % 360;
  }
  return hash;
}

interface CoverProps {
  src?: string | null;
  title: string;
  className?: string;
  rounded?: "sm" | "md" | "lg";
}

export function Cover({ src, title, className = "", rounded = "md" }: CoverProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const hue = hueFromText(title || "Michael CLIENT");
  const style = { "--cover-hue": hue } as CSSProperties;
  const showImage = Boolean(src) && !failed;
  return (
    <div className={`cover cover--${rounded} ${className}`} style={style}>
      {showImage ? (
        <img
          src={src ?? undefined}
          alt={`Обложка: ${title}`}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="cover__fallback" aria-hidden="true">
          <Music2 size="42%" strokeWidth={1.6} />
        </div>
      )}
    </div>
  );
}

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Toggle({ checked, onChange, label, disabled = false }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__thumb" />
    </button>
  );
}

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({ icon, title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div className={`empty-state ${compact ? "empty-state--compact" : ""}`}>
      <div className="empty-state__icon" aria-hidden="true">
        {icon ?? <Music2 size={28} />}
      </div>
      <h3 className="empty-state__title">{title}</h3>
      {description ? <p className="empty-state__text">{description}</p> : null}
      {action ? <div className="empty-state__action">{action}</div> : null}
    </div>
  );
}

export function Spinner({ size = 18, label }: { size?: number; label?: string }) {
  return (
    <span className="spinner" role={label ? "status" : undefined} aria-label={label}>
      <Loader2 size={size} className="spinner__icon" aria-hidden="true" />
    </span>
  );
}

export function SectionHeading({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h2 className="section-heading__title">{title}</h2>
        {subtitle ? <p className="section-heading__subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="section-heading__actions">{actions}</div> : null}
    </div>
  );
}
