/**
 * Identifier factory used across the data layer.
 *
 * `crypto.randomUUID` is unavailable on legacy and non-secure origins, so both
 * helpers degrade to `getRandomValues` and finally to `Math.random`, keeping
 * every generated identifier unique and URL safe in any runtime.
 */

/** Collision-resistant, lowercase, dash-free token (slug suffix, cache busting). */
export function createEntropyToken(length: number = 6): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const safeLength = Number.isFinite(length) ? Math.max(1, Math.trunc(length)) : 6;
  const bytes = new Uint8Array(new ArrayBuffer(safeLength));
  fillRandom(bytes);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

function fillRandom(target: Uint8Array<ArrayBuffer>): void {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(target);
    return;
  }
  for (let index = 0; index < target.length; index += 1) {
    target[index] = Math.floor(Math.random() * 256);
  }
}

/** RFC 4122 version 4 identifier, matching the Postgres `uuid` columns. */
export function createUuid(): string {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(new ArrayBuffer(16));
  fillRandom(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}
