import { describe, expect, it } from 'vitest';
import { applyOptimisticBallot, validateBallotSelection } from './useVoteSubmission';
import { buildPollWithResults } from '../lib/storage/StorageDriver';
import { FIXTURE_NOW, SAMPLE_OPTION_SPECS, makePoll, makePollOptions } from '../test/fixtures';
import type { Poll, PollWithResults } from '../types';

function buildPoll(overrides: Partial<Poll> = {}, selectedOptionIds: readonly string[] = []): PollWithResults {
  const poll = makePoll(overrides);
  const options = makePollOptions(poll.id, SAMPLE_OPTION_SPECS);
  return buildPollWithResults(poll, options, selectedOptionIds, 1, FIXTURE_NOW);
}

const OPTION_IDS = makePollOptions('poll-fixture-0001', SAMPLE_OPTION_SPECS).map((option) => option.id);

describe('validateBallotSelection', () => {
  it('rejects a poll that has not loaded', () => {
    const result = validateBallotSelection(null, OPTION_IDS.slice(0, 1));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('still loading');
  });

  it('accepts a valid single choice', () => {
    expect(validateBallotSelection(buildPoll(), OPTION_IDS.slice(0, 1)).isValid).toBe(true);
  });

  it('rejects an empty ballot', () => {
    const result = validateBallotSelection(buildPoll(), []);
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('at least one option');
  });

  it('rejects duplicate selections', () => {
    const result = validateBallotSelection(buildPoll(), [OPTION_IDS[0]!, OPTION_IDS[0]!]);
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('more than once');
  });

  it('rejects multiple choices on a single-choice poll', () => {
    const result = validateBallotSelection(buildPoll(), OPTION_IDS.slice(0, 2));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('single choice');
  });

  it('enforces the maxChoices cap on a multi-choice poll', () => {
    const poll = buildPoll({ allowMultiple: true, maxChoices: 2 });
    expect(validateBallotSelection(poll, OPTION_IDS.slice(0, 2)).isValid).toBe(true);

    const result = validateBallotSelection(poll, OPTION_IDS.slice(0, 3));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('at most 2 choices');
  });

  it('rejects an option that belongs to another poll', () => {
    const result = validateBallotSelection(buildPoll(), ['some-other-poll-option']);
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('does not belong to this poll');
  });

  it('rejects a closed poll', () => {
    const result = validateBallotSelection(buildPoll({ isClosed: true }), OPTION_IDS.slice(0, 1));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('closed');
  });

  it('rejects an expired poll', () => {
    const result = validateBallotSelection(
      buildPoll({ expiresAt: '2026-01-01T00:00:00.000Z' }),
      OPTION_IDS.slice(0, 1),
    );
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('closed');
  });

  it('rejects a device that already voted', () => {
    const poll = buildPoll({}, OPTION_IDS.slice(0, 1));
    expect(poll.hasUserVoted).toBe(true);

    const result = validateBallotSelection(poll, OPTION_IDS.slice(1, 2));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('already voted');
  });

  it('treats a single-choice poll with maxChoices above one as single choice', () => {
    const poll = buildPoll({ allowMultiple: false, maxChoices: 3 });
    const result = validateBallotSelection(poll, OPTION_IDS.slice(0, 2));
    expect(result.isValid).toBe(false);
    expect(result.reason).toContain('single choice');
  });
});

describe('applyOptimisticBallot', () => {
  it('increments only the selected option and keeps the other counts intact', () => {
    const poll = buildPoll();
    const optimistic = applyOptimisticBallot(poll, [OPTION_IDS[0]!], FIXTURE_NOW);

    const before = poll.options.find((option) => option.id === OPTION_IDS[0]!);
    const after = optimistic.options.find((option) => option.id === OPTION_IDS[0]!);
    expect(after?.voteCount).toBe((before?.voteCount ?? 0) + 1);

    const untouchedBefore = poll.options.find((option) => option.id === OPTION_IDS[1]!);
    const untouchedAfter = optimistic.options.find((option) => option.id === OPTION_IDS[1]!);
    expect(untouchedAfter?.voteCount).toBe(untouchedBefore?.voteCount);
  });

  it('recomputes percentages that still sum to exactly 100', () => {
    const poll = buildPoll();
    const optimistic = applyOptimisticBallot(poll, [OPTION_IDS[0]!], FIXTURE_NOW);
    const total = optimistic.options.reduce((sum, option) => sum + option.percentage, 0);

    expect(total).toBeCloseTo(100, 1);
    expect(optimistic.totalSelections).toBe(poll.totalSelections + 1);
  });

  it('counts every selection of a multi-choice ballot', () => {
    const poll = buildPoll({ allowMultiple: true, maxChoices: 2 });
    const optimistic = applyOptimisticBallot(poll, OPTION_IDS.slice(0, 2), FIXTURE_NOW);

    expect(optimistic.totalSelections).toBe(poll.totalSelections + 2);
    expect(optimistic.hasUserVoted).toBe(true);
    expect(optimistic.userSelectedOptionIds).toEqual(OPTION_IDS.slice(0, 2));
  });

  it('flags the ballot as cast without touching the underlying option objects', () => {
    const poll = buildPoll();
    const optimistic = applyOptimisticBallot(poll, [OPTION_IDS[0]!], FIXTURE_NOW);

    expect(optimistic.hasUserVoted).toBe(true);
    expect(poll.hasUserVoted).toBe(false);
    expect(poll.totalSelections).toBe(SAMPLE_OPTION_SPECS.reduce((sum, spec) => sum + spec.voteCount, 0));
  });

  it('promotes a challenger to leader when the optimistic vote ties the top option', () => {
    const padded = buildPollWithResults(
      makePoll(),
      makePollOptions('poll-fixture-0001', [
        { text: 'React + TypeScript', voteCount: 40 },
        { text: 'Vue 3', voteCount: 39 },
      ]),
      [],
      1,
      FIXTURE_NOW,
    );

    expect(padded.options[0]!.isLeading).toBe(true);
    expect(padded.options[1]!.isLeading).toBe(false);

    const optimistic = applyOptimisticBallot(padded, [padded.options[1]!.id], FIXTURE_NOW);

    expect(optimistic.options[0]!.voteCount).toBe(optimistic.options[1]!.voteCount);
    expect(optimistic.options.filter((option) => option.isLeading)).toHaveLength(2);
    expect(optimistic.options[1]!.isTied).toBe(true);
    expect(optimistic.options[1]!.deltaFromLeader).toBe(0);
    expect(optimistic.leadingOptionIds).toHaveLength(2);
  });

  it('ignores option ids that are not part of the poll', () => {
    const poll = buildPoll();
    const optimistic = applyOptimisticBallot(poll, ['ghost-option'], FIXTURE_NOW);

    expect(optimistic.options.every((option) => option.voteCount >= 0)).toBe(true);
    expect(optimistic.totalSelections).toBe(poll.totalSelections);
  });

  it('produces an empty distribution for a poll without options', () => {
    const poll = buildPollWithResults(makePoll(), [], [], 1, FIXTURE_NOW);
    const optimistic = applyOptimisticBallot(poll, [], FIXTURE_NOW);

    expect(optimistic.options).toEqual([]);
    expect(optimistic.hasUserVoted).toBe(false);
    expect(optimistic.totalSelections).toBe(0);
  });
});
