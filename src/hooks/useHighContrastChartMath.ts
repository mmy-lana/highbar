import { useEffect, useMemo, useRef, useState } from 'react';
import type { CalculatedPollOption } from '../types';
import { sumPercentages } from '../lib/utils/hareNiemeyer';

export type ChartTrendDirection = 'up' | 'flat' | 'down';

export interface ChartTrendMarker {
  readonly optionId: string;
  /** Absolute change in ballots since the previous observation. */
  readonly gain: number;
  readonly direction: ChartTrendDirection;
  readonly changedAt: string;
  /** Monotonic counter so consumers can restart a flash animation. */
  readonly revision: number;
}

export interface VoteCountDelta {
  readonly optionId: string;
  readonly previousCount: number;
  readonly currentCount: number;
  readonly gain: number;
  readonly direction: ChartTrendDirection;
}

export interface HighContrastChartMath {
  /** Options sorted by ballots desc, then by display order, then by id. */
  readonly sortedOptions: readonly CalculatedPollOption[];
  readonly leaderIds: readonly string[];
  readonly maxVoteCount: number;
  readonly totalSelections: number;
  /** Always 0 when there are no ballots, otherwise exactly 100. */
  readonly percentagesSum: number;
  readonly trendByOptionId: Readonly<Record<string, ChartTrendMarker>>;
  readonly lastChangedAt: string | null;
}

/** Collapses an option list into an `optionId -> voteCount` snapshot. */
export function buildVoteCountSnapshot(
  options: readonly CalculatedPollOption[],
): Readonly<Record<string, number>> {
  const snapshot: Record<string, number> = {};
  options.forEach((option) => {
    snapshot[option.id] = Number.isFinite(option.voteCount) ? option.voteCount : 0;
  });
  return snapshot;
}

/**
 * Diffs two vote-count snapshots. Options that only exist in one of the two
 * snapshots still produce a delta, tagged `flat` when nothing moved, so that a
 * newly created option never reports a bogus spike.
 */
export function diffVoteCounts(
  previous: Readonly<Record<string, number>>,
  current: Readonly<Record<string, number>>,
): readonly VoteCountDelta[] {
  const ids = Array.from(new Set([...Object.keys(previous), ...Object.keys(current)]));

  return ids.map((optionId) => {
    const previousCount = previous[optionId] ?? 0;
    const currentCount = current[optionId] ?? 0;
    const gain = currentCount - previousCount;

    return {
      optionId,
      previousCount,
      currentCount,
      gain,
      direction: gain > 0 ? 'up' : gain < 0 ? 'down' : 'flat',
    };
  });
}

/** Stable ordering used by every chart and legend in the dashboard. */
export function sortOptionsBySupport(
  options: readonly CalculatedPollOption[],
): readonly CalculatedPollOption[] {
  return [...options].sort((left, right) => {
    if (right.voteCount !== left.voteCount) {
      return right.voteCount - left.voteCount;
    }
    if (left.orderIndex !== right.orderIndex) {
      return left.orderIndex - right.orderIndex;
    }
    return left.id.localeCompare(right.id);
  });
}

/**
 * Derives everything the bar chart, legend and header need from a raw option
 * list, and tracks per-option vote jumps between renders so the UI can flash a
 * `+N` trend marker without any additional subscriptions.
 */
export function useHighContrastChartMath(
  options: readonly CalculatedPollOption[],
  now: () => Date = () => new Date(),
): HighContrastChartMath {
  const sortedOptions = useMemo(() => sortOptionsBySupport(options), [options]);

  const maxVoteCount = useMemo(
    () => sortedOptions.reduce((max, option) => Math.max(max, option.voteCount), 0),
    [sortedOptions],
  );

  const leaderIds = useMemo(
    () =>
      maxVoteCount > 0
        ? sortedOptions.filter((option) => option.voteCount === maxVoteCount).map((option) => option.id)
        : [],
    [maxVoteCount, sortedOptions],
  );

  const totalSelections = useMemo(
    () => sortedOptions.reduce((total, option) => total + option.voteCount, 0),
    [sortedOptions],
  );

  const percentagesSum = useMemo(
    () => sumPercentages(sortedOptions.map((option) => option.percentage)),
    [sortedOptions],
  );

  const [trendByOptionId, setTrendByOptionId] = useState<Readonly<Record<string, ChartTrendMarker>>>({});
  const [lastChangedAt, setLastChangedAt] = useState<string | null>(null);
  const previousSnapshot = useRef<Readonly<Record<string, number>> | null>(null);
  const previousTrends = useRef<Readonly<Record<string, ChartTrendMarker>>>({});
  const nowRef = useRef(now);
  nowRef.current = now;

  useEffect(() => {
    const current = buildVoteCountSnapshot(options);
    const previous = previousSnapshot.current;
    previousSnapshot.current = current;

    // The first observation has nothing to compare against.
    if (previous === null) {
      return;
    }

    const deltas = diffVoteCounts(previous, current);
    if (!deltas.some((delta) => delta.direction !== 'flat')) {
      return;
    }

    const changedAt = nowRef.current().toISOString();
    const next: Record<string, ChartTrendMarker> = {};

    deltas.forEach((delta) => {
      if (delta.direction === 'flat') {
        return;
      }
      next[delta.optionId] = {
        optionId: delta.optionId,
        gain: delta.gain,
        direction: delta.direction,
        changedAt,
        revision: (previousTrends.current[delta.optionId]?.revision ?? 0) + 1,
      };
    });

    previousTrends.current = next;
    setTrendByOptionId(next);
    setLastChangedAt(changedAt);
  }, [options]);

  return {
    sortedOptions,
    leaderIds,
    maxVoteCount,
    totalSelections,
    percentagesSum,
    trendByOptionId,
    lastChangedAt,
  };
}
