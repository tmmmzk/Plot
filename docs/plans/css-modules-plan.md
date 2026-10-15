# CSS Modules 마무리 계획

작성일: 2026-10-14

상태: 기능 화면 CSS 대부분을 모듈로 옮겼고(#157·#158·#160–#164), 레일 소유권 정리와 `cx()` 도입(#165), 포스터·검색 부품 안쪽 정리(#168), 리스트(#169), 창(#170–#172)도 끝냈다. 남은 일은 두 가지다. 모듈끼리 서로의 안쪽을 꾸미는 연결을 끊는 것과, 남은 전역 CSS를 옮기는 것이다. 이 문서가 [구조 조사 4-2단계](structure-audit.md#통합-실행-순서)의 남은 범위를 대신한다.

## 끝 상태

- 전역 CSS는 `styles/base.css`(리셋, 토큰, 요소 기본값, 정말 공용인 유틸리티)와 `styles/motion.css`(공용 애니메이션, 테마 전환)만 남는다. `styles.css`는 이 둘만 불러온다.
- 부품의 모양은 그 부품의 모듈만 정한다. 다른 부품의 모양을 바꿔야 하면 그 부품의 prop(변형)이나 context, CSS 변수로 요청한다.
- `data-*` 선택자는 자기 요소의 상태와 변형(`data-theme`, `data-variant`, `data-loading`, `data-current`, `data-activity-level` 등)에만 쓴다. 다른 부품의 안쪽 요소를 찾는 데 쓰지 않는다.
- 다른 부품에 넘기는 `className`은 바깥 배치(위치, 바깥 여백, 그 안에 놓일 항목의 배치)만 정한다. 같은 속성을 두 모듈이 정하고 불러오는 순서나 `:where()`로 승패를 가리지 않는다.
- 클래스 합치기는 `cx()` 하나로 쓴다.
- 테스트는 클래스 이름이 아니라 role, 텍스트, `data-testid`로 요소를 찾는다.

## 남은 것

2026-10-15 `develop`(`2a5a010`) 기준이다.

### 전역 CSS

모두 8개 파일, 2,204줄이다.

| 파일 | 줄 | 내용 | PR |
| --- | ---: | --- | --- |
| `styles/controls.css` | 650 | ActionButton, IconButton, 폼 요소, ToggleChipGroup, TokenSelect, RangeInput, Notice, Switch, Pagination, LoadingSpinner, 상태 색(`status-*`), 스켈레톤(인증 포스터, 사용자 관리, 제공처, 보안, 패스키), 화면 로딩 | 5a–5c |
| `components/layout/shell.css` | 583 | 앱 틀, 사이드바, 검색 바, 홈 배경 위 `.workspace`, 프로필 메뉴, `pageScreen`, `pageHeading`, `srOnly` | 6 |
| `components/layout/mobile-chrome.css` | 431 | 모바일 상단 바, 검색, 내비게이션 서랍 | 6 |
| `styles/base.css` | 235 | 남긴다 | - |
| `components/ui/settings-section.css` | 141 | SettingsSection, 설정 행, SegmentedControl, 공용 select 화살표 | 5b, 5c |
| `styles/motion.css` | 133 | 남긴다 | - |
| `detail-section.css`·`artwork-actions.css` | 31 | #163·#164에서 import 자리를 지키려고 떼어 둔 공용 규칙. `detail-section.css`는 #168에서 상세 섹션 제목을 받았다 | 5c |

### 다른 부품의 안쪽을 찾는 선택자

| 선택자 | 쓰는 곳 | PR |
| --- | --- | --- |
| `data-poster-shelf`·`data-over-background` | 홈이 섹션 위치를 재서(`HomeScreen`의 `markSectionsOverBackground`) 배경 위 섹션의 제목·안내 글자색을 바꿈. 측정 방식부터 다시 정해야 한다 | 따로 |
| `data-library-controls`·`data-structure-heading` | `settings-section.css`의 select 화살표 | 5b |
| `data-settings-content`·`data-provider-settings` | 설정 마법사가 설정 화면 안쪽을 꾸밈 | 5c |

### 아직 전역인 부품 클래스를 꾸미는 모듈

모듈이 `:global(...)`로 다른 부품의 클래스를 꾸미는 곳이다. 그 부품이 모듈이 되면 클래스 이름이 바뀌어 이 선택자가 모두 깨지므로, 해당 PR에서 prop·`className`(바깥 배치)·CSS 변수로 함께 바꾼다.

| 대상 | 쓰는 모듈(개수) | PR |
| --- | --- | --- |
| 버튼: `.actionButton`(12)·`.actionButtonContent`(4)·`.actionButtonLoadingSpinner`(2)·`.iconButton`(3)·`.loadingSpinner`(3) | 설정, 캘린더, 상세, 첫 설정, 통계 등 | 5a |
| 폼: `.formControl`(9)·`.formFieldLabel`(4)·`.formField`(3)·`.segmentedControl`(4)·`.tokenSelectValues`·`.switchControl` | 창 폼, 인증, 설정, 알림, 리스트 등 | 5b |
| 안내·로딩·설정 섹션: `.skeletonBlock`(10)·`.isShort`(4)·`.notice`(5)·`.settingsRow`·`.settingsRows`·`.settingsDescription`·`.settingsSectionHeading`·`.settingsSection`(16)·`.detailSection` | 상세, 캐릭터, 설정, 첫 설정, 리스트 등 | 5c |
| 앱 틀: `.pageHeading`(5)·`.pageScreen`·`.userAvatar` | 홈, 통계, 설정 등 | 6 |

`.plotIcon`(아이콘)과 Recharts 클래스는 바깥 라이브러리·전역 유틸리티라 그대로 둔다.

그대로 두는 것: `data-dither-backdrop`(배경 위로 형제 요소를 올리는 쌓임 규칙), `data-hero-poster`(상세 기능 안의 두 모듈). 고칠 이유가 생기면 그때 본다.

## PR 순서

1. **레일 소유권**: 완료(#165).
2. **포스터와 검색 부품 안쪽**: 완료(#168).
3. **리스트**: 완료(#169). 공유 리스트 포스터 hover와 순서 편집 카드 흐림은 의도대로 고쳤다(PR 본문).
4. **창**: 완료(#170–#172). 창 틀이 크기 변수(`--dialog-*`)와 `variant`(시트, 사진)로 요청을 받고, 창 폼은 `DialogForm`으로 묶었다.
5. **공용 컨트롤**: 범위가 가장 커서 셋으로 나눈다. 부품 모듈이 생기면 그 클래스를 `:global`로 꾸미던 곳(위 표)을 같은 PR에서 prop·`className`(바깥 배치)·변수로 바꾼다.
   - **5a 버튼**: ActionButton, IconButton, LoadingSpinner, PasswordField, CopyableLinkField, Pagination, 배경 새로고침 표시. 창 닫기·뒤로 버튼(`dialog.module`의 `.close`·`.back`)이 지금은 "전역 먼저, 모듈 나중" 순서로 `.iconButton`을 이기므로 IconButton 변형으로 함께 정리한다.
   - **5b 폼**: FormField, `formControl`(기능 화면 15곳이 입력 요소에 직접 붙임), select 화살표, ToggleChipGroup, TokenSelect, RangeInput, Switch, SegmentedControl.
   - **5c 안내·로딩·설정 섹션**: Notice, 스켈레톤(공용 블록과 기능별 스켈레톤은 각 기능 모듈로), 화면 로딩(`sectionLoading`·`screenCodeLoading`), 상태 배지(`status-*`), SettingsSection·설정 행·설명, `detail-section.css`, `artwork-actions.css`. 설정 마법사가 설정 화면 안쪽을 꾸미던 2곳은 설정 부품 prop으로 바꾼다.
6. **앱 틀**: `shell.css`와 `mobile-chrome.css`를 AppLayout, AppChrome, MobileChrome, PageHeading 모듈로 옮긴다. `pageScreen`, `srOnly`처럼 정말 전역인 유틸리티는 `base.css`로 보낸다.

공용 컨트롤(5)은 거의 모든 화면이 써서 비교 범위가 가장 넓으므로 창(4) 다음에 한다. 앱 틀(6)은 모든 화면을 감싸므로 마지막에 한다.

## 검증

PR마다 바뀐 규칙이 닿는 대표 상태를 고르고, 전후로 열어 요소를 DOM 위치로 짝지어 계산된 스타일(`getComputedStyle`)과 가상 요소를 비교한다. 폭은 데스크톱과 모바일 하나씩(1440, 390)이고, 테마는 색을 건드릴 때만 둘 다 본다. 빌드 비교는 불러오는 순서가 결과를 가를 수 있을 때만 한다. 폐기용 e2e 스택과 브라우저 응답 대체를 쓰고, 실제 계정과 서버 데이터는 건드리지 않는다. 프론트 테스트, 타입 검사, 린트, 빌드를 통과시킨다.

값은 바꾸지 않는다. 바뀌는 값이 있으면 PR 본문에 이유와 함께 적는다.

## 이 계획에서 하지 않는 것

- 값 맞추기([구조 조사 4-3단계](structure-audit.md#통합-실행-순서)). `poster.module.css`의 `gap-inline`(없는 속성이라 360px 이하 가로 간격이 적용되지 않음)도 여기 속한다.
- 디자인 토큰 추가.
