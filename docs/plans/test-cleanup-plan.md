# 테스트 정리 계획

작성일: 2026-10-22. 단위·통합 테스트를 [테스트 작성 규칙](../reference/testing.md)에 맞추고, 그다음 브라우저 테스트를 보강한다. 끝나면 이 문서는 지운다.

## 왜

- 프론트 테스트는 직접 만든 vm 로더(`tests/load-source.cjs`)와 react-test-renderer로 돈다. 테스트마다 import를 하나하나 가짜로 넣어야 하고(별점 테스트 하나에 8개), DOM이 없어 포커스·포인터 동작을 볼 수 없다. react-test-renderer는 React 19에서 지원이 끊긴다.
- 테스트 이름이 긴 문장이라 실패 목록에서 무엇이 깨졌는지 한눈에 안 들어온다. 실제 작품명·인명이 섞여 있고, 같은 규칙을 반복하거나 구현 세부를 확인하는 테스트가 있다.

지운 테스트는 PR 본문의 "지운 테스트" 섹션에 이름과 이유를 한 줄씩 적는다. 지울지 애매한 것은 지우지 않고 PR 본문에 따로 적는다.

## 프론트

러너를 Vitest + jsdom + Testing Library로 바꾼다. 파일마다 한 번에 옮기고, 이름을 바꾸고, 가상 데이터로 바꾸고, 지울 테스트를 지운다. 같은 파일을 두 번 손대지 않기 위해서다. PR은 500줄 안팎으로 나누고 하나씩 머지한다.

1. **기반**: Vitest·jsdom·Testing Library 설치, `npm test`·lint·타입 검사에 새 테스트 포함. 옮기는 동안 기존 로더 테스트도 함께 돈다. `korean`, `replay-sun`, `personal-score-card`를 먼저 옮겨 방식을 정함
2. **상세·작품 정보**: `detail-models`, `media-metadata`, `character-presentation`, `publication`, `season-overview`, `media-artwork-dialog`, `poster-summary`. 작품 정보 칸 행(`detail-rows`), 검색 요약(`search-result-summary`), 출연진 화면(`character-section`), 부분 날짜(`format`)를 따로 나눔. 백엔드 실제 샘플(`catalog_*.fixture.json`)을 읽지 않음
3. **기록**: `tracking-edit-dialog`, `tracking-cache`, `timeline`, `leaving-items`, `ordered-save`. 활동 문구(`activity-text`)와 히트맵 주 수(`activity-heatmap`)를 `timeline`에서 나눔
4. **리스트·검색·홈**: `smart-list-rules`, `list-save-retry`, `shared-list`, `search-pagination`, `home-sections`, `catalog-addition`, `query-cache`. 페이지 넘김(`pagination`)과 검색 화면(`search-screen`), 리스트 화면(`lists-screen`)과 리스트 작품 열기(`open-list-item`)로 나눔
5. **설정·계정**: `admin-users`, `setup`, `auth-session`, `auth-poster-selection`, `notification-settings`, `preferences`, `image-processing`, `api-client`. 로그인 세션은 세션 함수(`auth-session`), 로그인/로그아웃 화면(`auth-screen`), 앱 시작 오류(`app-bootstrap`)로, 처음 설정은 `setup-screen`으로 나눔
6. **앱 뼈대**: `navigation-menu`, `app-navigation`, `routing`, `not-found`, `module-boundaries`, `ci-shared-files`
7. **공용 부품·통계**: `dialog-presence`, `tooltip`, `overlay`, `stats`. 다이얼로그는 등장/퇴장(`dialog-presence`), 창 틀(`dialog-frame`), 리스트 정보 변경(`list-metadata-dialog`), 기록 폼 변경(`tracking-draft`)으로, 통계는 화면(`stats-screen`)과 Replay 계산(`replay-model`)으로 나눔
8. **마무리**: `load-source.cjs`와 react-test-renderer 제거, `npm test`를 Vitest 하나로, [프론트엔드 안내](../../frontend/README.md)의 테스트 설명 갱신

## 백엔드

러너는 Django 테스트 그대로 둔다. 이름·데이터를 바꾸고 지울 테스트를 지운다. 제공처 응답 해석 테스트의 실제 샘플은 남긴다. 앱별로 나누고, 큰 `media`는 파일 묶음별로 나눈다.

1. `providers`
2. `media`: `tests.py`, 일정(`tests_calendar`), 리스트(`tests_smart_lists`), 통계(`tests_activity_stats`), 이미지(`tests_images`), 작품 정보 계약(`tests_publication`, `tests_credits`, `tests_media_summary` 등), 기록(`tests_tracking_contract`)
3. `core`
4. `notifications`

## 브라우저

1. **항목 추가**: 별점 팝오버(1440px·390px에서 고르기 → 저장 → 다시 열기) 등 빠진 흐름
2. **재시도 정책 점검**: 최근 CI에서 재시도로 통과한 테스트를 확인하고 `failOnFlakyTests`를 켤지 정한다([e2e 계획](e2e-playwright-plan.md#후속-검증))
