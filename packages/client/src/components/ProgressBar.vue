<script setup lang="ts">
import ProgressFill from './ProgressFill.vue';
import type { PlaybackProgress } from '../utils/progress';

defineProps<{
  playback: PlaybackProgress;
  showTime?: boolean;
}>();
</script>

<template>
  <div class="progress-bar-container">
    <div v-if="showTime" class="time-display">
      <span class="current">{{ playback.elapsed.value }}</span>
      <span class="duration">{{ playback.duration.value }}</span>
    </div>
    <div class="progress-bar">
      <ProgressFill :percent="playback.percent" />
    </div>
  </div>
</template>

<style scoped>
.progress-bar-container {
  width: 100%;
}

.time-display {
  display: flex;
  justify-content: space-between;
  margin-bottom: 0.5rem;
  font-size: var(--progress-time-size, 0.875rem);
  color: var(--text-tertiary, rgba(255, 255, 255, 0.7));
  font-variant-numeric: tabular-nums;
}

.progress-bar {
  height: var(--progress-bar-height, 4px);
  background: var(--progress-bar-bg, rgba(255, 255, 255, 0.2));
  border-radius: 2px;
  overflow: hidden;
}

.progress-fill {
  background: var(--progress-bar-fill, rgba(255, 255, 255, 0.9));
  border-radius: 2px;
}
</style>
