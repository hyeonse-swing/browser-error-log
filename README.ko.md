# Browser Error Log

[English](README.md) | 한국어

[![npm version](https://img.shields.io/npm/v/@ihyeon%2Fbrowser-error-log.svg)](https://www.npmjs.com/package/@ihyeon/browser-error-log)

브라우저 오류를 직접 관리하는 인프라에 기록합니다. 프레임워크에 종속되지 않는 브라우저 SDK, React Error Boundary, 작은 자체 호스팅 수집기와 뷰어를 제공합니다. Node.js 24 프로세스 하나로 SQLite에 이벤트를 저장하고 뷰어를 제공할 수 있습니다. 데이터 위치, 보관 기간, 조회 권한은 운영자가 결정합니다. 공개 이벤트 타입과 전송 훅을 사용해 자체 백엔드에 연결할 수도 있습니다.

Browser Error Log는 단독으로 사용할 수 있으며, 다른 `@ihyeon` 패키지들과 함께 연계해 쓰는 구성은 [@ihyeon QA Suite 호환 허브](https://qa.hyeonse.dev/?lang=ko)에서 확인할 수 있습니다.

MIT 라이선스 패키지 3개를 `@ihyeon` 스코프로 각각 게시했습니다: [@ihyeon/browser-error-log](https://www.npmjs.com/package/@ihyeon/browser-error-log), [@ihyeon/browser-error-log-react](https://www.npmjs.com/package/@ihyeon/browser-error-log-react), [@ihyeon/browser-error-log-protocol](https://www.npmjs.com/package/@ihyeon/browser-error-log-protocol). 기존 이름의 공개 패키지도 유지됩니다. 이름 전환, 검증된 릴리스와 게시 워크플로는 [릴리스 가이드](docs/ko/releasing.md)를 참고하세요. 수집기와 뷰어는 각 사용자가 자신의 인프라에서 운영합니다. 영어·한국어 선택기는 이 저장소에서 빌드하는 뷰어·데모·설치 예제의 기능이며 SDK만 설치해도 앱에 해당 UI가 추가되지는 않습니다.

## 영구 저장으로 시작하기

Node.js 24.22.1 또는 그 이후의 24.x 패치 버전과 npm을 사용합니다. nvm을 쓴다면 복제한 저장소에서 `npm ci` 전에 `nvm install`과 `nvm use`를 실행해 [`.nvmrc`](.nvmrc)의 버전을 선택하세요.

```sh
git clone https://github.com/hyeonse-swing/browser-error-log.git
cd browser-error-log
npm ci
npm run micro
```

[뷰어](http://127.0.0.1:4319/)와 [연결 예제](http://127.0.0.1:4319/install.html)를 엽니다. 언어 선택의 기본값은 영어이며 브라우저 저장소를 사용할 수 있으면 선택한 언어를 기억합니다. 수집기는 `POST http://127.0.0.1:4319/api/events`를 받고 `.data/micro-server/events.sqlite`에 저장합니다. 예제 오류를 전송한 뒤 뷰어를 새로고침하고 `my-web`을 선택하세요. **이벤트 타임라인**의 **검색**에 복사한 `{"project":"my-web","eventId":"..."}` 참조를 붙여 넣으면 선택한 기간보다 오래된 저장 기록도 정확히 조회할 수 있습니다. 기본 서버는 로컬 컴퓨터에서만 접근할 수 있습니다. 첫 빌드 후에는 같은 데이터 디렉터리를 사용해 `npm run start:micro`로 다시 시작합니다.

자체 호스팅 **이벤트 타임라인**에서 기록을 선택하고 **오류 참조 복사**를 누르면 프로젝트와 이벤트 ID만 전달할 수 있습니다. 클립보드 접근이 거부되면 상세에 표시된 참조를 선택해 복사하세요. **JSON 복사**는 전체 이벤트가 필요할 때 사용합니다.

SQLite 기본값은 서버 수신 시점부터 7일, 이벤트 10,000건, DB 본체 64 MiB입니다. 저널 파일과 백업에는 별도 공간이 필요합니다. JSONL, 외부 HTTPS 연결, 용량 설정은 [자체 호스팅 가이드](docs/ko/micro-server.md)에 있습니다.

## 다른 앱 연결하기

대상 웹앱에서 SDK를 설치합니다.

```sh
npm install @ihyeon/browser-error-log
```

기존 React 18/19 앱에는 브라우저 SDK와 선택적 React 어댑터를 설치합니다.

```sh
npm install @ihyeon/browser-error-log @ihyeon/browser-error-log-react
```

일반적인 앱 연결에는 `@ihyeon/browser-error-log`만 설치하면 됩니다. SDK와 수집기가 공유하는 이벤트 타입·상수 패키지인 `@ihyeon/browser-error-log-protocol`은 자동으로 설치됩니다. protocol 자체는 오류를 수집하거나 서버를 실행하지 않습니다. React Error Boundary가 필요할 때만 `@ihyeon/browser-error-log-react`를 추가하세요. 소스 체크아웃의 로컬 tarball 경로도 [SDK 가이드](docs/ko/personal-sdk.md)에 설명합니다.

앱 주소가 `http://localhost:5173`이라면 정확한 브라우저 Origin을 허용해 수집기를 시작합니다.

```sh
MICRO_PROJECTS=my-web MICRO_ALLOWED_ORIGINS=http://localhost:5173 npm run start:micro
```

앱의 브라우저 진입점에서 한 번 초기화합니다.

```ts
import { init } from '@ihyeon/browser-error-log';

export const errorLog = init({
  project: 'my-web',
  environment: 'development',
  release: 'local-example',
  endpoint: 'http://127.0.0.1:4319/api/events',
});

errorLog.captureException(new Error('Connection check'));
await errorLog.flush();
```

뷰어의 `my-web` 프로젝트에 이벤트가 표시됩니다. `captureException()`은 SDK 큐에 수락한 이벤트 ID를 반환하며, 실제 수집기 수신은 별도로 확인합니다. 기본 `standard` 모드는 전역 JavaScript 예외, 처리되지 않은 Promise, fetch/XHR 연결 실패와 HTTP 5xx를 수집합니다. `preset:'minimal'`은 자동 계측과 스택 없이 수동 기록을 사용하고, `preset:'detailed'`은 console·리소스·이동·네트워크 작업 기록·연결 원인을 추가합니다. 개별 수집 옵션으로 모드를 조정할 수 있습니다. React 렌더링 오류는 [`ErrorBoundary`](docs/ko/personal-sdk.md#react와-ssr)를 사용할 수 있습니다. 전체 선택표와 전송·양 조절은 [SDK 가이드](docs/ko/personal-sdk.md#수집-모드-선택)를 참고하세요.

모드별 CPU·메모리·전송량은 [12회 반복 실측 보고서](docs/preset-performance-2026-11-17.ko.md)에 정리했습니다. 같은 수동 오류를 기록한 비교와 자동 수집 범위가 다른 비교를 나누고 원시 측정값·재실행 방법을 함께 제공합니다.

## 릴리스별 로컬 소스맵

설치 없이 확인하려면 공개 뷰어에서 **JSON 불러오기**로 오류 기록을 여세요. 두 릴리스 예제의 압축을 풀고 `events.json`을 연 다음, **로컬 소스맵**에서 A와 B 각각의 `manifest.json`과 `assets/app.js.map`을 등록하세요. 선택한 파일은 현재 탭에서만 읽습니다. [공개 뷰어](https://hyeonse-swing.github.io/browser-error-log/) · [두 릴리스 예제 ZIP](https://hyeonse-swing.github.io/browser-error-log/source-map-example.zip)

앱 SDK에 빌드마다 고유한 `release`를 지정하고, 빌드에 사용한 JS와 일반 v3 `.map`을 보관하세요. 이 저장소의 뷰어에서 원본 위치를 확인할 수 있습니다. 저장소 루트에서 `npm ci` 후 배포한 청크마다 명세 하나를 만듭니다.

```sh
npm run source-map:prepare -- --project my-web --environment production \
  --release build-42 --url https://cdn.example.com/assets/app.js \
  --bundle dist/assets/app.js --map dist/assets/app.js.map --out build-42.app.manifest.json
```

1. `npm run dev`로 뷰어를 열고 **로컬 소스맵**에서 명세와 같은 빌드의 `.map`을 선택한 뒤 **맵 등록**을 누르세요. 앱에서 수집한 프로젝트·환경·릴리스와 배포된 JS의 전체 URL이 일치해야 합니다. 파일 선택과 SHA-256 검사는 현재 탭에서 수행됩니다. HTTPS 또는 localhost에서 사용하세요.
2. **이벤트 타임라인** 또는 **오류 대시보드**의 상세를 열면 **원본 위치**에서 압축 파일의 줄·열과 연결된 원본 파일·줄·열을 함께 볼 수 있습니다. 화면의 좌표는 1부터 시작합니다. 맵은 원본 토큰의 시작 위치를 반환하므로 인접한 두 압축 열이 같은 원본 위치를 가리킬 수 있습니다.
3. 다른 릴리스도 같은 방식으로 등록하세요. 같은 키에 다른 빌드 자료가 등록되면 해당 키의 매핑을 중단합니다. 충돌한 항목을 제거하고 의도한 빌드를 다시 등록하세요. 새로고침하면 다시 파일을 선택해야 합니다. 맵과 원본 소스는 업로드하거나 이벤트 JSON에 추가하지 않습니다.

맵 하나는 최대 8 MiB이고 탭 하나에 최대 32개, 합계 32 MiB까지 등록할 수 있습니다. 큰 번들이라면 조사할 오류에 나온 청크부터 등록하세요.

**두 릴리스로 연습하기.** 아래 명령은 새 디렉터리에 예제 파일을 만듭니다. 이미 생성했다면 뷰어만 실행하세요. 대시보드에서 생성된 `events.json`을 가져오고 `A/manifest.json`과 `A/assets/app.js.map`을 등록하세요. B도 같은 방식으로 등록하면 두 합성 오류가 각각 `release-a.ts:2:3`, `release-b.ts:7:3`으로 연결됩니다.

```sh
node examples/source-maps/build-fixture.mjs --output-dir output/source-map-example
npm run dev
```

이벤트에는 실행된 JS의 해시가 없습니다. 같은 배포 주소에서 빌드를 바꾸면 릴리스 ID도 바꾸세요. 맵이 없거나 스택의 파일·줄·열을 신뢰할 수 없으면 미매핑 사유를 표시합니다. SDK 0.2.20이 정리한 쿼리 포함 JS 오류는 보존된 좌표로 해석합니다. JavaScript 스택과 React 컴포넌트 스택에서 번들 URL·줄·열이 있는 프레임을 각각 매핑합니다. 이름만 있는 React 프레임에는 보고된 이름을 표시합니다. 원시 쿼리·프래그먼트가 남은 모호한 프레임은 미매핑으로 표시합니다. 맵에 있는 원격 URL을 열거나 중간 맵을 따라가지 않습니다. [소스맵 좌표 규격](https://tc39.es/ecma426/#sec-terms-and-definitions)

### CI에서 등록하고 오류의 원본 코드 열기

자체 호스팅 SQLite 수집기에서는 앱을 배포할 때 CI가 릴리스별 맵을 등록할 수 있습니다. 타임라인과 대시보드에서 수집된 오류를 열면 해당 맵을 자동으로 조회합니다. 맵에 `sourcesContent`가 있으면 JavaScript 또는 React 프레임의 **원본 코드 보기**를 눌러 해당 줄과 강조된 열을 확인하세요. 소스 내용이 없는 맵도 원본 좌표를 제공합니다. JSON 가져오기는 기존처럼 탭에서 직접 등록한 맵을 사용합니다. [수집기 설정·GitHub Actions·CLI 사용법](docs/source-map-ci.md)

## AI와 함께 적용하기

[통합 스킬](skills/browser-error-log/SKILL.md)을 기존 코딩 에이전트에서 사용할 수 있습니다. 세 npm 패키지의 `ai/`에 스킬·독립 참조·0.2.13 실측 보고서·원시 결과·재실행 스크립트를 함께 제공합니다. [AI 가이드](docs/ai.md)에서 프로젝트 내 복사 방법과 버전 확인 절차를 확인하세요.

## 얻을 수 있는 것

- **데이터 경로 소유:** SQLite 수집기, 회전 JSONL 로그, 자체 백엔드 중 선택하고 보관·접근·백업·삭제 정책을 직접 정합니다.
- **오류 맥락 확인:** 프로젝트·환경·종류·기간으로 필터링하고 메시지·릴리스·페이지를 검색하며 스택·네트워크 상태를 확인합니다. 제한된 JSON 스냅샷을 내보내 오프라인에서 분석할 수 있습니다. 차트는 수집된 이벤트 건수이며 사용자 수나 전체 요청 대비 오류율이 아닙니다.
- **유연한 연결:** 기본 endpoint 또는 `transport(batch, { signal })`을 사용합니다. 공개 이벤트와 뷰어 데이터 소스 타입으로 자체 백엔드를 구현할 수 있습니다.
- **제한된 보고 작업:** 큐·배치·시간 제한·재시도가 유한하며 전달은 최선형입니다. 진단 작업이 앱 오류를 대체하지 않도록 설계했습니다.

SDK와 예제 수집기는 URL 자격 증명·쿼리·프래그먼트, 흔한 경로 식별자와 민감한 문구를 가립니다. `contextAllowlist`로 필요한 스칼라 진단 필드만 남기고 `captureBrowser: false`로 사용자 에이전트를 끌 수 있습니다. 앱별로 `sanitizeUrl`에 라우트 템플릿을 적용하고 `beforeSend`로 수집 내용을 점검하세요. 자동 정제에서 놓치는 정보가 있을 수 있습니다. 뷰어 복사와 다운로드는 필요한 정보만 남기고 v1 이벤트 참조를 유지합니다. 요청·응답 본문, 쿠키, 폼 값, DOM 스냅샷, 세션 리플레이는 수집에서 제외합니다. 알림과 네이티브 크래시, 전달 보장은 제공 범위 밖입니다. [보안과 보관 안내](SECURITY.md)에서 적용 범위를 확인할 수 있습니다.

인프라는 포함되지 않습니다. 호스팅, 서버, 데이터베이스, 스토리지, 대역폭, 도메인, 백업 및 제3자 서비스는 각 운영자가 선택하고 비용을 부담합니다. 요금은 해당 제공업체가 이 프로젝트 및 유지관리자와 독립적으로 청구합니다.

## 다른 실행 경로

`npm run dev`는 `http://127.0.0.1:4317/`에서 메모리 전용 로컬 데모를 실행합니다. 샘플 기록은 합성 데이터이며 수집 기록은 재시작하면 사라집니다. 뷰어·데모·설치 예제의 언어 선택은 영어가 기본이고 브라우저 저장소를 사용할 수 있으면 선택을 기억합니다. `npm run collector`는 4318 포트의 별도 메모리 수집기입니다. 파일에 남기려면 `npm run micro`를 사용하세요. 자세한 내용은 [v1 연동 계약](docs/ko/integration.md), [자체 백엔드 계약](docs/ko/server-request.md), [로드맵](docs/ko/expansion-roadmap.md)에 있습니다.

| 경로 | 역할 |
| --- | --- |
| `packages/browser` | 프레임워크 독립 브라우저 SDK |
| `packages/react` | React Error Boundary 어댑터 |
| `packages/protocol` | v1 이벤트·조회 타입 |
| `apps/viewer` | 대시보드, 타임라인, 상세, JSON 입출력 |
| `apps/demo`, `apps/local-collector` | 메모리 전용 로컬 개발 예제 |
| `examples/micro-server` | 파일 기반 SQLite 또는 JSONL 수집기 |

코드와 빌드 예제는 `npm run check`, `npm run check:package`, `npm run check:micro`로 검증합니다. 실제 Chromium·WebKit 전송 검사는 테스트 브라우저를 한 번 설치한 뒤 실행합니다.

```sh
npx playwright install --with-deps chromium firefox webkit
npm run check:browser
```

브라우저 검사는 런타임 오류, 처리되지 않은 Promise 거부, HTTP 요청 실패를 빌드된 SDK로 수집해 임시 로컬 수집기에 전달합니다. `main` 대상 PR에서는 [Verify changes](https://github.com/hyeonse-swing/browser-error-log/actions/workflows/ci.yml)가 이 검사들을 실행합니다. 자동 patch·수동 minor/major 릴리스와 GitHub 릴리스 노트는 [릴리스 가이드](docs/ko/releasing.md)에 있습니다. 외부 TLS, 특정 배포 환경, 실제 기기 동작은 해당 환경에서 별도 확인해야 합니다.
