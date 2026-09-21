/**
 * Hybrid data service: the single entry point the React layer talks to.
 *
 * On first use it probes Supabase. A healthy probe activates the live driver;
 * an unreachable, unconfigured or too-slow endpoint activates the offline
 * broadcast engine instead. The active driver can be pinned manually (the
 * StorageModeIndicator developer control) or released back to automatic
 * detection, and every poll subscription survives an engine switch because the
 * facade re-binds listeners to the new driver.
 */

import type {
  CastVotePayload,
  CastVoteReceipt,
  CreatedPollReference,
  CreatePollPayload,
  LiveVoteEvent,
  PollSummary,
  PollWithResults,
  StorageEngineKind,
  StorageHealthReport,
  StorageMode,
} from '../../types';
import {
  classifySupabaseEndpoint,
  createSupabaseClient,
  resolveForcedEngine,
  resolveSupabaseCredentials,
} from '../supabase/client';
import { MockStorageEngine, type MockStorageEngineOptions } from './MockStorageEngine';
import {
  isStorageError,
  toStorageError,
  type EngineStatusListener,
  type PollChangeListener,
  type PollChangeNotification,
  type PollChangeSource,
  type StorageDriver,
} from './StorageDriver';
import type { SupabaseDriver } from './SupabaseDriver';

const SUPABASE_HEALTH_TIMEOUT_MS = 1500;
const SUPABASE_RETRY_COOLDOWN_MS = 5_000;

export interface HybridDataServiceOptions {
  /** Options forwarded to the offline engine (storage, clock, channel name). */
  readonly mock?: MockStorageEngineOptions;
  /** Pins the engine from the start; `null` keeps automatic detection. */
  readonly forceEngine?: StorageEngineKind | null;
  /** Overrides the environment-driven engine preference (tests). */
  readonly ignoreEnvironment?: boolean;
  /** Supabase health probe budget in milliseconds. */
  readonly healthTimeoutMs?: number;
}

interface PollSubscriptionEntry {
  listeners: Set<PollChangeListener>;
  unsubscribe: () => void;
}

interface PendingReportInput {
  readonly engine: StorageEngineKind;
  readonly mode: StorageMode;
  readonly status: StorageHealthReport['status'];
  readonly message: string;
  readonly endpoint: string | null;
}

function buildReport(input: PendingReportInput): StorageHealthReport {
  return {
    engine: input.engine,
    mode: input.mode,
    status: input.status,
    isConfigured: true,
    isRealtimeConnected: false,
    measuredLatencyMs: 0,
    checkedAt: new Date().toISOString(),
    message: input.message,
    endpoint: input.endpoint,
  };
}

export class HybridDataService {
  private static instance: HybridDataService | null = null;

  private readonly mockDriver: MockStorageEngine;
  private readonly healthTimeoutMs: number;
  private readonly environmentPreference: StorageEngineKind | null;

  private supabaseDriver: SupabaseDriver | null = null;
  private activeDriver: StorageDriver;
  private pinnedEngine: StorageEngineKind | null = null;

  private readonly pollSubscriptions = new Map<string, PollSubscriptionEntry>();
  private readonly statusListeners = new Set<EngineStatusListener>();

  private initializePromise: Promise<StorageHealthReport> | null = null;
  private report: StorageHealthReport;
  private lastProbeAt = 0;
  private disposed = false;
  private connectivityBound = false;

  private constructor(options: HybridDataServiceOptions = {}) {
    this.mockDriver = new MockStorageEngine({ channelName: 'poll_app_offline_sync_channel', ...options.mock });
    this.activeDriver = this.mockDriver;
    this.healthTimeoutMs = options.healthTimeoutMs ?? SUPABASE_HEALTH_TIMEOUT_MS;
    this.environmentPreference = options.ignoreEnvironment ? null : resolveForcedEngine();
    this.pinnedEngine = options.forceEngine ?? this.environmentPreference;
    this.report = buildReport({
      engine: 'offline-mock',
      mode: 'offline-mock',
      status: 'offline',
      message: 'Storage engine probe has not run yet.',
      endpoint: null,
    });
  }

  /** Process-wide singleton: the app shares one engine probe and one channel set. */
  public static getInstance(options: HybridDataServiceOptions = {}): HybridDataService {
    if (!HybridDataService.instance) {
      HybridDataService.instance = new HybridDataService(options);
    }
    return HybridDataService.instance;
  }

  /** Releases the singleton (tests, hot reload, engine teardown). */
  public static async resetInstance(): Promise<void> {
    const instance = HybridDataService.instance;
    HybridDataService.instance = null;
    if (instance) {
      await instance.dispose();
    }
  }

  /* ---------------------------------------------------------------- lifecycle */

  /** Idempotent bootstrap; concurrent callers share one probe. */
  public initialize(): Promise<StorageHealthReport> {
    if (this.initializePromise !== null) {
      return this.initializePromise;
    }

    const attempt = this.bootstrap();
    this.initializePromise = attempt;

    // RACE-01: a rejected bootstrap must not be cached. Without this the very
    // first caller's failure (transient DNS error, Supabase cold start) was
    // memoised for the lifetime of the page, so every later initialize() —
    // including the ones from `online` events and the developer controls —
    // replayed the same rejection and the engine could never recover.
    void attempt.catch(() => {
      if (this.initializePromise === attempt) {
        this.initializePromise = null;
      }
    });

    return attempt;
  }

  private async bootstrap(): Promise<StorageHealthReport> {
    if (this.pinnedEngine === 'offline-mock') {
      await this.activateOffline(
        this.environmentPreference === 'offline-mock'
          ? 'Offline simulation pinned by VITE_POLL_FORCE_ENGINE.'
          : 'Offline simulation engine pinned manually.',
      );
    } else {
      const credentials = resolveSupabaseCredentials();
      if (!credentials) {
        await this.activateOffline(
          this.pinnedEngine === 'supabase'
            ? 'Supabase was requested but no credentials are configured; using offline simulation.'
            : 'No Supabase credentials detected. Operating in offline mock broadcast mode.',
        );
      } else {
        const report = await this.probeSupabase(credentials.url, credentials.anonKey);
        if (report.status !== 'healthy') {
          await this.activateOffline(`${report.message} Falling back to the offline mock engine.`);
        }
      }
    }

    this.bindConnectivityListeners();
    return this.report;
  }

  /* ------------------------------------------------------------------ status */

  /** Last known health snapshot; never triggers I/O. */
  public getStatus(): StorageHealthReport {
    return this.report;
  }

  /** Coarse engine identifier currently serving requests. */
  public getEngineKind(): StorageEngineKind {
    return this.activeDriver.kind;
  }

  /** Fully qualified storage mode of the active engine. */
  public getStorageMode(): StorageMode {
    return this.activeDriver.mode;
  }

  /** True when the active engine is Supabase. */
  public isLive(): boolean {
    return this.activeDriver.kind === 'supabase';
  }

  /** Subscribes to engine status changes; returns the unsubscribe handle. */
  public subscribeToStatus(listener: EngineStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Adopts a health report pushed by the active live driver (ARCH-02).
   *
   * The Supabase driver calls this when its Realtime channel changes state, so
   * a dropped socket reaches the UI as `isRealtimeConnected: false` and
   * `usePollRealtime` starts its polling fallback instead of silently freezing
   * the tallies. Reports from a driver that is not the active engine (a stale
   * probe, a socket closing after an engine switch) are recorded as diagnostics
   * only and never published.
   */
  public adoptDriverHealth(report: StorageHealthReport): void {
    if (this.disposed || report.engine !== 'supabase') {
      return;
    }
    if (this.activeDriver !== this.supabaseDriver || this.supabaseDriver === null) {
      return;
    }

    this.report = report;
    this.emitStatus(report);
  }

  /**
   * Re-probes Supabase and switches engines when the probe result differs from
   * the active engine. Respects a manual pin unless `force` is set.
   */
  public async refreshConnection(options: { readonly force?: boolean } = {}): Promise<StorageHealthReport> {
    const force = options.force ?? false;
    if (!force && this.pinnedEngine !== null && this.pinnedEngine !== 'supabase') {
      return this.report;
    }
    if (!force && Date.now() - this.lastProbeAt < SUPABASE_RETRY_COOLDOWN_MS) {
      return this.report;
    }

    const credentials = resolveSupabaseCredentials();
    if (!credentials) {
      if (!this.isLive()) {
        return this.report;
      }
      await this.activateOffline('Supabase credentials are no longer configured; using offline simulation.');
      return this.report;
    }

    const previousKind = this.activeDriver.kind;
    const report = await this.probeSupabase(credentials.url, credentials.anonKey, { force });
    if (report.status !== 'healthy' && previousKind === 'supabase') {
      await this.activateOffline(`${report.message} Falling back to the offline mock engine.`);
    }
    return this.report;
  }

  /** Pins the active engine (developer control) and returns the new status. */
  public async forceEngine(kind: StorageEngineKind): Promise<StorageHealthReport> {
    this.pinnedEngine = kind;
    if (kind === 'offline-mock') {
      await this.activateOffline('Offline simulation engine pinned manually.');
      return this.report;
    }

    const credentials = resolveSupabaseCredentials();
    if (!credentials) {
      this.pinnedEngine = 'offline-mock';
      await this.activateOffline('Supabase is not configured, so the offline simulation stays active.');
      return this.report;
    }

    const report = await this.probeSupabase(credentials.url, credentials.anonKey, { force: true });
    if (report.status !== 'healthy') {
      this.pinnedEngine = 'offline-mock';
      await this.activateOffline(`${report.message} Falling back to the offline mock engine.`);
    }
    return this.report;
  }

  /** Clears the manual pin and re-runs automatic engine detection. */
  public async autoSelectEngine(): Promise<StorageHealthReport> {
    this.pinnedEngine = this.environmentPreference;
    return this.refreshConnection({ force: true });
  }

  /* -------------------------------------------------------------------- data */

  public async getPoll(pollIdOrSlug: string, voterFingerprint: string): Promise<PollWithResults | null> {
    await this.initialize();
    return this.activeDriver.getPoll(pollIdOrSlug, voterFingerprint);
  }

  public async listPolls(): Promise<readonly PollSummary[]> {
    await this.initialize();
    return this.activeDriver.listPolls();
  }

  public async getRecentActivity(
    pollId: string,
    limit?: number,
  ): Promise<readonly LiveVoteEvent[]> {
    await this.initialize();
    return this.activeDriver.getRecentActivity(pollId, limit);
  }

  public async castVote(payload: CastVotePayload): Promise<CastVoteReceipt> {
    await this.initialize();
    try {
      return await this.activeDriver.castVote(payload);
    } catch (error) {
      throw toStorageError(error, 'unknown', 'The ballot could not be recorded.');
    }
  }

  public async createPoll(payload: CreatePollPayload): Promise<CreatedPollReference> {
    await this.initialize();
    try {
      return await this.activeDriver.createPoll(payload);
    } catch (error) {
      throw toStorageError(error, 'unknown', 'The poll could not be created.');
    }
  }

  /* ----------------------------------------------------------- subscriptions */

  /** Subscribes to result changes for one poll across engine switches. */
  public subscribeToPoll(pollId: string, listener: PollChangeListener): () => void {
    const entry: PollSubscriptionEntry =
      this.pollSubscriptions.get(pollId) ?? {
        listeners: new Set<PollChangeListener>(),
        unsubscribe: () => undefined,
      };

    if (!this.pollSubscriptions.has(pollId)) {
      entry.unsubscribe = this.bindDriverListener(pollId, entry);
      this.pollSubscriptions.set(pollId, entry);
    }

    entry.listeners.add(listener);

    return () => {
      const current = this.pollSubscriptions.get(pollId);
      if (!current) {
        return;
      }
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        current.unsubscribe();
        this.pollSubscriptions.delete(pollId);
      }
    };
  }

  private bindDriverListener(pollId: string, entry: PollSubscriptionEntry): () => void {
    return this.activeDriver.subscribeToPoll(pollId, (notification) => {
      const enriched: PollChangeNotification = notification;
      entry.listeners.forEach((listener) => {
        try {
          listener(enriched);
        } catch {
          // A faulty listener must not stop the others.
        }
      });
    });
  }

  /** Re-binds every active poll subscription to the supplied driver. */
  private rebindSubscriptions(driver: StorageDriver): void {
    this.pollSubscriptions.forEach((entry, pollId) => {
      entry.unsubscribe();
      entry.unsubscribe = driver.subscribeToPoll(pollId, (notification) => {
        entry.listeners.forEach((listener) => {
          try {
            listener(notification);
          } catch {
            // A faulty listener must not stop the others.
          }
        });
      });
      // Nudge listeners so the UI refetches from the newly active engine.
      const switchNotification: PollChangeNotification = {
        pollId,
        source: 'engine-switch',
        receivedAt: new Date().toISOString(),
      };
      entry.listeners.forEach((listener) => {
        try {
          listener(switchNotification);
        } catch {
          // A faulty listener must not stop the others.
        }
      });
    });
  }

  /* --------------------------------------------------------------- internals */

  private async probeSupabase(
    url: string,
    anonKey: string,
    options: { readonly force?: boolean } = {},
  ): Promise<StorageHealthReport> {
    this.lastProbeAt = Date.now();
    const mode = classifySupabaseEndpoint(url);

    if (!options.force && this.isLive() && this.supabaseDriver) {
      return this.report;
    }

    const driver = this.supabaseDriver ?? (await this.createSupabaseDriver(url, anonKey, mode));

    const report = await driver.initialize();
    if (report.status === 'healthy') {
      this.supabaseDriver = driver;
      await this.activateDriver(driver, report);
    } else if (this.supabaseDriver !== driver) {
      await driver.dispose();
      this.report = report;
      this.emitStatus(report);
    } else {
      this.report = report;
      this.emitStatus(report);
    }
    return report;
  }

  private async activateOffline(message: string): Promise<void> {
    const health = await this.mockDriver.initialize();
    await this.activateDriver(this.mockDriver, { ...health, message });
  }

  /**
   * Instantiates the live driver on demand. Both the Supabase SDK and the driver
   * implementation are loaded lazily, so the initial bundle stays small on the
   * offline-first path and nothing is downloaded until a live endpoint has
   * actually been configured.
   */
  private async createSupabaseDriver(
    url: string,
    anonKey: string,
    mode: StorageMode,
  ): Promise<SupabaseDriver> {
    const { SupabaseDriver: Driver } = await import('./SupabaseDriver');
    const client = await createSupabaseClient({ url, anonKey, origin: 'environment' });

    return new Driver({
      client,
      endpoint: url,
      mode,
      healthTimeoutMs: this.healthTimeoutMs,
      // ARCH-02: socket state changes flow back into the service so the status
      // listeners (and therefore the polling fallback) see the drop immediately.
      onHealthChange: (report) => this.adoptDriverHealth(report),
    });
  }

  private async activateDriver(driver: StorageDriver, report: StorageHealthReport): Promise<void> {
    const changed = this.activeDriver !== driver;
    this.activeDriver = driver;

    if (changed && this.supabaseDriver && driver !== this.supabaseDriver) {
      // Keep the live driver's socket open only while it is the active engine.
      await this.supabaseDriver.dispose();
    }

    this.report = report;
    this.emitStatus(report);
    this.rebindSubscriptions(driver);
  }

  private emitStatus(report: StorageHealthReport): void {
    this.statusListeners.forEach((listener) => {
      try {
        listener(report);
      } catch {
        // A faulty listener must not stop the others.
      }
    });
  }

  private bindConnectivityListeners(): void {
    if (this.connectivityBound) {
      return;
    }
    const target = globalThis as {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    if (typeof target.addEventListener !== 'function') {
      return;
    }

    target.addEventListener('online', this.handleOnline);
    target.addEventListener('offline', this.handleOffline);
    this.connectivityBound = true;
  }

  private readonly handleOnline = (): void => {
    void this.refreshConnection();
  };

  private readonly handleOffline = (): void => {
    void this.activateOffline('The browser went offline; the offline mock engine took over writes.');
  };

  /** Releases sockets, channels, timers and listeners. */
  public async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    const target = globalThis as {
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    if (typeof target.removeEventListener === 'function' && this.connectivityBound) {
      target.removeEventListener('online', this.handleOnline);
      target.removeEventListener('offline', this.handleOffline);
    }
    this.connectivityBound = false;

    this.pollSubscriptions.forEach((entry) => entry.unsubscribe());
    this.pollSubscriptions.clear();
    this.statusListeners.clear();

    await Promise.all([
      this.mockDriver.dispose(),
      this.supabaseDriver ? this.supabaseDriver.dispose() : Promise.resolve(),
    ]);

    this.supabaseDriver = null;
    this.initializePromise = null;
  }

  /** Convenience guard used by the UI to render an actionable error message. */
  public static describeError(error: unknown): string {
    if (isStorageError(error)) {
      return error.message;
    }
    if (error instanceof Error && error.message.trim() !== '') {
      return error.message;
    }
    return 'Unexpected data layer failure.';
  }

  /** Pushes a synthetic status update (developer controls, tests). */
  public async notifyEngineChange(source: PollChangeSource = 'engine-switch'): Promise<void> {
    this.pollSubscriptions.forEach((entry, pollId) => {
      entry.listeners.forEach((listener) => {
        try {
          listener({ pollId, source, receivedAt: new Date().toISOString() });
        } catch {
          // Ignore listener failures.
        }
      });
    });
  }

  /**
   * Wipes the offline ballot store back to the shipped demo dataset and tells
   * every subscriber to re-read. Only the mock engine keeps client-side state,
   * so on a live Supabase engine this is a no-op that still reports health.
   */
  public async resetOfflineData(): Promise<StorageHealthReport> {
    await this.initialize();
    this.mockDriver.resetToSeed();
    await this.notifyEngineChange('local-write');
    return this.report;
  }
}
