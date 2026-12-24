# @ihyeon/browser-error-log-react

English | [한국어](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/react/README.ko.md)

A React Error Boundary for Browser Error Log. It forwards render errors and React component stacks to an existing browser SDK client, so React errors use the same collector and collection policies as the rest of your app. See the [@ihyeon QA Suite compatibility hub](https://qa.hyeonse.dev/) for cross-package pairing.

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

## Compatibility

- **Module formats**: Dual ESM (`import`) and CommonJS (`require`) with TypeScript declarations (`.d.ts`), ES2020 output, `"sideEffects": false`, and a top-level `"use client";` directive in both ESM and CJS bundles. Accepts clients created by either `@ihyeon/browser-error-log` or `@ihyeon/browser-error-log/lite`.
- **React**: Peer dependency `react: >=18 <20`. Verified with React 18 (fixture tests) and React 19 (unit tests and fresh consumer checks).
- **Next.js App Router, Vite SSR & React Router v7**:
  - **Next.js 16.5.1 App Router**: Verified with Server Components importing `ErrorBoundary` and Client Components passing either the full or `./lite` SDK client, capturing render errors into the fallback and local collector in Playwright Chromium.
  - **Vite 8 SSR**: Verified with `renderToString` + `hydrateRoot` and `@ihyeon/browser-error-log/lite` in Playwright Chromium (0 hydration errors, fallback + collector `eventId` delivery + recovery).
  - **React Router v7**: Verified multi-route navigation with `<ErrorBoundary resetKey={location.pathname}>` — `/broken` renders fallback and captures once, and navigating to `/ok` recovers automatically without a manual reset click.
  - Importing during SSR is safe; `ErrorBoundary` handles client-side React render errors (`componentDidCatch`), not server-side errors.
- **Browsers & minimum environments**: Requires an ES2020 browser environment supported by `@ihyeon/browser-error-log` and React 18/19. Verified in Chromium (Playwright) and jsdom.
- **Not verified**: React 17 or earlier, React 20+, React Native, Preact/compat, Next.js Pages Router, Remix/Astro/Expo, and physical mobile devices.

## Hosting and costs

Infrastructure is not included. Hosting, servers, databases, storage, bandwidth, domains, backups, and third-party services are selected and paid for by each operator. Any charges are billed independently by their providers, not by this project or its maintainers.

## AI-assisted integration

This package ships a compact `ai/llms.txt` and `ai/manifest.json` pointer to avoid duplicating the skill files across packages. The full portable skill (`ai/skills/browser-error-log/`) and `ai/docs/ai.md` are installed via its direct dependency `@ihyeon/browser-error-log` (copy `node_modules/@ihyeon/browser-error-log/ai/skills/browser-error-log` into your project's `.agents/skills/`). The installed declarations remain the API authority.

The [0.2.13 preset performance report](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md) and [benchmark raw data](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets) live in the GitHub repository rather than inside npm tarballs. These files add no agent runtime or model calls.

The adapter masks local machine paths in the component stack before passing it to the SDK. Set `captureComponentStack={false}` on `ErrorBoundary` to omit it. The browser SDK collection settings also apply to React errors.
