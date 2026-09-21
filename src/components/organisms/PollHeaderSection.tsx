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
    lastUpdatedAt === null ? 'awaiting first sync' : `synced ${new Date(lastUpdatedAt).toISOString().slice(11, 19)}`;

  return (
    <ContrastCard
      as="section"
      density="regular"
      ariaLabel={`Poll header for ${poll.title}`}
      eyebrow={`Category // ${poll.category}`}
      title={poll.title}
      description={poll.description.trim() === '' ? undefined : poll.description}
      className={cn('border-accent-cyan/40', className)}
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
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-text-muted">
          <span title={deviceSummary}>
            Slug: {poll.slug}
            {deviceSummary === undefined ? '' : ` · device: ${deviceSummary}`}
          </span>
          <span>
            Last change:{' '}
            {lastEventSource === null ? 'none yet' : SOURCE_LABELS[lastEventSource]} · {updatedLabel}
          </span>
        </div>
      }
    >
      {/* CLEAN-01: a structured grid replaces the free-flowing flex row, which
          wrapped into ragged 1/3/1 columns between 360px and 430px. */}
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
          value={leader === undefined ? 0 : Number(formatPercentage(leader.percentage, 1))}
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
        <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-4">
          <StatusPulseBadge
            label={poll.status === 'open' ? 'Accepting ballots' : poll.status === 'closed' ? 'Closed' : 'Expired'}
            tone={STATUS_TONES[poll.status]}
            isPulsing={poll.status === 'open'}
          />
          <CountdownTimerBadge expiresAt={poll.expiresAt} isClosed={poll.isClosed} />
          {poll.hasUserVoted && (
            <StatusPulseBadge label="You voted" tone="live" isPulsing={false} />
          )}
        </div>
      </div>
    </ContrastCard>
  );
};
