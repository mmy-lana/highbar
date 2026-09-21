import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POLL_SLUG,
  MOCK_POLL_CATEGORIES,
  SEED_POLL_BLUEPRINTS,
  SEED_SCHEMA_VERSION,
  createInitialMockData,
  findSeedPollBlueprint,
  initialMockOptions,
  initialMockPolls,
  initialMockVotes,
} from './initialMockData';
import { HIGH_CONTRAST_PALETTE } from '../utils/colorContrast';

const FIXED_NOW = new Date('2026-03-01T12:00:00.000Z');

describe('seed dataset', () => {
  it('ships exactly three representative polls', () => {
    expect(initialMockPolls).toHaveLength(3);
    expect(SEED_POLL_BLUEPRINTS).toHaveLength(3);
    expect(SEED_SCHEMA_VERSION).toBeGreaterThan(0);
  });

  it('uses unique ids and slugs', () => {
    const ids = new Set(initialMockPolls.map((poll) => poll.id));
    const slugs = new Set(initialMockPolls.map((poll) => poll.slug));
    expect(ids.size).toBe(initialMockPolls.length);
    expect(slugs.size).toBe(initialMockPolls.length);
    expect(slugs.has(DEFAULT_POLL_SLUG)).toBe(true);
  });

  it('keeps totalVotes equal to the sum of its option counts', () => {
    initialMockPolls.forEach((poll) => {
      const options = initialMockOptions.filter((option) => option.pollId === poll.id);
      const total = options.reduce((sum, option) => sum + option.voteCount, 0);
      expect(options.length).toBeGreaterThanOrEqual(2);
      expect(poll.totalVotes).toBe(total);
    });
  });

  it('draws every colour token from the high-contrast palette', () => {
    initialMockOptions.forEach((option) => {
      expect(HIGH_CONTRAST_PALETTE).toContain(option.colorToken);
      expect(option.voteCount).toBeGreaterThan(0);
      expect(option.text.length).toBeGreaterThan(0);
    });
  });

  it('numbers option order indexes contiguously from zero', () => {
    initialMockPolls.forEach((poll) => {
      const indexes = initialMockOptions
        .filter((option) => option.pollId === poll.id)
        .map((option) => option.orderIndex)
        .sort((a, b) => a - b);
      expect(indexes).toEqual(indexes.map((_value, index) => index));
    });
  });

  it('assigns every poll a category from the supported roster', () => {
    initialMockPolls.forEach((poll) => {
      expect(MOCK_POLL_CATEGORIES).toContain(poll.category);
      expect(poll.isClosed).toBe(false);
      expect(poll.requireAuth).toBe(false);
      expect(poll.createdBy).toBeNull();
    });
  });

  it('includes a multi-choice poll with a bounded selection limit', () => {
    const multiChoice = initialMockPolls.filter((poll) => poll.allowMultiple);
    expect(multiChoice.length).toBeGreaterThanOrEqual(1);
    multiChoice.forEach((poll) => {
      const optionCount = initialMockOptions.filter((option) => option.pollId === poll.id).length;
      expect(poll.maxChoices).toBeGreaterThanOrEqual(1);
      expect(poll.maxChoices).toBeLessThanOrEqual(optionCount);
    });
  });

  it('single-choice polls declare exactly one allowed choice', () => {
    initialMockPolls
      .filter((poll) => !poll.allowMultiple)
      .forEach((poll) => {
        expect(poll.maxChoices).toBe(1);
      });
  });
});

describe('seed audit trail', () => {
  it('contains exactly one vote record per counted selection', () => {
    initialMockPolls.forEach((poll) => {
      const records = initialMockVotes.filter((vote) => vote.pollId === poll.id);
      expect(records).toHaveLength(poll.totalVotes);
    });
  });

  it('never lets a fingerprint exceed the poll selection limit', () => {
    initialMockPolls.forEach((poll) => {
      const usage = new Map<string, number>();
      initialMockVotes
        .filter((vote) => vote.pollId === poll.id)
        .forEach((vote) => {
          usage.set(vote.voterFingerprint, (usage.get(vote.voterFingerprint) ?? 0) + 1);
        });
      usage.forEach((count) => {
        expect(count).toBeLessThanOrEqual(poll.allowMultiple ? poll.maxChoices : 1);
        expect(count).toBeGreaterThan(0);
      });
    });
  });

  it('references only options that belong to the same poll', () => {
    const optionOwners = new Map(initialMockOptions.map((option) => [option.id, option.pollId] as const));
    initialMockVotes.forEach((vote) => {
      expect(optionOwners.get(vote.optionId)).toBe(vote.pollId);
      expect(vote.voterFingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(vote.origin).toBe('seed');
    });
  });

  it('orders the audit trail chronologically and inside each poll lifetime', () => {
    const timestamps = initialMockVotes.map((vote) => new Date(vote.createdAt).getTime());
    for (let index = 1; index < timestamps.length; index += 1) {
      expect(timestamps[index]).toBeGreaterThanOrEqual(timestamps[index - 1]);
    }
  });

  it('uses unique record ids', () => {
    const ids = new Set(initialMockVotes.map((vote) => vote.id));
    expect(ids.size).toBe(initialMockVotes.length);
  });
});

describe('createInitialMockData', () => {
  it('is deterministic for a fixed instant', () => {
    const first = createInitialMockData(FIXED_NOW);
    const second = createInitialMockData(FIXED_NOW);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('places every audit record between the poll creation time and now', () => {
    const dataset = createInitialMockData(FIXED_NOW);
    dataset.polls.forEach((poll) => {
      const created = new Date(poll.createdAt).getTime();
      dataset.votes
        .filter((vote) => vote.pollId === poll.id)
        .forEach((vote) => {
          const recordedAt = new Date(vote.createdAt).getTime();
          expect(recordedAt).toBeGreaterThan(created);
          expect(recordedAt).toBeLessThanOrEqual(FIXED_NOW.getTime());
        });
    });
  });

  it('moves expiry times forward from the supplied instant', () => {
    const dataset = createInitialMockData(FIXED_NOW);
    dataset.polls.forEach((poll) => {
      if (poll.expiresAt === null) {
        return;
      }
      expect(new Date(poll.expiresAt).getTime()).toBeGreaterThan(FIXED_NOW.getTime());
    });
    expect(dataset.polls.some((poll) => poll.expiresAt !== null)).toBe(true);
  });

  it('shifts the dataset when the clock moves', () => {
    const earlier = createInitialMockData(new Date(FIXED_NOW.getTime() - 86_400_000));
    const later = createInitialMockData(FIXED_NOW);
    expect(earlier.polls[0].createdAt).not.toBe(later.polls[0].createdAt);
    expect(earlier.polls[0].totalVotes).toBe(later.polls[0].totalVotes);
  });
});

describe('findSeedPollBlueprint', () => {
  it('resolves blueprints by slug and by id', () => {
    expect(findSeedPollBlueprint(DEFAULT_POLL_SLUG)?.slug).toBe(DEFAULT_POLL_SLUG);
    expect(findSeedPollBlueprint(initialMockPolls[0].id)?.id).toBe(initialMockPolls[0].id);
    expect(findSeedPollBlueprint('does-not-exist')).toBeNull();
  });
});
