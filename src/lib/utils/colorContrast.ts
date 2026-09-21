/**
 * High-contrast palette and WCAG contrast math.
 *
 * The dashboard renders chart fills in eight-digit hex accents over near-black
 * surfaces, so every colour decision in the UI layer is derived from the
 * functions below instead of being hardcoded per component.
 */

/** Structural surfaces of the dashboard, as specified by the design system. */
export const SURFACE_TOKENS = {
  obsidian: '#06080F',
  midnight: '#0F131F',
  track: '#1A2035',
  wireframe: '#334155',
  white: '#FFFFFF',
  muted: '#94A3B8',
} as const;

export type SurfaceToken = (typeof SURFACE_TOKENS)[keyof typeof SURFACE_TOKENS];

/**
 * Ordered accent roster. The poll creation wizard assigns these in order so a
 * poll never renders two options with the same fill colour.
 */
export const HIGH_CONTRAST_PALETTE = ['#00F0FF', '#FFB800', '#A855F7', '#00FF88', '#FF2A5F'] as const;

export type HighContrastColor = (typeof HIGH_CONTRAST_PALETTE)[number];

/** Semantic role of each accent, used by legends and status surfaces. */
export const PALETTE_ROLES: Readonly<Record<HighContrastColor, string>> = {
  '#00F0FF': 'Primary candidate',
  '#FFB800': 'Leading indicator',
  '#A855F7': 'Distinct third candidate',
  '#FF2A5F': 'Closed / warning',
  '#00FF88': 'Confirmed / live',
};

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const HEX_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Normalizes `#abc`, `abc` and `#AABBCC` into `#AABBCC`. Returns null when invalid. */
export function normalizeHex(value: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = HEX_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  const digits = match[1];
  const expanded =
    digits.length === 3
      ? digits
          .split('')
          .map((digit) => `${digit}${digit}`)
          .join('')
      : digits;
  return `#${expanded.toUpperCase()}`;
}

/** True when the string is a valid 3 or 6 digit hex colour. */
export function isHexColor(value: string): boolean {
  return normalizeHex(value) !== null;
}

export function hexToRgb(value: string): RgbColor | null {
  const normalized = normalizeHex(value);
  if (!normalized) {
    return null;
  }
  const digits = normalized.slice(1);
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  };
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance. Invalid colours fall back to 0 (black). */
export function relativeLuminance(value: string): number {
  const rgb = hexToRgb(value);
  if (!rgb) {
    return 0;
  }
  return (
    0.2126 * channelToLinear(rgb.r) +
    0.7152 * channelToLinear(rgb.g) +
    0.0722 * channelToLinear(rgb.b)
  );
}

/**
 * WCAG 2.1 contrast ratio between two colours, in the range 1:1 to 21:1.
 * Invalid input returns 1 (the "no contrast" floor) so chart rendering never
 * throws on malformed data.
 */
export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

/** True when the pair satisfies the supplied minimum contrast ratio. */
export function meetsContrast(foreground: string, background: string, minimumRatio: number): boolean {
  return contrastRatio(foreground, background) >= minimumRatio;
}

export interface ReadableForegroundOptions {
  readonly dark?: string;
  readonly light?: string;
  /** Contrast floor the chosen foreground must reach if possible. */
  readonly minimumRatio?: number;
}

/**
 * Picks the darker or lighter text colour that reads best on the given fill.
 * Used for the numeric badge inside the progress bar, where a single choice has
 * to work for cyan, amber, violet, emerald and crimson alike.
 */
export function pickReadableForeground(
  background: string,
  options: ReadableForegroundOptions = {},
): string {
  const dark = options.dark ?? SURFACE_TOKENS.obsidian;
  const light = options.light ?? SURFACE_TOKENS.white;
  const minimumRatio = options.minimumRatio ?? 4.5;

  const darkRatio = contrastRatio(dark, background);
  const lightRatio = contrastRatio(light, background);

  // Prefer the first candidate that clears the floor; otherwise keep the best
  // available ratio so the badge stays legible even on mid-tone fills.
  const darkClearsFloor = darkRatio >= minimumRatio;
  const lightClearsFloor = lightRatio >= minimumRatio;

  if (darkClearsFloor !== lightClearsFloor) {
    return darkClearsFloor ? dark : light;
  }
  return darkRatio >= lightRatio ? dark : light;
}

/** Cycles through the accent roster; options beyond the roster wrap around. */
export function nextPaletteColor(index: number): HighContrastColor {
  const safeIndex = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
  return HIGH_CONTRAST_PALETTE[safeIndex % HIGH_CONTRAST_PALETTE.length];
}

/** Builds an `rgba()` string from a hex colour plus alpha, for borders and glows. */
export function toRgbaString(value: string, alpha: number): string {
  const rgb = hexToRgb(value);
  const safeAlpha = Number.isFinite(alpha) ? Math.min(Math.max(alpha, 0), 1) : 1;
  if (!rgb) {
    return `rgba(255, 255, 255, ${safeAlpha})`;
  }
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${safeAlpha})`;
}

/**
 * Guarantees an option colour token is renderable: any invalid token is
 * replaced by the palette entry at the supplied fallback index.
 */
export function ensureColorToken(value: string, fallbackIndex: number = 0): string {
  return normalizeHex(value) ?? nextPaletteColor(fallbackIndex);
}
