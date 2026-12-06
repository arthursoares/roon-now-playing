import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BLEND_MS,
  CYCLE_INTERVAL_MS,
  loadSlowPresets,
  MAX_SLOW_PRESETS,
  PresetCycler,
  saveSlowPresets,
  SLOW_PRESETS_KEY,
} from './presetCycler';

const names = ['a', 'b', 'c', 'd'];

/** Renders frames at `fps` between two times, returning the first preset switch (if any). */
function play(cycler: PresetCycler, from: number, to: number, fps: number, fullSpeed = true): { at: number; name: string } | null {
  for (let now = from; now <= to; now += 1000 / fps) {
    const next = cycler.frame(now, fullSpeed);
    if (next) return { at: now, name: next };
  }
  return null;
}

describe('PresetCycler', () => {
  it('cycles every 20 s without immediate repeats', () => {
    const cycler = new PresetCycler(names, { rng: () => 0 });
    let current = cycler.start(0);
    for (let cycle = 1; cycle <= 6; cycle += 1) {
      const switched = play(cycler, (cycle - 1) * CYCLE_INTERVAL_MS + 16, cycle * CYCLE_INTERVAL_MS + 100, 60);
      expect(switched?.at).toBeGreaterThanOrEqual(cycle * CYCLE_INTERVAL_MS);
      expect(switched?.name).not.toBe(current);
      current = switched!.name;
    }
  });

  it('skips a preset that stays under 20 fps after its blend and remembers it', () => {
    const persist = vi.fn();
    const cycler = new PresetCycler(names, { rng: () => 0, persist });
    const first = cycler.start(0);

    const switched = play(cycler, 16, 15_000, 12);
    expect(switched).not.toBeNull();
    expect(switched!.at).toBeGreaterThanOrEqual(BLEND_MS + 3000);
    expect(switched!.at).toBeLessThan(CYCLE_INTERVAL_MS);
    expect(switched!.name).not.toBe(first);
    expect(cycler.slowPresets).toEqual([first]);
    expect(persist).toHaveBeenCalledWith([first]);
  });

  it('keeps a preset that renders at a healthy rate', () => {
    const cycler = new PresetCycler(names, { rng: () => 0 });
    cycler.start(0);
    expect(play(cycler, 16, 19_000, 30)).toBeNull();
    expect(cycler.slowPresets).toEqual([]);
  });

  it('does not judge throttled idle frames or frames after a long gap', () => {
    const cycler = new PresetCycler(names, { rng: () => 0 });
    cycler.start(0);
    expect(play(cycler, 16, 15_000, 10, false)).toBeNull();
    expect(cycler.slowPresets).toEqual([]);

    // A hidden tab: one frame long after the previous one restarts the probe instead of counting as slow.
    const hidden = new PresetCycler(names, { rng: () => 0 });
    hidden.start(0);
    expect(play(hidden, 16, 2000, 60)).toBeNull();
    expect(hidden.frame(9000, true)).toBeNull();
    expect(hidden.frame(9016, true)).toBeNull();
    expect(play(hidden, 9032, 12_000, 60)).toBeNull();
  });

  it('excludes known slow presets but never everything', () => {
    const cycler = new PresetCycler(names, { rng: () => 0.99, slow: ['b', 'c'] });
    const seen = new Set<string>();
    seen.add(cycler.start(0));
    for (let i = 1; i < 10; i += 1) seen.add(cycler.frame(i * CYCLE_INTERVAL_MS, true) ?? '');
    expect(seen.has('b')).toBe(false);
    expect(seen.has('c')).toBe(false);

    const everything = new PresetCycler(names, { rng: () => 0, slow: [...names] });
    expect(names).toContain(everything.start(0));
    const only = new PresetCycler(['solo'], { rng: () => 0.5, slow: ['solo'] });
    expect(only.start(0)).toBe('solo');
    expect(only.frame(CYCLE_INTERVAL_MS, true)).toBe('solo');
  });

  it('caps the remembered list', () => {
    const many = Array.from({ length: MAX_SLOW_PRESETS + 10 }, (_, i) => `p${i}`);
    const cycler = new PresetCycler([...many, 'fresh'], { rng: () => 0.9999, slow: many });
    const first = cycler.start(0);
    expect(first).toBe('fresh');
    play(cycler, 16, 15_000, 10);
    expect(cycler.slowPresets.length).toBeLessThanOrEqual(MAX_SLOW_PRESETS);
    expect(cycler.slowPresets[cycler.slowPresets.length - 1]).toBe('fresh');
  });
});

describe('slow preset storage', () => {
  beforeEach(() => window.localStorage.clear());

  it('round-trips through localStorage', () => {
    saveSlowPresets(['x', 'y']);
    expect(window.localStorage.getItem(SLOW_PRESETS_KEY)).toBe('["x","y"]');
    expect(loadSlowPresets()).toEqual(['x', 'y']);
  });

  it('ignores malformed data', () => {
    window.localStorage.setItem(SLOW_PRESETS_KEY, '{nope');
    expect(loadSlowPresets()).toEqual([]);
    window.localStorage.setItem(SLOW_PRESETS_KEY, '[1,"ok",null]');
    expect(loadSlowPresets()).toEqual(['ok']);
  });

  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadSlowPresets(broken)).toEqual([]);
    expect(() => saveSlowPresets(['x'], broken)).not.toThrow();
  });
});
