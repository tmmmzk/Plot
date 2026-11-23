# 문서

갱신일: 2026-11-24

현재 작업과 보류 항목은 [todo.md](todo.md)에서 시작한다. 세부 규칙과 남은 작업의 근거는 아래 문서로 이어진다.

| 폴더 | 내용 |
| --- | --- |
| `plans/` | 진행·예정 작업의 계획과 남은 항목이 있는 조사 |
| `reference/` | 지금 코드가 따르는 규칙 중 코드만 봐서는 알기 어려운 것 |
| `archive/` | 다시 조사할 때 필요한 실험·실패 기록 |

## 계획

| 문서 | 상태 |
| --- | --- |
| [도구](plans/tools-plan.md) | 도구 메뉴와 정사각 격자 콜라주는 #253에서 끝남. 순위형 콜라주 → 티어리스트 |
| [통계와 Replay](plans/stats-plan.md) | 통계 일원화와 연간 화면은 v0.21.0에서 끝남. 카드 보기 → 공유 이미지 |
| [스마트 리스트](plans/smart-lists-plan.md) | 공유 공개 범위·추천 템플릿 연결과 선택 정리만 남음 |
| [구조 전수 조사](plans/structure-audit.md) | S01–S35의 처리 상태, 남은 UI·규칙 중복 작업, 주변 작업 때 정리할 것 |

## 참고

| 문서 | 내용 |
| --- | --- |
| [구조 원칙](reference/structure-principles.md) | 고칠 때의 기준, 지금 유지하는 설계, 정리를 멈출 기준 |
| [통계와 Replay](reference/stats.md) | 계산 위치와 API, 집계 원칙, 기록 값의 DB 제약, 세는 기준, Replay 집계·카드 기준·서버 판단, 연도 전환 성능 |
| [TV 기록](reference/tv-records.md) | 기록 단위와 회차, 작품 상태, 진행 출처, 스페셜, 시즌 카드, 시즌 화면, 저장 계약, 백업 |
| [리스트와 스마트 리스트](reference/lists.md) | 조건·결과·정렬·저장 규칙, 조건 편집 화면, 홈 리스트 섹션, 성능 기준 |
| [저장 종류와 분류](reference/media-category.md) | `media_type`과 분류를 쓰는 곳, 분류 주소, 프론트 타입 |
| [공급자 분류와 검색 계약](reference/provider-classification-implementation.md) | 작품 식별, 보관 분류, 공급자별 규칙, 검색 페이지네이션, 평점 출처 |
| [출판 정보 계약](reference/catalog-publication.md) | 작품·선택 판본의 범위, 날짜·수량·언어·ISBN, 추가·갱신·백업·이행 규칙 |
| [백그라운드 작업](reference/background-tasks.md) | worker 순서·시간 예산, 요약·facet 재계산, 상세 갱신·총량 보호, 일정·알림 재시도 |
| [다이얼로그 사용 규칙](reference/dialogs.md) | presence 배치·닫기·포커스, 입력 보호·부분 저장, 확인창·단계·크기와 유지한 한계 |
| [스켈레톤 규칙](reference/skeletons.md) | 언제 쓰는가, 크기, 색, 표시와 애니메이션, 스크린리더 |
| [다국어 규칙](reference/i18n.md) | 언어 설정, 화면 사전, 오류 코드 기준, 저장 값 속 문구, 서버가 만드는 글 |
| [테스트 작성 규칙](reference/testing.md) | 단위·통합·브라우저 층 나누기, 테스트 하나의 기준과 이름, 가상 데이터와 실제 샘플, 지울 테스트 |

## 기록

| 문서 | 내용 |
| --- | --- |
| [iOS Safari 오버레이](archive/ios-safari-overlays.md) | 하단 바 색, 토스트 그림자, 키보드가 열릴 때 딤이 비는 문제 조사와 보류한 수정 |

## 보존과 삭제

- 남은 작업과 검증 범위는 계획과 할 일에 둔다.
- 작업이 끝나면 지금도 따르는 규칙 중 코드만 봐서 알기 어려운 것만 `reference/`로 옮기고, 계획과 조사 문서는 지운다. 당시의 결정과 검증은 PR과 git 기록에 남는다.
- 실기기 재현이나 실패한 접근처럼 다시 조사할 때 필요한 기록만 `archive/`에 둔다.

## 실행 안내

| 문서 | 내용 |
| --- | --- |
| [프로젝트 README](../README.md) | 설치·운영·업데이트·백업·복구 |
| [프론트엔드 안내](../frontend/README.md) | 개발·단위 및 상태 통합 테스트 |
| [번역 용어집](../frontend/src/i18n/glossary.md) | 용어 대응표, 한국어·영어 문체 기준 |
| [프론트엔드 API 계약](../frontend/src/api/README.md) | API 모듈 경계, 생성 타입과 계약 표식 |
| [브라우저 테스트 실행](../e2e/README.md) | 격리 스택 실행·디버깅, 원칙, 테스트 작성 규칙, 주의할 점, 하지 않기로 한 검증 |
