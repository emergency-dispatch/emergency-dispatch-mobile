import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mobileIncidentHub, MobileHubEvents } from '@/services/signalr.service';
import { storage } from '@/services/storage';
import { AppConfig } from '@/constants/config';

const RECORD_SEP = '\x1e';

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  public readyState = 0;
  public url: string;
  public sent: string[] = [];
  public onopen: (() => void) | null = null;
  public onmessage: ((ev: { data: string }) => void) | null = null;
  public onerror: (() => void) | null = null;
  public onclose: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  triggerOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  triggerMessage(data: string) {
    this.onmessage?.({ data });
  }
}

describe('NativeSignalRClient (signalr.service)', () => {
  const OriginalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    (globalThis as any).WebSocket = MockWebSocket;
    mobileIncidentHub.stop();
    (mobileIncidentHub as any).hasConnectedBefore = false;
    (mobileIncidentHub as any).handlers.clear();
    (mobileIncidentHub as any).reconnectHandlers.clear();
  });

  afterEach(() => {
    mobileIncidentHub.stop();
    (globalThis as any).WebSocket = OriginalWebSocket;
    vi.useRealTimers();
  });

  it('returns false immediately when no auth token is stored', async () => {
    const ok = await mobileIncidentHub.start();
    expect(ok).toBe(false);
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('negotiates, sends JSON protocol handshake, and flushes queued invoke frames on open', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-rt-1');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ connectionToken: 'conn-abc' }),
    } as any);

    const invokePromise = mobileIncidentHub.invoke('SubscribeIncident', 'inc-99');
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));

    const ws = MockWebSocket.instances[0];
    expect(ws.url).toContain('id=conn-abc');
    expect(ws.url).toContain('access_token=jwt-rt-1');

    ws.triggerOpen();
    await invokePromise;

    expect(mobileIncidentHub.isConnected()).toBe(true);
    expect(ws.sent[0]).toBe(JSON.stringify({ protocol: 'json', version: 1 }) + RECORD_SEP);
    expect(JSON.parse(ws.sent[1].replace(RECORD_SEP, ''))).toMatchObject({
      type: 1,
      target: 'SubscribeIncident',
      arguments: ['inc-99'],
    });
  });

  it('reassembles chunked SignalR frames separated by 0x1e and dispatches case-insensitively', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-rt-2');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ connectionToken: 'conn-2' }),
    } as any);

    const received: any[] = [];
    const unsub = mobileIncidentHub.on(MobileHubEvents.ReceiveIncidentStatus, (p) => received.push(p));

    const startPromise = mobileIncidentHub.start();
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws = MockWebSocket.instances[0];
    ws.triggerOpen();
    await startPromise;

    const frame = JSON.stringify({
      type: 1,
      target: 'receiveincidentstatus',
      arguments: [{ incidentId: 'inc-1', status: 'Dispatched' }],
    });
    // Deliver across two partial WebSocket chunks + malformed frame
    ws.triggerMessage(frame.slice(0, 25));
    ws.triggerMessage(frame.slice(25) + RECORD_SEP + '{bad-json' + RECORD_SEP);

    expect(received).toEqual([{ incidentId: 'inc-1', status: 'Dispatched' }]);

    unsub();
    ws.triggerMessage(frame + RECORD_SEP);
    expect(received).toHaveLength(1);
  });

  it('sends type-6 keepalive ping every 10s while connected and stops cleanly on stop()', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-rt-3');
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({ connectionToken: 'conn-3' }),
    } as any);

    const p = mobileIncidentHub.start();
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws = MockWebSocket.instances[0];
    ws.triggerOpen();
    await p;

    vi.advanceTimersByTime(10_000);
    expect(ws.sent).toContain(JSON.stringify({ type: 6 }) + RECORD_SEP);

    mobileIncidentHub.stop();
    expect(mobileIncidentHub.isConnected()).toBe(false);
  });

  it('schedules auto-reconnect when socket drops unexpectedly and fires onReconnected callbacks', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-rt-4');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ connectionToken: 'conn-4' }),
    } as any);

    const reconnectedSpy = vi.fn();
    mobileIncidentHub.on(MobileHubEvents.ReceiveNotification, vi.fn());
    mobileIncidentHub.onReconnected(reconnectedSpy);

    const p1 = mobileIncidentHub.start();
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    MockWebSocket.instances[0].triggerOpen();
    await p1;

    // Simulate unexpected drop
    MockWebSocket.instances[0].close();
    vi.advanceTimersByTime(1600);
    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));

    MockWebSocket.instances[1].triggerOpen();
    expect(reconnectedSpy).toHaveBeenCalledOnce();
  });

  it('returns false cleanly when negotiate endpoint throws network error', async () => {
    await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, 'jwt-rt-5');
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('Negotiate failed'));

    expect(await mobileIncidentHub.start()).toBe(false);
  });
});
