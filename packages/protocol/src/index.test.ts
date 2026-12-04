import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { BREADCRUMB_LIMITS, EVENT_LABELS, formatEventReference, isBreadcrumbTrail, isEventRecord, isEventType, parseEventReference, validateEventBatch, type Breadcrumb, type ErrorEventRecord, type EventType } from './index';

it('validates complete batches and reports an invalid field without exposing its value', () => {
  const event: ErrorEventRecord = { schemaVersion: 1, eventId: 'case-1', project: 'sample',
    environment: 'test', release: 'v1', sdkVersion: '0.2.35', occurredAt: '2026-12-04T00:01:00.000Z',
    viewId: 'view', sequence: 1, elapsedMs: 1, type: 'http', message: 'synthetic',
    page: 'https://example.test/', runtime: 'browser', context: { count: 2 },
    network: { method: 'GET', url: 'https://example.test/items', durationMs: 30, status: 503 } };
  const batch = { schemaVersion: 1, events: [event] };
  expect(validateEventBatch(batch)).toEqual({ ok: true, value: batch });
  expect(validateEventBatch({ ...batch, schemaVersion: 2 })).toEqual({
    ok: false, issue: { path: 'schemaVersion', code: 'unsupported_version' },
  });
  expect(validateEventBatch({ ...batch, events: [event, { ...event, network: { ...event.network, status: 700 } }] })).toEqual({
    ok: false, issue: { path: 'events[1].network.status', code: 'invalid_value' },
  });
  expect(validateEventBatch({ ...batch, events: Array.from({ length: 101 }, () => event) })).toEqual({
    ok: false, issue: { path: 'events', code: 'too_many_events' },
  });
  for (const key of ['eventId', 'project'] as const) {
    const blank = { ...event, [key]: ' \t\u00a0' };
    expect(validateEventBatch({ ...batch, events: [blank] })).toEqual({
      ok: false, issue: { path: 'events[0].' + key, code: 'invalid_value' },
    });
    expect(parseEventReference(blank)).toBeUndefined();
    const padded = { ...event, [key]: ' valid ' };
    expect(isEventRecord(padded)).toBe(true);
    expect(parseEventReference(padded)?.[key]).toBe(padded[key]);
  }
  expect(isEventRecord({ ...event, context: new Map() })).toBe(false);
  expect(isEventRecord({ ...event, context: { count: Infinity } })).toBe(false);
});

it('reads only the project and event ID from a support reference or v1 event', () => {
  for (const project of ['first', 'second']) {
    const ref = { project, eventId: 'shared-id' };
    expect(parseEventReference({ schemaVersion: 1, ...ref, message: 'some details' })).toEqual(ref);
    expect(parseEventReference(ref)).toEqual(ref);
    expect(parseEventReference(JSON.stringify(ref))).toEqual(ref);
    expect(parseEventReference('\uFEFF' + JSON.stringify(ref))).toEqual(ref);
    expect(parseEventReference('\uFEFF\uFEFF' + JSON.stringify(ref))).toBeUndefined();
  }
  for (const value of [null, [], {}, { project: 'web' }, { project: '', eventId: 'id' },
    { project: 'web', eventId: '  ' }, { project: 1, eventId: 'id' },
    Object.create({ project: 'inherited', eventId: 'id' })]) {
    expect(parseEventReference(value)).toBeUndefined();
  }
});

it('formats a support reference without event details and reads one pasted JSON layer', () => {
  const reference = { project: 'web', eventId: 'id "one"', message: 'private details' };
  const text = formatEventReference(reference);
  expect(text).toBe('{"project":"web","eventId":"id \\"one\\""}');
  expect(parseEventReference(text)).toEqual({ project: 'web', eventId: 'id "one"' });
  expect(parseEventReference(JSON.stringify(text))).toBeUndefined();
  expect(parseEventReference('invalid JSON')).toBeUndefined();
  expect(parseEventReference('["web","id"]')).toBeUndefined();
  expect(formatEventReference({ project: 'web', eventId: ' ' })).toBeUndefined();
});

it('exposes resource failures as a distinct event type', () => {
  const type: EventType = 'resource';
  expect(EVENT_LABELS[type]).toBe('Resource failure');
});

const entry = (): Breadcrumb => ({
  occurredAt: '2026-11-02T00:00:00.000Z', category: 'navigation', message: 'Checkout opened',
  data: { route: 'checkout', count: 2, ready: true, optional: null },
});

describe('breadcrumb wire contract', () => {
  it('accepts bounded scalar entries and an empty trail without changing the input', () => {
    const trail = [entry()];
    const before = JSON.stringify(trail);
    expect(isBreadcrumbTrail(trail)).toBe(true);
    expect(isBreadcrumbTrail([])).toBe(true);
    expect(JSON.stringify(trail)).toBe(before);
    expect(isBreadcrumbTrail(Array.from({ length: BREADCRUMB_LIMITS.count }, entry))).toBe(true);
    expect(isBreadcrumbTrail([{ ...entry(), data: Object.assign(Object.create(null), { state: 'ready' }) }])).toBe(true);
    expect(isBreadcrumbTrail([{ ...entry(), data: runInNewContext('({ state: "ready" })') }])).toBe(true);
  });

  it('rejects values whose breadcrumb data changes or disappears on the wire', () => {
    const withData = (data: unknown) => [{ ...entry(), data }];
    for (const data of [
      { at: new Date('2026-01-01T00:00:00.000Z') },
      new Map([['state', 'ready']]),
      new Date('2026-01-01T00:00:00.000Z'),
      { state: 'ready', toJSON() { return { state: 'changed' }; } },
      Object.assign(Object.create({ toJSON() { return { state: 'changed' }; } }), { state: 'ready' }),
      Object.defineProperty({ state: 'ready' }, 'hidden', { value: 'lost' }),
      { get state() { return 'ready'; } },
      { [Symbol('lost')]: 'ready' },
    ]) expect(isBreadcrumbTrail(withData(data))).toBe(false);
    expect(isBreadcrumbTrail([Object.assign(Object.create({ toJSON() { return null; } }), entry())])).toBe(false);
    expect(isBreadcrumbTrail(withData({ state: 'ready' }))).toBe(true);
  });

  it.each([
    Object.assign([entry()], { toJSON: () => [] }),
    [Object.defineProperty(entry(), 'message', { enumerable: false })],
    [Object.create(entry())],
    undefined, null, {}, [null],
    [{ ...entry(), occurredAt: '2026-11-02' }],
    [{ ...entry(), occurredAt: '2026-02-30T00:00:00.000Z' }],
    [{ ...entry(), occurredAt: '2026-11-02T09:00:00.000+09:00' }],
    [{ ...entry(), category: '' }],
    [{ ...entry(), category: 'x'.repeat(BREADCRUMB_LIMITS.category + 1) }],
    [{ ...entry(), message: ' ' }],
    [{ ...entry(), message: 'x'.repeat(BREADCRUMB_LIMITS.message + 1) }],
    [{ ...entry(), secret: 'unexpected field' }],
    [{ ...entry(), data: { nested: { unsafe: true } } }],
    [{ ...entry(), data: { count: Infinity } }],
    [{ ...entry(), data: [] }],
    [{ ...entry(), data: { ['x'.repeat(BREADCRUMB_LIMITS.dataKey + 1)]: true } }],
    [{ ...entry(), data: { text: 'x'.repeat(BREADCRUMB_LIMITS.dataString + 1) } }],
    [{ ...entry(), data: Object.fromEntries(Array.from({ length: BREADCRUMB_LIMITS.dataKeys + 1 }, (_, i) => [`key${i}`, i])) }],
    Array.from({ length: BREADCRUMB_LIMITS.count + 1 }, entry),
  ].map(value => ({ value })))('rejects malformed or oversized trail %#', ({ value }) => {
    expect(isBreadcrumbTrail(value)).toBe(false);
  });

  it('bounds UTF-8 bytes independently of entry count and string character limits', () => {
    const trail = Array.from({ length: BREADCRUMB_LIMITS.count }, () => ({
      ...entry(), message: '한'.repeat(BREADCRUMB_LIMITS.message),
    }));
    expect(new TextEncoder().encode(JSON.stringify(trail)).length).toBeGreaterThan(BREADCRUMB_LIMITS.bytes);
    expect(isBreadcrumbTrail(trail)).toBe(false);
  });

  it('rejects hostile values without throwing', () => {
    const hostile = new Proxy({}, { ownKeys() { throw new Error('unavailable'); } });
    expect(isBreadcrumbTrail([hostile])).toBe(false);
    const getter = { ...entry(), get message(): never { throw new Error('unavailable'); } };
    expect(isBreadcrumbTrail([getter])).toBe(false);
  });
});

it('recognizes exactly the v1 event type identifiers', () => {
  for (const type of Object.keys(EVENT_LABELS)) expect(isEventType(type)).toBe(true);
  for (const value of [null, 0, {}, 'unknown', 'toString', 'HTTP']) expect(isEventType(value)).toBe(false);
});
