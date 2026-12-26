import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { PollWithResults } from '../../types';
import { HybridDataService } from '../../lib/storage/HybridDataService';
import { DEFAULT_POLL_SLUG } from '../../lib/seed/initialMockData';
import { usePollRealtime } from '../../hooks/usePollRealtime';
import { useStorageEngineStatus } from '../../hooks/useStorageEngineStatus';
import { useVoteSubmission } from '../../hooks/useVoteSubmission';
import { useVoterFingerprint } from '../../hooks/useVoterFingerprint';
import { HighContrastButton } from '../primitives/HighContrastButton';
import { StatusPulseBadge } from '../primitives/StatusPulseBadge';
import { TabularNumericDisplay } from '../primitives/TabularNumericDisplay';
import { StorageModeIndicator } from '../molecules/StorageModeIndicator';
import { SharePollModal } from '../molecules/SharePollModal';
import { EmptyStateDisplay } from './EmptyStateDisplay';
import { PollDashboardView } from './PollDashboardView';
import { PollCreationWizard } from '../organisms/PollCreationWizard';

export interface PollDashboardShellProps {
  readonly initialPollSlug?: string;
  readonly service?: HybridDataService;
  readonly showDeveloperControls?: boolean;
}

/**
 * The assembled application shell: engine status, poll header, the dual-column
 * voting/analytics grid, the live voter stream and the poll authoring wizard.
 * Everything below this component is presentational; all data access flows
 * through the hybrid service, so the shell behaves identically on the Supabase
 * and offline engines.
 */
export const PollDashboardShell: React.FC<PollDashboardShellProps> = ({
  initialPollSlug = DEFAULT_POLL_SLUG,
  service,
  showDeveloperControls = true,
}) => {
  const dataService = useMemo(() => service ?? HybridDataService.getInstance(), [service]);

  const [activeSlug, setActiveSlug] = useState<string>(initialPollSlug);
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [isShareOpen, setIsShareOpen] = useState<boolean>(false);
  const [confirmedPoll, setConfirmedPoll] = useState<PollWithResults | null>(null);
  const [feedSignal, setFeedSignal] = useState<number>(0);
  const [notice, setNotice] = useState<string | null>(null);

  const { fingerprint, deviceSummary, isReady: isIdentityReady } = useVoterFingerprint();
  const engine = useStorageEngineStatus(dataService);
  const realtime = usePollRealtime(activeSlug, { fingerprint, service: dataService });

  const submission = useVoteSubmission({
    poll: realtime.poll,
    fingerprint,
    service: dataService,
    onSuccess: (_receipt, confirmed) => {
      setConfirmedPoll(confirmed);
      setNotice('Ballot recorded. Live tallies update automatically.');
      setFeedSignal((signal) => signal + 1);
    },
    onRejected: (message) => {
      setNotice(message);
    },
  });

  // The optimistic overlay wins while a write is in flight; the confirmed
  // snapshot bridges the gap until the next authoritative read lands. Both are
  // already scoped to their own poll id by `useVoteSubmission` and by the reset
  // below; the id check here is the last line of defence.
  const poll = useMemo<PollWithResults | null>(() => {
    if (submission.optimisticPoll !== null) {
      return submission.optimisticPoll;
    }
    if (
      confirmedPoll !== null &&
      realtime.poll !== null &&
      confirmedPoll.id === realtime.poll.id &&
      !realtime.poll.hasUserVoted
    ) {
      return confirmedPoll;
    }
    return realtime.poll;
  }, [confirmedPoll, realtime.poll, submission.optimisticPoll]);

  const realtimePollId = realtime.poll?.id ?? null;

  // RACE-02: the confirmed snapshot is scoped to the poll it was produced for.
  // Keying only on the slug was not enough — the same slug can resolve to a
  // different poll id (recreated poll, engine switch to another backend) — and a
  // snapshot that outlived its poll would render one poll's ballot as another
  // poll's tally.
  useEffect(() => {
    setConfirmedPoll(null);
  }, [activeSlug, realtimePollId]);

  // NAV-01: synchronize active slug changes to the address bar without full page reloads
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location || !window.history) {
      return;
    }
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('poll') !== activeSlug) {
        url.searchParams.set('poll', activeSlug);
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Fall through in restricted or non-standard URL contexts
    }
  }, [activeSlug]);

  const { refetch } = realtime;
  useEffect(() => {
    if (submission.lastReceipt === null) {
      return;
    }
    void refetch();
  }, [refetch, submission.lastReceipt]);

  const handleVote = useCallback(
    (optionIds: readonly string[]): void => {
      setNotice(null);
      void submission.submitVote(optionIds);
    },
    [submission],
  );

  const handleShareUrl = useCallback((slug: string): string => {
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    const pathname = typeof window === 'undefined' ? '/' : window.location.pathname || '/';
    return `${origin === '' ? '' : origin}${pathname}?poll=${encodeURIComponent(slug)}`;
  }, []);

  const loadBenchmarkPoll = useCallback((): void => {
    setActiveSlug(DEFAULT_POLL_SLUG);
    setNotice(null);
  }, []);

  const modeLabel =
    engine.report.engine === 'supabase'
      ? engine.report.mode === 'supabase-cloud'
        ? 'Supabase live (cloud)'
        : 'Supabase live (docker)'
      : 'Offline simulation';
  const isOfflineEngine = engine.report.mode === 'offline-mock';
  // Local simulation is never presented as a live connection.
  const isLive = !isOfflineEngine && engine.report.status === 'healthy' && engine.report.isRealtimeConnected;
  const connection: { label: string; detail: string; tone: 'simulated' | 'live' | 'warning' | 'offline' } = isOfflineEngine
    ? { label: 'Local simulation', detail: 'stored in this browser', tone: 'simulated' }
    : isLive
      ? { label: 'Supabase realtime', detail: 'connected', tone: 'live' }
      : {
          label: 'Supabase realtime',
          detail: 'not connected',
          tone: engine.report.status === 'degraded' ? 'warning' : 'offline',
        };

  return (
    <div className="backdrop-grid flex min-h-screen flex-col bg-surface-obsidian text-white">
      <header className="sticky top-0 z-40 border-b border-border-high bg-surface-midnight/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="inline-block h-3 w-3 animate-highbar-pulse bg-accent-cyan" />
            {/* A11Y-001: the brand wordmark is the page-level <h1> (single h1
                per route); section headings stay <h2>, giving an h1→h2 descent. */}
            <h1 className="truncate font-mono text-sm font-black tracking-wider">
              Highbar // realtime poll engine
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {poll !== null && (
              <span className="inline-flex items-baseline gap-1.5 border border-border-high px-2.5 py-1">
                <TabularNumericDisplay
                  value={poll.totalSelections}
                  size="md"
                  tone="cyan"
                  flashOnChange
                  ariaLabel={`${poll.totalSelections} ballots so far`}
                />
                <span className="font-mono text-xs text-text-muted">ballots</span>
              </span>
            )}

            <StatusPulseBadge
              label={`${connection.label}${connection.detail === undefined ? '' : ` · ${connection.detail}`}`}
              tone={connection.tone}
              isPulsing={isLive}
            />

            <HighContrastButton
              size="sm"
              variant={isCreating ? 'secondary' : 'primary'}
              onClick={() => setIsCreating((current) => !current)}
            >
              {isCreating ? 'View active poll' : '+ Create new poll'}
            </HighContrastButton>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-4 sm:px-6 sm:py-6 lg:px-8">


        {notice !== null && (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 border border-accent-emerald bg-accent-emerald/10 p-2.5"
          >
            <p className="font-mono text-xs text-accent-emerald">{notice}</p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="min-h-[48px] border border-accent-emerald px-3 font-mono text-xs font-black text-accent-emerald focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
            >
              Dismiss
            </button>
          </div>
        )}

        <details className="mb-4 border border-border-high bg-surface-midnight p-2 text-xs text-text-muted">
          <summary className="flex min-h-[44px] cursor-pointer items-center px-1 font-mono text-xs font-semibold text-accent-cyan">
            Connection &amp; diagnostics
          </summary>
          <div className="space-y-2 px-1 pt-1">
            <StorageModeIndicator
              report={engine.report}
              isSwitching={engine.isSwitching}
              activeOverride={engine.activeOverride}
              showDeveloperControls={showDeveloperControls}
              className=""
              onRequestEngine={(kind) => void engine.requestEngine(kind)}
              onRefresh={() => void engine.refresh({ force: true })}
              onResetOfflineData={() => {
                // UI-001: one misclick used to irreversibly wipe locally created
                // polls and ballots — require explicit confirmation first.
                const proceed =
                  typeof window === 'undefined' ||
                  typeof window.confirm !== 'function' ||
                  window.confirm(
                    'Reset local data? Locally created polls and ballots will be permanently deleted and the shipped demo dataset restored.',
                  );
                if (!proceed) {
                  return;
                }
                void engine.resetOfflineData();
                setNotice('Offline ballots reset to the shipped demo dataset.');
              }}
            />
            <p className="font-mono text-xs text-text-muted">
              Client fingerprint: {isIdentityReady ? `${fingerprint.slice(0, 10)}…` : 'initialising'}
            </p>
          </div>
        </details>

        {isCreating ? (
          <PollCreationWizard
            service={dataService}
            onCreated={(reference) => {
              setActiveSlug(reference.slug);
              setIsCreating(false);
              setNotice(`Published “${reference.slug}”. Share it with your team.`);
            }}
            onCancel={() => setIsCreating(false)}
          />
        ) : (
          <div className="space-y-4">
            {realtime.isLoading && poll === null && (
              <div className="flex min-h-[280px] items-center justify-center border border-border-high bg-surface-midnight">
                <span className="animate-highbar-pulse font-mono text-sm text-accent-cyan">
                  Establishing secure realtime connection…
                </span>
              </div>
            )}

            {realtime.error !== null && (
              <EmptyStateDisplay
                eyebrow="Critical fault"
                tone="critical"
                title="The requested poll could not be loaded"
                message={realtime.error}
                actionLabel="Load default benchmark poll"
                onAction={loadBenchmarkPoll}
                secondaryActionLabel="Retry connection"
                onSecondaryAction={() => void realtime.refetch()}
                hint={`Engine: ${modeLabel} · ${engine.report.message}`}
              />
            )}

            {poll !== null && (
              <PollDashboardView
                poll={poll}
                service={dataService}
                onSubmitVote={handleVote}
                isLive={isLive}
                deviceSummary={isIdentityReady ? deviceSummary : 'resolving identity…'}
                isRefreshing={realtime.isRefreshing}
                isSubmitting={submission.isSubmitting}
                submissionError={submission.error}
                onDismissError={submission.dismissError}
                pendingOptionIds={submission.pendingOptionIds}
                userSelectedOptionIds={
                  submission.optimisticPoll?.userSelectedOptionIds ?? poll.userSelectedOptionIds
                }
                lastEventSource={realtime.lastEventSource}
                lastUpdatedAt={realtime.lastUpdatedAt}
                feedSignal={feedSignal}
                onShare={() => setIsShareOpen(true)}
                onRefresh={() => void realtime.refetch()}
                onCreatePoll={() => setIsCreating(true)}
              />
            )}
          </div>
        )}
      </main>

      <footer className="mt-8 border-t border-border-high">
        <div className="mx-auto max-w-7xl px-4 py-4 text-center font-mono text-xs text-text-muted sm:text-left">
          Highbar · accessible realtime polls · {modeLabel}
        </div>
      </footer>

      <SharePollModal
        isOpen={isShareOpen && poll !== null}
        pollTitle={poll?.title ?? 'Poll'}
        pollSlug={poll?.slug ?? activeSlug}
        buildShareUrl={handleShareUrl}
        onClose={() => setIsShareOpen(false)}
      />
    </div>
  );
};
