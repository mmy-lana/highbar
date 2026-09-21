/**
 * Largest Remainder (Hare-Niemeyer) exact percentage engine.
 *
 * Naive `(count / total) * 100` rounding makes dashboard components sum to
 * 99.9% or 100.1%, which looks broken next to an explicit "TOTAL 100%" label.
 * Hare-Niemeyer floors every exact quota, then hands the leftover units to the
 * options with the largest fractional remainder (ties broken by input order),
 * guaranteeing the displayed percentages always add up to exactly 100.
 */

export interface RawOptionData {
  readonly id: string;
  readonly voteCount: number;
}

export interface PercentageResult {
  readonly id: string;
  readonly voteCount: number;
  /** Hare-Niemeyer adjusted value at the requested precision. */
  readonly integerPercentage: number;
  /** Unrounded source-of-truth share, kept for tooltips and audits. */
  readonly exactFloatPercentage: number;
}

const MIN_PRECISION = 0;
const MAX_PRECISION = 4;

function clampPrecision(precision: number): number {
  if (!Number.isFinite(precision)) {
    return MIN_PRECISION;
  }
  return Math.min(Math.max(Math.trunc(precision), MIN_PRECISION), MAX_PRECISION);
}

function normalizeVoteCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

/**
 * Merges duplicate ids by summing their counts, preserving first-seen order.
 * Without this guard a duplicated id would silently corrupt the total.
 */
function mergeOptionCounts(options: readonly RawOptionData[]): readonly RawOptionData[] {
  const merged = new Map<string, number>();
  options.forEach((option) => {
    const count = normalizeVoteCount(option.voteCount);
    merged.set(option.id, (merged.get(option.id) ?? 0) + count);
  });
  return Array.from(merged.entries()).map(([id, voteCount]) => ({ id, voteCount }));
}

/**
 * Computes Hare-Niemeyer percentages for a set of vote counts.
 *
 * @param options  Vote counts per option id.
 * @param precision Decimal places to keep (0 = whole percentages, 1 = one decimal).
 * @returns Map of option id to the exact percentage at the requested precision.
 */
export function calculateExactPercentages(
  options: readonly RawOptionData[],
  precision: number = 0,
): Map<string, number> {
  const resultMap = new Map<string, number>();
  const safePrecision = clampPrecision(precision);
  const multiplier = Math.pow(10, safePrecision);
  const targetSum = 100 * multiplier;

  const merged = mergeOptionCounts(options);
  if (merged.length === 0) {
    return resultMap;
  }

  const totalVotes = merged.reduce((sum, option) => sum + option.voteCount, 0);
  if (totalVotes === 0) {
    merged.forEach((option) => resultMap.set(option.id, 0));
    return resultMap;
  }

  const intermediate = merged.map((option, index) => {
    // MATH-01: identical quotas can be produced by different divisions, and
    // IEEE-754 rounds each one independently. With counts [1, 4, 1] the three
    // true remainders are all exactly 2/3, yet `1/6*1000 - 166` and
    // `4/6*1000 - 666` do not land on the same bits: the raw comparison ranked
    // the third option above the second and handed it the leftover unit,
    // producing 16.7/66.6/16.7 instead of the documented input-order tie-break
    // 16.7/66.7/16.6. Quantising both the quota and the remainder to 10 decimal
    // places makes equal quotas compare equal, so the ordering rule in the
    // header is what actually decides the last unit.
    const exact = Number(((option.voteCount / totalVotes) * targetSum).toFixed(10));
    const floor = Math.floor(exact);
    return {
      id: option.id,
      index,
      floor,
      remainder: Number((exact - floor).toFixed(10)),
    };
  });

  const flooredSum = intermediate.reduce((sum, item) => sum + item.floor, 0);
  const discrepancy = Math.max(0, Math.round(targetSum - flooredSum));

  const rankedByRemainder = [...intermediate].sort(
    (a, b) => b.remainder - a.remainder || a.index - b.index,
  );

  const bonusUnits = new Map<string, number>();
  for (let unit = 0; unit < discrepancy; unit += 1) {
    const recipient = rankedByRemainder[unit % rankedByRemainder.length];
    bonusUnits.set(recipient.id, (bonusUnits.get(recipient.id) ?? 0) + 1);
  }

  intermediate.forEach((item) => {
    const units = item.floor + (bonusUnits.get(item.id) ?? 0);
    resultMap.set(item.id, units / multiplier);
  });

  return resultMap;
}

/**
 * Returns both the adjusted percentage and the raw float share for every option,
 * which the chart and analytics layers use for display and for delta auditing.
 */
export function calculatePercentageBreakdown(
  options: readonly RawOptionData[],
  precision: number = 1,
): readonly PercentageResult[] {
  const adjusted = calculateExactPercentages(options, precision);
  const merged = mergeOptionCounts(options);
  const totalVotes = merged.reduce((sum, option) => sum + option.voteCount, 0);

  return merged.map((option) => ({
    id: option.id,
    voteCount: option.voteCount,
    integerPercentage: adjusted.get(option.id) ?? 0,
    exactFloatPercentage: totalVotes === 0 ? 0 : (option.voteCount / totalVotes) * 100,
  }));
}

/** Sums percentages while discarding binary floating point noise. */
export function sumPercentages(values: Iterable<number>, precision: number = 1): number {
  const scale = Math.pow(10, clampPrecision(precision));
  let total = 0;
  for (const value of values) {
    if (Number.isFinite(value)) {
      total += value;
    }
  }
  return Math.round(total * scale) / scale;
}

/** True when the supplied percentages add up to exactly 100% at the given precision. */
export function isExactHundred(values: Iterable<number>, precision: number = 1): boolean {
  return sumPercentages(values, precision) === 100;
}

/** Formats a percentage for display, always with the same number of decimals. */
export function formatPercentage(value: number, fractionDigits: number = 1): string {
  const digits = clampPrecision(fractionDigits);
  return Number.isFinite(value) ? value.toFixed(digits) : (0).toFixed(digits);
}
