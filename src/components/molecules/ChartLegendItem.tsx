import React from 'react';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';

export interface ChartLegendItemProps {
  readonly optionId: string;
  readonly colorToken: string;
  readonly label: string;
  readonly voteCount: number;
  readonly percentage: number;
  readonly isLeading: boolean;
  /** Marks the option this visitor selected. */
  readonly isSelected?: boolean;
  /** Ballots needed to tie the leader; omitted for the leader itself. */
  readonly deltaFromLeader?: number;
  /** Emits the hovered/focused option id so the chart can highlight its bar. */
  readonly onHighlightChange?: (optionId: string | null) => void;
  readonly isHighlighted?: boolean;
  readonly className?: string;
}

/**
 * Interactive legend row. Rendered as a real button so keyboard users get the
 * same bar-highlighting feedback that pointer users get from hover.
 */
export const ChartLegendItem: React.FC<ChartLegendItemProps> = ({
  optionId,
  colorToken,
  label,
  voteCount,
  percentage,
  isLeading,
  isSelected = false,
  deltaFromLeader,
  onHighlightChange,
  isHighlighted = false,
  className,
}) => {
  const pluralisedVotes = `${voteCount.toLocaleString()} ${voteCount === 1 ? 'vote' : 'votes'}`;

  return (
    <button
      type="button"
      title={`${label}: ${pluralisedVotes}, ${formatPercentage(percentage, 1)}%`}
      aria-label={`${label}: ${pluralisedVotes}, ${formatPercentage(percentage, 1)} percent${
        isLeading ? ', currently leading' : ''
      }${isSelected ? ', your choice' : ''}`}
      onMouseEnter={() => onHighlightChange?.(optionId)}
      onMouseLeave={() => onHighlightChange?.(null)}
      onFocus={() => onHighlightChange?.(optionId)}
      onBlur={() => onHighlightChange?.(null)}
      className={cn(
        'flex min-h-[48px] w-full items-center gap-3 border-2 px-2.5 py-2 text-left',
        'transition-colors duration-150 ease-out',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan',
        isHighlighted
          ? 'border-accent-cyan bg-surface-raised'
          : 'border-border-high bg-surface-midnight hover:border-border-strong',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 border border-border-strong"
        style={{ backgroundColor: colorToken }}
      />

      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-mono text-xs font-bold text-white sm:text-sm" title={label}>
            {label}
          </span>
          {isLeading && (
            <span className="shrink-0 bg-accent-amber px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-surface-obsidian">
              Leader
            </span>
          )}
          {isSelected && (
            <span className="shrink-0 border border-accent-emerald px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-accent-emerald">
              Your vote
            </span>
          )}
        </span>

        <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-text-muted">
          <span>{pluralisedVotes}</span>
          {!isLeading && deltaFromLeader !== undefined && deltaFromLeader > 0 && (
            <span className="text-text-muted">
              · {deltaFromLeader.toLocaleString()} to tie
            </span>
          )}
        </span>
      </span>

      <span className="shrink-0 font-mono text-sm font-black tabular-nums text-white sm:text-base">
        {formatPercentage(percentage, 1)}%
      </span>
    </button>
  );
};
