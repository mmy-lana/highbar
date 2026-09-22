import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PollWithResults } from '../../types';
import { cn } from '../../lib/utils/cn';
import { HighContrastButton } from '../primitives/HighContrastButton';
import { VoteOptionCheckboxCard } from '../molecules/VoteOptionCheckboxCard';
import { VoteOptionRadioCard } from '../molecules/VoteOptionRadioCard';
import { CountdownTimerBadge } from '../molecules/CountdownTimerBadge';

/** How long an ignored "ballot is full" tap keeps shouting at the visitor. */
const LIMIT_HINT_TIMEOUT_MS = 2_500;

export interface InteractiveVotingBoothProps {
  readonly poll: PollWithResults;
  readonly onSubmit: (optionIds: readonly string[]) => void | Promise<void>;
  readonly isSubmitting?: boolean;
  readonly submissionError?: string | null;
  readonly onDismissError?: () => void;
  readonly onSelectionChange?: (optionIds: readonly string[]) => void;
  readonly initialSelection?: readonly string[];
  /** Selections applied optimistically while the write is in flight. */
  readonly pendingOptionIds?: readonly string[];
  readonly onShowResults?: () => void;
  readonly className?: string;
}

/**
 * The voting engine. Selection is held locally, validated against the poll's
 * own rules, then handed to the caller, which owns the optimistic write and the
 * rollback. The whole fieldset is natively disabled once the ballot is in.
 */
export const InteractiveVotingBooth: React.FC<InteractiveVotingBoothProps> = ({
  poll,
  onSubmit,
  isSubmitting = false,
  submissionError = null,
  onDismissError,
  onSelectionChange,
  initialSelection = [],
  pendingOptionIds = [],
  onShowResults,
  className,
}) => {
  const [selectedOptionIds, setSelectedOptionIds] = useState<readonly string[]>(initialSelection);
  const [limitHint, setLimitHint] = useState<string | null>(null);
  const limitTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);

  const isOpen = poll.status === 'open' && !poll.isClosed;
  const hasVoted = poll.hasUserVoted;
  const isLocked = hasVoted || !isOpen || isSubmitting;

  // Identity-stable mirrors of the array props, so a caller that passes inline
  // literals cannot reset the visitor's draft selection on every render.
  const initialSelectionRef = useRef(initialSelection);
  initialSelectionRef.current = initialSelection;
  const confirmedSelectionKey = poll.userSelectedOptionIds.join('|');

  // A different poll resets the local draft.
  useEffect(() => {
    setSelectedOptionIds(initialSelectionRef.current);
    setLimitHint(null);
  }, [poll.id]);

  // A confirmed ballot replaces the draft with what the server recorded.
  useEffect(() => {
    if (!hasVoted) {
      return;
    }
    setSelectedOptionIds(confirmedSelectionKey === '' ? [] : confirmedSelectionKey.split('|'));
    setLimitHint(null);
  }, [confirmedSelectionKey, hasVoted]);

  useEffect(() => {
    return () => {
      if (limitTimer.current !== null) {
        globalThis.clearTimeout(limitTimer.current);
      }
    };
  }, []);

  const flashLimitHint = useCallback((message: string): void => {
    setLimitHint(message);
    if (limitTimer.current !== null) {
      globalThis.clearTimeout(limitTimer.current);
    }
    limitTimer.current = globalThis.setTimeout(() => {
      setLimitHint(null);
      limitTimer.current = null;
    }, LIMIT_HINT_TIMEOUT_MS);
  }, []);

  const commitSelection = useCallback(
    (next: readonly string[]): void => {
      setSelectedOptionIds(next);
      onSelectionChange?.(next);
    },
    [onSelectionChange],
  );

  const toggleOption = useCallback(
    (optionId: string): void => {
      if (isLocked) {
        return;
      }

      if (!poll.allowMultiple) {
        commitSelection(selectedOptionIds.includes(optionId) ? [] : [optionId]);
        return;
      }

      if (selectedOptionIds.includes(optionId)) {
        commitSelection(selectedOptionIds.filter((id) => id !== optionId));
        return;
      }

      if (selectedOptionIds.length >= poll.maxChoices) {
        flashLimitHint(
          `Maximum of ${poll.maxChoices} choice${poll.maxChoices === 1 ? '' : 's'} — deselect one first.`,
        );
        return;
      }

      commitSelection([...selectedOptionIds, optionId]);
    },
    [commitSelection, flashLimitHint, isLocked, poll.allowMultiple, poll.maxChoices, selectedOptionIds],
  );

  const selectedOptionTexts = useMemo(
    () =>
      poll.options
        .filter((option) => poll.userSelectedOptionIds.includes(option.id))
        .map((option) => option.text),
    [poll.options, poll.userSelectedOptionIds],
  );

  const isBallotValid = selectedOptionIds.length > 0 && selectedOptionIds.length <= poll.maxChoices;
  const selectionSummary = poll.allowMultiple
    ? `${selectedOptionIds.length} of ${poll.maxChoices} selected`
    : selectedOptionIds.length === 1
      ? '1 option selected'
      : 'No option selected';

  const handleSubmit = useCallback((): void => {
    if (!isBallotValid || isLocked) {
      return;
    }
    void onSubmit(selectedOptionIds);
  }, [isBallotValid, isLocked, onSubmit, selectedOptionIds]);

  const instruction = poll.allowMultiple
    ? `Choose up to ${poll.maxChoices} options, then cast your ballot.`
    : 'Choose one option, then cast your ballot.';

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        handleSubmit();
      }}
      aria-label={`Voting booth for ${poll.title}`}
      className={cn('flex flex-col gap-4', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-text-muted" id="booth-instruction">
          {instruction}
        </p>
        <CountdownTimerBadge
          expiresAt={poll.expiresAt}
          isClosed={poll.isClosed}
          className={cn(!isOpen && 'opacity-90')}
        />
      </div>

      {!isOpen && !hasVoted && (
        <div
          role="status"
          className="border-2 border-accent-crimson bg-accent-crimson/10 p-3 font-mono text-xs text-accent-crimson"
        >
          This poll is closed. Results below are final.
        </div>
      )}

      {hasVoted && (
        <div className="border-2 border-accent-emerald bg-accent-emerald/10 p-3">
          <p className="font-mono text-xs font-black uppercase tracking-[0.16em] text-accent-emerald">
            Ballot recorded
          </p>
          <p className="mt-1 font-mono text-[11px] text-white">
            {selectedOptionTexts.length > 0
              ? `You voted for: ${selectedOptionTexts.join(', ')}.`
              : 'Your ballot is registered for this device.'}
          </p>
          {onShowResults !== undefined && (
            <HighContrastButton
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={onShowResults}
            >
              View live results
            </HighContrastButton>
          )}
        </div>
      )}

      {submissionError !== null && submissionError !== '' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-2 border-accent-crimson bg-accent-crimson/10 p-3"
        >
          <p className="font-mono text-xs font-bold text-accent-crimson">{submissionError}</p>
          {onDismissError !== undefined && (
            <button
              type="button"
              onClick={onDismissError}
              className="min-h-[48px] border border-accent-crimson px-3 font-mono text-[10px] font-black uppercase tracking-[0.14em] text-accent-crimson focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {limitHint !== null && (
        <p role="status" className="font-mono text-[11px] text-accent-amber">
          {limitHint}
        </p>
      )}

      <fieldset
        disabled={isLocked}
        className="min-w-0 space-y-2.5 border-0 p-0 pb-24"
        aria-describedby="booth-instruction"
      >
        <legend className="sr-only">{instruction}</legend>

        {poll.options.length === 0 && (
          <p className="border-2 border-dashed border-border-high p-4 font-mono text-xs text-text-muted">
            This poll has no options to vote on yet.
          </p>
        )}

        {poll.options.map((option) => {
          const isSelected =
            selectedOptionIds.includes(option.id) || pendingOptionIds.includes(option.id);
          const selectionIndex = selectedOptionIds.indexOf(option.id) + 1;

          return poll.allowMultiple ? (
            <VoteOptionCheckboxCard
              key={option.id}
              option={option}
              isSelected={isSelected}
              onToggle={toggleOption}
              selectionIndex={selectionIndex > 0 ? selectionIndex : undefined}
              maxChoices={poll.maxChoices}
              currentSelectionCount={selectedOptionIds.length}
              showResults={hasVoted}
              isDisabled={isLocked}
            />
          ) : (
            <VoteOptionRadioCard
              key={option.id}
              option={option}
              name={`ballot-${poll.id}`}
              isSelected={isSelected}
              onSelect={toggleOption}
              showResults={hasVoted}
              isDisabled={isLocked}
            />
          );
        })}
      </fieldset>

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-2 border-border-high bg-surface-midnight p-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-text-muted" aria-live="polite">
          {selectionSummary}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {selectedOptionIds.length > 0 && !isLocked && (
            <HighContrastButton size="sm" variant="ghost" onClick={() => commitSelection([])}>
              Clear
            </HighContrastButton>
          )}
          <HighContrastButton
            type="submit"
            variant="primary"
            isLoading={isSubmitting}
            loadingLabel="Casting ballot"
            disabled={!isBallotValid || isLocked}
          >
            {hasVoted ? 'Ballot cast' : 'Cast ballot'}
          </HighContrastButton>
        </div>
      </div>
    </form>
  );
};
