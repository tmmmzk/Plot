# 브라우저 흐름 테스트

실제 백엔드, DB, Redis, nginx를 띄우고 Playwright(Chromium)로 핵심 흐름을 확인한다. 구현한 흐름과 남은 범위는 [검증 현황과 후속 계획](../docs/plans/e2e-playwright-plan.md)에 있다.

## 실행

```bash
./run.sh
```

Docker만 있으면 된다. 이 체크아웃의 백엔드와 프론트엔드 이미지를 빌드하고, 테스트 전용 스택(`plot-e2e`)을 띄워 시드한 뒤 테스트를 돌리고, 볼륨까지 지운다. 인자는 `playwright test`로 넘어간다.

```bash
./run.sh tests/record-save.spec.ts
```

결과는 `artifacts/`에 남는다. `artifacts/report/index.html`이 보고서이고, 실패한 테스트의 스크린샷과 trace, 스택 전체 로그(`stack.log`)가 함께 있다. CI는 재시도한 테스트의 trace를 남기고, 성공해도 결과를 올려서 재시도로 통과한 테스트도 원인을 볼 수 있다. trace는 `npx playwright show-trace <파일>`로 연다.

테스트는 Playwright 공식 Docker 이미지 안에서 돈다. 개발 환경의 OS와 상관없이 CI와 같은 브라우저로 돌리기 위해서다.

### 스택을 남겨 두고 디버깅하기

```bash
PLOT_E2E_KEEP=1 ./run.sh
```

끝난 뒤에도 스택이 남고, 프론트엔드가 `http://localhost:18080`에 열린다. 이때는 호스트에서 바로 돌릴 수 있다(`npm ci`, `npx playwright install chromium` 뒤).

```bash
PLOT_E2E_PASSWORD=e2e-only-account-password npx playwright test --ui
```

다 보면 `docker compose -f compose.yml --profile runner down --volumes`로 지운다. 개발 서버(5173)는 React StrictMode와 HMR 때문에 결과가 다를 수 있어 대상으로 쓰지 않는다. 판단 기준은 CI다.

## 구성

- `compose.yml`: 테스트 전용 스택. 개발·운영 스택과 프로젝트 이름, 볼륨, `.env`를 공유하지 않는다. 백엔드, DB, Redis는 외부로 나가는 경로가 없는 네트워크에 있어서 제공처 API를 부를 수 없다. worker는 띄우지 않는다
- `run.sh`: 이미지 빌드 → 기동과 마이그레이션 → 시드 → 테스트 → 로그 수집과 정리
- 시드: 백엔드의 `seed_e2e` 명령(`backend/apps/core/management/commands/seed_e2e.py`). 계정과 작품을 만들고 모든 제공처를 끈다. `PLOT_E2E=true`인 스택에서만 돈다
- `tests/data.ts`: 시드가 만드는 계정과 작품 이름. **작품을 바꾸려면 시드의 `WORKS`와 이 파일을 함께 고친다.** 제공처 칸은 비워 둔다. 테스트 스택은 외부와 끊겨 있어서, 제공처 ID가 있으면 상세를 열 때마다 갱신을 시도하다 실패한다
- `tests/auth.setup.ts`: 계정마다 한 번 로그인해 세션을 저장한다. 로그인 실패와 반복은 로그인 제한에 쌓이므로 테스트마다 로그인하지 않는다
- `tests/fixtures.ts`: 앱 밖으로 나가는 브라우저 요청을 막고, 앱 API로 상태를 준비하는 `api`를 준다. `api.entry`는 회차나 TV 시즌을 골라 기록을 찾고, `api.keepPlaythroughs`는 테스트가 추가한 회차를 지운다
- 시드의 TV 작품은 시즌별 에피소드 수로 적고, 제공처가 돌려줬을 구조를 그대로 저장한다. 기록은 앱이 작품을 추가할 때와 같은 함수로 만들어서 TV는 첫 시즌 기록과 시청 기록까지 생긴다

## 테스트를 쓸 때

- **시작 상태는 테스트가 스스로 맞춘다.** 기록을 바꾸는 테스트는 시작할 때 `api.resetEntry`로 정해진 상태로 되돌리고, 기록을 더하는 테스트는 `api.keepPlaythroughs`로 시드한 회차만 남긴다. 앞 테스트나 이전 재시도가 저장한 값에 기대지 않는다. 작품은 계정 사이에 공유되므로, 작품 자체를 바꾸거나 기록을 지우는 테스트는 그 테스트만 쓰는 작품을 시드에 둔다. 제공처가 꺼져 있어 작품 추가 API로는 만들 수 없다
- **선택자는 역할과 이름으로.** `getByRole`, `getByLabel`을 먼저 쓴다. 이름으로 구분할 수 없는 반복 항목에만 `data-testid`를 쓴다. CSS 선택자와 XPath는 쓰지 않는다
- **기다림은 확인문으로.** `expect(locator).toBeVisible()`처럼 재시도하는 확인문으로 기다린다. `waitForTimeout`과 `force: true`는 lint가 막는다. 빠진 `await`도 lint가 잡는다
- **새로고침으로 통과시키지 않는다.** 캐시 문제를 가린다. 화면 안에서 이동해 확인한다
- **날짜는 상대값으로.** 서버 시간은 고정할 수 없다. 날짜가 걸린 데이터는 실행 시각 기준으로 만들고, 확인은 날짜 문자열보다 상태로 한다

```bash
npm run lint
```
