# CSS Modules 마무리 계획

작성일: 2026-10-14

상태: 기능 화면 CSS 대부분을 모듈로 옮겼고(#157·#158·#160–#164), 레일 소유권 정리와 `cx()` 도입(#165), 포스터·검색 부품 안쪽 정리(#168), 리스트 전환(#169)도 끝냈다. 남은 일은 두 가지다. 모듈끼리 서로의 안쪽을 꾸미는 연결을 끊는 것과, 남은 전역 CSS를 옮기는 것이다. 이 문서가 [구조 조사 4-2단계](structure-audit.md#통합-실행-순서)의 남은 범위를 대신한다.

## 끝 상태

- 전역 CSS는 `styles/base.css`(리셋, 토큰, 요소 기본값, 정말 공용인 유틸리티)와 `styles/motion.css`(공용 애니메이션, 테마 전환)만 남는다. `styles.css`는 이 둘만 불러온다.
- 부품의 모양은 그 부품의 모듈만 정한다. 다른 부품의 모양을 바꿔야 하면 그 부품의 prop(변형)이나 context, CSS 변수로 요청한다.
- `data-*` 선택자는 자기 요소의 상태와 변형(`data-theme`, `data-variant`, `data-loading`, `data-current`, `data-activity-level` 등)에만 쓴다. 다른 부품의 안쪽 요소를 찾는 데 쓰지 않는다.
- 다른 부품에 넘기는 `className`은 바깥 배치(위치, 바깥 여백, 그 안에 놓일 항목의 배치)만 정한다. 같은 속성을 두 모듈이 정하고 불러오는 순서나 `:where()`로 승패를 가리지 않는다.
- 클래스 합치기는 `cx()` 하나로 쓴다.
- 테스트는 클래스 이름이 아니라 role, 텍스트, `data-testid`로 요소를 찾는다.

## 남은 것

2026-10-15 `develop`(`8f3b7ba`) 기준이다.

### 전역 CSS

모두 12개 파일, 2,660줄이다.

| 파일 | 줄 | 내용 | PR |
| --- | ---: | --- | --- |
| `styles/controls.css` | 650 | ActionButton, IconButton, 폼 요소, SegmentedControl, ToggleChipGroup, Notice, Switch, Pagination, LoadingSpinner, 상태 색(`status-*`), 스켈레톤(인증 포스터, 사용자 관리, 패스키) | 5 |
| `components/layout/shell.css` | 583 | 앱 틀, 사이드바, 검색 바, 홈 배경 위 `.workspace`, 프로필 메뉴, `pageScreen`, `pageHeading`, `srOnly` | 6 |
| `components/layout/mobile-chrome.css` | 431 | 모바일 상단 바, 검색, 내비게이션 서랍 | 6 |
| `styles/base.css` | 235 | 남긴다 | - |
| `features/tracking/tracking-dialogs.css` | 233 | 기록 편집 창. 리스트 정보 창(`:global(.trackingForm).metadataForm`)과 홈 구성 창이 `trackingForm`을 빌려 쓴다 | 4 |
| `components/dialog/dialogs.css` | 204 | DialogFrame, 확인 창, 줄거리 창 | 4 |
| `components/ui/settings-section.css` | 141 | SettingsSection, 설정 행, 공용 select 화살표 | 5 |
| `styles/motion.css` | 133 | 남긴다 | - |
| `detail-section.css`·`dialog-actions.css`·`artwork-actions.css`·`save-button.css` | 50 | #163·#164에서 import 자리를 지키려고 떼어 둔 공용 규칙. `detail-section.css`는 #168에서 상세 섹션 제목을 받았다 | 4, 5 |

### 다른 부품의 안쪽을 찾는 선택자

| 선택자 | 쓰는 곳 | PR |
| --- | --- | --- |
| `data-poster-shelf`·`data-over-background` | 홈이 섹션 위치를 재서(`HomeScreen`의 `markSectionsOverBackground`) 배경 위 섹션의 제목·안내 글자색을 바꿈. 측정 방식부터 다시 정해야 한다 | 따로 |
| `data-library-controls`·`data-structure-heading` | `settings-section.css`의 select 화살표 | 5 |
| `data-settings-content`·`data-provider-settings` | 설정 마법사가 설정 화면 안쪽을 꾸밈 | 5 |

### 아직 전역인 부품 클래스를 꾸미는 모듈

모듈이 `:global(...)`로 다른 부품의 클래스를 꾸미는 곳이다. 그 부품이 모듈이 되면 클래스 이름이 바뀌어 이 선택자가 모두 깨지므로, 해당 PR에서 prop·`className`(바깥 배치)·CSS 변수로 함께 바꾼다.

| 대상 | 쓰는 모듈(개수) | PR |
| --- | --- | --- |
| `.dialogPanel`·`.dialogHeader`·`.dialogClose` 등 창 | `lists`(15), `calendar`(5), `detail-gallery`(5), `character-detail`(4), `settings`(1) | 4 |
| `.notice`·`.formField`·`.formControl`·`.settingsDescription`·`.segmentedControl`·`.skeletonBlock`·`.plotIcon` 등 컨트롤 | `lists`·`calendar`·`settings`(각 10), `detail`·`character-detail`(각 5), `AuthScreen`·`SetupScreen`(각 4), `provider-settings`(3), 그 밖 7개 모듈(각 1) | 5 |

그대로 두는 것: `data-dither-backdrop`(배경 위로 형제 요소를 올리는 쌓임 규칙), `data-hero-poster`(상세 기능 안의 두 모듈). 고칠 이유가 생기면 그때 본다.

## PR 순서

1. **레일 소유권**: 완료(#165).
2. **포스터와 검색 부품 안쪽**: 완료(#168).
3. **리스트**: 완료(#169). 공유 리스트 포스터 hover와 순서 편집 카드 흐림은 의도대로 고쳤다(PR 본문).
4. **창**: `dialogs.css`, `dialog-actions.css`, `tracking-dialogs.css`를 DialogFrame, 확인 창, 기록 창의 모듈로 옮긴다. 리스트 정보 창과 홈 구성 창이 빌려 쓰는 `saveButton`·`trackingForm`은 공용 부품(창 버튼 줄, FormField)으로 바꾼다. `character-presentation` 테스트의 클래스 찾기도 바꾼다. 창을 꾸미는 모듈 30곳(위 표)도 함께 바꾼다.
5. **공용 컨트롤**: `controls.css`, `settings-section.css`, `save-button.css`, `detail-section.css`, `artwork-actions.css`를 부품별 모듈로 나눈다. 대상은 ActionButton, IconButton, FormField, select, 슬라이더(RangeInput), SegmentedControl, ToggleChipGroup, Notice, Switch, Pagination, LoadingSpinner, SettingsSection, 상태 배지다. 설정 마법사가 설정 화면을 꾸미던 2곳은 설정 부품 prop으로 바꾸고, 인증·사용자 관리·패스키 스켈레톤은 각 기능 모듈로 옮긴다. 컨트롤을 꾸미는 모듈 58곳(위 표)이 함께 바뀌어 범위가 가장 크므로, 부품 묶음별로 PR을 나눈다.
6. **앱 틀**: `shell.css`와 `mobile-chrome.css`를 AppLayout, AppChrome, MobileChrome, PageHeading 모듈로 옮긴다. `pageScreen`, `srOnly`처럼 정말 전역인 유틸리티는 `base.css`로 보낸다.

공용 컨트롤(5)은 거의 모든 화면이 써서 비교 범위가 가장 넓으므로 창(4) 다음에 한다. 앱 틀(6)은 모든 화면을 감싸므로 마지막에 한다.

## 검증

지금까지와 같다. PR마다 영향 받는 화면을 개발 서버와 빌드에서 전후로 열고, 요소를 DOM 위치로 짝지어 계산된 스타일(`getComputedStyle`)과 가상 요소를 비교한다. 폭은 1440/860/390, 테마는 라이트와 다크다. 폐기용 e2e 스택과 브라우저 응답 대체를 쓰고, 실제 계정과 서버 데이터는 건드리지 않는다. 프론트 테스트, 타입 검사, 린트, 빌드를 통과시킨다.

값은 바꾸지 않는다. 바뀌는 값이 있으면 PR 본문에 이유와 함께 적는다.

## 이 계획에서 하지 않는 것

- 값 맞추기([구조 조사 4-3단계](structure-audit.md#통합-실행-순서)). `poster.module.css`의 `gap-inline`(없는 속성이라 360px 이하 가로 간격이 적용되지 않음)도 여기 속한다.
- 디자인 토큰 추가.
