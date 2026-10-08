# 기술 부채 조사와 정리 순서

조사일: 2026-09-28 · 기준 커밋: `605167c` · 상태: 조사 기록, 일부 후속 수정 완료

아래 진단과 검사 결과는 조사 당시 기준이다. 완료 항목은 [구조 조사 진행 기록](structure-audit.md#통합-실행-순서)에서 확인한다. 데이터 의미·API 계약은 작품 데이터 계약 1–8번(v0.12.0–v0.17.0)으로 처리했다.

## 현재 상태

상태 갱신: 2026-10-08. 아래는 후속 작업의 처리 상태다. 이후의 진단·우선순위·재현 수치는 2026-09-28 조사 당시 기록으로 보존한다.

| ID | 현재 상태 | 근거와 남은 범위 |
| --- | --- | --- |
| D01 | 완료 | #63. 백업과 일반 저장의 점수·진행도·날짜 검증, 시즌 0 복원 |
| D02 | 완료 | #78·#79. 날짜 기준 통일과 `ReleaseEvent.release_date` 저장, 캘린더 E2E |
| D03 | 완료 | #68·#69·#70. 일정 수집 한도·실패 재시도·worker 배치·알림 발견·순회 시간 확인 |
| D04 | 최소 범위 완료 | #67 테스트 로더와 [실제 브라우저 핵심 흐름](e2e-playwright-plan.md#현재-검증-범위). 리스트·모바일·화면 비교는 후속 |
| D05 | 완료 | 공유 파일 변경 시 양쪽 CI 실행과 변경 감지 대조 검사 |
| D06 | 완료(v0.15.0) | 데이터 계약 1–4번의 OpenAPI·생성 타입·fixture 대조. 7번에서 빈 metadata 두 벌과 병합 필드 목록을 없애고 화면이 생성 타입의 `catalog`를 읽음 |
| D07 | 완료(v0.15.0) | 출연·원제·출판(1–3번)과 사람·회사·영상·게임(5번) 변환을 도메인별 계약으로 전환. 조회 지원의 제공처 목록 중복은 6번(PR #90)에서 ID 기준 계산으로 대체. 7번에서 정상 조회가 저장된 catalog만 읽고 응답·추가 요청의 raw를 없앰. 분류만 기존 raw 규칙 유지 |
| D08 | 후속 | tracking의 유틸 소유권·활동·TV 동기화 책임 분리는 해당 기능 수정 시 진행. 완료한 검증·기록 계약을 다시 구현하지 않음 |
| D09 | 완료 | [2026-10-08 측정](#2026-10-08-측정). 제공처를 동시에 부르고 10초 마감 안에 온 결과만 돌려준다. 마감은 모든 제공처 요청까지 전달돼 응답 뒤에 남는 요청이 없다. 늦은 제공처는 문제 목록으로 알린다. 개발 검색 중앙값 1.66초 → 0.63초 |
| D10 | 완료(측정 후 유지) | [2026-10-08 측정](#2026-10-08-측정-1). 실제 규모(작품 약 100개)에서 병목이 없어 구조를 바꾸지 않는다. 라이브러리가 1,000개를 넘거나 bootstrap 서버 시간이 300ms를 넘으면 다시 본다 |

완료 항목의 세부 진행 기록은 [구조 조사](structure-audit.md#통합-실행-순서), 남은 작업 목록은 [할 일](../todo.md#그-밖의-작업)을 따른다.

## 조사 당시 판단

전면 재설계가 필요한 상태는 아니다. 기능별 API·캐시 모듈, 제공자 adapter, 추적 상태 검증, DB 잠금 순서, 이미지 처리 경계가 이미 있고 회귀 테스트도 상당하다. 추상 계층이 지나치게 많은 것보다는 **같은 데이터의 규칙이 서로 다른 저장·조회 경로에 흩어져 있는 것**이 더 큰 부채다.

조사 당시에는 백업 복원의 검증 불일치, 종일 날짜 모델, worker의 작업량 제한을 먼저 고치도록 제안했다. 이 세 항목은 후속 작업에서 완료했다. 아래는 제안의 근거로, 잘못된 기록을 저장하거나 앱이 만든 정상 기록을 복원하지 못하던 당시의 재현을 포함한다.

이번 조사에서는 애플리케이션 코드를 수정하지 않았다. 아래에서 **재현**은 임시 테스트로 동작을 확인한 것, **구조 확인**은 코드 경로로 확인한 것, **측정 필요**는 실제 운영 지연이나 규모의 영향까지 입증하지 않은 것을 뜻한다.

## 조사 범위와 검사 결과

Git 추적 파일 기준으로 백엔드 실행 코드 130개 파일·18,500줄, 백엔드 테스트 26개 파일·11,102줄, 프론트엔드 TS/TSX 157개 파일·17,947줄을 집계했다. 의존성 디렉터리와 백엔드 마이그레이션은 이 집계에서 제외했다. 숫자는 조사 범위를 나타내며 품질 점수가 아니다.

라우팅과 초기 로딩, 추적 기록·TV 시즌 동기화, 메타데이터·요약 저장, 검색·제공자, 리스트·스마트 리스트, 공개 일정·알림 worker, 백업 복원, 테스트 로더와 CI를 중점적으로 읽었다. 이미지·보안·다이얼로그는 경계와 호출 관계를 확인했다. 모든 화면의 브라우저 동작이나 모든 보안 경로를 감사한 것은 아니다.

| 검사 | 결과와 한계 |
| --- | --- |
| 프론트엔드 `npm test` | 145개 통과 |
| `npm run lint` / `npx tsc --noEmit` | 통과 |
| `npx vite build` | 통과. 라이선스 재생성을 포함한 `npm run build` 전체를 실행한 것은 아님 |
| 백엔드 Django 테스트 | 436개 통과, 약 121초 |
| 백업 경로 추가 조사 | 임시 테스트 2개로 아래 D01의 두 현상을 확인 |
| 종일 날짜 추가 조사 | DB 접근 없이 같은 시각을 서버 시간대 두 곳에서 복원해 날짜가 바뀜을 확인 |

백엔드는 실행 중인 컨테이너의 Python/JSON 소스 225개와 작업 트리의 SHA-256이 일치함을 확인한 뒤 검사했다. 기존 앱 DB 대신 `test_plot_debt_audit`, 추가 재현에는 `test_plot_debt_probe`를 생성했고 종료 시 삭제했다. 프로젝트의 `IsolatedCacheTestRunner`가 Redis 대신 테스트 전용 메모리 캐시를 사용했다. 운영 데이터 부하 측정, 실제 외부 제공자 호출, 브라우저 E2E는 수행하지 않았다.

## 조사 당시 우선순위

P1은 다음 부채 정리에서 먼저 해결할 항목, P2는 자주 손대는 코드의 변경 비용을 줄일 항목, P3는 주변 작업 때 함께 정리할 항목이다. 즉시 장애가 발생하고 있다는 뜻은 아니다. 크기는 예상 변경 범위이며 일정 약속이 아니다.

| ID | 우선순위 | 대상 | 근거 수준 | 범위 |
| --- | --- | --- | --- | --- |
| D01 | P1 | 백업 복원과 일반 저장의 검증 통일 | 결함 재현 | 중간: 검증·복원·회귀 테스트 |
| D02 | P1 | 종일 일정의 날짜 저장 | 시간대 변경 시 날짜 차이 재현, 기존 계획 있음 | 큼: 데이터 이행과 소비자 변경 |
| D03 | P1 | worker의 무제한 일정 수집과 발송 지연 | 구조 확인, 운영 영향 측정 필요 | 중간 |
| D04 | P2, 먼저 소규모 실행 | 브라우저 검증 공백과 테스트 로더 | 구조 확인 | 작게 시작 가능 |
| D05 | P2, 빠른 수정 가능 | 공유 계약을 놓치는 CI 변경 감지 | 구조 확인 | 작음 |
| D06 | P2 | API 메타데이터 계약과 수동 필드 목록 | 구조 확인 | 중간, 점진적 |
| D07 | P2 | 제공자 원본 해석이 media 저장 계층까지 확산 | 구조 확인 | 중간, 제공자별 |
| D08 | P2 | 추적 모듈의 책임 집중과 역방향 의존 | 구조 확인 | 중간, 검증 후 분리 |
| D09 | P2 | 검색의 전체 요청 시간 예산 부재 | 구조 확인, 운영 영향 측정 필요 | 중간 |
| D10 | 조건부 P2 | 전체 라이브러리 로딩·재조회 비용 | 구조 확인, 측정 필요 | 측정 후 결정 |

## D01. 백업 복원이 별도의 추적 규칙을 갖고 있다

**근거:** [data_transfer_validation.py](../../backend/apps/core/data_transfer_validation.py)의 `validate_backup_document`·`_decimal`, [data_transfer_apply.py](../../backend/apps/core/data_transfer_apply.py)의 `import_user_data`, [tracking_state.py](../../backend/apps/media/tracking_state.py)의 `normalize_score`·`normalize_progress`·`validate_date_range`, [tracking.py](../../backend/apps/media/tracking.py)의 `create_tv_season_tracking`.

일반 저장은 평점을 0~10으로 제한하고, 진행도를 전체 분량 이하로 맞추고, 시작일이 종료일보다 늦으면 거부한다. 복원은 별도 파서로 값을 읽고 `full_clean(validate_unique=False, validate_constraints=False)`에 의존한다. 현재 모델의 필드 검증만으로는 이 규칙을 보장하지 못한다. 사전 검증과 실제 적용 단계가 다시 같은 필드를 해석하는 중복도 있다.

임시 PostgreSQL 테스트에서 다음을 확인했다.

| 재현 | 실제 결과 |
| --- | --- |
| 정상 export의 tracking을 `score=99`, `progress=12`, `total=2`, 시작일 `2026-09-28`, 종료일 `2026-09-01`로 바꿔 import | 세 가지 불일치가 모두 DB에 저장됨 |
| `create_tv_season_tracking(..., season_number=0)`으로 특별편 기록 생성 → export → import | 생성·내보내기는 성공하지만 복원은 `시즌 번호 값이 올바르지 않습니다`로 실패 |

시즌 생성은 음수만 거부하지만 복원은 시즌 번호 최솟값을 1로 정한다. 이 차이는 복원 사전 검증과 적용 코드 양쪽에 있다. 단순히 파일을 나누는 것으로 해결되지 않는 규칙 중복의 구체적인 사례다.

**최소 수정:** 부작용 없는 추적 값 검증을 공통 소유자로 모으고 일반 저장과 복원이 공유한다. 복원은 기존 날짜·이력을 보존해야 하므로, 자동 날짜 채우기나 `created` 이벤트 생성까지 일반 mutation을 그대로 재사용해서는 안 된다. 입력 파일의 형식 검증, 값의 도메인 검증, DB 적용을 구분하되 범용 import 프레임워크를 만들 필요는 없다. 시즌 0의 허용 정책도 생성·복원에서 맞춘다.

**완료 기준:** 위 두 재현을 회귀 테스트로 고정한다. 앱이 만든 TV 특별편·일반 시즌·반복 감상 기록이 export/import를 왕복한다. 평점·진행도·날짜가 잘못된 백업은 일관된 오류로 거부하거나 명시한 정규화 정책을 따른다. 실패 시 전체 롤백과 원래 이력·날짜 보존을 확인한다. DB 제약 추가는 기존 잘못된 데이터의 처리 정책을 정한 뒤 한다.

## D02. 종일 날짜를 시각으로 저장하고 다시 복원한다

**근거:** [models.py](../../backend/apps/media/models.py)의 `ReleaseEvent`, [release_dates.py](../../backend/apps/media/release_dates.py)의 `_date_only_datetime`, [icalendar_service.py](../../backend/apps/media/icalendar_service.py)의 `release_date`·`events_for_range`, [nextRelease.ts](../../frontend/src/lib/nextRelease.ts).

`precision=date`도 서버 기본 시간대 오전 9시의 `airs_at`으로 저장한다. ICS와 캘린더 응답은 현재 서버 시간대로 날짜를 복원한다. 저장 당시 시간대가 달라지면 원래 날짜를 확정할 수 없다. 홈·라이브러리의 다음 일정은 `NextReleaseOut.airs_at`을 브라우저의 `Date`로 읽기 때문에 다른 시간대에서 전날·다음 날로 표시될 여지도 남는다.

현재 [CalendarScreen.tsx](../../frontend/src/features/calendar/CalendarScreen.tsx)는 종일 일정 응답의 `release_date`를 우선 사용한다. 따라서 “모든 캘린더 화면이 지금 시간대에 따라 틀린다”는 진단은 과장이다. 남은 문제는 저장 원본과 소비 경로의 불일치다.

실제 `_date_only_datetime`·`release_date`를 호출해 `Pacific/Kiritimati`에서 만든 `2026-09-28` 일정을 `Pacific/Honolulu`로 서버 설정만 바꿔 읽으면 `2026-09-27`이 되는 것을 확인했다. DB나 사용자 설정을 변경하지 않고 `override_settings`와 저장하지 않은 모델 객체로 재현했다.

**후속 완료:** #78·#79에서 날짜 기준 통일과 `ReleaseEvent.release_date` 저장을 구현했다. 상세 내용은 [구조 조사 D02 진행 기록](structure-audit.md#통합-실행-순서)에 있다. 이 항목을 신규 구현 작업으로 다시 실행하지 않는다.

**완료 기준:** 기존 계획의 시간대·월 경계·UID·알림 회귀 조건에 더해, 같은 작품의 카드·상세·캘린더·ICS가 같은 종일 날짜를 보여야 한다. 범용 날짜 추상 계층을 새로 도입할 필요는 없다.

## D03. 일정 수집이 알림 발송을 기다리게 한다

**근거:** [run_worker.py](../../backend/apps/core/management/commands/run_worker.py)의 `TASKS`·`run_due_tasks`, [releases.py](../../backend/apps/media/releases.py)의 `refresh_stale_release_schedules`, [release_providers/tmdb.py](../../backend/apps/media/release_providers/tmdb.py)의 `sync_tmdb_release_events`, [delivery.py](../../backend/apps/notifications/delivery.py)의 `_dispatch_before_rule`.

worker는 일정 수집 → 알림 발송 → 상세 갱신 → 시작 시 요약 재계산을 순서대로 실행한다. 상세 갱신에는 5개 제한이 있지만 일정 수집은 stale 작품 전체를 처리한다. TMDB는 작품별로 순차 네트워크 요청을 하고 실패 작품은 다음 순회에서도 stale로 남는다. 요약 재계산도 한 번 호출하면 전체 작품을 끝까지 순회한다.

개별 알림은 기본 15분의 유예 구간 안에 든 이벤트만 발견한다. 따라서 일정 수집이나 이전 순회의 전체 작업이 길어져 그 구간을 지나면, 아직 delivery로 발견하지 않은 알림이 빠질 수 있다. 예컨대 작품 120개의 요청이 각각 약 8초 걸리는 조건이면 수집만 약 16분이다. 이는 코드에서 도출한 조건부 사례이며 운영에서 실제 누락을 관측했다는 뜻은 아니다.

**최소 수정:** 일정 수집에도 작품 수·경과 시간 한도를 둔다. 오래된 항목부터 안정적으로 고르고 실패 항목의 재시도 시각을 저장해 계속 같은 실패가 앞을 차지하지 않게 한다. 알림을 긴 작업 사이에 실행할 수 있게 하고, 요약 재계산은 다음 순회로 이어갈 수 있는 배치로 제한한다. 발송 대상 발견 구간과 재시도 정책도 함께 확인한다. 단순히 `TASKS` 순서만 바꾸면 긴 순회 문제는 남는다.

**완료 기준:** 느린 제공자·연속 실패를 모사해도 발송 확인 간격의 상한을 지킨다. 작업별 소요 시간, 처리 개수, 실패 개수, 마지막 성공을 로그에서 확인할 수 있다. 단일 worker와 작은 작업 표는 유지해도 충분하며, 이 단계에서 Celery나 별도 큐 시스템 도입은 필요하지 않다.

## D04. 테스트가 실제 브라우저와 모듈 연결을 대신하지 못한다

**근거:** [load-source.cjs](../../frontend/tests/load-source.cjs), [dialog-presence.test.cjs](../../frontend/tests/dialog-presence.test.cjs), [auth-session.test.cjs](../../frontend/tests/auth-session.test.cjs), [frontend/README.md](../../frontend/README.md), [CI workflow](../../.github/workflows/container-images.yml).

프론트 테스트 27개 파일 중 24개가 자체 `loadSource`를 사용한다. 이 로더는 TypeScript 파일을 개별 변환해 VM에서 실행하고 주입하지 않은 import에는 `{}`를 반환한다. 일부 테스트는 실제 React·QueryClient를 쓰지만, portal·DOM·focus·history는 상당 부분 대체한다. 따라서 테스트 성공만으로 실제 import 연결과 브라우저 포커스·뒤로가기·폼 제출까지 확인했다고 볼 수 없다.

특히 다이얼로그는 닫힘 애니메이션, 교체, 미저장 확인, 포커스 복귀를 직접 관리한다. 이 복잡성 자체는 제품 요구에 대응하지만, 그것을 검증하는 DOM이 가짜인 것은 비용 대비 보완 가치가 크다. README에는 브라우저 별도 검증 방침이 있으나 CI에 자동화된 브라우저 검증은 없다.

**최소 수정:** 로더가 모르는 import를 조용히 통과시키지 않고 명시적으로 실패하게 한다. 브라우저 테스트는 로그인·로그아웃 후 계정 데이터 격리, URL 직접 진입·뒤로가기, 다이얼로그 미저장 확인·포커스 복귀, 기록 저장 후 목록 반영부터 소수 추가한다. 기존 순수 함수·QueryClient 테스트를 전부 갈아엎을 이유는 없다.

**완료 기준:** 테스트용 대체 컴포넌트가 아닌 실제 화면·모듈을 사용하는 핵심 흐름이 CI에서 실행된다. 필요한 테스트 도구 선택은 구현 시 결정하며, 테스트 도구 교체 자체를 성과로 삼지 않는다.

## D05. 공유 계약 변경이 프론트 CI를 실행하지 않는다

**근거:** [container-images.yml](../../.github/workflows/container-images.yml)의 `Detect changed components`, [smart-list-rules.test.cjs](../../frontend/tests/smart-list-rules.test.cjs)의 서버 계약 대조, [tests_smart_lists.py](../../backend/apps/media/tests_smart_lists.py)의 `test_contract_file_matches_the_rules`, [smart_list_contract.json](../../backend/apps/media/smart_list_contract.json).

스마트 리스트 계약은 `backend/apps/media/smart_list_contract.json`에 있다. 백엔드는 실제 규칙과 이 파일을 대조하고, 프론트 테스트는 이 파일과 UI 정의를 대조한다. 이 검증 구조는 유용하다.

그러나 PR 변경 감지는 `backend/*`를 백엔드 변경으로만 취급한다. 서버 규칙과 JSON을 함께 바꾸고 프론트 수정을 누락한 PR은 백엔드 검사만 통과할 수 있다. 바로 그 불일치를 찾을 프론트 계약 테스트는 실행되지 않는다. main push에서는 양쪽을 검사하지만 PR 병합 전 보호가 빠져 있다.

**최소 수정:** 해당 계약 파일 변경 시 프론트 검사도 실행하게 한다. 공유 계약이 더 생기면 그때 명시적인 경로 목록을 넓힌다. 전용 작업 그래프나 모노레포 도구는 필요하지 않다.

**완료 기준:** 계약 파일만 변경한 경우 양쪽 검사가 선택되고, 프론트 정의와 다른 계약은 PR 단계에서 실패한다. 공유 계약 대조 방식은 유지한다.

## D06. 메타데이터 계약과 필드 목록을 여러 곳에서 손으로 맞춘다

**근거:** [plot/api.py](../../backend/plot/api.py)의 `bootstrap`, [api_schemas.py](../../backend/apps/media/api_schemas.py), [types/media.ts](../../frontend/src/types/media.ts), [routing.ts](../../frontend/src/app/routing.ts)의 `emptyMetadata`, [mediaDefinitions.ts](../../frontend/src/lib/mediaDefinitions.ts)의 `emptyMediaMetadata`, [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts)의 `mergeMediaMetadata`.

백엔드 schema와 프론트 타입 외에 빈 metadata 두 벌과 병합용 문자열·배열·숫자 필드 목록까지 수동으로 유지한다. 필드가 늘면 타입을 고쳐도 병합 목록에서 빠질 수 있다. `mergeMediaMetadata`는 강제 타입 단언으로 넓은 키 배열을 처리해 누락을 컴파일 단계에서 잡지 못한다.

일부 API 응답도 계약이 느슨하다. `bootstrap`은 응답 schema 없이 딕셔너리를 반환하고 프론트 `apiFetch<T>`는 파싱 결과를 타입 단언한다. AST 집계상 endpoint decorator 113개 중 23개에 명시적인 `response=`가 없지만, 이 중 파일·204·직접 HTTP 응답도 있으므로 23개 모두를 결함으로 세어서는 안 된다.

**최소 수정:** 빈 metadata를 하나로 통일한다. 누락·빈 배열·빈 문자열을 어떻게 병합할지 먼저 정하고, 타입 검사로 모든 병합 대상이 포함되는 작은 정의를 둔다. `bootstrap` 같은 핵심 JSON 응답과 공통 normalized metadata에 구체적인 schema를 보강한다. 제공자 원본 `raw`는 개방형 데이터로 남겨도 된다.

**완료 기준:** 공개 metadata 필드 변경 시 API schema·프론트 타입·기본값·병합 정책 사이의 누락을 검사가 잡는다. schema가 준비되기 전에 전체 OpenAPI 코드 생성부터 도입하지 않는다. 현재는 변경한 도메인만 생성 타입으로 연결하고 나머지는 수동 타입을 유지한다([프론트 API 계약](../../frontend/src/api/README.md)).

## D07. 제공자 응답 해석이 저장 계층까지 새어 나온다

**근거:** [metadata.py](../../backend/apps/media/metadata.py)의 `update_media_from_detail`, [providers/normalization.py](../../backend/apps/providers/normalization.py), [adapters/tmdb.py](../../backend/apps/providers/adapters/tmdb.py)의 `_tmdb_search_result`와 다른 adapter의 검색 결과 변환, [media_summary.py](../../backend/apps/media/media_summary.py)의 `DETAIL_PROVIDERS`, [mediaDefinitions.ts](../../frontend/src/lib/mediaDefinitions.ts)의 `isRefreshableProvider`.

adapter와 정규화 계층이 있는데도 `media/metadata.py`가 AniList의 `coverImage`·`title`, TMDB의 `poster_path`, Open Library의 `_work`·`_edition`, 각 도서 제공자의 원본 필드를 직접 해석한다. 제목·포스터·원제 처리 일부는 검색 결과 변환과 겹친다. 상세 지원 여부도 registry/capabilities 외에 서버와 프론트의 제공자 목록으로 반복한다.

문제는 `if provider == ...` 문법이 아니라, 외부 필드나 지원 제공자가 바뀔 때 저장·UI 계층도 함께 수정해야 한다는 점이다.

**최소 수정:** 상세 원본에서 제목·원제·포스터·normalized metadata를 만드는 작은 제공자별 함수를 제공자 계층에 둔다. media 계층에는 병합·잠금·저장·진행도 재조정만 남긴다. 검색과 상세 응답의 차이는 유지하고 실제 같은 변환만 공유한다. 상세 지원 여부는 서버가 이미 아는 capability에서 응답에 담아 전달하는 방향을 검토한다.

**완료 기준:** 제공자 원본 필드 변경 때문에 `media/metadata.py`와 UI 제공자 목록을 동시에 고치지 않아도 된다. 제목의 locale fallback, 도서 판본 유지, 사용자 이미지 보존이 회귀 테스트를 통과한다. 공통 기반 클래스나 동적 plugin registry로 모든 adapter를 재작성하지 않는다.

## D08. 추적 기능의 중심 파일이 저수준 유틸리티까지 소유한다

**근거:** [tracking.py](../../backend/apps/media/tracking.py) 943줄, [serializers.py](../../backend/apps/media/serializers.py)의 `tracking` import, [tracking_totals.py](../../backend/apps/media/tracking_totals.py)의 `tracking` import, [library_service.py](../../backend/apps/media/library_service.py)의 `normalize_optional_url` import, [tv_tracking.py](../../backend/apps/media/tv_tracking.py).

`tracking.py`는 활동 스냅샷·이벤트 기록, URL 검증, 에피소드 기록 보정, TV 부모와 시즌 동기화, 생성·변경·삭제 진입점을 함께 갖는다. 그래서 serializer와 라이브러리 추가 검증 같은 호출자가 작은 함수를 쓰기 위해 큰 mutation 모듈을 의존한다. `first_int`는 이미 `tracking_state.py`에 있는데 일부 호출자는 `tracking.py`를 거쳐 가져온다. `tv_tracking.py`라는 파일은 있지만 순수 helper 세 개만 있고 실제 TV 동기화는 중심 파일에 남아 있다.

**최소 수정:** D01의 검증 소유권부터 정리한다. 기존 owner가 있는 함수는 그곳에서 직접 import한다. 그다음 활동 스냅샷·이벤트 기록처럼 독립적인 묶음만 분리한다. TV 동기화 추출은 마지막에 하고, 기존 media → entry → episode lock 순서를 유지한다. 파일 길이를 목표로 잘게 자르지 않는다.

**완료 기준:** serializer와 일반 입력 검증이 tracking mutation 모듈을 가져오지 않는다. 생성·변경·TV 동기화·복원별로 어떤 규칙을 공유하고 어떤 부작용은 별도인지 명확하다. 진행도·완료·반복 감상·삭제 동작이 유지되고 분리 과정에서 순환 import가 생기지 않는다.

## D09. 검색의 개별 timeout과 전체 대기 시간이 맞지 않는다

**근거:** [providers/search.py](../../backend/apps/providers/search.py)의 `search_enabled_providers`, [http_client.py](../../backend/apps/providers/http_client.py)의 `client`, [adapters/tmdb.py](../../backend/apps/providers/adapters/tmdb.py)의 `search_tmdb`·`_tmdb_get`, [api/client.ts](../../frontend/src/api/client.ts)의 `requestTimeoutMs`.

검색은 활성 제공자를 순차 호출한다. 개별 제공자 HTTP timeout 기본값은 8초이고 설정상 최대 30초까지 허용한다. TMDB는 미디어 종류별 요청과 일부 실패 재시도도 한다. 프론트는 API 전체를 30초 후 중단한다. 여러 제공자가 느리면 서버가 성공 결과 일부를 모았더라도 사용자에게 응답하기 전에 클라이언트가 포기할 수 있다.

timeout 숫자를 단순 합산한 값이 모든 요청의 정확한 상한은 아니다. 핵심은 요청 전체의 deadline이 없다는 점이다. 현재 실제 검색 latency는 측정하지 않았다.

**최소 수정:** 검색 전체 시간 예산과 제공자별 소요 시간을 기록한다. 예산 안에서 부분 결과와 실패 정보를 반환하는 정책을 정한다. 필요하면 작은 고정 동시성으로 제공자를 호출하되 기존 제공자 우선순위·페이지네이션·속도 제한을 유지한다. 프론트 timeout을 늘리는 것만으로 해결하지 않는다.

**완료 기준:** 여러 제공자의 지연·실패를 모사했을 때 성공 결과가 정한 시간 안에 돌아온다. 검색 취소 이후 불필요한 후속 호출도 제한한다. 전체 async 전환이나 범용 네트워크 실행기를 만들 필요는 없다.

### 2026-10-08 측정

`search_enabled_providers`를 실제 제공처로 호출하고 제공처 호출마다 시간을 쟀다. 운영 사용자의 검색 소스 설정(TMDB·AniList·YES24·IGDB)으로 검색어 5개(한글·영어, 애니·영화·도서·게임), 검색 사이 3초. 결과 캐시는 쓰지 않았고 실패는 없었다.

| | 개발 | 운영 |
| --- | ---: | ---: |
| 검색 한 번 중앙값 / 최대 | 1.66초 / 4.16초 | 1.38초 / 1.90초 |
| 가장 느린 제공처(동시 호출 시 예상) 중앙값 / 최대 | 0.78초 / 1.59초 | 0.53초 / 0.76초 |
| TMDB(영화·TV 요청 2번) | 0.78초 | 0.53초 |
| AniList / YES24 / IGDB | 0.34 / 0.38 / 0.25초 | 0.26 / 0.06 / 0.18초 |

개발 환경의 첫 측정(기본 소스, 검색어 3개)은 중앙값 2.90초였고, 첫 검색만 느린 것은 연결을 처음 맺는 비용으로 보인다. 평소 속도는 화면 제한 시간의 5% 안팎이다. 문제는 최악의 경우다. 요청마다 제한 시간이 8초이고 차례로 기다리므로, 운영 설정에서 요청 5번(TMDB 2번 포함)이 모두 멈추면 40초가 걸려 화면이 30초에 포기하고, 서버가 앞서 받은 결과도 보이지 않는다.

동시 호출만으로는 부족하다. TMDB는 통신 오류(제한 시간 초과 포함)와 5xx를 한 번 더 시도하므로 혼자서 2요청 × 2번 × 8초 = 32초가 될 수 있다. 그래서 둘을 함께 썼다. `search_enabled_providers`가 제공처를 작은 스레드 풀에서 동시에 부르고(제공처마다 요청은 지금처럼 하나씩이라 각 서버의 부담은 그대로), `SEARCH_DEADLINE_SECONDS`(10초)까지 기다린 뒤 원래 우선순위 순서로 결과를 합친다. 마감은 공용 HTTP 클라이언트(`http_client.deadline`)로 모든 제공처 요청에 전달된다. 요청마다 제한 시간이 "설정값과 마감까지 남은 시간 중 짧은 쪽"이 되고, 남은 시간이 없으면 보내지 않는다(다시 시도와 리다이렉트 포함). 그래서 응답 뒤에 남는 스레드와 외부 요청이 없고, 검색 스레드는 동시에 처리 중인 요청 수 × 제공처 수를 넘지 않는다. 마감 뒤에 난 실패는 "응답이 늦어 이번 검색 결과에서 빠졌습니다"로 알린다. 처음에는 늦은 호출을 뒤에서 마저 끝내게 했다가, 요청마다 남는 작업에 서버 전체 한도가 없다는 리뷰를 받고 바꿨다. 응답이 아주 조금씩 계속 흘러드는 경우만 마감을 조금 넘길 수 있다. 같은 측정(개발, 검색어 5개)에서 검색 한 번은 중앙값 1.66초 → 0.63초, 최대 4.16초 → 0.76초로 가장 느린 제공처(TMDB) 시간과 거의 같아졌다. 제공처 호출마다 HTTP 연결을 새로 맺는 비용은 따로 남아 있다.

## D10. 전체 라이브러리가 초기 진입과 mutation 비용에 연결돼 있다

**근거:** [plot/api.py](../../backend/plot/api.py)의 `bootstrap`, [serializers.py](../../backend/apps/media/serializers.py)의 `library_summary_payloads`·`next_release_payload_map`, [useAppData.ts](../../frontend/src/app/useAppData.ts), [libraryModel.ts](../../frontend/src/app/libraryModel.ts), [trackingCache.ts](../../frontend/src/lib/trackingCache.ts).

bootstrap이 사용자의 모든 tracking 요약을 포함하고 앱은 이 배열로 탐색과 목록 모델을 만든다. tracking 변경은 `library` prefix와 여러 파생 query를 무효화한다. 정확성을 우선한 단순한 방식이지만 기록 수가 늘면 설정 화면 진입에도 전체 데이터가 필요하고 작은 진행도 변경도 전체 목록 재조회로 이어진다. 다음 일정은 대상 작품의 미래 이벤트를 모두 읽은 뒤 작품별 첫 이벤트를 고른다.

이미 `select_related`, metadata defer, artwork 일괄 조회를 사용한다. 이를 N+1 문제라고 진단하면 부정확하다. **현재 느리다는 증거는 없으므로 페이지네이션 재설계를 바로 시작할 항목은 아니다.**

**먼저 측정:** 테스트 데이터 100/1,000/5,000 tracking에서 bootstrap 응답 크기·서버 시간·브라우저 모델 계산 시간을 기록한다. 진행도 한 번 변경할 때 재요청 개수와 응답 크기도 확인한다. 팀이 허용할 초기 진입·저장 후 반영 시간을 정하고 그 기준을 넘을 때만 구조를 바꾼다.

**필요할 때의 최소 수정:** 인증·설정 bootstrap과 라이브러리 로딩을 분리하고, slug/ID 직접 상세 조회를 활용해 전체 배열 의존을 줄인다. 가장 큰 목록부터 서버 필터·페이지네이션을 검토한다. 전 화면 normalized store나 일반화된 캐시 그래프를 먼저 만들지 않는다. 현재 규모가 기준을 만족하면 측정 기록을 남기고 종료해도 된다.

### 이전 측정 기준선과 구조 변경을 미룬 이유

2026-09-21, PR #44의 리팩토링 종료 시점에 로컬 Node 26에서 합성 `LibrarySummary`의 JSON 처리, 실제 selector·앱 모델 계산과 `PosterGrid` 서버 렌더링을 측정했다. 아래는 준비 실행 뒤 중앙값이다.

| 항목 수 | 라이브러리 JSON | JSON 파싱 | 앱 모델 | 홈 최신순 selector | 카테고리 필터·정렬 | PosterGrid 서버 렌더링 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 68,704 B | 0.202 ms | 0.028 ms | 0.243 ms | 0.021 ms | 11.035 ms |
| 500 | 346,072 B | 1.024 ms | 0.079 ms | 1.920 ms | 0.173 ms | 57.115 ms |
| 1,000 | 692,916 B | 2.052 ms | 0.146 ms | 4.083 ms | 0.414 ms | 104.624 ms |
| 5,000 | 3,490,610 B | 10.304 ms | 0.813 ms | 21.299 ms | 2.479 ms | 미측정 |

당시 로컬 데이터의 최대 사용자 기준 bootstrap은 작품 기록 91개, 76,053 B였다. 컨테이너의 Django 요청 경로를 2회 준비 후 10회 측정한 중앙값은 114.84 ms, p95는 161.42 ms였다.

이 측정은 현재 코드·운영 환경의 재측정이 아니며, 서버 렌더링 수치는 실제 브라우저의 레이아웃·그리기 비용이 아니다. 변경 후 재요청 수·응답 크기와 브라우저 초기 로딩 시간도 포함하지 않는다. 따라서 위 기준선만으로 D10의 후속 측정을 완료한 것으로 보지 않는다.

### 2026-10-08 측정

임시 테스트 DB에 합성 사용자(작품 종류·상태를 섞고, 방영 중 작품 20%에 앞으로의 일정 10개)를 만들어 Django 요청 경로로 쟀다. 서버 시간은 준비 2회 뒤 10회의 중앙값, 화면 계산은 같은 응답으로 Node에서 실제 모듈을 20회 돌린 중앙값이다.

| 기록 수 | bootstrap(gzip) | 서버 시간 | SQL | JSON 파싱 | 앱 모델 | 홈 섹션(기본 3개) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 83KB(5.6KB) | 21ms | 4 | 0.4ms | 0.06ms | 0.9ms |
| 1,000 | 830KB(46KB) | 232ms | 4 | 3.6ms | 0.25ms | 9.2ms |
| 5,000 | 4.2MB(228KB) | 1,088ms | 4 | 19.7ms | 2.3ms | 46ms |

- SQL은 규모와 상관없이 4개다. 서버 시간은 행 수에 비례하고(행당 약 0.22ms), 1,000개 기준 절반은 행을 응답 모양으로 만드는 데, 절반은 응답 스키마 검증에 든다.
- 진행도 +1(`POST /trackings/{id}/progress`)은 규모와 상관없이 약 10ms, 응답 1.3KB다. 화면은 응답의 그 작품 줄만 라이브러리 캐시에 바꿔 끼우고 전체를 다시 받지 않는다. 기록 화면들의 쿼리는 무효화만 해서, 떠 있는 화면이 아니면 요청이 없다. 줄이 바뀌면 앱 모델과 홈 섹션을 다시 계산한다(5,000개에서 약 50ms).
- 실제 규모는 작품 약 100개로 첫 줄에 해당한다. 구조는 바꾸지 않고, 라이브러리 1,000개 또는 bootstrap 서버 시간 300ms를 넘으면 홈 섹션 계산과 bootstrap 분리부터 다시 본다.

당시 규모에는 입증된 병목이 없었고, 상세 URL 복원과 홈·분류 화면은 전체 라이브러리를 사용하며 알림 설정도 같은 query 캐시를 공유했다. bootstrap 분리·페이지네이션·가상화는 요청·상태 경계를 늘리므로 적용하지 않았다. 기록 규모가 커지거나 브라우저의 긴 작업이 확인되면 위의 후속 측정으로 다시 판단한다. 1,000개에서 커진 서버 렌더링 비용은 긴 목록을 먼저 확인할 근거로만 사용한다.

## P3. 주변 작업과 함께 정리할 부분

| 대상 | 관찰과 적정 범위 |
| --- | --- |
| 호환용 재수출 | `frontend/src/api/index.ts`, `types.ts`, `lib/media.ts`는 앱 내부 사용을 금지하면서 테스트로 존재를 보장한다. 외부 소비자 존재와 호환 기간을 확인해 종료 시점만 정한다. 런타임 부담이 작아 우선순위는 낮다. 옛 URL·service worker 정리 코드는 기존 설치 지원 용도이므로 일괄 삭제하지 않는다. |
| route 간 helper import | `api_routes/lists.py`가 `artwork.py`에서 CSRF·focus schema/검증을 가져온다. CSRF는 기존 `core/api_common.py`를 직접 쓰고, 실제 공유 focus 검증만 적절한 기존 모듈로 옮긴다. route마다 service를 의무적으로 추가할 필요는 없다. |
| private 이름의 공유 함수 | `serializers.py`가 artwork의 `_entry_artwork`·`_resolved_artwork`, ICS가 serializer의 `_deduplicate_release_events`를 사용한다. 공유할 함수의 이름과 소유권을 명시한다. 날짜 모델 변경 때 일정 중복 제거를 일정 계층으로 옮기는 정도면 된다. |
| 조밀한 코드 표기 | `detailMetadata.ts`처럼 한 줄에 조건·반복·할당이 압축된 곳은 해당 로직을 수정할 때 읽기 쉽게 푼다. 저장소 전체 포맷 변경과 기능 수정을 섞지 않는다. |
| 큰 UI/CSS 파일 | `AdminUsers.tsx`, `AuthPosterSettings.tsx`, `CharacterSection.tsx`, `settings.css` 등은 크지만 크기 자체가 결함은 아니다. 독립된 폼이나 상태 전이를 변경할 때만 추출하고, CSS 분리는 실제 소유권 충돌이 확인된 선택자를 대상으로 한다. |

## 지금 유지해도 되는 설계

- **Django app + 함수형 서비스 + React 기능 폴더:** repository interface, DI container, 범용 CRUD 계층을 추가할 근거가 없다.
- **제공자별 adapter와 분류 예외:** 원본 API·판본·분류가 실제로 다르다. 모든 제공자를 동일한 인터페이스 구현체로 강제하면서 예외를 다른 곳으로 밀어내지 않는다.
- **미디어 요약 컬럼·facet·`save()`의 동기화와 bulk write 제한:** 목록에서 큰 JSON을 읽지 않고 스마트 리스트를 SQL로 계산하려는 목적이 있다. 이 저장 복잡성을 없애면 읽기와 일관성 비용이 돌아온다. 전체 재계산의 실행 방식은 D03에서 다룬다.
- **Query key 중앙화, tracking/list 캐시 함수:** 여러 화면에 영향을 주는 저장을 한곳에서 처리하는 것은 필요하다. 한 화면짜리 mutation까지 추상화하지 않으면 된다.
- **`DialogPresence`·`DialogFrame`, `runOrderedSave`:** 닫힘·교체·미저장 보호와 부분 저장 실패 재시도라는 실제 동작을 맡고 있다. 삭제보다 D04의 실제 브라우저 검증이 우선이다.
- **단순 worker 작업 표:** 작업 네 개를 이름·함수·once로 표현하는 작은 dataclass는 과도한 framework가 아니다. 문제는 실행 시간 제한이다.
- **마이그레이션 이력과 기존 설치 호환:** 여러 단계의 이전 기록은 현재 실행 계층 수와 다르다. 미관상 squash하거나 옛 데이터와 옛 백업을 변환하는 정방향 이행을 제거하지 않는다. 마이그레이션 되돌리기는 지원하지 않고 업데이트 전 DB 덤프로 복구한다(2026-10-08).
- **이미지 프록시의 권한·호스트 검증·영구/임시 저장 구분:** 서로 다른 수명과 공개 범위를 처리한다. 보안·캐시 경계를 코드 길이 때문에 합치지 않는다.

## 실행 순서와 멈출 기준

회차 덮어쓰기, D01·D02·D03·D05와 D04의 최소 브라우저 검증은 후속 작업에서 완료했다. 데이터 의미·API 계약은 작품 데이터 계약 1–8번으로 처리했다. 남은 UI 정리와 성능 측정 등의 범위는 [구조 전수 조사](structure-audit.md#통합-실행-순서)를 따른다.

“용인되는 수준”의 완료 조건은 다음과 같다.

- 앱이 만든 데이터를 백업·복원할 수 있고 어느 저장 경로에서도 추적 값의 기본 규칙이 깨지지 않는다.
- 종일 날짜가 시각 변환에 의존하지 않으며 일정·카드·ICS·알림의 기준이 명시돼 있다.
- 느린 외부 제공자가 worker나 검색 요청 전체를 무제한 붙잡지 못한다.
- 공개 계약 변경의 불일치와 핵심 브라우저 흐름 회귀를 병합 전에 발견한다.
- 제공자 필드 변경과 추적 규칙 변경의 수정 위치가 좁아져 있다.
- 라이브러리 비용은 측정 결과가 허용 범위에 있거나 필요한 화면만 개선돼 있다.

이 조건을 만족하면 500줄짜리 파일, 명시적인 제공자 분기, 수동 TypeScript 타입이 일부 남아 있어도 정리를 멈춰도 된다. 파일 수·줄 수·추상화 수를 더 줄이는 것만으로 별도 리팩토링을 열지 않는다.

## 재현 메모

D01 추가 조사는 Django `TestCase`에서 실제 `MediaItem`·`TrackingEntry`를 만들고 `export_user_data` → `import_user_data`를 호출했다. 사용자 환경설정 검증에는 실제 `validate_home_sections`와 `validate_avatar_data_url`을 전달했다. 평점·진행도·역전 날짜는 복원 후 `refresh_from_db()`로 저장값을 확인했다.

시즌 0 재현에서는 외부 호출만 다음처럼 대체한 뒤 **실제 tracking 서비스**를 실행했다.

```python
with patch("apps.media.tracking.get_or_refresh_structure", return_value={
    "groups": [{"id": "0", "number": 0, "title": "Specials", "item_count": 2}],
}):
    season = create_tv_season_tracking(user, parent.pk, 0, TrackingEntryCreateIn())
assert season.season_number == 0
document = export_user_data(user)
# 조사 당시 import_user_data(user, document, 실제 검증 콜백들)는 HttpError(400).
```

추가 테스트 2개의 성공은 **조사 당시 문제가 존재함을 확인한 결과**다. 당시 임시 스크립트는 애플리케이션 테스트 파일에 반영하지 않았다. 이후 #63에서 정상 동작을 기대하는 회귀 검증과 수정을 완료했으며, 위 재현 기록 자체를 현재의 실패 결과로 읽지 않는다.
