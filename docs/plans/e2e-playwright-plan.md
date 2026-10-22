# 브라우저 흐름 검증 현황과 후속 계획

작성일: 2026-09-29. 상태 갱신: 2026-10-23. Playwright 기반과 주요 기록·캘린더·출연·리스트·공유·로그인 흐름은 구현했다. 실행 방법, 구성 원칙, 테스트 작성 규칙과 주의할 점은 [e2e/README.md](../../e2e/README.md)에 있고, 이 문서에는 검증 범위와 남은 작업만 둔다. 도입 때의 결정과 검증은 PR(#71 이후)과 git 기록에 있다.

기술 부채 조사 D04의 최소 검증은 테스트 로더(#67)와 실제 스택의 핵심 4개 흐름으로 완료했다. 종일 일정(D02, #78·#79)의 브라우저 회귀 검증도 연결했다. 현재 남은 범위는 [후속 검증](#후속-검증)이다.

## 현재 검증 범위

| 흐름 | 구현한 테스트 |
| --- | --- |
| 로그인·로그아웃과 계정 데이터 격리 | [account-isolation.spec.ts](../../e2e/tests/account-isolation.spec.ts) |
| 2단계 인증 로그인(시드한 비밀값으로 코드 생성) | [two-factor.spec.ts](../../e2e/tests/two-factor.spec.ts) |
| URL 직접 진입(390px 포함)과 뒤로가기 | [navigation.spec.ts](../../e2e/tests/navigation.spec.ts) |
| 미저장 확인·입력 보존·닫힌 뒤 포커스 복귀(390px 포함) | [unsaved-dialog.spec.ts](../../e2e/tests/unsaved-dialog.spec.ts) |
| 내 평점 별점: 점수만 한 번 저장·나가면 저장 안 함(390px 포함), 통계·타임라인 반영, 활동 삭제 후 타임라인 | [score.spec.ts](../../e2e/tests/score.spec.ts) |
| 기록 저장 후 상세·라이브러리 반영 | [record-save.spec.ts](../../e2e/tests/record-save.spec.ts) |
| 값 보존·회차 추가·TV 회차 삭제·카테고리 변경 | [records.spec.ts](../../e2e/tests/records.spec.ts) |
| 빠른 +/−와 완료 자동 처리 | [progress.spec.ts](../../e2e/tests/progress.spec.ts) |
| TV 에피소드 시청과 화면 반영 | [tv-episodes.spec.ts](../../e2e/tests/tv-episodes.spec.ts) |
| 캘린더·ICS·다음 일정의 날짜와 중단 처리 | [calendar.spec.ts](../../e2e/tests/calendar.spec.ts) |
| 다중 성우·동명이인·다중 배역·시리즈 범위, 출연진 레일 12장·전체 보기·이어 받기·검색·창 안 상세 | [credits.spec.ts](../../e2e/tests/credits.spec.ts) |
| 홈 리스트 섹션의 스마트 리스트 반영·리스트 삭제·빈 라이브러리 | [home-lists.spec.ts](../../e2e/tests/home-lists.spec.ts) |
| 상세에서 리스트에 추가·리스트 화면에서 빼기와 저장 실패 뒤 재시도, 만든 뒤·지운 뒤 이동 | [lists.spec.ts](../../e2e/tests/lists.spec.ts) |
| 로그인하지 않은 사람이 보는 공유 리스트와 공유 중단 | [sharing.spec.ts](../../e2e/tests/sharing.spec.ts) |

이 표는 구현한 검증 경로를 나타낸다. 순수 규칙·상태 통합 검증은 [프론트 테스트](../../frontend/README.md)와 백엔드 테스트가 맡고, 실제 DOM·이동·캐시 반영은 Playwright가 맡는다.

## 후속 검증

- **여러 대로 나눠 돌리기(sharding)**: 전체가 10분을 넘을 때

390px는 `@mobile` 태그를 단 테스트만 한 번 더 돈다(`mobile` 프로젝트). 사이드바 메뉴를 쓰는 테스트는 모바일에서 메뉴가 달라 태그하지 않는다. CI는 재시도를 한 번 하고, 재시도로 통과한 테스트는 실패로 본다(`failOnFlakyTests`, 2026-10-23). 재시도는 흔들림과 고장을 가르고 trace를 남기는 데만 쓴다.

## 하지 않기로 한 것

- **스크린샷 비교(`toHaveScreenshot`)**: UI 정리(CSS 소유권 이동)의 안전망으로 검토했지만 두지 않는다(2026-10-13). 한 번 하는 정리에 비해 기준 이미지 관리가 무겁고, 화면을 일부러 바꾸는 PR마다 다시 찍어야 한다. UI 정리 PR은 개발 서버에서 전후 화면과 계산된 스타일을 비교해 확인한다([통합 실행 순서](structure-audit.md#통합-실행-순서)). 공용 부품을 바꿀 때는 포커스·키보드·저장 흐름 테스트를 더한다
- 2026-10-23에 정했다. e2e가 맡는 것(화면이 보내는 값, 저장 뒤 다른 화면 반영, 세션·권한 경계)에 들지 않거나 다른 테스트가 이미 맡는다
  - **WebKit**: 리눅스 WebKit은 [iOS Safari 조사](../archive/ios-safari-overlays.md)의 키보드·오버레이 문제를 재현하지 못한다
  - **패스키**: 고장 나도 비밀번호로 들어올 수 있고 백엔드 테스트가 있다
  - **검색과 외부 제공처 흐름**: 가짜 제공처 어댑터부터 설계해야 한다. 응답 해석과 검색 규칙은 백엔드 테스트가 맡는다
  - **최초 셋업 흐름**: 설치할 때 한 번이고 사용자 없는 스택이 따로 필요하다. 단위 테스트가 있다
  - **접근성 검사(axe)**: 저장·반영 흐름과 상관없는 검사다
  - **백업 내보내기·가져오기 왕복**: 내용 검증은 백엔드 테스트가 맡고, nginx와 서버의 크기 제한(26MB·25MB)도 맞다. 백업 화면을 고칠 때 다시 본다
