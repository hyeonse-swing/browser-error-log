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
