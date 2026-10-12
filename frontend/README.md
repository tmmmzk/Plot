# 프론트엔드 개발

## 검사 명령

- `npm test`: 동작 회귀와 모듈 경계 검사
- `npm run lint`: React Hook, 사용하지 않는 코드, 중복 import 검사
- `npx tsc --noEmit`: 타입 검사
- `npm run build`: 라이선스 파일 생성과 프로덕션 빌드

## 서버 상태와 모듈 경계

테스트는 검증 대상에 따라 구분한다. `detail-models`, `season-overview`, `media-metadata`는 순수 함수 검증이고, `notification-settings`, `tracking-cache`는 React·QueryClient를 사용하는 상태 통합 검증을 포함한다. `module-boundaries`는 정적 경계 검사다. 혼합 파일의 순수 함수 테스트는 그대로 유지한다. 실제 DOM의 포커스, 화면 이동, 캐시 반영처럼 실제 브라우저와 백엔드가 있어야 하는 흐름은 [브라우저 흐름 테스트](../e2e/README.md)(Playwright)가 맡는다.

- React Query 키는 `src/lib/queryKeys.ts`에서 정의한다. 화면에서 배열 키를 직접 만들지 않는다.
- 전체 기본 캐시 시간은 `src/main.tsx`, 미디어 캐시 시간은 `src/lib/cache.ts`에서 관리한다. 기능별 `staleTime`과 `gcTime`은 공개 공유 목록처럼 재검증 정책이 다르거나, 제공자 응답처럼 유효 시간이 명확한 경우에만 해당 query 가까이에 둔다.
- 여러 화면이 함께 갱신되어야 하는 mutation은 `trackingCache.ts`, `listCache.ts`처럼 해당 도메인의 캐시 함수에서 처리한다. 한 화면에서만 쓰는 단순 갱신까지 별도 계층으로 만들 필요는 없다.
- 기능 코드는 호환용 재수출 파일인 `api/index.ts`, `types.ts`, `lib/media.ts`를 import하지 않는다. 테스트가 이 경계와 소스 모듈의 순환 의존성을 검사한다.

## 여러 단계의 저장

알림 채널 활성화와 규칙 내용은 한 API 요청·DB 트랜잭션으로 저장한다. 리스트 정보와 표지, 작품 포스터와 배경처럼 파일 요청이 나뉘는 저장은 독립 단계로 처리한다. 뒤 단계가 실패해도 성공한 응답을 캐시에 반영하고 완료된 입력을 제거하며, 안내에는 반영된 변경과 다시 저장할 범위를 표시한다. 재시도는 실패한 단계부터 한다.

부분 저장 뒤 입력 보호의 비교 기준도 마지막 성공한 응답으로 바꾼다. 창 배치·닫기·확인창·포커스와 기능별 변경 판단은 [다이얼로그 사용 규칙](../docs/reference/dialogs.md)을 따른다.

## 스타일 소유권

- CSS는 그 모양을 그리는 컴포넌트 폴더에 둔다(`features/library/library.css`, `components/poster/poster.css`). 여러 화면이 쓰는 부품은 쓰는 곳이 아니라 그 부품을 그리는 컴포넌트 폴더가 주인이다. 기본 규칙과 반응형 규칙은 같은 파일에 둔다.
- `src/styles/`에는 디자인 토큰과 초기화(`base.css`), 공용 컨트롤(`controls.css`), 모션(`motion.css`)만 둔다. 반복되는 값이 이미 디자인 토큰으로 표현될 때만 `base.css`의 변수를 사용한다.
- 전역 CSS는 모두 `src/styles.css`에서 정한 순서로 불러온다. 컴포넌트에서 전역 CSS를 직접 import하지 않는다. Vite는 컴포넌트가 불러온 CSS의 순서를 개발 서버와 빌드에서 다르게 만들 수 있고, 지금 클래스는 전역이라 순서가 바뀌면 이기는 규칙이 바뀐다.
- 다른 기능의 클래스를 가져다 쓰지 않는다. 같이 쓸 모양은 공용 부품으로 올린다.
- 새 화면과 새 공용 부품은 CSS Modules(`*.module.css`)로 만들어 그 컴포넌트에서 import한다. 기존 CSS는 [UI 정리](../docs/plans/structure-audit.md#통합-실행-순서)에서 기능 폴더 단위로 옮긴다.
- `main.tsx`는 전역 CSS를 어떤 컴포넌트보다 먼저 import한다. 그래야 모듈 CSS가 개발 서버와 빌드 모두에서 전역 CSS 뒤에 온다. 순서가 바뀌면 같은 강도의 공용 규칙(`.actionButton` 등)이 모듈 규칙을 이긴다.
- 모듈 안에서 공용 컨트롤의 클래스(`formControl`, `formFieldLabel` 등)를 고칠 때는 `:global(.formControl)`처럼 표시한다. 프론트 테스트 로더는 모듈 import를 클래스 이름 그대로 돌려준다.
