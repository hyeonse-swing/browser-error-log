import { isBreadcrumbTrail, type Breadcrumb, type ErrorEventRecord } from './index.js';

const PRIVATE_FIELDS = /(?:password|passwd|token|secret|authorization|cookie|session|api.?key|credential|bearer|private.?key|email|phone|mobile|full.?name|first.?name|last.?name|street.?address|postal.?code|date.?of.?birth|resident.?number|(?:user|member|customer|account|profile|order|payment|invoice|booking|reservation|subscription|ticket|device)(?:.?id|.?number|.?name|.?no)$)/i;
const KEYED_VALUE = /((?:^|[^\p{L}\p{N}_])["']?(?:password|passwd|(?:access|refresh|auth|csrf|id)?[_-]?token|secret|api[_-]?key|authorization|(?:set[_-]?)?cookie|session(?:[_-]?id)?|credential|private[_-]?key|e-?mail|phone(?:[_-]?number)?|mobile(?:[_-]?number)?|(?:first|last|full)[_-]?name|(?:street[_-]?)?address|date[_-]?of[_-]?birth|(?:user|member|customer|account|profile|order|payment|invoice|reservation|booking|subscription|ticket|device)[_ -]?(?:id|number|no))["']?\s*(?:[:=]\s*|\s+))(?:"[^"\r\n]*"|'[^'\r\n]*'|(?!\[)[^\s<>"',;()\[\]{}]+)/giu;
const PRIVATE_ROUTE = /^(?:users?|members?|customers?|accounts?|profiles?|orders?|payments?|invoices?|reservations?|bookings?|subscriptions?|tickets?|sessions?|devices?|tokens?|invites?|reset-password)$/i;
const IDENTIFIER = /^(?:\d+|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}|(?:user|member|customer|account|order|payment|invoice|booking|device|token|session|usr|cust|ord)[_-][\w-]+|(?=[a-z\d_-]{24,}$)(?=.*\d)[a-z\d_-]+)$/i;
const EMAIL = /[a-z0-9._%+-]+(?:@|%40)[a-z0-9.-]+(?:\.|%2e)[a-z]{2,}/gi;
const PHONE = /(^|[^\p{L}\p{N}])(?:\+\d{1,3}[ .-]?(?:\(?\d{1,4}\)?[ .-]?){2,4}|(?:\(\d{2,4}\)|\d{2,4})[ .-]\d{3,4}[ .-]\d{4}|0(?:1[016789]\d{7,8}|2\d{7,8}))(?![\p{L}\p{N}])/gu;

export function isPrivateDiagnosticKey(key: string): boolean {
  return /^(?:__proto__|constructor|prototype|user|member|customer|account|profile|order|address|name|ip)$/i.test(key) || PRIVATE_FIELDS.test(key);
}

function redactValues(value: string): string {
  return value
    .replace(/\b(?:Authorization\s*[:=]\s*)?(Bearer|Basic)[ \t]+[\w.~+/=-]+/gi, '$1 [REDACTED]')
    .replace(KEYED_VALUE, '$1[REDACTED]')
    .replace(/\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+\b/g, '[REDACTED]')
    .replace(EMAIL, '[REDACTED_EMAIL]')
    .replace(PHONE, '$1[REDACTED_PHONE]');
}

function decoded(segment: string): string {
  try { return decodeURIComponent(segment); } catch { return segment; }
}

function redactPath(path: string): string {
  let privateSegment = false;
  return path.split('/').map(segment => {
    const core = segment.split(';', 1)[0];
    const location = /:\d+:\d+$/.exec(core)?.[0] ?? '';
    const pathPart = location ? core.slice(0, -location.length) : core;
    const value = decoded(decoded(pathPart));
    const hidden = Boolean(value) && !/^:[a-z][\w-]*$/i.test(value) &&
      (privateSegment || IDENTIFIER.test(value) || /[@/?#;\\]/.test(value) || redactValues(value) !== value);
    privateSegment = PRIVATE_ROUTE.test(value);
    return hidden ? ':id' + location : core;
  }).join('/');
}

/** Strip URL credentials, queries, fragments and recognizable private path segments. */
export function redactDiagnosticUrl(input: string, base?: string): string {
  const value = input.trim();
  if (/^(?:\[(?:unsupported|invalid) URL\]|\[LOCAL_PATH\])$/.test(value)) return value;
  if (/^file:|^[a-z]:[\\/]|^\/(?:Users|home|private\/(?:tmp|var)|var\/folders|Volumes)\//i.test(value)) return '[LOCAL_PATH]';
  const absolute = /^https?:\/\//i.test(value);
  const relativeOrigin = value.startsWith('//');
  if (!absolute && /^[a-z][a-z\d+.-]*:/i.test(value)) return '[unsupported URL]';
  if (absolute || relativeOrigin || base) {
    try {
      const url = new URL(relativeOrigin && !base ? 'https:' + value : value, base);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '[unsupported URL]';
      const origin = url.origin;
      return (relativeOrigin && !base ? origin.slice(6) : origin) + redactPath(url.pathname);
    } catch {
      if (absolute || relativeOrigin) return '[invalid URL]';
    }
  }
  return redactPath(value.split(/[?#]/, 1)[0]);
}

/** Remove local machine paths while leaving browser source URLs available for SDK attribution. */
export function redactLocalDiagnosticPaths(input: string): string {
  return input.replace(/(?:file:\/\/|(?:^|[\s("'=])(?:[a-z]:[\\/]|\/(?:Users|home|private\/(?:tmp|var)|var\/folders|Volumes)\/))[^\s<>"'()[\]]+/gim,
    match => (/^\s|^[(="' ]/.test(match) ? match[0] : '') + '[LOCAL_PATH]');
}

/** Redact known secret and identity formats found in diagnostic text. */
export function redactDiagnosticText(input: string, limit: number, cleanUrl = redactDiagnosticUrl,
  replaceUrls = true): string {
  let value = input;
  if (replaceUrls) {
    value = redactLocalDiagnosticPaths(value);
    value = value.replace(/https?:\/\/(?:\[[a-f0-9:]+\])?[^\s<>"'()[\]]+/gi, match => cleanUrl(match));
    value = value.replace(/(^|[\s"'(\[=])((?:\/{1,2}|\.{1,2}\/)[^\s<>"'()[\]]+|[a-z][\w.-]*(?:\/[^\s<>"'()[\]?#]+)*(?:\?[a-z0-9_.-]+=[^\s<>"'()[\]]+|#[^\s<>"'()[\]]+)|\?[a-z0-9_.-]+=[^\s<>"'()[\]]+)/gi,
      (_match, prefix: string, path: string) => {
        const punctuation = /[.,;!]+$/.exec(path)?.[0] ?? '';
        const core = path.slice(0, path.length - punctuation.length);
        return prefix + (core.startsWith('?') ? '[redacted query]' : cleanUrl(core)) + punctuation;
      });
  }
  return redactValues(value).slice(0, limit);
}

function redactFields(fields: ErrorEventRecord['context'], maxKeys: number, maxValue: number) {
  const output: NonNullable<ErrorEventRecord['context']> = {};
  if (!fields) return undefined;
  for (const [key, value] of Object.entries(fields)) {
    if (isPrivateDiagnosticKey(key)) continue;
    const safeKey = redactDiagnosticText(key, 80);
    if (isPrivateDiagnosticKey(safeKey)) continue;
    output[safeKey] = typeof value === 'string' ? redactDiagnosticText(value, maxValue) : value;
    if (Object.keys(output).length >= maxKeys) break;
  }
  return Object.keys(output).length ? output : undefined;
}

function sharingContext(context: ErrorEventRecord['context']) {
  const output: NonNullable<ErrorEventRecord['context']> = {};
  for (const field of ['filename', 'resourceUrl'] as const) {
    const value = context?.[field];
    if (typeof value === 'string' && /^(?:https?:\/\/|\/(?!\/))/.test(value)) {
      output[field] = redactDiagnosticUrl(value).slice(0, 500);
    }
  }
  for (const field of ['lineno', 'colno'] as const) {
    const value = context?.[field];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) output[field] = value;
  }
  const resourceTag = context?.resourceTag;
  if (resourceTag === 'script' || resourceTag === 'link' || resourceTag === 'img') output.resourceTag = resourceTag;
  return Object.keys(output).length ? output : undefined;
}

function sharingStack(stack: string | undefined): string | undefined {
  if (!stack) return undefined;
  const frames = [];
  for (const line of stack.split('\n').slice(0, 40)) {
    if (!/^\s*at\s|^[^@\n]*@https?:\/\//.test(line)) continue;
    const frame = /(https?:\/\/[^\s()]+):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!frame || /[?#]/.test(frame[1]) || frame[2].length > 8 || frame[3].length > 8) continue;
    const url = redactDiagnosticUrl(frame[1]);
    if (!/^https?:\/\//.test(url)) continue;
    frames.push(`    at ${url.slice(0, 1024)}:${frame[2]}:${frame[3]}`);
  }
  return frames.length ? frames.join('\n').slice(0, 4096) : undefined;
}

/** Copy known v1 fields, applying privacy filtering after validation. Sharing omits detailed diagnostics. */
export function redactEventRecord(event: ErrorEventRecord, sharing = false): ErrorEventRecord {
  const context = sharing ? sharingContext(event.context) : redactFields(event.context, 12, 500);
  const stack = sharing ? sharingStack(event.stack) :
    event.stack === undefined ? undefined : redactDiagnosticText(event.stack, 4096);
  const componentStack = sharing ? sharingStack(event.componentStack) :
    event.componentStack === undefined ? undefined : redactDiagnosticText(event.componentStack, 2048);
  const breadcrumbs: Breadcrumb[] = (event.breadcrumbs ?? []).map(crumb => {
    const data = sharing ? undefined : redactFields(crumb.data, 6, 200);
    return {
      occurredAt: crumb.occurredAt,
      category: redactDiagnosticText(crumb.category, 40),
      message: redactDiagnosticText(crumb.message, 256),
      ...(data ? { data } : {}),
    };
  });
  while (breadcrumbs.length && !isBreadcrumbTrail(breadcrumbs as unknown)) breadcrumbs.shift();
  return {
    schemaVersion: event.schemaVersion,
    project: event.project,
    eventId: event.eventId,
    environment: event.environment,
    release: event.release,
    sdkVersion: event.sdkVersion,
    occurredAt: event.occurredAt,
    ...(event.receivedAt !== undefined ? { receivedAt: event.receivedAt } : {}),
    viewId: event.viewId,
    sequence: event.sequence,
    elapsedMs: event.elapsedMs,
    runtime: event.runtime,
    type: event.type,
    message: redactDiagnosticText(event.message, 1024),
    page: redactDiagnosticUrl(event.page).slice(0, 1024),
    ...(event.name === undefined ? {} : { name: redactDiagnosticText(event.name, 100) }),
    ...(stack === undefined ? {} : { stack }),
    ...(componentStack === undefined ? {} : { componentStack }),
    ...(sharing || event.browser === undefined ? {} : { browser: redactDiagnosticText(event.browser, 300) }),
    ...(context ? { context } : {}),
    ...(breadcrumbs.length ? { breadcrumbs } : {}),
    ...(event.network === undefined ? {} : { network: {
      method: redactDiagnosticText(event.network.method, 16),
      url: redactDiagnosticUrl(event.network.url).slice(0, 1024),
      durationMs: event.network.durationMs,
      ...(event.network.status === undefined ? {} : { status: event.network.status }),
    } }),
  };
}
