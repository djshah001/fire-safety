import {
  normalizeSectionBandColor,
  pickHighestContrastTextColor,
} from './contrast.js';

export interface DerivedBrandPalette {
  brandColor: string;
  bandBg: string;
  bandText: '#111827' | '#FFFFFF';
  subBandBg: string;
  totalRowBg: string;
  totalRowBorder: string;
  tableHeaderBg: string;
  tableHeaderText: string;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function toHexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

/**
 * Blend `hex` with pure white (`#FFFFFF`).
 * `weight` is the fraction of `brandColor` (0..1); `(1 - weight)` is `#FFFFFF`.
 */
export function blendWithWhite(hex: string, weight: number): string {
  const normalized = normalizeSectionBandColor(hex);
  const clamped = Math.max(0, Math.min(1, weight));
  const [r, g, b] = parseHexRgb(normalized);
  const mix = (channel: number) => channel * clamped + 255 * (1 - clamped);
  return `#${toHexChannel(mix(r))}${toHexChannel(mix(g))}${toHexChannel(mix(b))}`;
}

export function deriveBrandPalette(
  brandColorInput: string | null | undefined,
): DerivedBrandPalette {
  const brandColor = normalizeSectionBandColor(brandColorInput);
  return {
    brandColor,
    bandBg: brandColor,
    bandText: pickHighestContrastTextColor(brandColor),
    subBandBg: blendWithWhite(brandColor, 0.12),
    totalRowBg: blendWithWhite(brandColor, 0.08),
    totalRowBorder: blendWithWhite(brandColor, 0.35),
    tableHeaderBg: '#E7E9EC',
    tableHeaderText: '#111827',
  };
}
