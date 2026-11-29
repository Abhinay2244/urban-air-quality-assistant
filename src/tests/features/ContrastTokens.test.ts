import { describe, expect, it } from 'vitest';
import { AQI_VISUAL_TOKENS } from '../../constants/uiTheme.ts';
import { AqiCategoryId } from '@shared/types/index.ts';

const parseHex = (hex: string): [number, number, number] => {
  const c = hex.replace('#', '');
  return [
    Number.parseInt(c.slice(0, 2), 16),
    Number.parseInt(c.slice(2, 4), 16),
    Number.parseInt(c.slice(4, 6), 16),
  ];
};

function blendOver(fgHex: string, bgHex: string, alpha: number): string {
  const [fr, fg, fb] = parseHex(fgHex);
  const [br, bg, bb] = parseHex(bgHex);
  const hex = (n: number): string => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(fr * alpha + br * (1 - alpha))}${hex(fg * alpha + bg * (1 - alpha))}${hex(fb * alpha + bb * (1 - alpha))}`;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const S900 = '#0f172a';
const WHT = '#ffffff';

const TEXT_PAIRS: readonly [string, string, string, string, string][] = [
  ['GOOD badge', '#064e3b', '#ecfdf5', '#a7f3d0', blendOver('#022c22', S900, 0.7)],
  ['MODERATE badge', '#365314', '#f7fee7', '#d9f99d', blendOver('#1a2e05', S900, 0.7)],
  ['USG badge', '#78350f', '#fffbeb', '#fde68a', blendOver('#451a03', S900, 0.7)],
  ['UNHEALTHY badge', '#7c2d12', '#fff7ed', '#fed7aa', blendOver('#431407', S900, 0.7)],
  ['VERY_UNHEALTHY badge', '#7f1d1d', '#fef2f2', '#fecaca', blendOver('#450a0a', S900, 0.7)],
  ['HAZARDOUS badge', '#fff1f2', '#881337', '#fecdd3', '#4c0519'],
  ['Primary CTA', WHT, '#0f766e', '#020617', '#2dd4bf'],
  ['Error banner', '#450a0a', '#fef2f2', '#fee2e2', blendOver('#450a0a', S900, 0.5)],
];

const GAUGE_SURFACES: Record<AqiCategoryId, [string, string]> = {
  [AqiCategoryId.GOOD]: [blendOver('#ecfdf5', WHT, 0.7), blendOver('#022c22', S900, 0.3)],
  [AqiCategoryId.MODERATE]: [blendOver('#f7fee7', WHT, 0.7), blendOver('#1a2e05', S900, 0.3)],
  [AqiCategoryId.UNHEALTHY_SENSITIVE]: [
    blendOver('#fffbeb', WHT, 0.7),
    blendOver('#451a03', S900, 0.3),
  ],
  [AqiCategoryId.UNHEALTHY]: [blendOver('#fff7ed', WHT, 0.7), blendOver('#431407', S900, 0.3)],
  [AqiCategoryId.VERY_UNHEALTHY]: [blendOver('#fef2f2', WHT, 0.7), blendOver('#450a0a', S900, 0.3)],
  [AqiCategoryId.HAZARDOUS]: [blendOver('#fff1f2', WHT, 0.8), blendOver('#4c0519', S900, 0.4)],
};

describe('WCAG 2.2 AA contrast ratio verification for light and dark UI tokens', () => {
  it('enforces >= 4.5:1 text contrast for all severity badges, primary CTA, and error banners', () => {
    for (const [, lFg, lBg, dFg, dBg] of TEXT_PAIRS) {
      expect(contrastRatio(lFg, lBg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(dFg, dBg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('enforces >= 3.0:1 graphical contrast for AQI gauge strokes and focus rings', () => {
    for (const cat of Object.values(AqiCategoryId)) {
      const stroke = AQI_VISUAL_TOKENS[cat].strokeHex;
      const [lightSurface, darkSurface] = GAUGE_SURFACES[cat];
      expect(contrastRatio(stroke, lightSurface)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(stroke, darkSurface)).toBeGreaterThanOrEqual(3);
    }
    expect(contrastRatio('#0f766e', '#f8fafc')).toBeGreaterThanOrEqual(3);
    expect(contrastRatio('#2dd4bf', '#020617')).toBeGreaterThanOrEqual(3);
  });
});
