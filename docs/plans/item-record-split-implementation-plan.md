# 작품·기록 응답 분리 계획

작성일: 2026-10-05. 기준 커밋: develop `a2b65d5`(7b PR #95 병합 후). 상태: 8a 완료(PR #97 병합), 8b·8c 미착수. 조사 결과와 8a 구현 상태는 아래에 있다.

[작품 데이터 계약 구현 계획](catalog-contract-implementation-plan.md)의 투두 8번을 다시 나눈다. 원래 8번 범위(활동 payload AF07, AF01–AF20 최종 대조)에 7번까지 정리한 뒤 드러난 응답 구조 문제를 더한다. 1–7번의 원칙(서버 원본만 신뢰, 도메인별 버전, 백업 v1/v2 복원, 계약 표식 409)을 그대로 따른다. 저장 구조와 백업 형식은 바꾸지 않는다.

## 배경

7b 뒤 로컬 개발 스택에서 라이브러리 상세 화면(기록 199, Violet Evergarden, 기록 4건)이 부르는 세 API를 받아 봤다. 비교 문서는 임시 파일로만 만들었다.

| API | 크기 | 내용 |
| --- | --- | --- |
| `GET /api/media/library/199` | 9.8KB | 작품 사실·사용자 이미지·분류와 기록 한 건이 최상위 44개 필드로 섞임 |
| `GET /api/media/items/6/trackings` | 39.3KB | 기록 4건마다 위 상세 전체. 4건의 `catalog`가 모두 같음 |
| `GET /api/media/library/199/structure` | 7.0KB | 연관 작품. 기록 ID로 부르지만 내용은 작품 단위 |

확인한 문제:

- **응답 단위:** `LibraryItemOut` 하나에 작품 사실, 사용자가 작품에 둔 설정(이미지·분류), 기록 한 건이 섞여 있다. 이 모양을 13개 API가 돌려준다(상세·슬러그 조회, 기록 목록, 기록 수정·추가·시즌 추가·진행 +/-, 이미지 3개, 새로고침, 작품 추가). TV 출연진이 많으면 진행 +1 한 번의 응답이 50KB다.
- **요청 순서:** 상세가 와야 `media_id`를 알아 기록·구조를 부른다. 상세 화면은 왕복 두 번이다.
- **저장 후 갱신:** 기록을 저장하면 [trackingCache.ts](../../frontend/src/lib/trackingCache.ts)의 `invalidateTrackingQueries`가 라이브러리 목록 전체, 기록 목록, 활동, 회차 시청, 통계, 타임라인, 일정, 리스트를 무효화해 다시 받는다.
- **필드 모양:** 이미지 9개, 제공처 4개, 시즌 4개 필드가 흩어져 있고, 날짜는 `started_on`과 `started_on_unknown` 두 필드로 세 상태를 나타낸다. 공개 응답에 `received`와 제공처 배경 원본 주소가 나온다.
- **남은 모양 불일치:** 게임 상태만 IGDB 문자열이다. 분류가 라이브러리(`classification` 객체)와 검색·카탈로그(`library_category` 평문)에서 다르다. 구조 응답의 시즌은 `media_status`·날짜 문자열·`average_score`를 쓴다. 검색·카탈로그의 최상위 `backdrop_url`이 `catalog.overview.backdrop_url`과 겹친다.

## 계약 초안

경로와 이름은 사전 조사 뒤 확정한다.

### 작품 `GET /api/media/items/{media_id}`

상세 화면이 한 번만 받는다. 작품 사실과 사용자가 작품에 둔 설정만 둔다.

```text
id, slug, media_type, title, original_title, release_year
source          {provider, id, url, supports_refresh}
classification  {automatic, override, effective, basis}
images          {poster: {url, default_url, custom},
                 backdrop: {url, default_url, custom, focus: {x, y}}, point_color}
progress_unit
next_release
catalog         overview·screen·game·publication·credits·contributors
                received와 overview.backdrop_url은 응답에서 뺀다
```

검색·카탈로그 상세는 같은 모양에서 사용자 부분(`override`, `custom`, `focus`)만 빠진다. 검색 결과에서 상세, 상세에서 라이브러리로 넘어가도 읽는 경로가 같다. 기존 `/items/{media_id}/trackings`·`/events`와 이름을 맞춘다. `works`·`titles`는 쓰지 않는다.

### 기록 `GET /api/media/items/{media_id}/trackings`

경로는 그대로 두고 기록만 담는다. 저장 요청도 같은 모양으로 보낸다.

```text
id, status, score, notes, created_at, updated_at
scope     {kind, playthrough, season_number, parent_id, 시즌 기록이면 season: {title, poster_url}}
progress  {value, total, unit}
dates     {started, finished}   각각 null(안 적음) | {date} | {unknown: true}
```

기록 저장(`PATCH /api/media/trackings/{id}`, 진행 +/-, 회차·시즌 추가, 삭제)은 그 작품의 기록 전체(`trackings`)와 그 기록들의 라이브러리 목록 요약(`library`)을 돌려준다. TV는 시즌 하나를 저장해도 부모 요약·다른 시즌 일괄 완료·새 시즌 기록이 함께 바뀌므로 바뀐 것만 고르지 않는다. 기록 모양이 작아(건당 약 0.4KB) 기록 10건이어도 수 KB다. 시즌 일괄 완료 건수(`synced_season_count`)는 이 응답에 둔다.

지정 분류는 작품 단위 선택이라 작품 응답에 두고, 바꾸는 요청도 작품 경로(`PATCH /api/media/items/{media_id}`)로 옮긴다. 기록 창은 분류를 바꿨을 때만 작품 저장을 먼저 하고 기록을 저장한다(이미지 저장과 같은 순서 저장). 작품 추가 요청은 지금처럼 분류를 함께 받는다.

### 구조 `GET /api/media/items/{media_id}/structure`

작품 ID로 부른다. `groups`·`items`·`selected_group`은 `seasons`·`episodes`·`selected_season`으로 바꾼다. 시즌은 상태를 `{code, source_text}`, 날짜를 날짜 객체, 평점을 `{value, scale}`로 준다. 연관 작품의 `id`·`external_url`은 `source`로 묶는다.

### 그대로 두는 것

- 라이브러리 목록 요약(`GET /api/media/library`)은 목록·홈·통계가 읽는 모양을 유지한다.
- 백업 파일 형식과 저장된 `metadata`는 바꾸지 않는다. 서버 저장의 `received` 규칙도 유지한다.

## 요청 흐름

```text
지금      GET /library/199 → GET /items/6/trackings + GET /library/199/structure
바꾼 뒤   GET /items/6 + GET /items/6/trackings + GET /items/6/structure (동시에)
```

화면은 라이브러리 목록 요약의 `media_id`·`slug`로 작품 ID를 안다. 지금도 슬러그 주소는 앱 시작 때 받는 라이브러리 목록에서 기록을 찾으므로 슬러그 조회 API가 필요 없다. 옛 `/library/entry/{id}` 주소도 목록에서 `media_id`를 찾아 같은 화면으로 보낸다. 회차를 바꿔도 작품·기록을 다시 받지 않는다.

| 동작 | 응답 | 화면이 고치는 캐시 |
| --- | --- | --- |
| 기록 저장·진행 +/-·회차 추가·삭제 | 그 작품의 기록 전체와 목록 요약 | 기록 목록과 라이브러리 목록의 그 작품 항목을 응답으로 교체. 그 작품의 활동·회차 시청은 다시 받고, 통계·타임라인·일정·리스트는 다시 받지 않고 오래된 것으로만 표시 |
| 이미지 변경·삭제·초점 | 작품 | 작품, 라이브러리 목록 포스터 |
| 새로고침 | 작품 | 작품, 구조 |
| 작품 추가 | 작품과 첫 기록 | 작품, 기록 목록, 라이브러리 목록 |

## PR 구성

| PR | 범위 | 확인 방법 |
| --- | --- | --- |
| 8a 작품·기록 분리 | 작품·기록·구조 API와 저장 응답, 기록 필드 묶기, 프론트 데이터 흐름과 캐시 갱신, 계약 표식 | 상세 화면 요청이 한 번에 나가는지, 응답 크기, 저장 뒤 다시 받는 요청 수. 기록·시즌·회차·이미지·새로고침·추가 경로의 E2E와 브라우저 확인 |
| 8b 남은 모양 통일 | 게임 상태 코드, 분류 모양, 구조 응답의 시즌, 장르 표시, `received`와 배경 이미지 중복 제거, 평점 반올림. 라이브러리 목록 행을 작품 부분과 기록 부분으로 나눠 저장 응답이 작품 정보를 다시 보내지 않게 함. 상세 보강(`refreshed`) 뒤 라이브러리 목록 전체 대신 그 작품의 행만 바꿈. 작품·구조 조회를 상세 진입마다 다시 받지 않게 함(캐시 유지 시간 또는 `ETag`/304). 저장 경로의 작품 `metadata` 읽기 점검 | OpenAPI·생성 타입 대조, 제공처별 상세 화면 확인, 상세 재진입·저장 요청 크기와 레이턴시 |
| 8c 활동과 최종 대조 | 활동 payload(AF07)의 사실과 화면 문구 분리, AF01–AF20 최종 대조 | 활동 이력·공유 화면, 감사 문서 상태표 |

8a가 가장 크다. 프론트 캐시 구조가 바뀌므로 8b·8c와 섞지 않는다. 8b의 시즌 응답은 8a에서 구조 경로를 옮길 때 함께 바꿀 수 있으면 합친다.

## 사전 조사

8a 구현 전에 확인한다.

- **API별 소비처:** `LibraryItemOut`을 돌려주는 13개 API를 화면 어디서 부르고 어떤 필드를 읽는지. `LibraryItem` 타입을 쓰는 파일은 15개다.
- **캐시 갱신:** `setQueryData`·`invalidateTrackingQueries`를 쓰는 곳이 저장 응답의 어떤 필드에 기대는지, 무효화마다 실제로 다시 받는 요청과 크기.
- **목록 요약 갱신:** 저장 응답이 바뀐 기록만 줄 때 프론트가 목록 항목을 고칠지, 서버가 바뀐 요약까지 줄지.
- **상세 병합:** `received`를 응답에서 빼면 카탈로그 상세는 상세가 오면 통째로 바꾸고 실패·빈 영역만 검색 결과를 쓴다. 상세 응답이 검색 결과보다 빈약한 제공처가 있는지 실제 응답으로 확인한다.
- **슬러그 진입:** 새로고침 직후 슬러그 주소로 들어오는 경우의 두 단계 요청을 남길지, 슬러그 조회가 기록·구조까지 주게 할지.
- **기록 입력 모양:** 편집 창·빠른 진행·시즌 기록 추가가 보내는 값과 `dates` 세 상태의 변환. 4번 기록 계약(생략/null 구분)과의 관계.
- **공개 공유:** 공유 리스트 등 비로그인 응답이 이 모양을 쓰는지.

## 순서와 릴리즈

1. 6·7번을 먼저 릴리즈·배포한다. 둘 다 검증을 마쳤고 `0043`·`0044` 데이터 이행을 포함한다. 데이터 이행과 프론트 데이터 흐름 변경을 한 배포에 섞지 않아야 문제가 생겼을 때 원인을 나눌 수 있다.
2. 위 사전 조사 결과로 이 문서의 계약을 확정한다.
3. 8a → 8b → 8c 순서로 구현한다. 8번 전체를 끝낸 뒤 한 번에 릴리즈한다. 계약 표식은 PR마다 올리고 열린 구 화면은 409로 새로고침을 안내한다.

## 사전 조사 결과

2026-10-05에 develop `6a3422d`(v0.15.0 배포 후) 기준으로 조사했다. 크기·시간은 로컬 개발 스택(기록 93건 계정, 작품 105개)에서 Django 테스트 클라이언트로 같은 요청을 보내 쟀다. 제공처 비교는 개발 스택에서 켜진 AniList·TMDB·IGDB·YES24만 조회했다.

### API와 소비처

| API | 프론트 호출처 | 결과 |
| --- | --- | --- |
| `GET /library/{id}` | 상세 화면(`useDetailData`) | 작품 응답으로 바꾼다 |
| `GET /items/{id}/trackings` | 상세 화면 | 기록 응답으로 바꾼다 |
| `PATCH /library/{id}`, `POST /library/{id}/trackings`, `POST /library/{id}/seasons/{n}/trackings` | 기록 창(`TrackingDialogs`) | 기록 저장 응답으로 바꾼다 |
| `POST /library/{id}/progress` | 포스터 카드 빠른 진행(`PosterCards`) | 기록 저장 응답으로 바꾼다 |
| `DELETE /library/{id}` | 기록 창 | 기록 저장 응답으로 바꾼다 |
| 이미지 3개, `POST /library/{id}/refresh` | 이미지 창, 상세 화면 | 작품 응답으로 바꾼다 |
| `POST /library` | 추가 창 | 작품과 기록 저장 응답 |
| `GET /library/by-slug/...`, `POST /items/{id}/trackings` | 없음(백엔드 테스트만) | 삭제한다 |

`LibraryItem` 타입은 15개 파일이 쓴다. 상세 화면 계열(`DetailScreen`, `LibraryDetailAside`, `LibraryRecordsSection`, `LibraryStructureSection`, `MediaArtworkDialog`, `MediaOverview`, `detailModels`, `useLibraryDetailStructure`)과 기록·활동 창(`TrackingDialogs`, `TrackingActivityDialogs`)이다. 빠른 진행은 상세 응답을 라이브러리 목록 캐시에 그대로 넣는다. 7b에서 상세에 `release_status`를 둔 이유가 이것이며, 저장 응답이 목록 요약을 주면 필요 없어진다.

### 캐시와 다시 받기

- 상세 캐시 키가 `["library", entryId]`라 라이브러리 목록 키 `["library"]`의 하위다. 저장 뒤 `invalidateTrackingQueries`가 목록을 무효화하면 열려 있는 상세도 함께 다시 받는다.
- 세브란스(기록 10건) 상세에서 진행 +1을 한 번 누르면 상세 51KB, 기록 목록 513KB(114ms, 쿼리 14개), 라이브러리 목록 82KB, 회차 시청을 다시 받는다. 약 650KB다. 기록 4건인 Violet Evergarden은 상세 11KB, 기록 목록 43KB다.
- 화면에 없는 통계·타임라인·일정·리스트는 무효화돼도 화면에 열릴 때 받는다. 타임라인은 활동 380건을 한 번에 주는 204KB 응답이다. 활동 정리(8c)에서 함께 본다.
- 구조 캐시는 이미 작품 ID로 키를 잡는다(`structureBase(mediaId)`). 경로만 기록 ID를 받는다.

### 상세 병합과 `received`

검색 결과와 카탈로그 상세를 같은 작품끼리 비교했다(AniList 애니 6, TMDB TV 4·영화 6, IGDB 6, YES24 도서·만화 9). 검색에 값이 있는데 상세에서 빈 필드는 없었다. 상세에만 있는 값은 TMDB 출연진·회사·장르·상태·러닝타임, IGDB 설명·장르·평점·플레이타임·배경, AniList 종료일, YES24 판본 ID였다. 따라서 상세가 오면 검색 결과의 `catalog`를 통째로 바꾸고, 상세가 실패하거나 아직 오지 않았을 때만 검색 결과를 쓴다. `received`는 공개 응답에서 뺀다. Open Library의 선택 판본을 지키는 규칙(작품 응답이 다른 판본 사실을 섞지 않음)은 `received`와 별개라 유지한다. Kakao·국립중앙도서관·Open Library는 개발 스택에서 꺼져 있어 조회하지 않았다. 셋 다 상세가 검색 결과를 다시 조회하는 구조라 같은 결과로 본다.

### 기록 입력

기록 창은 `library_category_override`·`status`·`progress`·`total`·`score`·`started_on`·`finished_on`·`*_unknown`·`notes`를 보낸다. 생략은 유지, `null`은 지움이다(4번 계약). 묶은 모양에서도 같은 규칙을 쓴다. `dates.started`를 생략하면 유지, `null`이면 지움, `{date}`·`{unknown: true}`면 그 값이다. 지정 분류는 작품 경로로 옮긴다.

### 공개 공유

공유 리스트(`/shared/lists/{token}`)는 제목·연도·분류·포스터만 담는 별도 응답이라 영향이 없다.

## 8a 구현 상태

2026-10-05에 `refactor/item-record-split`에서 구현하고, 2026-10-06에 PR #97로 develop에 병합했다. 계약 표식에 `items-1`을 더했다. 위 초안과 조사 결과를 따르고, 구현하며 정한 것은 다음과 같다.

- **경로:** 작품은 `GET`·`PATCH /items/{id}`, `POST /items/{id}/refresh`, `/items/{id}/artwork/...`, `GET /items/{id}/structure`다. 기록은 `GET /items/{id}/trackings`, `PATCH`·`DELETE /trackings/{id}`, `POST /trackings/{id}/progress`·`/playthroughs`·`/seasons/{n}`이다. 새 회차와 시즌 기록은 기존처럼 기준 기록에서 만든다. 옛 `/library/{id}`·`/library/by-slug`·`/library/{id}/...` 경로와 쓰이지 않던 `POST /items/{id}/trackings`, 기록별 활동 목록은 없앴다. 라이브러리 목록, 구조 일괄 조회, 작품 추가(`POST /library`)는 그대로다.
- **작품 응답:** 작품은 사용자의 가장 최근 상위 회차를 통해 읽는다. 사용자 이미지·지정 분류가 그 기록에 있기 때문이다. 기록이 없는 작품은 404다. 상세를 다시 받은 요청이면 `refreshed: true`를 주고, 화면은 함께 받은 기록·구조·목록을 다시 받는다. 비어 있는 기록 총량은 작품과 기록 조회 모두 채운다(동시에 오므로 먼저 도착한 쪽이 채운다).
- **기록 변경 응답:** 그 작품의 기록 전체(`trackings`), 그 기록들의 목록 요약(`library`), 요청이 만들거나 바꾼 기록 ID(`entry_id`, 삭제는 null), 시즌 일괄 완료 수다. 작품 추가 응답은 여기에 작품(`item`)을 더한다.
- **분류:** 작품 경로로만 바꾼다. 기록 창은 분류를 바꿨을 때만 작품 저장을 먼저 하고 기록을 저장한다. 기록 요청은 분류를 받지 않는다.
- **기록 입력:** `progress`(값·총량)와 `dates`(시작·종료가 각각 null·`{date}`·`{unknown: true}`)로 묶었다. 날짜 하나에 날짜와 모름이 함께 오거나 둘 다 없으면 400이다. 추가 요청은 작품 seed와 분류, 첫 기록이다. 리스트 추가는 seed만 받는다.
- **회차 시청 목록:** 작품·시즌 단위라 `GET /items/{id}/seasons/{n}/episode-watches`로 옮겼다. 기록하기는 시리즈 기록 경로 그대로다. 시리즈 기록을 지운 직후 옛 기록 주소로 목록을 다시 부르던 경합이 없어진다.
- **화면:** 상세 화면은 작품 ID로 열고 세 요청을 동시에 보낸다. 작품 캐시 키는 라이브러리 목록 키 밖(`["media-item", id]`)에 둬, 목록을 다시 받을 때 열린 작품까지 받지 않는다. 기록·작품 변경은 응답으로 기록 목록과 라이브러리 목록의 그 작품 줄만 바꾸고, 활동·통계·타임라인·일정·리스트는 화면에 열려 있을 때만 다시 받는다. 회차 시청처럼 기록을 돌려주지 않는 변경은 기록 목록과 라이브러리 목록을 다시 받는다.

검증:
- 격리 PostgreSQL에서 백엔드 634개, 프론트 186개, 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사·프로덕션 빌드, E2E 타입 검사·lint도 통과했다.
- 개발 DB 사본에 띄워 브라우저로 쟀다. Violet Evergarden 상세는 작품 10.1KB·기록 0.7KB·구조 7.9KB를 동시에 받는다(이전 상세 11KB 뒤에 기록 43KB). 기록 수정과 빠른 진행은 1.5KB 요청 하나로 끝나고 다시 받는 요청이 없다(이전 목록 82KB·상세·기록 목록을 다시 받음). 세브란스 시즌 기록 추가는 4.3KB, 시즌 기록 삭제는 1.6KB다. 홈 카드와 상세가 다시 받지 않고 바뀐 값을 보였다.
- 같은 사본을 운영과 같은 gunicorn 설정으로 이전·새 버전에 띄워 30회씩 쟀다(중앙값). 화면 기준 상세 열기는 Violet Evergarden 44→23ms, 세브란스 156→35ms, 게임 한 건 42→26ms다. 기록 저장 후 다시 받기까지는 60→29ms, 180→50ms, 58→27ms다. 처음 잰 새 버전은 기록 목록이 기록마다 작품 행의 `metadata`를 함께 읽어, 세브란스 기록 목록 64ms·저장 90ms(이전 저장 54ms)였다. 기록은 작품 ID와 유형만 쓰므로 라이브러리 목록처럼 `metadata`를 빼고 읽어 23ms·49ms가 됐다. 저장 한 건은 기록 수가 적으면 이전보다 2~3ms 느린데, 상세 대신 기록 전체와 목록 줄을 돌려주기 때문이다.
- 리뷰 반영: 작품 조회는 총량을 채우지 않는다. 총량은 기록 응답에만 있어, 기록 조회가 채운 값을 작품 조회가 받아 `refreshed`를 켜고 목록 전체를 다시 받게 하던 일이 없어졌다. 기록 창은 기록을 먼저 저장하고 분류를 저장한다. 기록이 거절되면 분류는 그대로이고, 분류만 바꾸면 기록 요청을 보내지 않아 `updated_at`이 바뀌지 않는다. 시즌 화면의 첫 기록은 시즌 회차 수를 총량으로 채운다. 라이브러리 목록이 아직 없거나 실패한 상태에서 작품을 추가하면 목록을 다시 받는다. 작품 추가는 기록 입력을 제공처 요청 전에 검사한다. 저장 응답은 기록을 한 번만 읽어 기록과 목록 줄을 만든다.
- 남은 것: 작품·구조 조회는 이전처럼 화면을 열 때마다 다시 받는다. 세브란스 저장 49ms 중 30ms 이상은 잠금·갱신·TV 부모 재계산이고, 이 경로에도 작품 `metadata` 파싱이 남아 있다. 둘과 저장 응답의 목록 행 정리는 8b에서 한다. 활동(8c)은 이 PR에 넣지 않았다.

