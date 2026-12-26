import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  PollCreationWizard,
  createEmptyDraft,
  draftToPayload,
  fromLocalDateTimeInput,
  toLocalDateTimeInput,
  toPreviewOptions,
} from './PollCreationWizard';
import { PollHeaderSection } from './PollHeaderSection';
import { PollAnalyticsBreakdown } from './PollAnalyticsBreakdown';
import { LiveVoterFeed, formatRelativeTime } from './LiveVoterFeed';
import { buildPollWithResults } from '../../lib/storage/StorageDriver';
import { FIXTURE_NOW, SAMPLE_OPTION_SPECS, makePoll, makePollOptions } from '../../test/fixtures';

const POLL_ID = 'poll-fixture-0001';
const OPTION_IDS = makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS).map((option) => option.id);

const POLL = buildPollWithResults(
  makePoll(),
  makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS),
  [],
  1,
  FIXTURE_NOW,
);

const VOTED_POLL = buildPollWithResults(
  makePoll(),
  makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS),
  [OPTION_IDS[0]!],
  1,
  FIXTURE_NOW,
);

describe('PollHeaderSection', () => {
  it('renders identity, totals, leader share and ballot rules', () => {
    const html = renderToStaticMarkup(<PollHeaderSection poll={POLL} />);

    expect(html).toContain('Poll · Engineering');
    expect(html).toContain('Which stack should we standardise on?');
    expect(html).toContain('Single choice benchmark poll.');
    expect(html).toContain('Total ballots');
    expect(html).toContain('200');
    expect(html).toContain('Leading share');
    expect(html).toContain('46.0');
    expect(html).toContain('Single');
    expect(html).toContain('Slug: tech-stack-choice');
    expect(html).toContain('Accepting ballots');
  });

  it('exposes share, refresh and create actions', () => {
    const html = renderToStaticMarkup(
      <PollHeaderSection
        poll={POLL}
        onShare={() => {}}
        onRefresh={() => {}}
        onCreatePoll={() => {}}
        isRefreshing
      />,
    );
    expect(html).toContain('Copy link');
    expect(html).toContain('Syncing');
    expect(html).toContain('+ New poll');
  });

  it('reports provenance of the last change', () => {
    const html = renderToStaticMarkup(
      <PollHeaderSection
        poll={POLL}
        lastEventSource="broadcast-channel"
        lastUpdatedAt="2026-03-01T12:34:56.000Z"
        deviceSummary="Chrome 141 on macOS"
      />,
    );
    expect(html).toContain('cross-tab broadcast');
    expect(html).toContain('updated 12:34:56');
    expect(html).toContain('Chrome 141 on macOS');
  });

  it('shows the recorded ballot and multi-choice rules', () => {
    const multi = buildPollWithResults(
      makePoll({ allowMultiple: true, maxChoices: 2 }),
      makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS),
      [OPTION_IDS[0]!, OPTION_IDS[1]!],
      1,
      FIXTURE_NOW,
    );

    expect(renderToStaticMarkup(<PollHeaderSection poll={multi} />)).toContain('Max choices');
    expect(renderToStaticMarkup(<PollHeaderSection poll={VOTED_POLL} />)).toContain('You voted');
  });

  it('marks a closed poll', () => {
    const closed = buildPollWithResults(
      makePoll({ isClosed: true }),
      makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS),
      [],
      1,
      FIXTURE_NOW,
    );
    expect(renderToStaticMarkup(<PollHeaderSection poll={closed} />)).toContain('Closed');
  });
});

describe('PollAnalyticsBreakdown', () => {
  it('renders the chart, derived statistics and an interactive legend', () => {
    const html = renderToStaticMarkup(<PollAnalyticsBreakdown poll={POLL} />);

    expect(html).toContain('Live analytics distribution');
    expect(html).toContain('Distribution audit');
    expect(html).toContain('Leader share');
    expect(html).toContain('Margin over 2nd');
    expect(html).toContain('Spread');
    expect(html).toContain('Rounding');
    expect(html).toContain('Interactive legend');
    expect(html).toContain('Rank 2 of 3');
  });

  it('audits the rounding as exact when ballots exist', () => {
    const html = renderToStaticMarkup(<PollAnalyticsBreakdown poll={POLL} />);
    expect(html).toContain('100.0');
    expect(html).toContain('exact by design');
  });

  it('warns when two options are tied for first place', () => {
    const tied = buildPollWithResults(
      makePoll(),
      makePollOptions(POLL_ID, [
        { text: 'Alpha', voteCount: 10 },
        { text: 'Beta', voteCount: 10 },
      ]),
      [],
      1,
      FIXTURE_NOW,
    );
    const html = renderToStaticMarkup(<PollAnalyticsBreakdown poll={tied} />);

    expect(html).toContain('tied for first place');
    expect(html).toContain('Dead heat');
  });

  it('marks the visitor ballot in the legend', () => {
    const html = renderToStaticMarkup(<PollAnalyticsBreakdown poll={VOTED_POLL} />);
    expect(html).toContain('Your vote');
  });

  it('renders an empty state instead of a chart when there are no options', () => {
    const optionless = buildPollWithResults(makePoll(), [], [], 1, FIXTURE_NOW);
    const html = renderToStaticMarkup(<PollAnalyticsBreakdown poll={optionless} />);

    expect(html).toContain('No options to chart yet');
    expect(html).not.toContain('role="progressbar"');
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-03-01T12:00:00.000Z').getTime();

  it('formats every magnitude of elapsed time', () => {
    expect(formatRelativeTime('2026-03-01T11:59:58.000Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-03-01T11:59:45.000Z', now)).toBe('15s ago');
    expect(formatRelativeTime('2026-03-01T11:47:00.000Z', now)).toBe('13m ago');
    expect(formatRelativeTime('2026-03-01T08:00:00.000Z', now)).toBe('4h ago');
    expect(formatRelativeTime('2026-02-27T12:00:00.000Z', now)).toBe('2d ago');
  });

  it('clamps future timestamps to just now and flags invalid input', () => {
    expect(formatRelativeTime('2026-03-01T12:05:00.000Z', now)).toBe('just now');
    expect(formatRelativeTime('not-a-date', now)).toBe('unknown time');
  });
});

describe('LiveVoterFeed', () => {
  it('renders the loading state on first paint', () => {
    const html = renderToStaticMarkup(<LiveVoterFeed pollId={POLL_ID} />);
    expect(html).toContain('Voter stream');
    expect(html).toContain('Loading');
    expect(html).toContain(`Recent ballots for poll ${POLL_ID}`);
  });

  it('honours a custom refresh cadence without throwing', () => {
    const html = renderToStaticMarkup(
      <LiveVoterFeed pollId={POLL_ID} refreshIntervalMs={0} limit={4} refreshSignal={3} />,
    );
    expect(html).toContain('Voter stream');
  });
});

describe('wizard date helpers', () => {
  it('round-trips a local datetime without shifting the clock', () => {
    const local = new Date(2026, 2, 1, 9, 30);
    const value = toLocalDateTimeInput(local);
    expect(value).toBe('2026-03-01T09:30');

    const iso = fromLocalDateTimeInput(value);
    expect(iso).not.toBeNull();
    expect(new Date(iso ?? '').getTime()).toBe(local.getTime());
  });

  it('returns an empty string for an invalid date and null for an empty or invalid input', () => {
    expect(toLocalDateTimeInput(new Date('nope'))).toBe('');
    expect(fromLocalDateTimeInput('')).toBeNull();
    expect(fromLocalDateTimeInput('   ')).toBeNull();
    expect(fromLocalDateTimeInput('not-a-date')).toBeNull();
  });
});

describe('createEmptyDraft', () => {
  it('starts with two option rows and a one week deadline', () => {
    const now = new Date(2026, 2, 1, 9, 30);
    const draft = createEmptyDraft(now, 'Product');

    expect(draft.options).toHaveLength(2);
    expect(draft.category).toBe('Product');
    expect(draft.allowMultiple).toBe(false);
    expect(draft.maxChoices).toBe(1);
    expect(draft.hasDeadline).toBe(true);
    expect(draft.expiresAtLocal).toBe(toLocalDateTimeInput(new Date(now.getTime() + 7 * 86_400_000)));
  });
});

describe('draftToPayload', () => {
  it('assigns palette colours in row order and trims the text', () => {
    const draft = {
      ...createEmptyDraft(),
      title: '  Which stack?  ',
      category: ' Engineering ',
      options: [
        { id: 'a', text: ' React ' },
        { id: 'b', text: ' Vue ' },
        { id: 'c', text: ' Svelte ' },
      ],
    };

    const payload = draftToPayload(draft);
    expect(payload.title).toBe('Which stack?');
    expect(payload.category).toBe('Engineering');
    expect(payload.options.map((option) => option.colorToken)).toEqual([
      '#00F0FF',
      '#FFB800',
      '#A855F7',
    ]);
  });

  it('keeps blank rows so the validator can report them', () => {
    const draft = {
      ...createEmptyDraft(),
      title: 'Question',
      options: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
        { id: 'c', text: '   ' },
      ],
    };
    expect(draftToPayload(draft).options).toHaveLength(3);
  });

  it('forces a single choice when multiple selection is off', () => {
    const draft = { ...createEmptyDraft(), allowMultiple: false, maxChoices: 5 };
    expect(draftToPayload(draft).maxChoices).toBe(1);
  });

  it('drops the deadline when the operator opts out', () => {
    const draft = { ...createEmptyDraft(), hasDeadline: false };
    expect(draftToPayload(draft).expiresAt).toBeNull();
  });
});

describe('toPreviewOptions', () => {
  it('re-packs colours after dropping blank rows', () => {
    const options = toPreviewOptions({
      title: 't',
      description: '',
      category: 'c',
      expiresAt: null,
      allowMultiple: false,
      maxChoices: 1,
      options: [
        { text: 'A', colorToken: '#00F0FF' },
        { text: '', colorToken: '#FFB800' },
        { text: 'C', colorToken: '#A855F7' },
      ],
    });

    expect(options).toEqual([
      { text: 'A', colorToken: '#00F0FF' },
      { text: 'C', colorToken: '#FFB800' },
    ]);
  });
});

describe('PollCreationWizard', () => {
  it('renders the full authoring form with palette chips', () => {
    const html = renderToStaticMarkup(<PollCreationWizard onCreated={() => {}} onCancel={() => {}} />);

    expect(html).toContain('Create a new poll');
    expect(html).toContain('Poll question');
    expect(html).toContain('Description');
    expect(html).toContain('Category');
    expect(html).toContain('Closes at');
    expect(html).toContain('Allow multiple choices');
    expect(html).toContain('Options (2/8)');
    expect(html).toContain('background-color:#00F0FF');
    expect(html).toContain('background-color:#FFB800');
    expect(html).toContain('+ Add option');
    expect(html).toContain('Publish poll');
  });

  it('shows the preview placeholder until two options are named', () => {
    const html = renderToStaticMarkup(<PollCreationWizard onCreated={() => {}} onCancel={() => {}} />);
    expect(html).toContain('Fill in the question and at least two options to preview the chart.');
    expect(html).not.toContain('role="progressbar"');
  });

  it('is usable without a browser clock by accepting an injected one', () => {
    const fixed = new Date(2026, 2, 1, 9, 30);
    const html = renderToStaticMarkup(
      <PollCreationWizard onCreated={() => {}} onCancel={() => {}} now={() => fixed} defaultCategory="Ops" />,
    );
    expect(html).toContain('value="Ops"');
    // The default deadline is one week after the injected "now".
    expect(html).toContain(`value="${toLocalDateTimeInput(new Date(fixed.getTime() + 7 * 86_400_000))}"`);
  });

  it('exposes cancel actions in both the header and the form footer', () => {
    const html = renderToStaticMarkup(<PollCreationWizard onCreated={() => {}} onCancel={() => {}} />);
    expect(html.match(/Cancel/g) ?? []).toHaveLength(2);
  });
});

describe('PollHeaderSection responsive metric grid (CLEAN-01)', () => {
  it('lays the metrics out as a two-up grid that becomes four-up from sm', () => {
    const html = renderToStaticMarkup(<PollHeaderSection poll={POLL} />);

    expect(html).toContain('grid grid-cols-2 gap-3 sm:grid-cols-4');
    // The free-flowing flex row wrapped 1/3/1 between 360px and 430px.
    expect(html).not.toContain('flex flex-wrap items-stretch gap-3');
  });

  it('gives the status and countdown badges a full-width row of their own', () => {
    const html = renderToStaticMarkup(<PollHeaderSection poll={POLL} />);

    // The status row is its own wrap-friendly line under the question (no longer
    // a grid cell competing with the question's column).
    expect(html).toContain('flex flex-wrap items-center gap-2');
    expect(html).toContain('Accepting ballots');
  });
});

describe('PollCreationWizard option rows (UI-01)', () => {
  it('wraps the action buttons onto a second line below 400px instead of crushing the input', () => {
    const html = renderToStaticMarkup(<PollCreationWizard onCreated={() => {}} onCancel={() => {}} />);

    // The row wraps, and the input keeps a hard 180px floor at any width.
    expect(html).toContain('flex flex-wrap items-center gap-2');
    expect(html.match(/min-w-\[180px\]/g) ?? []).toHaveLength(2);
    expect(html.match(/basis-\[180px\]/g) ?? []).toHaveLength(2);
    // Actions share a full-width sub-row on mobile and revert to 48px squares
    // from 400px up.
    expect(html.match(/flex w-full items-center gap-2 min-\[400px\]:w-auto/g) ?? []).toHaveLength(2);
    expect(html.match(/h-12 min-w-12/g) ?? []).toHaveLength(6);
    expect(html.match(/min-\[400px\]:w-12/g) ?? []).toHaveLength(6);
  });

  it('keeps every option action a 48px target', () => {
    const html = renderToStaticMarkup(<PollCreationWizard onCreated={() => {}} onCancel={() => {}} />);

    // Two default rows x three actions, all h-12: the 48px touch-target floor.
    expect(html.match(/class="[^"]*\bh-12\b[^"]*"/g) ?? []).toHaveLength(6);
    expect(html).toContain('aria-label="Move option 1 up"');
    expect(html).toContain('aria-label="Move option 1 down"');
    expect(html).toContain('aria-label="Remove option 1"');
  });
});
