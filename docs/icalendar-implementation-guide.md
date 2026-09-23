# iCalendar 구독 및 내보내기 구현 가이드

작성일: 2026-09-23  
상태: 1차 코드 구현. 구독·다운로드·주소 관리와 화면 연결을 추가했으며 외부 캘린더 앱 검수는 아직 진행하지 않았다.

**추천: 개인별 읽기 전용 캘린더 구독을 제공하고, 현재 월의 `.ics` 다운로드를 함께 지원한다.**

Plot에서 추적하는 작품의 방영·개봉·출시 일정을 평소 사용하는 캘린더에서 볼 수 있게 한다. 작품 일정이 바뀌면 구독 앱이 다음 조회에서 변경 내용을 받아간다. 기존 일정 수집과 백그라운드 worker를 재사용할 수 있어서 기능의 효용에 비해 추가 인프라가 작다.

단, iCalendar는 데이터 형식이다. 이번 범위에서 자동 갱신은 HTTPS URL을 주기적으로 읽는 구독으로 구현한다. 다운로드한 파일을 가져오는 것은 일회성 복사이며, Google OAuth나 CalDAV 양방향 동기화는 포함하지 않는다. 가져오기와 구독의 차이, 외부 앱 갱신 지연은 [Microsoft 안내](https://support.microsoft.com/en-us/outlook/import-or-subscribe-to-a-calendar-in-outlook-com-or-outlook-on-the-web)에서도 확인할 수 있다.

**이번 작업의 경계**

구독, 다운로드, 주소 재발급·해제, 일정 변경·삭제 반영, 실제 캘린더 앱 검증까지 이번 작업에서 완성한다. 종일 날짜 저장과 화면·다운로드의 조회 기준 통일은 [후속 날짜 모델 개선](icalendar-follow-up.md)으로 계획에 포함한다. 별도 PR로 진행하며 기능 출시의 일괄 선행 조건으로 두지 않는다. 날짜 오류, 변경 후 중복 잔존, 사용자 데이터 혼입은 이번 작업에서 해결해야 한다. 구현 중 이런 오류가 확인되면 필요한 범위만 수정한다.

**제품 범위와 기본값**

| 항목 | 제안 |
| --- | --- |
| 구독 단위 | 사용자당 하나의 전체 작품 일정 피드 |
| 포함 작품 | 기존 캘린더와 동일한 `latest_schedule_entries(user)` 정책 |
| 포함 상태 | 최신 회차 기준 `paused`, `dropped` 제외. 현재 정책상 `completed`도 포함 |
| 구독 범위 | 기준일 30일 전부터 335일 후 미만, 총 365일의 이동 구간 |
| 다운로드 | 현재 선택한 월, 시작일 포함·종료일 제외 |
| 날짜만 있는 일정 | 종일 일정 |
| 정확한 시각이 있는 일정 | UTC 시각을 전달하고 캘린더 앱에서 현지 시각으로 표시 |
| 알림 | 첫 버전에는 `VALARM` 없음. 기존 Plot 알림 기능 유지 |
| 제목 | `작품명 · S01E03`, `작품명 · 개봉`, `작품명 · 출시` |
| 링크 | 해당 Plot 작품 상세 화면. 로그인은 기존 정책 적용 |
| 범위 밖 | 파일 가져오기, 외부 일정 편집, 참석자·초대, 작품별 피드, 사용자 필터 |

범위는 제품 기본값 제안이다. 365일 이내라도 제공자가 아직 공개하지 않은 일정은 생기지 않는다. 날짜가 불확실한 출시를 월 1일 등으로 만들어 넣지 않는다. 이동 구간 밖으로 나간 일정은 구독 피드에서 빠지므로 영구 보관 용도로 안내하지 않는다.

**현재 코드에서 재사용할 부분**

| 파일 | 현재 역할 / 적용 방향 |
| --- | --- |
| `frontend/src/features/calendar/CalendarScreen.tsx` | 월간·목록 조회, 일정 새로고침. 외부 캘린더 연결 진입점 추가 |
| `backend/apps/media/api_routes/calendar.py` | 인증된 `/api/media/calendar` 조회와 새로고침 |
| `backend/apps/media/api_routes/release_schedules.py` | 기간 검증, 대상 작품 선택, 일정 조회. 필요한 조회 함수만 재사용 |
| `backend/apps/media/releases.py` | 최신 추적 회차 선택, 일정 갱신 판단 |
| `backend/apps/media/models.py` | `ReleaseEvent`, `ReleaseScheduleSync` |
| `backend/apps/media/serializers.py` | 일정 중복 제거 및 화면용 직렬화 |
| `backend/apps/media/release_store.py` | 제공자 일정 저장, 사라진 미래 일정 삭제 |
| `backend/apps/media/release_dates.py` | 날짜만 있는 일정을 서버 기본 시간대 오전 9시로 변환 |
| `backend/apps/core/management/commands/run_worker.py` | 화면 방문과 독립적인 일정 갱신 |
| `backend/plot/urls.py` | 원시 ICS 응답을 반환하는 Django view 등록 위치 |

`latest_schedule_entries()`와 기존 중복 제거 규칙을 재사용한다. ICS는 모델에서 필요한 필드만 읽고 포스터 조회를 생략한다. JSON과 ICS 사이에 실제로 중복되는 조회 코드는 기존 모듈의 함수로 추출하되, 별도 공통 서비스 계층을 선행 작업으로 만들지 않는다.

**1. 기존 데이터를 날짜와 UID로 변환한다**

날짜 처리:

- `precision=date`는 `_date_only_datetime()`의 저장 규칙에 따라 서버 기본 시간대로 환산한 날짜를 사용한다. UTC나 브라우저 시간대에서 바로 `.date()`를 취하지 않는다.
- 종일 일정은 ICS의 날짜 타입으로, 정확한 시각은 UTC aware datetime으로 내보낸다.
- 과거 서버 `TZ` 변경으로 날짜 복원이 불확실한 데이터는 원본 메타데이터나 제공자 재조회로 보정한다. 잘못된 날짜를 내보내는 것을 허용하지 않는다.
- 구독 이동 구간의 기준일은 서버 기본 시간대로 고정한다. 다운로드는 선택 월과 브라우저 IANA 시간대를 전달받아 시각 일정의 UTC 조회 경계를 계산한다. 시간대는 서버에서 검증한다.
- 종일 일정의 기간 포함 여부는 복원한 날짜로 판단한다. 시각 조회와의 시간대 차이 때문에 경계 일정이 누락되지 않게 후보 조회 범위를 잡은 뒤 필터링한다.
- JSON 캘린더 전체의 날짜 모델 변경은 후속 개선에 포함한다. 구현 중 화면과 다운로드의 날짜 불일치가 확인되면 해당 조회·그룹 처리만 함께 수정하고 테스트한다.

식별자 처리:

- UID는 source와 안정적인 `source_event_id`를 기반으로 결정적으로 생성한다. 작품명, 현재 추적 회차, 구독 토큰에 의존하지 않는다.
- 설치 구분에는 설정된 public base URL을 함께 사용할 수 있다. 도메인 변경에 따른 UID 변경은 배포 이전 시 별도로 다룬다.
- 기존 에피소드 중복 제거로 대표 행이 바뀔 수 있는 경우에는 같은 그룹의 작품/source/시즌/회차 키로 UID를 만든다. 시즌 식별 자체가 바뀌는 경우까지 자동 매핑하지 않는다.
- 일반적인 날짜·제목 변경, 재감상, 토큰 재발급에서는 UID를 유지한다.
- IGDB는 현재 날짜별 그룹과 `game:{id}:{release_date}` 식별자를 유지한다. 출시일 변경은 이전 항목 제거와 새 항목 추가로 표현한다. 게임 지원을 이번 범위에서 제외하지 않는다.
- IGDB처럼 항목이 교체되는 경우 외부 앱이 정상 갱신한 뒤 이전 일정이 남지 않는지 반드시 검증한다. 남는다면 필요한 삭제 반영 처리를 이번 작업에서 보완한다. UID가 바뀌어도 된다는 판단과 중복이 남아도 된다는 판단은 다르다.
- 제공자 교체나 원본 식별자 변경은 제거·신규 추가로 처리한다. 이를 포괄하는 식별자 관리 시스템은 만들지 않는다.

**2. 구독 정보 모델과 토큰 수명**

`CalendarSubscription`을 사용자별로 하나씩 추가한다.

| 필드 | 용도 |
| --- | --- |
| `user` | OneToOne, 사용자 삭제 시 함께 삭제 |
| `token` | 유니크한 무작위 UUID4. 기존 공유 링크와 같은 저장 패턴을 사용하되 별도 토큰 발급 |
| `created_at`, `rotated_at` | 생성 및 재발급 시각 |

토큰으로 구독을 조회하고 사용자 활성 상태를 확인한다. 로그인한 사용자는 주소를 언제든 다시 복사할 수 있다. 기존 `MediaList.share_token` 값 자체는 재사용하지 않는다. 토큰은 읽기 권한을 가진 비밀이며 DB 접근 통제, 로그 마스킹, 관리 API 인증을 적용한다.

- 생성: 사용자 행 잠금과 유니크 제약으로 동시 요청에도 하나만 생성. 이미 있다면 동일 주소 반환.
- 재발급: 트랜잭션에서 토큰을 교체. 기존 주소는 즉시 조회 불가. 이벤트 UID는 유지.
- 해제: 구독 행 삭제. 다음 생성은 새 토큰 사용.
- 사용자 삭제·비활성화: 피드 접근 불가.
- 개인 데이터 내보내기에는 구독 비밀을 포함하지 않는다. 전체 운영 백업에 포함된다면 백업 접근도 제한한다.

**3. API 계약**

아래 경로는 신규 제안이다. 관리 API는 기존 media router, ICS는 별도 Django view로 구현할 수 있다.

| 메서드 / 경로 | 인증 | 응답 |
| --- | --- | --- |
| `GET /api/media/calendar/subscription` | 세션 | `{enabled, url, created_at, rotated_at}`. 없으면 `enabled=false`, 나머지는 null |
| `POST /api/media/calendar/subscription` | 세션 + 기존 CSRF 정책 | 구독 생성 또는 기존 구독 반환 |
| `POST /api/media/calendar/subscription/rotate` | 세션 + 기존 CSRF 정책 | 새 주소. 구독이 없으면 404 |
| `DELETE /api/media/calendar/subscription` | 세션 + 기존 CSRF 정책 | 204. 이미 없어도 성공 |
| `GET /api/calendar/feeds/<token>.ics` | URL 토큰 | 최신 저장 데이터의 ICS |
| `GET /api/media/calendar/export.ics?start=...&end=...&tz=...` | 세션 | 선택 기간 ICS 다운로드 |

ICS는 JSON renderer를 거치지 않고 `HttpResponse(bytes, content_type="text/calendar; charset=utf-8")`로 반환한다. 다운로드는 `Content-Disposition: attachment; filename="plot-2026-09.ics"`, 구독은 inline 또는 생략으로 한다. 별도 URL 패턴은 `api.urls`보다 앞에 등록한다.

피드 URL은 세션 없이 조회할 수 있어야 한다. `PLOT_PUBLIC_BASE_URL` 같은 명시적인 배포 설정에서 절대 HTTPS URL을 만들고, 설정이 없으면 주소 생성에 필요한 설정 오류를 설명한다. 요청의 임의 Host 헤더로 구독 주소나 일정 링크를 만들지 않는다. 로컬 개발만 HTTP를 허용한다.

기존 `start < end`, 최대 370일 검증을 다운로드에도 적용한다. 구독은 서버가 고정한 이동 구간만 사용하며 임의 기간 쿼리를 지원하지 않는다.

**4. ICS 직렬화 규칙**

`backend/requirements.in`에 Python `icalendar`를 추가하고 기존 `backend/scripts/update-requirements.sh`로 잠금 파일과 라이선스 고지를 갱신한다. 직접 문자열을 이어 붙이지 않고 라이브러리에 UTF-8, 텍스트 escaping, 줄 접기를 맡긴다. 사용 예시는 [icalendar 공식 문서](https://icalendar.readthedocs.io/en/stable/tutorials/create-event-with-attendees.html)를 따른다.

기본 컨테이너는 `VERSION:2.0`, `PRODID:-//Plot//Release Calendar//KO`, `CALSCALE:GREGORIAN`. 초대용 `METHOD`는 생략한다. 이름은 선택적으로 `X-WR-CALNAME:Plot 작품 일정`을 제공한다.

| 속성 | 매핑 |
| --- | --- |
| `UID` | 앞서 정의한 기존 일정 기반 식별자 |
| `DTSTAMP` | 일정과 작품의 `updated_at` 중 늦은 값, UTC |
| `LAST-MODIFIED` | 위와 동일 |
| `SEQUENCE` | 생략 |
| `DTSTART` | 종일이면 Python `date`, 시각 일정이면 UTC aware `datetime` |
| `DTEND` | 종일이면 다음 날. 실제 종료 시각 없는 시각 일정은 생략 |
| `SUMMARY` | 작품명 + 에피소드/출시 구분 |
| `DESCRIPTION` | 회차 제목, 제공자, 플랫폼·지역 등 일정 관련 정보 |
| `URL` | `{public_base_url}/{media_type}/{encoded_slug}` 등 기존 routing 규칙 |
| `TRANSP` | `TRANSPARENT`, 사용자의 바쁜 시간을 점유하지 않음 |

종일 일정의 종료 날짜는 제외 경계다. 시각 일정에 임의의 30분·1시간 길이를 만들지 않는다. `UID`, `DTSTAMP`, 날짜·시간 타입, 텍스트 줄 접기 등은 [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html)의 VEVENT 및 해당 속성 정의를 따른다.

현재 `persist_release_definitions()`의 `update_or_create()`는 같은 내용에도 `updated_at`을 갱신할 수 있다. 실제 일정 필드가 달라질 때만 저장하도록 해당 경로를 작게 수정한다. 수집 시각은 기존 `ReleaseScheduleSync`에 계속 기록한다.

작품의 일반적인 수정 시각을 재사용하므로 포스터 등 ICS와 무관한 변경에서도 DTSTAMP가 바뀔 수 있다. 이는 허용한다. 요청 시각을 DTSTAMP로 넣지는 않는다.

실제 앱에서 같은 UID의 변경이 반영되는지 검증한다. 특정 앱 호환성 때문에 추가 변경 정보가 필요하다면 그 재현 사례에 필요한 최소 처리를 추가한다.

**5. 갱신·삭제·캐시 정책**

데이터 흐름은 제공자 → 기존 worker → 저장 일정 → 외부 캘린더 조회다. 외부 GET마다 TMDB·AniList·IGDB에 요청하지 않는다. 현재 기본 일정 갱신 간격은 86,400초이며, worker polling 주기와 별개다. 기존 설정으로 조절하되 외부 앱의 갱신 주기는 별도로 남는다.

- 일정 조회가 성공했지만 대상이 없음: 200과 빈 `VCALENDAR` 반환.
- DB 장애: 503. 장애를 빈 피드로 바꾸지 않는다.
- 제공자 장애: 마지막 성공한 저장 데이터 유지. 실패한 수집 결과로 삭제 처리하지 않는다.
- 변경·연기: 같은 UID와 변경된 날짜/제목/수정 시각. IGDB의 날짜 그룹 교체는 1절의 제거·신규 추가 정책 적용.
- 추적 해제·중단·작품 삭제: 다음 정상 스냅샷에서 제거.
- 제공자가 없앤 일정: 정상적인 완전 수집에서만 제거. 부분 응답·페이지 누락을 삭제로 해석하지 않는다.
- 피드 제거가 외부 앱에서 언제 반영되는지는 실제 구독 테스트로 확인한다. 전체 스냅샷으로 제거를 반영하고 실제 앱에서 이전 항목이 남으면 원인을 확인해 수정한다. 단순 누락을 취소 확정으로 처리하지 않는다.

초기에는 응답 본문을 서버에서 영구 캐시하지 않고, 안정적으로 정렬된 ICS bytes의 SHA-256을 ETag로 사용한다. `Cache-Control: private, no-cache`로 조건부 재검증을 허용하고 공유 캐시 저장은 피한다. 인증·사용자 활성 상태를 먼저 확인한 다음 `If-None-Match`가 같을 때 304를 반환한다. `Last-Modified`는 삭제와 사용자 대상 변경을 놓치기 쉬우므로 첫 버전에서 생략한다.

동일 데이터와 범위는 동일 bytes를 생성해야 한다. 제목·slug·날짜·membership·이동 구간의 결과가 달라지면 ETag도 달라져야 한다. 토큰 교체 이후 과거 ETag 요청으로 접근이 살아나면 안 된다.

**6. URL 접근과 배포**

URL을 아는 사람이 일정 목록을 읽을 수 있으므로 UI에서 이 사실과 재발급 기능을 함께 보여준다. 공유 목록과 권한이 다른 기능이므로 기존 `MediaList.share_token`을 재사용하지 않는다.

- 잘못된 토큰·폐기된 토큰·비활성 계정은 동일한 404로 응답. 로그인 HTML로 redirect하지 않는다.
- reverse proxy, 앱 access log, 오류 수집, 분석 이벤트에서 `/api/calendar/feeds/<token>.ics`의 토큰 부분을 마스킹한다. 경로 토큰도 로그에 남는다는 점에 주의한다.
- 관리 API 응답은 `Cache-Control: no-store`. 토큰을 브라우저의 영구 query cache/localStorage에 보관하지 않는다.
- 메모, 평점, 감상 이력, 이메일, 사용자 ID 등은 ICS에 포함하지 않는다. `CLASS:PRIVATE`가 접근 통제를 대신한다고 생각하지 않는다.
- 무효 토큰 요청은 rate limit하고 정상 구독 조회에는 여유를 둔다. 여러 사용자가 Google의 같은 IP에서 조회할 수 있어 IP 하나만으로 엄격하게 제한하지 않는다.
- 외부 서비스가 직접 접근 가능한 HTTPS 주소가 필요하다. localhost·사설망 전용 배포는 해당 망 밖에서 조회하는 구독 서비스가 접근할 수 없다. 이 배포에서는 다운로드를 제공하고 구독 제한을 설명한다.
- 구독 해제나 재발급은 이후 조회를 차단한다. 이미 외부 앱에 저장된 데이터는 원격으로 회수하지 못한다.

**7. 프런트엔드 흐름**

캘린더의 PageHeading actions에 `외부 캘린더 연결` 버튼 하나를 추가하고 기존 `DialogFrame`을 사용한다. 별도 소개 배너나 장식용 badge는 필요 없다.

대화상자 제목: `외부 캘린더 연결`

설명: `추적 중인 작품 일정을 다른 캘린더에서 볼 수 있습니다.`

- 생성 전: `구독 주소 만들기`.
- 생성 후: 읽기 전용 주소 입력란, `주소 복사`, 앱별 간단한 연결 방법.
- 관리: `주소 재발급`, `구독 해제`. 재발급 시 기존 앱에 새 주소를 다시 등록해야 한다는 결과를 명확히 표시.
- 보조 동작: `이번 달 .ics 다운로드`. 화면에서 선택한 월을 사용하며, 구독 생성 없이도 가능.
- 공통 안내: `일정 변경은 캘린더 앱의 갱신 주기에 따라 반영됩니다.`
- 주소 아래: `이 주소를 아는 사람은 작품 일정을 볼 수 있습니다.`
- 다운로드 안내: `파일로 가져온 일정은 자동으로 갱신되지 않습니다.`

`webcal://` 앱 열기는 실제 기기 검증 후 보조 버튼으로 추가할 수 있다. 기본 동작은 HTTPS 주소 복사로 한다. Google의 비공식 URL 파라미터에만 의존하지 않는다. [Google의 URL 구독 안내](https://support.google.com/calendar/answer/37100?hl=en), [Apple 구독 안내](https://support.apple.com/en-ie/102301)를 앱별 도움말에 연결한다.

mutation 동안 중복 클릭 방지, 실패 시 주소/입력 상태 유지, 복사 성공 toast, Esc 닫기 및 포커스 복원, 모바일 긴 URL 줄바꿈을 처리한다. 외부 앱에 실제 등록했는지는 서버가 알 수 없으므로 주소 생성만으로 `연결 완료`라고 표시하지 않는다.

**8. 파일별 작업 순서**

1. `CalendarSubscription` 모델과 마이그레이션 추가. 후속 날짜 모델 개선과 독립적으로 구현한다.
2. `backend/apps/media/icalendar_service.py` 추가: 기존 데이터 조회, 날짜 변환, UID 생성, 결정적인 ICS 직렬화. 중복되는 조회만 기존 모듈의 함수로 추출한다.
3. `release_store.py`에서 동일한 일정의 불필요한 저장을 줄인다. 수집 freshness 기록은 유지한다.
4. 기존 `api_routes/calendar.py`와 `api_schemas.py`에 구독 관리 및 다운로드 API 추가. ICS는 원시 HttpResponse로 반환한다.
5. 토큰 인증 피드 view와 URL 추가. Django view가 필요하면 작은 `calendar_views.py`로 분리하고 `backend/plot/urls.py`에 연결한다. GET/HEAD, ETag를 처리한다.
6. 기존 프런트 API/타입 모듈을 확장하고 query key를 추가한다. 별도 파일은 실제 크기에 따라 결정한다.
7. `CalendarSubscriptionDialog.tsx` 추가 및 CalendarScreen 연결. 기존 styles와 공통 UI를 재사용한다.
8. 의존성·잠금 파일·라이선스 고지 및 `.env.example`, 배포 설정, README를 갱신한다.
9. 자동 테스트와 실제 캘린더 구독 검수를 완료한다. 날짜·중복·접근 제어 결함은 이번 작업에서 해결한다.

PR은 직렬화 및 다운로드 → 구독 API 및 UI → 배포 안내 및 통합 검증 순으로 나눌 수 있다. 이는 작업 분할이며 다운로드만 구현한 상태를 기능 완료로 보지 않는다. [후속 날짜 모델 개선](icalendar-follow-up.md)은 기능 완성 후 별도 PR로 진행한다.

**9. 검증 및 완료 기준**

`backend/apps/media/tests_icalendar.py`에 동작 중심 테스트를 추가한다.

- 두 사용자 라이브러리의 데이터 격리, 세션 없는 유효 토큰 접근, 잘못된 토큰 404.
- 관리 API 세션/CSRF, 동시 생성, 재발급 후 옛 주소 거부, 삭제·비활성 계정 거부.
- 종일 날짜 보존, 한국/미국 시간대 월 경계, DST 전환, 윤일·연말 다음 날 계산.
- 한글 긴 제목·emoji·쉼표·세미콜론·역슬래시·줄바꿈을 라이브러리로 다시 파싱했을 때 원문 보존.
- 일반 일정 연기·작품명 수정·재감상·토큰 재발급에도 UID 유지. IGDB는 날짜 변경 후 이전 항목 제거·신규 항목 추가 및 복수 플랫폼 그룹 유지 검증.
- 변경 없는 수집은 수정 시각/ETag 유지, 날짜·제목 변경은 응답에 반영. 요청 시각만 바뀐 응답은 동일.
- 제거·구간 이동·구독 대상 상태 변경 시 올바른 전체 스냅샷 반환.
- 빈 정상 결과와 DB 장애 구분, 제공자 장애에서 기존 일정 유지, 피드 GET에서 provider 호출 없음.
- ETag 일치 시 인증 후 304, 토큰 폐기 후 같은 ETag여도 404.
- 일정이 많은 계정의 쿼리 수와 크기 확인. 임의로 잘라 정상 피드인 것처럼 응답하지 않음.

기존 `tests_calendar.py`도 함께 실행하고, 변경 범위 검증 후 저장소의 Django 전체 테스트 및 프런트 lint/build를 수행한다. DB와 설정은 README의 테스트 환경을 사용한다.

수동으로 Google Calendar 웹, Apple Calendar, Outlook 웹에 실제 HTTPS 주소를 구독한다. 각 앱에서 최초 일정, 종일 표시, 한글, 링크, 날짜 변경, 삭제 반영, 새 주소 등록을 확인한다. 로컬 재파싱 테스트만으로 외부 앱 동기화 검증을 대신하지 않는다.

갱신 시간을 Plot이 보장하지 않는다. 예를 들어 Outlook 공식 문서는 변경 반영에 24시간 이상 걸릴 수 있다고 안내한다. 따라서 `일정 새로고침`은 Plot의 원본 수집을 갱신하는 동작이며 외부 앱을 즉시 갱신하는 버튼으로 설명하지 않는다.

완료 조건은 사용자가 주소를 생성·복사·재발급·폐기할 수 있고, 기존과 같은 대상 작품의 정확한 일정이 외부 앱에 나타나며, 일반 변경은 같은 UID로 갱신되며 IGDB 등의 항목 교체에서도 갱신 후 이전 일정이 중복으로 남지 않고, 다른 사용자의 데이터가 섞이지 않는 것이다. 후속 날짜 모델 개선은 별도의 완료 기준으로 관리한다.
