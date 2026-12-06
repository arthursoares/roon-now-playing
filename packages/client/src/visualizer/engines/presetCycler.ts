// Picks the next stock MilkDrop preset: random without immediate repeats, on a timer, or sooner when a
// preset renders too slowly on this device. Slow presets are remembered so later sessions avoid them.

export const SLOW_PRESETS_KEY = 'roon-screen-cover:milkdrop-slow';
export const MAX_SLOW_PRESETS = 40;
export const CYCLE_INTERVAL_MS = 20_000;
export const BLEND_MS = 2_700;
const SLOW_FPS = 20;
/** Measuring window after the blend completes. */
const PROBE_MS = 3_000;
/** A longer gap between frames (hidden tab, throttled idle) invalidates the measurement. */
const MAX_FRAME_GAP_MS = 500;

export function loadSlowPresets(storage: Pick<Storage, 'getItem'> | null = safeStorage()): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(SLOW_PRESETS_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string').slice(-MAX_SLOW_PRESETS) : [];
  } catch {
    return [];
  }
}

export function saveSlowPresets(names: readonly string[], storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(SLOW_PRESETS_KEY, JSON.stringify(names.slice(-MAX_SLOW_PRESETS)));
  } catch {
    // Private mode or a full quota: the list simply is not remembered.
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class PresetCycler {
  current = '';
  private slow: string[];
  private switchedAt = 0;
  private probeStart: number | null = null;
  private probeFrames = 0;
  private probed = false;
  private lastFrameAt: number | null = null;

  constructor(
    private readonly names: readonly string[],
    private readonly options: {
      rng?: () => number;
      slow?: readonly string[];
      persist?: (slow: readonly string[]) => void;
    } = {},
  ) {
    this.slow = [...(options.slow ?? [])].slice(-MAX_SLOW_PRESETS);
  }

  get slowPresets(): readonly string[] {
    return this.slow;
  }

  /** Chooses the first preset. */
  start(now: number): string {
    return this.switchTo(now);
  }

  /**
   * Call after every rendered frame. Returns the next preset name when it is time to switch,
   * otherwise null. `fullSpeed` is false for throttled frames, which do not count towards the probe.
   */
  frame(now: number, fullSpeed: boolean): string | null {
    const gap = this.lastFrameAt === null ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = now;

    if (now - this.switchedAt >= CYCLE_INTERVAL_MS) return this.switchTo(now);

    const blendDone = this.switchedAt + BLEND_MS;
    if (now < blendDone || this.probed) return null;
    if (!fullSpeed || gap > MAX_FRAME_GAP_MS) {
      this.probeStart = null;
      return null;
    }
    if (this.probeStart === null) {
      this.probeStart = now;
      this.probeFrames = 0;
      return null;
    }
    this.probeFrames += 1;
    const elapsed = now - this.probeStart;
    if (elapsed < PROBE_MS) return null;
    if ((this.probeFrames / elapsed) * 1000 < SLOW_FPS) {
      this.markSlow(this.current);
      return this.switchTo(now);
    }
    this.probed = true;
    return null;
  }

  /** A preset that failed to load or compile is skipped like a slow one, but is not remembered. */
  skip(now: number): string {
    return this.switchTo(now);
  }

  private markSlow(name: string): void {
    this.slow = [...this.slow.filter((n) => n !== name), name].slice(-MAX_SLOW_PRESETS);
    this.options.persist?.(this.slow);
  }

  private switchTo(now: number): string {
    const rng = this.options.rng ?? Math.random;
    let pool = this.names.filter((name) => name !== this.current && !this.slow.includes(name));
    // Never exclude everything: fall back to any other preset, then to the only one.
    if (!pool.length) pool = this.names.filter((name) => name !== this.current);
    if (!pool.length) pool = [...this.names];
    this.current = pool[Math.floor(rng() * pool.length) % pool.length] ?? '';
    this.switchedAt = now;
    this.probeStart = null;
    this.probeFrames = 0;
    this.probed = false;
    this.lastFrameAt = now;
    return this.current;
  }
}
