import React from 'react';
import type { PollWithResults } from '../../types';
import type { PollChangeSource } from '../../lib/storage/StorageDriver';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';
import { ContrastCard } from '../primitives/ContrastCard';
import { HighContrastButton } from '../primitives/HighContrastButton';
import { MetricPill } from '../primitives/MetricPill';
import { StatusPulseBadge, type StatusPulseTone } from '../primitives/StatusPulseBadge';
import { CountdownTimerBadge } from '../molecules/CountdownTimerBadge';

export interface PollHeaderSectionProps {
  readonly poll: PollWithResults;
  /** Honest transport summary: local simulation vs connected engine. */
  /** Engine panel and developer controls, rendered inside the collapsed details block. */
  readonly diagnostics?: React.ReactNode;
  readonly deviceSummary?: string;
  readonly isRefreshing?: boolean;
  readonly lastEventSource?: PollChangeSource | null;
  readonly lastUpdatedAt?: string | null;
  readonly onShare?: () => void;
  readonly onCreatePoll?: () => void;
  readonly onRefresh?: () => void;
  readonly className?: string;
}

const SOURCE_LABELS: Readonly<Record<PollChangeSource, string>> = {
 'local-write': 'local write',
 'broadcast-channel': 'cross-tab broadcast',
 'supabase-realtime': 'Supabase realtime',
 'engine-switch': 'engine switch',
};

const STATUS_TONES: Readonly<Record<PollWithResults['status'], StatusPulseTone>> = {
  open: 'live',
  closed: 'closed',
  expired: 'critical',
};

/** Poll identity block: category, slug, question, totals and live provenance. */
export const PollHeaderSection: React.FC<PollHeaderSectionProps> = ({
  poll,
  diagnostics,
  deviceSummary,
  isRefreshing = false,
  lastEventSource = null,
  lastUpdatedAt = null,
  onShare,
  onCreatePoll,
  onRefresh,
  className,
}) => {
  const leader = poll.options.find((option) => option.isLeading);
  const updatedLabel =
    lastUpdatedAt === null
      ? 'not synced yet'
      : `updated ${new Date(lastUpdatedAt).toISOString().slice(11, 19)}`;
  const leaderShare = leader === undefined ? null : formatPercentage(leader.percentage, 1);

  return (
    <ContrastCard
      as="section"
      density="regular"
      ariaLabel={`Poll header for ${poll.title}`}
      eyebrow={`Poll · ${poll.category}`}
      title={poll.title}
      description={poll.description.trim() === '' ? undefined : poll.description}
      className={cn('border-accent-cyan/40', className)}
      showCornerTicks
      actions={
        <>
          {onShare !== undefined && (
            <HighContrastButton size="sm" variant="secondary" onClick={onShare}>
              Copy link
            </HighContrastButton>
          )}
          {onRefresh !== undefined && (
            <HighContrastButton
              size="sm"
              variant="ghost"
              isLoading={isRefreshing}
              loadingLabel="Syncing"
              onClick={onRefresh}
            >
              Refresh
            </HighContrastButton>
          )}
          {onCreatePoll !== undefined && (
            <HighContrastButton size="sm" variant="primary" onClick={onCreatePoll}>
              + New poll
            </HighContrastButton>
          )}
        </>
      }
    >
      {/* The vote itself is the primary surface; engine and telemetry live below. */}
      <div className="flex flex-wrap items-center gap-2">
        <StatusPulseBadge
          label={poll.status === 'open' ? 'Accepting ballots' : poll.status === 'closed' ? 'Closed' : 'Expired'}
          tone={STATUS_TONES[poll.status]}
          isPulsing={false}
        />
        {poll.hasUserVoted && <StatusPulseBadge label="You voted" tone="live" isPulsing={false} />}
        <CountdownTimerBadge expiresAt={poll.expiresAt} isClosed={poll.isClosed} />
      </div>

      <p className="mt-3 font-mono text-sm text-text-muted">
        <span className="font-semibold tabular-nums text-white">{poll.totalSelections}</span>{' '}
        {poll.totalSelections === 1 ? 'ballot' : 'ballots'}
        {leader === undefined || leaderShare === null
          ? ' · no votes yet'
          : ` · leading: ${leader.text} (${leaderShare}%)`}
      </p>

      <details className="mt-4 border-t border-border-high pt-1 text-xs text-text-muted">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-mono text-xs font-semibold text-accent-cyan">
          Poll details &amp; diagnostics
        </summary>
        <div className="space-y-3 pb-1 pt-1">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MetricPill
              label="Total ballots"
              value={poll.totalSelections}
              size="xl"
              tone="cyan"
              flashOnChange
              live
            />
            <MetricPill label="Options" value={poll.options.length} size="xl" />
            <MetricPill
              label="Leading share"
              value={leader === undefined ? 0 : Number(leaderShare)}
              fractionDigits={1}
              suffix="%"
              size="xl"
              tone="amber"
              hint={leader === undefined ? 'No ballots yet' : leader.text}
            />
            <MetricPill
              label={poll.allowMultiple ? `Max choices` : 'Ballot type'}
              value={poll.allowMultiple ? poll.maxChoices : 'Single'}
              size="xl"
              hint={poll.allowMultiple ? `${poll.maxChoices} per voter` : 'One choice per voter'}
            />
          </div>
          {diagnostics}
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-text-muted">
            <span title={deviceSummary}>
              Slug: {poll.slug}
              {deviceSummary === undefined ? '' : ` · device: ${deviceSummary}`}
            </span>
            <span>
              Last change:{' '}
              {lastEventSource === null ? 'none yet' : SOURCE_LABELS[lastEventSource]} · {updatedLabel}
            </span>
          </div>
        </div>
      </details>
    </ContrastCard>
  );
};
