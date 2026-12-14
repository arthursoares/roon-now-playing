<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  LAYOUTS,
  DEFAULT_CYCLE_LAYOUTS,
  FONTS,
  FONT_CONFIG,
  type LayoutType,
  type FontType,
  type BackgroundType,
  type ClientMetadata,
  type Zone,
} from '@roon-screen-cover/shared';
import { useWebSocket } from '../composables/useWebSocket';
import { getBackgroundOptions, getBackgroundHint, getBackgroundDisplayName, getEffectiveBackground, getLayoutDisplayName, LAYOUT_DESCRIPTIONS } from '../utils/layoutOptions';

const route = useRoute();
const friendlyName = computed(() => route.params.friendlyName as string);

const { state: wsState } = useWebSocket({ isAdmin: true });

const editingName = ref(false);
const editNameValue = ref('');
const saving = ref(false);
const error = ref<string | null>(null);

// Find the target screen from the admin client list
const screen = computed<ClientMetadata | null>(() => {
  return wsState.value.clients.find(
    (c) => c.friendlyName === friendlyName.value
  ) ?? null;
});

const isConnected = computed(() => screen.value !== null);

// Available zones from websocket state
const zones = computed<Zone[]>(() => wsState.value.zones);

function getFontDisplayName(font: FontType): string {
  return FONT_CONFIG[font]?.displayName || font;
}

const effectiveBackground = computed(() => screen.value ? getEffectiveBackground(screen.value.layout, screen.value.background) : 'black');

function startEditName(): void {
  editingName.value = true;
  editNameValue.value = screen.value?.friendlyName || friendlyName.value;
}

function cancelEditName(): void {
  editingName.value = false;
  editNameValue.value = '';
}

async function saveName(): Promise<void> {
  if (!screen.value) return;
  saving.value = true;
  try {
    await fetch(`/api/admin/clients/${screen.value.clientId}/name`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editNameValue.value || null }),
    });
    editingName.value = false;
  } catch (err) {
    console.error('Failed to save name:', err);
  } finally {
    saving.value = false;
  }
}

async function pushSetting(
  setting: { layout?: LayoutType; font?: FontType; background?: BackgroundType; zoneId?: string; fontScaleOverride?: number | null; artworkScaleOverride?: number | null; enabledLayouts?: LayoutType[] | null; lockInteractions?: boolean; showRatingMetadata?: boolean }
): Promise<void> {
  if (!screen.value) return;
  saving.value = true;
  try {
    const resp = await fetch(`/api/admin/clients/${screen.value.clientId}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(setting),
    });
    if (!resp.ok) {
      const data = await resp.json();
      error.value = data.error || 'Failed to push setting';
    }
  } catch (err) {
    console.error('Failed to push setting:', err);
    error.value = 'Network error';
  } finally {
    saving.value = false;
  }
}

function toggleFontScaleOverride(event: Event): void {
  const useGlobal = (event.target as HTMLInputElement).checked;
  pushSetting({ fontScaleOverride: useGlobal ? null : 1.0 });
}

let fontScaleTimeout: ReturnType<typeof setTimeout> | null = null;

function onFontScaleOverrideChange(event: Event): void {
  const value = parseFloat((event.target as HTMLInputElement).value);
  if (fontScaleTimeout) clearTimeout(fontScaleTimeout);
  fontScaleTimeout = setTimeout(() => {
    pushSetting({ fontScaleOverride: value });
  }, 300);
}

function toggleArtworkScaleOverride(event: Event): void {
  const useGlobal = (event.target as HTMLInputElement).checked;
  pushSetting({ artworkScaleOverride: useGlobal ? null : 100 });
}

function toggleLockInteractions(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  pushSetting({ lockInteractions: checked });
}

function toggleRatingMetadata(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  pushSetting({ showRatingMetadata: checked });
}

let artworkScaleTimeout: ReturnType<typeof setTimeout> | null = null;

function onArtworkScaleOverrideChange(event: Event): void {
  const value = parseInt((event.target as HTMLInputElement).value, 10);
  if (artworkScaleTimeout) clearTimeout(artworkScaleTimeout);
  artworkScaleTimeout = setTimeout(() => {
    pushSetting({ artworkScaleOverride: value });
  }, 300);
}

const cycleLayouts = computed<readonly LayoutType[]>(() => screen.value?.enabledLayouts ?? DEFAULT_CYCLE_LAYOUTS);

function toggleLayout(layoutName: LayoutType): void {
  const current = cycleLayouts.value;
  const updated = current.includes(layoutName)
    ? current.filter((layout) => layout !== layoutName)
    : [...current, layoutName];
  if (updated.length === 0) return;
  pushSetting({ enabledLayouts: updated });
}

function selectAllLayouts(): void {
  pushSetting({ enabledLayouts: [...LAYOUTS] });
}

// Auto-clear errors
watch(error, (val) => {
  if (val) {
    setTimeout(() => { error.value = null; }, 3000);
  }
});

</script>

<template>
  <div class="screen-config">
    <header class="config-header">
      <a href="/admin" class="back-link">&larr; All Screens</a>
    </header>

    <main class="config-main">
      <!-- Screen name -->
      <section class="config-section">
        <div class="screen-name-row">
          <template v-if="editingName">
            <input
              v-model="editNameValue"
              class="name-input"
              placeholder="Screen name"
              @keyup.enter="saveName"
              @keyup.escape="cancelEditName"
            />
            <button class="btn btn-small" @click="saveName" :disabled="saving">Save</button>
            <button class="btn btn-small btn-ghost" @click="cancelEditName">Cancel</button>
          </template>
          <template v-else>
            <h1 class="screen-name">{{ screen?.friendlyName || friendlyName }}</h1>
            <button v-if="isConnected" class="btn btn-small btn-ghost" @click="startEditName">Rename</button>
          </template>
        </div>
        <div class="connection-badge" :class="{ connected: isConnected }">
          {{ isConnected ? 'Connected' : 'Offline' }}
        </div>
      </section>

      <template v-if="isConnected && screen">
        <!-- Zone picker -->
        <section class="config-section">
          <label class="config-label">Zone</label>
          <div class="option-grid">
            <button
              v-for="zone in zones"
              :key="zone.id"
              class="option-btn"
              :class="{ active: screen.zoneId === zone.id }"
              @click="pushSetting({ zoneId: zone.id })"
            >
              {{ zone.display_name }}
            </button>
          </div>
          <p v-if="zones.length === 0" class="empty-hint">No zones available yet</p>
        </section>

        <!-- Layout picker -->
        <section class="config-section">
          <label class="config-label">Layout</label>
          <div class="option-grid">
            <button
              v-for="l in LAYOUTS"
              :key="l"
              class="option-btn"
              :class="{ active: screen.layout === l }"
              :aria-pressed="screen.layout === l"
              :title="LAYOUT_DESCRIPTIONS[l]"
              @click="pushSetting({ layout: l })"
            >
              {{ getLayoutDisplayName(l) }}
            </button>
          </div>
          <p class="config-hint">{{ LAYOUT_DESCRIPTIONS[screen.layout] }}</p>
        </section>

        <!-- Background picker -->
        <section class="config-section">
          <label class="config-label">Background</label>
          <div v-if="getBackgroundOptions(screen.layout).length" class="option-grid">
            <button
              v-for="bg in getBackgroundOptions(screen.layout)"
              :key="bg"
              class="option-btn"
              :class="{ active: effectiveBackground === bg }"
              :aria-pressed="effectiveBackground === bg"
              @click="pushSetting({ background: bg })"
            >
              {{ getBackgroundDisplayName(screen.layout, bg) }}
            </button>
          </div>
          <p class="config-hint">{{ getBackgroundHint(screen.layout, screen.background) }}</p>
        </section>

        <!-- Font picker -->
        <section class="config-section">
          <label class="config-label">Font</label>
          <div class="option-grid">
            <button
              v-for="f in FONTS"
              :key="f"
              class="option-btn"
              :class="{ active: screen.font === f }"
              @click="pushSetting({ font: f })"
            >
              {{ getFontDisplayName(f) }}
            </button>
          </div>
        </section>

        <!-- Font Scale Override -->
        <section class="config-section">
          <label class="config-label">Font Scale</label>

          <div class="override-toggle">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="screen.fontScaleOverride === null || screen.fontScaleOverride === undefined"
                @change="toggleFontScaleOverride"
              />
              Use global setting
            </label>
          </div>

          <div v-if="screen.fontScaleOverride !== null && screen.fontScaleOverride !== undefined" class="slider-compact">
            <input
              type="range"
              min="0.75"
              max="1.5"
              step="0.05"
              :value="screen.fontScaleOverride"
              @input="onFontScaleOverrideChange"
            />
            <span class="slider-value">{{ screen.fontScaleOverride?.toFixed(2) || '1.00' }}x</span>
          </div>
        </section>

        <!-- Artwork Scale Override -->
        <section class="config-section">
          <label class="config-label">Artwork Scale</label>

          <div class="override-toggle">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="screen.artworkScaleOverride === null || screen.artworkScaleOverride === undefined"
                @change="toggleArtworkScaleOverride"
              />
              Use global setting
            </label>
          </div>

          <div v-if="screen.artworkScaleOverride !== null && screen.artworkScaleOverride !== undefined" class="slider-compact">
            <input
              type="range"
              min="50"
              max="100"
              step="5"
              :value="screen.artworkScaleOverride"
              @input="onArtworkScaleOverrideChange"
            />
            <span class="slider-value">{{ screen.artworkScaleOverride ?? 100 }}%</span>
          </div>
        </section>

        <!-- Disable Tap Controls -->
        <section class="config-section">
          <label class="config-label">Tap controls</label>
          <p class="config-hint">Stops tap-to-cycle layout and double-tap-to-change-zone on this display.</p>
          <div class="override-toggle">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="screen.lockInteractions === true"
                @change="toggleLockInteractions"
              />
              Disable tap controls
            </label>
          </div>
        </section>

        <section class="config-section">
          <label class="config-label">Ratings and favorites</label>
          <p class="config-hint">Album ratings and favorite hearts. Box Set doesn't show them.</p>
          <div class="override-toggle">
            <label class="checkbox-label">
              <input
                type="checkbox"
                :checked="screen.showRatingMetadata !== false"
                @change="toggleRatingMetadata"
              />
              Ratings and favorites
            </label>
          </div>
        </section>

        <!-- Enabled Layouts for Cycling -->
        <section class="config-section">
          <label class="config-label">Layouts for Cycling</label>
          <p class="config-hint">Select which layouts to cycle through when tapping the screen.</p>
          <div class="option-grid">
            <button
              v-for="l in LAYOUTS"
              :key="l"
              class="option-btn"
              :class="{ active: cycleLayouts.includes(l) }"
              :disabled="cycleLayouts.includes(l) && cycleLayouts.length <= 1"
              @click="toggleLayout(l)"
            >
              {{ getLayoutDisplayName(l) }}
            </button>
          </div>
          <button
            class="btn btn-small btn-ghost"
            style="margin-top: 0.5rem"
            @click="selectAllLayouts"
          >
            Select All
          </button>
        </section>
      </template>

      <!-- Offline state -->
      <div v-else-if="!isConnected" class="offline-message">
        <p>This screen is not currently connected.</p>
        <p class="hint">Turn on the display and it will appear here automatically.</p>
      </div>

      <!-- Error toast -->
      <div v-if="error" class="error-toast">{{ error }}</div>
    </main>
  </div>
</template>

<style scoped>
.screen-config {
  min-height: 100vh;
  background: #111;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

.config-header {
  padding: 1rem 1.5rem;
  border-bottom: 1px solid #222;
}

.back-link {
  color: #888;
  text-decoration: none;
  font-size: 0.9rem;
}

.back-link:hover {
  color: #fff;
}

.config-main {
  max-width: 600px;
  margin: 0 auto;
  padding: 1.5rem;
}

.config-section {
  margin-bottom: 2rem;
}

.screen-name-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.screen-name {
  font-size: 1.5rem;
  font-weight: 400;
  margin: 0;
  letter-spacing: 0.02em;
}

.name-input {
  font-size: 1.5rem;
  font-weight: 400;
  background: #222;
  color: #fff;
  border: 1px solid #444;
  border-radius: 6px;
  padding: 0.25rem 0.5rem;
  flex: 1;
  min-width: 0;
}

.connection-badge {
  display: inline-block;
  font-size: 0.75rem;
  padding: 0.25rem 0.75rem;
  border-radius: 100px;
  background: #333;
  color: #888;
  margin-top: 0.5rem;
}

.connection-badge.connected {
  background: #1a3a1a;
  color: #4ade80;
}

.config-label {
  display: block;
  font-size: 0.85rem;
  color: #888;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 0.75rem;
}

.option-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.option-btn {
  padding: 0.6rem 1rem;
  font-size: 0.9rem;
  background: #222;
  color: #ccc;
  border: 1px solid #333;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s;
}

.option-btn:hover {
  background: #2a2a2a;
  border-color: #555;
  color: #fff;
}

.option-btn.active {
  background: #1a1a3a;
  border-color: #4a6cf7;
  color: #fff;
}

.btn {
  padding: 0.5rem 1rem;
  font-size: 0.85rem;
  background: #333;
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.15s;
}

.btn:hover {
  background: #444;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-small {
  padding: 0.3rem 0.6rem;
  font-size: 0.8rem;
}

.btn-ghost {
  background: transparent;
  color: #888;
}

.btn-ghost:hover {
  color: #fff;
  background: #222;
}

.empty-hint {
  color: #555;
  font-size: 0.9rem;
  font-style: italic;
}

.offline-message {
  text-align: center;
  padding: 3rem 1rem;
}

.offline-message p {
  color: #888;
  font-size: 1.1rem;
}

.offline-message .hint {
  color: #555;
  font-size: 0.9rem;
  margin-top: 0.5rem;
}

.error-toast {
  position: fixed;
  bottom: 1.5rem;
  left: 50%;
  transform: translateX(-50%);
  background: #7f1d1d;
  color: #fca5a5;
  padding: 0.75rem 1.5rem;
  border-radius: 8px;
  font-size: 0.9rem;
}

.override-toggle {
  margin-bottom: 1rem;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
  color: #ccc;
}

.checkbox-label input {
  width: 16px;
  height: 16px;
}

.slider-compact {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.slider-compact input[type="range"] {
  flex: 1;
  height: 4px;
  -webkit-appearance: none;
  background: #333;
  border-radius: 2px;
}

.slider-compact input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 16px;
  height: 16px;
  background: #4a6cf7;
  border-radius: 50%;
  cursor: pointer;
}

.slider-compact .slider-value {
  font-family: monospace;
  font-size: 0.9rem;
  color: #888;
  min-width: 48px;
}

.config-hint {
  font-size: 0.8rem;
  color: #666;
  margin: 0 0 0.75rem 0;
}
</style>
