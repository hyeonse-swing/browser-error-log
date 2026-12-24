import { afterEach, expect, it, vi } from 'vitest';
import type { ErrorEventRecord } from '@ihyeon/browser-error-log-protocol';
import { createSavedQueue } from './saved-queue';

afterEach(() => { window.localStorage.clear(); });

const event = (sequence: number): ErrorEventRecord => ({
  schemaVersion: 1, eventId: `sample-${sequence}`, project: 'sample', environment: 'test', release: 'build',
  sdkVersion: 'test', occurredAt: '2026-12-04T00:00:00.000Z', viewId: 'view', sequence,
  elapsedMs: sequence, type: 'manual', message: 'Example fixture', page: 'https://example.test/', runtime: 'browser',
});

it('limits stored events, keeps scopes separate and removes expired records', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
  const options = { key: 'sample', maxEvents: 2, maxAgeMs: 1000 };
  const queue = createSavedQueue(options, 3, 'sample', 'test', 'https://example.test/log', false)!;
  for (const id of [1, 2, 3]) queue.save(event(id));
  expect(queue.restore().map(item => item.eventId)).toEqual(['sample-2', 'sample-3']);
  expect(window.localStorage.length).toBe(2);
  const otherScope = createSavedQueue(options, 3, 'sample', 'test', 'https://example.test/other-log', false)!;
  expect(otherScope.restore()).toEqual([]);
  clock.mockReturnValue(101_000);
  expect(queue.restore()).toEqual([]);
  expect(window.localStorage.length).toBe(0);
});

it('allows capture to continue when the browser rejects storage writes', () => {
  const queue = createSavedQueue({ key: 'no-storage' }, 3, 'sample', 'test', undefined, true)!;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  expect(() => queue.save(event(1))).not.toThrow();
  expect(queue.restore()).toEqual([]);
});

it('redacts legacy entries before returning or rewriting them without changing retry IDs', () => {
  const prefix = 'browser-error-log:v1:' + JSON.stringify(['legacy', 'sample', 'test', '', true]) + ':';
  const key = prefix + 'sample-1';
  window.localStorage.setItem(key, JSON.stringify({
    savedAt: Date.now(),
    event: { ...event(1), page: '/orders/10023?key=removed#private',
      context: { customerId: 'unshared-customer', stage: 'checkout' } },
  }));
  const queue = createSavedQueue({ key: 'legacy' }, 3, 'sample', 'test', undefined, true)!;
  expect(queue.restore()[0]).toMatchObject({ eventId: 'sample-1', page: '/orders/:id', context: { stage: 'checkout' } });
  expect(window.localStorage.getItem(key)).not.toMatch(/10023|unshared-customer|\?key|#private/);
});
