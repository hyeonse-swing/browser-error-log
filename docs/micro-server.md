# Self-host the micro server

English | [한국어](ko/micro-server.md)

The micro server is a single-process Node.js 24 example that receives SDK events and writes to a disk you control. SQLite mode serves the included viewer and query API. JSONL mode keeps bounded rotating logs for later offline analysis. The server uses Node built-ins at runtime; no managed database or queue is bundled.

Use Node.js 24.22.1 or a later 24.x patch release, which includes the [October 2026 security fixes](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases). With nvm, run `nvm install` and `nvm use` from the repository root to select the version in `.nvmrc`.

## Storage modes

| Mode | Current behavior | Default limits |
| --- | --- | --- |
| `sqlite` (default) | Durable SQLite file, viewer, list and detail APIs | Seven days from receipt, 10,000 events, 64 MiB main DB file |
| `jsonl` | One event per line in rotating files; no online queries or viewer | 8 MiB per file, three files including current |

Both modes need a persistent data directory to survive restarts. SQLite's 64 MiB limit applies to the main database file; rollback journal, OS files, backups, and proxy logs require additional disk. JSONL rotation discards the oldest files. Retries can leave duplicate lines in JSONL; export deduplicates by `(project, eventId)`.

If you lower the JSONL file size or file count limits, startup rejects existing logs that exceed the new limits instead of deleting acknowledged records. Stop the collector and archive the existing logs outside its data directory, or restore the previous limits, before restarting. An incomplete final line in the active file is still discarded during recovery.

## Run locally

From the repository root:

```sh
npm ci
npm run micro
```

Open `http://127.0.0.1:4319/` for the viewer and `/install.html` for a send-event example. The ingest endpoint is `http://127.0.0.1:4319/api/events`; SQLite is stored at `.data/micro-server/events.sqlite`. Send the example event and refresh the `my-web` project. On later runs, use `npm run start:micro`. Node 24 may print an experimental warning for its built-in SQLite API.

The default listener is `127.0.0.1` and is available only on your machine. For another local app at `http://localhost:5173`, set its project and exact browser origin:

```sh
MICRO_PROJECTS=my-web \
MICRO_ALLOWED_ORIGINS=http://localhost:5173 \
npm run start:micro
```

Then follow the [SDK installation guide](personal-sdk.md) and set `endpoint: 'http://127.0.0.1:4319/api/events'`. Origin comparison includes scheme, host, and port; `localhost` differs from `127.0.0.1`. Multiple project IDs and origins can be comma-separated. Project IDs use 1 to 64 ASCII letters, digits, `.`, `_`, or `-`, starting with a letter or digit. Origin and project are not authentication credentials.

## Offline export from SQLite or JSONL

Build once with `npm run build:micro`. Stop the collector before exporting to take a consistent file snapshot. For the default SQLite store:

```sh
npm run export:logs -- .data/micro-server .data/exported-events.json
npm run dev
```

The SQLite export opens the existing `events.sqlite` read-only, does not create or prune the database, and selects the newest events by occurrence time, event ID, then project (descending). It never overwrites the destination. `partial: true` reflects the server's retention and event caps; the export cannot recover records already pruned. A missing database, invalid event, or oversized row stops the export before writing output.

For rotating JSONL logs, run:

```sh
MICRO_STORAGE=jsonl MICRO_DATA_DIR=.data/micro-logs npm run start:micro
```

The ingest endpoint and `/install.html` still work. `/` displays a log-mode notice; list and detail APIs return `501`. Current records are in `events.jsonl`, followed by `events.1.jsonl` and `events.2.jsonl`. SQLite's day-based retention does not apply. Stop the collector, then export:

```sh
npm run export:logs -- .data/micro-logs .data/exported-events.json
npm run dev
```

If a directory contains only one store, export detects it automatically. If both `events.sqlite` and JSONL files are present, choose one explicitly with `--storage=sqlite` or `--storage=jsonl` after the destination. The existing two-position JSONL command still works for JSONL-only directories.

In the local viewer, import `.data/exported-events.json` using its JSON import control. Both exports contain at most 10,000 events and 10 MiB of JSON, with input capped at 128 MiB and each event row capped at 128 KiB. SQLite exports also mark `partial: true`; JSONL exports retain that mark because older rotated records may already be gone. A truncated final JSONL line is reported and skipped; a corrupt line in the middle is an error. JSON import stays in the browser and does not write events back to the server.

## Expose the server

`npm run build:micro` creates `dist/micro-server/`, a standalone Node.js 24 runtime folder. Copy the whole folder to a host and run `node server.mjs` there. Put `MICRO_DATA_DIR` on a persistent disk outside the build directory. This is a single-process, single-disk design; do not point multiple replicas at the same data path.

For an existing host deployment, update the host's Node.js runtime to 24.22.1 or a later 24.x patch and restart the server process. For an existing container deployment, pull the updated base image, rebuild the micro-server image, and recreate the container. Keep the persistent data directory or Compose named volume attached during replacement; do not remove the volume. Updating the published SDK package does not update the server's Node.js runtime.

The [Compose example](../examples/micro-server/compose.yaml) uses Caddy for HTTPS and a named data volume. Configure DNS for your own domain and supply exact project and origin lists. For example, on a host with Docker Compose:

```sh
export MICRO_DOMAIN=errors.example.com
export MICRO_ALLOWED_ORIGINS=https://my-site.example.com
export MICRO_PROJECTS=my-web
read -r -s MICRO_VIEWER_PASSWORD
export MICRO_VIEWER_PASSWORD
docker compose -f examples/micro-server/compose.yaml up -d --build
```

The viewer's Basic-auth username is `viewer`. Set a password of at least 16 characters and manage it as a host secret; do not put it in SDK options or shared command output. Binding to `0.0.0.0` or declaring `MICRO_PUBLIC_URL` requires an HTTPS public origin, that password, explicit projects, and explicit allowed origins. A reverse proxy to a loopback listener is also public and needs the same controls. Ingest does not have a browser secret, so project and Origin checks do not prevent all forged public events. Restrict read access and review your exposure, retention, backup, and restore policies. External TLS and host load have not been validated by the local checks.

Infrastructure is not included. Hosting, servers, databases, storage, bandwidth, domains, backups, and third-party services are selected and paid for by each operator. Any charges are billed independently by their providers, not by this project or its maintainers. A host with ephemeral disk cannot preserve SQLite or JSONL files across replacement. No vendor price or free-tier promise is part of this guide.

## Limits and checks

| Variable | Default | Meaning |
| --- | --- | --- |
| `MICRO_STORAGE` | `sqlite` | Switch to `jsonl` for log-only mode |
| `MICRO_DATA_DIR` | `.data/micro-server` | Persistent data directory |
| `MICRO_PORT` | `4319` | Server port |
| `MICRO_RETENTION_DAYS` | `7` | SQLite receipt-time retention |
| `MICRO_MAX_EVENTS` | `10000` | SQLite event count cap |
| `MICRO_MAX_DB_MB` | `64` | SQLite main-file MiB cap |
| `MICRO_LOG_FILE_MB` | `8` | JSONL MiB per file |
| `MICRO_LOG_FILES` | `3` | JSONL files including current |
| `MICRO_REQUESTS_PER_MINUTE` | `120` | Process-wide request limit |

Ingest accepts at most 64 KiB and 100 events per request. In SQLite mode, a batch also cannot exceed `MICRO_MAX_EVENTS`. Excess request size or batch capacity returns `413`, rate limits return `429`, and storage failure returns `503`. The SDK's bounded retries can still end in data loss. `npm run check:micro` builds and tests SQLite persistence, read authentication, JSONL logging, and export. Test HTTPS, backups, restore, and operational load in the actual deployment.

### Redaction and retention

The collector applies redaction before storing v1 records and again when reading old SQLite rows. The export command and viewer downloads share minimized JSON by default. They keep event references and sanitized generated locations for offline source maps. They omit user-agents, arbitrary context, breadcrumb data, stack prose, and local file paths. To export the redacted diagnostic fields for private use, add `--include-diagnostics` to `export.mjs`. Check the file before sharing.

New data directories and event files use owner-only permissions on POSIX systems. Restrict access to existing directories, files and backups through your host or volume settings. Old SQLite and JSONL files can contain earlier records. Stop the collector before retiring the old store, and apply the same removal policy to backups and downloaded copies. JSONL uses file rotation. SQLite deletes records by its configured receipt-time retention and event count. Browser queues are opt-in and same-origin scripts can access them. Destroying the originating client removes its pending entries. For a retired installation, clear that site’s Browser Error Log queue keys from localStorage.
