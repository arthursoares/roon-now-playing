<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { getAlbumId } from '@roon-screen-cover/shared';
import type { LibraryDetails, PreviousTrack, ProfileHistorySnapshot, RecentAlbum, Track, Zone } from '@roon-screen-cover/shared';
import AlbumWallPreviewExtras from '../components/AlbumWallPreviewExtras.vue';
import { useNowPlaying } from '../composables/useNowPlaying';
import { useWebSocket } from '../composables/useWebSocket';
import AlbumWallLayout from '../layouts/AlbumWallLayout.vue';
import sampleArtwork from '../../../../assets/artwork_radiohead-in_rainbows.jpg';

type PreviewVersion = 'original' | 'prototype';
type DataMode = 'live' | 'sample';

const { state: wsState, subscribeToZone, unsubscribe } = useWebSocket({
  registerClient: false,
  includeQueue: true,
});
const selectedZoneId = ref<string | null>(null);
const previewVersion = ref<PreviewVersion>('prototype');
const dataMode = ref<DataMode>('live');
const profileHistory = ref<ProfileHistorySnapshot | null>(null);
const historyMode = ref<'profile' | 'zone'>('profile');
const historyRequest = new AbortController();
const historyTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const libraryOpen = ref(false);
const libraryDetails = ref<LibraryDetails | null>(null);
const libraryLoading = ref(false);

const sampleTrack: Track = {
  title: 'Weird Fishes / Arpeggi',
  artist: 'Radiohead',
  album: 'In Rainbows',
  duration_seconds: 318,
  artwork_key: null,
};
const samplePreviousTrack: PreviousTrack = { title: 'Nude', artist: 'Radiohead' };

const sampleHistory: RecentAlbum[] = [
  {
    id: getAlbumId(sampleTrack.artist, sampleTrack.album),
    artist: sampleTrack.artist,
    album: sampleTrack.album,
    artwork_key: null,
    last_played_at: 9,
  },
  { id: 'sample-wall-1', artist: 'Talk Talk', album: 'Spirit of Eden', artwork_key: null, last_played_at: 8 },
  { id: 'sample-wall-2', artist: 'Beverly Glenn-Copeland', album: 'Keyboard Fantasies', artwork_key: null, last_played_at: 7 },
  { id: 'sample-wall-3', artist: 'Nala Sinephro', album: 'Space 1.8', artwork_key: null, last_played_at: 6 },
  { id: 'sample-wall-4', artist: 'Floating Points', album: 'Promises', artwork_key: null, last_played_at: 5 },
];

const selectedZone = computed<Zone | null>(() =>
  wsState.value.zones.find((zone) => zone.id === selectedZoneId.value) ?? null
);
const liveNowPlaying = computed(() => {
  const nowPlaying = wsState.value.nowPlaying;
  if (!wsState.value.connected || !nowPlaying || nowPlaying.zone_id !== selectedZoneId.value) return null;
  return nowPlaying;
});
const {
  track: liveTrack,
  state: liveState,
  isPlaying: liveIsPlaying,
  progress: liveProgress,
  currentTimeFormatted: liveCurrentTime,
  durationFormatted: liveDuration,
  artworkUrl: liveArtworkUrl,
} = useNowPlaying(() => liveNowPlaying.value);

const sampleActive = computed(() => dataMode.value === 'sample');
const showPrototype = computed(() => previewVersion.value === 'prototype');
const libraryTrackKey = computed(() => {
  const track = liveTrack.value;
  if (!libraryOpen.value || !showPrototype.value || sampleActive.value || !selectedZoneId.value || !track) return null;
  return JSON.stringify([selectedZoneId.value, track.title, track.artist, track.album, track.duration_seconds, track.artwork_key]);
});
const canShowProfile = computed(() => showPrototype.value && !sampleActive.value && profileHistory.value !== null);
const showProfileHistory = computed(() => canShowProfile.value && historyMode.value === 'profile');
const visibleTrack = computed(() => sampleActive.value ? sampleTrack : liveTrack.value);
const previousTrack = computed(() => sampleActive.value ? samplePreviousTrack : liveNowPlaying.value?.previous_track);
const visibleState = computed(() => sampleActive.value ? 'playing' as const : liveState.value);
const visibleIsPlaying = computed(() => sampleActive.value || liveIsPlaying.value);
const visibleProgress = computed(() => sampleActive.value ? 43 : liveProgress.value);
const visibleCurrentTime = computed(() => sampleActive.value ? '2:17' : liveCurrentTime.value);
const visibleDuration = computed(() => sampleActive.value ? '5:18' : liveDuration.value);
const visibleArtworkUrl = computed(() => sampleActive.value ? sampleArtwork : liveArtworkUrl.value);
const visibleHistory = computed(() => sampleActive.value ? sampleHistory : wsState.value.albumHistory);
const zoneName = computed(() => sampleActive.value ? 'Listening Room' : selectedZone.value?.display_name ?? 'No zone selected');
const dataStatus = computed(() => {
  if (sampleActive.value) return 'Sample data';
  if (!wsState.value.connected) return 'Connecting';
  if (!selectedZone.value) return 'No live zone';
  return 'Live zone';
});

onMounted(async () => {
  try {
    const response = await fetch('/api/preview/roon/profile-history', {
      cache: 'no-store',
      signal: historyRequest.signal,
    });
    if (response.ok) profileHistory.value = await response.json() as ProfileHistorySnapshot;
  } catch {
    // The preview also runs without an optional profile snapshot.
  }
});

onUnmounted(() => historyRequest.abort());

watch(libraryTrackKey, async (key, _previous, onCleanup) => {
  libraryDetails.value = null;
  libraryLoading.value = false;
  const zoneId = selectedZoneId.value;
  if (!key || !zoneId) return;

  const request = new AbortController();
  onCleanup(() => request.abort());
  libraryLoading.value = true;
  try {
    const url = `/api/preview/roon/library-details/${encodeURIComponent(zoneId)}`;
    const options = {
      cache: 'no-store' as const,
      signal: request.signal,
    };
    let response = await fetch(url, options);
    if (response.status === 409 && !request.signal.aborted) {
      response = await fetch(url, options);
    }
    if (response.ok) {
      const details = await response.json() as LibraryDetails;
      if (!request.signal.aborted) libraryDetails.value = details;
    }
  } catch {
    // The local library adapter is optional and a track can change mid-read.
  } finally {
    if (!request.signal.aborted) libraryLoading.value = false;
  }
});

watch(
  () => wsState.value.zones,
  (zones) => {
    if (!zones.length) {
      if (selectedZoneId.value) unsubscribe();
      selectedZoneId.value = null;
      return;
    }
    if (selectedZoneId.value && zones.some((zone) => zone.id === selectedZoneId.value)) return;
    selectZone(zones[0]);
  },
  { immediate: true }
);

function selectZone(zone: Zone | undefined): void {
  if (!zone || zone.id === selectedZoneId.value) return;
  selectedZoneId.value = zone.id;
  subscribeToZone(zone.id, zone.display_name);
}
</script>

<template>
  <div class="album-wall-preview" :class="{ 'sample-active': sampleActive }">
    <AlbumWallLayout
      :track="visibleTrack"
      :previous-track="showPrototype ? previousTrack : null"
      :state="visibleState"
      :is-playing="visibleIsPlaying"
      :progress="visibleProgress"
      :current-time="visibleCurrentTime"
      :duration="visibleDuration"
      :artwork-url="visibleArtworkUrl"
      :zone-name="zoneName"
      background="black"
      :album-history="visibleHistory"
    >
      <template v-if="showPrototype" #playback-extras>
        <AlbumWallPreviewExtras
          :track="visibleTrack"
          :sample="sampleActive"
          :live-queue="wsState.queueTracks"
          :library-details="libraryDetails"
          :library-loading="libraryLoading"
          @details-open="libraryOpen = $event"
        />
      </template>
      <template v-if="canShowProfile" #history-header>
        <header class="history-header">
          <div class="history-mode" role="group" aria-label="Recently played source">
            <button type="button" :aria-pressed="showProfileHistory" @click="historyMode = 'profile'">
              Roon profile
            </button>
            <button type="button" :aria-pressed="!showProfileHistory" @click="historyMode = 'zone'">
              This zone
            </button>
          </div>
          <p v-if="showProfileHistory && profileHistory" class="history-caption">
            {{ profileHistory.profileLabel ?? 'Profile name unavailable' }}
            · Snapshot {{ historyTime.format(new Date(profileHistory.capturedAt)) }}
          </p>
        </header>
      </template>
      <template v-if="showProfileHistory && profileHistory" #history-content>
        <ol v-if="profileHistory.events.length" class="profile-events" aria-label="Recent plays in Roon" tabindex="0">
          <li v-for="(event, index) in profileHistory.events" :key="index">
            <div class="profile-track">
              <strong :title="event.title">{{ event.title }}</strong>
              <span :title="event.album ? `${event.artist} · ${event.album}` : event.artist">
                {{ event.album ? `${event.artist} · ${event.album}` : event.artist }}
              </span>
            </div>
            <time :datetime="event.playedAt">{{ historyTime.format(new Date(event.playedAt)) }}</time>
          </li>
        </ol>
        <p v-else class="history-caption">No plays in this snapshot.</p>
      </template>
    </AlbumWallLayout>

    <nav class="preview-controls" aria-label="Album Wall preview controls">
      <a class="return-link" href="/preview/roon">Data mock</a>

      <div class="control-group" role="group" aria-label="Album Wall version">
        <button
          type="button"
          :class="{ active: previewVersion === 'original' }"
          :aria-pressed="previewVersion === 'original'"
          @click="previewVersion = 'original'; libraryOpen = false"
        >Original</button>
        <button
          type="button"
          :class="{ active: previewVersion === 'prototype' }"
          :aria-pressed="previewVersion === 'prototype'"
          @click="previewVersion = 'prototype'"
        >Prototype</button>
      </div>

      <div class="control-group" role="group" aria-label="Preview data mode">
        <button
          type="button"
          :class="{ active: dataMode === 'live' }"
          :aria-pressed="dataMode === 'live'"
          @click="dataMode = 'live'"
        >Live</button>
        <button
          type="button"
          :class="{ active: dataMode === 'sample' }"
          :aria-pressed="dataMode === 'sample'"
          @click="dataMode = 'sample'"
        >Sample</button>
      </div>

      <label class="zone-control">
        <span>Zone</span>
        <select
          :value="selectedZoneId ?? ''"
          :disabled="!wsState.zones.length"
          aria-label="Listening zone"
          @change="selectZone(wsState.zones.find((zone) => zone.id === ($event.target as HTMLSelectElement).value))"
        >
          <option v-if="!wsState.zones.length" value="">No zones found</option>
          <option v-for="zone in wsState.zones" :key="zone.id" :value="zone.id">
            {{ zone.display_name }}
          </option>
        </select>
      </label>

      <span class="data-status" :title="dataStatus">{{ dataStatus }}</span>
    </nav>

    <p v-if="sampleActive" class="sample-notice">Sample data</p>
  </div>
</template>

<style scoped>
.album-wall-preview {
  position: relative;
  width: 100vw;
  height: 100vh;
  min-width: 20rem;
  overflow: hidden;
  background: #000;
}

.preview-controls {
  position: absolute;
  z-index: 20;
  top: max(0.75rem, env(safe-area-inset-top));
  left: 50%;
  box-sizing: border-box;
  max-width: calc(100% - 1.5rem);
  display: flex;
  align-items: center;
  padding: 0.3rem;
  overflow-x: auto;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 0.7rem;
  color: rgba(255, 255, 255, 0.74);
  background: rgba(10, 10, 10, 0.82);
  box-shadow: 0 0.5rem 1.8rem rgba(0, 0, 0, 0.34);
  font: 500 0.7rem/1.2 system-ui, sans-serif;
  white-space: nowrap;
  transform: translateX(-50%);
  scrollbar-width: thin;
}

.return-link,
.control-group button,
.zone-control {
  flex: 0 0 auto;
}

.return-link {
  padding: 0.48rem 0.66rem;
  border-right: 1px solid rgba(255, 255, 255, 0.12);
  color: inherit;
  text-decoration: none;
}

.return-link::before {
  content: '\2190';
  margin-right: 0.35rem;
}

.control-group {
  display: flex;
  padding: 0 0.2rem;
  border-right: 1px solid rgba(255, 255, 255, 0.12);
}

.control-group button {
  padding: 0.42rem 0.56rem;
  border: 0;
  border-radius: 0.42rem;
  color: inherit;
  background: transparent;
  font: inherit;
  cursor: pointer;
}

.control-group button.active {
  color: #fff;
  background: rgba(255, 255, 255, 0.14);
}

.zone-control {
  display: flex;
  align-items: center;
  padding: 0 0.55rem;
}

.zone-control span {
  margin-right: 0.4rem;
  color: rgba(255, 255, 255, 0.48);
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.zone-control select {
  max-width: 9rem;
  border: 0;
  color: rgba(255, 255, 255, 0.9);
  background: transparent;
  font: inherit;
}

.zone-control option {
  color: #fff;
  background: #191919;
}

.data-status {
  flex: 0 0 auto;
  padding: 0 0.55rem;
  color: rgba(255, 255, 255, 0.48);
  font-size: 0.62rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.history-header {
  flex-wrap: wrap;
  gap: 0.6rem;
}

.history-mode {
  display: flex;
  gap: 0.25rem;
}

.history-mode button {
  padding: 0.45rem 0.6rem;
  border: 0;
  border-radius: 0.3rem;
  color: inherit;
  background: transparent;
  font: inherit;
  font-size: clamp(0.75rem, 0.8vw, 1.35rem);
  cursor: pointer;
}

.history-mode button[aria-pressed='true'] {
  background: rgba(255, 255, 255, 0.14);
}

.history-caption {
  color: rgba(255, 255, 255, 0.6);
  font-size: clamp(0.68rem, 0.65vw, 1.05rem);
}

.profile-events {
  max-height: 48vh;
  overflow: auto;
  margin: 0;
  padding: 0 0.5rem 0 0;
  list-style: none;
}

.profile-events li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 0.75rem;
  padding: clamp(0.5rem, 0.8vh, 1rem) 0;
  border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.profile-track {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
}

.profile-track strong,
.profile-track span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.profile-track strong {
  font-size: clamp(0.8rem, 0.9vw, 1.45rem);
  font-weight: 550;
}

.profile-track span,
.profile-events time {
  color: rgba(255, 255, 255, 0.64);
  font-size: clamp(0.68rem, 0.65vw, 1.1rem);
}

.profile-events time {
  white-space: nowrap;
}

.sample-notice {
  position: absolute;
  z-index: 19;
  right: max(0.75rem, env(safe-area-inset-right));
  bottom: max(0.75rem, env(safe-area-inset-bottom));
  margin: 0;
  padding: 0.42rem 0.62rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  color: rgba(255, 255, 255, 0.7);
  background: rgba(10, 10, 10, 0.76);
  font: 600 0.62rem/1.2 system-ui, sans-serif;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.sample-active :deep(.album-card:nth-child(1) .cover-placeholder) {
  background: linear-gradient(145deg, #7d3e2d, #281c20 72%);
}

.sample-active :deep(.album-card:nth-child(2) .cover-placeholder) {
  background: linear-gradient(145deg, #bd9f65, #243238 72%);
}

.sample-active :deep(.album-card:nth-child(3) .cover-placeholder) {
  background: linear-gradient(145deg, #8498a3, #263044 72%);
}

.sample-active :deep(.album-card:nth-child(4) .cover-placeholder) {
  background: linear-gradient(145deg, #86697f, #25232f 72%);
}

@media (max-width: 640px) {
  .preview-controls {
    left: 0.5rem;
    max-width: calc(100% - 1rem);
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .preview-controls {
    scroll-behavior: auto;
  }
}
</style>
