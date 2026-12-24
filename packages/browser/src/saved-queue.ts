import { isEventRecord, redactEventRecord, type ErrorEventRecord } from '@ihyeon/browser-error-log-protocol';

export interface PersistentQueueOptions {
  /** Stable application or custom-transport key, scoped further by project, environment and endpoint. */
  key: string;
  /** Stored event limit, bounded by the client's memory queue limit. Defaults to 20. */
  maxEvents?: number;
  /** Lifetime in milliseconds. Defaults to one day, up to seven days. */
  maxAgeMs?: number;
}

const maxStorageBytes = 256 * 1024;
const day = 86_400_000;
type Entry = { event: ErrorEventRecord; savedAt: number };

function clamp(value: number | undefined, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.trunc(value))) : Math.min(fallback, max);
}

export function createSavedQueue(options: PersistentQueueOptions, memoryLimit: number,
  project: string, environment: string, endpoint: string | undefined, customTransport: boolean,
  applyPolicy: (event: ErrorEventRecord) => ErrorEventRecord = redactEventRecord) {
  if (typeof options.key !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(options.key)) {
    throw new Error('persistentQueue.key must contain 1–64 letters, digits, hyphens or underscores');
  }
  const url = endpoint ? new URL(endpoint) : undefined;
  if (url && (url.username || url.password || url.search || url.hash)) {
    throw new Error('persistentQueue requires an endpoint without credentials, a query, or a fragment');
  }
  const prefix = 'browser-error-log:v1:' + JSON.stringify([
    options.key, project, environment, url?.href ?? '', customTransport,
  ]) + ':';
  const maxEvents = clamp(options.maxEvents, 20, 1, memoryLimit);
  const maxAgeMs = clamp(options.maxAgeMs, day, 1000, 7 * day);
  let storage: Storage;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return undefined;
    storage = window.localStorage;
  } catch { return undefined; }

  function readQueue(rewrite = false) {
    const choices: { key: string; bytes: number; entry: Entry }[] = [];
    const keys = [];
    const now = Date.now();
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      const raw = storage.getItem(key);
      if (raw === null) continue;
      const bytes = (raw.length + key.length) * 2;
      try {
        if (bytes > maxStorageBytes) throw new Error('Queue entry exceeds its size limit');
        const entry: Entry | null = JSON.parse(raw);
        // A backward wall-clock adjustment cannot make a saved event expire.
        if (entry && Number.isFinite(entry.savedAt) && entry.savedAt >= 0 && now - entry.savedAt < maxAgeMs &&
          isEventRecord(entry.event) && entry.event.project === project && entry.event.environment === environment &&
          key === prefix + entry.event.eventId) {
          if (!rewrite) {
            choices.push({ key, bytes, entry });
            continue;
          }
          const sanitized = { savedAt: entry.savedAt, event: applyPolicy(entry.event) };
          const safeRaw = JSON.stringify(sanitized);
          const safeBytes = (safeRaw.length + key.length) * 2;
          if (safeBytes <= maxStorageBytes) {
            if (safeRaw !== raw) {
              try { storage.setItem(key, safeRaw); }
              catch { storage.removeItem(key); }
            }
            choices.push({ key, bytes: safeBytes, entry: sanitized });
            continue;
          }
        }
      } catch { /* skip unreadable browser storage */ }
      storage.removeItem(key);
    }
    choices.sort((a, b) => b.entry.savedAt - a.entry.savedAt ||
      b.entry.event.viewId.localeCompare(a.entry.event.viewId) ||
      b.entry.event.sequence - a.entry.event.sequence || b.key.localeCompare(a.key));
    const retained: ErrorEventRecord[] = [];
    let bytes = 0;
    for (const item of choices) {
      if (retained.length >= maxEvents || bytes + item.bytes > maxStorageBytes) storage.removeItem(item.key);
      else {
        retained.push(item.entry.event);
        bytes += item.bytes;
      }
    }
    return retained.reverse();
  }

  return {
    restore(): ErrorEventRecord[] {
      try { return readQueue(true); } catch { return []; }
    },
    save(event: ErrorEventRecord) {
      const key = prefix + event.eventId;
      const raw = JSON.stringify({ savedAt: Date.now(), event: applyPolicy(event) });
      if ((key.length + raw.length) * 2 > maxStorageBytes) return;
      try {
        readQueue();
        storage.setItem(key, raw);
        readQueue();
      } catch { /* keep the in-memory queue if browser storage is unavailable or full */ }
    },
    remove(eventIds: Iterable<string>) {
      try {
        for (const id of eventIds) storage.removeItem(prefix + id);
      } catch { /* the collector still deduplicates by project and event ID */ }
    },
  };
}
