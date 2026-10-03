# 할 일

갱신일: 2026-10-03

진행·예정·보류 작업을 모은다. 세부 규칙과 검증 결과는 연결된 문서에 둔다. 구현 완료와 운영 배포 완료는 구분한다.

## 작품 필드 정리

[작품 데이터 계약 구현 계획](plans/catalog-contract-implementation-plan.md)의 7개 묶음을 순서대로 진행한다. 각 묶음에서 저장·API·화면·백업·기존 데이터 이행과 옛 필드의 우회 해석 제거까지 끝낸다.

| 번호 | 묶음 | 현재 상태 | 세부 문서 |
| --- | --- | --- | --- |
| 1 | 캐릭터·출연 관계 | PR #80 병합, v0.12.0 릴리즈 완료 | [계약·검증](plans/catalog-contract-implementation-plan.md#첫-묶음의-구현-상태) |
| 2 | 제목·원제·표시 부제 | PR #81 병합, v0.12.0 릴리즈 완료 | [계약·검증](plans/catalog-contract-implementation-plan.md#원제-분리의-구현-상태) |
| 3 | 출판 정보 | PR #82·#83 병합, v0.12.0 릴리즈 완료 | [현재 계약](reference/catalog-publication.md), [검증 기록](plans/catalog-contract-implementation-plan.md#출판-정보-검증-기록) |
| 4 | 사용자 기록·회차·분류 | PR #84 병합, 구현·코드 검증 완료, 미배포 | [계약·검증·배포](plans/tracking-classification-implementation-plan.md) |
| 5 | 사람·회사 역할과 영상·게임 상세 | 미착수 | [범위](plans/catalog-contract-implementation-plan.md#조사-항목별-범위와-후속) |
| 6 | 식별자·작품 관계·조회 가능 여부 | 미착수 | [범위](plans/catalog-contract-implementation-plan.md#조사-항목별-범위와-후속) |
| 7 | 활동·공유 표시와 최종 대조 | 미착수 | [범위](plans/catalog-contract-implementation-plan.md#조사-항목별-범위와-후속) |

### 다음 구현

- **5번:** 감독·크리에이터·저자·제작사·개발사·배급사 등 현재 받은 정보의 역할을 보존한다. runtime의 단위·범위, 원어, 게임 형식·플랫폼·버전·기존 완료 시간 정보의 의미를 정리한다.
- **6번:** 제공처·원래 작품 유형·ID와 slug를 보존하면서 식별자 종류와 fallback의 한계를 명시한다. 관계 코드·표시 문구·추천 이유를 구분하고 실제로 지원되는 조회를 표현한다.
- **7번:** 활동의 사실과 화면용 문구를 구분하고 공개 범위·기존 이력을 보존한다. AF01–AF20을 다시 대조해 남은 필드의 의미·타입·누락·단위·범위와 저장·API·화면·백업의 일관성을 확인한다.

1–3번의 첫 릴리즈는 v0.12.0으로 완료했다. 전체 정리는 1–7번의 점검·정리를 모두 끝냈을 때 완료한다. 새로운 정보 수집·제공처 간 자동 매칭·범용 변환 프레임워크는 포함하지 않는다. 미리보기 전용 조회처럼 추가 구조가 필요한 작업은 실제 응답 크기와 사용 경로를 확인한 뒤 결정한다.

### 배포 대기

- **4번:** backend와 frontend를 함께 교체하고 열린 구 화면의 계약 불일치 안내를 확인한다. 새 migration·데이터 backfill은 없다. [완료 기록](plans/tracking-classification-implementation-plan.md#완료-기록)과 [공통 배포·복구 절차](plans/catalog-contract-implementation-plan.md#각-기능-릴리스의-배포와-복구)를 따른다.

배포 전이라는 이유로 다음 구현을 막지 않는다. 이후 배포 묶음과 PR 수는 고정하지 않는다.

## 그 밖의 작업

| 작업 | 남은 범위 |
| --- | --- |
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
