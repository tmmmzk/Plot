# API 필드 의미 전수 조사

조사일: 2026-09-30. 기준 커밋: `5dffd5a` (`develop`). 상태: 조사 기록, 후속 계약 1–8번으로 AF01–AF20 처리 완료. 상태 갱신: 2026-10-06.

**원제 외에도 같은 유형의 문제가 여러 곳에 있다.** 다른 개념을 같은 필드에 넣는 사례 8개와 날짜 정밀도에 따른 표시 오류 1개를 확인했다. 별도로 역할·범위·출처·타입 계약을 보강할 항목 11개를 정리했다. 서로 다른 매체를 공통 형식으로 표현하는 정상적인 사례도 대조했다.

앞선 [구조 조사](structure-audit.md)의 S01–S11을 조사 기준 커밋에서 재확인하고, 검색 이외의 공유·활동·스마트 리스트·백업 API까지 범위를 넓혔다. 이 문서의 AF 번호는 조사 항목이며, 항목 하나에 여러 필드가 포함될 수 있다.

최종 스키마·구현 순서·완료 조건은 [작품 데이터 계약 구현 계획](catalog-contract-implementation-plan.md)에서 관리한다. 이 문서는 조사 근거로 유지하며, 각 항목의 수정 방향보다 최종 계획의 계약·이행 규칙을 우선한다. 전체 항목을 한 번에 구현하지 않으며 이번 기능 묶음과 후속의 경계도 최종 계획의 항목별 표를 따른다.

## 현재 상태

아래는 조사 이후 처리 범위다. 이어지는 발견 사항·코드 경로·재현 결과는 조사 당시의 스냅샷이며, 현재 API 명세로 사용하지 않는다. 1–3번은 v0.12.0, 4번은 v0.13.0, 5번은 v0.14.0, 6·7번은 v0.15.0, 8a–8b-4는 v0.16.0으로 릴리즈했다. 8c에서 AF07을 처리하고 20개 항목을 그때의 코드와 다시 대조했다.

| 항목 | 현재 상태 | 처리 범위와 후속 |
| --- | --- | --- |
| AF01 원제 | 완료 | 2번. 표시 부제와 검증 원제 분리. 8b에서 표시 부제(`subtitle`)를 응답에서 없애고, 화면이 원제·저자·플랫폼 필드로 부가 정보 줄을 만듦 |
| AF02 캐릭터·배우·성우 | 완료 | 1번. 개체와 출연 관계·참여 비중·수집 범위 보존 |
| AF03 판매/작품 상태 | 완료 | 3번. 상품 판매 상태 분리 |
| AF04 형식/판사항/물리 사양 | 완료 | 3번. 출판 매체·제본·물리 설명·판사항 분리 |
| AF05 repeats/playthrough | 완료 | 4번. 현재 회차는 `playthrough`, 옛 값은 DB·이력·백업 보존. 스마트 리스트 DSL의 `repeats` 이름 유지 |
| AF06 공유 분류/native type | 완료 | 4번. 최종 분류와 원래 유형을 별도 표현 |
| AF07 활동 payload | 완료 | 8c. 타임라인과 작품 활동 이력이 같은 공개 변경 값 `change: {before, after}`를 씀. 메모는 있었는지만 주고 원본 payload는 DB·백업에만 둠. 회차 시청은 `episode: {number, title}`로 따로 두고, 진행 변경에서 회차 번호를 만들지 않음 |
| AF08 장르/주제어 | 완료 | 3번에서 Open Library 주제어를 `publication.subjects`로 분리. 7번에서 장르를 `catalog.overview`로 옮기고 8b에서 응답 장르를 장르 필터와 같은 이름으로 통일. 8c 대조: 장르는 AniList·TMDB·IGDB의 장르 필드에서만 오고 서지 주제어는 섞이지 않음 |
| AF09 부분 날짜 | 완료 | 출판 날짜 정밀도는 3번. 8b에서 구조 응답의 시즌·회차·판본 날짜를 정밀도 있는 날짜 객체로 바꾸고 `formatLooseDate`를 없앰 |
| AF10 사람 역할 | 완료 | 출연 역할은 1번, 저자·감독·크리에이터 등은 5번(v0.14.0) |
| AF11 회사 역할 | 완료 | 5번(v0.14.0). 애니 스튜디오·제작사·방송사·개발사·배급사 역할 보존 |
| AF12 작품/판본 범위 | 완료 | 3번. Work와 선택 Edition, 날짜·수량 범위 구분 |
| AF13 원어/판본 언어 | 완료 | 다국어 판본은 3번, 영상 원어는 5번(v0.14.0) |
| AF14 runtime 범위 | 완료 | 5번(v0.14.0). 작품/회당 범위와 근거, 시즌 평균 |
| AF15 TV 부모/시즌 | 완료 | 4번. 기록 범위와 대표 시즌·회차. 8a부터 기록 응답의 `scope` |
| AF16 분류 출처 | 완료 | 4번. 자동·사용자 지정·최종 분류 |
| AF17 누락/비움/부분 응답 | 완료(v0.15.0) | 기록 입력의 생략/null 구분은 4번. 7번에서 남은 작품 필드도 `received` 규칙으로 저장. 8b-4에서 카탈로그 화면이 상세 응답만 써 화면 병합을 없앰 |
| AF18 타입/JSON/백업 | 완료(v0.15.0) | 변경 도메인의 OpenAPI·생성 타입과 백업 v1/v2 검증. 7번에서 네 응답이 같은 `catalog`(생성 타입)를 쓰고 raw를 응답·추가 요청에서 없앰. 8b-4부터 검색·발견·카탈로그 전용 리스트 항목은 카드 미리보기(`preview`)만 담음 |
| AF19 식별자 fallback | 완료(v0.15.0) | 개체 ID 오용은 1번에서 방지. 6번에서 ID 종류별 상세 조회 가능 여부와 ISBN 없는 도서의 한계를 계산·명시 |
| AF20 관계 코드/문구 | 완료(v0.15.0) | 출연작 역할 구분은 1번. 6번에서 작품 간 관계를 코드로 통일하고 문구는 프론트가 붙임 |

현재 작업은 [할 일](../todo.md), 출판 규칙은 [출판 계약](../reference/catalog-publication.md), 기록 규칙은 [기록·분류 계약](tracking-classification-implementation-plan.md)을 참조한다.

## 조사 범위와 방법

| 범위 | 확인한 내용 |
| --- | --- |
| 백엔드 공개 계약 | Ninja API 경로 113개, Schema 클래스 84개, 직접 선언된 필드 597개, 서로 다른 필드 이름 251개 |
| 스키마 밖 응답 | 응답 스키마 미지정 경로 23개, Django 공유 리스트 JSON, 이미지·구독 ICS 응답 |
| 제공처 | 현재 어댑터 7개(TMDB, AniList, IGDB, YES24, Kakao Books, Open Library, 국립중앙도서관), 옛 Naver Books 정규화 분기 |
| 메타데이터 | 정규화 함수에서 생성·대입되는 키 37개와 분류 함수가 추가하는 키 2개, 총 39개 |
| 소비 경로 | 추가·상세 갱신·DB 요약·facet·직렬화·프론트 타입·화면·리스트·활동·캘린더·알림·백업 복원 |
| 프론트 계약 | `frontend/src/types/*.ts`의 exported type 89개와 화면에 별도로 선언된 타입·변환 함수 |

필드 선언과 API 경로는 AST로 목록화했다. 그 목록을 바탕으로 값을 만드는 곳과 저장·응답·표시하는 곳을 대조하고, 문제가 있는 변환은 실제 정규화 함수 및 프론트 함수를 합성 입력으로 실행했다. 기계 추출 목록은 별도로 보존하지 않는다. 당시 목록이 필요하면 기준 커밋 `5dffd5a`의 코드에서 다시 추출하고, 구현 착수 시에는 현재 코드를 사용한다. 597개는 상속된 필드를 반복해서 센 수가 아니라 클래스에서 직접 선언한 수다.

이번에는 운영·개발 DB와 외부 제공처 API를 조회하지 않았다. 따라서 기존 데이터의 오염 건수, 최신 제공처 응답의 분포, 운영에서 발생한 횟수는 판단하지 않는다. 앞선 구조 조사에 적힌 DB 수치는 이번 조사의 재측정 결과로 사용하지 않았다.

## 다른 개념을 같은 필드에 넣는 곳

| ID | 필드/경로 | 조사 당시 섞이는 의미 | 판정 |
| --- | --- | --- | --- |
| AF01 | `original_title` ← `subtitle` | 원제 / 저자 / 플랫폼 / 판본 부제 / 출판사·페이지 요약 / 게임 버전명 | 저장 계약 위반, 백업으로 이어짐 |
| AF02 | `characters`, `voice_actor_*`, `role` | 캐릭터 / 배우 / 성우, 참여 비중 / 배역 이름 | 목록 계약에서 개체 종류와 역할 누락 |
| AF03 | `media_status` | 작품의 제작·연재·공개 상태 / 상품 판매 상태 | 판매 상태를 별도 필드에도 중복 저장 |
| AF04 | `media_format`, `edition_statement` | 작품 형식 / 매체 / 제본 / 치수 / 개정·판사항 | 전용 필드까지 의미가 섞임 |
| AF05 | `repeats` | 옛 반복 입력값 / 화면의 회차 번호 / 스마트 리스트의 최신 `playthrough` | 같은 이름이 다른 값을 가리킴 |
| AF06 | 공유 리스트 `media_type` | 제공처 작품 유형 / 사용자 보관 카테고리 | 다른 작품 API와 계약 불일치 |
| AF07 | 활동 `payload.from/to` | 변경 전후 실제 값 / 메모 존재 여부 | 서로 다른 응답을 동일 타입으로 재사용 |
| AF08 | `genres` | 작품 장르 / 서지 주제어·인물·지역 | 다른 분류 체계를 같은 배열에 넣음 |
| AF09 | `release_date`, `end_date` | 정확한 날짜 / 연월 / 연도 / 자유 입력 날짜 | 정밀도 미표시, 구조 화면 날짜 오류 재현 |

### AF01 원제 저장 경로가 표시용 요약문을 받는다

`library_service.py`는 추가 요청의 `subtitle`을 `MediaItem.original_title`에 저장한다. 이 값의 출처는 검색과 추천뿐 아니라 연관 작품과 판본 목록에도 있다.

| 출처 | `subtitle`에 들어가는 값 |
| --- | --- |
| TMDB / AniList 검색 | 원제 / native title |
| YES24 / Kakao / 국립중앙도서관 / Open Library 검색 | 저자 문자열 |
| IGDB 검색 | 플랫폼 이름 목록 |
| Open Library 판본 목록 | 출판사 + 페이지 수 요약 |
| IGDB 연관 게임 | `version_title` |

구조 화면은 항목을 `RelatedMedia`로 바꾸고 `relatedToSearchResult`를 통해 추가한다. 따라서 검색 어댑터만 고치면 판본·연관 작품 경로가 남는다. 상세 갱신도 도서는 저자, Open Library는 선택한 판본의 부제를 원제에 넣는다. 리스트 응답은 다시 `original_title`을 `subtitle`로 내보내고, 백업은 그대로 보존한다.

**수정 방향:** 제공처 원본에서 `original_title`을 따로 추출하고, `subtitle`은 표시용으로만 사용한다. 판본 부제는 `edition_subtitle`, 버전명은 기존 `edition_title`, 저자·플랫폼은 각 메타데이터 필드로 보존한다. 옛 원제 문자열을 일괄 삭제하거나 저자라고 단정하면 안 된다. 제공처·추가 경로·저장 원본을 기준으로 이행해야 한다.

근거: [library_service.py](../../backend/apps/media/library_service.py), [metadata.py](../../backend/apps/media/metadata.py), [제공처 어댑터](../../backend/apps/providers/adapters), [structure.py](../../backend/apps/providers/structure.py), [CatalogDetailScreen.tsx](../../frontend/src/features/detail/CatalogDetailScreen.tsx), [mediaDefinitions.ts](../../frontend/src/lib/mediaDefinitions.ts), [lists.py](../../backend/apps/media/api_routes/lists.py), [data_transfer.py](../../backend/apps/core/data_transfer.py).

### AF02 출연진 목록이 캐릭터와 배우를 같은 객체로 표현한다

AniList의 `provider_id`, `name`, `image_url`은 캐릭터를 가리키고 `voice_actor_*`는 성우를 가리킨다. TMDB의 같은 필드는 각각 배우 ID, 배역 이름, 배우 사진이며, `voice_actor_name`은 배우 이름이다. TMDB 배우가 실제 성우인 작품도 있지만, 일반 배우를 전부 성우로 볼 수는 없다.

프론트는 `provider === "tmdb"`일 때 이 필드들의 뜻을 바꿔 읽는다. 현재 표시가 모두 잘못되었다는 뜻은 아니다. 화면에 제공처 지식이 있어야 올바르게 표시할 수 있는 계약이다. 캐릭터 상세 응답에는 이미 `entity_type: character | cast`와 `performer`가 있지만, 목록의 `CharacterOut`에는 종류 구분이 없다.

출연 작품의 `CharacterAppearance.role`도 AniList에서는 `MAIN/SUPPORTING` 같은 참여 비중, TMDB에서는 자유 입력 배역 이름이다.

추가로 `_tmdb_characters`는 TV 출연자의 `roles[0]`만 사용해 나머지 배역을 버린다. 정규화 단계에서 목록을 12개로 자르는 제한도 있다. 새 계약에서는 받은 관계를 보존하고 화면의 노출 개수만 별도로 제한해야 한다.

**수정 방향:** 목록을 `character`와 `cast`로 구분하고 `character_id/name/image`, `performer`, `voice_actors`, `participation_role`, `character_name`을 명시한다. 배우 ID를 캐릭터 ID로 변환하거나 배우를 성우 목록으로 일괄 이행하지 않는다.

근거: [normalization.py](../../backend/apps/providers/normalization.py)의 `_anilist_characters`·`_tmdb_characters`, [characters.py](../../backend/apps/providers/characters.py), [api_schemas.py](../../backend/apps/media/api_schemas.py)의 `CharacterOut`·`CharacterDetailOut`, [characterPresentation.ts](../../frontend/src/features/detail/characterPresentation.ts).

### AF03 작품 상태에 판매 상태가 들어간다

AniList와 TMDB는 공개·방영·연재 상태를, IGDB는 게임 상태를 넣는다. Kakao는 `status`, YES24는 `itemStatus`의 판매 상태를 넣고, 이후 그 값을 `availability_status`에도 복사한다.

요약의 `release_status`는 AniList/TMDB에만 허용해 잘못된 공개 상태 필터를 막고 있다. 그러나 `media_status` 자체는 판매 상태를 포함한 채 상세·요약 API로 나간다. 도서 상세 화면은 상태 행을 생략해 이 차이를 숨긴다.

**수정 방향:** 상품 상태는 `availability_status`로만 보낸다. 공개 상태는 공통 `release_status`와 제공처 원본 상태를 구분한다. `판매중`을 `ongoing`으로 바꾸는 식의 문자열 치환은 금지한다.

근거: [normalization.py](../../backend/apps/providers/normalization.py)의 Kakao·YES24 분기와 마지막 `availability_status` 대입, [media_summary.py](../../backend/apps/media/media_summary.py)의 `RELEASE_STATUS_PROVIDERS`·`_summary_values`, [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts).

### AF04 작품 형식과 판사항에 물리 사양이 들어간다

`media_format`은 AniList의 TV/NOVEL, TMDB의 MOVIE/TV, IGDB의 본편/DLC 등을 담지만, Open Library에서는 `physical_format`, YES24에서는 `itemFormat`, 국립중앙도서관에서는 `FORM`을 담는다. YES24의 `128*188mm` 같은 치수도 작품 형식으로 나간다.

별도 `edition_statement`도 완전히 분리된 계약은 아니다. Open Library는 `edition_name`이 없으면 `physical_format`을 넣고, 국립중앙도서관은 `EDITION_STMT`가 없으면 `FORM_DETAIL`, YES24는 `itemFormat`을 그대로 넣는다. 즉 개정판·판사항과 양장/Paperback·치수가 한 칸이다.

프론트는 도서의 중복 형식을 숨기고, 검색 요약은 판사항 문자열을 정규식으로 골라 보여 준다. 스마트 리스트의 형식 facet은 도서 제공처를 제외한다. 이 방어가 API의 의미 혼용까지 해결하지는 않는다.

**수정 방향:** 작품 형식(`media_format`), 매체(`publication_format`), 제본/물리 형식, 치수, 판사항을 구분한다. 원본이 여러 의미를 한 문자열로 주면 `physical_description` 같은 원문 필드에 보존하고, 근거 없이 구조화하지 않는다.

근거: [normalization.py](../../backend/apps/providers/normalization.py), [media_summary.py](../../backend/apps/media/media_summary.py)의 `FORMAT_PROVIDERS`, [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts), [searchResultSummary.ts](../../frontend/src/features/library/searchResultSummary.ts).

### AF05 반복 값과 회차 번호의 이름이 어긋난다

`playthrough`는 서버가 배정하는 회차 번호다. `repeats`는 별도 입력·저장·백업 값이며, 시즌에서 부모로 복사되기도 한다. 프론트 기록 창의 회차 표시에는 `playthrough`를 쓴다. 스마트 리스트 규칙의 `field: "repeats"`는 실제로 `latest_playthrough`를 조회한다.

점수만 수정해도 `repeats`가 덮어써지던 버그는 #62에서 수정되었다. **남은 문제는 필드 의미와 옛 데이터의 이행**이다. 두 값이 다르다는 이유만으로 지금 데이터가 틀렸다고 결론 내릴 수 없다.

**수정 방향:** 반복 횟수가 계속 필요한지 결정한 뒤, 필요하면 `repeat_count`와 `playthrough_index`를 분리한다. 스마트 리스트 키는 실제 의미에 맞추되 옛 규칙을 변환한다. 기존 백업·활동 기록·TV 부모/시즌 관계까지 확인한 후 이행한다.

근거: [tracking.py](../../backend/apps/media/tracking.py)의 `create_tracking_entry`·`TV_PARENT_MIRRORED_FIELDS`, [smart_lists.py](../../backend/apps/media/smart_lists.py):55–56, [TrackingDialogs.tsx](../../frontend/src/features/tracking/TrackingDialogs.tsx), [data_transfer.py](../../backend/apps/core/data_transfer.py), [data_transfer_apply.py](../../backend/apps/core/data_transfer_apply.py).

### AF06 공유 리스트가 카테고리를 작품 유형으로 반환한다

일반 작품·리스트·활동 API는 `media_type`에 제공처의 원래 작품 유형을 유지하고, `library_category`에 사용자/자동 분류를 넣는다. 공유 리스트는 `(사용자 분류 또는 자동 분류 또는 원래 유형)`을 `media_type`에 넣는다.

예를 들어 AniList의 `media_type=manga`, `format=NOVEL`, `library_category=book`인 작품은 일반 API에서는 manga/book을 함께 가지지만 공유 API에서는 `media_type=book`만 가진다. 공유 화면은 이를 표시 라벨로만 사용하므로 현재 표시는 의도대로다. 그러나 동일 필드의 계약은 일치하지 않는다. 제공처 설정의 검색 카테고리 응답도 `media_type`이라는 이름에 카테고리를 넣는다.

**수정 방향:** 공유 응답에 `media_type`과 `library_category`를 함께 두거나, 표시 전용 계약이라면 `category`라는 이름을 쓴다. 검색 소스 목록의 `SearchCategorySourcesOut.media_type`도 `category`로 명확히 한다. 작품 식별 키를 사용자 분류로 바꾸면 안 된다.

근거: [sharing.py](../../backend/apps/media/sharing.py)의 `shared_list_detail`, [serializers.py](../../backend/apps/media/serializers.py), [providers/api.py](../../backend/apps/providers/api.py)의 `search_source_options`, [SharedListScreen.tsx](../../frontend/src/features/lists/SharedListScreen.tsx), [공급자 분류 계약](../reference/provider-classification-implementation.md).

### AF07 활동 원본과 표시용 payload를 동일 타입으로 재사용한다

기록 이력과 백업의 `notes_changed.payload.from/to`는 실제 메모 문자열이다. 타임라인은 같은 키를 메모의 존재 여부인 boolean으로 바꾼다. `created` 이벤트의 원본 스냅샷도 타임라인에서는 빈 payload가 된다. 그런데 프론트 `TimelineRecord.payload`는 `TrackingEvent["payload"]`를 그대로 참조한다.

메모 원문을 타임라인에서 내보내지 않는 현재 처리는 유지할 이유가 있다. 문제는 투영된 응답과 원본 이력이 같은 계약처럼 보이는 점이다. 또한 타임라인의 `episode_number`는 `kind=episode`에서 실제 시청 에피소드 번호지만, `progress_changed`에서는 누적 진행도 `to`를 정수로 변환한 값이다.

**수정 방향:** `TrackingHistoryPayload`와 `TimelineDisplayPayload`를 분리한다. `notes_changed`는 `had_notes/has_notes`, 진행 변경은 `progress_before/after`, 에피소드 시청은 실제 `episode_number`로 표현한다. `kind`별 타입을 두면 현재 표시 목적도 보존할 수 있다.

근거: [activity.py](../../backend/apps/media/activity.py)의 `_event_display_payload`·`_record`, [tracking.py](../../backend/apps/media/tracking.py)의 `record_change_events`, [activity.ts](../../frontend/src/types/activity.ts), [activityText.ts](../../frontend/src/features/tracking/activityText.ts).

### AF08 서지 주제어를 장르로 반환한다

Open Library의 Work `subjects` 또는 검색 `subject`가 `genres`로 들어간다. 이 목록에는 장르 외에 지역·인물·학문 주제가 들어갈 수 있다. 합성 입력의 `England`, `Politics`, `Fiction`은 모두 그대로 `genres`가 됐다.

현재 장르 facet은 AniList/TMDB/IGDB만 허용하므로 이 주제어가 스마트 리스트 장르 선택지로 바로 들어가지는 않는다. 상세 메타데이터의 계약 혼용은 남아 있다. IGDB는 상세 배열에서는 원문 장르, facet에서는 번역·별칭 적용 장르를 사용하는 표현 차이도 있다.

**수정 방향:** 서지 `subjects`를 분리한다. 공통 장르 필터가 필요하면 제공처 장르 ID/원문과 공통 장르 키·표시명을 구분한다. 임의의 주제어를 자동으로 공통 장르로 바꾸지 않는다.

근거: [normalization.py](../../backend/apps/providers/normalization.py)의 Open Library 분기, [media_summary.py](../../backend/apps/media/media_summary.py)의 `_genres`·`GENRE_PROVIDERS`.

### AF09 부분 날짜를 정확한 날짜처럼 표시한다

종일 일정의 날짜 저장·시간대 표시는 #78·#79에서 이미 수정했다. 이 항목은 `ReleaseEvent`의 종일 일정과 별개인 판본·시즌의 연도/연월 표시 문제다. 아래 결과는 2026-09-30 기준 코드에서 재확인했다.

정규화 `release_date/end_date`는 문자열이며 `2024-05-01`, `2024-05`, `2024`, `Sep 24, 2019`가 모두 가능하다. 구조 API의 Open Library 판본 `release_date`는 `publish_date` 원문을 그대로 보낸다.

실제 `formatLooseDate` 함수는 부분 날짜도 JavaScript `Date`로 읽는다. `TZ=America/Los_Angeles`, `date_format=yyyy-mm-dd`에서 다음을 재현했다.

| 입력 | 현재 출력 | 문제 |
| --- | --- | --- |
| `2024` | `2023-12-31` | 연도만 알려진 값에 월·일을 만들고 연도까지 바뀜 |
| `2024-05` | `2024-04-30` | 알려지지 않은 일을 만들고 달도 바뀜 |
| `2024-05-01` | `2024-05-01` | 정확한 날짜는 별도 로컬 날짜 처리로 유지됨 |
| `Sep 24, 2019` | `2019-09-24` | 자유 입력을 브라우저 날짜 파서가 해석 |

이 함수는 `StructureContent`의 판본·구조 날짜와 TV 시즌 카드에 사용된다. 일반 상세 메타데이터 행은 날짜 문자열을 직접 표시하므로 위 오류를 모든 날짜 화면의 오류로 확대하지 않는다.

**수정 방향:** 당장은 연도·연월을 정확한 날짜로 파싱하지 않고 정밀도를 유지해 표시한다. 이후 날짜 계약을 `value + precision(year/month/day) + raw_text`로 명시하고 정렬·필터·일정 생성의 정책을 맞춘다. `end_date`도 함께 다룬다.

공개 일정의 종일 날짜 저장은 #79에서 별도 `ReleaseEvent.release_date`로 이미 수정되었다. 이 항목은 그 수정과 다른 메타데이터/구조 날짜 문제다.

근거: [normalization.py](../../backend/apps/providers/normalization.py)의 `fuzzy_date`, [structure.py](../../backend/apps/providers/structure.py)의 `fetch_open_library_structure`, [format.ts](../../frontend/src/lib/format.ts):9–25, [StructureContent.tsx](../../frontend/src/features/detail/StructureContent.tsx), [TVSeriesScreen.tsx](../../frontend/src/features/library/TVSeriesScreen.tsx), [release_dates.py](../../backend/apps/media/release_dates.py).

## 역할·범위·출처·타입 계약을 보강할 곳

다음은 코드로 확인한 정보 손실 또는 해석 의존성이다. 모두 현재 사용자 오류가 재현된 버그라는 뜻은 아니다. 넓은 공통 개념을 유지해도 되는 곳은 역할·범위를 보조 필드로 붙이는 정도로 해결할 수 있다.

| ID | 대상 | 확인한 차이 | 보강 방향 |
| --- | --- | --- | --- |
| AF10 | `creators` | 감독 / TV 크리에이터 / 저자·글·그림·편집 등 이름 목록. YES24는 비창작 기여자를 제외하지만 포함된 역할도 이름만 남김 | `credits[{name, role}]`를 기준으로 만들고 기존 목록은 표시/검색용 투영으로 유지 가능 |
| AF11 | `studios` | 애니 스튜디오 / TMDB production companies / IGDB 개발사. 회사의 역할을 문자열 배열에서 잃음 | 회사별 역할을 보존하고 스튜디오·개발사·제작사 facet 정의를 명시 |
| AF12 | Work와 Edition | 같은 작품 객체 안에서 Work 제목·주제어·최초 연도와 선택 Edition의 제목·날짜·페이지·언어가 합쳐짐 | 작품/판본 ID와 최초 출간/판본 출간 날짜를 구분 |
| AF13 | `language` | TMDB는 원어, Open Library는 선택 판본의 첫 언어. 다국어 판본 배열을 단일 값으로 축소 | `original_language`, `edition_languages` 등 범위를 명시 |
| AF14 | `duration_minutes` | 영화 전체 길이 / TV·애니 1화 길이 / 선택 시즌 평균 길이 | `duration_scope` 또는 문서화된 runtime 계약 |
| AF15 | TV 부모 기록 | 부모의 status/progress/total/score/날짜/notes에 연결 시즌 값을 복사 | 부모 요약이 어느 시즌을 대표하는지 응답에 명시 |
| AF16 | `library_category` | DB 작품의 자동 분류 / 기록의 사용자 override / API의 최종 분류 | 자동값·override·effective 값의 출처를 명시 |
| AF17 | 없음과 빈 값 | 원본의 누락·빈 문자열·빈 목록이 저장 normalized와 프론트 병합에서 같은 뜻으로 취급됨 | sparse 응답과 명시적 삭제의 구분 계약 |
| AF18 | 자유 JSON과 프론트 타입 | 정규화 키가 typed library 응답과 frontend metadata 타입에서 빠짐 | 공개 Metadata schema, 원본과 내부 정보의 경계, 버전/검증 |
| AF19 | `provider_id` | Kakao/NL은 ISBN이 없으면 URL·서지 제어번호·제목을 식별자로 사용 | `identifier_kind`·안정적인 fallback·상세 조회 가능 여부 |
| AF20 | `relation` | 제공처 관계 코드 / 한국어 표시 문구 / 추천 이유 | `relation_type`과 `relation_label` 또는 추천 이유 분리 |

### AF10–AF11 사람과 회사의 역할

영화 감독과 도서 저자를 `creators`라는 넓은 목록으로 모으는 것 자체는 가능한 설계다. 현재 문제는 감독·저자·그림·편집자라는 역할을 복원하려면 원본을 다시 해석해야 하는 점이다. `studios`도 개발사를 포함해 회사 역할별 필터를 제공하기 어렵다.

따라서 제공처마다 이름 필드를 계속 늘리는 것보다 역할이 있는 사람/회사 credit을 만든 뒤 기존 `creators/studios/publishers`를 그 투영으로 유지하는 편이 이행에 유리하다. `publishers`의 출판사/게임 배급사 공통 표현은 제공처·매체 문맥으로 해석되고 있어 단독 결함으로 세지 않았다.

근거: [normalization.py](../../backend/apps/providers/normalization.py)의 `yes24_creators`, TMDB·AniList·IGDB 분기, [media_summary.py](../../backend/apps/media/media_summary.py)의 `_facets`, [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts).

### AF12–AF13 작품과 판본, 언어의 범위

Open Library 검색은 Work ID와 `first_publish_year`, `number_of_pages_median`을 준다. 상세는 한 판본을 선택해 해당 판본의 페이지·출판사·언어·출간일을 합친다. 기존 판본이 있으면 갱신 중 판본을 바꾸지 않도록 하는 보호는 이미 있다.

그러나 `release_year`는 처음에는 Work의 최초 연도이고, 상세 갱신 때는 `release_date` 앞 4자에서 연도를 얻으면 판본 연도로 바뀐다. 자유 입력 날짜의 첫 부분이 연도가 아니면 갱신되지 않는다. 이때 연도는 Work, 날짜는 Edition일 수 있다. 원문 날짜 파싱 문제와 개체 범위 문제를 함께 정해야 한다.

`language`도 TMDB 원어와 판본 언어를 한 값으로 표현한다. Open Library의 언어 목록 `eng/fra`를 합성 입력으로 넣었을 때 현재 출력은 첫 언어인 `en` 하나다. 언어 코드 형식을 통일하는 작업은 이미 있지만 원어/번역어·다국어 범위는 별개다.

근거: [open_library.py](../../backend/apps/providers/adapters/open_library.py), [normalization.py](../../backend/apps/providers/normalization.py)의 `_open_library_language`와 Open Library 분기, [metadata.py](../../backend/apps/media/metadata.py)의 판본 보호·`release_year` 갱신.

### AF14–AF16 시간 길이, TV 요약, 분류의 출처

`duration_minutes`는 분 단위라는 점은 같지만 무엇의 길이인지 매체/구조 문맥을 읽어야 한다. 현재 통계는 `progress_unit=item/episode`에서 진행도에 길이를 곱하고 `hour`는 시간으로 환산하므로, 이것만으로 모든 누적 시간이 틀렸다고 볼 근거는 없다.

TV 부모 기록은 `mirror_tv_season_to_parent`에서 시즌 값을 복사한다. 부모 API를 전체 시리즈 합계로 해석하면 잘못된다. 프론트 `buildAppLibraryModel`은 시즌이 있으면 통계에 부모를 다시 넣지 않아 중복 계산을 피한다. 현재 이 보호는 유지하고, 응답의 요약 범위를 분명히 하는 것이 후속 작업이다.

분류는 `TrackingEntry.library_category`의 빈 값이 자동 분류를 뜻하고, 응답은 override 또는 자동값을 반환한다. 상세에는 `classification_basis=user`가 있지만 요약에는 출처가 없다. 분류를 작품의 원래 유형과 합치지 말고 자동값/사용자값/최종값을 구분한다. 알림의 `media_types`는 현재 원래 작품 유형을 기준으로 필터링한다는 점도 문서화해야 한다.

근거: [structure.py](../../backend/apps/providers/structure.py), [StatsScreen.tsx](../../frontend/src/features/stats/StatsScreen.tsx), [tracking.py](../../backend/apps/media/tracking.py):71·498, [libraryModel.ts](../../frontend/src/app/libraryModel.ts), [serializers.py](../../backend/apps/media/serializers.py), [notifications/delivery.py](../../backend/apps/notifications/delivery.py)의 `_entries_for_rule`.

### AF17 누락과 명시적 빈 값을 구분하지 않는다

저장 메타데이터를 읽을 때 `normalized_metadata`는 저장된 normalized 사본을 대체값으로 넘긴다. 제공처 분기의 `raw.get(...) or normalized[...]`는 원본의 빈 목록/빈 문자열도 누락으로 본다. 합성 입력으로 Kakao 원본 `authors=[]`, `status=""`와 이전 `creators=["이전 저자"]`, `media_status="판매중"`을 넣으면 이전 값이 남았다.

프론트 `mergeMediaMetadata`도 빈 문자열과 빈 목록을 덮어쓰지 않는다. 실제 함수에 명시적 빈 `creators/media_status/edition_statement`를 넘겼을 때 이전 값이 유지됐다. 빈 상세 응답에서 검색 정보를 보존하려는 현재 테스트가 있어 단순히 `or`를 모두 지우는 변경도 잘못이다.

상세 갱신은 일반적으로 합친 raw를 새로 정규화하고, 저장 normalized를 직접 대체값으로 넘기지 않는다. 따라서 **모든 갱신이 옛 값을 되살린다고 단정하지 않는다.** 저장 사본을 사용하는 읽기 경로와 sparse 프론트 병합 경로의 계약을 따로 정해야 한다. Open Library의 옛 출판사 목록을 되살리던 경로는 해당 필드에서 이미 막았다.

근거: [media_summary.py](../../backend/apps/media/media_summary.py)의 `normalized_metadata`, [normalization.py](../../backend/apps/providers/normalization.py), [metadata.py](../../backend/apps/media/metadata.py), [detailMetadata.ts](../../frontend/src/features/detail/detailMetadata.ts), [media-metadata.test.cjs](../../frontend/tests/media-metadata.test.cjs).

### AF18 공개 메타데이터 계약이 경로마다 다르다

검색·카탈로그·리스트의 `metadata`는 `dict[str, Any]`라 정규화 키가 그대로 나간다. 반면 `LibraryItemOut`은 필드를 직접 선언한다. 정규화의 Open Library `edition_id`는 검색/카탈로그 dict에는 들어가지만 `LibraryItemOut`에는 없다. `isbn_identifiers`는 backend library schema에는 있지만 프론트 `MediaMetadata` 타입에는 없다. `edition_id`도 프론트 타입에 없다.

즉 같은 메타데이터라도 API 경로마다 알려진 필드가 달라진다. `raw`, 저장 `normalized`, 내부 갱신 시각과 실패 정보는 또 다른 계약인데 백업의 metadata JSON에서는 함께 보존된다. 백업 버전은 현재 1이므로 의미를 바꾸면서 옛 백업을 그대로 같은 뜻으로 읽으면 오염이 다시 들어올 수 있다. 기존 작품을 찾은 복원은 작품 필드를 덮어쓰지 않고, 신규 작품일 때는 옛 원제·metadata를 그대로 저장한다.

**수정 방향:** 공개 `MediaMetadataOut`을 정규화 계약의 기준으로 삼고 프론트와 대조한다. 제공처 `raw`는 별도 원본 영역으로 유지한다. 백업 의미를 바꿀 때 버전 변환 또는 명시적인 호환 읽기 규칙을 둔다. 비밀번호·토큰 설정 JSON처럼 원래 불투명해야 하는 영역까지 하나의 metadata schema에 넣지는 않는다.

근거: [api_schemas.py](../../backend/apps/media/api_schemas.py), [media.ts](../../frontend/src/types/media.ts), [normalization.py](../../backend/apps/providers/normalization.py), [data_transfer.py](../../backend/apps/core/data_transfer.py), [data_transfer_apply.py](../../backend/apps/core/data_transfer_apply.py), [data_transfer_validation.py](../../backend/apps/core/data_transfer_validation.py).

### AF19–AF20 식별자와 관계의 표현

`provider_id`가 제공처마다 숫자 또는 문자열인 것은 정상이다. 문제 후보는 Kakao의 ISBN→URL→제목, 국립중앙도서관의 ISBN→제어번호→제목 fallback이다. fallback 종류를 응답에 알리지 않으며, 상세 조회 함수는 ISBN을 얻지 못하면 빈 응답을 반환한다. 제목을 키로 쓴 경우 제목 변경·동명 작품 충돌 가능성은 있으나 이번에는 실제 충돌 데이터까지 확인하지 않았다.

`relation`은 AniList 관계 코드와 `추천`, IGDB의 한국어 관계 표시 문구를 함께 받는다. 현재 프론트는 알려진 코드만 번역하고 나머지는 그대로 표시한다. 표시에는 작동하지만 관계별 필터나 번역 언어가 늘면 코드와 라벨을 구분해야 한다.

근거: [kakao_books.py](../../backend/apps/providers/adapters/kakao_books.py), [national_library.py](../../backend/apps/providers/adapters/national_library.py), [structure.py](../../backend/apps/providers/structure.py), [mediaDefinitions.ts](../../frontend/src/lib/mediaDefinitions.ts)의 `getRelationLabel`.

## 공통 정규화 필드 39개 대조

판정은 위 AF 항목과 연결된다. 기본값만 있는 제공처까지 별도 의미가 있다고 세지 않았다.

| 필드 | 원본/단위/범위 | 판정 |
| --- | --- | --- |
| `description` | 시놉시스·서지 설명·게임 요약을 정리한 표시 텍스트 | 정상 공통 표현 |
| `backdrop_url` | 배경 이미지, 공개 응답에서 proxy/사용자 artwork로 변환 | 정상 URL 계약, 원본/기본값 별도 |
| `genres` | 제공처 장르 또는 Open Library subjects | AF08 |
| `media_format` | 작품 형식, 상품 물리 형식·치수·매체 | AF04 |
| `media_status` | 작품 lifecycle 또는 판매 상태 | AF03 |
| `source` | AniList 원작 유형 코드 | 정상, 일정 source와 다른 객체 문맥 |
| `studios` | 제작 관련 회사의 이름 목록 | AF11 |
| `average_score` | 커뮤니티 점수, AniList/IGDB는 100점 척도, 나머지는 10점 | `score_scale`로 구분, 아래 정상 사례 참조 |
| `score_scale` | 현재 제공처별 100 또는 10 | 정상 단위 구분자 |
| `duration_minutes` | 영화/화/시즌 평균 runtime, 분 | AF14 |
| `season` | AniList 방영 계절 코드, TV 시즌 번호가 아님 | 정상, `season_number`와 분리되어 있음 |
| `season_year` | 방영 계절의 연도 | 정상 |
| `characters` | 캐릭터·성우 또는 출연 배우·배역 | AF02 |
| `release_date` | 매체의 시작·공개·출간 날짜/부분 날짜/원문 | AF09, AF12 |
| `end_date` | 방영·연재 종료 날짜/부분 날짜 | AF09 |
| `creators` | 감독·크리에이터·창작자 이름 목록 | AF10 |
| `publishers` | 출판사·게임 배급사 이름 목록 | 넓은 publisher 개념으로 유지 가능 |
| `platforms` | 게임 플랫폼 이름 목록 | 정상; AF01의 원제 복사와 별개 |
| `language` | 원어 또는 판본 첫 언어의 코드 | AF13 |
| `isbn` | 대표 ISBN 문자열 | 정상 대표값, 식별자 종류/배열 계약은 AF18–19 |
| `isbn_identifiers` | Kakao의 ISBN-10/13 등 식별자 목록 | 의미 정상, 프론트 타입 누락 AF18 |
| `episode_count` | 에피소드 수 | 정상 |
| `chapter_count` | 챕터 수 | 정상 |
| `volume_count` | 권 수 | 정상 |
| `page_count` | 페이지 수; Open Library 검색은 중앙값 추정 가능 | 단위 정상, 판본 범위 AF12 |
| `time_to_beat_hastily_hours` | IGDB 빠른 완료 예상 시간, 초→시간 환산 | 정상 |
| `time_to_beat_normally_hours` | IGDB 일반 완료 예상 시간, 초→시간 환산 | 정상 |
| `time_to_beat_completely_hours` | IGDB 전체 완료 예상 시간, 초→시간 환산 | 정상 |
| `time_to_beat_count` | IGDB 예상 시간 집계 표본 수 | 정상, 시간이 아님 |
| `progress_unit` | item/episode/chapter/issue/hour/page/play | 정상 단위 구분자 |
| `library_category` | 자동 보관 분류; 응답에서는 사용자 override가 우선 | AF16 |
| `classification_basis` | 분류 근거, 상세 응답 사용자 분류는 user | 의미 정상, 요약 출처 계약 AF16 |
| `publication_format` | 종이책·전자책/서지 매체 | 정상 매체 개념; AF04의 물리 사양과 분리 필요 |
| `edition_statement` | 개정·판사항 또는 제본·물리 사양 | AF04 |
| `volume_label` | 서지 권차 문자열 | 정상, 단순 총 권 수와 분리 |
| `series_title` | 총서 제목 | 정상 |
| `edition_title` | IGDB 버전/에디션 이름 | 정상; AF01의 다른 복사 경로와 구분 |
| `edition_id` | 선택된 Open Library 판본 key | 의미 정상, AF12·AF18 |
| `availability_status` | 도서 판매·재고 상태 | 의미 정상, AF03의 중복 대입 제거 필요 |

## 영역별로 확인한 정상 표현과 경계

| 영역 | 확인한 필드/변환 | 판정 |
| --- | --- | --- |
| 점수 | 사용자 `score`, 커뮤니티 `average_score`, `score_scale` | 서로 분리됨. 상세는 척도와 함께, facet/스마트 리스트는 10점으로 환산한다. 85를 그대로 10점과 비교하는 현재 버그로 세지 않음 |
| 진행도 | `progress`, `total`, `progress_unit` | 매체별 페이지/화/시간 차이는 단위로 구분됨. AniList NOVEL은 보관 분류가 book이어도 원래 manga/chapter 계약을 유지 |
| 스마트 리스트 수치 | DSL `progress`는 %, `duration`은 분, `average_score`는 10점 | 조건 계약과 화면에 단위가 있음. tracking의 원시 진행량을 그대로 %로 취급하지 않음. `repeats` 의미 문제는 AF05 |
| 전체 수 | preview `count/total`, pagination `total_pages`, 작품 `total` | 각각 결과 수/페이지 수/매체 총량이라는 객체 문맥으로 구분됨 |
| 구조 | `kind=episodes/editions/series/none`, group/item ID·번호 | 종류 구분으로 시즌 번호와 판본 목록 순서를 해석할 수 있음. 원제 복사·관계·날짜는 AF01/09/20 |
| 공개 일정 | `precision`, `airs_at`, `release_date`, `kind`, 시즌/화 번호 | #79 이후 종일 날짜는 release_date가 기준. date 정밀도의 airs_at은 정렬용 가상 시각이므로 실제 공개 시각으로 읽으면 안 됨 |
| 시청 날짜 | `watched_at`과 `watched_at_unknown`, 시작/종료 날짜와 unknown | 알려진 시각/미상 구분이 있고 복원도 검증함. 임의 시각을 공개 날짜로 재사용하는 경로로 세지 않음 |
| 활동·통계 | activity_key, kind, occurred_on/at, count | 종류·날짜·시각 분리가 있음. 부모/시즌과 표시 payload는 AF07/15 |
| 인증·계정 | username/email, current/new password, TOTP/recovery code, passkey credential | 로그인 username은 이전 계정 호환 경로로 명시되어 있음. 보안 code는 인증 증명이라는 공통 목적. 별도 의미 혼용 확인 안 됨 |
| 관리자 | user id·권한·auth poster의 tmdb_id/media_type | 작품/계정 ID는 각 객체에서 범위가 명확함. poster 검색은 TMDB 영화/TV만 허용 |
| 환경설정 | theme/date/time/locale, search_sources, home_sections | 설정 키/enum으로 구분. home section key는 상태·카테고리·preset을 식별하는 의도적인 종류 값 |
| 제공처 설정 | provider_key, settings, credentials, health fields | provider_key로 설정 종류를 구분. locale와 원어 language는 별도 목적. 검색 category 명칭은 AF06 |
| 알림 연결 | provider + config/settings, token/webhook/device key | 프론트 accessToken 초안은 여러 뜻이지만 API 전송 때 provider별 실제 키로 변환. 현재 저장 값 혼용으로 세지 않음 |
| 알림 규칙 | delivery_mode, lead_minutes, digest/date_only time, event_kinds, tracking_statuses | 모드·종류·단위가 별도. media_types는 원래 작품 유형 기준, 카테고리 기준 규칙을 추가하면 별도 계약 필요 |
| 이미지 | poster/default poster, backdrop/default backdrop, focus/revision/custom flags | 원본 URL·proxy·사용자 이미지의 표현 차이는 목적과 기본값/사용자값 구분이 있음 |
| 공유·백업·ICS | 공유 projection, media_ref, parent_playthrough, event payload, DTSTART | 공유 분류 AF06, 백업 이행 AF01/05/18. ICS는 precision에 따라 날짜/시각으로 생성하며 #79 수정 포함 |

다른 객체의 `id/name/title/status/source/kind/config`라는 이름이 같다는 이유만으로 문제로 세지 않았다. 같은 값이 다른 의미로 복사되거나, 같은 공개 타입 안에서 개체·역할·단위·범위를 해석할 정보가 부족한 곳을 대상으로 했다.

## 재현에 사용한 실제 함수

정규화는 네트워크·DB 없이 `apps.providers.normalization.normalize_metadata`를 호출했다. YES24 판매 상태/치수, TMDB 배우 필드, Open Library 주제어/언어, IGDB 점수/개발사, AniList NOVEL의 원래 chapter 단위, Kakao의 저장 사본 fallback을 확인했다. 프론트 병합과 날짜는 기존 `frontend/tests/load-source.cjs`로 실제 TypeScript 소스를 불러 실행했다.

날짜 재현은 저장소 루트에서 다음과 같이 다시 실행할 수 있다.

```sh
TZ=America/Los_Angeles node - <<'JS'
const { loadSource } = require('./frontend/tests/load-source.cjs');
const { formatLooseDate } = loadSource('src/lib/format.ts');
const preferences = { date_format: 'yyyy-mm-dd' };
for (const value of ['2024', '2024-05', '2024-05-01', 'Sep 24, 2019']) {
  console.log(value, formatLooseDate(value, preferences));
}
JS
```

이 조사는 기능 수정이나 실제 데이터 변환을 수행한 결과가 아니다.
