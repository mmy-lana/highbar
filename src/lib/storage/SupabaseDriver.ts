/**
 * Supabase storage driver: the "live" half of the dual-layer architecture.
 *
 * Reads go through PostgREST, writes go through the `cast_ballot` RPC (which
 * performs the atomic count increment and the fingerprint de-duplication inside
 * a single transaction), and result changes stream in over Supabase Realtime
 * `postgres_changes` subscriptions on `polls` and `poll_options`.
 *
 * The driver never trusts the caller: every identifier is shape-checked before
 * it is interpolated into a PostgREST filter, and every ballot is validated
 * client-side with the same rules the RPC enforces server-side, so a failure
 * surfaces as a typed `StorageError` instead of a silent no-op.
 */

import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import type {
  CastVotePayload,
  CastVoteReceipt,
  CreatedPollReference,
  CreatePollPayload,
  LiveVoteEvent,
  Poll,
  PollOption,
  PollOptionRow,
  PollRow,
  PollSummary,
  PollWithResults,
  RealtimePollDeltaEvent,
  StorageHealthReport,
  StorageMode,
} from '../../types';
import { ensureColorToken } from '../utils/colorContrast';
import { createEntropyToken } from '../utils/id';
import {
  POLL_UUID_PATTERN,
  StorageError,
  assertBallotSelection,
  buildPollWithResults,
  createTimeoutSignal,
  generatePollSlug,
  isPollIdentifier,
  mapPollOptionRowToPollOption,
  mapPollRowToPoll,
  sanitizeText,
  toPollSummary,
  toStorageError,
  validateCreatePollPayload,
  withTimeout,
  type PollChangeListener,
  type StorageDriver,
} from './StorageDriver';

type SupabaseChannel = ReturnType<SupabaseClient['channel']>;

const DEFAULT_ACTIVITY_LIMIT = 25;
const SLUG_ATTEMPTS = 3;

export interface SupabaseDriverOptions {
  readonly client: SupabaseClient;
  /** Endpoint shown in diagnostics; never contains credentials. */
  readonly endpoint: string;
  readonly mode: StorageMode;
  readonly healthTimeoutMs?: number;
  /**
   * ARCH-02: invoked whenever the Realtime socket changes state, so the hybrid
   * service can publish the new health to the UI. Without this the dashboard
   * kept `isRealtimeConnected: true` after a socket drop and never engaged its
   * polling fallback: the tallies simply froze with no visible reason.
   */
  readonly onHealthChange?: (report: StorageHealthReport) => void;
}

/** Realtime channel states this driver reacts to. */
export type RealtimeChannelStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED' | 'UNKNOWN';

const DISCONNECT_STATUSES: readonly RealtimeChannelStatus[] = ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'];

function normalizeRealtimeStatus(status: unknown): RealtimeChannelStatus {
  if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
    return status;
  }
  return 'UNKNOWN';
}

interface PollSubscriptionEntry {
  readonly channel: SupabaseChannel;
  readonly listeners: Set<PollChangeListener>;
}

/* -------------------------------------------------------------------------- */
/* Payload helpers                                                            */
/* -------------------------------------------------------------------------- */

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** Converts a Realtime payload into the domain delta event, when well formed. */
function toDeltaEvent(payload: unknown, table: RealtimePollDeltaEvent['table']): RealtimePollDeltaEvent | undefined {
  const record = asRecord(payload);
  const eventType = record.eventType;
  if (eventType !== 'INSERT' && eventType !== 'UPDATE' && eventType !== 'DELETE') {
    return undefined;
  }
  return {
    eventType,
    table,
    new: asRecord(record.new),
    old: asRecord(record.old),
  };
}

/**
 * Maps a PostgREST/RPC failure onto the shared error contract with user-facing
 * copy. Postgres raises `P0001` for the RPC's own `raise exception` statements,
 * `23505` for the unique fingerprint index, and `23503`/`23514` for constraint
 * violations; everything else is reported as an upstream failure.
 */
export function translateSupabaseError(error: PostgrestError): StorageError {
  const message = error.message ?? '';
  const normalized = message.toLowerCase();

  if (error.code === '23505' || normalized.includes('already cast') || normalized.includes('duplicate key')) {
    return new StorageError('already-voted', 'You have already cast a ballot for this poll.', { cause: error });
  }
  if (normalized.includes('not found')) {
    return new StorageError('poll-not-found', 'That poll no longer exists.', { cause: error });
  }
  if (normalized.includes('closed') || normalized.includes('expired')) {
    return new StorageError('poll-closed', 'This poll is closed and no longer accepting ballots.', { cause: error });
  }
  if (normalized.includes('multiple selections') || normalized.includes('exceed the maximum')) {
    return new StorageError('invalid-selection', 'Your selection is not valid for this poll.', { cause: error });
  }
  if (error.code === '23503' || error.code === '23514' || normalized.includes('violates')) {
    return new StorageError('validation-failed', 'The server rejected this ballot as invalid.', { cause: error });
  }
  return new StorageError('network-error', 'The live voting service rejected the request. Please retry.', {
    cause: error,
  });
}

/* -------------------------------------------------------------------------- */
/* Driver                                                                     */
/* -------------------------------------------------------------------------- */

export class SupabaseDriver implements StorageDriver {
  public readonly kind = 'supabase' as const;
  public readonly mode: StorageMode;

  private readonly client: SupabaseClient;
  private readonly endpoint: string;
  private readonly healthTimeoutMs: number;
  private readonly onHealthChange: ((report: StorageHealthReport) => void) | null;
  private readonly subscriptions = new Map<string, PollSubscriptionEntry>();

  private realtimeConnected = false;
  private lastRealtimeStatus: RealtimeChannelStatus = 'UNKNOWN';
  private disposed = false;
  private report: StorageHealthReport | null = null;

  public constructor(options: SupabaseDriverOptions) {
    this.client = options.client;
    this.endpoint = options.endpoint;
    this.mode = options.mode;
    this.healthTimeoutMs = options.healthTimeoutMs ?? 1500;
    this.onHealthChange = options.onHealthChange ?? null;
  }

  /* ---------------------------------------------------------------- lifecycle */

  public async initialize(): Promise<StorageHealthReport> {
    const startedAt = performanceNow();
    const checkedAt = new Date().toISOString();

    // `HybridDataService` keeps this instance across engine switches and calls
    // initialize() again when it returns to the live engine, so re-arm the
    // status gate that dispose() closed: a freshly created subscription must be
    // able to report its state even on a reused instance.
    this.disposed = false;

    try {
      let probe = this.client.from('polls').select('id').limit(1);
      const signal = createTimeoutSignal(this.healthTimeoutMs);
      if (signal) {
        probe = probe.abortSignal(signal);
      }
      const { error } = await withTimeout(
        probe,
        this.healthTimeoutMs,
        `Supabase health probe timed out after ${this.healthTimeoutMs}ms.`,
      );
      if (error) {
        throw new StorageError('network-error', error.message, { cause: error });
      }

      this.report = {
        engine: this.kind,
        mode: this.mode,
        status: 'healthy',
        isConfigured: true,
        isRealtimeConnected: this.realtimeConnected,
        measuredLatencyMs: Math.max(0, Math.round(performanceNow() - startedAt)),
        checkedAt,
        message:
          this.mode === 'supabase-docker'
            ? `Connected to local Docker Supabase at ${this.endpoint}.`
            : `Connected to hosted Supabase at ${this.endpoint}.`,
        endpoint: this.endpoint,
      };
    } catch (error) {
      const failure = toStorageError(error, 'network-error', 'Supabase is unreachable.');
      this.report = {
        engine: this.kind,
        mode: this.mode,
        status: 'degraded',
        isConfigured: true,
        isRealtimeConnected: false,
        measuredLatencyMs: Math.max(0, Math.round(performanceNow() - startedAt)),
        checkedAt,
        message: failure.message,
        endpoint: this.endpoint,
      };
    }

    return this.report;
  }

  public getHealth(): StorageHealthReport {
    return (
      this.report ?? {
        engine: this.kind,
        mode: this.mode,
        status: 'offline',
        isConfigured: true,
        isRealtimeConnected: false,
        measuredLatencyMs: 0,
        checkedAt: new Date().toISOString(),
        message: 'Live driver idle. Call initialize() before issuing reads or writes.',
        endpoint: this.endpoint,
      }
    );
  }

  public async dispose(): Promise<void> {
    const channels = Array.from(this.subscriptions.values(), (entry) => entry.channel);
    this.subscriptions.clear();
    this.realtimeConnected = false;
    this.lastRealtimeStatus = 'CLOSED';
    // Set before tearing the channels down: their CLOSED callbacks must not be
    // reported as a live-engine fault during an intentional shutdown.
    this.disposed = true;
    await Promise.all(
      channels.map(async (channel) => {
        try {
          await this.client.removeChannel(channel);
        } catch {
          // A socket that is already torn down needs no further cleanup.
        }
      }),
    );
  }

  /* ------------------------------------------------------------------- reads */

  public async getPoll(pollIdOrSlug: string, voterFingerprint: string): Promise<PollWithResults | null> {
    const poll = await this.loadPoll(pollIdOrSlug);
    if (!poll) {
      return null;
    }
    const options = await this.loadOptions(poll.id);
    const votedOptionIds = await this.loadVoterSelections(poll.id, voterFingerprint);
    return buildPollWithResults(poll, options, votedOptionIds, 1);
  }

  public async listPolls(): Promise<readonly PollSummary[]> {
    const { data, error } = await this.client
      .from('polls')
      .select('*')
      .order('updated_at', { ascending: false })
      .limit(50);

    if (error) {
      throw new StorageError('network-error', `Could not load polls: ${error.message}`, { cause: error });
    }

    const rows = (data ?? []) as PollRow[];
    const polls = rows.map(mapPollRowToPoll);
    if (polls.length === 0) {
      return [];
    }

    const options = await this.loadOptionsForPolls(polls.map((poll) => poll.id));
    return polls.map((poll) =>
      toPollSummary(
        poll,
        options.filter((option) => option.pollId === poll.id),
      ),
    );
  }

  public async getRecentActivity(
    pollId: string,
    limit: number = DEFAULT_ACTIVITY_LIMIT,
  ): Promise<readonly LiveVoteEvent[]> {
    const safeLimit = Math.max(1, Math.trunc(limit));

    // DATA-04: read sanitized audit events through the SECURITY DEFINER RPC
    // rather than attempting a raw SELECT against the ungranted `votes` table.
    const { data, error } = await this.client.rpc('get_recent_poll_activity', {
      p_poll_id: pollId,
      p_limit: safeLimit,
    });

    if (error || !Array.isArray(data)) {
      return [];
    }

    return data
      .map((row: unknown): LiveVoteEvent | null => {
        if (row === null || typeof row !== 'object') {
          return null;
        }
        const candidate = row as {
          readonly id?: unknown;
          readonly poll_id?: unknown;
          readonly option_id?: unknown;
          readonly created_at?: unknown;
          readonly fingerprint_preview?: unknown;
          readonly option_text?: unknown;
          readonly color_token?: unknown;
        };

        if (
          typeof candidate.id !== 'string' ||
          typeof candidate.poll_id !== 'string' ||
          typeof candidate.option_id !== 'string' ||
          typeof candidate.created_at !== 'string' ||
          typeof candidate.fingerprint_preview !== 'string' ||
          typeof candidate.option_text !== 'string' ||
          typeof candidate.color_token !== 'string'
        ) {
          return null;
        }

        return {
          id: candidate.id,
          pollId: candidate.poll_id,
          optionId: candidate.option_id,
          optionText: candidate.option_text,
          colorToken: candidate.color_token,
          createdAt: candidate.created_at,
          fingerprintPreview: candidate.fingerprint_preview,
          source: 'remote',
        };
      })
      .filter((event): event is LiveVoteEvent => event !== null);
  }

  /* ------------------------------------------------------------------ writes */

  public async castVote(payload: CastVotePayload): Promise<CastVoteReceipt> {
    const poll = await this.loadPoll(payload.pollId);
    if (!poll) {
      throw new StorageError('poll-not-found', 'That poll no longer exists.');
    }

    const options = await this.loadOptions(poll.id);
    const selections = assertBallotSelection(payload, poll, options, new Date());

    const { error } = await this.client.rpc('cast_ballot', {
      p_poll_id: poll.id,
      p_option_ids: selections,
      p_voter_fingerprint: payload.voterFingerprint,
      // DATA-03: Postgres raises 22P02 for '' cast to uuid, which would abort the
      // whole RPC. Blank or whitespace-only identities collapse to NULL. The
      // server ignores this value outright and attributes the ballot from the
      // verified JWT claim (SEC-02).
      p_user_id: payload.userId && payload.userId.trim() !== '' ? payload.userId.trim() : null,
    });

    if (error) {
      throw translateSupabaseError(error);
    }

    return {
      pollId: poll.id,
      optionIds: selections,
      engine: this.kind,
      recordedAt: new Date().toISOString(),
    };
  }

  public async createPoll(payload: CreatePollPayload): Promise<CreatedPollReference> {
    const issues = validateCreatePollPayload(payload, new Date());
    if (issues.length > 0) {
      const [first] = issues;
      throw new StorageError('validation-failed', first.message, {
        details: issues.map((issue) => issue.message),
      });
    }

    const title = sanitizeText(payload.title);
    const description = sanitizeText(payload.description);
    const category = sanitizeText(payload.category);
    const maxChoices = payload.allowMultiple ? Math.max(1, Math.trunc(payload.maxChoices)) : 1;

    const optionPayload = payload.options.map((option, index) => ({
      text: sanitizeText(option.text),
      color_token: ensureColorToken(option.colorToken, index),
      order_index: index,
    }));

    let created: { readonly id: string; readonly slug: string } | null = null;
    let lastError: PostgrestError | null = null;

    for (let attempt = 0; attempt < SLUG_ATTEMPTS && created === null; attempt += 1) {
      const slug = generatePollSlug(title, createEntropyToken(6));

      // SEC-01/DATA-01: poll and options are written by one SECURITY DEFINER
      // function, so a failure cannot leave a poll with no options behind (the
      // old two-step insert relied on a client-side rollback that RLS denied).
      const { data, error } = await this.client.rpc('create_poll_with_options', {
        p_title: title,
        p_description: description,
        p_category: category,
        p_slug: slug,
        p_expires_at: payload.expiresAt,
        p_allow_multiple: payload.allowMultiple,
        p_max_choices: maxChoices,
        p_options: optionPayload,
      });

      if (error) {
        lastError = error;
        // 23505 = unique violation on the slug index; retry with fresh entropy.
        if (error.code === '23505') {
          continue;
        }
        if (isMissingRpcError(error)) {
          throw new StorageError(
            'storage-unavailable',
            'Live poll authoring requires the latest database migration (create_poll_with_options).',
            { cause: error },
          );
        }
        throw new StorageError('network-error', `Could not create the poll: ${error.message}`, { cause: error });
      }

      const rows: unknown = data;
      const row = Array.isArray(rows) ? rows[0] : rows;
      if (row !== null && typeof row === 'object') {
        const candidate = row as { readonly poll_id?: unknown; readonly slug?: unknown };
        if (typeof candidate.poll_id === 'string' && typeof candidate.slug === 'string') {
          created = { id: candidate.poll_id, slug: candidate.slug };
        }
      }
    }

    if (created === null) {
      throw new StorageError(
        'network-error',
        lastError
          ? `Could not reserve a unique poll URL: ${lastError.message}`
          : 'Could not reserve a unique poll URL. Please retry.',
      );
    }

    return { pollId: created.id, slug: created.slug };
  }

  /* ------------------------------------------------------------- subscriptions */

  public subscribeToPoll(pollId: string, listener: PollChangeListener): () => void {
    const existing = this.subscriptions.get(pollId);
    if (existing) {
      existing.listeners.add(listener);
      return () => this.releaseListener(pollId, listener);
    }

    const channel = this.client.channel(`poll_channel_${pollId}`);
    const entry: PollSubscriptionEntry = { channel, listeners: new Set([listener]) };
    // Register before subscribing so the status callback can always tell a live
    // subscription from a channel that has already been released.
    this.subscriptions.set(pollId, entry);

    const emit = (payload: unknown, table: RealtimePollDeltaEvent['table']): void => {
      this.dispatch(pollId, this.nowIso(), toDeltaEvent(payload, table));
    };

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'poll_options', filter: `poll_id=eq.${pollId}` },
      (payload: unknown) => emit(payload, 'poll_options'),
    );

    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'polls', filter: `id=eq.${pollId}` },
      (payload: unknown) => emit(payload, 'polls'),
    );

    channel.subscribe((status: unknown) => {
      const normalized = normalizeRealtimeStatus(status);

      // A channel that is no longer subscribed to (engine switch, unmount,
      // dispose) emits CLOSED as part of its teardown; that is not a fault and
      // must not be reported as one.
      if (this.disposed || this.subscriptions.get(pollId)?.channel !== channel) {
        return;
      }

      this.realtimeConnected = normalized === 'SUBSCRIBED';
      this.lastRealtimeStatus = normalized;
      this.publishRealtimeHealth(normalized);
    });

    return () => this.releaseListener(pollId, listener);
  }

  /* ------------------------------------------------------------------ internals */

  /** Latest Realtime channel state observed by this driver. */
  public getRealtimeStatus(): RealtimeChannelStatus {
    return this.lastRealtimeStatus;
  }

  /**
   * Rebuilds the health report for the current socket state and hands it to the
   * hybrid service (ARCH-02).
   *
   * `status` deliberately stays `healthy` while the socket is down: the REST
   * and RPC paths are untouched, and marking the engine degraded would make
   * `HybridDataService.refreshConnection` switch to the offline engine — sending
   * the next ballot to local storage instead of Postgres. The disconnect is
   * reported through `isRealtimeConnected` and the message, which is exactly
   * what `usePollRealtime` reads to start polling.
   */
  private publishRealtimeHealth(status: RealtimeChannelStatus): void {
    const previous = this.report ?? this.getHealth();
    const isDisconnected = DISCONNECT_STATUSES.includes(status);
    const connectedMessage =
      this.mode === 'supabase-docker'
        ? `Connected to local Docker Supabase at ${this.endpoint}.`
        : `Connected to hosted Supabase at ${this.endpoint}.`;

    const next: StorageHealthReport = {
      ...previous,
      status: previous.status === 'offline' ? 'offline' : 'healthy',
      isRealtimeConnected: this.realtimeConnected,
      checkedAt: new Date().toISOString(),
      message: this.realtimeConnected
        ? `${connectedMessage} Realtime channel subscribed.`
        : isDisconnected
          ? `Realtime channel ${status}. Writes still go to Supabase; the dashboard polls for updates until the socket recovers.`
          : previous.message,
    };

    this.report = next;

    if (this.onHealthChange !== null) {
      try {
        this.onHealthChange(next);
      } catch {
        // A faulty observer must not break the realtime callback itself.
      }
    }
  }

  /** True when at least one Realtime channel reports SUBSCRIBED. */
  public isRealtimeConnected(): boolean {
    return this.realtimeConnected;
  }

  private nowIso(): string {
    return new Date().toISOString();
  }

  private dispatch(
    pollId: string,
    receivedAt: string,
    delta: RealtimePollDeltaEvent | undefined,
  ): void {
    const entry = this.subscriptions.get(pollId);
    if (!entry) {
      return;
    }
    entry.listeners.forEach((listener) => {
      try {
        listener({ pollId, source: 'supabase-realtime', receivedAt, delta });
      } catch {
        // One faulty listener must not stop the others.
      }
    });
  }

  private releaseListener(pollId: string, listener: PollChangeListener): void {
    const entry = this.subscriptions.get(pollId);
    if (!entry) {
      return;
    }
    entry.listeners.delete(listener);
    if (entry.listeners.size > 0) {
      return;
    }
    this.subscriptions.delete(pollId);
    void this.client.removeChannel(entry.channel).catch(() => undefined);
  }

  private async loadPoll(pollIdOrSlug: string): Promise<Poll | null> {
    const identifier = pollIdOrSlug.trim();
    if (!isPollIdentifier(identifier)) {
      return null;
    }

    const base = this.client.from('polls').select('*');
    const filtered = POLL_UUID_PATTERN.test(identifier)
      ? base.eq('id', identifier)
      : base.eq('slug', identifier);

    const { data, error } = await filtered.maybeSingle();
    if (error) {
      throw new StorageError('network-error', `Could not load the poll: ${error.message}`, { cause: error });
    }
    if (!data) {
      return null;
    }
    return mapPollRowToPoll(data as PollRow);
  }

  private async loadOptions(pollId: string): Promise<readonly PollOption[]> {
    const { data, error } = await this.client
      .from('poll_options')
      .select('*')
      .eq('poll_id', pollId)
      .order('order_index', { ascending: true });

    if (error) {
      throw new StorageError('network-error', `Could not load poll options: ${error.message}`, { cause: error });
    }

    return ((data ?? []) as PollOptionRow[]).map((row, index) => mapPollOptionRowToPollOption(row, index));
  }

  private async loadOptionsForPolls(pollIds: readonly string[]): Promise<readonly PollOption[]> {
    if (pollIds.length === 0) {
      return [];
    }
    const { data, error } = await this.client
      .from('poll_options')
      .select('*')
      .in('poll_id', [...pollIds])
      .order('order_index', { ascending: true });

    if (error) {
      throw new StorageError('network-error', `Could not load poll options: ${error.message}`, { cause: error });
    }

    return ((data ?? []) as PollOptionRow[]).map((row, index) => mapPollOptionRowToPollOption(row, index));
  }

  private async loadVoterSelections(pollId: string, voterFingerprint: string): Promise<readonly string[]> {
    const fingerprint = voterFingerprint.trim();
    if (fingerprint === '') {
      return [];
    }

    // DATA-01: `public.votes` has no client-facing SELECT policy and must not get
    // one, so the previous direct table read always returned zero rows and
    // `hasUserVoted` was false on every reload — the booth offered a ballot the
    // server would then reject. The SECURITY DEFINER RPC resolves exactly one
    // fingerprint without exposing the audit trail.
    const { data, error } = await this.client.rpc('get_voter_ballot', {
      p_poll_id: pollId,
      p_voter_fingerprint: fingerprint,
    });

    if (error) {
      // De-duplication is still enforced inside `cast_ballot`; a failed lookup
      // only degrades the "you already voted" affordance.
      return [];
    }

    const rows: unknown = data;
    return toOptionIdList(rows);
  }
}

/** Normalises the `get_voter_ballot` result set (or a bare option id list) to ids. */
function toOptionIdList(rows: unknown): readonly string[] {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows
    .map((row: unknown): string | null => {
      if (typeof row === 'string') {
        return row;
      }
      if (row !== null && typeof row === 'object' && 'option_id' in row) {
        const value = (row as { readonly option_id?: unknown }).option_id;
        return typeof value === 'string' ? value : null;
      }
      return null;
    })
    .filter((optionId): optionId is string => optionId !== null);
}

/** True when PostgREST cannot see the RPC, i.e. the migration has not been applied. */
function isMissingRpcError(error: PostgrestError): boolean {
  if (error.code === 'PGRST202') {
    return true;
  }
  return /could not find the function|function .* does not exist/i.test(error.message ?? '');
}

function performanceNow(): number {
  const perf = (globalThis as { performance?: Performance }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}
