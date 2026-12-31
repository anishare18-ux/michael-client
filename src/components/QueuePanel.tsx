import { ListMusic, Play, Trash2, X } from "lucide-react";
import { Cover, EmptyState } from "../shared/components";
import { formatDuration } from "../shared/format";
import { player } from "../features/player/controller";
import { usePlayerStore } from "../features/player/playerStore";

export function QueuePanel({ onClose }: { onClose?: () => void }) {
  const queue = usePlayerStore((s) => s.queue);
  const index = usePlayerStore((s) => s.index);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const contextLabel = usePlayerStore((s) => s.contextLabel);

  return (
    <section className="queue" aria-label="Очередь воспроизведения">
      <header className="queue__head">
        <div className="queue__title">
          <ListMusic size={18} aria-hidden="true" />
          <h3>Очередь</h3>
          {queue.length > 0 ? <span className="chip chip--soft">{queue.length}</span> : null}
        </div>
        <div className="queue__head-actions">
          {queue.length > 1 ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => player.clearQueue()}
              title="Оставить в очереди только текущий трек"
            >
              <Trash2 size={14} aria-hidden="true" />
              Очистить
            </button>
          ) : null}
          {onClose ? (
            <button type="button" className="icon-btn icon-btn--sm" onClick={onClose} aria-label="Закрыть очередь">
              <X size={17} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      {contextLabel ? <p className="queue__context">Источник: {contextLabel}</p> : null}

      <div className="queue__body">
        {queue.length === 0 ? (
          <EmptyState
            compact
            icon={<ListMusic size={26} />}
            title="Очередь пуста"
            description="Запустите трек из библиотеки, онлайн-поиска или плейлиста — очередь наполнится автоматически."
          />
        ) : (
          <ol className="queue__list">
            {queue.map((track, itemIndex) => {
              const current = itemIndex === index;
              return (
                <li key={`${track.id}-${itemIndex}`} className={`queue__item ${current ? "is-current" : ""}`}>
                  <button
                    type="button"
                    className="queue__main"
                    onClick={() => player.jumpToQueueIndex(itemIndex)}
                    aria-label={`Воспроизвести «${track.title}» — ${track.artist}`}
                    aria-current={current ? "true" : undefined}
                  >
                    <span className="queue__index" aria-hidden="true">
                      {current && isPlaying ? (
                        <span className="eq eq--small">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : current ? (
                        <Play size={13} fill="currentColor" />
                      ) : (
                        itemIndex + 1
                      )}
                    </span>
                    <Cover src={track.coverUrl} title={track.title} rounded="sm" className="queue__cover" />
                    <span className="queue__meta">
                      <span className="queue__name">{track.title}</span>
                      <span className="queue__artist">{track.artist}</span>
                    </span>
                    <span className="queue__time">{formatDuration(track.durationMs)}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm queue__remove"
                    onClick={() => player.removeFromQueue(itemIndex)}
                    disabled={current}
                    aria-label={`Убрать «${track.title}» из очереди`}
                    title={current ? "Текущий трек нельзя убрать из очереди" : "Убрать из очереди"}
                  >
                    <X size={15} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
