<script setup lang="ts">
import { ref, watch, computed } from "vue";
import type { Track, PlaybackState, BackgroundType } from "@roon-screen-cover/shared";
import DynamicBackground from '../components/DynamicBackground.vue';
import AlbumRatingMetadata from '../components/AlbumRatingMetadata.vue';
import { useColorExtraction } from '../composables/useColorExtraction';
import { useBackgroundStyle } from '../composables/useBackgroundStyle';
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

const backgroundRef = computed(() => props.background);
const artworkUrlRef = computed(() => props.artworkUrl);
const { colors, vibrantGradient, palette } = useColorExtraction(artworkUrlRef);
const { style: backgroundStyle } = useBackgroundStyle(backgroundRef, colors, vibrantGradient);

const usesDynamicBackground = computed(() =>
  isDynamicBackground(props.background)
);

// Determine if dark mode based on background type
const isDarkMode = computed(() => {
    if (props.background === 'white') return false;
    if (props.background === 'black') return true;
    // For color-based backgrounds, use the extracted color mode
    return colors.value.mode === 'dark';
});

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
            }, 400);
        }
    },
    { immediate: true },
);

const layoutClass = computed(() => ({
    "cover-layout": true,
    "dark-mode": isDarkMode.value,
}));
</script>

<template>
    <DynamicBackground
        v-if="usesDynamicBackground"
        :type="background"
        :artwork-url="artworkUrl"
        :palette="palette"
        :vibrant-gradient="vibrantGradient"
        :class="layoutClass"
    >
        <div class="cover-content">
            <div class="safe-zone">
                <div class="artwork-stack">
                <div class="artwork-container">
                    <!-- Previous artwork (for crossfade) -->
                    <img
                        v-if="previousArtwork && artworkTransitioning"
                        :src="previousArtwork"
                        alt=""
                        class="artwork artwork-previous"
                    />
                    <!-- Current artwork -->
                    <img
                        v-if="displayedArtwork"
                        :src="displayedArtwork"
                        :alt="track?.album || 'Album artwork'"
                        class="artwork"
                        :class="{ 'artwork-entering': artworkTransitioning }"
                    />
                    <!-- Placeholder for missing artwork -->
                    <div v-else class="artwork-placeholder">
                        <svg viewBox="0 0 24 24" fill="currentColor">
                            <path
                                d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"
                            />
                        </svg>
                    </div>
                </div>
                <AlbumRatingMetadata class="cover-rating" />
                </div>
            </div>
        </div>
    </DynamicBackground>

    <div v-else :class="layoutClass" :style="backgroundStyle">
        <div class="safe-zone">
            <div class="artwork-stack">
            <div class="artwork-container">
                <!-- Previous artwork (for crossfade) -->
                <img
                    v-if="previousArtwork && artworkTransitioning"
                    :src="previousArtwork"
                    alt=""
                    class="artwork artwork-previous"
                />
                <!-- Current artwork -->
                <img
                    v-if="displayedArtwork"
                    :src="displayedArtwork"
                    :alt="track?.album || 'Album artwork'"
                    class="artwork"
                    :class="{ 'artwork-entering': artworkTransitioning }"
                />
                <!-- Placeholder for missing artwork -->
                <div v-else class="artwork-placeholder">
                    <svg viewBox="0 0 24 24" fill="currentColor">
                        <path
                            d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"
                        />
                    </svg>
                </div>
            </div>
            <AlbumRatingMetadata class="cover-rating" />
            </div>
        </div>
    </div>
</template>

<style scoped>
.cover-layout {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    transition: background 0.5s ease-out;
    container-type: inline-size;
}

/* Content wrapper for DynamicBackground - provides centering that .cover-layout normally provides */
.cover-content {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
}

.safe-zone {
    width: 85%;
    height: 85%;
    display: flex;
    align-items: center;
    justify-content: center;
}

.artwork-container {
    position: relative;
    width: calc(min(70vh, 80vw) * var(--artwork-scale, 1));
    height: calc(min(70vh, 80vw) * var(--artwork-scale, 1));
    aspect-ratio: 1;
}
.artwork-stack { display: flex; flex-direction: column; align-items: stretch; }
.artwork-stack .artwork-container { flex: 0 0 auto; }
.cover-rating { padding: 0 0.3rem; }

.artwork {
    width: 100%;
    height: 100%;
    object-fit: contain;
    border-radius: 4px;
    /* Light mode shadow */
    box-shadow: 0 15px 40px rgba(0, 0, 0, 0.18);
    transition: opacity 0.4s ease-out;
}

.dark-mode .artwork {
    /* Dark mode shadow - higher opacity */
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}

.artwork-previous {
    position: absolute;
    inset: 0;
    z-index: 1;
    opacity: 1;
    animation: fadeOut 0.4s ease-out forwards;
}

.artwork-entering {
    animation: fadeIn 0.4s ease-out;
}

@keyframes fadeOut {
    from {
        opacity: 1;
    }
    to {
        opacity: 0;
    }
}

@keyframes fadeIn {
    from {
        opacity: 0;
    }
    to {
        opacity: 1;
    }
}

/* Placeholder for missing artwork */
.artwork-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    /* Light mode: light gray */
    background: #f0f0f0;
    color: #ccc;
    box-shadow: 0 15px 40px rgba(0, 0, 0, 0.1);
}

.dark-mode .artwork-placeholder {
    /* Dark mode: dark gray */
    background: #1a1a1a;
    color: #333;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
}

.artwork-placeholder svg {
    width: 25%;
    height: 25%;
}

/* Responsive adjustments for smaller screens */
@media (max-width: 600px) {
    .artwork-container {
        width: calc(min(70vh, 80vw) * var(--artwork-scale, 1));
        height: calc(min(70vh, 80vw) * var(--artwork-scale, 1));
    }
}

/* Larger displays - keep artwork appropriately sized */
@media (min-width: 1900px) {
    .artwork-container {
        width: calc(min(80vh, 80vw) * var(--artwork-scale, 1));
        height: calc(min(80vh, 80vw) * var(--artwork-scale, 1));
    }
}
</style>
