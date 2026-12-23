import { afterEach, describe, expect, it, vi } from 'vitest';
import { init, type BrowserErrorLogClient, type BrowserErrorLogFlushClient, type BrowserErrorLogOptions } from './index';
import { init as initLite } from './lite';

const clients: BrowserErrorLogClient[] = [];

function client(overrides: Partial<BrowserErrorLogOptions> = {}): BrowserErrorLogFlushClient {
  const instance = init({ project: 'web', endpoint: '/collect', captureNetwork: false,
    flushIntervalMs: 60_000, transport: () => {}, ...overrides });
  clients.push(instance);
  return instance;
}

afterEach(() => {
  for (const instance of clients.splice(0)) instance.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('flushWithResult', () => {
  it.each([['full', init], ['lite', initLite]] as const)(
    'sends an event admitted while the %s client is finishing an empty flush',
    async (_entry, start) => {
      const transport = vi.fn();
      const instance = start({ project: 'web', transport, flushIntervalMs: 60_000 });
      clients.push(instance);

      const first = instance.flushWithResult();
      const eventId = instance.captureException('captured after empty flush started');
      const second = instance.flushWithResult();

      expect(second).toBe(first);
      expect(await second).toEqual({ accepted: 1, dropped: 0, pending: 0, beaconQueued: 0 });
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls[0][0].events[0].eventId).toBe(eventId);
    },
  );

  it('counts an accepted and a rejected event only in their own flush', async () => {
    const instance = client({ maxBatchSize: 1, transport: batch => {
      if (batch.events[0]?.message === 'reject') throw { status: 400 };
    } });
    instance.captureException('accept');
    instance.captureException('reject');

    expect(await instance.flushWithResult()).toEqual({
      accepted: 1, dropped: 1, pending: 0, beaconQueued: 0,
    });
    expect(instance.getStats()).toEqual({ queued: 0, sent: 1, dropped: 1 });

    instance.captureException('later');
    expect(await instance.flushWithResult()).toEqual({
      accepted: 1, dropped: 0, pending: 0, beaconQueued: 0,
    });
    expect(await instance.flushWithResult()).toEqual({
      accepted: 0, dropped: 0, pending: 0, beaconQueued: 0,
    });
  });

  it('shares work and the same result with concurrent callers, including a legacy flush', async () => {
    let release!: () => void;
    let instance!: BrowserErrorLogFlushClient;
    const transport = vi.fn(() => {
      if (transport.mock.calls.length === 1) {
        instance.captureException('captured during transport');
        return new Promise<void>(resolve => { release = resolve; });
      }
    });
    instance = client({ transport });
    instance.captureException('first');

    const legacy = instance.flush();
    const first = instance.flushWithResult();
    const second = instance.flushWithResult();
    expect(second).toBe(first);
    expect(transport).toHaveBeenCalledTimes(1);
    release();

    expect(await first).toEqual({ accepted: 2, dropped: 0, pending: 0, beaconQueued: 0 });
    expect(await second).toEqual(await first);
    await legacy;
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('reports offline work as pending and counts it in the later flush', async () => {
    let onLine = false;
    vi.stubGlobal('navigator', { get onLine() { return onLine; } });
    const transport = vi.fn();
    const instance = client({ pauseWhileOffline: true, transport });
    instance.captureException('offline');

    expect(await instance.flushWithResult()).toEqual({
      accepted: 0, dropped: 0, pending: 1, beaconQueued: 0,
    });
    expect(transport).not.toHaveBeenCalled();

    onLine = true;
    expect(await instance.flushWithResult()).toEqual({
      accepted: 1, dropped: 0, pending: 0, beaconQueued: 0,
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('counts a pagehide backup and queued beacon once even if fetch later accepts', async () => {
    let acceptFetch!: (response: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>(resolve => { acceptFetch = resolve; }));
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('navigator', { sendBeacon });
    const instance = client({ transport: undefined });
    instance.captureException('in flight');

    const result = instance.flushWithResult();
    expect(fetch).toHaveBeenCalledTimes(1);
    instance.captureException('queued after start');
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(2);
    acceptFetch(new Response(null, { status: 204 }));

    expect(await result).toEqual({ accepted: 0, dropped: 0, pending: 0, beaconQueued: 2 });
    expect(instance.getStats()).toEqual({ queued: 0, sent: 2, dropped: 0 });
  });

  it('falls back to fetch acceptance when the pagehide beacon is refused', async () => {
    let acceptFetch!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { acceptFetch = resolve; })));
    const sendBeacon = vi.fn(() => false);
    vi.stubGlobal('navigator', { sendBeacon });
    const instance = client({ transport: undefined });
    instance.captureException('retry normal path');

    const result = instance.flushWithResult();
    window.dispatchEvent(new Event('pagehide'));
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    acceptFetch(new Response(null, { status: 204 }));
    expect(await result).toEqual({ accepted: 1, dropped: 0, pending: 0, beaconQueued: 0 });
  });

  it('counts a successful retry once', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const instance = client({ transport: () => {
      if (++attempts === 1) throw { status: 503 };
    } });
    instance.captureException('retry');

    const result = instance.flushWithResult();
    await vi.advanceTimersByTimeAsync(250);
    expect(await result).toEqual({ accepted: 1, dropped: 0, pending: 0, beaconQueued: 0 });
    expect(attempts).toBe(2);
  });

  it('counts each 413 split outcome without counting the rejected parent batch', async () => {
    const batches: string[][] = [];
    const instance = client({ transport: batch => {
      const messages = batch.events.map(event => event.message);
      batches.push(messages);
      if (messages.length > 1) throw { status: 413 };
      if (messages[0] === 'drop') throw { status: 400 };
    } });
    instance.captureException('accept one');
    instance.captureException('drop');
    instance.captureException('accept two');

    expect(await instance.flushWithResult()).toEqual({
      accepted: 2, dropped: 1, pending: 0, beaconQueued: 0,
    });
    expect(batches).toEqual([
      ['accept one', 'drop', 'accept two'], ['accept one'], ['drop', 'accept two'],
      ['drop'], ['accept two'],
    ]);
  });

  it('counts overflow and destruction of the remaining admitted events once', async () => {
    let release!: () => void;
    const instance = client({ maxQueueSize: 2, transport: () =>
      new Promise<void>(resolve => { release = resolve; }) });
    instance.captureException('in flight');
    const result = instance.flushWithResult();
    instance.captureException('evicted');
    instance.captureException('queued');
    instance.captureException('last');
    instance.destroy();
    release();

    expect(await result).toEqual({ accepted: 0, dropped: 4, pending: 0, beaconQueued: 0 });
    expect(instance.getStats()).toEqual({ queued: 0, sent: 0, dropped: 4 });
  });

  it('excludes captures rejected before admission and returns zeros for disabled clients', async () => {
    const rejected = client({ sampleRate: 0 });
    rejected.captureException('filtered');
    expect(await rejected.flushWithResult()).toEqual({
      accepted: 0, dropped: 0, pending: 0, beaconQueued: 0,
    });
    const disabled = client({ enabled: false });
    expect(await disabled.flushWithResult()).toEqual({
      accepted: 0, dropped: 0, pending: 0, beaconQueued: 0,
    });
  });
});
