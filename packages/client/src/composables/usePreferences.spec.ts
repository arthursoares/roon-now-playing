/**
 * Test Plan: usePreferences Composable
 *
 * Scenario: Load preferences from URL params
 *   Given URL contains zone and layout params
 *   When loadPreferences is called
 *   Then preferences should match URL params
 *
 * Scenario: Fall back to localStorage
 *   Given no URL params but localStorage has values
 *   When loadPreferences is called
 *   Then preferences should match localStorage values
 *
 * Scenario: Save zone preference
 *   Given a zone is selected
 *   When saveZonePreference is called
 *   Then localStorage should be updated
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from 'vue';
import { usePreferences } from './usePreferences';

describe('usePreferences', () => {
  beforeEach(() => {
    localStorage.clear();
    // Reset URL
    window.history.replaceState({}, '', '/');
  });

  it('should initialize with default layout', () => {
    const { layout } = usePreferences();
    expect(layout.value).toBe('detailed');
  });

  it('should load zone from URL param', () => {
    window.history.replaceState({}, '', '/?zone=Living%20Room');

    const { preferredZone, loadPreferences } = usePreferences();
    loadPreferences();

    expect(preferredZone.value).toBe('Living Room');
  });

  it('should load layout from URL param', () => {
    window.history.replaceState({}, '', '/?layout=minimal');

    const { layout, loadPreferences } = usePreferences();
    loadPreferences();

    expect(layout.value).toBe('minimal');
  });

  it('should fall back to localStorage when no URL params', () => {
    localStorage.setItem('roon-screen-cover:zone', 'Office');
    localStorage.setItem('roon-screen-cover:layout', 'fullscreen');

    const { preferredZone, layout, loadPreferences } = usePreferences();
    loadPreferences();

    expect(preferredZone.value).toBe('Office');
    expect(layout.value).toBe('fullscreen');
  });

  it('should save zone preference to localStorage', () => {
    const { saveZonePreference, preferredZone } = usePreferences();

    saveZonePreference('Kitchen');

    expect(preferredZone.value).toBe('Kitchen');
    expect(localStorage.getItem('roon-screen-cover:zone')).toBe('Kitchen');
  });

  it('should save layout preference to localStorage', () => {
    const { saveLayoutPreference, layout } = usePreferences();

    saveLayoutPreference('minimal');

    expect(layout.value).toBe('minimal');
    expect(localStorage.getItem('roon-screen-cover:layout')).toBe('minimal');
  });

  it('should clear zone preference', () => {
    localStorage.setItem('roon-screen-cover:zone', 'Office');

    const { clearZonePreference, preferredZone, loadPreferences } = usePreferences();
    loadPreferences();

    expect(preferredZone.value).toBe('Office');

    clearZonePreference();

    expect(preferredZone.value).toBeNull();
    expect(localStorage.getItem('roon-screen-cover:zone')).toBeNull();
  });

  it('should ignore invalid layout in URL', () => {
    window.history.replaceState({}, '', '/?layout=invalid');

    const { layout, loadPreferences } = usePreferences();
    loadPreferences();

    expect(layout.value).toBe('detailed'); // Default
  });

  it('should prioritize URL params over localStorage', () => {
    localStorage.setItem('roon-screen-cover:layout', 'fullscreen');
    window.history.replaceState({}, '', '/?layout=minimal');

    const { layout, loadPreferences } = usePreferences();
    loadPreferences();

    expect(layout.value).toBe('minimal');
  });

  // New background type tests
  it('should accept gradient-mesh background from URL', () => {
    window.history.replaceState({}, '', '/?background=gradient-mesh');

    const { background, loadPreferences } = usePreferences();
    loadPreferences();

    expect(background.value).toBe('gradient-mesh');
  });

  it('should accept blur-subtle background from URL', () => {
    window.history.replaceState({}, '', '/?background=blur-subtle');

    const { background, loadPreferences } = usePreferences();
    loadPreferences();

    expect(background.value).toBe('blur-subtle');
  });

  it('should accept duotone background from URL', () => {
    window.history.replaceState({}, '', '/?background=duotone');

    const { background, loadPreferences } = usePreferences();
    loadPreferences();

    expect(background.value).toBe('duotone');
  });

  it('should reject invalid background from URL', () => {
    window.history.replaceState({}, '', '/?background=invalid-type');

    const { background, loadPreferences } = usePreferences();
    loadPreferences();

    expect(background.value).toBe('black'); // Default
  });

  it('should save new background types to localStorage', () => {
    const { saveBackgroundPreference, background } = usePreferences();

    saveBackgroundPreference('gradient-noise');

    expect(background.value).toBe('gradient-noise');
    expect(localStorage.getItem('roon-screen-cover:background')).toBe('gradient-noise');
  });

  describe('visualizer scene', () => {
    const storageKey = 'roon-screen-cover:scene';

    function withPreferences(check: (preferences: ReturnType<typeof usePreferences>) => void): void {
      let preferences!: ReturnType<typeof usePreferences>;
      const app = createApp({
        setup() {
          preferences = usePreferences();
          return () => null;
        },
      });
      app.mount(document.createElement('div'));
      try {
        check(preferences);
      } finally {
        app.unmount();
      }
    }

    it.each([
      ['/?layout=visualizer&scene=halo', 'aurora', 'halo'],
      ['/?layout=visualizer', 'aurora', 'aurora'],
      ['/?layout=visualizer&scene=unknown', 'aurora', 'aurora'],
      ['/?layout=visualizer&scene=unknown', 'invalid', 'echo-bloom'],
    ])('loads the scene from %s with stored value %s', (url, stored, expected) => {
      window.history.replaceState({}, '', url);
      localStorage.setItem(storageKey, stored);

      withPreferences(({ scene }) => expect(scene.value).toBe(expected));
    });

    it('saves a scene locally and reapplies only valid URL overrides', () => {
      withPreferences(({ scene, saveScenePreference, reapplyUrlParams }) => {
        expect(scene.value).toBe('echo-bloom');
        saveScenePreference('vfd-amber');
        expect(scene.value).toBe('vfd-amber');
        expect(localStorage.getItem(storageKey)).toBe('vfd-amber');

        window.history.replaceState({}, '', '/?scene=unknown');
        reapplyUrlParams();
        expect(scene.value).toBe('vfd-amber');

        window.history.replaceState({}, '', '/?scene=kaleidoscope');
        reapplyUrlParams();
        expect(scene.value).toBe('kaleidoscope');
      });
    });

    it.each([
      ['/?renderScale=0.5', '0.75', 0.5],
      ['/?renderScale=1', '0.75', 1],
      ['/?renderScale=0.8', '0.75', 0.75],
      ['/?renderScale=0.8', '0.8', null],
    ])('loads render quality from %s with stored value %s', (url, stored, expected) => {
      window.history.replaceState({}, '', url);
      localStorage.setItem('roon-screen-cover:visualizer-render-scale', stored);

      withPreferences(({ visualizerRenderScale }) => expect(visualizerRenderScale.value).toBe(expected));
    });

    it('applies a URL render scale without storing it', () => {
      const key = 'roon-screen-cover:visualizer-render-scale';
      localStorage.setItem(key, '0.75');
      window.history.replaceState({}, '', '/?renderScale=1');
      withPreferences(({ visualizerRenderScale, reapplyUrlParams }) => {
        expect(visualizerRenderScale.value).toBe(1);
        reapplyUrlParams();
        expect(visualizerRenderScale.value).toBe(1);
        expect(localStorage.getItem(key)).toBe('0.75');
      });

      window.history.replaceState({}, '', '/');
      withPreferences(({ visualizerRenderScale }) => expect(visualizerRenderScale.value).toBe(0.75));
    });

    it('saves and clears a custom render scale', () => {
      const key = 'roon-screen-cover:visualizer-render-scale';
      withPreferences(({ saveVisualizerRenderScalePreference, visualizerRenderScale }) => {
        expect(visualizerRenderScale.value).toBeNull();
        saveVisualizerRenderScalePreference(0.75);
        expect(visualizerRenderScale.value).toBe(0.75);
        expect(localStorage.getItem(key)).toBe('0.75');
        saveVisualizerRenderScalePreference(null);
        expect(visualizerRenderScale.value).toBeNull();
        expect(localStorage.getItem(key)).toBeNull();
      });
    });
  });

  it('should default lockInteractions to false', () => {
    const { lockInteractions } = usePreferences();
    expect(lockInteractions.value).toBe(false);
  });

  it('should load lockInteractions from localStorage', () => {
    localStorage.setItem('roon-screen-cover:lock-interactions', 'true');
    const { lockInteractions, loadPreferences } = usePreferences();
    loadPreferences();
    expect(lockInteractions.value).toBe(true);
  });

  it('should persist lockInteractions when saved', () => {
    const { lockInteractions, saveLockInteractionsPreference } = usePreferences();
    saveLockInteractionsPreference(true);
    expect(lockInteractions.value).toBe(true);
    expect(localStorage.getItem('roon-screen-cover:lock-interactions')).toBe('true');
  });

  it('should clear lockInteractions storage when saved false', () => {
    localStorage.setItem('roon-screen-cover:lock-interactions', 'true');
    const { saveLockInteractionsPreference } = usePreferences();
    saveLockInteractionsPreference(false);
    expect(localStorage.getItem('roon-screen-cover:lock-interactions')).toBeNull();
  });
});
