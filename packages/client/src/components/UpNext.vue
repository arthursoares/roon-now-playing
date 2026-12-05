<script setup lang="ts">
import { computed, inject } from 'vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

const props = withDefaults(defineProps<{
  limit?: 1 | 2;
  showArtist?: boolean;
}>(), {
  limit: 1,
  showArtist: false,
});

const upNext = inject(PLAYBACK_CONTEXT, null)?.upNext;
const tracks = computed(() => (upNext?.value ?? []).slice(0, props.limit));
</script>

<template>
  <div
    v-if="tracks.length"
    class="up-next"
    :class="props.limit === 2 ? 'up-next--two' : 'up-next--single'"
    aria-label="Up next"
  >
    <span class="up-next-label">UP NEXT</span>
    <span
      v-for="(track, index) in tracks"
      :key="`${index}:${track.title}`"
      class="up-next-item"
      :aria-label="`Up next${props.limit === 2 ? `, ${index + 1}` : ''}: ${track.title}${showArtist ? `, ${track.artist}` : ''}`"
    >
      <span v-if="props.limit === 2" class="up-next-number">{{ index + 1 }}</span>
      <span class="up-next-title">{{ track.title }}</span>
      <template v-if="showArtist">
        <span class="up-next-separator" aria-hidden="true">·</span>
        <span class="up-next-artist">{{ track.artist }}</span>
      </template>
    </span>
  </div>
</template>

<style scoped>
.up-next {
  box-sizing: border-box;
  display: flex;
  align-items: baseline;
  width: 100%;
  min-width: 0;
  margin-top: 0.4em;
  overflow: hidden;
  white-space: nowrap;
  color: var(--text-secondary, rgba(255, 255, 255, 0.76));
  font-size: calc(var(--text-base, 1rem) * var(--font-scale, 1));
  font-weight: 400;
  line-height: 1.35;
  text-align: inherit;
}

.up-next-label {
  flex: 0 0 auto;
  margin-right: 0.55em;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.58));
  font-size: 0.72em;
  font-weight: 600;
  letter-spacing: 0.12em;
  white-space: nowrap;
}

.up-next-item {
  display: block;
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.up-next-item + .up-next-item {
  margin-left: 0.6em;
}

.up-next--two {
  flex-wrap: wrap;
  white-space: normal;
}

.up-next--two .up-next-item {
  flex: 0 1 auto;
  max-width: calc(50% - 0.3em);
}

.up-next-number {
  margin-right: 0.34em;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.64));
  font-size: 0.78em;
  font-variant-numeric: tabular-nums;
}

.up-next-title {
  color: var(--text-color, currentColor);
}

.up-next-separator {
  margin: 0 0.4em;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.58));
}

.up-next-artist {
  color: var(--text-secondary, rgba(255, 255, 255, 0.76));
}
</style>
