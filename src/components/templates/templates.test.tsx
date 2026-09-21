import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyStateDisplay } from './EmptyStateDisplay';
import { PollDashboardShell } from './PollDashboardShell';
import { PollDashboardView } from './PollDashboardView';
import { buildPollWithResults } from '../../lib/storage/StorageDriver';
import { FIXTURE_NOW, SAMPLE_OPTION_SPECS, makePoll, makePollOptions } from '../../test/fixtures';

const POLL = buildPollWithResults(
  makePoll(),
  makePollOptions('poll-fixture-0001', SAMPLE_OPTION_SPECS),
  [],
  1,
  FIXTURE_NOW,
);

describe('EmptyStateDisplay', () => {
  it('renders an eyebrow, title, message and next actions', () => {
    const html = renderToStaticMarkup(
      <EmptyStateDisplay
        eyebrow="Critical fault"
        title="Poll unavailable"
        message="The requested poll could not be loaded."
        actionLabel="Load default poll"
        onAction={() => {}}
        secondaryActionLabel="Retry"
        onSecondaryAction={() => {}}
        hint="Engine: offline simulation"
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('Critical fault');
    expect(html).toContain('Poll unavailable');
    expect(html).toContain('The requested poll could not be loaded.');
    expect(html).toContain('Load default poll');
    expect(html).toContain('Retry');
    expect(html).toContain('Engine: offline simulation');
    expect(html).toContain('border-dashed');
  });

  it('tones the frame for warning and critical states', () => {
    expect(renderToStaticMarkup(<EmptyStateDisplay title="a" message="b" tone="critical" />)).toContain(
      'border-accent-crimson',
    );
    expect(renderToStaticMarkup(<EmptyStateDisplay title="a" message="b" tone="warning" />)).toContain(
      'border-accent-amber',
    );
  });

  it('omits the action row when no action is supplied', () => {
    const html = renderToStaticMarkup(
      <EmptyStateDisplay title="a" message="b" actionLabel="Only label" />,
    );
    expect(html).not.toContain('<button');
  });

  it('accepts arbitrary children for tailored empty states', () => {
    const html = renderToStaticMarkup(
      <EmptyStateDisplay title="a" message="b">
        <p>custom-child</p>
      </EmptyStateDisplay>,
    );
    expect(html).toContain('custom-child');
  });
});

describe('PollDashboardShell', () => {
  it('renders the full shell without a browser or a data layer', () => {
    const html = renderToStaticMarkup(<PollDashboardShell initialPollSlug="tech-stack-choice" />);

    expect(html).toContain('Highbar // realtime poll engine');
    expect(html).toContain('Create new poll');
    expect(html).toContain('Establishing secure realtime connection');
    expect(html).toContain('Storage engine override');
    expect(html).toContain('High-contrast accessibility engine');
  });

  it('reports the initial engine state before the probe completes', () => {
    const html = renderToStaticMarkup(<PollDashboardShell />);
    expect(html).toContain('Offline simulation');
    expect(html).toContain('probe has not run yet');
  });

  it('can hide the developer controls for a production surface', () => {
    const html = renderToStaticMarkup(<PollDashboardShell showDeveloperControls={false} />);
    expect(html).not.toContain('Storage engine override');
    expect(html).not.toContain('Reset local data');
  });

  it('renders the client fingerprint placeholder before the identity resolves', () => {
    const html = renderToStaticMarkup(<PollDashboardShell />);
    expect(html).toContain('Client fingerprint: initialising');
  });

  it('always renders the shell chrome and page-level layout classes', () => {
    const html = renderToStaticMarkup(<PollDashboardShell />);
    expect(html).toContain('backdrop-grid');
    expect(html).toContain('max-w-7xl');
    expect(html).toContain('min-h-screen');
  });
});

describe('PollDashboardView', () => {
  it('lays the booth and the analytics pane out on the responsive grid', () => {
    const html = renderToStaticMarkup(<PollDashboardView poll={POLL} onSubmitVote={() => {}} />);

    expect(html).toContain('grid-cols-1');
    expect(html).toContain('md:grid-cols-12');
    expect(html).toContain('md:col-span-5');
    expect(html).toContain('md:col-span-7');
    expect(html).toContain('lg:sticky');
    expect(html).toContain('lg:top-24');
  });

  it('renders the header, booth, analytics and voter stream together', () => {
    const html = renderToStaticMarkup(<PollDashboardView poll={POLL} onSubmitVote={() => {}} />);

    expect(html).toContain('Poll header for Which stack should we standardise on?');
    expect(html).toContain('Voting booth for Which stack should we standardise on?');
    expect(html).toContain('Live analytics distribution');
    expect(html).toContain('Voter stream');
  });

  it('forwards submission state into the booth', () => {
    const html = renderToStaticMarkup(
      <PollDashboardView
        poll={POLL}
        onSubmitVote={() => {}}
        isSubmitting
        submissionError="Ballot already cast for this poll."
        onDismissError={() => {}}
      />,
    );

    expect(html).toContain('Casting ballot');
    expect(html).toContain('Ballot already cast for this poll.');
    expect(html).toContain('Dismiss');
  });

  it('renders a snapshot pane for a non-live engine', () => {
    const html = renderToStaticMarkup(
      <PollDashboardView poll={POLL} onSubmitVote={() => {}} isLive={false} />,
    );
    expect(html).toContain('Snapshot');
    expect(html).not.toContain('Live sync');
  });
});
