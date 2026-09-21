import React, { useCallback, useMemo, useState } from 'react';
import type { PollWithResults } from '../../types';
import { cn } from '../../lib/utils/cn';
import { formatPercentage, sumPercentages } from '../../lib/utils/hareNiemeyer';
import { ContrastCard } from '../primitives/ContrastCard';
import { MetricPill } from '../primitives/MetricPill';
import { ChartLegendItem } from '../molecules/ChartLegendItem';
import { HighContrastRealtimeBarChart } from './HighContrastRealtimeBarChart';
import { EmptyStateDisplay } from '../templates/EmptyStateDisplay';

export interface PollAnalyticsBreakdownProps {
  readonly poll: PollWithResults;
  readonly isLive?: boolean;
  readonly userSelectedOptionIds?: readonly string[];
  readonly className?: string;
}

/**
 * Analytics grid: the primary bar chart plus the derived statistics an operator
 * actually asks for (leader share, margin, spread, rounding integrity) and a
 * focusable legend that highlights the matching bar on hover or focus.
 */
export const PollAnalyticsBreakdown: React.FC<PollAnalyticsBreakdownProps> = ({
  poll,
  isLive = true,
  userSelectedOptionIds = [],
  className,
}) => {
  const [highlightedOptionId, setHighlightedOptionId] = useState<string | null>(null);

  const handleHighlightChange = useCallback((optionId: string | null): void => {
    setHighlightedOptionId(optionId);
  }, []);

  const stats = useMemo(() => {
    const sorted = [...poll.options].sort((left, right) => right.voteCount - left.voteCount);
    const leader = sorted[0];
    const runnerUp = sorted[1];
    const trailing = sorted[sorted.length - 1];
    const tiedLeaders = sorted.filter((option) => option.voteCount === leader?.voteCount);

    return {
      sorted,
      leader,
      margin: leader === undefined || runnerUp === undefined ? 0 : leader.voteCount - runnerUp.voteCount,
      spread: leader === undefined || trailing === undefined ? 0 : leader.voteCount - trailing.voteCount,
      tiedCount: leader === undefined || leader.voteCount === 0 ? 0 : tiedLeaders.length,
      integrity: sumPercentages(poll.options.map((option) => option.percentage)),
      hasBallots: poll.totalSelections > 0,
    };
  }, [poll.options, poll.totalSelections]);

  if (poll.options.length === 0) {
    return (
      <EmptyStateDisplay
        eyebrow="Analytics"
        tone="neutral"
        title="No options to chart yet"
        message="This poll has no options. Add options from the authoring wizard, then publish it again."
        className={className}
      />
    );
  }

  return (
    <div className={cn('space-y-4', className)}>
      <HighContrastRealtimeBarChart
        options={poll.options}
        totalVotes={poll.totalSelections}
        isLive={isLive}
        hasUserVoted={poll.hasUserVoted}
        userSelectedOptionIds={
          userSelectedOptionIds.length > 0 ? userSelectedOptionIds : poll.userSelectedOptionIds
        }
      />

      <ContrastCard eyebrow="Derived statistics" title="Distribution audit" density="compact" tickColor="#FFB800">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricPill
            label="Leader share"
            value={stats.leader === undefined ? 0 : Number(formatPercentage(stats.leader.percentage, 1))}
            fractionDigits={1}
            suffix="%"
            tone="amber"
            hint={stats.leader === undefined ? 'No ballots' : stats.leader.text}
          />
          <MetricPill
            label="Margin over 2nd"
            value={stats.margin}
            tone={stats.margin === 0 && stats.hasBallots ? 'crimson' : 'emerald'}
            hint={stats.margin === 0 && stats.hasBallots ? 'Dead heat' : 'ballots'}
          />
          <MetricPill
            label="Spread"
            value={stats.spread}
            tone="default"
            hint="leader − last"
          />
          <MetricPill
            label="Rounding"
            value={stats.integrity}
            fractionDigits={1}
            suffix="%"
            tone={stats.hasBallots && stats.integrity !== 100 ? 'crimson' : 'emerald'}
            hint={stats.hasBallots ? 'exact by design' : 'no ballots yet'}
            live
          />
        </div>

        {stats.tiedCount > 1 && stats.hasBallots && (
          <p className="mt-3 border-2 border-accent-amber bg-accent-amber/10 p-2 font-mono text-[11px] text-accent-amber">
            {stats.tiedCount} options are tied for first place. The first additional ballot decides the lead.
          </p>
        )}

        <ul className="mt-4 space-y-2" aria-label="Interactive legend">
          {stats.sorted.map((option) => (
            <li key={option.id}>
              <ChartLegendItem
                optionId={option.id}
                colorToken={option.colorToken}
                label={option.text}
                voteCount={option.voteCount}
                percentage={option.percentage}
                isLeading={option.isLeading && stats.hasBallots}
                isSelected={poll.userSelectedOptionIds.includes(option.id)}
                deltaFromLeader={option.deltaFromLeader}
                isHighlighted={highlightedOptionId === option.id}
                onHighlightChange={handleHighlightChange}
              />
            </li>
          ))}
        </ul>
      </ContrastCard>
    </div>
  );
};
