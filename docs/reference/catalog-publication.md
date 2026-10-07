# 출판 정보 계약

갱신일: 2026-10-03. 상태: PR #82·#83으로 구현·검증하고 v0.12.0으로 릴리즈한 계약.

현재 저장·API·화면·백업의 출판 규칙을 정리한다. [구현·검증 기록](../plans/catalog-contract-implementation-plan.md#출판-정보-검증-기록)은 상위 계획에 합쳤다. 사람·회사 역할과 영상·게임 상세는 [5번 계획](../plans/contributors-details-implementation-plan.md)을 따른다.

## 계약 범위

- 작품의 최초 출간·연재 시작/종료와 선택 판본의 출간을 구분한다.
- 날짜의 연도/연월/날짜/해석 불가 원문 정밀도를 보존한다. 부족한 월·일을 임의로 채우지 않는다.
- 판본의 언어 목록, ISBN 목록, 출판사, 페이지와 작품의 챕터·권수를 구분한다. 수량에는 단위와 제공처 보고값/추정/옛 데이터 근거를 명시한다.
- 판매 상태, 출판 매체, 제본, 물리 설명, 판사항, 권차, 총서, 판본 제목·부제를 분리한다.
- 서지 주제어를 장르와 구분한다. 현재 장르 필터의 제공처 범위는 유지한다.
- 저자 이름·책임 표시 원본과 기존 저자 필터를 보존한다. 사람의 역할 계약 전환은 투두 5번에서 다룬다.
- 검색·추천·판본 추가, 저장·갱신·조회, 상세 정보 행, 검색 요약, 진행 총량, 스마트 리스트, 백업, 기존 데이터 이행을 함께 연결한다.

새 정보 수집, 자동 작품 매칭, 제공처 ID/slug 변경, 판본 자동 교체, 진행 단위 변경은 포함하지 않는다. 공통 사람·회사 모델과 영상·게임 계약은 투두 5번에서 다룬다. 독립적인 `formatLooseDate` 시간대 수정은 별도 작업으로 유지한다.

## 저장·공개 계약

기존 metadata JSON에 `contract_versions.publication=1`과 `catalog.publication`을 둔다. 제목·원제 컬럼은 중복하지 않는다. 출판 정보가 적용되지 않는 작품은 publication=null이다. 출판 정보의 미상 값은 null, 명시적 빈 목록은 []이다. 개별 제공처를 위한 새 테이블이나 범용 변환 프레임워크를 만들지 않는다.

| 영역 | 값과 의미 |
| --- | --- |
| 작품 | Work ID, 최초 출간/연재 시작, 연재 종료, 챕터·권수, 주제어 |
| 선택 판본/상품 | Edition ID, 판본 제목·부제, 출간일, 언어 목록, ISBN 목록, 출판사, 페이지, 매체·제본·물리 설명·판사항, 권차·총서·판매 상태 |
| 날짜 | value + precision(year/month/day/text). 해석되지 않는 자유 입력 날짜는 text로 보존 |
| 수량 | value + unit(page/chapter/volume) + basis(reported/estimate/legacy). 추정 페이지는 확정 진행 총량이 아님 |
| 요약·필터 | 기존 요약 컬럼과 조건 이름을 유지하되 검증한 publication에서 투영. 다국어 판본의 언어 필터는 각 언어를 모두 대상으로 함 |

출판 전용의 옛 공개 필드와 화면의 우회 해석은 새 계약으로 교체한다. 다른 매체도 사용하는 날짜·상태·형식·이름 요약은 의미가 맞는 투영으로 유지한다. 판매 상태와 물리 사양을 작품 상태/형식에 다시 넣지 않는다. 정상 저장 작품 조회는 저장된 publication만 읽는다. 구 raw/normalized의 변환은 이행과 옛 백업 복원에서 수행한다.

현재 공개 요청 표식은 `credits-1,titles-2,publication-2,tracking-1,contributors-1,screen-3,game-3,relations-1,overview-2,items-1,structure-1,classification-1,summary-1,watches-1,library-1,preview-1,activity-1,people-1`이다. [서버 계약](../../backend/apps/media/contract.py), [프론트 API 안내](../../frontend/src/api/README.md), E2E 설정·OpenAPI snapshot·생성 타입을 함께 맞춘다. 새 도메인의 미지 버전·틀린 타입은 백업에서 거부한다. 최상위 백업 버전 2와 구 version 1/2 복원은 유지한다.

## 제공처별 근거

| 제공처 | 작품 범위 | 판본/상품 범위와 보존 규칙 |
| --- | --- | --- |
| Open Library | Work key, first_publish_date/first_publish_year, subjects, 이미 받은 저자 이름 | `_edition`의 key·날짜·모든 언어·ISBN·출판사·페이지·title/subtitle·edition_name·physical_format. 검색의 number_of_pages_median은 추정만 표시하고 진행 총량으로 쓰지 않음. 검색의 전체 판본 ISBN/출판사는 선택 판본의 사실이 아님 |
| YES24 | 독립적인 작품 최초 출간일을 추정하지 않음. 기존 author 원본·저자 이름 보존 | publishDate·isbn13/isbn10·pages·publisher·itemStatus·goodsType. itemFormat은 물리 설명이며 근거 없이 판사항/작품 형식으로 취급하지 않음 |
| Kakao | 독립적인 작품 최초 출간일을 추정하지 않음. authors/translators 원본 보존 | datetime의 원래 날짜·isbn·publisher·status. 판매 상태는 작품 연재 상태가 아님 |
| 국립중앙도서관 | 독립적인 작품 최초 출간일을 추정하지 않음. AUTHOR 원본·저자 이름 보존 | 실제 발행일 우선, 예정일은 근거로 표시. EA_ISBN·PAGE·FORM·EDITION_STMT·FORM_DETAIL·VOL·SERIES_TITLE. PAGE가 단일 페이지 수인지 검증. 불명확한 FORM_DETAIL은 물리 설명으로 보존 |
| AniList manga/NOVEL | startDate/endDate·chapters/volumes와 연재 상태·작품 형식을 유지 | 판본·ISBN·출판 언어를 추정하지 않음. NOVEL의 원래 manga ID와 chapter 진행 단위 유지 |
| 옛 Naver·수동/기타 기존 출판물 | 저장된 원본의 명확한 날짜·수량부터 변환 | 새 수집 없음. 원본이 없으면 옛 저장 정보를 legacy 근거로 제한적으로 보존. Open Library의 전체 판본 요약을 선택 판본으로 되살리지 않음 |

제공처 문서와 실제 코드의 필드만 사용한다. [Open Library Books API](https://openlibrary.org/dev/docs/api/books), [Search API](https://openlibrary.org/dev/docs/api/search), [Kakao 책 검색](https://developers.kakao.com/docs/ko/daum-search/dev-guide#search-book)을 대조했다. 제공처가 구분하지 않는 작품/판본 범위나 날짜를 추가로 만들어내지 않는다.

## 추가·갱신 규칙

| 입력 상태 | 저장 동작 |
| --- | --- |
| 서버 원본의 유효한 값 | 해당 사실을 교체 |
| 명시적 null/빈 문자열/빈 목록 | 해당 사실을 비움. 다른 필드는 유지 |
| 키 누락 또는 잘못된 타입 | 기존 검증 사실 유지. 해석 불가 원문은 원본에 남김 |
| 정상 수량 0 | 보고값 0을 보존. 진행 총량의 양수 조건은 유지 |
| 출판 상세 조회 실패 | 기존 정보 유지. 신규는 seed/식별자와 보강 필요 상태를 보존하고 기존 재시도 간격 사용 |
| Open Library의 다른 Edition 또는 판본 없는 Work 응답 | 이미 선택한 판본을 교체하지 않음. 같은 판본의 부분 응답도 기존 정보 유지 |
| ISBN-10 또는 ISBN-13 중 한 종류만 응답 | 제공된 종류만 갱신·비움. 누락되거나 유효하지 않은 다른 종류는 보존 |
| 늦게 도착한 추가/갱신 | 기존 updated_at 검사와 잠금으로 최신 사실을 덮어쓰지 않음 |
| 조작한 추가 요청 raw | 공용 출판 사실의 근거로 사용하지 않음. 기존 ID 기반 서버 상세·캐시 조회를 재사용 |
| 현재 버전 백업 | 타입 검증 뒤 저장된 publication 그대로 복원. 제공처가 꺼져도 외부 재조회 없이 보존 |
| 구 백업 | 기존 데이터와 같은 순수 변환. 기존 공용 작품은 백업으로 덮어쓰지 않음 |

연도 갱신은 검색·상세·추가·갱신·이행에서 `publication_year_patch`의 세 결과를 사용한다. 숫자는 출판 날짜에서 계산한 연도로 교체하고, null은 받아들인 날짜의 명시적 삭제나 해석 불가 원문으로 인해 숫자 연도를 비우며, MISSING은 날짜 근거가 없어 현재 연도를 유지한다. 이행에서는 옛 normalized의 빈 기본값을 삭제 지시로 취급하지 않는다.

`release_year`는 출판 날짜의 요약 또는 검색/옛 데이터의 대체 연도다. 신규 작품만 요청의 검색 연도로 초기화하고, 기존 작품을 다시 추가할 때는 비워진 연도를 검색 값으로 되살리지 않는다. 대체 연도를 작품 최초 출간일이나 판본 출간일로 승격하지 않으며, 날짜가 없는 상세 화면에서는 '출간 연도'로 표시한다. 상세 응답의 year 누락과 명시적 null도 구분해 화면에서 검색 연도를 유지할지 지울지 결정한다.

기존 요약 language 컬럼에만 의존하지 않고 기존 facet 테이블로 판본의 모든 언어를 검색한다. 조건 이름과 범위 문법은 유지한다. 기존 기록의 total·progress는 backfill에서 변경하지 않는다. 이후 정상 상세 갱신은 기존 사용자 지정 총량 보호 규칙을 따른다.

상세 미리보기에도 저장 시 사용하는 출판 갱신 규칙을 적용한다. 저장된 작품이 있으면 선택 판본과 부분 응답을 병합한 결과를 반환하며 DB에는 쓰지 않는다. 프론트에서도 다른 판본의 ID·ISBN·쪽수를 섞지 않으며, 표시한 판본의 쪽수로 추가 시 총량을 계산한다.

기존 작품을 라이브러리나 리스트에 추가할 때도 미리보기와 같은 제공처 상세 캐시를 읽는다. 저장된 출판 정보가 갱신되면 같은 트랜잭션에서 기존 자동 총량을 동기화하고, 사용자 지정 총량은 보존한다.

저장된 작품의 상세는 병합 전 임시 출판 정보를 별도로 변환하지 않는다. 외부 응답·저장 정보·병합 결과를 검증한 뒤 요약 필드는 검증된 값을 재사용하며, 출판사 목록은 복사해 요약 편집이 원본에 영향을 주지 않게 한다. 판본 교체 허용 여부는 추가·갱신·출판 병합에서 같은 비교 함수를 사용한다.

## 데이터 이행과 복구

`0040_backfill_publication` 데이터 마이그레이션과 `backfill_publication` 명령을 사용한다. 기본은 dry-run, apply/batch를 지원하며 converted/preserved/current/conflict/error/pending/structures를 보고한다. 외부 조회·tracking 이벤트·작품 timestamp 갱신은 하지 않는다. 옛 정규화 필드와 연도 중 변환에 영향을 받는 값은 legacy에 보존하며, 빈 값도 복원한다. 서로 충돌하는 기존 legacy와 미지의 도메인 버전은 거부한다.

기존 Open Library 판본 목록 캐시의 `release_date`에서도 정밀도를 보존한 `publication_date`를 만든다. 원래 문자열·캐시 revision·refreshed_at은 유지하므로 외부 재조회 없이 새 날짜 표시를 사용한다. publication이 이미 현재 버전이어도 명령은 목록 캐시를 별도로 검사한다. `0046_structure_values`부터 저장 구조는 판본·회차 날짜를 날짜 객체 `released_at` 하나로 둔다.

이행 시 canonical publication에서 요약·언어 facet을 재계산한다. 저장된 판본과 slug/ID·사용자 기록·메모·날짜·이력은 보존한다. 반복 이행은 저장값이 바뀌지 않아야 한다. 역방향 마이그레이션에서는 옛 필드·연도·요약을 복원한다.

운영 이행·복구는 [공통 절차](../plans/catalog-contract-implementation-plan.md#각-기능-릴리스의-배포와-복구)를 따른다. 구현 당시 격리 검증 결과와 운영 실행 결과는 구분한다.

## 화면 표시

기존 상세 정보 행과 검색 요약을 재사용한다. Open Library는 최초 출간과 판본 출간을 각각 표시하고, 여러 언어·ISBN을 보존한다. 판매 상태·매체·제본·물리 설명·판사항은 각각 의미가 맞는 행에 배치한다. 추정 페이지에는 추정임을 표시한다. 새 카드·배지·불필요한 안내 문구는 추가하지 않는다.
