<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  changedValues,
  defaultTuning,
  GLOBAL_PARAMS,
  isTunableScene,
  resetScene,
  sceneParams,
  setGlobal,
  setSceneValue,
  type TuningParam,
  type TuningState,
} from './tuning';

// Hand-tuning panel for the Cover scenes, mounted only with ?tune=1. It never touches the engine: it emits new
// tuning state and the layout debounces and applies it.
const props = defineProps<{
  state: TuningState;
  sceneId: string;
  sceneName: string;
}>();

const emit = defineEmits<{
  update: [state: TuningState];
}>();

const open = ref(true);
const exportVisible = ref(false);
const copyNote = ref('');

const params = computed(() => sceneParams(props.sceneId));
const exportJson = computed(() => JSON.stringify(changedValues(props.state), null, 2));

function valueOf(param: TuningParam, scope: 'global' | 'scene'): number {
  if (scope === 'global') return props.state[param.key as 'coverSize' | 'coverOffset'];
  return isTunableScene(props.sceneId) ? props.state.scenes[props.sceneId][param.key] : param.default;
}

function change(param: TuningParam, scope: 'global' | 'scene', event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(value)) return;
  if (scope === 'global') emit('update', setGlobal(props.state, param.key as 'coverSize' | 'coverOffset', value));
  else if (isTunableScene(props.sceneId)) emit('update', setSceneValue(props.state, props.sceneId, param.key, value));
}

function resetCurrentScene(): void {
  if (isTunableScene(props.sceneId)) emit('update', resetScene(props.state, props.sceneId));
}

function resetAll(): void {
  emit('update', defaultTuning());
}

async function copyValues(): Promise<void> {
  exportVisible.value = true;
  try {
    await navigator.clipboard.writeText(exportJson.value);
    copyNote.value = 'Copied to the clipboard.';
  } catch {
    // Clipboard access needs a secure context; the text below can be selected by hand.
    copyNote.value = 'Clipboard unavailable: select and copy the text below.';
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== 't' || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range'))) return;
  open.value = !open.value;
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <!-- Clicks must not reach the page's click-to-cycle-layout handler. -->
  <aside class="visualizer-tuning" :class="{ 'visualizer-tuning--closed': !open }" @click.stop @dblclick.stop>
    <button
      v-if="!open"
      class="tuning-toggle"
      type="button"
      @click="open = true"
    >
      Tuning (T)
    </button>

    <template v-else>
      <header class="tuning-header">
        <h2 class="tuning-title">Tuning · {{ sceneName }}</h2>
        <button class="tuning-toggle" type="button" @click="open = false">Hide (T)</button>
      </header>

      <section class="tuning-group" aria-label="Cover">
        <h3 class="tuning-heading">Cover (all cover scenes)</h3>
        <label v-for="param in GLOBAL_PARAMS" :key="param.key" class="tuning-row">
          <span class="tuning-label">{{ param.label }}</span>
          <input
            class="tuning-slider"
            type="range"
            :min="param.min"
            :max="param.max"
            :step="param.step"
            :value="valueOf(param, 'global')"
            @input="change(param, 'global', $event)"
          />
          <input
            class="tuning-number"
            type="number"
            :min="param.min"
            :max="param.max"
            :step="param.step"
            :value="valueOf(param, 'global')"
            @change="change(param, 'global', $event)"
          />
        </label>
      </section>

      <section v-if="params.length" class="tuning-group" :aria-label="sceneName">
        <h3 class="tuning-heading">{{ sceneName }}</h3>
        <label v-for="param in params" :key="param.key" class="tuning-row">
          <span class="tuning-label">{{ param.label }}</span>
          <input
            class="tuning-slider"
            type="range"
            :min="param.min"
            :max="param.max"
            :step="param.step"
            :value="valueOf(param, 'scene')"
            @input="change(param, 'scene', $event)"
          />
          <input
            class="tuning-number"
            type="number"
            :min="param.min"
            :max="param.max"
            :step="param.step"
            :value="valueOf(param, 'scene')"
            @change="change(param, 'scene', $event)"
          />
        </label>
      </section>
      <p v-else class="tuning-note">This scene has no tunable parameters; the cover settings above still apply to it.</p>

      <div class="tuning-actions">
        <button type="button" :disabled="!params.length" @click="resetCurrentScene">Reset scene</button>
        <button type="button" @click="resetAll">Reset all</button>
        <button type="button" @click="copyValues">Copy values</button>
      </div>

      <div v-if="exportVisible" class="tuning-export">
        <p class="tuning-note">{{ copyNote }}</p>
        <textarea class="tuning-json" readonly rows="8" :value="exportJson" @focus="($event.target as HTMLTextAreaElement).select()" />
      </div>
    </template>
  </aside>
</template>

<style scoped>
.visualizer-tuning {
  position: absolute;
  z-index: 5;
  top: 1.5vmin;
  top: 1.5cqmin;
  right: 1.5vmin;
  right: 1.5cqmin;
  box-sizing: border-box;
  width: clamp(280px, 34vmin, 520px);
  width: clamp(280px, 34cqmin, 520px);
  max-height: calc(100% - 3vmin);
  max-height: calc(100% - 3cqmin);
  overflow-y: auto;
  padding: 1.2vmin 1.5vmin;
  padding: 1.2cqmin 1.5cqmin;
  border-radius: 1vmin;
  border-radius: 1cqmin;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: clamp(12px, 1.5vmin, 22px);
  font-size: clamp(12px, 1.5cqmin, 22px);
  line-height: 1.35;
  text-shadow: none;
  user-select: none;
}

.visualizer-tuning--closed {
  width: auto;
  padding: 0;
  background: transparent;
}

.tuning-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8em;
}

.tuning-title {
  margin: 0;
  font-size: 1.15em;
  font-weight: 700;
}

.tuning-heading {
  margin: 0.9em 0 0.3em;
  font-size: 0.85em;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.7;
}

.tuning-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr) 5.2em;
  align-items: center;
  gap: 0.6em;
  margin: 0.25em 0;
}

.tuning-slider {
  width: 100%;
  min-width: 0;
}

.tuning-number {
  box-sizing: border-box;
  width: 100%;
  padding: 0.15em 0.3em;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 0.3em;
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  font: inherit;
  font-variant-numeric: tabular-nums;
}

.tuning-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em;
  margin-top: 1em;
}

button {
  padding: 0.3em 0.8em;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 0.35em;
  background: rgba(255, 255, 255, 0.12);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

button:disabled {
  opacity: 0.4;
  cursor: default;
}

.tuning-note {
  margin: 0.6em 0 0.3em;
  opacity: 0.8;
}

.tuning-json {
  box-sizing: border-box;
  width: 100%;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 0.3em;
  background: rgba(255, 255, 255, 0.08);
  color: inherit;
  font: 0.85em ui-monospace, monospace;
  user-select: text;
}
</style>
