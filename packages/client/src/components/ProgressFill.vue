<script setup lang="ts">
import { getProgressTransform, type PlaybackProgress } from '../utils/progress';

defineProps<{ percent: PlaybackProgress['percent'] }>();
</script>

<template>
  <div class="progress-fill" :style="{ transform: getProgressTransform(percent.value) }"></div>
</template>

<style scoped>
.progress-fill {
  width: 100%;
  height: 100%;
  -webkit-transform-origin: left center;
  transform-origin: left center;
  transition: transform 0.1s linear;
  will-change: transform;
}
</style>
