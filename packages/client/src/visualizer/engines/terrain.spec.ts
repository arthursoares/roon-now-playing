import { describe, expect, it, vi } from 'vitest';
import { SignalModel } from '../signalModel';
import { WaveformSynth } from '../waveform';
import { createTerrainEngine } from './terrain';
import type { EngineOptions } from './types';

/** A WebGL stand-in: constants are numbers, everything else is a spy. */
function fakeGl(overrides: Record<string, unknown>) {
  const target: Record<string | symbol, unknown> = { ...overrides };
  return new Proxy(target, {
    get(object, key) {
      if (!(key in object)) object[key] = typeof key === 'string' && /^[A-Z][A-Z0-9_]*$/.test(key) ? 1 : vi.fn(() => ({}));
      return object[key];
    },
  }) as unknown as WebGL2RenderingContext;
}

const options = (): EngineOptions => ({
  signal: new SignalModel(),
  synth: new WaveformSynth(),
  renderScale: 0.5,
  fontFamily: 'Inter',
  width: 800,
  height: 600,
});

function canvasWith(gl: WebGL2RenderingContext) {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getContext').mockReturnValue(gl as unknown as RenderingContext);
  return canvas;
}

describe('createTerrainEngine', () => {
  it('releases the WebGL context when a shader fails to compile', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({ getExtension: vi.fn(() => ({ loseContext })), getShaderParameter: vi.fn(() => false), getShaderInfoLog: vi.fn(() => 'bad shader') });

    expect(() => createTerrainEngine(canvasWith(gl), options())).toThrow('bad shader');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('releases the WebGL context when buffer setup throws after linking', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({
      getExtension: vi.fn(() => ({ loseContext })),
      getShaderParameter: vi.fn(() => true),
      getProgramParameter: vi.fn(() => true),
      createVertexArray: vi.fn(() => { throw new Error('out of memory'); }),
    });

    expect(() => createTerrainEngine(canvasWith(gl), options())).toThrow('out of memory');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('keeps the context for a working engine and releases it once on dispose', () => {
    const loseContext = vi.fn();
    const gl = fakeGl({
      getExtension: vi.fn(() => ({ loseContext })),
      getShaderParameter: vi.fn(() => true),
      getProgramParameter: vi.fn(() => true),
    });

    const canvas = canvasWith(gl);
    const engine = createTerrainEngine(canvas, options());
    expect([canvas.width, canvas.height]).toEqual([400, 300]);
    engine.resize(1000, 800);
    expect([canvas.width, canvas.height]).toEqual([500, 400]);
    expect(loseContext).not.toHaveBeenCalled();
    engine.dispose();
    engine.dispose();
    expect(loseContext).toHaveBeenCalledTimes(1);
  });
});
