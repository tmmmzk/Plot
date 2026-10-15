# CSS Modules 마무리 계획

작성일: 2026-10-14, 다시 씀: 2026-10-15

상태: 기능 화면 CSS를 모듈로 옮기고(#157·#158·#160–#164), 레일(#165), 포스터·검색(#168), 리스트(#169), 창(#170–#172), 버튼(#173)을 정리했다. #173에서 CSS 계층을 도입해 우선순위 원칙이 바뀌었다. 남은 일은 전역 CSS 6개 파일과, 기능 화면이 전역 클래스 이름에 기대는 곳을 없애는 것이다. 이 문서가 [구조 조사 4-2단계](structure-audit.md#통합-실행-순서)의 남은 범위를 대신한다.

## 원칙

- 우선순위는 CSS 계층이 정한다. `styles.css`가 `@layer base, components`를 선언하고, 전역 기본값(`base.css`)은 `base`, 공용 부품의 스타일(`components/` 아래 모듈과 아직 전역인 부품 CSS)은 `components`, 기능 화면 스타일은 계층 밖에 둔다. 기능 화면 스타일은 불러오는 순서와 상관없이 공용 부품의 기본 모양을 이긴다. `motion.css`는 동작 줄이기 `!important` 규칙이 마지막에 오도록 계층 밖에 둔다.
- 공용 부품의 모양은 그 부품의 모듈이 정하고, 다른 모양은 변형(prop)이나 context, CSS 변수로 고른다. 여러 곳에서 반복되는 모양만 변형이나 변수로 만들고, 한 화면에서만 필요한 모양은 그 화면의 클래스로 덮는다.
- 다른 부품에 넘기는 `className`은 주로 배치(위치, 바깥 여백, 너비, 안에 놓일 항목의 배치)에 쓴다.
- 기능 화면은 전역 클래스 이름(`formControl`, `pageScreen` 등)에 기대지 않는다. 필요한 모양은 부품이나 자기 모듈에서 가져온다.
- `data-*` 선택자는 자기 요소의 상태와 변형(`data-theme`, `data-variant`, `data-loading`, `data-current` 등)에만 쓰고, 다른 부품의 안쪽을 찾는 데 쓰지 않는다.
- 클래스 합치기는 `cx()`, 테스트는 role·텍스트·`data-testid`로 요소를 찾는다.

## 끝 상태

- 전역 CSS는 `styles/base.css`(리셋, 토큰, 요소 기본값, `srOnly` 같은 정말 공용인 유틸리티)와 `styles/motion.css`(공용 애니메이션, 테마 전환)만 남는다.
- 모듈의 `:global(...)`은 바깥 라이브러리(Recharts)와 아이콘(`plotIcon`)에만 쓴다.

## 남은 것

2026-10-15 `develop`(`7c90f6c`) 기준이다.

| 전역 CSS | 줄 | 남은 내용 |
| --- | ---: | --- |
| `styles/controls.css` | 516 | 입력칸(`formControl`·`formField`·`formFieldLabel`), 폼 부품, Notice, 스켈레톤, 화면 로딩, 상태 배지(`status-*`), 설정 섹션 일부 |
| `components/layout/shell.css` | 583 | 앱 틀, 사이드바, 검색 바, 프로필 메뉴, 페이지 제목, `pageScreen`·`srOnly` |
| `components/layout/mobile-chrome.css` | 431 | 모바일 상단 바, 검색, 내비게이션 서랍 |
| `components/ui/settings-section.css` | 141 | 설정 섹션·행·설명, SegmentedControl, select 화살표 |
| `detail-section.css`·`artwork-actions.css` | 31 | 상세 섹션, 이미지 버튼 줄 |

기능 화면이 문자열로 붙이는 전역 클래스는 `formControl`(50곳), `pageScreen`(9), `srOnly`(8), 설정 섹션(15), 스켈레톤·화면 로딩(16) 순으로 많다. 모듈이 `:global`로 건드리는 곳은 입력칸(16), 설정 섹션(16), 스켈레톤(14), 페이지 제목·아바타(7), 폼 부품(6), Notice(5)다. 다른 부품 안쪽을 찾는 `data-*`는 select 화살표(`data-library-controls`·`data-structure-heading`), 설정 마법사(`data-settings-content`·`data-provider-settings`), 홈 배경 위 섹션(`data-poster-shelf`·`data-over-background`)이 남았다.

## PR 순서

1. **입력 부품**: `TextInput`·`Select`·`TextArea`를 만들고 기능 화면의 입력 요소(54곳)를 바꾼다. FormField가 라벨 모양과 칸 간격을 prop으로 받고, 창 폼·로그인처럼 큰 입력칸은 `DialogForm` 등이 context로 크기를 알린다. `formControl`·`formField`·`formFieldLabel` 전역 이름을 없앤다.
2. **폼 부품 안쪽**: SegmentedControl, ToggleChipGroup, TokenSelect, RangeInput, Switch, PasswordField, CopyableLinkField를 모듈로 옮기고, select 화살표의 `data-*` 선택자를 정리한다.
3. **안내와 로딩**: Notice를 상태 변형으로, `SkeletonBlock`의 짧은 모양을 prop으로(`isShort` 대신) 바꾸고 기능별 스켈레톤은 각 기능 모듈로 보낸다. 화면 로딩(`sectionLoading`·`screenCodeLoading`)은 부품 하나로, 상태 배지(`status-*`)도 정리한다.
4. **설정 섹션**: SettingsSection·설정 행·설명을 모듈로 옮기고, `detail-section.css`는 상세 섹션 부품으로, `artwork-actions.css`는 이미지 버튼 줄 부품으로 만든다. 설정 마법사가 설정 화면 안쪽을 꾸미던 2곳은 prop으로 바꾼다.
5. **앱 틀**: `shell.css`·`mobile-chrome.css`를 AppLayout, 사이드바, 모바일 상단 바, PageHeading 모듈로 옮긴다. 사용자 아바타는 부품으로, `srOnly`처럼 정말 전역인 유틸리티는 `base.css`로 보낸다.
6. **홈 배경 위 섹션 표시**: 홈이 섹션 위치를 재서 `data-*` 속성을 다는 대신, 잰 결과를 상태로 들고 섹션에 prop으로 넘긴다.
7. **마무리**: CSS 없이 이름만 남은 표식 클래스(`searchResultsScreen`, `tvSeriesScreen` 등)를 지우고 끝 상태를 확인한 뒤 이 문서를 지운다.

## 검증

PR마다 바뀐 부품이 닿는 대표 화면을 develop과 이 브랜치에서 열고, 요소를 DOM 위치로 짝지어 계산된 스타일(`getComputedStyle`)과 가상 요소를 비교한다. 폭은 1440과 390이고, 테마는 색을 건드릴 때만 둘 다 본다. 빌드 비교는 불러오는 순서가 결과를 가를 수 있을 때만 한다. 폐기용 e2e 스택과 브라우저 응답 대체를 쓰고, 실제 계정과 서버 데이터는 건드리지 않는다. 프론트 테스트, 타입 검사, 린트, 빌드를 통과시킨다.

값은 바꾸지 않는다. 바뀌는 값이 있으면 PR 본문에 이유와 함께 적는다.

## 이 계획에서 하지 않는 것

- 값 맞추기([구조 조사 4-3단계](structure-audit.md#통합-실행-순서)). `poster.module.css`의 `gap-inline`(없는 속성이라 360px 이하 가로 간격이 적용되지 않음)도 여기 속한다.
- 디자인 토큰 추가.
