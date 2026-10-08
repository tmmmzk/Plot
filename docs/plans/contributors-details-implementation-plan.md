# 사람·회사 역할과 영상·게임 상세 구현 계획

작성일: 2026-10-04. 기준 커밋: develop `51a9631`(4번 PR #84 병합 후). 상태: 5a PR #86, 5b PR #87 병합, v0.14.0 릴리즈·배포 완료(운영 backfill dry-run `current=109`)([5b 구현 상태](#5b-구현-상태)). 검토 기록은 [검토 반영 기록](#검토-반영-기록)에 둔다.

[작품 데이터 계약 구현 계획](catalog-contract-implementation-plan.md)의 투두 5번을 다룬다. 조사 항목은 [API 필드 의미 조사](api-field-semantics-audit.md)의 AF10(사람 역할), AF11(회사 역할), AF13의 영상 원어, AF14(runtime 범위)와 게임 상세다. 1–4번에서 정한 원칙(서버 원본만 신뢰, 도메인별 버전, 오프라인 backfill, 백업 v1/v2 복원, 계약 표식 409)을 그대로 따른다. 이 문서는 그 원칙을 다시 설명하지 않는다.

## 요약

- 현재 `creators`·`studios`·`publishers`는 이름 배열이다. 감독·크리에이터·저자·그림·역자, 애니 스튜디오·제작사·개발사·배급사라는 역할을 저장 시점에 버린다.
- `duration_minutes`는 영화 전체 길이, TV·애니 1화 길이, 시즌 평균을 같은 필드로 표현한다. **TMDB TV는 실제로 값이 비어 있어 통계 시청 시간과 러닝타임 필터에서 빠진다.**
- 영상 `language`는 원어, 도서 `language`는 판본 언어다. 화면 행 이름도 둘 다 "언어"다.
- 게임 상세(플랫폼·버전명·완료 시간)는 의미는 대체로 정상이다. 다만 완료 시간의 조회 실패와 데이터 없음을 구분하지 못하고, 시간 단위로 반올림해 저장한다.
- 제안: `catalog.contributors`(사람·회사 역할), `catalog.screen`(runtime·원어), `catalog.game`(플랫폼·버전·완료 시간) 세 도메인을 추가한다. PR은 **5a 역할**과 **5b 영상·게임 상세** 두 개로 나눈다.

## 5a 구현 상태

2026-10-04에 사람·회사 역할(`contributors=1`, 공개 요청 표식 `contributors-1`)을 저장·추가·갱신·조회·화면·백업·이행까지 연결했다. 계약은 아래 [5a 계약](#5a-catalogcontributors-도메인-contributors1)과 [구현 전 확정 사항](#구현-전-확정-사항)을 따른다. 구현하며 정한 세부 사항은 다음과 같다.

- YES24·국립중앙도서관 저자 배열에 문자열이 아닌 값이 있으면 그 필드는 갱신에서 제외한다. 빈 목록으로 읽어 저장된 저자를 지우지 않기 위해서다.
- 공개 응답의 `creators`·`studios`와 게임 `publishers`를 제거했다. 도서 출판사는 `publication.edition.publishers`에서 읽는다. creator·studio·publisher facet은 저장된 contributors와 판본 출판사에서 계산한다.
- 계약 버전이 없는 작품을 상세 갱신하면 먼저 저장된 raw로 이행한 뒤 응답을 합친다. 새로 추가하는 작품은 클라이언트 raw로 이행하지 않고 미수집으로 둔다.
- 추가 시 서버 상세 조회 조건은 "contributors를 서버 응답으로 받은 적이 없고 상세 갱신 기록도 없음"이다. 상세 갱신이 contributor 필드를 주지 않았다면 다시 받아도 결과가 같으므로 매번 조회하지 않는다.
- 옛 YES24·국립중앙도서관 이름 목록은 이행할 때 각 파서로 다시 읽어 역할을 복원한다. 옛 normalizer가 쉼표로 나눈 목록이므로 쉼표로 이어 원문을 되살린다.
- 상세 행: 도서 저자는 "저"가 아닌 창작 역할만 괄호로 표시하고 번역·감수·기타 참여를 따로 둔다. 영화는 감독·각본·원작·제작사, TV·애니는 애니메이션 제작·제작사·방송사·크리에이터, 게임은 개발사·배급사·기타 참여사를 표시한다.
- Open Library 상세는 저자 이름을 주지 않고 저자 key만 준다. 클라이언트 검색 결과를 근거로 쓰지 않으므로, 상세 어댑터가 검색 색인을 한 번 조회해(`key:` 또는 `edition_key:`) 검색 결과와 같은 `author_name`을 채운다. 조회가 실패하거나 해당 작품을 찾지 못하면 키를 넣지 않아 저장된 이름을 유지한다.
- 어댑터가 상세에 담는 내용이 바뀌었으므로 상세 캐시 키를 `provider-detail` v4 → v5로 올렸다. 올리지 않으면 배포 전 캐시가 남아 있는 동안 Open Library 저자가 비어 저장된다.
- IGDB 상세는 회사 관계가 없으면 키를 생략하므로, 요청이 성공했을 때 `involved_companies`가 없으면 빈 목록으로 채운다. 플랫폼·버전명의 같은 보완은 5b에서 한다.
- 추가 경로는 credits처럼 서버 상세의 contributor 원본 키를 raw에도 남긴다.
- **되돌리기는 snapshot을 복원하지 않고 현재 상태를 번역한다.** 처음에는 0040처럼 이행 전 normalized·요약 컬럼·facet을 행마다 legacy에 저장했다가 되돌릴 때 복원했다. 그러나 이는 계획의 "행별 rollback journal은 만들지 않는다"와 어긋나고, 이행 뒤 갱신된 작품의 값을 옛 값으로 덮으며, 이행 뒤 추가된 작품에는 snapshot이 없다. 지금은 되돌릴 때 현재 contributors를 옛 `creators`·`studios`·`publishers` 목록으로 바꾸고(이전 규칙과 다른 것은 TMDB 영화 creator가 감독만이라는 점뿐), creator·studio·publisher facet만 그 규칙으로 다시 만든다. 요약 컬럼은 contributors와 무관하므로 건드리지 않는다. 이 계약이 표현하지 않는 제공처(옛 jikan·수동 작품)는 옛 목록을 그대로 두고, facet도 그 목록에서 계산한다.
- **0041은 양방향 모두 creator·studio·publisher facet만 바꾼다.** 처음에는 정방향에서 요약 컬럼과 모든 facet을 현재 코드로 다시 계산했는데, 이 도메인과 무관한 값까지 함께 바뀌는 원인이 됐다. 요약 컬럼은 contributors와 무관하므로 이행이 건드리지 않는다.
- **후속:** ISBN 없는 Kakao·국립중앙도서관 책은 상세 조회가 빈 응답이라, 새로 추가하면 저자가 비는 회귀가 있다(기존 작품은 0041이 raw로 이행). 출판 정보도 같은 이유로 이미 비어 있으며, 검증할 수 없는 ID의 처리는 투두 6번에서 정한다.
- **후속:** 상세 행에서 TMDB 인물 상세를 여는 연결은 넣지 않았다. 상세 정보 영역이 텍스트 행만 그리므로 상세 다이얼로그 연결과 함께 별도로 작업한다. ref는 저장·응답에 이미 있다.

검증 결과는 다음과 같다.

- 격리 PostgreSQL 16 / Python 3.12에서 백엔드 전체 통과(새 테스트 DB 기준, 수치는 PR 참조). contributors 전용 테스트에 변환 fixture, 역할어 전체 매핑, 원본 필드별 부분 갱신, 이행·되돌리기, 백업, 추가 경로를 포함했다.
- 프론트 178개, 타입·lint·프로덕션 빌드·생성 타입 대조, E2E 타입·lint, migration 누락 검사 통과. 격리 스택 브라우저 E2E 29개 통과.
- 로컬 개발 DB 사본(작품 105개)에 develop으로 0040까지 적용한 뒤 0041을 적용해 facet을 대조했다. 641 → 673개로, 늘어난 32개는 모두 TMDB 영화의 각본·원작자 creator였다(의도한 변경). 도서 creator·studio·publisher·요약 컬럼은 같았다. 되돌리기 후 facet이 원래와 같았고, 다시 적용해도 같았다. 이후 dry-run은 `current=105`. 운영 수치가 아니며 실행 중인 로컬 DB에는 적용하지 않았다.

## 5b 구현 상태

2026-10-04에 영상(`screen=1`)·게임(`game=1`) 상세를 구현했다. 공개 요청 표식에 `screen-1,game-1`을 추가했다. 계약은 [5b 계약](#5b-catalogscreen-도메인-screen1-movietvanime)과 [구현 전 확정 사항](#구현-전-확정-사항)을 따르고, 5a에서 정한 원칙(이 도메인이 바꾸는 값만 바꾸기, 되돌리기는 현재 상태 번역, 계약 없는 제공처는 기존 경로)을 처음부터 적용했다.

- TMDB TV는 `episode_run_time`이 비면 `last_episode_to_air`, `next_episode_to_air`의 runtime을 `sample`로 쓴다. 로컬 DB 사본에서 runtime이 비어 있던 TMDB TV 4개가 모두 채워졌다.
- 공개 metadata에서 `language`·`platforms`·`edition_title`·`time_to_beat_*`를 제거하고 `catalog.screen`·`catalog.game`에서 읽는다. `duration_minutes`는 카탈로그 응답에서는 빼고, 라이브러리 응답에는 요약 컬럼 값으로 남겼다. 기록 변경 응답이 목록 캐시를 갱신하므로 빠지면 통계 활동 시간이 다시 불러올 때까지 0이 되기 때문이다.
- 화면: 영화는 "러닝 타임", TV·애니는 "회당 러닝 타임"으로 표시하고, `sample`은 "(일부 회차 기준)", 시즌 평균은 "(시즌 평균)"을 붙인다. 영상 언어 행은 "원어"로 바꿨다. 게임 플랫폼·에디션·완료 시간은 `catalog.game`에서 읽고 완료 시간은 초를 시간으로 바꿔 표시한다. 통계 카드는 "추정 활동 시간"으로 표시한다.
- IGDB 어댑터는 요청한 `platforms`·`version_title`이 응답에서 빠지면 빈 값으로 채우고, 완료 시간 요청이 성공했는데 결과가 없으면 `_time_to_beat=None`, 실패하면 키를 넣지 않는다. 상세 캐시는 `provider-detail` v6, 구조 캐시는 `provider-structure` v7로 올렸다.
- 요약 컬럼과 필터는 서버가 확인한 필드(`received`)만 새 값을 쓰고, 그 밖에는 옛 normalized 값을 쓴다. 이행된 작품은 옮긴 필드가 normalized에서 지워져 있으므로 이 대체 경로는 이행 전 작품에만 쓰인다. AniList의 옛 language는 이 계약으로 옮기지 않고 남긴다. 옛 값이 계약 검증을 통과하지 못하면(NaN·inf 시간, 범위 밖 runtime) 그 필드만 버리고 이행을 멈추지 않는다.
- 시즌 구조의 평균 runtime은 `runtime{scope=episode, basis=average}`로 바꿨다. 평균이 없는 시즌은 부모 runtime으로 채우지 않는다.
- 0042는 runtime·language 요약 컬럼과 platform·language facet만 바꾸고, 저장된 시즌 구조 snapshot을 같은 형식으로 바꾼다. 되돌릴 때는 현재 값을 옛 normalized 필드로 번역하며, 이전 release가 같은 값에서 같은 컬럼·facet을 계산하므로 컬럼·facet은 건드리지 않는다. 계약이 없는 제공처(옛 jikan·수동 작품)는 옛 필드를 그대로 쓰고, 응답에서는 그 필드를 `basis=legacy`인 screen·game 값으로 보여 준다.

검증 결과는 다음과 같다.

- 격리 PostgreSQL 16 / Python 3.12 백엔드 601개 통과(새 테스트 DB 기준). 5b 전용 15개에 제공처별 변환, 부분 응답, 이행·되돌리기, 요약 컬럼·facet, 0042 migration, 추가 경로, 백업, IGDB 어댑터를 포함했다.
- 프론트 182개, 타입·lint·프로덕션 빌드·생성 타입 대조, migration 누락 검사, 격리 스택 브라우저 E2E 29개 통과.
- 로컬 개발 DB 사본(작품 105개)에 develop으로 0041까지 적용한 뒤 0042를 적용했다. 바뀐 것은 TMDB TV 4개의 runtime 컬럼뿐이고 facet 차이는 없었다. 되돌린 뒤 facet이 같았고 다시 적용해도 같았으며, 이후 dry-run은 `current=105`. 운영 수치가 아니다.

**이후 변경(2026-10-08):**

- 작품 정보 표기를 바꿨다. TV의 "크리에이터"(TMDB `created_by`)는 "기획", AniList 애니메이션 스튜디오는 "애니메이션 제작"에서 "스튜디오", 영상 언어 행은 "원어"에서 다시 "언어"로 했다.
- 러닝타임은 영화와 TV 모두 "러닝타임" 한 이름으로 하고, TV 값에 "회당"을 붙인다("회당 24분"). 스마트 리스트 조건의 "편당 러닝타임"과 띄어쓰기를 맞췄다.
- 한 회의 runtime(`sample`)은 다른 회차와 같은지 알 수 없어 화면에 보이지 않는다. 저장값과 통계 활동 시간은 그대로 쓴다.
- 시즌 runtime은 회차 평균 대신, runtime이 있는 회차가 모두 같을 때 그 값(`basis=reported`)으로 하고 다르면 비운다. 평균(`average`)은 계약에서 뺐고, `0054`가 저장된 시즌 구조를 함께 저장된 회차로 다시 계산한다. 구조 캐시는 `provider-structure` v12. 로컬 개발 DB에서는 평균이 있던 시즌 6개 중 회차 길이가 다른 실사 5개가 비고, 모두 24분인 애니 1개가 남는다.


코드는 기준 커밋에서 읽었다. 표본은 실행 중이던 로컬 개발 DB(작품 105개)를 읽기 전용으로 조회한 값이다. 운영 DB 수치가 아니고 외부 API도 새로 호출하지 않았다.

| 제공처·유형 | 로컬 표본 |
| --- | --- |
| AniList 애니 29, 만화 1 | studios(isMain) 있음 28/29. duration 없음 2 |
| TMDB 영화 21, TV 4 | 영화 credits.crew 전부 있음. TV `episode_run_time` 4/4가 `[]` |
| IGDB 25 | involved_companies 24, `_time_to_beat` 21, `game_status` 0 |
| YES24 5, Open Library 8, Kakao 1, Naver(옛) 9, 기타 2 | 역할이 있는 저자 원문은 YES24에만 있음 |

로컬 DB의 contract_versions는 `credits`·`titles`뿐이다. 로컬에는 publication 이행을 적용하지 않았다.

### 사람 역할 (AF10)

[normalization.py](../../backend/apps/providers/normalization.py)의 `normalize_metadata`가 제공처별로 `creators`를 만든다.

| 제공처 | 받는 원본 | 현재 `creators` |
| --- | --- | --- |
| TMDB 영화 | `credits.crew[]`의 `job`·`id`·`name`(전체 crew) | `job == "Director"` 이름만 |
| TMDB TV | `created_by[]`(`id` 포함), `aggregate_credits.crew` | `created_by` 이름만 |
| AniList | staff를 요청하지 않음 | 항상 빈 목록. 만화 저자도 없음 |
| YES24 | `"미우라 켄타로 원저/스튜디오 가가 그림/모리 코우지 감수"` | `yes24_creators`가 역할어를 떼고 창작 역할의 이름만 남김. 역·감수 등은 버림 |
| 국립중앙도서관 | `AUTHOR` 책임 표시(`지은이:`, `옮긴이:` 등) | `national_library_creators`, YES24와 같은 방식 |
| Kakao | `authors`, `translators` | `authors`만 |
| Open Library | `author_name`(역할 없음) | 그대로 |
| Naver(옛) | `author` 문자열 | 구분자로 나눔 |

- 영화 crew는 범위가 매우 넓다. 로컬 표본만 해도 Key Animation 282건, Background Designer 275건, Stunts 164건이다. 전체 보존은 불필요하다.
- TMDB 감독·크리에이터에는 인물 ID가 있어 1번에서 만든 인물 상세(`EntityRef(provider="tmdb", entity_type="person")`)로 연결할 수 있다.
- 로컬 YES24의 저장된 `normalized.creators`에는 `["후지모토 타츠키 글", "그림"]`처럼 규칙 도입 전 값이 남아 있다. 조회는 raw에서 다시 정규화하므로 화면 값은 정상이다. 이행할 때 옛 normalized보다 raw를 우선해야 한다는 근거다.

### 회사 역할 (AF11)

| 제공처 | 원본 | 현재 저장 |
| --- | --- | --- |
| AniList | `studios(isMain: true).nodes[].name` | `studios` |
| TMDB | `production_companies[]`(`id`·`name`·`origin_country`), TV `networks[]` | production_companies → `studios`, networks는 미사용 |
| IGDB | `involved_companies[]{developer, publisher, company.name}` | developer → `studios`, publisher → `publishers` |
| 도서 | 판본 출판사 | 이미 `catalog.publication.edition.publishers`(3번 완료) |

로컬 IGDB 회사 관계 75개는 developer만 14, publisher만 19, 둘 다 10, **둘 다 false 32**다. porting·supporting 플래그를 요청하지 않아 32개는 지금 버려진다.

스마트 리스트 facet은 [media_summary.py](../../backend/apps/media/media_summary.py)의 `_facets`에서 `studio`(애니 스튜디오 + TMDB 제작사 + IGDB 개발사), `creator`, `publisher`(도서 출판사 + IGDB 배급사)로 만든다. 프론트 라벨은 각각 "제작사", "제작자·저자", "출판사/배급사"다([smartListRules.ts](../../frontend/src/features/lists/smartListRules.ts)).

### runtime (AF14)

| 경로 | 값 | 의미 |
| --- | --- | --- |
| TMDB 영화 `runtime` | 141 등 | 작품 전체 길이 |
| TMDB TV `episode_run_time[0]` | 로컬 4/4 빈 배열 → null | 1화 길이(제공처에서 사실상 비게 됨) |
| TMDB TV `last_episode_to_air.runtime` | 24·56·80·73 | 최근 1화 길이. 받고 있으나 미사용 |
| AniList `duration` | 25, 24, 107(MOVIE) | 1화 길이. MOVIE는 작품 길이 |
| 시즌 구조 `StructureGroupOut.duration_minutes` | 에피소드 runtime 평균 | 시즌 평균. 작품에 저장하지 않음 |

[StatsScreen.tsx](../../frontend/src/features/stats/StatsScreen.tsx)의 `recordedMinutesForEntry`는 `item` 또는 `episode` 단위일 때 `progress × duration_minutes`를 계산한다. 시즌 기록은 같은 MediaItem을 쓰므로 부모의 값을 사용한다. 계산식 자체는 위 의미와 맞는다. **TMDB TV는 값이 null이라 0분이 된다.** 스마트 리스트 `duration`("편당 러닝타임", 분)도 TMDB TV를 걸러내지 못한다.

### 원어 (AF13 영상 부분)

- TMDB `original_language`만 영상 원어의 근거다. `spoken_languages`도 받지만 사용하지 않는다.
- AniList(`countryOfOrigin`)와 IGDB(`language_supports`)는 언어 정보를 요청하지 않는다.
- 요약 컬럼 `language`와 스마트 리스트의 언어 facet은 영상 원어와 도서 판본 언어를 함께 담는다. 상세 화면은 둘 다 "언어"로 표시한다.

### 게임 상세

| 필드 | 원본 | 확인한 점 |
| --- | --- | --- |
| `media_format` | `game_type.type`(Main Game 20, Remake 3, Mod 1, Expanded Game 1) | 검색 요약·형식 facet에서 사용. 의미 정상 |
| `media_status` | `game_status.status` | 로컬 0건. 공개 상태 그룹에서는 이미 제외 |
| `platforms` | `platforms[].name` | 정상 |
| `edition_title` | `version_title` | 검색 요약·"에디션" 행. 원제와는 2번에서 분리 완료 |
| `time_to_beat_*_hours` | `_time_to_beat{hastily, normally, completely}` 초 | 0.1시간으로 반올림해 저장. `or` 때문에 0을 누락으로 처리 |
| `time_to_beat_count` | `_time_to_beat.count` | 집계에 쓰인 기록 수. 시간 값이 아님 |

[igdb.py](../../backend/apps/providers/adapters/igdb.py)의 `fetch_igdb_detail`은 완료 시간 요청이 실패해도, 성공했지만 결과가 없어도 `_time_to_beat` 키를 넣지 않는다. 그래서 갱신할 때 "없어졌다"와 "실패했다"를 구분할 수 없다.

### 프론트 소비 경로

- [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts)의 `getDetailRows`
  - 영화: 감독·러닝 타임·제작사·언어
  - TV·애니: 러닝 타임·제작사·제작자·언어
  - 게임: 플랫폼·개발사·배급사·형식·에디션
  - 도서: 저자
- `mergeMediaMetadata`는 빈 목록·빈 문자열을 덮어쓰지 않는다(AF17). 새 도메인에는 credits처럼 availability로 판단해야 한다.
- 영향을 받는 그 밖의 파일: [MediaOverview.tsx](../../frontend/src/features/detail/MediaOverview.tsx)(완료 시간), [searchResultSummary.ts](../../frontend/src/features/library/searchResultSummary.ts)(버전명·게임 형식), `seasonOverview.ts`, `routing.ts`, `mediaDefinitions.ts`의 빈 metadata, 생성 타입.

## 범위

포함한다.

- 이미 받는 원본에서 사람·회사 역할을 보존한다. 화면·facet은 역할을 기준으로 만든다.
- runtime에 범위(작품/1화)와 근거(보고값/표본)를 붙인다. TMDB TV의 빈 runtime을 이미 받는 회차 runtime으로 채운다.
- 영상 원어를 판본 언어와 구분한다.
- 게임 플랫폼·버전명·완료 시간을 원 단위(초)와 표본 수로 보존한다. 완료 시간의 "없음"과 "실패"를 구분한다.
- 각 도메인의 저장·API·화면·backfill·백업 v1/v2를 구현하고, 옛 필드를 공개 응답과 화면에서 제거한다.

포함하지 않는다.

- 새로운 정보 수집. AniList staff·만화 저자, AniList·IGDB 언어, 시즌별 crew, 영화 crew 전체 표시가 해당한다.
- `media_format`·`media_status`의 이동. AniList 만화와 영상이 같은 필드를 쓰고, 출판 쪽 혼용은 3번에서 이미 분리했다. 남은 혼용이 확인되지 않아 현재 경로를 유지한다.
- 화수(`episode_count`)의 이동. 진행 총량(`canonical_total`)과 연결되어 있어 이번에 건드리지 않는다.
- 제공처 간 인물·회사 자동 매칭, 전역 인물·회사 DB, 스마트 리스트 DSL 이름 변경.

## 계약 초안

### 5a `catalog.contributors` (도메인 `contributors=1`)

```text
Contributors
  people:    Collection<PersonContribution> | null    null = 미수집(not_requested)
  companies: Collection<CompanyContribution> | null

PersonContribution
  person:       CreditEntity   1번의 타입 재사용. ref는 TMDB 인물만, 나머지는 null
  roles:        list[PersonRole]       비어 있으면 역할 미상
  source_roles: list[str]              제공처 원문("글,그림", "Director", "원저")
  source:       SourceField            이 항목을 만든 원본 필드

PersonRole = director | screenplay | writer | original_creator | creator
           | author | artist | editor | creative_other | translator | supervisor | other

CompanyContribution
  name:        str
  provider_id: str | null       TMDB company id 등. 링크용이며 다른 제공처와 매칭하지 않음
  roles:       list[CompanyRole]
  source:      SourceField

CompanyRole = animation_studio | production | network | developer | publisher | other

Collection<T>
  items:   list[T]
  sources: dict[SourceField, complete | partial | unknown]   받은 원본 필드와 그 수집 범위

SourceField = credits.crew | created_by | production_companies | networks | studios
            | involved_companies | author | AUTHOR | authors | translators | author_name
```

- 조회 가능 여부는 1번 credits와 같이 응답할 때 계산한다. 제공처가 지원하지 않으면 `unavailable`, `sources`가 비어 있으면 `not_requested`, 하나라도 있으면 `available`이다.
- **교체 단위는 원본 필드다.** 응답에 있는 원본 필드의 항목만 교체하고, 응답에 없는 원본 필드의 항목과 수집 범위는 유지한다.
  - TMDB TV 응답에 `production_companies`만 있고 `networks`가 없으면 제작사만 바뀌고 방송사는 남는다.
  - Kakao 응답에 `authors`만 있으면 역자는 남는다.
  - 명시적인 빈 배열은 그 원본 필드의 항목을 비운다. 검증에 실패한 원본 필드는 교체하지 않는다.
  - 원본 필드 하나 안에서 일부 항목만 해석되지 않으면 그 원본 필드 전체를 유지한다. 1번의 목록 단위 규칙과 같다.
- 같은 사람의 여러 역할은 **같은 원본 필드 안에서** 항목 하나에 모은다. 예: YES24 "후지모토 타츠키 글,그림"은 `roles=[writer, artist]` 하나다. 이름만 같고 ref가 다른 사람은 합치지 않는다. 서로 다른 원본 필드의 항목(예: Kakao 저자와 역자에 같은 이름)은 저장에서 합치지 않고 화면에서 역할 행별로 표시한다.
- 도서 출판사는 `publication.edition.publishers`에만 둔다. companies에 복제하지 않는다.

**창작 역할 집합**은 creator facet과 "제작자·저자" 의미에 쓴다. 역할로만 판단하고 제공처별 예외는 두지 않는다. 포함하는 역할은 director, screenplay, writer, original_creator, creator, author, artist, editor, creative_other, 역할 미상이다. translator·supervisor·other는 상세에만 표시한다.

이 규칙은 기존 facet을 의도적으로 바꾼다. TMDB 영화의 creator는 지금 감독뿐이지만, 이후에는 각본·원작자가 추가된다. 도서는 현재 `YES24_CREATOR_ROLES`·`national_library_creators`의 포함 범위와 같게 맞춰 구성원이 바뀌지 않아야 한다. 완료 조건은 "facet이 같다"가 아니라 "차이가 아래 의도한 변경으로만 설명된다"이다([검증](#검증) 참조).

같은 사람을 합치는 범위는 **한 응답의 같은 원본 필드 안에서 같은 표기를 가진 이름의 역할을 모으는 것**으로 제한한다. ref가 있으면 ref로 합치고, ref가 없으면 같은 표기만 합친다. 서로 다른 응답이나 작품 사이의 인물 동일성은 판단하지 않는다.

### 5b 수집 상태의 표현

screen·game은 목록이 아니라 개별 필드의 묶음이다. 검색 응답처럼 일부 필드만 받는 경우가 있다. 예를 들어 IGDB 검색은 플랫폼은 주지만 완료 시간은 주지 않는다. 그래서 1번의 목록 단위 availability 대신 **필드 단위의 수신 목록**을 둔다.

```text
received: list[FieldName]     이 도메인에서 서버가 확인한 필드 이름
```

| 상태 | 표현 | 의미 |
| --- | --- | --- |
| 미수집 | 필드가 `received`에 없음, 값은 null | 아직 받지 않았거나 이번 응답이 이 필드를 다루지 않음 |
| 확인된 없음 | `received`에 있음, 값은 null 또는 빈 배열 | 제공처가 이 필드를 비웠음을 확인 |
| 값 있음 | `received`에 있음, 값 있음 | 표시 |

- 서버 저장: 응답에서 받은 필드만 patch로 덮어쓰고 `received`에 더한다. 받지 않은 필드는 이전 값과 이전 수신 상태를 유지한다. 조회 실패는 patch가 없으므로 아무것도 바꾸지 않는다.
- 프론트 병합: 필드마다 incoming의 `received`에 있으면 incoming 값을, 없으면 이전 값을 쓴다. 도메인 객체 전체가 null이면 이 제공처·유형에서 도메인을 지원하지 않는다는 뜻이다(unavailable).
- 제공처가 지원하지 않는 필드는 이 목록에 들어가지 않는다. 예: AniList의 원어. 화면에서 행을 생략하는 것으로 충분하며, 별도의 unavailable 표기는 두지 않는다.

### 5b `catalog.screen` (도메인 `screen=1`, movie·tv·anime)

```text
ScreenDetails
  received: list["runtime" | "original_language"]
  runtime: Runtime | null
  original_language: str | null      language_code()로 정규화한 코드

Runtime
  minutes: int (1..10000)
  scope:   work | episode
  basis:   reported | sample | average | legacy
           sample  = 특정 회차 하나의 값(최근 또는 다음 회차)
           average = 시즌 구조의 회차 평균
           legacy  = 옛 normalized에서 옮긴 값(근거 미상)
```

시즌 구조(`StructureGroupOut`)의 `duration_minutes`는 `runtime: Runtime | null`로 바꾸고 `scope=episode, basis=average`로 채운다. 시즌 화면(`seasonOverview.ts`)은 시즌 runtime을 그대로 쓴다. 시즌 평균이 없으면 부모 작품 runtime으로 채우지 않고 행을 생략한다. 지금도 시즌 화면에서 값이 없으면 생략하므로 이 동작은 유지된다. 시즌 화면은 지금처럼 원어·사람·회사를 표시하지 않는다.

### 5b `catalog.game` (도메인 `game=1`)

```text
GameDetails
  received: list["platforms" | "version_title" | "time_to_beat"]
  platforms:     list[str]
  version_title: str | null
  time_to_beat:  TimeToBeat | null
TimeToBeat
  hastily_seconds | normally_seconds | completely_seconds: int | null (>= 0)
  sample_count:  int | null
  basis:         reported | legacy    legacy = 0.1시간 단위 옛 값을 초로 환산
```

화면에서 초를 시간으로 바꿔 표시한다. reported는 저장할 때 반올림하지 않는다. legacy는 원본 초의 정밀도가 없다는 표시이며 화면에서는 같은 형식(0.1시간)으로 보여 차이가 없다. 이후 정상 상세 갱신이 reported로 교체한다.

## 제공처별 변환·갱신 규칙

공통 규칙은 1번과 같다. 서버 응답에 유효한 키가 있으면 교체하고, 키가 없거나 검증에 실패하면 이전 값을 유지한다. 명시적인 null·빈 배열은 확인된 "없음"이다. 일반 추가 요청의 클라이언트 raw는 근거로 쓰지 않고, 서버 상세·캐시에서 채운다.

| 제공처·입력 | 대상 | 규칙 |
| --- | --- | --- |
| TMDB 영화 `credits.crew` | people | 허용 job만 변환: Director→director, Screenplay→screenplay, Writer→writer, Novel·Original Story·Characters·Comic Book→original_creator. 같은 인물은 ref로 합침. 허용 job 범위 안에서 coverage complete |
| TMDB TV `created_by` | people | creator. aggregate crew는 사용하지 않음 |
| TMDB 검색 | people·companies | 응답에 없음. 저장값 영향 없음 |
| TMDB `production_companies` | companies | production. `networks`(TV)는 network |
| AniList `studios(isMain)` | companies | animation_studio. coverage partial(메인만 요청) |
| AniList | people | unavailable(요청하지 않음) |
| IGDB `involved_companies` | companies | developer·publisher 플래그를 역할로 변환. 둘 다 false면 other |
| YES24 `author` | people | 기존 파서를 역할을 반환하도록 확장. 역할어→코드, 원문은 source_roles |
| 국립중앙도서관 `AUTHOR` | people | 같은 방식(지은이·글·그림·옮긴이·감수 등) |
| Kakao `authors`·`translators` | people | author, translator |
| Open Library `author_name` | people | author |
| Naver(옛) | people | backfill·백업에서만. 역할 미상 |
| TMDB 영화 `runtime` | runtime | >0이면 work/reported, 0·null이면 null |
| TMDB TV `episode_run_time` | runtime | 첫 값 >0이면 episode/reported. 비면 `last_episode_to_air.runtime`, 그다음 `next_episode_to_air.runtime`을 episode/sample로 사용. 어디서도 값을 못 찾으면 유지(TMDB는 runtime 없음을 확정하지 않고, 방영 전 회차의 runtime은 흔히 비어 있음) |
| AniList `duration` | runtime | MOVIE면 work, 나머지는 episode. reported |
| TMDB `original_language` | original_language | `TMDB_LANGUAGES` 매핑 포함. `xx`는 null |
| IGDB `platforms`·`version_title` | game | 키가 있으면 교체 |
| IGDB `_time_to_beat` | time_to_beat | 어댑터 변경: 요청 성공·빈 결과 → `None`(없음 확정), 실패 → 키 없음(유지). IGDB가 데이터 없음을 0으로 보내므로 0은 값 없음 |

## 저장·요약·facet

- 저장: `metadata.catalog.{contributors, screen, game}`와 `contract_versions`의 새 도메인. 작품 사실을 바꾸는 경로는 `updated_at`을 올리고 기존 `_lock_media_revision`을 재사용한다.
- 요약 컬럼은 이름을 유지하고 원천만 바꾼다.
  - `duration_minutes` ← `screen.runtime.minutes`
  - `language` ← 영상 `screen.original_language`, 출판물은 기존대로 판본 언어
  - `media_format`은 그대로
  - 범위·근거는 컬럼에 두지 않는다. 통계는 작품(item)·회차(episode) 진행 단위와 함께 쓰면 현재 계산식이 그대로 맞는다.
  - 통계의 "활동 시간"은 지금도 `진행 × 러닝타임`으로 만든 추정치다. 러닝타임이 갱신되면 과거 기록의 계산 결과도 바뀐다. 이 점은 지금과 같다. sample 근거가 섞이면 추정 성격이 더 커지므로 카드에 "기록한 진행 × 러닝타임 기준 추정"이라는 보조 문구를 추가한다. 기록별 근거 컬럼은 두지 않는다.
- facet은 DSL 이름을 유지한다.
  - `creator`: 창작 역할 사람
  - `studio`: animation_studio·production·developer
  - `publisher`: 판본 출판사 + publisher 역할 회사
  - `platform`: game.platforms
  - `language`: 기존과 동일
  - network는 facet에 넣지 않는다.
- 이행 전후로 로컬·표본 DB의 facet 집합과 `duration_minutes`를 대조한다. 의도한 변화는 다음 두 가지이고, 그 밖의 차이는 결함으로 본다.
  - TMDB TV runtime이 채워진다.
  - TMDB 영화의 creator에 각본·원작자가 추가된다.

## API와 화면

- `CatalogOut`에 `contributors`, `screen`, `game`을 추가한다.
- 공개 metadata에서 `creators`, `studios`, `publishers`, `platforms`, `duration_minutes`, `language`, `edition_title`, `time_to_beat_*`를 제거한다.
  - `LibrarySummaryOut.duration_minutes`는 요약 컬럼이라 남긴다.
  - 도서는 이미 `publication.edition`을 읽는다.
- 계약 표식: 5a에서 `contributors-1`, 5b에서 `screen-1,game-1`을 추가한다.
- 상세 행:
  - 영화: 감독·각본·원작
  - TMDB TV: 크리에이터
  - 애니: 애니메이션 제작
  - TMDB: 제작사·방송사
  - 게임: 개발사·배급사
  - 도서: "저자" 행에 역할을 함께 표시(예: `후지모토 타츠키 (글·그림)`). 역자·감수는 별도 행
- TMDB 인물 ref가 있으면 기존 인물 상세를 연다.
- 러닝 타임은 work일 때 "러닝 타임", episode일 때 "회당 러닝 타임"으로 표시한다. 근거에 따라 보조 문구를 붙인다.
  - sample: "일부 회차 기준". 최근 회차일 수도 다음 회차일 수도 있어 "최근"이라고 쓰지 않는다.
  - average: "시즌 평균"
  - legacy: 보조 문구 없음
- 영상 원어는 "원어" 행으로 표시한다.
- 완료 시간은 초를 시간으로 바꿔 기존 블록에 표시하고, 표본 수 문구는 유지한다.
- 새 도메인은 `mergeMediaMetadata`의 빈 값 무시 규칙을 쓰지 않는다.
  - contributors: 1번 credits처럼 목록 availability로 판단한다. 성공한 빈 목록은 화면에서도 비우고, not_requested만 이전 표시를 유지한다.
  - screen·game: [수집 상태의 표현](#5b-수집-상태의-표현)의 `received`로 필드마다 판단한다.

## 이행과 백업

- 5a는 `0041_backfill_contributors`, 5b는 `0042_backfill_screen_game`이다. 둘 다 외부 조회 없이 raw를 먼저 변환한다.
- raw가 없거나 해석되지 않으면 옛 normalized에서 제공처별로 의미가 확실한 것만 옮긴다. 옮긴 이름은 그 이름을 만들던 원본 필드(예: TMDB `studios` → `production_companies`, TMDB TV `creators` → `created_by`, YES24 `creators` → `author`)에 연결하고 수집 범위를 `unknown`으로 둔다. raw에 있는 원본 필드는 필드 단위로 raw가 우선한다. 이후 갱신은 그 원본 필드를 받을 때만 옮긴 이름을 교체하므로, 방송사만 온 응답은 옮긴 제작사를 지우지 않는다. `unknown` 수집 범위는 이행한 이름에만 쓰며, 추가 시 서버 상세 조회 여부도 이것으로 판단한다.
  - TMDB 영화 `creators` → director
  - TMDB TV `creators` → creator
  - AniList `studios` → animation_studio
  - TMDB `studios` → production
  - IGDB `studios` → developer, IGDB `publishers` → publisher
  - 그 밖의 `creators` → 역할 미상
- screen·game의 raw가 없거나 해당 키가 없을 때 옛 normalized에서 옮기는 규칙은 아래와 같다. 옮긴 필드는 `received`에 넣는다. 옮기지 않은 필드는 미수집으로 둔다.

  | 옛 필드 | 새 필드 | 규칙 |
  | --- | --- | --- |
  | `duration_minutes` (>0) | `screen.runtime` | basis=legacy. scope는 TMDB 영화와 AniList MOVIE 형식이면 work, 나머지 영상은 episode. 형식을 알 수 없는 AniList는 episode |
  | `language` | `screen.original_language` | TMDB만 옮긴다. 다른 영상 제공처의 값은 근거가 없어 legacy에만 남긴다 |
  | `platforms` | `game.platforms` | 이름 목록이라 그대로 옮긴다 |
  | `edition_title` | `game.version_title` | IGDB만 옮긴다 |
  | `time_to_beat_*_hours`, `time_to_beat_count` | `game.time_to_beat` | 시간 × 3600을 초로 저장하고 basis=legacy. 기존 표시를 보존하고 이후 정상 갱신이 reported로 교체한다. 세 시간 값과 표본 수가 모두 기본값(null)이면 미수집 |

- 옛 normalizer는 값이 없을 때도 `[]`·`""`·null을 기본값으로 썼다. 따라서 이 값들은 "확인된 없음"의 근거가 아니며 미수집으로 둔다. 1번 credits 이행과 같은 판단이다.
- 저장된 시즌 구조 snapshot도 이행한다. 그룹의 `duration_minutes`를 `runtime{scope=episode, basis=average}`로 바꾼다. 3번의 `migrate_publication_structure`와 같은 방식이다.
- 역방향 이행은 snapshot이 아니라 현재 값을 옛 필드로 번역한다(5a에서 확정). 5b도 같은 방식으로 runtime·원어·플랫폼·버전명·완료 시간을 옛 normalized 필드로 되돌린다.
- 관리 명령 `backfill_contributors`·`backfill_screen_game`은 기본 dry-run이고 apply·batch를 지원한다. converted·preserved·current·conflict·error를 보고한다.
- 백업은 최상위 version 2를 유지한다.
  - `validate_contract_versions`에 새 도메인을 등록한다.
  - [data_transfer.py](../../backend/apps/core/data_transfer.py)·[data_transfer_validation.py](../../backend/apps/core/data_transfer_validation.py)의 export·import 체인에 `migrate_contributors`·`migrate_screen_game`을 추가한다.
  - 새 도메인이 없는 이전 version 2와 version 1 파일도 같은 이행 규칙으로 복원한다.
- 새 migration은 데이터 이행만 한다. 스키마 컬럼은 추가하지 않는다.

## PR 구성

| PR | 내용 | 비고 |
| --- | --- | --- |
| 5a | contributors 계약, 변환, YES24·국중도 파서 역할 반환, facet 원천 전환, 상세 행·인물 링크, 0041, 백업 | 1번 credits와 비슷한 규모 예상 |
| 5b | screen·game 계약, TMDB TV runtime 보완, IGDB 완료 시간 어댑터 변경, 원어 행, 0042, 백업 | TV runtime 수정은 사용자 영향이 커서 5b에 반드시 포함 |

5b가 늦어지면 TV runtime 보완만 작은 fix PR로 먼저 낸다. 이 경우에도 정규화 경로만 바꾸고 계약은 5b에서 정한다.

## 검증

- 순수 변환 fixture: 위 규칙표의 정상·빈 값·키 누락·검증 실패를 제공처마다 포함한다. YES24 역할 원문 표본(기존 약 2,000개 규칙의 대표 패턴)도 포함한다.
- 격리 DB 통합 테스트
  - 추가 → 상세 갱신 → 늦은 응답 → 재조회
  - backfill dry-run 무변경, apply 반복 무변경, 역방향 이행
  - 백업 v1/v2(새 도메인 없음/있음) 왕복
  - raw 없이 normalized만 있는 v1/v2 백업 fixture: runtime의 legacy 근거와 scope, TMDB 외 언어 미이전, 완료 시간의 legacy 환산과 이후 reported 교체, 기본값 `[]`의 미수집 처리
  - contributors 원본 필드별 부분 갱신: TMDB TV `production_companies`만 있는 응답, Kakao `authors`만 있는 응답, 한 원본 필드의 빈 배열·검증 실패에서 나머지 원본 필드가 유지되는지 확인
  - screen·game 부분 응답: 검색(플랫폼만) → 상세(완료 시간 포함) → 완료 시간 조회 실패 → 완료 시간 빈 결과의 순서에서 유지·삭제가 서버 저장과 프론트 병합 양쪽에서 같은지 확인
  - 시즌 구조 snapshot 이행, 시즌 평균이 없는 시즌에서 부모 runtime을 쓰지 않는지 확인
- facet·요약 대조: 이행 전후 creator·studio·publisher·platform·language 집합의 차이를 출력하고, [의도한 변경](#저장요약facet)만 남는지 확인한다. 도서 creator는 차이가 없어야 한다.
- 통계: TMDB TV 기록의 시청 분이 0에서 회차 runtime 기반 값으로 바뀌는지, 추정 문구가 표시되는지 확인한다.
- 프론트: 상세 행 렌더 fixture(역할 표시·원어·회당 러닝타임·완료 시간), mergeMediaMetadata의 빈 목록 처리, 생성 타입·OpenAPI snapshot 대조.
- CI와 같은 Python 3.12 `--parallel 2` 백엔드 전체, 프론트 전체·타입·lint·빌드, migration 누락 검사.

## 결정이 필요한 항목

| 항목 | 선택지 | 추천 |
| --- | --- | --- |
| TMDB 영화 crew 범위 | 감독만 / 감독·각본·원작 / 전체 | 감독·각본·원작. 전체는 표본 기준 수백 건이라 제외 |
| 역자·감수 등 비창작 기여자 | 계속 버림 / 보존·상세에만 표시 | 보존하고 상세에만 표시. facet에는 넣지 않음 |
| TMDB TV networks | 미사용 유지 / 방송사로 보존·표시 | 보존·표시. 이미 받는 정보 |
| IGDB porting·supporting 플래그 | 요청 안 함 / 요청 필드 2개 추가 | 이번에는 요청하지 않고 other로 보존. 요청 필드 추가는 새 수집이라 후속 |
| AniList staff·만화 저자 | 이번 포함 / 후속 | 후속. 새 수집이며 요청 크기·페이지 상한 결정 필요 |
| 스마트 리스트 "언어" 라벨 | 유지 / "언어(원어·판본)" | 유지. 상세 행만 원어·판본 언어로 구분 |

| TMDB 영화 각본·원작자의 creator facet 포함 | 포함(의도한 변경) / 감독만 유지 | 포함. 역할 기준 규칙을 유지하고 차이를 검증 출력으로 확인 |

## 검토 반영 기록

2026-10-04 초안 검토에서 받은 의견과 반영 내용이다.

| 의견 | 반영 |
| --- | --- |
| 각본·원작자를 creator에 넣으면 "facet 불변" 완료 조건을 만족할 수 없다 | 역할 기준 규칙을 유지하고 TMDB 영화 creator 확장을 의도한 변경으로 명시. 완료 조건을 "차이가 의도한 변경으로만 설명됨"으로 변경 |
| screen·game에 미수집과 확인된 없음의 구분이 없다. 부분 응답도 다뤄야 한다 | 필드 단위 `received`를 도입하고 서버 저장·프론트 병합 규칙과 부분 응답 검증을 추가 |
| 시즌 평균 runtime을 표현할 수 없고 "최근 회차" 문구가 부정확하다 | basis에 average·legacy를 추가하고 시즌 구조 snapshot 이행을 추가. 문구를 "일부 회차 기준"으로 변경 |
| raw 없는 screen·game의 이행 규칙과 완료 시간 정밀도 문제 | 옛 필드별 이행 표 추가. raw 없는 v1/v2 fixture 추가. 완료 시간은 2차 검토에서 아래와 같이 변경 |
| contributors 별도 도메인 | 동의. 기존 credits v1을 다시 이행하지 않음 |
| format·status·episode_count 유지 | 동의. 현재 의미를 유지하는 조건으로 범위 밖 |
| 회차 하나로 시청 시간 추정 | 사용하되 추정임을 표시. 통계 카드에 추정 문구 추가 |
| ref 없는 동명이인 병합 | 같은 응답 안에서 같은 표기의 역할만 모음. 응답·작품 간 동일성은 판단하지 않음 |

2차 검토에서 받은 의견과 반영 내용이다. `received`, 세 도메인 분리, 시즌 runtime, PR 두 개 구성은 그대로 유지한다.

| 의견 | 반영 |
| --- | --- |
| raw 없는 기존 완료 시간을 화면에서 없애고 재수집하지 말 것 | 초로 환산해 basis=legacy로 이행. `game_pending` 제거 |
| contributors 일부 원본 필드만 받은 응답에서 나머지가 사라지면 안 됨 | 항목에 `source`를 두고 원본 필드 단위로 교체. 부분 갱신 검증 추가 |

## 구현 전 확정 사항

3차 검토(코드 대조)에서 확인한 경로와 규칙이다. 위 본문과 충돌하면 이 절을 따른다.

### 추가 경로

- 새 작품 추가(`library_service.upsert_media_from_add_payload`)는 클라이언트 raw를 저장하지만 새 도메인의 근거로 쓰지 않는다. credits의 `set_credits(None)`처럼 `contributors`·`screen`·`game` 버전을 남기고 미수집으로 둔다. 그래야 이후 backfill·백업 export의 `migrate_*`가 클라이언트 raw를 사실로 변환하지 않는다.
- `fetch_add_detail`의 서버 상세 조회 조건은 `credits_collected`·`titles_ready`에 더해 새 도메인의 미수집 상태를 본다. 조회 대상 제공처에 IGDB를 추가한다. 지금은 새 게임의 플랫폼·개발사·배급사 facet이 클라이언트 raw에서 바로 생기므로, 추가하지 않으면 worker 갱신 전까지 facet이 빈다.

### 키 생략 응답

- IGDB는 값이 없는 필드를 응답에서 생략한다. 어댑터는 요청이 성공했을 때 요청한 필드가 없으면 명시적인 빈 값으로 채운다.
  - 상세: `platforms`·`involved_companies`는 `[]`, `version_title`은 `None`, `_time_to_beat`는 결과가 없을 때 `None`
  - 검색: `platforms`는 `[]`, `version_title`은 `None`
  - discover(`IGDB_GAME_FIELDS`)는 `version_title`을 요청하지 않으므로 채우지 않는다.
- 이 보완이 없으면 raw 최상위 병합(`update_media_from_detail`) 때문에 legacy 값이 지워지지 않는다.
- `/catalog/detail`은 `exclude_unset=True`로 응답한다. screen·game payload는 모든 키를 명시적으로 채워 만든다.

### 이행의 요약·facet 재계산

- `0041`·`0042`는 `0040`과 같이 변환 뒤 `derived_values`로 요약 컬럼과 facet을 다시 계산한다.
- 역방향 이행은 현재 상태를 번역하고 영향받는 facet만 다시 계산한다. 이행 전 summary·facets를 snapshot으로 복원하지 않는다(5a 구현 상태 참조).
- 여러 릴리스를 건너뛴 DB에서는 앞선 데이터 migration이 현재 코드의 `derived_values`로 facet을 비울 수 있다. 마지막 도메인 migration이 다시 계산하므로 최종 상태는 맞는다. 5a·5b는 각각 따로 배포할 수 있다.
- TV runtime만 먼저 고치는 별도 fix를 낸다면, 요약 컬럼은 저장할 때만 계산되므로 데이터 migration 또는 `sync_media_summary` 실행을 함께 둔다.

### 구조 캐시와 계약 범위

- Redis 구조 캐시 키 `provider-structure`를 `v6` → `v7`로 올린다. 올리지 않으면 revision이 바뀔 때 옛 캐시가 snapshot을 옛 형태로 다시 덮어쓴다(3번에서 v5 → v6으로 올린 이유와 같다).
- `MediaStructureOut`을 `catalog_contract.py`의 계약 root에 추가해 시즌 runtime 타입을 생성·대조한다.
- `seed_e2e.py`의 시즌 그룹 `duration_minutes`도 새 형태로 바꾼다.

### 도서 역할어 매핑

기존 `YES24_CREATOR_ROLES`의 역할어는 모두 창작 코드로 가야 한다. 그래야 도서 creator facet이 변하지 않는다. 테스트로 전체 표를 고정한다.

| 코드 | YES24 역할어 | 국립중앙도서관 접두·접미 |
| --- | --- | --- |
| author | 저, 공저, 등저, 지음, 역저 | 저자, 지은이, 글쓴이 / 지음, 저 |
| writer | 글, 등글, 스토리, 각본, 각색 | 글 / 글 |
| artist | 그림, 만화, 작화, 일러스트, 캐릭터, 사진 | 그린이, 그림 / 그림 |
| writer+artist | 글그림, 그림글, 글사진 | — |
| original_creator | 원저, 원작, 원작동화 | 원작 / 원작 |
| editor | 편, 공편, 편저, 엮음, 편역, 평역, 편집, 편집자 | 편저자, 편자, 엮은이 / 엮음, 편저, 편 |
| director | 감독 | — |
| creative_other | 애니메이션제작 | — |
| translator | 역, 공역, 등역, 번역, 옮김, 역주 | 역자, 옮긴이, 번역자, 번역 / 옮김, 번역, 역 |
| supervisor | 감수 | 감수자, 감수 / 감수 |
| other | 해설, 해제, 주해, 도움말, 기획, 추천, 채색, 컬러 | — |

- `creative_other`를 PersonRole과 창작 역할 집합에 추가한다.
- 국립중앙도서관 책임 표시는 역할어가 없는 이름에 바로 앞 역할을 이어 준다(현재 `is_creator` 상태 유지와 같다). 이런 이름을 역할 미상으로 두면 역자 뒤의 이름이 creator facet에 들어가므로 그렇게 두지 않는다.
- TMDB `Writer`는 `writer`, `Screenplay`는 `screenplay`로 각각 매핑한다.
- `national_library_creators`는 검색 결과 부제(`serializers.py`, `adapters/national_library.py`)에서도 쓰므로, 창작 역할 이름만 돌려주는 함수를 유지한다.
