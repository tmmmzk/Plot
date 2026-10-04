# 남은 작품 필드와 종류별 응답 구현 계획

작성일: 2026-10-04. 기준 커밋: develop `911b185`(5번 v0.14.0 릴리즈 후). 상태: 계획. 구현을 시작할 때 제공처별 갱신 규칙표를 먼저 확정한다.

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
| 라이브러리 목록 요약 | `media_status`를 `release_status` 코드로, `release_date`를 Date로 바꾼다 |
| 작품 추가 요청 | raw를 보내지 않는다. 서버가 작품 ID로 상세·캐시를 조회해 채운다. 1·2번 credits·원제 추가 경로를 모든 필드로 넓히는 것이다. 조회가 실패하면 제목·식별 seed로 저장하고 보강 대기로 둔다 |

종류에 해당하지 않는 도메인은 null이다. 화면은 도메인이 있는지로 행을 고르고 `media_type`이나 제공처로 같은 필드의 뜻을 바꿔 읽지 않는다. TMDB의 "형식" 행은 작품 유형과 같은 정보라 표시하지 않는다. 날짜는 정밀도대로 표시한다.

## 결정한 사항

1. **TMDB `last_air_date`:** 상태 코드가 `finished`·`cancelled`일 때만 `ended_at`으로 저장한다. 방영 중이면 null이다. 다음 일정은 `next_release`가 맡고, 마지막으로 방영된 회차의 날짜를 쓰는 화면은 없다.
2. **목록 요약:** 상세와 같은 상태 코드와 Date 타입을 쓴다. 요약 컬럼 `release_status`·`release_date`가 이미 있으므로 새 컬럼 없이 응답 타입만 맞춘다. 캐시 만료(`cache.ts`)와 방영 일정 판단(`serializers.py`)은 코드로 읽는다.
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

## 구현 전에 확인할 것

- 대표 작품의 실제 제공처 응답에서 상태·형식·날짜 값의 분포를 확인한다(TMDB·IGDB 상태 원문, IGDB 날짜 문자열 형식, AniList 날짜 정밀도).
- 로컬 DB 사본에서 요약 컬럼·facet 전후 대조 기준을 만든다.
- raw 제거 전후의 검색·상세 응답 크기를 잰다.
