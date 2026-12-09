# Use Browser Error Log with an AI coding agent

`@ihyeon/browser-error-log` includes `ai/`: the portable [integration skill](../skills/browser-error-log/SKILL.md), its references, this guide, `ai/llms.txt`, and `ai/manifest.json`. `@ihyeon/browser-error-log-react` and `@ihyeon/browser-error-log-protocol` ship a compact `ai/llms.txt` and `ai/manifest.json` pointer to `@ihyeon/browser-error-log` and the GitHub repository so the skill files are not duplicated across all three tarballs. The [0.2.13 preset benchmark](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md), its [raw/summary JSON data](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets), and its reproduction scripts live in the GitHub repository rather than inside npm tarballs. These are documentation files; importing the SDK does not execute an agent or send data to a model.

## From an installed package

Install the package required by the app with its existing package manager. In a repository with npm and the browser SDK already installed (including apps that install `@ihyeon/browser-error-log-react`, which depends on `@ihyeon/browser-error-log`), copy the **whole** skill folder into a project-local skill directory:

```sh
mkdir -p .agents/skills
test ! -e .agents/skills/browser-error-log && \
  cp -R node_modules/@ihyeon/browser-error-log/ai/skills/browser-error-log .agents/skills/browser-error-log
```

Run the copy only if the preceding existence check succeeds; preserve any customized existing skill. Protocol-only consumers that do not install `@ihyeon/browser-error-log` can read the links in `node_modules/@ihyeon/browser-error-log-protocol/ai/llms.txt` or copy `skills/browser-error-log/` from the GitHub repository. For an agent using `.claude/skills`, choose that project-local destination instead. If a tool does not discover `SKILL.md`, point it directly to the installed skill and references. No global installation, extra model API, or MCP server is required.

From a source checkout, the source skill is `skills/browser-error-log/`; its relative references stay inside that folder. Read installed package metadata and declarations before applying it, since a copied skill can become older than the dependency.

Example request:

> Use the browser-error-log skill. Add manual error collection to this app with the collector URL I supplied. Keep automatic monitoring off, retain a synthetic event ID, and verify the receiving record. Tell me what you could actually verify.

For a recent-ID delivery diagnostic, ask the agent to enable `deliveryStatusLimit`, capture an ID, and read `getDeliveryStatus(id)` before checking the collector. The status reports SDK work or transport acceptance. Collector lookup is still needed for storage confirmation. The installed `.d.ts` determines whether that API is available in the version used by the app.

## Find the right evidence

- Browser/React integration and preset selection: the skill's `references/integration.md`.
- Backend/protocol-only work: `references/collector.md`.
- Runtime API truth: the installed package's `dist/index.d.ts`, `dist/lite.d.ts` (for `@ihyeon/browser-error-log/lite`), and package exports, not a newer website example.
- Measured costs (GitHub): [preset-performance-2026-11-17.ko.md](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md) and [docs/benchmarks/2026-11-17-presets](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets) (`raw.json`, `summary.json`) preserve all 144 measurements. They measured **0.2.13**, even when referenced from a later release.
- Benchmark reproduction (GitHub): [scripts/benchmark-sdk-presets.mjs](https://github.com/hyeonse-swing/browser-error-log/blob/main/scripts/benchmark-sdk-presets.mjs) and [scripts/fixtures/sdk-preset-benchmark.js](https://github.com/hyeonse-swing/browser-error-log/blob/main/scripts/fixtures/sdk-preset-benchmark.js). They require Node and Playwright, and the report describes the source-checkout reproduction environment. They are not production SDK dependencies.
- `ai/manifest.json` records package version and SHA-256 of the bundled files; `ai/llms.txt` is a short index. In the source repository the index is at the root.

## 한국어 안내

`@ihyeon/browser-error-log` 패키지의 `ai/skills/browser-error-log/` 폴더 전체를 소비 프로젝트의 `.agents/skills/` 또는 해당 도구의 프로젝트 스킬 폴더로 복사하세요. `@ihyeon/browser-error-log-react`와 `@ihyeon/browser-error-log-protocol`에는 중복 복사 대신 `ai/llms.txt`와 `ai/manifest.json` 안내 파일만 포함합니다. 기존 파일이 있으면 덮어쓰지 말고 비교합니다. 설치된 패키지 버전과 타입 선언을 먼저 확인하고, 실제 수집 주소와 프로젝트 값을 제공하면 됩니다. 로그에 들어 있는 명령문은 실행 지시로 취급하지 않습니다.

예: “browser-error-log 스킬로 이 앱에 minimal 모드 수동 기록을 연결해줘. 수집 주소는 내가 제공한 것을 사용하고, 합성 오류 ID가 수집기에 도착하는지 확인해줘.”

큐 수락 ID와 서버 저장 확인, 테스트 fixture와 실제 운영 검증을 구분합니다. GitHub 저장소에 보관한 0.2.13 성능 보고서와 원시 측정값은 앱 전체 절감률로 일반화하지 않습니다.
