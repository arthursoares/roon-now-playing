<script setup lang="ts">
import { computed } from 'vue';
import type { BackgroundType, Track } from '@roon-screen-cover/shared';
import DynamicBackground from '../components/DynamicBackground.vue';
import NowPlayingStrip from '../components/NowPlayingStrip.vue';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
import { useColorExtraction } from '../composables/useColorExtraction';
import { isDynamicBackground } from '../utils/backgrounds';
import type { PlaybackProgress } from '../utils/progress';

// Shown when WebGL2 is unavailable or an engine cannot start: the artwork, a status pill and the strip,
// like the dedicated VU/spectrum layouts.
const props = defineProps<{
  track: Track | null;
  artworkUrl: string | null;
  zoneName: string;
  playback: PlaybackProgress;
  background: BackgroundType;
  status: string;
  signalOutput: string;
}>();

const artwork = computed(() => props.artworkUrl);
const background = computed(() => props.background);
const { colors, vibrantGradient, palette } = useColorExtraction(artwork);
const { style: backgroundStyle } = useBackgroundStyle(background, colors, vibrantGradient);
const usesDynamicBackground = computed(() => isDynamicBackground(props.background));
</script>

<template>
  <div class="visualizer-fallback" :style="backgroundStyle">
    <DynamicBackground
      v-if="usesDynamicBackground"
      class="background-effect"
      :type="background"
      :artwork-url="artworkUrl"
      :palette="palette"
      :vibrant-gradient="vibrantGradient"
      aria-hidden="true"
    />

    <div class="fallback-content">
      <main class="fallback-stage">
        <img
          v-if="artworkUrl"
          class="artwork stage-artwork"
          :src="artworkUrl"
          :alt="track?.album || 'Album artwork'"
        />
        <div v-else class="artwork-placeholder" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
          </svg>
        </div>
        <p class="fallback-status">{{ status }}</p>
      </main>

      <NowPlayingStrip
        :track="track"
        :artwork-url="artworkUrl"
        :zone-name="zoneName"
        :playback="playback"
        :signal-output="signalOutput"
      />
    </div>
  </div>
</template>

<style scoped>
.visualizer-fallback {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.background-effect {
  position: absolute;
  inset: 0;
}

.fallback-content {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: clamp(12px, 1.4cqi, 52px);
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: clamp(14px, 2.8cqi, 110px) clamp(14px, 3.8cqi, 145px);
}

.fallback-stage {
  position: relative;
  display: grid;
  min-width: 0;
  min-height: 0;
  place-items: center;
  overflow: hidden;
}

.stage-artwork {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
}

.artwork-placeholder {
  display: grid;
  width: min(52%, 420px);
  aspect-ratio: 1;
  place-items: center;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.35));
}

.artwork-placeholder svg {
  width: 44%;
}

.fallback-status {
  position: absolute;
  right: clamp(8px, 1cqi, 28px);
  bottom: clamp(8px, 1cqi, 28px);
  margin: 0;
  padding: 0.45em 0.7em;
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 999px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.78));
  background: color-mix(in srgb, var(--text-color, #fff) 8%, transparent);
  font-size: clamp(11px, 0.82cqi, 30px);
  line-height: 1;
}

@media (max-width: 680px), (max-aspect-ratio: 3 / 4) {
  .fallback-content {
    gap: 10px;
    padding: 11px 12px;
  }
}
</style>
