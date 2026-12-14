// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateEventBatch, type EventBatch } from '@ihyeon/browser-error-log-protocol';
import { init as initFull } from './index';
import { init as initLite } from './lite';

class MockWorkerGlobalScope extends EventTarget {
  location: { href: string; origin: string };
  fetch: typeof fetch;
  constructor(href: string, fetchImpl: typeof fetch) {
    super();
    const url = new URL(href);
    this.location = { href: url.href, origin: url.origin };
    this.fetch = fetchImpl;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Web Worker environment compatibility', () => {
  it('runs full SDK cleanly in a Web Worker-like global without window or document', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');

    const delivered: { url: string; batch: EventBatch }[] = [];
    const workerFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/events')) {
        delivered.push({ url, batch: JSON.parse(String(init?.body)) as EventBatch });
        return new Response(null, { status: 204 });
      }
      return new Response('boom', { status: 503 });
    });

    const workerSelf = new MockWorkerGlobalScope('https://app.example.test/workers/sync.js?token=secret', workerFetch);
    vi.stubGlobal('WorkerGlobalScope', MockWorkerGlobalScope);
    vi.stubGlobal('self', workerSelf);

    const client = initFull({
      project: 'worker-full',
      environment: 'production',
      endpoint: '/api/events',
      preset: 'detailed',
      pauseWhileOffline: true,
      persistentQueue: { key: 'worker-queue' },
      deliveryStatusLimit: 10,
    });

    try {
      const ref = client.captureExceptionWithReference(new Error('worker full failure'), {
        context: { job: 'reindex', token: 'must-strip' },
      });
      expect(ref).toEqual({ project: 'worker-full', eventId: expect.any(String) });

      // Global error and unhandled rejection dispatched on worker self
      const errorEvent = new Event('error');
      Object.defineProperties(errorEvent, {
        message: { value: 'worker global error' },
        filename: { value: 'https://app.example.test/workers/sync.js?secret=1' },
        lineno: { value: 19 },
        colno: { value: 4 },
      });
      workerSelf.dispatchEvent(errorEvent);

      const rejectionEvent = new Event('unhandledrejection');
      Object.defineProperty(rejectionEvent, 'reason', { value: new Error('worker rejection') });
      workerSelf.dispatchEvent(rejectionEvent);

      // Network capture via worker self.fetch
      const failedRes = await workerSelf.fetch('https://app.example.test/api/upstream?key=hide');
      expect(failedRes.status).toBe(503);

      const result = await client.flushWithResult();
      expect(result).toEqual({ accepted: 4, dropped: 0, pending: 0, beaconQueued: 0 });
      expect(client.getDeliveryStatus(ref!.eventId)).toEqual({ state: 'transport-accepted' });
      expect(delivered).toHaveLength(1);
      expect(delivered[0].url).toBe('https://app.example.test/api/events');
      expect(validateEventBatch(delivered[0].batch).ok).toBe(true);

      const events = delivered[0].batch.events;
      expect(events).toHaveLength(4);
      expect(events[0].page).toBe('https://app.example.test/workers/sync.js');
      expect(events[0].context).toEqual({ job: 'reindex' });
      expect(events[1].type).toBe('javascript');
      expect(events[1].context).toEqual({ filename: 'https://app.example.test/workers/sync.js', lineno: 19, colno: 4 });
      expect(events[2].type).toBe('promise');
      expect(events[2].message).toBe('worker rejection');
      expect(events[3].type).toBe('http');
      expect(events[3].network?.status).toBe(503);
      expect(events[3].network?.url).toBe('https://app.example.test/api/upstream');
    } finally {
      client.destroy();
    }

    // Fetch wrapper is restored cleanly on destroy
    expect(workerSelf.fetch).toBe(workerFetch);
  });

  it('runs ./lite cleanly in a minimal self-only Worker global without WorkerGlobalScope or navigator', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');

    const delivered: { url: string; headers: Record<string, string>; batch: EventBatch }[] = [];
    const workerFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      delivered.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        batch: JSON.parse(String(init?.body)) as EventBatch,
      });
      return new Response(null, { status: 204 });
    });

    const workerSelf = new MockWorkerGlobalScope('https://app.example.test/workers/lite.js?session=abc', workerFetch);
    vi.stubGlobal('self', workerSelf);
    vi.stubGlobal('navigator', undefined);

    const client = initLite({
      project: 'worker-lite',
      endpoint: '/api/events',
      headers: { 'X-Worker': 'lite' },
      pauseWhileOffline: true,
      deliveryStatusLimit: 10,
    });

    try {
      const ref = client.captureExceptionWithReference(new TypeError('worker lite crash'));
      expect(ref).toEqual({ project: 'worker-lite', eventId: expect.any(String) });
      const msgId = client.captureMessage('worker lite notice');
      expect(msgId).toBeTruthy();

      const errorEvent = new Event('error');
      Object.defineProperty(errorEvent, 'message', { value: 'worker lite uncaught' });
      workerSelf.dispatchEvent(errorEvent);

      const result = await client.flushWithResult();
      expect(result).toEqual({ accepted: 3, dropped: 0, pending: 0, beaconQueued: 0 });
      expect(client.getDeliveryStatus(ref!.eventId)).toEqual({ state: 'transport-accepted' });
      expect(client.getDeliveryStatus(msgId!)).toEqual({ state: 'transport-accepted' });
      expect(delivered).toHaveLength(1);
      expect(delivered[0].url).toBe('https://app.example.test/api/events');
      expect(delivered[0].headers).toEqual({ 'X-Worker': 'lite', 'Content-Type': 'application/json' });
      expect(validateEventBatch(delivered[0].batch).ok).toBe(true);
      expect(delivered[0].batch.events[0].page).toBe('https://app.example.test/workers/lite.js');
      expect(delivered[0].batch.events[0].browser).toBeUndefined();
      expect(delivered[0].batch.events[2].type).toBe('javascript');
    } finally {
      client.destroy();
    }
  });

  it('remains an inert SSR no-op in plain Node.js without window, document, or self', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
    expect(typeof self).toBe('undefined');

    const full = initFull({ project: 'ssr-node' });
    const lite = initLite({ project: 'ssr-node-lite' });
    expect(full.captureExceptionWithReference(new Error('ssr'))).toBeUndefined();
    expect(lite.captureExceptionWithReference(new Error('ssr'))).toBeUndefined();
    await expect(full.flushWithResult()).resolves.toEqual({ accepted: 0, dropped: 0, pending: 0, beaconQueued: 0 });
    await expect(lite.flushWithResult()).resolves.toEqual({ accepted: 0, dropped: 0, pending: 0, beaconQueued: 0 });
    full.destroy();
    lite.destroy();
  });
});
