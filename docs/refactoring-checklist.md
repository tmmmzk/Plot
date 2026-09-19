# Plot 리팩토링 체크리스트

작성일: 2026-09-19

## 범위와 판단 기준

현재 저장소를 검토해 정리한 작업 목록이다. 프론트엔드를 상세히 다루고, 앞서 확인한 백엔드 개선 사항도 포함한다. 체크박스는 구현 완료 여부를 의미하며, 이번 검토에서는 애플리케이션 코드를 변경하지 않았다.

파일 길이 자체보다 책임 혼합, 의존성 방향, 데이터 정합성, 변경 영향 범위를 기준으로 우선순위를 매겼다. 구조적으로 확인한 문제와 추가 검증할 후보를 구분한다. 성능 문제는 실측 없이 확정하지 않는다.

| 우선순위 | 의미 |
| --- | --- |
| P1 | 데이터 처리·캐시·의존성 등 먼저 정리할 기반 |
| P2 | 화면과 기능의 책임 분리, 유지보수 비용 개선 |
| P3 | 스타일·공통 도구·개발 규칙의 점진적 정리 |

## 프론트엔드

### FE-01. 서버 상태와 캐시 갱신 정책 통합 — P1

근거: [trackingCache.ts](../frontend/src/lib/trackingCache.ts), [ListsScreen.tsx](../frontend/src/features/lists/ListsScreen.tsx), [ProviderSettings.tsx](../frontend/src/features/settings/ProviderSettings.tsx)

감상 기록에는 공통 무효화 함수가 있지만, 다른 기능은 화면마다 query key와 캐시 변경 대상을 직접 관리한다. `mediaLists`, `mediaList`, `media-trackings`처럼 명명 방식도 혼재한다.

- [ ] 기능별 query key 생성 함수를 만들고 목록·상세·하위 데이터 키를 명시한다.
- [ ] 조회 함수와 staleTime 등 옵션을 기능별 query 모듈로 모은다.
- [ ] 생성·수정·삭제 후 캐시 반영을 기능별 mutation hook으로 이동한다.
- [ ] 감상 기록·이미지·리스트·제공자 변경 각각의 갱신 대상 표를 작성한다.
- [ ] 관련 없는 작품까지 다시 조회하는지 확인하고 필요한 범위로 제한한다.
- [ ] 기존 `preferencesMutationScope`의 설정 저장 직렬화 정책을 유지한다.

완료 기준: 화면이 캐시 키 문자열과 갱신 대상을 직접 나열하지 않으며, 저장 후 목록·상세·통계 사이에 이전 값이 남지 않는다.

### FE-02. 여러 요청으로 구성된 저장의 부분 성공 처리 — P1

근거: [NotificationSettings.tsx](../frontend/src/features/settings/NotificationSettings.tsx), [ListsScreen.tsx](../frontend/src/features/lists/ListsScreen.tsx), [MediaArtworkDialog.tsx](../frontend/src/features/detail/MediaArtworkDialog.tsx)

알림 활성화와 규칙 저장, 리스트 내용과 표지 저장, 포스터와 배경 저장이 각각 순차 요청으로 처리된다. 뒤 요청이 실패하면 앞 요청의 변경은 남을 수 있다.

- [ ] 저장 작업별로 원자적으로 묶어야 할 변경과 독립적으로 저장할 변경을 구분한다.
- [ ] 알림 활성화·규칙처럼 하나의 DB 작업으로 묶을 수 있는 변경은 백엔드와 함께 통합한다.
- [ ] 이미지 업로드 등 분리된 작업은 성공한 단계와 실패한 단계를 보존한다.
- [ ] 실패 후 서버의 실제 상태를 캐시에 반영하고 재시도 범위를 명확히 한다.
- [ ] 전체 실패처럼 보이는 안내와 성공 토스트의 잘못된 노출을 방지한다.
- [ ] 두 번째 요청 실패 및 재시도 시나리오를 검증한다.

완료 기준: 사용자가 저장 실패 후 무엇이 반영됐는지 알 수 있고, 재시도가 불필요한 중복 작업을 만들지 않는다.

### FE-03. App의 데이터·이동·레이아웃 책임 분리 — P1

근거: [App.tsx](../frontend/src/app/App.tsx)

447줄의 App에 부트스트랩, 라이브러리 가공, 권한에 따른 이동, URL 보정, 초기 설정 이동, 배경 표시, 메뉴와 화면 렌더링이 함께 있다.

- [ ] 부트스트랩과 인증 이후 데이터 구성을 전용 hook으로 분리한다.
- [ ] 최신 기록·부모/시즌 기록·미디어별 개수 계산을 순수 selector로 분리한다.
- [ ] 상세 진입과 카탈로그→라이브러리 이동 규칙을 한곳으로 모은다.
- [ ] 초기 설정·권한·기존 URL 보정의 우선순위를 명시한다.
- [ ] 데스크톱 사이드바와 앱 레이아웃을 별도 컴포넌트로 분리한다.
- [ ] 화면별 렌더링 분기를 분리해 App에 전체 화면의 세부 props 조립이 집중되지 않게 한다.

완료 기준: 인증·이동·레이아웃 변경이 서로의 구현을 수정하지 않고 가능하다. 계정 전환 시 캐시 격리 동작은 유지한다.

### FE-04. URL 해석과 화면 이동 규칙 정리 — P2

근거: [routing.ts](../frontend/src/app/routing.ts), [main.tsx](../frontend/src/main.tsx), [AuthScreen.tsx](../frontend/src/features/auth/AuthScreen.tsx)

일반 화면은 자체 라우터, 공개 리스트는 main의 pathname 정규식, 로그인 화면은 별도 인증 이동 함수와 이벤트 구독을 사용한다. 카탈로그 이동에는 URL 데이터와 history state도 함께 사용한다.

- [ ] 공개·인증·일반 화면의 경로 해석 규칙을 명시적인 경계 안에 모은다.
- [ ] URL 파싱·직렬화를 window와 분리된 순수 함수로 만든다.
- [ ] 상세 경로의 식별자와 화면 표시용 초기 데이터를 구분한다.
- [ ] 기존 링크 호환과 URL 정규화 규칙을 별도로 정리한다.
- [ ] 직접 진입·새로고침·뒤로가기·앞으로가기·시즌 전환을 검증한다.
- [ ] 잘못된 경로, 인코딩, ID, 검색 페이지 입력의 처리 규칙을 통일한다.

완료 기준: 동일한 URL은 진입 경로와 무관하게 같은 화면을 가리킨다. 라우터 라이브러리 교체는 필수 작업으로 삼지 않는다.

### FE-05. 리스트 화면과 편집 상태 분리 — P2

근거: [ListsScreen.tsx](../frontend/src/features/lists/ListsScreen.tsx)

649줄에 목록·상세·생성·수정·삭제·표지·작품 선택·정렬이 함께 있다. 일부 캐시 반영과 이동은 다이얼로그를 닫는 함수에서 수행한다.

- [ ] 목록 화면과 상세 화면의 표시 책임을 분리한다.
- [ ] 리스트 정보 편집, 작품 검색·선택, 순서 편집을 독립 컴포넌트로 옮긴다.
- [ ] 저장 성공 처리와 다이얼로그 닫기·애니메이션 완료 처리를 분리한다.
- [ ] 여러 boolean으로 표현한 편집 상태 중 동시에 열리면 안 되는 상태를 명시한다.
- [ ] 리스트 변경 후 membership·목록·상세 갱신을 FE-01의 공통 정책으로 옮긴다.

완료 기준: 다이얼로그를 닫는 방식과 관계없이 저장 결과가 일관되게 반영된다.

### FE-06. 알림 설정의 제공자 정의·폼·저장 분리 — P2

근거: [NotificationSettings.tsx](../frontend/src/features/settings/NotificationSettings.tsx), [notifications/config.py](../backend/apps/notifications/config.py)

843줄에 제공자 목록, 연결 필드, 입력 변환, 일정 편집, 서버 상태 갱신과 다이얼로그가 들어 있다.

- [ ] 제공자별 표시 정보·필드·기본값을 전용 정의 파일로 이동한다.
- [ ] 연결 정보 입력과 일정 편집을 분리한다.
- [ ] draft 생성·변경 감지·요청 payload 변환을 순수 함수로 분리한다.
- [ ] 채널/규칙 조회와 저장을 전용 hook으로 옮긴다.
- [ ] 프론트와 서버의 제공자 종류·필수 필드·공개 필드가 일치하는지 검사한다.
- [ ] 비밀값 마스킹과 기존 연결 정보 유지 동작을 보존한다.

완료 기준: 제공자 하나를 추가할 때 대형 화면의 여러 조건문을 수정하지 않아도 된다.

### FE-07. 상세 화면의 데이터 조합과 표시 모델 정리 — P2

근거: [DetailScreen.tsx](../frontend/src/features/detail/DetailScreen.tsx), [CatalogDetailScreen.tsx](../frontend/src/features/detail/CatalogDetailScreen.tsx), [useLibraryDetailStructure.ts](../frontend/src/features/detail/useLibraryDetailStructure.ts), [seasonOverview.ts](../frontend/src/features/detail/seasonOverview.ts)

상세 화면은 이미 여러 컴포넌트로 분리되어 있다. 남은 대상은 작품·시즌·구조·기록 조회 결과를 조합하는 로직과 화면 동작이다.

- [ ] 라이브러리 상세의 조회·새로고침·캐시 갱신을 전용 hook으로 모은다.
- [ ] 선택 시즌의 제목·포스터·메타데이터 계산을 표시 모델로 정리한다.
- [ ] 기존 seasonOverview와 구조 hook을 활용하고 같은 규칙을 새로 만들지 않는다.
- [ ] 카탈로그와 라이브러리의 공통 표시만 재사용하고 저장·권한 차이는 명시적으로 유지한다.
- [ ] 시즌 변경 중 이전 데이터 표시와 로딩·오류 처리 기준을 검증한다.

완료 기준: 화면 JSX 안에서 데이터 병합과 업무 규칙을 반복하지 않는다.

### FE-08. 공용 media 유틸리티 분리 — P2

근거: [media.ts](../frontend/src/lib/media.ts)

677줄에 미디어 정의, 기본 설정, 기록 선택, 검색 요약, 진행도, 상세 메타데이터, 날짜와 시간 표시가 모여 있다.

- [ ] 미디어 종류·상태 정의와 사용자 기본 설정을 분리한다.
- [ ] 라이브러리 selector와 감상 진행도 계산을 분리한다.
- [ ] 검색 결과 요약과 상세 메타데이터 표시 함수를 각 기능으로 옮긴다.
- [ ] 날짜·시간·숫자 포맷 함수를 순수 공통 모듈로 정리한다.
- [ ] 기존 경로 재수출은 필요한 전환 기간에만 사용한다.

완료 기준: 날짜 표시를 사용하는 코드가 미디어 UI 전체 정의에 의존하지 않는다.

### FE-09. API와 타입의 기능별 경계 정리 — P2

근거: [api/index.ts](../frontend/src/api/index.ts), [types.ts](../frontend/src/types.ts), [api/security.ts](../frontend/src/api/security.ts)

대부분의 API와 타입이 각각 620줄, 660줄 파일에 모여 있다. 보안 API는 이미 별도 파일이므로 같은 방향으로 점진적으로 확장할 수 있다.

- [ ] 인증·환경설정·라이브러리·감상 기록·리스트·알림·카탈로그 API를 분리한다.
- [ ] 서버 응답 타입과 폼 draft·화면 표시 타입을 구분한다.
- [ ] 공통 미디어 식별자와 상태 타입의 중복 선언을 줄인다.
- [ ] 서버 스키마에서 타입 생성 또는 계약 검사를 도입할 범위를 정한다.
- [ ] 거대한 index 재수출에만 의존하지 않도록 기능 간 import 규칙을 정한다.

완료 기준: 기능 하나의 API 변경이 해당 기능 모듈과 계약 검증 안에서 처리된다.

### FE-10. API 오류·취소·시간 제한 처리 점검 — P2

근거: [api/client.ts](../frontend/src/api/client.ts)

공통 클라이언트는 이미 존재한다. 다만 CSRF 준비는 본 요청의 타임아웃·취소 처리 전에 실행되고, 오류 detail은 문자열일 때만 해석한다. 본문 읽기도 현재 fetch 타이머 범위 밖에 있다.

- [ ] CSRF 준비·fetch·본문 읽기 중 어디까지 시간 제한을 적용할지 명시한다.
- [ ] 화면 이동에 따른 취소와 실제 시간 초과를 구분하는 현재 정책을 유지·검증한다.
- [ ] 구조화된 필드 검증 오류를 사용자에게 전달할 공통 형식을 마련한다.
- [ ] 일반적인 400 오류에 호스트 설정 안내가 사용되는 fallback을 구분한다.
- [ ] 잘못된 JSON 응답과 빈 응답의 처리 기준을 정한다.

완료 기준: 같은 오류가 화면마다 다르게 해석되지 않고, 취소한 요청이 실패 알림으로 표시되지 않는다.

### FE-11. 이미지 편집의 공통 처리와 단계 상태 정리 — P2

근거: [MediaArtworkDialog.tsx](../frontend/src/features/detail/MediaArtworkDialog.tsx), [AvatarCropDialog.tsx](../frontend/src/features/settings/AvatarCropDialog.tsx), [ArtworkCropStage.tsx](../frontend/src/components/artwork/ArtworkCropStage.tsx), [artwork.ts](../frontend/src/lib/artwork.ts)

작품 이미지용 공통 컴포넌트는 이미 있다. 아바타와 작품 편집에는 object URL 수명 관리, 변환, 비동기 처리 상태 같은 유사한 처리가 남아 있다.

- [ ] object URL 생성·해제와 canvas 결과 변환 중 실제로 겹치는 부분만 공통화한다.
- [ ] 선택→자르기→초점→저장 단계와 뒤로가기 시 유지할 값을 명시한다.
- [ ] 크기·비율·출력 포맷은 용도별 설정으로 유지한다.
- [ ] 취소·파일 교체·변환 실패·업로드 실패 시 상태 복원을 검증한다.

완료 기준: 화면별 비율과 기능을 유지하면서 이미지 자원과 비동기 상태를 일관되게 관리한다.

### FE-12. CSS의 소유권과 반응형 규칙 정리 — P2

근거: [styles.css](../frontend/src/styles.css), [detail.css](../frontend/src/styles/detail.css), [dialogs-settings.css](../frontend/src/styles/dialogs-settings.css), [responsive.css](../frontend/src/styles/responsive.css), [mobile.css](../frontend/src/styles/mobile.css)

상세 CSS는 2,602줄, 다이얼로그·설정 CSS는 1,605줄이다. 반응형 규칙이 기능별 파일과 전역 responsive/mobile 파일에 분산되어 있다.

- [ ] 상세 hero·기록·구조·다이얼로그 등 실제 UI 책임에 맞춰 스타일을 분리한다.
- [ ] 각 컴포넌트의 기본·반응형 규칙을 같은 소유 위치에 둔다.
- [ ] 중복 selector와 덮어쓰기 순서를 조사한 뒤 불필요한 규칙을 제거한다.
- [ ] 전역 파일은 디자인 토큰·기본 요소·앱 공통 레이아웃 중심으로 줄인다.
- [ ] 간격·색·레이어·모션 값에서 반복되는 값만 토큰화한다.
- [ ] 주요 화면의 데스크톱·모바일·라이트·다크 표시를 비교한다.

완료 기준: 특정 컴포넌트의 모바일 모양을 바꾸기 위해 여러 전역 파일의 우선순위를 추적하지 않는다.

### FE-13. 다이얼로그·모바일 메뉴의 상호작용 검증 — P3

근거: [DialogFrame.tsx](../frontend/src/components/dialog/DialogFrame.tsx), [MobileChrome.tsx](../frontend/src/components/layout/MobileChrome.tsx)

DialogFrame에는 포커스 이동·복귀, Tab 순환, Escape, body 스크롤 잠금이 이미 구현되어 있다. 누락으로 단정하지 않고 중첩·전환 상황을 검증할 대상으로 본다.

- [ ] 다이얼로그와 모바일 메뉴가 겹치는 경우 닫기·포커스·스크롤 정책을 검증한다.
- [ ] 저장 중 닫기 제한과 닫기 애니메이션 완료가 저장 성공 처리와 분리되어 있는지 확인한다.
- [ ] 키보드 탐색과 reduced-motion 환경에서 단계 전환을 확인한다.
- [ ] 실제 중복이 확인된 overlay 제어만 공통 hook으로 추출한다.

완료 기준: 중첩 UI를 닫은 뒤 포커스와 스크롤이 올바르게 복구된다.

### FE-14. 프론트 테스트 실행 기반과 통합 흐름 보강 — P1

근거: [load-source.cjs](../frontend/tests/load-source.cjs), [search-pagination.test.cjs](../frontend/tests/search-pagination.test.cjs), [setup.test.cjs](../frontend/tests/setup.test.cjs)

현재 테스트는 TS를 직접 변환하고 import를 대체하는 자체 로더를 사용한다. 행동을 검증하는 테스트는 유지하되, 파일 위치와 수동 mock 조립에 대한 결합을 줄일 필요가 있다.

- [ ] 실제 모듈 해석을 사용하는 테스트 환경으로 옮길 범위를 정한다.
- [ ] 순수 함수 테스트와 UI·서버 상태 통합 테스트를 구분한다.
- [ ] 파일 이동 시 수동 import mock 변경이 과도하게 발생하는 테스트부터 전환한다.
- [ ] 기록 변경→목록·상세·통계 갱신 흐름을 검증한다.
- [ ] 리스트 저장 부분 실패, 알림 저장 재시도, 상세 URL 직접 진입을 검증한다.
- [ ] 다이얼로그 포커스와 모바일 메뉴는 실제 DOM 또는 브라우저 환경에서 확인한다.
- [ ] 기존 인증 세션·검색 페이지·초기 설정 테스트를 유지한다.

완료 기준: 파일 구조 변경에 덜 민감하고 실제 사용자 흐름의 회귀를 잡는다. 구현을 그대로 복제한 테스트는 추가하지 않는다.

### FE-15. 정적 검사와 import 경계 마련 — P3

근거: [package.json](../frontend/package.json), [tsconfig.json](../frontend/tsconfig.json), [CI](../.github/workflows/container-images.yml)

TypeScript strict와 CI의 테스트·빌드는 이미 있다. 현재 package scripts에는 별도 lint 명령이 없다.

- [ ] React hook 규칙, 사용하지 않는 코드, import 경계를 검사할 최소 규칙을 정한다.
- [ ] query·mutation 공통화 이후 화면에서 직접 캐시 정책을 추가하지 않도록 규칙을 문서화한다.
- [ ] 순환 의존성 검사를 도입할 범위를 정한다.
- [ ] 포맷 변경만으로 대규모 diff가 생기지 않게 변경 파일부터 적용한다.
- [ ] 도입한 검사만 CI에 연결하고 기존 테스트·타입·빌드 검사를 유지한다.

완료 기준: 정리한 구조가 다시 무너지기 쉬운 변경을 자동 검사에서 확인할 수 있다.

### FE-16. 전체 라이브러리 의존과 성능 측정 — P3, 측정 후 결정

근거: [App.tsx](../frontend/src/app/App.tsx), [NotificationSettings.tsx](../frontend/src/features/settings/NotificationSettings.tsx)

App은 전체 라이브러리를 받아 여러 화면용 배열과 인덱스를 만든다. 알림 설정도 전체 라이브러리 query를 사용한다. 동일 query key의 캐시 공유가 있으므로 이것만으로 중복 네트워크 요청이나 성능 장애라고 단정할 수 없다.

- [ ] 라이브러리 크기별 부트스트랩 응답 크기와 렌더링 시간을 측정한다.
- [ ] 목록 정렬·필터·재계산과 긴 목록 DOM 비용을 확인한다.
- [ ] 병목이 확인되면 selector 공유, 서버 집계, 페이지네이션 또는 가상화 중 필요한 것만 적용한다.
- [ ] 권한 판단과 상세 URL 처리가 전체 목록 로딩에 얼마나 의존하는지 점검한다.

완료 기준: 측정 결과와 변경 전후 수치로 성능 작업의 필요성과 효과를 설명할 수 있다.

## 백엔드

### BE-01. media API의 순환 의존성 제거 — P1

근거: [media/api.py](../backend/apps/media/api.py), [api_routes/library.py](../backend/apps/media/api_routes/library.py)

분리된 라우트가 api.py에서 대부분의 의존성을 가져오고, api.py는 다시 라우트를 가져온다.

- [ ] 응답 직렬화, 메타데이터 갱신, 라이브러리 업무 처리를 분리한다.
- [ ] 라우트는 모델·스키마·서비스를 실제 소유 모듈에서 가져오게 한다.
- [ ] 라우터 조립 위치를 분리하고 역방향 import를 제거한다.
- [ ] `apps.media.api.*`를 mock하는 테스트를 새 서비스 경계에 맞춘다.

완료 기준: 라우트→서비스→모델/제공자의 의존성 방향이 유지된다.

### BE-02. 제공자 어댑터의 공통 기반 분리 — P1

근거: [search.py](../backend/apps/providers/search.py), [adapters/tmdb.py](../backend/apps/providers/adapters/tmdb.py), [structure.py](../backend/apps/providers/structure.py), [registry.py](../backend/apps/providers/registry.py)

- [ ] 검색 결과 타입·예외·HTTP 클라이언트·캐시 유틸리티를 독립 모듈로 이동한다.
- [ ] search와 adapters 사이의 양방향 import를 제거한다.
- [ ] 다른 기능이 search의 private 함수를 가져오는 구조를 정리한다.
- [ ] 제공자별 검색·상세·구조 호출을 기존 registry와 연결할 범위를 정한다.

완료 기준: 어댑터를 검색 조립 코드와 독립적으로 테스트할 수 있다.

### BE-03. 외부 요청과 DB 잠금 범위 분리 — P1

근거: [api_routes/library.py](../backend/apps/media/api_routes/library.py)의 `_refresh_library_item`

- [ ] 제공자 상세·구조 조회를 행 잠금이 유지되는 구간에서 분리한다.
- [ ] 수집 결과 반영은 짧은 트랜잭션에서 수행한다.
- [ ] 수집 중 다른 요청이 갱신한 데이터의 충돌 처리 기준을 정한다.
- [ ] 제공자 지연·실패·동시 새로고침을 검증한다.

완료 기준: 외부 API 응답을 기다리는 동안 DB 행 잠금을 유지하지 않는다.

### BE-04. 감상 상태 전이와 TV 동기화 분리 — P1

근거: [tracking.py](../backend/apps/media/tracking.py)

- [ ] 입력 정규화와 상태 전이 규칙을 분리한다.
- [ ] 일반 기록 생성·수정과 TV 부모·시즌·에피소드 동기화를 구분한다.
- [ ] 진행도·완료·재감상·삭제 시 유지할 불변 조건을 문서화한다.
- [ ] 변경 이벤트 기록의 호출 지점을 일관되게 정리한다.
- [ ] 부모/시즌 동기화와 연쇄 삭제의 기존 회귀 테스트를 유지·보강한다.

완료 기준: 동일 사용자 동작이 진입 API에 따라 서로 다른 기록 상태를 만들지 않는다.

### BE-05. 이미지 모듈 책임 분리 — P2

근거: [images.py](../backend/apps/media/images.py)

- [ ] URL 검증·다운로드, 파일 저장·잠금·정리, 이미지 변환·대표색, HTTP 서빙을 분리한다.
- [ ] 임시 캐시·영구 이미지·사용자 업로드의 수명 정책을 명시한다.
- [ ] URL 허용 목록, 다운로드 제한, 권한 검사와 원자적 파일 쓰기를 보존한다.
- [ ] 기존 이미지 테스트를 모듈 경계에 맞춰 유지한다.

완료 기준: 변환 로직을 바꿀 때 인증·서빙·캐시 구현까지 수정하지 않는다.

### BE-06. core API 기능별 분리 — P2

근거: [core/api.py](../backend/apps/core/api.py)

- [ ] 인증·로그인 제한, 프로필·설정, 아바타·홈 배경, 데이터 이관 라우트를 분리한다.
- [ ] 설정과 이미지 검증 함수를 해당 기능 서비스로 이동한다.
- [ ] 초기 소유자 생성과 로그인 제한의 동시성 보장을 유지한다.

완료 기준: 환경설정이나 이미지 변경이 인증 모듈 내부에 의존하지 않는다.

### BE-07. 백업 가져오기 단계 분리 — P2

근거: [data_transfer.py](../backend/apps/core/data_transfer.py)

- [ ] 파일 형식 검증·참조 관계 검증·DB 반영을 분리한다.
- [ ] 현재 전체 transaction.atomic 보장을 유지한다.
- [ ] 버전별 해석과 내부 정규화 모델을 분리할 범위를 정한다.
- [ ] 중복 참조·잘못된 날짜·기존 기록 병합·중간 실패 롤백을 검증한다.

완료 기준: 잘못된 백업의 위치와 원인을 찾기 쉽고 부분 저장이 발생하지 않는다.

### BE-08. 출시 일정 제공자 처리와 공통 동기화 분리 — P2

근거: [releases.py](../backend/apps/media/releases.py)

- [ ] AniList·TMDB·IGDB 일정 조회와 날짜 해석을 제공자별로 분리한다.
- [ ] 공통 일정 표현을 정의한다.
- [ ] 중복 처리·DB 저장·오래된 일정 제거·갱신 시각 관리를 공통화한다.
- [ ] 날짜만 있는 일정, 정확한 시각, 불완전한 날짜의 기존 정책을 유지한다.

완료 기준: 제공자별 응답 처리 변경이 일정 저장 정책에 영향을 주지 않는다.

## 실행 순서

- [ ] 1차: FE-14의 핵심 회귀 검증을 확보하고 BE-01·BE-02의 의존성을 정리한다.
- [ ] 2차: FE-01·FE-02와 BE-03·BE-04로 저장·캐시·정합성을 정리한다.
- [ ] 3차: FE-03·FE-04로 앱 조립과 이동 규칙을 정리한다.
- [ ] 4차: FE-05·FE-06·FE-07을 기능별 변경으로 나눠 진행한다.
- [ ] 5차: FE-08·FE-09·FE-10·FE-11 및 BE-05~BE-08을 관련 기능 작업과 묶어 진행한다.
- [ ] 6차: FE-12·FE-13·FE-15를 적용하고 FE-16은 측정 결과로 착수 여부를 결정한다.

## 공통 완료 조건

- [ ] 한 변경에서 기능 추가·디자인 변경·대규모 파일 이동을 불필요하게 섞지 않는다.
- [ ] 파일 분리 후 순환 import와 기존 거대 모듈로의 역참조가 남지 않았는지 확인한다.
- [ ] 사용자 데이터 형식과 기존 URL의 호환성을 유지한다.
- [ ] 변경에 맞는 테스트·타입 검사·빌드를 실행한다.
- [ ] 화면 변경은 주요 화면 크기와 테마에서 확인한다.
- [ ] 무의미한 홍보 문구·eyebrow, 과도한 테두리·배지·그라데이션을 추가하지 않는다.
- [ ] 카드 왼쪽/위쪽 장식 색 선, hover translateY, 불필요한 자간 확대를 추가하지 않는다.

## 검토 당시 확인 결과

| 항목 | 결과 |
| --- | --- |
| 프론트 `npm test` | 62개 통과 |
| 프론트 `npx tsc --noEmit` | 통과 |
| 프론트 프로덕션 빌드 | 이번 검토에서 미실행 |
| 백엔드 테스트 | 이번 검토에서 미실행 |
| 실제 브라우저 동작·성능 측정 | 이번 검토에서 미실행 |
| 애플리케이션 코드 수정 | 없음 |

위 결과는 리팩토링 전 기준선이다. 체크리스트 항목이 구현·검증됐다는 뜻은 아니다.
