import { useCallback, useMemo, useRef, useState } from 'react';
import type { CastVoteReceipt, PollWithResults, PollOption } from '../types';
import { HybridDataService } from '../lib/storage/HybridDataService';
import { buildPollWithResults, StorageError } from '../lib/storage/StorageDriver';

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

  const [pendingOptionIds, setPendingOptionIds] = useState<readonly string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<CastVoteReceipt | null>(null);
  const inFlight = useRef<boolean>(false);

  // Callbacks are held in refs so `submitVote` keeps a stable identity even
  // when the caller passes fresh inline closures on every render.
  const onSuccessRef = useRef(options.onSuccess);
  const onRejectedRef = useRef(options.onRejected);
  onSuccessRef.current = options.onSuccess;
  onRejectedRef.current = options.onRejected;

  const validate = useCallback(
    (optionIds: readonly string[]): BallotValidation => validateBallotSelection(poll, optionIds),
    [poll],
  );

  const optimisticPoll = useMemo<PollWithResults | null>(() => {
    if (poll === null || pendingOptionIds.length === 0) {
      return null;
    }
    return applyOptimisticBallot(poll, pendingOptionIds);
  }, [pendingOptionIds, poll]);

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

      inFlight.current = true;
      setIsSubmitting(true);
      setError(null);
      setPendingOptionIds(optionIds);

      try {
        const receipt = await service.castVote({
          pollId: poll.id,
          optionIds,
          voterFingerprint: fingerprint,
        });

        setLastReceipt(receipt);
        setIsSubmitting(false);
        setPendingOptionIds([]);
        inFlight.current = false;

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

        // Rollback: drop the overlay so the tally matches the server again.
        setPendingOptionIds([]);
        setIsSubmitting(false);
        inFlight.current = false;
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
