import { useCallback, useEffect, useRef, useState } from 'react';
import { startSession, type SessionOptions } from '../lib/session';
import type { Snapshot } from '../lib/types';

export function useTransfer() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const stop = useRef<(() => void) | null>(null);

  const reset = useCallback(() => {
    stop.current?.();
    stop.current = null;
    setSnapshot((prev) =>
      prev && (prev.phase === 'transferring' || prev.phase === 'connecting')
        ? { ...prev, phase: 'error', error: 'Cancelled by user.', eta: null, speed: 0 }
        : null,
    );
  }, []);

  const start = useCallback((options: Omit<SessionOptions, 'onChange'>) => {
    stop.current?.();
    stop.current = startSession({ ...options, onChange: setSnapshot });
  }, []);

  useEffect(() => () => stop.current?.(), []);
  return { snapshot, start, reset };
}
