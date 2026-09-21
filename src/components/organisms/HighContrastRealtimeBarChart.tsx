import React, { useCallback, useState } from 'react';
import type { CalculatedPollOption } from '../../types';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';
import { ContrastCard } from '../primitives/ContrastCard';
import { HighContrastProgressBar } from '../primitives/HighContrastProgressBar';
import { MetricPill } from '../primitives/MetricPill';
import { StatusPulseBadge } from '../primitives/StatusPulseBadge';
import { TabularNumericDisplay } from '../primitives/TabularNumericDisplay';
import { useHighContrastChartMath } from '../../hooks/useHighContrastChartMath';

export interface HighContrastRealtimeBarChartProps {
  readonly options: readonly CalculatedPollOption[];
  readonly totalVotes: number;
  readonly title?: string;
  readonly eyebrow?: string;
  readonly isLive?: boolean;
  readonly statusLabel?: string;
  readonly hasUserVoted?: boolean;
  readonly userSelectedOptionIds?: readonly string[];
  readonly emptyState?: React.ReactNode;
  readonly emptyMessage?: string;
  readonly className?: string;
}

interface TrendMarkerProps {
  readonly gain: number;
  readonly direction: 'up' | 'down';
}

/** SVG delta marker shown for a few seconds after an option gains or loses ballots. */
const TrendMarker: React.FC<TrendMarkerProps> = ({ gain, direction }) => {
  const isUp = direction === 'up';

  return (
    <span
      role="status"
      aria-label={`${isUp ? 'Gained' : 'Lost'} ${Math.abs(gain)} vote${Math.abs(gain) === 1 ? '' : 's'}`}
      className={cn(
        'inline-flex shrink-0 animate-highbar-flash items-center gap-1 border px-1.5 py-0.5 font-mono text-[10px] font-black tabular-nums',
        isUp
          ? 'border-accent-emerald bg-accent-emerald/15 text-accent-emerald'
          : 'border-accent-crimson bg-accent-crimson/15 text-accent-crimson',
      )}
    >
      <svg viewBox="0 0 12 12" aria-hidden="true" className={cn('h-2.5 w-2.5', !isUp && 'rotate-180')}>
        <path d="M6 1 L11 10 L1 10 Z" fill="currentColor" />
      </svg>
      {isUp ? '+' : ''}
      {gain}
    </span>
  );
};

/**
 * Primary results visualisation. Rows are sorted by support, each row carries
 * its absolute count, exact percentage, distance from the leader and an SVG
 * delta marker; hovering or focusing a row's legend highlights its bar so the
 * chart, legend and analytics grid stay visually linked.
 */
export const HighContrastRealtimeBarChart: React.FC<HighContrastRealtimeBarChartProps> = ({
  options,
  totalVotes,
  title = 'Live analytics distribution',
  eyebrow = 'Live analytics',
  isLive = true,
  statusLabel,
  hasUserVoted = false,
  userSelectedOptionIds = [],
  emptyState,
  emptyMessage = 'No options have been published for this poll yet.',
  className,
}) => {
  const { sortedOptions, leaderIds, percentagesSum, trendByOptionId } = useHighContrastChartMath(options);
  const [highlightedOptionId, setHighlightedOptionId] = useState<string | null>(null);

  const handleHighlightChange = useCallback((optionId: string | null): void => {
    setHighlightedOptionId(optionId);
  }, []);

  const resolvedStatusLabel = statusLabel ?? (isLive ? 'Live sync' : 'Snapshot');
  const hasBallots = totalVotes > 0;

  return (
    <ContrastCard
      eyebrow={eyebrow}
      title={title}
      density="regular"
      ariaLabel={`${title}: ${totalVotes} total ballots`}
      actions={
        <StatusPulseBadge
          label={resolvedStatusLabel}
          tone={isLive ? 'live' : 'offline'}
          isPulsing={isLive}
          detail={`${sortedOptions.length} options`}
        />
      }
      className={className}
      showCornerTicks
    >
      <div className="mb-4 flex flex-wrap items-end gap-3 border-b-2 border-border-high pb-3">
        <div>
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
            Total ballots
          </p>
          <TabularNumericDisplay
            value={totalVotes}
            size="display"
            tone="default"
            flashOnChange
            live
            ariaLabel={`${totalVotes} total ballots`}
          />
        </div>

        <MetricPill
          label="Percentage sum"
          value={percentagesSum}
          fractionDigits={1}
          suffix="%"
          tone={hasBallots && percentagesSum !== 100 ? 'amber' : 'emerald'}
          hint="Hare-Niemeyer exact"
          size="sm"
        />
      </div>

      {sortedOptions.length === 0 ? (
        <div className="border-2 border-dashed border-border-high p-6 text-center">
          {emptyState ?? (
            <p className="font-mono text-xs text-text-muted">{emptyMessage}</p>
          )}
        </div>
      ) : (
        <ol className="space-y-4" aria-label="Option results">
          {sortedOptions.map((option) => {
            const isHighlighted = highlightedOptionId === option.id;
            const isUserChoice = userSelectedOptionIds.includes(option.id);
            const trend = trendByOptionId[option.id];

            return (
              <li
                key={option.id}
                onMouseEnter={() => handleHighlightChange(option.id)}
                onMouseLeave={() => handleHighlightChange(null)}
                className={cn(
                  'space-y-1.5 border-l-2 pl-2.5 transition-colors duration-150 ease-out',
                  isHighlighted ? 'border-accent-cyan bg-surface-raised/40' : 'border-transparent',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  {/* UI-01: below `sm` the title and its badges wrap instead of
                      competing for one line, so a long title with Leader, Tie
                      and Your vote badges keeps its floor instead of shrinking
                      under 50px. */}
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-nowrap">
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 border border-border-high"
                      style={{ backgroundColor: option.colorToken }}
                    />
                    <span
                      className="min-w-[50px] shrink truncate font-mono text-xs font-bold text-white sm:text-sm"
                      title={option.text}
                    >
                      {option.text}
                    </span>
                    {option.isLeading && hasBallots && (
                      <span className="shrink-0 bg-accent-amber px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-surface-obsidian">
                        Leader
                      </span>
                    )}
                    {option.isTied && hasBallots && (
                      <span className="shrink-0 border border-accent-amber px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-accent-amber">
                        Tie
                      </span>
                    )}
                    {isUserChoice && (
                      <span className="shrink-0 border border-accent-emerald px-1.5 py-0.5 font-mono text-[10px] font-black uppercase text-accent-emerald">
                        Your vote
                      </span>
                    )}
                    {trend !== undefined && (
                      // UI-02: keying on the trend revision forces React to
                      // remount the marker on every subsequent delta, so
                      // `@keyframes highbar-flash` replays instead of the node
                      // being reused and the animation running only once.
                      <TrendMarker
                        key={`${option.id}-${trend.revision}`}
                        gain={trend.gain}
                        direction={trend.direction === 'down' ? 'down' : 'up'}
                      />
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="hidden font-mono text-[11px] text-text-muted sm:inline">
                      {option.voteCount.toLocaleString()} {option.voteCount === 1 ? 'vote' : 'votes'}
                    </span>
                    <TabularNumericDisplay
                      value={option.percentage}
                      fractionDigits={1}
                      suffix="%"
                      size="md"
                      tone={option.isLeading && hasBallots ? 'cyan' : 'default'}
                      ariaLabel={`${option.text}: ${formatPercentage(option.percentage, 1)} percent`}
                    />
                  </div>
                </div>

                <HighContrastProgressBar
                  percentage={option.percentage}
                  colorToken={option.colorToken}
                  isLeading={option.isLeading && hasBallots}
                  ariaLabel={`Results for ${option.text}: ${formatPercentage(option.percentage, 1)}%`}
                />

                <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-text-muted">
                  <span>
                    Rank {option.rank} of {sortedOptions.length}
                    {option.isTied && leaderIds.length > 1 ? ' · tied for first' : ''}
                  </span>
                  {!option.isLeading && hasBallots ? (
                    <span>
                      −{option.deltaFromLeader.toLocaleString()}{' '}
                      {option.deltaFromLeader === 1 ? 'vote' : 'votes'} to tie
                    </span>
                  ) : (
                    <span className="text-accent-amber">{hasBallots ? 'Leading the poll' : 'Awaiting first ballot'}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {hasUserVoted && (
        <p className="mt-4 border-t-2 border-border-high pt-3 font-mono text-[11px] text-accent-emerald">
          Ballot recorded for this device. Counts below update automatically as other voters join.
        </p>
      )}
    </ContrastCard>
  );
};
