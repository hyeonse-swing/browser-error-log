import { afterEach, expect, it, vi } from 'vitest';
import { init, type BrowserErrorLogDeliveryClient } from './index';

const clients: BrowserErrorLogDeliveryClient[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function client() {
  const instance = init({ project: 'retry-after-test', endpoint: '/collector',
    preset: 'minimal', flushIntervalMs: 60_000, deliveryStatusLimit: 2 });
  clients.push(instance);
  return instance;
}

it('waits for a 429 retry delay before resending the same event ID', async () => {
  vi.useFakeTimers();
  const attempts: { at: number; id: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const { events } = JSON.parse(String(init.body));
    attempts.push({ at: Date.now(), id: events[0].eventId });
    return attempts.length === 1
      ? new Response(null, { status: 429, headers: { 'Retry-After': '2' } })
      : new Response(null, { status: 204 });
  }));
  const instance = client();
  const id = instance.captureException('synthetic failure')!;
  const flushing = instance.flush();

  await vi.advanceTimersByTimeAsync(1_999);
  expect(attempts).toEqual([{ at: attempts[0]!.at, id }]);
  await vi.advanceTimersByTimeAsync(1);
  await flushing;
  expect(attempts).toEqual([{ at: attempts[0]!.at, id }, { at: attempts[0]!.at + 2_000, id }]);
  expect(instance.getDeliveryStatus(id)).toEqual({ state: 'transport-accepted' });
  expect(instance.getStats()).toEqual({ queued: 0, sent: 1, dropped: 0 });
});

it.each([429, 503])('keeps a %i retry and later queued work out of lifecycle beacons', async status => {
  vi.useFakeTimers();
  const attempts: { at: number; id: string }[] = [];
  const sendBeacon = vi.fn(() => true);
  vi.stubGlobal('navigator', { sendBeacon });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    const { events } = JSON.parse(String(options.body));
    attempts.push({ at: Date.now(), id: events[0].eventId });
    return attempts.length === 1
      ? new Response(null, { status, headers: { 'Retry-After': '2' } })
      : new Response(null, { status: 204 });
  }));
  const instance = client();
  const first = instance.captureException('throttled')!;
  const result = instance.flushWithResult();
  await vi.advanceTimersByTimeAsync(0);
  const later = instance.captureException('queued while throttled')!;

  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  await vi.advanceTimersByTimeAsync(1_999);
  expect(sendBeacon).not.toHaveBeenCalled();
  expect(attempts).toEqual([{ at: attempts[0]!.at, id: first }]);

  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toEqual({ accepted: 2, dropped: 0, pending: 0, beaconQueued: 0 });
  expect(attempts).toEqual([
    { at: attempts[0]!.at, id: first },
    { at: attempts[0]!.at + 2_000, id: first },
    { at: attempts[0]!.at + 2_000, id: later },
  ]);
  expect(instance.getStats()).toEqual({ queued: 0, sent: 2, dropped: 0 });
});

it('keeps newly queued events behind the last retry-after after the original event is dropped', async () => {
  vi.useFakeTimers();
  const sendBeacon = vi.fn(() => true);
  vi.stubGlobal('navigator', { sendBeacon });
  const attempts: { at: number; id: string }[] = [];
  let later: string | undefined;
  let instance!: ReturnType<typeof client>;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit) => {
    const { events } = JSON.parse(String(options.body));
    attempts.push({ at: Date.now(), id: events[0].eventId });
    if (attempts.length === 3) later = instance.captureException('admitted after final rejection');
    return attempts.length <= 3
      ? new Response(null, { status: 429, headers: { 'Retry-After': '1' } })
      : new Response(null, { status: 204 });
  }));
  instance = client();
  const first = instance.captureException('exhausted')!;
  const result = instance.flushWithResult();

  await vi.advanceTimersByTimeAsync(2_500);
  window.dispatchEvent(new Event('pagehide'));
  expect(sendBeacon).not.toHaveBeenCalled();
  expect(attempts).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(500);
  expect(await result).toEqual({ accepted: 1, dropped: 1, pending: 0, beaconQueued: 0 });
  expect(attempts.map(attempt => attempt.id)).toEqual([first, first, first, later]);
  expect(attempts.map(attempt => attempt.at - attempts[0]!.at)).toEqual([0, 1_000, 2_000, 3_000]);
});

it('cancels the next batch wait on destroy after retries are exhausted', async () => {
  vi.useFakeTimers();
  let instance!: ReturnType<typeof client>;
  let attempts = 0;
  vi.stubGlobal('fetch', vi.fn(async () => {
    attempts++;
    if (attempts === 3) instance.captureException('queued after rejection');
    return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
  }));
  instance = client();
  instance.captureException('exhausted');
  const result = instance.flushWithResult();

  await vi.advanceTimersByTimeAsync(2_500);
  expect(attempts).toBe(3);
  instance.destroy();
  expect(await result).toEqual({ accepted: 0, dropped: 2, pending: 0, beaconQueued: 0 });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(attempts).toBe(3);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  'Tue, 01 Dec 2026 00:00:03 GMT',
  'Tuesday, 01-Dec-26 00:00:03 GMT',
  'Tue Dec  1 00:00:03 2026',
])('honors an HTTP-date from a 503 response (%s)', async header => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
  const attempts: number[] = [];
  vi.stubGlobal('fetch', vi.fn(async () => {
    attempts.push(Date.now());
    return attempts.length === 1
      ? new Response(null, { status: 503,
        headers: { 'Retry-After': header } })
      : new Response(null, { status: 204 });
  }));
  const instance = client();
  const id = instance.captureException('synthetic failure')!;
  const flushing = instance.flush();

  await vi.advanceTimersByTimeAsync(2_999);
  expect(attempts).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  await flushing;
  expect(attempts).toEqual([Date.parse('2026-12-01T00:00:00.000Z'), Date.parse('2026-12-01T00:00:03.000Z')]);
  expect(instance.getDeliveryStatus(id)).toEqual({ state: 'transport-accepted' });
});

it.each(['invalid date', 'Wed, 99 Dec 2026 00:00:03 GMT',
  'Tue, 31 Nov 2026 00:00:03 GMT', '999999999999999999999'])(
  'uses the established retry interval for an invalid Retry-After value %s', async header => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => fetch.mock.calls.length === 1
      ? new Response(null, { status: 429, headers: { 'Retry-After': header } })
      : new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const instance = client();
    instance.captureException('synthetic failure');
    const flushing = instance.flush();

    await vi.advanceTimersByTimeAsync(249);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await flushing;
    expect(fetch).toHaveBeenCalledTimes(2);
  },
);

it('cancels a long retry wait when destroyed without sending again', async () => {
  vi.useFakeTimers();
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const fetch = vi.fn(async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '2147484' },
  }));
  vi.stubGlobal('fetch', fetch);
  const instance = client();
  const id = instance.captureException('synthetic failure')!;
  const flushing = instance.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(timers).toHaveBeenCalledWith(expect.any(Function), 2_147_483_647);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  instance.destroy();
  await flushing;
  await vi.advanceTimersByTimeAsync(2_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(instance.getDeliveryStatus(id)).toEqual({ state: 'dropped', reason: 'destroyed' });
  expect(vi.getTimerCount()).toBe(0);
});
