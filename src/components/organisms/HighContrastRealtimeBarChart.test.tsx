import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HighContrastRealtimeBarChart } from './HighContrastRealtimeBarChart';
import { buildCalculatedOptions } from '../../test/fixtures';

const OPTIONS = buildCalculatedOptions([
  { text: 'React + TypeScript', voteCount: 68 },
  { text: 'Vue 3', voteCount: 41 },
  { text: 'Svelte 5', voteCount: 27 },
  { text: 'Angular', voteCount: 12 },
]);

const TOTAL = OPTIONS.reduce((total, option) => total + option.voteCount, 0);

describe('HighContrastRealtimeBarChart', () => {
  it('renders one row per option with counts, percentages and shared totals', () => {
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);

    expect(html).toContain('Live analytics distribution');
    expect(html).toContain('148');
    expect(html).toContain('Total ballots');
    expect(html).toContain('React + TypeScript');
    expect(html).toContain('68 votes');
    // 68/148 = 45.9459%, adjusted to 46.0 by the largest-remainder pass so the
    // four displayed shares still sum to exactly 100.0.
    expect(html).toContain('46.0%');
    expect(html).toContain('Vue 3');
    expect(html).toContain('Angular');
    expect(html).toContain('role="progressbar"');
  });

  it('sorts rows by support regardless of input order', () => {
    const shuffled = [OPTIONS[2]!, OPTIONS[0]!, OPTIONS[3]!, OPTIONS[1]!];
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={shuffled} totalVotes={TOTAL} />);

    expect(html.indexOf('React + TypeScript')).toBeLessThan(html.indexOf('Vue 3'));
    expect(html.indexOf('Vue 3')).toBeLessThan(html.indexOf('Svelte 5'));
    expect(html.indexOf('Svelte 5')).toBeLessThan(html.indexOf('Angular'));
  });

  it('flags the leader, ranks every row and reports the gap to first place', () => {
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);

    expect(html).toContain('Leader');
    expect(html).toContain('Leading the poll');
    expect(html).toContain('Rank 2 of 4');
    expect(html).toContain('27 votes to tie');
    expect(html).toContain('Rank 4 of 4');
  });

  it('audits the exact percentage sum so rounding drift would be visible', () => {
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);
    expect(html).toContain('Percentage sum');
    expect(html).toContain('100.0');
    expect(html).toContain('Hare-Niemeyer exact');
  });

  it('marks the visitor ballot and confirms the recorded state', () => {
    const html = renderToStaticMarkup(
      <HighContrastRealtimeBarChart
        options={OPTIONS}
        totalVotes={TOTAL}
        hasUserVoted
        userSelectedOptionIds={[OPTIONS[0]!.id]}
      />,
    );
    expect(html).toContain('Your vote');
    expect(html).toContain('Ballot recorded for this device');
  });

  it('renders the live status badge and can render a snapshot instead', () => {
    const live = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);
    expect(live).toContain('Live sync');
    expect(live).toContain('4 options');

    const snapshot = renderToStaticMarkup(
      <HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} isLive={false} statusLabel="Final result" />,
    );
    expect(snapshot).toContain('Final result');
    expect(snapshot).toContain('text-text-muted');
  });

  it('renders a zero-ballot poll without dividing by zero', () => {
    const zeroed = buildCalculatedOptions([
      { text: 'Alpha', voteCount: 0 },
      { text: 'Beta', voteCount: 0 },
    ]);
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={zeroed} totalVotes={0} />);

    expect(html).toContain('0.0%');
    expect(html).toContain('Awaiting first ballot');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('Leader');
  });

  it('renders an empty state when the poll has no options', () => {
    const html = renderToStaticMarkup(
      <HighContrastRealtimeBarChart options={[]} totalVotes={0} emptyMessage="This poll has no options." />,
    );
    expect(html).toContain('This poll has no options.');
    expect(html).toContain('border-dashed');
    expect(html).not.toContain('role="progressbar"');
  });

  it('accepts a custom empty state node', () => {
    const html = renderToStaticMarkup(
      <HighContrastRealtimeBarChart options={[]} totalVotes={0} emptyState={<p>custom-empty</p>} />,
    );
    expect(html).toContain('custom-empty');
  });

  it('exposes the chart as a labelled region with an ordered list of rows', () => {
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);
    expect(html).toContain('aria-label="Live analytics distribution: 148 total ballots"');
    expect(html).toContain('<ol');
    expect(html).toContain('aria-label="Option results"');
  });

  it('never shows a trend marker before any delta has been observed', () => {
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={OPTIONS} totalVotes={TOTAL} />);
    expect(html).not.toContain('animate-highbar-flash');
  });

  it('renders a single-option poll without a misleading tie badge', () => {
    const single = buildCalculatedOptions([{ text: 'Only choice', voteCount: 7 }]);
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={single} totalVotes={7} />);
    expect(html).toContain('Only choice');
    expect(html).toContain('100.0%');
    expect(html).not.toContain('>Tie<');
  });

  it('labels a genuine tie with the tie badge', () => {
    const tied = buildCalculatedOptions([
      { text: 'Alpha', voteCount: 10 },
      { text: 'Beta', voteCount: 10 },
    ]);
    const html = renderToStaticMarkup(<HighContrastRealtimeBarChart options={tied} totalVotes={20} />);
    expect(html).toContain('Tie');
    expect(html).toContain('tied for first');
    expect(html).toContain('50.0%');
  });
});
