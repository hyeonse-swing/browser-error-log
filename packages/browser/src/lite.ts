import {
  SDK_VERSION, getEventReference, isEventType,
  type ErrorEventRecord, type EventBatch, type EventReference, type EventType, type Runtime,
} from '@ihyeon/browser-error-log-protocol';
import {
  DESTROYED, HttpDeliveryError, MAX_BATCH_BYTES, MAX_BATCH_EVENTS, MAX_BEACON_BYTES,
  MAX_BEACON_EVENTS, MAX_TIMER_DELAY_MS, RETRY_DELAYS_MS, RUNTIMES, ContextResolutionError,
  UrlSanitizationError, absoluteUrl, boundedNumber, byteLength, captureFlag, cleanContext,
  cleanEnvironment, cleanText, cleanUrl, currentHref, currentOrigin, errorFields, isAbort, isGlobalErrorTarget,
  newId, now, read, retryAfterMilliseconds, runtimeFetch, runtimeHost, safeString, sanitizeHeaders,
  type ActiveBatchState, type BrowserErrorLogClient, type BrowserErrorLogDeliveryStatus,
  type BrowserErrorLogDropReason, type BrowserErrorLogFlushResult, type CaptureExtra,
  type RuntimeHost, type TransportContext,
} from './shared.js';

export type { ErrorEventRecord, EventBatch, EventReference, Runtime } from '@ihyeon/browser-error-log-protocol';
export { formatEventReference } from '@ihyeon/browser-error-log-protocol';
export type {
  BrowserErrorLogClient, BrowserErrorLogDeliveryStatus, BrowserErrorLogDropReason,
  BrowserErrorLogFlushResult, CaptureExtra, TransportContext,
} from './shared.js';

export interface BrowserErrorLogLiteOptions {
  project: string;
  endpoint?: string;
  transport?: (batch: EventBatch, context: TransportContext) => void | Promise<void>;
  environment?: string;
  release?: string;
  /** Optional custom HTTP headers for the built-in fetch transport. Setting custom headers disables sendBeacon. */
  headers?: Record<string, string>;
  runtime?: Runtime;
  enabled?: boolean;
  /** Scalar metadata added to every captured event; event context takes precedence. */
  context?: Record<string, unknown>;
  /** Exact context keys to admit. An empty list suppresses all context. */
  contextAllowlist?: readonly string[];
  /** Returns scalar metadata from current application state for each new event. */
  getContext?: () => Record<string, unknown> | undefined;
  /** Captures global JavaScript errors automatically; defaults to true. */
  captureGlobalErrors?: boolean;
  /** Captures unhandled promise rejections automatically; defaults to true. */
  captureUnhandledRejections?: boolean;
  /** Include error and component stacks; defaults to true. */
  captureStack?: boolean;
  /** Include navigator.userAgent. Defaults to true. */
  captureBrowser?: boolean;
  /** Probability of admitting each captured event, from 0 to 1; defaults to 1. */
  sampleRate?: number;
  beforeSend?: (event: ErrorEventRecord) => ErrorEventRecord | false | null | void;
  sanitizeUrl?: (url: string) => string;
  flushIntervalMs?: number;
  /** Maximum events per delivery batch, clamped to 1–20; defaults to 20. */
  maxBatchSize?: number;
  maxQueueSize?: number;
  /** Per-attempt deadline, clamped to 250–60000 ms; defaults to 5000 ms. */
  transportTimeoutMs?: number;
  /** Holds queued delivery and beacons while navigator.onLine is exactly false; defaults to false. */
  pauseWhileOffline?: boolean;
  /** Recent event IDs to retain for delivery status lookup, clamped to 0–100; defaults to 0. */
  deliveryStatusLimit?: number;
}

export interface BrowserErrorLogLiteClient extends BrowserErrorLogClient {
  /** Returns the accepted event ID, not a delivery or storage acknowledgement. */
  captureException(error: unknown, extra?: CaptureExtra): string | undefined;
  /** Returns the lookup fields for an event admitted to the delivery queue. */
  captureExceptionWithReference(error: unknown, extra?: CaptureExtra): EventReference | undefined;
  /** Captures a sanitized manual message event and returns its accepted event ID. */
  captureMessage(message: string, extra?: CaptureExtra): string | undefined;
  /** Counts each admitted event once within the shared flush operation. */
  flushWithResult(): Promise<BrowserErrorLogFlushResult>;
  /** Reports only this client's recent SDK delivery state, never collector persistence. */
  getDeliveryStatus(eventId: string): BrowserErrorLogDeliveryStatus;
}

class LiteClient implements BrowserErrorLogLiteClient {
  private readonly host?: RuntimeHost;
  private readonly hasDocument: boolean;
  private readonly active: boolean;
  private readonly endpoint?: string;
  private readonly headers?: Record<string, string>;
  private readonly options: BrowserErrorLogLiteOptions;
  private readonly captureGlobalErrors: boolean;
  private readonly captureUnhandledRejections: boolean;
  private readonly captureStack: boolean;
  private readonly captureBrowser: boolean;
  private readonly contextAllowlist?: ReadonlySet<string>;
  private readonly pauseWhileOffline: boolean;
  private readonly maxQueueSize: number;
  private readonly maxBatchSize: number;
  private readonly sampleRate: number;
  private readonly transportTimeoutMs: number;
  private readonly deliveryStatusLimit: number;
  private readonly deliveryStatuses?: Map<string, BrowserErrorLogDeliveryStatus>;
  private readonly startedAt = now();
  private readonly viewId = newId();
  private readonly seenErrors = new WeakSet<object>();
  private readonly queue: ErrorEventRecord[] = [];
  private readonly cancelWaits = new Set<() => void>();
  private readonly controllers = new Set<AbortController>();
  private interval?: ReturnType<typeof setInterval>;
  private flushing?: Promise<void>;
  private flushResult?: Promise<BrowserErrorLogFlushResult>;
  private flushCounts?: BrowserErrorLogFlushResult;
  private sequence = 0;
  private retryNotBefore = 0;
  private activeBatch?: ActiveBatchState;
  private sent = 0;
  private dropped = 0;
  private destroyed = false;

  constructor(options: BrowserErrorLogLiteOptions) {
    options = { ...options };
    this.options = options;
    const host = runtimeHost();
    this.host = host;
    this.hasDocument = typeof document !== 'undefined';
    this.active = options.enabled !== false && host !== undefined;
    this.captureGlobalErrors = captureFlag(options.captureGlobalErrors, true);
    this.captureUnhandledRejections = captureFlag(options.captureUnhandledRejections, true);
    this.captureStack = captureFlag(options.captureStack, true);
    this.captureBrowser = options.captureBrowser !== false;
    if (options.contextAllowlist !== undefined) this.contextAllowlist = new Set(options.contextAllowlist);
    this.pauseWhileOffline = options.pauseWhileOffline === true;
    this.maxQueueSize = boundedNumber(options.maxQueueSize, 1, 100, 50);
    this.maxBatchSize = boundedNumber(options.maxBatchSize, 1, MAX_BATCH_EVENTS, MAX_BATCH_EVENTS);
    this.sampleRate = typeof options.sampleRate === 'number' && Number.isFinite(options.sampleRate)
      ? Math.min(1, Math.max(0, options.sampleRate)) : 1;
    this.transportTimeoutMs = boundedNumber(options.transportTimeoutMs, 250, 60_000, 5_000);
    this.deliveryStatusLimit = boundedNumber(options.deliveryStatusLimit, 0, 100, 0);
    if (this.deliveryStatusLimit > 0) this.deliveryStatuses = new Map();
    if (!this.active || !host) return;
    if (typeof options.project !== 'string' || !options.project.slice(0, 80).trim()) throw new Error('project is required');
    if (!options.transport && !options.endpoint) throw new Error('endpoint or transport is required');
    this.endpoint = options.endpoint ? absoluteUrl(options.endpoint) : undefined;
    this.headers = sanitizeHeaders(options.headers);
    if (this.captureGlobalErrors) host.addEventListener('error', this.onError as EventListener);
    if (this.captureUnhandledRejections) host.addEventListener('unhandledrejection', this.onRejection as EventListener);
    if (this.hasDocument) {
      document.addEventListener('visibilitychange', this.onVisibility);
      host.addEventListener('pagehide', this.onPageHide);
    }
    if (this.pauseWhileOffline) host.addEventListener('online', this.onOnline);
    this.interval = setInterval(() => { void this.flush(); }, boundedNumber(options.flushIntervalMs, 10, 60_000, 10_000));
  }

  captureException(error: unknown, extra: CaptureExtra = {}): string | undefined {
    return this.captureExceptionInternal(error, extra)?.eventId;
  }

  captureExceptionWithReference(error: unknown, extra: CaptureExtra = {}): EventReference | undefined {
    const event = this.captureExceptionInternal(error, extra);
    return event && getEventReference(event);
  }

  captureMessage(message: string, extra: CaptureExtra = {}): string | undefined {
    if (!this.active || this.destroyed) return;
    try {
      const type = isEventType(extra.type) ? extra.type : 'manual';
      const event = this.makeEvent(type, safeString(message), {
        componentStack: this.captureStack ? extra.componentStack : undefined,
        context: extra.context,
      });
      return this.enqueue(event) ? event.eventId : undefined;
    } catch (error) {
      if (error instanceof UrlSanitizationError || error instanceof ContextResolutionError) this.dropped++;
    }
  }

  private captureExceptionInternal(error: unknown, extra: CaptureExtra): ErrorEventRecord | undefined {
    if (!this.active || this.destroyed || isAbort(error)) return;
    try {
      if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
        if (this.seenErrors.has(error)) return;
      }
      const fields = errorFields(error, this.captureStack);
      const type = isEventType(extra.type) ? extra.type : 'manual';
      const event = this.makeEvent(type, fields.message, {
        name: fields.name,
        stack: fields.stack,
        componentStack: this.captureStack ? extra.componentStack : undefined,
        context: extra.context,
      });
      if (this.enqueue(event)) {
        if (error !== null && (typeof error === 'object' || typeof error === 'function')) this.seenErrors.add(error);
        return event;
      }
    } catch (error) {
      if (error instanceof UrlSanitizationError || error instanceof ContextResolutionError) this.dropped++;
    }
  }

  flush(): Promise<void> {
    if (!this.active || this.destroyed) return Promise.resolve();
    if (this.flushing) return this.flushing;
    const counts: BrowserErrorLogFlushResult = {
      accepted: 0, dropped: 0, pending: this.queue.length, beaconQueued: 0,
    };
    this.flushCounts = counts;
    let startDrain!: (result: Promise<void>) => void;
    const drainResult = new Promise<void>(resolve => { startDrain = resolve; });
    this.flushing = (async () => {
      try {
        await drainResult;
        // Captures and connectivity changes can occur after drain has returned.
        while (!this.destroyed && this.queue.length && !this.isExplicitlyOffline()) await this.drain();
      } finally {
        this.flushCounts = undefined;
        this.flushing = undefined;
        this.flushResult = undefined;
      }
    })();
    this.flushResult = this.flushing.then(() => Object.freeze({ ...counts }));
    startDrain(this.drain());
    return this.flushing;
  }

  flushWithResult(): Promise<BrowserErrorLogFlushResult> {
    if (this.flushResult) return this.flushResult;
    if (!this.active || this.destroyed) {
      return Promise.resolve({ accepted: 0, dropped: 0, pending: 0, beaconQueued: 0 });
    }
    void this.flush();
    return this.flushResult!;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.interval) clearInterval(this.interval);
    if (this.active && this.host) {
      if (this.captureGlobalErrors) this.host.removeEventListener('error', this.onError as EventListener);
      if (this.captureUnhandledRejections) this.host.removeEventListener('unhandledrejection', this.onRejection as EventListener);
      if (this.hasDocument && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
      if (this.hasDocument) this.host.removeEventListener('pagehide', this.onPageHide);
      if (this.pauseWhileOffline) this.host.removeEventListener('online', this.onOnline);
    }
    const active = this.activeBatch;
    const pending = active
      ? active.eventIds.filter(id => !active.beaconedIds.has(id) && !active.acceptedIds.has(id) && !active.failedIds.has(id)).length
      : 0;
    this.dropped += this.queue.length + pending;
    this.completeFlushEvent('dropped', this.flushCounts?.pending ?? 0);
    if (this.deliveryStatuses) {
      for (const [eventId, status] of this.deliveryStatuses) {
        if (status.state === 'queued' || status.state === 'in-flight') {
          this.deliveryStatuses.set(eventId, { state: 'dropped', reason: 'destroyed' });
        }
      }
    }
    this.queue.length = 0;
    for (const cancel of this.cancelWaits) cancel();
    for (const controller of this.controllers) controller.abort();
  }

  getStats(): { queued: number; sent: number; dropped: number } {
    return { queued: this.queue.length, sent: this.sent, dropped: this.dropped };
  }

  getDeliveryStatus(eventId: string): BrowserErrorLogDeliveryStatus {
    return { ...(this.deliveryStatuses?.get(eventId) ?? { state: 'unknown' }) };
  }

  private completeFlushEvent(outcome: 'accepted' | 'dropped' | 'beaconQueued', count = 1): void {
    if (!this.flushCounts) return;
    this.flushCounts.pending -= count;
    this.flushCounts[outcome] += count;
  }

  private admitDeliveryStatus(eventId: string): void {
    const statuses = this.deliveryStatuses;
    if (!statuses) return;
    if (statuses.size >= this.deliveryStatusLimit) {
      statuses.delete(statuses.keys().next().value!);
    }
    statuses.set(eventId, { state: 'queued' });
  }

  private setDeliveryStatus(eventIds: readonly string[], status: BrowserErrorLogDeliveryStatus): void {
    if (!this.deliveryStatuses) return;
    for (const eventId of eventIds) {
      if (this.deliveryStatuses.has(eventId)) this.deliveryStatuses.set(eventId, status);
    }
  }

  private readonly onError = (event: ErrorEvent): void => {
    try {
      if (!isGlobalErrorTarget(read(event, 'target'), this.host)) return;
      const filename = read(event, 'filename');
      const lineno = read(event, 'lineno');
      const colno = read(event, 'colno');
      const error = read(event, 'error');
      const context: Record<string, unknown> = {};
      if (typeof filename === 'string' && filename.trim()) context.filename = cleanUrl(filename, this.options.sanitizeUrl);
      if (typeof lineno === 'number' && Number.isFinite(lineno) && lineno > 0) context.lineno = lineno;
      if (typeof colno === 'number' && Number.isFinite(colno) && colno > 0) context.colno = colno;
      const cause = error ?? read(event, 'message') ?? 'Script error';
      const capture = () => this.captureExceptionInternal(cause, {
        type: 'javascript', ...(Object.keys(context).length ? { context } : {}),
      });
      if (event.isTrusted && error && typeof error === 'object') queueMicrotask(capture);
      else capture();
    } catch { this.dropped++; }
  };

  private readonly onRejection = (event: PromiseRejectionEvent): void => {
    this.captureException(event.reason, { type: 'promise' });
  };

  private readonly onVisibility = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') this.tryBeacon();
  };

  private readonly onPageHide = (): void => {
    this.tryBeacon(true);
  };

  private readonly onOnline = (): void => {
    if (!this.active || this.destroyed || !this.queue.length || this.isExplicitlyOffline()) return;
    void this.flush();
  };

  private isExplicitlyOffline(): boolean {
    if (!this.pauseWhileOffline) return false;
    try { return typeof navigator !== 'undefined' && navigator.onLine === false; }
    catch { return false; }
  }

  private makeEvent(type: EventType, message: string, extra: {
    name?: string; stack?: string; componentStack?: string; context?: unknown;
  } = {}): ErrorEventRecord {
    const sanitize = this.options.sanitizeUrl;
    const userAgent = this.captureBrowser && typeof navigator !== 'undefined' ? read(navigator, 'userAgent') : undefined;
    const eventContext = cleanContext(extra.context, sanitize, this.contextAllowlist);
    let resolved: unknown;
    try { resolved = this.options.getContext?.(); }
    catch { throw new ContextResolutionError('Context resolver failed'); }
    const dynamicContext = cleanContext(resolved, sanitize, this.contextAllowlist);
    const defaults = cleanContext(this.options.context, sanitize, this.contextAllowlist);
    let context = eventContext;
    if (dynamicContext || defaults) {
      context = { ...eventContext };
      for (const fields of [dynamicContext, defaults]) {
        if (!fields) continue;
        for (const key of Object.keys(fields)) {
          if (Object.keys(context).length >= 12) break;
          if (!Object.prototype.hasOwnProperty.call(context, key)) context[key] = fields[key];
        }
      }
    }
    const environment = cleanEnvironment(this.options.environment, sanitize);
    const release = cleanText(this.options.release ?? 'unknown', 120, sanitize);
    return {
      schemaVersion: 1,
      eventId: newId(),
      project: cleanText(this.options.project, 80, sanitize),
      environment: environment.trim() ? environment : 'development',
      release: release.trim() ? release : 'unknown',
      sdkVersion: SDK_VERSION,
      occurredAt: new Date().toISOString(),
      viewId: this.viewId,
      sequence: ++this.sequence,
      elapsedMs: boundedNumber(now() - this.startedAt, 0, 3_600_000, 0),
      type,
      message: cleanText(message, 1024, sanitize),
      ...(extra.name === undefined ? {} : { name: cleanText(extra.name, 100, sanitize) }),
      ...(this.captureStack && extra.stack !== undefined ? { stack: cleanText(extra.stack, 4096, sanitize) } : {}),
      ...(this.captureStack && extra.componentStack !== undefined ? { componentStack: cleanText(extra.componentStack, 2048, sanitize) } : {}),
      page: cleanUrl(currentHref(this.host), sanitize),
      runtime: RUNTIMES.has(this.options.runtime as Runtime) ? this.options.runtime! : 'browser',
      ...(typeof userAgent === 'string' ? { browser: cleanText(userAgent, 300, sanitize) } : {}),
      ...(context ? { context } : {}),
    };
  }

  private sanitizeReplacement(candidate: unknown, base: ErrorEventRecord): ErrorEventRecord {
    const sanitize = this.options.sanitizeUrl;
    const type = read(candidate, 'type');
    const runtime = read(candidate, 'runtime');
    const name = read(candidate, 'name');
    const stack = this.captureStack ? read(candidate, 'stack') : undefined;
    const componentStack = this.captureStack ? read(candidate, 'componentStack') : undefined;
    const browser = this.captureBrowser ? read(candidate, 'browser') : undefined;
    const { browser: _browser, ...baseFields } = base;
    const context = cleanContext(read(candidate, 'context'), sanitize, this.contextAllowlist);
    return {
      ...baseFields,
      type: isEventType(type) ? type : base.type,
      message: cleanText(read(candidate, 'message') ?? base.message, 1024, sanitize),
      ...(name === undefined ? { name: base.name } : { name: cleanText(name, 100, sanitize) }),
      ...(this.captureStack ? (stack === undefined ? { stack: undefined } : { stack: cleanText(stack, 4096, sanitize) }) : {}),
      ...(this.captureStack ? { componentStack: componentStack === undefined ? undefined : cleanText(componentStack, 2048, sanitize) } : {}),
      page: cleanUrl(read(candidate, 'page') ?? base.page, sanitize),
      runtime: RUNTIMES.has(runtime as Runtime) ? runtime as Runtime : base.runtime,
      ...(typeof browser === 'string' ? { browser: cleanText(browser, 300, sanitize) } : {}),
      ...(context ? { context } : { context: undefined }),
    };
  }

  private enqueue(event: ErrorEventRecord): boolean {
    if (this.destroyed) return false;
    let finalEvent = event;
    if (this.options.beforeSend) {
      try {
        const copy = { ...event, context: event.context && { ...event.context } };
        const result = this.options.beforeSend(copy);
        if (result === false || result === null) return false;
        finalEvent = this.sanitizeReplacement(result === undefined ? copy : result, event);
      } catch { this.dropped++; return false; }
    }
    if (this.destroyed) return false;
    if (this.sampleRate === 0 || (this.sampleRate < 1 && Math.random() >= this.sampleRate)) return false;
    if (byteLength(JSON.stringify(finalEvent)) > MAX_BATCH_BYTES) { this.dropped++; return false; }
    if (this.queue.length >= this.maxQueueSize) {
      const evicted = this.queue.shift()!;
      this.dropped++;
      this.completeFlushEvent('dropped');
      this.setDeliveryStatus([evicted.eventId], { state: 'dropped', reason: 'queueOverflow' });
    }
    this.queue.push(finalEvent);
    if (this.flushCounts) this.flushCounts.pending++;
    this.admitDeliveryStatus(finalEvent.eventId);
    if (this.queue.length >= this.maxQueueSize) void this.flush();
    return true;
  }

  private takeBatch(maxEvents = MAX_BATCH_EVENTS, maxBytes = MAX_BATCH_BYTES): EventBatch {
    const events: ErrorEventRecord[] = [];
    let bytes = byteLength('{"schemaVersion":1,"events":[]}');
    while (this.queue.length && events.length < maxEvents) {
      const next = this.queue[0];
      const size = byteLength(JSON.stringify(next)) + (events.length ? 1 : 0);
      if (events.length && bytes + size > maxBytes) break;
      if (!events.length && bytes + size > maxBytes) {
        const oversized = this.queue.shift()!;
        this.dropped++;
        this.completeFlushEvent('dropped');
        this.setDeliveryStatus([oversized.eventId], { state: 'dropped', reason: 'payloadTooLarge' });
        continue;
      }
      events.push(this.queue.shift()!);
      bytes += size;
    }
    return { schemaVersion: 1, events };
  }

  private async drain(): Promise<void> {
    while (!this.destroyed && this.queue.length && !this.isExplicitlyOffline()) {
      const batch = this.takeBatch(this.maxBatchSize);
      if (batch.events.length) {
        const eventIds = batch.events.map(event => event.eventId);
        this.activeBatch = { batch, eventIds, beaconedIds: new Set(), acceptedIds: new Set(), failedIds: new Set() };
        this.setDeliveryStatus(eventIds, { state: 'in-flight' });
        try { await this.sendWithRetry(batch, eventIds); }
        finally { this.activeBatch = undefined; }
      }
    }
  }

  private async sendWithRetry(batch: EventBatch, eventIds: readonly string[]): Promise<void> {
    const originalPayload = this.options.transport ? JSON.stringify(batch) : undefined;
    let needsPristineCopy = false;
    let keepalive = true;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length && !this.destroyed; attempt++) {
      const remainingDelay = this.retryNotBefore - Date.now();
      if (remainingDelay > 0) await this.wait(remainingDelay);
      if (this.destroyed) return;
      const beaconedIds = this.activeBatch?.beaconedIds;
      if (beaconedIds?.size) {
        const remaining = batch.events.filter(event => !beaconedIds.has(event.eventId));
        if (!remaining.length) return;
        if (remaining.length !== batch.events.length) {
          batch = { schemaVersion: 1, events: remaining };
          eventIds = remaining.map(event => event.eventId);
        }
      }
      if (attempt > 0 && originalPayload && !needsPristineCopy) {
        try { needsPristineCopy = JSON.stringify(batch) !== originalPayload; }
        catch { needsPristineCopy = true; }
      }
      const attemptBatch = needsPristineCopy && originalPayload
        ? JSON.parse(originalPayload) as EventBatch : batch;
      const controller = new AbortController();
      this.controllers.add(controller);
      let cancelForDestroy!: () => void;
      const destroyAttempt = new Promise<symbol>(resolve => {
        cancelForDestroy = () => resolve(DESTROYED);
        this.cancelWaits.add(cancelForDestroy);
      });
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          if (originalPayload) needsPristineCopy = true;
          controller.abort();
          reject(new Error('Collector transport timed out'));
        }, this.transportTimeoutMs);
      });
      let retryDelay: number | undefined;
      try {
        const result = await Promise.race([this.send(attemptBatch, controller.signal, keepalive), timeout, destroyAttempt]);
        if (result === DESTROYED || this.destroyed) return;
        const active = this.activeBatch;
        for (const id of eventIds) {
          if (!active?.beaconedIds.has(id) && !active?.acceptedIds.has(id)) {
            this.sent++;
            this.completeFlushEvent('accepted');
          }
          active?.acceptedIds.add(id);
        }
        this.setDeliveryStatus(eventIds, { state: 'transport-accepted' });
        return;
      } catch (error) {
        if (this.destroyed) return;
        if (eventIds.every(id => this.activeBatch?.beaconedIds.has(id))) return;
        const status = read(error, 'status');
        if (!this.options.transport && typeof status !== 'number') keepalive = false;
        if (error instanceof HttpDeliveryError && (status === 429 || status === 503) && error.retryAfterMs) {
          this.retryNotBefore = Math.max(this.retryNotBefore, Date.now() + error.retryAfterMs);
        }
        const retryable = typeof status !== 'number' || status === 429 || status >= 500;
        if (!retryable || attempt === RETRY_DELAYS_MS.length) break;
        retryDelay = RETRY_DELAYS_MS[attempt];
        if (error instanceof HttpDeliveryError && (status === 429 || status === 503)) {
          retryDelay = Math.max(retryDelay, error.retryAfterMs ?? 0);
        }
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        this.cancelWaits.delete(cancelForDestroy);
        this.controllers.delete(controller);
      }
      if (retryDelay !== undefined) await this.wait(retryDelay);
    }
    if (!this.destroyed) {
      const beaconedIds = this.activeBatch?.beaconedIds;
      const missing = eventIds.filter(id => !beaconedIds?.has(id));
      if (missing.length) {
        this.dropped += missing.length;
        this.completeFlushEvent('dropped', missing.length);
        for (const id of missing) this.activeBatch?.failedIds.add(id);
        this.setDeliveryStatus(missing, { state: 'dropped', reason: 'deliveryError' });
      }
    }
  }

  private async send(batch: EventBatch, signal: AbortSignal, keepalive: boolean): Promise<void> {
    if (this.options.transport) { await this.options.transport(batch, { signal }); return; }
    const response = await runtimeFetch(this.host!, this.endpoint!, {
      method: 'POST',
      headers: this.headers ? { ...this.headers, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
      credentials: 'omit',
      keepalive,
      signal,
    });
    if (!response.ok) {
      const retryAfter = response.status === 429 || response.status === 503
        ? retryAfterMilliseconds(response.headers.get('Retry-After')) : undefined;
      throw new HttpDeliveryError(response.status, retryAfter);
    }
  }

  private wait(milliseconds: number): Promise<void> {
    return new Promise(resolve => {
      const deadline = Date.now() + milliseconds;
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => { clearTimeout(timer); this.cancelWaits.delete(finish); resolve(); };
      const schedule = () => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) finish();
        else timer = setTimeout(schedule, Math.min(remaining, MAX_TIMER_DELAY_MS));
      };
      this.cancelWaits.add(finish);
      schedule();
    });
  }

  private tryBeacon(backupInFlight = false): void {
    if (this.destroyed || this.options.transport || this.headers || !this.endpoint || this.retryNotBefore > Date.now() ||
        (!this.queue.length && !(backupInFlight && this.activeBatch)) || this.isExplicitlyOffline()) return;
    try {
      const url = new URL(this.endpoint);
      const origin = currentOrigin(this.host);
      if (!origin || url.origin !== origin || url.search || url.hash || url.username || url.password) return;
      if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return;
      const sendSnapshot = (events: ErrorEventRecord[], accepted: (batch: ErrorEventRecord[]) => void): boolean => {
        let index = 0;
        while (index < events.length) {
          const candidates = events.slice(index, index + Math.min(this.maxBatchSize, MAX_BEACON_EVENTS));
          while (candidates.length) {
            const body = JSON.stringify({ schemaVersion: 1, events: candidates } satisfies EventBatch);
            if (byteLength(body) <= MAX_BEACON_BYTES) {
              if (!navigator.sendBeacon(this.endpoint!, new Blob([body], { type: 'application/json' })) || this.destroyed) return false;
              accepted(candidates);
              index += candidates.length;
              break;
            }
            candidates.pop();
          }
          if (!candidates.length) return false;
        }
        return true;
      };
      const active = backupInFlight ? this.activeBatch : undefined;
      if (active && !sendSnapshot(active.batch.events.filter(event =>
        !active.beaconedIds.has(event.eventId) && !active.acceptedIds.has(event.eventId) && !active.failedIds.has(event.eventId)), events => {
        for (const event of events) active.beaconedIds.add(event.eventId);
        this.sent += events.length;
        this.completeFlushEvent('beaconQueued', events.length);
        this.setDeliveryStatus(events.map(event => event.eventId), { state: 'beacon-queued' });
      })) return;
      sendSnapshot(this.queue.slice(), events => {
        this.queue.splice(0, events.length);
        this.sent += events.length;
        this.completeFlushEvent('beaconQueued', events.length);
        this.setDeliveryStatus(events.map(event => event.eventId), { state: 'beacon-queued' });
      });
    } catch { /* best effort only */ }
  }
}

export function init(options: BrowserErrorLogLiteOptions): BrowserErrorLogLiteClient {
  return new LiteClient(options);
}
