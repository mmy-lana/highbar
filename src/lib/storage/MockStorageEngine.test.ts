import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Poll, PollOption } from '../../types';
import { DEFAULT_POLL_SLUG, initialMockOptions, initialMockVotes } from '../seed/initialMockData';
import { createMemoryStorage, type KVStorage } from '../utils/safeStorage';
import { installLockManager, waitFor, type InstalledGlobal, type LockManagerRecorder } from '../../test/browserEnv';
import {
  MOCK_CREATE_LOCK,
  MOCK_STORE_KEYS,
  MOCK_VOTE_LOCK,
  MockStorageEngine,
} from './MockStorageEngine';
import { StorageError, isStorageError, type PollChangeNotification } from './StorageDriver';

const FIXED_NOW = new Date('2026-03-01T12:00:00.000Z');
const MULTI_CHOICE_SLUG = 'high-stakes-architecture';
const VOTER = 'f'.repeat(64);
const OTHER_VOTER = 'e'.repeat(64);

let storage: KVStorage;
let engine: MockStorageEngine;
let locks: InstalledGlobal<LockManagerRecorder> | null = null;

function readStoredPolls(target: KVStorage): readonly Poll[] {
  return JSON.parse(target.getItem(MOCK_STORE_KEYS.polls) ?? '[]') as readonly Poll[];
}

function writeStoredPolls(target: KVStorage, polls: readonly Poll[]): void {
  target.setItem(MOCK_STORE_KEYS.polls, JSON.stringify(polls));
}

function readStoredOptions(target: KVStorage): readonly PollOption[] {
  return JSON.parse(target.getItem(MOCK_STORE_KEYS.options) ?? '[]') as readonly PollOption[];
}

beforeEach(async () => {
  storage = createMemoryStorage();
  engine = new MockStorageEngine({
    storage,
    now: () => FIXED_NOW,
    channelName: `test-channel-${Math.random().toString(36).slice(2)}`,
  });
  await engine.initialize();
});

afterEach(async () => {
  await engine.dispose();
  locks?.restore();
  locks = null;
});

describe('MockStorageEngine bootstrap', () => {
  it('reports a healthy offline engine with realtime broadcast enabled', async () => {
    const health = engine.getHealth();
    expect(health.engine).toBe('offline-mock');
    expect(health.mode).toBe('offline-mock');
    expect(health.status).toBe('healthy');
    expect(health.isConfigured).toBe(true);
    expect(health.isRealtimeConnected).toBe(true);
    expect(health.endpoint).toBeNull();
    expect(health.message).toContain('Offline simulation engine');
  });

  it('seeds the store on first run and lists the seeded polls', async () => {
    const polls = await engine.listPolls();
    expect(polls).toHaveLength(3);
    expect(polls.some((poll) => poll.slug === DEFAULT_POLL_SLUG)).toBe(true);
    polls.forEach((poll) => {
      expect(poll.optionCount).toBeGreaterThanOrEqual(2);
      expect(poll.totalVotes).toBeGreaterThan(0);
      expect(poll.status).toBe('open');
    });
  });

  it('does not reseed an already populated store', async () => {
    const before = storage.getItem(MOCK_STORE_KEYS.polls);
    const second = new MockStorageEngine({ storage, now: () => FIXED_NOW, channelName: 'noop' });
    await second.initialize();
    expect(storage.getItem(MOCK_STORE_KEYS.polls)).toBe(before);
    await second.dispose();
  });

  it('refuses reads before initialize()', async () => {
    const cold = new MockStorageEngine({ storage: createMemoryStorage(), channelName: 'cold' });
    await expect(cold.getPoll(DEFAULT_POLL_SLUG, VOTER)).rejects.toThrowError(
      expect.objectContaining({ code: 'not-initialized' }),
    );
  });
});

describe('MockStorageEngine reads', () => {
  it('resolves a poll by slug and by id with exact percentages', async () => {
    const bySlug = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(bySlug).not.toBeNull();
    if (!bySlug) {
      throw new Error('seed poll missing');
    }

    const byId = await engine.getPoll(bySlug.id, VOTER);
    expect(byId?.slug).toBe(DEFAULT_POLL_SLUG);

    const totalPercentage = bySlug.options.reduce((sum, option) => sum + option.percentage, 0);
    expect(totalPercentage).toBeCloseTo(100, 1);
    expect(bySlug.totalSelections).toBe(bySlug.totalVotes);
    expect(bySlug.options.filter((option) => option.isLeading)).toHaveLength(1);
    expect(bySlug.hasUserVoted).toBe(false);
  });

  it('returns null for unknown or unsafe identifiers', async () => {
    expect(await engine.getPoll('missing-poll', VOTER)).toBeNull();
    expect(await engine.getPoll('DROP TABLE polls', VOTER)).toBeNull();
    expect(await engine.getPoll('', VOTER)).toBeNull();
  });

  it('exposes the seeded audit trail newest first with truncated fingerprints', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    const activity = await engine.getRecentActivity(poll.id, 5);
    expect(activity).toHaveLength(5);
    activity.forEach((event) => {
      expect(event.source).toBe('seed');
      expect(event.fingerprintPreview).toHaveLength(8);
      expect(event.optionText.length).toBeGreaterThan(0);
      expect(event.pollId).toBe(poll.id);
    });
    const timestamps = activity.map((event) => new Date(event.createdAt).getTime());
    expect([...timestamps].sort((a, b) => b - a)).toEqual(timestamps);
  });

  it('reports the seeded ballot count', () => {
    expect(engine.countVoteRecords()).toBe(initialMockVotes.length);
  });
});

describe('MockStorageEngine castVote', () => {
  it('records a single-choice ballot and updates every derived value', async () => {
    const before = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!before) {
      throw new Error('seed poll missing');
    }
    const target = before.options[0];

    const receipt = await engine.castVote({
      pollId: before.id,
      optionIds: [target.id],
      voterFingerprint: VOTER,
    });

    expect(receipt.engine).toBe('offline-mock');
    expect(receipt.optionIds).toEqual([target.id]);

    const after = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!after) {
      throw new Error('seed poll missing after vote');
    }
    const updatedOption = after.options.find((option) => option.id === target.id);
    expect(updatedOption?.voteCount).toBe(target.voteCount + 1);
    expect(after.totalVotes).toBe(before.totalVotes + 1);
    expect(after.totalSelections).toBe(after.totalVotes);
    expect(after.hasUserVoted).toBe(true);
    expect(after.userSelectedOptionIds).toEqual([target.id]);
    expect(after.options.reduce((sum, option) => sum + option.percentage, 0)).toBeCloseTo(100, 1);

    const otherVoterView = await engine.getPoll(DEFAULT_POLL_SLUG, OTHER_VOTER);
    expect(otherVoterView?.hasUserVoted).toBe(false);
  });

  it('records the ballot in the local activity feed', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[1].id], voterFingerprint: VOTER });

    const activity = await engine.getRecentActivity(poll.id, 1);
    expect(activity).toHaveLength(1);
    expect(activity[0].source).toBe('local');
    expect(activity[0].optionId).toBe(poll.options[1].id);
    expect(activity[0].fingerprintPreview).toBe(VOTER.slice(0, 8));
  });

  it('rejects a second ballot from the same fingerprint', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });

    const failure = await engine
      .castVote({ pollId: poll.id, optionIds: [poll.options[1].id], voterFingerprint: VOTER })
      .catch((error: unknown) => error);

    expect(isStorageError(failure)).toBe(true);
    expect((failure as StorageError).code).toBe('already-voted');
  });

  it('enforces the multi-choice selection limit across successive ballots', async () => {
    const poll = await engine.getPoll(MULTI_CHOICE_SLUG, VOTER);
    if (!poll) {
      throw new Error('multi-choice seed poll missing');
    }
    expect(poll.allowMultiple).toBe(true);
    expect(poll.maxChoices).toBe(2);

    await expect(
      engine.castVote({
        pollId: poll.id,
        optionIds: poll.options.slice(0, 3).map((option) => option.id),
        voterFingerprint: VOTER,
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'invalid-selection' }));

    await engine.castVote({
      pollId: poll.id,
      optionIds: [poll.options[0].id, poll.options[1].id],
      voterFingerprint: VOTER,
    });

    const afterFirst = await engine.getPoll(MULTI_CHOICE_SLUG, VOTER);
    expect(afterFirst?.userSelectedOptionIds).toHaveLength(2);

    const thirdAttempt = await engine
      .castVote({ pollId: poll.id, optionIds: [poll.options[2].id], voterFingerprint: VOTER })
      .catch((error: unknown) => error);
    expect((thirdAttempt as StorageError).code).toBe('invalid-selection');

    const repeatAttempt = await engine
      .castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER })
      .catch((error: unknown) => error);
    expect((repeatAttempt as StorageError).code).toBe('already-voted');
  });

  it('rejects ballots for unknown polls and closed or expired polls', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    await expect(
      engine.castVote({ pollId: '99999999-9999-4999-8999-999999999999', optionIds: [poll.options[0].id], voterFingerprint: VOTER }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'poll-not-found' }));

    writeStoredPolls(
      storage,
      readStoredPolls(storage).map((candidate) =>
        candidate.id === poll.id ? { ...candidate, isClosed: true } : candidate,
      ),
    );
    await expect(
      engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'poll-closed' }));

    writeStoredPolls(
      storage,
      readStoredPolls(storage).map((candidate) =>
        candidate.id === poll.id
          ? { ...candidate, isClosed: false, expiresAt: '2026-02-01T00:00:00.000Z' }
          : candidate,
      ),
    );
    await expect(
      engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'poll-closed' }));

    const expiredView = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(expiredView?.status).toBe('expired');
  });

  it('serialises writes through the Web Locks API when available', async () => {
    locks = installLockManager();
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });
    expect(locks.value.requested).toContain(MOCK_VOTE_LOCK);
    expect(locks.value.inFlight.max).toBe(1);
  });
});

describe('MockStorageEngine createPoll', () => {
  const validPayload = {
    title: 'Which release train should we ship?',
    description: 'Pick the cadence.',
    category: 'Engineering',
    expiresAt: null,
    allowMultiple: true,
    maxChoices: 2,
    options: [
      { text: 'Weekly', colorToken: '#00F0FF' },
      { text: 'Biweekly', colorToken: '#FFB800' },
      { text: 'Monthly', colorToken: '#00FF88' },
    ],
  } as const;

  it('creates a poll that is immediately readable and empty', async () => {
    const created = await engine.createPoll(validPayload);
    expect(created.slug).toMatch(/^which-release-train-should-we-ship-[a-z0-9]{6}$/);

    const poll = await engine.getPoll(created.slug, VOTER);
    expect(poll).not.toBeNull();
    if (!poll) {
      throw new Error('created poll missing');
    }
    expect(poll.id).toBe(created.pollId);
    expect(poll.options).toHaveLength(3);
    expect(poll.options.map((option) => option.orderIndex)).toEqual([0, 1, 2]);
    expect(poll.allowMultiple).toBe(true);
    expect(poll.maxChoices).toBe(2);
    expect(poll.totalVotes).toBe(0);
    expect(poll.totalSelections).toBe(0);
    expect(poll.options.every((option) => option.percentage === 0)).toBe(true);

    const polls = await engine.listPolls();
    expect(polls).toHaveLength(4);
    expect(polls[0].slug).toBe(created.slug);
  });

  it('generates a distinct slug for a duplicate title', async () => {
    const first = await engine.createPoll(validPayload);
    const second = await engine.createPoll(validPayload);
    expect(second.slug).not.toBe(first.slug);
    expect(second.pollId).not.toBe(first.pollId);
  });

  it('forces a single choice when multiple selection is disabled', async () => {
    const created = await engine.createPoll({
      ...validPayload,
      allowMultiple: false,
      maxChoices: 3,
    });
    const poll = await engine.getPoll(created.slug, VOTER);
    expect(poll?.maxChoices).toBe(1);
  });

  it('rejects invalid payloads with actionable details', async () => {
    const failure = await engine
      .createPoll({ ...validPayload, title: 'ab', options: [{ text: '', colorToken: 'nope' }] })
      .catch((error: unknown) => error);

    expect(isStorageError(failure)).toBe(true);
    const error = failure as StorageError;
    expect(error.code).toBe('validation-failed');
    expect(error.details.length).toBeGreaterThanOrEqual(2);
    expect(error.message.length).toBeGreaterThan(0);
  });

  it('takes the creation lock when the Web Locks API is available', async () => {
    locks = installLockManager();
    await engine.createPoll(validPayload);
    expect(locks.value.requested).toContain(MOCK_CREATE_LOCK);
  });
});

describe('MockStorageEngine subscriptions', () => {
  it('notifies subscribers on local writes and stops after unsubscribe', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    const notifications: PollChangeNotification[] = [];
    const unsubscribe = engine.subscribeToPoll(poll.id, (notification) => {
      notifications.push(notification);
    });

    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].source).toBe('local-write');
    expect(notifications[0].pollId).toBe(poll.id);

    unsubscribe();
    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[1].id], voterFingerprint: OTHER_VOTER });
    expect(notifications).toHaveLength(1);
  });

  it('propagates a ballot to another tab over the broadcast channel', async () => {
    const channelName = `cross-tab-${Math.random().toString(36).slice(2)}`;
    const tabA = new MockStorageEngine({ storage, now: () => FIXED_NOW, channelName });
    const tabB = new MockStorageEngine({ storage, now: () => FIXED_NOW, channelName });

    try {
      await tabA.initialize();
      await tabB.initialize();

      const poll = await tabB.getPoll(DEFAULT_POLL_SLUG, OTHER_VOTER);
      if (!poll) {
        throw new Error('seed poll missing');
      }

      const received: PollChangeNotification[] = [];
      tabB.subscribeToPoll(poll.id, (notification) => {
        received.push(notification);
      });

      await tabA.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });

      const delivered = await waitFor(() => received.length > 0);
      expect(delivered).toBe(true);
      expect(received[0].source).toBe('broadcast-channel');

      const refreshed = await tabB.getPoll(DEFAULT_POLL_SLUG, OTHER_VOTER);
      expect(refreshed?.options[0].voteCount).toBe(poll.options[0].voteCount + 1);
    } finally {
      await tabA.dispose();
      await tabB.dispose();
    }
  });
});

describe('MockStorageEngine reset', () => {
  it('restores the seed dataset after a reset', async () => {
    const poll = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    await engine.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });
    expect(engine.countVoteRecords()).toBe(initialMockVotes.length + 1);

    engine.resetToSeed();
    expect(engine.countVoteRecords()).toBe(initialMockVotes.length);
    const restored = await engine.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(restored?.hasUserVoted).toBe(false);
    expect(restored?.totalVotes).toBe(poll.totalVotes);
    expect(readStoredOptions(storage)).toHaveLength(initialMockOptions.length);
  });
});

/** Storage double that fails writes to one key, either softly or by throwing. */
function createFailingStorage(
  base: KVStorage,
  failOn: string,
  mode: 'return-false' | 'throw',
): KVStorage {
  return {
    isPersistent: base.isPersistent,
    label: `${base.label}-failing`,
    getItem: (key) => base.getItem(key),
    setItem: (key, value) => {
      if (key === failOn) {
        if (mode === 'throw') {
          throw new Error('QuotaExceededError: simulated');
        }
        return false;
      }
      return base.setItem(key, value);
    },
    removeItem: (key) => base.removeItem(key),
    keys: () => base.keys(),
  };
}

function snapshotState(target: KVStorage): Record<string, string | null> {
  return {
    polls: target.getItem(MOCK_STORE_KEYS.polls),
    options: target.getItem(MOCK_STORE_KEYS.options),
    votes: target.getItem(MOCK_STORE_KEYS.votes),
    version: target.getItem(MOCK_STORE_KEYS.version),
  };
}

describe('MockStorageEngine transactional writes (DATA-02)', () => {
  async function seedBase(): Promise<{ readonly base: KVStorage; readonly pollId: string; readonly optionId: string }> {
    const base = createMemoryStorage();
    const seeder = new MockStorageEngine({
      storage: base,
      now: () => FIXED_NOW,
      channelName: `seed-channel-${Math.random().toString(36).slice(2)}`,
    });
    await seeder.initialize();
    const poll = await seeder.getPoll(DEFAULT_POLL_SLUG, VOTER);
    await seeder.dispose();
    if (!poll) {
      throw new Error('Seed data did not produce the default poll');
    }
    return { base, pollId: poll.id, optionId: poll.options[0]?.id ?? '' };
  }

  it('restores polls, options, votes and version when a write returns false', async () => {
    const { base, pollId, optionId } = await seedBase();
    const before = snapshotState(base);

    const engine = new MockStorageEngine({
      storage: createFailingStorage(base, MOCK_STORE_KEYS.votes, 'return-false'),
      now: () => FIXED_NOW,
      autoSeed: false,
      channelName: `fail-channel-${Math.random().toString(36).slice(2)}`,
    });
    await engine.initialize();

    await expect(
      engine.castVote({ pollId, optionIds: [optionId], voterFingerprint: VOTER }),
    ).rejects.toSatisfy(
      (error: unknown) => isStorageError(error) && error.code === 'storage-unavailable',
    );

    // The counters had already been written when the vote records were refused.
    expect(snapshotState(base)).toEqual(before);
    await engine.dispose();
  });

  it('restores the previous state when a write throws', async () => {
    const { base, pollId, optionId } = await seedBase();
    const before = snapshotState(base);

    const engine = new MockStorageEngine({
      storage: createFailingStorage(base, MOCK_STORE_KEYS.options, 'throw'),
      now: () => FIXED_NOW,
      autoSeed: false,
      channelName: `throw-channel-${Math.random().toString(36).slice(2)}`,
    });
    await engine.initialize();

    await expect(
      engine.castVote({ pollId, optionIds: [optionId], voterFingerprint: VOTER }),
    ).rejects.toSatisfy(
      (error: unknown) => isStorageError(error) && error.code === 'storage-unavailable',
    );

    expect(snapshotState(base)).toEqual(before);
    await engine.dispose();
  });

  it('never leaves the tally ahead of the audit trail', async () => {
    const { base, pollId, optionId } = await seedBase();
    const engine = new MockStorageEngine({
      storage: createFailingStorage(base, MOCK_STORE_KEYS.votes, 'return-false'),
      now: () => FIXED_NOW,
      autoSeed: false,
      channelName: `consistency-channel-${Math.random().toString(36).slice(2)}`,
    });
    await engine.initialize();

    await expect(
      engine.castVote({ pollId, optionIds: [optionId], voterFingerprint: VOTER }),
    ).rejects.toThrow();

    const options = readStoredOptions(base);
    const votes = JSON.parse(base.getItem(MOCK_STORE_KEYS.votes) ?? '[]') as readonly { optionId: string }[];
    options.forEach((option) => {
      const recorded = votes.filter((vote) => vote.optionId === option.id).length;
      expect(option.voteCount).toBe(recorded);
    });
    expect(engine.countVoteRecords()).toBe(initialMockVotes.length);
    await engine.dispose();
  });

  it('still writes atomically once the storage recovers', async () => {
    const { base, pollId, optionId } = await seedBase();
    const before = snapshotState(base);
    let failing = true;

    const flaky: KVStorage = {
      isPersistent: base.isPersistent,
      label: `${base.label}-flaky`,
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => (failing && key === MOCK_STORE_KEYS.votes ? false : base.setItem(key, value)),
      removeItem: (key) => base.removeItem(key),
      keys: () => base.keys(),
    };

    const engine = new MockStorageEngine({
      storage: flaky,
      now: () => FIXED_NOW,
      autoSeed: false,
      channelName: `flaky-channel-${Math.random().toString(36).slice(2)}`,
    });
    await engine.initialize();

    await expect(
      engine.castVote({ pollId, optionIds: [optionId], voterFingerprint: VOTER }),
    ).rejects.toThrow();
    expect(snapshotState(base)).toEqual(before);

    failing = false;
    const receipt = await engine.castVote({ pollId, optionIds: [optionId], voterFingerprint: VOTER });
    expect(receipt.optionIds).toEqual([optionId]);
    expect(engine.countVoteRecords()).toBe(initialMockVotes.length + 1);
    await engine.dispose();
  });
});
