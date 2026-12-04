import { BACKGROUNDS, LAYOUTS, type BackgroundType } from '@roon-screen-cover/shared';
import { describe, expect, it } from 'vitest';
import { DYNAMIC_BACKGROUND_TYPES } from './backgrounds';
import {
  getBackgroundDisplayName,
  getBackgroundHint,
  getBackgroundOptions,
  getEffectiveBackground,
  LAYOUT_DESCRIPTIONS,
} from './layoutOptions';

describe('layout background policies', () => {
  it('keeps Basic limited to legacy-safe solids and falls back to black', () => {
    expect(getBackgroundOptions('basic')).toEqual(['black', 'white', 'dominant']);
    expect(getEffectiveBackground('basic', 'white')).toBe('white');
    expect(getEffectiveBackground('basic', 'blur-heavy')).toBe('black');
    expect(getBackgroundHint('basic', 'blur-heavy')).toContain('Heavy Blur');
  });

  it('offers classic artwork and every working effect for Minimal', () => {
    expect(new Set(getBackgroundOptions('minimal'))).toEqual(new Set(['black', ...DYNAMIC_BACKGROUND_TYPES]));
    expect(getEffectiveBackground('minimal', 'white')).toBe('black');
    expect(getBackgroundDisplayName('minimal', 'black')).toBe('Full artwork');
    expect(getEffectiveBackground('minimal', 'gradient-mesh')).toBe('gradient-mesh');
  });

  it('can explain a fallback for an unrecognized background reported by another client', () => {
    const unknown = 'future-effect' as BackgroundType;
    expect(getEffectiveBackground('detailed', unknown)).toBe('black');
    expect(getBackgroundHint('detailed', unknown)).toContain('Showing Black.');
  });

  it('describes each layout and only hides the picker for fixed backgrounds', () => {
    const fixed = ['facts-overlay', 'facts-carousel', 'album-gallery'];
    for (const layout of LAYOUTS) {
      expect(LAYOUT_DESCRIPTIONS[layout]).not.toBe('');
      if (fixed.includes(layout)) {
        expect(getBackgroundOptions(layout)).toEqual([]);
        expect(getBackgroundHint(layout, 'white')).toBeTruthy();
      } else if (layout !== 'basic' && layout !== 'minimal') {
        expect(getBackgroundOptions(layout)).toEqual(BACKGROUNDS);
        expect(getEffectiveBackground(layout, 'white')).toBe('white');
      }
    }
  });
});
