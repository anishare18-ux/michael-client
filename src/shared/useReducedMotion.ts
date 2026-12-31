import { useEffect, useState } from "react";
import { useSettingsStore } from "../features/settings/settingsStore";

const QUERY = "(prefers-reduced-motion: reduce)";

export function useReducedMotion(): boolean {
  const motion = useSettingsStore((state) => state.motion);
  const [systemReduced, setSystemReduced] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(QUERY);
    const onChange = () => setSystemReduced(media.matches);
    onChange();
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);

  if (motion === "reduced") return true;
  if (motion === "full") return false;
  return systemReduced;
}
