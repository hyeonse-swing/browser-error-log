import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { init } from '@ihyeon/browser-error-log';
import { init as initLite } from '@ihyeon/browser-error-log/lite';
import type { EventBatch } from '@ihyeon/browser-error-log-protocol';
import { ErrorBoundary } from './index';

afterEach(() => { vi.restoreAllMocks(); });

it.each([true, false])('applies component stack privacy to custom clients with capture %s', captureComponentStack => {
  const captureException = vi.fn();
  const client = { captureException, flush: async () => {}, destroy: () => {}, getStats: () => ({ queued: 0, sent: 0, dropped: 0 }) };
  const boundary = new ErrorBoundary({ client, captureComponentStack, children: null });
  const error = new Error('Synthetic render failure');
  boundary.componentDidCatch(error, { componentStack: 'at Example (file:///Users/example-owner/private.tsx:4:2)' });
  expect(captureException).toHaveBeenCalledWith(error, captureComponentStack
    ? { type: 'react', componentStack: 'at Example ([LOCAL_PATH])' }
    : { type: 'react' });
});

it.each([0, 1])('provides recovery with sample rate %s and falls back to manual copying', async sampleRate => {
  const client = init({ project: 'support', sampleRate, transport() {} });
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: vi.fn().mockRejectedValue(new Error('denied')),
  } });
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  let fail = true;
  function Child() { if (fail) throw new Error('fixture'); return <span>healthy</span>; }
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      root.render(<ErrorBoundary client={client} useDefaultFallback fallbackLanguage="ko"><Child /></ErrorBoundary>);
    });
    expect(node.querySelector('[role="alert"]')?.textContent).toBe('이 화면을 표시할 수 없습니다.');
    const [retry, copy] = [...node.querySelectorAll('button')];
    const reference = node.querySelector('input');
    if (sampleRate === 1) {
      expect(JSON.parse(reference!.value)).toEqual({ project: 'support', eventId: expect.any(String) });
      await act(async () => { copy!.click(); });
      expect(document.activeElement).toBe(reference);
      expect(reference!.selectionEnd).toBe(reference!.value.length);
      expect(node.querySelector('[role="status"]')?.textContent).toBe('선택한 참조를 직접 복사하세요.');
    } else {
      expect(reference).toBeNull();
      expect(copy).toBeUndefined();
    }
    fail = false;
    await act(async () => { retry!.click(); });
    expect(node.textContent).toBe('healthy');
  } finally {
    await act(async () => { root.unmount(); });
    node.remove();
    if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
    else Reflect.deleteProperty(navigator, 'clipboard');
    client.destroy();
  }
});

it('shows only the current capture reference after retrying, without an onCapture handler', async () => {
  const batches: EventBatch[] = [];
  const client = init({ project: 'support', transport: batch => { batches.push(batch); } });
  const rootNode = document.createElement('div');
  const root = createRoot(rootNode);
  let message = 'A';
  let previousReset: (() => void) | undefined;
  const rendered: { message: string; eventId?: string; referenceText?: string }[] = [];
  function Child(): React.ReactNode { throw new Error(message); }
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      root.render(<ErrorBoundary client={client} fallback={(error, reset, reference, referenceText) => {
        if (error.message === 'A') previousReset = reset;
        rendered.push({ message: error.message, eventId: reference?.eventId, referenceText });
        return <button onClick={reset}>{reference?.eventId}</button>;
      }}><Child /></ErrorBoundary>);
    });
    const first = rootNode.textContent;
    expect(first).toBeTruthy();
    expect(rendered.at(-1)?.referenceText).toBe(JSON.stringify({ project: 'support', eventId: first }));
    message = 'B';
    await act(async () => { rootNode.querySelector('button')!.click(); });
    const second = rootNode.textContent;
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(rendered.at(-1)?.referenceText).toBe(JSON.stringify({ project: 'support', eventId: second }));
    expect(rendered.some(frame => frame.message === 'B' && frame.eventId === first)).toBe(false);
    await act(async () => { previousReset!(); });
    expect(rootNode.textContent).toBe(second);
    await client.flush();
    expect(batches.flatMap(batch => batch.events).map(event => event.eventId)).toEqual([first, second]);
  } finally {
    await act(async () => { root.unmount(); });
    client.destroy();
  }
});

it.each([null, undefined, false, 0, '', 'render failed', { toString() { throw new Error('unreadable'); } }])(
  'keeps the fallback usable for a non-Error throw (case %#)', async (thrown) => {
    const captureException = vi.fn();
    const onCapture = vi.fn();
    const client = { captureException, flush: async () => {}, destroy: () => {}, getStats: () => ({ queued: 0, sent: 0, dropped: 0 }) };
    const node = document.createElement('div');
    document.body.append(node);
    const root = createRoot(node);
    let shouldThrow = true;
    function Child() { if (shouldThrow) throw thrown; return <span>healthy</span>; }
    const fallback = vi.fn((error: Error, reset: () => void) => <button onClick={reset}>{error.message || 'retry'}</button>);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await act(async () => { root.render(<ErrorBoundary client={client} onCapture={onCapture} fallback={fallback}><Child /></ErrorBoundary>); });
      expect(node.querySelector('button')).not.toBeNull();
      expect(fallback.mock.calls[0][0]).toBeInstanceOf(Error);
      expect(captureException).toHaveBeenCalledWith(thrown, expect.objectContaining({ type: 'react' }));
      expect(captureException).toHaveBeenCalledTimes(1);
      expect(onCapture).not.toHaveBeenCalled();
      shouldThrow = false;
      await act(async () => { node.querySelector('button')!.click(); });
      expect(node.textContent).toBe('healthy');
    } finally {
      await act(async () => { root.unmount(); });
      node.remove();
    }
  },
);

it('records a rendering error and renders then resets the fallback', async () => {
  const batches: EventBatch[] = [];
  const onCapture = vi.fn(() => { throw new Error('consumer callback failed'); });
  const client = init({
    project: 'react-app',
    transport: batch => { batches.push(batch); },
    captureNetwork: false,
  });
  const node = document.createElement('div');
  document.body.append(node);
  const root = createRoot(node);
  let shouldThrow = true;
  function Child() {
    if (shouldThrow) throw new Error('render failed');
    return <span>healthy</span>;
  }
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      root.render(<ErrorBoundary client={client} onCapture={onCapture} fallback={(_error, reset) => <button onClick={reset}>retry</button>}><Child /></ErrorBoundary>);
    });
    expect(node.textContent).toBe('retry');
    await client.flush();
    expect(batches[0].events).toHaveLength(1);
    expect(batches[0].events[0]).toMatchObject({ type: 'react', message: 'render failed' });
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith({ project: 'react-app', eventId: batches[0].events[0].eventId });
    expect(batches[0].events[0].componentStack).toContain('Child');

    shouldThrow = false;
    await act(async () => { node.querySelector('button')!.click(); });
    expect(node.textContent).toBe('healthy');
  } finally {
    await act(async () => { root.unmount(); });
    node.remove();
    client.destroy();
  }
});

it('retries a failed boundary on a new reset key and captures a new fault once', async () => {
  const client = init({ project: 'navigation', transport: () => {} });
  const onCapture = vi.fn();
  const node = document.createElement('div');
  const root = createRoot(node);
  let faulty = true;
  function Child() {
    if (faulty) throw new Error('resource failed');
    return <span>ready</span>;
  }
  const show = (key: string) => act(async () => {
    root.render(<ErrorBoundary client={client} onCapture={onCapture} resetKey={key} fallback="failed"><Child /></ErrorBoundary>);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await show('A');
    faulty = false;
    await show('A');
    expect(node.textContent).toBe('failed');
    await show('B');
    expect(node.textContent).toBe('ready');
    faulty = true;
    await show('B');
    await show('C');
    await show('C');
    expect(onCapture).toHaveBeenCalledTimes(3);
    expect(new Set(onCapture.mock.calls.map(([reference]) => reference.eventId)).size).toBe(3);
  } finally {
    await act(async () => { root.unmount(); });
    client.destroy();
  }
});

it('works with a @ihyeon/browser-error-log/lite client including reference and resetKey', async () => {
  const batches: EventBatch[] = [];
  const client = initLite({ project: 'lite-react', transport: batch => { batches.push(batch); } });
  const onCapture = vi.fn();
  const node = document.createElement('div');
  const root = createRoot(node);
  let fail = true;
  function Child() {
    if (fail) throw new Error('lite render boom');
    return <span>lite recovered</span>;
  }
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await act(async () => {
      root.render(
        <ErrorBoundary client={client} onCapture={onCapture} resetKey="/broken" useDefaultFallback>
          <Child />
        </ErrorBoundary>,
      );
    });
    expect(onCapture).toHaveBeenCalledTimes(1);
    const ref = onCapture.mock.calls[0][0];
    expect(ref).toEqual({ project: 'lite-react', eventId: expect.any(String) });
    expect(node.querySelector('input')?.value).toBe(JSON.stringify(ref));

    fail = false;
    await act(async () => {
      root.render(
        <ErrorBoundary client={client} onCapture={onCapture} resetKey="/ok" useDefaultFallback>
          <Child />
        </ErrorBoundary>,
      );
    });
    expect(node.textContent).toBe('lite recovered');

    await client.flush();
    expect(batches).toHaveLength(1);
    expect(batches[0].events[0].type).toBe('react');
    expect(batches[0].events[0].eventId).toBe(ref.eventId);
    expect(batches[0].events[0].componentStack).toContain('Child');
  } finally {
    await act(async () => { root.unmount(); });
    client.destroy();
  }
});

it.each([['full', init], ['lite', initLite]] as const)(
  'keeps React stack fields removed by beforeSend with the %s client',
  async (_entry, start) => {
    const transport = vi.fn((batch: EventBatch) => JSON.parse(JSON.stringify(batch)) as EventBatch);
    const beforeSend = vi.fn((event: EventBatch['events'][number]) => {
      expect(event.componentStack).toContain('Child');
      delete event.stack;
      delete event.componentStack;
    });
    const client = start({ project: 'test', transport: batch => { transport(batch); }, beforeSend });
    const node = document.createElement('div');
    const root = createRoot(node);
    const onCapture = vi.fn();
    function Child(): never { throw new Error('synthetic render failure'); }
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await act(async () => {
        root.render(<ErrorBoundary client={client} onCapture={onCapture} useDefaultFallback><Child /></ErrorBoundary>);
      });
      await client.flush();

      expect(beforeSend).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledTimes(1);
      const event = transport.mock.results[0]!.value.events[0];
      expect(event.eventId).toBe(onCapture.mock.calls[0][0].eventId);
      expect(event).not.toHaveProperty('stack');
      expect(event).not.toHaveProperty('componentStack');
    } finally {
      await act(async () => { root.unmount(); });
      client.destroy();
    }
  },
);
