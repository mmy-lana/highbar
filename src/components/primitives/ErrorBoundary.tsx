import React from 'react';
import { cn } from '../../lib/utils/cn';

/**
 * Root error boundary (ARCH-01).
 *
 * A render fault anywhere below the boundary previously unmounted the whole
 * React tree and left a blank page: no tally, no recovery path, and no way for
 * the operator to tell an infrastructure failure from a code fault. This
 * boundary catches the fault, keeps a high-contrast terminal on screen, and
 * offers the two recoveries that actually resolve the observed failure modes:
 * remounting the tree, or discarding the local store when corrupted or
 * quota-exhausted data is what keeps crashing the render.
 *
 * It deliberately depends on nothing but React and `cn`: if a primitive is the
 * component that threw, the recovery UI must still be able to render.
 */

/**
 * Storage namespace owned by this application. Mirrors `MOCK_STORE_KEYS`
 * (`__poll_store_*`) and `CLIENT_UUID_STORAGE_KEY` (`__poll_client_uuid`) without
 * importing them, so the boundary cannot be broken by a fault in the data layer.
 * The coverage of this prefix is asserted against those constants in the tests.
 */
export const APP_STORAGE_KEY_PREFIX = '__poll_';

export interface ErrorFallbackProps {
  readonly error: Error | null;
  readonly componentStack?: string | null;
  readonly onReboot: () => void;
  readonly onPurge: () => void;
  readonly className?: string;
}

/** Presentational recovery terminal; exported so it can be rendered directly. */
export const ErrorFallback: React.FC<ErrorFallbackProps> = ({
  error,
  componentStack = null,
  onReboot,
  onPurge,
  className,
}) => {
  const detail = error?.message?.trim() ?? '';
  const stack = (componentStack ?? '').trim();
  const stackLines = stack === '' ? [] : stack.split('\n').slice(0, 8);

  return (
    <div
      role="alert"
      aria-labelledby="highbar-fault-title"
      className={cn(
        'backdrop-grid flex min-h-screen flex-col items-center justify-center bg-surface-obsidian px-4 py-10 text-white',
        className,
      )}
    >
      <div className="w-full max-w-2xl border-2 border-accent-crimson bg-surface-midnight p-4 sm:p-6">
        <p className="font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-accent-crimson">
          Critical fault // render aborted
        </p>
        <h1
          id="highbar-fault-title"
          className="mt-2 font-mono text-lg font-black tracking-tight text-white sm:text-xl"
        >
          The dashboard hit an unrecoverable error
        </h1>
        <p className="mt-2 font-mono text-xs leading-relaxed text-text-muted">
          The interface was stopped before it could render an inconsistent tally. No ballot is counted twice:
          recovery reloads the dashboard from the storage engine.
        </p>

        {detail !== '' && (
          <div className="mt-4 border-2 border-border-high bg-surface-track p-3">
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
              Fault detail
            </p>
            <p className="mt-1 break-words font-mono text-xs font-bold text-accent-crimson">{detail}</p>
            {stackLines.length > 0 && (
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-text-muted">
                {stackLines.join('\n')}
              </pre>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onReboot}
            className="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 border-2 border-accent-cyan bg-accent-cyan/10 px-4 font-mono text-xs font-black uppercase tracking-[0.16em] text-accent-cyan hover:bg-accent-cyan/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan active:outline-accent-cyan"
          >
            Reboot Application
          </button>
          <button
            type="button"
            onClick={onPurge}
            className="inline-flex min-h-[52px] flex-1 items-center justify-center gap-2 border-2 border-accent-crimson bg-accent-crimson/10 px-4 font-mono text-xs font-black uppercase tracking-[0.16em] text-accent-crimson hover:bg-accent-crimson/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan active:outline-accent-cyan"
          >
            Purge Storage Cache
          </button>
        </div>

        <p className="mt-3 font-mono text-[10px] leading-relaxed text-text-muted">
          Purging removes this device&apos;s local ballots, the seeded demo dataset and the device identity
          ({APP_STORAGE_KEY_PREFIX}*). On a live Supabase engine, recorded ballots are unaffected.
        </p>
      </div>
    </div>
  );
};

export interface ErrorBoundaryProps {
  readonly children: React.ReactNode;
  /** Telemetry hook; a throwing implementation is contained by the boundary. */
  readonly onError?: (error: Error, info: React.ErrorInfo) => void;
  readonly className?: string;
}

interface ErrorBoundaryState {
  readonly error: Error | null;
  readonly componentStack: string | null;
}

interface MinimalStorage {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/**
 * Removes every key this application owns from local and session storage.
 * Returns the number of keys removed. Never throws: a blocked store (Safari
 * private mode, disabled cookies) is exactly the situation this recovers from.
 */
export function purgeApplicationStorage(prefix: string = APP_STORAGE_KEY_PREFIX): number {
  const target = globalThis as { localStorage?: MinimalStorage; sessionStorage?: MinimalStorage };
  let removed = 0;

  [target.localStorage, target.sessionStorage].forEach((store) => {
    if (!store) {
      return;
    }
    const keys: string[] = [];
    try {
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key !== null && key.startsWith(prefix)) {
          keys.push(key);
        }
      }
      keys.forEach((key) => {
        try {
          store.removeItem(key);
          removed += 1;
        } catch {
          // A key that cannot be removed must not abort the remaining purge.
        }
      });
    } catch {
      // Access itself was denied; the caller still proceeds to the reload.
    }
  });

  return removed;
}

/** Reloads the document, or reports false when no document is available (SSR). */
export function rebootApplication(): boolean {
  const target = globalThis as { location?: { reload?: () => void } };
  if (target.location && typeof target.location.reload === 'function') {
    target.location.reload();
    return true;
  }
  return false;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { error: null, componentStack: null };

  public static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });

    try {
      this.props.onError?.(error, info);
    } catch {
      // Telemetry must never turn a contained fault into a second one.
    }

    const consoleRef = (globalThis as { console?: Console }).console;
    if (consoleRef && typeof consoleRef.error === 'function') {
      consoleRef.error('[HIGHBAR] render fault captured by the root error boundary', error);
    }
  }

  private readonly handleReboot = (): void => {
    rebootApplication();
  };

  private readonly handlePurge = (): void => {
    purgeApplicationStorage();
    // When there is no document to reload (SSR, embedded surface) the boundary
    // clears its own fault so the children remount against the fresh store.
    if (!rebootApplication()) {
      this.setState({ error: null, componentStack: null });
    }
  };

  public render(): React.ReactNode {
    const { error, componentStack } = this.state;
    if (error === null) {
      return this.props.children;
    }

    return (
      <ErrorFallback
        error={error}
        componentStack={componentStack}
        onReboot={this.handleReboot}
        onPurge={this.handlePurge}
        className={this.props.className}
      />
    );
  }
}
