/**
 * Seeded offline dataset.
 *
 * Three representative polls ship with the application so the dashboard is fully
 * populated the first time it runs without Docker or Supabase credentials.
 *
 * The seed is internally consistent by construction:
 *   - `poll.totalVotes` equals the sum of its option vote counts (the same
 *     invariant the `cast_ballot` RPC maintains),
 *   - the generated `votes` audit trail contains exactly one record per counted
 *     selection, respecting each poll's `maxChoices` constraint,
 *   - every colour token is drawn from the high-contrast palette.
 *
 * Generation is deterministic for a given `now`, which keeps the activity feed
 * stable across reloads and makes the dataset testable.
 */

import type { MockVoteRecord, Poll, PollOption } from '../../types';
import { ensureColorToken, HIGH_CONTRAST_PALETTE, type HighContrastColor } from '../utils/colorContrast';

export const SEED_SCHEMA_VERSION = 1;

/** Poll rendered when no id or slug is supplied by the host environment. */
export const DEFAULT_POLL_SLUG = 'tech-stack-choice';

export const MOCK_POLL_CATEGORIES = [
  'Engineering',
  'Product',
  'Design',
  'Infrastructure',
  'Culture',
] as const;

export interface SeedOptionBlueprint {
  readonly id: string;
  readonly text: string;
  readonly colorToken: HighContrastColor;
  readonly voteCount: number;
}

export interface SeedPollBlueprint {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly slug: string;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly createdMinutesAgo: number;
  readonly expiresInMinutes: number | null;
  readonly options: readonly SeedOptionBlueprint[];
}

/**
 * Blueprint roster. Colour assignment follows the palette order so adjacent
 * bars always carry visually distinct, WCAG-certified fills.
 */
export const SEED_POLL_BLUEPRINTS: readonly SeedPollBlueprint[] = [
  {
    id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001',
    title: 'Which stack ships the fastest in 2026?',
    description:
      'Benchmark poll for the realtime engine. Vote for the frontend stack you would start a production dashboard with today.',
    category: 'Engineering',
    slug: DEFAULT_POLL_SLUG,
    allowMultiple: false,
    maxChoices: 1,
    createdMinutesAgo: 20_160,
    expiresInMinutes: 4_320,
    options: [
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2001',
        text: 'React 19 + TypeScript',
        colorToken: HIGH_CONTRAST_PALETTE[0],
        voteCount: 68,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2002',
        text: 'Svelte 5 Runes',
        colorToken: HIGH_CONTRAST_PALETTE[1],
        voteCount: 41,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2003',
        text: 'Vue 3 Composition API',
        colorToken: HIGH_CONTRAST_PALETTE[2],
        voteCount: 27,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2004',
        text: 'SolidJS Signals',
        colorToken: HIGH_CONTRAST_PALETTE[3],
        voteCount: 12,
      },
    ],
  },
  {
    id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002',
    title: 'Dark mode forever, or light mode purist?',
    description:
      'Interface preference pulse. The winner decides the default theme of the next dashboard release.',
    category: 'Design',
    slug: 'dark-mode-vs-light',
    allowMultiple: false,
    maxChoices: 1,
    createdMinutesAgo: 1_440,
    expiresInMinutes: 10_080,
    options: [
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2101',
        text: 'Obsidian Void: always dark',
        colorToken: HIGH_CONTRAST_PALETTE[0],
        voteCount: 92,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2102',
        text: 'Light mode purist',
        colorToken: HIGH_CONTRAST_PALETTE[1],
        voteCount: 30,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2103',
        text: 'System auto-sync',
        colorToken: HIGH_CONTRAST_PALETTE[3],
        voteCount: 18,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2104',
        text: 'High-contrast hybrid',
        colorToken: HIGH_CONTRAST_PALETTE[2],
        voteCount: 6,
      },
    ],
  },
  {
    id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003',
    title: 'High stakes architecture review',
    description:
      'Multi-select ballot: pick up to two architectures you would defend in a scale review. Closes shortly, watch the countdown.',
    category: 'Infrastructure',
    slug: 'high-stakes-architecture',
    allowMultiple: true,
    maxChoices: 2,
    createdMinutesAgo: 300,
    expiresInMinutes: 45,
    options: [
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2201',
        text: 'Modular monolith + Postgres',
        colorToken: HIGH_CONTRAST_PALETTE[0],
        voteCount: 24,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2202',
        text: 'Microservices + Kafka',
        colorToken: HIGH_CONTRAST_PALETTE[1],
        voteCount: 39,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2203',
        text: 'Serverless edge functions',
        colorToken: HIGH_CONTRAST_PALETTE[3],
        voteCount: 15,
      },
      {
        id: '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2204',
        text: 'Event-sourced CQRS',
        colorToken: HIGH_CONTRAST_PALETTE[2],
        voteCount: 21,
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Deterministic pseudo random generator                                      */
/* -------------------------------------------------------------------------- */

function hashStringToSeed(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** mulberry32: tiny, fast, fully deterministic PRNG. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomHex(random: () => number, length: number): string {
  let output = '';
  while (output.length < length) {
    output += Math.floor(random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0');
  }
  return output.slice(0, length);
}

/* -------------------------------------------------------------------------- */
/* Generation                                                                 */
/* -------------------------------------------------------------------------- */

export interface InitialMockData {
  readonly polls: readonly Poll[];
  readonly options: readonly PollOption[];
  readonly votes: readonly MockVoteRecord[];
}

function buildPoll(blueprint: SeedPollBlueprint, now: Date): Poll {
  const createdAt = new Date(now.getTime() - blueprint.createdMinutesAgo * 60_000);
  const expiresAt =
    blueprint.expiresInMinutes === null
      ? null
      : new Date(now.getTime() + blueprint.expiresInMinutes * 60_000).toISOString();
  const totalVotes = blueprint.options.reduce((sum, option) => sum + option.voteCount, 0);

  return {
    id: blueprint.id,
    title: blueprint.title,
    description: blueprint.description,
    category: blueprint.category,
    slug: blueprint.slug,
    createdAt: createdAt.toISOString(),
    updatedAt: new Date(createdAt.getTime() + Math.min(blueprint.createdMinutesAgo, 60) * 60_000).toISOString(),
    expiresAt,
    isClosed: false,
    allowMultiple: blueprint.allowMultiple,
    maxChoices: blueprint.allowMultiple ? blueprint.maxChoices : 1,
    requireAuth: false,
    createdBy: null,
    totalVotes,
  };
}

function buildOptions(blueprint: SeedPollBlueprint, now: Date): readonly PollOption[] {
  const createdAt = new Date(now.getTime() - blueprint.createdMinutesAgo * 60_000).toISOString();
  return blueprint.options.map((option, index) => ({
    id: option.id,
    pollId: blueprint.id,
    text: option.text,
    orderIndex: index,
    voteCount: option.voteCount,
    colorToken: ensureColorToken(option.colorToken, index),
    createdAt,
  }));
}

/**
 * Builds the audit trail for one poll.
 *
 * A single-choice poll gives every selection its own fingerprint. A
 * multi-choice poll reuses fingerprints up to `maxChoices` times, exactly like
 * a real ballot box, so the deduplication rules stay exercisable against the
 * seeded dataset.
 */
function buildVoteRecords(
  blueprint: SeedPollBlueprint,
  poll: Poll,
  now: Date,
): readonly MockVoteRecord[] {
  const random = createRandom(hashStringToSeed(`votes:${blueprint.id}`));
  const totalVotes = poll.totalVotes;
  if (totalVotes === 0) {
    return [];
  }

  const selectionsPerVoter = poll.allowMultiple ? Math.max(poll.maxChoices, 1) : 1;
  const poolSize = Math.max(1, Math.ceil(totalVotes / selectionsPerVoter));
  const voterPool = Array.from({ length: poolSize }, () => randomHex(random, 64));

  const usage = new Map<string, number>();
  const optionTraversal: string[] = [];
  blueprint.options.forEach((option) => {
    for (let index = 0; index < option.voteCount; index += 1) {
      optionTraversal.push(option.id);
    }
  });

  const records: MockVoteRecord[] = [];
  let cursor = 0;

  optionTraversal.forEach((optionId, index) => {
    let assigned: string | null = null;
    for (let attempt = 0; attempt < voterPool.length; attempt += 1) {
      const candidate = voterPool[(cursor + attempt) % voterPool.length];
      if ((usage.get(candidate) ?? 0) < selectionsPerVoter) {
        assigned = candidate;
        cursor = (cursor + attempt + 1) % voterPool.length;
        break;
      }
    }
    if (assigned === null) {
      assigned = randomHex(random, 64);
      voterPool.push(assigned);
    }
    usage.set(assigned, (usage.get(assigned) ?? 0) + 1);

    records.push({
      id: `seed-${blueprint.id.slice(-4)}-${index.toString().padStart(4, '0')}`,
      pollId: blueprint.id,
      optionId,
      voterFingerprint: assigned,
      createdAt: new Date(
        new Date(poll.createdAt).getTime() +
          ((index + 1) * (now.getTime() - new Date(poll.createdAt).getTime())) / (totalVotes + 1),
      ).toISOString(),
      origin: 'seed',
    });
  });

  return records;
}

/** Builds the complete deterministic seed dataset for the supplied instant. */
export function createInitialMockData(now: Date = new Date()): InitialMockData {
  const polls: Poll[] = [];
  const options: PollOption[] = [];
  const votes: MockVoteRecord[] = [];

  SEED_POLL_BLUEPRINTS.forEach((blueprint) => {
    const poll = buildPoll(blueprint, now);
    polls.push(poll);
    options.push(...buildOptions(blueprint, now));
    votes.push(...buildVoteRecords(blueprint, poll, now));
  });

  votes.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));

  return { polls, options, votes };
}

const defaultSeed = createInitialMockData();

/** Seed polls captured at module load, matching the plan's exported contract. */
export const initialMockPolls: readonly Poll[] = defaultSeed.polls;
export const initialMockOptions: readonly PollOption[] = defaultSeed.options;
export const initialMockVotes: readonly MockVoteRecord[] = defaultSeed.votes;

/** Resolves a seed blueprint by slug or id (used by documentation and tests). */
export function findSeedPollBlueprint(idOrSlug: string): SeedPollBlueprint | null {
  return SEED_POLL_BLUEPRINTS.find((blueprint) => blueprint.id === idOrSlug || blueprint.slug === idOrSlug) ?? null;
}
