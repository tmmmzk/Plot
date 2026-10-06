# 문서

갱신일: 2026-10-05

현재 작업과 보류 항목은 [todo.md](todo.md)에서 시작한다. 세부 계약·검증 근거·구현 이력은 아래 문서로 이어진다. 구현 완료와 운영 배포 완료는 구분한다.

| 폴더 | 내용 |
| --- | --- |
| `plans/` | 진행·예정 작업의 계획과 미해결 항목이 있는 조사 근거 |
| `reference/` | 지금 코드가 따르는 규칙 |
| `archive/` | 재조사에 필요한 실험·실패 기록. 현재 계약은 `reference/`와 코드 참조 |

## 계획

| 문서 | 상태 |
| --- | --- |
| [작품 데이터 계약 구현 계획](plans/catalog-contract-implementation-plan.md) | 1–3번 v0.12.0, 4번 v0.13.0, 5번 v0.14.0, 6·7번 v0.15.0 릴리즈 완료. 다음은 8번 |
| [사용자 기록·회차·분류](plans/tracking-classification-implementation-plan.md) | 4번 PR #84·#85 병합, v0.13.0 릴리즈 완료 |
| [사람·회사 역할과 영상·게임 상세](plans/contributors-details-implementation-plan.md) | 5번 PR #86·#87 병합, v0.14.0 릴리즈 완료 |
| [남은 작품 필드와 종류별 응답](plans/remaining-fields-implementation-plan.md) | 7번 PR #91·#95 병합, v0.15.0 릴리즈·배포 완료 |
| [작품·기록 응답 분리](plans/item-record-split-implementation-plan.md) | 8a 완료(PR #97), 8b 완료(PR #98), 8b-2 완료(PR #99), 8b-3a 완료(PR #100), 8b-3b·8b-4·8c 미착수 |
| [스마트 리스트](plans/smart-lists-plan.md) | 기본 기능·채택한 조건 구현, 홈·공유 공개 범위·추천 템플릿 연결 남음 |
| [브라우저 흐름 검증](plans/e2e-playwright-plan.md) | 기반·주요 기록·캘린더·출연 흐름 구현. 리스트 흐름과 UI 정리 전 모바일·화면 비교 검증 남음 |

## 참고

| 문서 | 내용 |
| --- | --- |
| [공급자 분류와 검색 계약](reference/provider-classification-implementation.md) | 작품 식별, 보관 분류, 공급자별 규칙, 검색 페이지네이션 |
| [출판 정보 계약](reference/catalog-publication.md) | 작품·선택 판본의 범위, 날짜·수량·언어·ISBN, 추가·갱신·백업·이행 규칙 |
| [백그라운드 작업](reference/background-tasks.md) | worker 순서·시간 예산, 요약·facet 재계산, 상세 갱신·총량 보호, 일정·알림 재시도 |
| [다이얼로그 사용 규칙](reference/dialogs.md) | presence 배치·닫기·포커스, 입력 보호·부분 저장, 확인창·단계·크기와 유지한 한계 |

## 조사 근거

조사 당시의 발견과 수치는 보존한다. 각 문서 상단의 현재 상태에서 완료·부분 처리·남은 항목을 구분한다.

| 문서 | 내용 |
| --- | --- |
| [API 필드 의미 전수 조사](plans/api-field-semantics-audit.md) | AF01–AF20의 재현 근거와 데이터 계약 1–8번의 처리 범위 |
| [구조 전수 조사](plans/structure-audit.md) | S01–S35의 처리 상태와 남은 UI·규칙 중복·성능 작업 |
| [기술 부채 조사](plans/technical-debt-audit.md) | D01–D10의 처리 상태, 검색 시간 예산, 라이브러리 성능 기준선과 후속 측정 범위 |

## 기록

| 문서 | 내용 |
| --- | --- |
| [iOS Safari 오버레이](archive/ios-safari-overlays.md) | 하단 바 색, 토스트 그림자, 키보드가 열릴 때 딤이 비는 문제 조사와 보류한 수정 |

## 보존과 삭제

- 미해결 작업·검증 범위는 계획과 할 일에 남긴다. 실기기 재현이나 실패한 접근처럼 재조사에 필요한 고유한 기록은 archive에 둔다.
- 완료 문서의 현재 규칙·측정값·판단 근거는 담당 문서에 합친다. 옮긴 뒤 고유한 내용이 없는 체크리스트·중복 계획은 참조 링크를 고치고 삭제한다.
- 코드에서 다시 뽑을 수 있는 필드·경로 목록은 별도로 보존하지 않는다. 조사 기준 커밋·추출 방법·요약 수치를 조사 문서에 남긴다.

## 실행 안내

| 문서 | 내용 |
| --- | --- |
| [프로젝트 README](../README.md) | 설치·운영·업데이트·백업·복구 |
| [프론트엔드 안내](../frontend/README.md) | 개발·단위 및 상태 통합 테스트 |
| [프론트엔드 API 계약](../frontend/src/api/README.md) | API 모듈 경계, 생성 타입과 계약 표식 |
| [브라우저 테스트 실행](../e2e/README.md) | 격리 스택 실행·디버깅·테스트 작성 규칙 |
