import type { CalculatedPollOption, Poll, PollOption, PollWithResults } from '../types';
import { buildPollWithResults } from '../lib/storage/StorageDriver';

/**
 * Shared component fixtures. Percentages are produced by the real data layer
 * (`buildPollWithResults`) rather than hand-written numbers, so a UI test can
 * never pass against percentages the production pipeline would not emit.
 */
export const FIXTURE_NOW = new Date('2026-03-01T12:00:00.000Z');

export const FIXTURE_COLORS: readonly string[] = [
  '#00F0FF',
  '#FFB800',
  '#A855F7',
  '#00FF88',
  '#FF2A5F',
];

export interface OptionSpec {
  readonly text: string;
  readonly voteCount: number;
  readonly colorToken?: string;
}

export function makePoll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: 'poll-fixture-0001',
    title: 'Which stack should we standardise on?',
    description: 'Single choice benchmark poll.',
    category: 'Engineering',
    slug: 'tech-stack-choice',
    createdAt: '2026-02-01T09:00:00.000Z',
    updatedAt: '2026-02-20T09:00:00.000Z',
    expiresAt: '2026-12-31T23:59:59.000Z',
    isClosed: false,
    allowMultiple: false,
    maxChoices: 1,
    requireAuth: false,
    createdBy: null,
    totalVotes: 0,
    ...overrides,
  };
}

export function makePollOptions(pollId: string, specs: readonly OptionSpec[]): readonly PollOption[] {
  return specs.map((spec, index) => ({
    id: `${pollId}-opt-${index + 1}`,
    pollId,
    text: spec.text,
    orderIndex: index,
    voteCount: spec.voteCount,
    colorToken: spec.colorToken ?? FIXTURE_COLORS[index % FIXTURE_COLORS.length] ?? '#00F0FF',
    createdAt: '2026-02-01T09:00:00.000Z',
  }));
}

/** Builds option fixtures with percentages computed by the production pipeline. */
export function buildCalculatedOptions(
  specs: readonly OptionSpec[],
  pollId = 'poll-fixture-0001',
): readonly CalculatedPollOption[] {
  const poll = makePoll({ id: pollId });
  const options = makePollOptions(pollId, specs);
  return buildPollWithResults(poll, options, [], 1, FIXTURE_NOW).options;
}

/** A three-option, 200-ballot distribution used by most UI tests. */
export const SAMPLE_OPTION_SPECS: readonly OptionSpec[] = [
  { text: 'React + TypeScript', voteCount: 92 },
  { text: 'Vue 3 + Composition API', voteCount: 60 },
  { text: 'Svelte 5', voteCount: 48 },
];

export function makePollWithResults(overrides: Partial<PollWithResults> = {}): PollWithResults {
  const options = buildCalculatedOptions(SAMPLE_OPTION_SPECS);
  const base = buildPollWithResults(
    makePoll(),
    makePollOptions('poll-fixture-0001', SAMPLE_OPTION_SPECS),
    [],
    1,
    FIXTURE_NOW,
  );

  return { ...base, options, ...overrides };
}
