# @ihyeon/browser-error-log-protocol

English | [한국어](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/protocol/README.ko.md)

Versioned TypeScript contracts for Browser Error Log SDKs, collectors, and viewers. Use them when connecting the SDK to your own backend or implementing a viewer data source. See the [@ihyeon QA Suite compatibility hub](https://qa.hyeonse.dev/) for cross-package pairing.

Install directly when implementing your own collector or viewer; `@ihyeon/browser-error-log` also brings this package in as a dependency:

```sh
npm install @ihyeon/browser-error-log-protocol
```

To check the published version and compare the integrity value with your lockfile, run `npm view @ihyeon/browser-error-log-protocol@latest version dist.integrity`. For a pinned install, replace `latest` with the exact version.

For local source-checkout development, use Node.js 24, `npm ci`, and `npm run check:package`, then install `output/packages/ihyeon-browser-error-log-protocol-0.2.52.tgz` by absolute path. See the [SDK guide](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/personal-sdk.md).

## Event and query contracts

```ts
import {
  SCHEMA_VERSION,
  EVENT_LABELS,
  type ErrorEventRecord,
  type EventBatch,
  type EventFilter,
  type EventPage,
  type EventDataSource,
} from '@ihyeon/browser-error-log-protocol';

function makeBatch(events: ErrorEventRecord[]): EventBatch {
  return { schemaVersion: SCHEMA_VERSION, events };
}
```

- `ErrorEventRecord` describes a v1 event, including project, environment, release, event ID, occurrence time, type, message, page, runtime, and optional stack, network, and custom context fields.
- `EventBatch` wraps events as `{ schemaVersion: 1, events: [...] }` for ingestion.
- `getEventReference(event)` copies `project` and `eventId` into an `EventReference` for lookup or handoff.
- `formatEventReference(value)` creates copyable JSON containing only `project` and `eventId`. Invalid references return `undefined`.
- `parseEventReference(value)` reads a lookup object or one pasted JSON string. It returns only the original `project` and `eventId` strings when both are nonblank, or `undefined` when lookup fields are missing or invalid. A string containing JSON text as another string is not decoded again.
- The self-hosted viewer's **Event Timeline** accepts the same JSON string in **Search** and looks up the stored event by both fields. Use `getEvent(project, eventId)` in another viewer or collector. The lookup is independent of the selected timeline date range.
- `EventFilter` supports project, environment, type, text query, time range, cursor, and limit.
- `EventPage` returns `events` and an optional `nextCursor`.
- `EventDataSource` exposes `listEvents(filter, signal?)` and `getEvent(project, eventId, signal?)` for the viewer.
- `isEventType(value)` narrows unknown input to a v1 `EventType`. Pasted event references accept one leading UTF-8 BOM.
- `EVENT_LABELS` provides English display labels. The underlying event type identifiers stay unchanged.

`Breadcrumb` describes optional `ErrorEventRecord.breadcrumbs`. `BREADCRUMB_LIMITS` and `isBreadcrumbTrail(value)` provide shared bounds and validation: at most 20 entries and 12,000 UTF-8 JSON bytes, canonical UTC `occurredAt` (`Date.toISOString()`), nonempty category/message (40/256 characters), and optional scalar `data` (six keys, key length 80, string length 200). Unknown breadcrumb properties, nested data, and non-finite numbers are rejected. Empty arrays are valid. Validation does not redact content; SDK filters or application-specific server controls handle removal.

Use `isEventRecord(value)` to narrow a single decoded event and `validateEventBatch(value)` to check a complete decoded v1 batch before writing it. The batch accepts up to 100 events. On failure, the result contains an issue code and a path such as `events[0].network.status`. The collector owns request byte limits and project authorization. Deduplicate by `(project, eventId)` and set `receivedAt` on the server.

The [integration contract](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/integration.md) describes the HTTP API; `examples/micro-server` implements a small self-hosted collector with persistent SQLite or log-only JSONL storage. The in-memory development collector is only a demo.

## Compatibility

- **Module formats**: Dual ESM (`import`) and CommonJS (`require`) with TypeScript declarations (`.d.ts`), ES2020 output, `"sideEffects": false`, and zero runtime dependencies (does not pull `@ihyeon/browser-error-log` or React).
- **Minimum environments**: Any ES2020 JavaScript runtime providing `TextEncoder`. The npm package supports Node.js 18 and later. On macOS, the published package passed ESM and CommonJS reference round-trips and rejected invalid references on Node.js 18.0.0. CI and isolated consumers also cover Node.js 24. Browser and WebView checks run via `@ihyeon/browser-error-log` (Chromium, Firefox, WebKit, iOS 18.6 Simulator Mobile Safari, and Android 16 Emulator System WebView).
- **React, Next.js App Router, and SSR**: Pure contracts and validators with no DOM or React dependencies; safe in Node.js collectors, SSR, Next.js Server/Client Components, React 18/19, and browsers.
- **Not verified**: Deno, Bun, edge workers, and legacy ES5 browsers without `TextEncoder`.

## Hosting and costs

Infrastructure is not included. Hosting, servers, databases, storage, bandwidth, domains, backups, and third-party services are selected and paid for by each operator. Any charges are billed independently by their providers, not by this project or its maintainers.

## AI-assisted integration

This package ships a compact `ai/llms.txt` and `ai/manifest.json` pointer so protocol-only installs stay small. The full portable skill (`skills/browser-error-log/`, including `references/collector.md`) ships in `@ihyeon/browser-error-log` and in the [GitHub repository](https://github.com/hyeonse-swing/browser-error-log/tree/main/skills/browser-error-log). The installed declarations remain the API authority.

The [0.2.13 preset performance report](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md) and [benchmark raw data](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets) live in the GitHub repository rather than inside npm tarballs. These files add no agent runtime or model calls.

Call `redactEventRecord(event)` on a validated v1 event before persistence. Pass `true` as the second argument for a sharing copy with sanitized URLs and text, stable event references, and generated source locations. Redaction covers recognizable formats. Use operational identifiers for project, release, environment, and event fields.
