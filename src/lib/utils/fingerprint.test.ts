import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLIENT_UUID_STORAGE_KEY,
  configureFingerprintStorage,
  describeDeviceSummary,
  digestEntropy,
  fallbackDigestHex,
  generateVoterFingerprint,
  getVoterIdentity,
  parseUserAgent,
  resetVoterIdentity,
  resolveClientUuid,
} from './fingerprint';
import { createMemoryStorage } from './safeStorage';
import { createStorageStub, installLocalStorage, type InstalledGlobal } from '../../test/browserEnv';

const HEX_64 = /^[0-9a-f]{64}$/;

let localStorageHandle: InstalledGlobal<Storage> | null = null;

beforeEach(() => {
  localStorageHandle = installLocalStorage(createStorageStub());
  configureFingerprintStorage(null);
  resetVoterIdentity();
});

afterEach(() => {
  localStorageHandle?.restore();
  localStorageHandle = null;
  configureFingerprintStorage(null);
  resetVoterIdentity();
});

describe('resolveClientUuid', () => {
  it('persists a stable UUID in the browser store', () => {
    const first = resolveClientUuid();
    const second = resolveClientUuid();
    expect(first).toBe(second);
    expect(localStorageHandle?.value.getItem(CLIENT_UUID_STORAGE_KEY)).toBe(first);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it('issues a new UUID after a reset', () => {
    const first = resolveClientUuid();
    resetVoterIdentity();
    const second = resolveClientUuid();
    expect(second).not.toBe(first);
  });
});

describe('generateVoterFingerprint', () => {
  it('produces a stable 64 character hex digest', async () => {
    const first = await generateVoterFingerprint();
    const second = await generateVoterFingerprint();
    expect(first).toMatch(HEX_64);
    expect(first).toBe(second);
  });

  it('changes when the browser identity changes', async () => {
    const first = await generateVoterFingerprint();
    resetVoterIdentity();
    const second = await generateVoterFingerprint();
    expect(second).not.toBe(first);
  });

  it('falls back to the deterministic digest when crypto.subtle is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const stubCrypto = {
      randomUUID: () => '11111111-2222-4333-8444-555555555555',
      getRandomValues: <T extends ArrayBufferView>(array: T): T => array,
    };
    Object.defineProperty(globalThis, 'crypto', { value: stubCrypto, configurable: true, writable: true });

    try {
      resetVoterIdentity();
      const fingerprint = await generateVoterFingerprint();
      expect(fingerprint).toMatch(HEX_64);
      expect(fingerprint).toBe(await generateVoterFingerprint());
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'crypto', descriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'crypto');
      }
      resetVoterIdentity();
    }

    const withSubtle = await generateVoterFingerprint();
    expect(withSubtle).toMatch(HEX_64);
  });

  it('isolates identities per injected store', async () => {
    configureFingerprintStorage(createMemoryStorage());
    const first = await generateVoterFingerprint();
    configureFingerprintStorage(createMemoryStorage());
    const second = await generateVoterFingerprint();
    expect(first).not.toBe(second);
  });
});

describe('digestEntropy', () => {
  it('is deterministic for identical input', async () => {
    const first = await digestEntropy('highbar');
    const second = await digestEntropy('highbar');
    expect(first).toBe(second);
    expect(first).toMatch(HEX_64);
  });

  it('differs for different input', async () => {
    expect(await digestEntropy('highbar')).not.toBe(await digestEntropy('highbar '));
  });

  it('always returns the fixed 64 hex character width in fallback mode', () => {
    expect(fallbackDigestHex('')).toMatch(HEX_64);
    expect(fallbackDigestHex('a')).not.toBe(fallbackDigestHex('b'));
  });
});

describe('device description', () => {
  it('parses the major browser and platform families', () => {
    expect(
      parseUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
      ),
    ).toEqual({ platform: 'macOS', browser: 'Chrome', version: '121.0.0.0' });

    expect(
      parseUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ platform: 'iOS', browser: 'Safari', version: '17.0' });

    expect(
      parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101 Firefox/122.0'),
    ).toEqual({ platform: 'Windows', browser: 'Firefox', version: '122.0' });

    expect(
      parseUserAgent(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Edg/120.0.0.0',
      ),
    ).toEqual({ platform: 'Android', browser: 'Edge', version: '120.0.0.0' });

    expect(parseUserAgent('')).toEqual({ platform: 'Unknown platform', browser: 'Unknown browser', version: 'unknown' });
  });

  it('builds a non-empty summary for the running runtime', () => {
    const summary = describeDeviceSummary();
    expect(summary.length).toBeGreaterThan(0);
    expect(summary).toContain('·');
  });

  it('exposes the full identity contract', async () => {
    const identity = await getVoterIdentity();
    expect(identity.fingerprint).toMatch(HEX_64);
    expect(identity.clientUuid).toBe(resolveClientUuid());
    expect(identity.deviceSummary.length).toBeGreaterThan(0);
  });
});
