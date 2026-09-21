import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteractiveVotingBooth } from './InteractiveVotingBooth';
import { buildPollWithResults } from '../../lib/storage/StorageDriver';
import { FIXTURE_NOW, SAMPLE_OPTION_SPECS, makePoll, makePollOptions } from '../../test/fixtures';
import type { Poll } from '../../types';

const POLL_ID = 'poll-fixture-0001';
const OPTION_IDS = makePollOptions(POLL_ID, SAMPLE_OPTION_SPECS).map((option) => option.id);

function buildPoll(overrides: Partial<Poll> = {}, selected: readonly string[] = []) {
  const poll = makePoll(overrides);
  return buildPollWithResults(poll, makePollOptions(poll.id, SAMPLE_OPTION_SPECS), selected, 1, FIXTURE_NOW);
}

describe('InteractiveVotingBooth', () => {
  it('renders one radio card per option for a single-choice poll', () => {
    const html = renderToStaticMarkup(<InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} />);

    expect(html).toContain('aria-label="Voting booth for Which stack should we standardise on?"');
    expect(html).toContain('Choose one option, then cast your ballot.');
    expect(html.match(/type="radio"/g) ?? []).toHaveLength(SAMPLE_OPTION_SPECS.length);
    expect(html).not.toContain('type="checkbox"');
    expect(html).toContain('No option selected');
    expect(html).toContain('Cast ballot');
  });

  it('keeps the submit button disabled until the ballot is valid', () => {
    const idle = renderToStaticMarkup(<InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} />);
    const idleButton = idle.slice(idle.lastIndexOf('<button', idle.indexOf('Cast ballot')));
    expect(idleButton).toContain('disabled=""');
    expect(idleButton).toContain('hatch-disabled');

    const primed = renderToStaticMarkup(
      <InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} initialSelection={[OPTION_IDS[0]!]} />,
    );
    const primedButton = primed.slice(primed.lastIndexOf('<button', primed.indexOf('Cast ballot')));
    expect(primedButton).not.toContain('disabled');
    expect(primed).toContain('1 option selected');
    expect(primed).toContain('Clear');
  });

  it('renders checkbox cards and a running selection summary for multi-choice polls', () => {
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth
        poll={buildPoll({ allowMultiple: true, maxChoices: 2 })}
        onSubmit={() => {}}
      />,
    );

    expect(html).toContain('Choose up to 2 options, then cast your ballot.');
    expect(html.match(/type="checkbox"/g) ?? []).toHaveLength(SAMPLE_OPTION_SPECS.length);
    expect(html).toContain('0 of 2 selected');
  });

  it('shows a closed notice and locks the whole fieldset', () => {
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth poll={buildPoll({ isClosed: true })} onSubmit={() => {}} />,
    );

    expect(html).toContain('This poll is closed. Results below are final.');
    expect(html).toMatch(/<fieldset disabled=""/);
    expect(html).toContain('Closed');
  });

  it('locks voting and recalls the recorded ballot once the device has voted', () => {
    const poll = buildPoll({}, [OPTION_IDS[0]!]);
    const html = renderToStaticMarkup(<InteractiveVotingBooth poll={poll} onSubmit={() => {}} />);

    expect(html).toContain('Ballot recorded');
    expect(html).toContain('You voted for: React + TypeScript.');
    expect(html).toMatch(/<fieldset disabled=""/);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('Ballot cast');
  });

  it('offers a results shortcut after voting when a handler is supplied', () => {
    const onShowResults = vi.fn();
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth
        poll={buildPoll({}, [OPTION_IDS[0]!])}
        onSubmit={() => {}}
        onShowResults={onShowResults}
      />,
    );
    expect(html).toContain('View live results');
    expect(onShowResults).not.toHaveBeenCalled();
  });

  it('renders a dismissible high-contrast error banner', () => {
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth
        poll={buildPoll()}
        onSubmit={() => {}}
        submissionError="Ballot already cast for this poll."
        onDismissError={() => {}}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Ballot already cast for this poll.');
    expect(html).toContain('Dismiss');
    expect(html).toContain('text-accent-crimson');
  });

  it('reports an in-flight submission and blocks further taps', () => {
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} isSubmitting />,
    );

    expect(html).toContain('Casting ballot');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<fieldset disabled=""/);
  });

  it('applies optimistic selections handed down from the parent', () => {
    const html = renderToStaticMarkup(
      <InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} pendingOptionIds={[OPTION_IDS[0]!]} />,
    );
    expect(html).toContain('checked=""');
  });

  it('renders an empty state when the poll has no options', () => {
    const poll = buildPollWithResults(makePoll(), [], [], 1, FIXTURE_NOW);
    const html = renderToStaticMarkup(<InteractiveVotingBooth poll={poll} onSubmit={() => {}} />);

    expect(html).toContain('This poll has no options to vote on yet.');
    expect(html).not.toContain('type="radio"');
  });

  it('always renders the countdown and the sticky action bar', () => {
    const html = renderToStaticMarkup(<InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} />);
    expect(html).toContain('role="timer"');
    expect(html).toContain('sticky bottom-0');
  });
});

describe('InteractiveVotingBooth sticky action bar clearance (UI-03)', () => {
  it('reserves bottom padding so the sticky bar never covers the last option', () => {
    const html = renderToStaticMarkup(<InteractiveVotingBooth poll={buildPoll()} onSubmit={() => {}} />);

    // The sticky bar is `sticky bottom-0` inside the same scroll flow, so the
    // options container must reserve its height.
    expect(html).toContain('min-w-0 space-y-2.5 border-0 p-0 pb-24');
    expect(html).toContain('sticky bottom-0 z-10');
    const optionCards = html.match(/VoteOptionRadioCard|type="radio"/g) ?? [];
    expect(html.indexOf('pb-24')).toBeLessThan(html.lastIndexOf('type="radio"'));
    expect(optionCards.length).toBeGreaterThan(0);
  });
});
