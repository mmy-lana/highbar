import { describe, expect, it } from 'vitest';
import {
  HIGH_CONTRAST_PALETTE,
  PALETTE_ROLES,
  SURFACE_TOKENS,
  contrastRatio,
  ensureColorToken,
  hexToRgb,
  isHexColor,
  meetsContrast,
  nextPaletteColor,
  normalizeHex,
  pickReadableForeground,
  relativeLuminance,
  toRgbaString,
} from './colorContrast';

describe('hex parsing', () => {
  it('normalizes short, long and prefix-less hex values', () => {
    expect(normalizeHex('#abc')).toBe('#AABBCC');
    expect(normalizeHex('00f0ff')).toBe('#00F0FF');
    expect(normalizeHex('  #00F0FF  ')).toBe('#00F0FF');
  });

  it('rejects malformed colours', () => {
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('not-a-colour')).toBeNull();
    expect(normalizeHex('')).toBeNull();
    expect(isHexColor('#00F0FF')).toBe(true);
    expect(isHexColor('rgb(0,240,255)')).toBe(false);
  });

  it('converts hex to rgb channels', () => {
    expect(hexToRgb('#00F0FF')).toEqual({ r: 0, g: 240, b: 255 });
    expect(hexToRgb('#FFFFFF')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hexToRgb('nope')).toBeNull();
  });
});

describe('WCAG contrast math', () => {
  it('computes relative luminance at the extremes', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 6);
    expect(relativeLuminance('#06080F')).toBeLessThan(0.01);
    expect(relativeLuminance('invalid')).toBe(0);
  });

  it('returns the maximum 21:1 ratio for black on white', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
    expect(contrastRatio('#00F0FF', '#00F0FF')).toBeCloseTo(1, 6);
  });

  it('falls back to the contrast floor for invalid input instead of throwing', () => {
    // An unparseable colour resolves to black, so the ratio stays at the 1:1 floor.
    expect(contrastRatio('not-a-colour', '#06080F')).toBeLessThan(1.1);
    expect(contrastRatio('#00F0FF', 'nope')).toBeCloseTo(14.91, 1);
  });

  it('certifies every palette accent against the obsidian canvas', () => {
    HIGH_CONTRAST_PALETTE.forEach((color) => {
      const ratio = contrastRatio(color, SURFACE_TOKENS.obsidian);
      // The design system guarantees at least 4.5:1 for interactive graphics.
      expect(ratio).toBeGreaterThanOrEqual(4.5);
      expect(meetsContrast(color, SURFACE_TOKENS.obsidian, 4.5)).toBe(true);
      expect(PALETTE_ROLES[color].length).toBeGreaterThan(0);
    });
  });

  it('certifies the structural and typographic tokens from the palette manifest', () => {
    // Muted Silver must clear WCAG AAA (7:1) for secondary text.
    expect(contrastRatio(SURFACE_TOKENS.muted, SURFACE_TOKENS.obsidian)).toBeGreaterThanOrEqual(7);
    // Crisp White is the headline colour.
    expect(contrastRatio(SURFACE_TOKENS.white, SURFACE_TOKENS.obsidian)).toBeGreaterThanOrEqual(18);
    // Wireframe Slate is a decorative structural border, not text. Measured at
    // ~1.93:1 against the canvas: it separates surfaces visually but does not
    // meet the 3:1 non-text threshold, so no information is encoded by it alone.
    expect(contrastRatio(SURFACE_TOKENS.wireframe, SURFACE_TOKENS.obsidian)).toBeGreaterThan(1.5);
    // The elevated card surface must be distinguishable from the canvas.
    expect(contrastRatio(SURFACE_TOKENS.midnight, SURFACE_TOKENS.obsidian)).toBeGreaterThan(1);
  });

  it('picks the higher-contrast foreground for a given fill', () => {
    HIGH_CONTRAST_PALETTE.forEach((color) => {
      const chosen = pickReadableForeground(color);
      const alternative = chosen === SURFACE_TOKENS.obsidian ? SURFACE_TOKENS.white : SURFACE_TOKENS.obsidian;
      expect(contrastRatio(chosen, color)).toBeGreaterThanOrEqual(contrastRatio(alternative, color));
    });
    expect(pickReadableForeground('#00F0FF')).toBe(SURFACE_TOKENS.obsidian);
  });
});

describe('palette helpers', () => {
  it('cycles through the accent roster and wraps around', () => {
    expect(nextPaletteColor(0)).toBe(HIGH_CONTRAST_PALETTE[0]);
    expect(nextPaletteColor(HIGH_CONTRAST_PALETTE.length)).toBe(HIGH_CONTRAST_PALETTE[0]);
    expect(nextPaletteColor(HIGH_CONTRAST_PALETTE.length + 2)).toBe(HIGH_CONTRAST_PALETTE[2]);
    expect(nextPaletteColor(Number.NaN)).toBe(HIGH_CONTRAST_PALETTE[0]);
    expect(nextPaletteColor(-3)).toBe(HIGH_CONTRAST_PALETTE[3]);
  });

  it('replaces invalid colour tokens with the palette entry for the index', () => {
    expect(ensureColorToken('#00FF88', 0)).toBe('#00FF88');
    expect(ensureColorToken('chartreuse', 1)).toBe(HIGH_CONTRAST_PALETTE[1]);
    expect(ensureColorToken('', 2)).toBe(HIGH_CONTRAST_PALETTE[2]);
  });

  it('builds rgba strings with clamped alpha', () => {
    expect(toRgbaString('#00F0FF', 0.5)).toBe('rgba(0, 240, 255, 0.5)');
    expect(toRgbaString('#00F0FF', 5)).toBe('rgba(0, 240, 255, 1)');
    expect(toRgbaString('not-a-colour', 1)).toBe('rgba(255, 255, 255, 1)');
  });
});
