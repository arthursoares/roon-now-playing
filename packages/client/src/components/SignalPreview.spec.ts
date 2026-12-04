import { createApp, defineComponent, h, nextTick, provide, ref, shallowRef, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AudioSignalFrame } from '@roon-screen-cover/shared';
import SignalPreview from './SignalPreview.vue';
import { AUDIO_SIGNAL_CONTEXT, type AudioSignalMode } from './audioSignal';

describe('SignalPreview', () => {
  let app: App<Element> | null = null;
  let host: HTMLDivElement;
  const mode = ref<AudioSignalMode | null>(null);
  const signal = shallowRef<AudioSignalFrame | null>(null);

  beforeEach(() => {
    mode.value = null;
    signal.value = null;
    host = document.createElement('div');
    document.body.append(host);
    app = createApp(defineComponent({
      setup() {
        provide(AUDIO_SIGNAL_CONTEXT, { mode, signal });
        return () => h(SignalPreview);
      },
    }));
    app.mount(host);
  });

  afterEach(() => {
    app?.unmount();
    app = null;
    host.remove();
  });

  it('stays absent when the display has not opted in', async () => {
    signal.value = frame();
    await nextTick();

    expect(host.querySelector('.signal-preview')).toBeNull();
  });

  it('renders independent RMS fills and peak markers in stereo mode', async () => {
    mode.value = 'stereo';
    signal.value = frame({
      peak_dbfs: [-3, -9],
      rms_dbfs: [-24, -48],
    });
    await nextTick();

    const rows = host.querySelectorAll('.meter-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.level-readout')?.textContent).toBe('-24.0 dBFS');
    expect(rows[1].querySelector('.level-readout')?.textContent).toBe('-48.0 dBFS');
    expect(rows[0].querySelectorAll('.meter-segment--active').length)
      .toBeGreaterThan(rows[1].querySelectorAll('.meter-segment--active').length);
    const peakMarkers = host.querySelectorAll<HTMLElement>('.peak-marker');
    expect(peakMarkers).toHaveLength(2);
    expect(peakMarkers[0].style.getPropertyValue('--peak-level')).toBe('0.95');
    expect(peakMarkers[1].style.getPropertyValue('--peak-level')).toBe('0.85');
    expect(host.querySelector('.signal-legend')?.textContent).toContain('RMS');
    expect(host.querySelector('.signal-legend')?.textContent).toContain('Peak');
    expect(host.querySelector('[data-signal-source="simulated"]')).toBeNull();
  });

  it('shows DAC output metadata in stereo mode and follows sample-rate changes', async () => {
    mode.value = 'stereo';
    signal.value = frame({
      sample_rate: 96_000,
      dac: { name: 'Topping D10s', bit_depth: 32 },
    });
    await nextTick();

    const output = host.querySelector('.signal-dac');
    expect(output?.getAttribute('aria-label')).toBe('DAC output');
    expect(output?.textContent).toBe('Topping D10s · 96 kHz · 32-bit PCM');

    signal.value = frame({
      sample_rate: 44_100,
      dac: { name: 'Topping D10s', bit_depth: 32 },
    });
    await nextTick();

    expect(host.querySelector('.signal-dac')?.textContent)
      .toBe('Topping D10s · 44.1 kHz · 32-bit PCM');
  });

  it('keeps rate and PCM visible for older frames without DAC metadata', async () => {
    mode.value = 'stereo';
    signal.value = frame({ sample_rate: 96_000 });
    await nextTick();

    expect(host.querySelector('.signal-dac')?.textContent).toBe('96 kHz PCM');
  });

  it('hides spectrum mode until a complete spectrum is available', async () => {
    mode.value = 'spectrum';
    signal.value = frame();
    await nextTick();
    expect(host.querySelector('.signal-preview')).toBeNull();

    signal.value = frame({ spectrum_dbfs: Array.from({ length: 24 }, (_, index) => -index * 4) });
    await nextTick();
    expect(host.querySelectorAll('.spectrum-band')).toHaveLength(24);
  });

  it('shows DAC output metadata alongside a complete spectrum', async () => {
    mode.value = 'spectrum';
    signal.value = frame({
      sample_rate: 88_200,
      dac: { name: 'USB DAC' },
      spectrum_dbfs: Array.from({ length: 24 }, (_, index) => -index * 4),
    });
    await nextTick();

    expect(host.querySelectorAll('.spectrum-band')).toHaveLength(24);
    expect(host.querySelector('.signal-dac')?.textContent)
      .toBe('USB DAC · 88.2 kHz · PCM');
  });
});

function frame(overrides: Partial<AudioSignalFrame> = {}): AudioSignalFrame {
  return {
    sample_rate: 48_000,
    format: 'S32_LE',
    peak_dbfs: [-3, -4],
    rms_dbfs: [-12, -13],
    ...overrides,
  };
}
