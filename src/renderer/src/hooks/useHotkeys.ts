import { useEffect } from 'react';

export function useHotkeys(handlers: {
  onSearch: () => void;
  onAdd: () => void;
  onSettings: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (meta && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        handlers.onSearch();
      }
      if (meta && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        handlers.onAdd();
      }
      if (meta && event.key === ',') {
        event.preventDefault();
        handlers.onSettings();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlers]);
}
