/**
 * Storage abstraction that never throws on access.
 *
 * Browsers can make `localStorage` unusable in several real situations
 * (Safari private mode, blocked third-party storage, exceeded quota, disabled
 * cookies). The offline engine and the voter fingerprint rely on a durable
 * key/value surface, so this module resolves the best available backing store
 * and falls back to an in-memory implementation instead of crashing the app.
 */

export interface KVStorage {
  /** False when the backing store only lives for the current page session. */
  readonly isPersistent: boolean;
  /** Human readable identifier of the backing store, surfaced in diagnostics. */
  readonly label: string;
  getItem(key: string): string | null;
  /** Returns false when the write was rejected (quota exceeded, blocked store). */
  setItem(key: string, value: string): boolean;
  removeItem(key: string): void;
  /** Every key currently held by this store. */
  keys(): readonly string[];
}

/** Non-persistent store used as a fallback and as an isolated test double. */
export class MemoryKVStorage implements KVStorage {
  public readonly isPersistent = false;
  public readonly label = 'memory';

  private readonly entries = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.entries.has(key) ? (this.entries.get(key) ?? null) : null;
  }

  public setItem(key: string, value: string): boolean {
    this.entries.set(key, value);
    return true;
  }

  public removeItem(key: string): void {
    this.entries.delete(key);
  }

  public keys(): readonly string[] {
    return Array.from(this.entries.keys());
  }
}

class BrowserKVStorage implements KVStorage {
  public readonly isPersistent = true;
  public readonly label = 'local-storage';

  public constructor(private readonly backing: Storage) {}

  public getItem(key: string): string | null {
    try {
      return this.backing.getItem(key);
    } catch {
      return null;
    }
  }

  public setItem(key: string, value: string): boolean {
    try {
      this.backing.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  public removeItem(key: string): void {
    try {
      this.backing.removeItem(key);
    } catch {
      /* A blocked store cannot remove keys either; nothing else to do. */
    }
  }

  public keys(): readonly string[] {
    try {
      const collected: string[] = [];
      for (let index = 0; index < this.backing.length; index += 1) {
        const key = this.backing.key(index);
        if (key !== null) {
          collected.push(key);
        }
      }
      return collected;
    } catch {
      return [];
    }
  }
}

/**
 * Probes the real `localStorage` with a write/read/delete round trip.
 * Returns null when the store is missing or silently discarding writes.
 */
function resolveBrowserStorage(): Storage | null {
  try {
    const candidate = (globalThis as { localStorage?: Storage }).localStorage;
    if (!candidate) {
      return null;
    }
    const probeKey = '__poll_storage_probe__';
    candidate.setItem(probeKey, 'ok');
    const roundTripped = candidate.getItem(probeKey) === 'ok';
    candidate.removeItem(probeKey);
    return roundTripped ? candidate : null;
  } catch {
    return null;
  }
}

/** Returns a fresh isolated in-memory store (test helper and engine default). */
export function createMemoryStorage(): KVStorage {
  return new MemoryKVStorage();
}

/** Returns the best available durable store for this browser session. */
export function createSafeStorage(): KVStorage {
  const browserStorage = resolveBrowserStorage();
  return browserStorage ? new BrowserKVStorage(browserStorage) : new MemoryKVStorage();
}
