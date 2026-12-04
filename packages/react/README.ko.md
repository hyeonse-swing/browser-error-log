# @ihyeon/browser-error-log-react

[English](https://github.com/hyeonse-swing/browser-error-log/blob/main/packages/react/README.md) | 한국어

Browser Error Log의 React Error Boundary입니다. 렌더링 오류와 React 컴포넌트 스택을 기존 브라우저 SDK 클라이언트에 전달하므로 앱의 다른 오류와 같은 수집기·정책을 사용합니다.

React peer 범위는 `>=18 <20`입니다. 이 선언이 모든 React 버전·프레임워크 검증을 뜻하지는 않습니다.

## 설치

React 앱에서 브라우저 SDK와 어댑터를 설치합니다.

```sh
npm install @ihyeon/browser-error-log @ihyeon/browser-error-log-react
```

앱에 React가 이미 설치되어 있어야 합니다. 어댑터는 React를 번들에 넣지 않습니다. 게시 패키지 대신 로컬 소스를 사용하려면 [SDK 가이드](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/ko/personal-sdk.md)에 따라 프로토콜·브라우저·React tarball을 함께 설치하세요.

## 브라우저 진입점에서 사용

앱 Origin을 허용해 저장소의 자체 호스팅 수집기를 시작합니다.

```sh
MICRO_PROJECTS=my-web MICRO_ALLOWED_ORIGINS=http://localhost:5173 npm run micro
```

브라우저 코드에서 클라이언트를 한 번 초기화하고 보호할 UI를 감쌉니다.

```tsx
import { init } from '@ihyeon/browser-error-log';
import { ErrorBoundary } from '@ihyeon/browser-error-log-react';

const errorLog = init({
  project: 'my-web',
  endpoint: 'http://127.0.0.1:4319/api/events',
  environment: 'development',
  release: 'my-release',
});

export function Root() {
  return (
    <ErrorBoundary
      client={errorLog}
      fallback={(_error, reset, _reference, referenceText) => (
        <section>
          <p>화면을 표시할 수 없습니다.</p>
          {referenceText && (
            <label>
              문의용 오류 번호
              <input readOnly value={referenceText} onFocus={e => e.currentTarget.select()} />
              <small>문의할 때 이 값을 복사해 주세요.</small>
            </label>
          )}
          <button onClick={reset}>다시 시도</button>
        </section>
      )}
    >
      <App />
    </ErrorBoundary>
  );
}
```

상세 항목을 전환할 때 자동으로 재시도하려면 Boundary에 `resetKey={itemId}`를 전달하세요. 같은 키는 현재 오류 화면을 유지합니다. 이전 오류 화면에서 받은 재시도 함수는 그 오류에만 적용됩니다.

`useDefaultFallback`을 켜면 기본 복구 화면을 사용할 수 있습니다. 다시 시도할 수 있고, 오류 참조가 있는 경우 버튼으로 복사하거나 참조를 선택해 직접 복사할 수 있어요. `fallbackLanguage="ko"`로 한국어를 선택합니다. 별도로 전달한 `fallback`이 우선합니다.

위 `App`은 앱 컴포넌트입니다. fallback은 React 노드 또는 오류, 재시도 함수, 선택적 조회 참조를 받는 함수입니다. 오류를 큐에 수락하면 현재 오류의 참조와 복사용 JSON 문자열이 나타납니다. fallback의 네 번째 인자인 문자열에는 `project`와 `eventId`만 들어가고 재시도하면 초기화됩니다. 유효한 참조가 없으면 `undefined`이며 기존 인자 세 개를 받는 fallback도 그대로 사용할 수 있습니다. 참조를 지원하지 않는 클라이언트에서는 재시도만 표시합니다. `null`·`false`처럼 Error가 아닌 값도 fallback에서는 `Error`로 변환하며 원래 던진 값은 SDK에 그대로 전달합니다. reset은 Boundary의 오류 상태를 지우고 자식을 다시 렌더링하므로 원인 상태가 그대로라면 다시 실패할 수 있습니다. fallback이 없으면 실패한 Boundary는 아무것도 렌더링하지 않습니다.

fallback에 표시한 문자열을 직접 운영하는 뷰어의 **이벤트 타임라인**에서 **검색**에 붙여 넣으면 해당 저장 기록을 엽니다. 선택한 기간보다 오래된 기록도 조회합니다. 큐에서 참조를 받은 것만으로 수집기에 저장됐다고 판단하지 마세요.

`onCapture={({ project, eventId }) => showReportId(project, eventId)}`를 전달하면 오류 안내 화면이나 문의 양식에 조회용 식별자를 표시할 수 있습니다. `showReportId`는 앱에서 구현합니다. 클라이언트가 `captureExceptionWithReference`를 지원하고 오류를 큐에 수락하면 콜백이 실행됩니다. 실제 저장 여부는 수집기에서 확인할 수 있습니다.

SSR 프레임워크에서는 클라이언트 진입점을 사용하세요. 서버에서 SDK를 import할 수는 있지만 서버 오류를 수집하지 않습니다. 이 Boundary는 React가 `componentDidCatch`에 전달한 오류를 처리합니다. 앱에서 처리한 오류에는 `captureException`을 사용하고 전역 JavaScript·Promise·네트워크 오류에는 기본 SDK를 사용하세요. 네이티브 크래시나 서버 오류 처리기는 아닙니다.

수집 기록은 `http://127.0.0.1:4319/`에서 확인할 수 있습니다. 외부 배포에는 자체 HTTPS 수집기와 [자체 호스팅 가이드](https://github.com/hyeonse-swing/browser-error-log/blob/main/docs/ko/micro-server.md)를 사용하세요. 뷰어 암호를 브라우저 코드에 넣지 마세요.

## 호스팅과 비용

인프라는 포함되지 않습니다. 호스팅, 서버, 데이터베이스, 스토리지, 대역폭, 도메인, 백업 및 제3자 서비스는 각 운영자가 선택하고 비용을 부담합니다. 요금은 해당 제공업체가 이 프로젝트 및 유지관리자와 독립적으로 청구합니다.

## AI와 함께 적용하기

이 패키지에는 `ai/skills/browser-error-log/`의 휴대 가능한 `SKILL.md`와 참조가 포함됩니다. 폴더 전체를 소비 프로젝트의 `.agents/skills/` 등 사용 중인 에이전트의 프로젝트 스킬 폴더로 복사하고 기존 맞춤 설정은 보존하세요. 자세한 사용법은 설치본의 `ai/docs/ai.md`, 실제 API는 설치된 타입 선언에서 확인합니다.

`ai/docs/preset-performance-2026-11-17.ko.md`와 `ai/docs/benchmarks/`에는 브라우저 SDK **0.2.13**의 실측·원시값이 있습니다. 후속 패키지에 포함돼도 새 버전의 성능 수치로 바뀌지 않습니다. 문서 제공으로 에이전트나 모델 호출이 자동 실행되지는 않습니다.
