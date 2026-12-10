<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { useWebSocket } from '../composables/useWebSocket';
import CodexAccountPanel from '../components/CodexAccountPanel.vue';
import OpenAIOAuthAccountPanel from '../components/OpenAIOAuthAccountPanel.vue';
import FactSources from '../components/FactSources.vue';
import {
  LAYOUTS,
  FONTS,
  FONT_CONFIG,
  BACKGROUND_CONFIG,
  LLM_PROVIDERS,
  LLM_MODELS,
  DEFAULT_FACTS_PROMPT,
  DEFAULT_DISPLAY_SETTINGS,
  DEFAULT_MAX_OUTPUT_TOKENS,
  DEFAULT_VISUALIZER_SCENE,
  VISUALIZER_SCENES,
  VISUALIZER_RENDER_SCALES,
  DEFAULT_OPENAI_REASONING_EFFORT,
  MAX_OUTPUT_TOKENS,
  MIN_OUTPUT_TOKENS,
  RECOMMENDED_OPENAI_FACTS_MODEL,
  getOpenAIReasoningEffort,
  getOpenAIReasoningEfforts,
  getRecommendedFactsOutputTokens,
  type OpenAIReasoningEffort,
  type LayoutType,
  type VisualizerScene,
  type VisualizerRenderScale,
  type FontType,
  type BackgroundType,
  type ClientMetadata,
  type FactsConfig,
  type FactSource,
  type FactsResearchMetrics,
  type CodexCapabilities,
  type DisplaySettings,
  type ServerRemoteSettingsMessage,
} from '@roon-screen-cover/shared';
import { getBackgroundOptions, getBackgroundHint, getBackgroundDisplayName, getEffectiveBackground, getLayoutDisplayName, LAYOUT_DESCRIPTIONS } from '../utils/layoutOptions';

const { state: wsState } = useWebSocket({ isAdmin: true });

const sceneNames: Record<VisualizerScene, string> = {
  'echo-bloom': 'Echo Bloom',
  kaleidoscope: 'Kaleidoscope',
  liquid: 'Liquid',
  horizon: 'Horizon',
  'analog-vu': 'Analog VU',
  halo: 'Halo',
  'led-ladder': 'LED Ladder',
  aurora: 'Aurora',
  vfd: 'VFD',
  'vfd-amber': 'VFD Amber',
  terrain: 'Terrain',
  milkdrop: 'MilkDrop',
};
const renderQualityNames: Record<VisualizerRenderScale, string> = {
  0.5: 'Performance',
  0.75: 'Balanced',
  1: 'Full',
};

// Navigation
const activeSection = ref<'clients' | 'facts' | 'test' | 'sources' | 'display'>('clients');

const editingName = ref<string | null>(null);
const editNameValue = ref('');
const pushing = ref<Record<string, boolean>>({});

// Facts configuration state
const factsConfig = ref<FactsConfig>({
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  apiKey: '',
  factsCount: 5,
  rotationInterval: 25,
  prompt: DEFAULT_FACTS_PROMPT,
  maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
  openaiReasoningEffort: DEFAULT_OPENAI_REASONING_EFFORT,
  localBaseUrl: 'http://localhost:11434/v1',
});
const factsConfigLoading = ref(true);
const factsConfigSaving = ref(false);
const showApiKey = ref(false);
const apiKeyDraftKnown = ref(true);
const showAdvanced = ref(false);
const factsConfigError = ref<string | null>(null);
const factsConfigSuccess = ref(false);
const savedFactsProvider = ref<FactsConfig['provider'] | null>(null);
const codexCapabilities = ref<CodexCapabilities | null>(null);
const availableProviders = computed(() => LLM_PROVIDERS.filter(provider => provider !== 'codex'
  || codexCapabilities.value?.generationEnabled === true || factsConfig.value.provider === 'codex'));

// Test facts state
const testArtist = ref('The Beatles');
const testAlbum = ref('Abbey Road');
const testTitle = ref('Come Together');
const testRunning = ref(false);
const testResult = ref<string[] | null>(null);
const testError = ref<string | null>(null);
const testDuration = ref<number | null>(null);
const testSources = ref<FactSource[][]>([]);
const testResearch = ref<FactsResearchMetrics | null>(null);
const testCached = ref<boolean | null>(null);
const testFreshActionLabel = computed(() => savedFactsProvider.value === 'codex' ? 'Research Again' : 'Generate Fresh Facts');

// External sources state
interface SourcesConfig {
  requireApiKey: boolean;
  hasApiKey: boolean;
  apiKey: string | null;
}

interface ExternalZone {
  zone_id: string;
  zone_name: string;
  source_status: 'connected' | 'disconnected';
  last_seen: string;
  state: string;
}

const sourcesConfig = ref<SourcesConfig>({
  requireApiKey: false,
  hasApiKey: false,
  apiKey: '',
});
const externalZones = ref<ExternalZone[]>([]);
const sourcesLoading = ref(true);
const sourcesConfigSaving = ref(false);
const generatingApiKey = ref(false);
const deletingZone = ref<string | null>(null);
const apiKeyCopied = ref(false);
const sourcesCurrentKey = ref('');
const generatedSourceKey = ref('');
const sourcesError = ref<string | null>(null);

interface AudioSignalControl {
  configured: boolean;
  enabled: boolean;
  mode: 'running' | 'paused' | 'disabled';
  outputId: string | null;
  helpers: AudioSignalHelper[];
  outputs: AudioSignalOutput[];
}

interface AudioSignalHelper {
  id: string;
  name: string;
  mode: 'running' | 'paused' | 'disabled';
  outputId: string | null;
  runtime?: AudioSignalRuntime;
}

interface AudioSignalRuntime {
  hostname?: string;
  address?: string;
  lastSeenAt: number;
  dac?: {
    name: string;
    sampleRate: number;
    bitDepth?: number;
  };
}

interface AudioSignalOutput {
  output_id: string;
  display_name: string;
  zone_id: string;
  zone_name?: string;
}

const audioSignalControl = ref<AudioSignalControl | null>(null);
const audioSignalSaving = ref<Record<string, boolean>>({});
const audioSignalControlError = ref<string | null>(null);
const newAudioSignalHelperName = ref('');
const newAudioSignalOutputId = ref('');
const newAudioSignalToken = ref('');
const newAudioSignalTokenCopied = ref(false);
const registeringAudioSignalHelper = ref(false);
const audioSignalMutationBusy = computed(() =>
  registeringAudioSignalHelper.value || Object.values(audioSignalSaving.value).some(Boolean)
);
let audioSignalRuntimeRefresh: ReturnType<typeof setInterval> | null = null;

// Display settings state
const displaySettings = ref<DisplaySettings>({ ...DEFAULT_DISPLAY_SETTINGS });
const displaySettingsLoading = ref(true);
const displaySettingsSaving = ref(false);
const displaySettingsError = ref<string | null>(null);
let displaySettingsSaveRequest = 0;

async function loadDisplaySettings(): Promise<void> {
  try {
    displaySettingsLoading.value = true;
    const response = await fetch('/api/admin/display-settings');
    if (response.ok) {
      displaySettings.value = { ...DEFAULT_DISPLAY_SETTINGS, ...await response.json() };
    }
  } catch (error) {
    console.error('Failed to load display settings:', error);
  } finally {
    displaySettingsLoading.value = false;
  }
}

// Debounced save
let saveTimeout: ReturnType<typeof setTimeout> | null = null;

function onFontScaleChange(event: Event): void {
  const value = parseFloat((event.target as HTMLInputElement).value);
  displaySettings.value.fontScale = value;

  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => saveDisplaySettings(), 300);
}

function onArtworkScaleChange(event: Event): void {
  const value = parseInt((event.target as HTMLInputElement).value, 10);
  displaySettings.value.artworkScale = value;

  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => saveDisplaySettings(), 300);
}

function onDisplaySettingChange(): void {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => saveDisplaySettings(), 300);
}

async function saveDisplaySettings(): Promise<void> {
  const requestId = ++displaySettingsSaveRequest;
  const submitted = { ...displaySettings.value };
  displaySettingsSaving.value = true;
  displaySettingsError.value = null;
  try {
    const response = await fetch('/api/admin/display-settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(submitted),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || data.message || 'Failed to save display settings');
    }
    const unchangedSinceSubmit = Object.entries(submitted).every(
      ([key, value]) => displaySettings.value[key as keyof DisplaySettings] === value,
    );
    if (requestId === displaySettingsSaveRequest && unchangedSinceSubmit) {
      displaySettings.value = { ...DEFAULT_DISPLAY_SETTINGS, ...data };
    }
  } catch (error) {
    console.error('Failed to save display settings:', error);
    if (requestId === displaySettingsSaveRequest) {
      displaySettingsError.value = error instanceof Error ? error.message : 'Failed to save display settings';
    }
  } finally {
    if (requestId === displaySettingsSaveRequest) displaySettingsSaving.value = false;
  }
}

const connectionStatus = computed(() => {
  if (!wsState.value.connected) return 'connecting';
  // Only show "waiting for Roon" if Roon is enabled but not connected and no zones available
  if (wsState.value.roonEnabled && !wsState.value.roonConnected && wsState.value.zones.length === 0) return 'waiting-roon';
  return 'connected';
});

const connectionLabel = computed(() => {
  if (connectionStatus.value === 'connecting') return 'Connecting';
  if (connectionStatus.value === 'waiting-roon') return 'Waiting for Roon';
  if (!wsState.value.roonEnabled) return 'Connected (External only)';
  return 'Connected';
});

// Filter out admin clients from the list
const displayClients = computed(() =>
  wsState.value.clients.filter((c) => !c.isAdmin)
);

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString();
}

function formatUserAgent(ua: string | null): string {
  if (!ua) return 'Unknown';
  if (ua.includes('Firefox')) return 'Firefox';
  if (ua.includes('Safari') && !ua.includes('Chrome')) return 'Safari';
  if (ua.includes('Chrome')) return 'Chrome';
  if (ua.includes('Edge')) return 'Edge';
  return 'Browser';
}

function startEditName(client: ClientMetadata): void {
  editingName.value = client.clientId;
  editNameValue.value = client.friendlyName || '';
}

function cancelEditName(): void {
  editingName.value = null;
  editNameValue.value = '';
}

async function saveName(clientId: string): Promise<void> {
  try {
    await fetch(`/api/admin/clients/${clientId}/name`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editNameValue.value || null }),
    });
    editingName.value = null;
    editNameValue.value = '';
  } catch (error) {
    console.error('Failed to save name:', error);
  }
}

async function pushSetting(
  clientId: string,
  setting: Omit<ServerRemoteSettingsMessage, 'type' | 'zoneName'>
): Promise<void> {
  pushing.value[clientId] = true;
  try {
    await fetch(`/api/admin/clients/${clientId}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(setting),
    });
  } catch (error) {
    console.error('Failed to push setting:', error);
  } finally {
    pushing.value[clientId] = false;
  }
}

function changeRenderQuality(clientId: string, event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const scale = VISUALIZER_RENDER_SCALES.find((scale) => String(scale) === value);
  if (value === '' || scale !== undefined) void pushSetting(clientId, { visualizerRenderScale: scale ?? null });
}

function getFontDisplayName(font: FontType): string {
  return FONT_CONFIG[font]?.displayName || font;
}

function effectiveBackground(client: ClientMetadata): BackgroundType {
  return getEffectiveBackground(client.layout, client.background);
}
function backgroundOptions(client: ClientMetadata, category: string): BackgroundType[] {
  return getBackgroundOptions(client.layout).filter(bg => BACKGROUND_CONFIG[bg].category === category);
}
function backgroundGroups(client: ClientMetadata): { label: string; options: BackgroundType[] }[] {
  return [
    { label: 'Basic', options: backgroundOptions(client, 'basic') },
    { label: 'Gradients', options: backgroundOptions(client, 'gradient') },
    { label: 'Artwork', options: backgroundOptions(client, 'artwork') },
    { label: 'Textured', options: backgroundOptions(client, 'textured') },
  ].filter(group => group.options.length > 0);
}

// Per-screen override helpers
const fontScaleTimers: Record<string, ReturnType<typeof setTimeout>> = {};
const artworkScaleTimers: Record<string, ReturnType<typeof setTimeout>> = {};

function onClientFontScaleChange(clientId: string, event: Event): void {
  const value = parseFloat((event.target as HTMLInputElement).value);
  if (fontScaleTimers[clientId]) clearTimeout(fontScaleTimers[clientId]);
  fontScaleTimers[clientId] = setTimeout(() => {
    pushSetting(clientId, { fontScaleOverride: value });
  }, 300);
}

function toggleClientFontScale(clientId: string, client: ClientMetadata): void {
  const useGlobal = client.fontScaleOverride !== null && client.fontScaleOverride !== undefined;
  pushSetting(clientId, { fontScaleOverride: useGlobal ? null : 1.0 });
}

function onClientArtworkScaleChange(clientId: string, event: Event): void {
  const value = parseInt((event.target as HTMLInputElement).value, 10);
  if (artworkScaleTimers[clientId]) clearTimeout(artworkScaleTimers[clientId]);
  artworkScaleTimers[clientId] = setTimeout(() => {
    pushSetting(clientId, { artworkScaleOverride: value });
  }, 300);
}

function toggleClientArtworkScale(clientId: string, client: ClientMetadata): void {
  const useGlobal = client.artworkScaleOverride !== null && client.artworkScaleOverride !== undefined;
  pushSetting(clientId, { artworkScaleOverride: useGlobal ? null : 100 });
}

function toggleClientLockInteractions(clientId: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  pushSetting(clientId, { lockInteractions: checked });
}

function toggleClientRatingMetadata(clientId: string, event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  pushSetting(clientId, { showRatingMetadata: checked });
}

// Facts configuration functions
const availableModels = computed(() => {
  return LLM_MODELS[factsConfig.value.provider] || [];
});

const availableReasoningEfforts = computed(() => factsConfig.value.provider === 'openai'
  ? getOpenAIReasoningEfforts(factsConfig.value.model) : []);
const selectedReasoningEffort = computed({
  get: () => getOpenAIReasoningEffort(factsConfig.value.model, factsConfig.value.openaiReasoningEffort),
  set: (value: OpenAIReasoningEffort | undefined) => { factsConfig.value.openaiReasoningEffort = value; },
});
const recommendedOutputTokens = computed(() => getRecommendedFactsOutputTokens(factsConfig.value.provider, factsConfig.value.model));
const reasoningLabels: Record<OpenAIReasoningEffort, string> = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high',
};

function applyModelSelection(provider: FactsConfig['provider'], model: string): void {
  const wasRecommended = factsConfig.value.maxOutputTokens === undefined
    || factsConfig.value.maxOutputTokens === recommendedOutputTokens.value;
  const previousEffort = getOpenAIReasoningEffort(factsConfig.value.model, factsConfig.value.openaiReasoningEffort);
  const usedRecommendedEffort = previousEffort === getOpenAIReasoningEffort(factsConfig.value.model);
  factsConfig.value.provider = provider;
  factsConfig.value.model = model;
  if (wasRecommended && provider !== 'codex' && provider !== 'openai_oauth') {
    factsConfig.value.maxOutputTokens = getRecommendedFactsOutputTokens(provider, model);
  }
  if (provider === 'openai') {
    factsConfig.value.openaiReasoningEffort = getOpenAIReasoningEffort(
      model,
      usedRecommendedEffort ? undefined : factsConfig.value.openaiReasoningEffort,
    );
  } else if (provider !== 'openai_oauth') {
    factsConfig.value.openaiReasoningEffort = undefined;
  }
}

function onFactsModelChange(event: Event): void {
  applyModelSelection(factsConfig.value.provider, (event.target as HTMLSelectElement).value);
}

const hasUnlistedModel = computed(() => Boolean(factsConfig.value.model)
  && !(availableModels.value as readonly string[]).includes(factsConfig.value.model));

const isCustomModel = computed(() =>
  factsConfig.value.provider === 'openrouter' &&
  !(LLM_MODELS.openrouter as readonly string[]).includes(factsConfig.value.model) &&
  factsConfig.value.model !== 'custom' &&
  factsConfig.value.model !== ''
);

function onOpenRouterModelChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value === 'custom') {
    factsConfig.value.model = '';
  } else {
    factsConfig.value.model = value;
  }
}

async function loadFactsConfig(): Promise<void> {
  try {
    factsConfigLoading.value = true;
    const response = await fetch('/api/facts/config');
    if (response.ok) {
      const config = await response.json();
      factsConfig.value = {
        ...factsConfig.value,
        ...config,
        maxOutputTokens: config.maxOutputTokens ?? getRecommendedFactsOutputTokens(config.provider ?? factsConfig.value.provider, config.model ?? factsConfig.value.model),
      };
      savedFactsProvider.value = factsConfig.value.provider;
      apiKeyDraftKnown.value = factsConfig.value.provider !== 'openai_oauth';
    }
  } catch (error) {
    console.error('Failed to load facts config:', error);
  } finally {
    factsConfigLoading.value = false;
  }
}

async function saveFactsConfig(): Promise<void> {
  factsConfigSaving.value = true;
  factsConfigError.value = null;
  factsConfigSuccess.value = false;

  try {
    const { apiKey, ...submittedConfig } = factsConfig.value;
    const response = await fetch('/api/facts/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(apiKeyDraftKnown.value ? { ...submittedConfig, apiKey } : submittedConfig),
    });

    if (response.ok) {
      savedFactsProvider.value = submittedConfig.provider;
      factsConfigSuccess.value = true;
      setTimeout(() => {
        factsConfigSuccess.value = false;
      }, 3000);
    } else {
      const data = await response.json();
      factsConfigError.value = data.message || (typeof data.error === 'string' ? data.error : 'Failed to save configuration');
    }
  } catch {
    factsConfigError.value = 'Network error';
  } finally {
    factsConfigSaving.value = false;
  }
}

function resetFactsConfig(): void {
  factsConfig.value = {
    provider: 'anthropic',
    model: 'claude-haiku-4-5',
    apiKey: '',
    factsCount: 5,
    rotationInterval: 25,
    prompt: DEFAULT_FACTS_PROMPT,
    maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
    openaiReasoningEffort: DEFAULT_OPENAI_REASONING_EFFORT,
    localBaseUrl: 'http://localhost:11434/v1',
  };
}

function onProviderChange(event: Event): void {
  const provider = (event.target as HTMLSelectElement).value as FactsConfig['provider'];
  applyModelSelection(provider, LLM_MODELS[provider][0] || '');
}

function getProviderDisplayName(provider: string): string {
  switch (provider) {
    case 'anthropic': return 'Anthropic (Claude)';
    case 'openai': return 'OpenAI (GPT)';
    case 'openai_oauth': return 'OpenAI (ChatGPT subscription)';
    case 'codex': return 'ChatGPT (Codex)';
    case 'openrouter': return 'OpenRouter';
    case 'local': return 'Local LLM (Ollama/LM Studio)';
    default: return provider;
  }
}

function formatTestDuration(durationMs: number | null): string | null {
  if (durationMs === null) return null;
  return durationMs < 1000 ? `${Math.round(durationMs)} ms` : `${(durationMs / 1000).toFixed(1)}s`;
}

function getTestCacheStatus(): string {
  if (testResearch.value) {
    return `${testResearch.value.cache === 'miss' ? 'Fresh research' : `${testResearch.value.cache} cache`} · ${testResearch.value.webSearches} searches · ${testResearch.value.openPages} pages opened`;
  }
  return testCached.value ? 'Cached facts' : 'Fresh facts';
}

async function runFactsTest(force = false): Promise<void> {
  if (testRunning.value) return;
  testRunning.value = true;
  testResult.value = null;
  testError.value = null;
  testDuration.value = null;
  testSources.value = [];
  testResearch.value = null;
  testCached.value = null;

  const artist = testArtist.value;
  const album = testAlbum.value;
  const title = testTitle.value;

  if (!artist || !album || !title) {
    testError.value = 'Please provide artist, album, and title';
    testRunning.value = false;
    return;
  }

  try {
    const startedAt = performance.now();
    const response = await fetch(force ? '/api/facts/test' : '/api/facts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artist, album, title }),
    });
    const data = await response.json();
    const durationMs = performance.now() - startedAt;

    if (response.ok) {
      testResult.value = data.facts;
      testDuration.value = durationMs;
      testSources.value = Array.isArray(data.sources) ? data.sources : [];
      testResearch.value = data.research ?? null;
      testCached.value = data.cached === true;
    } else {
      testError.value = data.message || data.error?.message || (typeof data.error === 'string' ? data.error : 'Test failed');
    }
  } catch {
    testError.value = 'Network error';
  } finally {
    testRunning.value = false;
  }
}

// External sources functions
async function mutateSource(url: string, init: RequestInit): Promise<Response> {
  sourcesError.value = null;
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(sourcesCurrentKey.value ? { 'X-API-Key': sourcesCurrentKey.value } : {}),
    },
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.message || data.error || 'Failed to update source settings');
  }
  return response;
}

async function fetchSourcesConfig(): Promise<void> {
  try {
    const response = await fetch('/api/sources/config');
    if (response.ok) {
      const config = await response.json();
      sourcesConfig.value = config;
    }
  } catch (error) {
    console.error('Failed to fetch sources config:', error);
  }
}

async function fetchExternalZones(): Promise<void> {
  try {
    const response = await fetch('/api/sources');
    if (response.ok) {
      const data = await response.json();
      externalZones.value = data.zones || [];
    }
  } catch (error) {
    console.error('Failed to fetch external zones:', error);
  }
}

async function loadSourcesData(): Promise<void> {
  sourcesLoading.value = true;
  await Promise.all([fetchSourcesConfig(), fetchExternalZones()]);
  sourcesLoading.value = false;
}

async function loadAudioSignalControl(): Promise<boolean> {
  try {
    const response = await fetch('/api/admin/audio-signal');
    if (response.ok) {
      audioSignalControl.value = await response.json() as AudioSignalControl;
      return true;
    }
  } catch (error) {
    console.error('Failed to load audio signal control:', error);
  }
  return false;
}

async function refreshAudioSignalControl(): Promise<void> {
  audioSignalSaving.value = { ...audioSignalSaving.value, refresh: true };
  audioSignalControlError.value = null;
  if (!await loadAudioSignalControl()) {
    audioSignalControlError.value = 'Failed to refresh Roon outputs';
  }
  audioSignalSaving.value = { ...audioSignalSaving.value, refresh: false };
}

async function refreshAudioSignalRuntime(): Promise<void> {
  if (activeSection.value !== 'sources' || audioSignalMutationBusy.value || !audioSignalControl.value?.configured) {
    return;
  }
  try {
    const response = await fetch('/api/admin/audio-signal');
    if (!response.ok || audioSignalMutationBusy.value || activeSection.value !== 'sources') return;
    const incoming = await response.json() as AudioSignalControl;
    if (audioSignalMutationBusy.value || activeSection.value !== 'sources') return;

    const runtimeByHelper = new Map(incoming.helpers.map((helper) => [helper.id, helper.runtime]));
    audioSignalControl.value = {
      ...audioSignalControl.value,
      outputs: incoming.outputs,
      helpers: audioSignalControl.value.helpers.map((helper) => ({
        ...helper,
        runtime: runtimeByHelper.get(helper.id),
      })),
    };
  } catch (error) {
    console.debug('Failed to refresh audio helper status:', error);
  }
}

function audioSignalMachine(helper: AudioSignalHelper): string {
  if (!helper.runtime) return 'Waiting for helper';
  return helper.runtime.hostname || 'Hostname unavailable';
}

function formatAudioSignalRate(sampleRate: number): string {
  const kilohertz = sampleRate / 1000;
  return `${Number.isInteger(kilohertz) ? kilohertz : kilohertz.toFixed(1)} kHz`;
}

function audioSignalDac(helper: AudioSignalHelper): string | null {
  const dac = helper.runtime?.dac;
  if (!dac) return null;
  return [dac.name, formatAudioSignalRate(dac.sampleRate), dac.bitDepth ? `${dac.bitDepth}-bit` : null]
    .filter(Boolean)
    .join(' · ');
}

function audioSignalOutputLabel(output: AudioSignalOutput): string {
  if (output.zone_name && output.zone_name !== output.display_name) {
    return output.zone_name + ' · ' + output.display_name;
  }
  return output.zone_name || output.display_name;
}

function audioSignalHelper(helperId: string): AudioSignalHelper | undefined {
  return audioSignalControl.value?.helpers.find((helper) => helper.id === helperId);
}

function audioSignalOutputAssigned(outputId: string, exceptHelperId?: string): boolean {
  return audioSignalControl.value?.helpers.some((helper) =>
    helper.id !== exceptHelperId && helper.outputId === outputId
  ) ?? false;
}

async function selectAudioSignalOutput(helperId: string, event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  const outputId = select.value;
  if (!outputId) return;
  const saved = await saveAudioSignalHelper(helperId, { outputId });
  if (!saved) select.value = audioSignalHelper(helperId)?.outputId ?? '';
}

async function saveAudioSignalHelper(helperId: string, settings: {
  mode?: AudioSignalHelper['mode'];
  outputId?: string;
}): Promise<boolean> {
  audioSignalSaving.value = { ...audioSignalSaving.value, [helperId]: true };
  audioSignalControlError.value = null;
  try {
    const response = await fetch('/api/admin/audio-signal/helpers/' + encodeURIComponent(helperId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || data.error || 'Failed to update audio signal helper');
    }
    audioSignalControl.value = data as AudioSignalControl;
    return true;
  } catch (error) {
    audioSignalControlError.value = error instanceof Error ? error.message : 'Failed to update audio signal helper';
    return false;
  } finally {
    audioSignalSaving.value = { ...audioSignalSaving.value, [helperId]: false };
  }
}

async function toggleAudioSignalHelper(helper: AudioSignalHelper): Promise<void> {
  await saveAudioSignalHelper(helper.id, {
    mode: helper.mode === 'running' ? 'paused' : 'running',
  });
}

async function registerAudioSignalHelper(): Promise<void> {
  const name = newAudioSignalHelperName.value.trim();
  const outputId = newAudioSignalOutputId.value;
  if (!name || !outputId) return;

  registeringAudioSignalHelper.value = true;
  audioSignalControlError.value = null;
  newAudioSignalToken.value = '';
  newAudioSignalTokenCopied.value = false;
  try {
    const response = await fetch('/api/admin/audio-signal/helpers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, outputId }),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || data.error || 'Failed to register audio helper');
    }
    newAudioSignalToken.value = data.token;
    newAudioSignalHelperName.value = '';
    newAudioSignalOutputId.value = '';
    await loadAudioSignalControl();
  } catch (error) {
    audioSignalControlError.value = error instanceof Error ? error.message : 'Failed to register audio helper';
  } finally {
    registeringAudioSignalHelper.value = false;
  }
}

async function copyAudioSignalToken(): Promise<void> {
  if (!newAudioSignalToken.value) return;
  try {
    await navigator.clipboard.writeText(newAudioSignalToken.value);
    newAudioSignalTokenCopied.value = true;
  } catch {
    audioSignalControlError.value = 'Failed to copy helper token';
  }
}

async function removeAudioSignalHelper(helper: AudioSignalHelper): Promise<void> {
  audioSignalSaving.value = { ...audioSignalSaving.value, [helper.id]: true };
  audioSignalControlError.value = null;
  try {
    const response = await fetch('/api/admin/audio-signal/helpers/' + encodeURIComponent(helper.id), {
      method: 'DELETE',
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.message || data.error || 'Failed to remove audio helper');
    }
    audioSignalControl.value = data as AudioSignalControl;
  } catch (error) {
    audioSignalControlError.value = error instanceof Error ? error.message : 'Failed to remove audio helper';
  } finally {
    audioSignalSaving.value = { ...audioSignalSaving.value, [helper.id]: false };
  }
}

async function toggleRequireApiKey(): Promise<void> {
  sourcesConfigSaving.value = true;
  try {
    const newValue = !sourcesConfig.value.requireApiKey;
    await mutateSource('/api/sources/config', {
      method: 'POST',
      body: JSON.stringify({ requireApiKey: newValue }),
    });
    sourcesConfig.value.requireApiKey = newValue;
  } catch (error) {
    sourcesError.value = error instanceof Error ? error.message : 'Failed to update sources config';
  } finally {
    sourcesConfigSaving.value = false;
  }
}

async function generateApiKey(): Promise<void> {
  generatingApiKey.value = true;
  try {
    const response = await mutateSource('/api/sources/config/generate-key', {
      method: 'POST',
    });
    const data = await response.json();
    sourcesConfig.value.apiKey = data.apiKey;
    sourcesConfig.value.hasApiKey = true;
    sourcesCurrentKey.value = data.apiKey;
    generatedSourceKey.value = data.apiKey;
    apiKeyCopied.value = false;
  } catch (error) {
    sourcesError.value = error instanceof Error ? error.message : 'Failed to generate API key';
  } finally {
    generatingApiKey.value = false;
  }
}

async function copyApiKey(): Promise<void> {
  if (!generatedSourceKey.value) return;
  try {
    await navigator.clipboard.writeText(generatedSourceKey.value);
    apiKeyCopied.value = true;
    setTimeout(() => {
      apiKeyCopied.value = false;
    }, 2000);
  } catch (error) {
    console.error('Failed to copy API key:', error);
  }
}

async function deleteExternalZone(zoneId: string): Promise<void> {
  deletingZone.value = zoneId;
  try {
    await mutateSource(`/api/sources/${encodeURIComponent(zoneId)}`, {
      method: 'DELETE',
    });
    externalZones.value = externalZones.value.filter((z) => z.zone_id !== zoneId);
  } catch (error) {
    sourcesError.value = error instanceof Error ? error.message : 'Failed to delete external zone';
  } finally {
    deletingZone.value = null;
  }
}

function formatLastSeen(timestamp: string | number): string {
  if (!timestamp) return 'Never';
  const ts = typeof timestamp === 'string' ? new Date(timestamp).getTime() : timestamp;
  const now = Date.now();
  const diff = now - ts;
  if (diff < 60000) return 'Just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return new Date(ts).toLocaleDateString();
}

onMounted(() => {
  loadFactsConfig();
  loadSourcesData();
  loadAudioSignalControl();
  loadDisplaySettings();
  audioSignalRuntimeRefresh = setInterval(() => { void refreshAudioSignalRuntime(); }, 5000);
});

onUnmounted(() => {
  if (audioSignalRuntimeRefresh) clearInterval(audioSignalRuntimeRefresh);
});
</script>

<template>
  <div class="admin-shell">
    <!-- Sidebar -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <div class="logo">
          <svg viewBox="0 0 24 24" fill="currentColor" class="logo-icon">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
          </svg>
          <div class="logo-text">
            <span class="logo-title">Roon Now Playing</span>
            <span class="logo-subtitle">Admin</span>
          </div>
        </div>
      </div>

      <nav class="sidebar-nav">
        <button
          class="nav-item"
          :class="{ active: activeSection === 'clients' }"
          @click="activeSection = 'clients'"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
            <line x1="8" y1="21" x2="16" y2="21"/>
            <line x1="12" y1="17" x2="12" y2="21"/>
          </svg>
          <span>Displays</span>
          <span v-if="displayClients.length > 0" class="nav-badge">{{ displayClients.length }}</span>
        </button>

        <button
          class="nav-item"
          :class="{ active: activeSection === 'facts' }"
          @click="activeSection = 'facts'"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="10"/>
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
          <span>AI Facts</span>
        </button>

        <button
          class="nav-item"
          :class="{ active: activeSection === 'test' }"
          @click="activeSection = 'test'"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="4 17 10 11 4 5"/>
            <line x1="12" y1="19" x2="20" y2="19"/>
          </svg>
          <span>Test</span>
        </button>

        <button
          class="nav-item"
          :class="{ active: activeSection === 'sources' }"
          @click="activeSection = 'sources'"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 12a9 9 0 0 1-9 9m9-9a9 9 0 0 0-9-9m9 9H3m9 9a9 9 0 0 1-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 0 1 9-9"/>
          </svg>
          <span>Sources</span>
          <span v-if="externalZones.length > 0" class="nav-badge">{{ externalZones.length }}</span>
        </button>

        <button
          class="nav-item"
          :class="{ active: activeSection === 'display' }"
          @click="activeSection = 'display'"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span>Display</span>
        </button>
      </nav>

      <div class="sidebar-footer">
        <a href="/" class="back-link">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M19 12H5M12 19l-7-7 7-7"/>
          </svg>
          <span>Now Playing</span>
        </a>

        <div class="status-indicator" :class="connectionStatus">
          <span class="status-dot"></span>
          <span class="status-text">{{ connectionLabel }}</span>
        </div>
      </div>
    </aside>

    <!-- Main Content -->
    <main class="main-content">
      <!-- Clients Section -->
      <section v-if="activeSection === 'clients'" class="content-section">
        <header class="section-header">
          <div class="section-title">
            <h1>Connected Displays</h1>
            <p class="section-desc">Manage layout, fonts, and zones for each connected display.</p>
          </div>
          <div class="section-stats">
            <div class="stat">
              <span class="stat-value">{{ displayClients.length }}</span>
              <span class="stat-label">Active</span>
            </div>
            <div class="stat">
              <span class="stat-value">{{ wsState.zones.length }}</span>
              <span class="stat-label">Zones</span>
            </div>
          </div>
        </header>

        <div v-if="displayClients.length === 0" class="empty-state">
          <div class="empty-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
              <line x1="8" y1="21" x2="16" y2="21"/>
              <line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
          </div>
          <h3>No displays connected</h3>
          <p>Open the main view in another tab or device to see displays here.</p>
        </div>

        <div v-else class="clients-grid">
          <article v-for="client in displayClients" :key="client.clientId" class="client-card">
            <header class="card-header">
              <div class="client-identity">
                <template v-if="editingName === client.clientId">
                  <input
                    v-model="editNameValue"
                    type="text"
                    placeholder="Display name"
                    class="name-input"
                    @keyup.enter="saveName(client.clientId)"
                    @keyup.escape="cancelEditName"
                    autofocus
                  />
                  <div class="name-actions">
                    <button class="btn-icon btn-confirm" @click="saveName(client.clientId)" title="Save">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="20 6 9 17 4 12"/>
                      </svg>
                    </button>
                    <button class="btn-icon btn-cancel" @click="cancelEditName" title="Cancel">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"/>
                        <line x1="6" y1="6" x2="18" y2="18"/>
                      </svg>
                    </button>
                  </div>
                </template>
                <template v-else>
                  <h3 class="client-name" :class="{ unnamed: !client.friendlyName }">
                    {{ client.friendlyName || 'Unnamed Display' }}
                  </h3>
                  <button class="btn-icon btn-edit" @click="startEditName(client)" title="Edit name">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
                    </svg>
                  </button>
                </template>
              </div>
              <div class="client-meta">
                <span class="meta-item">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="10"/>
                    <polyline points="12 6 12 12 16 14"/>
                  </svg>
                  {{ formatTime(client.connectedAt) }}
                </span>
                <span class="meta-item">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="5" y="2" width="14" height="20" rx="2" ry="2"/>
                    <line x1="12" y1="18" x2="12.01" y2="18"/>
                  </svg>
                  {{ formatUserAgent(client.userAgent) }}
                </span>
              </div>
            </header>

            <div class="card-body">
              <div class="setting-group">
                <label class="setting-label">Zone</label>
                <select
                  :value="client.zoneId || ''"
                  :disabled="pushing[client.clientId]"
                  class="setting-select"
                  @change="(e) => pushSetting(client.clientId, { zoneId: (e.target as HTMLSelectElement).value })"
                >
                  <option value="" disabled>Select zone...</option>
                  <option v-for="zone in wsState.zones" :key="zone.id" :value="zone.id">
                    {{ zone.display_name }}
                  </option>
                </select>
              </div>

              <div class="setting-group">
                <label class="setting-label" :for="`layout-${client.clientId}`">Layout</label>
                <select
                  :id="`layout-${client.clientId}`"
                  :value="client.layout"
                  :disabled="pushing[client.clientId]"
                  class="setting-select"
                  @change="(e) => pushSetting(client.clientId, { layout: (e.target as HTMLSelectElement).value as LayoutType })"
                >
                  <option v-for="l in LAYOUTS" :key="l" :value="l" :title="LAYOUT_DESCRIPTIONS[l]">
                    {{ getLayoutDisplayName(l) }}
                  </option>
                </select>
                <p class="field-hint">{{ LAYOUT_DESCRIPTIONS[client.layout] }}</p>
              </div>

              <template v-if="client.layout === 'visualizer'">
                <div class="setting-group">
                  <label class="setting-label" :for="`scene-${client.clientId}`">Scene</label>
                  <select
                    :id="`scene-${client.clientId}`"
                    :value="client.scene ?? DEFAULT_VISUALIZER_SCENE"
                    :disabled="pushing[client.clientId]"
                    class="setting-select"
                    @change="(e) => pushSetting(client.clientId, { scene: (e.target as HTMLSelectElement).value as VisualizerScene })"
                  >
                    <option v-for="scene in VISUALIZER_SCENES" :key="scene" :value="scene">{{ sceneNames[scene] }}</option>
                  </select>
                </div>
                <div class="setting-group">
                  <label class="setting-label" :for="`render-quality-${client.clientId}`">Render quality</label>
                  <select
                    :id="`render-quality-${client.clientId}`"
                    :value="client.visualizerRenderScale ?? ''"
                    :disabled="pushing[client.clientId]"
                    class="setting-select"
                    @change="changeRenderQuality(client.clientId, $event)"
                  >
                    <option value="">Default</option>
                    <option v-for="scale in VISUALIZER_RENDER_SCALES" :key="scale" :value="scale">{{ renderQualityNames[scale] }}</option>
                  </select>
                </div>
              </template>

              <div class="setting-group">
                <label class="setting-label">Font</label>
                <select
                  :value="client.font"
                  :disabled="pushing[client.clientId]"
                  class="setting-select"
                  @change="(e) => pushSetting(client.clientId, { font: (e.target as HTMLSelectElement).value as FontType })"
                >
                  <option v-for="f in FONTS" :key="f" :value="f">
                    {{ getFontDisplayName(f) }}
                  </option>
                </select>
              </div>

              <div class="setting-group">
                <label v-if="getBackgroundOptions(client.layout).length" class="setting-label" :for="`background-${client.clientId}`">Background</label>
                <span v-else class="setting-label">Background</span>
                <select
                  v-if="getBackgroundOptions(client.layout).length"
                  :id="`background-${client.clientId}`"
                  :value="client.background"
                  :disabled="pushing[client.clientId]"
                  class="setting-select"
                  @change="(e) => pushSetting(client.clientId, { background: (e.target as HTMLSelectElement).value as BackgroundType })"
                >
                  <option
                    v-if="effectiveBackground(client) !== client.background"
                    :value="client.background"
                    disabled
                  >
                    {{ getBackgroundDisplayName(client.layout, effectiveBackground(client)) }} (fallback)
                  </option>
                  <optgroup v-for="group in backgroundGroups(client)" :key="group.label" :label="group.label">
                    <option v-for="b in group.options" :key="b" :value="b">
                      {{ getBackgroundDisplayName(client.layout, b) }}
                    </option>
                  </optgroup>
                </select>
                <p class="field-hint">{{ getBackgroundHint(client.layout, client.background) }}</p>
              </div>
            </div>

            <!-- Per-screen scale overrides -->
            <div class="card-overrides">
              <div class="override-row">
                <label class="override-label">
                  <input
                    type="checkbox"
                    :checked="client.fontScaleOverride !== null && client.fontScaleOverride !== undefined"
                    @change="toggleClientFontScale(client.clientId, client)"
                  />
                  Font Scale
                </label>
                <div v-if="client.fontScaleOverride !== null && client.fontScaleOverride !== undefined" class="override-slider">
                  <input
                    type="range"
                    min="0.75"
                    max="1.5"
                    step="0.05"
                    :value="client.fontScaleOverride"
                    @input="(e) => onClientFontScaleChange(client.clientId, e)"
                  />
                  <span class="override-value">{{ client.fontScaleOverride?.toFixed(2) }}x</span>
                </div>
                <span v-else class="override-global">Global</span>
              </div>

              <div class="override-row">
                <label class="override-label">
                  <input
                    type="checkbox"
                    :checked="client.artworkScaleOverride !== null && client.artworkScaleOverride !== undefined"
                    @change="toggleClientArtworkScale(client.clientId, client)"
                  />
                  Artwork Scale
                </label>
                <div v-if="client.artworkScaleOverride !== null && client.artworkScaleOverride !== undefined" class="override-slider">
                  <input
                    type="range"
                    min="50"
                    max="100"
                    step="5"
                    :value="client.artworkScaleOverride"
                    @input="(e) => onClientArtworkScaleChange(client.clientId, e)"
                  />
                  <span class="override-value">{{ client.artworkScaleOverride }}%</span>
                </div>
                <span v-else class="override-global">Global</span>
              </div>

              <div class="override-row">
                <label class="override-label">
                  <input
                    type="checkbox"
                    :checked="client.lockInteractions === true"
                    @change="(e) => toggleClientLockInteractions(client.clientId, e)"
                  />
                  Disable tap controls
                </label>
              </div>

              <div class="override-row">
                <label class="override-label">
                  <input
                    type="checkbox"
                    :checked="client.showRatingMetadata !== false"
                    @change="(e) => toggleClientRatingMetadata(client.clientId, e)"
                  />
                  Ratings and favorites
                </label>
                <span class="label-hint">Box Set doesn't show ratings</span>
              </div>
            </div>

            <div v-if="pushing[client.clientId]" class="card-loading">
              <div class="loading-bar"></div>
            </div>
          </article>
        </div>
      </section>

      <!-- Facts Configuration Section -->
      <section v-if="activeSection === 'facts'" class="content-section">
        <header class="section-header">
          <div class="section-title">
            <h1>AI Facts Configuration</h1>
            <p class="section-desc">Configure AI-powered facts generation for the facts display layouts.</p>
          </div>
        </header>

        <div v-if="factsConfigLoading" class="loading-state">
          <div class="loading-spinner"></div>
          <span>Loading configuration...</span>
        </div>

        <div v-else class="config-layout">
          <div class="config-main">
            <CodexAccountPanel :active="activeSection === 'facts' || activeSection === 'test'" @capabilities="codexCapabilities = $event" />
            <!-- Provider Card -->
            <div class="config-card">
              <h2 class="card-title">AI Provider</h2>

              <div class="form-grid">
                <div class="form-field">
                  <label for="provider">Provider</label>
                  <select id="provider" :value="factsConfig.provider" @change="onProviderChange">
                    <option v-for="p in availableProviders" :key="p" :value="p">
                      {{ getProviderDisplayName(p) }}
                    </option>
                  </select>
                </div>

                <div class="form-field">
                  <label for="model">
                    {{ factsConfig.provider === 'local' ? 'Model Name' : 'Model' }}
                  </label>

                  <!-- Local LLM: Free-form text input -->
                  <template v-if="factsConfig.provider === 'local'">
                    <input
                      id="model"
                      type="text"
                      v-model="factsConfig.model"
                      placeholder="e.g., llama3.1, mistral, codellama"
                    />
                  </template>

                  <!-- OpenRouter: Dropdown with custom option -->
                  <template v-else-if="factsConfig.provider === 'openrouter'">
                    <select
                      id="model"
                      :value="isCustomModel ? 'custom' : factsConfig.model"
                      @change="onOpenRouterModelChange"
                    >
                      <option v-for="m in availableModels" :key="m" :value="m">
                        {{ m === 'custom' ? 'Custom...' : m }}
                      </option>
                    </select>

                    <!-- Custom model input -->
                    <input
                      v-if="factsConfig.model === 'custom' || isCustomModel || factsConfig.model === ''"
                      type="text"
                      v-model="factsConfig.model"
                      placeholder="e.g., meta-llama/llama-3.1-70b-instruct"
                      class="custom-model-input"
                    />
                  </template>

                  <!-- Anthropic/OpenAI: Standard dropdown -->
                  <template v-else>
                    <select id="model" :value="factsConfig.model" @change="onFactsModelChange">
                      <option v-if="hasUnlistedModel" :value="factsConfig.model">{{ factsConfig.model }} (saved model)</option>
                      <option v-for="m in availableModels" :key="m" :value="m">
                        {{ m }}{{ m === RECOMMENDED_OPENAI_FACTS_MODEL ? ' (recommended)' : '' }}
                      </option>
                    </select>
                  </template>
                </div>
              </div>

              <div v-if="factsConfig.provider !== 'codex' && factsConfig.provider !== 'openai_oauth'" class="form-field full-width">
                <label for="apiKey">
                  API Key
                  <span class="label-hint">
                    {{ factsConfig.provider === 'local'
                      ? 'Optional - only if your local server requires auth'
                      : 'Leave empty to use environment variable' }}
                  </span>
                </label>
                <div class="input-with-action">
                  <input
                    id="apiKey"
                    :type="showApiKey ? 'text' : 'password'"
                    v-model="factsConfig.apiKey"
                    @input="apiKeyDraftKnown = true"
                    placeholder="sk-..."
                    class="mono-input"
                  />
                  <button type="button" class="input-action" @click="showApiKey = !showApiKey">
                    <svg v-if="!showApiKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                      <circle cx="12" cy="12" r="3"/>
                    </svg>
                    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                  </button>
                </div>
              </div>

              <p v-if="factsConfig.provider === 'codex'" class="field-hint">
                Uses the connected ChatGPT account and web sources. Album research is reused across tracks.
                No API key or output-token cap applies; account model access and usage limits still apply.
              </p>

              <p v-if="factsConfig.provider === 'openai_oauth'" class="field-hint">
                Uses the connected ChatGPT subscription for text facts.
              </p>

              <!-- Local LLM Base URL -->
              <div v-if="factsConfig.provider === 'local'" class="form-field full-width">
                <label for="localBaseUrl">
                  Base URL
                  <span class="label-hint">Include /v1 for OpenAI-compatible endpoint</span>
                </label>
                <input
                  id="localBaseUrl"
                  type="text"
                  v-model="factsConfig.localBaseUrl"
                  placeholder="http://localhost:11434/v1"
                  class="mono-input"
                />
              </div>
            </div>

            <OpenAIOAuthAccountPanel v-if="factsConfig.provider === 'openai_oauth'" />

            <!-- Display Settings Card -->
            <div class="config-card">
              <h2 class="card-title">Display Settings</h2>

              <div class="form-grid">
                <div class="form-field">
                  <label for="factsCount">Facts per Track</label>
                  <div class="number-input">
                    <input
                      id="factsCount"
                      type="number"
                      v-model.number="factsConfig.factsCount"
                      min="1"
                      max="10"
                    />
                    <span class="number-hint">1-10</span>
                  </div>
                </div>

                <div class="form-field">
                  <label for="rotationInterval">Rotation Interval</label>
                  <div class="number-input">
                    <input
                      id="rotationInterval"
                      type="number"
                      v-model.number="factsConfig.rotationInterval"
                      min="5"
                      max="60"
                    />
                    <span class="number-hint">seconds</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Advanced Card -->
            <div class="config-card collapsible" :class="{ expanded: showAdvanced }">
              <button class="card-title-button" @click="showAdvanced = !showAdvanced">
                <h2 class="card-title">Advanced Settings</h2>
                <svg class="collapse-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              </button>

              <div v-if="showAdvanced" class="card-content">
                <div v-if="availableReasoningEfforts.length" class="form-field">
                  <label for="openaiReasoningEffort">Reasoning effort</label>
                  <select id="openaiReasoningEffort" v-model="selectedReasoningEffort">
                    <option v-for="effort in availableReasoningEfforts" :key="effort" :value="effort">
                      {{ reasoningLabels[effort] }}{{ effort === availableReasoningEfforts[0] ? ' (recommended)' : '' }}
                    </option>
                  </select>
                  <p class="field-hint">Use the recommended setting for short facts. Reasoning consumes the same token budget as the answer.</p>
                </div>

                <div v-if="factsConfig.provider !== 'codex' && factsConfig.provider !== 'openai_oauth'" class="form-field">
                  <label for="maxOutputTokens">Maximum output tokens</label>
                  <div class="number-input">
                    <input
                      id="maxOutputTokens"
                      type="number"
                      v-model.number="factsConfig.maxOutputTokens"
                      :min="MIN_OUTPUT_TOKENS"
                      :max="MAX_OUTPUT_TOKENS"
                      step="1"
                    />
                    <span class="number-hint">1-65,536</span>
                  </div>
                  <p class="field-hint">
                    This is a ceiling, not a target. For reasoning models it includes reasoning and visible output. Provider and model limits still apply.
                  </p>
                </div>

                <div v-if="factsConfig.provider !== 'codex' && factsConfig.provider !== 'openai_oauth'" class="form-field">
                  <button type="button" class="btn-secondary" @click="factsConfig.maxOutputTokens = recommendedOutputTokens">Use recommended ({{ recommendedOutputTokens }})</button>
                </div>

                <div class="form-field full-width">
                  <label for="prompt">Custom Prompt Template</label>
                  <textarea
                    id="prompt"
                    v-model="factsConfig.prompt"
                    rows="8"
                    class="mono-input"
                    placeholder="Custom prompt template..."
                  ></textarea>
                  <p class="field-hint">
                    Available placeholders: <code>{artist}</code>, <code>{album}</code>, <code>{title}</code>, <code>{factsCount}</code>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div class="config-sidebar">
            <div class="action-card">
              <button
                type="button"
                class="btn-primary"
                :disabled="factsConfigSaving"
                @click="saveFactsConfig"
              >
                <svg v-if="!factsConfigSaving" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
                  <polyline points="17 21 17 13 7 13 7 21"/>
                  <polyline points="7 3 7 8 15 8"/>
                </svg>
                <span v-if="factsConfigSaving" class="loading-dots">Saving</span>
                <span v-else>Save Configuration</span>
              </button>

              <button type="button" class="btn-secondary" @click="resetFactsConfig">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
                  <path d="M21 3v5h-5"/>
                  <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
                  <path d="M3 21v-5h5"/>
                </svg>
                Reset to Defaults
              </button>
            </div>

            <Transition name="message">
              <div v-if="factsConfigError" class="message-card error">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="15" y1="9" x2="9" y2="15"/>
                  <line x1="9" y1="9" x2="15" y2="15"/>
                </svg>
                <span>{{ factsConfigError }}</span>
              </div>
            </Transition>

            <Transition name="message">
              <div v-if="factsConfigSuccess" class="message-card success">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                  <polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
                <span>Configuration saved!</span>
              </div>
            </Transition>
          </div>
        </div>
      </section>

      <!-- Test Section -->
      <section v-if="activeSection === 'test'" class="content-section">
        <header class="section-header">
          <div class="section-title">
            <h1>Test Facts Generation</h1>
            <p class="section-desc">Enter track information to test your AI facts configuration.</p>
          </div>
        </header>

        <div class="test-layout">
          <div class="test-form-card">
            <h2 class="card-title">Track Information</h2>

            <div class="form-field">
              <label for="testArtist">Artist</label>
              <input id="testArtist" type="text" v-model="testArtist" placeholder="e.g. The Beatles" />
            </div>

            <div class="form-field">
              <label for="testAlbum">Album</label>
              <input id="testAlbum" type="text" v-model="testAlbum" placeholder="e.g. Abbey Road" />
            </div>

            <div class="form-field">
              <label for="testTitle">Track Title</label>
              <input id="testTitle" type="text" v-model="testTitle" placeholder="e.g. Come Together" />
            </div>

            <p class="test-help">Uses saved provider settings. Get Facts reuses cached results when available. Fresh research bypasses the cache and can take longer.</p>
            <div class="test-actions">
              <button
                type="button"
                class="btn-primary btn-test"
                :disabled="testRunning || !savedFactsProvider || !testArtist || !testAlbum || !testTitle"
                @click="runFactsTest(false)"
              >
                <svg v-if="!testRunning" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <polygon points="5 3 19 12 5 21 5 3"/>
                </svg>
                <span v-if="testRunning" class="loading-dots">Getting Facts</span>
                <span v-else>Get Facts</span>
              </button>
              <button
                type="button"
                class="btn-secondary btn-test"
                :disabled="testRunning || !savedFactsProvider || !testArtist || !testAlbum || !testTitle"
                @click="runFactsTest(true)"
              >
                {{ testFreshActionLabel }}
              </button>
            </div>
          </div>

          <div class="test-results">
            <div v-if="testError" class="message-card error">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="10"/>
                <line x1="15" y1="9" x2="9" y2="15"/>
                <line x1="9" y1="9" x2="15" y2="15"/>
              </svg>
              <span>{{ testError }}</span>
            </div>

            <div v-if="testResult" class="results-card">
              <header class="results-header">
                <h3>Generated Facts</h3>
                <div class="results-meta">
                  <span class="result-count">{{ testResult.length }} facts</span>
                  <span v-if="testDuration !== null" class="result-time">{{ formatTestDuration(testDuration) }}</span>
                  <span class="result-time result-cache-status">{{ getTestCacheStatus() }}</span>
                </div>
              </header>

              <ul class="facts-list">
                <li v-for="(fact, index) in testResult" :key="index">
                  <span class="fact-number">{{ index + 1 }}</span>
                  <div class="fact-text">{{ fact }}<FactSources :sources="testSources[index] ?? []" /></div>
                </li>
              </ul>
            </div>

            <div v-if="!testResult && !testError" class="results-placeholder">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="12" cy="12" r="10"/>
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/>
                <line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
              <p>Results will appear here</p>
            </div>
          </div>
        </div>
      </section>

      <!-- External Sources Section -->
      <section v-if="activeSection === 'sources'" class="content-section">
        <header class="section-header">
          <div class="section-title">
            <h1>External Sources</h1>
            <p class="section-desc">Manage external audio sources that connect via the API.</p>
          </div>
          <div class="section-stats">
            <div class="stat">
              <span class="stat-value">{{ externalZones.filter(z => z.source_status === 'connected').length }}</span>
              <span class="stat-label">Connected</span>
            </div>
            <div class="stat">
              <span class="stat-value">{{ externalZones.length }}</span>
              <span class="stat-label">Total</span>
            </div>
          </div>
        </header>

        <div v-if="sourcesLoading" class="loading-state">
          <div class="loading-spinner"></div>
          <span>Loading sources...</span>
        </div>

        <div v-else class="sources-layout">
          <div v-if="audioSignalControl?.configured" class="config-card">
            <div class="audio-signal-heading">
              <div>
                <h2 class="card-title">Audio meter helpers</h2>
                <p class="card-desc">Pair each playback device with the Roon area it measures.</p>
              </div>
              <button
                type="button"
                class="btn-small"
                :disabled="audioSignalMutationBusy"
                @click="refreshAudioSignalControl"
              >{{ audioSignalSaving.refresh ? 'Refreshing...' : 'Refresh areas' }}</button>
            </div>
            <p v-if="audioSignalControlError" role="alert" class="message-card error">{{ audioSignalControlError }}</p>

            <div v-if="audioSignalControl.helpers.length === 0" class="audio-signal-empty">
              No helpers registered yet.
            </div>

            <article
              v-for="helper in audioSignalControl.helpers"
              :key="helper.id"
              class="audio-helper-row"
            >
              <div class="audio-helper-title">
                <div>
                  <h3>{{ helper.name }}</h3>
                  <span class="audio-helper-state" :class="'audio-helper-state--' + helper.mode">
                    {{ helper.mode === 'running' ? 'Enabled' : helper.mode === 'paused' ? 'Paused' : 'Disabled' }}
                  </span>
                </div>
                <button
                  v-if="helper.id !== 'legacy'"
                  type="button"
                  class="btn-small btn-warning"
                  :disabled="audioSignalMutationBusy"
                  @click="removeAudioSignalHelper(helper)"
                >Remove</button>
              </div>

              <div class="audio-helper-controls">
                <div class="form-field">
                  <label :for="'audio-helper-area-' + helper.id">Roon area</label>
                  <select
                    :id="'audio-helper-area-' + helper.id"
                    :value="helper.outputId ?? ''"
                    :disabled="audioSignalMutationBusy || audioSignalControl.outputs.length === 0"
                    @change="selectAudioSignalOutput(helper.id, $event)"
                  >
                    <option v-if="!helper.outputId" value="" disabled>Select an area</option>
                    <option
                      v-if="helper.outputId && !audioSignalControl.outputs.some(output => output.output_id === helper.outputId)"
                      :value="helper.outputId"
                    >Previously selected area (currently unavailable)</option>
                    <option
                      v-for="output in audioSignalControl.outputs"
                      :key="output.output_id"
                      :value="output.output_id"
                      :disabled="audioSignalOutputAssigned(output.output_id, helper.id)"
                    >{{ audioSignalOutputLabel(output) }}</option>
                  </select>
                </div>

                <div class="audio-signal-actions">
                  <button
                    v-if="helper.mode === 'disabled'"
                    type="button"
                    class="btn-small"
                    :disabled="audioSignalMutationBusy"
                    @click="saveAudioSignalHelper(helper.id, { mode: 'running' })"
                  >{{ audioSignalSaving[helper.id] ? 'Saving...' : 'Allow helper' }}</button>
                  <template v-else>
                    <button
                      type="button"
                      class="btn-small"
                      :disabled="audioSignalMutationBusy"
                      @click="toggleAudioSignalHelper(helper)"
                    >{{ audioSignalSaving[helper.id] ? 'Saving...' : helper.mode === 'running' ? 'Pause' : 'Resume' }}</button>
                    <button
                      type="button"
                      class="btn-small btn-warning"
                      :disabled="audioSignalMutationBusy"
                      @click="saveAudioSignalHelper(helper.id, { mode: 'disabled' })"
                    >Disable</button>
                  </template>
                </div>
              </div>
              <dl class="audio-helper-runtime">
                <div>
                  <dt>Machine</dt>
                  <dd>{{ audioSignalMachine(helper) }}</dd>
                </div>
                <div v-if="helper.runtime?.address">
                  <dt>IP address</dt>
                  <dd>{{ helper.runtime.address }}</dd>
                </div>
                <div>
                  <dt>Last contact</dt>
                  <dd>{{ helper.runtime ? formatLastSeen(helper.runtime.lastSeenAt) : 'Not seen yet' }}</dd>
                </div>
                <div>
                  <dt>Last measured DAC</dt>
                  <dd>{{ audioSignalDac(helper) ?? 'Waiting for audio' }}</dd>
                </div>
              </dl>
              <p class="toggle-desc">
                {{ helper.mode === 'disabled'
                  ? 'Allow this helper here, then start its service on the playback device.'
                  : helper.outputId
                    ? 'Meter-enabled displays set to this Roon area use this helper.'
                    : 'Choose the Roon area connected to this helper’s DAC.' }}
              </p>
            </article>

            <div v-if="newAudioSignalToken" class="message-card success audio-helper-token">
              <div>
                <strong>Helper token created</strong>
                <p>The helper reuses this credential. Copy it now because it will not be shown again.</p>
                <code>{{ newAudioSignalToken }}</code>
              </div>
              <button type="button" class="btn-small" @click="copyAudioSignalToken">
                {{ newAudioSignalTokenCopied ? 'Copied' : 'Copy token' }}
              </button>
            </div>

            <form class="audio-helper-registration" @submit.prevent="registerAudioSignalHelper">
              <h3>Add helper</h3>
              <div class="audio-helper-registration-fields">
                <div class="form-field">
                  <label for="new-audio-helper-name">Helper name</label>
                  <input
                    id="new-audio-helper-name"
                    v-model="newAudioSignalHelperName"
                    type="text"
                    maxlength="64"
                    placeholder="HiFi Raspberry Pi"
                    autocomplete="off"
                  />
                </div>
                <div class="form-field">
                  <label for="new-audio-helper-area">Roon area</label>
                  <select id="new-audio-helper-area" v-model="newAudioSignalOutputId">
                    <option value="" disabled>Select an area</option>
                    <option
                      v-for="output in audioSignalControl.outputs"
                      :key="output.output_id"
                      :value="output.output_id"
                      :disabled="audioSignalOutputAssigned(output.output_id)"
                    >{{ audioSignalOutputLabel(output) }}</option>
                  </select>
                </div>
                <button
                  type="submit"
                  class="btn-primary btn-small"
                  :disabled="audioSignalMutationBusy || !newAudioSignalHelperName.trim() || !newAudioSignalOutputId"
                >{{ registeringAudioSignalHelper ? 'Adding...' : 'Add helper' }}</button>
              </div>
              <p class="toggle-desc">The token is shown once and reused by this helper.</p>
            </form>
          </div>

          <!-- API Key Configuration Card -->
          <div class="config-card">
            <h2 class="card-title">API Configuration</h2>

            <p v-if="sourcesError" role="alert" class="message-card error">{{ sourcesError }}</p>
            <div v-if="sourcesConfig.hasApiKey" class="api-key-section form-field">
              <label for="sources-current-key" class="setting-label">Current API key</label>
              <input id="sources-current-key" v-model="sourcesCurrentKey" type="password" autocomplete="off" class="mono-input" />
              <p class="toggle-desc">Enter your current key to change protection, regenerate the key, or delete zones. It is kept only until you leave this page.</p>
            </div>

            <div class="toggle-setting">
              <div class="toggle-info">
                <label class="toggle-label">Require API Key</label>
                <p class="toggle-desc">When enabled, external sources must provide a valid API key to connect.</p>
              </div>
              <button
                class="toggle-switch"
                :class="{ active: sourcesConfig.requireApiKey }"
                :disabled="sourcesConfigSaving || (!sourcesConfig.requireApiKey && !sourcesCurrentKey)"
                @click="toggleRequireApiKey"
              >
                <span class="toggle-knob"></span>
              </button>
            </div>

            <div class="api-key-section">
              <label class="setting-label">API Key</label>
              <div v-if="sourcesConfig.hasApiKey" class="api-key-display">
                <code class="api-key-value">{{ sourcesConfig.apiKey }}</code>
                <div class="api-key-actions">
                  <button class="btn-small" @click="copyApiKey" :disabled="apiKeyCopied || !generatedSourceKey">
                    <svg v-if="!apiKeyCopied" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                    </svg>
                    <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                    {{ apiKeyCopied ? 'Copied' : 'Copy' }}
                  </button>
                  <button class="btn-small btn-warning" @click="generateApiKey" :disabled="generatingApiKey">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
                      <path d="M21 3v5h-5"/>
                      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
                      <path d="M3 21v-5h5"/>
                    </svg>
                    {{ generatingApiKey ? 'Regenerating...' : 'Regenerate' }}
                  </button>
                </div>
              </div>
              <div v-else class="api-key-generate">
                <p class="no-key-message">No API key has been generated yet.</p>
                <button class="btn-primary btn-small" @click="generateApiKey" :disabled="generatingApiKey">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>
                  </svg>
                  {{ generatingApiKey ? 'Generating...' : 'Generate API Key' }}
                </button>
              </div>
            </div>
          </div>

          <!-- External Zones Table -->
          <div class="config-card">
            <h2 class="card-title">External Zones</h2>

            <div v-if="externalZones.length === 0" class="empty-state-inline">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <path d="M21 12a9 9 0 0 1-9 9m9-9a9 9 0 0 0-9-9m9 9H3m9 9a9 9 0 0 1-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 0 1 9-9"/>
              </svg>
              <p>No external zones registered yet.</p>
            </div>

            <table v-else class="zones-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Zone ID</th>
                  <th>Status</th>
                  <th>Last Seen</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="zone in externalZones" :key="zone.zone_id">
                  <td class="zone-name">{{ zone.zone_name }}</td>
                  <td class="zone-id"><code>{{ zone.zone_id }}</code></td>
                  <td>
                    <span class="status-badge" :class="zone.source_status">
                      {{ zone.source_status === 'connected' ? 'Connected' : 'Disconnected' }}
                    </span>
                  </td>
                  <td class="zone-last-seen">{{ formatLastSeen(zone.last_seen) }}</td>
                  <td class="zone-actions">
                    <button
                      class="btn-icon btn-delete"
                      :disabled="deletingZone === zone.zone_id"
                      @click="deleteExternalZone(zone.zone_id)"
                      title="Delete zone"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="3 6 5 6 21 6"/>
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                        <line x1="10" y1="11" x2="10" y2="17"/>
                        <line x1="14" y1="11" x2="14" y2="17"/>
                      </svg>
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- Display Settings Section -->
      <section v-if="activeSection === 'display'" class="content-section">
        <header class="section-header">
          <div class="section-title">
            <h1>Display Settings</h1>
            <p class="section-desc">Adjust global display appearance settings.</p>
          </div>
        </header>

        <div v-if="displaySettingsLoading" class="loading-state">
          <div class="loading-spinner"></div>
          <span>Loading settings...</span>
        </div>

        <template v-else>
          <p v-if="displaySettingsError" role="alert" class="message-card error">
            {{ displaySettingsError }}
          </p>

        <div class="config-card">
          <h2 class="card-title">Font Scale</h2>
          <p class="card-desc">Adjust the global font size multiplier. Individual screens can override this setting.</p>

          <div class="slider-field">
            <div class="slider-header">
              <label for="fontScale">Scale Factor</label>
              <span class="slider-value">{{ displaySettings.fontScale.toFixed(2) }}x</span>
            </div>
            <input
              id="fontScale"
              type="range"
              min="0.75"
              max="1.5"
              step="0.05"
              :value="displaySettings.fontScale"
              @input="onFontScaleChange"
              class="slider-input"
            />
            <div class="slider-labels">
              <span>0.75x</span>
              <span>1.0x</span>
              <span>1.5x</span>
            </div>
          </div>

          <div v-if="displaySettingsSaving" class="saving-indicator">
            Saving...
          </div>
        </div>

        <div class="config-card">
          <h2 class="card-title">Artwork Scale</h2>
          <p class="card-desc">Adjust the global artwork size. Individual screens can override this setting.</p>
          <p class="card-hint">Applies to: Detailed, Ambient, Basic, Cover, and Facts Columns layouts. Layouts that use artwork as a full-screen background (Fullscreen, Minimal, Facts Overlay, Facts Carousel) are not affected.</p>

          <div class="slider-field">
            <div class="slider-header">
              <label for="artworkScale">Scale</label>
              <span class="slider-value">{{ displaySettings.artworkScale }}%</span>
            </div>
            <input
              id="artworkScale"
              type="range"
              min="50"
              max="100"
              step="5"
              :value="displaySettings.artworkScale"
              @input="onArtworkScaleChange"
              class="slider-input"
            />
            <div class="slider-labels">
              <span>50%</span>
              <span>75%</span>
              <span>100%</span>
            </div>
          </div>

          <div v-if="displaySettingsSaving" class="saving-indicator">
            Saving...
          </div>
        </div>

        <div class="config-card">
          <h2 class="card-title">Smart Idle</h2>
          <p class="card-desc">Show an idle presentation after the selected zone has been paused or stopped. Playback returns immediately when music resumes.</p>

          <div class="form-grid idle-settings-grid">
            <div class="form-field">
              <label for="idleMode">Idle presentation</label>
              <select id="idleMode" v-model="displaySettings.idleMode" @change="onDisplaySettingChange">
                <option value="off">Off</option>
                <option value="clock">Clock</option>
                <option value="black">Black screen</option>
                <option value="layout">Selected layout</option>
              </select>
            </div>
            <div v-if="displaySettings.idleMode === 'layout'" class="form-field">
              <label for="idleLayout">Idle layout</label>
              <select id="idleLayout" v-model="displaySettings.idleLayout" @change="onDisplaySettingChange">
                <option v-for="layoutOption in LAYOUTS" :key="layoutOption" :value="layoutOption">
                  {{ getLayoutDisplayName(layoutOption) }}
                </option>
              </select>
            </div>
            <div class="form-field">
              <label for="idleDelayMinutes">Delay (minutes)</label>
              <input
                id="idleDelayMinutes"
                v-model.number="displaySettings.idleDelayMinutes"
                type="number"
                min="1"
                max="60"
                step="1"
                :disabled="displaySettings.idleMode === 'off'"
                @change="onDisplaySettingChange"
              />
            </div>
          </div>

          <div class="toggle-setting">
            <div class="toggle-info">
              <label class="toggle-label">Night dimming</label>
              <p class="toggle-desc">Dim this display page during a local-time schedule. This does not control the device screen or power.</p>
            </div>
            <button
              type="button"
              class="toggle-switch"
              :class="{ active: displaySettings.nightDimmingEnabled }"
              :aria-pressed="displaySettings.nightDimmingEnabled"
              @click="displaySettings.nightDimmingEnabled = !displaySettings.nightDimmingEnabled; onDisplaySettingChange()"
            ><span class="toggle-knob"></span></button>
          </div>

          <div v-if="displaySettings.nightDimmingEnabled" class="form-grid idle-settings-grid">
            <div class="form-field">
              <label for="nightDimmingStart">Starts</label>
              <input id="nightDimmingStart" v-model="displaySettings.nightDimmingStart" type="time" @change="onDisplaySettingChange" />
            </div>
            <div class="form-field">
              <label for="nightDimmingEnd">Ends</label>
              <input id="nightDimmingEnd" v-model="displaySettings.nightDimmingEnd" type="time" @change="onDisplaySettingChange" />
            </div>
            <div class="form-field full-width">
              <label for="nightBrightness">Page brightness: {{ displaySettings.nightBrightness }}%</label>
              <input
                id="nightBrightness"
                v-model.number="displaySettings.nightBrightness"
                type="range"
                min="1"
                max="100"
                step="1"
                class="slider-input"
                @input="onDisplaySettingChange"
              />
            </div>
          </div>

          <div v-if="displaySettingsSaving" class="saving-indicator">Saving...</div>
        </div>
        </template>
      </section>
    </main>
  </div>
</template>

<style scoped>
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=JetBrains+Mono:wght@400;500&display=swap');

/* === Base Variables === */
.admin-shell {
  --bg-base: #0a0a0b;
  --bg-elevated: #111113;
  --bg-surface: #18181b;
  --bg-hover: #27272a;
  --border-subtle: #27272a;
  --border-default: #3f3f46;
  --text-primary: #fafafa;
  --text-secondary: #a1a1aa;
  --text-muted: #71717a;
  --accent-primary: #f59e0b;
  --accent-primary-hover: #d97706;
  --accent-success: #10b981;
  --accent-error: #ef4444;
  --accent-info: #3b82f6;
  --font-sans: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: 'JetBrains Mono', 'SF Mono', Consolas, monospace;
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.3);
  --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.4);
  --transition: 150ms ease;
}

/* === Shell Layout === */
.admin-shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-base);
  color: var(--text-primary);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.5;
}

/* === Sidebar === */
.sidebar {
  width: 240px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-elevated);
  border-right: 1px solid var(--border-subtle);
}

.sidebar-header {
  padding: 20px;
  border-bottom: 1px solid var(--border-subtle);
}

.logo {
  display: flex;
  align-items: center;
  gap: 12px;
}

.logo-icon {
  width: 32px;
  height: 32px;
  color: var(--accent-primary);
}

.logo-text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.logo-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.logo-subtitle {
  font-size: 12px;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.1em;
}

.sidebar-nav {
  flex: 1;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  background: transparent;
  border: none;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all var(--transition);
  text-align: left;
}

.nav-item svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.nav-item.active {
  background: var(--accent-primary);
  color: #000;
}

.nav-item.active svg {
  stroke: #000;
}

.nav-badge {
  margin-left: auto;
  padding: 2px 8px;
  background: var(--bg-hover);
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
}

.nav-item.active .nav-badge {
  background: rgba(0, 0, 0, 0.2);
}

.sidebar-footer {
  padding: 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.back-link {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  color: var(--text-muted);
  text-decoration: none;
  border-radius: var(--radius-md);
  font-size: 13px;
  transition: all var(--transition);
}

.back-link svg {
  width: 16px;
  height: 16px;
}

.back-link:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  font-size: 12px;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-muted);
}

.status-indicator.connected .status-dot {
  background: var(--accent-success);
  box-shadow: 0 0 8px var(--accent-success);
}

.status-indicator.waiting-roon .status-dot {
  background: var(--accent-primary);
  animation: pulse 1.5s ease-in-out infinite;
}

.status-indicator.connecting .status-dot {
  background: var(--text-muted);
  animation: pulse 1s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}

.status-text {
  color: var(--text-secondary);
}

/* === Main Content === */
.main-content {
  flex: 1;
  min-height: 0; /* Required for flex children to scroll */
  overflow-y: auto;
  padding: 32px;
}

.content-section {
  max-width: 1200px;
  margin: 0 auto;
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 32px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--border-subtle);
}

.section-title h1 {
  margin: 0 0 8px 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.section-desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 15px;
}

.section-stats {
  display: flex;
  gap: 24px;
}

.stat {
  text-align: right;
}

.stat-value {
  display: block;
  font-size: 32px;
  font-weight: 700;
  color: var(--accent-primary);
  line-height: 1;
  font-family: var(--font-mono);
}

.stat-label {
  font-size: 12px;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

/* === Empty State === */
.empty-state {
  text-align: center;
  padding: 64px 32px;
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-default);
}

.empty-icon {
  width: 64px;
  height: 64px;
  margin: 0 auto 16px;
  color: var(--text-muted);
}

.empty-icon svg {
  width: 100%;
  height: 100%;
}

.empty-state h3 {
  margin: 0 0 8px 0;
  font-size: 18px;
  font-weight: 600;
}

.empty-state p {
  margin: 0;
  color: var(--text-muted);
  font-size: 14px;
}

/* === Client Cards Grid === */
.clients-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 20px;
}

.client-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-subtle);
  overflow: hidden;
  transition: border-color var(--transition), box-shadow var(--transition);
  position: relative;
}

.client-card:hover {
  border-color: var(--border-default);
}

.card-header {
  padding: 20px;
  border-bottom: 1px solid var(--border-subtle);
}

.client-identity {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.client-name {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  flex: 1;
}

.client-name.unnamed {
  color: var(--text-muted);
  font-style: italic;
}

.name-input {
  flex: 1;
  padding: 8px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--accent-primary);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
}

.name-input:focus {
  outline: none;
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.2);
}

.name-actions {
  display: flex;
  gap: 4px;
}

.btn-icon {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  transition: all var(--transition);
}

.btn-icon svg {
  width: 16px;
  height: 16px;
}

.btn-icon:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.btn-icon.btn-confirm:hover {
  background: var(--accent-success);
  color: #fff;
}

.btn-icon.btn-cancel:hover {
  background: var(--accent-error);
  color: #fff;
}

.client-meta {
  display: flex;
  gap: 16px;
}

.meta-item {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-muted);
}

.meta-item svg {
  width: 14px;
  height: 14px;
}

.card-body {
  padding: 20px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.setting-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.setting-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.setting-select {
  padding: 10px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 13px;
  font-family: inherit;
  cursor: pointer;
  transition: border-color var(--transition);
  width: 100%;
  box-sizing: border-box;
  min-width: 0;
}

.setting-select:hover:not(:disabled) {
  border-color: var(--border-default);
}

.setting-select:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.setting-select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.card-overrides {
  padding: 0.75rem 1rem;
  border-top: 1px solid var(--border-default);
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.override-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 28px;
}

.override-label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
  color: var(--text-secondary);
  white-space: nowrap;
  cursor: pointer;
  min-width: 120px;
}

.override-label input[type="checkbox"] {
  accent-color: var(--accent-primary);
}

.override-slider {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex: 1;
}

.override-slider input[type="range"] {
  flex: 1;
  height: 4px;
  accent-color: var(--accent-primary);
}

.override-value {
  font-size: 0.75rem;
  color: var(--text-tertiary);
  min-width: 40px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.override-global {
  font-size: 0.75rem;
  color: var(--text-tertiary);
  opacity: 0.6;
}

.card-loading {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 3px;
  background: var(--bg-surface);
  overflow: hidden;
}

.loading-bar {
  height: 100%;
  width: 30%;
  background: var(--accent-primary);
  animation: loading 1s ease-in-out infinite;
}

@keyframes loading {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(400%); }
}

/* === Configuration Layout === */
.config-layout {
  display: grid;
  grid-template-columns: 1fr 280px;
  gap: 24px;
  align-items: start;
}

.config-main {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.config-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-subtle);
  padding: 24px;
}

.card-title {
  margin: 0 0 20px 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.form-field.full-width {
  grid-column: 1 / -1;
}

.form-field label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
}

.label-hint {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-muted);
  margin-left: 8px;
}

.form-field input,
.form-field select,
.form-field textarea {
  padding: 10px 14px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  transition: border-color var(--transition);
  min-width: 0; /* Allow shrinking in flex/grid */
  box-sizing: border-box;
}

.form-field input:hover,
.form-field select:hover,
.form-field textarea:hover {
  border-color: var(--border-default);
}

.form-field input:focus,
.form-field select:focus,
.form-field textarea:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.mono-input {
  font-family: var(--font-mono) !important;
  font-size: 13px !important;
}

.input-with-action {
  display: flex;
  gap: 8px;
}

.input-with-action input {
  flex: 1;
}

.input-action {
  width: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  transition: all var(--transition);
}

.input-action svg {
  width: 18px;
  height: 18px;
}

.input-action:hover {
  border-color: var(--border-default);
  color: var(--text-primary);
}

.number-input {
  display: flex;
  align-items: center;
  gap: 8px;
}

.number-input input {
  width: 80px;
  min-width: 60px;
  max-width: 100px;
  text-align: center;
  flex-shrink: 0;
}

.number-hint {
  font-size: 12px;
  color: var(--text-muted);
}

.field-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 4px 0 0;
}

.field-hint code {
  padding: 2px 6px;
  background: var(--bg-surface);
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 11px;
}

/* Collapsible Card */
.collapsible .card-title-button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  margin: 0;
  background: none;
  border: none;
  cursor: pointer;
  color: inherit;
}

.collapsible .card-title-button .card-title {
  margin: 0;
}

.collapse-icon {
  width: 20px;
  height: 20px;
  color: var(--text-muted);
  transition: transform var(--transition);
}

.collapsible.expanded .collapse-icon {
  transform: rotate(180deg);
}

.collapsible .card-content {
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid var(--border-subtle);
}

/* Config Sidebar */
.config-sidebar {
  display: flex;
  flex-direction: column;
  gap: 16px;
  position: sticky;
  top: 32px;
}

.action-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-subtle);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.btn-primary,
.btn-secondary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 20px;
  border-radius: var(--radius-md);
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: all var(--transition);
  border: none;
}

.btn-primary svg,
.btn-secondary svg {
  width: 18px;
  height: 18px;
}

.btn-primary {
  background: var(--accent-primary);
  color: #000;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent-primary-hover);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-secondary {
  background: var(--bg-surface);
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
}

.btn-secondary:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.loading-dots::after {
  content: '';
  animation: dots 1.5s infinite;
}

@keyframes dots {
  0%, 20% { content: ''; }
  40% { content: '.'; }
  60% { content: '..'; }
  80%, 100% { content: '...'; }
}

.message-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  font-size: 13px;
  font-weight: 500;
}

.message-card svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}

.message-card.error {
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #fca5a5;
}

.message-card.success {
  background: rgba(16, 185, 129, 0.1);
  border: 1px solid rgba(16, 185, 129, 0.3);
  color: #6ee7b7;
}

.message-enter-active,
.message-leave-active {
  transition: all 0.3s ease;
}

.message-enter-from,
.message-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

/* === Loading State === */
.loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 64px;
  color: var(--text-muted);
}

.loading-spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--border-subtle);
  border-top-color: var(--accent-primary);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

/* === Test Layout === */
.test-layout {
  display: grid;
  grid-template-columns: 400px 1fr;
  gap: 24px;
  align-items: start;
}

.test-form-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-subtle);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.btn-test {
  margin-top: 8px;
}

.test-actions {
  display: flex;
  gap: 12px;
}

.test-actions .btn-test {
  flex: 1;
}

.test-help {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.5;
}

.test-results {
  min-height: 300px;
}

.results-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  height: 300px;
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px dashed var(--border-default);
  color: var(--text-muted);
}

.results-placeholder svg {
  width: 48px;
  height: 48px;
  opacity: 0.5;
}

.results-placeholder p {
  margin: 0;
  font-size: 14px;
}

.results-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  border: 1px solid var(--border-subtle);
  overflow: hidden;
}

.results-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 16px 20px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
}

.results-header h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.results-meta {
  display: flex;
  gap: 16px;
  font-size: 12px;
}

.result-count {
  color: var(--accent-primary);
  font-weight: 600;
}

.result-time {
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.facts-list {
  --fact-source-font-size: 0.8rem;
  list-style: none;
  margin: 0;
  padding: 0;
}

.facts-list li {
  display: flex;
  gap: 16px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border-subtle);
  transition: background var(--transition);
}

.facts-list li:last-child {
  border-bottom: none;
}

.facts-list li:hover {
  background: var(--bg-surface);
}

.fact-number {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-hover);
  border-radius: 50%;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.fact-text {
  font-size: 14px;
  line-height: 1.6;
  color: var(--text-secondary);
}

/* === Responsive === */
@media (max-width: 1200px) {
  .config-layout {
    grid-template-columns: 1fr;
  }

  .config-sidebar {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
  }

  .action-card {
    flex: 1;
    min-width: 200px;
  }
}

@media (max-width: 900px) {
  .test-layout {
    grid-template-columns: 1fr;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }

  .card-body {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 768px) {
  .admin-shell {
    flex-direction: column;
  }

  .sidebar {
    width: 100%;
    flex-direction: row;
    flex-wrap: wrap;
    flex-shrink: 0;
    border-right: none;
    border-bottom: 1px solid var(--border-subtle);
  }

  .sidebar-header {
    flex: 1;
    border-bottom: none;
  }

  .sidebar-nav {
    flex-direction: row;
    padding: 8px 12px;
    overflow-x: auto;
    flex: none;
  }

  .sidebar-footer {
    flex-direction: row;
    border-top: none;
    border-left: 1px solid var(--border-subtle);
  }

  .main-content {
    padding: 20px;
    -webkit-overflow-scrolling: touch;
  }

  .clients-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 500px) {
  .form-grid {
    grid-template-columns: 1fr;
    gap: 16px;
  }

  .form-field.full-width {
    grid-column: 1;
  }
}

/* === Sources Section === */
.sources-layout {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.toggle-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 16px 0;
  border-bottom: 1px solid var(--border-subtle);
}

.toggle-info {
  flex: 1;
}

.audio-signal-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.audio-signal-heading,
.audio-helper-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.audio-signal-heading {
  margin-bottom: 20px;
}

.audio-helper-row {
  padding: 18px 0;
  border-top: 1px solid var(--border-subtle);
}

.audio-helper-row h3,
.audio-helper-registration h3 {
  margin: 0;
  font-size: 15px;
}

.audio-helper-state {
  display: inline-block;
  margin-top: 4px;
  color: var(--text-muted);
  font-size: 12px;
}

.audio-helper-state--running {
  color: #6ee7b7;
}

.audio-helper-state--disabled {
  color: #fca5a5;
}

.audio-helper-controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 16px;
  margin-top: 14px;
}

.audio-helper-runtime {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 14px 0 10px;
}

.audio-helper-runtime div {
  min-width: 0;
}

.audio-helper-runtime dt {
  color: var(--text-muted);
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.audio-helper-runtime dd {
  overflow-wrap: anywhere;
  margin: 4px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.audio-signal-empty {
  padding: 16px 0;
  color: var(--text-muted);
}

.audio-helper-token {
  justify-content: space-between;
  margin-top: 16px;
}

.audio-helper-token p {
  margin: 4px 0 8px;
}

.audio-helper-token code {
  overflow-wrap: anywhere;
}

.audio-helper-registration {
  margin-top: 22px;
  padding-top: 20px;
  border-top: 1px solid var(--border-subtle);
}

.audio-helper-registration-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: end;
  gap: 12px;
  margin: 14px 0 8px;
}

.toggle-label {
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 4px;
}

@media (max-width: 500px) {
  .audio-signal-heading,
  .audio-helper-title {
    align-items: flex-start;
  }

  .audio-helper-controls,
  .audio-helper-registration-fields {
    grid-template-columns: 1fr;
  }

  .audio-helper-runtime {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .audio-signal-actions {
    justify-content: flex-start;
  }

  .audio-helper-token {
    align-items: flex-start;
    flex-direction: column;
  }
}

.toggle-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.toggle-switch {
  position: relative;
  width: 48px;
  height: 26px;
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  border-radius: 13px;
  cursor: pointer;
  transition: all var(--transition);
  flex-shrink: 0;
}

.toggle-switch:hover:not(:disabled) {
  border-color: var(--text-muted);
}

.toggle-switch.active {
  background: var(--accent-primary);
  border-color: var(--accent-primary);
}

.toggle-switch:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.toggle-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  background: var(--text-secondary);
  border-radius: 50%;
  transition: all var(--transition);
}

.toggle-switch.active .toggle-knob {
  left: 24px;
  background: #000;
}

.api-key-section {
  padding-top: 20px;
}

.api-key-display {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding: 12px 16px;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
}

.api-key-value {
  flex: 1;
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--text-secondary);
  word-break: break-all;
}

.api-key-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.api-key-generate {
  margin-top: 8px;
}

.no-key-message {
  margin: 0 0 12px 0;
  font-size: 13px;
  color: var(--text-muted);
}

.btn-small {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: all var(--transition);
}

.btn-small svg {
  width: 14px;
  height: 14px;
}

.btn-small:hover:not(:disabled) {
  background: var(--bg-hover);
  border-color: var(--border-default);
  color: var(--text-primary);
}

.btn-small:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-small.btn-warning:hover:not(:disabled) {
  background: rgba(245, 158, 11, 0.1);
  border-color: var(--accent-primary);
  color: var(--accent-primary);
}

.btn-primary.btn-small {
  background: var(--accent-primary);
  border-color: var(--accent-primary);
  color: #000;
}

.btn-primary.btn-small:hover:not(:disabled) {
  background: var(--accent-primary-hover);
  border-color: var(--accent-primary-hover);
}

.empty-state-inline {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px;
  color: var(--text-muted);
  text-align: center;
}

.empty-state-inline svg {
  width: 48px;
  height: 48px;
  opacity: 0.5;
}

.empty-state-inline p {
  margin: 0;
  font-size: 14px;
}

.zones-table {
  width: 100%;
  border-collapse: collapse;
}

.zones-table th,
.zones-table td {
  padding: 12px 16px;
  text-align: left;
  border-bottom: 1px solid var(--border-subtle);
}

.zones-table th {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  background: var(--bg-surface);
}

.zones-table tbody tr:hover {
  background: var(--bg-surface);
}

.zones-table tbody tr:last-child td {
  border-bottom: none;
}

.zone-name {
  font-weight: 500;
  color: var(--text-primary);
}

.zone-id code {
  padding: 4px 8px;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-secondary);
}

.zone-last-seen {
  color: var(--text-muted);
  font-size: 13px;
}

.zone-actions {
  width: 48px;
  text-align: right;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
}

.status-badge.connected {
  background: rgba(16, 185, 129, 0.1);
  color: var(--accent-success);
}

.status-badge.disconnected {
  background: var(--bg-surface);
  color: var(--text-muted);
}

.btn-icon.btn-delete:hover {
  background: rgba(239, 68, 68, 0.1);
  color: var(--accent-error);
}

.custom-model-input {
  margin-top: 8px;
  width: 100%;
}

/* === Slider Styles === */
.card-desc {
  margin: 0 0 24px 0;
  color: var(--text-muted);
  font-size: 14px;
}

.card-hint {
  margin: -16px 0 24px 0;
  color: var(--text-muted);
  font-size: 12px;
  opacity: 0.7;
  line-height: 1.4;
}

.slider-field {
  max-width: 400px;
}

.idle-settings-grid {
  max-width: 640px;
  margin-bottom: 12px;
}

.slider-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.slider-header label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
}

.slider-value {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 600;
  color: var(--accent-primary);
  min-width: 48px;
  text-align: right;
}

.slider-input {
  width: 100%;
  height: 6px;
  -webkit-appearance: none;
  appearance: none;
  background: var(--bg-surface);
  border-radius: 3px;
  outline: none;
}

.slider-input::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px;
  height: 20px;
  background: var(--accent-primary);
  border-radius: 50%;
  cursor: pointer;
  transition: transform 0.15s;
}

.slider-input::-webkit-slider-thumb:hover {
  transform: scale(1.1);
}

.slider-input::-moz-range-thumb {
  width: 20px;
  height: 20px;
  background: var(--accent-primary);
  border: none;
  border-radius: 50%;
  cursor: pointer;
}

.slider-labels {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 11px;
  color: var(--text-muted);
}

.saving-indicator {
  margin-top: 16px;
  font-size: 12px;
  color: var(--text-muted);
}
</style>
