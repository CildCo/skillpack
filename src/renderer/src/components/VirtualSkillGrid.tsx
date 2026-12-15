import type { RegistryEntry } from '@shared/ipc';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState } from 'react';
import { RegistryCard } from './RegistryCard';

const ROW_HEIGHT = 172;

export function VirtualSkillGrid({
  entries,
  onOpen,
  onOpenSkills,
}: {
  entries: RegistryEntry[];
  onOpen: (entry: RegistryEntry) => void;
  onOpenSkills: (entry: RegistryEntry) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(() =>
    window.innerWidth >= 768 ? 2 : 1,
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 768px)');
    const update = () => setColumns(query.matches ? 2 : 1);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const virtualizer = useVirtualizer({
    count: Math.ceil(entries.length / columns),
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 4,
    initialRect: { width: 800, height: 600 },
  });

  return (
    <div
      ref={scrollRef}
      data-testid="discover-results"
      className="min-h-0 flex-1 overflow-auto"
    >
      <div
        style={{
          height: virtualizer.getTotalSize(),
          position: 'relative',
        }}
      >
        {virtualizer.getVirtualItems().map((row) => {
          const start = row.index * columns;
          const items = entries.slice(start, start + columns);
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={virtualizer.measureElement}
              className="pb-2"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${row.start}px)`,
              }}
            >
              <div
                className={
                  columns === 2
                    ? 'grid grid-cols-2 gap-2'
                    : 'grid grid-cols-1 gap-2'
                }
              >
                {items.map((entry) => (
                  <RegistryCard
                    key={entry.id}
                    entry={entry}
                    onOpen={onOpen}
                    onOpenSkills={onOpenSkills}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
