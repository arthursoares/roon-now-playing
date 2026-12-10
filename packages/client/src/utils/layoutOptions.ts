import { BACKGROUNDS, BACKGROUND_CONFIG, type BackgroundType, type LayoutType } from '@roon-screen-cover/shared';
import { isDynamicBackground } from './backgrounds';

export const LAYOUT_DESCRIPTIONS: Record<LayoutType, string> = {
  detailed: 'Artwork beside full track details and progress.',
  minimal: 'Full-bleed artwork with just the title, artist, and a progress line.',
  fullscreen: 'Fits the entire cover on screen without text.',
  ambient: 'Large artwork and track details designed to be read from across the room.',
  cover: 'Frames the cover with extra breathing room, a shadow, and crossfades.',
  'facts-columns': 'Shows facts alongside artwork and track details.',
  'facts-overlay': 'Shows facts over full-screen artwork.',
  'facts-carousel': 'Rotates large facts over blurred artwork with a small now-playing card.',
  basic: 'Artwork and track details for older browsers.',
  'album-wall': 'Highlights the current album beside recent covers.',
  'album-gallery': 'Fills the screen with a covers-only mosaic of recent albums.',
  boxset: 'Detailed, with the playing disc\'s own cover and the box set\'s under the details, plus the track\'s format and source.',
  vu: 'Stereo needle meters with a compact now-playing strip.',
  spectrum: '24-band spectrum analyzer with a compact now-playing strip.',
  visualizer: 'Audio-reactive scenes built around the album cover; needs the audio meter helper.',
};

const BASIC_BACKGROUNDS = ['black', 'white', 'dominant'] as const;
const MINIMAL_BACKGROUNDS: readonly BackgroundType[] = ['black', ...BACKGROUNDS.filter(isDynamicBackground)];
const NO_BACKGROUNDS: readonly BackgroundType[] = [];

export function getLayoutDisplayName(layout: LayoutType): string {
  if (layout === 'vu') return 'VU';
  if (layout === 'boxset') return 'Box Set';
  return layout.charAt(0).toUpperCase() + layout.slice(1).replace(/-/g, ' ');
}

export function getBackgroundOptions(layout: LayoutType): readonly BackgroundType[] {
  switch (layout) {
    case 'basic': return BASIC_BACKGROUNDS;
    case 'minimal': return MINIMAL_BACKGROUNDS;
    case 'facts-overlay':
    case 'facts-carousel':
    case 'album-gallery': return NO_BACKGROUNDS;
    default: return BACKGROUNDS;
  }
}

// Use only for rendering/selection, never to rewrite the screen's saved preference.
export function getEffectiveBackground(layout: LayoutType, background: BackgroundType): BackgroundType {
  return getBackgroundOptions(layout).includes(background) ? background : 'black';
}

export function getBackgroundDisplayName(layout: LayoutType, background: BackgroundType): string {
  return layout === 'minimal' && background === 'black'
    ? 'Full artwork'
    : BACKGROUND_CONFIG[background]?.displayName ?? background;
}

export function getBackgroundHint(layout: LayoutType, background: BackgroundType): string | undefined {
  if (layout === 'facts-overlay') return 'Facts Overlay uses full-screen artwork.';
  if (layout === 'facts-carousel') return 'Facts Carousel uses blurred artwork.';
  if (layout === 'album-gallery') return 'Album Gallery uses a fixed backdrop behind the covers.';

  if (getEffectiveBackground(layout, background) !== background) {
    const saved = getBackgroundDisplayName(layout, background);
    const effective = getBackgroundDisplayName(layout, 'black');
    return `Showing ${effective}. Your ${saved} setting is kept for layouts that support it.`;
  }
  if (layout === 'basic') return 'Basic supports only solid colors for older browsers.';
  if (layout === 'minimal') return 'Effects replace the full-screen cover; the track overlay stays.';
}
