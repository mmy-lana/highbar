/**
 * Storage driver contract plus the pure helpers both drivers share.
 *
 * Everything in this module is runtime agnostic: the Supabase driver, the
 * offline broadcast engine and the hybrid facade all map their raw rows through
 * these functions, which guarantees identical percentages, rankings and status
 * resolution no matter which engine is active.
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
  PollOptionRow,
  PollRow,
  PollStatus,
  PollSummary,
  PollWithResults,
  RealtimePollDeltaEvent,
  StorageEngineKind,
  StorageHealthReport,
  StorageMode,
} from '../../types';
import { calculateExactPercentages } from '../utils/hareNiemeyer';
import { ensureColorToken, isHexColor } from '../utils/colorContrast';
import { createEntropyToken } from '../utils/id';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export type StorageErrorCode =
  | 'not-initialized'
  | 'poll-not-found'
  | 'poll-closed'
  | 'already-voted'
  | 'invalid-selection'
  | 'validation-failed'
  | 'network-error'
  | 'storage-unavailable'
  | 'unknown';

/**
 * Single error type crossing the data layer. The `code` is what the UI switches
 * on; `message` is already user facing and safe to render verbatim.
 */
export class StorageError extends Error {
  public readonly code: StorageErrorCode;
  public readonly details: readonly string[];

  public constructor(
    code: StorageErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly details?: readonly string[] } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'StorageError';
    this.code = code;
    this.details = options.details ?? [];
  }
}

/** Type guard for the data layer's error contract. */
export function isStorageError(error: unknown): error is StorageError {
  return error instanceof StorageError;
}

/** Normalizes any thrown value into a `StorageError`. */
export function toStorageError(
  error: unknown,
  fallbackCode: StorageErrorCode = 'unknown',
  fallbackMessage = 'The data layer rejected the request. Please retry.',
): StorageError {
  if (isStorageError(error)) {
    return error;
  }
  if (error instanceof Error && error.message.trim() !== '') {
    return new StorageError(fallbackCode, error.message, { cause: error });
  }
  return new StorageError(fallbackCode, fallbackMessage, { cause: error });
}

/* -------------------------------------------------------------------------- */
/* Limits, validation & identifiers                                           */
/* -------------------------------------------------------------------------- */

export const POLL_LIMITS = {
  minTitleLength: 3,
  maxTitleLength: 200,
  maxDescriptionLength: 600,
  minCategoryLength: 2,
  maxCategoryLength: 40,
  minOptions: 2,
  maxOptions: 8,
  maxOptionTextLength: 160,
  minOptionTextLength: 1,
  maxExpiryDays: 365,
} as const;

export interface PollValidationIssue {
  readonly field: string;
  readonly message: string;
}

/** UUID v1-v5 shape, used to decide between id and slug lookups. */
export const POLL_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Slug shape accepted by the router and by the Postgres unique index. */
export const POLL_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** True when the value is safe to interpolate into a PostgREST filter. */
export function isPollIdentifier(value: string): boolean {
  const trimmed = value.trim();
  return POLL_UUID_PATTERN.test(trimmed) || (POLL_SLUG_PATTERN.test(trimmed) && trimmed.length <= 80);
}

/** Collapses whitespace and trims; used before persisting any user text. */
export function sanitizeText(value: string): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Coerces PostgREST `bigint`/numeric echoes into a finite, non-negative number. */
export function toSafeNumber(value: unknown, fallback: number = 0): number {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.max(0, Math.trunc(numeric));
}

/** Builds a unique, URL-safe slug from a poll title plus an entropy suffix. */
export function generatePollSlug(title: string, entropy: string = createEntropyToken()): string {
  const base = sanitizeText(title)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const suffix = entropy
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 6);
  return `${base === '' ? 'poll' : base}-${suffix === '' ? createEntropyToken(4) : suffix}`;
}

/** Validates a poll creation payload before any write is attempted. */
export function validateCreatePollPayload(
  payload: CreatePollPayload,
  now: Date = new Date(),
): readonly PollValidationIssue[] {
  const issues: PollValidationIssue[] = [];
  const title = sanitizeText(payload.title);
  const description = sanitizeText(payload.description);
  const category = sanitizeText(payload.category);

  if (title.length < POLL_LIMITS.minTitleLength) {
    issues.push({ field: 'title', message: `Title needs at least ${POLL_LIMITS.minTitleLength} characters.` });
  }
  if (title.length > POLL_LIMITS.maxTitleLength) {
    issues.push({ field: 'title', message: `Title cannot exceed ${POLL_LIMITS.maxTitleLength} characters.` });
  }
  if (description.length > POLL_LIMITS.maxDescriptionLength) {
    issues.push({
      field: 'description',
      message: `Description cannot exceed ${POLL_LIMITS.maxDescriptionLength} characters.`,
    });
  }
  if (category.length < POLL_LIMITS.minCategoryLength || category.length > POLL_LIMITS.maxCategoryLength) {
    issues.push({
      field: 'category',
      message: `Category must be between ${POLL_LIMITS.minCategoryLength} and ${POLL_LIMITS.maxCategoryLength} characters.`,
    });
  }
  if (payload.options.length < POLL_LIMITS.minOptions) {
    issues.push({ field: 'options', message: `A poll needs at least ${POLL_LIMITS.minOptions} options.` });
  }
  if (payload.options.length > POLL_LIMITS.maxOptions) {
    issues.push({ field: 'options', message: `A poll supports at most ${POLL_LIMITS.maxOptions} options.` });
  }

  const seenTexts = new Set<string>();
  payload.options.forEach((option, index) => {
    const text = sanitizeText(option.text);
    if (text.length < POLL_LIMITS.minOptionTextLength) {
      issues.push({ field: `options.${index}`, message: `Option ${index + 1} cannot be empty.` });
    }
    if (text.length > POLL_LIMITS.maxOptionTextLength) {
      issues.push({
        field: `options.${index}`,
        message: `Option ${index + 1} cannot exceed ${POLL_LIMITS.maxOptionTextLength} characters.`,
      });
    }
    const normalized = text.toLowerCase();
    if (text !== '' && seenTexts.has(normalized)) {
      issues.push({ field: `options.${index}`, message: `Option ${index + 1} duplicates another option.` });
    }
    seenTexts.add(normalized);
    if (!isHexColor(option.colorToken)) {
      issues.push({ field: `options.${index}`, message: `Option ${index + 1} has an invalid colour token.` });
    }
  });

  if (payload.allowMultiple) {
    if (!Number.isInteger(payload.maxChoices) || payload.maxChoices < 1) {
      issues.push({ field: 'maxChoices', message: 'Maximum choices must be a whole number of at least 1.' });
    } else if (payload.maxChoices > payload.options.length) {
      issues.push({
        field: 'maxChoices',
        message: 'Maximum choices cannot exceed the number of options.',
      });
    }
  }

  if (payload.expiresAt !== null) {
    const expiry = new Date(payload.expiresAt);
    if (Number.isNaN(expiry.getTime())) {
      issues.push({ field: 'expiresAt', message: 'Expiry must be a valid date.' });
    } else if (expiry.getTime() <= now.getTime()) {
      issues.push({ field: 'expiresAt', message: 'Expiry must be in the future.' });
    } else if (expiry.getTime() - now.getTime() > POLL_LIMITS.maxExpiryDays * 86_400_000) {
      issues.push({
        field: 'expiresAt',
        message: `Expiry cannot be more than ${POLL_LIMITS.maxExpiryDays} days away.`,
      });
    }
  }

  return issues;
}

/* -------------------------------------------------------------------------- */
/* Status resolution                                                          */
/* -------------------------------------------------------------------------- */

/** Resolves whether a poll is open, closed or expired at the supplied instant. */
export function resolvePollStatus(poll: Poll, now: Date = new Date()): PollStatus {
  if (poll.isClosed) {
    return 'closed';
  }
  if (poll.expiresAt !== null) {
    const expiry = new Date(poll.expiresAt);
    if (!Number.isNaN(expiry.getTime()) && now.getTime() >= expiry.getTime()) {
      return 'expired';
    }
  }
  return 'open';
}

/** True when the poll still accepts ballots. */
export function isPollAcceptingVotes(poll: Poll, now: Date = new Date()): boolean {
  return resolvePollStatus(poll, now) === 'open';
}

/* -------------------------------------------------------------------------- */
/* Ballot validation                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Validates a ballot against the poll definition before it reaches an engine.
 * Mirrors the guards inside the `cast_ballot` RPC so offline and live modes
 * reject the exact same ballots with the exact same messages.
 */
export function assertBallotSelection(
  payload: CastVotePayload,
  poll: Poll,
  options: readonly PollOption[],
  now: Date = new Date(),
): readonly string[] {
  const uniqueOptionIds = Array.from(new Set(payload.optionIds));

  if (payload.voterFingerprint.trim() === '') {
    throw new StorageError('validation-failed', 'Voter identity could not be resolved. Reload the page and retry.');
  }
  if (uniqueOptionIds.length === 0) {
    throw new StorageError('invalid-selection', 'Select at least one option before casting your ballot.');
  }
  if (uniqueOptionIds.length !== payload.optionIds.length) {
    throw new StorageError('invalid-selection', 'A ballot cannot contain the same option twice.');
  }

  const status = resolvePollStatus(poll, now);
  if (status === 'closed') {
    throw new StorageError('poll-closed', 'This poll is closed and no longer accepting ballots.');
  }
  if (status === 'expired') {
    throw new StorageError('poll-closed', 'This poll has expired and no longer accepting ballots.');
  }

  if (!poll.allowMultiple && uniqueOptionIds.length > 1) {
    throw new StorageError('invalid-selection', 'This poll accepts a single choice only.');
  }
  const maxChoices = Math.max(poll.maxChoices, 1);
  if (poll.allowMultiple && uniqueOptionIds.length > maxChoices) {
    throw new StorageError('invalid-selection', `Select at most ${maxChoices} options for this poll.`);
  }

  const knownOptionIds = new Set(options.map((option) => option.id));
  const unknown = uniqueOptionIds.filter((optionId) => !knownOptionIds.has(optionId));
  if (unknown.length > 0) {
    throw new StorageError('invalid-selection', 'One or more selected options are not part of this poll.');
  }

  return uniqueOptionIds;
}

/* -------------------------------------------------------------------------- */
/* Row mapping                                                                */
/* -------------------------------------------------------------------------- */

export function mapPollRowToPoll(row: PollRow): Poll {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? '',
    category: row.category,
    slug: row.slug,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    isClosed: Boolean(row.is_closed),
    allowMultiple: Boolean(row.allow_multiple),
    maxChoices: Math.max(toSafeNumber(row.max_choices, 1), 1),
    requireAuth: Boolean(row.require_auth),
    createdBy: row.created_by,
    totalVotes: toSafeNumber(row.total_votes),
  };
}

export function mapPollOptionRowToPollOption(row: PollOptionRow, fallbackIndex: number = 0): PollOption {
  return {
    id: row.id,
    pollId: row.poll_id,
    text: row.text,
    orderIndex: toSafeNumber(row.order_index, fallbackIndex),
    voteCount: toSafeNumber(row.vote_count),
    colorToken: ensureColorToken(row.color_token, fallbackIndex),
    createdAt: row.created_at,
  };
}

/** Builds the fully calculated read model consumed by the UI. */
export function buildPollWithResults(
  poll: Poll,
  options: readonly PollOption[],
  userSelectedOptionIds: readonly string[],
  precision: number = 1,
  now: Date = new Date(),
): PollWithResults {
  const orderedOptions = [...options].sort(
    (a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id),
  );

  const percentages = calculateExactPercentages(
    orderedOptions.map((option) => ({ id: option.id, voteCount: option.voteCount })),
    precision,
  );

  const totalSelections = orderedOptions.reduce((sum, option) => sum + option.voteCount, 0);
  const leadingVoteCount = orderedOptions.reduce((max, option) => Math.max(max, option.voteCount), 0);
  const leadingOptionIds =
    leadingVoteCount > 0
      ? orderedOptions.filter((option) => option.voteCount === leadingVoteCount).map((option) => option.id)
      : [];
  const isTiedLead = leadingOptionIds.length > 1;

  const calculatedOptions = orderedOptions.map((option) => {
    const isLeading = leadingVoteCount > 0 && option.voteCount === leadingVoteCount;
    const rank =
      totalSelections === 0
        ? 1
        : orderedOptions.filter((candidate) => candidate.voteCount > option.voteCount).length + 1;
    return {
      ...option,
      percentage: percentages.get(option.id) ?? 0,
      isLeading,
      isTied: isLeading && isTiedLead,
      deltaFromLeader: leadingVoteCount - option.voteCount,
      rank,
    };
  });

  const uniqueSelections = Array.from(new Set(userSelectedOptionIds));

  return {
    ...poll,
    options: calculatedOptions,
    hasUserVoted: uniqueSelections.length > 0,
    userSelectedOptionIds: uniqueSelections,
    status: resolvePollStatus(poll, now),
    leadingOptionIds,
    totalSelections,
  };
}

/** Projects a poll into the lightweight shape used by navigation and headers. */
export function toPollSummary(
  poll: Poll,
  options: readonly PollOption[],
  now: Date = new Date(),
): PollSummary {
  return {
    id: poll.id,
    title: poll.title,
    slug: poll.slug,
    category: poll.category,
    totalVotes: poll.totalVotes,
    optionCount: options.length,
    isClosed: poll.isClosed,
    status: resolvePollStatus(poll, now),
    expiresAt: poll.expiresAt,
    updatedAt: poll.updatedAt,
    allowMultiple: poll.allowMultiple,
    maxChoices: poll.maxChoices,
  };
}

/** Maps a persisted audit record into a feed event, dropping orphaned options. */
export function mapMockVoteToLiveEvent(
  record: MockVoteRecord,
  option: PollOption | undefined,
): LiveVoteEvent | null {
  if (!option) {
    return null;
  }
  return {
    id: record.id,
    pollId: record.pollId,
    optionId: record.optionId,
    optionText: option.text,
    colorToken: option.colorToken,
    createdAt: record.createdAt,
    fingerprintPreview: record.voterFingerprint.slice(0, 8),
    source: record.origin === 'seed' ? 'seed' : 'local',
  };
}

/* -------------------------------------------------------------------------- */
/* Async helpers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Creates an abort signal that fires after `timeoutMs`.
 * Returns undefined on runtimes without `AbortSignal.timeout`.
 */
export function createTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  const signalFactory = (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout;
  if (typeof signalFactory !== 'function') {
    return undefined;
  }
  try {
    return signalFactory.call(AbortSignal, timeoutMs);
  } catch {
    return undefined;
  }
}

/**
 * Hard ceiling for an awaited operation, so a hung socket can never freeze the
 * bootstrap probe. The losing promise is not cancelled by this helper: pass an
 * abort signal as well when the underlying client supports it.
 */
export async function withTimeout<T>(
  operation: PromiseLike<T>,
  timeoutMs: number,
  message: string,
  code: StorageErrorCode = 'network-error',
): Promise<T> {
  let handle: ReturnType<typeof globalThis.setTimeout> | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    handle = globalThis.setTimeout(() => {
      reject(new StorageError(code, message));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, guard]);
  } finally {
    if (handle !== undefined) {
      globalThis.clearTimeout(handle);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Driver contract                                                            */
/* -------------------------------------------------------------------------- */

export type PollChangeSource = 'local-write' | 'broadcast-channel' | 'supabase-realtime' | 'engine-switch';

export interface PollChangeNotification {
  readonly pollId: string;
  readonly source: PollChangeSource;
  readonly receivedAt: string;
  /** Raw Postgres change payload when the update originated from Realtime. */
  readonly delta?: RealtimePollDeltaEvent;
}

export type PollChangeListener = (notification: PollChangeNotification) => void;

export type EngineStatusListener = (report: StorageHealthReport) => void;

/**
 * Every engine implements exactly this surface. The hybrid facade only ever
 * talks to this interface, which is what makes engine switching transparent to
 * the React layer.
 */
export interface StorageDriver {
  readonly kind: StorageEngineKind;
  readonly mode: StorageMode;

  /** Probes the engine and prepares it for reads and writes. */
  initialize(): Promise<StorageHealthReport>;
  /** Last known health snapshot (never triggers I/O). */
  getHealth(): StorageHealthReport;
  /** Releases sockets, channels and timers. */
  dispose(): Promise<void>;

  getPoll(pollIdOrSlug: string, voterFingerprint: string): Promise<PollWithResults | null>;
  listPolls(): Promise<readonly PollSummary[]>;
  getRecentActivity(pollId: string, limit?: number): Promise<readonly LiveVoteEvent[]>;

  castVote(payload: CastVotePayload): Promise<CastVoteReceipt>;
  createPoll(payload: CreatePollPayload): Promise<CreatedPollReference>;

  /** Subscribes to result changes for one poll; returns the unsubscribe handle. */
  subscribeToPoll(pollId: string, listener: PollChangeListener): () => void;
}
