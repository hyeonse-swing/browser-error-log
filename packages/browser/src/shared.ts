import type { ErrorEventRecord, EventBatch, EventType, Runtime } from '@ihyeon/browser-error-log-protocol';

export interface CaptureExtra {
  type?: EventType;
  context?: Record<string, unknown>;
  componentStack?: string;
}

export interface TransportContext { signal: AbortSignal }

export interface BrowserErrorLogClient {
  captureException(error: unknown, extra?: CaptureExtra): void;
  flush(): Promise<void>;
  destroy(): void;
  getStats(): { queued: number; sent: number; dropped: number };
}

export type BrowserErrorLogDropReason = 'rateLimit' | 'queueOverflow' | 'payloadTooLarge'
  | 'processingError' | 'deliveryError' | 'destroyed';

export type BrowserErrorLogDeliveryStatus =
  | { state: 'unknown' | 'queued' | 'in-flight' | 'transport-accepted' | 'beacon-queued' }
  | { state: 'dropped'; reason: BrowserErrorLogDropReason };

export interface BrowserErrorLogFlushResult {
  /** Accepted by a normal transport during this flush, without asserting collector persistence. */
  accepted: number;
  /** Admitted events dropped during this flush, including destruction. */
  dropped: number;
  /** Admitted events still queued when this flush settles, such as while offline. */
  pending: number;
  /** Accepted into the browser's beacon queue during this flush. */
  beaconQueued: number;
}

export const MAX_BATCH_EVENTS = 20;
export const MAX_BATCH_BYTES = 48_000;
export const MAX_BEACON_EVENTS = 10;
export const MAX_BEACON_BYTES = 24_000;
export const RETRY_DELAYS_MS = [250, 500];
export const MAX_TIMER_DELAY_MS = 2_147_483_647;
export const SENSITIVE_KEY = /(?:password|passwd|token|secret|authorization|cookie|session|api.?key|credential|bearer|private.?key)/i;
export const RUNTIMES = new Set<Runtime>(['browser', 'webview-ios', 'webview-android', 'unknown']);
export const DESTROYED = Symbol('destroyed');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IMF_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const RFC850_DATE = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const ASCTIME_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) ([ \d]\d) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

let fallbackId = 0;

export class HttpDeliveryError extends Error {
  constructor(readonly status: number, readonly retryAfterMs?: number) { super(`Collector responded ${status}`); }
}

export class UrlSanitizationError extends Error {}

export class ContextResolutionError extends Error {}

export function read(object: unknown, key: PropertyKey): unknown {
  try { return object == null ? undefined : Reflect.get(Object(object), key); }
  catch { return undefined; }
}

export function safeString(value: unknown): string {
  try { return String(value); }
  catch { return '[unavailable]'; }
}

export function trim(value: unknown, length: number): string {
  return safeString(value).slice(0, length);
}

export function now(): number {
  try { return performance.now(); }
  catch { return Date.now(); }
}

export function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* fall through */ }
  return `${Date.now().toString(36)}-${(++fallbackId).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isAbort(error: unknown, signal?: AbortSignal | null): boolean {
  try { if (signal?.aborted) return true; }
  catch { /* ignore hostile signal */ }
  return read(error, 'name') === 'AbortError' || read(error, 'code') === 20;
}

export function errorFields(error: unknown, includeStack = true): { message: string; name?: string; stack?: string } {
  if (error === null || error === undefined) return { message: 'Unknown error' };
  const message = read(error, 'message');
  const name = read(error, 'name');
  const stack = includeStack ? read(error, 'stack') : undefined;
  return {
    message: message == null ? safeString(error) : safeString(message),
    ...(name == null ? {} : { name: safeString(name) }),
    ...(stack == null ? {} : { stack: safeString(stack) }),
  };
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function boundedNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, Math.floor(value)))
    : fallback;
}

export function captureFlag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export interface RuntimeHost extends EventTarget {
  location?: { href?: string; origin?: string };
  fetch?: typeof fetch;
}

export function runtimeHost(): RuntimeHost | undefined {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') return window;
  if (typeof window === 'undefined' && typeof document === 'undefined' && typeof self === 'object' && self !== null) {
    const workerScope = read(globalThis, 'WorkerGlobalScope');
    if (typeof workerScope === 'function' && self instanceof (workerScope as typeof Function)) return self;
    if (typeof read(globalThis, 'Window') === 'function' || 'window' in self || 'document' in self) return undefined;
    if (typeof read(self, 'addEventListener') === 'function' &&
      typeof read(self, 'removeEventListener') === 'function' &&
      typeof read(read(self, 'location'), 'href') === 'string') {
      return self;
    }
  }
  return undefined;
}

export function currentHref(host: RuntimeHost | undefined = runtimeHost()): string {
  const href = read(read(host, 'location'), 'href');
  return typeof href === 'string' ? href : '';
}

export function currentOrigin(host: RuntimeHost | undefined = runtimeHost()): string | undefined {
  const origin = read(read(host, 'location'), 'origin');
  if (typeof origin === 'string' && origin) return origin;
  const href = currentHref(host);
  if (!href) return undefined;
  try { return new URL(href).origin; }
  catch { return undefined; }
}

export function isGlobalErrorTarget(target: unknown, host: unknown): boolean {
  if (target === host) return true;
  const winCtor = read(globalThis, 'Window');
  return typeof winCtor === 'function' && target instanceof (winCtor as typeof Function);
}

export function runtimeFetch(host: RuntimeHost, url: string, init: RequestInit): Promise<Response> {
  const fetchFn = read(host, 'fetch');
  if (typeof fetchFn === 'function') return Reflect.apply(fetchFn, host, [url, init]) as Promise<Response>;
  return fetch(url, init);
}

export function absoluteUrl(url: string): string {
  try {
    const base = currentHref();
    return (base ? new URL(url, base) : new URL(url)).href;
  } catch { return url; }
}

function parseHttpDate(value: string): number | undefined {
  const imf = IMF_DATE.exec(value);
  const rfc850 = RFC850_DATE.exec(value);
  const asctime = ASCTIME_DATE.exec(value);
  if (!imf && !rfc850 && !asctime) return undefined;
  const parts = asctime
    ? [asctime[0], asctime[1], asctime[3], asctime[2], asctime[7], asctime[4], asctime[5], asctime[6]]
    : (imf ?? rfc850)!;
  const [, weekday, dayText, monthText, yearText, hourText, minuteText, secondText] = parts;
  const month = MONTHS.indexOf(monthText!);
  const parsed = Date.parse(asctime ? `${value} GMT` : value);
  if (month < 0 || !Number.isFinite(parsed)) return undefined;
  const date = new Date(parsed);
  if (date.toUTCString().slice(0, 3) !== weekday!.slice(0, 3) ||
      date.getUTCDate() !== Number(dayText) || date.getUTCMonth() !== month ||
      date.getUTCFullYear() % (rfc850 ? 100 : 10_000) !== Number(yearText) ||
      date.getUTCHours() !== Number(hourText) || date.getUTCMinutes() !== Number(minuteText) ||
      date.getUTCSeconds() !== Number(secondText)) return undefined;
  return parsed;
}

export function retryAfterMilliseconds(value: string | null): number | undefined {
  if (value === null) return undefined;
  const text = value.trim();
  let milliseconds: number;
  if (/^\d+$/.test(text)) {
    milliseconds = Number(text) * 1_000;
  } else {
    const date = parseHttpDate(text);
    if (date === undefined) return undefined;
    milliseconds = Math.max(0, date - Date.now());
  }
  return Number.isSafeInteger(milliseconds) && Number.isSafeInteger(Date.now() + milliseconds)
    ? milliseconds : undefined;
}

export function cleanUrl(input: unknown, sanitizeUrl?: (url: string) => string): string {
  let value = safeString(input);
  if (sanitizeUrl) {
    try { value = sanitizeUrl(value); }
    catch { throw new UrlSanitizationError('URL sanitizer failed'); }
    if (typeof value !== 'string' || !value) throw new UrlSanitizationError('URL sanitizer returned no URL');
  }
  try {
    const base = currentHref();
    const url = base ? new URL(value, base) : new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[unsupported URL]';
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return cleanText(url.href, 1024, sanitizeUrl, false);
  } catch { return cleanText(value, 1024, sanitizeUrl, false).split(/[?#]/, 1)[0]; }
}

export function cleanText(input: unknown, length: number, sanitizeUrl?: (url: string) => string, replaceUrls = true): string {
  let value = safeString(input);
  if (replaceUrls) {
    value = value.replace(/https?:\/\/[^\s<>"'()[\]]+/gi, match => cleanUrl(match, sanitizeUrl));
    value = value.replace(/(^|[\s"'(\[=])((?:\/(?!\/)|\.{1,2}\/)[^\s<>"'()[\]?#]*[?#][^\s<>"'()[\]]+|[a-z][\w.-]*(?:\/[^\s<>"'()[\]?#]*)?(?:\?[a-z0-9_.-]+=[^\s<>"'()[\]]+|#[^\s<>"'()[\]]+)|\?[a-z0-9_.-]+=[^\s<>"'()[\]]+)/gi,
      (_match, prefix: string, url: string) => {
        const punctuation = /[.,;!]+$/.exec(url)?.[0] ?? '';
        const core = url.slice(0, url.length - punctuation.length);
        const cleaned = sanitizeUrl
          ? cleanUrl(core, sanitizeUrl)
          : core.startsWith('?') ? '[redacted query]' : cleanText(core.split(/[?#]/, 1)[0], 1024, sanitizeUrl, false);
        return `${prefix}${cleaned}${punctuation}`;
      });
  }
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .slice(0, length);
}

export function cleanContext(input: unknown, sanitizeUrl?: (url: string) => string): ErrorEventRecord['context'] {
  if (!input || typeof input !== 'object') return undefined;
  const output: NonNullable<ErrorEventRecord['context']> = {};
  let keys: string[];
  try { keys = Object.keys(input); }
  catch { return undefined; }
  for (const key of keys) {
    if (Object.keys(output).length >= 12) break;
    if (SENSITIVE_KEY.test(key)) continue;
    const value = read(input, key);
    const safeKey = cleanText(key, 80, sanitizeUrl);
    if (typeof value === 'string') output[safeKey] = cleanText(value, 500, sanitizeUrl);
    else if (typeof value === 'number' && Number.isFinite(value)) output[safeKey] = value;
    else if (typeof value === 'boolean' || value === null) output[safeKey] = value;
  }
  return Object.keys(output).length ? output : undefined;
}

export function sanitizeHeaders(input?: Record<string, string>): Record<string, string> | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const output: Record<string, string> = {};
  let keys: string[];
  try { keys = Object.keys(input); }
  catch { return undefined; }
  for (const key of keys) {
    if (!HEADER_NAME.test(key) || key.toLowerCase() === 'content-type') continue;
    const value = read(input, key);
    if (typeof value !== 'string' || /[\r\n]/.test(value)) continue;
    output[key] = value;
  }
  return Object.keys(output).length ? output : undefined;
}

export type ActiveBatchState = {
  batch: EventBatch;
  eventIds: string[];
  beaconedIds: Set<string>;
  acceptedIds: Set<string>;
  failedIds: Set<string>;
};
