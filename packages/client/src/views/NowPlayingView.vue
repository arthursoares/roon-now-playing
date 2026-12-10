<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, provide } from 'vue';
import {
  DEFAULT_CYCLE_LAYOUTS, isVisualizerScene, isVisualizerRenderScale,
  type Zone, type LayoutType, type LibraryDetails, type ServerRemoteSettingsMessage,
} from '@roon-screen-cover/shared';
import QRCode from 'qrcode';
import { useWebSocket } from '../composables/useWebSocket';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';
import { useLibraryContext } from '../composables/useLibraryContext';
import { usePreferences } from '../composables/usePreferences';
import { useFontLoader } from '../composables/useFontLoader';
import ZonePicker from '../components/ZonePicker.vue';
import NowPlaying from '../components/NowPlaying.vue';
import SmartIdleOverlay from '../components/SmartIdleOverlay.vue';
import { AUDIO_SIGNAL_CONTEXT, type AudioSignalMode } from '../components/audioSignal';
import { useSmartIdle } from '../composables/useSmartIdle';

const {
  preferredZone,
  layout,
  font,
  background,
  scene,
  visualizerRenderScale,
  enabledLayouts,
  saveZonePreference,
  saveLayoutPreference,
  saveFontPreference,
  saveBackgroundPreference,
  saveScenePreference,
  saveVisualizerRenderScalePreference,
  saveEnabledLayoutsPreference,
  lockInteractions,
  saveLockInteractionsPreference,
  loadPreferences,
  reapplyUrlParams,
} = usePreferences();

const selectedZoneId = ref<string | null>(null);
const selectedZoneName = ref<string | null>(null);
const currentFontScaleOverride = ref<number | null>(null);
const currentArtworkScaleOverride = ref<number | null>(null);
const showRatingMetadata = ref(true);
const urlZonePreference = new URLSearchParams(window.location.search).get('zone');
const requestedSignalMode = new URLSearchParams(window.location.search).get('signal');
const signalMode = ref<AudioSignalMode | null>(
  requestedSignalMode === 'stereo' || requestedSignalMode === 'spectrum'
    ? requestedSignalMode
    : null
);
const requestAudioSignal = computed(() =>
  signalMode.value !== null || layout.value === 'vu' || layout.value === 'spectrum' || layout.value === 'visualizer'
);

// Handle remote settings from admin
function handleRemoteSettings(settings: Omit<ServerRemoteSettingsMessage, 'type'>) {
  if (settings.layout) {
    saveLayoutPreference(settings.layout);
  }
  if (settings.font) {
    saveFontPreference(settings.font);
  }
  if (settings.background) {
    saveBackgroundPreference(settings.background);
  }
  if (isVisualizerScene(settings.scene)) {
    saveScenePreference(settings.scene);
  }
  if (settings.visualizerRenderScale === null || isVisualizerRenderScale(settings.visualizerRenderScale)) {
    saveVisualizerRenderScalePreference(settings.visualizerRenderScale);
  }
  if (settings.fontScaleOverride !== undefined) {
    currentFontScaleOverride.value = settings.fontScaleOverride;
  }
  if (settings.artworkScaleOverride !== undefined) {
    currentArtworkScaleOverride.value = settings.artworkScaleOverride;
  }
  if (settings.enabledLayouts !== undefined) {
    saveEnabledLayoutsPreference(settings.enabledLayouts);
  }
  if (settings.lockInteractions !== undefined) {
    saveLockInteractionsPreference(settings.lockInteractions);
  }
  if (settings.showRatingMetadata !== undefined) {
    showRatingMetadata.value = settings.showRatingMetadata;
  }
  if (settings.zoneId) {
    const urlZone = findZoneByPreference(wsState.value.zones, urlZonePreference);
    if (urlZone) {
      selectZone(urlZone);
    } else if (!urlZonePreference || wsState.value.zones.length > 0) {
      selectedZoneId.value = settings.zoneId;
      selectedZoneName.value = settings.zoneName || null;
      if (settings.zoneName) {
        saveZonePreference(settings.zoneName);
      }
      subscribeToZone(settings.zoneId, settings.zoneName);
      showZonePicker.value = false;
    }
  }

  // URL params always win — re-apply after server push
  reapplyUrlParams();
}

const { state: wsState, audioSignal, upNext, subscribeToZone, updateMetadata } = useWebSocket({
  layout,
  font,
  background,
  scene,
  visualizerRenderScale,
  zoneId: selectedZoneId,
  zoneName: selectedZoneName,
  audioSignal: requestAudioSignal,
  includeQueue: true,
  onRemoteSettings: handleRemoteSettings,
});
provide(AUDIO_SIGNAL_CONTEXT, { mode: signalMode, signal: audioSignal });
const { getFontFamily } = useFontLoader(font);

const fontFamily = computed(() => getFontFamily(font.value));

const showZonePicker = ref(false);

const selectedZone = computed(() => {
  if (!selectedZoneId.value) return null;
  return wsState.value.zones.find((z) => z.id === selectedZoneId.value) ?? null;
});

const smartIdleEnabled = computed(() =>
  wsState.value.connected && Boolean(selectedZone.value) && !showZonePicker.value
);
const { isIdle, wake, dimOpacity } = useSmartIdle(
  () => wsState.value.nowPlaying?.zone_id === selectedZoneId.value ? wsState.value.nowPlaying : null,
  () => wsState.value.displaySettings,
  () => smartIdleEnabled.value,
);
const activeLayout = computed<LayoutType>(() =>
  isIdle.value && wsState.value.displaySettings.idleMode === 'layout'
    ? wsState.value.displaySettings.idleLayout
    : layout.value
);
// Box Set also reads the track's format and disc from library details, so it
// keeps reading them when ratings and favorites are hidden. This checks the layout
// on screen, which is the idle layout while idle, and must come after activeLayout
// because useLibraryContext reads the getter immediately.
const libraryDetails = useLibraryContext(
  () => (showRatingMetadata.value || activeLayout.value === 'boxset') && wsState.value.connected &&
    wsState.value.roonConnected &&
    wsState.value.nowPlaying?.zone_id === selectedZoneId.value ? wsState.value.nowPlaying : null,
);
const library = computed<LibraryDetails | null>(() => {
  const details = libraryDetails.value;
  if (!details || showRatingMetadata.value) return details;
  return { ...details, albumFavorite: null, albumRating: null, ratingSource: null, trackHeart: null };
});
provide(PLAYBACK_CONTEXT, {
  upNext,
  previous: computed(() => wsState.value.nowPlaying?.previous_track ?? null),
  library,
});

let suppressWakeGesture = false;
let suppressClickTimer: ReturnType<typeof setTimeout> | null = null;
const WAKE_GESTURE_FALLBACK_MS = 30_000;

function handleDisplayPointerDown(event: PointerEvent): void {
  if (wake()) {
    suppressWakeGesture = true;
    if (suppressClickTimer) clearTimeout(suppressClickTimer);
    // Keep suppression bounded if a browser or device drops the end event.
    suppressClickTimer = setTimeout(() => { suppressWakeGesture = false; }, WAKE_GESTURE_FALLBACK_MS);
    event.preventDefault();
    event.stopPropagation();
  }
}

function handleDisplayPointerEnd(event: PointerEvent): void {
  if (!suppressWakeGesture) return;
  if (suppressClickTimer) clearTimeout(suppressClickTimer);
  suppressClickTimer = setTimeout(() => { suppressWakeGesture = false; }, 750);
  event.preventDefault();
  event.stopPropagation();
}

function handleDisplayActivation(event: MouseEvent): void {
  if (!suppressWakeGesture && wake()) {
    suppressWakeGesture = true;
    if (suppressClickTimer) clearTimeout(suppressClickTimer);
    suppressClickTimer = setTimeout(() => { suppressWakeGesture = false; }, 750);
  }
  if (!suppressWakeGesture) return;
  event.preventDefault();
  event.stopPropagation();
}

function handleKeyDown(): void {
  wake();
}

const connectionStatus = computed(() => {
  if (!wsState.value.connected) return 'connecting';
  if (wsState.value.zones.length === 0 && !selectedZoneId.value) return 'welcome';
  return 'connected';
});

// QR code for welcome screen
const qrCodeDataUrl = ref<string | null>(null);
const configUrl = computed(() => {
  const name = wsState.value.friendlyName;
  if (!name) return null;
  return `${window.location.origin}/admin/screen/${encodeURIComponent(name)}`;
});

watch(configUrl, async (url) => {
  if (url) {
    qrCodeDataUrl.value = await QRCode.toDataURL(url, {
      width: 200,
      margin: 2,
      color: { dark: '#ffffff', light: '#00000000' },
    });
  }
}, { immediate: true });

function findZoneByPreference(zones: Zone[], preference: string | null): Zone | null {
  if (!preference || zones.length === 0) return null;

  // Try to match by ID first
  const byId = zones.find((z) => z.id === preference);
  if (byId) return byId;

  // Try to match by display name (case-insensitive)
  const byName = zones.find((z) => z.display_name.toLowerCase() === preference.toLowerCase());
  if (byName) return byName;

  // Try partial match
  const byPartial = zones.find((z) =>
    z.display_name.toLowerCase().includes(preference.toLowerCase())
  );
  return byPartial ?? null;
}

function selectZone(zone: Zone): void {
  selectedZoneId.value = zone.id;
  selectedZoneName.value = zone.display_name;
  saveZonePreference(zone.display_name);
  subscribeToZone(zone.id, zone.display_name);
  showZonePicker.value = false;
}

function changeZone(): void {
  showZonePicker.value = true;
}

function cycleLayout(): void {
  const enabled = enabledLayouts.value && enabledLayouts.value.length > 0
    ? enabledLayouts.value
    : [...DEFAULT_CYCLE_LAYOUTS];
  const currentIndex = enabled.indexOf(layout.value);
  const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % enabled.length;
  const newLayout = enabled[nextIndex];
  saveLayoutPreference(newLayout);
  updateMetadata();
}

// Watch for zones to become available and auto-select
watch(
  () => wsState.value.zones,
  (zones) => {
    if (zones.length === 0) return;

    // If we don't have a selection yet, try to use preference
    if (!selectedZoneId.value) {
      const matched = findZoneByPreference(zones, preferredZone.value);
      if (matched) {
        selectZone(matched);
      } else if (zones.length === 1) {
        // Auto-select if only one zone
        selectZone(zones[0]);
      } else {
        // Show picker
        showZonePicker.value = true;
      }
    }
  },
  { immediate: true }
);

// Report display preference changes to the server
watch([layout, font, background, scene, visualizerRenderScale], () => {
  updateMetadata();
});

// Apply font scale override with priority over global setting
watch(
  [() => wsState.value.displaySettings?.fontScale, currentFontScaleOverride],
  ([globalScale, override]) => {
    const effectiveScale = override !== null ? override : (globalScale || 1);
    document.documentElement.style.setProperty('--font-scale', String(effectiveScale));
  },
  { immediate: true }
);

// Apply artwork scale override with priority over global setting
watch(
  [() => wsState.value.displaySettings?.artworkScale, currentArtworkScaleOverride],
  ([globalScale, override]) => {
    const effectiveScale = override !== null ? override : (globalScale || 100);
    document.documentElement.style.setProperty('--artwork-scale', String(effectiveScale / 100));
  },
  { immediate: true }
);

// Load preferences on mount
onMounted(() => {
  loadPreferences();
  window.addEventListener('keydown', handleKeyDown);
});
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
  if (suppressClickTimer) clearTimeout(suppressClickTimer);
});
</script>

<template>
  <div
    class="now-playing-view"
    :style="{ fontFamily }"
    @pointerdown.capture="handleDisplayPointerDown"
    @pointerup.capture="handleDisplayPointerEnd"
    @pointercancel.capture="handleDisplayPointerEnd"
    @click.capture="handleDisplayActivation"
    @dblclick.capture="handleDisplayActivation"
  >
    <!-- Connecting spinner -->
    <div v-if="connectionStatus === 'connecting'" class="connection-overlay">
      <div class="connection-status">
        <div class="spinner"></div>
        <p>Connecting to server...</p>
      </div>
    </div>

    <!-- Welcome screen -->
    <div v-else-if="connectionStatus === 'welcome'" class="connection-overlay">
      <div class="welcome-content">
        <h1 v-if="wsState.friendlyName" class="screen-name">{{ wsState.friendlyName }}</h1>
        <img v-if="qrCodeDataUrl" :src="qrCodeDataUrl" alt="Config QR Code" class="qr-code" />
        <p class="welcome-caption">Scan to configure this display</p>
      </div>
    </div>

    <!-- Zone picker modal -->
    <ZonePicker
      v-if="showZonePicker && connectionStatus === 'connected'"
      :zones="wsState.zones"
      :selected-zone-id="selectedZoneId"
      @select="selectZone"
    />

    <!-- Now Playing display -->
    <NowPlaying
      v-else-if="selectedZone && connectionStatus === 'connected'"
      :now-playing="wsState.nowPlaying"
      :album-history="wsState.albumHistory"
      :zone="selectedZone"
      :layout="activeLayout"
      :background="background"
      :scene="scene"
      :render-scale="visualizerRenderScale"
      :lock-interactions="lockInteractions"
      @change-zone="changeZone"
      @cycle-layout="cycleLayout"
    />

    <!-- No zone selected fallback -->
    <div v-else-if="connectionStatus === 'connected' && !selectedZone && !showZonePicker" class="no-zone">
      <p>No zone selected</p>
      <button @click="showZonePicker = true">Select Zone</button>
    </div>

    <SmartIdleOverlay
      v-if="isIdle && connectionStatus === 'connected' && wsState.displaySettings.idleMode !== 'layout'"
      :mode="wsState.displaySettings.idleMode"
    />
    <div
      v-if="dimOpacity > 0 && connectionStatus === 'connected'"
      class="night-dimming-overlay"
      :style="{ opacity: dimOpacity }"
      aria-hidden="true"
    ></div>
  </div>
</template>

<style scoped>
.now-playing-view {
  width: 100%;
  height: 100%;
  background: #000;
  color: #fff;
}

.night-dimming-overlay {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 950;
  background: #000;
  pointer-events: none;
}

.connection-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
  z-index: 1000;
}

.connection-status {
  text-align: center;
}

.connection-status p {
  margin-top: 1rem;
  font-size: 1.2rem;
  color: #888;
}

.spinner {
  width: 40px;
  height: 40px;
  border: 3px solid #333;
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin: 0 auto;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.welcome-content {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.5rem;
}

.screen-name {
  font-size: 2rem;
  font-weight: 300;
  color: #fff;
  letter-spacing: 0.05em;
  margin: 0;
}

.qr-code {
  width: 200px;
  height: 200px;
}

.welcome-caption {
  font-size: 1rem;
  color: #666;
  margin: 0;
}

.no-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 1rem;
}

.no-zone p {
  color: #888;
  font-size: 1.2rem;
}

.no-zone button {
  padding: 0.75rem 1.5rem;
  font-size: 1rem;
  background: #333;
  color: #fff;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.2s;
}

.no-zone button:hover {
  background: #444;
}
</style>
