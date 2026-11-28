/**
 * Browser API shims for the data-layer test suite.
 *
 * The offline engine and the fingerprint utility touch `localStorage`, the Web
 * Locks API and `BroadcastChannel`. Node 24 ships `BroadcastChannel` natively,
 * so only the storage and lock surfaces need installing; both are injected and
 * removed per test to keep suites isolated.
 */

/** Minimal in-memory `Storage` implementation matching the DOM contract. */
export function createStorageStub(): Storage {
  const entries = new Map<string, string>();
  return {
    get length(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();
    },
    getItem(key: string): string | null {
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    key(index: number): string | null {
      return Array.from(entries.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      entries.delete(key);
    },
    setItem(key: string, value: string): void {
      entries.set(key, String(value));
    },
  };
}

export interface InstalledGlobal<T> {
  readonly value: T;
  restore(): void;
}

/** Installs a `localStorage` global backed by the supplied stub. */
export function installLocalStorage(storage: Storage = createStorageStub()): InstalledGlobal<Storage> {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  return {
    value: storage,
    restore: () => {
      if (previous) {
        Object.defineProperty(globalThis, 'localStorage', previous);
        return;
      }
      Reflect.deleteProperty(globalThis, 'localStorage');
    },
  };
}

export interface LockManagerRecorder {
  readonly requested: string[];
  readonly inFlight: { current: number; max: number };
}

/**
 * Installs a Web Locks shim that serialises callbacks per lock name, so the
 * engine's cross-tab write guard is exercised for real.
 */
export function installLockManager(): InstalledGlobal<LockManagerRecorder> {
  const recorder: LockManagerRecorder = { requested: [], inFlight: { current: 0, max: 0 } };
  const queues = new Map<string, Promise<unknown>>();

  const locks = {
    request: async <T>(name: string, callback: () => Promise<T> | T): Promise<T> => {
      recorder.requested.push(name);
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.then(async () => {
        recorder.inFlight.current += 1;
        recorder.inFlight.max = Math.max(recorder.inFlight.max, recorder.inFlight.current);
        try {
          return await callback();
        } finally {
          recorder.inFlight.current -= 1;
        }
      });
      queues.set(
        name,
        run.catch(() => undefined),
      );
      return run as Promise<T>;
    },
  };

  // Node >= 21 exposes a global `navigator`; the 20.19 line does not, so fall
  // back to a plain object to keep the Web Locks guard testable on every leg.
  const globalNavigator = globalThis as { navigator?: Navigator };
  const navigatorRef = (globalNavigator.navigator ??= {} as Navigator) as Navigator & { locks?: unknown };
  const previous = Object.getOwnPropertyDescriptor(navigatorRef, 'locks');
  Object.defineProperty(navigatorRef, 'locks', { value: locks, configurable: true, writable: true });

  return {
    value: recorder,
    restore: () => {
      if (previous) {
        Object.defineProperty(navigatorRef, 'locks', previous);
        return;
      }
      Reflect.deleteProperty(navigatorRef, 'locks');
    },
  };
}

/** Polls a predicate until it returns true or the deadline elapses. */
export async function waitFor(predicate: () => boolean, timeoutMs: number = 500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
  return predicate();
}

/** Reads and parses a JSON value out of a `Storage` stub. */
export function readStoredJson<T>(storage: Storage, key: string): T | null {
  const raw = storage.getItem(key);
  if (raw === null) {
    return null;
  }
  return JSON.parse(raw) as T;
}
