import React from 'react';
import type { CalculatedPollOption } from '../../types';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';
import { HighContrastProgressBar } from '../primitives/HighContrastProgressBar';

export interface VoteOptionCheckboxCardProps {
  readonly option: CalculatedPollOption;
  readonly isSelected: boolean;
  readonly onToggle: (optionId: string) => void;
  /** 1-based position of this option inside the current ballot. */
  readonly selectionIndex?: number;
  readonly maxChoices: number;
  readonly currentSelectionCount: number;
  readonly showResults?: boolean;
  readonly isDisabled?: boolean;
  readonly disabledReason?: string;
  readonly className?: string;
}

/**
 * Full-card checkbox target for multi-choice polls. When the ballot is full,
 * unselected options become non-interactive and announce why instead of
 * silently ignoring the tap.
 */
export const VoteOptionCheckboxCard: React.FC<VoteOptionCheckboxCardProps> = ({
  option,
  isSelected,
  onToggle,
  selectionIndex,
  maxChoices,
  currentSelectionCount,
  showResults = false,
  isDisabled = false,
  disabledReason,
  className,
}) => {
  const isLimitReached = !isSelected && currentSelectionCount >= maxChoices;
  const isInteractiveDisabled = isDisabled || isLimitReached;
  const limitMessage = `Maximum of ${maxChoices} choice${maxChoices === 1 ? '' : 's'} reached`;
  const title = disabledReason ?? (isLimitReached ? limitMessage : `Toggle ${option.text}`);

  return (
    <label
      title={title}
      className={cn(
        'group relative flex min-h-[64px] w-full cursor-pointer select-none items-center gap-3 border-2 p-3 sm:p-4',
        'transition-colors duration-150 ease-out',
        'has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent-cyan has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface-obsidian',
        isSelected
          ? 'border-accent-emerald bg-accent-emerald/10'
          : 'border-border-high bg-surface-midnight hover:border-border-strong hover:bg-surface-raised',
        isInteractiveDisabled &&
          'hatch-disabled cursor-not-allowed border-border-strong bg-surface-track hover:border-border-strong hover:bg-surface-track',
        className,
      )}
    >
      <input
        type="checkbox"
        value={option.id}
        checked={isSelected}
        disabled={isInteractiveDisabled}
        onChange={() => onToggle(option.id)}
        className="sr-only"
      />

      <span
        aria-hidden="true"
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center border-2',
          isSelected ? 'border-accent-emerald bg-accent-emerald' : 'border-border-strong bg-surface-track',
        )}
      >
        {isSelected && (
          <span className="font-mono text-[11px] font-black leading-none text-surface-obsidian">
            {selectionIndex !== undefined ? selectionIndex : '✓'}
          </span>
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 border border-border-high"
            style={{ backgroundColor: option.colorToken }}
          />
          <span className="min-w-0 truncate font-mono text-sm font-bold text-white" title={option.text}>
            {option.text}
          </span>
          {option.isLeading && option.voteCount > 0 && (
            <span className="shrink-0 bg-accent-amber px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-surface-obsidian">
              Leader
            </span>
          )}
        </span>

        {isSelected && (
          <span className="mt-1 block font-mono text-[11px] uppercase tracking-[0.16em] text-accent-emerald">
            Choice {selectionIndex ?? 1} of {maxChoices}
          </span>
        )}
        {isLimitReached && (
          <span className="mt-1 block font-mono text-[11px] uppercase tracking-[0.16em] text-accent-amber">
            {limitMessage}
          </span>
        )}

        {showResults && (
          <span className="mt-2 block">
            <HighContrastProgressBar
              percentage={option.percentage}
              colorToken={option.colorToken}
              isLeading={option.isLeading}
              size="sm"
              ariaLabel={`Results for ${option.text}: ${formatPercentage(option.percentage, 1)}%`}
            />
            <span className="mt-1 block font-mono text-[11px] text-text-muted">
              {option.voteCount.toLocaleString()} {option.voteCount === 1 ? 'vote' : 'votes'} ·{' '}
              {formatPercentage(option.percentage, 1)}%
            </span>
          </span>
        )}
      </span>
    </label>
  );
};
