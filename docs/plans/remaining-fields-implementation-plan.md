# 남은 작품 필드와 종류별 응답 구현 계획

작성일: 2026-10-04. 기준 커밋: develop `911b185`(5번 v0.14.0 릴리즈 후). 상태: 7a PR #91 병합, 7b 구현·검증 완료(PR 전). 6번과 함께 릴리즈한다. 갱신 규칙표 초안은 [조사 결과](#제공처별-갱신-규칙표-초안)에 있다.

[작품 데이터 계약 구현 계획](catalog-contract-implementation-plan.md)의 투두 7번을 다룬다. 1–5번에서 옮기지 않은 작품 필드를 저장 계약으로 전환하고, 라이브러리 상세·카탈로그 상세·검색·리스트 응답을 작품 종류별로 나눈다. 조사 항목은 [API 필드 의미 조사](api-field-semantics-audit.md)의 AF17(남은 필드의 누락·비움), AF18(공개 metadata 계약과 raw 노출), AF08의 장르 이동과 아래에서 새로 확인한 상태·형식·날짜의 의미 혼용이다. [기술 부채](technical-debt-audit.md)의 D06(빈 metadata·병합 필드 목록)과 D07의 남은 부분(정상 조회의 원본 재해석)도 여기서 끝낸다. 1–5번의 원칙(서버 원본만 신뢰, 도메인별 버전, 오프라인 backfill, 백업 v1/v2 복원, 계약 표식 409)을 그대로 따른다.

## 요약

- 정상 조회가 아직 저장된 raw를 매번 다시 정규화한다([media_summary.py](../../backend/apps/media/media_summary.py)의 `normalized_metadata`). 그 결과인 평평한 dict 하나를 모든 종류가 같이 써서, 게임에도 방영 분기·원작·화수가, 도서에도 형식·방영 상태가 빈 값으로 온다. 라이브러리 상세의 최상위 필드는 54개다.
- 같은 사실이 응답마다 다른 경로에 있다. 라이브러리 상세는 최상위(`item.genres`), 검색·카탈로그 상세·리스트 항목은 `metadata` 아래(`result.metadata.genres`)다.
- 남은 필드에도 의미 혼용이 있다. TMDB 방영 중 작품에 "방영 종료일"이 표시되는 오류도 있다.
- 제안: 공통 도메인 `catalog.overview`를 추가하고 `screen`·`game`·`publication`을 확장한다. 정상 조회는 저장된 catalog만 읽고, 네 응답이 같은 `catalog`를 쓴다. raw는 응답과 추가 요청에서 뺀다. PR은 **7a 저장·조회 전환**과 **7b 응답·화면 전환**으로 나눈다.

## 현재 문제

| 필드 | 섞인 의미 | 근거 |
| --- | --- | --- |
| `media_status` | AniList 상태 코드 / TMDB 자유 문구(`Returning Series`) / IGDB 게임 상태 / AniList 만화 연재 상태. 백엔드와 프론트가 각자 대문자로 바꿔 비교한다 | [serializers.py](../../backend/apps/media/serializers.py)의 `_has_broadcast_schedule_status`, `media_summary.py`의 `RELEASE_STATUS_GROUPS`, [cache.ts](../../frontend/src/lib/cache.ts)의 `mediaClientCacheTtl` |
| `media_format` | AniList 형식 코드 / TMDB `MOVIE`·`TV` 상수(작품 유형과 중복) / IGDB 게임 종류 | [normalization.py](../../backend/apps/providers/normalization.py)의 TMDB 분기, [searchResultSummary.ts](../../frontend/src/features/library/searchResultSummary.ts) |
| `end_date` | AniList 종료일 / TMDB `last_air_date`(마지막으로 방영된 회차의 날짜). 방영 중인 TMDB TV도 "방영 종료일" 행에 값이 나온다 | `normalization.py`, [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts) |
| `release_date` | 애니 시작일 / TMDB 개봉·첫 방영일 / IGDB 출시일 문자열 / 도서는 `catalog.publication` 복사본. 정밀도가 없다 | `normalization.py`, `publication_projection` |
| `season`, `season_year` | AniList 방영 분기. 같은 응답의 TV 시즌(`season_number`, `season_title`)과 이름이 겹친다 | [api_schemas.py](../../backend/apps/media/api_schemas.py)의 `LibraryItemOut` |
| `score_scale` | 사용자 `score` 옆에 있지만 제공처 평균 점수의 척도다(AniList·IGDB 100, 나머지 10) | `normalization.py` |
| `source` | AniList 원작 매체 코드. 이름만으로 뜻을 알 수 없다 | `normalization.py` |
| `progress_unit`, `library_category`, `classification_basis` | 기록·분류 값이 작품 metadata 안에 있다 | `api_schemas.py`의 `CatalogMetadataOut` |

## 계약 초안

```text
catalog
  overview        새 도메인 overview=1, 모든 종류
    received
    description       str | null
    genres            list[str]
    rating            {value, scale: 10 | 100} | null
    source_material   AniList source 코드 | null
    backdrop_url      str | null       응답은 기존 최상위 이미지 필드로 proxy
  screen          screen=2, movie·tv·anime
    runtime, original_language          5번 그대로
    format            AniList 형식 코드 | null    TMDB는 null
    status            {code, source_text} | null
    broadcast_season  {quarter: WINTER|SPRING|SUMMER|FALL, year} | null
    episode_count     int | null
    released_at       Date | null      개봉일·첫 방영일
    ended_at          Date | null      끝난 작품만
  game            game=2
    platforms, version_title, time_to_beat   5번 그대로
    game_type         IGDB game_type 값 | null
    status            IGDB game_status 값 | null
    released_at       Date | null
  publication     publication=2, manga·book
    기존 필드
    status            {code, source_text} | null   AniList 연재 상태
    work_format       AniList MANGA | NOVEL | ONE_SHOT | null
Date = {value, precision: year|month|day|text, basis}   출판 날짜 타입을 공용으로 옮긴다
```

- 영상·연재 상태의 `code`는 요약 컬럼 `release_status`와 스마트 리스트가 이미 쓰는 `ongoing | finished | upcoming | cancelled | hiatus`다. 대응은 기존 `RELEASE_STATUS_GROUPS`를 옮겨 쓴다. 대응하지 않는 원문은 `code=null`로 두고 `source_text`에 보존한다.
- IGDB `game_type`·`game_status`는 IGDB 자체 값(`Main Game` 등)을 그대로 저장한다. 우리가 붙인 표시 문구가 아니라 제공처의 어휘이므로 별도 코드로 바꾸지 않는다. 번역은 프론트가 한다.
- 도서의 `release_date`·`end_date` 복사본과 TMDB 형식 상수는 저장하지 않는다. 출판 날짜는 `publication`에서, 작품 유형은 식별에서 읽는다.
- `received`와 키 생략·빈 값·실패의 구분은 5번 `screen`·`game`의 규칙을 따른다.

## 응답

| 응답 | 바뀌는 점 |
| --- | --- |
| 라이브러리 상세 | 최상위의 `description`, `genres`, `media_format`, `media_status`, `source`, `average_score`, `score_scale`, `season`, `season_year`, `release_date`, `end_date`, `episode_count`를 제거한다. 남는 최상위는 기록, 작품 식별·이미지, `duration_minutes`(목록·통계용 요약), `next_release`, `progress_unit`, `classification`, `tracking_scope`, `catalog`다 |
| 검색·카탈로그 상세·리스트 항목 | `metadata`와 `raw`를 제거하고 `catalog`, `backdrop_url`, `progress_unit`, 분류를 둔다. 같은 사실을 어느 응답에서든 같은 경로로 읽는다 |
| 라이브러리 목록 요약 | `media_status`를 `release_status` 코드로 바꾼다. `release_date`는 화면이 읽지 않아 뺀다(7b에서 변경) |
| 작품 추가 요청 | raw를 보내지 않는다. 서버가 작품 ID로 상세·캐시를 조회해 채운다. 1·2번 credits·원제 추가 경로를 모든 필드로 넓히는 것이다. 조회가 실패하면 제목·식별 seed로 저장하고 보강 대기로 둔다 |

종류에 해당하지 않는 도메인은 null이다. 화면은 도메인이 있는지로 행을 고르고 `media_type`이나 제공처로 같은 필드의 뜻을 바꿔 읽지 않는다. TMDB의 "형식" 행은 작품 유형과 같은 정보라 표시하지 않는다. 날짜는 정밀도대로 표시한다.

## 결정한 사항

1. **TMDB `last_air_date`:** 상태 코드가 `finished`·`cancelled`일 때만 `ended_at`으로 저장한다. 방영 중이면 null이다. 다음 일정은 `next_release`가 맡고, 마지막으로 방영된 회차의 날짜를 쓰는 화면은 없다.
2. **목록 요약:** 상세와 같은 상태 코드를 쓴다. 요약 컬럼 `release_status`가 이미 있으므로 새 컬럼 없이 응답 타입만 맞춘다. 화면이 읽지 않는 `release_date`는 응답에서 뺀다. 캐시 만료(`cache.ts`)와 방영 일정 판단(`serializers.py`)은 코드로 읽는다.
3. **스마트 리스트:** 조건 이름과 저장된 값을 바꾸지 않는다. 요약 컬럼과 facet은 저장된 catalog에서 다시 계산하며 이전 값과 같아야 한다. TMDB의 `media_format` 컬럼은 사라진 상수 대신 작품 유형(movie → `MOVIE`, tv → `TV`)에서 계산한다. 그래야 "애니 + 극장판" 같은 기존 규칙이 TMDB 애니 영화를 계속 포함한다. IGDB는 값을 그대로 쓰므로 규칙 이행이 필요 없다.

## 범위

- **저장:** 제공처별 변환·갱신 규칙표(AniList, TMDB, IGDB, 도서 제공처, 옛 Naver·jikan·수동 작품)를 확정하고 overview·screen·game·publication 변환 함수를 둔다.
- **조회:** `normalized_metadata`·`metadata_from_media`가 저장된 catalog만 읽는다. `normalize_metadata`는 어댑터 변환·backfill·백업 변환에만 남긴다. 바꿀 소비처는 직렬화, 요약 컬럼·facet, 진행 총량([tracking_totals.py](../../backend/apps/media/tracking_totals.py)), 리스트 항목([lists.py](../../backend/apps/media/api_routes/lists.py)), 상세 갱신 주기다.
- **이행:** 데이터 마이그레이션과 기본 dry-run `backfill` 명령. 계약 버전이 없는 옛 작품(jikan·수동)은 normalized 값을 `basis=legacy`로 옮긴다. backfill은 요약 컬럼·facet이 이전과 같은지 대조하고, 다른 작품은 결정 1(TMDB 종료일)처럼 의도한 차이인지 보고한다.
- **백업:** 최상위 version 2를 유지하고 새 도메인 버전을 추가한다. 이전 v1·v2 파일은 같은 변환으로 복원한다.
- **프론트:** `MediaMetadata`를 종류별 타입으로 나누고 생성 타입으로 연결한다. 빈 metadata 두 벌([routing.ts](../../frontend/src/app/routing.ts)의 `emptyMetadata`, [mediaDefinitions.ts](../../frontend/src/lib/mediaDefinitions.ts)의 `emptyMediaMetadata`)과 `mergeMediaMetadata`의 수동 필드 목록을 없앤다(D06). 상세 행, 검색 요약, 시즌 개요([seasonOverview.ts](../../frontend/src/features/detail/seasonOverview.ts)), 캐시 만료를 새 계약으로 바꾼다.
- **계약 표식:** 공개 요청 표식을 올린다. 구 화면의 요청은 409 `contract_mismatch`로 거부한다.

범위 밖: 구조(시즌 목록) 응답의 날짜·상태 문자열은 8번 최종 대조에서 확인한다. 출판 외 `formatLooseDate`의 표시 오류는 별도 작은 수정이다. 새로운 정보 수집은 하지 않는다.

## PR 구성

| PR | 범위 | 확인 방법 |
| --- | --- | --- |
| 7a 저장·조회 전환 | 도메인 계약, 변환, 이행, 백업, 정상 조회 전환. 공개 응답 모양은 유지한다 | 같은 작품의 API 응답과 요약 컬럼·facet이 전환 전후 같다. 결정 1의 차이만 허용한다 |
| 7b 응답·화면 전환 | 종류별 응답, raw 제거, 추가 요청, 프론트 타입·화면, D06, 계약 표식 | OpenAPI·생성 타입 대조, 상세·검색·리스트 화면과 추가 경로의 브라우저 검증 |

7a에서 응답 모양을 유지하면 저장 전환의 회귀를 응답 비교만으로 잡을 수 있다. 7b는 저장을 건드리지 않는다.

## 7a 구현 상태

2026-10-05에 `refactor/catalog-remaining-fields`에서 저장·조회 전환을 구현했다. 계약은 위 초안을 따르고, 구현하며 정한 것은 다음과 같다.

- **도메인 버전:** `screen=2`, `game=2`, `overview=1`, `publication=2`. 계약 버전 검사는 이전 버전(`screen=1` 등)도 읽고, 다음에 그 도메인을 쓸 때 올린다. v1이 가진 필드는 받았는지 여부까지 그대로 둔다. 서버가 확인한 값이고, 추가만 한 작품의 raw는 검색 결과일 수 있기 때문이다. 새 필드만 저장된 raw, 없으면 옛 normalized 값에서 채운다. 처음 이행하는 영역은 raw가 필드 단위로 우선한다.
- **저장할 때 이행:** `MediaItem.save()`가 이행되지 않은 메타데이터를 이 계약으로 바꾼다. 시드·관리자 수정·옛 경로로 저장해도 모든 작품이 현재 버전이므로, 조회는 raw를 다시 해석하지 않는다. 예외는 분류(`library_category`)로, TMDB 장르 16처럼 raw를 읽는 기존 규칙을 유지한다.
- **평평한 필드 투영:** 7b까지 응답 모양을 유지하려고 `normalized_metadata`가 저장된 사실에서 기존 필드를 만든다. 받은 필드만 덮어쓰고, 받지 않은 필드는 옛 normalized 값을 쓴다. 이행이 끝난 작품은 그 값이 비어 있어 결과가 같다. TMDB `media_format`은 작품 유형(`MOVIE`/`TV`)으로 둔다.
- **쓰는 쪽:** 상세 갱신과 작품 추가는 이 계약과 출판 계약이 맡은 필드를 normalized에 다시 쓰지 않는다. AniList 만화의 상태·형식은 출판 계약이 맡으므로, 이행할 때는 출판 이행이 먼저 읽도록 `screen`·`game` 이행이 지우지 않는다. 비도서 출시 연도와 배경 이미지(이미지 프록시·상세 갱신·artwork·추가 경로가 같은 함수) 판단도 저장된 사실에서 읽는다.
- **추가할 때 조회 실패:** 클라이언트 검색 결과는 근거로 쓰지 않으므로, 서버 상세 조회가 실패한 새 작품은 설명·장르·상태 등이 빈 채로 저장되고 worker가 다시 받는다. ISBN 없는 Kakao·국립중앙도서관 도서는 다시 받을 수 없어(6번) 검색 결과의 소개를 영구히 갖지 않는다. 출판 정보와 같은 의도된 손실이다. 이미 저장된 작품은 `0044`가 저장된 원본에서 옮기므로 잃지 않는다.
- **장르:** AniList 장르는 제공처 이름 그대로 저장하고, 기존 한국어 표시와 필터 값은 투영할 때 붙인다.
- **상태:** 요약 컬럼 `release_status`는 상태 코드에서 읽는다. 상세 갱신 주기와 방영 일정 판단은 7a에서 결과가 같도록 상태 원문을 쓰고, 평평한 필드를 없애는 7b에서 코드로 바꾼다. 갱신 주기는 작품 출시·종료일이 연도·연월만 있으면 그 기간의 마지막 날로 본다(IGDB가 연도 출시를 그렇게 적는다). 회차 날짜로 정하는 구조 캐시 기간은 바꾸지 않는다.
- **IGDB:** 상세 요청에 `release_dates.date`·`date_format`·`human`을 추가하고, 비어 있으면 생략되는 필드를 빈 값으로 채운다. 상세 캐시 키는 v7이다. 이미 저장된 연도 출시 게임은 원본에 정밀도가 없어 일 단위로 남고, 다음 갱신 때 고쳐진다(출시 예정 게임은 6시간마다 갱신). 범위를 벗어난 타임스탬프는 그 필드만 건너뛴다.
- **배경 이미지:** `overview.backdrop_url`은 빈 값을 저장하지 않지만, 응답에서는 이미지 프록시가 잘못된 주소를 빈 문자열로 바꿀 수 있어 출연진 이미지와 같은 `str | None`이다.
- **이행:** `0044_remaining_fields`가 기존 작품을 바꾸고 요약 컬럼·facet을 다시 계산한다. 되돌리면 `screen`·`game`·`publication`은 v1 필드만 남기고 `overview`를 지우며, 나머지 필드를 옛 normalized로 돌린다. 연재 상태·형식만 담으려고 새로 만든 출판 정보는 null로 돌아간다. 현재 버전으로 저장된 값에 필드가 빠져 있으면 검증에서 거부한다. `backfill_screen_game`과 `backfill_publication`이 이 계약까지 확인한다.

검증:
- 격리 PostgreSQL에서 백엔드 전체 634개, 프론트 183개, 격리 스택 브라우저 E2E 29개가 통과했다. 리뷰 세 차례(PR #91 리뷰 세션, 외부 리뷰)의 지적을 수정 커밋으로 반영했다. 응답에 설명·장르 키가 없으면 유지하고, 형식이 틀린 장르는 그 필드만 건너뛴다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사·프로덕션 빌드도 통과했다.
- 로컬 DB 사본에 `0044`를 적용해 대조 기준과 비교했다. 요약 컬럼·facet·라이브러리 목록은 같았다. 상세 응답의 기존 필드는 방영 중 TMDB TV의 종료일(12건)과 평가 없는 TMDB 영화 평점 0(1건)만 바뀌었다. 나머지 차이는 `catalog`에 추가된 필드다.
- 되돌렸다가 다시 적용한 결과는 바이트 단위로 같았고, 이후 백필 dry-run은 모두 `current`다.

## 7b 구현 상태

2026-10-05에 `refactor/catalog-kind-responses`에서 응답·화면 전환을 구현했다. 위 응답 표를 따르고, 구현하며 정한 것은 다음과 같다.

- **응답:** 검색·카탈로그 상세·리스트 항목은 `metadata`·`raw` 대신 `catalog`, `backdrop_url`, `progress_unit`과 분류를 둔다. 라이브러리 상세는 평평한 작품 필드 12개를 없앴다. 최상위 `backdrop_url`은 화면에 보일 이미지(라이브러리는 사용자 이미지가 우선)이고, 제공처 사실은 `catalog.overview.backdrop_url`에 있다.
- **상태 코드를 읽는 요약:** 목록 요약과 라이브러리 상세가 같은 `release_status`를 둔다. 추가·기록 변경의 상세 응답이 목록 캐시에 요약 대신 들어가기 때문이다(`duration_minutes`와 같은 이유).
- **추가 요청:** `raw`를 받지 않는다. 클라이언트는 식별자와 제목·이미지 seed만 보내고(`additionSeed`), 새 작품의 원본은 서버가 조회한 상세다. 큰 출연 원본을 덜어 내던 프론트 처리와 서버의 raw 크기 검사도 없앴다.
- **분류 문맥:** 검색 탭·URL·Open Library 판본 이동이 정한 카테고리는 프론트 전용 `context_category`에 둔다. 서버의 자동 분류 `library_category`와 섞지 않는다. 추가 창은 두 값이 다를 때 문맥 카테고리를 사용자 지정으로 보낸다. 지금까지는 `metadata.library_category`가 자동 분류를 따로 들고 있었다.
- **갱신 주기·방영 일정·캐시:** 서버의 상세 갱신 주기와 방영 일정 판단, 프론트 캐시 기간이 상태 코드를 읽는다. TMDB의 `In Production`·`Post Production`·`Rumored`는 코드가 `upcoming`이다. 그래서 방영 예정과 같은 주기·일정 판단을 받는다. 이전에는 `In Production`이 진행 중으로 분류됐다. 게임은 IGDB의 출시·취소 상태만 갱신 주기에 쓴다.
- **화면:** 상태는 코드에 종류별 문구(방영·개봉·연재)를 붙이고, 코드가 없으면 제공처 원문을 보인다. TMDB 상태의 영어 표시가 이렇게 고쳐진다. 형식·원작·방영 분기·평점은 각 도메인에서 읽는다. TMDB는 형식 행이 없다. 날짜는 정밀도대로 보인다. AniList 장르의 한국어 표시는 프론트가 붙이고, 필터 값은 서버 facet이 그대로 맡는다.
- **D06:** `MediaMetadata` 타입, 빈 metadata 두 벌, `mergeMediaMetadata`의 필드 목록을 없앴다. 빈 사실은 `emptyCatalog` 하나다. 상세 병합(`mergeCatalog`)은 도메인별 `received` 규칙을 따른다. 시즌 상세는 구조 응답의 시즌 값으로 catalog 모양의 개요를 만든다. 구조 응답의 상태·날짜 문자열 자체는 8번에서 대조한다.
- **계약 표식:** `credits-1,titles-1,publication-2,tracking-1,contributors-1,screen-2,game-2,relations-1,overview-1`. 응답이 바뀐 경로는 모두 표식을 검사한다.

검증:
- 격리 PostgreSQL에서 백엔드 전체 634개, 프론트 185개가 통과했다. 타입 검사·lint·생성 타입 대조·OpenAPI snapshot 대조·migration 누락 검사·프로덕션 빌드도 통과했다.
- `0044`를 적용한 로컬 DB 사본에 이 브랜치를 띄워 브라우저로 확인했다. AniList 애니 검색→카탈로그 상세→추가→라이브러리 상세, TMDB TV(방영 중)와 시즌 상세, TMDB 영화(개봉 예정), IGDB 게임(리메이크·플레이타임), YES24 도서, AniList 만화(연재 중), 리스트의 카탈로그 작품 추가와 열기를 봤다. 화면 오류는 없었다.
- 격리 스택 E2E는 Docker 빌드가 디스크 메타데이터 부족으로 멈춰 이번에 돌리지 못했다.

## 구현 전 조사 결과

2026-10-05에 `develop` `28f5a86`(6번 병합 후) 기준으로 조사했다. 로컬 개발 DB의 작품 105개(AniList 30, IGDB 25, TMDB 25, 도서 24, 옛 jikan 1)를 읽기 전용으로 집계했고, IGDB는 저장된 키로 조회만 했다. 운영 DB 분포가 아니다.

### 제공처 값

| 제공처 | 상태·형식 | 날짜 | 그 밖 |
| --- | --- | --- | --- |
| AniList | `status`·`format`·`source`·`season`이 모두 열거형 코드다. 관찰: FINISHED·RELEASING·NOT_YET_RELEASED, TV·MOVIE·ONA·MANGA, MANGA·LIGHT_NOVEL·ORIGINAL·VIDEO_GAME·OTHER | `startDate`·`endDate`는 정밀도가 다른 fuzzy date. 끝난 작품 2개는 시작 연도만 있고 종료일이 없다 | 만화도 `source`가 있어 원작 매체는 영상 전용이 아니다. 평점은 `averageScore`(100점)만 요청한다 |
| TMDB | `status`가 영어 문구다. 관찰: Released·In Production(영화), Returning Series·Ended(TV) | 영화 `release_date`, TV `first_air_date`·`last_air_date`는 일 단위 또는 빈 값 | 방영 중 TV에도 `last_air_date`가 있다(관찰 2개 중 1개는 2025-03-20). `in_production`도 있다 |
| IGDB | `game_type.type`은 IGDB 자체 이름(Main Game·Remake·Expanded Game·Mod). `game_status`는 출시작은 대개 없고, 예정작은 Alpha 등이 온다 | 어댑터가 `first_release_date` 타임스탬프를 일 단위 문자열로 바꾼다. 연도만 정해진 예정작은 그해 12월 31일 타임스탬프다(The Witcher IV: `release_dates` 표기 "2028", 정밀도 연도) | 평점은 `total_rating` 다음 `rating`(100점) |
| 도서 | 상태·형식은 3번에서 `publication`으로 옮김 | 3번에서 정밀도 포함 | 설명만 남음: Open Library 작품 설명→첫 문장, Kakao `contents`, YES24 소개·요약. 평점은 YES24 `starScore`(0은 없음) |

### 새로 확인한 문제

- **TMDB 상태가 영어로 보인다.** 화면 문구표가 AniList 코드만 알아서 영화는 "상태: Released", TV는 "방영 상태: Returning Series"로 나온다.
- **방영 중 TMDB TV에 종료일이 보인다.** 결정 1대로 고친다.
- **IGDB 연도 출시가 12월 31일로 보인다.** 연도만 정해진 게임이 "출시일 2028-12-31"로 나오고, 출시 예정 판단과 갱신 주기도 이 날짜를 쓴다. `game.released_at`의 정밀도를 정하려면 같은 상세 요청에 `release_dates.date`·`date_format`을 추가해야 한다. 새 정보 수집이 아니라 이미 받는 날짜의 정밀도라 7번에 포함한다. 일·월은 그 정밀도로, 연도는 연도로, 분기는 IGDB 표기(`human`)를 `text`로 둔다. 미정(TBD)은 null이다.

### 남은 필드를 읽는 곳

응답 말고도 같은 평평한 값을 읽는 경로가 있다. 7a에서 모두 저장된 사실을 읽게 바꾸고, 상태 어휘를 대문자로 바꿔 해석하는 세 곳은 상태 코드를 읽게 한다(요약 컬럼은 7a, 갱신 주기·방영 일정은 7b).

| 영역 | 경로 | 읽는 값 |
| --- | --- | --- |
| 요약·필터 | `media_summary.py`의 `_summary_values`·`_facets` | 상태·형식·원작·분기·평점·화수·날짜·장르 |
| 갱신 주기 | `cache_policy.py`의 `classify_media_state`·`metadata_refresh_ttl` | 상태 문구, 종료·시작일 |
| 방영 일정 | `serializers.py`의 `_has_broadcast_schedule_status` | 상태 문구 |
| 진행 총량 | `tracking_totals.py`의 `canonical_total` | 화수 |
| 상세 갱신 | `metadata.py`의 `update_media_from_detail` | 비도서 출시 연도를 `release_date`에서 다시 계산, 배경 이미지 변경 감지 |
| 배경 이미지 | `artwork_service.py`, `image_views.py`, `serializers.py`, `api_routes/library.py` | `backdrop_url` |
| 리스트 | `api_routes/lists.py` | 카탈로그 항목의 평평한 metadata |
| 프론트 | `detailMetadata.ts`(상세 행·병합), `MediaOverview.tsx`(설명·장르·배경·평점), `searchResultSummary.ts`, `cache.ts`, `seasonOverview.ts`, `smartListRules.ts`(형식·원작·분기 문구), `routing.ts`·`mediaDefinitions.ts`(빈 metadata), `TrackingDialogs.tsx`·`StatsScreen.tsx`(진행 단위) | 같은 평평한 필드 |

### 응답 크기

저장된 원본 크기로 잰 `raw`의 크기다. 카탈로그 상세 응답은 제공처 상세를 거의 그대로 `raw`로 돌려주므로 미리보기마다 이만큼을 보낸다. 대부분 출연진이다.

| 제공처 | raw 평균 / 최대 | 출연진 제외 평균 |
| --- | --- | --- |
| TMDB TV | 111KB / 161KB | 4.4KB |
| TMDB 영화 | 60KB / 155KB | 2.0KB |
| AniList 애니 | 7.4KB / 12.8KB | 3.3KB |
| Open Library | 5.3KB / 25KB | 5.3KB |
| IGDB | 2.6KB / 4.2KB | 2.6KB |

### 대조 기준

로컬 DB를 `pg_dump`로 격리 PostgreSQL에 복사하고, 7a 이전 코드로 요약을 다시 계산한 뒤 작품별 요약 컬럼·facet, 기록별 상세 응답(`entry_payload`), 사용자별 라이브러리 목록을 JSON으로 저장한다. 같은 사본에서 두 번 만든 결과가 바이트 단위로 같아 기준으로 쓸 수 있다(작품 105, 기록 122, 사용자 4). 7a 뒤 같은 절차로 만든 결과와 비교해 결정 1·3과 IGDB 날짜 정밀도로 생긴 차이만 남아야 한다. 개인 데이터라 결과 파일은 저장소에 두지 않는다.

### 제공처별 갱신 규칙표 초안

5번과 같이 필드 단위로 패치한다. 응답에 키가 없으면 패치가 아니고, 키가 있고 값이 null·빈 값이면 미상으로 비운다. 형식이 틀린 값은 그 필드만 건너뛴다. 클라이언트가 보낸 검색 결과는 근거로 쓰지 않는다.

| 필드 | AniList | TMDB | IGDB | 도서 |
| --- | --- | --- | --- | --- |
| `overview.description` | `description` | `overview` | `summary`→`storyline` | 위 표의 제공처별 키 |
| `overview.genres` | `genres` | `genres[].name` | `genres[].name` | 없음(주제어는 `publication`) |
| `overview.rating` | `averageScore`, 100 | `vote_average`, 10. 0은 미상 | `total_rating`→`rating`, 100 | YES24 `starScore`, 10. 0은 미상 |
| `overview.source_material` | `source` | 없음 | 없음 | 없음 |
| `overview.backdrop_url` | `bannerImage` | `backdrop_path` | 첫 artwork→screenshot | 없음 |
| `screen.format` | `format`(애니) | 없음 | — | — |
| `screen.status` | `status` → 코드 | `status` → 코드 | — | — |
| `screen.broadcast_season` | `season`·`seasonYear` | 없음 | — | — |
| `screen.episode_count` | `episodes` | `number_of_episodes`(TV) | — | — |
| `screen.released_at` | `startDate` | `release_date`·`first_air_date` | — | — |
| `screen.ended_at` | `endDate` | 끝난 작품의 `last_air_date` | — | — |
| `game.*` | — | — | `game_type.type`, `game_status.status`, `first_release_date`와 그 `release_dates.date_format` | — |
| `publication.status`·`work_format` | 만화 `status`·`format` | — | — | 없음 |

AniList·TMDB·IGDB 외 제공처(옛 jikan·naver, 수동 작품)는 5번과 같이 옛 normalized 값을 `basis=legacy`로 옮긴다. 구현을 시작할 때 이 표를 fixture로 확정한다.
