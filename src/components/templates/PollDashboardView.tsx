import React from 'react';
import type { PollWithResults } from '../../types';
import type { PollChangeSource } from '../../lib/storage/StorageDriver';
import type { HybridDataService } from '../../lib/storage/HybridDataService';
import { PollHeaderSection } from '../organisms/PollHeaderSection';
import { InteractiveVotingBooth } from '../organisms/InteractiveVotingBooth';
import { PollAnalyticsBreakdown } from '../organisms/PollAnalyticsBreakdown';
import { LiveVoterFeed } from '../organisms/LiveVoterFeed';

export interface PollDashboardViewProps {
  readonly poll: PollWithResults;
  readonly onSubmitVote: (optionIds: readonly string[]) => void;
  /** Engine panel and developer controls, folded into the diagnostics disclosure. */
  readonly diagnostics?: React.ReactNode;
  readonly isLive?: boolean;
  readonly deviceSummary?: string;
  readonly isRefreshing?: boolean;
  readonly isSubmitting?: boolean;
  readonly submissionError?: string | null;
  readonly onDismissError?: () => void;
  readonly pendingOptionIds?: readonly string[];
  readonly userSelectedOptionIds?: readonly string[];
  readonly lastEventSource?: PollChangeSource | null;
  readonly lastUpdatedAt?: string | null;
  readonly onShare?: () => void;
  readonly onRefresh?: () => void;
  readonly onCreatePoll?: () => void;
  readonly feedSignal?: number;
  readonly service?: HybridDataService;
  readonly className?: string;
}

/**
 * Presentational dashboard body: header, dual-column voting/analytics grid and
 * the live voter stream. It takes a resolved poll and callbacks only, so the
 * responsive layout can be rendered and verified without a data layer.
 *
 * Breakpoint contract:
 * - `< 768px`: single column, voting booth first with its sticky action bar.
 * - `>= 768px`: 12-column split, booth on 5 and analytics on 7.
 * - `>= 1024px`: the booth column sticks while the analytics pane scrolls.
 */
export const PollDashboardView: React.FC<PollDashboardViewProps> = ({
  poll,
  onSubmitVote,
  diagnostics,
  isLive = true,
  deviceSummary,
  isRefreshing = false,
  isSubmitting = false,
  submissionError = null,
  onDismissError,
  pendingOptionIds = [],
  userSelectedOptionIds,
  lastEventSource = null,
  lastUpdatedAt = null,
  onShare,
  onRefresh,
  onCreatePoll,
  feedSignal = 0,
  service,
  className,
}) => {
  const effectiveSelection = userSelectedOptionIds ?? poll.userSelectedOptionIds;

  return (
    <div className={className}>
      <PollHeaderSection
        poll={poll}
        diagnostics={diagnostics}
        deviceSummary={deviceSummary}
        isRefreshing={isRefreshing}
        lastEventSource={lastEventSource}
        lastUpdatedAt={lastUpdatedAt}
        onShare={onShare}
        onRefresh={onRefresh}
        onCreatePoll={onCreatePoll}
      />

      <div className="mt-4 grid grid-cols-1 items-start gap-4 md:grid-cols-12 md:gap-6">
        <div className="w-full md:col-span-5 lg:sticky lg:top-24">
          <InteractiveVotingBooth
            poll={poll}
            onSubmit={onSubmitVote}
            isSubmitting={isSubmitting}
            submissionError={submissionError}
            onDismissError={onDismissError}
            pendingOptionIds={pendingOptionIds}
          />

          <LiveVoterFeed
            pollId={poll.id}
            service={service}
            refreshSignal={feedSignal}
            className="mt-4"
          />
        </div>

        <div className="w-full md:col-span-7">
          <PollAnalyticsBreakdown
            poll={poll}
            isLive={isLive}
            userSelectedOptionIds={effectiveSelection}
          />
        </div>
      </div>
    </div>
  );
};
