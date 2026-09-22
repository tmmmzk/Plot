# 스케줄 분리 후속 작업

## 목적과 현재 상태

사용자 요청은 달력에 종속된 일정 기능을 공용 기능으로 빼는 것이다. 별도 스케줄 서버나 작업 큐를 만드는 작업이 아니다.

검토한 커밋은 `7f0df98`이고 비교 기준은 직전 `328ae76`이다. 아래 정리는 워킹 트리에 반영되어 있다. 후속 작업 전에 이 변경을 보존할 것.

- 기존 `releases.py`, `release_providers/`, `release_store.py`가 이미 수집·저장을 담당한다. 이를 계속 사용한다.
- `/api/media/release-events`, `/api/media/release-schedules/refresh`는 유지했다. 기존 `/calendar`, `/calendar/refresh`도 같은 구현에 연결된다.
- 달력은 새 API를 사용한다. 갱신 성공 시 일정·라이브러리·bootstrap 캐시를 함께 무효화한다.
- 전용 `release-schedules` 컨테이너, 관리 명령, polling 설정, lease, 동기화 상태 머신을 제거했다.
- `event_key`, 취소 상태, `scheduled_on`/`scheduled_at`, 모델 `save()` 호환 처리와 `0027_release_schedule_domain`을 제거했다. 기존 `airs_at` + `precision` 계약을 유지한다.
- 새 snapshot/normalizer 계층과 라이브러리 추가 시 raw 응답으로 일정을 저장하는 코드를 제거했다. 부분 응답으로 전체 일정을 덮어쓰는 문제까지 이번 분리에서 해결하려 하지 않는다.
- 기존 알림 워커의 일정 갱신과 달력의 stale 자동 갱신을 복원했다. 아래 1번 완료 전에는 자동 갱신을 지우지 말 것.

현재 로컬 Compose DB에는 `0027`이 적용되지 않았음을 확인했다. 다른 환경에 WIP를 배포했다면 해당 DB의 적용 여부부터 확인할 것. 적용된 DB에 `--fake`를 쓰거나 데이터를 초기화하지 말 것. 이번 작업에서는 실행 중인 서비스나 실제 데이터를 변경하지 않았다.

## 1. 달력 진입과 알림 설정에 관계없이 일정 갱신하기

현재 핵심 미완료 사항이다. `apps/notifications/delivery.py::refresh_stale_release_schedules()`는 활성 알림 규칙을 가진 사용자만 조회한다. 따라서 알림이 없는 사용자는 아직 달력을 열어야 일정이 수집된다.

수정 위치:

- `backend/apps/media/releases.py`
- `backend/apps/notifications/delivery.py`
- `backend/apps/notifications/management/commands/run_notification_worker.py`
- `backend/apps/media/tests_calendar.py`, `backend/apps/notifications/tests.py`

구현 지침:

1. 주기적 일정 갱신 함수를 `releases.py`로 옮긴다. media 서비스가 notifications를 import하지 않게 한다.
2. 알림 규칙 대신 활성 사용자의 추적 작품을 대상으로 삼는다. 사용자·작품별 최신 최상위 회차를 선택하고, 일시중지·중단 및 지원하지 않는 작품을 제외하는 기존 정책을 유지한다. 한 사용자가 중단했어도 다른 사용자가 추적 중이면 대상이다.
3. 작품 ID와 일정 source를 기준으로 중복을 없앤다. 기존 `ReleaseScheduleSync.refreshed_at`과 갱신 간격으로 stale 작품만 `sync_release_events()`에 전달한다. 새 작품은 sync 행이 없으므로 다음 polling에서 포함된다.
4. 기존 `run_notification_worker` 루프에서 일정 갱신 후 알림 발송을 호출한다. 알림을 설정하지 않아도 이 컨테이너는 기본 Compose로 실행된다. 서비스명 변경이나 컨테이너 추가는 필요 없다.
5. 제공자 오류는 기록하고 기존 일정과 성공한 갱신 기록을 보존한다. 일정 갱신 실패 때문에 저장된 일정의 알림 발송이 건너뛰어지지 않게 한다. 큐·lease·새 DB 필드는 추가하지 않는다.

완료 조건:

- 달력을 한 번도 열지 않고, 알림 규칙도 없는 사용자의 작품 일정이 워커 한 회 실행으로 저장된다.
- 같은 작품을 여러 사용자가 추적해도 한 회 실행에서 중복 수집하지 않는다.
- fresh 작품은 재수집하지 않고, 신규·stale 작품만 수집한다.
- 최신 회차가 paused/dropped인 사용자와 비활성 사용자만 추적하는 작품은 수집하지 않는다.
- 제공자 실패 후에도 기존 일정은 조회되고 저장된 일정의 알림 발송은 실행된다.

## 2. 공용 코드의 달력 이름 정리

동작 변경과 구분해서 작은 변경으로 처리한다.

- `latest_calendar_entries` → `latest_schedule_entries`로 바꾸고 알림·API·테스트의 import를 함께 수정한다.
- `CALENDAR_MEDIA_TYPES`, `INACTIVE_CALENDAR_STATUSES`, `PLOT_RELEASE_CALENDAR_REFRESH_SECONDS`도 실제 사용처와 함께 schedule 이름으로 정리한다. 마지막 항목은 현재 내부 설정 상수이므로 새 환경변수를 만들 필요 없다.
- `api_schemas.py`의 `ReleaseCalendar*`, `serializers.py`의 일정 payload/deduplicate 함수, 프론트 `types/calendar.ts`의 공용 일정 타입을 schedule/event 이름으로 옮긴다. 달력 화면 이름은 유지한다.
- `api/releaseSchedules.ts`가 달력 타입 파일에 의존하지 않게 한다. 사용하지 않는 프론트 `api/calendar.ts` 호환 export는 검색 후 삭제한다. 기존 백엔드 URL은 얇은 호환 경로로 유지한다.
- `queryKeys.releaseEvents` 내부 값이 아직 `release-calendar`다. 문자열을 바꾼다면 `tracking-cache.test.cjs`를 포함한 관련 사용처를 함께 수정한다.

추상 서비스 클래스, repository, plugin registry, 새 Django app은 만들지 않는다. 기존 함수와 파일을 활용한다.

## 3. 자동 갱신 책임 마무리와 문서

- 1번 테스트 통과 후 `CalendarScreen.tsx`의 stale 자동 갱신 effect/ref를 제거한다. 달력은 조회와 수동 새로고침만 담당하게 한다.
- 수동 새로고침 성공 시 일정·라이브러리·bootstrap 캐시 무효화는 유지한다. 홈 카드와 상세의 다음 일정이 재조회되는지 확인한다.
- 신규 작품의 첫 일정은 기존 워커의 다음 polling 이후 표시되는 것으로 범위를 정한다. 즉시 표시를 위해 라이브러리 트랜잭션 안에서 외부 API를 호출하거나, 상세 raw 응답을 전체 일정으로 저장하지 않는다.
- README의 캘린더/알림 설명에 갱신 대상이 알림 설정과 무관함을 반영한다. 실행 명령과 서비스 수는 그대로 유지한다.

## 이번 작업에서 하지 않을 것

- 날짜 전용 일정의 타임존 모델 재설계. `airs_at` + `precision`의 개선 필요성은 별도 이슈다.
- 일정 취소 이력, 재등장 처리, 알림 재발송 정책, provider snapshot 범위 모델 도입.
- 라이브러리 raw 응답 기반 초기 수집 최적화, 제공자 응답 필드 확장, 상태별 TTL 세분화.
- 추가 컨테이너, Celery, 작업 큐, 분산 잠금, DB migration.

## 검증

새 테스트는 위 완료 조건을 검증한다. 외부 제공자는 mock하고 실제 API를 호출하지 않는다. 기존 달력 조회·중복 제거·다음 일정·알림 중복 발송 방지 테스트를 유지한다.

```bash
# 로컬 소스를 쓰는 일회성 테스트 컨테이너. 실행 중인 backend 이미지만 검사하지 말 것.
docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps --pull never \
  -v "$PWD/backend:/app:ro" --entrypoint python backend \
  manage.py test apps.media.tests_calendar apps.notifications

docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps --pull never \
  -v "$PWD/backend:/app:ro" --entrypoint python backend \
  manage.py makemigrations --check --dry-run

cd frontend
npm run build
npm test
```

프론트 최종 확인: 달력을 열기 전 홈/상세의 다음 일정 표시, 달력 수동 새로고침 후 카드 갱신, 날짜 전용 일정에 가짜 시각이 표시되지 않는지 확인한다.
