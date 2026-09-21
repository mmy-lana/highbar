/// <reference types="vite/client" />

/**
 * Compile-time contract for the environment variables the HIGHBAR engine reads.
 * All keys are optional so the application can boot with zero configuration and
 * degrade gracefully into the offline mock engine.
 */
interface ImportMetaEnv {
  /** Base URL of the Supabase instance (local Docker at http://127.0.0.1:54321 or a cloud project URL). */
  readonly VITE_SUPABASE_URL?: string;
  /** Anonymous (publishable) API key paired with `VITE_SUPABASE_URL`. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Slug or id of the poll rendered when no route/id is provided. */
  readonly VITE_POLL_DEFAULT_SLUG?: string;
  /** Force a specific storage engine: "offline-mock" | "supabase" | "auto". */
  readonly VITE_POLL_FORCE_ENGINE?: string;
}
