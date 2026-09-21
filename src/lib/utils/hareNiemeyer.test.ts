import { describe, expect, it } from 'vitest';
import {
  calculateExactPercentages,
  calculatePercentageBreakdown,
  formatPercentage,
  isExactHundred,
  sumPercentages,
  type RawOptionData,
} from './hareNiemeyer';

function votes(...counts: readonly number[]): readonly RawOptionData[] {
  return counts.map((voteCount, index) => ({ id: `option-${index + 1}`, voteCount }));
}

function percentageValues(options: readonly RawOptionData[], precision: number): readonly number[] {
  const map = calculateExactPercentages(options, precision);
  return Array.from(map.values());
}

describe('calculateExactPercentages', () => {
  it('returns an empty map when no options are supplied', () => {
    expect(calculateExactPercentages([], 1).size).toBe(0);
  });

  it('returns zero for every option when no ballots were cast', () => {
    const result = calculateExactPercentages(votes(0, 0, 0), 1);
    expect(Array.from(result.values())).toEqual([0, 0, 0]);
  });

  it('gives a single option the full 100%', () => {
    const result = calculateExactPercentages(votes(7), 1);
    expect(result.get('option-1')).toBe(100);
  });

  it('splits one vote across three options as 33.4 / 33.3 / 33.3', () => {
    // Every option has an equal exact quota, so the largest-remainder tie break
    // hands the single bonus unit to the first option in input order.
    const options = votes(1, 1, 1);
    const values = percentageValues(options, 1);
    expect(values).toEqual([33.4, 33.3, 33.3]);
    expect(sumPercentages(values, 1)).toBe(100);
    expect(isExactHundred(values, 1)).toBe(true);
  });

  it('always sums to exactly 100 at one decimal place for odd distributions', () => {
    const distributions: readonly (readonly number[])[] = [
      [1, 1, 1],
      [1, 2],
      [5, 3, 2],
      [17, 13, 11, 7, 5, 3, 2],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      [998, 1, 1],
      [3, 3, 3, 3, 3, 3, 3],
      [68, 41, 27, 12],
    ];

    distributions.forEach((distribution) => {
      const values = percentageValues(votes(...distribution), 1);
      expect(sumPercentages(values, 1)).toBe(100);
    });
  });

  it('always sums to exactly 100 at whole-number precision', () => {
    const distributions: readonly (readonly number[])[] = [
      [1, 1, 1],
      [2, 2, 2],
      [1, 1, 1, 1, 1, 1],
      [9, 5, 3],
      [100, 1],
    ];

    distributions.forEach((distribution) => {
      const values = percentageValues(votes(...distribution), 0);
      expect(sumPercentages(values, 0)).toBe(100);
      values.forEach((value) => {
        expect(Number.isInteger(value)).toBe(true);
      });
    });
  });

  it('preserves the relative ordering of the underlying vote counts', () => {
    const result = calculateExactPercentages(votes(68, 41, 27, 12), 1);
    const [first, second, third, fourth] = [
      result.get('option-1') ?? 0,
      result.get('option-2') ?? 0,
      result.get('option-3') ?? 0,
      result.get('option-4') ?? 0,
    ];
    expect(first).toBeGreaterThan(second);
    expect(second).toBeGreaterThan(third);
    expect(third).toBeGreaterThan(fourth);
    expect(sumPercentages([first, second, third, fourth], 1)).toBe(100);
  });

  it('merges duplicate option ids instead of corrupting the total', () => {
    const duplicated: readonly RawOptionData[] = [
      { id: 'a', voteCount: 3 },
      { id: 'b', voteCount: 1 },
      { id: 'a', voteCount: 1 },
    ];
    const result = calculateExactPercentages(duplicated, 1);
    expect(result.size).toBe(2);
    expect(result.get('a')).toBe(80);
    expect(result.get('b')).toBe(20);
  });

  it('treats negative, fractional and non-finite counts as zero', () => {
    const dirty: readonly RawOptionData[] = [
      { id: 'a', voteCount: -5 },
      { id: 'b', voteCount: Number.NaN },
      { id: 'c', voteCount: Number.POSITIVE_INFINITY },
      { id: 'd', voteCount: 2.9 },
    ];
    const result = calculateExactPercentages(dirty, 1);
    expect(result.get('a')).toBe(0);
    expect(result.get('b')).toBe(0);
    expect(result.get('c')).toBe(0);
    expect(result.get('d')).toBe(100);
  });

  it('clamps precision into the supported range', () => {
    const options = votes(1, 1, 1);
    const clamped = calculateExactPercentages(options, 42);
    const expected = calculateExactPercentages(options, 4);
    expect(Array.from(clamped.entries())).toEqual(Array.from(expected.entries()));
  });
});

describe('calculatePercentageBreakdown', () => {
  it('reports both the adjusted and the raw share per option', () => {
    const breakdown = calculatePercentageBreakdown(votes(1, 1, 1), 1);
    expect(breakdown).toHaveLength(3);
    expect(breakdown.map((entry) => entry.integerPercentage)).toEqual([33.4, 33.3, 33.3]);
    breakdown.forEach((entry) => {
      expect(entry.exactFloatPercentage).toBeCloseTo(33.333333, 4);
      expect(entry.voteCount).toBe(1);
    });
  });

  it('reports zero shares when nothing was counted', () => {
    const breakdown = calculatePercentageBreakdown(votes(0, 0), 1);
    breakdown.forEach((entry) => {
      expect(entry.integerPercentage).toBe(0);
      expect(entry.exactFloatPercentage).toBe(0);
    });
  });
});

describe('sumPercentages / isExactHundred / formatPercentage', () => {
  it('discards binary floating point noise when summing', () => {
    expect(sumPercentages([33.4, 33.3, 33.3], 1)).toBe(100);
    expect(sumPercentages([0.1, 0.2], 1)).toBe(0.3);
    expect(sumPercentages([Number.NaN, 50, 50], 1)).toBe(100);
  });

  it('flags totals that are not exactly 100', () => {
    expect(isExactHundred([50, 50], 1)).toBe(true);
    expect(isExactHundred([50, 49.9], 1)).toBe(false);
  });

  it('formats with a stable number of decimals', () => {
    expect(formatPercentage(33.4)).toBe('33.4');
    expect(formatPercentage(100)).toBe('100.0');
    expect(formatPercentage(Number.NaN)).toBe('0.0');
    expect(formatPercentage(12.3456, 2)).toBe('12.35');
  });
});

describe('calculateExactPercentages — IEEE-754 determinism (MATH-01)', () => {
  it('awards the leftover unit by input order when the remainders are genuinely tied', () => {
    // Counts [1, 4, 1] over 6 ballots give every option the same true remainder
    // of 2/3, so the documented tie-break must award the two leftover units to
    // options 1 and 2. Raw floats disagreed (1/6 and 4/6 round to different
    // bits) and produced 16.7 / 66.6 / 16.7 with the unit going to option 3.
    const values = percentageValues(votes(1, 4, 1), 1);
    expect(values).toEqual([16.7, 66.7, 16.6]);
    expect(sumPercentages(values, 1)).toBe(100);
  });

  it('is stable under reversal of the tied option positions', () => {
    // The mirrored input must mirror the outcome, which only holds if equal
    // remainders compare equal instead of being ranked by rounding noise.
    expect(percentageValues(votes(4, 1, 1), 1)).toEqual([66.7, 16.7, 16.6]);
    expect(percentageValues(votes(1, 1, 10), 1)).toEqual([8.4, 8.3, 83.3]);
  });

  it('keeps every reachable distribution summing to exactly 100', () => {
    for (let total = 1; total <= 60; total += 1) {
      for (let first = 0; first <= total; first += 1) {
        for (let second = 0; first + second <= total; second += 1) {
          const values = percentageValues(votes(first, second, total - first - second), 1);
          expect(sumPercentages(values, 1)).toBe(100);
        }
      }
    }
  });
});
