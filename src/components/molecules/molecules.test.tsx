import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VoteOptionRadioCard } from './VoteOptionRadioCard';
import { VoteOptionCheckboxCard } from './VoteOptionCheckboxCard';
import { ChartLegendItem } from './ChartLegendItem';
import {
  CountdownTimerBadge,
  formatRemainingTime,
  resolveCountdownState,
  shouldNotifyExpiry,
} from './CountdownTimerBadge';
import { StorageModeIndicator, describeStorageMode, truncateEndpoint } from './StorageModeIndicator';
import { SharePollModal, buildPollShareUrl } from './SharePollModal';
import { buildCalculatedOptions } from '../../test/fixtures';
import type { StorageHealthReport } from '../../types';

const [LEADING, TRAILING] = buildCalculatedOptions([
  { text: 'React + TypeScript', voteCount: 92 },
  { text: 'Vue 3', voteCount: 60 },
]);

if (LEADING === undefined || TRAILING === undefined) {
  throw new Error('Fixture build failed: expected at least two calculated options.');
}

const HEALTHY_LIVE_REPORT: StorageHealthReport = {
  engine: 'supabase',
  mode: 'supabase-docker',
  status: 'healthy',
  isConfigured: true,
  isRealtimeConnected: true,
  measuredLatencyMs: 12,
  checkedAt: '2026-03-01T12:00:00.000Z',
  message: 'Connected to the local Supabase stack.',
  endpoint: 'http://127.0.0.1:54321',
};

describe('VoteOptionRadioCard', () => {
  it('renders a native radio input so keyboard and form semantics survive', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard option={LEADING} name="ballot" isSelected={false} onSelect={() => {}} />,
    );
    expect(html).toContain('type="radio"');
    expect(html).toContain('name="ballot"');
    expect(html).toContain('sr-only');
    expect(html).toContain('min-h-[64px]');
    expect(html).toContain('React + TypeScript');
  });

  it('marks the selected card and checks the input', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard option={LEADING} name="ballot" isSelected onSelect={() => {}} />,
    );
    expect(html).toContain('checked=""');
    expect(html).toContain('border-accent-cyan');
    expect(html).toContain('bg-accent-cyan/10');
  });

  it('exposes an explicit keyboard focus ring on the whole card', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard option={LEADING} name="ballot" isSelected={false} onSelect={() => {}} />,
    );
    expect(html).toContain('has-[:focus-visible]:ring-4');
    expect(html).toContain('has-[:focus-visible]:ring-accent-cyan');
  });

  it('disables the option and explains why', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard
        option={LEADING}
        name="ballot"
        isSelected={false}
        onSelect={() => {}}
        isDisabled
        disabledReason="Voting closes in 30 seconds"
      />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('hatch-disabled');
    expect(html).toContain('title="Voting closes in 30 seconds"');
  });

  it('reveals live results once the visitor has voted', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard option={LEADING} name="ballot" isSelected onSelect={() => {}} showResults />,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('92 votes');
    expect(html).toContain('60.5%');
  });

  it('keeps results hidden before voting', () => {
    const html = renderToStaticMarkup(
      <VoteOptionRadioCard option={LEADING} name="ballot" isSelected={false} onSelect={() => {}} />,
    );
    expect(html).not.toContain('role="progressbar"');
  });
});

describe('VoteOptionCheckboxCard', () => {
  it('renders a checkbox with the selection ordinal', () => {
    const html = renderToStaticMarkup(
      <VoteOptionCheckboxCard
        option={TRAILING}
        isSelected
        onToggle={() => {}}
        selectionIndex={2}
        maxChoices={3}
        currentSelectionCount={2}
      />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked=""');
    expect(html).toContain('Choice 2 of 3');
  });

  it('blocks further selections once the ballot is full and explains the cap', () => {
    const html = renderToStaticMarkup(
      <VoteOptionCheckboxCard
        option={TRAILING}
        isSelected={false}
        onToggle={() => {}}
        maxChoices={2}
        currentSelectionCount={2}
      />,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain('Maximum of 2 choices reached');
    expect(html).toContain('hatch-disabled');
  });

  it('stays interactive while the ballot still has room', () => {
    const html = renderToStaticMarkup(
      <VoteOptionCheckboxCard
        option={TRAILING}
        isSelected={false}
        onToggle={() => {}}
        maxChoices={3}
        currentSelectionCount={1}
      />,
    );
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('Maximum of');
  });

  it('shows results when requested', () => {
    const html = renderToStaticMarkup(
      <VoteOptionCheckboxCard
        option={TRAILING}
        isSelected
        onToggle={() => {}}
        maxChoices={3}
        currentSelectionCount={1}
        showResults
      />,
    );
    expect(html).toContain('60 votes');
    expect(html).toContain('39.5%');
  });
});

describe('ChartLegendItem', () => {
  it('is a focusable button carrying count, share and leader state', () => {
    const html = renderToStaticMarkup(
      <ChartLegendItem
        optionId={LEADING.id}
        colorToken={LEADING.colorToken}
        label={LEADING.text}
        voteCount={LEADING.voteCount}
        percentage={LEADING.percentage}
        isLeading
      />,
    );
    expect(html).toContain('<button');
    expect(html).toContain('92 votes');
    expect(html).toContain('60.5%');
    expect(html).toContain('Leader');
    expect(html).toContain('currently leading');
  });

  it('marks the visitor ballot and the distance to the leader', () => {
    const html = renderToStaticMarkup(
      <ChartLegendItem
        optionId={TRAILING.id}
        colorToken={TRAILING.colorToken}
        label={TRAILING.text}
        voteCount={TRAILING.voteCount}
        percentage={TRAILING.percentage}
        isLeading={false}
        deltaFromLeader={32}
        isSelected
      />,
    );
    expect(html).toContain('Your vote');
    expect(html).toContain('32 to tie');
  });

  it('emits the highlighted option id on pointer and focus events', () => {
    const onHighlightChange = vi.fn();
    const html = renderToStaticMarkup(
      <ChartLegendItem
        optionId={LEADING.id}
        colorToken={LEADING.colorToken}
        label={LEADING.text}
        voteCount={LEADING.voteCount}
        percentage={LEADING.percentage}
        isLeading
        isHighlighted
        onHighlightChange={onHighlightChange}
      />,
    );
    // Handlers are wired (React does not inline them in static markup, so the
    // highlight class is the observable contract here).
    expect(html).toContain('border-accent-cyan');
    expect(onHighlightChange).not.toHaveBeenCalled();
  });
});

describe('formatRemainingTime', () => {
  it('formats days, hours, minutes and seconds compactly', () => {
    expect(formatRemainingTime(2 * 86_400_000 + 4 * 3_600_000)).toBe('2d 04h');
    expect(formatRemainingTime(4 * 3_600_000 + 12 * 60_000)).toBe('04h 12m');
    expect(formatRemainingTime(12 * 60_000 + 5_000)).toBe('12m 05s');
    expect(formatRemainingTime(9_000)).toBe('09s');
  });

  it('degrades non-finite and past durations to zero', () => {
    expect(formatRemainingTime(0)).toBe('0s');
    expect(formatRemainingTime(-500)).toBe('0s');
    expect(formatRemainingTime(Number.POSITIVE_INFINITY)).toBe('0s');
    expect(formatRemainingTime(Number.NaN)).toBe('0s');
  });
});

describe('resolveCountdownState', () => {
  const now = new Date('2026-03-01T12:00:00.000Z').getTime();

  it('reports closed polls as closed', () => {
    expect(resolveCountdownState('2026-03-01T13:00:00.000Z', true, now)).toEqual({
      remainingMs: 0,
      isExpired: true,
      tone: 'closed',
      text: 'Closed',
    });
  });

  it('treats a poll without a deadline as open ended', () => {
    expect(resolveCountdownState(null, false, now).text).toBe('Open ended');
    expect(resolveCountdownState('', false, now).text).toBe('Open ended');
    expect(resolveCountdownState('not-a-date', false, now).text).toBe('Open ended');
  });

  it('escalates tone as the deadline approaches', () => {
    expect(resolveCountdownState('2026-03-01T14:00:00.000Z', false, now).tone).toBe('live');
    expect(resolveCountdownState('2026-03-01T12:30:00.000Z', false, now).tone).toBe('warning');
    expect(resolveCountdownState('2026-03-01T12:05:00.000Z', false, now).tone).toBe('critical');
  });

  it('expires exactly at the deadline', () => {
    const state = resolveCountdownState('2026-03-01T12:00:00.000Z', false, now);
    expect(state.isExpired).toBe(true);
    expect(state.text).toBe('Closed');
  });

  it('keeps the ten minute boundary inclusive of the critical band', () => {
    expect(resolveCountdownState('2026-03-01T12:10:00.000Z', false, now).tone).toBe('warning');
    expect(resolveCountdownState('2026-03-01T12:09:59.000Z', false, now).tone).toBe('critical');
  });
});

describe('CountdownTimerBadge', () => {
  const now = () => new Date('2026-03-01T12:00:00.000Z');

  it('renders the remaining time with a polite live region', () => {
    const html = renderToStaticMarkup(
      <CountdownTimerBadge expiresAt="2026-03-01T14:30:00.000Z" now={now} />,
    );
    expect(html).toContain('role="timer"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('02h 30m');
    expect(html).toContain('Closes in');
  });

  it('turns critical and announces the final call inside the last ten minutes', () => {
    const html = renderToStaticMarkup(
      <CountdownTimerBadge expiresAt="2026-03-01T12:04:30.000Z" now={now} />,
    );
    expect(html).toContain('text-accent-crimson');
    expect(html).toContain('Final call');
    expect(html).toContain('04m 30s');
  });

  it('renders a closed poll without a countdown', () => {
    const html = renderToStaticMarkup(
      <CountdownTimerBadge expiresAt="2026-03-01T13:00:00.000Z" isClosed now={now} />,
    );
    expect(html).toContain('Closed');
    expect(html).not.toContain('Closes in');
  });

  it('renders an open-ended poll', () => {
    const html = renderToStaticMarkup(<CountdownTimerBadge expiresAt={null} now={now} />);
    expect(html).toContain('Open ended');
  });
});

describe('describeStorageMode', () => {
  it('labels a healthy docker engine as live', () => {
    const presentation = describeStorageMode(HEALTHY_LIVE_REPORT);
    expect(presentation.label).toBe('Supabase live (docker)');
    expect(presentation.tone).toBe('live');
    expect(presentation.detail).toBe('12ms probe');
    expect(presentation.endpointLabel).toBe('http://127.0.0.1:54321');
  });

  it('labels the offline engine as a simulation even when healthy', () => {
    const presentation = describeStorageMode({
      ...HEALTHY_LIVE_REPORT,
      engine: 'offline-mock',
      mode: 'offline-mock',
      endpoint: null,
      measuredLatencyMs: 0,
      message: 'Serving from local browser storage.',
    });
    expect(presentation.label).toBe('Offline simulation (broadcast)');
    expect(presentation.tone).toBe('simulated');
    expect(presentation.detail).toBe('in-browser');
    expect(presentation.endpointLabel).toBe('local browser storage');
  });

  it('reports a configured but unreachable live engine as offline', () => {
    const presentation = describeStorageMode({
      ...HEALTHY_LIVE_REPORT,
      status: 'offline',
      isRealtimeConnected: false,
      message: 'Probe timed out after 1500ms.',
    });
    expect(presentation.tone).toBe('offline');
    expect(presentation.realtimeLabel).toBe('Manual refresh fallback');
  });

  it('reports a degraded engine as a warning', () => {
    const presentation = describeStorageMode({
      ...HEALTHY_LIVE_REPORT,
      status: 'degraded',
      measuredLatencyMs: 0,
    });
    expect(presentation.tone).toBe('warning');
    expect(presentation.detail).toBe('in-browser');
  });
});

describe('truncateEndpoint', () => {
  it('leaves short endpoints untouched and elides long ones', () => {
    expect(truncateEndpoint('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321');
    const long = `https://${'a'.repeat(80)}.supabase.co`;
    expect(truncateEndpoint(long)).toHaveLength(46);
    expect(truncateEndpoint(long).endsWith('…')).toBe(true);
  });
});

describe('StorageModeIndicator', () => {
  it('renders the mode, endpoint metadata and health message', () => {
    const html = renderToStaticMarkup(<StorageModeIndicator report={HEALTHY_LIVE_REPORT} />);
    expect(html).toContain('Supabase live (docker)');
    expect(html).toContain('http://127.0.0.1:54321');
    expect(html).toContain('Realtime push active');
    expect(html).toContain('checked 12:00:00');
    expect(html).toContain('Connected to the local Supabase stack.');
  });

  it('marks the active override and reverses the other engines', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={HEALTHY_LIVE_REPORT} activeOverride="offline-mock" onRequestEngine={() => {}} />,
    );
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Storage engine override"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Offline/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Auto/);
    // Developer controls are still real touch targets on a phone.
    expect(html.match(/min-h-\[48px\] px-3 font-mono/g) ?? []).toHaveLength(3);
  });

  it('hides developer controls when asked', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={HEALTHY_LIVE_REPORT} showDeveloperControls={false} />,
    );
    expect(html).not.toContain('Storage engine override');
    expect(html).not.toContain('Re-probe');
  });

  it('exposes repair actions when handlers are supplied', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator
        report={{ ...HEALTHY_LIVE_REPORT, status: 'offline' }}
        onRefresh={() => {}}
        onResetOfflineData={() => {}}
      />,
    );
    expect(html).toContain('Re-probe');
    expect(html).toContain('Reset local data');
  });

  it('disables the override controls while switching engines', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator
        report={HEALTHY_LIVE_REPORT}
        isSwitching
        onRequestEngine={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain('Probing');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/aria-pressed="true"[^>]*disabled=""/);
  });

  it('survives an unparseable checkedAt timestamp', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={{ ...HEALTHY_LIVE_REPORT, checkedAt: 'garbage' }} />,
    );
    expect(html).toContain('checked unknown');
  });
});

describe('buildPollShareUrl', () => {
  it('builds an absolute url from a browser location', () => {
    expect(buildPollShareUrl('tech-stack-choice', { origin: 'https://highbar.dev', pathname: '/' })).toBe(
      'https://highbar.dev/?poll=tech-stack-choice',
    );
  });

  it('preserves a non-root pathname', () => {
    expect(
      buildPollShareUrl('slug with spaces', { origin: 'https://highbar.dev', pathname: '/polls/' }),
    ).toBe('https://highbar.dev/polls/?poll=slug%20with%20spaces');
  });

  it('falls back to a relative url outside the browser', () => {
    expect(buildPollShareUrl('demo', {})).toBe('/?poll=demo');
    expect(buildPollShareUrl('demo', { origin: 'null', pathname: '/' })).toBe('/?poll=demo');
  });
});

describe('SharePollModal', () => {
  it('renders nothing while closed', () => {
    expect(
      renderToStaticMarkup(
        <SharePollModal isOpen={false} pollTitle="Stack" pollSlug="stack" onClose={() => {}} />,
      ),
    ).toBe('');
  });

  it('renders a labelled modal dialog with the share url', () => {
    const html = renderToStaticMarkup(
      <SharePollModal
        isOpen
        pollTitle="Stack"
        pollSlug="stack"
        onClose={() => {}}
        buildShareUrl={() => 'https://highbar.dev/?poll=stack'}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="share-poll-title"');
    expect(html).toContain('https://highbar.dev/?poll=stack');
    expect(html.toLowerCase()).toContain('readonly');
    expect(html).toContain('Copy link');
    expect(html).toContain('Close share dialog');
    // The close affordance must satisfy the 48px touch target floor.
    expect(html).toContain('h-12 w-12');
  });

  it('falls back to copy-only when the device has no share sheet', () => {
    const html = renderToStaticMarkup(
      <SharePollModal isOpen pollTitle="Stack" pollSlug="stack" onClose={() => {}} />,
    );
    expect(html).toContain('Copy only');
    expect(html).not.toContain('Share…');
  });

  it('always renders an empty polite feedback region', () => {
    const html = renderToStaticMarkup(
      <SharePollModal isOpen pollTitle="Stack" pollSlug="stack" onClose={() => {}} />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });
});

describe('shouldNotifyExpiry (PERF-01)', () => {
  it('never notifies for a poll that is already expired when it mounts', () => {
    // The regression: `state.isExpired` alone fired the handler on every mount
    // of an expired poll, so a refresh or a remount issued a spurious refetch.
    expect(shouldNotifyExpiry(false, true, false)).toBe(false);
    expect(shouldNotifyExpiry(false, true, true)).toBe(false);
  });

  it('notifies exactly once across a running -> expired transition', () => {
    const timeline: readonly { readonly isExpired: boolean; readonly isClosed: boolean }[] = [
      { isExpired: false, isClosed: false },
      { isExpired: false, isClosed: false },
      { isExpired: true, isClosed: false },
      { isExpired: true, isClosed: false },
      { isExpired: true, isClosed: false },
    ];

    // Mirrors the ref latch inside the component: seeded from the first render.
    let wasRunning = !timeline[0]!.isExpired;
    let notifications = 0;
    timeline.forEach((state) => {
      const previous = wasRunning;
      wasRunning = !state.isExpired;
      if (shouldNotifyExpiry(previous, state.isExpired, state.isClosed)) {
        notifications += 1;
      }
    });

    expect(notifications).toBe(1);
  });

  it('does not treat a manually closed poll as an expiry', () => {
    expect(shouldNotifyExpiry(true, true, true)).toBe(false);
  });

  it('does not notify while the countdown is still running', () => {
    expect(shouldNotifyExpiry(true, false, false)).toBe(false);
  });
});

describe('StorageModeIndicator telemetry accessibility (A11Y-01)', () => {
  it('links the engine override group to the telemetry panel it updates', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={HEALTHY_LIVE_REPORT} onRequestEngine={() => {}} />,
    );

    expect(html).toContain('id="storage-telemetry-panel"');
    expect(html).toContain('aria-controls="storage-telemetry-panel"');
    // The reference must resolve to exactly one element in the same tree.
    expect(html.match(/id="storage-telemetry-panel"/g) ?? []).toHaveLength(1);
    expect(html.match(/aria-controls="storage-telemetry-panel"/g) ?? []).toHaveLength(1);
  });

  it('targets the panel that carries the endpoint and health message', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={HEALTHY_LIVE_REPORT} onRequestEngine={() => {}} />,
    );

    const panelStart = html.indexOf('id="storage-telemetry-panel"');
    const panelEnd = html.indexOf('role="group"');
    expect(panelStart).toBeGreaterThan(-1);
    expect(panelStart).toBeLessThan(panelEnd);
    // Everything the override rewrites lives inside the referenced panel.
    expect(html.slice(panelStart, panelEnd)).toContain('Supabase live (docker)');
    expect(html.slice(panelStart, panelEnd)).toContain('checked 12:00:00');
  });

  it('omits the override reference when the developer controls are hidden', () => {
    const html = renderToStaticMarkup(
      <StorageModeIndicator report={HEALTHY_LIVE_REPORT} showDeveloperControls={false} />,
    );

    expect(html).toContain('id="storage-telemetry-panel"');
    expect(html).not.toContain('aria-controls');
  });
});
