import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CastVoteReceipt, PollWithResults, PollOption } from '../types';
import { HybridDataService } from '../lib/storage/HybridDataService';
import { buildPollWithResults, StorageError } from '../lib/storage/StorageDriver';

/** Shared empty array so a cleared overlay keeps a stable identity. */
const NO_SELECTIONS: readonly string[] = [];

export interface BallotValidation {
  readonly isValid: boolean;
  /** Human-readable, high-contrast-banner-ready reason. */
  readonly reason: string | null;
}

const VALID: BallotValidation = { isValid: true, reason: null };

/**
 * Local pre-flight guard. It mirrors the server-side RPC rules exactly so the
 * visitor gets an instant, specific rejection instead of a round trip, while
 * the RPC remains the final authority.
 */
export function validateBallotSelection(
  poll: PollWithResults | null,
  optionIds: readonly string[],
): BallotValidation {
  if (poll === null) {
    return { isValid: false, reason: 'The poll is still loading. Try again in a moment.' };
  }

  if (poll.isClosed || poll.status !== 'open') {
    return { isValid: false, reason: 'This poll is closed and no longer accepts ballots.' };
  }

  if (poll.hasUserVoted) {
    return { isValid: false, reason: 'This device has already voted in this poll.' };
  }

  if (optionIds.length === 0) {
    return { isValid: false, reason: 'Select at least one option before casting your ballot.' };
  }

  if (new Set(optionIds).size !== optionIds.length) {
    return { isValid: false, reason: 'The same option was selected more than once.' };
  }

  if (!poll.allowMultiple && optionIds.length > 1) {
    return { isValid: false, reason: 'This poll accepts a single choice.' };
  }

  if (optionIds.length > poll.maxChoices) {
    return {
      isValid: false,
      reason: `Select at most ${poll.maxChoices} choice${poll.maxChoices === 1 ? '' : 's'}.`,
    };
  }

  const knownIds = new Set(poll.options.map((option) => option.id));
  const unknown = optionIds.filter((optionId) => !knownIds.has(optionId));
  if (unknown.length > 0) {
    return { isValid: false, reason: 'A selected option does not belong to this poll.' };
  }

  return VALID;
}

/**
 * Produces the optimistic view of a poll: the ballot is counted locally the
 * instant the visitor presses the button, with percentages recomputed through
 * the same Hare-Niemeyer path the server uses, so the numbers never flicker to
 * a different rounding when the authoritative read lands.
 */
export function applyOptimisticBallot(
  poll: PollWithResults,
  optionIds: readonly string[],
  now: Date = new Date(),
): PollWithResults {
  const selectedIds = new Set(optionIds);

  const optimisticOptions: PollOption[] = poll.options.map((option) => ({
    id: option.id,
    pollId: option.pollId,
    text: option.text,
    orderIndex: option.orderIndex,
    voteCount: option.voteCount + (selectedIds.has(option.id) ? 1 : 0),
    colorToken: option.colorToken,
    createdAt: option.createdAt,
  }));

  return buildPollWithResults(poll, optimisticOptions, optionIds, 1, now);
}

export interface UseVoteSubmissionOptions {
  readonly poll: PollWithResults | null;
  readonly fingerprint: string;
  readonly service?: HybridDataService;
  readonly onSuccess?: (receipt: CastVoteReceipt, poll: PollWithResults) => void;
  readonly onRejected?: (message: string) => void;
}

/** An optimistic overlay, tagged with the poll it was created for (RACE-02). */
export interface PendingSubmission {
  readonly pollId: string;
  readonly optionIds: readonly string[];
}

/**
 * RACE-02: resolves the optimistic overlay, and only for the poll it was
 * recorded against. Exported as a pure function so the cross-poll leak can be
 * asserted directly instead of through a rendered hook.
 */
export function selectOptimisticPoll(
  poll: PollWithResults | null,
  pending: PendingSubmission | null,
): PollWithResults | null {
  if (poll === null || pending === null || pending.pollId !== poll.id) {
    return null;
  }
  return applyOptimisticBallot(poll, pending.optionIds);
}

/**
 * RACE-02: a settled write (success or rejection) may only mutate the state of
 * the poll it was submitted for. Returns false once the dashboard moved on.
 */
export function isSettledForPoll(submittedPollId: string, currentPollId: string | null): boolean {
  return submittedPollId === currentPollId;
}

export interface UseVoteSubmissionResult {
  /** The poll with the optimistic overlay applied, when one is pending. */
  readonly optimisticPoll: PollWithResults | null;
  readonly isSubmitting: boolean;
  readonly error: string | null;
  readonly lastReceipt: CastVoteReceipt | null;
  readonly pendingOptionIds: readonly string[];
  readonly canSubmit: boolean;
  readonly validate: (optionIds: readonly string[]) => BallotValidation;
  readonly submitVote: (optionIds: readonly string[]) => Promise<boolean>;
  readonly dismissError: () => void;
}

/**
 * Optimistic ballot submission with rollback. The local overlay is dropped the
 * moment the driver rejects the ballot (duplicate, closed poll, offline engine
 * failure), so the UI can never keep showing a vote that was not recorded.
 */
export function useVoteSubmission(options: UseVoteSubmissionOptions): UseVoteSubmissionResult {
  const service = options.service ?? HybridDataService.getInstance();
  const { poll, fingerprint } = options;

  /**
   * RACE-02: every piece of optimistic state carries the poll id it was created
   * for. The dashboard can swap polls (share link, wizard, developer controls)
   * while a write is in flight or while an overlay is pending, and an overlay
   * that leaked across that boundary would show one poll's ballot counted in
   * another poll's tally.
   */
  const [pendingSubmission, setPendingSubmission] = useState<PendingSubmission | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<CastVoteReceipt | null>(null);
  const inFlight = useRef<boolean>(false);

  const pollId = poll?.id ?? null;
  const pollIdRef = useRef<string | null>(pollId);
  pollIdRef.current = pollId;
  const previousPollId = useRef<string | null>(pollId);

  // Callbacks are held in refs so `submitVote` keeps a stable identity even
  // when the caller passes fresh inline closures on every render.
  const onSuccessRef = useRef(options.onSuccess);
  const onRejectedRef = useRef(options.onRejected);
  onSuccessRef.current = options.onSuccess;
  onRejectedRef.current = options.onRejected;

  // The poll changed underneath the hook: discard the overlay, the in-flight
  // marker and the previous poll's rejection banner.
  useEffect(() => {
    if (previousPollId.current === pollId) {
      return;
    }
    previousPollId.current = pollId;
    setPendingSubmission(null);
    setIsSubmitting(false);
    setError(null);
    setLastReceipt(null);
    inFlight.current = false;
  }, [pollId]);

  const validate = useCallback(
    (optionIds: readonly string[]): BallotValidation => validateBallotSelection(poll, optionIds),
    [poll],
  );

  const isPendingForCurrentPoll = pendingSubmission !== null && pendingSubmission.pollId === pollId;
  const pendingOptionIds = isPendingForCurrentPoll ? pendingSubmission.optionIds : NO_SELECTIONS;

  const optimisticPoll = useMemo<PollWithResults | null>(
    () => selectOptimisticPoll(poll, pendingSubmission),
    [pendingSubmission, poll],
  );

  const canSubmit = useMemo(() => {
    if (poll === null || isSubmitting || fingerprint === '') {
      return false;
    }
    return poll.status === 'open' && !poll.hasUserVoted;
  }, [fingerprint, isSubmitting, poll]);

  const submitVote = useCallback(
    async (optionIds: readonly string[]): Promise<boolean> => {
      // Deduplication guard: a double tap can never produce two ballots.
      if (inFlight.current) {
        return false;
      }

      const validation = validateBallotSelection(poll, optionIds);
      if (!validation.isValid || poll === null) {
        const reason = validation.reason ?? 'The ballot could not be submitted.';
        setError(reason);
        onRejectedRef.current?.(reason);
        return false;
      }

      if (fingerprint === '') {
        const reason = 'The device identity is not ready yet. Try again in a moment.';
        setError(reason);
        onRejectedRef.current?.(reason);
        return false;
      }

      const submittedPollId = poll.id;

      inFlight.current = true;
      setIsSubmitting(true);
      setError(null);
      setPendingSubmission({ pollId: submittedPollId, optionIds });

      try {
        const receipt = await service.castVote({
          pollId: submittedPollId,
          optionIds,
          voterFingerprint: fingerprint,
        });

        inFlight.current = false;

        // RACE-02: the visitor moved to another poll while the write was in
        // flight. The receipt belongs to the previous poll, so neither the
        // overlay nor the success callback may be applied to the current one.
        if (!isSettledForPoll(submittedPollId, pollIdRef.current)) {
          return true;
        }

        setLastReceipt(receipt);
        setIsSubmitting(false);
        setPendingSubmission(null);

        const confirmed: PollWithResults = {
          ...applyOptimisticBallot(poll, optionIds),
          hasUserVoted: true,
          userSelectedOptionIds: optionIds,
        };
        onSuccessRef.current?.(receipt, confirmed);
        return true;
      } catch (caught) {
        const reason =
          caught instanceof StorageError
            ? caught.message
            : HybridDataService.describeError(caught);

        inFlight.current = false;

        // RACE-02: a rejection for a poll the visitor already left must not
        // paint an error banner over the poll they are looking at now.
        if (!isSettledForPoll(submittedPollId, pollIdRef.current)) {
          return false;
        }

        // Rollback: drop the overlay so the tally matches the server again.
        setPendingSubmission(null);
        setIsSubmitting(false);
        setError(reason);
        onRejectedRef.current?.(reason);
        return false;
      }
    },
    [fingerprint, poll, service],
  );

  const dismissError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    optimisticPoll,
    isSubmitting,
    error,
    lastReceipt,
    pendingOptionIds,
    canSubmit,
    validate,
    submitVote,
    dismissError,
  };
}
