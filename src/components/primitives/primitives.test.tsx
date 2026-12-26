import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HighContrastButton } from './HighContrastButton';
import { TabularNumericDisplay } from './TabularNumericDisplay';
import { MetricPill } from './MetricPill';
import { HighContrastProgressBar } from './HighContrastProgressBar';
import { StatusPulseBadge } from './StatusPulseBadge';
import { ContrastCard } from './ContrastCard';
import { APP_STORAGE_KEY_PREFIX, ErrorFallback, purgeApplicationStorage } from './ErrorBoundary';
import { MOCK_STORE_KEYS } from '../../lib/storage/MockStorageEngine';
import { CLIENT_UUID_STORAGE_KEY } from '../../lib/utils/fingerprint';
import { installLocalStorage } from '../../test/browserEnv';

/**
 * The primitives are pure presentational components, so they are verified by
 * rendering to static markup: no DOM implementation is required, and the
 * assertions cover the contracts the design system promises (touch targets,
 * accessible roles, disabled affordance, contrast-driven colours).
 */

describe('HighContrastButton', () => {
  it('enforces the 48px minimum touch target on every size', () => {
    (['sm', 'md', 'lg'] as const).forEach((size) => {
      const html = renderToStaticMarkup(<HighContrastButton size={size}>Vote</HighContrastButton>);
      expect(html).toContain('min-w-[48px]');
      // Large is allowed to exceed the floor, never to fall below it.
      expect(html).toMatch(/min-h-\[(48|52)px\]/);
      if (size !== 'lg') {
        expect(html).toContain('min-h-[48px]');
      } else {
        expect(html).toContain('min-h-[52px]');
      }
    });
  });

  it('defaults to a non-submitting button so it is safe inside forms', () => {
    const html = renderToStaticMarkup(<HighContrastButton>Cast</HighContrastButton>);
    expect(html).toContain('type="button"');
    expect(html).not.toContain('disabled');
    expect(html).toContain('Cast');
    // Uppercasing is a CSS contract, so the class must be present.
    expect(html).toContain('uppercase');
  });

  it('applies the diagonal hatch affordance and blocks interaction when disabled', () => {
    const html = renderToStaticMarkup(
      <HighContrastButton disabled variant="primary">
        Cast
      </HighContrastButton>,
    );
    expect(html).toContain('hatch-disabled');
    expect(html).toContain('cursor-not-allowed');
    expect(html).toContain('disabled=""');
    // The disabled surface must override the primary accent background.
    expect(html).toContain('bg-surface-track');
    expect(html).not.toContain('bg-accent-cyan');
  });

  it('swaps in a spinner and marks itself busy while loading', () => {
    const html = renderToStaticMarkup(
      <HighContrastButton isLoading loadingLabel="Encrypting">Cast</HighContrastButton>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('animate-spin');
    // Casing is applied by CSS (`uppercase`), so the DOM text stays natural.
    expect(html).toContain('Encrypting');
    expect(html).not.toContain('>Cast<');
  });

  it('lets a caller override a default class without duplicating it', () => {
    const html = renderToStaticMarkup(
      <HighContrastButton className="min-h-[64px] w-full">Wide</HighContrastButton>,
    );
    expect(html).toContain('min-h-[64px]');
    expect(html).toContain('w-full');
    expect(html).not.toContain('min-h-[48px]');
  });

  it('renders leading and trailing icon slots', () => {
    const html = renderToStaticMarkup(
      <HighContrastButton leadingIcon={<span data-testid="lead" />} trailingIcon={<span data-testid="tail" />}>
        Sync
      </HighContrastButton>,
    );
    expect(html).toContain('data-testid="lead"');
    expect(html).toContain('data-testid="tail"');
  });
});

describe('TabularNumericDisplay', () => {
  it('formats with grouping and the requested precision', () => {
    expect(renderToStaticMarkup(<TabularNumericDisplay value={1234.56} fractionDigits={1} />)).toContain(
      '1,234.6',
    );
    expect(renderToStaticMarkup(<TabularNumericDisplay value={1234.56} />)).toContain('1,235');
  });

  it('always renders tabular monospace digits', () => {
    const html = renderToStaticMarkup(<TabularNumericDisplay value={42} size="xl" />);
    expect(html).toContain('tabular-nums');
    expect(html).toContain('font-mono');
    expect(html).toContain('font-black');
    expect(html).toContain('text-2xl');
  });

  it('renders prefix and suffix without losing the number', () => {
    const html = renderToStaticMarkup(
      <TabularNumericDisplay value={33.4} fractionDigits={1} suffix="%" prefix="~" />,
    );
    expect(html).toContain('~');
    expect(html).toContain('33.4');
    expect(html).toContain('%');
  });

  it('drops non-finite input to zero instead of rendering NaN', () => {
    expect(renderToStaticMarkup(<TabularNumericDisplay value={Number.NaN} />)).toContain('0');
    expect(renderToStaticMarkup(<TabularNumericDisplay value={Number.POSITIVE_INFINITY} />)).not.toContain(
      'Infinity',
    );
  });

  it('is announceable when marked live', () => {
    const html = renderToStaticMarkup(<TabularNumericDisplay value={7} live ariaLabel="Total ballots: 7" />);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');
    expect(html).toContain('aria-label="Total ballots: 7"');
  });
});

describe('MetricPill', () => {
  it('renders a label, a numeric value and a hint', () => {
    const html = renderToStaticMarkup(
      <MetricPill label="Total ballots" value={148} hint="live" tone="cyan" />,
    );
    expect(html).toContain('Total ballots');
    expect(html).toContain('148');
    expect(html).toContain('live');
    expect(html).toContain('text-accent-cyan');
    expect(html).toContain('min-h-[48px]');
  });

  it('renders string values without numeric formatting', () => {
    const html = renderToStaticMarkup(<MetricPill label="Mode" value="OFFLINE MOCK" />);
    expect(html).toContain('OFFLINE MOCK');
  });
});

describe('HighContrastProgressBar', () => {
  it('exposes a complete progressbar role contract', () => {
    const html = renderToStaticMarkup(
      <HighContrastProgressBar percentage={33.4} colorToken="#00F0FF" isLeading ariaLabel="Results for React: 33.4%" />,
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="33.4"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="100"');
    expect(html).toContain('aria-valuetext="33.4%"');
    expect(html).toContain('aria-label="Results for React: 33.4%"');
  });

  it('draws the 1.5px structural outline and the leader marker', () => {
    const html = renderToStaticMarkup(
      <HighContrastProgressBar percentage={50} colorToken="#FFB800" isLeading ariaLabel="Leading" />,
    );
    expect(html).toContain('border-[1.5px]');
    expect(html).toContain('bg-surface-track');
    expect(html).toContain('title="Leading choice"');
  });

  it('omits the leader marker for non-leading options', () => {
    const html = renderToStaticMarkup(
      <HighContrastProgressBar percentage={20} colorToken="#A855F7" isLeading={false} ariaLabel="Trailing" />,
    );
    expect(html).not.toContain('title="Leading choice"');
  });

  it('clamps out-of-range and non-finite percentages', () => {
    expect(
      renderToStaticMarkup(
        <HighContrastProgressBar percentage={180} colorToken="#00FF88" isLeading={false} ariaLabel="Over" />,
      ),
    ).toContain('width:100%');
    expect(
      renderToStaticMarkup(
        <HighContrastProgressBar percentage={Number.NaN} colorToken="#00FF88" isLeading={false} ariaLabel="NaN" />,
      ),
    ).toContain('width:0%');
    expect(
      renderToStaticMarkup(
        <HighContrastProgressBar percentage={-12} colorToken="#00FF88" isLeading={false} ariaLabel="Under" />,
      ),
    ).toContain('width:0%');
  });

  it('hides the inner badge when the fill is too narrow to hold it', () => {
    const narrow = renderToStaticMarkup(
      <HighContrastProgressBar percentage={9} colorToken="#00F0FF" isLeading={false} ariaLabel="Narrow" />,
    );
    expect(narrow).not.toContain('>9.0%</span>');

    const wide = renderToStaticMarkup(
      <HighContrastProgressBar percentage={62.5} colorToken="#00F0FF" isLeading={false} ariaLabel="Wide" />,
    );
    expect(wide).toContain('62.5%');
  });

  it('picks a legible badge colour per fill instead of hardcoding black', () => {
    const cyan = renderToStaticMarkup(
      <HighContrastProgressBar percentage={90} colorToken="#00F0FF" isLeading ariaLabel="Cyan" />,
    );
    const crimson = renderToStaticMarkup(
      <HighContrastProgressBar percentage={90} colorToken="#FF2A5F" isLeading ariaLabel="Crimson" />,
    );
    expect(cyan).toContain('#06080F');
    expect(crimson).toMatch(/#FFFFFF|#06080F/);
  });

  it('repairs an invalid colour token instead of rendering nothing', () => {
    const html = renderToStaticMarkup(
      <HighContrastProgressBar percentage={80} colorToken="chartreuse" isLeading ariaLabel="Broken" />,
    );
    expect(html).toContain('#00F0FF');
  });

  it('can suppress the inner badge entirely', () => {
    const html = renderToStaticMarkup(
      <HighContrastProgressBar percentage={80} colorToken="#00F0FF" isLeading showBadge={false} ariaLabel="No badge" />,
    );
    expect(html).not.toContain('>80.0%</span>');
    // The accessible value is still announced even without the visual badge.
    expect(html).toContain('aria-valuetext="80.0%"');
  });
});

describe('StatusPulseBadge', () => {
  it('announces status as text, not by colour alone', () => {
    const html = renderToStaticMarkup(<StatusPulseBadge label="Supabase live" tone="live" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('Supabase live');
    expect(html).toContain('animate-highbar-pulse');
    expect(html).toContain('text-accent-emerald');
  });

  it('renders each tone with its own accent and can stop pulsing', () => {
    expect(renderToStaticMarkup(<StatusPulseBadge label="Offline" tone="offline" isPulsing={false} />)).toContain(
      'text-text-muted',
    );
    expect(renderToStaticMarkup(<StatusPulseBadge label="Closed" tone="closed" />)).toContain('text-accent-crimson');
    expect(
      renderToStaticMarkup(<StatusPulseBadge label="Simulated" tone="simulated" detail="broadcast channel" />),
    ).toContain('broadcast channel');
  });
});

describe('ContrastCard', () => {
  it('composes header, body and footer slots', () => {
    const html = renderToStaticMarkup(
      <ContrastCard
        eyebrow="Category // Engineering"
        title="Which stack?"
        description="Pick one."
        actions={<button type="button">Share</button>}
        footer={<span>footer-note</span>}
      >
        <p>body-content</p>
      </ContrastCard>,
    );
    expect(html).toContain('Category // Engineering');
    expect(html).toContain('Which stack?');
    expect(html).toContain('Pick one.');
    expect(html).toContain('Share');
    expect(html).toContain('body-content');
    expect(html).toContain('footer-note');
  });

  it('draws corner tick marks only when opted in (quiet by default)', () => {
    const withTicks = renderToStaticMarkup(
      <ContrastCard showCornerTicks tickColor="#00FF88">
        x
      </ContrastCard>,
    );
    expect(withTicks.match(/pointer-events-none absolute/g) ?? []).toHaveLength(4);
    expect(withTicks).toContain('border-color:#00FF88');

    const withoutTicks = renderToStaticMarkup(<ContrastCard>x</ContrastCard>);
    expect(withoutTicks).not.toContain('pointer-events-none absolute');
  });

  it('renders without a header when no header props are supplied', () => {
    const html = renderToStaticMarkup(<ContrastCard>only-body</ContrastCard>);
    expect(html).not.toContain('<header');
    expect(html).not.toContain('<footer');
    expect(html).toContain('only-body');
  });

  it('supports semantic element and accessibility overrides', () => {
    const html = renderToStaticMarkup(
      <ContrastCard as="article" ariaLabel="Analytics grid" id="analytics">
        body
      </ContrastCard>,
    );
    expect(html).toContain('<article');
    expect(html).toContain('aria-label="Analytics grid"');
    expect(html).toContain('id="analytics"');
  });

  it('applies the requested density padding', () => {
    expect(renderToStaticMarkup(<ContrastCard density="compact">x</ContrastCard>)).toContain('p-3');
    expect(renderToStaticMarkup(<ContrastCard density="spacious">x</ContrastCard>)).toContain('p-5');
  });
});

describe('ErrorFallback', () => {
  const noop = (): void => undefined;

  it('renders a high-contrast recovery terminal with both recovery actions', () => {
    const html = renderToStaticMarkup(
      <ErrorFallback error={new Error('Cannot read properties of undefined')} onReboot={noop} onPurge={noop} />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Critical fault // render aborted');
    expect(html).toContain('Cannot read properties of undefined');
    expect(html).toContain('Reboot Application');
    expect(html).toContain('Purge Storage Cache');
    expect(html).toContain('__poll_');
    // Both recovery actions must satisfy the 48px touch-target floor.
    expect(html.match(/min-h-\[52px\]/g) ?? []).toHaveLength(2);
  });

  it('labels the alert region for assistive technology', () => {
    const html = renderToStaticMarkup(<ErrorFallback error={new Error('boom')} onReboot={noop} onPurge={noop} />);
    expect(html).toContain('aria-labelledby="highbar-fault-title"');
    expect(html).toContain('id="highbar-fault-title"');
  });

  it('omits the fault detail block when no error is available', () => {
    const html = renderToStaticMarkup(<ErrorFallback error={null} onReboot={noop} onPurge={noop} />);
    expect(html).not.toContain('Fault detail');
    expect(html).toContain('Reboot Application');
  });

  it('shows at most eight frames of the component stack', () => {
    const stack = Array.from({ length: 20 }, (_value, index) => `    at Layer${index}`).join('\n');
    const html = renderToStaticMarkup(
      <ErrorFallback error={new Error('boom')} componentStack={stack} onReboot={noop} onPurge={noop} />,
    );
    expect(html).toContain('at Layer0');
    expect(html).toContain('at Layer7');
    expect(html).not.toContain('at Layer8');
  });
});

describe('purgeApplicationStorage', () => {
  it('covers every storage key this application owns', () => {
    // The boundary keeps its prefix local so it cannot be broken by the data
    // layer it may have to recover from; this asserts the prefix still covers
    // the keys the engines actually write.
    const owned = [...Object.values(MOCK_STORE_KEYS), CLIENT_UUID_STORAGE_KEY];
    expect(owned.length).toBeGreaterThan(0);
    owned.forEach((key) => {
      expect(key.startsWith(APP_STORAGE_KEY_PREFIX)).toBe(true);
    });
  });

  it('removes only application keys and reports the count', () => {
    const installed = installLocalStorage();
    try {
      const store = installed.value;
      store.setItem(MOCK_STORE_KEYS.polls, '[]');
      store.setItem(MOCK_STORE_KEYS.votes, '[]');
      store.setItem(CLIENT_UUID_STORAGE_KEY, 'device-uuid');
      store.setItem('unrelated_third_party_key', 'keep me');

      expect(purgeApplicationStorage()).toBe(3);
      expect(store.getItem(MOCK_STORE_KEYS.polls)).toBeNull();
      expect(store.getItem(CLIENT_UUID_STORAGE_KEY)).toBeNull();
      expect(store.getItem('unrelated_third_party_key')).toBe('keep me');
    } finally {
      installed.restore();
    }
  });

  it('never throws when storage access is denied', () => {
    const installed = installLocalStorage();
    try {
      const hostile = installed.value as unknown as { key: (index: number) => string | null };
      const original = hostile.key;
      hostile.key = () => {
        throw new Error('SecurityError: storage access denied');
      };
      expect(purgeApplicationStorage()).toBe(0);
      hostile.key = original;
    } finally {
      installed.restore();
    }
  });
});
