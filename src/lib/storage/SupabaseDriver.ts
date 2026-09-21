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
  VoteRow,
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
  private readonly subscriptions = new Map<string, PollSubscriptionEntry>();

  private realtimeConnected = false;
  private report: StorageHealthReport | null = null;

  public constructor(options: SupabaseDriverOptions) {
    this.client = options.client;
    this.endpoint = options.endpoint;
    this.mode = options.mode;
    this.healthTimeoutMs = options.healthTimeoutMs ?? 1500;
  }

  /* ---------------------------------------------------------------- lifecycle */

  public async initialize(): Promise<StorageHealthReport> {
    const startedAt = performanceNow();
    const checkedAt = new Date().toISOString();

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
    const { data, error } = await this.client
      .from('votes')
      .select('id,poll_id,option_id,user_id,voter_fingerprint,created_at')
      .eq('poll_id', pollId)
      .order('created_at', { ascending: false })
      .limit(safeLimit);

    if (error) {
      // The reference schema grants no SELECT policy on `public.votes`, so the
      // activity feed legitimately returns nothing until one is added.
      return [];
    }

    const rows = (data ?? []) as VoteRow[];
    if (rows.length === 0) {
      return [];
    }

    const optionById = new Map((await this.loadOptions(pollId)).map((option) => [option.id, option] as const));

    return rows
      .map((row): LiveVoteEvent | null => {
        const option = optionById.get(row.option_id);
        if (!option) {
          return null;
        }
        return {
          id: row.id,
          pollId: row.poll_id,
          optionId: row.option_id,
          optionText: option.text,
          colorToken: option.colorToken,
          createdAt: row.created_at,
          fingerprintPreview: row.voter_fingerprint.slice(0, 8),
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
      p_user_id: payload.userId ?? null,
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

    let created: { readonly id: string; readonly slug: string } | null = null;
    let lastError: PostgrestError | null = null;

    for (let attempt = 0; attempt < SLUG_ATTEMPTS && created === null; attempt += 1) {
      const slug = generatePollSlug(title, createEntropyToken(6));
      const { data, error } = await this.client
        .from('polls')
        .insert({
          title,
          description,
          category,
          slug,
          expires_at: payload.expiresAt,
          allow_multiple: payload.allowMultiple,
          max_choices: maxChoices,
          require_auth: false,
          total_votes: 0,
        })
        .select('id, slug')
        .single();

      if (error) {
        lastError = error;
        // 23505 = unique violation on the slug index; retry with fresh entropy.
        if (error.code === '23505') {
          continue;
        }
        throw new StorageError('network-error', `Could not create the poll: ${error.message}`, { cause: error });
      }

      const row = data as { id?: unknown; slug?: unknown } | null;
      if (row && typeof row.id === 'string' && typeof row.slug === 'string') {
        created = { id: row.id, slug: row.slug };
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

    const optionRows = payload.options.map((option, index) => ({
      poll_id: created.id,
      text: sanitizeText(option.text),
      order_index: index,
      color_token: ensureColorToken(option.colorToken, index),
      vote_count: 0,
    }));

    const { error: optionError } = await this.client.from('poll_options').insert(optionRows);
    if (optionError) {
      // Best-effort rollback so a half-created poll never shows up in the dashboard.
      try {
        await this.client.from('polls').delete().eq('id', created.id);
      } catch {
        // RLS may forbid the delete; the surfaced error below is what matters.
      }
      throw new StorageError('network-error', `Poll options could not be saved: ${optionError.message}`, {
        cause: optionError,
      });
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
      const normalized = typeof status === 'string' ? status : '';
      this.realtimeConnected = normalized === 'SUBSCRIBED';
      if (this.report) {
        this.report = { ...this.report, isRealtimeConnected: this.realtimeConnected };
      }
      if (normalized === 'CHANNEL_ERROR' || normalized === 'TIMED_OUT') {
        // Realtime is best effort: the hooks fall back to polling/refetch.
        this.realtimeConnected = false;
      }
    });

    this.subscriptions.set(pollId, entry);

    return () => this.releaseListener(pollId, listener);
  }

  /* ------------------------------------------------------------------ internals */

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
    if (voterFingerprint.trim() === '') {
      return [];
    }
    const { data, error } = await this.client
      .from('votes')
      .select('option_id')
      .eq('poll_id', pollId)
      .eq('voter_fingerprint', voterFingerprint);

    if (error) {
      // Ballot de-duplication is enforced by the `cast_ballot` RPC, which runs as
      // the table owner; a missing SELECT policy on `public.votes` only hides the
      // voter's own history from this convenience lookup.
      return [];
    }

    return ((data ?? []) as { readonly option_id?: unknown }[])
      .map((row) => (typeof row.option_id === 'string' ? row.option_id : null))
      .filter((optionId): optionId is string => optionId !== null);
  }
}

function performanceNow(): number {
  const perf = (globalThis as { performance?: Performance }).performance;
  return perf && typeof perf.now === 'function' ? perf.now() : Date.now();
}
