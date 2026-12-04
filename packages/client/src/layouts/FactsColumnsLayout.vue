<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { useFacts } from '../composables/useFacts';
import ProgressBar from '../components/ProgressBar.vue';
import DynamicBackground from '../components/DynamicBackground.vue';
import FactSources from '../components/FactSources.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import TrackFavoriteIcon from '../components/TrackFavoriteIcon.vue';
import UpNext from '../components/UpNext.vue';
import { isDynamicBackground } from '../utils/backgrounds';

const props = defineProps<{
  track: Track | null;
  state: PlaybackState;
  isPlaying: boolean;
  progress: number;
  currentTime: string;
  duration: string;
  artworkUrl: string | null;
  zoneName: string;
  background: BackgroundType;
}>();

const trackRef = computed(() => props.track);
const stateRef = computed(() => props.state);
const backgroundRef = computed(() => props.background);
const artworkUrlRef = computed(() => props.artworkUrl);

const { colors, vibrantGradient, palette } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);
const { facts, currentFactIndex, currentFact, currentFactSources, isLoading, error } = useFacts(trackRef, stateRef);

// Refs for height matching and overflow detection
const artworkWrapperRef = ref<HTMLDivElement | null>(null);
const factsColumnRef = ref<HTMLDivElement | null>(null);
const factTextRef = ref<HTMLDivElement | null>(null);
const factContainerRef = ref<HTMLDivElement | null>(null);
const needsScroll = ref(false);
const scrollDuration = ref(12);
const scrollOverflow = ref(0);
const scrollViewportHeight = ref(0);
const factsColumnMaxHeight = ref<string | null>(null);

function updateLayout() {
  nextTick(() => {
    // Match facts column height to artwork height
    if (artworkWrapperRef.value && factsColumnRef.value) {
      const artworkHeight = artworkWrapperRef.value.offsetHeight;
      if (artworkHeight > 0) {
        factsColumnMaxHeight.value = `${artworkHeight}px`;
      }
    }

    // Check for text overflow after height is set
    setTimeout(() => {
      if (factTextRef.value && factContainerRef.value) {
        const textHeight = factTextRef.value.scrollHeight;
        const containerHeight = factContainerRef.value.clientHeight;
        needsScroll.value = textHeight > containerHeight + 5;
        if (needsScroll.value) {
          const overflowAmount = textHeight - containerHeight;
          scrollOverflow.value = overflowAmount;
          scrollViewportHeight.value = containerHeight;
          scrollDuration.value = Math.max(10, Math.min(25, 10 + overflowAmount / 20));
        }
      } else {
        needsScroll.value = false;
      }
    }, 50);
  });
}

// Handler for when artwork image loads
function onArtworkLoad() {
  updateLayout();
}

watch([currentFact, currentFactSources], updateLayout);
watch(() => props.track, updateLayout);
watch(() => props.artworkUrl, () => {
  // Reset height when artwork changes, will be recalculated after image loads
  factsColumnMaxHeight.value = null;
});

// Re-measure when the artwork, the fact viewport (rating, queue, title) or the
// fact text itself (font scale, sources) changes size. Transforms are ignored.
const resizeObserver = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(() => updateLayout())
  : null;

watch(
  [artworkWrapperRef, factContainerRef, factTextRef],
  (elements) => {
    if (!resizeObserver) return;
    resizeObserver.disconnect();
    for (const element of elements) {
      if (element) resizeObserver.observe(element);
    }
  },
  { flush: 'post' }
);

onMounted(() => {
  // Initial layout with delay to ensure DOM is ready
  setTimeout(updateLayout, 100);
  // Additional delayed update for slower renders
  setTimeout(updateLayout, 300);

  window.addEventListener('resize', updateLayout);
});

onUnmounted(() => {
  window.removeEventListener('resize', updateLayout);
  resizeObserver?.disconnect();
});

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);

// Track previous artwork for crossfade
const displayedArtwork = ref<string | null>(null);
const previousArtwork = ref<string | null>(null);
const artworkTransitioning = ref(false);

watch(
  () => props.artworkUrl,
  (newUrl, oldUrl) => {
    if (newUrl !== oldUrl) {
      previousArtwork.value = displayedArtwork.value;
      displayedArtwork.value = newUrl;
      artworkTransitioning.value = true;
      setTimeout(() => {
        artworkTransitioning.value = false;
        previousArtwork.value = null;
      }, 500);
    }
  },
  { immediate: true }
);
</script>

<template>
  <DynamicBackground
    v-if="usesDynamicBackground"
    :type="background"
    :artwork-url="artworkUrl"
    :palette="palette"
    :vibrant-gradient="vibrantGradient"
    :style="backgroundStyle"
    class="facts-columns-layout"
  >
    <div class="safe-zone">
      <div class="content">
        <!-- Left column: Artwork -->
        <div class="artwork-column">
          <div ref="artworkWrapperRef" class="artwork-wrapper">
            <img
              v-if="previousArtwork && artworkTransitioning"
              :src="previousArtwork"
              alt=""
              class="artwork artwork-previous"
            />
            <img
              v-if="displayedArtwork"
              :src="displayedArtwork"
              :alt="track?.album || 'Album artwork'"
              class="artwork"
              :class="{ 'artwork-entering': artworkTransitioning }"
              @load="onArtworkLoad"
            />
            <div v-else class="artwork-placeholder">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
              </svg>
            </div>
          </div>
          <AlbumRatingMetadata v-if="track" />
        </div>

        <!-- Right column: Facts + Metadata -->
        <div ref="factsColumnRef" class="facts-column" :style="factsColumnMaxHeight ? { height: factsColumnMaxHeight } : {}">
          <!-- Facts Area (constrained height with auto-scroll) -->
          <div class="facts-area">
            <div v-if="!track" class="no-playback">
              <p class="no-playback-text">No playback</p>
              <p class="zone-hint">{{ zoneName }}</p>
            </div>

            <template v-else>
              <p v-if="isLoading" class="loading-hint">Loading facts...</p>
              <div
                v-else-if="currentFact"
                ref="factContainerRef"
                class="fact-viewport"
                :class="{ 'fact-viewport--overflow': needsScroll }"
                :style="needsScroll ? {
                  '--scroll-duration': scrollDuration + 's',
                  '--scroll-overflow': scrollOverflow + 'px',
                  '--fact-viewport-height': scrollViewportHeight + 'px',
                } : {}"
              >
                <div
                  ref="factTextRef"
                  class="fact-content"
                  :class="{ 'fact-text--scrolling': needsScroll }"
                >
                  <p class="fact-text">{{ currentFact }}</p>
                  <FactSources :sources="currentFactSources" />
                </div>
              </div>
              <p v-else-if="error && error.type === 'no-key'" class="error-message">
                Configure API key in <a href="/admin">Admin Panel</a>
              </p>
              <p v-else-if="error" class="error-message" role="status">{{ error.message }}</p>
              <p v-else class="error-message" role="status">Facts are unavailable for this track.</p>

              <!-- Dot indicators -->
              <div v-if="facts.length > 1" class="fact-dots">
                <span
                  v-for="(_, index) in facts"
                  :key="index"
                  class="dot"
                  :class="{ active: index === currentFactIndex }"
                />
              </div>
            </template>
          </div>

          <!-- Metadata (always visible) -->
          <div v-if="track" class="metadata">
            <p class="title">{{ track.title }}<TrackFavoriteIcon /></p>
            <p class="artist-album">{{ track.artist }} · {{ track.album }}</p>
          </div>

          <!-- Bottom section (fixed position) -->
          <div class="bottom-section">
            <!-- Progress bar -->
            <div v-if="track" class="progress-container">
              <ProgressBar
                :progress="progress"
                :current-time="currentTime"
                :duration="duration"
                :show-time="true"
              />
              <UpNext class="up-next-preview" show-artist />
            </div>

            <!-- Zone indicator -->
            <div class="zone-indicator">
              <span class="zone-name">{{ zoneName }}</span>
              <span v-if="isPlaying" class="playing-indicator">
                <span class="bar"></span>
                <span class="bar"></span>
                <span class="bar"></span>
              </span>
              <span v-else-if="state === 'paused'" class="paused-indicator">⏸</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </DynamicBackground>

  <div v-else class="facts-columns-layout" :style="backgroundStyle">
    <div class="safe-zone">
      <div class="content">
        <!-- Left column: Artwork -->
        <div class="artwork-column">
          <div ref="artworkWrapperRef" class="artwork-wrapper">
            <img
              v-if="previousArtwork && artworkTransitioning"
              :src="previousArtwork"
              alt=""
              class="artwork artwork-previous"
            />
            <img
              v-if="displayedArtwork"
              :src="displayedArtwork"
              :alt="track?.album || 'Album artwork'"
              class="artwork"
              :class="{ 'artwork-entering': artworkTransitioning }"
              @load="onArtworkLoad"
            />
            <div v-else class="artwork-placeholder">
              <svg viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
              </svg>
            </div>
          </div>
          <AlbumRatingMetadata v-if="track" />
        </div>

        <!-- Right column: Facts + Metadata -->
        <div ref="factsColumnRef" class="facts-column" :style="factsColumnMaxHeight ? { height: factsColumnMaxHeight } : {}">
          <!-- Facts Area (constrained height with auto-scroll) -->
          <div class="facts-area">
            <div v-if="!track" class="no-playback">
              <p class="no-playback-text">No playback</p>
              <p class="zone-hint">{{ zoneName }}</p>
            </div>

            <template v-else>
              <p v-if="isLoading" class="loading-hint">Loading facts...</p>
              <div
                v-else-if="currentFact"
                ref="factContainerRef"
                class="fact-viewport"
                :class="{ 'fact-viewport--overflow': needsScroll }"
                :style="needsScroll ? {
                  '--scroll-duration': scrollDuration + 's',
                  '--scroll-overflow': scrollOverflow + 'px',
                  '--fact-viewport-height': scrollViewportHeight + 'px',
                } : {}"
              >
                <div
                  ref="factTextRef"
                  class="fact-content"
                  :class="{ 'fact-text--scrolling': needsScroll }"
                >
                  <p class="fact-text">{{ currentFact }}</p>
                  <FactSources :sources="currentFactSources" />
                </div>
              </div>
              <p v-else-if="error && error.type === 'no-key'" class="error-message">
                Configure API key in <a href="/admin">Admin Panel</a>
              </p>
              <p v-else-if="error" class="error-message" role="status">{{ error.message }}</p>
              <p v-else class="error-message" role="status">Facts are unavailable for this track.</p>

              <!-- Dot indicators -->
              <div v-if="facts.length > 1" class="fact-dots">
                <span
                  v-for="(_, index) in facts"
                  :key="index"
                  class="dot"
                  :class="{ active: index === currentFactIndex }"
                />
              </div>
            </template>
          </div>

          <!-- Metadata (always visible) -->
          <div v-if="track" class="metadata">
            <p class="title">{{ track.title }}<TrackFavoriteIcon /></p>
            <p class="artist-album">{{ track.artist }} · {{ track.album }}</p>
          </div>

          <!-- Bottom section (fixed position) -->
          <div class="bottom-section">
            <!-- Progress bar -->
            <div v-if="track" class="progress-container">
              <ProgressBar
                :progress="progress"
                :current-time="currentTime"
                :duration="duration"
                :show-time="true"
              />
              <UpNext class="up-next-preview" show-artist />
            </div>

            <!-- Zone indicator -->
            <div class="zone-indicator">
              <span class="zone-name">{{ zoneName }}</span>
              <span v-if="isPlaying" class="playing-indicator">
                <span class="bar"></span>
                <span class="bar"></span>
                <span class="bar"></span>
              </span>
              <span v-else-if="state === 'paused'" class="paused-indicator">⏸</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * ============================================
 * TYPOGRAPHY
 * Uses token-based container queries for responsive scaling.
 * See: packages/client/src/styles/typography.css
 * ============================================
 */
.facts-columns-layout {
  container-type: inline-size;
  container-name: layout;

  /* Base styles */
  width: 100%;
  height: 100%;
  color: var(--text-color, #fff);
  transition: background 0.5s ease-out;
  overflow: hidden;
}

.safe-zone {
  width: 100%;
  height: 100%;
  padding: 5%;
  box-sizing: border-box;
}

.content {
  container-type: inline-size;
  container-name: content;

  width: 100%;
  height: 100%;
  padding: 2.5%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2rem;
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .content {
    flex-direction: row;
    align-items: center; /* Center both columns vertically */
    gap: 5%;
  }
}

.artwork-column {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  align-self: center;
  width: calc(100% * var(--artwork-scale, 1));
  max-width: 100%;
}

/* Span the cover so stars sit under its left edge and the heart under its right. */
.artwork-column :deep(.album-rating-metadata) {
  align-self: stretch;
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .artwork-column {
    width: calc(55% * var(--artwork-scale, 1));
    max-width: 55%;
    max-height: 100%;
    flex: 0 0 auto;
  }
}

.artwork-wrapper {
  position: relative;
  width: 100%;
  max-width: 100%; /* Don't exceed column width */
  max-height: 100%; /* Don't exceed available height */
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.3);
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: opacity 0.5s ease-out;
}

.artwork-previous {
  position: absolute;
  inset: 0;
  z-index: 1;
  animation: fadeOut 0.5s ease-out forwards;
}

.artwork-entering {
  animation: fadeIn 0.5s ease-out;
}

@keyframes fadeOut {
  from { opacity: 1; }
  to { opacity: 0; }
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.artwork-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #1a1a1a;
  color: var(--text-tertiary);
}

.artwork-placeholder svg {
  width: 30%;
  height: 30%;
  opacity: 0.5;
}

.facts-column {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-width: 0;
  min-height: 0;
  padding-right: 2.5%;
  overflow: hidden;
  box-sizing: border-box;
}

@media (min-width: 900px) and (min-aspect-ratio: 1/1) {
  .facts-column {
    flex: 0 0 40%;
    /* Height is set by JS to match artwork height */
  }
}

/* Facts area - constrained height with overflow scroll */
.facts-area {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  min-height: 0; /* Allow flex shrink */
  max-height: 100%;
  /* Keep long facts visibly apart from the track title at every scale. */
  margin-bottom: calc(var(--text-lg) * var(--font-scale, 1));
  overflow: hidden;
  position: relative;
}

/* Only the fact text clips and scrolls; rotation dots stay visible below it. */
.fact-viewport {
  flex: 0 1 auto;
  min-height: 0;
  overflow: hidden;
}

/*
 * Fade the cut-off line instead of slicing glyphs at a hard edge. The same
 * height is the scroll tail, so the last line ends above the fade. It is capped
 * at 40% of the measured viewport so short viewports keep the end visible.
 */
.fact-viewport--overflow {
  --fact-fade: min(
    calc(var(--text-2xl) * var(--font-scale, 1)),
    calc(var(--fact-viewport-height, 0px) * 0.4)
  );
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - var(--fact-fade)), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - var(--fact-fade)), transparent);
}

.fact-content {
  max-width: 100%;
  animation: fadeIn 0.5s ease-out;
}

.fact-text {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  margin: 0;
  color: var(--text-color);

  /* Typography improvements */
  hyphens: auto;
  -webkit-hyphens: auto;
  hyphenate-limit-chars: 8 4 4;
  word-spacing: 0.02em;
  letter-spacing: -0.01em;
  text-wrap: pretty; /* Better line breaking */
  overflow-wrap: break-word;
  text-rendering: optimizeLegibility;
}

/* Auto-scrolling animation for overflowing text */
.fact-text--scrolling {
  animation: factScroll var(--scroll-duration, 12s) ease-in-out infinite;
}

@keyframes factScroll {
  0%, 15% {
    transform: translateY(0); /* Hold at top */
  }
  40%, 60% {
    /* Scroll by the measured overflow plus the fade tail, then hold on the end. */
    transform: translateY(calc(-1 * (var(--scroll-overflow, 0px) + var(--fact-fade, 0px))));
  }
  85%, 100% {
    transform: translateY(0); /* Return to top, hold */
  }
}

@container content (min-width: 500px) {
  .fact-text {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }
}

@container content (min-width: 700px) {
  .fact-text {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }
}

@container content (min-width: 1000px) {
  .fact-text {
    font-size: calc(var(--text-3xl) * var(--font-scale, 1));
  }
}

@container content (min-width: 1400px) {
  .fact-text {
    font-size: calc(var(--text-4xl) * var(--font-scale, 1));
  }
}

.loading-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0;
}

.error-message {
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0;
}

.error-message a {
  color: var(--text-secondary);
  text-decoration: underline;
}

.fact-dots {
  flex-shrink: 0;
  display: flex;
  gap: 8px;
  margin-top: 1.5rem;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);
  transition: background 0.3s, transform 0.3s;
}

.dot.active {
  background: var(--text-color);
  transform: scale(1.2);
}

/* Metadata - always visible, secondary */
.metadata {
  margin-bottom: 1.5rem;
}

.metadata .title {
  font-size: calc(var(--text-lg) * var(--font-scale, 1));
  font-weight: var(--font-semibold);
  line-height: var(--leading-tight);
  margin: 0 0 0.2em 0;
  color: var(--text-color);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metadata .artist-album {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  font-weight: var(--font-normal);
  line-height: var(--leading-snug);
  margin: 0;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container content (min-width: 700px) {
  .metadata .title {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }

  .metadata .artist-album {
    font-size: calc(var(--text-lg) * var(--font-scale, 1));
  }
}

@container content (min-width: 1000px) {
  .metadata .title {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }

  .metadata .artist-album {
    font-size: calc(var(--text-xl) * var(--font-scale, 1));
  }
}

/* Bottom section - fixed position */
.bottom-section {
  flex-shrink: 0;
}

.progress-container {
  margin-bottom: 1rem;
}

.progress-container :deep(.up-next-preview) {
  margin-top: 0.35rem;
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

.zone-indicator {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--text-tertiary);
  font-size: calc(var(--text-sm) * var(--font-scale, 1));
}

@container content (min-width: 700px) {
  .zone-indicator {
    font-size: calc(var(--text-base) * var(--font-scale, 1));
  }
}

.zone-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.playing-indicator {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 18px;
}

.playing-indicator .bar {
  width: 4px;
  background: currentColor;
  border-radius: 2px;
  animation: equalizer 0.8s ease-in-out infinite;
  opacity: 0.8;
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
  0%, 100% { transform: scaleY(0.3); }
  50% { transform: scaleY(1); }
}

.paused-indicator {
  font-size: 1em;
  opacity: 0.8;
}

.no-playback {
  text-align: left;
}

.no-playback-text {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0;
}

@container content (min-width: 700px) {
  .no-playback-text {
    font-size: calc(var(--text-2xl) * var(--font-scale, 1));
  }
}

.zone-hint {
  font-size: calc(var(--text-base) * var(--font-scale, 1));
  color: var(--text-tertiary);
  margin: 0.5em 0 0 0;
  opacity: 0.7;
}

@media (max-width: 899px) {
  .content {
    justify-content: center;
  }

  .facts-column {
    text-align: center;
    padding-right: 0;
  }

  .fact-dots {
    justify-content: center;
  }

  .zone-indicator {
    justify-content: center;
  }

  .no-playback {
    text-align: center;
  }

  .up-next-preview :deep(.up-next-artist),
  .up-next-preview :deep(.up-next-separator) {
    display: none;
  }

  .progress-container :deep(.up-next-preview) {
    display: flex;
    align-items: baseline;
    justify-content: center;
    width: fit-content;
    max-width: 100%;
    margin: 0.35rem auto 0;
    text-align: center;
  }

  .up-next-preview :deep(.up-next-label) {
    flex: 0 0 auto;
  }

  .up-next-preview :deep(.up-next-item) {
    display: block;
    flex: 0 1 auto;
    min-width: 0;
    max-width: min(100%, 34rem);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
