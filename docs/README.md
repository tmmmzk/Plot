# 문서

할 일은 [todo.md](todo.md)에서 시작한다. 모든 작업이 여기에 모이고, 계획 문서가 있는 작업은 링크로 이어진다.

| 폴더 | 내용 |
| --- | --- |
| `plans/` | 진행 중이거나 예정된 작업의 계획과 결정 기록 |
| `reference/` | 지금 코드가 따르는 규칙 |
| `archive/` | 끝난 작업의 기록. 새 작업의 필수 규칙으로 쓰지 않는다 |

## 계획

| 문서 | 상태 |
| --- | --- |
| [작품 데이터 계약 구현 계획](plans/catalog-contract-implementation-plan.md) | 구현 전, 출연 관계 → 원제·출판 정보 → 회차·분류의 필드 재설계와 이행·배포. 부분 날짜 표시는 별도 작은 수정 |
| [스마트 리스트](plans/smart-lists-plan.md) | 기본 기능·채택한 조건 구현, 홈·공유 공개 범위·추천 템플릿 연결 남음 |
| [브라우저 흐름 검증](plans/e2e-playwright-plan.md) | 기반과 주요 흐름 구현, 리스트·UI 검증 등 후속 범위 정리 |

## 참고

| 문서 | 내용 |
| --- | --- |
| [공급자 분류와 검색 계약](reference/provider-classification-implementation.md) | 작품 식별, 보관 분류, 공급자별 규칙, 검색 페이지네이션 |
| [API 필드 의미 전수 조사](plans/api-field-semantics-audit.md) | 최종 구현 계획의 근거. AF01–AF20의 코드 경로와 재현 결과 |
| [구조 전수 조사](plans/structure-audit.md) | 수정 이력과 남은 UI·규칙 중복·성능 작업 |
| [기술 부채 조사](plans/technical-debt-audit.md) | 조사 당시 진단과 재현 기록. 현재 진행 상태는 구조 조사와 최종 구현 계획 참조 |

## 기록

| 문서 | 내용 |
| --- | --- |
| [API 필드 조사 목록](archive/api-field-inventory.md) | 2026-09-30 기준 스키마·경로·정규화 필드 스냅샷. 현재 구현 명세는 최종 계획과 코드 참조 |
| [리팩토링 체크리스트](archive/refactoring-checklist.md) | PR #38~#44 리팩토링 작업 이력 |
| [백그라운드 작업 정리](archive/background-tasks.md) | worker 작업 목록, 요약 재계산, 상태별 상세 정보 주기 갱신(#50) |
| [다이얼로그 개편](archive/dialog-overhaul.md) | 닫힘 구조, 저장하지 않은 변경 보호, 확인창, 단계·크기 정리(#51~#53, 4·5차) |
| [iOS Safari 오버레이](archive/ios-safari-overlays.md) | 하단 바 색, 토스트 그림자, 키보드가 열릴 때 딤이 비는 문제 조사와 보류한 수정 |
