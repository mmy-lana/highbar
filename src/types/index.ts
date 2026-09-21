/**
 * Domain contracts for the HIGHBAR realtime polling engine.
 *
 * The types in this module are intentionally dependency free and side-effect free:
 * they are consumed by the storage drivers, the realtime hooks and the UI layer,
 * and they are the single source of truth for every payload that crosses a layer
 * boundary.
 */

/* -------------------------------------------------------------------------- */
/* Storage engine taxonomy                                                    */
/* -------------------------------------------------------------------------- */

/** Fully qualified operating mode of the active data layer. */
export type StorageMode = 'supabase-docker' | 'supabase-cloud' | 'offline-mock';

/** Coarse engine identifier used for status reporting and manual engine pinning. */
export type StorageEngineKind = 'supabase' | 'offline-mock';

/** Resolution state of a poll at a given instant. */
export type PollStatus = 'open' | 'closed' | 'expired';

/** Health classification of the active driver. */
export type StorageHealthStatus = 'healthy' | 'degraded' | 'offline';

/* -------------------------------------------------------------------------- */
/* Core domain models                                                         */
/* -------------------------------------------------------------------------- */

export interface PollOption {
  readonly id: string;
  readonly pollId: string;
  readonly text: string;
  readonly orderIndex: number;
  readonly voteCount: number;
  readonly colorToken: string;
  readonly createdAt: string;
}

export interface Poll {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly slug: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt: string | null;
  readonly isClosed: boolean;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly requireAuth: boolean;
  readonly createdBy: string | null;
  readonly totalVotes: number;
}

export interface CalculatedPollOption extends PollOption {
  /** Exact Hare-Niemeyer adjusted percentage (0 - 100; all options sum to exactly 100). */
  readonly percentage: number;
  /** True when the option holds the highest vote count (ties produce multiple leaders). */
  readonly isLeading: boolean;
  /** True when the option shares the top position with at least one other option. */
  readonly isTied: boolean;
  /** Vote gap to the leading option (0 for leaders). */
  readonly deltaFromLeader: number;
  /** 1-based competition rank; tied options share the same rank. */
  readonly rank: number;
}

export interface PollWithResults extends Poll {
  readonly options: readonly CalculatedPollOption[];
  readonly hasUserVoted: boolean;
  readonly userSelectedOptionIds: readonly string[];
  readonly status: PollStatus;
  /** Ids of every option currently tied for first place. */
  readonly leadingOptionIds: readonly string[];
  /** Sum of every option vote count; the denominator behind `percentage`. */
  readonly totalSelections: number;
}

/* -------------------------------------------------------------------------- */
/* Write payloads & receipts                                                  */
/* -------------------------------------------------------------------------- */

export interface CastVotePayload {
  readonly pollId: string;
  readonly optionIds: readonly string[];
  readonly voterFingerprint: string;
  readonly userId?: string | null;
}

export interface CreatePollPayload {
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly expiresAt: string | null;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly options: readonly {
    readonly text: string;
    readonly colorToken: string;
  }[];
}

export interface CastVoteReceipt {
  readonly pollId: string;
  readonly optionIds: readonly string[];
  readonly engine: StorageEngineKind;
  readonly recordedAt: string;
}

export interface CreatedPollReference {
  readonly pollId: string;
  readonly slug: string;
}

/* -------------------------------------------------------------------------- */
/* Realtime & activity contracts                                              */
/* -------------------------------------------------------------------------- */

export interface RealtimePollDeltaEvent {
  readonly eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  readonly table: 'poll_options' | 'polls';
  readonly new: Record<string, unknown>;
  readonly old: Record<string, unknown>;
}

export interface LiveVoteEvent {
  readonly id: string;
  readonly pollId: string;
  readonly optionId: string;
  readonly optionText: string;
  readonly colorToken: string;
  readonly createdAt: string;
  /** First 8 characters of the voter fingerprint; never the full fingerprint. */
  readonly fingerprintPreview: string;
  readonly source: 'seed' | 'local' | 'remote';
}

export interface VoterIdentity {
  readonly fingerprint: string;
  readonly clientUuid: string;
  readonly deviceSummary: string;
}

/* -------------------------------------------------------------------------- */
/* Persistence row contracts (snake_case Postgres / JSON-on-disk shapes)      */
/* -------------------------------------------------------------------------- */

export interface PollRow {
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly category: string;
  readonly slug: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly expires_at: string | null;
  readonly is_closed: boolean;
  readonly allow_multiple: boolean;
  readonly max_choices: number;
  readonly require_auth: boolean;
  readonly created_by: string | null;
  /** Postgres `bigint` may arrive as a string through PostgREST. */
  readonly total_votes: number | string;
}

export interface PollOptionRow {
  readonly id: string;
  readonly poll_id: string;
  readonly text: string;
  readonly order_index: number;
  readonly vote_count: number | string;
  readonly color_token: string;
  readonly created_at: string;
}

export interface VoteRow {
  readonly id: string;
  readonly poll_id: string;
  readonly option_id: string;
  readonly user_id: string | null;
  readonly voter_fingerprint: string;
  readonly created_at: string;
}

/** Audit record persisted by the offline engine (mirrors the `public.votes` table). */
export interface MockVoteRecord {
  readonly id: string;
  readonly pollId: string;
  readonly optionId: string;
  readonly voterFingerprint: string;
  readonly createdAt: string;
  /** Distinguishes shipped demo ballots from ballots cast in this browser. */
  readonly origin: 'seed' | 'local';
}

/* -------------------------------------------------------------------------- */
/* Aggregates & status                                                        */
/* -------------------------------------------------------------------------- */

export interface PollSummary {
  readonly id: string;
  readonly title: string;
  readonly slug: string;
  readonly category: string;
  readonly totalVotes: number;
  readonly optionCount: number;
  readonly isClosed: boolean;
  readonly status: PollStatus;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
}

export interface StorageHealthReport {
  readonly engine: StorageEngineKind;
  readonly mode: StorageMode;
  readonly status: StorageHealthStatus;
  /** True when the engine has everything it needs to serve reads and writes. */
  readonly isConfigured: boolean;
  /** True when live push updates are flowing (Supabase Realtime or BroadcastChannel). */
  readonly isRealtimeConnected: boolean;
  readonly measuredLatencyMs: number;
  readonly checkedAt: string;
  readonly message: string;
  readonly endpoint: string | null;
}
