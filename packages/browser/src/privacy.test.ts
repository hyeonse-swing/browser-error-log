import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ErrorEventRecord } from '@ihyeon/browser-error-log-protocol';
import { init as initStandard } from './index';
import { init as initLite } from './lite';

const initialLocation = window.location.href;
afterEach(() => { window.history.replaceState(null, '', initialLocation); });

describe.each([['standard', initStandard], ['lite', initLite]] as const)('%s privacy', (_name, init) => {
  it('keeps UUID environment routing while still masking phone numbers', async () => {
    const environment = '6b4ba191-1234-4321-8976-ffeeddccbbaa';
    const received: ErrorEventRecord[] = [];
    const client = init({ project: 'web', environment, transport: batch => { received.push(...batch.events); } });
    try {
      client.captureException(new Error('Contact 1234-4321-8976'));
      await client.flush();
      expect(received[0].environment).toBe(environment);
      expect(received[0].message).not.toContain('1234-4321-8976');
    } finally {
      client.destroy();
    }
  });

  it('redacts path identifiers, personal error text and sensitive context before transport', async () => {
    const received: ErrorEventRecord[] = [];
    // Random IDs can contain the same digits as the phone and order markers below.
    vi.spyOn(crypto, 'randomUUID')
      .mockReturnValueOnce('3b0acdef-6af0-4015-b334-b22290b95bf0')
      .mockReturnValueOnce('ae1c316b-acfc-4e94-82e7-dac5eecbd800');
    window.history.replaceState(null, '', '/members/example-member/orders/248314?auth=example-query#example-fragment');
    const client = init({
      project: 'web',
      transport: batch => { received.push(...batch.events); },
      context: { route: '/members/example-member', phone: '010-7777-9999', experiment: 'variant-a' },
      getContext: () => ({ orderId: 'note-example-order', step: 'checkout' }),
      beforeSend: event => {
        delete event.browser;
        event.context!.memberId = 'replaced-example-member';
      },
    });
    try {
      client.captureException(new Error('OrderId=body-example-id buyer@example.invalid +1 (202) 555-0132'));
      await client.flush();
      expect(received).toHaveLength(1);
      expect(received[0].page).toBe(window.location.origin + '/members/:id/orders/:id');
      expect(received[0]).not.toHaveProperty('browser');
      expect(received[0].context).toEqual({ route: '/members/:id', experiment: 'variant-a', step: 'checkout' });
      expect(JSON.stringify(received)).not.toMatch(/example-member|248314|example-query|example-fragment|note-example-order|555-0132|buyer@example|body-example-id|7777/);
    } finally { client.destroy(); }
  });

  it('applies the configured allowlist and User-Agent opt-out to hook replacements', async () => {
    const received: ErrorEventRecord[] = [];
    const allowlist = ['stage'];
    const client = init({
      project: 'web', contextAllowlist: allowlist, captureBrowser: false,
      context: { stage: 'startup', detail: 'private-original' },
      transport: batch => { received.push(...batch.events); },
      beforeSend: event => {
        expect(event).not.toHaveProperty('browser');
        expect(event.context).toEqual({ stage: 'startup' });
        return { ...event, browser: 'private-replacement', context: { stage: 'loading', detail: 'private-hook' } };
      },
    });
    allowlist.push('detail');
    try {
      client.captureException(new Error('Synthetic diagnostic'));
      await client.flush();
      expect(received).toHaveLength(1);
      expect(received[0]).not.toHaveProperty('browser');
      expect(received[0].context).toEqual({ stage: 'loading' });
    } finally { client.destroy(); }
  });
});
