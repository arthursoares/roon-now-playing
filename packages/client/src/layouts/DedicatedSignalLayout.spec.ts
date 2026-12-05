import { createApp, defineComponent, h, nextTick, provide, ref, shallowRef, type App } from 'vue';
import type { AudioSignalFrame, Track } from '@roon-screen-cover/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_SIGNAL_CONTEXT } from '../components/audioSignal';
import DedicatedSignalLayout from './DedicatedSignalLayout.vue';

const track: Track = {
  title: '15 Step',
  artist: 'Radiohead',
  album: 'In Rainbows',
  duration_seconds: 237,
  artwork_key: 'in-rainbows',
};

function frame(overrides: Partial<AudioSignalFrame> = {}): AudioSignalFrame {
  return {
    sample_rate: 44_100,
    format: 'S32_LE',
    dac: { name: 'Topping D10s', bit_depth: 32 },
    peak_dbfs: [-2, -3],
    rms_dbfs: [-18, -19],
    spectrum_dbfs: Array.from({ length: 24 }, (_, index) => -20 - index),
    ...overrides,
  };
}

describe('DedicatedSignalLayout', () => {
  let app: App<Element> | null;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    app = null;
    host = document.createElement('div');
    document.body.append(host);
  });

  afterEach(() => {
    app?.unmount();
    host.remove();
    vi.restoreAllMocks();
  });

  function mount(options: {
    kind: 'vu' | 'spectrum';
    playing?: boolean;
    signal?: AudioSignalFrame | null;
    currentTrack?: Track | null;
  }) {
    const playing = ref(options.playing ?? true);
    const signal = shallowRef<AudioSignalFrame | null>(options.signal ?? null);
    app = createApp(defineComponent({
      setup() {
        provide(AUDIO_SIGNAL_CONTEXT, { mode: ref(null), signal });
        return () => h(DedicatedSignalLayout, {
          kind: options.kind,
          track: options.currentTrack === undefined ? track : options.currentTrack,
          state: playing.value ? 'playing' : 'paused',
          isPlaying: playing.value,
          playback: { percent: ref(19), elapsed: ref('0:45'), duration: ref('3:57') },
          artworkUrl: '/api/artwork/in-rainbows',
          zoneName: 'HiFi',
          background: 'black',
        });
      },
    }));
    app.mount(host);
    return { playing, signal };
  }

  it('mounts the live spectrum only for a complete playing frame', async () => {
    const { signal } = mount({ kind: 'spectrum', signal: frame({ spectrum_dbfs: Array(23).fill(-30) }) });
    expect(host.querySelector('[aria-label="Spectrum analyzer"]')).toBeNull();
    expect(host.querySelector('.instrument-stage .artwork')).not.toBeNull();
    expect(host.textContent).toContain('Waiting for live audio');

    signal.value = frame();
    await nextTick();

    expect(host.querySelector('[aria-label="Spectrum analyzer"]')).not.toBeNull();
    expect(host.textContent).toContain('Topping D10s · 44.1 kHz · 32-bit PCM');
  });

  it('replaces a valid instrument with artwork while paused', async () => {
    const { playing } = mount({ kind: 'spectrum', signal: frame() });
    expect(host.querySelector('[aria-label="Spectrum analyzer"]')).not.toBeNull();

    playing.value = false;
    await nextTick();

    expect(host.querySelector('[aria-label="Spectrum analyzer"]')).toBeNull();
    expect(host.querySelector('.instrument-stage .artwork')).not.toBeNull();
    expect(host.textContent).toContain('Paused');
  });

  it('handles a missing track without dropping the dedicated layout', () => {
    mount({ kind: 'vu', signal: null, currentTrack: null });

    expect(host.querySelector('.vu-layout')).not.toBeNull();
    expect(host.textContent).toContain('No playback');
  });
});
