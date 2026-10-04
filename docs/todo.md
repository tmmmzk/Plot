# 할 일

갱신일: 2026-10-04

진행·예정·보류 작업을 모은다. 세부 규칙과 검증 결과는 연결된 문서에 둔다. 구현 완료와 운영 배포 완료는 구분한다.

## 다음 순서

2026-10-04에 모든 계획·조사 문서를 대조해 정한 순서다. 각 항목의 범위는 아래 표와 연결 문서를 따른다.

1. **데이터 계약 6번** (진행 중): 식별자·조회 가능 여부·작품 관계와 백업 복원 식별 버그.
2. **데이터 계약 7번**: 남은 작품 필드를 저장 계약으로 옮기고 상세·검색·리스트 응답을 작품 종류별로 나눈다. 응답의 제공처 `raw` 제거(AF18)와 빈 metadata 정리(D06)를 포함한다([계획](plans/remaining-fields-implementation-plan.md)).
3. **데이터 계약 8번**: 활동 payload(AF07)와 남은 분류 의미(AF08)를 정리하고 AF01–AF20을 최종 대조한다.
4. **작은 수정** (각각 PR 하나): 부분 날짜 표시(`formatLooseDate`), 인물 상세 연결, Dependabot pip 보안 업데이트 그룹 해제.
5. **측정 후 결정**: 검색 대기 시간(D09), 라이브러리 성능(D10). 기준을 넘을 때만 구조를 바꾼다.
6. **기능**: 스마트 리스트 연결(홈 섹션·공유 공개 범위·추천 템플릿)과 리스트 브라우저 검증. 공유 공개 범위 전에 점수·날짜 기본 공개 여부를 정한다.
7. **UI 정리**: 대표 화면 스크린샷·모바일 기준 → CSS 소유권 → 공용 부품 → 확인된 값 불일치 순서.

해당 코드를 수정할 때만 진행하는 정리(규칙 중복, tracking·알림 책임 분리, 큰 화면 분리)와 보류 항목은 아래에 둔다.

## 작품 필드 정리

[작품 데이터 계약 구현 계획](plans/catalog-contract-implementation-plan.md)의 8개 묶음을 순서대로 진행한다. 각 묶음에서 저장·API·화면·백업·기존 데이터 이행과 옛 필드의 우회 해석 제거까지 끝낸다.

| 번호 | 묶음 | 현재 상태 | 세부 문서 |
| --- | --- | --- | --- |
| 1 | 캐릭터·출연 관계 | PR #80 병합, v0.12.0 릴리즈 완료 | [계약·검증](plans/catalog-contract-implementation-plan.md#첫-묶음의-구현-상태) |
| 2 | 제목·원제·표시 부제 | PR #81 병합, v0.12.0 릴리즈 완료 | [계약·검증](plans/catalog-contract-implementation-plan.md#원제-분리의-구현-상태) |
| 3 | 출판 정보 | PR #82·#83 병합, v0.12.0 릴리즈 완료 | [현재 계약](reference/catalog-publication.md), [검증 기록](plans/catalog-contract-implementation-plan.md#출판-정보-검증-기록) |
| 4 | 사용자 기록·회차·분류 | PR #84·#85 병합, v0.13.0 릴리즈 완료 | [계약·검증](plans/tracking-classification-implementation-plan.md) |
| 5 | 사람·회사 역할과 영상·게임 상세 | PR #86·#87 병합, v0.14.0 릴리즈·배포 완료 | [계약·검증](plans/contributors-details-implementation-plan.md) |
| 6 | 식별자·작품 관계·조회 가능 여부 | 조사 완료, 구현 중 | [범위](plans/catalog-contract-implementation-plan.md#조사-항목별-범위와-후속) |
| 7 | 남은 작품 필드와 종류별 응답 | 계획 | [계획](plans/remaining-fields-implementation-plan.md) |
| 8 | 활동·공유 표시와 최종 대조 | 미착수 | [범위](plans/catalog-contract-implementation-plan.md#조사-항목별-범위와-후속) |

### 다음 구현

- **6번:** 제공처·원래 작품 유형·ID와 slug를 보존하면서 아래를 구현한다. 새 저장 도메인·DB 컬럼은 만들지 않는다.
  - **백업 복원 식별:** 제공처 ID로 찾지 못하면 slug(제목)로 찾아 다른 작품에 기록을 붙이고, 이후 원래 작품을 추가하면 외부 ID 충돌로 500이 나는 버그를 고친다. slug 대체 검색은 제공처 ID가 없는 작품에만 쓴다. 실제 데이터를 잘못 붙이는 버그라 먼저 고친다.
  - **조회 가능 여부:** ID 종류로 상세 조회 가능 여부를 계산해 응답에 담고, 백엔드 `DETAIL_PROVIDERS`·프론트 `isRefreshableProvider` 목록을 대체한다([D07](plans/technical-debt-audit.md#d07-제공자-응답-해석이-저장-계층까지-새어-나온다)). 조회할 수 없는 작품은 worker 재시도와 새로고침 버튼을 멈춘다.
  - **ISBN 없는 도서:** Kakao URL·국립중앙도서관 제어번호·제목 ID는 상세를 검증할 수 없다. 추가는 허용하되 클라이언트 검색 결과는 믿지 않고 상세 미지원으로 둔다. Kakao 긴 URL ID는 미리보기와 추가에서 같게 처리한다.
  - **작품 관계:** `relation`을 코드로 통일하고(추천·컬렉션·IGDB 관계 포함) 표시 문구는 프론트가 붙인다. 저장된 구조 snapshot을 이행한다.
  - `MediaExternalId`는 지금 읽는 곳이 없지만 다른 제공처 ID 연결(보류한 AniList 동기화 등)에 쓸 자리라 유지한다.
- **7번:** 정상 조회가 아직 저장된 raw를 매번 다시 정규화해, 모든 종류가 같은 평평한 응답(라이브러리 상세 최상위 54개 필드)을 쓴다. 게임에도 방영 분기·원작·화수가, 도서에도 형식·방영 상태가 빈 값으로 온다. 남은 필드를 `catalog.overview`(공통)와 `screen`·`game`·`publication`의 저장 계약으로 옮기고, 네 응답이 같은 `catalog`를 쓰게 한다. 상태·형식·날짜의 의미 혼용과 TMDB 방영 중 작품의 "방영 종료일" 오류도 함께 고친다. 계약·결정·PR 구성은 [계획](plans/remaining-fields-implementation-plan.md)을 따른다.
- **8번:** 활동의 사실과 화면용 문구를 구분하고 공개 범위·기존 이력을 보존한다. AF01–AF20을 다시 대조해 남은 필드의 의미·타입·누락·단위·범위와 저장·API·화면·백업의 일관성을 확인한다.

1–3번은 v0.12.0, 4번은 v0.13.0, 5번은 v0.14.0으로 릴리즈했다. 전체 정리는 1–8번의 점검·정리를 모두 끝냈을 때 완료한다. 새로운 정보 수집·제공처 간 자동 매칭·범용 변환 프레임워크는 포함하지 않는다. 미리보기 전용 조회처럼 추가 구조가 필요한 작업은 실제 응답 크기와 사용 경로를 확인한 뒤 결정한다.

## 그 밖의 작업

| 작업 | 남은 범위 |
| --- | --- |
| [인물 상세 연결](plans/contributors-details-implementation-plan.md#5a-구현-상태) | 상세 정보 행의 감독·크리에이터 등 TMDB 인물에서 기존 인물 상세 열기. 인물 ID는 이미 응답에 있음 |
| Dependabot pip 보안 업데이트 | `dependabot.yml`의 pip `backend-security` 그룹을 해제. 그룹 보안 업데이트가 시간 초과로 PR을 만들지 못한 사례(oauthlib, #88은 재시도로 생성) |
| [부분 날짜 표시](plans/catalog-contract-implementation-plan.md#별도-부분-날짜-표시) | 출판 외 `formatLooseDate`의 연도·연월 표시 오류. 출판 날짜 정밀도와 종일 일정은 완료 |
| [검색 대기 시간](plans/technical-debt-audit.md#d09-검색의-개별-timeout과-전체-대기-시간이-맞지-않는다) | 제공처별 소요 시간과 전체 예산을 정하고 지연·실패 중에도 부분 결과를 제때 반환 |
| [UI 정리](plans/structure-audit.md#통합-실행-순서) | 대표 화면·모바일 검증 → CSS 소유권 → 공용 부품 → 실제로 어긋난 스타일 값 |
| [라이브러리 성능 측정](plans/technical-debt-audit.md#d10-전체-라이브러리가-초기-진입과-mutation-비용에-연결돼-있다) | 기록 수별 초기 로딩·변경 후 재조회 비용 측정. 기준을 넘을 때만 구조 변경 |
| [스마트 리스트 연결](plans/smart-lists-plan.md#연결-기능-6단계) | 홈 섹션·공유 공개 범위·추천 템플릿 중 필요한 기능부터 추가 |
| [브라우저 후속 검증](plans/e2e-playwright-plan.md#후속-검증) | 리스트 추가·제거·이동·스마트 리스트 반영. 모바일·화면 비교는 UI 정리 전에 확보 |
| [별도 구조 정리](plans/structure-audit.md#통합-실행-순서) | 남은 규칙 중복·tracking/알림 책임 분리는 해당 코드를 수정할 때 진행 |
| [선택적 스마트 리스트 정리](plans/smart-lists-plan.md#선택) | `MediaFacet.replace()` 삭제 대상을 조회한 PK 기준으로 단순화. 성능 차이 미측정 |

## 보류

- [iOS Safari 오버레이](archive/ios-safari-overlays.md): 조사·실험 기록을 보존한다. 키보드 위 딤 문제는 해결 방식이 정해지면 다시 조사한다.

회차 덮어쓰기·백업 기본 검증·CI 변경 감지·worker 한도·종일 일정·브라우저 테스트 기반은 완료했다. [구조 조사 현재 상태](plans/structure-audit.md#현재-상태)에서 확인하며 다시 구현하지 않는다.
