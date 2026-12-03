<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { LibraryDetails, QueueTrack, Track } from '@roon-screen-cover/shared';
import { formatTime } from '../composables/useNowPlaying';

const props = defineProps<{
  track: Track | null;
  sample: boolean;
  liveQueue: QueueTrack[] | null;
  libraryDetails: LibraryDetails | null;
  libraryLoading: boolean;
}>();

const emit = defineEmits<{ 'details-open': [open: boolean] }>();

const albumRating = ref('5');
const trackFavorite = ref(false);

watch(() => props.track, () => {
  albumRating.value = '5';
  trackFavorite.value = false;
});

const sampleQueue: QueueTrack[] = [
  { title: 'Paper Lanterns', artist: 'Mara Vale', duration_seconds: 252 },
  { title: 'Low Evening', artist: 'Northbound', duration_seconds: 227 },
];
const queue = computed(() => props.sample ? sampleQueue : props.liveQueue);
const liveRating = computed(() => props.libraryDetails?.albumRating ?? null);
const liveHeart = computed(() => props.libraryDetails?.trackHeart ?? null);
const heartLabels = {
  favorite: 'Favorited',
  none: 'Not favorited',
  banned: 'Banned',
};
const heartSymbols = { favorite: '♥', none: '♡', banned: '⊘' };

const ratingOptions = [
  { value: '0', label: 'Unrated' },
  { value: '1', label: '1 — ★☆☆☆☆' },
  { value: '2', label: '2 — ★★☆☆☆' },
  { value: '3', label: '3 — ★★★☆☆' },
  { value: '4', label: '4 — ★★★★☆' },
  { value: '5', label: '5 — ★★★★★' },
];
</script>

<template>
  <section class="preview-extras" aria-label="Playback enhancements">
    <div class="queue-heading">
      <p class="eyebrow">Up next</p>
      <span v-if="sample" class="sample-label">Sample queue</span>
      <span v-else-if="queue" class="sample-label">Live queue</span>
    </div>

    <ol v-if="queue?.length" class="queue-list">
      <li v-for="(item, index) in queue" :key="index">
        <span class="queue-number" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
        <span class="queue-copy">
          <strong>{{ item.title }}</strong>
          <span>{{ item.artist }}</span>
        </span>
        <time v-if="item.duration_seconds !== undefined">{{ formatTime(item.duration_seconds) }}</time>
      </li>
    </ol>
    <p v-else class="queue-empty">{{ queue ? 'Nothing queued' : 'Queue unavailable' }}</p>

    <details class="details-panel" @toggle="emit('details-open', ($event.target as HTMLDetailsElement).open)">
      <summary>
        <span>Details</span>
        <span v-if="sample" class="summary-note">Sample · local only</span>
        <span class="chevron" aria-hidden="true"></span>
      </summary>

      <div v-if="sample" class="details-content">
        <p class="local-note">Sample values. Edits stay in the preview.</p>

        <div class="metadata-groups">
          <fieldset :disabled="!track">
            <legend>Album</legend>
            <p class="subject" :title="track?.album">{{ track?.album ?? 'No current album' }}</p>
            <label>
              <span>Rating</span>
              <select v-model="albumRating" aria-label="Sample album rating">
                <option v-for="option in ratingOptions" :key="option.value" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
            </label>
            <div class="tag-row">
              <span class="field-name">Sample tags</span>
              <span class="tag">Reference</span>
              <span class="tag">Late night</span>
            </div>
          </fieldset>

          <fieldset :disabled="!track">
            <legend>Track</legend>
            <p class="subject" :title="track?.title">{{ track?.title ?? 'No current track' }}</p>
            <label class="favorite-toggle" :class="{ selected: trackFavorite }">
              <input v-model="trackFavorite" type="checkbox" :disabled="!track">
              <span class="heart" aria-hidden="true">{{ trackFavorite ? '♥' : '♡' }}</span>
              <span>
                Track favorite
                <small>{{ trackFavorite ? 'Favorited in this preview' : 'Not favorited in this preview' }}</small>
              </span>
            </label>
            <div class="tag-row">
              <span class="field-name">Sample tags</span>
              <span class="tag">Favorite cut</span>
              <span class="tag">Headphones</span>
            </div>
          </fieldset>
        </div>
      </div>
      <div v-else class="details-content">
        <div class="metadata-groups">
          <section class="metadata-status" aria-label="Album metadata">
            <p class="field-name">Album rating</p>
            <p v-if="liveRating !== null" class="status-value">
              <template v-if="liveRating > 0">
                <span class="live-stars" aria-hidden="true">
                  ★★★★★
                  <span :style="{ width: `${liveRating * 20}%` }">★★★★★</span>
                </span>
                <span>{{ liveRating }} / 5</span>
              </template>
              <span v-else>Unrated</span>
              <small v-if="libraryDetails?.ratingSource === 'profile'">Profile rating</small>
              <small v-else-if="libraryDetails?.ratingSource === 'album'">Album metadata</small>
            </p>
            <p v-else class="status-value">{{ libraryLoading ? 'Reading rating…' : 'Unavailable' }}</p>
          </section>
          <section class="metadata-status" aria-label="Track metadata">
            <p class="field-name">Track heart</p>
            <p v-if="liveHeart" class="status-value">
              <span class="live-heart" aria-hidden="true">{{ heartSymbols[liveHeart] }}</span>
              {{ heartLabels[liveHeart] }}
            </p>
            <p v-else class="status-value">{{ libraryLoading ? 'Reading heart…' : 'Unavailable' }}</p>
          </section>
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.preview-extras {
  width: 100%;
  margin-top: clamp(1.1rem, 1.8vw, 2rem);
  color: var(--text-color, #fff);
  font-size: calc(clamp(0.7rem, 0.72vw, 1rem) * var(--font-scale, 1));
}

.queue-heading,
.details-panel summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.eyebrow {
  margin: 0;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.9em;
  font-weight: var(--font-semibold, 600);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.sample-label,
.summary-note {
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.82em;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.queue-list {
  margin: 0.45rem 0 0;
  padding: 0;
  list-style: none;
}

.queue-empty {
  margin: 0.6rem 0 0.9rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
}

.queue-list li {
  min-width: 0;
  display: grid;
  grid-template-columns: 1.8rem minmax(0, 1fr) auto;
  align-items: center;
  min-height: clamp(2.4rem, 3.2vw, 3.75rem);
  border-top: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
}

.queue-number,
.queue-list time {
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.88em;
  font-variant-numeric: tabular-nums;
}

.queue-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding-right: 0.75rem;
}

.queue-copy strong,
.queue-copy span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.queue-copy strong {
  font-weight: var(--font-medium, 500);
}

.queue-copy span {
  margin-top: 0.1rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.9em;
}

.details-panel {
  border-top: 1px solid color-mix(in srgb, var(--text-color, #fff) 14%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--text-color, #fff) 14%, transparent);
}

.details-panel summary {
  min-height: clamp(2.7rem, 3.5vw, 4rem);
  gap: 0.6rem;
  cursor: pointer;
  font-weight: var(--font-medium, 500);
}

.summary-note {
  margin-left: auto;
}

.chevron {
  width: 0.45rem;
  height: 0.45rem;
  margin: 0 0.2rem 0.2rem 0;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  transform: rotate(45deg);
}

.details-panel[open] .chevron {
  margin-bottom: 0;
  transform: rotate(225deg);
}

.details-panel summary:focus-visible,
select:focus-visible,
.favorite-toggle:has(input:focus-visible) {
  outline: 2px solid currentColor;
  outline-offset: 3px;
}

.details-content {
  padding: 0.15rem 0 0.9rem;
}

.local-note {
  margin: 0 0 0.75rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.88em;
  line-height: 1.4;
}

.metadata-groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0.75rem 0.85rem 0.7rem 0;
  border: 0;
}

fieldset + fieldset {
  padding-left: 0.85rem;
  border-left: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
}

fieldset:disabled {
  opacity: 0.55;
}

legend,
.field-name,
label > span:first-child {
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.8em;
  font-weight: var(--font-semibold, 600);
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.subject {
  overflow: hidden;
  margin: 0.3rem 0 0.65rem;
  font-weight: var(--font-medium, 500);
  text-overflow: ellipsis;
  white-space: nowrap;
}

fieldset label {
  display: grid;
  gap: 0.3rem;
}

.metadata-status {
  min-width: 0;
  padding: 0.75rem 0.85rem 0.7rem 0;
}

.live-stars {
  position: relative;
  display: inline-block;
  margin-right: 0.3rem;
  color: rgba(255, 255, 255, 0.28);
  white-space: nowrap;
}

.live-stars span {
  position: absolute;
  inset: 0 auto 0 0;
  overflow: hidden;
  color: var(--text-color, #fff);
}

.status-value small {
  display: block;
  margin-top: 0.2rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
}

.live-heart {
  margin-right: 0.35rem;
  font-size: 1.25em;
}

.metadata-status + .metadata-status {
  padding-left: 0.85rem;
  border-left: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
}

.status-value {
  margin: 0.3rem 0 0;
  font-weight: var(--font-medium, 500);
}

fieldset label small {
  margin-left: 0.2rem;
  color: inherit;
  font-size: 0.82em;
  font-weight: var(--font-normal, 400);
  letter-spacing: 0;
  text-transform: none;
}

select {
  width: 100%;
  min-width: 0;
  max-width: 9.5rem;
  min-height: 2rem;
  padding: 0.2rem 1.5rem 0.2rem 0.45rem;
  border: 1px solid color-mix(in srgb, var(--text-color, #fff) 16%, transparent);
  border-radius: 0.3rem;
  color: inherit;
  background: color-mix(in srgb, var(--text-color, #fff) 6%, transparent);
  font: inherit;
}

select option {
  color: #1a1a1a;
  background: #fff;
}

.tag-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 0.6rem;
}

.field-name {
  margin-right: 0.45rem;
}

.tag {
  margin: 0.15rem 0.25rem 0.15rem 0;
  padding: 0.2rem 0.45rem;
  border: 1px solid color-mix(in srgb, var(--text-color, #fff) 12%, transparent);
  border-radius: 999px;
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  font-size: 0.82em;
}

.favorite-toggle {
  display: flex;
  align-items: center;
  min-height: 2.75rem;
  margin-top: 0.25rem;
  cursor: pointer;
}

.favorite-toggle input {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  opacity: 0;
}

.favorite-toggle:has(input:disabled) {
  cursor: default;
  opacity: 0.55;
}

.heart {
  width: 2rem;
  margin-right: 0.45rem;
  color: var(--text-secondary, rgba(255, 255, 255, 0.8));
  font-size: 1.4rem;
  text-align: center;
}

.favorite-toggle.selected .heart {
  color: var(--text-color, #fff);
}

.favorite-toggle > span:last-child {
  display: flex;
  flex-direction: column;
  font-weight: var(--font-medium, 500);
}

.favorite-toggle small {
  margin-top: 0.08rem;
  color: var(--text-tertiary, rgba(255, 255, 255, 0.6));
  font-size: 0.82em;
  font-weight: var(--font-normal, 400);
}

@media (max-width: 700px) {
  .metadata-groups {
    grid-template-columns: 1fr;
  }

  fieldset + fieldset {
    padding-left: 0;
    border-top: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
    border-left: 0;
  }

  .metadata-status + .metadata-status {
    padding-left: 0;
    border-top: 1px solid color-mix(in srgb, var(--text-color, #fff) 10%, transparent);
    border-left: 0;
  }
}
</style>
