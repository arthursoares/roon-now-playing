import type { InjectionKey, Ref, ShallowRef } from 'vue';
import type { AudioSignalFrame } from '@roon-screen-cover/shared';

export type AudioSignalMode = 'stereo' | 'spectrum';

export interface AudioSignalContext {
  mode: Readonly<Ref<AudioSignalMode | null>>;
  signal: Readonly<ShallowRef<AudioSignalFrame | null>>;
}

export const AUDIO_SIGNAL_CONTEXT: InjectionKey<AudioSignalContext> = Symbol('audio-signal');

export function formatAudioSignalOutput(frame: AudioSignalFrame): string {
  const rate = `${frame.sample_rate / 1_000} kHz`;
  const dac = frame.dac;
  if (!dac) return `${rate} PCM`;
  const format = dac.bit_depth ? `${dac.bit_depth}-bit PCM` : 'PCM';
  return `${dac.name} · ${rate} · ${format}`;
}
