# @ihyeon/browser-error-log

[English](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/browser/README.md) | 한국어

직접 관리하는 수집기에 연결하는 작은 브라우저 오류 SDK입니다. 자체 백엔드 또는 저장소에 포함된 SQLite·회전 JSONL 파일 기반 Node.js 수집기를 사용할 수 있습니다.

내보낸 JSON 파일을 [공개 뷰어](https://logs.hyeonse.dev/)에서 열거나 [두 릴리스 예제](https://logs.hyeonse.dev/source-map-example.zip)로 사용해 보세요. 뷰어는 JSON과 소스맵을 서버에 올리지 않고 현재 브라우저 탭에서 읽습니다.

## 사용 이유

- **이벤트 목적지를 직접 선택:** 내장 호스팅 endpoint나 별도 분석 목적지는 없습니다. `endpoint` 또는 사용자 지정 `transport`를 지정합니다.
- **작은 브라우저 의존성:** 런타임 프레임워크 의존성이 없고 ESM, CommonJS, TypeScript 선언을 제공합니다. 저장소는 뷰어·선택적 React 어댑터를 제외한 기본 SDK에 gzip 20 KiB 예산을 적용합니다.
- **전송 전 제어:** `beforeSend`로 이벤트를 수정·제외하고 `sanitizeUrl`로 경로 식별자를 제거하며 `shouldCaptureHttp`로 필요한 HTTP 응답을 선택합니다.
- **오류 맥락:** 기본 `standard` 모드는 JavaScript 예외, 미처리 Promise, fetch/XHR 실패, 수동 오류에 프로젝트·릴리스·페이지·발생 시각을 기록합니다.
- **옮길 수 있는 저장 방식:** SQLite 수집기와 실시간 뷰어, JSONL 로그와 로컬 내보내기, 또는 같은 버전 계약을 따르는 자체 백엔드를 선택합니다.

## 설치

```sh
npm install @ihyeon/browser-error-log
```

`@ihyeon/browser-error-log-protocol`은 npm 의존성으로 설치됩니다. 게시 패키지 대신 로컬 소스를 시험하려면 Node.js 24에서 `npm ci`와 `npm run check:package`를 실행하고 [SDK 가이드](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/ko/personal-sdk.md)에 따라 프로토콜·브라우저 tarball을 함께 설치하세요.

## 세 단계로 연결

1. 소스 체크아웃에서 앱의 정확한 Origin을 허용해 수집기를 시작합니다.

   ```sh
   MICRO_PROJECTS=my-web MICRO_ALLOWED_ORIGINS=http://localhost:5173 npm run micro
   ```

2. 앱의 브라우저 진입점에서 한 번 초기화합니다.

   ```ts
   import { init } from '@ihyeon/browser-error-log';

   export const errorLog = init({
     project: 'my-web',
     endpoint: 'http://127.0.0.1:4319/api/events',
     environment: 'development',
     release: 'my-release',
   });
   ```

   이벤트를 기록할 때 `environment`·`release`를 생략하거나 SDK 정제·길이 제한 후 빈 값 또는 공백만 남으면 각각 `development`·`unknown`을 사용합니다. 비어 있지 않은 정제 결과는 그대로 기록합니다.

3. 진단 오류를 보내고 `http://127.0.0.1:4319/`에서 확인합니다.

   ```ts
   errorLog.captureException(new Error('Connection check'));
   await errorLog.flush();
   console.log(errorLog.getStats()); // 전달 성공 시 sent: 1
   ```

앱 수명 동안 클라이언트를 유지하세요. 테스트 종료나 앱 해제 때 `destroy()`는 계측을 제거하고 대기 이벤트를 버립니다. `flush()`는 SDK 전송 시도가 끝났다는 뜻이지 저장 보장이 아닙니다. `getStats()`와 수집기에서 확인하세요. 탭이 숨겨질 때 브라우저의 `sendBeacon` 큐가 수락한 이벤트도 `sent`에 포함하며, 수집기 저장을 확인한 것은 아닙니다. 초기화 이전 오류는 수집하지 못합니다.

외부 호스팅은 [자체 호스팅 가이드](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/ko/micro-server.md)를 참고하세요. 운영 앱에는 HTTPS 수집기, 정확한 허용 Origin, 영속 저장, 뷰어 인증이 필요합니다. `localhost`와 `127.0.0.1`은 서로 다른 Origin입니다. 뷰어 암호는 서버에만 두고 SDK 설정에 넣지 마세요.

## 처리한 오류 기록

```ts
try {
  await loadDashboard();
} catch (error) {
  const eventId = errorLog.captureException(error, { context: { action: 'load-dashboard' } });
  if (eventId) console.log('수락된 오류 이벤트', eventId);
}
```

`eventId`는 이 이벤트를 수집기와 뷰어에서 찾을 때 쓰는 식별자입니다. SDK가 전송 큐에 수락한 경우에만 반환하며 중복·필터·샘플링·한도·비활성 클라이언트는 `undefined`를 반환합니다. 큐에서 밀리거나 전송 실패·페이지 종료로 저장되지 않을 수 있으므로 실제 수집기 기록을 확인하세요. 기존 `BrowserErrorLogClient`와 `BrowserErrorLogDiagnosticsClient` 인터페이스는 어댑터 호환성을 위해 반환형 `void`를 유지합니다. ID를 읽을 때는 `init()`의 추론 타입 또는 `BrowserErrorLogCaptureClient`를 사용하세요.

오류를 다른 담당자에게 전달할 때는 `errorLog.captureExceptionWithReference(error)`를 사용하세요. 한 번 수집하고 큐에 수락된 이벤트의 `{ project, eventId }`를 반환합니다. 수락되지 않으면 `undefined`를 반환합니다. 두 값을 수집기의 `getEvent(project, eventId)`에 전달하면 저장된 기록을 조회할 수 있습니다. SDK에서 제공하는 `formatEventReference`로 복사할 문자열도 만들 수 있습니다.

```ts
import { formatEventReference } from '@ihyeon/browser-error-log';

const reference = errorLog.captureExceptionWithReference(new Error('화면을 불러오지 못했습니다'));
const text = formatEventReference(reference);
if (text) supportForm.setReference(text);
```

`supportForm.setReference`는 앱의 문의 양식 입력 함수로 바꿔 사용하세요. 문자열에는 `project`와 `eventId`만 들어갑니다. 유효한 참조가 없으면 `formatEventReference`는 `undefined`를 반환합니다.

기록을 찾을 때는 직접 운영하는 뷰어의 **이벤트 타임라인**을 열고 이 문자열을 **검색**에 붙여 넣으세요. 뷰어가 두 필드로 저장된 기록 한 건을 조회하므로 선택한 기간보다 오래된 기록도 찾을 수 있습니다. 참조가 생긴 뒤 전송이 실패할 수 있으므로 결과가 없다면 수집기에서도 확인하세요.

최근 이벤트의 SDK 전송 상태가 필요하면 클라이언트별 기록 한도를 설정합니다.

```ts
const errorLog = init({ project: 'my-web', endpoint: '/api/events', deliveryStatusLimit: 50 });
const eventId = errorLog.captureException(new Error('Connection check'));
if (eventId) {
  await errorLog.flush();
  console.log(errorLog.getDeliveryStatus(eventId));
}
```

조회값은 `queued`, `in-flight`, `transport-accepted`, `beacon-queued`, 폐기 이유가 붙은 `dropped` 중 하나입니다. `unknown`은 기록이 꺼져 있거나 해당 클라이언트가 수락하지 않은 ID이거나 오래된 기록이 밀려난 경우입니다. 기본 한도는 `0`, 최대 `100`개이며 ID와 상태만 보관합니다. `transport-accepted`는 HTTP 2xx 또는 사용자 전송 함수의 완료, `beacon-queued`는 브라우저가 `sendBeacon()`을 수락했다는 뜻입니다. 저장 여부는 수집기에서 `(project, eventId)`로 확인하세요. `getDeliveryStatus()`는 `init()` 반환형 `BrowserErrorLogDeliveryClient`에 있으며 기존 클라이언트 인터페이스는 호환됩니다.

한 번의 전송 결과를 요약하려면 `flushWithResult()`를 사용하세요.

```ts
const result = await errorLog.flushWithResult();
// { accepted, dropped, pending, beaconQueued }
```

네 값은 이 전송이 시작되기 전 또는 진행 중에 큐에 수락된 이벤트를 중복 없이 분류합니다. 동시 호출자는 같은 결과를 받으며, 기존 `flush()`가 진행 중이어도 공유합니다. `accepted`는 HTTP 2xx 또는 사용자 전송 함수 완료, `beaconQueued`는 브라우저의 `sendBeacon()` 접수를 뜻하며 수집기 저장을 보장하지 않습니다. `dropped`에는 전송 실패·큐에서 밀림·클라이언트 종료가 포함됩니다. `pending`은 오프라인 등으로 전송이 끝난 시점에도 큐에 남은 건수입니다. 필터링·거부된 이벤트와 이전 전송의 이벤트는 포함하지 않습니다. 기본값인 `deliveryStatusLimit: 0`에서도 동작하며 기존 `flush(): Promise<void>`와 `BrowserErrorLogClient` 모형은 그대로 사용할 수 있습니다. `init()`의 확장 반환 타입은 `BrowserErrorLogFlushClient`입니다.

선택적인 `@ihyeon/browser-error-log-react` 패키지는 Error Boundary를 제공합니다. 기본 SDK에는 React가 필요하지 않습니다. SSR에서 import·초기화할 수 있지만 서버 오류는 수집하지 않으므로 프레임워크의 브라우저/클라이언트 진입점에서 초기화하세요.

실제 페이지에서 로드한 번들의 URL을 확인할 수 있으면 수동 오류, 연결된 원인 오류, React 스택에서 쿼리와 프래그먼트를 제거하면서 행·열을 보존합니다. 같은 번들 경로를 다시 배포할 때는 빌드마다 고유한 `release`를 지정하세요. [소스맵 등록과 원본 코드 확인](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/source-map-ci.md)

## 수집 비용 선택

`init()`에서 `preset: 'minimal' | 'standard' | 'detailed'`를 지정할 수 있습니다. 생략하면 기존 기본값인 `standard`입니다. `minimal`은 자동 오류 수집·브라우저 계측을 끄지만 `captureException()`과 `addBreadcrumb()`의 수동 기록은 기존 큐와 주기 전송을 사용합니다. 오류·컴포넌트 스택도 생략합니다. `detailed` 모드는 기본 수집에 console 오류, 리소스 오류, 화면 이동·네트워크 작업 기록, 연결된 `Error.cause` 정보를 추가합니다. 세 모드는 동일한 SDK 파일을 사용하며 실행 중 작업량과 이벤트 내용만 다릅니다.

```ts
const errorLog = init({
  project: 'my-web', endpoint: '/api/events',
  preset: 'minimal',
  captureGlobalErrors: true, // 명시한 옵션이 모드보다 우선합니다.
  captureStack: true,
});
```

명시한 `false`도 `detailed`보다 우선하고 `undefined`는 모드값을 따릅니다. `enabled: false`는 전체 수집을 중지합니다. 설정은 클라이언트별 초기화 때 고정됩니다. 모드를 바꾸려면 필요 시 대기 이벤트를 전송한 후 `destroy()`하고 새 클라이언트를 만드세요. `captureStack: false`는 기본적으로 오류·원인 스택 속성을 읽지 않고 `beforeSend`에서 추가한 스택도 최종 이벤트에서 제거합니다. 모드는 `sampleRate`, `maxEventsPerMinute`, `dedupeIntervalMs`, 큐 한도, 전송 설정을 바꾸지 않습니다. [전체 선택표와 제어 방법](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/ko/personal-sdk.md#수집-모드-선택)을 참고하세요.

Chromium이 내장 함수 오류의 위치를 문서 1행 1열로 보고할 때 `captureStack: false`와 함께 `captureSourceLocationFromStack: true`를 설정하면 호출 파일을 찾을 수 있습니다. SDK는 해당 오류의 스택을 브라우저 안에서 읽고, 내장 함수 프레임 뒤 첫 호출 위치가 페이지에서 관찰한 스크립트인지 확인합니다. 기존 이벤트 문맥에는 정리한 파일명·행·열만 전송합니다. 기본값은 `false`이며 전역 오류 수집이 필요합니다.

## 연결된 원인 오류 수집

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureErrorCause: true,
});

const cause = new TypeError('Invalid response');
errorLog.captureException(new Error('Dashboard could not load', { cause }));
```

선택 옵션으로 최대 4단계의 `cause` 객체를 따라가 이름·메시지·스택을 기존 `stack` 필드의 `Caused by:` 구간에 붙입니다. 바깥 오류의 이름과 메시지는 유지하며 원인별로 이벤트를 추가하거나 수집 한도를 더 쓰지 않습니다. 수동·전역·Promise·React 수집에 적용하고, console 수집이 켜져 있으면 기존처럼 같은 창의 첫 Error 인자에도 적용합니다. 자동 네트워크 오류 이벤트는 기존 메타데이터 수집 방식을 유지합니다.

문자열 `message` 또는 `stack`이 있는 객체만 따라가며 다른 창에서 생성한 Error도 포함합니다. 원시 값 원인, 그 밖의 객체 데이터, `AggregateError.errors`는 펼치지 않습니다. 순환 참조나 읽을 수 없는 속성은 앱에 영향을 주지 않고 원인 정보 추적을 중단하거나 생략합니다. 기본값은 꺼짐이고 초기화 시 고정하며, 수집이 꺼져 있으면 `cause`를 읽지 않습니다.

유효한 원인이 있으면 바깥 스택은 최대 2,048자, 각 원인 구간은 최대 480자를 사용하며 전체 스택은 기존 4,096자 안으로 제한합니다. 구간을 자르기 전에 기존 텍스트·URL 필터를 적용합니다. 프로토콜 필드나 수집기 갱신 없이 기존 뷰어의 스택 상세에서 볼 수 있습니다. 원인 메시지와 경로에도 민감정보가 있을 수 있으므로 앱별 필터를 검토한 뒤 켜세요. `beforeSend`에서 합쳐진 스택을 수정하거나 `delete event.stack`·`event.stack = undefined`로 제거하고 이벤트 전체를 제외할 수도 있습니다. URL 필터가 실패하면 필터링하지 않은 원인 정보를 보내지 않고 이벤트를 버립니다.

## 리소스 로딩 실패 수집

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureResourceErrors: true,
});
```

**이 옵션을 켜기 전에 수집기와 뷰어를 0.2.0 이상으로 갱신하세요.** 자체 백엔드도 스키마와 유형 필터에서 `type: 'resource'`를 허용해야 합니다. 이전 수집기는 새 유형이 섞인 배치 전체를 거부할 수 있습니다. 기본값은 꺼짐이므로 기존 일반 이벤트 유형은 이전 수집기와 계속 사용할 수 있습니다.

초기화 이후 현재 문서에서 발생하는 script·스타일시트 link·img의 로딩 오류를 관찰합니다. 이벤트 유형은 `resource`, 이름은 `ResourceLoadError`이며 `Failed to load script resource` 같은 고정 메시지와 단일 값 `context.resourceTag`(`script`, `link`, `img`)·`context.resourceUrl`을 기록합니다. 이미지의 선택된 `currentSrc`가 있으면 이를 사용합니다. HTTP(S) URL만 기존 URL·텍스트 필터와 context 한도로 기록하며 HTML·요소 텍스트·ID·class·alt·폼 값·srcset 목록은 복사하지 않습니다. 수집기 URL과 지원하지 않는 리소스 종류·스킴은 제외합니다.

요소의 error 이벤트에는 HTTP 상태나 응답 본문이 없으므로 상태·네트워크 소요 시간·스택을 만들어 넣지 않습니다. 파일 누락, 브라우저 정책, 이미지 디코딩 등 여러 이유로 발생할 수 있으며 SDK가 요청을 반복하거나 확인용 요청을 보내지는 않습니다. fetch·XHR 수집과 독립적으로 동작하고 요소의 기존 핸들러와 기본 동작을 유지합니다. 초기화 전 오류나 다른 문서, window까지 전달되지 않는 이벤트 경계 안의 오류는 복원하지 못합니다.

공통 context, 작업 기록, `beforeSend`, 수집 한도, 큐 한도, 진단 통계를 공유합니다. 기존 최대 12개 context 항목 안에서 두 리소스 항목을 공통 context보다 우선합니다. URL·context 콜백 실패 시 이벤트를 버리고 `beforeSend`가 제외하면 필터링으로 집계합니다. `destroy()`는 리스너를 해제합니다. 0.2.0 뷰어의 유형 필터·차트·상세·이력 JSON도 새 유형을 지원합니다.

## 오류 전 작업 기록

```ts
errorLog.addBreadcrumb({ category: 'navigation', message: '결제 화면 진입' });
errorLog.addBreadcrumb({ category: 'action', message: '주문 제출', data: { paymentMethod: 'card', attempt: 1 } });
errorLog.captureException(new Error('주문을 완료하지 못했습니다'));
errorLog.clearBreadcrumbs(); // 새 흐름 시작; 이미 수집한 오류는 당시 기록을 유지
```

클라이언트마다 최근 20개 작업을 UTF-8 JSON 기준 12,000바이트 안에서 유지합니다. 작업 추가만으로 별도 이벤트를 보내지 않으며 이후 오류에 오래된 순서의 복사본을 붙입니다. 각 작업에는 SDK가 만든 UTC 시각, 분류(기본 `manual`, 최대 40자), 메시지(최대 256자), 선택적인 단일 값 데이터(6개 키, 키 80자·문자열 값 200자)가 있습니다. 기존 민감 키·URL·텍스트 필터와 `beforeSend`가 적용되며 `event.breadcrumbs`를 수정하거나 제거할 수 있습니다. `clearBreadcrumbs()`는 이후 수집에 적용되고 `destroy()`도 로컬 작업 기록을 비웁니다.

`init()`은 `BrowserErrorLogReferenceClient`, `BrowserErrorLogDeliveryClient`, `BrowserErrorLogCaptureClient`, `BrowserErrorLogDiagnosticsClient`, `BrowserErrorLogBreadcrumbClient`, 원래 `BrowserErrorLogClient`를 확장한 `BrowserErrorLogFlushClient`를 반환합니다. 기존 클라이언트와 React Error Boundary 모형은 원래 인터페이스를 유지할 수 있습니다. 작업 기록·진단·전송 상태·전송 결과 메서드를 쓰는 클라이언트의 타입을 직접 선언할 때는 해당 확장 타입을 사용하세요.

뷰어는 두 오류 상세 화면에 이 기록을 표시하고 히스토리 JSON에도 보존합니다. 자체 호스팅 수집기·뷰어는 작업 기록 지원 버전(0.1.16부터)에서 이 선택 필드를 저장·표시합니다. 이전 수집기는 이벤트를 받아도 작업 기록을 생략할 수 있습니다. 자체 백엔드는 `@ihyeon/browser-error-log-protocol`의 `isBreadcrumbTrail`로 작업 기록을 검증할 수 있습니다.

## 저장 전 작업 기록 필터

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNetworkBreadcrumbs: true,
  beforeBreadcrumb(breadcrumb) {
    const url = breadcrumb.data?.url;
    if (breadcrumb.category === 'http' && typeof url === 'string' && url.endsWith('/api/health')) return null;
    if (breadcrumb.category === 'manual') breadcrumb.category = 'action';
    return breadcrumb;
  },
});
```

동기 콜백 `beforeBreadcrumb`는 유효한 수동·화면 이동·네트워크 작업을 생성할 때 초기 SDK 정제 후 로컬 버퍼에 저장하기 전에 한 번 실행합니다. `false`·`null`을 반환하면 항목을 제외하고, `BreadcrumbInput`을 반환하면 교체하며, 반환하지 않으면 전달한 복사본의 수정 내용을 사용합니다. 반환값에도 기존 필터와 크기 제한을 다시 적용하고 발생 시각은 SDK의 원래 값을 유지하며 추가 필드는 무시합니다.

콜백은 독립된 복사본을 받으므로 나중에 값을 바꿔도 현재 버퍼나 이미 큐에 담긴 오류의 기록을 수정하지 않습니다. 콜백 예외·잘못된 반환값·반환값 정제 실패는 해당 작업만 제외하며 오류 통계를 바꾸지 않습니다. 네트워크 작업을 제외해도 독립 HTTP·네트워크 오류 이벤트는 기존 수집 정책을 따릅니다. 오류 선택에는 `captureNetwork`·`shouldCaptureHttp`·`beforeSend`를 사용하세요. 콜백 실행 중 다시 추가하려는 작업은 무시하며, 콜백에서 클라이언트를 종료하면 이후 그 작업을 저장하지 않습니다.

오류가 작업 기록을 복사할 때, `beforeSend` 반환값 정제, 통계 조회, 전송·재시도에서는 이 콜백을 다시 실행하지 않습니다. 이벤트 수정에는 기존 `beforeSend`를 사용합니다. 이 옵션으로 추가 이벤트·요청·프로토콜 필드를 만들지 않으며 수집기 갱신도 필요하지 않습니다.

## SPA 화면 이동 자동 기록

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNavigation: true,
});
```

선택 옵션으로 같은 창의 `history.pushState`, `history.replaceState`, 뒤로/앞으로 가기를 통한 문서 내부 이동을 기록합니다. 각 `navigation` 작업에는 필터를 적용한 `from`·`to` URL과 `trigger`가 있습니다. 기본 URL 정책은 자격 정보·쿼리·해시를 제거하며, 필터 후 URL이 같으면 작업을 추가하지 않습니다. 해시만 사용하는 라우터에는 수동 작업 기록이나 앱별 context를 사용하세요.

초기화 이후부터 수동 기록과 같은 최대 20개·12,000바이트 버퍼를 공유합니다. `clearBreadcrumbs()`로 이후 오류의 기록을 비우면 다음 이동부터 다시 기록합니다. 버퍼는 현재 문서의 메모리에 있으며 전체 페이지 로드 간에는 이어지지 않습니다. History의 state와 title 인자는 작업 기록에 복사하지 않습니다. `sanitizeUrl`·`beforeSend` 제어를 유지하며 `destroy()`는 해당 클라이언트의 계측을 해제합니다. 호스트가 History 메서드를 잠그거나 교체하면 이동을 기록하지 못할 수 있습니다.

## 네트워크 요청 자동 기록

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureNetworkBreadcrumbs: true,
});
```

선택 옵션으로 완료된 fetch·XHR 응답(2xx·4xx·5xx 포함)과 실제 전송 실패를 기존 제한된 작업 기록에 붙입니다. 응답은 분류 `http`, 메시지 `HTTP response`, 단일 값 데이터 `data.method`, `data.url`, `data.durationMs`, `data.status`로 기록합니다. 전송 실패는 분류 `network`, 메시지 `Network failure`이며 상태 코드를 생략합니다. 브라우저가 opaque 응답에 상태 `0`을 반환하면 뷰어는 상태를 확인할 수 없다고 표시합니다. URL에는 기존 필터를 적용하고 최대 200자로 제한합니다. 본문·헤더·실패 메시지는 기록에 복사하지 않으며, 의도적인 취소와 수집기 요청도 제외합니다.

요청은 완료 순서로 기록하고 진행 중인 요청은 아직 오류의 복사본에 포함하지 않습니다. 요청 기록만으로 별도 이벤트를 보내거나 오류 통계를 늘리지 않습니다. 독립적인 오류 이벤트는 기존 `captureNetwork`와 `shouldCaptureHttp`가 제어합니다. 요청 기록만 원하면 `captureNetwork: false`를 함께 지정하세요. 상태 선택 콜백이 false를 반환해도 요청 기록은 남으므로 기록 필터링에는 `beforeSend`를 사용합니다. 오류 수집이 켜진 상태에서 선택 콜백이 예외를 던지면 해당 요청의 보고를 제외합니다. `clearBreadcrumbs()`는 이후 수집에 사용할 공통 버퍼(최대 20개·12,000바이트)를 비웁니다.

사용자 지정 transport에는 제외할 수집기의 `endpoint`를 제공해야 합니다. 없으면 두 자동 네트워크 경로를 모두 끕니다. 기존 breadcrumb 계약을 사용하므로 작업 기록을 지원하는 0.1.16 이상의 수집기·뷰어와 함께 사용할 수 있습니다.

## 수집 제어

```ts
let currentAppSection = 'checkout';

const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events', // 자체 수집기 또는 같은 Origin의 프록시
  context: { buildChannel: 'stable' },
  getContext: () => ({ appSection: currentAppSection }),
  captureConsole: false,
  beforeSend(event) {
    if (event.message.includes('Expected diagnostic')) return null;
    return event;
  },
  sanitizeUrl(url) {
    return url.replace(/\/users\/[^/?#]+/g, '/users/:id');
  },
  shouldCaptureHttp(status) {
    return status >= 500;
  },
});

currentAppSection = 'account'; // 이후 이벤트에는 현재 값을 사용
```

초기화 시 `context`를 지정하면 자동 수집을 포함한 모든 이벤트에 공통 진단 정보를 붙입니다. 동기 콜백 `getContext`는 이벤트 수집 시 한 번 호출해 현재 앱 상태를 읽으며, `undefined`를 반환하면 동적 항목을 추가하지 않습니다. 최대 12개의 단일 값 항목 안에서 `captureException(error, { context })`의 개별 값, `getContext`, 초기화 `context` 순서로 우선합니다. 동일한 민감 키·URL·텍스트 필터가 적용되고, `beforeSend`에서 합쳐진 context를 수정하거나 제거할 수 있습니다. 이미 큐에 담긴 이벤트는 수집 당시 값을 유지합니다. `getContext`가 예외를 던지면 앱에 영향을 주지 않고 해당 이벤트를 버립니다.

`captureConsole: true`로 `console.error` 호출을 수집할 수 있습니다. 인자를 합친 메시지는 유지하며, 같은 창에서 생성된 첫 번째 `Error` 인자의 이름과 스택도 기록합니다. 동일한 민감정보 필터와 `beforeSend` 제어가 적용됩니다.

기본 HTTP 수집은 5xx와 네트워크 실패를 포함하고 의도적인 취소와 수집기 endpoint를 제외합니다. SDK는 URL 쿼리·해시·자격 정보와 흔한 이메일/토큰 패턴을 제거합니다. 요청/응답 본문, 쿠키, 페이지 HTML, 요소 텍스트, 폼 입력, 세션 녹화는 수집하지 않습니다. 오류 메시지, URL 경로, 스택, 사용자 지정 context에는 민감정보가 남을 수 있으므로 앱별 필터를 설정하세요. `beforeSend`나 `sanitizeUrl`이 실패하면 이벤트를 버립니다.

일반판과 lite는 URL 자격 증명·쿼리·프래그먼트와 `/orders/123`처럼 식별자로 판단한 경로를 가립니다. 진단 문구의 이메일, 전화번호, 인증값과 로컬 파일 경로도 정제합니다. 앱별 식별자는 라우터의 템플릿으로 바꾸는 `sanitizeUrl`을 설정하세요. `contextAllowlist: ['buildChannel', 'feature']`는 초기·동적·개별·훅에서 제공하는 context 모두에 적용됩니다. 빈 배열이면 context가 빠지고, 필요한 진단 필드는 `filename`처럼 직접 추가할 수 있습니다. `beforeSend` 인자의 `browser`를 삭제하거나 반환값에서 빼면 사용자 에이전트가 빠집니다. 수집 단계에서부터 끄려면 `captureBrowser: false`를 사용하세요. 일반적인 패턴을 정제하며, 오류 문구·작업 기록·맥락에 고객 데이터를 입력하면 놓치는 정보가 있을 수 있습니다. `beforeSend`나 `sanitizeUrl`이 실패하면 해당 이벤트를 버립니다.

사용자 지정 `transport(batch, { signal })`에서는 요청에 `signal`을 전달하고 전송 실패 시 reject하세요. 자동 네트워크 오류 수집이나 요청 기록을 원하면 자기 전송을 제외할 `endpoint`를 지정해야 합니다. 없으면 사용자 지정 transport에서 두 경로를 모두 끕니다. 기본 전송은 credentials를 보내지 않습니다.

## 전역 JavaScript 자동 수집 제어

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureGlobalErrors: false,
});
```

전역 JavaScript 오류 자동 수집의 기본값은 켜짐입니다. 앱에서 이 실패를 별도로 보고한다면 `captureGlobalErrors: false`로 설정할 수 있습니다. 클라이언트마다 초기화 때 설정을 고정하고 리스너 해제에도 같은 값을 사용합니다. 전역 수집을 켠 다른 클라이언트는 같은 브라우저 이벤트를 계속 수집합니다.

수집하지 않은 전역 오류는 수집 콜백·큐 진입 한도·`filtered`·`dropped`를 사용하지 않습니다. `captureException(error, { type: 'javascript' })`로 직접 보고할 수 있습니다. Promise 수집은 `captureUnhandledRejections`, 리소스 요소 오류는 독립적인 `captureResourceErrors`를 따르고 다른 오류도 각자의 설정을 유지합니다. 브라우저의 기본 처리와 앱 리스너도 그대로 동작합니다. 전송 필드와 수집기 요구 사항은 바뀌지 않습니다.

React 18 개발 빌드의 디버거용 렌더 재실행으로 식별되는 전역 알림은 수집에서 제외합니다. Error Boundary가 처리한 렌더 오류와 컴포넌트 스택을 기록하려면 React 패키지의 Error Boundary를 사용하세요. 별개의 브라우저 오류와 루트까지 전파된 오류는 전역 리스너가 계속 수집합니다.

## Promise 자동 수집 제어

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  captureUnhandledRejections: false,
});
```

`unhandledrejection` 자동 수집의 기본값은 켜짐입니다. 앱에서 이 실패를 별도로 보고한다면 `captureUnhandledRejections: false`로 설정할 수 있습니다. 클라이언트마다 초기화 시 설정을 고정하므로 나중에 원래 옵션을 바꿔도 수집·해제 동작이 달라지지 않습니다. 자동 수집을 켠 다른 클라이언트는 같은 브라우저 이벤트를 계속 수집합니다.

자동 수집을 끈 클라이언트는 해당 거부 리스너를 등록하지 않아 이 이벤트의 수집 콜백·큐 진입 한도·`filtered`·`dropped`를 사용하지 않습니다. `captureException(error, { type: 'promise' })`로 직접 보고할 수 있으며 다른 오류 유형은 각자의 수집 옵션을 따릅니다. 브라우저의 기본 처리와 앱의 리스너도 그대로 실행됩니다. 전송 필드나 수집기 요구 사항은 바뀌지 않습니다.

## 예상된 메시지 제외

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  ignoreMessages: ['ResizeObserver loop'],
});
```

선택 옵션 `ignoreMessages`는 대소문자를 구분하는 문자열 부분 일치 목록입니다. 최종 정제된 `message`에 항목 중 하나라도 포함되면 이벤트를 제외합니다. 초기화 때 목록을 복사하며 기본값은 빈 목록이고, 빈 문자열·문자열이 아닌 항목은 무시합니다. 이후 원래 목록이나 옵션을 바꿔도 클라이언트 필터는 바뀌지 않습니다. `beforeSend`와 반환값 정제 후 메시지를 비교하므로 정제된 메시지를 기준으로 문구를 지정하세요. 이름·스택·context는 검색하지 않습니다.

일치하면 `getDiagnostics().filtered`에 한 번 반영하고 `dropped`나 큐 진입·내용 중복 한도를 쓰지 않습니다. 기존 콜백과 마찬가지로 사전 `maxEventsPerMinute` 검사가 우선하므로 한도가 가득 차면 분당 한도 초과로 집계하고 `beforeSend`와 문구 비교를 생략합니다. 일반 큐 진입을 사용하는 모든 오류 유형에 적용합니다. 이미 큐에 담긴 이벤트의 수집 판단은 유지하며 재시도·beacon 전송에서는 다시 비교하지 않습니다. 전송 필드 변경이나 수집기 갱신은 필요 없습니다.

## 오류 수집 비율 설정

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  sampleRate: 0.1,
});
```

`sampleRate`는 새 이벤트 후보를 설정 확률로 선택합니다. 기본값 `1`은 전체 선택, `0`은 선택하지 않음입니다. 유한한 숫자는 소수 비율을 유지하며 0~1로 조정하고, 생략·숫자가 아닌 값·유한하지 않은 값은 `1`을 사용합니다. 클라이언트마다 초기화 때 값을 고정합니다. 소수 비율은 `Math.random() < sampleRate`로 선택하고 `0`·`1`에서는 샘플링용 난수 추첨을 생략합니다. 이벤트 후보마다 적용하는 확률이므로 정확한 건수 할당이나 세션 단위 선택을 뜻하지 않습니다.

`beforeSend`·반환값 정제·`ignoreMessages` 다음에 선택하므로 비율이 `0`이어도 수집·전처리 콜백은 실행합니다. 선택하지 않은 후보는 `getDiagnostics().filtered`에 한 번 집계하고 큐 진입·내용 중복 한도를 쓰거나 이미 수집한 Error 객체로 표시하지 않습니다. 기존 사전 분당 한도 검사가 우선하므로 한도가 가득 차면 콜백·추첨을 생략합니다. 이미 담긴 이벤트는 flush·재시도·beacon 전송에서 다시 선택하지 않습니다. 수집 건수는 선택된 이벤트의 건수이며 비율이나 전체 발생 건수 추정값을 따로 보내지 않습니다. 전송 필드와 수집기 요구 사항은 유지합니다.

## 오류 폭주 제한

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  maxEventsPerMinute: 60,
});
```

`maxEventsPerMinute`는 클라이언트별로 직전 60초 동안 큐에 새로 담는 이벤트 수를 제한하는 선택 옵션입니다. 기본값은 제한 없음입니다. 유한한 값은 소수점을 내리고 1~1,000 범위로 조정하며, 생략하거나 유한하지 않은 값을 지정하면 제한을 끕니다. 수동·React 수집, 전역 오류, Promise, console, 선택한 HTTP·네트워크 실패가 같은 한도를 공유합니다. 초과 이벤트는 나중에 보내도록 보관하지 않고 즉시 제외하며 `getStats().dropped`에 반영합니다. 각 이벤트를 큐에 담은 지 60초가 지나면 그만큼 다시 수집할 수 있습니다.

큐를 비우는 flush로 한도가 초기화되지 않습니다. 재시도와 beacon 전송은 이미 담긴 이벤트를 사용하므로 추가 한도를 쓰지 않고, 작업 기록도 한도를 쓰지 않습니다. 같은 Error 객체의 중복 수집과 `beforeSend`·`ignoreMessages`·샘플링으로 제외한 이벤트는 한도를 쓰지 않습니다. 한도가 가득 차면 초과 이벤트의 `beforeSend` 호출을 생략합니다. 큐에 담긴 이벤트가 나중에 큐에서 밀려나거나 전송에 실패해도 사용한 한도는 유지합니다.

한도는 현재 문서의 해당 클라이언트에 속하며 새 클라이언트나 전체 페이지 로드에서는 새로 시작합니다. 큐 진입 건수를 제한하므로 HTTP 요청 수·바이트·서버 전체 트래픽이나 이벤트 생성 작업량의 상한을 뜻하지는 않습니다. 수집기에는 별도의 서버 측 제한을 적용하세요.

## 같은 내용의 반복 오류 제한

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  dedupeIntervalMs: 5_000,
});
```

클라이언트가 설정 시간 안에 큐에 담은 이벤트와 최종 정제 내용이 같으면 새 이벤트를 제외하는 선택 옵션입니다. 기본값은 꺼짐이며 유한한 값은 소수점을 내리고 0~60,000ms로 조정합니다. 0·생략·숫자가 아닌 값·유한하지 않은 값은 제한을 끕니다. 유형·이름·메시지·스택·컴포넌트 스택·프로젝트·환경·릴리스·페이지·런타임·브라우저·키를 정렬한 단일 값 context·네트워크 메서드/URL/상태를 비교합니다. ID·시각·순서·경과 시간·작업 기록·요청 소요 시간은 비교에서 제외합니다. context의 리소스 URL이나 다른 비교 값이 다르면 별도로 수집합니다.

`beforeSend`와 크기 검사를 통과한 뒤 비교합니다. 기존 `maxEventsPerMinute`의 사전 검사는 먼저 실행하므로 한도가 가득 차면 `beforeSend`나 내용 비교 없이 분당 한도 초과로 집계합니다. 그 외 중복은 `getDiagnostics().deduplicated`에 한 번 반영하고 폐기 건수나 큐 진입 한도에 더하지 않으며 제한 시간을 연장하지 않습니다. `captureException`에서 같은 Error 객체를 클라이언트 수명 동안 제외하던 동작도 별도로 유지합니다.

클라이언트마다 정제된 비교 값을 메모리에 최대 50개 보관합니다. 이후 후보가 생길 때 만료를 확인하고, 한도에 닿으면 가장 오래 전에 담은 값을 제거합니다. flush·재시도·beacon 전송·작업 기록 정리는 이 버퍼를 초기화하지 않습니다. 큐에 담긴 이벤트가 나중에 밀려나거나 전송에 실패해도 설정 시간 동안 비교 기준으로 남으며 `destroy()`는 버퍼를 비웁니다. 서버에서 발생 횟수를 합치는 기능이 아니므로 수집 건수가 전체 발생 빈도를 뜻하지는 않습니다. 전송 필드 변경이나 수집기 갱신은 필요 없습니다.

## 오프라인 동안 큐 보관

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  pauseWhileOffline: true,
});
```

기본값은 꺼짐이며 초기화할 때 설정을 한 번 읽습니다. 옵션을 켜고 `navigator.onLine`이 정확히 `false`이면 새 전송 배치나 숨겨진 페이지의 beacon을 시작하지 않고 큐를 메모리에 보관합니다. 이 상태에서 시작한 flush는 큐를 보내거나 제거하지 않고 완료됩니다. 기본·사용자 지정 transport에 모두 적용합니다. 이미 시작한 배치는 기존 재시도와 시간 제한을 따르며 오프라인 전환으로 중단하거나 큐에 되돌리지 않습니다. 그 뒤의 큐 배치는 대기합니다.

브라우저의 `online` 이벤트가 발생하고 오프라인 표시가 해제되면 주기까지 기다리지 않고 전송합니다. 보관한 이벤트의 ID·발생 시각·context·작업 기록은 수집 당시 값을 유지합니다. 수집·`beforeSend`·큐 초과·분당 한도·중복 제외는 기존 동작을 따르고, 오프라인 대기 자체는 `dropped`에 더하지 않습니다. `destroy()`는 재연결 리스너를 제거하고 기존처럼 대기 이벤트를 폐기합니다.

브라우저의 연결 상태 표시만 쓰며 접속 확인 요청을 보내지 않습니다. 상태가 없거나 읽을 수 없으면 일반 전송을 허용합니다. [HTML 표준의 설명](https://html.spec.whatwg.org/multipage/system-state.html#navigator.online)처럼 온라인 표시는 인터넷이나 수집기 접속을 보장하지 않으므로 일반 전송 실패는 재시도를 소진할 수 있습니다. `pauseWhileOffline`만 켠 경우 메모리에만 보관하므로 큐 초과·새로고침·탭 종료·클라이언트 종료 시 유실될 수 있습니다. 전송 필드 변경이나 수집기 갱신은 필요 없습니다.

### 탭을 다시 열 때 대기한 이벤트 복원

`persistentQueue: { key: 'support-queue', maxEvents: 20, maxAgeMs: 86400000 }`를 지정해 브라우저 저장소를 사용할 수 있습니다. 키·프로젝트·환경·엔드포인트로 저장 범위를 나누고, 개인정보 제거와 `beforeSend`를 거친 이벤트만 원래 ID로 보관합니다. 이 옵션을 켜면 브라우저가 오프라인으로 표시하는 동안 전송도 멈춥니다.

한 범위에 최대 256 KiB를 저장합니다. 건수는 `maxQueueSize` 이내이고, 기본 보관 기간은 하루, 최대 보관 기간은 7일입니다. 브라우저 저장소에서 오류가 발생하면 메모리 큐로 계속 동작합니다. 엔드포인트에는 자격 증명·쿼리·프래그먼트를 넣을 수 없습니다. 두 탭에서 같은 이벤트를 복원할 수 있으므로 수집기에서 `(project, eventId)`로 중복을 제거하세요.

## SDK 수집·전송 진단

```ts
await errorLog.flush();
const diagnostics = errorLog.getDiagnostics();
console.log(diagnostics.inFlight, diagnostics.filtered, diagnostics.deduplicated);
console.table(diagnostics.droppedByReason);
```

`getDiagnostics()`는 기존 `queued`·`sent`·`dropped`에 `inFlight`(재시도 대기를 포함한 전송 배치 내 이벤트 수), `filtered`(`beforeSend`·`ignoreMessages`·샘플링으로 제외한 횟수), `deduplicated`(동일 객체 및 선택적인 시간 구간 내 내용 중복 제외 횟수)와 다음 원인별 건수를 더해 반환합니다.

| `droppedByReason` 키 | 집계하는 이벤트 |
| --- | --- |
| `rateLimit` | `maxEventsPerMinute` 초과로 제외 |
| `queueOverflow` | 큐가 가득 차서 밀려남 |
| `payloadTooLarge` | 이벤트 또는 배치 바이트 한도 초과 |
| `processingError` | 관측한 전처리·민감정보 필터·콜백 실패로 제외 |
| `deliveryError` | 영구 전송 실패 또는 재시도 소진 |
| `destroyed` | `destroy()`로 큐나 진행 중인 전송에서 폐기 |

원인별 건수의 합은 `dropped`입니다. `filtered`와 `deduplicated`는 별도 항목으로 기존 `getStats()` 동작을 유지합니다. 재시도 횟수는 최종 전송 실패 전에는 버린 이벤트로 세지 않으며, beacon 시도가 실패하면 큐를 유지합니다. `sent`도 기존처럼 브라우저 beacon 큐의 수락을 포함하므로 수집기의 저장 완료를 보장하지 않습니다.

호출마다 로컬 숫자 통계만 담은 독립 복사본을 반환합니다. 추가 이벤트를 전송하거나 수집 콜백을 실행하지 않고 URL·오류 원문·본문을 포함하지 않습니다. 통계는 클라이언트 수명 동안 누적되며 `destroy()` 후에도 읽을 수 있고 이때 `inFlight`는 0입니다. flush나 작업 기록 정리로 초기화하지 않으며 비활성·SSR 클라이언트는 0으로 시작합니다. 제외한 수집기 요청·의도적인 취소·선택하지 않은 HTTP 상태·무시한 작업 기록 입력은 통계를 늘리지 않습니다. SDK가 관측한 판단의 통계이므로 초기화 전 오류나 서버 전체 수신 여부를 보여주지는 않습니다. 수집기 갱신은 필요 없으며 기존 `getStats()`는 세 필드를 그대로 반환합니다.

## 전송 배치 크기 설정

```ts
const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  maxBatchSize: 5,
});
```

`maxBatchSize`는 전송 배치 한 개에 담는 이벤트 수의 상한입니다. 기본값은 `20`이며, 유한한 숫자는 소수점을 내리고 1~20으로 조정합니다. 생략·숫자가 아닌 값·유한하지 않은 값은 `20`을 사용합니다. 클라이언트마다 초기화 시 설정을 고정합니다. flush는 큐를 여러 배치로 나눠 전송하므로, 5건을 담고 상한을 2로 설정하면 2·2·1건씩 보냅니다. 기본 fetch·사용자 지정 transport 모두 같은 건수 상한과 원래 이벤트 ID·큐 순서를 따르며, 재시도는 이미 선택한 배치와 ID를 다시 사용합니다.

기존 바이트 한도로 실제 배치가 더 작아질 수 있습니다. 수명 주기 beacon은 24,000바이트 안에서 최대 `min(maxBatchSize, 10)`건인 묶음 하나만 시도합니다. 수락된 후보만 큐에서 제거하고 나머지는 이후 전송 기회까지 보관하며 기존 beacon 허용 조건을 적용합니다. `maxQueueSize`는 버퍼와 큐가 찼을 때의 자동 flush, `flushIntervalMs`는 주기 전송을 제어합니다. 배치가 작아지면 전송 요청 수가 늘어날 수 있습니다. 전송 형식과 수집기 요구 사항은 유지합니다.

## 전달 제한

기본 메모리 큐는 50건, flush 주기는 10초입니다. 배치는 최대 20건 또는 48,000바이트입니다. 각 시도는 5초 제한이고 재시도 가능한 실패는 최대 두 번 재시도합니다. 기본 HTTP 전송에서 수집기가 429 또는 503과 `Retry-After`를 보내면 초 단위 값이나 HTTP 날짜가 가리키는 시점까지 기다린 뒤 재시도합니다. 값이 없거나 잘못됐으면 기존 250ms·500ms 간격을 적용합니다. `destroy()`로 대기를 취소할 수 있으며 대기 시간은 개별 전송의 제한 시간에 포함되지 않습니다. `maxQueueSize`, `maxBatchSize`, `flushIntervalMs`, `transportTimeoutMs`는 정해진 범위 안에서 조정할 수 있습니다. 브라우저가 beacon을 접수했거나 모든 재시도가 실패한 경우 실제 저장을 확인하려면 수집기에서 이벤트 ID를 조회하세요.

문서를 떠나는 `window.pagehide`에서도 같은 한도의 beacon을 추가로 시도합니다. 기본 트리거는 계속 `visibilitychange`입니다. 두 경로는 기존 같은 Origin·쿼리 등이 없는 endpoint·기본 transport 조건, `pauseWhileOffline`, 최대 10건·24,000바이트 한도를 공유합니다. 유효한 429·503 `Retry-After`가 있으면 이 클라이언트의 beacon과 나중에 대기열에 들어온 이벤트도 지정된 시각까지 기다리고, 뒤로/앞으로 가기 캐시에서 복원한 페이지는 그 뒤 재전송합니다. 브라우저가 수락한 후보만 큐에서 제거하므로 두 이벤트가 같은 수락 후보를 다시 보내지 않습니다. beacon이 거절되면 이벤트를 보관해 다시 시도할 수 있습니다. 뒤로/앞으로 가기 복원을 위해 문서를 캐시할 수 있는 경우에도 `pagehide`는 클라이언트를 종료하지 않으며, `destroy()`는 해당 리스너를 제거합니다.

수명 주기 이벤트와 beacon 수락은 최선형 전송이며 수집기 저장 완료를 뜻하지 않습니다. [브라우저 API 문서](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/sendBeacon#legacy_events)에서 설명하듯 모바일 브라우저 프로세스 종료 시 이벤트 자체가 발생하지 않을 수 있습니다. 이 보완 경로가 탭 종료나 프로세스 종료 시 전달을 보장하지는 않습니다.

## 경량 진입점 (`@ihyeon/browser-error-log/lite`)

자동 breadcrumb, `fetch`/`XHR`·`console.error` 계측, DOM 리소스 오류 수집, `localStorage` 영속 큐보다 번들 크기가 더 중요할 때는 하위 경로 진입점을 사용하세요.

```ts
import { init, formatEventReference } from '@ihyeon/browser-error-log/lite';

export const errorLog = init({
  project: 'my-web',
  endpoint: '/api/events',
  environment: 'production',
  release: 'my-release',
  headers: { 'X-App-Client': 'web-lite' }, // 선택 사항; 지정 시 sendBeacon 비활성화
  sampleRate: 1,
  pauseWhileOffline: true,
  deliveryStatusLimit: 20,
});

const ref = errorLog.captureExceptionWithReference(new Error('Checkout failed'));
const msgId = errorLog.captureMessage('Fallback payment method used');
```

- **포함 기능**: `init`, 전역 `error`·`unhandledrejection` 수집, `captureException`, `captureExceptionWithReference`, `captureMessage`, `flush`, `flushWithResult`, `getStats`, `getDeliveryStatus`, `destroy`, `formatEventReference`, `context`/`getContext`, `beforeSend`, `sanitizeUrl`, `sampleRate`, `maxBatchSize`, `maxQueueSize`, `flushIntervalMs`, `transportTimeoutMs`, `pauseWhileOffline`, `headers`, `Retry-After` 처리, `visibilitychange`/`pagehide` `sendBeacon` 전송(사용자 지정 `headers` 사용 시 생략).
- **제외 기능**: `persistentQueue`(`localStorage`), breadcrumb(`addBreadcrumb`, `beforeBreadcrumb`, 내비게이션/네트워크 breadcrumb), 자동 `fetch`/`XHR`/`console.error`/리소스 오류 계측, `Error.cause` 추적, React 18 개발 모드 렌더 재실행 스택 검사, `preset`, `ignoreMessages`, `dedupeIntervalMs`, `maxEventsPerMinute`, `getDiagnostics`.
- **크기 및 React 호환성**: ESM gzip 8 KiB 예산 안에서 빌드합니다(측정값 약 7.7 KiB gzip, 전체 진입점 약 16.0 KiB gzip). `@ihyeon/browser-error-log-react`의 `ErrorBoundary`와 그대로 함께 동작하며 `"sideEffects": false`로 전체 SDK의 미사용 기능이 트리 셰이킹됩니다.

## 호환성

- **모듈 형식**: `.` 및 `./lite` 하위 경로 모두 ESM(`import`)·CommonJS(`require`)·TypeScript 선언(`.d.ts`)을 제공하며 ES2020 대상으로 빌드합니다. `"sideEffects": false`를 선언하며 import 시점의 부작용은 없습니다(계측은 `init()` 호출 시 시작).
- **최소 환경**: `fetch`, `Promise`, `URL`, `AbortController`를 지원하는 ES2020 브라우저(`navigator.sendBeacon`은 지원 시 사용). 런타임 프레임워크 의존성이 없으며 React가 필요하지 않습니다.
- **검증한 브라우저·WebView**: Playwright 기반 데스크톱 Chromium·Firefox·WebKit(`npm run check:browser`), iOS 18.6 시뮬레이터 Mobile Safari, 그리고 Android 16(API 36) 에뮬레이터 System WebView(`com.google.android.webview` 133.0.6943.137)에서 전체 SDK와 `./lite` 모두 오류 수집·오프라인→온라인 동일 `eventId` 재전송·`pagehide`/`sendBeacon` 전송을 확인했습니다. 시뮬레이터/에뮬레이터 검증은 물리 실기기 검증을 대체하지 않습니다.
- **React·SSR·프레임워크**: SSR에서 import 및 `init()` 호출이 안전합니다(서버 오류를 수집하지 않는 no-op 클라이언트 반환). `@ihyeon/browser-error-log-react`와 함께 React 18·19, Next.js 16.5.1 App Router, Vite 8 SSR(`renderToString` + `hydrateRoot`), React Router v7(`<ErrorBoundary resetKey={location.pathname}>`) 클라이언트 진입점에서 동작을 확인했습니다.
- **검증하지 않은 환경**: 물리 iOS/Android 실기기, iOS `WKWebView`, Android 에뮬레이터 Chrome, 구형 ES5/IE 브라우저, Web Worker·Service Worker, SSR no-op 외 비브라우저 런타임.

## 호스팅과 비용

이 프로젝트는 관리형 모니터링 서비스가 아닌 소프트웨어를 제공합니다. 인프라는 포함되지 않습니다. 호스팅, 서버, 데이터베이스, 스토리지, 대역폭, 도메인, 백업 및 제3자 서비스는 각 운영자가 선택하고 비용을 부담합니다. 요금은 해당 제공업체가 이 프로젝트 및 유지관리자와 독립적으로 청구합니다. 자체 호스팅이 무료 인프라를 뜻하지는 않습니다.

## AI와 함께 적용하기

이 패키지에는 `ai/skills/browser-error-log/`의 휴대 가능한 `SKILL.md`와 참조, `ai/docs/ai.md`, `ai/llms.txt`, `ai/manifest.json`이 포함됩니다. 스킬 폴더 전체를 소비 프로젝트의 `.agents/skills/` 등 사용 중인 에이전트의 프로젝트 스킬 폴더로 복사하고 기존 맞춤 설정은 보존하세요. 자세한 사용법은 설치본의 `ai/docs/ai.md`, 실제 API는 설치된 타입 선언에서 확인합니다.

[0.2.13 프리셋 성능 보고서](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/preset-performance-2026-11-17.ko.md)와 [벤치마크 원시·요약 데이터](https://github.com/hyeonse-swing/browser-error-log/tree/main/docs/benchmarks/2026-11-17-presets), 재현 스크립트는 npm tarball 대신 GitHub 저장소에 보관합니다. 후속 버전에서 링크해도 0.2.13 측정값이 새 버전 수치로 바뀌지는 않습니다. 문서 제공으로 에이전트나 모델 호출이 자동 실행되지는 않습니다.
