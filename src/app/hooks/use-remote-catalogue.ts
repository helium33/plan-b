import { useCallback, useEffect, useRef, useState } from 'react';
import { remoteCatalogue } from '@/lib/env';
import { fetchCatalogue, type CatalogueSnapshot } from '@/lib/pos/remote-catalogue';

export function useRemoteCatalogue() {
  const [snapshot, setSnapshot] = useState<CatalogueSnapshot | null>(null);
  const [busy, setBusy] = useState(remoteCatalogue);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async (force = false) => {
    if (!remoteCatalogue) return;
    const call = ++sequence.current;
    setBusy(true);
    try {
      const next = await fetchCatalogue(force);
      if (sequence.current !== call) return;
      setSnapshot(next);
      setError(next.stale ? 'STALE' : '');
    } catch (e) {
      if (sequence.current === call) setError((e as Error).message || 'UNAVAILABLE');
    } finally {
      if (sequence.current === call) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!remoteCatalogue) return;
    void refresh();
    const check = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 120000);
    return () => {
      sequence.current++;
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, [refresh]);

  return { snapshot, busy, error, refresh };
}
