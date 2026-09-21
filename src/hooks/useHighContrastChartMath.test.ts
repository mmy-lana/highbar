import { describe, expect, it } from 'vitest';
import {
  buildVoteCountSnapshot,
  diffVoteCounts,
  sortOptionsBySupport,
} from './useHighContrastChartMath';
import { buildCalculatedOptions } from '../test/fixtures';

describe('buildVoteCountSnapshot', () => {
  it('maps option ids to their ballot counts', () => {
    const options = buildCalculatedOptions([
      { text: 'A', voteCount: 10 },
      { text: 'B', voteCount: 4 },
    ]);

    const snapshot = buildVoteCountSnapshot(options);
    expect(snapshot[options[0]!.id]).toBe(10);
    expect(snapshot[options[1]!.id]).toBe(4);
  });

  it('repairs non-finite counts to zero', () => {
    const options = buildCalculatedOptions([{ text: 'A', voteCount: 5 }]);
    const broken = [{ ...options[0]!, voteCount: Number.NaN }];
    expect(buildVoteCountSnapshot(broken)[options[0]!.id]).toBe(0);
  });

  it('returns an empty snapshot for an empty option list', () => {
    expect(buildVoteCountSnapshot([])).toEqual({});
  });
});

describe('diffVoteCounts', () => {
  it('reports gains, losses and unchanged options', () => {
    const deltas = diffVoteCounts({ a: 10, b: 5, c: 2 }, { a: 13, b: 5, c: 1 });

    expect(deltas).toEqual([
      { optionId: 'a', previousCount: 10, currentCount: 13, gain: 3, direction: 'up' },
      { optionId: 'b', previousCount: 5, currentCount: 5, gain: 0, direction: 'flat' },
      { optionId: 'c', previousCount: 2, currentCount: 1, gain: -1, direction: 'down' },
    ]);
  });

  it('treats a freshly created option as a real gain, not a spike from zero', () => {
    const deltas = diffVoteCounts({ a: 4 }, { a: 4, b: 0 });
    const created = deltas.find((delta) => delta.optionId === 'b');
    expect(created).toEqual({
      optionId: 'b',
      previousCount: 0,
      currentCount: 0,
      gain: 0,
      direction: 'flat',
    });
  });

  it('reports a deleted option as a loss of its full count', () => {
    const deltas = diffVoteCounts({ a: 4, b: 6 }, { a: 4 });
    expect(deltas.find((delta) => delta.optionId === 'b')?.direction).toBe('down');
    expect(deltas.find((delta) => delta.optionId === 'b')?.gain).toBe(-6);
  });

  it('returns an empty diff for two empty snapshots', () => {
    expect(diffVoteCounts({}, {})).toEqual([]);
  });
});

describe('sortOptionsBySupport', () => {
  it('orders by ballots, then by display order, then by id', () => {
    const ordered = sortOptionsBySupport([
      { id: 'c', text: 'C', pollId: 'p', orderIndex: 2, voteCount: 5, colorToken: '#00F0FF', createdAt: '', percentage: 0, isLeading: false, isTied: false, deltaFromLeader: 0, rank: 1 },
      { id: 'a', text: 'A', pollId: 'p', orderIndex: 0, voteCount: 9, colorToken: '#00F0FF', createdAt: '', percentage: 0, isLeading: false, isTied: false, deltaFromLeader: 0, rank: 1 },
      { id: 'b', text: 'B', pollId: 'p', orderIndex: 1, voteCount: 9, colorToken: '#00F0FF', createdAt: '', percentage: 0, isLeading: false, isTied: false, deltaFromLeader: 0, rank: 1 },
    ]);

    expect(ordered.map((option) => option.id)).toEqual(['a', 'b', 'c']);
  });

  it('never mutates the input array', () => {
    const options = buildCalculatedOptions([
      { text: 'Low', voteCount: 1 },
      { text: 'High', voteCount: 40 },
    ]);
    const original = [...options];
    sortOptionsBySupport(options);
    expect(options).toEqual(original);
  });
});
