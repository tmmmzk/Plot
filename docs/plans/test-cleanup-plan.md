# 테스트 정리 계획

작성일: 2026-10-22. 갱신일: 2026-10-23. 단위·통합 테스트를 [테스트 작성 규칙](../reference/testing.md)에 맞추고, 그다음 브라우저 테스트를 보강한다. 끝나면 이 문서는 지운다.

## 현재 상태

- **프론트**: 끝났다(#193–#200). 새 규칙(상수 베끼기, 같은 경로 표 입력)에 맞춰 한 번 더 걸렀다. 테스트 52개 파일 715개가 모두 Vitest + jsdom + Testing Library로 돌고, 옛 vm 로더와 react-test-renderer는 지웠다. 실행 방법은 [프론트엔드 안내](../../frontend/README.md)에 있다.
- **백엔드 `providers`**: 끝났다(#202–#204). 테스트를 제공처·주제별 클래스로 나누고 규칙마다 쪼갰으며, 캐시는 mock 대신 locmem에 실제로 저장해 확인한다. 백업 이행 테스트 2개는 media로 옮겼고, IGDB 토큰·검색 캐시 비우기 제한·인기작 요청 오류 테스트를 더했다.
- **백엔드 `media`**: 끝났다(#205–#210). `tests.py`를 주제별 파일(`tests_catalog_api`, `tests_tv_tracking`, `tests_tracking_api`, `tests_library_api`, `tests_activity_api`, `tests_release_sync` 등)로 나눠 지웠고, API 테스트의 공통 준비는 `test_support.MediaApiTestCase`에 있다. 긴 테스트는 규칙마다 쪼갰다. 앱 코드를 읽지 않는 이미 배포된 마이그레이션 테스트 10개와 되돌리기 확인을 지웠고, 실제 작품·인물·ISBN은 가상 값으로 바꿨다. 구독 주소 토큰 로그 필터와 완결 작품의 다음 회차 테스트를 더했다.
- **백엔드 `core`**: 끝났다(#211–#212). `tests.py`를 설정(`tests_settings`), 백업(`tests_backup`), 인증(`tests_auth`), 상태 확인(`tests_health`)으로 나눠 지웠고, 공통 준비는 `test_support.SettingsApiTestCase`에 있다. 설정·백업·인증·관리자·로그인 포스터의 긴 테스트는 규칙마다 쪼갰고, 앱 코드를 읽지 않는 배포된 마이그레이션 테스트 2개를 지웠다.
- **백엔드 `notifications`**: 끝났다(#213). `tests.py`를 채널 API(`tests_channels`), 전송 시점(`tests_delivery`), 서비스별 메시지(`tests_senders`), 설정 검증(`tests_config`)으로 나눠 지웠고, 공통 준비는 `test_support.NotificationTestCase`에 있다. 앱 코드를 읽는 0007 마이그레이션 테스트는 남겼다.
- **브라우저**: 내 평점 별점·통계·타임라인 반영과 390px 실행을 더하고 재시도로 통과한 테스트를 실패로 보게 했다. 남은 것은 아래 2번이다. 0064 마이그레이션 테스트는 다음 배포 뒤에 지운다.

## 진행 방식

PR마다 지킨 방식이다. 다음 PR도 같은 방식으로 한다.

- **PR 크기**: 변경 500줄 안팎으로 나누고 하나씩 머지한다. 큰 파일은 묶음을 나눈다.
- **커밋**: 파일(또는 함께 바뀌어야 하는 묶음)마다 하나씩 나눈다. 커밋마다 그 시점 상태에서 테스트·타입 검사·lint가 통과해야 한다. 나머지 변경을 `git stash push --keep-index --include-untracked`로 치워 두고 검사한 뒤 커밋하고 되돌린다. 검사 실패를 출력 필터가 가리지 않게 한다(`pipefail`).
- **한 번에 하기**: 파일마다 이름 바꾸기, 가상 데이터로 바꾸기, 지울 테스트 지우기를 한 번에 해서 같은 파일을 두 번 손대지 않는다.
- **새 테스트 확인**: 바꾼 테스트가 실제로 잡는지, 원래 코드의 처리 하나를 잠깐 빼서 실패하는지 본다. 원래 코드는 `trap`으로 반드시 되돌리고, 시간·메모리 상한을 건다.
- **PR 본문**: `## 주요 변경사항` 아래 `###` 섹션(옮긴 것 → 지운 테스트 → 검증). 지운 테스트는 이름과 이유를 한 줄씩 적는다. 지울지 애매한 것은 지우지 않는다.

## 백엔드

러너는 Django 테스트 그대로 둔다. 이름을 `test_<조건>_<결과>`로 바꾸고(무엇에 대한 테스트인지는 클래스 이름이 말한다), 실제 작품명·인명을 가상 데이터로 바꾸고, 지울 테스트를 지운다. 제공처 응답을 해석하는 테스트의 실제 샘플(`providers` 테스트, `*.fixture.json`)은 남긴다.

로컬 실행: 돌고 있는 백엔드 이미지는 빌드할 때의 소스를 담고 있어서, 작업 트리를 덮어 씌운 일회성 컨테이너로 돌린다. 파일 소유권을 맞추려고 사용자 ID로 돌린다. 로컬에서 `--parallel`은 실패한 테스트의 traceback을 넘기지 못해 멈추므로 직렬로 돌린다(CI는 `--parallel 2`).

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm -T --user "$(id -u):$(id -g)" \
  -v "$PWD/backend/apps:/app/apps" -v "$PWD/backend/plot:/app/plot" \
  --entrypoint python backend manage.py test apps.providers --keepdb
```

순서(줄 수는 2026-10-23 기준):

1. ~~`providers`~~: 끝났다(#202–#204)
2. ~~`media`~~: 끝났다(#205–#210)
3. ~~`core`~~: 끝났다(#211–#212)
4. ~~`notifications`~~: 끝났다(#213)

## 브라우저

무엇을 더하고 무엇을 하지 않을지는 [e2e 계획](e2e-playwright-plan.md)에 있다.

1. ~~**기록 쪽**~~: 내 평점 별점, 통계·타임라인 반영, 활동 삭제, 390px 실행, 재시도 정책
2. **리스트·계정 쪽**: 리스트 추가·제거·이동과 저장 실패 재시도, 공유 리스트, 2단계 인증 로그인
