# 브라우저 흐름 검증 현황과 후속 계획

작성일: 2026-09-29. 상태 갱신: 2026-10-13. Playwright 기반과 주요 기록·캘린더·출연·홈 리스트 섹션 흐름은 구현했다. 실행 방법, 구성 원칙, 테스트 작성 규칙과 주의할 점은 [e2e/README.md](../../e2e/README.md)에 있고, 이 문서에는 검증 범위와 남은 작업만 둔다. 도입 때의 결정과 검증은 PR(#71 이후)과 git 기록에 있다.

기술 부채 조사 D04의 최소 검증은 테스트 로더(#67)와 실제 스택의 핵심 4개 흐름으로 완료했다. 종일 일정(D02, #78·#79)의 브라우저 회귀 검증도 연결했다. 현재 남은 범위는 [후속 검증](#후속-검증)과 [UI 정리](structure-audit.md#통합-실행-순서)다.

## 현재 검증 범위

| 흐름 | 구현한 테스트 |
| --- | --- |
| 로그인·로그아웃과 계정 데이터 격리 | [account-isolation.spec.ts](../../e2e/tests/account-isolation.spec.ts) |
| URL 직접 진입과 뒤로가기 | [navigation.spec.ts](../../e2e/tests/navigation.spec.ts) |
| 미저장 확인·입력 보존·닫힌 뒤 포커스 복귀 | [unsaved-dialog.spec.ts](../../e2e/tests/unsaved-dialog.spec.ts) |
| 기록 저장 후 상세·라이브러리 반영 | [record-save.spec.ts](../../e2e/tests/record-save.spec.ts) |
| 값 보존·회차 추가·TV 회차 삭제·카테고리 변경 | [records.spec.ts](../../e2e/tests/records.spec.ts) |
| 빠른 +/−와 완료 자동 처리 | [progress.spec.ts](../../e2e/tests/progress.spec.ts) |
| TV 에피소드 시청과 화면 반영 | [tv-episodes.spec.ts](../../e2e/tests/tv-episodes.spec.ts) |
| 캘린더·ICS·다음 일정의 날짜와 중단 처리 | [calendar.spec.ts](../../e2e/tests/calendar.spec.ts) |
| 다중 성우·동명이인·다중 배역·시리즈 범위, 출연진 레일 12장·전체 보기·이어 받기·검색·창 안 상세 | [credits.spec.ts](../../e2e/tests/credits.spec.ts) |
| 홈 리스트 섹션의 스마트 리스트 반영·리스트 삭제·빈 라이브러리 | [home-lists.spec.ts](../../e2e/tests/home-lists.spec.ts) |

이 표는 구현한 검증 경로를 나타낸다. 순수 규칙·상태 통합 검증은 [프론트 테스트](../../frontend/README.md)와 백엔드 테스트가 맡고, 실제 DOM·이동·캐시 반영은 Playwright가 맡는다.

## 후속 검증

- **리스트 흐름**: 리스트 추가·제거, 다이얼로그가 닫힌 뒤 리스트 이동. 리스트 또는 연결 기능을 수정하는 PR에서 확보한다. 기록 변경 후 스마트 리스트 반영은 홈 리스트 섹션(`home-lists.spec.ts`)으로 확보했다
- **스크린샷 비교(`toHaveScreenshot`)**: UI 정리를 시작하는 PR에서 한다. CSS를 옮기기 직전에 대표 화면 5~10장(라이브러리, 상세, 주요 다이얼로그, 설정, 모바일 폭)의 기준을 찍는 것이 UI 정리의 첫 커밋이 된다. 폰트와 OS에 따라 렌더링이 달라지므로 기준 이미지는 `@playwright/test`와 같은 버전으로 고정한 Playwright 공식 Docker 이미지 안에서만 만들고 비교한다. 역할과 이름이 유지되는지는 픽셀 대신 접근성 트리를 비교하는 `toMatchAriaSnapshot`으로 보완한다
- **모바일 화면 크기**: UI 정리 전에
- **WebKit**: 나중에. [iOS Safari 조사](../archive/ios-safari-overlays.md)가 있을 만큼 iOS 문제를 겪었으니 가치는 있다
- **접근성 검사(axe)**, **TOTP**(시드한 비밀값으로 코드 생성), **패스키**(가상 인증기), **검색과 외부 제공처 흐름**, **최초 셋업 흐름**
- **여러 대로 나눠 돌리기(sharding)**: 전체가 10분을 넘을 때
- **재시도 정책 강화**: 2~4주 안정되면 재시도로 통과한 테스트를 실패로 보거나(`failOnFlakyTests`) 재시도를 줄인다. 그 전에도 재시도로 통과한 테스트는 기록하고 원인을 고친다

## 이후 쓰임

- **UI 정리 1단계(CSS 소유권 이동)**: "모양은 그대로"가 목표라 스크린샷 비교가 가장 자연스러운 안전망이다
- **UI 정리 2단계(공용 부품 교체)**: 스크린샷 비교에 포커스, 키보드, 저장 흐름 테스트를 더한다
