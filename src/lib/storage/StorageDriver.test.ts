import { describe, expect, it } from 'vitest';
import type { CastVotePayload, Poll, PollOption, PollOptionRow, PollRow } from '../../types';
import {
  POLL_LIMITS,
  StorageError,
  assertBallotSelection,
  buildPollWithResults,
  createTimeoutSignal,
  generatePollSlug,
  isPollIdentifier,
  isStorageError,
  mapPollOptionRowToPollOption,
  mapPollRowToPoll,
  resolvePollStatus,
  sanitizeText,
  toPollSummary,
  toSafeNumber,
  toStorageError,
  validateCreatePollPayload,
  withTimeout,
} from './StorageDriver';

function makePoll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Which stack?',
    description: '',
    category: 'Engineering',
    slug: 'which-stack',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    expiresAt: null,
    isClosed: false,
    allowMultiple: false,
    maxChoices: 1,
    requireAuth: false,
    createdBy: null,
    totalVotes: 0,
    ...overrides,
  };
}

function makeOption(index: number, voteCount: number, pollId: string = '11111111-1111-4111-8111-111111111111'): PollOption {
  return {
    id: `option-${index}`,
    pollId,
    text: `Option ${index}`,
    orderIndex: index,
    voteCount,
    colorToken: '#00F0FF',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('sanitizeText / toSafeNumber', () => {
  it('collapses whitespace and trims user text', () => {
    expect(sanitizeText('  dark   mode \n forever ')).toBe('dark mode forever');
    expect(sanitizeText('')).toBe('');
  });

  it('coerces PostgREST bigint echoes safely', () => {
    expect(toSafeNumber('42')).toBe(42);
    expect(toSafeNumber(42.9)).toBe(42);
    expect(toSafeNumber(-7)).toBe(0);
    expect(toSafeNumber(null, 3)).toBe(3);
    expect(toSafeNumber('not-a-number', 5)).toBe(5);
    expect(toSafeNumber(undefined, 1)).toBe(1);
  });
});

describe('isPollIdentifier', () => {
  it('accepts UUIDs and slugs', () => {
    expect(isPollIdentifier('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isPollIdentifier('tech-stack-choice')).toBe(true);
    expect(isPollIdentifier('poll-2')).toBe(true);
  });

  it('rejects anything that could corrupt a PostgREST filter', () => {
    expect(isPollIdentifier('tech-stack-choice,id.eq.1')).toBe(false);
    expect(isPollIdentifier('Tech Stack Choice')).toBe(false);
    expect(isPollIdentifier('')).toBe(false);
    expect(isPollIdentifier("1' or '1'='1")).toBe(false);
  });
});

describe('generatePollSlug', () => {
  it('builds a URL safe slug with an entropy suffix', () => {
    expect(generatePollSlug('Which Stack Ships Fastest?!', 'ab12cd')).toBe('which-stack-ships-fastest-ab12cd');
    expect(generatePollSlug('  ', 'ab12cd')).toBe('poll-ab12cd');
  });

  it('is deterministic when the entropy is supplied', () => {
    expect(generatePollSlug('Same title', 'zzzzzz')).toBe(generatePollSlug('Same title', 'zzzzzz'));
  });

  it('always produces a slug matching the routing pattern', () => {
    ['Ünïcode ✓ poll', 'a'.repeat(120), '---', '12345'].forEach((title) => {
      const slug = generatePollSlug(title);
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(slug.length).toBeLessThanOrEqual(64);
    });
  });
});

describe('validateCreatePollPayload', () => {
  const validPayload = {
    title: 'Pick a database',
    description: 'Choose wisely.',
    category: 'Infrastructure',
    expiresAt: null,
    allowMultiple: false,
    maxChoices: 1,
    options: [
      { text: 'Postgres', colorToken: '#00F0FF' },
      { text: 'SQLite', colorToken: '#FFB800' },
    ],
  } as const;

  it('accepts a well formed payload', () => {
    expect(validateCreatePollPayload(validPayload)).toEqual([]);
  });

  it('rejects a title that is too short or too long', () => {
    expect(validateCreatePollPayload({ ...validPayload, title: 'ab' }).map((issue) => issue.field)).toContain('title');
    expect(
      validateCreatePollPayload({ ...validPayload, title: 'a'.repeat(POLL_LIMITS.maxTitleLength + 1) }).map(
        (issue) => issue.field,
      ),
    ).toContain('title');
  });

  it('enforces the option count window', () => {
    const tooFew = validateCreatePollPayload({
      ...validPayload,
      options: [{ text: 'Only one', colorToken: '#00F0FF' }],
    });
    expect(tooFew.map((issue) => issue.field)).toContain('options');

    const tooMany = validateCreatePollPayload({
      ...validPayload,
      options: Array.from({ length: POLL_LIMITS.maxOptions + 1 }, (_value, index) => ({
        text: `Option ${index}`,
        colorToken: '#00F0FF',
      })),
    });
    expect(tooMany.map((issue) => issue.field)).toContain('options');
  });

  it('rejects empty, duplicated and over-long options', () => {
    const issues = validateCreatePollPayload({
      ...validPayload,
      options: [
        { text: 'Postgres', colorToken: '#00F0FF' },
        { text: '  postgres ', colorToken: '#00F0FF' },
        { text: '', colorToken: '#00F0FF' },
        { text: 'x'.repeat(POLL_LIMITS.maxOptionTextLength + 1), colorToken: '#00F0FF' },
      ],
    });
    expect(issues.length).toBeGreaterThanOrEqual(3);
    expect(issues.every((issue) => issue.message.length > 0)).toBe(true);
  });

  it('rejects invalid colour tokens and category lengths', () => {
    const issues = validateCreatePollPayload({
      ...validPayload,
      category: 'x',
      options: [
        { text: 'Postgres', colorToken: 'not-a-colour' },
        { text: 'SQLite', colorToken: '#FFB800' },
      ],
    });
    expect(issues.map((issue) => issue.field)).toEqual(expect.arrayContaining(['category', 'options.0']));
  });

  it('bounds the selection limit for multi-choice polls', () => {
    expect(
      validateCreatePollPayload({ ...validPayload, allowMultiple: true, maxChoices: 0 }).map((issue) => issue.field),
    ).toContain('maxChoices');
    expect(
      validateCreatePollPayload({ ...validPayload, allowMultiple: true, maxChoices: 5 }).map((issue) => issue.field),
    ).toContain('maxChoices');
    expect(validateCreatePollPayload({ ...validPayload, allowMultiple: true, maxChoices: 2 })).toEqual([]);
  });

  it('rejects past and absurdly distant expiries', () => {
    const now = new Date('2026-03-01T12:00:00.000Z');
    expect(
      validateCreatePollPayload({ ...validPayload, expiresAt: '2026-02-01T00:00:00.000Z' }, now).map(
        (issue) => issue.field,
      ),
    ).toContain('expiresAt');
    expect(validateCreatePollPayload({ ...validPayload, expiresAt: 'not-a-date' }, now).map((issue) => issue.field)).toContain(
      'expiresAt',
    );
    expect(
      validateCreatePollPayload({ ...validPayload, expiresAt: '2028-03-01T12:00:00.000Z' }, now).map(
        (issue) => issue.field,
      ),
    ).toContain('expiresAt');
    expect(validateCreatePollPayload({ ...validPayload, expiresAt: '2026-04-01T12:00:00.000Z' }, now)).toEqual([]);
  });
});

describe('resolvePollStatus', () => {
  const now = new Date('2026-03-01T12:00:00.000Z');

  it('resolves open, closed and expired polls', () => {
    expect(resolvePollStatus(makePoll(), now)).toBe('open');
    expect(resolvePollStatus(makePoll({ isClosed: true }), now)).toBe('closed');
    expect(resolvePollStatus(makePoll({ expiresAt: '2026-03-01T11:59:59.000Z' }), now)).toBe('expired');
    expect(resolvePollStatus(makePoll({ expiresAt: '2026-03-01T12:00:01.000Z' }), now)).toBe('open');
    expect(resolvePollStatus(makePoll({ expiresAt: 'nonsense' }), now)).toBe('open');
  });
});

describe('assertBallotSelection', () => {
  const poll = makePoll();
  const options = [makeOption(0, 3), makeOption(1, 2)];
  const base: CastVotePayload = {
    pollId: poll.id,
    optionIds: ['option-0'],
    voterFingerprint: 'a'.repeat(64),
  };

  it('returns the deduplicated selection for a valid ballot', () => {
    expect(assertBallotSelection(base, poll, options)).toEqual(['option-0']);
  });

  it('rejects empty and duplicated selections', () => {
    expect(() => assertBallotSelection({ ...base, optionIds: [] }, poll, options)).toThrowError(
      expect.objectContaining({ code: 'invalid-selection' }),
    );
    expect(() =>
      assertBallotSelection({ ...base, optionIds: ['option-0', 'option-0'] }, poll, options),
    ).toThrowError(expect.objectContaining({ code: 'invalid-selection' }));
  });

  it('rejects a missing fingerprint', () => {
    expect(() => assertBallotSelection({ ...base, voterFingerprint: '  ' }, poll, options)).toThrowError(
      expect.objectContaining({ code: 'validation-failed' }),
    );
  });

  it('rejects closed and expired polls', () => {
    expect(() => assertBallotSelection(base, makePoll({ isClosed: true }), options)).toThrowError(
      expect.objectContaining({ code: 'poll-closed' }),
    );
    expect(() =>
      assertBallotSelection(
        base,
        makePoll({ expiresAt: '2000-01-01T00:00:00.000Z' }),
        options,
      ),
    ).toThrowError(expect.objectContaining({ code: 'poll-closed' }));
  });

  it('enforces single-choice polls', () => {
    expect(() => assertBallotSelection({ ...base, optionIds: ['option-0', 'option-1'] }, poll, options)).toThrowError(
      expect.objectContaining({ code: 'invalid-selection' }),
    );
  });

  it('enforces the multi-choice limit', () => {
    const multiPoll = makePoll({ allowMultiple: true, maxChoices: 2 });
    const threeOptions = [makeOption(0, 1), makeOption(1, 1), makeOption(2, 1)];
    expect(() =>
      assertBallotSelection(
        { ...base, optionIds: ['option-0', 'option-1', 'option-2'] },
        multiPoll,
        threeOptions,
      ),
    ).toThrowError(expect.objectContaining({ code: 'invalid-selection' }));
    expect(
      assertBallotSelection({ ...base, optionIds: ['option-0', 'option-1'] }, multiPoll, threeOptions),
    ).toEqual(['option-0', 'option-1']);
  });

  it('rejects options that are not part of the poll', () => {
    expect(() => assertBallotSelection({ ...base, optionIds: ['option-9'] }, poll, options)).toThrowError(
      expect.objectContaining({ code: 'invalid-selection' }),
    );
  });
});

describe('buildPollWithResults', () => {
  it('computes exact percentages, ranks and leader metadata', () => {
    const poll = makePoll({ totalVotes: 148 });
    const result = buildPollWithResults(poll, [makeOption(0, 68), makeOption(1, 41), makeOption(2, 27), makeOption(3, 12)], []);

    expect(result.totalSelections).toBe(148);
    expect(result.options.map((option) => option.rank)).toEqual([1, 2, 3, 4]);
    expect(result.options.map((option) => option.isLeading)).toEqual([true, false, false, false]);
    expect(result.options[0].deltaFromLeader).toBe(0);
    expect(result.options[1].deltaFromLeader).toBe(27);
    expect(result.leadingOptionIds).toEqual(['option-0']);
    expect(result.options.reduce((sum, option) => sum + option.percentage, 0)).toBeCloseTo(100, 1);
    expect(result.status).toBe('open');
    expect(result.hasUserVoted).toBe(false);
  });

  it('marks every tied option as a leader', () => {
    const poll = makePoll({ totalVotes: 4, allowMultiple: true, maxChoices: 2 });
    const result = buildPollWithResults(poll, [makeOption(0, 2), makeOption(1, 2), makeOption(2, 0)], []);
    expect(result.leadingOptionIds).toEqual(['option-0', 'option-1']);
    expect(result.options[0].isLeading).toBe(true);
    expect(result.options[0].isTied).toBe(true);
    expect(result.options[0].rank).toBe(1);
    expect(result.options[1].rank).toBe(1);
    expect(result.options[2].rank).toBe(3);
    expect(result.options[2].isTied).toBe(false);
  });

  it('handles a poll with no votes yet', () => {
    const poll = makePoll();
    const result = buildPollWithResults(poll, [makeOption(0, 0), makeOption(1, 0)], []);
    expect(result.leadingOptionIds).toEqual([]);
    expect(result.totalSelections).toBe(0);
    result.options.forEach((option) => {
      expect(option.percentage).toBe(0);
      expect(option.isLeading).toBe(false);
      expect(option.rank).toBe(1);
    });
  });

  it('deduplicates the recorded voter selections', () => {
    const poll = makePoll({ allowMultiple: true, maxChoices: 2 });
    const result = buildPollWithResults(poll, [makeOption(0, 1), makeOption(1, 1)], ['option-0', 'option-0']);
    expect(result.hasUserVoted).toBe(true);
    expect(result.userSelectedOptionIds).toEqual(['option-0']);
  });

  it('sorts options by their order index', () => {
    const poll = makePoll();
    const shuffled = [makeOption(2, 1), makeOption(0, 1), makeOption(1, 1)];
    const result = buildPollWithResults(poll, shuffled, []);
    expect(result.options.map((option) => option.orderIndex)).toEqual([0, 1, 2]);
  });
});

describe('row mapping', () => {
  it('maps a Postgres poll row, including string bigints', () => {
    const row: PollRow = {
      id: '22222222-2222-4222-8222-222222222222',
      title: 'Row poll',
      description: null,
      category: 'Product',
      slug: 'row-poll',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
      expires_at: null,
      is_closed: false,
      allow_multiple: true,
      max_choices: 3,
      require_auth: false,
      created_by: null,
      total_votes: '1500',
    };
    const poll = mapPollRowToPoll(row);
    expect(poll.description).toBe('');
    expect(poll.totalVotes).toBe(1500);
    expect(poll.allowMultiple).toBe(true);
    expect(poll.maxChoices).toBe(3);
    expect(poll.expiresAt).toBeNull();
  });

  it('maps an option row and repairs invalid colour tokens', () => {
    const row: PollOptionRow = {
      id: 'option-row-1',
      poll_id: '22222222-2222-4222-8222-222222222222',
      text: 'Postgres',
      order_index: 2,
      vote_count: '9',
      color_token: 'chartreuse',
      created_at: '2026-01-01T00:00:00.000Z',
    };
    const option = mapPollOptionRowToPollOption(row, 1);
    expect(option.orderIndex).toBe(2);
    expect(option.voteCount).toBe(9);
    expect(option.colorToken).toBe('#FFB800');
  });

  it('projects a poll summary with its option count', () => {
    const poll = makePoll({ totalVotes: 5 });
    const summary = toPollSummary(poll, [makeOption(0, 3), makeOption(1, 2)]);
    expect(summary.optionCount).toBe(2);
    expect(summary.totalVotes).toBe(5);
    expect(summary.status).toBe('open');
    expect(summary.slug).toBe(poll.slug);
  });
});

describe('error contract', () => {
  it('exposes a typed, user facing error', () => {
    const error = new StorageError('already-voted', 'You have already voted.', { details: ['a'] });
    expect(error.code).toBe('already-voted');
    expect(error.details).toEqual(['a']);
    expect(error.name).toBe('StorageError');
    expect(isStorageError(error)).toBe(true);
    expect(isStorageError(new Error('nope'))).toBe(false);
  });

  it('normalizes unknown failures', () => {
    expect(toStorageError(new Error('socket closed'), 'network-error').message).toBe('socket closed');
    expect(toStorageError('weird', 'unknown', 'fallback').message).toBe('fallback');
    const original = new StorageError('poll-not-found', 'gone');
    expect(toStorageError(original)).toBe(original);
  });
});

describe('async helpers', () => {
  it('resolves fast operations and rejects slow ones with a typed error', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 50, 'too slow')).resolves.toBe('ok');

    const failure = await withTimeout(new Promise(() => undefined), 5, 'probe timed out', 'network-error').catch(
      (error: unknown) => error,
    );
    expect(isStorageError(failure)).toBe(true);
    expect((failure as StorageError).code).toBe('network-error');
    expect((failure as StorageError).message).toBe('probe timed out');
  });

  it('creates abort signals that fire after the timeout', async () => {
    const signal = createTimeoutSignal(5);
    expect(signal).toBeInstanceOf(AbortSignal);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(signal?.aborted).toBe(true);
  });
});

describe('limits manifest', () => {
  it('matches the database constraints', () => {
    expect(POLL_LIMITS.minOptions).toBe(2);
    expect(POLL_LIMITS.maxOptions).toBe(8);
    expect(POLL_LIMITS.maxTitleLength).toBe(200);
    expect(POLL_LIMITS.maxOptionTextLength).toBe(160);
  });
});
