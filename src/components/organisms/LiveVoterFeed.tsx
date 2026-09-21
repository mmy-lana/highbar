import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveVoteEvent } from '../../types';
import { HybridDataService } from '../../lib/storage/HybridDataService';
import { ContrastCard } from '../primitives/ContrastCard';
import { StatusPulseBadge } from '../primitives/StatusPulseBadge';
import { EmptyStateDisplay } from '../templates/EmptyStateDisplay';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const DEFAULT_FEED_INTERVAL_MS = 5_000;
export const DEFAULT_FEED_LIMIT = 12;

/** Compact relative timestamp: `just now`, `42s ago`, `7m ago`, `3h ago`, `2d ago`. */
export function formatRelativeTime(isoTimestamp: string, nowMs: number): string {
  const parsed = new Date(isoTimestamp).getTime();
  if (!Number.isFinite(parsed)) {
    return 'unknown time';
  }

  const elapsed = Math.max(0, nowMs - parsed);
  if (elapsed < 5_000) {
    return 'just now';
  }
  if (elapsed < MINUTE_MS) {
    return `${Math.floor(elapsed / 1000)}s ago`;
  }
  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)}m ago`;
  }
  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)}h ago`;
  }
  return `${Math.floor(elapsed / DAY_MS)}d ago`;
}

export interface LiveVoterFeedProps {
  readonly pollId: string;
  readonly limit?: number;
  readonly refreshIntervalMs?: number;
  /** Bump this value to force an immediate read (realtime push signal). */
  readonly refreshSignal?: number;
  readonly service?: HybridDataService;
  readonly now?: () => Date;
  readonly className?: string;
}

/**
 * Recent ballot stream. The Supabase engine reads the audit trail, the offline
 * engine reads its local records; both are polled on a short interval and on
 * every realtime push signal, so the feed stays live without a socket per
 * component.
 */
export const LiveVoterFeed: React.FC<LiveVoterFeedProps> = ({
  pollId,
  limit = DEFAULT_FEED_LIMIT,
  refreshIntervalMs = DEFAULT_FEED_INTERVAL_MS,
  refreshSignal = 0,
  service,
  now,
  className,
}) => {
  const dataService = service ?? HybridDataService.getInstance();
  const nowRef = useRef<() => Date>(now ?? ((): Date => new Date()));
  nowRef.current = now ?? nowRef.current;

  const [events, setEvents] = useState<readonly LiveVoteEvent[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [tickNow, setTickNow] = useState<number>(() => nowRef.current().getTime());
  const isMounted = useRef<boolean>(true);
  const requestSequence = useRef<number>(0);

  const load = useCallback(async (): Promise<void> => {
    requestSequence.current += 1;
    const sequence = requestSequence.current;

    try {
      const next = await dataService.getRecentActivity(pollId, limit);
      if (!isMounted.current || sequence !== requestSequence.current) {
        return;
      }
      setEvents(next);
      setError(null);
    } catch (caught) {
      if (isMounted.current && sequence === requestSequence.current) {
        setError(HybridDataService.describeError(caught));
      }
    } finally {
      if (isMounted.current && sequence === requestSequence.current) {
        setIsLoading(false);
        setTickNow(nowRef.current().getTime());
      }
    }
  }, [dataService, limit, pollId]);

  useEffect(() => {
    isMounted.current = true;
    void load();

    return () => {
      isMounted.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (refreshSignal === 0) {
      return;
    }
    void load();
  }, [load, refreshSignal]);

  useEffect(() => {
    if (refreshIntervalMs <= 0) {
      return;
    }

    const timer = globalThis.setInterval(() => {
      void load();
    }, refreshIntervalMs);

    return () => {
      globalThis.clearInterval(timer);
    };
  }, [load, refreshIntervalMs]);

  if (error !== null) {
    return (
      <ContrastCard eyebrow="Live activity" title="Voter stream" density="compact" tickColor="#FF2A5F" className={className}>
        <div role="alert" className="border-2 border-accent-crimson bg-accent-crimson/10 p-3">
          <p className="font-mono text-xs text-accent-crimson">{error}</p>
        </div>
      </ContrastCard>
    );
  }

  return (
    <ContrastCard
      eyebrow="Live activity"
      title="Voter stream"
      density="compact"
      tickColor="#00FF88"
      className={className}
      ariaLabel={`Recent ballots for poll ${pollId}`}
      actions={
        <StatusPulseBadge
          label={isLoading ? 'Loading' : `${events.length} recent`}
          tone={isLoading ? 'offline' : 'live'}
          isPulsing={isLoading}
        />
      }
    >
      {events.length === 0 && !isLoading ? (
        <EmptyStateDisplay
          eyebrow="Quiet channel"
          title="No ballots recorded yet"
          message="The audit trail is empty for this poll. The first ballot appears here within one refresh cycle."
          className="border-solid border-border-high p-4"
        />
      ) : (
        <ol className="space-y-2" aria-label="Recent ballots">
          {events.map((event) => (
            <li
              key={event.id}
              className="flex items-center gap-2.5 border-2 border-border-high bg-surface-obsidian px-2.5 py-2"
            >
              <span
                aria-hidden="true"
                className="h-3 w-3 shrink-0 border border-border-strong"
                style={{ backgroundColor: event.colorToken }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs font-bold text-white" title={event.optionText}>
                  {event.optionText}
                </span>
                <span className="block font-mono text-[10px] text-text-muted">
                  fingerprint {event.fingerprintPreview} · {event.source}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-text-muted">
                {formatRelativeTime(event.createdAt, tickNow)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </ContrastCard>
  );
};
