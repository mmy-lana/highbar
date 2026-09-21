import { useCallback, useEffect, useRef, useState } from 'react';
import type { StorageEngineKind, StorageHealthReport } from '../types';
import { HybridDataService } from '../lib/storage/HybridDataService';

export type EngineOverride = StorageEngineKind | 'auto';

export interface UseStorageEngineStatusResult {
  readonly report: StorageHealthReport;
  readonly isReady: boolean;
  readonly isSwitching: boolean;
  readonly activeOverride: EngineOverride;
  readonly error: string | null;
  readonly requestEngine: (engine: EngineOverride) => Promise<void>;
  readonly refresh: (options?: { readonly force?: boolean }) => Promise<void>;
  readonly resetOfflineData: () => Promise<void>;
  readonly dismissError: () => void;
}

/**
 * Tracks the health of the active data engine and exposes the developer
 * controls (pin an engine, re-probe, wipe local demo data).
 */
export function useStorageEngineStatus(
  service: HybridDataService = HybridDataService.getInstance(),
): UseStorageEngineStatusResult {
  const [report, setReport] = useState<StorageHealthReport>(() => service.getStatus());
  const [isReady, setIsReady] = useState<boolean>(false);
  const [isSwitching, setIsSwitching] = useState<boolean>(false);
  const [activeOverride, setActiveOverride] = useState<EngineOverride>('auto');
  const [error, setError] = useState<string | null>(null);
  const isMounted = useRef<boolean>(true);
  const inFlight = useRef<number>(0);

  useEffect(() => {
    isMounted.current = true;

    const unsubscribe = service.subscribeToStatus((next) => {
      if (isMounted.current) {
        setReport(next);
      }
    });

    void service
      .initialize()
      .then((initial) => {
        if (!isMounted.current) {
          return;
        }
        setReport(initial);
        setIsReady(true);
      })
      .catch((caught: unknown) => {
        if (isMounted.current) {
          setError(HybridDataService.describeError(caught));
          setIsReady(true);
        }
      });

    return () => {
      isMounted.current = false;
      unsubscribe();
    };
  }, [service]);

  const runExclusive = useCallback(async (task: () => Promise<StorageHealthReport>): Promise<void> => {
    inFlight.current += 1;
    setIsSwitching(true);
    setError(null);

    try {
      const next = await task();
      if (isMounted.current) {
        setReport(next);
      }
    } catch (caught) {
      if (isMounted.current) {
        setError(HybridDataService.describeError(caught));
      }
    } finally {
      inFlight.current -= 1;
      if (isMounted.current && inFlight.current === 0) {
        setIsSwitching(false);
        setIsReady(true);
      }
    }
  }, []);

  const requestEngine = useCallback(
    async (engine: EngineOverride): Promise<void> => {
      setActiveOverride(engine);
      await runExclusive(() =>
        engine === 'auto' ? service.autoSelectEngine() : service.forceEngine(engine),
      );
    },
    [runExclusive, service],
  );

  const refresh = useCallback(
    async (options: { readonly force?: boolean } = {}): Promise<void> => {
      await runExclusive(() => service.refreshConnection({ force: options.force ?? true }));
    },
    [runExclusive, service],
  );

  const resetOfflineData = useCallback(async (): Promise<void> => {
    await runExclusive(() => service.resetOfflineData());
  }, [runExclusive, service]);

  const dismissError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    report,
    isReady,
    isSwitching,
    activeOverride,
    error,
    requestEngine,
    refresh,
    resetOfflineData,
    dismissError,
  };
}
