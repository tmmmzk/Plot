# 작품 데이터 계약 정리 구현 계획

작성일: 2026-09-30. 기준 코드: `5dffd5a` (`develop`). 상태: 구현 계획, 기능 구현 전.

[API 필드 의미 조사](api-field-semantics-audit.md)의 AF01–AF20을 해결하기 위한 실행안이다. 작품 공통 정보, 매체·판본, 크레딧, 사용자 기록, 공개 일정을 각각 정의하고 제공처 원본을 이 계약으로 변환한다. 검색·상세·공유 화면은 이 데이터에서 필요한 응답을 만든다.

구현은 **계약 → 제공처 변환과 저장 → API와 화면 → 기존 데이터 이행 → 호환 코드 정리** 순서로 진행한다. 리뷰 단위는 6개 PR로 묶고, 세부 작업은 각 PR의 체크리스트로 관리한다. AniList 다중 성우와 TMDB 다중 배역은 PR02에서 저장·API·표시까지 연결해 먼저 검증한다. 마지막 호환 코드 제거는 전환 검증을 마친 뒤 별도 배포한다.

완료 기준은 조사한 의미 혼용을 없애고, 수집한 정보를 손실 없이 보존하며, 부족한 정보를 정확히 표현하는 것이다. 제공처에 없는 캐릭터 ID·이미지·더빙 언어는 미상으로 남긴다. 제공처 간 동일 인물·작품 자동 매칭과 추가 언어 수집은 이번 범위에서 제외한다. 이 한계 때문에 정상 조회·기록·백업이 막히지는 않게 한다.

종일 일정의 날짜 저장·시간대 표시는 #78·#79에서 완료했다. 이 계획의 PR01은 별도로 남아 있는 `formatLooseDate`의 연도·연월 표시만 고친다. 현재 코드에서 미국 서부 시간대의 `2024` → `2023-12-31`, `2024-05` → `2024-04-30`을 재확인했다. 기존 `ReleaseEvent.release_date` 구현과 이행을 다시 수행하지 않는다.

## 이번 구현의 결정

| 항목 | 결정 |
| --- | --- |
| 도메인 경계 | 기존 `media` 앱 안에서 계약·검증·서비스 책임을 분리한다. 제공처 해석은 `providers`가 맡는다 |
| 저장 구조 | 기존 `MediaItem`, `TrackingEntry`, `ReleaseEvent`를 활용하고 메타데이터 JSON에 명시적인 버전을 둔다 |
| 인물과 캐릭터 | 제공처별 ID를 가진 값 객체와 출연 관계로 표현한다. 전역 인물·캐릭터 테이블과 제공처 간 자동 병합은 후속 작업이다 |
| 작품 식별 | 기존 제공처·원래 유형·ID와 slug를 보존한다. 사용자 카테고리 변경으로 작품 식별이나 진행 단위를 바꾸지 않는다 |
| 공개 계약 | 변경되는 작품·기록·리스트·활동 응답은 명시적인 v2 API로 제공한다. 기존 API는 전환 기간에 호환 투영을 제공한다 |
| 프론트 타입 | 백엔드 공개 스키마에서 생성한다. 표시용 모델만 프론트에서 별도로 정의한다 |
| 원제 | 원제라는 근거가 있는 값만 저장한다. 표시용 `subtitle`을 원제에 복사하지 않는다 |
| 회차 | 활성 계약의 회차는 기존 `playthrough` 하나로 통일한다. 옛 `repeats`는 호환·백업 값으로 보존하고 새 의미를 추정하지 않는다 |
| 불완전한 정보 | 누락·명시적 비움·부분 응답을 구분한다. 제공처가 주지 않은 캐릭터 ID, 언어, 날짜 정밀도를 만들어 채우지 않는다 |
| 변경 범위 | 제공처 데이터의 표현·저장·소비 경로를 정리한다. 제공처 간 작품 매칭, 새 더빙 언어 수집, 진행 단위 변환은 후속 기능이다 |

기존 [작품 식별과 보관 분류 계약](../reference/provider-classification-implementation.md)의 원칙을 따른다. AniList NOVEL의 보관 분류가 book이어도 원래 manga 식별과 chapter 단위는 유지한다. Open Library Work의 기존 선택 판본도 자동 교체하지 않는다.

## 도메인과 필드 소유자

| 도메인 | 소유하는 정보 | 주요 규칙 |
| --- | --- | --- |
| Catalog | 제공처 식별, 표시 제목·원제, 설명, 장르·서지 주제어, 원어, 공통 이미지 원본 | 공급자에 관한 공용 사실. 사용자 점수·메모가 들어가지 않는다 |
| Media details | 영상 형식·runtime·화 수, 출판물·판본·ISBN·페이지, 게임 플랫폼·버전·플레이 시간 | 종류별 스키마. 작품/판본/시즌의 범위를 명시한다 |
| Credits | 캐릭터, 사람, 회사, 창작·제작 역할, 작품 내 출연 관계 | 인물 사진과 캐릭터 이미지, 출연 방식과 참여 비중을 구분한다 |
| Tracking | 사용자 상태·진행·점수·회차·날짜·메모·분류 override | 사용자별 데이터. 제공처 갱신이 임의로 덮어쓰지 않는다 |
| Release | 공개 상태, 시작·종료 날짜, 개별 공개 일정 | 부분 날짜와 정확한 날짜/시각을 구분한다. 판매 상태는 상품 정보에 둔다 |
| Presentation | 검색 부제, 카드 요약, 공유 응답, 타임라인 표시 | 위 도메인에서 파생한다. 표시 문자열을 원본 사실로 되돌려 저장하지 않는다 |

새 파일의 목표 위치는 아래와 같다. 이는 생성 예정 경로이며, 기존 파일은 관련 기능을 옮기는 PR에서 점진적으로 얇게 만든다.

```text
backend/apps/media/contracts/
  common.py          # 날짜, 식별자, 단위, 출처, 부분 응답
  catalog.py         # 공통 정보와 매체별 세부 정보
  credits.py         # 캐릭터·인물·회사·출연/제작 관계
  tracking.py        # 사용자 기록과 범위
  releases.py        # 공개 정보·일정
backend/apps/media/catalog_storage.py
backend/apps/media/catalog_projection.py
backend/apps/media/legacy_catalog.py
backend/apps/providers/normalizers/
  anilist.py tmdb.py igdb.py yes24.py
  kakao_books.py open_library.py national_library.py
frontend/src/types/generated/catalog-api.d.ts
```

계약 모듈은 ORM·HTTP·캐시·라우터를 가져오지 않는다. 제공처 normalizer는 원본을 받아 계약 객체/patch를 반환한다. 저장 서비스가 잠금과 모델 갱신을 맡고, projection은 공개 응답을 만든다. 기존 `normalization.py`의 재사용 가능한 파싱 함수는 필요에 따라 공통 helper로 옮긴다.

## 공통 스키마

다음은 구현할 타입의 의미다. 실제 Python 필드 정의와 검증, OpenAPI, 생성된 TypeScript는 PR01에서 함께 만든다.

| 타입 | 형태 | 검증과 해석 |
| --- | --- | --- |
| `MediaRef` | provider, native_type, provider_id, identifier_kind | 작품 식별. provider_id는 opaque 문자열이며 native_type은 제공처 조회 범위 |
| `EntityRef` | provider, entity_type, provider_id | character/person/company 등 ID의 종류를 함께 보존 |
| `DateValue` | precision: year/month/day/text, value | year는 YYYY, month는 YYYY-MM, day는 유효 YYYY-MM-DD. text는 해석하지 못한 원문 |
| `Duration` | minutes, scope: work/episode/season_average | 분 단위와 대상 범위를 함께 가진다 |
| `CommunityRating` | value, scale | 값·척도 보존. 공통 표시와 검색용 점수는 한 함수에서 10점으로 환산 |
| `CountFact` | value, unit, basis | 알려진 수량인지 검색 추정치인지 구분. 진행도 단위와 자동으로 동일시하지 않는다 |
| `CollectionCoverage` | state: complete/partial/unknown, scope, filters | 수집 목록의 완전성과 작품·시즌·언어 등 범위를 표현 |
| `Collection<T>` | items, availability, coverage, unavailable_reason | 목록 값과 미조회·사용 가능·미제공 상태를 구분 |
| `FieldProvenance` | provider, response_kind, source_path, scope, rule | 사실을 채택한 원본 위치·응답 종류·범위·변환 규칙. 저장·진단용이며 공개 응답은 필요한 출처만 노출 |
| `Classification` | inferred_category, override_category, effective_category, basis | 자동값과 사용자값을 분리하고 최종값은 공통 함수에서 계산 |

알 수 없는 단일 값은 `null`로 표현한다. 검색에서 가져오지 않은 필드와 상세 응답에서 실제로 비워진 필드는 patch의 필드 존재 여부로 구분한다. 빈 문자열을 모든 타입의 미상값으로 사용하지 않는다.

`Collection<T>.availability`는 `not_requested | available | unavailable`이다. unavailable의 사유는 `not_supported | not_provided`로 구분한다. 조회 실패·로딩은 별도의 조회 상태이며 데이터 없음으로 바꾸지 않는다. 저장된 목록이 있으면 갱신 실패 중에도 available 상태로 반환하고 갱신 실패/오래된 상태를 별도로 표시한다. 단일 값의 null은 미상이고, 추가 조회 가능 여부는 section별 capabilities로 판단한다.

새 enum은 unknown을 허용하고 해석 못한 원문은 source/legacy에 남긴다. `0`과 `false`를 누락으로 바꾸지 않는다. 유효하지 않은 제공처 필드 때문에 작품 전체가 열리지 않게 하지 않으며, 내부 공개 계약을 위반하는 출력은 검증에서 잡는다.

날짜는 시간대가 없는 부분 날짜와 실제 시각을 분리한다. `DateValue`의 day만 종일 일정 생성에 사용할 수 있다. 연도·연월은 원래 정밀도로 표시하고, 텍스트 날짜는 브라우저의 임의 파서에 맡기지 않는다. 연월 정렬에 쓰는 내부 정렬 키는 실제 공개일로 저장하거나 반환하지 않는다.

## 작품과 매체별 세부 정보

`CatalogRecord`는 `identity`, `titles`, `description`, `genres`, `subjects`, `original_language`, `details`, `credits`, `release`를 조합한다. 모든 매체의 필드를 하나의 평평한 optional 객체에 늘어놓지 않고 `details.kind`로 필요한 계약을 선택한다.

| 종류 | 필드 묶음 | 의미 |
| --- | --- | --- |
| screen | format, duration, episode_count, broadcast_season | 영화·TV·애니의 영상 정보. TV 시즌 번호와 방영 계절은 별도 |
| publication | chapter_count, volume_count, work_first_published, selected_edition | 만화·소설·도서의 작품과 판본 정보 |
| game | format, platforms, edition_title, completion_times | 게임 형식·버전·플랫폼·예상 완료 시간 |
| other | 식별 가능한 공통 사실, 명시적인 진행 단위 | 기존 comic/boardgame 및 원본 부족 기록의 보존 경로 |

`details.kind`는 제공처의 실제 정보로 결정한다. 사용자가 보관 카테고리를 바꿨다고 publication을 screen으로 바꾸지 않는다.

출판 판본에는 `source_ref`, `title`, `subtitle`, `publication_format`, `binding`, `physical_description`, `edition_statement`, `languages`, `identifiers`, `published_on`, `page_count`, `availability`를 둔다. YES24 치수나 해석이 불명확한 FORM_DETAIL은 `physical_description` 원문으로 보존한다. 명확한 판사항만 `edition_statement`에 넣는다.

Open Library는 Work 최초 출간일과 선택 Edition 출간일을 나눈다. 검색의 `number_of_pages_median`은 판본의 확정 페이지 수가 아닌 추정치로 표시한다. 상세 갱신으로 선택 판본이 바뀌지 않으며, 판본을 아직 선택하지 않았다면 Work의 값을 판본 사실로 만들어 넣지 않는다.

`release.primary_date`는 화면과 정렬에서 사용하는 날짜와 그 범위(work/edition/series/season)를 함께 가진다. 기존 `release_year` 컬럼은 이 선택 날짜에서 파생되는 검색용 값으로 정의한다. 판본 연도를 Work 최초 연도로 해석하지 않도록 API에 범위를 유지한다.

장르는 안정적인 키와 표시명을 분리하고, 이미 사용하던 공통 장르 매핑을 이어받는다. Open Library 주제어는 `subjects`에 둔다. 제공처별 미매핑 장르는 제공처 namespace를 가진 키로 보존한다. 기존 문자열 장르 조건은 이행표 또는 legacy 조건 읽기 경로로 보존한다.

## 캐릭터와 출연 관계

캐릭터 중심 응답과 출연자 중심 응답을 모두 표현하기 위해 다음 객체를 둔다.

```text
CharacterInfo
  ref, name, image

CharacterParticipation
  work_ref, character, participation_role, source_role

PersonInfo / CompanyInfo
  ref 또는 null, name, image 또는 null

PerformanceCredit
  work_ref, performer, character_ref 또는 null, character_name 또는 null
  performance_type: voice / on_screen / unknown
  language 또는 null, source_credit_id 또는 null
  scope, episode_count 또는 null

ContributorCredit
  contributor: person / company
  role, role_text, source
```

같은 캐릭터에 여러 성우를 연결하고, 같은 사람이 여러 배역을 맡는 관계도 보존한다. MAIN/SUPPORTING 같은 참여 비중은 캐릭터 자체의 속성이 아니라 작품과 캐릭터 사이의 관계에 둔다. ID가 없는 저자 이름은 이름만 있는 기여자로 보존하며 전역 인물로 자동 식별하지 않는다. 역할을 판별할 수 없으면 unknown과 원문을 남긴다.

| 제공처 | 변환 | 화면 |
| --- | --- | --- |
| AniList | 캐릭터 노드와 각 voice actor 관계를 모두 보존. 성우 없는 캐릭터도 보존 | 캐릭터 이미지·이름 중심, 연결된 성우를 보조 정보로 표시 |
| TMDB 영화 | 인물과 배역명을 출연 관계로 저장. 캐릭터 ID가 없으면 null | 출연자 사진·이름과 배역을 표시 |
| TMDB TV | cast의 각 `roles`를 모두 관계로 변환. credit별 출연 화 수 유지 | 출연자 하나의 여러 배역을 묶어 표시 |

현재 `_tmdb_characters`의 `roles[0]` 선택과 정규화 단계의 12개 잘라내기를 제거한다. 응답 자체의 페이지 제한은 coverage로 표시하고, 카드 12개 노출 같은 화면 제한은 표시 계층에서 적용한다. 새 스키마는 이미 받은 정보를 보존하며, 이번 작업으로 모든 제공처의 전체 출연진을 추가 조회하지는 않는다.

현재 AniList 요청은 일본어 성우로 필터링한다. 이 수집 제한을 coverage에 적는다. 해당 요청에서 확인된 일본어 관계는 ja로 표현할 수 있지만, 인물의 `languageV2`만으로 다른 작품의 실제 더빙 언어를 추정하지 않는다. TMDB는 애니 카테고리라는 이유만으로 모든 출연 관계를 voice로 바꾸지 않는다.

coverage는 캐릭터 참여·출연·제작자 목록마다 따로 둔다. complete는 기록된 필터와 작품 범위 안에서만 완전하다는 뜻이다. 일본어 관계 목록이 완전하더라도 기존 다른 언어의 관계를 삭제할 근거가 되지 않는다.

실제 공개 `credits`는 `character_participations: Collection<CharacterParticipation>`, `performances: Collection<PerformanceCredit>`, `contributors: Collection<ContributorCredit>`로 구성한다. 설명용 예시의 단순 배열을 그대로 최종 계약으로 사용하지 않는다. 페이지 일부만 받았거나 수집 완료를 증명할 수 없으면 complete로 표시하지 않는다.

각 Collection의 `coverage`는 범위별 `CollectionCoverage` 배열이다. 일본어와 다른 언어, 시리즈 집계와 시즌별 응답의 수집 상태를 하나의 complete 값으로 덮어쓰지 않는다. 프론트는 현재 표시 범위에 맞는 coverage를 사용하고, 그 전체 범위의 완료를 확인할 수 없으면 일부/미확인 상태로 표시한다.

| AniList와 TMDB에서 확인할 상황 | 저장 및 응답 규칙 |
| --- | --- |
| 성우 없는 캐릭터 | CharacterParticipation만 있어도 유효. 빈 성우를 가짜 인물로 만들지 않음 |
| 캐릭터 ID 없는 출연자 | PerformanceCredit의 character_ref는 null, 배역명은 보존. 인물 ID를 캐릭터 ID에 복사하지 않음 |
| 한 캐릭터의 여러 성우 | 인물·언어·작품 범위별 관계를 보존. 한 명을 대표로 선택해 나머지를 버리지 않음 |
| 한 인물의 여러 배역 | 각 source credit과 배역을 보존. 인물 카드는 묶어도 관계는 합쳐 없애지 않음 |
| 시즌별 성우 변경 | scope에 시즌 식별을 유지. series 집계의 출연 화 수를 특정 시즌 값으로 재해석하지 않음 |
| 같은 이름의 다른 사람 또는 제공처가 다른 동일 인물 | provider-scoped ID로 구분. 이름 비교나 서로 다른 제공처 ID의 숫자 일치로 합치지 않음 |
| voice 여부 또는 언어가 불명확함 | unknown/null. 작품 장르·원어·인물의 사용 언어로 추정하지 않음 |

관계의 저장 키는 제공처·작품 범위·source_credit_id를 우선한다. credit ID가 없으면 확인된 인물 참조·캐릭터 참조 또는 원문 배역·언어·출연 방식·범위를 조합한 내부 키를 사용한다. 이 키를 외부 캐릭터 ID로 노출하지 않는다. 구분할 수 없는 충돌은 임의로 합치지 않고 원본과 진단을 보존한다. 같은 patch 재적용 시 관계가 늘어나지 않도록 검증한다.

화면은 데이터의 entity kind와 연결 관계로 캐릭터/출연자 표시를 선택한다. 제공처별 HTTP 조회·외부 링크는 어댑터가 처리한다. 캐릭터의 상세 페이지와 실제 인물의 상세 페이지도 종류를 명시한다. `show_voice_actor_info` 설정은 voice 관계의 보조 표시에 적용하며 일반 출연진 전체를 숨기는 설정으로 확장하지 않는다.

## 제공처 변환과 부분 갱신

검색, 추천, 상세, 판본 목록, 연관 작품은 동일 제공처 normalizer를 호출한다. 원본의 종류와 수집 범위를 함께 넘겨, 서로 다른 응답에서 빠진 필드를 명시적 삭제로 오인하지 않게 한다.

| 입력 상태 | 처리 |
| --- | --- |
| 필드가 이번 응답 범위에 없음 | 저장 값을 유지 |
| 권위 있는 응답이 단일 값을 명시적으로 비움 | 해당 필드를 null로 변경 |
| 완전한 목록이 빈 배열로 옴 | 목록을 비움 |
| 검색·부분 목록이 일부만 옴 | 식별 가능한 관계를 합치고 미수신 항목을 삭제하지 않음 |
| 제공처가 빈 값의 뜻을 명확히 주지 않음 | 이전 값을 보존하고 coverage/원본에 불확실성을 남김 |
| 새로운 사실이 옛 normalized와 충돌 | 새 검증된 사실을 사용. 옛 사본의 truthy fallback으로 되살리지 않음 |

정규화 결과는 `CatalogPatch`로 적용한다. 사람/관계 목록의 병합은 provider ID·credit ID·작품 범위를 사용하고, 이름이 같다는 이유만으로 다른 사람이나 캐릭터를 합치지 않는다. 원본 patch 병합과 공개 metadata 병합 규칙을 프론트에서 다시 구현하지 않는다.

목록 교체·삭제는 해당 patch가 증명한 scope와 filters 안에서만 허용한다. 일부 페이지·실패·권한 제한 응답에는 삭제 권한을 주지 않는다. 근거가 같은 경우 상세의 확정값이 검색 추정값과 legacy보다 우선한다. 서로 다른 판본·시즌의 값은 우선순위 비교 전에 범위가 다른 사실로 분리한다. 필드별 권위와 삭제 가능 조건은 제공처 normalizer의 매핑표에 명시한다.

비동기 응답은 조회 시작 revision과 응답 범위를 함께 전달한다. 더 오래된 응답이 늦게 도착하면 최신 저장값을 덮어쓰지 않고 재판정/재조회한다. 네트워크 요청은 DB 잠금 밖에서 수행한다. 검색의 비어 있지 않은 값도 상세 확정값을 무조건 덮어쓰지 않는다.

제공처별 필수 변환은 다음과 같다.

| 제공처 | 핵심 변환 |
| --- | --- |
| TMDB | original title, native movie/TV 식별, 원어, lifecycle, runtime 범위, production/director/creator 역할, 모든 cast roles |
| AniList | native title, 원작·영상/출판 형식, 부분 날짜, 캐릭터·성우 관계와 수집 범위, 원래 진행 단위 |
| YES24 | 저자 역할, 판매 상태, 매체·제본·물리 설명·판사항, ISBN·페이지·출간일 |
| Kakao | 저자·출판사·판매 상태·ISBN 배열, 부분 갱신의 누락/비움 |
| 국립중앙도서관 | 저자/번역 등 원문 역할, 서지 매체·판사항·물리 설명·권차·총서, 실제/예정 출간일 출처 |
| Open Library | Work/Edition 경계, 선택 판본 보존, 부제, 주제어, 다국어 판본, 확정/추정 페이지 수 |
| IGDB | 개발사/배급사 역할, 플랫폼, 버전 제목, 관계 코드/라벨, rating 척도, 완료 시간 단위 |
| 옛 Naver Books | 저장 원본·백업을 읽는 변환만 유지 |

도서의 원제는 원본에 명확한 근거가 없으면 null이다. 도서 저자나 IGDB 플랫폼을 원제로 채우지 않는다. 관계는 `relation_type`, `label`, `source_relation`으로 구분하며 추천은 `recommendation` 종류로 표현한다.

식별자는 `identifier_kind`로 provider ID, ISBN, URL, 제어번호, legacy title을 구분한다. 기존 ID를 일괄 재작성하지 않는다. 새 추가 요청에는 안정적인 식별자를 요구하고 제목만 있는 검색 결과는 추가 불가 사유를 제공한다. 옛 제목 fallback 기록과 백업은 읽고 보존한다. 상세 조회가 지원되지 않는 URL/제어번호 식별자는 capabilities에 표시해 무의미한 재조회 반복을 막는다.

## 저장과 파생 데이터

제목·원제·제공처 식별·기본 포스터는 기존 모델 컬럼이 소유한다. 나머지 검증된 작품 사실은 버전 있는 JSON이 소유한다. 공개 `CatalogRecord`는 둘을 조합한다. 동일한 제목을 모델과 catalog JSON 양쪽의 독립된 원본으로 유지하지 않는다.

```text
MediaItem.metadata
  schema_version: 2
  raw: 제공처 원본
  catalog: 검증된 CatalogFacts
  sources: 필드별 FieldProvenance
  sync: 상세 갱신 시각·실패·수집 범위
  legacy: 해석하지 못한 옛 값과 이행 출처
```

`CatalogFacts`는 컬럼이 소유하지 않는 description, genres, subjects, original_language, details, credits, release 등을 묶는다. 그 안의 `details`만 매체별 세부 정보다. raw는 응답 종류와 수집 범위를 함께 보존하고, 부분 응답을 작품 전체의 원본으로 취급하지 않는다.

`legacy`는 공개 정상 필드의 fallback으로 사용하지 않는다. 원본이 부족한 문자열을 보존하고 이후 재판정할 수 있게 하는 영역이다. v2 데이터에서는 조회 때마다 raw와 옛 normalized를 다시 섞지 않는다. v1 데이터 읽기는 `legacy_catalog`에서만 변환한다.

`catalog_storage`가 추가·상세 갱신·가져오기·backfill에서 사용하는 검증과 저장 규칙을 소유한다. 일반 새로고침, 신규 백업 항목 생성, 기존 작품을 보존하는 백업 병합의 정책은 호출 목적에 맞게 명시한다. 기존 작품이 있다는 이유로 다른 사용자의 공용 작품 정보를 백업 내용으로 덮어쓰지 않는다.

메타데이터를 갱신할 때 모델 컬럼·catalog·요약 컬럼·facet을 같은 트랜잭션에서 맞춘다. `MediaItem.save()`와 요약 동기화도 v2 parser를 사용하도록 연결한다. 기존 bulk update 제한을 유지하고, media → tracking entry → episode watch 잠금 순서와 상세 갱신 revision 검사를 지킨다.

작품 전체 필터용 요약과 사용자 기록별 요약은 구분한다. 사용자 분류는 공용 MediaItem facet에 쓰지 않는다. 총량 재조정은 기존 사용자 지정 총량 보존 규칙을 유지한다. backfill 자체는 사용자 진행도·점수·회차·메모·날짜를 변경하지 않으며 일반 상세 갱신과 별도 모드를 사용한다.

구조 snapshot에도 schema 버전을 둔다. 캐시 키에는 계약 버전을 포함하고 `structure_revision`은 새 sync 위치를 읽는다. 구버전 snapshot은 변환하거나 캐시 미스로 처리하되 외부 API 장애 중에도 저장된 기본 작품 정보가 열려야 한다.

## API와 프론트 전환

최종 공개 응답의 기본 구성은 다음과 같다. library detail은 이 묶음을 조합하며 검색·목록은 필요한 부분만 가진 별도 스키마를 사용한다. 모든 응답에 전체 상세 객체를 넣지는 않는다.

```text
catalog
  identity                 제공처와 원래 작품 식별
  titles                   표시 제목과 원제
  description / genres / subjects / original_language
  details                  kind: screen | publication | game | other
  credits                  character_participations / performances / contributors
  release                  공개 상태와 정밀도·범위가 있는 날짜
tracking                   내 상태·진행·단위·점수·회차·메모
classification             자동 분류·사용자 지정·최종 분류
summary                    표시용 문구
capabilities               추가·상세·캐릭터/인물 조회 등의 지원 여부
```

사용자 분류가 anime라고 해서 credits를 캐릭터형으로 강제하지 않는다. AniList와 TMDB의 영상은 모두 screen 세부 정보를 사용할 수 있고, 크레딧의 실제 개체와 관계에 따라 화면을 구성한다.

의미와 형태가 바뀌는 작품 API는 `/api/v2/media/...`로 제공한다. bootstrap의 library 부분과 공유 리스트 JSON도 v2 응답을 둔다. 인증·권한·CSRF·rate limit 검사는 기존 정책을 공유하고, 새 라우터는 같은 서비스 함수를 사용한다.

| 응답 | 조합 |
| --- | --- |
| Search/Discover item | CatalogPreview + 표시용 summary + 조회 capabilities |
| Catalog detail | CatalogRecord + 공개 이미지 URL |
| Library detail | CatalogRecord + TrackingRecord + Classification + 사용자 artwork |
| Library/list summary | CatalogSummary + 필요한 tracking 요약 + 표시용 summary |
| Shared list | 공개 제목·카테고리·이미지 등 기존 공개 범위의 요약 |
| Timeline | kind별 TimelineDisplayPayload |

공유 응답에는 필요 이상의 tracking·메모·원본 metadata를 넣지 않는다. 목록 응답에 credits/raw 전체를 실어 보내지 않는다. 이미지 원본은 저장용이며, 공개 응답에는 기존 proxy와 사용자 artwork 적용 규칙을 유지한다.

작품 추가 입력은 `selection`과 `tracking`으로 나눈다. selection에는 작품 식별과 검증 가능한 seed만 받는다. 제공처 원본/서버 캐시를 normalizer로 해석하고, 부제·카드 요약·사용자 artwork를 작품 사실로 저장하지 않는다. 원본이 부족한 연관 작품은 명시적 제목 seed와 식별자만 저장하고 상세 보강 상태를 표시할 수 있다.

클라이언트가 제공처 원본처럼 보이는 JSON을 보냈다는 이유로 공용 사실로 신뢰하지 않는다. 서버가 조회했거나 서버 캐시에 있는 원본을 사용한다. 검증할 수 없는 제목 seed는 출처와 보강 필요 상태를 기록하고, 기존 공용 작품의 확정 정보를 덮어쓰지 않는다.

신규 공개 스키마는 기존 Ninja/Pydantic 기반으로 정의하고 OpenAPI를 파일로 내보낸다. 프론트 타입은 버전을 고정한 `openapi-typescript` 개발 의존성으로 생성한다. 이 도구는 OpenAPI 3.0/3.1과 discriminator를 지원하며 로컬 스키마 파일에서 타입을 생성할 수 있다. [공식 문서](https://openapi-ts.dev/introduction)

생성 타입은 API 계층에서 가져오고, 화면용 이름/요약/카드 모델은 별도 함수에서 만든다. CI는 스키마·생성 타입의 미반영 diff를 검출한다. 새 공유 계약 파일은 `.github/workflows/container-images.yml`과 `ci-shared-files.test.cjs` 양쪽의 변경 감지 목록에 등록한다. JSON Schema·TypeScript 타입 일치와 런타임 값 검증은 각각 검증한다.

프론트 API 함수와 React Query 키에 계약 버전을 반영한다. 신규 화면은 v2만 읽고 필드별로 v1 fallback을 흩뿌리지 않는다. 이행 기간의 v1 해석은 서버 호환 모듈에 모은다. 구 API의 legacy 필드와 신규 필드가 서로 다른 저장 쓰기 경로를 갖지 않도록 한다.

기존 API 입력도 새 writer를 사용할 때는 같은 사실 검증을 거친다. 구 클라이언트가 보낸 `subtitle`은 원제의 근거로 인정하지 않으며, 식별자와 제목 seed를 보존하고 제공처 원본으로 보강한다. 새 저장 구조가 구 API의 필드 오용을 다시 받아들이지 않도록 호환 요청을 별도 테스트한다.

### 화면 표시와 실패 처리

| 데이터 상태 | 화면 규칙 |
| --- | --- |
| 알려진 단일 값 | 단위·범위를 함께 표시. 0과 false도 유효한 값이면 표시 |
| 미상인 단일 값 | 선택 정보 행은 생략. 필수 사용자 입력의 미상과 혼동하지 않음 |
| 목록 not_requested | 필요한 상세 화면에서 capability가 있을 때 조회. 조회 중에만 로딩 표시 |
| 목록 unavailable | 일반 정보 행은 생략. 열린 상세 영역에서는 미제공을 안내하며 자동 재조회 반복 금지 |
| available + complete + 빈 목록 | 확인된 범위에서 정보 없음. 작품 전체에 존재하지 않는다고 확대 해석하지 않음 |
| available + partial/unknown | 받은 항목을 표시하고 수집 제한을 안내. 추가 조회 기능이 있을 때만 더 보기 제공 |
| 갱신 실패 + 기존 값 있음 | 기존 값을 계속 표시. 실패 상태와 재시도 경로를 별도로 제공 |
| 이미지 없음 또는 로딩 실패 | 같은 entity kind의 placeholder. 인물 사진을 캐릭터 이미지로 대체하지 않음 |

캐릭터 참여가 있으면 캐릭터 카드를 만들고 참조가 일치하는 출연 관계를 연결한다. 캐릭터 카드에 연결되지 않은 출연 관계는 출연자별로 묶어 별도 표시한다. 두 형태가 함께 있어도 어느 한쪽을 버리지 않는다. 카드별 배역 목록·성우 목록과 서버의 관계 수를 대조한다. voice로 확인된 관계만 성우로 부르고 unknown은 출연/배역으로 표시한다.

상세 링크는 entity_type과 ref로 결정한다. 인물/캐릭터 상세 API가 없는 경우 링크를 비활성화하고 기존 표시는 유지한다. 외부 링크를 위한 제공처 분기와 표시 의미를 바꾸는 분기를 구분하며, 후자는 새 UI에서 제거한다.

## 사용자 기록과 조회 규칙

- `TrackingRecord`는 `scope: work | season`, `playthrough`, `progress(value/total/unit)`, 사용자 score·상태·날짜·메모를 가진다. 시즌 0은 정상적인 specials로 보존한다.
- TV 부모 요약에는 `summary_scope`와 실제로 대표하는 `source_season_entry_id`를 함께 제공한다. 전체 시리즈 합계로 읽히지 않게 하고 통계는 현재처럼 부모/시즌 중복을 제외한다.
- 사용자 분류는 inferred/override/effective로 분리한다. 사용자 override를 비우면 자동 분류로 돌아가며, 보관 분류 변경이 provider ID와 진행 단위를 바꾸지 않는다.
- 신규 요청·응답에서 회차는 `playthrough`를 사용한다. `repeats` 값을 playthrough로 덮어쓰거나 임의의 반복 횟수로 재해석하지 않는다. 새 UI의 readonly 회차 값은 저장 요청에 포함하지 않는다.
- 스마트 리스트 새 계약은 `playthrough`, `progress_percent`, `duration_minutes`, `community_score`처럼 의미와 단위를 명시한다. 옛 `repeats` 규칙은 현재와 동일하게 최신 playthrough 조건으로 변환한다.
- 스마트 리스트 조건의 creator/studio/publisher는 역할 있는 credit에서 파생하되 기존 규칙의 매칭 범위를 보존한다. 역할별 세부 조건은 이행 후 확장할 수 있다.
- 타임라인은 원본 이력 타입과 분리한다. 메모 변경은 `had_notes/has_notes`, 진행 변경은 `before/after/unit`, 에피소드 시청은 실제 episode 번호를 가진다. 원본 활동 payload와 메모는 사용자 이력·백업에서 보존한다.
- 공개 일정은 #79의 `precision + release_date/airs_at` 모델을 사용한다. date 정밀도에서는 release_date를 읽고, 정렬용 airs_at을 실제 공개 시각으로 표시하지 않는다.
- 알림의 매체 필터는 현재의 원래 작품 유형 기준을 명시한다. 카테고리 기준 알림이라는 새로운 의미로 조용히 바꾸지 않는다.

## 구현 순서와 PR 완료 조건

| PR | 작업과 주요 파일 | 의존성 | 완료 조건 |
| --- | --- | --- | --- |
| 01 | 공통 계약·표시 날짜 수정. contracts, `format.ts`, OpenAPI export·TS 생성·CI | 없음 | 날짜 정밀도·종류별 유효/무효 값·미상 상태가 검증되고, API 경로와 소비처의 전환표가 있음 |
| 02 | 제공처 변환과 공통 저장. AniList/TMDB, 도서 4개/IGDB/Naver, patch·reader/writer·summary/facet·snapshot | 01 | 아래 대표 경로 검증 통과. 전체 제공처의 매핑·병합·동시 갱신·판본/총량 보존 확인. writer는 운영에서 비활성 |
| 03 | v2 검색·추천·추가·작품 상세와 캐릭터/출연자 상세 UI | 02 | 모든 추가 경로가 같은 계약 사용. 혼합 출연 정보·빈 값·부분 목록·실패·이미지 대체·설정별 표시가 검증됨 |
| 04 | v2 tracking·분류·TV 부모/시즌·회차와 리스트·공유·활동·bootstrap | 02·03 | 사용자 격리·기존 규칙 결과·통계·공개 일정 대조. 변경 대상 소비처의 v2 연결 완료 |
| 05 | 백업 v2/v1 reader·이행/rollback 명령 완성·전체 검증·배포 | 02–04 | 백업 왕복·복구 리허설 후 writer 활성화. 기존 데이터 판정과 이행 결과 대조 완료 |
| 06 | 구 API DTO·옛 normalized fallback·제공처 해석 UI 제거 | 05의 종료 조건 충족 | 신규 경로에 legacy 의존 없음. v1 백업 reader·판단 불가 원문·필요한 기존 식별 링크 보존 |

각 PR 안에서 날짜, 계약, 영상 변환, 도서/게임 변환, 저장, 작품 화면, 출연 화면, 기록, 목록/활동, 백업/이행, 배포, 호환 정리의 12개 작업을 체크한다. 이들을 각각 독립 PR로 강제하지 않는다. PR02의 변경량이 리뷰를 방해하면 도서/게임 변환을 추가 PR로 분리할 수 있지만, 기본 실행안은 위 6개다.

PR01에서 현재 코드의 API 경로·스키마와 프론트 소비처를 유지/변경/호환 종료로 분류하는 전환표를 작성한다. [조사 당시 필드 목록](../archive/api-field-inventory.md)의 113개 Ninja 경로를 모두 새로 만드는 것은 아니다. 경로와 필드 선언은 현재 백엔드 라우터·Schema를 AST로 추출하고 OpenAPI와 대조한다. 스키마 없는 응답과 Django 공유 뷰는 별도로 확인한다. 변경 대상마다 새 스키마, 호출 화면/worker, 권한, 테스트, 제거 조건을 연결하고 완료되지 않은 소비처가 없는지 PR04와 PR06에서 확인한다. 아카이브 목록은 조사 근거로 보존하고 현재 API 명세처럼 갱신하지 않는다.

### PR02에서 먼저 통과할 대표 경로

1. 합성 원본으로 AniList 캐릭터 2명·성우 여러 명·성우 없는 캐릭터, TMDB 출연자 1명의 배역 2개·캐릭터 ID 없음·미상 언어를 준비한다.
2. normalizer → 공통 writer → DB 재조회 → v2 projection과 최소 상세 조회 API를 실제 코드로 연결한다. source credit, scope, 이미지 종류와 관계 개수가 저장 전후에 일치해야 한다.
3. 이 API 출력으로 프론트의 실제 출연 정보 표시 함수/컴포넌트를 테스트한다. PR03에서 사용할 최소 컴포넌트를 이 단계에 포함하며 운영 화면 전환은 아직 하지 않는다. 프론트 전용으로 모양만 맞춘 가짜 응답을 별도 작성하지 않는다.
4. 검색 응답, 일본어 일부 목록, 권위 있는 빈 목록, 실패 응답, 늦게 도착한 상세 응답을 순서대로 적용한다. 무관한 관계가 삭제되지 않고 동일 patch 재실행으로 중복이 생기지 않아야 한다.
5. 같은 인물의 시즌별 배역, 같은 이름의 다른 인물, 캐릭터형/출연자형이 섞인 목록, 이미지 없음, 성우 표시 설정 해제까지 확인한다.

이 경로가 실패하면 계약과 병합 규칙을 먼저 고치고 도서/게임과 전체 화면으로 확장한다. 제공처별 변환 단위 테스트만 통과한 상태를 저장·표시까지 검증된 것으로 간주하지 않는다.

PR02에서 원본 유무·식별 가능성·잠재 충돌을 읽는 dry-run 명령도 마련한다. 접근 가능한 DB가 있으면 분포를 먼저 확인하고, 없으면 fixture 결과와 미측정 상태를 구분한다. 실제 배포 DB의 점검·백업·복구 리허설은 PR05의 writer 활성화 전에 반드시 수행한다.

새 writer와 v2 화면은 테스트 환경에서 먼저 활성화한다. 운영 쓰기와 새 프론트의 기본 전환은 PR05에서 수행한다. 요청 경로·worker·백업 import가 서로 다른 구/신 normalizer로 쓰지 않도록 같은 저장 서비스로 모은다. 구 API 지원 종료 버전은 릴리스 문서에 명시하며, PR05와 같은 배포에서 호환 reader와 구 API를 즉시 지우지 않는다.

## 기존 데이터와 백업 이행

### 판정과 보고

기존 `MediaItem`, metadata raw/normalized, 구조 snapshot, 스마트 리스트 규칙, 회차 값을 읽는 점검 명령을 먼저 구현한다. 기본 실행은 read-only dry-run이다. 보고서는 제공처·원본 유무·판정 종류별 건수, 변경 전후 요약, 판단 근거를 포함하고 토큰·개인 메모·원본 전체를 로그에 출력하지 않는다.

| 판정 | 처리 |
| --- | --- |
| 원본으로 의미를 확정할 수 있음 | 새 계약으로 변환 |
| 원본은 부족하지만 기존 필드 의미가 검증됨 | 출처를 legacy로 표시해 보존 |
| 저자/플랫폼/원제/부제를 구별할 수 없음 | 새 원제에 넣지 않고 legacy 영역에 원문 보존 |
| 잘못된 날짜·알 수 없는 상태·ID | 원문 보존, 해당 정규 필드는 null/unknown, 보고서에 기록 |
| 기존 판본 선택·사용자 지정값과 충돌 | 자동 덮어쓰기 없이 별도 판정 대상으로 남김 |

### 실행과 재실행

실행 명령은 제공처·ID 범위·batch size·resume 위치를 받을 수 있게 한다. 항목마다 원래 revision/hash를 확인하고 media 잠금 안에서 변환한다. dry-run 이후 다른 요청이 바꾼 항목은 충돌로 건너뛰고 재판정한다. 이미 같은 버전으로 변환된 항목은 건너뛰며, 실패 항목을 재실행할 수 있다.

변경 전 이미지와 변경 후 revision을 이행 journal에 남긴다. journal의 저장 위치·읽기 권한·보존 기간은 배포 절차에 명시한다. rollback은 변경 후에도 그대로인 행만 복원하고, 이후 새로 작성된 사용자 데이터를 덮어쓰지 않는다. 전체 DB snapshot은 이행 전에 확보한다.

대량 처리 중 외부 API를 호출하지 않는다. 원본이 부족한 항목은 보존·표시하고 기존 worker의 별도 상세 갱신 경로에서 보강한다. 대량 backfill은 사용자 tracking 이벤트나 자동 완료 날짜를 새로 생성하지 않는다.

### 백업 호환

새 export는 `plot-data-export` version 2로 하고, import는 version 1과 2를 받는다. v1 문서를 우선 내부 v2 계약으로 변환한 뒤 공통 검증을 통과시킨다. 원제·판본·일정·역할·회차에 같은 변환 규칙을 적용한다.

v2 백업에는 명확한 도메인 값과 원본/해석 불가 legacy 값, 기존 외부 ID·부모 회차 관계·활동 원문을 보존한다. 기존 `repeats`는 legacy 값으로 왕복하며 playthrough와 같게 만들지 않는다. 기존 작품과 일치하면 현재의 공용 작품 정보 보존 정책을 따른다. 한 사용자의 백업 복원이 다른 사용자의 작품·기록을 변경하지 않는지 검사한다.

새 포맷 도입 후 코드 rollback의 기준은 **v1/v2를 모두 읽는 호환 릴리스**다. v2를 모르는 이전 릴리스까지 되돌리려면 별도의 데이터 복구가 필요하다는 점을 운영 절차에 적는다.

v2 쓰기를 시작한 뒤 전환을 중단해도 v2 행에 구 writer를 다시 적용하지 않는다. 호환 릴리스에서 기존 UI/API를 제공하고 v2 저장을 읽고 보존하는 경로를 유지한다. backfill만 중지하는 것과 저장 데이터를 되돌리는 작업을 구분한다. writer 활성화 직전에도 DB 복구 지점을 확보한다.

## 검증 계획

변환은 DB·외부 네트워크 없는 fixture 테스트로, 저장은 실제 DB 트랜잭션 테스트로, API는 권한과 DTO까지 포함한 통합 테스트로 검증한다. 화면 테스트는 새 계약을 받는 실제 렌더링과 저장 payload를 확인한다.

| 사례 | 필수 확인 |
| --- | --- |
| AniList 애니, 캐릭터 여러 명·성우 여러 명 | 캐릭터/인물 이미지 분리, 관계·언어 출처·coverage, 성우 없음 허용 |
| TMDB 애니 영화와 실사 영화 | 모두 출연 관계로 읽고 애니 분류만으로 voice를 확정하지 않음 |
| TMDB TV 한 사람의 여러 roles | 각 배역·credit·episode_count 보존, 화면 묶음 표시 |
| AniList NOVEL | book 분류와 manga 식별·chapter 진행 단위 공존 |
| YES24·Kakao 판매중/품절, 치수·제본 | lifecycle/작품 형식으로 들어가지 않음 |
| 국립중앙도서관 복합 서지값 | 판사항과 원문 물리 설명·권차·총서 분리, 불명확한 값 보존 |
| Open Library Work/Edition·다국어·추정 페이지 | 선택 판본 고정, 최초/판본 출간일 구분, 언어 배열과 페이지 근거 보존 |
| IGDB 검색과 연관 판본 추가 | 플랫폼·버전명을 원제로 저장하지 않고 회사 역할·관계를 유지 |
| 빈 상세·부분 목록·명시적 삭제 | 보존/병합/삭제가 응답 범위에 따라 달라지고 옛 normalized가 되살아나지 않음 |
| 필터·시즌·응답 도착 순서 | 다른 언어/시즌 보존, 상세보다 늦은 검색으로 값 퇴행 없음, revision 충돌 재판정 |
| 동일 patch·ID 충돌·미상 개체 | 반복 적용 멱등성, 동명이인 분리, 제공처 간 병합 없음, 가짜 캐릭터 ID 생성 없음 |
| 프론트 수집 상태와 혼합 출연 목록 | 빈 목록/미제공/로딩 구분, 0/false 표시, 실패 시 기존 값 유지, 연결되지 않은 관계도 표시 |
| 날짜 year/month/day/text·unknown | 한국/미국 서부, 경계 연월, 윤일·잘못된 날짜, 공개 일정 exact date 제한 |
| 점수·runtime | 10/100 척도와 work/episode/season_average 범위를 표시·필터·통계에서 일치시킴 |
| 분류·개인 artwork·TV 기록 | 사용자 격리, 원래 식별·단위·사용자 총량 보존, 부모/시즌 중복 제외 |
| 스마트 리스트 | v1 규칙 변환 전후 작품 집합과 정렬·제한 결과 일치 |
| 활동·공유 | 메모 원문이 공개 표시 payload에 들어가지 않으며 카테고리 이름의 뜻이 일치 |
| v1/v2 백업·backfill | 원제 판단 불가·repeats 불일치·시즌 0·중단·동시 갱신·재실행·rollback |

기존 테스트 파일은 담당 기능별로 확장한다. 특히 `tests_classification.py`, `tests_metadata_refresh.py`, `tests_media_summary.py`, `tests_book_details.py`, `tests_smart_lists.py`, `tests_calendar.py`, `tests_icalendar.py`, core 백업 테스트, `media-metadata.test.cjs`, `character-presentation.test.cjs`, `tracking-edit-dialog.test.cjs`를 연결한다.

브라우저 E2E는 기존 격리 스택에 AniList형 캐릭터, TMDB형 출연자, 도서 판본과 날짜 사례를 시드한다. 제공처 HTTP 조회·검색/연관 작품 추가의 전체 변환 경로는 backend API 통합 테스트에서 외부 HTTP를 fixture로 대체해 검증한다. 브라우저 테스트 성공을 실 제공처 수집 성공으로 보고하지 않는다. 실 API 표본 검증은 자격 증명과 제공처 상태가 허용할 때 별도 결과로 기록한다.

각 PR은 변경 영역의 테스트를 먼저 실행한다. 전환 PR에서는 현재 CI 기준의 backend migration 검사와 전체 테스트, frontend lint/test/build, e2e lint와 전체 브라우저 흐름을 수행한다. 실행 기준은 [CI](../../.github/workflows/container-images.yml)와 [E2E 안내](../../e2e/README.md)를 따른다. OpenAPI/생성 타입 검사를 함께 추가한다.

## 배포와 종료 조건

1. v1/v2 reader, 기존 API, 새 API를 가진 호환 서버를 배포한다. API·캐시 버전 구분을 함께 적용한다. 현재 writer는 유지하며 저장 데이터의 dry-run 분포를 확인한다.
2. 테스트·백업 왕복·복구 리허설을 통과한 뒤 v2 writer를 활성화한다. 기존 API 요청도 같은 writer로 들어가도록 한다. 이 시점부터 새로 갱신되는 항목은 v2로 저장한다.
3. 새 프론트를 배포한다. v2 응답은 아직 이행하지 않은 기존 데이터도 호환 변환해 읽을 수 있어야 한다. 프론트 전환이 늦어져도 구 API의 읽기·쓰기가 동작해야 한다.
4. snapshot과 journal을 준비하고 backfill을 batch로 실행한다. 충돌·실패·판단 불가 건수를 대조한다.
5. 요약·facet을 대조하고 구 구조 snapshot·제공처 캐시를 재구축하거나 만료한다. 새 프론트의 React Query 버전과 함께 목록/필터/일정/통계 결과를 비교한다.
6. 아래 조건을 충족하고 구 API 지원 종료를 명시한 릴리스에서 호환 DTO와 정상 조회의 legacy fallback을 제거한다.

종료 조건은 다음과 같다.

- AF01–AF20 각각의 구현 또는 명시적 보존 정책과 테스트가 있다.
- 원제·판매 상태·물리 사양·주제어·인물/캐릭터가 다른 뜻의 필드에 저장되지 않는다.
- 제공처별 문자열 해석이 어댑터와 제한된 legacy 변환 모듈에 모여 있다.
- 최신 스키마 데이터의 읽기·쓰기·요약이 옛 normalized fallback에 의존하지 않는다.
- 제공처별 추가→갱신→리스트/공유→export/import 결과가 같은 의미를 유지한다.
- 이행 대상 전체가 converted/preserved/conflict/error로 집계되고, 미처리 오류와 설명 없는 차이가 없다. 판단 불가 원문은 유실되지 않는다.
- 사용자 기록·기존 식별·선택 판본·개인 artwork·종일 공개 날짜의 기존 보장 조건이 유지된다.
- 생성 타입과 공개 계약이 일치하고 구 응답을 요구하는 앱 소비 경로가 남아 있지 않다.
- 대표 경로의 저장 전후 관계 수, 반복 갱신 결과, 실제 화면 출력이 일치한다. 미상·부분 응답을 완전한 사실로 표시하지 않는다.
- API 소비처 전환표에 미완료 항목이 없고, 복구 리허설을 통과했다. 운영 쓰기를 활성화하기 전까지 확인되지 않은 데이터 영향 건수는 미측정으로 명시한다.

## 조사 항목과 구현 연결

| 조사 항목 | 구현 PR |
| --- | --- |
| AF01 원제 | 01–03·05 |
| AF02 캐릭터·배우·성우 | 01–03·05 |
| AF03 판매/작품 상태 | 01–03 |
| AF04 형식/판사항/물리 사양 | 01–03 |
| AF05 repeats/playthrough | 04·05 |
| AF06 카테고리/native type | 03·04 |
| AF07 활동 payload | 04·05 |
| AF08 장르/주제어 | 02–04 |
| AF09 부분 날짜 | 01–04 |
| AF10–AF11 사람·회사 역할 | 01–04 |
| AF12–AF13 판본·언어 | 01–03·05 |
| AF14 runtime 범위 | 01–04 |
| AF15 TV 부모/시즌 | 04·05 |
| AF16 분류 출처 | 03·04 |
| AF17 누락/비움/부분 응답 | 01–03 |
| AF18 타입/JSON/백업 계약 | 01–06 |
| AF19 식별자 fallback | 01–03·05 |
| AF20 관계 코드/표시문구 | 02·03 |

실제 DB 영향 건수와 dry-run 판정 결과는 PR02부터 조사하고 PR05의 운영 전환 전에 확정한다. 이 계획을 작성한 시점에는 운영 데이터 이행·기능 코드 변경·새 의존성 설치를 수행하지 않았다.
