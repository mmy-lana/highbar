import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageHealthReport } from '../../types';
import { DEFAULT_POLL_SLUG } from '../seed/initialMockData';
import { createMemoryStorage } from '../utils/safeStorage';
import { waitFor } from '../../test/browserEnv';
import { HybridDataService } from './HybridDataService';
import { isStorageError, type PollChangeNotification, type StorageDriver } from './StorageDriver';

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

/** An instance whose bootstrap has not run yet (RACE-01 needs the first call). */
async function createUninitializedService(): Promise<HybridDataService> {
  await HybridDataService.resetInstance();
  channelCounter += 1;
  return HybridDataService.getInstance({
    forceEngine: 'offline-mock',
    ignoreEnvironment: true,
    mock: {
      storage: createMemoryStorage(),
      now: () => FIXED_NOW,
      channelName: `uninitialized-channel-${channelCounter}`,
    },
  });
}

const REALTIME_DROP_REPORT: StorageHealthReport = {
  engine: 'supabase',
  mode: 'supabase-cloud',
  status: 'healthy',
  isConfigured: true,
  isRealtimeConnected: false,
  measuredLatencyMs: 24,
  checkedAt: '2026-03-01T12:00:00.000Z',
  message: 'Realtime channel CHANNEL_ERROR. Writes still go to Supabase; the dashboard polls for updates.',
  endpoint: 'https://demo-project.supabase.co',
};

describe('HybridDataService bootstrap recovery (RACE-01)', () => {
  it('does not cache a rejected bootstrap, so a later call can retry', async () => {
    const instance = await createUninitializedService();
    const internals = instance as unknown as { bootstrap: () => Promise<StorageHealthReport> };
    const spy = vi.spyOn(internals, 'bootstrap');
    spy.mockRejectedValueOnce(new Error('transient probe failure'));

    await expect(instance.initialize()).rejects.toThrow('transient probe failure');
    // Allow the rejection handler installed by initialize() to run.
    await Promise.resolve();

    const recovered = await instance.initialize();
    expect(recovered.status).toBe('healthy');
    expect(recovered.engine).toBe('offline-mock');
    expect(spy).toHaveBeenCalledTimes(2);

    spy.mockRestore();
  });

  it('shares the successful attempt with every later caller', async () => {
    const instance = await createUninitializedService();
    const internals = instance as unknown as { bootstrap: () => Promise<StorageHealthReport> };
    const spy = vi.spyOn(internals, 'bootstrap');

    const [first, second] = await Promise.all([instance.initialize(), instance.initialize()]);
    expect(first).toBe(second);
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockRestore();
  });

  it('re-probes after a failure instead of replaying the rejection', async () => {
    const instance = await createUninitializedService();
    const internals = instance as unknown as { bootstrap: () => Promise<StorageHealthReport> };
    const spy = vi.spyOn(internals, 'bootstrap');

    spy.mockRejectedValueOnce(new Error('first failure'));
    spy.mockRejectedValueOnce(new Error('second failure'));

    await expect(instance.initialize()).rejects.toThrow('first failure');
    await Promise.resolve();
    await expect(instance.initialize()).rejects.toThrow('second failure');
    await Promise.resolve();

    expect(spy).toHaveBeenCalledTimes(2);
    expect((await instance.initialize()).status).toBe('healthy');
    expect(spy).toHaveBeenCalledTimes(3);

    spy.mockRestore();
  });
});

describe('HybridDataService realtime disconnect propagation (ARCH-02)', () => {
  it('publishes a driver health report to every status listener', () => {
    // White-box: the publishing path only runs while the Supabase driver is the
    // active engine, which cannot be constructed in a unit test without live
    // credentials. Both private fields are pointed at the same stand-in, so the
    // identity guard holds — that identity is all `adoptDriverHealth` inspects.
    const standIn = {
      kind: 'supabase',
      mode: 'supabase-cloud',
      // The service disposes the live driver on reset; the stand-in honours that
      // contract so the injected object cannot break test teardown.
      dispose: async (): Promise<void> => undefined,
    } as unknown as StorageDriver;
    const internals = service as unknown as {
      supabaseDriver: StorageDriver | null;
      activeDriver: StorageDriver;
    };
    internals.supabaseDriver = standIn;
    internals.activeDriver = standIn;

    const updates: StorageHealthReport[] = [];
    const unsubscribe = service.subscribeToStatus((report) => updates.push(report));

    service.adoptDriverHealth(REALTIME_DROP_REPORT);

    expect(updates).toEqual([REALTIME_DROP_REPORT]);
    expect(service.getStatus()).toEqual(REALTIME_DROP_REPORT);
    // `usePollRealtime` reads exactly this to switch on its polling fallback.
    expect(service.getStatus().isRealtimeConnected).toBe(false);
    expect(service.isLive()).toBe(true);

    unsubscribe();
  });

  it('keeps the engine selected: a socket drop is not an offline fallback', () => {
    service.adoptDriverHealth(REALTIME_DROP_REPORT);
    expect(service.isLive()).toBe(false);
    expect(service.getEngineKind()).toBe('offline-mock');
  });

  it('ignores health reports from a driver that is not the active engine', () => {
    const updates: StorageHealthReport[] = [];
    const unsubscribe = service.subscribeToStatus((report) => updates.push(report));
    const before = service.getStatus();

    service.adoptDriverHealth(REALTIME_DROP_REPORT);

    expect(updates).toHaveLength(0);
    expect(service.getStatus()).toBe(before);

    unsubscribe();
  });

  it('ignores a report that does not belong to the live engine', () => {
    const updates: StorageHealthReport[] = [];
    const unsubscribe = service.subscribeToStatus((report) => updates.push(report));

    service.adoptDriverHealth({ ...REALTIME_DROP_REPORT, engine: 'offline-mock', mode: 'offline-mock' });

    expect(updates).toHaveLength(0);

    unsubscribe();
  });
});
