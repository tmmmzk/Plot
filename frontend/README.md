# 프론트엔드 개발

## 검사 명령

- `npm test`: 동작 회귀와 모듈 경계 검사(Vitest, jsdom, Testing Library)
- `npx vitest`: 바꾼 파일의 테스트만 다시 도는 감시 모드
- `npm run lint`: React Hook, 사용하지 않는 코드, 중복 import 검사
- `npx tsc --noEmit`, `npx tsc --noEmit -p tests`: 앱과 테스트의 타입 검사. 앱(`src`)에는 Node 타입이 없고, 테스트 설정(`tests/tsconfig.json`)만 Node 타입을 쓴다
- `npm run build`: 라이선스 파일 생성과 프로덕션 빌드

## 서버 상태와 모듈 경계

테스트 작성 기준은 [테스트 작성 규칙](../docs/reference/testing.md)을 따른다. 공용 설정(`tests/setup.ts`)은 jsdom에 없는 포인터 캡처, `ResizeObserver`, `IntersectionObserver`, `matchMedia`를 채우고, 브라우저에서만 애니메이션하는 NumberFlow를 숫자 글자로 바꾼다. 테스트 데이터의 기본값은 `tests/factories.ts`에 있다. `module-boundaries`는 정적 경계 검사다. 실제 브라우저와 백엔드가 함께 있어야 하는 흐름(저장 뒤 다른 화면의 반영, 레이아웃)은 [브라우저 흐름 테스트](../e2e/README.md)(Playwright)가 맡는다.

- React Query 키는 `src/lib/queryKeys.ts`에서 정의한다. 화면에서 배열 키를 직접 만들지 않는다.
- 전체 기본 캐시 시간은 `src/main.tsx`, 미디어 캐시 시간은 `src/lib/cache.ts`에서 관리한다. 기능별 `staleTime`과 `gcTime`은 공개 공유 목록처럼 재검증 정책이 다르거나, 제공자 응답처럼 유효 시간이 명확한 경우에만 해당 query 가까이에 둔다.
- 여러 화면이 함께 갱신되어야 하는 mutation은 `trackingCache.ts`, `listCache.ts`처럼 해당 도메인의 캐시 함수에서 처리한다. 한 화면에서만 쓰는 단순 갱신까지 별도 계층으로 만들 필요는 없다. 저장을 캐시에 반영하는 방식은 [저장 뒤 화면 맞추기](../docs/reference/saving.md)에서 고른다.
- 기능 코드는 API 모듈과 타입 파일을 직접 import한다. 묶어서 다시 내보내는 파일은 두지 않는다. 테스트가 소스 모듈의 순환 의존성을 검사한다.

## 여러 단계의 저장

알림 채널 활성화와 규칙 내용, 기록과 작품 분류, 홈 배경과 섹션, 리스트 정보와 표지는 한 API 요청·DB 트랜잭션으로 저장한다. 기록 창은 분류를 바꿨을 때만 기록 요청에 분류를 담고, 분류만 바꿨으면 작품 요청으로 보내 기록의 수정 시각을 바꾸지 않는다. 홈 구성과 리스트 정보는 파일과 나머지 입력을 multipart 요청 하나에 담고, 서버는 파일을 먼저 쓴 뒤 트랜잭션 안에서 값을 바꾸고 커밋된 뒤에만 옛 파일을 지운다. 작품 포스터와 배경처럼 파일 요청이 나뉘는 저장은 독립 단계로 처리하고, 단계는 [`runOrderedSave`](src/lib/orderedSave.ts)로 잇는다. 뒤 단계가 실패해도 성공한 응답을 캐시에 반영하고 완료된 입력을 제거한다. 사용자에게 저장은 버튼 한 번이므로, 안내는 저장하지 못한 것과 다시 저장하라는 말만 하고 앞 단계가 저장됐다는 설명은 붙이지 않는다. 재시도는 실패한 단계부터 한다.

부분 저장 뒤 입력 보호의 비교 기준도 마지막 성공한 응답으로 바꾼다. 창 배치·닫기·확인창·포커스와 기능별 변경 판단은 [다이얼로그 사용 규칙](../docs/reference/dialogs.md)을 따른다.

## 스타일 소유권

- 스타일은 그 모양을 그리는 컴포넌트 옆의 CSS Modules(`*.module.css`)에 두고 그 컴포넌트에서 import한다. 여러 화면이 쓰는 부품은 쓰는 곳이 아니라 그 부품을 그리는 폴더가 주인이다. 기본 규칙과 반응형 규칙은 같은 파일에 둔다.
- 전역 CSS는 `src/styles/base.css`(리셋, 디자인 토큰, 요소 기본값, `srOnly`·`plotIcon` 같은 정말 공용인 클래스)와 `src/styles/interaction.css`(버튼의 호버와 누름), `src/styles/motion.css`(공용 애니메이션, 테마 전환)만 둔다. 둘 다 `src/styles.css`에서 불러오고, `main.tsx`가 어떤 컴포넌트보다 먼저 import한다.
- 우선순위는 CSS 계층이 정한다. `styles.css`가 `@layer base, components`를 선언하고, `base.css`는 `base`, `components/` 아래 공용 부품의 모듈은 `components`, 기능 화면 모듈은 계층 밖에 둔다. 그래서 기능 화면의 클래스는 불러오는 순서와 상관없이 공용 부품의 기본 모양을 이긴다. `motion.css`는 동작 줄이기 `!important` 규칙이 마지막에 오도록 계층 밖에 둔다.
- `button`의 호버와 누름은 `src/styles/interaction.css`가 한 번만 적는다. `--surface`에 글자색을 6%, 10% 섞은 `--surface-hover`, `--surface-press`로 배경색을 바꾼다. 터치 기기에는 호버를 두지 않는다. 그래서 화면은 평소 배경과 선택 상태를 `--surface`로만 적고, `button`의 `:hover`, `:active`에는 배경을 쓰지 않는다.
- 배경이 바뀌지 않는 버튼은 `button.module.css`의 클래스를 `composes`한다. 그냥 끄면 `plainButton`, 글자뿐인 버튼은 `textButton`(`opacity` 0.78), 이미지 버튼은 `imageButton`(이미지 위 검은 막의 `opacity`)이다.
- `a`, `select`, `summary`는 글자 링크가 있어 공통 규칙 밖이고, 표면이 있는 것만 같은 토큰으로 호버와 누름을 적는다. `box-shadow`, `filter`로 호버를 애니메이션하지 않고, 입력칸은 포커스 표시만 둔다.
- 공용 부품의 모양은 그 부품의 모듈이 정하고, 다른 모양은 변형 prop이나 context, CSS 변수(`--control-*`, `--shelf-title-color` 등)로 고른다. 여러 곳에서 반복되는 모양만 변형이나 변수로 만들고, 한 화면에서만 필요한 모양은 그 화면의 클래스로 덮는다. 부품에 넘기는 `className`은 주로 배치(위치, 바깥 여백, 너비, 안쪽 항목 배치)에 쓴다.
- 다른 기능의 클래스를 가져다 쓰거나 전역 클래스 이름에 기대지 않는다. 같이 쓸 모양은 공용 부품으로 올린다. CSS가 없는 표식 클래스도 붙이지 않는다.
- 모듈의 `:global(...)`은 바깥 라이브러리(Recharts)와 아이콘(`plotIcon`)에만 쓴다.
- `data-*` 선택자는 자기 요소의 상태와 변형(`data-theme`, `data-variant`, `data-loading`, `data-current` 등)에만 쓰고, 다른 부품의 안쪽을 찾는 데 쓰지 않는다.
- 클래스 합치기는 `cx()`를 쓴다. 테스트는 클래스가 아니라 role·텍스트·`data-testid`로 요소를 찾는다. 프론트 테스트 로더는 모듈 import를 클래스 이름 그대로 돌려준다.
