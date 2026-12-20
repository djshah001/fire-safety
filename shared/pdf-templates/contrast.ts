const HEX_6_RE = /^#[0-9A-Fa-f]{6}$/;

function parseHexChannels(hex: string): [number, number, number] {
  const clean = HEX_6_RE.test(hex.trim()) ? hex.trim().slice(1) : 'E67E22';
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
}

function linearizeChannel(channel: number): number {
  return channel <= 0.03928
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

/** Computes exact WCAG 2.1 relative luminance for a 6-digit hex color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexChannels(hex);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/** Computes exact WCAG 2.1 contrast ratio between two 6-digit hex colors (range 1..21). */
export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Selects `#111827` or `#FFFFFF` based on whichever gives the strictly higher
 * WCAG 2.1 contrast ratio against `backgroundHex`.
 */
export function pickHighestContrastTextColor(backgroundHex: string): '#111827' | '#FFFFFF' {
  const darkRatio = contrastRatio(backgroundHex, '#111827');
  const lightRatio = contrastRatio(backgroundHex, '#FFFFFF');
  return darkRatio >= lightRatio ? '#111827' : '#FFFFFF';
}

export function normalizeSectionBandColor(
  value: string | null | undefined,
  fallback = '#8B1E1E',
): string {
  const trimmed = (value ?? '').trim();
  return HEX_6_RE.test(trimmed) ? trimmed.toUpperCase() : fallback.toUpperCase();
}
