import React from 'react';
import type { CalculatedPollOption } from '../../types';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';
import { HighContrastProgressBar } from '../primitives/HighContrastProgressBar';

export interface VoteOptionRadioCardProps {
  readonly option: CalculatedPollOption;
  readonly name: string;
  readonly isSelected: boolean;
  readonly onSelect: (optionId: string) => void;
  /** Reveals live results inside the card once the visitor has voted. */
  readonly showResults?: boolean;
  readonly isDisabled?: boolean;
  readonly disabledReason?: string;
  readonly className?: string;
}

/**
 * Full-card radio target for single-choice polls. The real `<input type="radio">`
 * is kept in the DOM (visually hidden) so native keyboard, screen-reader and
 * form semantics are preserved while the entire card acts as the hit area.
 */
export const VoteOptionRadioCard: React.FC<VoteOptionRadioCardProps> = ({
  option,
  name,
  isSelected,
  onSelect,
  showResults = false,
  isDisabled = false,
  disabledReason,
  className,
}) => {
  const description = disabledReason ?? `Select ${option.text}`;

  return (
    <label
      title={description}
      className={cn(
        'group relative flex min-h-[64px] w-full cursor-pointer select-none items-center gap-3 border-2 p-3 sm:p-4',
        'transition-colors duration-150 ease-out',
        'has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent-cyan has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface-obsidian',
        isSelected
          ? 'border-accent-cyan bg-accent-cyan/10'
          : 'border-border-high bg-surface-midnight hover:border-border-strong hover:bg-surface-raised',
        isDisabled &&
          'hatch-disabled cursor-not-allowed border-border-strong bg-surface-track hover:border-border-strong hover:bg-surface-track',
        className,
      )}
    >
      <input
        type="radio"
        name={name}
        value={option.id}
        checked={isSelected}
        disabled={isDisabled}
        onChange={() => onSelect(option.id)}
        className="sr-only"
      />

      {/* High-contrast indicator: filled square + inner core when selected. */}
      <span
        aria-hidden="true"
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center border-2',
          isSelected ? 'border-accent-cyan bg-accent-cyan' : 'border-border-strong bg-surface-track',
        )}
      >
        <span
          className={cn(
            'h-2.5 w-2.5',
            isSelected ? 'bg-surface-obsidian' : 'bg-transparent',
          )}
        />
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
