# 테스트 정리 계획

작성일: 2026-10-22. 갱신일: 2026-10-23. 단위·통합 테스트를 [테스트 작성 규칙](../reference/testing.md)에 맞추고, 그다음 브라우저 테스트를 보강한다. 끝나면 이 문서는 지운다.

## 현재 상태

- **프론트**: 끝났다(#193–#200). 새 규칙(상수 베끼기, 같은 경로 표 입력)에 맞춰 한 번 더 걸렀다. 테스트 52개 파일 715개가 모두 Vitest + jsdom + Testing Library로 돌고, 옛 vm 로더와 react-test-renderer는 지웠다. 실행 방법은 [프론트엔드 안내](../../frontend/README.md)에 있다.
- **백엔드 `providers`**: 끝났다(#202–#204). 테스트를 제공처·주제별 클래스로 나누고 규칙마다 쪼갰으며, 캐시는 mock 대신 locmem에 실제로 저장해 확인한다. 백업 이행 테스트 2개는 media로 옮겼고, IGDB 토큰·검색 캐시 비우기 제한·인기작 요청 오류 테스트를 더했다.
- **백엔드 `media`**: 진행 중. `tests.py`에서 검색·discover·카탈로그 API 테스트를 `tests_catalog_api`로, 작품 새로고침 API 테스트를 `tests_metadata_refresh`로, TV·회차 테스트를 `tests_tv_tracking`으로, 기록 수정 테스트를 `tests_tracking_api`로, 작품 추가·조회 테스트를 `tests_library_api`로, 활동·타임라인 테스트를 `tests_activity_api`로 옮기고 `tests.py`는 지웠다. API 테스트의 공통 준비는 `test_support.MediaApiTestCase`에 있다. 앱 코드를 읽지 않는 이미 배포된 마이그레이션 테스트 10개와 `tests_identity`의 되돌리기 확인도 지웠다. 작품 정보 계약 테스트와 그 픽스처의 실제 작품·인물·ISBN은 가상 값으로 바꿨고, `national_library_creators`는 지웠다. 일정 테스트는 제공처 동기화(`tests_release_sync`)와 다음 회차·일정 API로 나눴고, 구독 주소 토큰이 요청 로그에 남지 않는지 확인하는 테스트를 더했다.
- **다음**: media 이미지·통계·리스트다. 0064 마이그레이션 테스트는 다음 배포 뒤에 지운다. `core/tests.py`에 남은 실제 ISBN은 core 차례에 바꾼다.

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
2. `media`(약 10,000줄, 여러 PR): `tests.py`(2,189)를 먼저 주제별로 나누고, 일정(`tests_calendar` 1,020, `tests_icalendar`), 이미지(`tests_images` 803), 통계(`tests_activity_stats` 747), 리스트(`tests_smart_lists` 729), 작품 정보 계약(`tests_publication`, `tests_credits`, `tests_media_summary`, `tests_titles`, `tests_details`, `tests_remaining_fields`, `tests_metadata_refresh`), 기록(`tests_tracking_contract`)
3. `core`: `tests.py`(1,415), `tests_admin`, `tests_auth_posters`
4. `notifications`: `tests.py`(1,007)

## 브라우저

1. **항목 추가**: 별점 팝오버(1440px·390px에서 고르기 → 저장 → 다시 열기) 등 빠진 흐름
2. **재시도 정책 점검**: 최근 CI에서 재시도로 통과한 테스트를 확인하고 `failOnFlakyTests`를 켤지 정한다([e2e 계획](e2e-playwright-plan.md#후속-검증))
