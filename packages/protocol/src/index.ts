export const SCHEMA_VERSION = 1 as const;
export const SDK_VERSION = '0.2.47';

export type EventType = 'javascript' | 'promise' | 'react' | 'console' | 'http' | 'network' | 'resource' | 'manual';
export type Runtime = 'browser' | 'webview-ios' | 'webview-android' | 'unknown';

export const BREADCRUMB_LIMITS = {
  count: 20, bytes: 12_000, category: 40, message: 256,
  dataKeys: 6, dataKey: 80, dataString: 200,
} as const;

export interface Breadcrumb {
  occurredAt: string;
  category: string;
  message: string;
  data?: Record<string, string | number | boolean | null>;
}

/** Validates the bounded, canonical UTC breadcrumb representation on the wire. */
export function isBreadcrumbTrail(value: unknown): value is Breadcrumb[] {
  try {
    if (!Array.isArray(value) || value.length > BREADCRUMB_LIMITS.count) return false;
    if ('toJSON' in value && typeof value.toJSON === 'function') return false;
    for (let index = 0; index < value.length; index++) {
      const slot = Object.getOwnPropertyDescriptor(value, index);
      if (!slot || !('value' in slot)) return false;
      const item = slot.value;
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      if (typeof item.toJSON === 'function') return false;
      if (Object.keys(item).some(key => !['occurredAt', 'category', 'message', 'data'].includes(key))) return false;
      for (const field of ['occurredAt', 'category', 'message', 'data']) {
        const descriptor = Object.getOwnPropertyDescriptor(item, field);
        if (field === 'data' && !descriptor && !('data' in item)) continue;
        if (!descriptor?.enumerable || !('value' in descriptor)) return false;
      }
      if (typeof item.occurredAt !== 'string' || !Number.isFinite(Date.parse(item.occurredAt)) ||
          new Date(item.occurredAt).toISOString() !== item.occurredAt) return false;
      if (typeof item.category !== 'string' || !item.category.trim() || item.category.length > BREADCRUMB_LIMITS.category ||
          typeof item.message !== 'string' || !item.message.trim() || item.message.length > BREADCRUMB_LIMITS.message) return false;
      if (item.data !== undefined) {
        if (!item.data || typeof item.data !== 'object' || Array.isArray(item.data)) return false;
        const prototype = Object.getPrototypeOf(item.data);
        if (prototype !== null && (Object.prototype.toString.call(item.data) !== '[object Object]' ||
            Object.getPrototypeOf(prototype) !== null ||
            Object.getOwnPropertyDescriptor(prototype, 'constructor')?.value?.name !== 'Object')) return false;
        if (typeof item.data.toJSON === 'function' || Object.getOwnPropertySymbols(item.data).length) return false;
        if (Object.values(Object.getOwnPropertyDescriptors(item.data)).some(descriptor =>
          !descriptor.enumerable || !('value' in descriptor))) return false;
        const entries = Object.entries(item.data);
        if (entries.length > BREADCRUMB_LIMITS.dataKeys || entries.some(([key, field]) =>
          key.length > BREADCRUMB_LIMITS.dataKey || !(field === null || typeof field === 'boolean' ||
            (typeof field === 'string' && field.length <= BREADCRUMB_LIMITS.dataString) ||
            (typeof field === 'number' && Number.isFinite(field))))) return false;
      }
    }
    return new TextEncoder().encode(JSON.stringify(value)).length <= BREADCRUMB_LIMITS.bytes;
  } catch { return false; }
}

export interface ErrorEventRecord {
  schemaVersion: 1;
  eventId: string;
  project: string;
  environment: string;
  release: string;
  sdkVersion: string;
  occurredAt: string;
  receivedAt?: string;
  viewId: string;
  sequence: number;
  elapsedMs: number;
  type: EventType;
  message: string;
  name?: string;
  stack?: string;
  componentStack?: string;
  page: string;
  runtime: Runtime;
  browser?: string;
  context?: Record<string, string | number | boolean | null>;
  breadcrumbs?: Breadcrumb[];
  network?: { method: string; url: string; status?: number; durationMs: number };
}

/** Fields used together to look up a stored event within its project. */
export type EventReference = Pick<ErrorEventRecord, 'project' | 'eventId'>;

export function getEventReference({ project, eventId }: EventReference): EventReference {
  return { project, eventId };
}

function hasReferenceValue(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Read lookup fields from a JSON object or a single pasted JSON string. */
export function parseEventReference(value: unknown): EventReference | undefined {
  try {
    const input: unknown = typeof value === 'string' ? JSON.parse(value.replace(/^\uFEFF/, '')) : value;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
    const project = Object.getOwnPropertyDescriptor(input, 'project')?.value;
    const eventId = Object.getOwnPropertyDescriptor(input, 'eventId')?.value;
    if (!hasReferenceValue(project) || !hasReferenceValue(eventId)) return undefined;
    return { project, eventId };
  } catch {
    return undefined;
  }
}

/** Serialize only the two lookup fields for a support handoff. */
export function formatEventReference(value: unknown): string | undefined {
  const reference = parseEventReference(value);
  return reference ? JSON.stringify(reference) : undefined;
}

export interface EventBatch { schemaVersion: 1; events: ErrorEventRecord[] }
export interface EventBatchIssue {
  path: string;
  code: 'invalid_type' | 'invalid_value' | 'unsupported_version' | 'too_many_events';
}
export type EventBatchValidation = { ok: true; value: EventBatch } | { ok: false; issue: EventBatchIssue };

const runtimes: ReadonlySet<unknown> = new Set<Runtime>(['browser', 'webview-ios', 'webview-android', 'unknown']);
const requiredText = ['eventId', 'project', 'environment', 'release', 'sdkVersion', 'occurredAt', 'viewId', 'message', 'page'] as const;
const optionalText = ['name', 'stack', 'componentStack', 'browser', 'receivedAt'] as const;
const maxEvents = 100;
function plainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
}
const textWithin = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit;
const nonnegativeNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const scalar = (value: unknown) => value === null || typeof value === 'string' || typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value));

function eventIssue(value: unknown, path: string): EventBatchIssue | undefined {
  const field = (key: string, code: EventBatchIssue['code'] = 'invalid_value'): EventBatchIssue => ({ path: path + '.' + key, code });
  if (!plainRecord(value)) return { path, code: 'invalid_type' };
  if (value.schemaVersion !== SCHEMA_VERSION) return field('schemaVersion', 'unsupported_version');
  for (const key of requiredText) if (!textWithin(value[key], 8192)) return field(key);
  for (const key of optionalText) if (value[key] !== undefined && !textWithin(value[key], 16384)) return field(key);
  if (!hasReferenceValue(value.eventId)) return field('eventId');
  if (!hasReferenceValue(value.project)) return field('project');
  if (!Number.isFinite(Date.parse(value.occurredAt as string))) return field('occurredAt');
  if (!isEventType(value.type)) return field('type');
  if (!runtimes.has(value.runtime)) return field('runtime');
  if (!nonnegativeNumber(value.sequence) || !Number.isInteger(value.sequence)) return field('sequence');
  if (!nonnegativeNumber(value.elapsedMs)) return field('elapsedMs');
  if (value.context !== undefined && (!plainRecord(value.context) || !Object.values(value.context).every(scalar))) return field('context');
  if (value.breadcrumbs !== undefined && !isBreadcrumbTrail(value.breadcrumbs)) return field('breadcrumbs');
  if (value.network !== undefined) {
    const network = value.network;
    if (!plainRecord(network)) return field('network', 'invalid_type');
    if (typeof network.method !== 'string') return field('network.method');
    if (typeof network.url !== 'string') return field('network.url');
    if (!nonnegativeNumber(network.durationMs)) return field('network.durationMs');
    if (network.status !== undefined && (!nonnegativeNumber(network.status) || !Number.isInteger(network.status) ||
      (network.status as number) > 599)) return field('network.status');
  }
}

/** Validate a decoded v1 event; extra properties remain allowed for compatible clients. */
export function isEventRecord(value: unknown): value is ErrorEventRecord {
  try { return eventIssue(value, 'event') === undefined; } catch { return false; }
}

/** Validate a decoded v1 batch before storage. Issues identify fields without echoing values. */
export function validateEventBatch(value: unknown): EventBatchValidation {
  try {
    if (!plainRecord(value)) return { ok: false, issue: { path: '$', code: 'invalid_type' } };
    if (value.schemaVersion !== SCHEMA_VERSION) return { ok: false, issue: { path: 'schemaVersion', code: 'unsupported_version' } };
    if (!Array.isArray(value.events)) return { ok: false, issue: { path: 'events', code: 'invalid_type' } };
    if (value.events.length > maxEvents) return { ok: false, issue: { path: 'events', code: 'too_many_events' } };
    for (const [index, event] of value.events.entries()) {
      const issue = eventIssue(event, `events[${index}]`);
      if (issue) return { ok: false, issue };
    }
    return { ok: true, value: value as unknown as EventBatch };
  } catch {
    return { ok: false, issue: { path: '$', code: 'invalid_value' } };
  }
}

export interface EventFilter {
  project?: string;
  environment?: string;
  type?: EventType;
  query?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}
export interface EventPage { events: ErrorEventRecord[]; nextCursor?: string }
export interface EventDataSource {
  listEvents(filter: EventFilter, signal?: AbortSignal): Promise<EventPage>;
  getEvent(project: string, eventId: string, signal?: AbortSignal): Promise<ErrorEventRecord | null>;
}

export const EVENT_LABELS: Record<EventType, string> = {
  javascript: 'JavaScript', promise: 'Promise', react: 'React', console: 'Console',
  http: 'HTTP error', network: 'Network failure', resource: 'Resource failure', manual: 'Manual',
};

const eventTypes = new Set(Object.keys(EVENT_LABELS));

/** Check the wire identifier before using an unknown value as an EventType. */
export function isEventType(value: unknown): value is EventType {
  return typeof value === 'string' && eventTypes.has(value);
}

export { isPrivateDiagnosticKey, redactDiagnosticText, redactDiagnosticUrl, redactEventRecord, redactLocalDiagnosticPaths } from './privacy.js';
