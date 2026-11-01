# 저장 종류와 분류

작품에는 같은 낱말을 쓰는 값이 둘 있다. 뜻이 다르니 섞어 쓰지 않는다.

| | 저장 종류 | 분류 |
| --- | --- | --- |
| 서버 값 | `media_type` | `classification.effective`, 없으면 `classification.automatic` |
| 프론트 타입 | `StoredMediaType` | `MediaCategory` |
| 정하는 쪽 | 공급자 레코드 | 공급자 근거와 사용자 |
| 바뀌는지 | 작품이 만들어진 뒤 그대로 | 사용자가 바꿀 수 있음 |

TMDB 애니메이션은 저장 종류가 `tv`이고 분류는 `anime`이다.

## 어디에 무엇을 쓰나

- 사용자에게 보이는 구분은 분류를 따른다. 메뉴, 작품 수, 카드와 상세의 카테고리 표시, 검색과 둘러보기의 선택, 통계와 Replay, 스마트 리스트, 알림 필터, 작품 주소가 여기에 든다.
- 저장 종류는 작품이 어떻게 동작하는지에 쓴다. 공급자 호출과 식별, 시즌이 있는지, 진행 단위, 상세 화면에 나오는 항목이 여기에 든다. 애니로 분류한 TMDB 작품도 시즌을 가진다.
- 백엔드의 분류 계산은 `apps/media/categories.py`, 프론트의 라이브러리 밖 작품 분류는 `catalogCategory`에서만 한다.

## 주소

- 작품 주소는 `/분류/slug`, 시즌 주소는 `/분류/slug/season/번호`다. 만드는 곳은 프론트 `routing.ts`와 백엔드 `icalendar_service.py`이고 같은 규칙을 따른다.
- 작품은 라이브러리에서 이 순서로 찾는다. 앞부분이 분류나 저장 종류와 맞는 작품의 현재 주소, 앞부분이 저장 종류와 맞는 작품이 내준 주소, 주소만 같은 작품 순이다. 내준 주소는 다른 작품이 쓰고 있을 수 있어 앞부분을 먼저 본다.
- 찾은 작품의 주소와 다르면 올바른 주소로 바꾼다. 옛 `/tv/slug`, 잘못된 앞부분, 사용자가 분류를 바꾼 작품의 주소가 모두 이렇게 이어진다. 시즌 주소는 TV로 저장한 작품만 찾는다.
- 라이브러리에 없는 작품의 `/catalog/저장 종류/공급자/ID`는 제공처에서 작품을 찾는 값이라 저장 종류를 쓴다. 분류는 `category` 쿼리로 넘긴다.

## 타입

- `MediaCategory`는 낱말의 묶음이고 `StoredMediaType`은 서버 응답의 `media_type`에만 붙는 별도 문자열 타입이다. 서로 대입하면 컴파일 오류가 난다.
- `npm run catalog:types`가 계약 스냅샷의 `media_type`을 `StoredMediaType`으로 만든다.
- 바꿔야 할 때는 이름 있는 함수를 쓴다. `storedMediaType`은 주소나 포스터처럼 서버 응답 밖에서 저장 종류를 만드는 경우, `storedAsCategory`는 아무도 분류하지 않은 작품의 마지막 대안이다.
- 서버 필드 이름이 `media_type`이어도 검색 카테고리 응답(`SearchCategorySources`, `DiscoverResponse`)은 분류를 뜻한다. 공급자의 `media_types`는 설정 화면에 분류 이름으로만 표시한다. 둘 다 `MediaCategory`로 쓴다.
