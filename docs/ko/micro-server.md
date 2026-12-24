# 마이크로 서버 자체 호스팅

[English](../micro-server.md) | 한국어

마이크로 서버는 SDK 이벤트를 받아 운영자가 관리하는 디스크에 기록하는 단일 프로세스 Node.js 24 예제입니다. SQLite 모드는 뷰어와 조회 API를 제공하고 JSONL 모드는 나중에 오프라인 분석할 수 있는 크기 제한 회전 로그를 남깁니다. 런타임에는 Node 내장 기능을 사용하며 관리형 DB나 큐가 포함되지 않습니다.

[2026년 10월 보안 수정](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases)이 포함된 Node.js 24.22.1 또는 그 이후의 24.x 패치 버전을 사용하세요. nvm을 쓴다면 저장소 루트에서 `nvm install`과 `nvm use`를 실행해 `.nvmrc`의 버전을 선택하세요.

## 저장 모드

| 모드 | 현재 동작 | 기본 상한 |
| --- | --- | --- |
| `sqlite` (기본) | 영속 SQLite 파일, 뷰어, 목록·상세 API | 수신 후 7일, 10,000건, DB 본체 64 MiB |
| `jsonl` | 이벤트 한 건당 한 줄의 회전 로그, 온라인 조회·뷰어 없음 | 파일당 8 MiB, 현재 파일 포함 3개 |

두 모드 모두 재시작 후 보존하려면 영속 데이터 디렉터리가 필요합니다. SQLite의 64 MiB는 DB 본체만 제한하며 롤백 저널, OS 파일, 백업, 프록시 로그에는 별도 공간이 필요합니다. JSONL 회전은 가장 오래된 파일을 버립니다. 재시도한 이벤트가 여러 줄 남을 수 있으며 내보내기에서 `(project, eventId)`로 중복을 제거합니다.

JSONL 파일 크기나 개수 한도를 낮춘 뒤 기존 로그가 새 한도를 넘으면, 저장 완료된 기록을 임의로 삭제하지 않고 시작을 중단합니다. 수집기를 중지하고 기존 로그를 데이터 디렉터리 밖에 보관하거나 이전 한도를 복원한 뒤 재시작하세요. 현재 파일 끝의 불완전한 줄을 복구하는 동작은 유지됩니다.

## 로컬 실행

저장소 루트에서 실행합니다.

```sh
npm ci
npm run micro
```

뷰어는 `http://127.0.0.1:4319/`, 전송 예제는 `/install.html`입니다. 수신 주소는 `http://127.0.0.1:4319/api/events`이고 SQLite 파일은 `.data/micro-server/events.sqlite`에 있습니다. 예제 이벤트를 보내고 `my-web` 프로젝트를 새로고침하세요. 이후에는 `npm run start:micro`를 사용합니다. Node 24의 내장 SQLite API는 experimental 경고를 표시할 수 있습니다.

기본 listener는 `127.0.0.1`이므로 자신의 컴퓨터에서만 접근합니다. `http://localhost:5173`의 다른 앱을 연결할 때는 프로젝트와 정확한 브라우저 Origin을 지정합니다.

```sh
MICRO_PROJECTS=my-web \
MICRO_ALLOWED_ORIGINS=http://localhost:5173 \
npm run start:micro
```

[SDK 설치 가이드](personal-sdk.md)에 따라 `endpoint: 'http://127.0.0.1:4319/api/events'`를 설정하세요. Origin은 scheme·host·port를 모두 비교하며 `localhost`와 `127.0.0.1`은 다릅니다. 프로젝트 ID와 Origin은 쉼표로 여러 개 지정할 수 있습니다. 프로젝트 ID는 영문·숫자로 시작하는 1~64자의 ASCII 영문·숫자·`.`·`_`·`-`입니다. Origin과 프로젝트는 인증 수단이 아닙니다.

## SQLite·JSONL 오프라인 내보내기

`npm run build:micro`로 한 번 빌드합니다. 일관된 파일 스냅샷을 위해 수집기를 중지한 뒤 내보내세요. 기본 SQLite 저장소는 다음과 같이 내보냅니다.

```sh
npm run export:logs -- .data/micro-server .data/exported-events.json
npm run dev
```

SQLite 내보내기는 기존 `events.sqlite`를 읽기 전용으로 열고 DB를 새로 만들거나 보관 정책에 따라 기록을 삭제하지 않습니다. 발생 시각·이벤트 ID·프로젝트의 내림차순으로 최신 이벤트를 선택하고 목적지 파일을 덮어쓰지 않습니다. 서버의 보관 기간·건수 상한으로 이미 삭제된 기록을 복원할 수 없어 `partial: true`를 표시합니다. DB가 없거나 이벤트가 잘못됐거나 행이 크기 상한을 넘으면 출력 전에 중단합니다.

회전 JSONL 로그를 사용하려면 다음과 같이 실행합니다.

```sh
MICRO_STORAGE=jsonl MICRO_DATA_DIR=.data/micro-logs npm run start:micro
```

수신 API와 `/install.html`은 계속 사용할 수 있습니다. `/`에는 로그 모드 안내가 보이고 목록·상세 API는 `501`을 반환합니다. 현재 기록은 `events.jsonl`, 이전 기록은 `events.1.jsonl`, `events.2.jsonl`입니다. SQLite의 일 단위 보관 규칙은 적용되지 않습니다. 수집기를 중지한 뒤 내보냅니다.

```sh
npm run export:logs -- .data/micro-logs .data/exported-events.json
npm run dev
```

디렉터리에 한 저장소만 있으면 자동으로 선택합니다. `events.sqlite`와 JSONL 파일이 함께 있으면 목적지 뒤에 `--storage=sqlite` 또는 `--storage=jsonl`을 붙여 명시적으로 선택하세요. JSONL만 있는 디렉터리에서는 기존 두 위치 인자 명령을 그대로 사용할 수 있습니다.

로컬 뷰어의 JSON 가져오기에서 `.data/exported-events.json`을 엽니다. 두 방식 모두 최대 10,000건·JSON 10 MiB, 입력 128 MiB, 이벤트 행당 128 KiB로 제한합니다. SQLite도 `partial: true`를 표시하며, JSONL은 회전으로 이전 기록이 없어졌을 수 있어 같은 표시를 유지합니다. JSONL 마지막 줄이 잘렸다면 보고 후 건너뛰고 중간 줄이 손상됐다면 오류입니다. JSON 가져오기는 브라우저 안에서만 동작하며 서버 DB를 복원하지 않습니다.

## 외부에 노출하기

`npm run build:micro`는 Node.js 24에서 실행하는 독립 폴더 `dist/micro-server/`를 만듭니다. 폴더 전체를 호스트에 복사하고 `node server.mjs`로 실행하세요. `MICRO_DATA_DIR`은 빌드 폴더 밖의 영속 디스크에 둡니다. 단일 프로세스·단일 디스크 설계이므로 여러 replica가 같은 데이터 경로를 공유하게 하지 마세요.

기존 호스트 배포는 호스트의 Node.js 런타임을 24.22.1 또는 그 이후의 24.x 패치 버전으로 업데이트하고 서버 프로세스를 재시작하세요. 기존 컨테이너 배포는 갱신된 기반 이미지를 pull하고 마이크로 서버 이미지를 다시 빌드한 뒤 컨테이너를 재생성하세요. 교체 중에는 영속 데이터 디렉터리나 Compose named volume을 그대로 연결하고 볼륨을 삭제하지 마세요. 배포된 SDK 패키지를 업데이트해도 서버의 Node.js 런타임은 업데이트되지 않습니다.

[Compose 예제](../../examples/micro-server/compose.yaml)는 Caddy HTTPS와 named volume을 사용합니다. 도메인 DNS를 설정하고 프로젝트·Origin을 정확히 지정하세요.

```sh
export MICRO_DOMAIN=errors.example.com
export MICRO_ALLOWED_ORIGINS=https://my-site.example.com
export MICRO_PROJECTS=my-web
read -r -s MICRO_VIEWER_PASSWORD
export MICRO_VIEWER_PASSWORD
docker compose -f examples/micro-server/compose.yaml up -d --build
```

뷰어 Basic 인증 사용자명은 `viewer`입니다. 암호는 16자 이상으로 설정해 호스트 비밀 관리 수단에 보관하고 SDK나 공유 명령 출력에 넣지 마세요. `0.0.0.0` 바인딩 또는 `MICRO_PUBLIC_URL` 설정 시 HTTPS 공개 Origin, 암호, 명시적 프로젝트·허용 Origin이 필요합니다. loopback 서버를 reverse proxy로 공개해도 같은 규칙이 적용됩니다. 수신 API에는 브라우저 비밀 키가 없으므로 project·Origin 확인만으로 위조 이벤트를 모두 막을 수 없습니다. 조회 접근, 노출, 보관, 백업, 복구 정책을 검토하세요. 외부 TLS와 호스트 부하는 로컬 검사만으로 검증되지 않습니다.

인프라는 포함되지 않습니다. 호스팅, 서버, 데이터베이스, 스토리지, 대역폭, 도메인, 백업 및 제3자 서비스는 각 운영자가 선택하고 비용을 부담합니다. 요금은 해당 제공업체가 이 프로젝트 및 유지관리자와 독립적으로 청구합니다. 임시 디스크 호스트는 교체 후 SQLite·JSONL 파일을 보존할 수 없습니다. 이 가이드는 특정 업체 가격이나 무료 요금제를 약속하지 않습니다.

## 상한과 검증

| 변수 | 기본값 | 의미 |
| --- | --- | --- |
| `MICRO_STORAGE` | `sqlite` | `jsonl`로 바꾸면 로그 전용 |
| `MICRO_DATA_DIR` | `.data/micro-server` | 영속 데이터 디렉터리 |
| `MICRO_PORT` | `4319` | 서버 포트 |
| `MICRO_RETENTION_DAYS` | `7` | SQLite 수신 시각 기준 보관 |
| `MICRO_MAX_EVENTS` | `10000` | SQLite 이벤트 건수 상한 |
| `MICRO_MAX_DB_MB` | `64` | SQLite 본체 MiB 상한 |
| `MICRO_LOG_FILE_MB` | `8` | JSONL 파일당 MiB |
| `MICRO_LOG_FILES` | `3` | 현재 파일 포함 JSONL 파일 수 |
| `MICRO_REQUESTS_PER_MINUTE` | `120` | 프로세스 전체 요청 제한 |

수신은 요청당 64 KiB·100건을 넘을 수 없습니다. SQLite 배치도 `MICRO_MAX_EVENTS`를 넘을 수 없습니다. 요청 크기·배치 용량 초과는 `413`, 속도 제한은 `429`, 저장 실패는 `503`입니다. SDK의 제한된 재시도가 끝나면 데이터가 유실될 수 있습니다. `npm run check:micro`는 SQLite 재시작 후 보존, 조회 인증, JSONL 기록·내보내기를 빌드하여 검증합니다. HTTPS, 백업·복구, 운영 부하는 실제 배포 환경에서 확인하세요.

### 정제와 보관

수집기는 v1 이벤트를 저장하기 전에 정제하고 과거 SQLite 레코드를 읽을 때도 다시 정제합니다. 내보내기 명령과 뷰어 다운로드는 필요한 정보만 남긴 공유용 JSON을 기본으로 사용합니다. 이벤트 참조와 오프라인 소스맵용 생성 위치를 유지하며 사용자 에이전트, 사용자 지정 맥락, 작업 기록 데이터, 스택 설명과 로컬 파일 경로는 생략합니다. 내부 진단용 정제본이 필요하면 `export.mjs`에 `--include-diagnostics`를 추가하세요. 공유 전 파일 내용을 확인하세요.

POSIX 환경에서 새 데이터 폴더와 이벤트 파일은 소유자만 접근할 수 있게 생성합니다. 기존 파일, 폴더와 백업은 호스트 또는 볼륨에서 접근 권한을 관리하세요. 예전 SQLite·JSONL 파일에는 정제 전 데이터가 남을 수 있습니다. 기존 저장소를 폐기할 때는 수집기를 중지한 뒤 파일을 정리하고 백업과 다운로드 사본에도 같은 삭제 기준을 적용하세요. JSONL은 파일을 순환하고 SQLite는 수신 시각과 이벤트 수에 따라 삭제합니다. 선택형 브라우저 큐는 같은 출처의 스크립트에서 접근할 수 있습니다. 클라이언트의 `destroy()`는 해당 클라이언트의 대기 항목을 삭제합니다. 더 이상 사용하는 앱이 없다면 해당 사이트의 localStorage에서 Browser Error Log 큐 키를 지우세요.
