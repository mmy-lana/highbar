/**
 * Deterministic, login-free voter fingerprinting.
 *
 * A per-browser UUID (persisted in local storage) is combined with stable
 * device attributes and hashed with SHA-256. The hash is what both storage
 * engines use for ballot de-duplication, so a voter never has to create an
 * account and never sees the raw device attributes leave the browser.
 *
 * When `crypto.subtle` is unavailable (insecure origin, older runtime) the
 * module degrades to a deterministic 64-hex FNV-1a digest built from the same
 * entropy payload, keeping behaviour identical across environments.
 */

import type { VoterIdentity } from '../../types';
import { createUuid } from './id';
import { createSafeStorage, type KVStorage } from './safeStorage';

export const CLIENT_UUID_STORAGE_KEY = '__poll_client_uuid';
export const FINGERPRINT_HEX_LENGTH = 64;

const FALLBACK_SALT = 'highbar-fingerprint-v1';

interface EntropyPayload {
  readonly uuid: string;
  readonly userAgent: string;
  readonly language: string;
  readonly languages: string;
  readonly screenResolution: string;
  readonly timezone: string;
  readonly hardwareConcurrency: number;
  readonly devicePixelRatio: number;
}

let cachedIdentity: Promise<VoterIdentity> | null = null;
let sharedStorage: KVStorage | null = null;

function getStorage(): KVStorage {
  if (!sharedStorage) {
    sharedStorage = createSafeStorage();
  }
  return sharedStorage;
}

/** Reads (or lazily creates and persists) the stable per-browser client UUID. */
export function resolveClientUuid(): string {
  const storage = getStorage();
  const existing = storage.getItem(CLIENT_UUID_STORAGE_KEY);
  if (existing && existing.trim() !== '') {
    return existing;
  }
  const created = createUuid();
  storage.setItem(CLIENT_UUID_STORAGE_KEY, created);
  return created;
}

interface ParsedUserAgent {
  readonly platform: string;
  readonly browser: string;
  readonly version: string;
}

/**
 * Minimal user-agent parser: enough to render a human readable device summary
 * without pulling in a heavyweight detection dependency.
 */
export function parseUserAgent(userAgent: string): ParsedUserAgent {
  const browserMatchers: readonly { readonly name: string; readonly pattern: RegExp }[] = [
    { name: 'Edge', pattern: /Edg\/([\d.]+)/ },
    { name: 'Opera', pattern: /OPR\/([\d.]+)/ },
    { name: 'Samsung Internet', pattern: /SamsungBrowser\/([\d.]+)/ },
    { name: 'Firefox', pattern: /Firefox\/([\d.]+)/ },
    { name: 'Chrome', pattern: /Chrome\/([\d.]+)/ },
    { name: 'Safari', pattern: /Version\/([\d.]+).*Safari/ },
  ];

  const platformMatchers: readonly { readonly name: string; readonly pattern: RegExp }[] = [
    { name: 'iOS', pattern: /iPhone|iPad|iPod/ },
    { name: 'Android', pattern: /Android/ },
    { name: 'macOS', pattern: /Macintosh|Mac OS X/ },
    { name: 'Windows', pattern: /Windows/ },
    { name: 'Linux', pattern: /Linux|X11/ },
  ];

  const browserMatch = browserMatchers
    .map((matcher) => ({ matcher, result: matcher.pattern.exec(userAgent) }))
    .find((candidate) => candidate.result !== null);

  const platformMatch = platformMatchers.find((matcher) => matcher.pattern.test(userAgent));

  return {
    platform: platformMatch ? platformMatch.name : 'Unknown platform',
    browser: browserMatch ? browserMatch.matcher.name : 'Unknown browser',
    version: browserMatch?.result?.[1] ?? 'unknown',
  };
}

function readScreenResolution(): string {
  const screenRef = (globalThis as { screen?: Screen }).screen;
  if (!screenRef) {
    return 'unknown';
  }
  const width = Number(screenRef.width) || 0;
  const height = Number(screenRef.height) || 0;
  const colorDepth = Number(screenRef.colorDepth) || 0;
  return `${width}x${height}x${colorDepth}`;
}

function readNavigator(): Navigator | null {
  return (globalThis as { navigator?: Navigator }).navigator ?? null;
}

/** Human readable device label shown in the offline diagnostics footer. */
export function describeDeviceSummary(): string {
  const nav = readNavigator();
  const parsed = parseUserAgent(nav?.userAgent ?? '');
  const resolution = readScreenResolution();
  const resolutionLabel = resolution === 'unknown' ? 'unknown viewport' : resolution;
  return `${parsed.platform} · ${parsed.browser} ${parsed.version} · ${resolutionLabel}`;
}

function buildEntropyPayload(clientUuid: string): EntropyPayload {
  const nav = readNavigator();
  const languages = Array.isArray(nav?.languages) ? nav.languages.join(',') : '';
  return {
    uuid: clientUuid,
    userAgent: nav?.userAgent ?? 'unknown-agent',
    language: nav?.language ?? 'unknown-language',
    languages,
    screenResolution: readScreenResolution(),
    timezone: resolveTimezone(),
    hardwareConcurrency: Number(nav?.hardwareConcurrency) || 4,
    devicePixelRatio: Number((globalThis as { devicePixelRatio?: number }).devicePixelRatio) || 1,
  };
}

function resolveTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function fnv1a32(value: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic 64 hex character digest used when `crypto.subtle` is missing.
 * Eight independently seeded FNV-1a passes keep the same fingerprint length and
 * the same avalanche properties across every supported runtime.
 */
export function fallbackDigestHex(input: string): string {
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0x7feb352d];
  return seeds
    .map((seed, index) => fnv1a32(`${FALLBACK_SALT}:${index}:${input}`, seed).toString(16).padStart(8, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string | null> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function' || typeof TextEncoder === 'undefined') {
    return null;
  }
  try {
    const encoded = new TextEncoder().encode(input);
    const digest = await subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Insecure origins expose `subtle` but reject the call; use the fallback.
    return null;
  }
}

/** Hashes an arbitrary entropy string with the strongest digest available. */
export async function digestEntropy(input: string): Promise<string> {
  const digest = await sha256Hex(input);
  return digest ?? fallbackDigestHex(input);
}

/** Resolves the full voter identity (fingerprint + device summary) once per session. */
export function getVoterIdentity(): Promise<VoterIdentity> {
  if (!cachedIdentity) {
    cachedIdentity = (async (): Promise<VoterIdentity> => {
      const clientUuid = resolveClientUuid();
      const payload = buildEntropyPayload(clientUuid);
      const fingerprint = await digestEntropy(JSON.stringify(payload));
      return {
        fingerprint,
        clientUuid,
        deviceSummary: describeDeviceSummary(),
      };
    })();
  }
  return cachedIdentity;
}

/**
 * Convenience accessor used by the storage engines: resolves only the hash.
 * The result is memoized, so repeated calls are effectively free.
 */
export async function generateVoterFingerprint(): Promise<string> {
  const identity = await getVoterIdentity();
  return identity.fingerprint;
}

/**
 * Clears the memoized identity. Used by tests and by the "reset local device
 * identity" developer action exposed in the storage mode indicator.
 */
export function resetVoterIdentityCache(): void {
  cachedIdentity = null;
}

/** Clears the memoized identity and the persisted UUID, forcing a new device id. */
export function resetVoterIdentity(): void {
  cachedIdentity = null;
  getStorage().removeItem(CLIENT_UUID_STORAGE_KEY);
  sharedStorage = null;
}

/** Injects an isolated key/value store (tests and embedded surfaces). */
export function configureFingerprintStorage(storage: KVStorage | null): void {
  sharedStorage = storage;
  cachedIdentity = null;
}
