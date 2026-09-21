import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoterIdentity } from '../types';
import { getVoterIdentity, resetVoterIdentity } from '../lib/utils/fingerprint';

export interface UseVoterFingerprintResult {
  readonly identity: VoterIdentity | null;
  /** Empty string until the digest resolves; callers must gate reads on `isReady`. */
  readonly fingerprint: string;
  readonly deviceSummary: string;
  readonly isLoading: boolean;
  readonly isReady: boolean;
  readonly error: string | null;
  /** Issues a brand new device identity (used by the developer controls). */
  readonly regenerate: () => Promise<void>;
}

/**
 * Resolves the persistent, login-free device identity exactly once per mount.
 * The digest is derived from stable entropy (client uuid + platform traits), so
 * it survives reloads and de-duplicates ballots across tabs.
 */
export function useVoterFingerprint(): UseVoterFingerprintResult {
  const [identity, setIdentity] = useState<VoterIdentity | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const isMounted = useRef<boolean>(true);

  const resolve = useCallback(async (regenerate: boolean): Promise<void> => {
    if (regenerate) {
      resetVoterIdentity();
    }

    try {
      const resolved = await getVoterIdentity();
      if (!isMounted.current) {
        return;
      }
      setIdentity(resolved);
      setError(null);
    } catch (caught) {
      if (!isMounted.current) {
        return;
      }
      setError(caught instanceof Error ? caught.message : 'The device identity could not be resolved.');
    } finally {
      if (isMounted.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMounted.current = true;
    void resolve(false);

    return () => {
      isMounted.current = false;
    };
  }, [resolve]);

  const regenerate = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    await resolve(true);
  }, [resolve]);

  return {
    identity,
    fingerprint: identity?.fingerprint ?? '',
    deviceSummary: identity?.deviceSummary ?? 'Unknown device',
    isLoading,
    isReady: identity !== null && identity.fingerprint !== '',
    error,
    regenerate,
  };
}
