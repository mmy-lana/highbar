import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils/cn';
import type { StatusPulseTone } from '../primitives/StatusPulseBadge';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Below this threshold the countdown switches to fluorescent crimson. */
export const COUNTDOWN_CRITICAL_MS = 10 * MINUTE_MS;

/** Below this threshold the countdown switches to amber. */
export const COUNTDOWN_WARNING_MS = 60 * MINUTE_MS;

export interface CountdownTimerBadgeProps {
  readonly expiresAt: string | null;
  readonly isClosed?: boolean;
  /** Injectable clock; every test and the SSR pass rely on it. */
  readonly now?: () => Date;
  readonly onExpire?: () => void;
  readonly className?: string;
  readonly label?: string;
}

export interface CountdownState {
  readonly remainingMs: number;
  readonly isExpired: boolean;
  readonly tone: StatusPulseTone;
  readonly text: string;
}

/**
 * Formats a duration as a compact engineering string: `2d 04h`, `04h 12m`,
 * `12m 05s` or `09s`. Non-finite input degrades to `0s`.
 */
export function formatRemainingTime(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return '0s';
  }

  const days = Math.floor(remainingMs / DAY_MS);
  const hours = Math.floor((remainingMs % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((remainingMs % HOUR_MS) / MINUTE_MS);
  const seconds = Math.floor((remainingMs % MINUTE_MS) / 1000);

  if (days > 0) {
    return `${days}d ${String(hours).padStart(2, '0')}h`;
  }
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`;
  }
  if (minutes > 0) {
    return `${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${String(seconds).padStart(2, '0')}s`;
}

/**
 * Resolves the full countdown presentation for a given deadline. Pure so the
 * tone thresholds are unit-testable without rendering.
 */
export function resolveCountdownState(
  expiresAt: string | null,
  isClosed: boolean,
  nowMs: number,
): CountdownState {
  if (isClosed) {
    return { remainingMs: 0, isExpired: true, tone: 'closed', text: 'Closed' };
  }

  if (expiresAt === null || expiresAt.trim() === '') {
    return { remainingMs: Number.POSITIVE_INFINITY, isExpired: false, tone: 'live', text: 'Open ended' };
  }

  const deadline = new Date(expiresAt).getTime();
  if (!Number.isFinite(deadline)) {
    return { remainingMs: Number.POSITIVE_INFINITY, isExpired: false, tone: 'live', text: 'Open ended' };
  }

  const remainingMs = deadline - nowMs;
  if (remainingMs <= 0) {
    return { remainingMs: 0, isExpired: true, tone: 'closed', text: 'Closed' };
  }

  const tone: StatusPulseTone =
    remainingMs < COUNTDOWN_CRITICAL_MS ? 'critical' : remainingMs < COUNTDOWN_WARNING_MS ? 'warning' : 'live';

  return { remainingMs, isExpired: false, tone, text: formatRemainingTime(remainingMs) };
}

/**
 * PERF-01: true only for a live running -> expired transition. A poll that is
 * already expired when the badge mounts (a refresh after the deadline, a card
 * scrolled into view, a remount after recovery) reports `wasRunning === false`
 * and must not notify, or every mount would fire the expiry handler and trigger
 * a needless refetch.
 */
export function shouldNotifyExpiry(wasRunning: boolean, isExpired: boolean, isClosed: boolean): boolean {
  return wasRunning && isExpired && !isClosed;
}

const TONE_TEXT: Readonly<Record<StatusPulseTone, string>> = {
  live: 'text-accent-emerald',
  simulated: 'text-accent-amber',
  warning: 'text-accent-amber',
  critical: 'text-accent-crimson',
  offline: 'text-text-muted',
  closed: 'text-accent-crimson',
};

const TONE_FRAME: Readonly<Record<StatusPulseTone, string>> = {
  live: 'border-border-high bg-surface-midnight',
  simulated: 'border-accent-amber bg-accent-amber/10',
  warning: 'border-accent-amber bg-accent-amber/10',
  critical: 'border-accent-crimson bg-accent-crimson/10',
  offline: 'border-border-high bg-surface-track',
  closed: 'border-accent-crimson bg-accent-crimson/10',
};

/**
 * Live countdown to `expiresAt`. Ticks once per second while more than a minute
 * remains and once per second below that, stopping entirely once expired.
 */
export const CountdownTimerBadge: React.FC<CountdownTimerBadgeProps> = ({
  expiresAt,
  isClosed = false,
  now,
  onExpire,
  className,
  label = 'Closes in',
}) => {
  const nowRef = useRef(now);
  nowRef.current = now;

  const readNow = (): number => (nowRef.current ? nowRef.current().getTime() : Date.now());
  const [nowMs, setNowMs] = useState<number>(() => readNow());
  const state = resolveCountdownState(expiresAt, isClosed, nowMs);

  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  // PERF-01: seeded from the first render, so a poll that mounts already
  // expired (a refresh after the deadline, a card scrolling into view, a
  // remount after recovery) is not mistaken for a running -> expired edge.
  const wasRunningRef = useRef(!state.isExpired);

  useEffect(() => {
    if (state.isExpired) {
      return;
    }

    const timer = globalThis.setInterval(() => {
      setNowMs(readNow());
    }, 1000);

    return () => {
      globalThis.clearInterval(timer);
    };
  }, [state.isExpired, expiresAt, isClosed]);

  useEffect(() => {
    const wasRunning = wasRunningRef.current;
    wasRunningRef.current = !state.isExpired;

    if (shouldNotifyExpiry(wasRunning, state.isExpired, isClosed)) {
      onExpireRef.current?.();
    }
  }, [state.isExpired, isClosed]);

  const isOpenEnded = !Number.isFinite(state.remainingMs) && !state.isExpired;
  // Once the poll is closed the prefix "Closes in" would be a lie, so the
  // accessible name switches to a neutral status prefix.
  const accessiblePrefix = state.isExpired ? 'Status' : label;

  return (
    <span
      role="timer"
      aria-live={state.isExpired ? 'off' : 'polite'}
      aria-label={`${accessiblePrefix}: ${state.text}`}
      className={cn(
        'inline-flex min-h-[32px] items-center gap-2 border px-2.5 py-1',
        TONE_FRAME[state.tone],
        className,
      )}
    >
      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {accessiblePrefix}
      </span>
      <span className={cn('font-mono text-xs font-black tabular-nums', TONE_TEXT[state.tone])}>
        {state.text}
      </span>
      {!state.isExpired && !isOpenEnded && state.tone === 'critical' && (
        <span className="animate-highbar-pulse font-mono text-[10px] font-black uppercase text-accent-crimson">
          Final call
        </span>
      )}
    </span>
  );
};
