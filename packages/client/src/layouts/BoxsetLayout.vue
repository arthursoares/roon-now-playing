<script setup lang="ts">
import { computed, inject, onBeforeUnmount, shallowRef, watch } from 'vue';
import type { BackgroundType, DiscInfo, PlaybackState, Track } from '@roon-screen-cover/shared';
import ProgressBar from '../components/ProgressBar.vue';
import type { PlaybackProgress } from '../utils/progress';
import DynamicBackground from '../components/DynamicBackground.vue';
import SignalPreview from '../components/SignalPreview.vue';
import UpNext from '../components/UpNext.vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';
import { useArtworkRetry } from '../composables/useArtworkRetry';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { isDynamicBackground } from '../utils/backgrounds';
import { formatAudioQuality, formatDisc } from '../utils/audioQuality';

const props = defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  playback: PlaybackProgress;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const library = inject(PLAYBACK_CONTEXT, null)?.library;
const details = computed(() => library?.value ?? null);

// Library details clear while the next track's are read. Within one album, keep
// the last disc meanwhile so the box set's cover doesn't flash between tracks, but
// only for as long as a read and its retries take: if reads keep failing, the old
// disc's cover and title must not stay up while later discs play.
const DISC_CARRY_MS = 4_000;
const albumIdentity = computed(() =>
  props.track ? JSON.stringify([props.track.album, props.track.artwork_key ?? null]) : null
);
const lastDisc = shallowRef<{ album: string; disc: DiscInfo } | null>(null);
let carryTimer: ReturnType<typeof setTimeout> | undefined;
function stopCarry(): void {
  if (carryTimer !== undefined) clearTimeout(carryTimer);
  carryTimer = undefined;
}
watch([details, albumIdentity], ([current, album]) => {
  stopCarry();
  if (!current || !album) {
    if (lastDisc.value) carryTimer = setTimeout(() => { lastDisc.value = null; carryTimer = undefined; }, DISC_CARRY_MS);
    return;
  }
  lastDisc.value = current.disc ? { album, disc: current.disc } : null;
}, { immediate: true });
onBeforeUnmount(stopCarry);

const disc = computed<DiscInfo | null>(() => {
  if (details.value) return details.value.disc ?? null;
  return lastDisc.value && lastDisc.value.album === albumIdentity.value ? lastDisc.value.disc : null;
});

const discSourceUrl = computed(() =>
  disc.value?.artworkKey ? `/api/artwork/${encodeURIComponent(disc.value.artworkKey)}` : null
);
// NowPlaying retries the album's own cover; the disc's cover is only known here.
const { url: discArtworkUrl, onImageError: onDiscImageError } = useArtworkRetry(discSourceUrl);
const mainArtworkUrl = computed(() => discArtworkUrl.value ?? props.artworkUrl);
// The box set's own cover moves under the details once the disc's cover replaces it.
const boxArtworkUrl = computed(() => (discArtworkUrl.value ? props.artworkUrl : null));
const discLine = computed(() => formatDisc(disc.value));
const qualityLabel = computed(() => formatAudioQuality(details.value?.quality));

const backgroundRef = computed(() => props.background);
const { colors, vibrantGradient, palette } = useColorExtraction(mainArtworkUrl);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);
const usesDynamicBackground = computed(() => isDynamicBackground(props.background));
</script>

<template>
  <component
    :is="usesDynamicBackground ? DynamicBackground : 'div'"
    v-bind="usesDynamicBackground
      ? { type: background, artworkUrl: mainArtworkUrl, palette, vibrantGradient }
      : { class: 'boxset-background' }"
    :style="backgroundStyle"
    @error.capture="onDiscImageError"
  >
    <div class="boxset-layout" :class="{ 'has-box-cover': !!(track && boxArtworkUrl) }">
      <div class="artwork-container">
        <img
          v-if="mainArtworkUrl"
          :src="mainArtworkUrl"
          :alt="track?.album || 'Album artwork'"
          class="artwork"
        />
        <div v-else class="artwork-placeholder">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
          </svg>
        </div>
      </div>

      <div class="info-container">
        <div v-if="track" class="track-info">
          <h1 class="title">{{ track.title }}</h1>
          <p class="artist">{{ track.artist }}</p>
          <p class="album">{{ track.album }}</p>
          <p v-if="discLine" class="disc-title" data-testid="disc-title">{{ discLine }}</p>
        </div>
        <div v-else class="no-playback">
          <p>No playback</p>
          <p class="zone-hint">{{ zoneName }}</p>
        </div>

        <div v-if="track" class="progress-container">
          <ProgressBar
            :playback="playback"
            :show-time="true"
          />
          <UpNext class="up-next-preview" show-artist />
        </div>

        <div class="zone-indicator">
          <span class="zone-name">{{ zoneName }}</span>
          <span v-if="isPlaying" class="playing-indicator">
            <span class="bar"></span>
            <span class="bar"></span>
            <span class="bar"></span>
          </span>
          <span v-else-if="state === 'paused'" class="paused-indicator">⏸</span>
          <span
            v-if="track && qualityLabel"
            class="quality-badge"
            data-testid="quality-badge"
          >{{ qualityLabel }}</span>
        </div>

        <SignalPreview class="boxset-signal" />

        <img
          v-if="track && boxArtworkUrl"
          :src="boxArtworkUrl"
          :alt="`${track.album} box set`"
          class="box-cover"
          data-testid="box-cover"
        />
      </div>
    </div>
  </component>
</template>

<style scoped>
/*
 * Based on the Detailed layout; token-based container queries scale the text.
 * See: packages/client/src/styles/tokens.css
 */
.boxset-background {
  width: 100%;
  height: 100%;
}

.boxset-layout {
  container-type: inline-size;
  container-name: layout;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 2rem;
  gap: 2rem;
  color: var(--text-color, #fff);
  transition: background 0.5s ease-out;
}

@media (min-width: 768px) and (min-aspect-ratio: 1/1) {
  .boxset-layout {
    flex-direction: row;
    padding: 3rem;
    gap: 3rem;
  }
}

.artwork-container {
  position: relative;
  flex-shrink: 0;
  aspect-ratio: 1;
  max-height: 70vh;
  width: calc(100% * var(--artwork-scale, 1));
  max-width: 100%;
  align-self: center;
}

@media (min-width: 768px) and (min-aspect-ratio: 1/1) {
  .artwork-container {
    max-height: none;
    height: 100%;
    width: auto;
    max-width: calc(50% * var(--artwork-scale, 1));
  }
}

/* 3:2 and wider: give the cover the room the text doesn't use. */
@media (min-width: 768px) and (min-aspect-ratio: 29/20) {
  .boxset-layout {
    padding: 1.5rem 2.5rem 1.5rem 1.5rem;
    gap: 2.5rem;
  }

  .artwork-container {
    max-width: calc(62% * var(--artwork-scale, 1));
  }
}

/* Stacked (portrait): leave room for the box set cover under the details. */
@media (max-width: 767px), (max-aspect-ratio: 1/1) {
  .has-box-cover .artwork-container {
    max-height: 45vh;
  }

  .has-box-cover .box-cover {
    margin-top: 1rem;
    width: min(30%, 12vh);
  }
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: 8px;
}

.artwork-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a1a;
  border-radius: 8px;
  color: #444;
}

.artwork-placeholder svg {
  width: 40%;
  height: 40%;
}

.info-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.track-info {
  margin-bottom: 2rem;
}

.title {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  line-height: var(--leading-tight);
  margin-bottom: 0.5rem;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.artist {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  margin-bottom: 0.25rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.album,
.disc-title {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  color: var(--text-tertiary, rgba(255, 255, 255, 0.5));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* One step smaller than the album line. */
.disc-title {
  margin-top: 0.25rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

/* The text column is narrow beside the larger cover: let these use two lines. */
@media (min-width: 768px) and (min-aspect-ratio: 29/20) {
  .artist,
  .disc-title {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
}

.no-playback {
  text-align: center;
}

.no-playback p {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  color: var(--text-tertiary);
}

.no-playback .zone-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  margin-top: 0.5rem;
}

.progress-container {
  margin-bottom: 2rem;
}

.progress-container :deep(.up-next-preview) {
  margin-top: 1rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

.zone-indicator {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.5));
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

.zone-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quality-badge {
  margin-left: auto;
  flex-shrink: 0;
  padding: 0.15em 0.7em;
  border: 1px solid currentColor;
  border-radius: 999px;
  white-space: nowrap;
}

.boxset-signal {
  margin-top: 1rem;
}

.box-cover {
  display: block;
  margin-top: 1.5rem;
  width: min(45%, 22vh);
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 6px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.5);
}

.playing-indicator {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}

.playing-indicator .bar {
  width: 3px;
  background: #4ade80;
  border-radius: 1px;
  animation: equalizer 0.8s ease-in-out infinite;
}

.playing-indicator .bar:nth-child(1) {
  height: 40%;
  animation-delay: 0s;
}

.playing-indicator .bar:nth-child(2) {
  height: 100%;
  animation-delay: 0.2s;
}

.playing-indicator .bar:nth-child(3) {
  height: 60%;
  animation-delay: 0.4s;
}

@keyframes equalizer {
  0%, 100% {
    transform: scaleY(0.3);
  }
  50% {
    transform: scaleY(1);
  }
}

.paused-indicator {
  font-size: calc(var(--text-xs) * var(--font-scale, 1));
}

@container layout (min-width: 500px) {
  .title {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }

  .disc-title {
    font-size: calc(var(--text-base) * var(--font-scale, 1));
  }

  .zone-indicator {
    font-size: calc(var(--text-base) * var(--font-scale, 1));
  }
}

@container layout (min-width: 700px) {
  .title {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .disc-title {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }
}

@container layout (min-width: 1000px) {
  .title {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }

  .artist {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }

  .album {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .disc-title {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }
}
</style>
