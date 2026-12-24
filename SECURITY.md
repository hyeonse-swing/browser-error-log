# Security Policy

## Supported Versions

Security fixes are provided for the latest published `0.x` minor release of `@ihyeon/browser-error-log`, `@ihyeon/browser-error-log-react`, and `@ihyeon/browser-error-log-protocol`.

| Version | Supported |
| --- | --- |
| Latest published `0.x` minor | Yes |
| Older `0.x` minors and legacy unscoped packages | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately through GitHub Security Advisories:

- https://github.com/hyeonse-swing/browser-error-log/security/advisories/new

Do **not** open a public issue or pull request for undisclosed security vulnerabilities.

When reporting, please include:
- The affected package or component (SDK, React adapter, protocol, collector, or viewer) and version
- Clear reproduction steps or a minimal proof of concept
- Expected impact and any known mitigations

You can expect an initial acknowledgment within 7 days.

## Security Model & Telemetry

Browser Error Log is self-hosted and sends zero third-party telemetry:

- The browser SDK transmits events only to the collector endpoint or custom transport you configure.
- The included micro-server binds to `127.0.0.1` by default and persists records only to local storage you control.
- Local source map verification and resolution in the viewer run entirely in the browser tab without uploading maps or original source files.
- The SDK and collector apply format-based redaction. Use application route templates, a context allowlist, and non-personal project and event identifiers. Review error text and downloaded archives before sharing.
- The [public archive viewer](https://logs.hyeonse.dev/) accepts local files only. Its HTTP policy blocks network connections from scripts (`connect-src 'none'`), forms and framing. It sends no referrer and disables MIME sniffing, camera, microphone, geolocation and screen capture. The former GitHub Pages address only points to the viewer and serves synthetic examples. The self-hosted collector sets CSP with `frame-ancestors 'none'`, X-Frame-Options, Referrer-Policy, Permissions-Policy, and X-Content-Type-Options.
- Event-store retention does not extend to exported files, backups, the separate source map registry, or browser queues. See [redaction and retention](docs/micro-server.md#redaction-and-retention).
