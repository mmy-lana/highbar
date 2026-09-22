import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PollChangeSource,
  PollChangeNotification,
} from '../lib/storage/StorageDriver';
import type { PollWithResults, StorageEngineKind, StorageMode } from '../types';
import { HybridDataService } from '../lib/storage/HybridDataService';
import { getVoterIdentity } from '../lib/utils/fingerprint';

/** Coalesces bursts of change events (a bulk vote import emits many). */
const CHANGE_DEBOUNCE_MS = 120;

/** Fallback refresh cadence used when the engine has no push channel. */
export const FALLBACK_POLL_INTERVAL_MS = 15_000;

export interface UsePollRealtimeOptions {
  /** Supply an already resolved fingerprint to skip the identity round trip. */
  readonly fingerprint?: string;
  readonly pollingIntervalMs?: number;
  readonly service?: HybridDataService;
}

export interface UsePollRealtimeResult {
  readonly poll: PollWithResults | null;
  readonly isLoading: boolean;
  readonly isRefreshing: boolean;
  readonly isRealtimeConnected: boolean;
  readonly error: string | null;
  readonly fingerprint: string;
  readonly lastEventSource: PollChangeSource | null;
  readonly lastUpdatedAt: string | null;
  readonly storageMode: StorageMode;
  readonly engineKind: StorageEngineKind;
  readonly refetch: () => Promise<void>;
  readonly dismissError: () => void;
}

/**
 * Loads one poll and keeps it fresh: Supabase Realtime or `BroadcastChannel`
 * push events are debounced into a single refetch, and an interval takes over
 * automatically when the active engine cannot push.
 */
export function usePollRealtime(
  pollIdOrSlug: string,
  options: UsePollRealtimeOptions = {},
): UsePollRealtimeResult {
  const service = options.service ?? HybridDataService.getInstance();
  const suppliedFingerprint = options.fingerprint;
  const pollingIntervalMs = options.pollingIntervalMs ?? FALLBACK_POLL_INTERVAL_MS;

  const [poll, setPoll] = useState<PollWithResults | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastEventSource, setLastEventSource] = useState<PollChangeSource | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isRealtimeConnected, setIsRealtimeConnected] = useState<boolean>(false);
  const [fingerprint, setFingerprint] = useState<string>(suppliedFingerprint ?? '');

  const isMounted = useRef<boolean>(true);
  const requestSequence = useRef<number>(0);
  const fingerprintRef = useRef<string>(suppliedFingerprint ?? '');
  const debounceTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  useEffect(() => {
    fingerprintRef.current = suppliedFingerprint ?? fingerprint;
  }, [fingerprint, suppliedFingerprint]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      if (debounceTimer.current !== null) {
        globalThis.clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (suppliedFingerprint !== undefined && suppliedFingerprint !== '') {
      setFingerprint(suppliedFingerprint);
    }
  }, [suppliedFingerprint]);

  /** Single fetch path: every refetch is sequence-guarded against races. */
  const load = useCallback(
    async (resolvedFingerprint: string, mode: 'initial' | 'refresh'): Promise<void> => {
      requestSequence.current += 1;
      const sequence = requestSequence.current;

      if (mode === 'initial') {
        setIsLoading(true);
        setPoll(null);
        setError(null);
      } else {
        setIsRefreshing(true);
      }

      try {
        const next = await service.getPoll(pollIdOrSlug, resolvedFingerprint);

        if (!isMounted.current || sequence !== requestSequence.current) {
          return;
        }

        if (next === null) {
          setError(`No poll matches “${pollIdOrSlug}”.`);
          setPoll(null);
        } else {
          setPoll(next);
          setError(null);
        }
        setLastUpdatedAt(new Date().toISOString());
      } catch (caught) {
        if (isMounted.current && sequence === requestSequence.current) {
          setError(HybridDataService.describeError(caught));
        }
      } finally {
        if (isMounted.current && sequence === requestSequence.current) {
          setIsLoading(false);
          setIsRefreshing(false);
          setIsRealtimeConnected(service.getStatus().isRealtimeConnected);
        }
      }
    },
    [pollIdOrSlug, service],
  );

  // Identity resolution: only when the caller did not supply a fingerprint.
  useEffect(() => {
    if (suppliedFingerprint !== undefined && suppliedFingerprint !== '') {
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const identity = await getVoterIdentity();
        if (!cancelled && isMounted.current) {
          setFingerprint(identity.fingerprint);
        }
      } catch (caught) {
        if (!cancelled && isMounted.current) {
          setError(caught instanceof Error ? caught.message : 'Device identity unavailable.');
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [suppliedFingerprint]);

  // Initial load once the fingerprint is known.
  useEffect(() => {
    if (fingerprint === '') {
      return;
    }
    void load(fingerprint, 'initial');
  }, [fingerprint, load]);

  // Re-read whenever the engine switches underneath us.
  useEffect(() => {
    return service.subscribeToStatus(() => {
      if (fingerprintRef.current !== '') {
        void load(fingerprintRef.current, 'refresh');
      }
    });
  }, [load, service]);

  // Realtime subscription for the resolved poll id.
  useEffect(() => {
    const pollId = poll?.id;
    if (pollId === undefined || pollId === '') {
      return;
    }

    const unsubscribe = service.subscribeToPoll(pollId, (notification: PollChangeNotification) => {
      setLastEventSource(notification.source);

      if (debounceTimer.current !== null) {
        globalThis.clearTimeout(debounceTimer.current);
      }

      debounceTimer.current = globalThis.setTimeout(() => {
        debounceTimer.current = null;
        if (fingerprintRef.current !== '') {
          void load(fingerprintRef.current, 'refresh');
        }
      }, CHANGE_DEBOUNCE_MS);
    });

    return () => {
      unsubscribe();
      if (debounceTimer.current !== null) {
        globalThis.clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    };
  }, [load, poll?.id, service]);

  // Polling fallback only while the engine has no push channel.
  useEffect(() => {
    if (isRealtimeConnected || pollingIntervalMs <= 0 || poll?.id === undefined) {
      return;
    }

    const timer = globalThis.setInterval(() => {
      if (fingerprintRef.current !== '') {
        void load(fingerprintRef.current, 'refresh');
      }
    }, pollingIntervalMs);

    return () => {
      globalThis.clearInterval(timer);
    };
  }, [isRealtimeConnected, load, poll?.id, pollingIntervalMs]);

  const refetch = useCallback(async (): Promise<void> => {
    if (fingerprintRef.current === '') {
      return;
    }
    await load(fingerprintRef.current, 'refresh');
  }, [load]);

  const dismissError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    poll,
    isLoading,
    isRefreshing,
    isRealtimeConnected,
    error,
    fingerprint,
    lastEventSource,
    lastUpdatedAt,
    storageMode: service.getStorageMode(),
    engineKind: service.getEngineKind(),
    refetch,
    dismissError,
  };
}
