import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

export function useConsumeQueryParam(
  name: string | string[],
  onValue: (value: string | null, name: string) => void,
) {
  const names = Array.isArray(name) ? name : [name];
  const [params, setParams] = useSearchParams();
  const last = useRef<string | null>(null);

  useEffect(() => {
    const entries = names
      .map((item) => [item, params.get(item)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== null);
    if (entries.length === 0) {
      last.current = null;
      return;
    }
    const signature = entries
      .map(([item, value]) => `${item}=${value}`)
      .join('&');
    if (last.current === signature) return;
    last.current = signature;
    for (const [item, value] of entries) onValue(value, item);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [item] of entries) next.delete(item);
        return next;
      },
      { replace: true },
    );
  }, [names, onValue, params, setParams]);
}
