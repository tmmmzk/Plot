# 작품·기록 응답 분리 계획

작성일: 2026-10-05. 기준 커밋: develop `a2b65d5`(7b PR #95 병합 후). 상태: 8a 완료(PR #97 병합), 8b 완료(PR #98 병합), 8b-2 완료(PR #99 병합), 8b-3a 완료(PR #100 병합), 8b-3b 완료(PR #101 병합), 8b-4 완료(PR #102 병합), v0.16.0 릴리즈(PR #103), 8c 완료(PR #104 병합), 8d 구현(`refactor/people-details`). 조사 결과와 8a 구현 상태는 아래에 있다.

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
| 8b 남은 모양 통일 | 공개 `catalog`의 `received`·`overview.backdrop_url` 제거, 게임 상태 코드, 검색·카탈로그 분류 묶기, 구조 응답의 시즌·회차 날짜·상태·평점과 연관 작품 `source`, 작품 조회 캐시, 보강 뒤 그 작품 목록 줄만 다시 받기. 범위는 아래 8b 사전 조사 결과 | OpenAPI·생성 타입 대조, 제공처별 상세 화면 확인, 상세 재진입·보강 뒤 요청 수 |
| 8b-2 공통 작품 요약 | 작품을 가리키는 응답이 같은 요약 모양을 씀. 아래 "8b-2 사전 조사 결과" | OpenAPI·생성 타입 대조, 검색·리스트·연관 작품 화면 확인 |
| 8b-3 목록 줄과 경로 | 라이브러리 목록 줄을 기록 모양으로, 기록 ID로 남은 경로를 작품 ID로. 아래 "남은 정리 계획" | 홈·카테고리·통계·주소 찾기 화면, E2E |
| 8b-4 검색 응답 줄이기 | 검색·발견·카탈로그 전용 리스트 항목이 카드에 쓰는 사실만 담고, 카탈로그 화면은 상세 응답만으로 그림. 아래 "8b-2 사전 조사 결과" | 제공처별 카탈로그 화면(판본·출연진), 응답 크기 |
| 8c 활동과 최종 대조 | 활동 payload(AF07)의 사실과 화면 문구 분리, 타임라인·통계·일정·회차 시청 응답을 8b-2·8b-3 모양으로, AF01–AF20 최종 대조 | 활동 이력·공유 화면, 감사 문서 상태표 |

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
- **작품 응답:** 작품은 사용자의 가장 최근 상위 회차를 통해 읽는다. 사용자 이미지·지정 분류가 그 기록에 있기 때문이다. 기록이 없는 작품은 404다. 상세를 다시 받은 요청이면 `refreshed: true`를 주고, 화면은 함께 받은 기록·구조·목록을 다시 받는다. 비어 있는 기록 총량은 기록 조회가 채운다(리뷰 반영 뒤. 처음에는 작품 조회도 채웠다).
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


## 8b 사전 조사 결과

2026-10-06에 develop `637a6e5` 기준으로 조사했다. 개발 DB 사본(기록 93건, 작품 73개)에 develop 코드를 띄워 라이브러리 목록, 작품 6종(애니·TV·영화·게임·도서, 시즌 있는 TV)과 구조, 검색·카탈로그 상세·카탈로그 구조 5종(AniList·TMDB TV·TMDB 영화·IGDB·YES24)을 실제로 받았다.

### 하는 것

- **`received`:** 공개 응답에는 `overview`·`screen`·`game`에만 있다(출판·출연·참여자는 없음). 8a 조사대로 상세가 검색 결과보다 빈약한 제공처가 없으므로 응답에서 뺀다. 화면은 카탈로그 상세가 오면 검색 결과의 `catalog`를 영역별로 통째로 바꾸고, 상세가 실패했거나 오기 전에만 검색 결과를 쓴다. 서버 저장의 `received` 규칙은 그대로다.
- **배경 이미지:** 카탈로그 상세 5종 모두 최상위 `backdrop_url`과 `catalog.overview.backdrop_url`이 같은 값이다. 작품 응답에서는 `overview.backdrop_url`(제공처 원본 프록시)과 `images.backdrop.default_url`(저장 사본)이 같은 그림의 다른 주소다. 공개 `catalog.overview`에서 `backdrop_url`을 빼고, 검색·카탈로그는 최상위 `backdrop_url`, 작품은 `images.backdrop`만 남긴다.
- **게임 상태:** `catalog.game.status`만 IGDB 문자열(`Alpha`, `Released` 등)이다. 영상·연재물처럼 `{code, source_text}`로 저장하고 응답한다(`game-3`). Released는 `finished`, Early Access는 `ongoing`, Alpha·Beta·Rumored는 `upcoming`, Cancelled는 `cancelled`, Offline·Delisted처럼 코드가 없는 것은 `code: null`이다. 개발 DB에는 값이 있는 게임이 없지만 운영 데이터는 이행으로 바꾼다. 화면은 게임용 상태 문구를 더한다.
- **검색·카탈로그 분류:** 검색 결과와 카탈로그 상세만 `library_category`·`classification_basis`를 평문으로 준다. 라이브러리·리스트는 `classification` 객체다. 검색·카탈로그도 `classification: {automatic, basis}`로 묶는다. 작품 응답의 `classification`에는 근거를 더하지 않는다. 근거는 추가할 때 제공처 응답에서만 알 수 있고 저장하지 않기 때문이다.
- **장르:** AniList·IGDB는 영어 이름, TMDB는 한국어로 저장돼 있다. 화면은 AniList만 번역하고 IGDB는 영어로 보인다. 관계 코드(AF20)처럼 서버는 제공처 이름을 주고 문구는 화면이 붙인다. IGDB 장르 표를 화면에 더한다. 저장된 이름은 스마트 리스트 장르 조건이 그대로 쓰므로 바꾸지 않는다.
- **구조 응답:** 그룹 이름(`groups`·`items`·`selected_group`)은 그대로 둔다. 그룹은 TV에서만 시즌이고, 항목은 TV 회차이거나 Open Library 판본이라 `seasons`·`episodes`로 바꾸면 틀린다. 시즌의 `media_status`(빈 문자열 가능)·`release_date`·`end_date`(문자열)·`average_score`(평점 없으면 `0.0`)는 `status`(`{code, source_text}`), `released_at`·`ended_at`(날짜 객체), `rating`(`{value, scale}`, 없으면 null)으로 바꾼다. 회차의 `release_date` 문자열과 판본의 `publication_date`는 날짜 객체 `released_at` 하나로 맞춘다. 연관 작품의 `id`·`external_url`은 `source: {id, url}`로 묶는다. 저장된 구조 스냅샷도 같은 모양으로 이행한다.
- **작품 조회 캐시:** 구조는 이미 카탈로그 캐시 시간(`catalogCacheTtl`)을 쓰고 작품은 매번 다시 받는다(세브란스 50KB). 작품에도 같은 캐시 시간을 준다. 상세 보강은 작품 조회가 하므로 보강 주기(며칠 단위)보다 짧으면 된다. 사용자 이미지·분류는 응답으로 캐시를 바꾸므로 영향이 없다.
- **보강 뒤 목록:** 작품 응답이 `refreshed`면 지금은 라이브러리 목록 전체(82KB)를 다시 받는다. `GET /library?media_id=`로 그 작품의 줄만 받아 바꾼다. 서버의 `library_summary_payloads`가 이미 작품 하나로 거를 수 있다.

### 하지 않는 것

- **라이브러리 목록 줄 나누기:** 93줄이 73개 작품이라 작품 부분과 기록 부분으로 나눠도 목록은 79KB에서 73KB(8%)로 준다. 저장 응답도 세브란스(기록 10건)에서 몇 KB 줄 뿐이다. 목록을 읽는 화면(홈·카테고리·통계·주소 찾기) 전체를 바꿀 만한 이득이 아니다. 8a 리뷰의 남은 지적(보강 뒤 목록 전체 다시 받기)은 위의 작품 줄 조회로 푼다.
- **저장 경로의 작품 `metadata`:** 세브란스 기록 저장 32ms 중 쿼리 16개가 14ms, JSON 해석이 5ms(요청 본문 포함 6번), 나머지는 ORM과 응답 검증이다. 총량 동기화가 제공처 총량을 읽어야 해서 다 뺄 수도 없다. 줄일 수 있는 것이 수 ms라 하지 않는다.
- **평점 반올림:** IGDB 평점이 `95.04574187574185`처럼 저장·응답되지만 화면은 이미 10점 기준 소수 한 자리로 보인다. 저장값은 제공처 사실이라 그대로 둔다.

### 따로 적어 두는 것

- IGDB 시리즈 구조는 연관 작품 100개로 43KB다(Call of Duty). 검색 응답은 결과마다 `catalog`를 담아 54–64KB다. 둘 다 이번 범위가 아니다.

## 8b 구현 상태

2026-10-06에 `refactor/catalog-shape-cleanup`에서 구현하고 PR #98로 develop에 병합했다. 계약 표식은 `screen-3`, `game-3`, `overview-2`로 올리고 `structure-1`, `classification-1`을 더했다. 위 조사 결과를 따르고, 구현하며 정한 것은 다음과 같다.

- **공개 모양과 저장 모양:** 저장 모델(`*Details`)은 `received`를 그대로 두고, 응답 모델(`*Facts`)은 사실만 둔다. 작품·검색·카탈로그·리스트 응답이 한 함수(`public_catalog`)로 `received`와 `overview.backdrop_url`을 빼고 장르 이름을 붙인다.
- **장르:** 서버의 장르 필터 이름 함수(`genre_names`)를 응답에도 쓴다. AniList·IGDB는 한국어로, TMDB의 묶음 장르(`Sci-Fi & Fantasy`, `액션 & 어드벤처`)는 나눠 준다. 화면의 AniList 번역 표는 없앴다.
- **게임 상태:** `game-3`로 저장하고 `0045_game_status_codes`가 옛 문자열을 바꾼다. 되돌리면 IGDB 문구만 남긴다. 읽기도 옛 버전을 같은 코드로 읽는다. 화면은 출시 상태 줄을 더했다.
- **구조:** 시즌 상태는 회차 방영일로 계산한 값이라 제공처 문구가 없어 코드만 준다. 제공처 캐시 키를 `v9`로 올려 옛 모양 캐시를 읽지 않고, `0046_structure_values`가 저장된 스냅샷을 바꾼다. 되돌리면 옛 문자열 필드를 다시 만든다.
- **표시 부제:** 검색·카탈로그·리스트·연관 작품·출연작·구조 항목의 `subtitle`은 다른 필드에 있는 값을 서버가 화면 문구로 다시 만든 것이었다(AniList·TMDB 원제, IGDB 플랫폼, 도서 저자, IGDB 에디션 이름, 회차 "S01E01", 판본 "출판사 · 쪽수"). 응답에서 없애고 화면이 원제·플랫폼·저자로 부가 정보 줄을 만든다. 다른 곳에 없던 값은 연관 작품 `version_title`, 회차 `season_number`, 판본 `publishers`·`pages`로 준다. 계약 표식은 `titles-2`다.
- **부제 저장값:** `0047_drop_subtitles`가 저장된 구조의 `subtitle`을 위 필드로 옮긴다. 2번(0039) 전에 저장된 AniList·TMDB 연관 작품은 원제가 없어(개발 DB 915건) 같은 필드에서 온 `subtitle`로 채운다. 제목 저장 계약을 2로 올려, 추가할 때 화면이 보낸 문구(`display_subtitle`)를 `legacy`로 옮긴다. 갱신·추가·백업 복원도 같은 함수로 옮긴다. 되돌리면 옛 문구를 다시 만들고 채운 원제는 남긴다. 검색·발견 캐시 키를 올려 `subtitle`이 든 옛 캐시를 읽지 않는다.
- **작품 캐시:** 화면의 30일 `gcTime`이 브라우저 타이머 한도(약 24.8일)를 넘어, 화면을 떠나는 즉시 작품·구조·인물·카탈로그 상세 캐시가 지워지고 있었다(8a 전부터 있던 문제). 메모리 보관 시간을 14일(`MEDIA_GC_TIME_MS`)로 줄였다. 작품 조회에도 구조와 같은 캐시 시간을 줘 상세를 다시 열면 작품·구조 요청이 없다.

- **리뷰 반영:** 방영된 시즌 판정(`released_season_groups`)이 사라진 `release_date`를 읽어, 회차 수가 있는 미래 시즌까지 방영됨으로 보고 "모든 시즌 완료"에서 기록을 만들 수 있었다. `released_at`을 정밀도대로 비교하고, 테스트의 시즌 그룹도 실제 응답 모양으로 바꿨다. 보강 뒤 받은 작품 줄은 그사이 저장이 목록을 바꿨으면 덮어쓰지 않고 목록 전체를 다시 받는다. 0047은 제목 계약 1인 작품만 옮기고, 버전이 없는 작품은 다음 상세 조회의 변환(원제 열 포함)에 맡긴다. 출판 구조 이행 명령은 이미 `released_at`이 있는 판본을 건드리지 않는다. 게임 상태 코드도 화면 캐시 시간에 반영하고, 창작 역할 목록은 한 곳에 둔다. 평평한 장르 필드는 제공처 이름을 두고 장르 필터 이름은 `genre_names`만 붙인다. 0046은 바뀐 스냅샷만 쓰고, 도메인 버전 올림은 `UPGRADES` 표로 뺐다.
검증:
- 격리 PostgreSQL에서 백엔드 644개, 프론트 193개, 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사·프로덕션 빌드도 통과했다.
- 개발 DB 사본에 `0045`·`0046`을 적용하고(게임 25개, 구조 스냅샷 79개), 0044로 되돌렸다가 다시 적용해 저장값이 처음 적용한 것과 같음을 확인했다. `0047`은 구조의 `subtitle` 1,753건을 모두 옮기고(원제 915건, IGDB 에디션 133건, 회차 45건), 작품 105개를 제목 계약 2로 올렸다. 되돌리면 작품 메타데이터는 같고 구조는 채운 원제만 다르다.
- 같은 사본에서 실제 응답을 이전과 필드 경로로 비교했다. 계획한 필드만 빠지고 더해졌다. 리뷰 계정으로 게임 카탈로그 상세(IGDB 장르 한국어, 연관 작품 열기), 세브란스 시즌 1(시즌 평점·방영일·완결·회차 날짜), 보강 뒤 그 작품 목록 줄만 받기(`/library?media_id=`), 상세 재진입 때 작품·구조를 다시 받지 않음을 확인했다.

## 남은 정리 계획

2026-10-06, 8b 병합 뒤 정한 순서다. 남은 불일치의 뿌리는 작품을 담는 모양이 응답마다 다른 것이다. 작품 상세는 `source`·`images`로 묶여 있지만, 검색·카탈로그·리스트는 `provider_key`·`provider_id`·`external_url`·`poster_url`이 평평하고, 라이브러리 목록 줄은 작품과 기록이 평평하게 섞여 있다. 공통 작품 요약을 먼저 정하고 나머지가 그것을 쓰게 한다.

1. **8b-2 공통 작품 요약:** 작품을 가리키는 모든 응답(검색·카탈로그 결과, 리스트 항목, 연관 작품, 출연작, 공유 리스트, 작품 seed 입력)이 `{title, original_title, media_type, release_year, source{provider, id, url}, images{poster{url}}}` 한 모양을 쓴다. 평평한 `provider_key`·`provider_id`·`external_url`·`poster_url`이 없어진다. 구조 항목은 작품이 아니라 빠졌다. 계약은 아래 "8b-2 사전 조사 결과". 중간 규모(백엔드 응답 6곳, 화면 약 29개 파일).
2. **8b-3 목록 줄과 경로:** 라이브러리 목록 줄을 `{기록(scope·progress·dates…), item: 작품 요약과 id·slug}`으로 바꾸고 저장 응답의 `library`도 같은 모양으로 둔다. 화면의 `LibrarySummary`(26개 파일)와 `TrackingRecord`가 한 타입이 된다. 기록 ID로 남은 구조 일괄 조회(`/library/structures?entry_ids=`)는 작품 ID로, 회차 시청 기록하기(`/library/{entry_id}/seasons/{n}/episode-watches`)는 회차를 정해야 해 기록 경로로 옮긴다(아래 "8b-3 사전 조사 결과"). 새로 만드는 필드의 빈 값은 `null`로 둔다. 8a만큼 크다.
3. **8b-4 검색 응답 줄이기:** 8b-2 뒤라면 8b-3과 순서를 가리지 않는다. 범위는 아래 "8b-2 사전 조사 결과".
4. **8c:** 위 표대로. 활동·타임라인·통계·일정·회차 시청 응답이 8b-2·8b-3의 모양을 쓴다.
5. **릴리즈 전:** 0045–0047과 이후 마이그레이션을 운영 DB 사본이나 백업에 적용하고, 되돌렸다가 다시 적용해 저장값을 비교한다. 8번 전체를 한 번에 릴리즈한다.

정한 것:

- 검색 응답 줄이기는 8b-2에 넣지 않고 8b-4로 따로 한다. 근거는 아래 "8b-2 사전 조사 결과".
- 빈 값 `""`와 `null`이 섞인 기존 필드는 그대로 둔다(gzip 기준 1–3% 차이).
- 0039·0044 마이그레이션은 현재 코드를 불러 쓴다. 저장 형식을 바꾸면 그 결과도 바뀌어 테스트를 고칠 때 헷갈리지만, 동작에는 문제가 없어 그대로 둔다.
- 연관 작품과 추천작은 배열을 나누지 않는다. `relation` 코드로 이미 구분되고, 따로 다룰 필요가 생기면 요청 자체를 나눈다.

## 8b-2 사전 조사 결과

2026-10-06에 develop `2cded31` 기준으로 조사했다. 개발 DB 사본(기록 93건, 작품 105개)에 develop과 같은 코드를 붙여 검색 12번, 발견 5종, 리스트 4개를 실제로 받았다. 사본은 조사 뒤 지웠다.

### 지금 모양

| 응답 | 식별 | 제목·연도 | 이미지 | 분류 |
| --- | --- | --- | --- | --- |
| 작품 `MediaItemOut` | `id`, `slug`, `source{provider, id, url, supports_refresh}` | `title`, `original_title`, `release_year` | `images{poster{url, default_url, custom}, backdrop, point_color}` | `{automatic, override, effective}` |
| 검색·발견 `SearchResultOut` | `provider_key`, `provider_name`, `provider_id`, `external_url` | `title`, `original_title`, `year` | `poster_url`, `backdrop_url` | `{automatic, basis}` |
| 카탈로그 상세 `CatalogDetailOut` | 없음(검색 결과에 덧씀) | `original_title`, `year`(생략은 근거 없음) | `backdrop_url`, `artwork_point_color` | `{automatic, basis}` |
| 리스트 항목 `MediaListItemOut` | `media_id`, `entry_id`, `slug`, `provider_key`, `provider_name`, `provider_id`, `external_url` | `title`, `original_title`, `year` | `poster_url`, `backdrop_url` | `{automatic, override, effective}` |
| 연관 작품 `RelatedMediaOut` | `source{id, url}`, 제공처는 구조의 `provider` | `title`, `original_title`, `release_year` | `poster_url` | 없음 |
| 출연작 `CharacterAppearanceOut` | `provider_id`, `external_url`, 제공처는 인물의 `provider_key` | `title`, `original_title`, `release_year` | `image_url` | 없음 |
| 공유 리스트(공개) | 없음 | `title`, `year` | `poster_url` | `{automatic, override, effective}` |
| 입력 `MediaSeedIn`·`AddLibraryItemIn` | `provider_key`, `provider_id`, `external_url` | `title`, `year` | `poster_url` | 추가만 지정 분류 |

- 같은 값이 응답마다 이름이 다르다. 연도는 `year`·`release_year`, 원본 주소는 `external_url`·`source.url`, 포스터는 `poster_url`·`image_url`·`images.poster.url`, 제공처는 `provider_key`·`provider`·`source.provider`다.
- 리스트의 라이브러리 작품은 `external_url`이 늘 빈 문자열이다. 리스트 조회가 성능 때문에 작품 `metadata`를 읽지 않아서다.
- `provider_name`은 검색·리스트에만 있다. 작품 상세와 연관 작품은 화면의 `providerNames` 표로 이름을 붙인다.
- 화면은 이 응답을 모두 `SearchResult`로 바꿔 카탈로그 화면을 연다(`relatedToSearchResult`, `appearanceToLinkedMedia`, 리스트 `onOpenCatalog`, 주소 풀기 `routing.ts`, 404 화면 포스터, 판본을 작품으로 여는 `CatalogDetailScreen`).
- 연관 작품은 구조 스냅샷에 저장된 모양 그대로 나간다(`structure_payload`). 출연작은 제공처 캐시(`character-detail` v8)에만 있다. 검색·발견 캐시는 제공처 결과를 저장하고 응답은 요청마다 만들므로 모양을 바꿔도 캐시 키를 올리지 않아도 된다.
- 구조 항목(회차·판본)은 작품이 아니라 요약을 쓰지 않는다. 판본을 작품으로 여는 화면 변환 한 곳만 요약을 만든다.

### 영향 범위

- 백엔드: 응답을 만드는 곳 6곳(`catalog_result_payload`, `catalog_detail`, `_list_item_payloads`, 구조 어댑터의 연관 작품, `characters.py` 출연작, `sharing.py`)과 입력 2개. 응답 필드를 단언하는 테스트 파일 9개(단언 약 50건).
- 프론트: 타입 3개(`media`·`lists`·`library`), API 3개, 앱 연결 4개(`routing`, `appNavigation`, `App`, `AppScreens`), 검색·발견 4개, 상세 7개(`CatalogDetailScreen`, `detailModels`, `detailMetadata`, `useDetailData`, `MediaOverview`, `CharacterSection`, `DetailScreen`), 리스트 5개, 추가 창, 404 화면, `mediaDefinitions`로 약 29개 파일. 테스트 10개(`app-navigation`, `catalog-addition`, `character-presentation`, `detail-models`, `media-metadata`, `not-found`, `publication`, `routing`, `search-pagination`, `shared-list`). E2E는 이 필드를 직접 읽지 않는다.

### 계약

```text
작품 요약 ItemSummaryOut
title, original_title, media_type, release_year
source   {provider, id, url}
images   {poster: {url}}
```

- 작품 응답은 이 모양을 그대로 포함하므로 바꾸지 않는다. 어느 응답에서 와도 `source.id`, `images.poster.url`처럼 같은 경로로 읽는다.
- Plot에 저장된 작품을 가리키는 응답(리스트 항목, 8b-3의 목록 줄)만 `id`·`slug`를 더한다. 검색·연관 작품·출연작은 저장 여부를 찾지 않는다.
- 분류는 요약에 넣지 않는다. 연관 작품·출연작은 상세를 받기 전에는 분류를 모른다. 아는 응답만 지금 모양으로 붙인다.
- `provider_name`은 작품 응답에서 뺀다. 화면은 작품 상세처럼 `providerNames` 표를 쓴다. 검색 문제(`problems`)의 이름은 남긴다.
- 빈 포스터·주소는 작품 응답과 같이 `""`다. 카탈로그 상세·구조 요청의 쿼리 매개변수와 화면 주소의 쿼리 이름은 바꾸지 않는다.

| 응답 | 바뀐 모양 | 빠지거나 더 읽는 값 |
| --- | --- | --- |
| 검색·발견 | 요약, `classification`, `images.backdrop{url}`, `total`, `progress_unit`, `catalog` | 없음 |
| 카탈로그 상세 | `release_year`(생략 규칙 유지), `images{backdrop{url}, point_color}`, `original_title`, `classification`, `catalog`, `progress_unit` | 없음 |
| 리스트 항목 | `id`(지금 `media_id`), `slug`, 요약, `classification`, `entry_id`, `images.backdrop`, `total`, `progress_unit`, `catalog` | 라이브러리 작품의 `source.url`은 `metadata`의 `external_url` 키만 꺼내 채운다. JSON 전체는 읽지 않는다 |
| 연관 작품 | 요약, `relation`, `version_title` | `source.provider`를 스냅샷에 넣는다 |
| 출연작 | 요약, `participation_role`, `character_name` | 없음 |
| 공유 리스트 | `title`, `media_type`, `release_year`, `images.poster.url`, `classification` | `source`는 넣지 않는다. 공개 화면에는 작품을 여는 곳이 없다 |
| 작품 seed 입력 | 요약 모양(`source`, `media_type`, `title`, `release_year`, `images.poster.url`). 작품 추가는 `{item: seed, 지정 분류, 첫 기록}` | 없음 |

- 저장과 캐시: 구조 스냅샷의 연관 작품을 이행(`0048`)하고 되돌리기를 둔다. 제공처 구조 캐시를 `v11`, 인물 캐시를 `v9`로 올린다. 계약 표식은 `summary-1`을 더한다.
- 화면: `SearchResult`는 요약에 검색 사실을 더한 타입이 되고 `LinkedMedia`는 요약이 된다. 연관 작품·출연작을 카탈로그 화면으로 여는 변환이 거의 없어진다.

### 검색 응답 줄이기

검색 결과 카드는 `catalog`에서 판본 문구·권, 게임 유형·에디션·플랫폼, 창작자 이름 세 명만 읽는다. 그 필드만 남겼을 때와 `catalog`를 뺐을 때를 쟀다(원본 / gzip).

| 요청 | 결과 | 지금 | 카드 필드만 | `catalog` 없음 |
| --- | --- | --- | --- | --- |
| 전체 "dune"(4개 제공처) | 80 | 146.0KB / 25.8KB | 50.3KB / 11.1KB | 44.7KB / 10.5KB |
| 영화 "dune" | 20 | 32.0KB / 7.3KB | 12.9KB / 3.7KB | 12.7KB / 3.7KB |
| 애니 "frieren" | 7 | 46.7KB / 7.0KB | 4.8KB / 1.6KB | 4.7KB / 1.6KB |
| 게임 "zelda" | 20 | 24.9KB / 2.8KB | 12.8KB / 2.4KB | 10.9KB / 2.1KB |
| 도서 "채식주의자" | 20 | 44.8KB / 9.2KB | 12.5KB / 2.4KB | 9.8KB / 2.1KB |
| 만화 "원피스" | 20 | 33.8KB / 5.0KB | 12.4KB / 1.9KB | 9.4KB / 1.7KB |
| 발견 애니 | 60 | 121.5KB / 24.9KB | 40.0KB / 9.0KB | 39.3KB / 9.0KB |
| 발견 도서 | 60 | 173.4KB / 41.0KB | 38.4KB / 6.0KB | 29.5KB / 5.2KB |
| 수동 리스트(카탈로그 전용 1개) | 7 | 11.5KB / 3.5KB | | 3.8KB / 1.3KB |

전체 검색의 `catalog`는 개요 38KB, 참여자 20KB, 출연진 18KB 순이다. AniList는 검색에도 출연진을 담아 결과 7개에 33KB다. 카드 필드만 남기면 원본은 3분의 1, gzip은 절반 이하로 준다.

8b-2에 넣지 않고 8b-4로 따로 한다. 검색 결과의 `catalog`는 카드만 쓰는 것이 아니다.

- 카탈로그 화면은 상세가 오기 전과 상세가 실패했을 때 검색 결과의 사실을 보인다.
- `mergePublication`은 검색에서 고른 판본을 상세가 다른 판본으로 바꾸지 못하게 한다(Open Library, 판본 ID가 있는 제공처).
- 참여자는 상세가 주지 않은 출처의 검색 쪽 항목을 남기고, 출연진은 상세가 `not_requested`면 검색 쪽을 쓴다.
- 상세·구조의 캐시 시간을 검색 결과의 상태 코드로 정한다(`catalogCacheTtl(result.catalog)`).

화면 주소로 바로 들어오면 검색 결과 없이 빈 `catalog`로 시작하므로, 같은 작품이 검색에서 열 때와 주소로 열 때 판본·참여자가 다를 수 있다. 8b-4는 카탈로그 화면이 상세 응답만으로 그리게 하고(고른 판본은 상세 요청에 넘김), 검색·발견·카탈로그 전용 리스트 항목에는 카드가 읽는 사실만 같은 경로로 담는다. 동작이 바뀌는 일이라 제공처별 카탈로그 화면을 따로 확인해야 하고, 8b-2는 필드 이름·위치만 바꾸므로 응답 필드 대조로 확인한다. 둘을 섞으면 대조가 흐려진다.

### 8b-3과 겹치는 것

순서는 바꾸지 않는다. 8b-3의 목록 줄이 8b-2의 요약을 쓰므로 8b-2가 먼저다.

- 검색 결과·카탈로그 화면이 라이브러리 줄을 찾을 때 `source.provider`·`source.id`를 줄의 `provider`·`provider_id`와 비교한다. 줄 쪽은 8b-3에서 요약으로 바뀌므로 비교 함수를 한 곳(`findCatalogEntry`)으로 모아 두 번 고치지 않게 한다.
- 리스트 항목의 `entry_id`는 상세를 기록 ID로 여는 데만 쓴다. 기록 ID 경로 정리는 8b-3이라 8b-2에서는 그대로 둔다.
- 라이브러리 작품의 `source.url`을 `metadata` 키 하나만 꺼내 채우는 방법은 8b-3 목록 줄에도 그대로 쓴다.
- 목록 줄에 요약을 담는 키는 작품 변경 응답(`ItemChangeOut.item`)과 같이 `item`으로 한다.
- 일정 응답(`ReleaseEventOut`)의 `source`는 일정 출처 문자열이라 요약의 `source`와 겹친다. 8c에서 일정이 요약을 쓸 때 이름을 바꾼다.
- 인물·캐릭터 상세의 `provider_key`·`ref`·`external_url`·`image_url`은 사람을 가리키는 응답이라 이번 범위가 아니다.

## 8b-2 구현 상태

2026-10-06에 `refactor/item-summary`에서 구현하고 PR #99로 develop에 병합했다. 계약 표식에 `summary-1`을 더했다. 위 계약을 따르고, 구현하며 정한 것은 다음과 같다.

- **스키마:** `ItemSummaryOut`을 검색 결과·리스트 항목·연관 작품·출연작이 상속한다. 작품 응답의 `source`·`images`도 요약의 `SourceOut`·`PosterOut`·`BackdropOut`을 상속해, 화면은 작품 응답을 요약으로 그대로 쓴다. 요약은 응답에 직접 쓰이지 않아 OpenAPI에 없고, 화면 타입은 연관 작품 타입에서 요약 필드를 골라 만든다. 서버는 `item_summary`(제공처 `types.py`) 한 함수로 요약을 만든다.
- **이미지 주소:** 공개 이미지 변환(`public_image_payload`)이 `poster`·`backdrop` 객체의 `url`도 프록시 주소로 바꾼다. 원본 페이지 `source.url`은 그대로 둔다.
- **요청:** 작품 seed는 요약 모양으로 받고, 추가 코드에는 평평한 `MediaSeed`로 바꿔 넘긴다(기록 입력과 같은 방식). 작품 추가는 `{item: seed, 지정 분류, 첫 기록 필드}`다. 클라이언트가 보낸 다른 필드는 전처럼 버린다.
- **리스트 항목:** `media_id`는 작품 응답과 같이 `id`가 됐다. 라이브러리 작품의 원본 주소는 `metadata`의 `external_url` 키만 꺼내 채운다(`KeyTextTransform`). 리스트 표지 기본값도 첫 항목의 `images.poster.url`을 쓴다.
- **화면:** 연관 작품·출연작·판본을 여는 콜백은 요약 하나만 받는다(`summaryToSearchResult`). 라이브러리 줄 찾기는 `findCatalogEntry`(`librarySelectors`) 한 곳에 모았다. 제공처 이름은 `getProviderName`, 작품 키는 `workKey`다. 카탈로그 주소는 그대로이고 쓰지 않게 된 `providerName` 쿼리만 빠졌다.
- **옛 브라우저 기록:** 화면 이동 때 `history.state`에 카탈로그 결과 전체를 저장하므로, 배포 뒤 뒤로 가기로 옛 버전이 저장한 항목에 돌아가면 옛 모양 결과를 읽다 화면이 깨질 수 있었다. 기록의 결과가 요약 모양일 때만 그대로 쓰고, 아니면 주소에서 다시 읽는다.
- **저장:** `0048_related_summaries`가 구조 스냅샷의 연관 작품에 `source.provider`를 넣고 `poster_url`을 `images.poster.url`로 옮긴다. 되돌리면 이전 모양이다. 구조 캐시는 `v11`, 인물 캐시는 `v9`다. 검색·발견 캐시는 제공처 결과라 그대로 둔다.
- **테스트:** 평평한 seed를 보내던 백엔드 테스트는 화면이 보내는 모양으로 바꾸는 도우미(`plot/test_client.py`의 `addition_request`·`seed_request`·`media_seed`)를 거친다. 요약 모양은 `tests_item_summary.py`가 확인한다.

- **리뷰 반영:** 배포 중 옛 프로세스가 옛 모양 구조를 다시 저장하면 새 코드가 그대로 읽을 수 있었다. 스냅샷 revision에 구조 모양 버전(`STRUCTURE_SHAPE`)을 붙여 다른 모양은 다시 받고, 0048이 저장된 revision에도 같은 접미사를 붙여 대량 재조회를 막는다. 옛 버전이 브라우저 기록에 남긴 평평한 카탈로그 결과는 버리지 않고 요약 모양으로 바꿔, 옛 `/movie/<제목>` 경로로 뒤로 가도 그 작품이 열린다. 리스트 항목 조립 분기를 하나로 합치고, 테스트 seed 필드와 공유 리스트 타입을 정의에서 가져온다. 이미지 객체를 응답 때 키 이름으로 프록시하는 방식은 원본 주소를 저장하는 설계를 따른 것이라 유지한다.

검증:
- 격리 PostgreSQL에서 백엔드 650개(리뷰 반영 뒤), 프론트 193개, 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB 사본에 `0048`을 적용하고(연관 작품이 있는 스냅샷 63개), 0047로 되돌려 원본과 저장값이 같음을 확인했다. 같은 사본에서 검색 5종·발견 2종·리스트 3개·연관 작품 6개 작품·출연작 2명을 받아 옛 필드가 없고 모든 항목에 제공처와 공개 포스터 주소가 있음을 확인했다. 리스트의 라이브러리 작품 82개 모두 원본 주소가 채워졌다. 응답 크기는 그대로다(전체 검색 "dune" 146.0KB → 145.4KB, gzip 25.8KB).
- 리뷰 계정으로 검색 카드(연도·제공처), 카탈로그 상세(공급자 링크·배경·연관 작품 열기·뒤로 가기), 인물 상세 출연작 열기, 리스트 작품 추가(검색에서 담기, 담김 표시, 카탈로그 전용 항목 열기), 검색에서 라이브러리 추가, 공유 리스트를 확인했다.

## 8b-3 사전 조사 결과

2026-10-06에 `refactor/item-summary`(PR #99) 기준으로 조사했다. 개발 DB 사본(기록 93건, 작품 73개 계정과 기록 21건 계정)에 그 코드를 붙여 라이브러리 목록·부트스트랩·기록 목록을 실제로 받았다. 사본은 조사 뒤 지웠다.

### 지금 모양

- **목록 줄(`LibrarySummaryOut`):** 기록 필드(`status`, `progress`, `total`, `score`, `playthrough`, `started_on`·`*_unknown`, `finished_on`·`*_unknown`, `created_at`, `updated_at`, `parent_entry_id`, `season_number`, `season_title`, `season_poster_url`, `tracking_scope`)와 작품 필드(`media_id`, `slug`, `title`, `media_type`, `release_year`, `poster_url`, `provider`, `provider_id`, `classification`, `release_status`, `duration_minutes`, `next_release`, `progress_unit`)가 한 층에 섞여 있다.
- **기록 응답(`TrackingRecordOut`):** 같은 기록을 `scope{kind, playthrough, season_number, parent_id, season, summary}`, `progress{value, total, unit}`, `dates{started, finished}`로 묶고 `notes`를 담는다. 목록 줄은 메모를 성능 때문에 읽지 않는다.
- **돌려주는 곳:** `GET /library`(`?media_id=` 포함), 기록·작품 변경 응답의 `library`, 작품 추가 응답, `GET /api/bootstrap`. 부트스트랩은 응답 스키마와 계약 표식 검사(`catalog_auth`)가 없다.
- **작품 단위 값:** 분류는 작품의 모든 기록에 함께 저장되고(지정 분류 변경이 기록 전체를 바꿈), `release_status`·`duration_minutes`는 작품 사실이다. `next_release`는 작품의 다음 회차인데, 목록에서는 진행 중·계획됨인 상위 기록에만 붙는다.
- **기록 ID로 남은 경로:** 회차 시청 기록하기(`POST /library/{entry_id}/seasons/{n}/episode-watches`), 구조 일괄 조회(`GET /library/structures?entry_ids=`), 리스트 항목의 `entry_id`로 상세 열기.

### 소비처

- 프론트: `LibrarySummary`를 26개 파일, `TrackingRecord`를 8개 파일이 쓴다. 필드별로는 분류 12개, `media_id`·`season_number` 8개, `provider` 7개, `poster_url`·`playthrough` 6개 파일이다. 시즌 제목·포스터는 줄에서 직접 읽는 곳이 없다.
- E2E: `e2e/tests/api.ts`의 `Entry` 타입과 기록·진행 테스트 3개가 목록 줄을 읽는다.
- 백엔드 테스트: `tests_tracking_contract`, `tests`, `core/tests`, `tests_media_summary`가 목록 줄 필드를 단언한다.

### 크기와 시간

| 계정 | 지금 목록 | 기록 + `item` 요약 | 기록 목록 + 작품 사전 |
| --- | --- | --- | --- |
| 기록 93건·작품 73개 | 73.2KB / 8.7KB | 79.0KB / 10.2KB | 70.9KB / 10.4KB |
| 기록 21건·작품 18개 | 16.6KB / 2.4KB | 17.8KB / 2.9KB | 16.8KB / 2.9KB |

목록 조회는 17ms(93건)다. 요약 모양으로 바꾸면 원제·원본 주소·날짜 객체와 중첩 키가 늘어 원본 8%, gzip 1.5KB 커진다. 작품을 사전으로 빼도 gzip은 줄지 않고 캐시 교체만 복잡해진다.

회차 시청 하나를 기록하면 화면이 그 작품의 기록(4.6KB, 11ms)과 라이브러리 목록 전체(73.2KB, 17ms)를 다시 받는다. 그 작품의 줄만 받으면 8.5KB, 6ms다.

### 계약

```text
목록 줄 LibraryRecordOut
id, status, score, created_at, updated_at
scope     {kind, playthrough, season_number, parent_id, season, summary}   기록 응답과 같음
progress  {value, total, unit}
dates     {started, finished}
item      작품 요약 + id, slug, classification, release_status, duration_minutes, next_release
```

- 기록 응답과 목록 줄이 같은 기록 모양을 쓴다. 기록 응답만 `notes`를 더한다(목록은 메모를 읽지 않음). 화면 타입도 기록 하나에 `item`이 붙은 것으로 합친다.
- 작품은 줄마다 중첩한다(`item`). 작품 사전으로 나누는 안은 크기 이득이 없다.
- `next_release`는 작품의 다음 회차로 `item`에 두고, 보일지는 화면이 기록 상태로 정한다. 지금은 서버가 진행 중·계획됨 상위 기록에만 붙인다.
- 원본 주소는 리스트 항목처럼 `metadata`의 `external_url` 키만 꺼낸다.
- 부트스트랩은 목록 줄 스키마로 검증하고 계약 표식을 검사한다.
- 회차 시청 기록하기는 어느 회차(playthrough)의 기록인지가 필요해 작품 ID로는 정할 수 없다. 원래 계획(작품 ID로 옮김)을 고쳐 기록 경로(`POST /trackings/{id}/seasons/{n}/episode-watches`)로 옮기고, 시청 추가·수정·삭제는 기록 변경 응답(그 작품의 기록 전체와 목록 줄)에 시청 하나를 더해 돌려준다. 화면은 목록 전체를 다시 받지 않는다.
- 구조 일괄 조회는 작품 ID로 받는다(`GET /items/structures?ids=`). 리스트 항목의 `entry_id`는 빼고 상세는 작품 ID·슬러그로 연다.
- 계약 표식은 8b-3a에 `watches-1`, 8b-3b에 `library-1`을 더한다.

### 다른 단계와 겹치는 것

- 8b-2: 검색·카탈로그가 라이브러리 줄을 찾는 비교(`findCatalogEntry`)가 `item.source`끼리 비교로 바뀐다.
- 8b-4: 겹치지 않는다. 8b-3과 순서를 가리지 않는다.
- 8c: 타임라인·일정·통계 응답의 작품 부분이 같은 요약을 쓴다. 일정의 `source` 문자열 이름도 이때 바꾼다.

### 구현 계획

두 PR로 나눈다. 경로와 회차 시청(8b-3a)은 작고 따로 확인할 수 있고, 목록 줄 모양(8b-3b)은 화면 26개 파일을 바꾸는 큰 일이라 섞으면 확인이 흐려진다. 8b-3a를 먼저 한다. 8b-3a의 회차 시청 응답은 목록 줄을 서버의 같은 함수로 만들기 때문에, 8b-3b에서 모양이 바뀌면 함께 바뀐다.

**8b-3a 기록 ID 경로와 회차 시청 응답** (계약 표식 `watches-1`)

1. 회차 시청 기록하기를 `POST /trackings/{id}/seasons/{n}/episode-watches`로 옮기고 옛 `/library/{entry_id}/...`를 없앤다. 추가·수정·삭제는 기록 변경 응답(`trackings`, `library`, `entry_id`)에 시청(`watch`, 삭제는 null)을 더해 돌려준다.
2. 화면은 응답으로 기록·목록 줄·시청 목록을 바꾸고, 활동·타임라인 등은 지금처럼 열려 있을 때만 다시 받는다. `invalidateTrackingQueries`는 설정 화면의 가져오기·초기화처럼 전체가 바뀌는 곳에만 남는다.
3. 구조 일괄 조회를 `GET /items/structures?ids=`(작품 ID)로 옮긴다. 저장된 스냅샷의 revision이 지금 구조 모양(`STRUCTURE_SHAPE`)이 아니면 쓰지 않고 빈 구조로 준다. 시즌은 상세를 열 때 다시 받은 뒤 보인다.
4. 상세 화면을 작품 유형·슬러그로 연다(작품 슬러그는 유형별로 유일). `onOpenDetail`은 기록 ID 대신 목록 줄을 받고, `/library/entry/{id}`는 옛 주소로만 남아 슬러그 주소로 바뀐다. 리스트 항목의 `entry_id`는 빼고, 라이브러리에 있는지는 화면이 목록에서 작품 ID로 찾는다.
5. 부트스트랩에 계약 표식 검사와 목록 줄 응답 스키마를 둔다.
- 확인: 세브란스에서 회차 시청 추가·삭제 뒤 요청이 하나뿐인지와 응답 크기, TV 시리즈 화면의 시즌 수, 옛 상세 주소·슬러그 주소, 리스트에서 상세 열기, 옛 탭의 부트스트랩 409.

**8b-3b 목록 줄을 기록 모양으로** (계약 표식 `library-1`)

1. 스키마: 기록 공통 모양(`RecordOut`: id, scope, status, progress, score, dates, created_at, updated_at)을 두고 기록 응답은 `notes`를 더하고 목록 줄은 `item`을 더한다. `item`은 작품 요약에 id, slug, classification, release_status, duration_minutes, next_release를 더한 것이다. `LibrarySummaryOut`을 없애고 변경 응답의 `library`도 같은 모양으로 둔다.
2. 서버: 목록 줄과 기록 응답이 같은 기록 함수를 쓴다(목록은 메모를 읽지 않음). 원본 주소는 `metadata`의 `external_url` 키만 꺼낸다. `next_release`는 지금처럼 진행 중·계획됨 상위 기록이 있는 작품에만 계산하고, 화면도 같은 기록에만 보인다.
3. 화면 타입: `TrackingRecord`(메모 포함)와 `LibraryRecord`(메모 없음, `item` 포함)가 같은 기록 타입에서 나온다. `LibrarySummary`를 쓰던 26개 파일은 작품 값을 `item.`으로, 날짜를 `dates`로, 시즌을 `scope`로 읽는다. 라이브러리 모델에 작품 ID별 줄을 더하고, `findCatalogEntry`는 `item.source`끼리 비교한다.
4. 선택자(`librarySelectors`)와 홈·카테고리·TV 시리즈·통계·알림 일정·포스터 카드·404 화면 순서로 옮긴다. 정렬·필터 결과가 바뀌지 않는지 기존 테스트로 확인하고, 모자라면 선택자 테스트를 더한다.
- 확인: 목록·부트스트랩 크기(약 79KB/10KB 예상)와 시간, 홈·카테고리·TV 시리즈·통계·알림 일정 화면, 빠른 진행·기록 저장 뒤 화면 갱신, E2E 전체.

정한 것:
- 목록 줄은 작품을 줄마다 중첩한다(`item`). 크기는 gzip 1.5KB 늘지만 모양을 하나로 맞추는 이득이 더 크다.
- 목록 줄은 메모를 담지 않는다.
- 다음 회차는 지금과 같은 기록에만 보인다.

## 8b-3a 구현 상태

2026-10-06에 `refactor/record-paths`에서 구현하고 PR #100으로 develop에 병합했다. 계약 표식에 `watches-1`을 더했다. 위 계획을 따르고, 구현하며 정한 것은 다음과 같다.

- **회차 시청:** 기록하기는 `POST /trackings/{id}/seasons/{n}/episode-watches`, 삭제는 `DELETE /episode-watches/{id}`이고 둘 다 `EpisodeWatchChangeOut`(기록 변경 응답 + `season_number`, 그 시즌의 시청 목록 `watches`)을 돌려준다. 시청 목록은 목록 조회(`GET /items/{id}/seasons/{n}/episode-watches`, 이제 계약 표식 검사)와 같은 함수로 만든다. 시즌을 완료하면 서버가 기록 안 된 회차의 날짜 미상 시청을 채우므로 시청 하나가 아니라 목록을 돌려준다. 화면은 `applyEpisodeWatchChange`로 기록·목록 줄을 바꾸고, 그 시즌 목록의 진행 중 조회를 취소한 뒤 응답 목록을 넣는다. `invalidateTrackingQueries`는 가져오기·초기화처럼 전체가 바뀌는 곳에만 남았다.
- **구조 일괄 조회:** `GET /items/structures?ids=`. 사용자가 기록한 작품만 주고, revision이 지금 구조 모양(`STRUCTURE_SHAPE`)이 아닌 스냅샷은 빈 구조로 준다.
- **상세 화면:** 화면 상태는 작품 유형·슬러그만 담고, 기록 ID는 옛 `/library/entry/{id}` 주소를 풀 때만 쓴다. 열었던 기록을 지워도 같은 작품의 다른 기록이 있으면 상세가 남는다. 타임라인·캘린더 응답이 아직 기록 ID만 주므로 `onOpenDetail`은 기록 ID를 받아 목록에서 작품을 찾는다. 기록 ID 대신 작품을 넘기는 일은 그 응답을 바꾸는 8c에서 한다.
- **리스트 항목:** `entry_id`를 뺐다. 서버가 라이브러리 밖 작품에만 사실(`catalog`)을 주므로, 사실이 없는 항목은 작품 유형·슬러그 주소로 상세를 열고(라이브러리 목록이 오기 전이면 상세가 로딩을 보임) 있는 항목은 카탈로그 화면을 연다.
- **부트스트랩:** `BootstrapOut` 스키마로 응답하고 계약 표식을 검사한다. 옛 탭이 부트스트랩을 다시 받다 계약 오류를 받으면 오류 화면의 다시 시도가 페이지를 새로고침한다.
- **옛 경로:** 없앤 `/library/{id}/seasons/{n}/episode-watches`와 `/library/structures`는 404다. 8a와 같은 방침으로, 옛 탭은 이 두 곳에서만 404 안내를 보고 다른 요청에서는 409 새로고침 안내를 받는다. 409 자리를 남기면 지울 때를 따로 챙겨야 해서 두지 않는다.
- **리뷰 반영:** 시청 응답이 시청 하나만 담아, 시즌 완료로 채워진 회차가 새로고침 전까지 미시청으로 보였고 저장 직전 시작된 목록 조회가 늦게 오면 캐시를 되돌렸다. 위의 시즌 목록 응답과 조회 취소로 고쳤다. 부트스트랩 다시 시도와 리스트 열기도 리뷰에서 나왔다. 시청 타입은 생성 타입을 쓰고 쓰이지 않던 `updateEpisodeWatch`를 지웠다.
- **두 번째 리뷰 반영:** 응답으로 캐시를 바꾸는 함수(기록 저장·작품 변경·회차 시청)가 진행 중인 조회를 고려하지 않아, 저장 전에 보낸 기록·목록 조회가 늦게 오면 옛 값으로 덮었다(8a부터). `putChanged`가 그 키의 진행 중 조회를 취소하고 응답을 넣은 뒤, 취소했을 때만 한 번 다시 받는다. 화면에서 쓰지 않던 시청 날짜 수정 경로(`PATCH /episode-watches/{id}`)는 지웠다. 목록 항목의 라이브러리 여부를 `catalog` 유무로 보는 것은 서버 스키마의 계약(라이브러리 밖 작품만 사실을 담음)이라 필드를 더하지 않았고, 옛 모양 스냅샷의 구조 일괄 조회와 부트스트랩 계약 검사는 위 방침대로 둔다.

검증:
- 격리 PostgreSQL에서 백엔드 649개, 프론트 198개(두 번째 리뷰 반영 뒤), 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB 사본에 띄워 리뷰 계정으로 확인했다(리뷰 반영 전). 세브란스 시즌 1에서 회차 시청을 추가하면 요청 하나(3.3KB)로 시청 목록이 바뀌고, 삭제도 요청 하나(3.1KB)다. 이전에는 시청 응답 뒤 기록 목록(4.6KB)과 라이브러리 목록 전체(73KB)를 다시 받았다. TV 시리즈 화면은 작품 ID로 시즌 8개를 받았고, `/library/entry/{id}`는 슬러그 주소로 바뀌며, 리스트의 라이브러리 작품은 상세로 열린다.

## 8b-3b 구현 상태

2026-10-06에 구현해 PR #101로 병합했다. 계약 표식에 `library-1`을 더했다. 위 계획을 따르고, 구현하며 정한 것은 다음과 같다.

- **모양:** 기록 공통 스키마(`RecordOut`)를 기록 응답(`TrackingRecordOut`, 메모 포함)과 목록 줄(`LibraryRecordOut`, 메모 없이 `item`)이 상속한다. 서버도 같은 기록 함수(`tracking_record_payload`, 목록은 `notes=False`)로 만든다. `item`은 작품 요약에 id, slug, classification, release_status, duration_minutes, next_release를 더한 `LibraryItemOut`이다. `LibrarySummaryOut`과 `tracking_scope`는 없앴다.
- **다음 회차:** `item.next_release`는 작품의 다음 회차로, 진행 중·계획됨 상위 기록이 있는 작품에만 준다. 화면은 같은 기록에만 보인다(`getNextRelease`). 결과는 이전과 같다.
- **원본 주소 열:** 목록 줄의 `source.url`을 위해 `metadata`에서 키를 꺼내면 Postgres가 JSON 전체를 읽어, 목록이 메타데이터를 읽지 않는다는 규칙(쿼리 수 테스트)이 깨졌다. 작품에 `external_url` 열을 두고 저장 때 `metadata`에서 맞춘다(`MediaItem.save`). 0040–0044가 현재 `SUMMARY_FIELDS`를 불러 쓰므로 그 목록에는 넣지 않았다. `0049_media_external_url`이 기존 작품을 채우고, 8b-2의 리스트 항목·작품 응답도 이 열을 읽는다.
- **화면:** `LibrarySummary`를 `LibraryRecord`로 바꿨다. 작품 값은 `row.item.`, 진행은 `row.progress`, 날짜는 `row.dates`, 회차·시즌은 `row.scope`로 읽는다. TV 시즌 줄은 부모와 같은 작품(`item`)이라 상세로 갈 때 부모 기록을 찾지 않는다. `getProgressUnit`은 작품 유형과 단위를 받고 목록 줄은 `getRowProgressUnit`을 쓴다.
- **테스트:** 마이그레이션 왕복 테스트 두 개가 이행 중간 상태를 현재 모델로 읽어 새 열에서 깨졌다. 그 상태의 모델로 읽게 바꿨다.

검증:
- 격리 PostgreSQL에서 백엔드 650개, 프론트 198개, 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB 사본에 `0049`를 적용해 작품 105개의 원본 주소가 `metadata`와 모두 같음을 확인하고(104개 채움), 0048로 되돌렸다 다시 적용해도 같았다. 목록은 93줄 79.0KB / gzip 10.3KB, 20ms다(이전 73.2KB / 8.7KB, 17ms). 목록·부트스트랩 쿼리는 메타데이터를 읽지 않고, 93줄 모두 원본 주소가 있다.
- 같은 사본에 띄워 리뷰 계정으로 확인했다. 홈에서 빠른 진행을 누르면 요청 하나로 진행이 바뀌고 목록 전체를 다시 받지 않는다. 카테고리는 시작일과 진행을, TV 시리즈는 시즌 카드와 점수를 보이고 시즌 카드는 그 시즌 상세로 바로 열린다. 통계는 시즌·회차 표시와 추정 활동 시간을, 알림 관리 창은 제외 작품 목록의 제목과 유형을 보인다.

## 8b-4 사전 조사 결과

2026-10-06, develop `ae487b1`(8b-3b PR #101 병합 후) 기준이다. 크기 측정은 위 "검색 응답 줄이기" 표를 그대로 쓴다.

### 카탈로그 화면이 검색 결과를 쓰는 곳

`createCatalogDetailModel`이 검색 결과의 `catalog`에 상세 응답을 덮어 그린다(`mergeCatalog`). 검색 쪽이 남는 경우는 넷이다.

- 상세가 오기 전과 실패했을 때: 검색 결과의 사실을 보인다.
- 판본: `mergePublication`이 검색에서 고른 판본을 상세가 바꾸지 못하게 한다.
- 참여자·출연진: 상세가 받지 않은 출처의 검색 쪽 항목과, 상세가 `not_requested`인 출연진을 남긴다.
- 캐시 시간: 상세·구조 요청의 `staleTime`을 검색 결과의 상태 코드로 정한다(`catalogCacheTtl(result.catalog)`).

화면 주소로 바로 들어오거나 새로고침하면 검색 결과 없이 빈 `catalog`로 시작한다. 같은 작품이 들어온 경로에 따라 다르게 보일 수 있다는 뜻이다. 검색 결과 전체(`catalog` 포함)는 화면 이동 기록(`history.state`)에도 저장된다.

### 상세만으로 그려도 되는지

켜진 제공처 넷(TMDB, AniList, IGDB, YES24)에서 검색 결과(영화·TV·애니·게임·도서·만화, 제공처별 최대 4개)마다 상세를 받아, 상세만 쓸 때 빠지는 것을 비교했다.

- 빠지는 영역, 바뀌는 판본, 상세가 `not_requested`인 출연진, 빠지는 참여자 출처가 모두 없었다.
- 상세는 TMDB·AniList·IGDB가 320–790ms, YES24가 35–45ms다. 서버가 제공처 상세를 캐시한다. 카탈로그 화면은 지금도 열 때마다 상세를 받으므로 요청 수는 같다.

코드로 확인한 것:

- **판본 보호가 실제로 쓰이는 경우가 없다.** 서점(YES24·알라딘·카카오·국립중앙도서관)은 판본 ID가 작품 ID와 같다. 그래서 상세가 다른 판본을 줄 수 없다. Open Library 검색 결과는 판본을 담지 않는다(검색 색인에 판본이 없고, 상세가 대표 판본을 고른다). 고른 판본을 상세 요청에 넘기는 일은 필요 없다.
- **상세가 없는 경우:** 카카오의 ISBN 없는 결과와 국립중앙도서관의 제어번호 결과는 상세를 조회할 수 없다(`supports_details`가 ISBN 하나일 때만 참). 지금은 이런 결과의 카탈로그 화면이 검색 사실을 보인다. 하지만 추가하면 서버가 클라이언트 검색 결과를 믿지 않아 사실 없이 저장된다(`fetch_add_detail`). 상세만 쓰면 미리보기도 저장되는 것과 같아진다. 둘 다 개발 환경에서 꺼져 있어 실제 결과로는 보지 못했다.
- **추가는 영향이 없다.** 라이브러리·리스트 추가는 요약 seed만 보내고 서버가 상세를 받는다.

### 카드가 읽는 사실

검색·발견 카드(`getSearchResultSummary`)와 추가 창의 부제(`getMediaByline`)가 읽는 것은 다음뿐이다.

- `publication.edition.statement`(개정·합본 같은 판 표시)과 `volume_label`
- `game.game_type`, `version_title`, `platforms`(앞 3개)
- `contributors.people`의 창작 역할(`creativeRoles`) 이름(앞 3명)

### 구현 계획

- **응답:** 검색·발견 결과와 카탈로그 전용 리스트 항목의 `catalog`를 카드 사실만 담는 `CatalogPreviewOut`으로 바꾼다. 경로는 지금과 같게 둔다(`publication.edition.{statement, volume_label}`, `game.{game_type, version_title, platforms}`, `contributors.people.items[].{person.name, roles}` 창작 역할 3명). 그래서 카드 코드는 그대로 둔다. 계약 표식에 `preview-1`을 더한다. 카탈로그 상세(`CatalogDetailOut`)와 작품 응답(`MediaItemOut`)은 그대로다.
- **카탈로그 화면:** 상세가 있으면 상세의 `catalog`만 쓴다. 상세가 오기 전이거나 실패했을 때는 미리보기 사실로 그린다. `mergeCatalog`·`mergePublication`·`mergeContributors`·`mergeCollection`·`replaceDomain`을 없앤다. 책의 `total`은 상세에서 계산한다.
- **캐시 시간:** 상세 요청의 `staleTime`은 받은 상세의 상태 코드로 정한다. 라이브러리 작품 조회가 이미 이렇게 한다. 구조 요청은 상세가 오면 그 값을 쓴다.
- **예상 크기:** 원본 / gzip 기준이다.
  - 전체 검색 "dune": 146.0KB / 25.8KB → 약 50KB / 11KB
  - 애니 "frieren": 46.7KB / 7.0KB → 4.8KB / 1.6KB
  - 발견 도서: 173.4KB / 41.0KB → 38.4KB / 6.0KB
  - 화면 이동 기록에 저장되는 검색 결과도 같이 준다.
- **바뀌는 동작:** 검색에서 연 카탈로그 화면의 개요·장르·참여자·출연진이 상세가 올 때까지(TMDB·AniList·IGDB 0.3–0.8초) 비어 있다. 주소로 열 때와 라이브러리 상세는 지금도 이렇다. 검색에서 열든 주소로 열든 같은 사실을 보인다.
- **확인:**
  - 제공처별 카탈로그 화면(TMDB 영화·TV 시즌, AniList 애니·만화, IGDB 게임, YES24 도서): 상세가 오기 전·후와 실패했을 때
  - 검색·발견 카드 부제와 카탈로그 전용 리스트 항목
  - 응답 크기

## 8b-4 구현 상태

2026-10-06에 구현해 PR #102로 병합했다. 계약 표식에 `preview-1`을 더했다. 계획에서 바꾼 것은 다음과 같다.

- **미리보기 모양:** 계획은 `catalog`의 경로를 그대로 두는 것이었다. 구현에서는 평평한 `preview: {edition, volume, game_type, version_title, platforms, creators}` 하나로 했다.
  - 같은 경로를 두려면 스키마 여덟 개가 필요했다.
  - 이 필드를 읽는 곳이 검색 카드와 추가 창의 부제(`getMediaByline`)뿐이라, 그 두 함수만 바꾸면 됐다.
  - 이름을 `catalog`로 두면 상세의 `catalog`와 같은 것처럼 보인다.
- **창작자:** 창작자는 서버의 `is_creative`로 고른다(라이브러리 창작자 필터와 같은 기준). 화면만 쓰던 `creativeRoles`는 책 상세 행이 쓰는 `detailMetadata`로 옮겼다. 역할 없이 이름만 온 사람도 이제 부제에 나온다. 번역가는 전처럼 빠진다.
- **상세의 미리보기:** 카탈로그 상세도 같은 `preview`를 준다. 주소·연관 작품·인물 출연작에서 연 작품은 검색 결과가 없어 미리보기가 비어 있다. 추가 창 부제는 미리보기로 만드는데, 전에는 상세를 합친 `catalog`에서 읽었다. 그래서 상세의 미리보기를 쓴다. 창작자 기준은 서버 한 곳(`catalog_preview`)에 둔다.
- **화면 이동 기록:** 미리보기 전에 저장된 검색 결과는 옛 `catalog`를 버리고 빈 미리보기로 연다. 그 화면은 상세를 받아 그린다.
- **상세가 오기 전:** 카탈로그 화면은 상세가 오기 전에 원래 골격만 보였다. 그래서 검색 사실이 먼저 보이던 순간이 없었고, 상세만 써도 이 부분은 바뀌지 않는다. 상세가 실패하면 제목·연도·제공처와 오류 안내만 보인다.

검증:

- 격리 PostgreSQL에서 백엔드 650개, 프론트 192개(합치기 테스트 7개 삭제), 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB에서 develop과 이 브랜치의 응답을 쟀다(원본 / gzip).

  | 요청 | develop | 이 브랜치 |
  | --- | --- | --- |
  | 전체 "dune" | 184.5KB / 27.6KB | 58.7KB / 11.0KB |
  | 영화 "dune" | 38.2KB / 7.4KB | 15.8KB / 3.7KB |
  | 애니 "frieren" | 48.5KB / 6.1KB | 5.2KB / 1.3KB |
  | 게임 "zelda" | 26.8KB / 2.8KB | 14.5KB / 2.4KB |
  | 도서 "채식주의자" | 61.9KB / 9.8KB | 13.9KB / 2.3KB |
  | 만화 "원피스" | 50.7KB / 7.1KB | 15.0KB / 2.2KB |
  | 발견 애니 | 133.1KB / 25.2KB | 50.3KB / 9.1KB |
  | 발견 도서 | 262.1KB / 47.8KB | gzip 5.8KB(브라우저에서 잼) |

- 개발 DB 사본에 띄워 리뷰 계정으로 확인했다.
  - 검색 카드 부제: AniList 원제, YES24 저자(번역가 제외), IGDB 유형·플랫폼
  - 카탈로그 화면: AniList 애니(개요·장르·캐릭터·작품 정보), YES24 도서(저자·번역·출판사·ISBN·쪽수·제본), IGDB 게임(플레이타임·플랫폼·개발사·연관 작품), TMDB TV 시즌(개요·출연진)
  - 카탈로그 전용 리스트 항목: 미리보기만 받고, 열면 카탈로그 화면이 상세로 그려진다.
  - 없는 작품 ID: 제목·연도·제공처와 오류 안내만 보인다.
- 카카오의 ISBN 없는 결과와 국립중앙도서관의 제어번호 결과는 개발 환경에서 꺼져 있어 화면으로는 보지 못했다.

## 8c 사전 조사 결과

2026-10-06, develop `b34c595`(8b-4 PR #102 병합 후) 기준이다. 개발 DB(기록 93건)에서 쟀다.

### 지금 상태

| 응답 | 크기(원본 / gzip) | 시간·쿼리 | 모양 |
| --- | --- | --- | --- |
| 타임라인 `GET /timeline` | 활동 380건 204.4KB / 13.8KB | 57ms, 6개(작품 JSON 안 읽음) | 활동마다 기록 ID·작품 ID·제목·유형·분류·포스터·회차·시즌·진행 단위가 평평하게 붙는다. 작품 73개가 평균 다섯 번씩 반복된다. 많은 필드는 분류 31KB, 포스터 24KB, 시각 16KB, 제목 15KB 순이다 |
| 캘린더 `GET /calendar`(70일) | 일정 26건 11.3KB / 1.1KB | 25ms, 5개(작품 JSON 1번) | 일정마다 기록 ID·작품 ID·슬러그·제목·유형·기록 상태·포스터·`source`(일정을 준 제공처)가 평평하다. 계약 표식을 확인하지 않는다(`django_auth`) |
| 작품 활동 이력 `GET /items/{id}/events` | | | `payload`가 저장된 원본 그대로다(메모 본문, `field`·`source`·`requested_delta` 포함) |
| 통계 활동 `GET /stats/activity` | 13.5KB | 14ms, 4개 | 날짜별 개수뿐이라 작품 모양과 관계없다 |

- **AF07:** 타임라인은 활동 `payload`를 화면용으로 바꾼다. 메모 변경은 본문 대신 있음/없음, 기록 생성은 빈 값이다. 작품 활동 이력은 원본을 그대로 준다. 그런데 프론트는 둘을 같은 타입(`TrackingEvent["payload"]`)으로 읽는다. 화면이 읽는 것은 둘 다 `from`·`to`뿐이다. 메모 본문, `field`, `source`, 증감 값은 어느 화면도 쓰지 않는다. 타임라인의 `episode_number`는 회차 시청에서는 본 회차지만, 진행 변경에서는 진행값 `to`를 정수로 바꾼 값이다.
- **상세 열기:** 타임라인과 캘린더는 기록 ID만 준다. 그래서 화면이 라이브러리 목록에서 작품과 시즌을 찾는다(`onOpenDetail(entryId)` → `detailTarget`). 8b-3a에서 미뤄 둔 일이다.
- **일정 `source`:** 일정을 준 제공처 이름이다. 작품 요약의 `source`(작품의 원본)와 이름이 겹친다. ICS 구독은 모델 필드를 직접 읽어 응답 이름과 관계없다.
- **회차 시청 응답:** 8b-3a에서 기록 변경 응답(`EpisodeWatchChangeOut`)으로 바꿨으므로 남은 일이 없다.
- **AF08:** Open Library 주제어는 이미 장르에서 빠졌다(`publication.subjects`, 장르 빈 배열). 응답 장르는 8b에서 장르 필터 이름으로 통일했다. 남은 일은 상태표 대조다.

### 타임라인 작품 정보의 모양

같은 데이터로 두 모양을 만들어 쟀다(원본 / gzip).

| 모양 | 크기 |
| --- | --- |
| 지금(평평) | 186.3KB / 13.5KB |
| 활동마다 `item`(작품 요약 + id·slug·분류) | 248.1KB / 18.9KB |
| 작품 목록 `items`와 활동의 작품 ID | 124.5KB / 14.8KB |

라이브러리 목록 줄(8b-3)은 줄마다 `item`을 둔다. 캐시에서 줄 단위로 바꿔 끼우기 때문이다. 타임라인은 바꿔 끼우는 일 없이 통째로 받는다. 그리고 활동이 작품마다 다섯 번씩 반복된다. 그래서 작품을 한 번만 담는 쪽이 원본으로 3분의 1 작고, gzip으로는 비슷하다. 활동마다 `item`을 두면 gzip이 40% 커진다.

### 구현 계획

- **활동 변경 값(AF07):** 타임라인과 작품 활동 이력이 같은 공개 모양 `change: {from, to} | null`을 쓴다.
  - 메모는 있음/없음(bool)만, 기록 생성은 `null`이다.
  - 원본 `payload`는 DB와 백업에만 남는다.
  - 타입을 둘로 나누는 대신 공개 모양을 하나로 한다. 원본 필드를 읽는 화면이 없기 때문이다.
  - 회차 시청은 `episode: {number, title}`로 따로 둔다. 진행 변경에서 회차 번호를 만드는 일은 화면이 진행 단위로 한다.
- **타임라인:** `{items: [작품 요약 + id·slug·classification·progress_unit], records: [{id, activity_key, kind, occurred_on, occurred_at, item_id, record: {id, playthrough, season_number}, episode, change}]}`
- **캘린더:** 일정 하나에 `item`(작품 요약 + id·slug)과 `record: {id, status}`를 둔다. 일정 수가 적어 사전으로 빼지 않는다. `source`는 `provider`로 바꾼다. 계약 표식을 확인한다(`catalog_auth`).
- **상세 열기:** 타임라인과 캘린더는 응답의 작품(유형·slug)과 시즌으로 상세를 연다. 라이브러리 목록에서 기록을 찾지 않는다.
- **계약 표식:** `activity-1`
- **감사 문서:** AF07·AF08을 닫는다. AF01–AF20 상태표를 최종 대조한다.
- **하지 않는 것:** 타임라인을 나눠 받기(페이지). 활동이 늘수록 응답이 커지지만, 머리의 집계(활동·회차·작품 수)를 어떻게 셀지부터 정해야 하는 기능 변경이라 따로 다룬다.
- **확인:**
  - 타임라인: 회차 묶음, 진행·메모·날짜 문구, 시즌 기록 열기
  - 캘린더: 월·주 보기, 모바일, 일정 열기
  - 작품 상세의 활동 이력과 삭제
  - 응답 크기, E2E

## 8c 구현 상태

2026-10-07에 구현해 PR #104로 병합했다. 계약 표식에 `activity-1`을 더했다. 계획대로 했고, 구현하며 정한 것은 다음과 같다.

- **변경 값 이름:** `change: {before, after}`로 했다. `from`은 Python 예약어라 스키마에 별칭이 필요하다. 그리고 응답이 저장된 `payload`의 이름을 이어 쓸 이유가 없다. 공개 모양을 만드는 함수(`activity_change`)는 `tracking_contract`에 두고, 타임라인과 작품 활동 이력이 함께 쓴다.
- **활동의 기록:** `record: {id, playthrough, season_number, season}`이다. `season`은 기록 응답의 `scope.season`과 같은 `{title, poster_url}`이다. 시즌 기록의 활동은 시즌 포스터를 보이고 그 시즌 상세로 열린다. 작품 활동 이력도 평평한 `entry_id`·`playthrough` 대신 같은 `record`를 준다. 작품별 경로라 겹치던 `media_id`는 뺐다. 두 응답은 같은 함수(`activity_record`)로 만든다.
- **백업 복원:** 응답의 변경 값은 단순한 값(숫자·문자열·참거짓·없음)만 받는다. 기록 저장은 원래 그렇게 저장하지만, 백업 복원은 활동 내용이 객체인지만 봐서 구조가 담긴 값이 들어올 수 있었다. 그러면 타임라인과 활동 이력이 500으로 실패한다. 복원 검증에서 기록 생성 외의 활동이 구조가 담긴 값을 가지면 거부한다. 개발·운영 DB의 활동은 모두 단순한 값이었다.
- **작품 목록의 분류:** 분류는 작품 단위라 작품의 어느 기록에서 읽어도 같다.
- **옛 일정 경로 제거:** `GET /calendar`와 `POST /calendar/refresh`는 `/release-events`, `/release-schedules/refresh`의 옛 별칭이었다. 화면도 쓰지 않아 모양을 바꾸며 지웠다. 8a처럼 404다. 구독 주소와 ICS 내보내기는 그대로다.
- **계약 표식 확인:** 일정(`/release-events`)과 작품 활동 이력(`/items/{id}/events`)도 계약 표식을 확인한다(`catalog_auth`). 옛 탭은 409와 새로고침 안내를 받는다.
- **활동 이력 조회:** 응답이 메모를 주지 않으므로 기록의 메모도 읽지 않는다. 타임라인과 같다.
- **일정 조회:** 일정 후보를 읽을 때 작품 JSON을 읽지 않는다(`defer("media__metadata")`). 일정 응답과 ICS 모두 작품 JSON을 쓰지 않는다.
- **저장된 작품의 요약과 제목:** 라이브러리 목록 줄·리스트 항목·타임라인·캘린더가 각자 같은 작품 요약을 만들었다. TMDB 제목 규칙(원제를 반복한 제목 정리)도 작품 응답·공유 리스트까지 여섯 곳에 따로 있었다. 그래서 캘린더와 카탈로그 전용 리스트 항목은 규칙을 빠뜨렸다. `stored_item_summary`·`display_title` 하나씩으로 모았다. 9b에서 제목을 저장할 때 정리하면 `display_title`만 고친다.
- **E2E:** 저장이 바꾼 필드를 활동의 `payload.field`로 확인하던 것을 활동 종류(`score_changed`)로 확인한다.

검증:

- 격리 PostgreSQL에서 백엔드 652개, 프론트 194개(타임라인 화면·활동 문구 테스트 추가), 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB에서 쟀다(원본 / gzip).

  | 응답 | 이전 | 이후 |
  | --- | --- | --- |
  | 타임라인(활동 380건, 작품 73개) | 204.4KB / 13.8KB | 151.7KB / 15.0KB |
  | 일정 70일(26건) | 11.3KB / 1.1KB, 작품 JSON 1번 | 16.1KB / 1.5KB, 작품 JSON 0번 |

  일정은 작품 요약(원제·원본 주소·출처)이 붙어 커졌다. 쿼리 수는 그대로다(타임라인 6개, 일정 5개, ICS 2개).
- 개발 DB 사본에 띄워 리뷰 계정으로 확인했다.
  - 타임라인: 월 머리 집계, 기록 생성·별점·진행·메모 문구가 보인다. 브레이킹 배드 시즌 1 기록의 활동은 시즌 포스터를 보이고, 누르면 `/tv/브레이킹-배드/season/1`로 열린다.
  - 작품 활동 이력: 같은 문구를 보이고, 응답에 메모 본문이 없다.
  - 캘린더: 사본에 넣은 일정이 월간과 목록에 보이고, 누르면 작품 상세로 열린다. 계약 표식 없는 요청은 409를 받는다.

## 8d 사전 조사 결과

2026-10-07, develop `083d0cc`(8c PR #104 병합 후) 기준이다. 대상은 인물·캐릭터 상세 응답(`GET /characters/detail`, `CharacterDetailOut`·`PersonDetailOut`)이다. 1번(PR #80)에서 정리한 뒤 8번에서는 손대지 않았다.

### 찾은 것

- **날짜가 문자열이다.** 캐릭터 생일과 인물 생년월일·사망일을 서버가 모양이 다른 문자열로 만든다(`2001-05-03`, `2001-05`, `2001`, 캐릭터의 연도 없는 `05-03`). 화면은 정규식 네 개로 다시 뜯어 "2001년 5월 3일"처럼 쓴다(`formatPartialDate`). 출판·구조 날짜는 3번과 8b에서 `{value, precision}` 날짜 객체로 바꿨는데 인물만 남았다(S06과 같은 패턴).
- **나이 정리가 두 곳이다.** AniList 나이 끝의 `-`를 서버(`_anilist_age`)와 화면(`formatAge`)이 둘 다 지운다.
- **TMDB 나이가 30일까지 묵는다.** TMDB 인물 나이는 서버가 조회한 날 기준으로 계산해 상세 캐시(30일)에 함께 저장한다. 그래서 생일이 지나도 최대 30일 동안 한 살 적게 보인다. 같은 `age` 필드가 AniList에서는 제공처 원문(예: "17-18", "Teens"), TMDB에서는 서버 계산값이라 뜻도 다르다.
- **`provider_key`가 겹친다.** `ref.provider`와 같은 값이고 화면이 쓰지 않는다. 맨 위 `entity_type`도 `ref` 안에 같은 값이 있지만, 캐릭터·인물 응답을 가르는 기준이라 둔다.

### 날짜를 담는 방법

| 방법 | 장점 | 단점 |
| --- | --- | --- |
| 기존 날짜 객체에 `month_day` 정밀도 추가 | 모든 날짜가 한 모양. 화면도 날짜 표시 함수 하나 | 날짜 객체 이름이 `PublicationDate`라 생일에 쓰면 이름과 뜻이 어긋난다 |
| 생일 전용 `{year, month, day}` | 연도 없는 날을 그대로 담는다 | 날짜 모양이 둘이 된다 |

앞의 방법을 쓴다. 연도 없는 생일은 ISO 표기(`--05-03`)로 담고, 화면은 사용자 날짜 형식에서 연도만 뺀다(타임라인 날짜 머리와 같은 규칙). 날짜 객체가 출판·영상·게임·생일 날짜를 모두 담게 되므로 이름을 `PartialDate`로 바꾼다. 응답 모양은 그대로이고, 스키마 이름과 생성 타입·화면 타입 이름이 바뀐다(백엔드 3개, 화면 6개 파일, 약 50곳).

### 구현 계획

- **응답:**
  - `birth_date`·`death_date`를 날짜 객체로 바꾼다. AniList는 연·월·일 조합대로, TMDB는 `day`로 담는다.
  - TMDB 인물의 `age`를 뺀다. 화면이 생년월일·사망일로 오늘 기준 나이를 계산한다.
  - AniList 캐릭터의 `age`는 제공처 원문 그대로 두고, 끝의 `-` 정리는 서버 한 곳에서만 한다.
  - `provider_key`를 뺀다.
  - 상세 캐시 키 `v9`를 `v10`으로 올려 옛 모양 캐시를 읽지 않는다.
- **화면:**
  - `formatPartialDate` 정규식을 지우고 날짜 표시 함수(`formatPublicationDate` → `formatPartialDate`로 이름 정리)를 쓴다. 생일도 다른 날짜처럼 사용자 날짜 형식을 따르므로 "2001년 5월 3일" 대신 설정한 형식으로 보인다.
  - 나이는 캐릭터는 원문에 "세"만 붙이고, 인물은 날짜로 계산한다.
- **계약 표식:** `people-1`
- **확인:** AniList 캐릭터(연도 없는 생일, 나이 범위), TMDB 인물(생존·사망), 생성 타입·OpenAPI 대조, 브라우저의 캐릭터·인물 창

## 8d 구현 상태

2026-10-07에 `refactor/people-details`에서 구현했다. 계약 표식에 `people-1`을 더했다. 계획대로 했고, 정한 것은 다음과 같다.

- **날짜 객체:** `PublicationDate`를 `PartialDate`로 바꾸고 `month_day` 정밀도(`--MM-DD`)를 더했다. 2월 29일 생일도 날짜로 받도록 윤년으로 검증한다. 화면의 표시 함수도 `formatPartialDate`로 이름을 맞췄다. 연도 없는 날을 날짜 형식대로 쓰는 규칙(`formatMonthDay`)은 타임라인 날짜 머리와 함께 쓴다. 날짜와 공개 상태(`ReleaseStatus`·`ReleaseCode`)는 영상·게임·출판·인물이 함께 쓰므로 출판 타입 파일에서 제공처 공용 타입 모듈(`apps/providers/types.py`)로 옮겼다.
- **제공처 날짜:** AniList의 연·월·일 조합과 TMDB의 날짜를 서버에서 날짜 객체로 바꾼다. 달력에 없는 날(예: 2월 30일)은 문자열로 남기지 않고 뺀다.
- **나이:** TMDB 인물의 `age`를 응답에서 빼고, 화면이 생년월일·사망일로 읽는 날 기준 나이를 센다(`personAge`). 상세 캐시(30일) 때문에 생일이 지나도 나이가 늦게 바뀌던 문제가 없어진다. AniList 캐릭터 `age`는 제공처 표현 그대로이고, 끝의 `-` 정리는 서버에서만 한다(`characterAge`는 숫자에 "세"만 붙인다).
- **생일 표시:** "2001년 5월 3일" 고정 대신 다른 날짜처럼 설정한 날짜 형식을 따른다. 연도 없는 생일은 같은 형식에서 연도만 뺀다(`05-03`, `03/05`).
- **작품 정보 칸의 날짜:** 확인해 보니 작품 상세의 정보 칸(출간일, 방영 시작·종료일, 출시일)만 설정을 받지 않아 날짜를 원래 값 그대로 보였다. 날짜 표시 함수가 설정을 반드시 받게 하고, 정보 칸 함수(`getDetailRows`)와 카탈로그 상세 모델에 설정을 넘겼다. 이제 모든 부분 날짜가 설정한 형식을 따른다. 일이 없는 연도·연월은 그대로 쓴다.
- **기타:** `provider_key`를 뺐다. 상세 캐시 키를 `v10`으로 올렸다.

검증:

- 격리 PostgreSQL에서 백엔드 653개, 프론트 196개(나이·연도 없는 날 표시 테스트 추가), 격리 스택 브라우저 E2E 29개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사도 통과했다.
- 개발 DB 사본에 띄워 리뷰 계정으로 확인했다.
  - AniList 캐릭터: 프리렌 "1000+", 카구야 "17세"·"2003-01-01", 연도 없는 생일 "03-03"
  - TMDB 인물: 브레이킹 배드 출연진의 나이가 2026-10-07 기준으로 맞게 계산된다(브라이언 크랜스턴 1956-03-07 → 70세).
  - 응답에 `provider_key`가 없다.
