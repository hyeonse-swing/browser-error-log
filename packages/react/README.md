# @ihyeon/browser-error-log-react

English | [한국어](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/react/README.ko.md)

A React Error Boundary for Browser Error Log. It forwards render errors and React component stacks to an existing browser SDK client, so React errors use the same collector and collection policies as the rest of your app.

The declared React peer range is `>=18 <20`; this range is not a claim of verification against every React version or framework.

## Install

In a React app, install the browser SDK and adapter:

```sh
npm install @ihyeon/browser-error-log @ihyeon/browser-error-log-react
```

React must already be installed in your app. The adapter does not bundle React. For local source-checkout development, follow the [SDK guide](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/personal-sdk.md) to install protocol, browser, and React tarballs together.

## Use in your browser entry point

Start the repository's self-hosted collector with your app origin allowed:

```sh
MICRO_PROJECTS=my-web MICRO_ALLOWED_ORIGINS=http://localhost:5173 npm run micro
```

Initialize a client once in browser code, then wrap the part of the UI you want to protect:

```tsx
import { init } from '@ihyeon/browser-error-log';
import { ErrorBoundary } from '@ihyeon/browser-error-log-react';

const errorLog = init({
  project: 'my-web',
  endpoint: 'http://127.0.0.1:4319/api/events',
  environment: 'development',
  release: 'my-release',
});

export function Root() {
  return (
    <ErrorBoundary
      client={errorLog}
      fallback={(_error, reset, _reference, referenceText) => (
        <section>
          <p>This view could not be displayed.</p>
          {referenceText && (
            <label>
              Error reference
              <input readOnly value={referenceText} onFocus={e => e.currentTarget.select()} />
              <small>Copy this reference when contacting support.</small>
            </label>
          )}
          <button onClick={reset}>Try again</button>
        </section>
      )}
    >
      <App />
    </ErrorBoundary>
  );
}
```

Set `resetKey={itemId}` on the boundary to retry its children when the viewed item changes. The same key keeps the current fallback. An earlier error’s retry callback only applies to that occurrence.

Set `useDefaultFallback` to show the built-in recovery view. It offers retry and, when an error reference is available, a copy button with a selectable reference for manual copying. Set `fallbackLanguage="ko"` for Korean. A supplied `fallback` takes precedence.

`App` above is your application component. The fallback can be a React node or a function receiving an error, a reset callback, and an optional lookup reference. The reference and its copyable JSON text appear once the client accepts the current error into its queue. The fourth fallback argument contains only `project` and `eventId`, clears on retry, and is `undefined` without a valid reference. Existing three-argument fallbacks keep working. Clients without reference support still show the retry button. Non-Error throws, including `null` and `false`, are normalized for the fallback; the original thrown value is still forwarded to the SDK. Reset clears the boundary's error state and retries rendering its children; fix the underlying state if rendering would fail again. With no fallback, a failed boundary renders nothing.

Paste the fallback's reference text into **Search** on the self-hosted viewer's **Event Timeline** to open that exact stored event, even outside the selected date range. A queued reference is not proof that the collector stored the event.

Pass `onCapture={({ project, eventId }) => showReportId(project, eventId)}` to give the fallback UI or a support form the lookup fields for the queued error. Use your own `showReportId` handler. The callback runs after capture when the client supports `captureExceptionWithReference` and admits the error. A stored record can be confirmed through the collector.

Use a client entry point in SSR frameworks. Importing the SDK on the server is safe but does not collect server errors. This boundary handles errors React passes to `componentDidCatch`; use `captureException` for handled errors and the base SDK for global JavaScript, promise, and network error capture. It is not native crash monitoring or a server-side error handler.

Open `http://127.0.0.1:4319/` to inspect collected events. For an externally accessible deployment, use your own HTTPS collector and the [self-hosting guide](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/micro-server.md). Never put the viewer password in browser code.

## Hosting and costs

Infrastructure is not included. Hosting, servers, databases, storage, bandwidth, domains, backups, and third-party services are selected and paid for by each operator. Any charges are billed independently by their providers, not by this project or its maintainers.

## AI-assisted integration

This package includes `ai/skills/browser-error-log/` with a portable `SKILL.md` and references. Copy the whole folder into your project’s `.agents/skills/` (or your agent’s project skill directory), preserving any existing customization. Read `ai/docs/ai.md` before integrating. The installed declarations remain the API authority.

The `ai/docs/preset-performance-2026-11-17.ko.md` report and `ai/docs/benchmarks/` raw data describe the browser SDK **0.2.13** experiment. A later package version does not turn those measurements into results for that newer version. These files add no agent runtime or model calls.
