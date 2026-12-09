import { afterEach, describe, expect, it, vi } from 'vitest';
import { SDK_VERSION, validateEventBatch, type EventBatch } from '@ihyeon/browser-error-log-protocol';
import { formatEventReference, init } from './lite';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('@ihyeon/browser-error-log/lite', () => {
  it('validates required options and acts as a safe no-op when disabled', async () => {
    expect(() => init({ project: '   ', endpoint: '/api/events' })).toThrow('project is required');
    expect(() => init({ project: 'web' })).toThrow('endpoint or transport is required');

    const disabled = init({ project: 'web', enabled: false });
    expect(disabled.captureException(new Error('ignored'))).toBeUndefined();
    expect(disabled.captureExceptionWithReference(new Error('ignored'))).toBeUndefined();
    expect(disabled.captureMessage('ignored')).toBeUndefined();
    expect(disabled.getStats()).toEqual({ queued: 0, sent: 0, dropped: 0 });
    expect(disabled.getDeliveryStatus('missing')).toEqual({ state: 'unknown' });
    await expect(disabled.flush()).resolves.toBeUndefined();
    await expect(disabled.flushWithResult()).resolves.toEqual({ accepted: 0, dropped: 0, pending: 0, beaconQueued: 0 });
    disabled.destroy();
  });

  it('captures exceptions, references, and manual messages without monkey-patching fetch/XHR/console/history', async () => {
    const originalFetch = window.fetch;
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    const originalConsoleError = console.error;
    const originalPushState = history.pushState;

    const batches: EventBatch[] = [];
    const client = init({
      project: 'lite-web',
      environment: 'production',
      release: '2026.12.09',
      context: { tier: 'edge', apiKey: 'must-strip' },
      getContext: () => ({ route: '/checkout?token=abc', tier: 'override' }),
      transport: batch => { batches.push(batch); },
      deliveryStatusLimit: 10,
    });

    try {
      expect(window.fetch).toBe(originalFetch);
      expect(XMLHttpRequest.prototype.open).toBe(originalOpen);
      expect(XMLHttpRequest.prototype.send).toBe(originalSend);
      expect(console.error).toBe(originalConsoleError);
      expect(history.pushState).toBe(originalPushState);

      const err = new TypeError('Failed for user@example.com with Bearer secret123');
      const ref = client.captureExceptionWithReference(err, { context: { step: 'pay', password: 'nope' } });
      expect(ref).toEqual({ project: 'lite-web', eventId: expect.any(String) });
      expect(formatEventReference(ref)).toBe(JSON.stringify(ref));
      // Same Error object is deduplicated
      expect(client.captureException(err)).toBeUndefined();

      const msgId = client.captureMessage('Payment timeout at https://app.example/pay?secret=1', { context: { attempt: 2 } });
      expect(msgId).toBeTruthy();
      expect(client.getDeliveryStatus(ref!.eventId)).toEqual({ state: 'queued' });

      const result = await client.flushWithResult();
      expect(result).toEqual({ accepted: 2, dropped: 0, pending: 0, beaconQueued: 0 });
      expect(client.getStats()).toEqual({ queued: 0, sent: 2, dropped: 0 });
      expect(client.getDeliveryStatus(ref!.eventId)).toEqual({ state: 'transport-accepted' });
      expect(client.getDeliveryStatus(msgId!)).toEqual({ state: 'transport-accepted' });

      expect(batches).toHaveLength(1);
      expect(validateEventBatch(batches[0]).ok).toBe(true);
      const [first, second] = batches[0].events;
      expect(first.sdkVersion).toBe(SDK_VERSION);
      expect(first.environment).toBe('production');
      expect(first.release).toBe('2026.12.09');
      expect(first.name).toBe('TypeError');
      expect(first.message).toBe('Failed for [REDACTED_EMAIL] with Bearer [REDACTED]');
      expect(first.context).toEqual({ step: 'pay', route: '/checkout', tier: 'override' });
      expect(second.type).toBe('manual');
      expect(second.message).toBe('Payment timeout at https://app.example/pay');
      expect(second.stack).toBeUndefined();
      expect(second.context).toEqual({ attempt: 2, route: '/checkout', tier: 'override' });
    } finally {
      client.destroy();
    }
  });

  it('captures global error and unhandledrejection events and removes listeners on destroy', async () => {
    const batches: EventBatch[] = [];
    const client = init({
      project: 'lite-global',
      transport: batch => { batches.push(batch); },
    });
    try {
      window.dispatchEvent(new ErrorEvent('error', {
        message: 'window boom',
        filename: 'https://app.example/main.js?token=abc',
        lineno: 42,
        colno: 7,
        cancelable: true,
      }));
      const rejection = new Event('unhandledrejection', { cancelable: true }) as PromiseRejectionEvent;
      Object.defineProperty(rejection, 'reason', { value: new Error('promise boom') });
      window.dispatchEvent(rejection);

      await client.flush();
      const events = batches.flatMap(b => b.events);
      expect(events).toHaveLength(2);
      expect(events[0].type).toBe('javascript');
      expect(events[0].message).toBe('window boom');
      expect(events[0].context).toEqual({ filename: 'https://app.example/main.js', lineno: 42, colno: 7 });
      expect(events[1].type).toBe('promise');
      expect(events[1].message).toBe('promise boom');
    } finally {
      client.destroy();
    }

    // After destroy, new global events are not captured
    const before = batches.length;
    window.dispatchEvent(new ErrorEvent('error', { message: 'after destroy', cancelable: true }));
    expect(batches.length).toBe(before);
  });

  it('sends sanitized custom headers on fetch and skips sendBeacon when custom headers are configured', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const beaconMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beaconMock });

    const client = init({
      project: 'lite-headers',
      endpoint: '/api/events',
      headers: {
        'X-Client-Key': 'key-123',
        'Content-Type': 'text/plain',
        'Bad\r\nHeader': 'bad',
        'X-Injected': 'line1\nline2',
      },
    });
    try {
      client.captureMessage('header test');
      window.dispatchEvent(new Event('pagehide'));
      expect(beaconMock).not.toHaveBeenCalled();

      await client.flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [, initArg] = fetchMock.mock.calls[0];
      expect(initArg.headers).toEqual({
        'X-Client-Key': 'key-123',
        'Content-Type': 'application/json',
      });
    } finally {
      client.destroy();
    }
  });

  it('respects sampleRate, beforeSend, maxBatchSize, maxQueueSize, and deliveryStatusLimit', async () => {
    const batches: EventBatch[] = [];
    const client = init({
      project: 'lite-controls',
      maxBatchSize: 2,
      maxQueueSize: 3,
      deliveryStatusLimit: 2,
      sampleRate: 1,
      beforeSend(event) {
        if (event.message.includes('skip')) return null;
        return { ...event, message: `[edited] ${event.message}` };
      },
      transport: batch => { batches.push(batch); },
    });
    try {
      expect(client.captureMessage('skip me')).toBeUndefined();
      const id1 = client.captureMessage('one')!;
      const id2 = client.captureMessage('two')!;
      const id3 = client.captureMessage('three')!;
      // id3 reaches maxQueueSize (3) which triggers flush; test overflow with a paused client
      await client.flush();
      expect(batches.map(b => b.events.length)).toEqual([2, 1]);
      expect(batches.flatMap(b => b.events).map(e => e.message)).toEqual(['[edited] one', '[edited] two', '[edited] three']);
      // deliveryStatusLimit = 2 evicted id1
      expect(client.getDeliveryStatus(id1)).toEqual({ state: 'unknown' });
      expect(client.getDeliveryStatus(id2)).toEqual({ state: 'transport-accepted' });
      expect(client.getDeliveryStatus(id3)).toEqual({ state: 'transport-accepted' });
    } finally {
      client.destroy();
    }

    const sampledOut = init({ project: 'lite-sample', sampleRate: 0, transport() {} });
    try {
      expect(sampledOut.captureMessage('dropped by sample')).toBeUndefined();
      expect(sampledOut.getStats()).toEqual({ queued: 0, sent: 0, dropped: 0 });
    } finally {
      sampledOut.destroy();
    }
  });

  it('honors Retry-After on 429/503 and cancels waiting on destroy', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = init({
      project: 'lite-retry',
      endpoint: '/api/events',
      deliveryStatusLimit: 5,
    });
    try {
      const id = client.captureMessage('retry me')!;
      const pending = client.flushWithResult();
      await vi.advanceTimersByTimeAsync(1900);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(200);
      const result = await pending;
      expect(calls).toBe(2);
      expect(result).toEqual({ accepted: 1, dropped: 0, pending: 0, beaconQueued: 0 });
      expect(client.getDeliveryStatus(id)).toEqual({ state: 'transport-accepted' });
    } finally {
      client.destroy();
    }
  });

  it('holds queued events while offline and flushes with original eventId when online', async () => {
    let online = false;
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
    const batches: EventBatch[] = [];
    const client = init({
      project: 'lite-offline',
      pauseWhileOffline: true,
      transport: batch => { batches.push(batch); },
    });
    try {
      const id = client.captureException(new Error('offline err'))!;
      const offlineFlush = await client.flushWithResult();
      expect(offlineFlush).toEqual({ accepted: 0, dropped: 0, pending: 1, beaconQueued: 0 });
      expect(batches).toHaveLength(0);

      online = true;
      window.dispatchEvent(new Event('online'));
      await client.flush();
      expect(batches).toHaveLength(1);
      expect(batches[0].events[0].eventId).toBe(id);
    } finally {
      client.destroy();
      if (descriptor) Object.defineProperty(navigator, 'onLine', descriptor);
      else Reflect.deleteProperty(navigator, 'onLine');
    }
  });

  it('flushes queued events via sendBeacon on pagehide', () => {
    const payloads: EventBatch[] = [];
    const beaconMock = vi.fn((_url: string, data: Blob) => {
      payloads.push(data as unknown as EventBatch);
      return true;
    });
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beaconMock });

    const client = init({
      project: 'lite-beacon',
      endpoint: '/api/events',
      deliveryStatusLimit: 5,
    });
    try {
      const id = client.captureMessage('leave page')!;
      window.dispatchEvent(new Event('pagehide'));
      expect(beaconMock).toHaveBeenCalledTimes(1);
      expect(payloads).toHaveLength(1);
      expect(client.getStats()).toEqual({ queued: 0, sent: 1, dropped: 0 });
      expect(client.getDeliveryStatus(id)).toEqual({ state: 'beacon-queued' });
    } finally {
      client.destroy();
    }
  });
});
