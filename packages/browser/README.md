# @ihyeon/browser-error-log

English | [한국어](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/browser/README.ko.md)

A small browser error SDK for a collector you control. Use your own backend or the repository's self-hosted Node.js collector, which stores events in SQLite or rotating JSONL files. Works standalone; when pairing with other `@ihyeon` QA tools, see the [@ihyeon QA Suite compatibility hub](https://qa.hyeonse.dev/).

Open an exported JSON file in the [archive viewer](https://logs.hyeonse.dev/) or try the [two-release example](https://logs.hyeonse.dev/source-map-example.zip). The viewer reads the JSON and source maps in your browser tab without uploading them.

## Why use it?

- **Choose where events go.** There is no built-in hosted endpoint or separate analytics destination. Configure `endpoint` or supply your own `transport`.
- **Keep the browser dependency small.** No runtime framework dependency; ESM, CommonJS, and TypeScript declarations are provided. The repository enforces a 20 KiB gzip budget for the browser SDK, excluding the viewer and optional React adapter.
- **Control events before delivery.** Filter or edit them with `beforeSend`, remove path identifiers with `sanitizeUrl`, and choose which HTTP responses matter with `shouldCaptureHttp`.
- **Start with useful error context.** The default `standard` mode collects JavaScript exceptions, unhandled promises, fetch/XHR failures, and manually reported errors, with project, release, page, and occurrence time.
- **Keep storage portable.** The companion collector offers SQLite with a live viewer, or JSONL logs that can be exported and inspected locally. You can implement the same versioned contract in your own backend.

## Install

```sh
npm install @ihyeon/browser-error-log
```

The `@ihyeon/browser-error-log-protocol` dependency resolves from npm. For local source-checkout development, use Node.js 24, `npm ci`, and `npm run check:package`, then install the protocol and browser tarballs together as shown in the [SDK guide](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/personal-sdk.md).

## Connect in three steps

1. In the source checkout, start your collector. Set the exact origin of the app that will send events:

   ```sh
   MICRO_PROJECTS=my-web MICRO_ALLOWED_ORIGINS=http://localhost:5173 npm run micro
   ```

2. In your app's browser entry point, initialize once:

   ```ts
   import { init } from '@ihyeon/browser-error-log';

   export const errorLog = init({
     project: 'my-web',
     endpoint: 'http://127.0.0.1:4319/api/events',
     environment: 'development',
     release: 'my-release',
   });
   ```

   At capture time, omitted or blank `environment` and `release` values after SDK sanitization and length limits use `development` and `unknown`, respectively. Nonblank sanitized values are kept.

3. Send a diagnostic error, then open `http://127.0.0.1:4319/`:

   ```ts
   errorLog.captureException(new Error('Connection check'));
   await errorLog.flush();
   console.log(errorLog.getStats()); // sent: 1 when delivery succeeds
   ```

Keep the client alive for the app's lifetime. Use `destroy()` for test cleanup or when disposing the app; it removes instrumentation and discards pending events. `flush()` completes the SDK's delivery attempts, not a guarantee of storage: check `getStats()` and the collector. `sent` also counts events accepted by the browser's `sendBeacon` queue when the tab is hidden; this does not confirm collector storage. Capturing starts only after initialization.

Use the [self-hosting guide](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/micro-server.md) for external hosting. Production apps need their own HTTPS collector, exact allowed origins, persistent storage, and viewer authentication. `localhost` and `127.0.0.1` are different origins. The viewer password belongs only on the server; do not put it in SDK configuration.

## Capture handled errors

```ts
try {
  await loadDashboard();
} catch (error) {
  const eventId = errorLog.captureException(error, { context: { action: 'load-dashboard' } });
  if (eventId) console.log('Accepted error event', eventId);
}
```

`eventId` is the same identifier used by the collector and viewer for this event. It is returned only when the SDK accepts the error for its delivery queue; duplicates, filters, sampling, limits, and disabled clients return `undefined`. Queue eviction, delivery failure, and page closure can still prevent storage, so confirm the record in the collector before relying on it. The existing `BrowserErrorLogClient` and `BrowserErrorLogDiagnosticsClient` interfaces keep their `void` return for adapter compatibility; use the inferred `init()` return type or `BrowserErrorLogCaptureClient` when reading the ID.

Use `errorLog.captureExceptionWithReference(error)` when handing off a report. It captures once and returns `{ project, eventId }` for an admitted event, or `undefined`. Pass those two fields to the collector’s `getEvent(project, eventId)` to find the stored record. The SDK also exports `formatEventReference` for a copyable support reference:

```ts
import { formatEventReference } from '@ihyeon/browser-error-log';

const reference = errorLog.captureExceptionWithReference(new Error('Load failed'));
const text = formatEventReference(reference);
if (text) supportForm.setReference(text);
```

Replace `supportForm.setReference` with your form's setter. The text contains only `project` and `eventId`. `formatEventReference` returns `undefined` if no valid reference was admitted.

To look up a report, open the self-hosted viewer's **Event Timeline** and paste this text into **Search**. The viewer reads the two fields and requests the exact stored event, including events older than the timeline's selected date range. A reference can exist before delivery succeeds, so an absent record needs confirmation in the collector.

To inspect the SDK delivery path for a recent ID, enable the bounded, per-client history:

```ts
const errorLog = init({ project: 'my-web', endpoint: '/api/events', deliveryStatusLimit: 50 });
const eventId = errorLog.captureException(new Error('Connection check'));
if (eventId) {
  await errorLog.flush();
  console.log(errorLog.getDeliveryStatus(eventId));
}
```

The lookup reports `queued`, `in-flight`, `transport-accepted`, `beacon-queued`, or `dropped` with a reason. `unknown` means tracking was disabled, the ID was not admitted to this client, or its entry aged out. The limit defaults to `0` and is capped at `100` recent IDs; only IDs and statuses are retained. `transport-accepted` means HTTP 2xx or a resolved custom transport, while `beacon-queued` means the browser accepted `sendBeacon()` work. Check the collector for `(project, eventId)` to confirm storage. `getDeliveryStatus()` is on the `init()` return type (`BrowserErrorLogDeliveryClient`); older client interfaces remain compatible.

To summarize one flush, use `flushWithResult()`:

```ts
const result = await errorLog.flushWithResult();
// { accepted, dropped, pending, beaconQueued }
```

The four counts are exclusive for events admitted before or during this shared flush. Concurrent callers receive the same result, including when a `flush()` is already running. `accepted` means HTTP 2xx or a resolved custom transport; `beaconQueued` means the browser accepted `sendBeacon()` work, not that the collector stored it. `dropped` includes delivery failure, queue eviction, and destruction. `pending` remains queued when the flush settles, such as while offline. Filtered or rejected captures and events from earlier flushes are excluded. This works with the default `deliveryStatusLimit: 0`; the existing `flush(): Promise<void>` and `BrowserErrorLogClient` mock contract remain unchanged. `init()` exposes the additive `BrowserErrorLogFlushClient` type.

The optional `@ihyeon/browser-error-log-react` package provides an Error Boundary. The base SDK does not require React. Imports and initialization are safe during SSR but do not collect server-side errors; initialize in your framework's browser/client entry point.

When the browser can confirm which bundle URL it loaded, manual, cause and React stacks retain line and column numbers as the SDK removes the query and fragment. Set a unique `release` for each build that reuses a bundle path. [Register source maps and inspect original code](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/source-map-ci.md)

## Choose capture overhead

Set `preset: 'minimal' | 'standard' | 'detailed'` at `init()`; omitting it keeps the previous `standard` defaults. `minimal` disables automatic error hooks and browser instrumentation, while manual `captureException()` and `addBreadcrumb()` still use normal queued delivery. It also omits error and component stacks. `detailed` enables console errors, resource errors, navigation and network breadcrumbs, and linked `Error.cause` details in addition to standard capture. All modes use the same SDK bundle; the choice changes runtime work and event detail, not download size.

```ts
const errorLog = init({
  project: 'my-web', endpoint: '/api/events',
  preset: 'minimal',
  captureGlobalErrors: true, // Explicit switches override the preset.
  captureStack: true,
});
```

An explicit `false` also wins over `detailed`; `undefined` inherits the preset. `enabled: false` disables the client entirely. Settings are resolved per client at initialization. To change modes, flush queued work if needed, call `destroy()`, then create a new client. `captureStack: false` skips error and cause stack access by default and removes stacks even if `beforeSend` adds them. Presets do not change `sampleRate`, `maxEventsPerMinute`, `dedupeIntervalMs`, queue limits, or delivery settings. See the [full mode matrix and controls](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/personal-sdk.md#choose-a-capture-mode).

When Chromium reports a built-in exception at the document's first line and column, set `captureSourceLocationFromStack: true` with `captureStack: false` to recover the calling script. The SDK reads that error's stack locally, verifies the first caller after the built-in frames against a script observed in the page, and sends only the sanitized filename, line, and column in the existing event context. This option defaults to `false` and needs global error capture.

## Include linked error causes

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureErrorCause: true,
});

const cause = new TypeError('Invalid response');
errorLog.captureException(new Error('Dashboard could not load', { cause }));
```

This opt-in setting follows up to four linked `cause` objects and appends their names, messages, and available stacks as `Caused by:` sections in the existing `stack` field. The outer error keeps its original name and message; causes do not produce separate events or consume additional rate-limit capacity. Manual, global, promise, and React captures use this path. With console capture enabled, it also applies to the first existing same-window Error argument. Automatic network error events keep their existing metadata-only behavior.

Only objects with a string `message` or `stack` are followed, including Error objects from another window. Primitive causes, other object payloads, and `AggregateError.errors` are not expanded. Cycles and inaccessible properties stop or omit cause information without affecting the app. The option is disabled by default and is fixed at initialization; disabled capture does not read `cause`.

When a valid cause is present, the outer stack uses up to 2,048 characters and each cause section up to 480, within the existing 4,096-character total stack limit. The existing text/URL filters run before section clipping. No new protocol fields or collector upgrade are needed, and existing viewer stack details show the chain. Review application-specific filters before opting in: cause messages and paths can contain additional sensitive data. `beforeSend` can edit the combined stack, remove it with `delete event.stack` or `event.stack = undefined`, or reject the event. A failing URL sanitizer drops the event rather than sending unfiltered cause data.

## Capture failed resource loads

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureResourceErrors: true,
});
```

**Upgrade your collector and viewer to 0.2.0 or later before enabling this option.** Custom backends must accept `type: 'resource'` in their schema and type filters. Older collectors can reject an entire batch containing the new type. The option is off by default, so ordinary existing event types remain usable with older collectors.

The SDK observes current-document loading errors from scripts, stylesheet links, and images after initialization. Events use type `resource`, name `ResourceLoadError`, a fixed message such as `Failed to load script resource`, and scalar `context.resourceTag` (`script`, `link`, or `img`) and `context.resourceUrl`. The image's selected `currentSrc` is used when available. Only HTTP(S) URLs are recorded, using the existing URL/text filters and context limits. HTML, element text, IDs, classes, alternate text, form values, and source-set lists are not copied. Collector URLs and unsupported resource kinds/schemes are excluded.

Element error events do not expose an HTTP status or response body. These events therefore have no invented status, network timing, or stack. A failed load can have several causes, including a missing file, browser policy, or image decoding. Requests are not repeated or probed. The setting is independent of fetch/XHR capture; native element handlers and default behavior are preserved. Errors before initialization, inside other documents, or behind event boundaries that do not reach the window are not recovered.

Resource events share normal context, breadcrumbs, `beforeSend`, rate limits, queue limits, and diagnostics. The two resource context fields take priority over common context within the existing 12-field limit. URL or context hook failures drop the event; a `beforeSend` veto filters it. `destroy()` removes the listener. Viewer type filters, charts, details, and history JSON support the new type in 0.2.0.

## Record the steps before an error

```ts
errorLog.addBreadcrumb({ category: 'navigation', message: 'Checkout opened' });
errorLog.addBreadcrumb({ category: 'action', message: 'Order submitted', data: { paymentMethod: 'card', attempt: 1 } });
errorLog.captureException(new Error('Order could not be completed'));
errorLog.clearBreadcrumbs(); // start a new flow; captured errors keep their snapshot
```

Each client keeps the latest 20 recorded steps, within a 12,000-byte UTF-8 JSON budget. Adding a step does not send a separate event; subsequent errors include an oldest-first snapshot. Steps have an SDK-generated UTC timestamp, a category (default `manual`, up to 40 characters), a message (up to 256 characters), and optional scalar data (six keys, 80 characters per key and 200 per string value). The existing sensitive-key, URL, and text filters apply; `beforeSend` can edit or remove `event.breadcrumbs`. `clearBreadcrumbs()` affects future captures, and `destroy()` also clears the local trail.

`init()` returns `BrowserErrorLogFlushClient`, which extends `BrowserErrorLogReferenceClient`, `BrowserErrorLogDeliveryClient`, `BrowserErrorLogCaptureClient`, `BrowserErrorLogDiagnosticsClient`, `BrowserErrorLogBreadcrumbClient`, and the original `BrowserErrorLogClient`. Existing clients and React Error Boundary mocks can keep their original interfaces; use the corresponding extended type when explicitly typing a client that calls breadcrumb, diagnostic, delivery status, or flush result methods.

The viewer shows these steps in both error detail views and preserves them in history JSON. Use a collector and viewer with breadcrumb support (introduced in 0.1.16) to retain and display this optional field; older collectors may accept an event while omitting its breadcrumbs. Custom backends can validate the trail with `isBreadcrumbTrail` from `@ihyeon/browser-error-log-protocol`.

## Filter steps before they are stored

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNetworkBreadcrumbs: true,
  beforeBreadcrumb(breadcrumb) {
    const url = breadcrumb.data?.url;
    if (breadcrumb.category === 'http' && typeof url === 'string' && url.endsWith('/api/health')) return null;
    if (breadcrumb.category === 'manual') breadcrumb.category = 'action';
    return breadcrumb;
  },
});
```

The synchronous `beforeBreadcrumb` hook runs once when a valid manual, navigation, or network step is created, after initial SDK sanitization and before local trail storage. Return `false` or `null` to omit the step, return a `BreadcrumbInput` replacement, or return nothing to keep changes to the supplied copy. Returned content is sanitized again with the existing limits. The SDK keeps its original occurrence time and ignores extra fields.

The hook receives independent copies; retaining or changing them later does not rewrite the live trail or queued error snapshots. A throwing hook, invalid replacement, or replacement sanitization failure omits that step without changing error counters. Filtering a network breadcrumb does not suppress the corresponding standalone HTTP/network error; use `captureNetwork`, `shouldCaptureHttp`, or `beforeSend` for error selection. Nested breadcrumb creation during this hook is ignored, and a hook that destroys its client cannot add a step afterward.

The hook is not called again when errors snapshot a trail, during `beforeSend` replacement sanitization, on reads, or on delivery/retries. `beforeSend` remains the event customization hook. No additional event, request, protocol field, or collector upgrade is required for this hook.

## Automatically record SPA navigation

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNavigation: true,
});
```

This opt-in setting records current-window, same-document navigation through `history.pushState`, `history.replaceState`, and back/forward events. Each `navigation` breadcrumb contains filtered `from`/`to` URLs and its `trigger`. The default URL policy removes credentials, queries, and fragments; changes that produce the same filtered URL do not add a step. Hash-only routers therefore need explicit manual breadcrumbs or application-specific context.

Capture starts after initialization and shares the same 20-step/12,000-byte trail as manual steps. `clearBreadcrumbs()` starts a fresh trail for future errors; recording resumes on the next navigation. The trail stays in memory for this document and does not carry across a full page load. History state and title arguments are not copied into breadcrumbs. `sanitizeUrl` and `beforeSend` keep their existing controls, and `destroy()` removes this client's instrumentation. Host-locked or replaced History methods can prevent navigation capture.

## Automatically record network activity

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNetworkBreadcrumbs: true,
});
```

This opt-in setting records completed fetch/XHR responses, including 2xx/4xx/5xx, and real transport failures in the same bounded trail. Response entries use category `http`, message `HTTP response`, and scalar `data.method`, `data.url`, `data.durationMs`, and `data.status`. Transport failures use category `network`, message `Network failure`, and omit status. A browser may report status `0` for an opaque response; the viewer shows unavailable status accordingly. URLs use the existing filters and are limited to 200 characters. Bodies, headers, and failure messages are not copied into these entries; intentional aborts and collector requests are excluded.

Requests are recorded when they finish, in completion order; in-flight requests are not yet part of an error's snapshot. Recording a request does not send another event or increase error counters. `captureNetwork` and `shouldCaptureHttp` continue to control standalone error events: set `captureNetwork: false` if you want network context without automatic HTTP/network error events. A false status predicate does not remove request breadcrumbs; filter those with `beforeSend`. A throwing predicate still drops that request's reporting when standalone capture is enabled. `clearBreadcrumbs()` resets the shared 20-step/12,000-byte trail for future captures.

With a custom transport, supply its collector `endpoint` for exclusion; without it, both automatic network channels are disabled. These entries use the existing breadcrumb contract and work with collectors/viewers supporting breadcrumbs since 0.1.16.

## Collection controls

```ts
let currentAppSection = 'checkout';

const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events', // your collector or a same-origin proxy
  context: { buildChannel: 'stable' },
  getContext: () => ({ appSection: currentAppSection }),
  captureConsole: false,
  beforeSend(event) {
    if (event.message.includes('Expected diagnostic')) return null;
    return event;
  },
  sanitizeUrl(url) {
    return url.replace(/\/users\/[^/?#]+/g, '/users/:id');
  },
  shouldCaptureHttp(status) {
    return status >= 500;
  },
});

currentAppSection = 'account'; // subsequent events use the current value
```

Set `context` at initialization to attach common diagnostic fields to every event, including automatic captures. Use the synchronous `getContext` callback to read current app state once per captured event; returning `undefined` adds no dynamic fields. Per-error `captureException(error, { context })` values take priority over `getContext`, followed by initialization `context`, within the limit of 12 scalar fields. The same sensitive-key, URL, and text filters apply, and `beforeSend` can edit or remove the combined context. Already queued events keep their captured values. A throwing `getContext` drops that event without affecting the app.

Set `captureConsole: true` to capture `console.error` calls. The combined message is preserved; the first `Error` created in the current window also contributes its name and stack, using the same redaction and `beforeSend` controls.

By default, HTTP capture records 5xx responses and network failures, excludes intentional aborts, and excludes the collector endpoint. It does not collect request/response bodies, cookies, page HTML, element text, form inputs, or session recordings.

The standard and lite SDKs remove URL credentials, queries, fragments, and common identifier segments such as `/orders/123`. They mask recognizable emails, phone numbers, secrets, and local file paths in diagnostic text. Configure `sanitizeUrl` with your router's templates for additional application-specific identifiers. `contextAllowlist: ['buildChannel', 'feature']` limits the keys across static, dynamic, per-event, and hook-provided context. Use an empty list to omit context, or add a diagnostic key such as `filename` when needed. Omit `browser` in a `beforeSend` replacement, delete it from its argument, or set `captureBrowser: false` to prevent user-agent reads and hook replacements. Automatic filters cover common formats. Keep customer data out of custom errors, breadcrumbs, and metadata. A failing `beforeSend` or `sanitizeUrl` drops the event.

For a custom `transport(batch, { signal })`, pass `signal` to your request and reject on delivery failure. Include `endpoint` for collector exclusion when using automatic network error capture or network breadcrumbs; otherwise both are disabled for a custom transport. The default transport omits credentials.

## Control automatic JavaScript capture

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureGlobalErrors: false,
});
```

Global JavaScript error capture is on by default. Set `captureGlobalErrors: false` when your application reports these failures separately. Each client snapshots the setting at initialization and uses it for listener cleanup. Other clients with global capture enabled continue to receive the same browser event.

An uncaptured global error invokes no capture hooks, spends no admission capacity, and increments neither `filtered` nor `dropped`. Explicit `captureException(error, { type: 'javascript' })` remains available. Promise capture follows `captureUnhandledRejections`, and resource-element errors follow the independent `captureResourceErrors` option; other sources keep their own settings. Browser default handling and application listeners continue normally. This changes no wire fields or collector requirements.

The SDK skips native debugger replays that it can identify as React 18 development render retries. Use the React package’s Error Boundary to capture handled render failures with their component stack. Independent browser errors and uncaught root errors still use the global listener.

## Control automatic promise capture

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureUnhandledRejections: false,
});
```

Automatic `unhandledrejection` capture is on by default. Set `captureUnhandledRejections: false` when your application reports these failures separately. The setting is copied at initialization for each client; changing the original options later does not change capture or cleanup. Other clients with automatic capture enabled continue to receive the same browser event.

With automatic capture disabled, that client does not register its rejection listener, invoke capture hooks for the event, consume admission capacity, or increment `filtered`/`dropped`. You can still report an error explicitly with `captureException(error, { type: 'promise' })`, and other error sources follow their own capture settings. Browser default handling and application listeners continue normally. This changes no wire fields or collector requirements.

## Ignore expected messages

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  ignoreMessages: ['ResizeObserver loop'],
});
```

`ignoreMessages` is an optional list of case-sensitive literal substrings. An event is omitted when its final sanitized `message` contains any entry. The list is copied at initialization, defaults to empty, and ignores empty strings or non-string entries; later list or option mutations do not change the client's filters. Matching uses the message after `beforeSend` and replacement sanitization, so configure entries against the sanitized message. Name, stack, and context are not searched.

A match increments `getDiagnostics().filtered` once, without increasing `dropped` or consuming queue admission or dedupe capacity. As with the existing hook, the early `maxEventsPerMinute` gate takes precedence: a full budget counts a rate-limit drop and skips `beforeSend` and message matching. This filter applies to all event sources using normal queue admission. Queued events retain their original capture decision; retries and beacon delivery do not run matching again. No wire fields or collector upgrade are required.

## Sample error events

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  sampleRate: 0.1,
});
```

`sampleRate` selects each new event candidate with the configured probability. The default is `1` (select all); `0` selects none. Finite numeric values are clamped to 0–1 without rounding away the fraction. Omitted, non-number, or non-finite values use `1`. Each client copies the setting at initialization. A fractional rate uses `Math.random() < sampleRate`; rates `0` and `1` skip the sampling draw. This is a per-candidate probability, not an exact event-count quota or a session-wide selection.

Sampling follows `beforeSend`, replacement sanitization, and `ignoreMessages`, so capture/preprocessing hooks still run even at rate `0`. A nonselected candidate increments `getDiagnostics().filtered` once, spends no queue admission or content-dedupe capacity, and is not marked as a seen Error object. The existing full rate-limit gate retains priority and skips the hooks and sampling when full. Queued events keep their capture decision through flush, retries, and beacon delivery. Captured counts describe selected events; no sampling ratio or full occurrence estimate is sent. Wire fields and collector requirements are unchanged.

## Limit error bursts

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  maxEventsPerMinute: 60,
});
```

`maxEventsPerMinute` optionally caps new events admitted to each client's queue over the preceding 60 seconds. It is disabled by default. Finite values are rounded down and clamped to 1–1,000; omitted or non-finite values disable the limit. All error types share the same budget, including manual and React captures, global errors, promises, console, and selected HTTP/network failures. Excess events are discarded immediately and increase `getStats().dropped`; they are not delayed for later delivery. Capacity returns as each admitted event reaches 60 seconds of age.

Flushing an empty queue does not reset the budget. Retries and beacon delivery reuse admitted events without consuming more capacity; breadcrumbs do not consume it. Duplicate Error objects and events omitted by `beforeSend`, `ignoreMessages`, or sampling do not consume capacity. Once the budget is full, `beforeSend` is skipped for excess events. Admitted events still consume capacity if they are later evicted from the queue or fail delivery.

The budget belongs to this client in the current document; a new client or full page load starts a new one. It limits queue admission, not HTTP request counts, bytes, server-wide traffic, or the work done to construct an event. Use independent server-side limits for your collector.

## Suppress repeated equivalent errors

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  dedupeIntervalMs: 5_000,
});
```

This optional setting suppresses new events whose final sanitized content matches an event admitted by this client within the interval. It is off by default. Finite values are rounded down and clamped to 0–60,000 ms; zero, omitted, non-number, and non-finite values disable it. The SDK compares type, name, message, stack, component stack, project, environment, release, page, runtime, browser, sorted scalar context, and network method/URL/status. IDs, timestamps, sequence, elapsed time, breadcrumbs, and request duration do not distinguish equivalent events. Different resource URLs in context or other compared context values remain separate.

Matching happens after `beforeSend` and the payload-size check. The existing early `maxEventsPerMinute` gate still runs first: when it is full, the candidate counts as a rate-limit drop without running `beforeSend` or value comparison. Otherwise, suppressing a match increments `getDiagnostics().deduplicated` once, does not count as dropped or consume admission capacity, and does not extend the interval. The same Error object's existing lifetime suppression in `captureException` remains independent of this option.

Each client retains at most 50 sanitized fingerprints in memory. Expiration is checked lazily on later candidates; the oldest admitted fingerprints are evicted at capacity. Flush, retries, beacon delivery, and breadcrumb cleanup do not reset the cache. An admitted event remains a reference during its interval even if it is later evicted from the queue or fails delivery. `destroy()` clears the cache. This reduces captured occurrences rather than aggregating them on the server; captured counts are not the full occurrence frequency. The option changes no wire fields and needs no collector upgrade.

## Keep queued errors while offline

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  pauseWhileOffline: true,
});
```

This option is off by default and is read once at initialization. When enabled and `navigator.onLine` is exactly `false`, the SDK keeps queued events in memory instead of starting another delivery batch or hidden-page beacon. A flush started in that state resolves without sending or removing queued events. Both the default and custom transports follow this gate. An already active batch, including its retries and timeout, continues under the existing delivery policy; going offline does not abort or requeue it. Later queued batches wait.

The browser's `online` event starts a flush when it no longer reports offline, without waiting for the interval. Pending events keep their original IDs, timestamps, context, and breadcrumb snapshots. Collection, `beforeSend`, queue overflow, rate limits, and deduplication keep their usual behavior; merely waiting offline does not increase `dropped`. `destroy()` removes the reconnect listener and discards pending events as usual.

This uses only the browser's connectivity hint and sends no reachability probes. Missing or unreadable status permits normal delivery. As the [HTML standard explains](https://html.spec.whatwg.org/multipage/system-state.html#navigator.online), online status does not prove Internet or collector access, so ordinary delivery failures can still exhaust retries. With `pauseWhileOffline` alone, storage remains memory-only: queue overflow, page reload/closure, or destruction can lose events. No wire fields or collector upgrade are required.

### Restore pending events after closing a tab

To opt in, set `persistentQueue: { key: 'support-queue', maxEvents: 20, maxAgeMs: 86400000 }`. Use the same queue key when opening the app again. The SDK scopes browser storage by key, project, environment and endpoint, saves only events accepted after sanitization and `beforeSend`, and restores their original event IDs. This option also pauses delivery when the browser reports it is offline.

The queue keeps up to 256 KiB per scope. Its event count is bounded by `maxQueueSize`, and entries expire after one day by default or at most seven days. Storage access failures leave the in-memory queue usable. The endpoint must omit credentials, query parameters and fragments. The collector should deduplicate by `(project, eventId)`, including when two tabs restore the same event.

## Inspect SDK collection and delivery

```ts
await errorLog.flush();
const diagnostics = errorLog.getDiagnostics();
console.log(diagnostics.inFlight, diagnostics.filtered, diagnostics.deduplicated);
console.table(diagnostics.droppedByReason);
```

`getDiagnostics()` returns the existing `queued`, `sent`, and `dropped` counts, plus `inFlight` (events in a delivery batch, including retry waits), `filtered` (`beforeSend` returned `false` or `null`, `ignoreMessages` matched, or sampling omitted the event), `deduplicated` (same-object suppression and optional interval-based suppression), and these drop reasons:

| `droppedByReason` key | Events counted |
| --- | --- |
| `rateLimit` | Rejected by `maxEventsPerMinute` |
| `queueOverflow` | Evicted from a full queue |
| `payloadTooLarge` | Exceeded the event or batch byte budget |
| `processingError` | Dropped by an observed preprocessing, sanitizer, or callback failure |
| `deliveryError` | Failed permanently or exhausted delivery retries |
| `destroyed` | Discarded from the queue or an active delivery by `destroy()` |

The reason counts sum to `dropped`. `filtered` and `deduplicated` are separate and preserve the existing `getStats()` behavior. Retry attempts do not count as dropped events unless delivery finally fails; a failed beacon attempt keeps the queue. `sent` retains its best-effort meaning, including browser beacon-queue acceptance rather than proof of collector storage.

Each call returns independent copies containing only local counters. It does not send events, invoke capture hooks, or include URLs, error text, or payloads. Counts belong to this client for its lifetime, remain readable after `destroy()` (with `inFlight: 0`), and are not reset by flush or breadcrumb cleanup. Disabled/SSR clients start with zero counts. Excluded collector requests, intentional aborts, unselected HTTP statuses, and ignored breadcrumb input do not increment these counters. These counters cover SDK-observed decisions, not errors before initialization or proof of complete server ingestion. No collector upgrade is needed, and `getStats()` keeps its original three-field shape.

## Set delivery batch size

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  maxBatchSize: 5,
});
```

`maxBatchSize` caps the number of events in each delivery batch. The default is `20`; finite numbers are rounded down and clamped to 1–20, while omitted, non-number, or non-finite values use `20`. Each client copies the setting at initialization. A flush drains the queued events in successive batches, so five queued events with a limit of two produce batches of 2, 2, and 1. Native fetch and custom transports follow the same count limit, original event IDs, and FIFO order. Retries reuse their selected batch and IDs.

The existing byte budgets can make a batch smaller. A lifecycle beacon attempts only one chunk of at most `min(maxBatchSize, 10)` events within 24,000 bytes; accepted candidates leave the queue and the rest remain for another eligible attempt. The existing beacon eligibility rules apply. `maxQueueSize` controls buffering and full-queue auto flush, and `flushIntervalMs` controls periodic flushing. Smaller batches can increase transport request counts. Wire format and collector requirements are unchanged.

## Delivery limits

The default in-memory queue holds 50 events and flushes every 10 seconds. Batches contain up to 20 events or 48,000 bytes. Each attempt has a 5-second deadline; retryable failures get up to two retries. For the built-in HTTP transport, a 429 or 503 `Retry-After` header delays the next attempt by at least its stated seconds or HTTP date. Missing or invalid values use the usual 250 ms and 500 ms retry intervals. The delay can be cancelled by `destroy()`; it does not extend the per-attempt deadline. `maxQueueSize`, `maxBatchSize`, `flushIntervalMs`, and `transportTimeoutMs` are configurable within bounded ranges. Delivery remains best effort, including when a browser accepts a beacon or repeated delivery attempts fail.

The SDK attempts the same bounded beacon on `window.pagehide` as a supplementary path when leaving a document. `visibilitychange` remains the primary trigger. Both paths share the existing same-origin, clean-endpoint, native-transport checks, `pauseWhileOffline` gate, and 10-event/24,000-byte limit. A valid 429 or 503 `Retry-After` delays this client's beacons and later events until its deadline; a page restored from the back/forward cache resumes the pending retry. Only accepted candidates leave the queue, so the two events do not resend an already accepted candidate. A rejected beacon keeps its events available for another attempt. `pagehide` does not destroy the client, including when the browser may cache the document for back/forward navigation; `destroy()` removes its listener.

Lifecycle events and beacon acceptance are best effort, not collector storage acknowledgements. As described in the [browser API documentation](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon#legacy_events), lifecycle events may be absent when a mobile browser is terminated. This supplementary path does not guarantee delivery on tab closure or process termination.

## Lightweight entrypoint (`@ihyeon/browser-error-log/lite`)

When bundle size matters more than automatic breadcrumbs, `fetch`/`XHR` patching, `console.error` capture, DOM resource errors, or `localStorage` persistence, import the subpath entrypoint:

```ts
import { init, formatEventReference } from '@ihyeon/browser-error-log/lite';

export const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  environment: 'production',
  release: 'my-release',
  headers: { 'X-App-Client': 'web-lite' }, // optional; disables sendBeacon when set
  sampleRate: 1,
  pauseWhileOffline: true,
  deliveryStatusLimit: 20,
});

const ref = errorLog.captureExceptionWithReference(new Error('Checkout failed'));
const msgId = errorLog.captureMessage('Fallback payment method used');
```

- **Included**: `init`, global `error` and `unhandledrejection` capture, `captureException`, `captureExceptionWithReference`, `captureMessage`, `flush`, `flushWithResult`, `getStats`, `getDeliveryStatus`, `destroy`, `formatEventReference`, `context`/`getContext`, `beforeSend`, `sanitizeUrl`, `sampleRate`, `maxBatchSize`, `maxQueueSize`, `flushIntervalMs`, `transportTimeoutMs`, `pauseWhileOffline`, `headers`, `Retry-After` handling, and `visibilitychange`/`pagehide` `sendBeacon` delivery (skipped when custom `headers` are configured).
- **Omitted**: `persistentQueue` (`localStorage`), breadcrumbs (`addBreadcrumb`, `beforeBreadcrumb`, navigation/network breadcrumbs), automatic `fetch`/`XHR`/`console.error`/resource-error instrumentation, `Error.cause` traversal, React 18 dev render-replay stack inspection, `preset`, `ignoreMessages`, `dedupeIntervalMs`, `maxEventsPerMinute`, and `getDiagnostics`.
- **Size & React compatibility**: Enforced under an 8 KiB ESM gzip budget (measured ~6.3 KiB gzip vs ~14.0 KiB gzip for the full entrypoint). Works directly with `ErrorBoundary` from `@ihyeon/browser-error-log-react` (`"sideEffects": false` keeps omitted full-SDK features tree-shaken out).

## Compatibility

- **Module formats**: Dual ESM (`import`) and CommonJS (`require`) with TypeScript declarations (`.d.ts`) for both `.` and `./lite` exports, ES2020 output, and `"sideEffects": false` (no top-level side effects on import; instrumentation runs only when `init()` is called).
- **Minimum environments**: ES2020 browsers with `fetch`, `Promise`, `URL`, and `AbortController` (`navigator.sendBeacon` used when available). Zero runtime framework dependencies; React is not required.
- **Browsers & WebViews verified**: Desktop Chromium, Firefox, and WebKit via Playwright (`npm run check:browser`); iOS 18.6 Simulator Mobile Safari; and Android 16 (API 36) Emulator System WebView (`com.google.android.webview` 133.0.6943.137) verified for both the full SDK and `./lite` (capture & flush, offline→online queued delivery preserving `eventId`, and `pagehide`/`sendBeacon` navigation flush). Simulator/emulator verification does not replace physical hardware testing.
- **React, SSR & frameworks**: Safe to import and call `init()` during SSR (returns an inert no-op client without collecting server errors). Works in browser/client entry points with React 18/19, Next.js 16.5.1 App Router, Vite 8 SSR (`renderToString` + `hydrateRoot`), and React Router v7 (`<ErrorBoundary resetKey={location.pathname}>`) alongside `@ihyeon/browser-error-log-react`.
- **Not verified**: Physical iOS/Android hardware, iOS `WKWebView`, Android emulator Chrome, legacy ES5/IE browsers, Web Workers / Service Workers, and non-browser server runtimes beyond SSR no-op safety.

## Hosting and costs

This project distributes software, not a managed monitoring service. Infrastructure is not included. Hosting, servers, databases, storage, bandwidth, domains, backups, and third-party services are selected and paid for by each operator. Any charges are billed independently by their providers, not by this project or its maintainers. Self-hosting does not mean that your infrastructure is free.

## AI-assisted integration

This package includes `ai/skills/browser-error-log/` with a portable `SKILL.md` and references, plus `ai/docs/ai.md`, `ai/llms.txt`, and `ai/manifest.json`. Copy the whole skill folder into your project’s `.agents/skills/` (or your agent’s project skill directory), preserving any existing customization. Read `ai/docs/ai.md` before integrating. The installed declarations remain the API authority.

The [0.2.13 preset performance report](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md), [raw/summary benchmark data](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets), and reproduction scripts are kept in the GitHub repository rather than shipped in npm tarballs. A later package version does not turn those 0.2.13 measurements into results for that newer version. These files add no agent runtime or model calls.
