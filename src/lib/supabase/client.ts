/**
 * Supabase client bootstrap.
 *
 * Credentials are read from Vite environment variables. When only the URL is
 * present the local Docker anon key is *not* invented: a missing key is treated
 * as "Supabase not configured", which lets the hybrid service fall back to the
 * offline engine instead of issuing requests that are guaranteed to fail.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorageEngineKind, StorageMode } from '../../types';
import { DEFAULT_POLL_SLUG } from '../seed/initialMockData';

/** Default local Supabase endpoint used by `supabase start` (Docker). */
export const SUPABASE_LOCAL_URL = 'http://127.0.0.1:54321';

/** Upper bound for the bootstrap health probe; keeps first paint snappy. */
export const SUPABASE_HEALTH_TIMEOUT_MS = 1500;

/** Realtime events per second requested from the server. */
export const SUPABASE_REALTIME_EVENTS_PER_SECOND = 20;

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0', 'host.docker.internal']);

export interface SupabaseCredentials {
  readonly url: string;
  readonly anonKey: string;
  /** Where the values came from, surfaced in diagnostics. */
  readonly origin: 'environment' | 'default-local';
}

/**
 * Reads an environment variable through Vite's statically replaced
 * `import.meta.env` while staying safe in non-Vite runtimes (test runners,
 * bundlers that leave `import.meta` untouched).
 */
function readEnvVar(name: string): string | undefined {
  const env = (import.meta as ImportMeta & { readonly env?: Record<string, unknown> }).env;
  const raw = env ? env[name] : undefined;
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** True when the endpoint points at a locally hosted (Docker) Supabase. */
export function isLocalSupabaseEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return LOCAL_HOSTNAMES.has(parsed.hostname);
  } catch {
    return false;
  }
}

/** Maps a Supabase endpoint to the fully qualified storage mode it represents. */
export function classifySupabaseEndpoint(url: string): StorageMode {
  return isLocalSupabaseEndpoint(url) ? 'supabase-docker' : 'supabase-cloud';
}

/**
 * Resolves Supabase credentials, or null when the deployment is unconfigured.
 * Both values must be present; a URL alone is not actionable.
 */
export function resolveSupabaseCredentials(): SupabaseCredentials | null {
  const url = readEnvVar('VITE_SUPABASE_URL');
  const anonKey = readEnvVar('VITE_SUPABASE_ANON_KEY');

  if (!url || !anonKey) {
    return null;
  }
  return { url, anonKey, origin: 'environment' };
}

/** True when the running deployment has usable Supabase credentials. */
export function isSupabaseConfigured(): boolean {
  return resolveSupabaseCredentials() !== null;
}

/**
 * Creates a Supabase client tuned for a read-mostly realtime dashboard:
 * sessions persist across reloads, the URL is never scanned for auth callbacks,
 * and realtime is throttled to a predictable event rate.
 *
 * The SDK itself is imported lazily: an offline-first deployment never
 * downloads `@supabase/supabase-js` at all, because this function is only
 * reached once a healthy live endpoint has been probed.
 */
export async function createSupabaseClient(credentials: SupabaseCredentials): Promise<SupabaseClient> {
  const { createClient } = await import('@supabase/supabase-js');

  return createClient(credentials.url, credentials.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    realtime: {
      params: { eventsPerSecond: SUPABASE_REALTIME_EVENTS_PER_SECOND },
    },
  });
}

/**
 * Reads the optional engine override (`VITE_POLL_FORCE_ENGINE`).
 * Returns null when the operator wants automatic detection.
 */
export function resolveForcedEngine(): StorageEngineKind | null {
  const raw = readEnvVar('VITE_POLL_FORCE_ENGINE')?.toLowerCase();
  if (raw === 'offline-mock' || raw === 'offline' || raw === 'mock') {
    return 'offline-mock';
  }
  if (raw === 'supabase' || raw === 'live') {
    return 'supabase';
  }
  return null;
}

/** Resolves the poll rendered on first paint, with a safe seeded fallback. */
export function resolveDefaultPollSlug(): string {
  if (typeof window !== 'undefined' && window.location?.search) {
    try {
      const param = new URLSearchParams(window.location.search).get('poll');
      if (param !== null && param.trim() !== '') {
        return param.trim();
      }
    } catch {
      // Fall through to environment or default constants if URL parsing fails
    }
  }
  return readEnvVar('VITE_POLL_DEFAULT_SLUG') ?? DEFAULT_POLL_SLUG;
}
