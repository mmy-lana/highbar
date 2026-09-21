/**
 * Offline storage engine: the graceful-degradation path of the data layer.
 *
 * State lives in local storage under the keys the plan specifies, guarded by
 * the Web Locks API so two tabs cannot double-count the same ballot, and every
 * mutation is mirrored to other tabs over a `BroadcastChannel`. The engine
 * enforces exactly the same ballot rules as the `cast_ballot` Postgres RPC
 * (single choice, `maxChoices`, fingerprint de-duplication, expiry), so a poll
 * behaves identically whether Supabase is up or down.
 */

import type {
  CastVotePayload,
  CastVoteReceipt,
  CreatedPollReference,
  CreatePollPayload,
  LiveVoteEvent,
  MockVoteRecord,
  Poll,
  PollOption,
  PollSummary,
  PollWithResults,
  StorageHealthReport,
} from '../../types';
import { SEED_SCHEMA_VERSION, createInitialMockData } from '../seed/initialMockData';
import { ensureColorToken } from '../utils/colorContrast';
import { createUuid } from '../utils/id';
import { createMemoryStorage, createSafeStorage, type KVStorage } from '../utils/safeStorage';
import {
  StorageError,
  assertBallotSelection,
  buildPollWithResults,
  generatePollSlug,
  isPollIdentifier,
  mapMockVoteToLiveEvent,
  sanitizeText,
  toPollSummary,
  toSafeNumber,
  toStorageError,
  validateCreatePollPayload,
  type PollChangeListener,
  type PollChangeSource,
  type StorageDriver,
} from './StorageDriver';

/** Local storage keys owned by this engine. */
export const MOCK_STORE_KEYS = {
  version: '__poll_store_version',
  polls: '__poll_store_polls',
  options: '__poll_store_options',
  votes: '__poll_store_votes',
} as const;

/** Cross-tab synchronisation channel name. */
export const MOCK_BROADCAST_CHANNEL = 'poll_app_offline_sync_channel';

/** Lock names used to serialise cross-tab writes. */
export const MOCK_VOTE_LOCK = 'mock_poll_vote_lock';
export const MOCK_CREATE_LOCK = 'mock_poll_create_lock';

const DEFAULT_ACTIVITY_LIMIT = 25;

/** Every key this engine may have written, used by the reset action. */
const OWNED_KEYS: readonly string[] = Object.values(MOCK_STORE_KEYS);

type MockBroadcastMessage =
  | { readonly type: 'POLL_UPDATED'; readonly pollId: string; readonly originId: string; readonly at: string }
  | { readonly type: 'POLLS_CHANGED'; readonly originId: string; readonly at: string }
  | { readonly type: 'STORE_RESET'; readonly originId: string; readonly at: string };

export interface MockStorageEngineOptions {
  /** Injectable key/value store; defaults to a probed `localStorage`. */
  readonly storage?: KVStorage;
  /** Cross-tab channel name; override to isolate concurrent test suites. */
  readonly channelName?: string;
  /** Clock injection for deterministic tests. */
  readonly now?: () => Date;
  /** Disable seeding when the caller supplies its own dataset. */
  readonly autoSeed?: boolean;
  /** Disable multi-tab broadcast (single-document embeds, tests). */
  readonly crossTabSync?: boolean;
}

interface MockStoreState {
  readonly polls: readonly Poll[];
  readonly options: readonly PollOption[];
  readonly votes: readonly MockVoteRecord[];
}

/* -------------------------------------------------------------------------- */
/* Persistence guards                                                         */
/* -------------------------------------------------------------------------- */

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPollRecord(value: unknown): value is Poll {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.slug === 'string' &&
    typeof value.title === 'string' &&
    typeof value.allowMultiple === 'boolean'
  );
}

function isPollOptionRecord(value: unknown): value is PollOption {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.pollId === 'string' &&
    typeof value.text === 'string'
  );
}

function isMockVoteRecord(value: unknown): value is MockVoteRecord {
  return (
    isPlainRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.pollId === 'string' &&
    typeof value.optionId === 'string' &&
    typeof value.voterFingerprint === 'string'
  );
}

function isMockBroadcastMessage(value: unknown): value is MockBroadcastMessage {
  if (!isPlainRecord(value) || typeof value.type !== 'string' || typeof value.originId !== 'string') {
    return false;
  }
  if (value.type === 'POLL_UPDATED') {
    return typeof value.pollId === 'string';
  }
  return value.type === 'POLLS_CHANGED' || value.type === 'STORE_RESET';
}

/* -------------------------------------------------------------------------- */
/* Engine                                                                     */
/* -------------------------------------------------------------------------- */

export class MockStorageEngine implements StorageDriver {
  public readonly kind = 'offline-mock' as const;
  public readonly mode = 'offline-mock' as const;

  private readonly storage: KVStorage;
  private readonly now: () => Date;
  private readonly autoSeed: boolean;
  private readonly crossTabSync: boolean;
  private readonly channelName: string;
  private readonly instanceId = createUuid();
  private readonly listeners = new Map<string, Set<PollChangeListener>>();

  private channel: BroadcastChannel | null = null;
  private initialized = false;
  private report: StorageHealthReport | null = null;

  public constructor(options: MockStorageEngineOptions = {}) {
    this.storage = options.storage ?? createSafeStorage();
    this.now = options.now ?? (() => new Date());
    this.autoSeed = options.autoSeed ?? true;
    this.crossTabSync = options.crossTabSync ?? true;
    this.channelName = options.channelName ?? MOCK_BROADCAST_CHANNEL;
  }

  /* ---------------------------------------------------------------- lifecycle */

  public async initialize(): Promise<StorageHealthReport> {
    const startedAt = performanceNow();
    if (this.autoSeed) {
      this.seedIfRequired();
    }
    this.openChannel();
    this.initialized = true;
    this.report = {
      engine: this.kind,
      mode: this.mode,
      status: 'healthy',
      isConfigured: true,
      isRealtimeConnected: this.channel !== null,
      measuredLatencyMs: Math.max(0, Math.round(performanceNow() - startedAt)),
      checkedAt: this.now().toISOString(),
      message:
        this.channel !== null
          ? 'Offline simulation engine active. Ballots persist locally and broadcast to every open tab.'
          : 'Offline simulation engine active. Ballots persist locally; cross-tab broadcast is unavailable in this browser.',
      endpoint: null,
    };
    return this.report;
  }

  public getHealth(): StorageHealthReport {
    return (
      this.report ?? {
        engine: this.kind,
        mode: this.mode,
        status: 'offline',
        isConfigured: true,
        isRealtimeConnected: this.channel !== null,
        measuredLatencyMs: 0,
        checkedAt: this.now().toISOString(),
        message: 'Offline engine idle. Call initialize() before issuing reads or writes.',
        endpoint: null,
      }
    );
  }

  public async dispose(): Promise<void> {
    this.listeners.clear();
    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        /* Closing an already closed channel is a no-op failure. */
      }
      this.channel = null;
    }
    this.initialized = false;
  }

  /* ------------------------------------------------------------------- reads */

  public async getPoll(pollIdOrSlug: string, voterFingerprint: string): Promise<PollWithResults | null> {
    this.assertReady();
    const identifier = pollIdOrSlug.trim();
    if (!isPollIdentifier(identifier)) {
      return null;
    }

    const polls = this.readPolls();
    const poll = polls.find((candidate) => candidate.id === identifier || candidate.slug === identifier);
    if (!poll) {
      return null;
    }

    const options = this.readOptions().filter((option) => option.pollId === poll.id);
    const selectedOptionIds = this.readVotes()
      .filter((vote) => vote.pollId === poll.id && vote.voterFingerprint === voterFingerprint)
      .map((vote) => vote.optionId);

    return buildPollWithResults(poll, options, selectedOptionIds, 1, this.now());
  }

  public async listPolls(): Promise<readonly PollSummary[]> {
    this.assertReady();
    const options = this.readOptions();
    const now = this.now();
    return this.readPolls()
      .map((poll) =>
        toPollSummary(
          poll,
          options.filter((option) => option.pollId === poll.id),
          now,
        ),
      )
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  }

  public async getRecentActivity(pollId: string, limit: number = DEFAULT_ACTIVITY_LIMIT): Promise<readonly LiveVoteEvent[]> {
    this.assertReady();
    const optionById = new Map(
      this.readOptions()
        .filter((option) => option.pollId === pollId)
        .map((option) => [option.id, option] as const),
    );

    return this.readVotes()
      .filter((vote) => vote.pollId === pollId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .slice(0, Math.max(0, Math.trunc(limit)))
      .map((vote) => mapMockVoteToLiveEvent(vote, optionById.get(vote.optionId)))
      .filter((event): event is LiveVoteEvent => event !== null);
  }

  /* ------------------------------------------------------------------ writes */

  public async castVote(payload: CastVotePayload): Promise<CastVoteReceipt> {
    this.assertReady();
    return this.withCrossTabLock(MOCK_VOTE_LOCK, async () => {
      const polls = this.readPolls();
      const pollIndex = polls.findIndex((candidate) => candidate.id === payload.pollId);
      if (pollIndex === -1) {
        throw new StorageError('poll-not-found', 'That poll no longer exists in this browser.');
      }

      const poll = polls[pollIndex];
      const options = this.readOptions();
      const pollOptions = options.filter((option) => option.pollId === poll.id);
      const selections = assertBallotSelection(payload, poll, pollOptions, this.now());

      const votes = this.readVotes();
      const existingVotes = votes.filter(
        (vote) => vote.pollId === poll.id && vote.voterFingerprint === payload.voterFingerprint,
      );

      if (!poll.allowMultiple) {
        if (existingVotes.length > 0) {
          throw new StorageError('already-voted', 'You have already cast a ballot for this poll.');
        }
      } else {
        const duplicateSelection = existingVotes.find((vote) => selections.includes(vote.optionId));
        if (duplicateSelection) {
          throw new StorageError('already-voted', 'You already voted for one of the selected options.');
        }
        const maxChoices = Math.max(poll.maxChoices, 1);
        if (existingVotes.length + selections.length > maxChoices) {
          throw new StorageError(
            'invalid-selection',
            `This poll allows ${maxChoices} selections per voter; you have ${existingVotes.length} recorded already.`,
          );
        }
      }

      const recordedAt = this.now().toISOString();
      const newRecords: readonly MockVoteRecord[] = selections.map((optionId, index) => ({
        id: `vote-${createUuid()}-${index}`,
        pollId: poll.id,
        optionId,
        voterFingerprint: payload.voterFingerprint,
        createdAt: recordedAt,
        origin: 'local',
      }));

      const selectionSet = new Set(selections);
      const nextOptions = options.map((option) =>
        option.pollId === poll.id && selectionSet.has(option.id)
          ? { ...option, voteCount: option.voteCount + 1 }
          : option,
      );

      const nextTotalVotes = nextOptions
        .filter((option) => option.pollId === poll.id)
        .reduce((sum, option) => sum + option.voteCount, 0);

      const nextPolls = polls.map((candidate, index) =>
        index === pollIndex
          ? { ...candidate, totalVotes: nextTotalVotes, updatedAt: recordedAt }
          : candidate,
      );

      this.writeState({ polls: nextPolls, options: nextOptions, votes: [...votes, ...newRecords] });

      this.broadcast({ type: 'POLL_UPDATED', pollId: poll.id, originId: this.instanceId, at: recordedAt });
      this.notify(poll.id, 'local-write');

      return {
        pollId: poll.id,
        optionIds: selections,
        engine: this.kind,
        recordedAt,
      };
    });
  }

  public async createPoll(payload: CreatePollPayload): Promise<CreatedPollReference> {
    this.assertReady();
    return this.withCrossTabLock(MOCK_CREATE_LOCK, async () => {
      const issues = validateCreatePollPayload(payload, this.now());
      if (issues.length > 0) {
        const [first] = issues;
        throw new StorageError('validation-failed', first.message, {
          details: issues.map((issue) => issue.message),
        });
      }

      const polls = this.readPolls();
      const options = this.readOptions();
      const slug = this.resolveUniqueSlug(generatePollSlug(payload.title), polls);
      const pollId = createUuid();
      const createdAt = this.now().toISOString();

      const poll: Poll = {
        id: pollId,
        title: sanitizeText(payload.title),
        description: sanitizeText(payload.description),
        category: sanitizeText(payload.category),
        slug,
        createdAt,
        updatedAt: createdAt,
        expiresAt: payload.expiresAt,
        isClosed: false,
        allowMultiple: payload.allowMultiple,
        maxChoices: payload.allowMultiple ? Math.max(1, Math.trunc(payload.maxChoices)) : 1,
        requireAuth: false,
        createdBy: null,
        totalVotes: 0,
      };

      const createdOptions: readonly PollOption[] = payload.options.map((option, index) => ({
        id: createUuid(),
        pollId,
        text: sanitizeText(option.text),
        orderIndex: index,
        voteCount: 0,
        colorToken: ensureColorToken(option.colorToken, index),
        createdAt,
      }));

      this.writeState({
        polls: [poll, ...polls],
        options: [...options, ...createdOptions],
        votes: this.readVotes(),
      });

      this.broadcast({ type: 'POLLS_CHANGED', originId: this.instanceId, at: createdAt });
      this.notify(pollId, 'local-write');

      return { pollId, slug };
    });
  }

  /* ------------------------------------------------------------- subscriptions */

  public subscribeToPoll(pollId: string, listener: PollChangeListener): () => void {
    const bucket = this.listeners.get(pollId) ?? new Set<PollChangeListener>();
    bucket.add(listener);
    this.listeners.set(pollId, bucket);

    return () => {
      const current = this.listeners.get(pollId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(pollId);
      }
    };
  }

  /* --------------------------------------------------------------- maintenance */

  /** Wipes every local record and restores the shipped seed dataset. */
  public resetToSeed(): void {
    OWNED_KEYS.forEach((key) => this.storage.removeItem(key));
    this.seed();
    this.broadcast({ type: 'STORE_RESET', originId: this.instanceId, at: this.now().toISOString() });
    this.notifyAll('local-write');
  }

  /** Number of ballots currently held in the offline audit trail. */
  public countVoteRecords(): number {
    return this.readVotes().length;
  }

  /* ------------------------------------------------------------------ internals */

  private assertReady(): void {
    if (!this.initialized) {
      throw new StorageError('not-initialized', 'Offline engine used before initialize() completed.');
    }
  }

  private seedIfRequired(): void {
    const storedVersion = toSafeNumber(this.storage.getItem(MOCK_STORE_KEYS.version), 0);
    const hasRecords = this.readPolls().length > 0;
    if (storedVersion !== SEED_SCHEMA_VERSION || !hasRecords) {
      this.seed();
    }
  }

  private seed(): void {
    const { polls, options, votes } = createInitialMockData(this.now());
    this.writeState({ polls, options, votes });
  }

  private readJson<T>(key: string, guard: (value: unknown) => value is T, fallback: T): T {
    const raw = this.storage.getItem(key);
    if (raw === null) {
      return fallback;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      return guard(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  private readArray<T>(key: string, guard: (value: unknown) => value is T): readonly T[] {
    return this.readJson<readonly T[]>(key, (value): value is readonly T[] => Array.isArray(value) && value.every(guard), []);
  }

  private readPolls(): readonly Poll[] {
    return this.readArray<Poll>(MOCK_STORE_KEYS.polls, isPollRecord);
  }

  private readOptions(): readonly PollOption[] {
    return this.readArray<PollOption>(MOCK_STORE_KEYS.options, isPollOptionRecord);
  }

  private readVotes(): readonly MockVoteRecord[] {
    return this.readArray<MockVoteRecord>(MOCK_STORE_KEYS.votes, isMockVoteRecord);
  }

  /**
   * DATA-02: the four keys are a single logical record, so the write is staged
   * as a transaction. If any `setItem` returns false (quota exceeded) or throws
   * (storage disabled mid-write, Safari private mode), every key is restored to
   * its pre-write value before the error escapes. Without the rollback a failed
   * ballot could persist the incremented `poll_options` counters while leaving
   * `votes` stale, permanently desynchronising the tally from its audit trail.
   */
  private writeState(state: MockStoreState): void {
    const rejectionMessage =
      'Browser storage rejected the write (quota exceeded or storage disabled). Clear site data or switch to the live engine.';

    const nextEntries: readonly (readonly [string, string])[] = [
      [MOCK_STORE_KEYS.polls, JSON.stringify(state.polls)],
      [MOCK_STORE_KEYS.options, JSON.stringify(state.options)],
      [MOCK_STORE_KEYS.votes, JSON.stringify(state.votes)],
      [MOCK_STORE_KEYS.version, String(SEED_SCHEMA_VERSION)],
    ];

    const snapshot: readonly (readonly [string, string | null])[] = nextEntries.map(
      ([key]) => [key, this.storage.getItem(key)] as const,
    );

    try {
      nextEntries.forEach(([key, value]) => {
        if (!this.storage.setItem(key, value)) {
          throw new StorageError('storage-unavailable', rejectionMessage);
        }
      });
    } catch (error) {
      this.restoreSnapshot(snapshot);
      throw error instanceof StorageError
        ? error
        : toStorageError(error, 'storage-unavailable', rejectionMessage);
    }
  }

  /** Best-effort restore of the pre-write snapshot; never masks the original error. */
  private restoreSnapshot(snapshot: readonly (readonly [string, string | null])[]): void {
    snapshot.forEach(([key, previousValue]) => {
      try {
        if (previousValue === null) {
          this.storage.removeItem(key);
        } else {
          this.storage.setItem(key, previousValue);
        }
      } catch {
        // The backing store is already failing; rollback cannot do better.
      }
    });
  }

  private resolveUniqueSlug(baseSlug: string, polls: readonly Poll[]): string {
    const taken = new Set(polls.map((poll) => poll.slug));
    if (!taken.has(baseSlug)) {
      return baseSlug;
    }
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const candidate = `${baseSlug}-${createUuid().slice(0, 4)}`;
      if (!taken.has(candidate)) {
        return candidate;
      }
    }
    return `${baseSlug}-${createUuid()}`;
  }

  private openChannel(): void {
    if (!this.crossTabSync || this.channel !== null || typeof BroadcastChannel !== 'function') {
      return;
    }
    try {
      const channel = new BroadcastChannel(this.channelName);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        this.handleBroadcast(event.data);
      };
      // Node/worker runtimes keep the event loop alive for open channels.
      (channel as unknown as { unref?: () => void }).unref?.();
      this.channel = channel;
    } catch {
      this.channel = null;
    }
  }

  private broadcast(message: MockBroadcastMessage): void {
    if (!this.channel) {
      return;
    }
    try {
      this.channel.postMessage(message);
    } catch {
      // A structured-clone failure must never break the local write that succeeded.
    }
  }

  private handleBroadcast(data: unknown): void {
    if (!isMockBroadcastMessage(data) || data.originId === this.instanceId) {
      return;
    }
    if (data.type === 'POLL_UPDATED') {
      this.notify(data.pollId, 'broadcast-channel');
      return;
    }
    this.notifyAll('broadcast-channel');
  }

  private notify(pollId: string, source: PollChangeSource): void {
    const bucket = this.listeners.get(pollId);
    if (!bucket) {
      return;
    }
    const notification = { pollId, source, receivedAt: this.now().toISOString() } as const;
    bucket.forEach((listener) => {
      try {
        listener(notification);
      } catch {
        // A faulty listener must not prevent the remaining listeners from firing.
      }
    });
  }

  private notifyAll(source: PollChangeSource): void {
    Array.from(this.listeners.keys()).forEach((pollId) => this.notify(pollId, source));
  }

  private async withCrossTabLock<T>(name: string, task: () => Promise<T>): Promise<T> {
    const locks = (globalThis as { navigator?: Navigator }).navigator?.locks;
    if (!locks) {
      return task();
    }
    try {
      return (await locks.request(name, async () => task())) as T;
    } catch (error) {
      throw toStorageError(error, 'unknown', 'The offline engine could not acquire the cross-tab write lock.');
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function performanceNow(): number {
  const perf = (globalThis as { performance?: Performance }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}

/** Creates an isolated in-memory engine (tests, SSR-safe embeds). */
export function createInMemoryMockEngine(options: Omit<MockStorageEngineOptions, 'storage'> = {}): MockStorageEngine {
  return new MockStorageEngine({ ...options, storage: createMemoryStorage() });
}
