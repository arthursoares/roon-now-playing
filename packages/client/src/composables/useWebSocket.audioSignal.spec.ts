import { createApp, defineComponent, h, ref, type App } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWebSocket } from './useWebSocket';

class MockWebSocket {
  static readonly OPEN = 1;
  static instances: MockWebSocket[] = [];

  readonly readyState = MockWebSocket.OPEN;
  readonly send = vi.fn();
  readonly close = vi.fn();
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((error: Event) => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;

  constructor() {
    MockWebSocket.instances.push(this);
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent<string>);
  }
}

describe('useWebSocket audio signal opt-in', () => {
  let app: App<Element>;

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    app?.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('requests, isolates, expires, and stops audio signal frames', () => {
    const requested = ref(true);
    let socketApi: ReturnType<typeof useWebSocket>;
    app = createApp(defineComponent({
      setup() {
        socketApi = useWebSocket({ audioSignal: requested });
        return () => h('div');
      },
    }));
    app.mount(document.createElement('div'));

    const socket = MockWebSocket.instances[0];
    socket.onopen?.();
    expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({
      type: 'client_metadata',
      audioSignal: true,
    });

    socketApi!.subscribeToZone('zone-a');
    socket.receive({
      type: 'now_playing', zone_id: 'zone-a', state: 'playing', track: null, seek_position: 0,
    });
    const frame = {
      sample_rate: 48_000,
      format: 'S32_LE',
      peak_dbfs: [-3, -4],
      rms_dbfs: [-12, -13],
    };
    socket.receive({ type: 'audio_signal', zone_id: 'zone-b', signal: frame });
    expect(socketApi!.audioSignal.value).toBeNull();

    socket.receive({ type: 'audio_signal', zone_id: 'zone-a', signal: frame });
    expect(socketApi!.audioSignal.value).toEqual(frame);
    vi.advanceTimersByTime(1_000);
    expect(socketApi!.audioSignal.value).toBeNull();

    socket.receive({ type: 'audio_signal', zone_id: 'zone-a', signal: frame });
    requested.value = false;
    socketApi!.updateMetadata();
    expect(socketApi!.audioSignal.value).toBeNull();
    const metadata = JSON.parse(socket.send.mock.calls[socket.send.mock.calls.length - 1][0]);
    expect(metadata).not.toHaveProperty('audioSignal');
  });
});
