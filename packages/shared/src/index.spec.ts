import { describe, expect, it } from 'vitest';
import {
  BACKGROUNDS,
  BACKGROUND_CONFIG,
  CODEX_FACTS_MODELS,
  DEFAULT_CYCLE_LAYOUTS,
  DEFAULT_DISPLAY_SETTINGS,
  DEFAULT_FACTS_PROMPT,
  DEFAULT_VISUALIZER_SCENE,
  FONTS,
  FONT_CONFIG,
  getOpenAIReasoningEffort,
  getOpenAIReasoningEfforts,
  getRecommendedFactsOutputTokens,
  isVisualizerScene,
  LAYOUTS,
  LLM_MODELS,
  LLM_PROVIDERS,
  IDLE_MODES,
  migrateOpenAIFactsModel,
  OPENAI_FACTS_MODELS,
  RECOMMENDED_OPENAI_FACTS_MODEL,
  VISUALIZER_SCENES,
} from './index';

describe('shared configuration registries', () => {
  it('publishes each supported layout exactly once', () => {
    expect(LAYOUTS).toEqual([
      'detailed',
      'minimal',
      'fullscreen',
      'ambient',
      'cover',
      'facts-columns',
      'facts-overlay',
      'facts-carousel',
      'basic',
      'album-wall',
      'album-gallery',
      'boxset',
      'vu',
      'spectrum',
      'visualizer',
    ]);
    expect(new Set(LAYOUTS).size).toBe(LAYOUTS.length);
  });

  it('keeps Box Set and dedicated audio layouts out of the default tap cycle', () => {
    expect(DEFAULT_CYCLE_LAYOUTS).toEqual(
      LAYOUTS.filter((layout) => !['boxset', 'vu', 'spectrum', 'visualizer'].includes(layout)),
    );
  });

  it('recognizes the supported visualizer scenes and defaults to echo-bloom', () => {
    expect(VISUALIZER_SCENES).toEqual([
      'echo-bloom', 'kaleidoscope', 'liquid', 'horizon', 'analog-vu', 'halo',
      'led-ladder', 'aurora', 'vfd', 'vfd-amber', 'terrain', 'milkdrop',
    ]);
    expect(DEFAULT_VISUALIZER_SCENE).toBe('echo-bloom');
    expect(VISUALIZER_SCENES.every(isVisualizerScene)).toBe(true);
    expect(isVisualizerScene('unknown')).toBe(false);
    expect(isVisualizerScene(null)).toBe(false);
  });

  it('keeps the font registry and metadata in sync', () => {
    expect(Object.keys(FONT_CONFIG)).toEqual(FONTS);
    expect(FONT_CONFIG.system.googleFont).toBeNull();

    for (const font of FONTS) {
      expect(FONT_CONFIG[font].displayName.trim()).not.toBe('');
      if (font !== 'system') {
        expect(FONT_CONFIG[font].googleFont).toMatch(/:wght@/);
      }
    }
  });

  it('keeps the background registry and metadata in sync', () => {
    expect(Object.keys(BACKGROUND_CONFIG)).toEqual(BACKGROUNDS);

    for (const background of BACKGROUNDS) {
      expect(BACKGROUND_CONFIG[background].displayName.trim()).not.toBe('');
      expect(BACKGROUND_CONFIG[background].category).toMatch(
        /^(basic|gradient|artwork|textured)$/,
      );
    }
  });

  it('defines a model strategy for every provider', () => {
    expect(Object.keys(LLM_MODELS)).toEqual(LLM_PROVIDERS);
    expect(LLM_MODELS.local).toEqual([]);
    expect(LLM_MODELS.openrouter).toContain('custom');

    for (const provider of LLM_PROVIDERS) {
      if (provider !== 'local') {
        expect(LLM_MODELS[provider].length).toBeGreaterThan(0);
      }
    }
  });

  it('publishes distinct current OpenAI API and Codex model catalogs', () => {
    expect(RECOMMENDED_OPENAI_FACTS_MODEL).toBe('gpt-6-luna');
    expect(CODEX_FACTS_MODELS).toEqual([
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-6.2-sol',
      'gpt-6.2-astra',
      'gpt-6.1-sol',
      'gpt-6-astra',
    ]);
    expect(OPENAI_FACTS_MODELS).toEqual([...CODEX_FACTS_MODELS, 'gpt-5.5']);
    expect(LLM_MODELS.openai).toEqual(OPENAI_FACTS_MODELS);
    expect(LLM_MODELS.codex).toEqual(CODEX_FACTS_MODELS);
    expect(LLM_MODELS.codex).not.toContain('gpt-5.5');
    expect(LLM_MODELS.codex).not.toContain('gpt-5.6-luna');
  });

  it.each([
    ['gpt-6-luna', 'none', 2048],
    ['gpt-6.1-terra', 'none', 2048],
    ['gpt-6.2-sol', 'low', 8192],
    ['gpt-6.2-astra', 'low', 8192],
    ['gpt-6.1-sol', 'low', 8192],
    ['gpt-6-astra', 'low', 8192],
    ['gpt-5.5', 'none', 2048],
  ] as const)('publishes the %s reasoning and token defaults', (model, effort, tokens) => {
    expect(getOpenAIReasoningEffort(model)).toBe(effort);
    expect(getOpenAIReasoningEfforts(model)).toContain('xhigh');
    expect(getRecommendedFactsOutputTokens('openai', model)).toBe(tokens);
  });

  it('keeps explicit GPT-5.6 choices compatible without migrating them', () => {
    for (const model of ['gpt-5.6-luna', 'gpt-5.6-terra', 'gpt-5.6-sol']) {
      expect(migrateOpenAIFactsModel(model)).toBe(model);
      expect(getOpenAIReasoningEffort(model)).toBe('none');
      expect(getRecommendedFactsOutputTokens('openai', model)).toBe(2048);
    }
    expect(migrateOpenAIFactsModel('gpt-5.6')).toBe('gpt-5.6-sol');
  });

  it('retains safe display defaults and all prompt substitutions', () => {
    expect(DEFAULT_DISPLAY_SETTINGS.fontScale).toBeGreaterThan(0);
    expect(DEFAULT_DISPLAY_SETTINGS.artworkScale).toBeGreaterThan(0);
    expect(DEFAULT_DISPLAY_SETTINGS.artworkScale).toBeLessThanOrEqual(100);
    expect(IDLE_MODES).toEqual(['off', 'clock', 'black', 'layout']);
    expect(DEFAULT_DISPLAY_SETTINGS).toMatchObject({
      idleMode: 'off',
      idleLayout: 'cover',
      idleDelayMinutes: 5,
      nightDimmingEnabled: false,
      nightDimmingStart: '22:00',
      nightDimmingEnd: '07:00',
      nightBrightness: 30,
    });

    for (const placeholder of ['{factsCount}', '{artist}', '{album}', '{title}']) {
      expect(DEFAULT_FACTS_PROMPT).toContain(placeholder);
    }
  });
});
