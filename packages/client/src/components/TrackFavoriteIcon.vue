<script setup lang="ts">
import { computed, inject } from 'vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

const library = inject(PLAYBACK_CONTEXT, null)?.library;
const details = computed(() => library?.value ?? null);
</script>

<template>
  <span
    v-if="details?.trackHeart === 'favorite' || details?.trackHeart === 'none'"
    class="track-favorite-icon"
    :aria-label="details?.trackHeart === 'favorite' ? 'Track favorite' : 'Track not favorited'"
  >{{ details?.trackHeart === 'favorite' ? '♥︎' : '♡︎' }}</span>
</template>

<style scoped>
.track-favorite-icon {
  display: inline-block;
  margin-left: 0.32em;
  font-size: 0.58em;
  font-weight: 400;
  line-height: 1;
  vertical-align: 0.08em;
}
</style>
