import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorageHealthReport } from '../../types';
import { SupabaseDriver, type RealtimeChannelStatus } from './SupabaseDriver';

/**
 * Realtime status propagation (ARCH-02) is verified against a fake Realtime
 * client: the driver's only contract with the SDK is `channel()`, `on()`,
 * `subscribe()` and `removeChannel()`, so the whole state machine — including
 * the teardown cases that are impossible to trigger on demand against a real
 * socket — can be driven deterministically here.
 */

interface FakeChannel {
  readonly name: string;
  readonly on: (type: string, filter: unknown, callback: (payload: unknown) => void) => FakeChannel;
  readonly subscribe: (callback: (status: string) => void) => FakeChannel;
  emitStatus: (status: string) => void;
  /** Emits a postgres_changes event to the handlers bound to one table. */
  emitChange: (table: 'polls' | 'poll_options', payload: unknown) => void;
}

interface FakeClient {
  readonly client: SupabaseClient;
  readonly channels: readonly FakeChannel[];
  readonly removed: readonly string[];
}

function createFakeClient(): FakeClient {
  const channels: FakeChannel[] = [];
  const removed: string[] = [];

  const probeRow = { id: 'probe-row' };

  const client = {
    /**
     * Minimal PostgREST chain used by `initialize()`: the driver awaits
     * `.limit(1)` optionally wrapped by `.abortSignal(signal)`.
     */
    from: () => ({
      select: () => ({
        limit: () => ({
          abortSignal: () => Promise.resolve({ data: [probeRow], error: null }),
          then: (resolve: (value: { readonly data: unknown; readonly error: null }) => unknown) =>
            Promise.resolve({ data: [probeRow], error: null }).then(resolve),
        }),
      }),
    }),
    channel: (name: string): FakeChannel => {
      let statusCallback: ((status: string) => void) | null = null;
      const handlers: { readonly table: string; readonly callback: (payload: unknown) => void }[] = [];

      const channel: FakeChannel = {
        name,
        on: (_type, filter, callback) => {
          const table =
            typeof filter === 'object' && filter !== null && 'table' in filter
              ? String((filter as { readonly table?: unknown }).table)
              : '';
          handlers.push({ table, callback });
          return channel;
        },
        subscribe: (callback) => {
          statusCallback = callback;
          return channel;
        },
        emitStatus: (status) => {
          statusCallback?.(status);
        },
        emitChange: (table, payload) => {
          handlers.filter((handler) => handler.table === table).forEach((handler) => handler.callback(payload));
        },
      };

      channels.push(channel);
      return channel;
    },
    removeChannel: async (channel: FakeChannel): Promise<void> => {
      removed.push(channel.name);
    },
  };

  return { client: client as unknown as SupabaseClient, channels, removed };
}

function createDriver(): {
  readonly driver: SupabaseDriver;
  readonly fake: FakeClient;
  readonly reports: readonly StorageHealthReport[];
} {
  const fake = createFakeClient();
  const reports: StorageHealthReport[] = [];
  const driver = new SupabaseDriver({
    client: fake.client,
    endpoint: 'https://demo-project.supabase.co',
    mode: 'supabase-cloud',
    healthTimeoutMs: 50,
    onHealthChange: (report) => {
      reports.push(report);
    },
  });
  return { driver, fake, reports };
}

const POLL_ID = '11111111-2222-3333-4444-555555555555';

describe('SupabaseDriver realtime status propagation (ARCH-02)', () => {
  it('reports a subscribed socket as connected and healthy', async () => {
    const { driver, fake, reports } = createDriver();
    await driver.initialize();
    const unsubscribe = driver.subscribeToPoll(POLL_ID, () => undefined);
    const [channel] = fake.channels;
    expect(channel).toBeDefined();

    channel?.emitStatus('SUBSCRIBED');

    expect(driver.getHealth().status).toBe('healthy');
    expect(driver.getRealtimeStatus()).toBe('SUBSCRIBED');
    expect(driver.isRealtimeConnected()).toBe(true);
    expect(reports.at(-1)?.isRealtimeConnected).toBe(true);
    expect(reports.at(-1)?.status).toBe('healthy');
    expect(reports.at(-1)?.message).toContain('Realtime channel subscribed');

    unsubscribe();
  });

  it.each<RealtimeChannelStatus>(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])(
    'propagates %s as a disconnect without degrading the engine',
    async (status) => {
      const { driver, fake, reports } = createDriver();
      await driver.initialize();
      const unsubscribe = driver.subscribeToPoll(POLL_ID, () => undefined);
      const [channel] = fake.channels;

      channel?.emitStatus('SUBSCRIBED');
      channel?.emitStatus(status);

      expect(driver.getRealtimeStatus()).toBe(status);
      expect(driver.isRealtimeConnected()).toBe(false);
      expect(driver.getHealth().isRealtimeConnected).toBe(false);

      const latest = reports.at(-1);
      expect(latest?.isRealtimeConnected).toBe(false);
      // A socket drop must never flip the engine: `refreshConnection` treats a
      // non-healthy report as a reason to fall back to the offline engine, and
      // that would route the next ballot into local storage instead of Postgres.
      expect(latest?.status).toBe('healthy');
      expect(latest?.message).toContain(status);
      expect(latest?.message).toContain('polls for updates');
      expect(latest?.engine).toBe('supabase');
      expect(latest?.endpoint).toBe('https://demo-project.supabase.co');

      unsubscribe();
    },
  );

  it('ignores teardown events from an intentionally disposed driver', async () => {
    const { driver, fake, reports } = createDriver();
    driver.subscribeToPoll(POLL_ID, () => undefined);
    const [channel] = fake.channels;

    channel?.emitStatus('SUBSCRIBED');
    const beforeDispose = reports.length;

    await driver.dispose();
    channel?.emitStatus('CLOSED');

    expect(reports).toHaveLength(beforeDispose);
    expect(driver.isRealtimeConnected()).toBe(false);
    expect(fake.removed).toContain(`poll_channel_${POLL_ID}`);
  });

  it('ignores late events from a channel that was released', () => {
    const { driver, fake, reports } = createDriver();
    const unsubscribe = driver.subscribeToPoll(POLL_ID, () => undefined);
    const [channel] = fake.channels;

    channel?.emitStatus('SUBSCRIBED');
    const beforeRelease = reports.length;

    unsubscribe();
    channel?.emitStatus('CHANNEL_ERROR');

    expect(reports).toHaveLength(beforeRelease);
    expect(fake.removed).toContain(`poll_channel_${POLL_ID}`);
  });

  it('shares one socket between listeners and closes it with the last one', async () => {
    const { driver, fake } = createDriver();
    const first = vi.fn();
    const second = vi.fn();

    const unsubscribeFirst = driver.subscribeToPoll(POLL_ID, first);
    const unsubscribeSecond = driver.subscribeToPoll(POLL_ID, second);

    expect(fake.channels).toHaveLength(1);
    fake.channels[0]?.emitStatus('SUBSCRIBED');
    fake.channels[0]?.emitChange('polls', {
      eventType: 'UPDATE',
      table: 'polls',
      new: { id: POLL_ID },
      old: {},
    });

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first.mock.calls[0]?.[0]).toMatchObject({ pollId: POLL_ID, source: 'supabase-realtime' });

    unsubscribeFirst();
    expect(fake.removed).toHaveLength(0);
    unsubscribeSecond();
    expect(fake.removed).toContain(`poll_channel_${POLL_ID}`);
  });

  it('contains a faulty health observer', () => {
    const fake = createFakeClient();
    const driver = new SupabaseDriver({
      client: fake.client,
      endpoint: 'https://demo-project.supabase.co',
      mode: 'supabase-cloud',
      onHealthChange: () => {
        throw new Error('observer exploded');
      },
    });

    const unsubscribe = driver.subscribeToPoll(POLL_ID, () => undefined);
    expect(() => fake.channels[0]?.emitStatus('SUBSCRIBED')).not.toThrow();
    expect(driver.isRealtimeConnected()).toBe(true);
    unsubscribe();
  });

  it('reports status again after being reactivated by the hybrid service', async () => {
    const { driver, fake, reports } = createDriver();
    driver.subscribeToPoll(POLL_ID, () => undefined);
    fake.channels[0]?.emitStatus('SUBSCRIBED');
    await driver.dispose();

    const afterDispose = reports.length;

    // The service reuses the instance when it returns to the live engine, so a
    // fresh subscription on a disposed driver must still be observable.
    await driver.initialize();
    const unsubscribe = driver.subscribeToPoll(POLL_ID, () => undefined);
    const revived = fake.channels.at(-1);
    expect(fake.channels).toHaveLength(2);
    revived?.emitStatus('SUBSCRIBED');

    expect(driver.isRealtimeConnected()).toBe(true);
    expect(reports.length).toBeGreaterThan(afterDispose);
    expect(reports.at(-1)?.isRealtimeConnected).toBe(true);

    unsubscribe();
  });

  it('starts disconnected and unknown before any subscription', () => {
    const { driver } = createDriver();
    expect(driver.getRealtimeStatus()).toBe('UNKNOWN');
    expect(driver.isRealtimeConnected()).toBe(false);
  });
});
