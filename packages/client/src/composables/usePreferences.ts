import { ref, watch, onMounted } from 'vue';
import {
  LAYOUTS, FONTS, BACKGROUNDS, DEFAULT_VISUALIZER_SCENE, isVisualizerScene,
  VISUALIZER_RENDER_SCALES, isVisualizerRenderScale,
  type LayoutType, type FontType, type BackgroundType, type VisualizerScene, type VisualizerRenderScale,
} from '@roon-screen-cover/shared';

const STORAGE_KEY_ZONE = 'roon-screen-cover:zone';
const STORAGE_KEY_LAYOUT = 'roon-screen-cover:layout';
const STORAGE_KEY_FONT = 'roon-screen-cover:font';
const STORAGE_KEY_BACKGROUND = 'roon-screen-cover:background';
const STORAGE_KEY_SCENE = 'roon-screen-cover:scene';
const STORAGE_KEY_RENDER_SCALE = 'roon-screen-cover:visualizer-render-scale';
const STORAGE_KEY_ENABLED_LAYOUTS = 'roon-screen-cover:enabled-layouts';
const STORAGE_KEY_LOCK_INTERACTIONS = 'roon-screen-cover:lock-interactions';

function isValidLayout(value: string | null): value is LayoutType {
  return value !== null && (LAYOUTS as readonly string[]).includes(value);
}

function isValidFont(value: string | null): value is FontType {
  return value !== null && (FONTS as readonly string[]).includes(value);
}

function isValidBackground(value: string | null): value is BackgroundType {
  return value !== null && (BACKGROUNDS as readonly string[]).includes(value);
}

function isValidEnabledLayouts(value: string | null): LayoutType[] | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const valid = parsed.filter((l: string) => (LAYOUTS as readonly string[]).includes(l)) as LayoutType[];
    return valid.length > 0 ? valid : null;
  } catch {
    return null;
  }
}

function parseRenderScale(value: string | null): VisualizerRenderScale | undefined {
  return VISUALIZER_RENDER_SCALES.find((scale) => String(scale) === value);
}

export function usePreferences() {
  const preferredZone = ref<string | null>(null);
  const layout = ref<LayoutType>('detailed');
  const font = ref<FontType>('system');
  const background = ref<BackgroundType>('black');
  const scene = ref<VisualizerScene>(DEFAULT_VISUALIZER_SCENE);
  const visualizerRenderScale = ref<VisualizerRenderScale | null>(null);
  const enabledLayouts = ref<LayoutType[] | null>(null);
  const lockInteractions = ref<boolean>(false);

  function getUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const zoneParam = params.get('zone');
    const layoutParam = params.get('layout') as LayoutType | null;
    const fontParam = params.get('font') as FontType | null;
    const backgroundParam = params.get('background') as BackgroundType | null;
    const sceneParam = params.get('scene');

    return {
      zone: zoneParam,
      layout: isValidLayout(layoutParam) ? layoutParam : null,
      font: isValidFont(fontParam) ? fontParam : null,
      background: isValidBackground(backgroundParam) ? backgroundParam : null,
      scene: isVisualizerScene(sceneParam) ? sceneParam : null,
      renderScale: parseRenderScale(params.get('renderScale')),
    };
  }

  function loadPreferences(): void {
    const urlParams = getUrlParams();

    // Zone: URL param > localStorage
    if (urlParams.zone) {
      preferredZone.value = urlParams.zone;
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_ZONE);
      if (stored) {
        preferredZone.value = stored;
      }
    }

    // Layout: URL param > localStorage > default
    if (urlParams.layout) {
      layout.value = urlParams.layout;
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_LAYOUT);
      if (isValidLayout(stored)) {
        layout.value = stored;
      }
    }

    // Font: URL param > localStorage > default
    if (urlParams.font) {
      font.value = urlParams.font;
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_FONT);
      if (isValidFont(stored)) {
        font.value = stored;
      }
    }

    // Background: URL param > localStorage > default
    if (urlParams.background) {
      background.value = urlParams.background;
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_BACKGROUND);
      if (isValidBackground(stored)) {
        background.value = stored;
      }
    }

    // Scene: URL param > localStorage > default
    if (urlParams.scene) {
      scene.value = urlParams.scene;
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_SCENE);
      scene.value = isVisualizerScene(stored) ? stored : DEFAULT_VISUALIZER_SCENE;
    }

    // Like the other URL overrides, ?renderScale= applies to this page only and is never stored.
    if (urlParams.renderScale !== undefined) {
      visualizerRenderScale.value = urlParams.renderScale;
    } else {
      visualizerRenderScale.value = parseRenderScale(localStorage.getItem(STORAGE_KEY_RENDER_SCALE)) ?? null;
    }

    // Enabled layouts: localStorage only (no URL param)
    const storedLayouts = localStorage.getItem(STORAGE_KEY_ENABLED_LAYOUTS);
    enabledLayouts.value = isValidEnabledLayouts(storedLayouts);

    // Lock interactions: localStorage only (no URL param)
    lockInteractions.value = localStorage.getItem(STORAGE_KEY_LOCK_INTERACTIONS) === 'true';
  }

  function saveZonePreference(zoneIdOrName: string): void {
    preferredZone.value = zoneIdOrName;
    localStorage.setItem(STORAGE_KEY_ZONE, zoneIdOrName);
  }

  function saveLayoutPreference(newLayout: LayoutType): void {
    layout.value = newLayout;
    localStorage.setItem(STORAGE_KEY_LAYOUT, newLayout);
  }

  function saveFontPreference(newFont: FontType): void {
    font.value = newFont;
    localStorage.setItem(STORAGE_KEY_FONT, newFont);
  }

  function saveBackgroundPreference(newBackground: BackgroundType): void {
    background.value = newBackground;
    localStorage.setItem(STORAGE_KEY_BACKGROUND, newBackground);
  }

  function saveScenePreference(newScene: VisualizerScene): void {
    if (!isVisualizerScene(newScene)) return;
    scene.value = newScene;
    localStorage.setItem(STORAGE_KEY_SCENE, newScene);
  }

  function saveVisualizerRenderScalePreference(scale: VisualizerRenderScale | null): void {
    if (scale !== null && !isVisualizerRenderScale(scale)) return;
    visualizerRenderScale.value = scale;
    if (scale === null) localStorage.removeItem(STORAGE_KEY_RENDER_SCALE);
    else localStorage.setItem(STORAGE_KEY_RENDER_SCALE, String(scale));
  }

  function reapplyUrlParams(): void {
    const urlParams = getUrlParams();
    if (urlParams.layout) layout.value = urlParams.layout;
    if (urlParams.font) font.value = urlParams.font;
    if (urlParams.background) background.value = urlParams.background;
    if (urlParams.scene) scene.value = urlParams.scene;
    if (urlParams.renderScale !== undefined) visualizerRenderScale.value = urlParams.renderScale;
  }

  function clearZonePreference(): void {
    preferredZone.value = null;
    localStorage.removeItem(STORAGE_KEY_ZONE);
  }

  function saveEnabledLayoutsPreference(layouts: LayoutType[] | null): void {
    enabledLayouts.value = layouts;
    if (layouts && layouts.length > 0) {
      localStorage.setItem(STORAGE_KEY_ENABLED_LAYOUTS, JSON.stringify(layouts));
    } else {
      localStorage.removeItem(STORAGE_KEY_ENABLED_LAYOUTS);
    }
  }

  function saveLockInteractionsPreference(value: boolean): void {
    lockInteractions.value = value;
    if (value) {
      localStorage.setItem(STORAGE_KEY_LOCK_INTERACTIONS, 'true');
    } else {
      localStorage.removeItem(STORAGE_KEY_LOCK_INTERACTIONS);
    }
  }

  // Load on mount
  onMounted(() => {
    loadPreferences();
  });

  // Watch for layout changes and persist
  watch(layout, (newLayout) => {
    localStorage.setItem(STORAGE_KEY_LAYOUT, newLayout);
  });

  // Watch for font changes and persist
  watch(font, (newFont) => {
    localStorage.setItem(STORAGE_KEY_FONT, newFont);
  });

  // Watch for background changes and persist
  watch(background, (newBackground) => {
    localStorage.setItem(STORAGE_KEY_BACKGROUND, newBackground);
  });

  watch(scene, (newScene) => {
    if (isVisualizerScene(newScene)) localStorage.setItem(STORAGE_KEY_SCENE, newScene);
  });

  return {
    preferredZone,
    layout,
    font,
    background,
    scene,
    visualizerRenderScale,
    saveZonePreference,
    saveLayoutPreference,
    saveFontPreference,
    saveBackgroundPreference,
    saveScenePreference,
    saveVisualizerRenderScalePreference,
    clearZonePreference,
    enabledLayouts,
    saveEnabledLayoutsPreference,
    lockInteractions,
    saveLockInteractionsPreference,
    loadPreferences,
    reapplyUrlParams,
  };
}
