import { usePlayerStore } from "../features/player/playerStore";
import { useUiStore } from "../features/player/uiStore";
import { LyricsPanel } from "./LyricsPanel";
import { QueuePanel } from "./QueuePanel";

/** Боковая выдвижная панель: текст песни или очередь. Открывается поверх контента. */
export function SidePanel() {
  const queueOpen = useUiStore((s) => s.queueOpen);
  const lyricsOpen = useUiStore((s) => s.lyricsOpen);
  const setQueueOpen = useUiStore((s) => s.setQueueOpen);
  const setLyricsOpen = useUiStore((s) => s.setLyricsOpen);
  const current = usePlayerStore((s) => s.current);

  if (!queueOpen && !lyricsOpen) return null;

  return (
    <aside className="side-panel glass" aria-label={lyricsOpen ? "Панель текста песни" : "Панель очереди"}>
      {lyricsOpen ? (
        <LyricsPanel track={current} compact onClose={() => setLyricsOpen(false)} />
      ) : (
        <QueuePanel onClose={() => setQueueOpen(false)} />
      )}
    </aside>
  );
}
