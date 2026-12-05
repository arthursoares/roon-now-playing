<script setup lang="ts">
import { computed, inject } from 'vue';
import { PLAYBACK_CONTEXT } from '../composables/playbackContext';

const library = inject(PLAYBACK_CONTEXT, null)?.library;
const details = computed(() => library?.value ?? null);
</script>

<template>
  <div
    v-if="details && (details.albumRating != null || details.albumFavorite != null)"
    class="album-rating-metadata"
    aria-label="Album rating"
  >
    <span v-if="details.albumRating != null" class="rating-stars" :aria-label="`${details.albumRating} out of 5 stars`">
      <span v-for="star in 5" :key="star" class="rating-star" aria-hidden="true">
        <span class="star-empty">☆</span>
        <span
          v-if="Math.max(0, Math.min(5, details.albumRating)) - (star - 1) >= 0.5"
          class="star-fill"
          :class="{ 'star-half': Math.max(0, Math.min(5, details.albumRating)) - (star - 1) < 1 }"
        >★</span>
      </span>
    </span>
    <span
      v-if="details.albumFavorite != null"
      class="album-heart"
      :aria-label="details.albumFavorite ? 'Album favorite' : 'Not an album favorite'"
    >{{ details.albumFavorite ? '♥︎' : '♡︎' }}</span>
  </div>
</template>

<style scoped>
/*
 * Sized like secondary text and scaled with the shared --text-sm token, so TV
 * screens get proportionally larger glyphs. Layouts with a compact slot (for
 * example an instrument thumbnail) set --album-rating-font-size locally.
 * The plain em value is the fallback for legacy browsers used by Basic. The
 * token-based size is guarded because --text-sm is a cqi clamp: without cqi
 * support it would be invalid at computed-value time and discard the fallback.
 */
.album-rating-metadata {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 1.25em;
  margin-top: 0.45em;
  color: currentColor;
  font-size: 0.95em;
  font-weight: 400;
  line-height: 1;
}
@supports (font-size: clamp(1rem, 1cqi, 2rem)) {
  .album-rating-metadata {
    font-size: var(--album-rating-font-size, calc(var(--text-sm, 0.8rem) * 1.1 * var(--font-scale, 1)));
  }
}
.rating-stars { display: flex; letter-spacing: 0.08em; }
.rating-star { position: relative; display: inline-block; }
.star-empty { color: currentColor; }
.star-fill { position: absolute; top: 0; bottom: 0; left: 0; overflow: hidden; width: 100%; color: currentColor; }
.star-fill.star-half { width: 50%; }
.album-heart { margin-left: auto; font-size: 1.08em; }
</style>
