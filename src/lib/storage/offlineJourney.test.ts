import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLL_SLUG, SEED_POLL_BLUEPRINTS } from '../seed/initialMockData';
import { createMemoryStorage } from '../utils/safeStorage';
import { HybridDataService } from './HybridDataService';
import { isStorageError } from './StorageDriver';

/**
 * Cold-start user journey on the default (offline) engine — the exact path a
 * browser takes when the deployment has no Supabase credentials. This is the
 * closest thing to "does the app work" that runs headlessly, and it is the path
 * every reviewer of the repository will hit first, so it is asserted end to end.
 */

const FIXED_NOW = new Date('2026-03-01T12:00:00.000Z');
const VOTER = 'a'.repeat(64);
const OTHER_VOTER = 'b'.repeat(64);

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
      channelName: `journey-channel-${channelCounter}`,
      crossTabSync: false,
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
  vi.restoreAllMocks();
});

describe('offline cold start', () => {
  it('serves the seeded benchmark poll with exact percentages', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);

    expect(poll).not.toBeNull();
    expect(poll?.slug).toBe(DEFAULT_POLL_SLUG);
    expect(poll?.status).toBe('open');
    expect(poll?.options).toHaveLength(4);
    expect(poll?.totalSelections).toBe(148);
    expect(poll?.hasUserVoted).toBe(false);

    const percentages = (poll?.options ?? []).map((option) => option.percentage);
    expect(percentages.reduce((total, value) => total + value, 0)).toBeCloseTo(100, 1);
    expect(poll?.options[0]?.isLeading).toBe(true);
    expect(poll?.leadingOptionIds).toHaveLength(1);
  });

  it('resolves a poll by slug and by uuid', async () => {
    const bySlug = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const byId = await service.getPoll(bySlug?.id ?? '', VOTER);

    expect(byId?.id).toBe(bySlug?.id);
    expect(byId?.title).toBe(bySlug?.title);
  });

  it('lists every seeded poll with its aggregate totals', async () => {
    const summaries = await service.listPolls();

    expect(summaries).toHaveLength(SEED_POLL_BLUEPRINTS.length);
    summaries.forEach((summary) => {
      expect(summary.totalVotes).toBeGreaterThan(0);
      expect(summary.status).toBe('open');
    });
  });

  it('returns null (not a throw) for an unknown slug', async () => {
    await expect(service.getPoll('does-not-exist', VOTER)).resolves.toBeNull();
  });

  it('exposes recent activity derived from the seeded audit trail', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const activity = await service.getRecentActivity(poll?.id ?? '', 5);

    expect(activity.length).toBeGreaterThan(0);
    expect(activity.length).toBeLessThanOrEqual(5);
    activity.forEach((event) => {
      expect(event.fingerprintPreview).toHaveLength(8);
      expect(event.pollId).toBe(poll?.id);
      expect(event.source).toBe('seed');
    });
  });
});

describe('offline ballot journey', () => {
  it('records a ballot, moves the tally and blocks the duplicate', async () => {
    const before = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const target = before?.options[1];
    expect(target).toBeDefined();

    const receipt = await service.castVote({
      pollId: before?.id ?? '',
      optionIds: [target?.id ?? ''],
      voterFingerprint: VOTER,
    });

    expect(receipt.engine).toBe('offline-mock');
    expect(receipt.optionIds).toEqual([target?.id]);

    const after = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const updated = after?.options.find((option) => option.id === target?.id);

    expect(after?.totalSelections).toBe((before?.totalSelections ?? 0) + 1);
    expect(updated?.voteCount).toBe((target?.voteCount ?? 0) + 1);
    expect(after?.hasUserVoted).toBe(true);
    expect(after?.userSelectedOptionIds).toEqual([target?.id]);
    // The displayed shares still sum to exactly 100.0 after the write.
    expect((after?.options ?? []).reduce((total, option) => total + option.percentage, 0)).toBeCloseTo(100, 1);

    await expect(
      service.castVote({
        pollId: before?.id ?? '',
        optionIds: [before?.options[0]?.id ?? ''],
        voterFingerprint: VOTER,
      }),
    ).rejects.toSatisfy((error: unknown) => isStorageError(error) && error.code === 'already-voted');

    // A second device is unaffected by the first device's ballot.
    const otherDevice = await service.getPoll(DEFAULT_POLL_SLUG, OTHER_VOTER);
    expect(otherDevice?.hasUserVoted).toBe(false);
  });

  it('counts every selection of a multi-choice ballot', async () => {
    const multi = SEED_POLL_BLUEPRINTS.find((blueprint) => blueprint.allowMultiple);
    expect(multi).toBeDefined();

    const poll = await service.getPoll(multi?.slug ?? '', VOTER);
    const optionIds = (poll?.options ?? []).slice(0, 2).map((option) => option.id);

    const receipt = await service.castVote({
      pollId: poll?.id ?? '',
      optionIds,
      voterFingerprint: VOTER,
    });

    expect(receipt.optionIds).toHaveLength(2);

    const after = await service.getPoll(multi?.slug ?? '', VOTER);
    expect(after?.totalSelections).toBe((poll?.totalSelections ?? 0) + 2);
    expect(after?.userSelectedOptionIds).toHaveLength(2);
  });

  it('refuses the third choice on a two-choice poll', async () => {
    const multi = SEED_POLL_BLUEPRINTS.find((blueprint) => blueprint.allowMultiple);
    const poll = await service.getPoll(multi?.slug ?? '', VOTER);
    const optionIds = (poll?.options ?? []).map((option) => option.id);

    await expect(
      service.castVote({
        pollId: poll?.id ?? '',
        optionIds,
        voterFingerprint: VOTER,
      }),
    ).rejects.toSatisfy((error: unknown) => isStorageError(error));
  });

  it('refuses an empty ballot and an option from another poll', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const foreign = await service.getPoll('dark-mode-vs-light', VOTER);

    await expect(
      service.castVote({ pollId: poll?.id ?? '', optionIds: [], voterFingerprint: VOTER }),
    ).rejects.toSatisfy((error: unknown) => isStorageError(error) && error.code === 'invalid-selection');

    await expect(
      service.castVote({
        pollId: poll?.id ?? '',
        optionIds: [foreign?.options[0]?.id ?? ''],
        voterFingerprint: VOTER,
      }),
    ).rejects.toSatisfy((error: unknown) => isStorageError(error));
  });
});

describe('offline authoring journey', () => {
  it('creates a poll that is immediately readable and votable', async () => {
    const reference = await service.createPoll({
      title: 'Which incident tooling should we keep?',
      description: 'Created from the wizard journey test.',
      category: 'Operations',
      expiresAt: new Date('2026-06-01T00:00:00.000Z').toISOString(),
      allowMultiple: false,
      maxChoices: 1,
      options: [
        { text: 'PagerDuty', colorToken: '#00F0FF' },
        { text: 'Grafana OnCall', colorToken: '#FFB800' },
      ],
    });

    expect(reference.slug).not.toBe('');
    expect(reference.pollId).not.toBe('');

    const created = await service.getPoll(reference.slug, VOTER);
    expect(created?.title).toBe('Which incident tooling should we keep?');
    expect(created?.options).toHaveLength(2);
    expect(created?.totalSelections).toBe(0);
    expect(created?.options.every((option) => option.percentage === 0)).toBe(true);

    await service.castVote({
      pollId: created?.id ?? '',
      optionIds: [created?.options[0]?.id ?? ''],
      voterFingerprint: VOTER,
    });

    const after = await service.getPoll(reference.slug, VOTER);
    expect(after?.totalSelections).toBe(1);
    expect(after?.options[0]?.percentage).toBeCloseTo(100, 1);
    expect(after?.options[0]?.isLeading).toBe(true);
  });

  it('keeps percentages exact for an odd three-way split', async () => {
    // The acceptance case from the plan: one ballot on each of three options must
    // render 33.4 / 33.3 / 33.3 and sum to exactly 100.0.
    const reference = await service.createPoll({
      title: 'Odd split probe',
      description: '',
      category: 'Testing',
      expiresAt: null,
      allowMultiple: false,
      maxChoices: 1,
      options: [
        { text: 'Alpha', colorToken: '#00F0FF' },
        { text: 'Beta', colorToken: '#FFB800' },
        { text: 'Gamma', colorToken: '#A855F7' },
      ],
    });

    const created = await service.getPoll(reference.slug, VOTER);
    const optionIds = (created?.options ?? []).map((option) => option.id);
    const voters = [VOTER, OTHER_VOTER, 'c'.repeat(64)];

    for (const [index, voter] of voters.entries()) {
      await service.castVote({
        pollId: created?.id ?? '',
        optionIds: [optionIds[index] ?? ''],
        voterFingerprint: voter,
      });
    }

    const after = await service.getPoll(reference.slug, VOTER);
    const rendered = (after?.options ?? []).map((option) => option.percentage.toFixed(1));
    const total = (after?.options ?? []).reduce((sum, option) => sum + option.percentage, 0);

    expect(after?.totalSelections).toBe(3);
    expect(rendered).toEqual(['33.4', '33.3', '33.3']);
    expect(rendered.reduce((sum, value) => sum + Number(value), 0)).toBeCloseTo(100, 1);
    expect(total).toBeCloseTo(100, 1);
  });

  it('rejects an invalid creation payload instead of persisting it', async () => {
    await expect(
      service.createPoll({
        title: 'x',
        description: '',
        category: 'Ops',
        expiresAt: new Date('2026-06-01T00:00:00.000Z').toISOString(),
        allowMultiple: false,
        maxChoices: 1,
        options: [{ text: 'Only one', colorToken: '#00F0FF' }],
      }),
    ).rejects.toSatisfy((error: unknown) => isStorageError(error) && error.code === 'validation-failed');
  });
});

describe('offline recovery journey', () => {
  it('wipes local ballots back to the shipped demo dataset on demand', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    await service.castVote({
      pollId: poll?.id ?? '',
      optionIds: [poll?.options[0]?.id ?? ''],
      voterFingerprint: VOTER,
    });

    const voted = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(voted?.totalSelections).toBe(149);

    const report = await service.resetOfflineData();
    expect(report.engine).toBe('offline-mock');

    const reset = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    expect(reset?.totalSelections).toBe(148);
    expect(reset?.hasUserVoted).toBe(false);
  });

  it('notifies poll subscribers when local data is reset', async () => {
    const poll = await service.getPoll(DEFAULT_POLL_SLUG, VOTER);
    const listener = vi.fn();
    const unsubscribe = service.subscribeToPoll(poll?.id ?? '', listener);

    await service.resetOfflineData();
    expect(listener).toHaveBeenCalled();

    unsubscribe();
  });
});
