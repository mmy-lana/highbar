import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StorageHealthReport } from '../../types';
import { DEFAULT_POLL_SLUG } from '../seed/initialMockData';
import { createMemoryStorage } from '../utils/safeStorage';
import { waitFor } from '../../test/browserEnv';
import { HybridDataService } from './HybridDataService';
import { isStorageError, type PollChangeNotification } from './StorageDriver';

const VOTER = 'a'.repeat(64);
const FIXED_NOW = new Date('2026-03-01T12:00:00.000Z');

let service: HybridDataService;
let channelCounter = 0;

async function createOfflineService(): Promise<HybridDataService> {
  await HybridDataService.resetInstance();
  channelCounter += 1;
  const instance = HybridDataService.getInstance({
    forceEngine: 'offline-mock',
    ignoreEnvironment: true,
    mock: {
      storage: createMemoryStorage(),
      now: () => FIXED_NOW,
      channelName: `hybrid-test-channel-${channelCounter}`,
    },
  });
  await instance.initialize();
  return instance;
}

beforeEach(async () => {
  service = await createOfflineService();
});

afterEach(async () => {
  await HybridDataService.resetInstance();
});

describe('HybridDataService bootstrap', () => {
  it('falls back to the offline engine when no credentials are configured', async () => {
    const report = service.getStatus();
    expect(report.engine).toBe('offline-mock');
    expect(report.mode).toBe('offline-mock');
    expect(report.status).toBe('healthy');
    expect(report.isRealtimeConnected).toBe(true);
    expect(report.message).toContain('Offline');
    expect(service.getEngineKind()).toBe('offline-mock');
    expect(service.getStorageMode()).toBe('offline-mock');
    expect(service.isLive()).toBe(false);
  });

  it('shares one bootstrap across concurrent callers', async () => {
    const [first, second] = await Promise.all([service.initialize(), service.initialize()]);
    expect(first.checkedAt).toBe(second.checkedAt);
  });

  it('reports an uninitialized status before the first probe', async () => {
    await HybridDataService.resetInstance();
    const fresh = HybridDataService.getInstance({
      forceEngine: 'offline-mock',
      ignoreEnvironment: true,
      mock: { storage: createMemoryStorage(), channelName: 'fresh-channel' },
    });
    expect(fresh.getStatus().message).toContain('probe has not run yet');
    expect(fresh.getStatus().status).toBe('offline');
    await fresh.initialize();
    expect(fresh.getStatus().status).toBe('healthy');
    await HybridDataService.resetInstance();
  });
});

describe('HybridDataService data access', () => {
  it('initializes lazily on the first read', async () => {
    await HybridDataService.resetInstance();
    const lazy = HybridDataService.getInstance({
      forceEngine: 'offline-mock',
      ignoreEnvironment: true,
      mock: { storage: createMemoryStorage(), now: () => FIXED_NOW, channelName: 'lazy-channel' },
    });

    const poll = await lazy.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(poll?.slug).toBe(DEFAULT_POLL_SLUG);
    expect(lazy.getEngineKind()).toBe('offline-mock');
  });

  it('reads polls, summaries and activity through the active engine', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    expect(poll.options.length).toBeGreaterThanOrEqual(2);

    const summaries = await service.listPolls();
    expect(summaries).toHaveLength(3);

    const activity = await service.getRecentActivity(poll.id, 3);
    expect(activity).toHaveLength(3);
    expect(activity.every((event) => event.pollId === poll.id)).toBe(true);
  });

  it('casts ballots and surfaces engine errors unchanged', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    const receipt = await service.castVote({
      pollId: poll.id,
      optionIds: [poll.options[0].id],
      voterFingerprint: VOTER,
    });
    expect(receipt.engine).toBe('offline-mock');
    expect(receipt.optionIds).toEqual([poll.options[0].id]);

    const failure = await service
      .castVote({ pollId: poll.id, optionIds: [poll.options[1].id], voterFingerprint: VOTER })
      .catch((error: unknown) => error);
    expect(isStorageError(failure)).toBe(true);
    expect(HybridDataService.describeError(failure)).toContain('already cast');
  });

  it('creates polls through the facade', async () => {
    const created = await service.createPoll({
      title: 'Should we keep the monorepo?',
      description: 'One repo to rule them all.',
      category: 'Engineering',
      expiresAt: null,
      allowMultiple: false,
      maxChoices: 1,
      options: [
        { text: 'Keep it', colorToken: '#00F0FF' },
        { text: 'Split it', colorToken: '#FF2A5F' },
      ],
    });

    expect(created.slug).toMatch(/^should-we-keep-the-monorepo-[a-z0-9]{6}$/);
    const poll = await service.getPoll(created.slug, VOTER);
    expect(poll?.title).toBe('Should we keep the monorepo?');
    expect(poll?.options).toHaveLength(2);
  });
});

describe('HybridDataService subscriptions', () => {
  it('delivers poll change notifications and honours unsubscribe', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    const received: PollChangeNotification[] = [];
    const unsubscribe = service.subscribeToPoll(poll.id, (notification) => {
      received.push(notification);
    });

    await service.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });
    expect(received).toHaveLength(1);
    expect(received[0].source).toBe('local-write');

    unsubscribe();
    await service.castVote({ pollId: poll.id, optionIds: [poll.options[1].id], voterFingerprint: 'b'.repeat(64) });
    expect(received).toHaveLength(1);
  });

  it('fans one engine subscription out to multiple listeners', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }

    let firstCount = 0;
    let secondCount = 0;
    const unsubscribeFirst = service.subscribeToPoll(poll.id, () => {
      firstCount += 1;
    });
    const unsubscribeSecond = service.subscribeToPoll(poll.id, () => {
      secondCount += 1;
    });

    await service.castVote({ pollId: poll.id, optionIds: [poll.options[0].id], voterFingerprint: VOTER });
    expect(firstCount).toBe(1);
    expect(secondCount).toBe(1);

    unsubscribeFirst();
    unsubscribeSecond();
  });

  it('notifies status listeners on engine transitions', async () => {
    const reports: StorageHealthReport[] = [];
    const unsubscribe = service.subscribeToStatus((report) => {
      reports.push(report);
    });

    const pinned = await service.forceEngine('offline-mock');
    expect(pinned.engine).toBe('offline-mock');
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[reports.length - 1].engine).toBe('offline-mock');

    unsubscribe();
    await service.forceEngine('offline-mock');
    const countAfterUnsubscribe = reports.length;
    await waitFor(() => reports.length > countAfterUnsubscribe, 50);
    expect(reports).toHaveLength(countAfterUnsubscribe);
  });
});

describe('HybridDataService engine control', () => {
  it('keeps the offline engine when Supabase is not configured', async () => {
    const report = await service.forceEngine('supabase');
    expect(report.engine).toBe('offline-mock');
    expect(report.message).toContain('not configured');
    expect(service.getEngineKind()).toBe('offline-mock');
  });

  it('re-selects the engine automatically on request', async () => {
    const report = await service.autoSelectEngine();
    expect(report.engine).toBe('offline-mock');
    expect(report.status).toBe('healthy');
  });

  it('refreshes the connection without throwing when nothing is configured', async () => {
    const report = await service.refreshConnection({ force: true });
    expect(report.engine).toBe('offline-mock');
    expect(report.status).toBe('healthy');
  });

  it('pushes synthetic change notifications to active subscriptions', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    if (!poll) {
      throw new Error('seed poll missing');
    }
    const sources: string[] = [];
    const unsubscribe = service.subscribeToPoll(poll.id, (notification) => {
      sources.push(notification.source);
    });

    await service.notifyEngineChange();
    expect(sources).toEqual(['engine-switch']);
    unsubscribe();
  });

  it('releases the singleton so the next caller gets a fresh engine', async () => {
    await HybridDataService.resetInstance();
    const replacement = HybridDataService.getInstance({
      forceEngine: 'offline-mock',
      ignoreEnvironment: true,
      mock: { storage: createMemoryStorage(), channelName: 'replacement-channel' },
    });
    expect(replacement).not.toBe(service);
    await replacement.initialize();
    expect(replacement.getStatus().status).toBe('healthy');
  });

  it('describes unexpected failures with a safe fallback message', () => {
    expect(HybridDataService.describeError(new Error('socket closed'))).toBe('socket closed');
    expect(HybridDataService.describeError('not an error')).toContain('Unexpected');
  });
});
