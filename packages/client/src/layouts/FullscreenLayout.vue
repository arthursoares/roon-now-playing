<script setup lang="ts">
import { computed, inject, ref } from 'vue';
import type { Track, PlaybackState, BackgroundType } from '@roon-screen-cover/shared';
import DynamicBackground from '../components/DynamicBackground.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { isDynamicBackground } from '../utils/backgrounds';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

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

const backgroundRef = computed(() => props.background);
const artworkUrlRef = computed(() => props.artworkUrl);
const { colors, vibrantGradient, palette } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);
const library = inject(PLAYBACK_CONTEXT, null)?.library;
const hasAlbumMetadata = computed(() => {
  const details = library?.value;
  return details != null && (details.albumRating != null || details.albumFavorite != null);
});
const artworkRatio = ref(1);
const artworkLayoutStyle = computed(() => ({ '--artwork-ratio': artworkRatio.value }));

function updateArtworkRatio(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    artworkRatio.value = image.naturalWidth / image.naturalHeight;
  }
}
</script>

<template>
  <DynamicBackground
    v-if="usesDynamicBackground"
    :type="background"
    :artwork-url="artworkUrl"
    :palette="palette"
    :vibrant-gradient="vibrantGradient"
    class="fullscreen-layout"
  >
    <div class="cover-stack" :class="hasAlbumMetadata ? 'cover-stack--rated' : 'cover-stack--plain'" :style="artworkLayoutStyle">
      <div class="cover-frame">
        <img
          v-if="artworkUrl"
          :src="artworkUrl"
          :alt="track?.album || 'Album artwork'"
          class="artwork"
          @load="updateArtworkRatio"
        />
        <div v-else class="artwork-placeholder">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
          </svg>
          <p v-if="!track">No playback</p>
        </div>
        <AlbumRatingMetadata class="fullscreen-rating" />
      </div>
    </div>
  </DynamicBackground>

  <div v-else class="fullscreen-layout" :style="backgroundStyle">
    <div class="cover-stack" :class="hasAlbumMetadata ? 'cover-stack--rated' : 'cover-stack--plain'" :style="artworkLayoutStyle">
      <div class="cover-frame">
        <img
          v-if="artworkUrl"
          :src="artworkUrl"
          :alt="track?.album || 'Album artwork'"
          class="artwork"
          @load="updateArtworkRatio"
        />
        <div v-else class="artwork-placeholder">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
          </svg>
          <p v-if="!track">No playback</p>
        </div>
        <AlbumRatingMetadata class="fullscreen-rating" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.fullscreen-layout {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-color, #fff);
  transition: background 0.5s ease-out;
  container-type: size;
}

.artwork {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
/*
 * Plain mode keeps the original full-viewport object-fit: contain artwork.
 * Rated mode insets the art + rating row as one stack whose width follows the
 * image's natural aspect, so the row lines up with the painted cover edges.
 */
.cover-stack {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cover-frame {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
}
.cover-stack--plain .cover-frame {
  width: 100%;
  height: 100%;
}
.cover-stack--rated {
  --album-rating-font-size: calc(var(--text-sm, 0.8rem) * 1.1 * var(--font-scale, 1));
  --rated-inset: clamp(1rem, 3cqmin, 5rem);
  /* AlbumRatingMetadata: 1.25em row + 0.45em top margin. */
  --rated-row: calc(var(--album-rating-font-size) * 1.7);
  --rated-art-max-height: calc(100cqh - 2 * var(--rated-inset) - var(--rated-row));
  padding: var(--rated-inset);
}
.cover-stack--rated .cover-frame {
  width: min(100%, calc(var(--rated-art-max-height) * var(--artwork-ratio, 1)));
}
.cover-stack--rated .artwork {
  width: 100%;
  height: auto;
  max-height: var(--rated-art-max-height);
}
.cover-stack--rated .artwork-placeholder,
.cover-stack--rated .artwork-placeholder svg {
  max-width: 100%;
  max-height: var(--rated-art-max-height);
}
.fullscreen-rating { width: 100%; }

.artwork-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rem;
  color: var(--text-tertiary, #333);
}

.artwork-placeholder svg {
  width: 200px;
  height: 200px;
}

.artwork-placeholder p {
  font-size: calc(var(--text-xl) * var(--font-scale, 1));
  color: var(--text-tertiary, #444);
}
</style>
