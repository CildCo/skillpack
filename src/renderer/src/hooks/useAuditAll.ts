import type { AuditInstalledResult } from '@shared/ipc';
import { useCallback, useRef, useState } from 'react';

export function useAuditAll({
  audit,
  onResult,
}: {
  audit: (name: string) => Promise<AuditInstalledResult>;
  onResult: (name: string, result: AuditInstalledResult) => void;
}) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const cancelled = useRef(false);
  const auditRef = useRef(audit);
  auditRef.current = audit;
  const resultRef = useRef(onResult);
  resultRef.current = onResult;

  const run = useCallback(async (names: string[]) => {
    cancelled.current = false;
    setRunning(true);
    setProgress({ done: 0, total: names.length });
    let index = 0;
    let done = 0;

    const worker = async () => {
      for (;;) {
        if (cancelled.current) return;
        const current = index++;
        if (current >= names.length) return;
        const name = names[current];
        let result: AuditInstalledResult;
        try {
          result = await auditRef.current(name);
        } catch (error) {
          result = {
            name,
            sourcePathUsed: '',
            kind: 'source',
            content: null,
            error: (error as Error).message,
          };
        }
        if (cancelled.current) return;
        resultRef.current(name, result);
        done += 1;
        setProgress({ done, total: names.length });
      }
    };

    await Promise.all([worker(), worker()]);
    setRunning(false);
  }, []);

  const cancel = useCallback(() => {
    cancelled.current = true;
  }, []);

  return { running, progress, run, cancel };
}
