# 검색 페이지네이션 실호출 검증

2026-09-10. 현재 작업 디렉터리를 Docker에 마운트하고 저장된 키로 7개 공급자를 직접 호출했다. 검색 캐시를 거치지 않았으며 키·인증 헤더·전체 URL/응답은 출력하지 않았다. 서비스 코드나 사용자 기록을 이 조사에서 수정하지 않았다.

## 결과

| 공급자 | 1페이지 / 2페이지 | 마지막 페이지 표본 | 판정 |
|---|---|---|---|
| YES24 | 체인소맨 20 / 새 ID 20 | 3페이지 4개, has_more=false (총 44) | 표본 정상 |
| Kakao | 원피스 20 / 새 ID 20 | 50페이지 20개, is_end=true, has_more=false | 제공 검색 범위 내 정상 |
| 국립중앙도서관 | 원피스 20 / 새 ID 20 | 39페이지 4개, has_more=false (총 764) | 표본 정상 |
| Open Library | tolkien 20 / 새 ID 20 | 104페이지 3개, has_more=false (총 2063) | 표본 정상 |
| TMDB 영화 | love 20 / 새 ID 20 | 500페이지 20개, has_more=false | 제공 검색 범위 내 정상 |
| TMDB TV | love 20 / 새 ID 20 | 252페이지 2개, has_more=false | 표본 정상 |
| IGDB | Final Fantasy 19 / 19개 중 새 ID 13 | 3페이지에 새 ID 20개 추가 확인 | **종료 판단 오류** |
| AniList | One Piece 첫 요청 HTTP 403 + 서비스 일시 중단 오류 | 장애 확인 후 추가 요청하지 않음 | **검증 불가** |

정상으로 표시한 공급자의 샘플 페이지 간 중복 ID는 없었다. 전체 중간 페이지를 순회한 것은 아니며, UI와 서명 커서 흐름의 실브라우저 E2E 검증은 아니다. TMDB TV의 total_results는 호출 사이 5021→5022로 바뀌었다. 외부 검색 결과는 고정 스냅샷이 아니므로 모든 시점에 누락/중복이 없음을 보장하지 않는다.

## IGDB에서 재현된 결함

아래는 수정 전 관측 기록이며 후속 수정 결과는 다음 절에 따로 기록했다.

- 요청은 실제로 limit=20, offset=0/20으로 전송됐다. 페이지 번호만 바꾸고 같은 요청을 보내는 문제는 아니다.
- 현재 `len(results) >= page_size`를 has_more로 쓰므로 19개인 첫 페이지에서 더 보기가 사라진다.
- 그러나 두 번째 페이지에는 새 ID 13개가 있고, 세 번째 페이지에는 새 ID 20개가 더 있다. Final Fantasy로 재호출해 같은 현상을 확인했다.
- 첫 두 페이지에 중복 ID 6개가 재현됐다. 프런트 중복 제거는 중복 표시를 막지만 조기 종료나 잠재적인 누락까지 해결하지 않는다. 공급자의 검색 정렬/offset 의미는 추가 확인이 필요하며 그 원인을 확정하지 않았다.
- Cyberpunk 2077은 9개 다음 0개였다. 짧은 페이지가 실제 마지막일 수도 있지만, 짧다는 이유만으로 종료를 확정해서는 안 된다.
- 따라서 이전의 “7개 모두 구현·모의 테스트 통과”는 “7개 모두 실호출 정상”을 뜻하지 않는다. IGDB 종료 판단 수정과 실제 페이지 경계 재검증이 필요하다. 이번 요청은 검증이므로 서비스 수정은 하지 않았다.

## 재현과 근거

### 후속 수정 확인

IGDB는 짧은 페이지에서도 계속 탐색하고 빈 페이지에서 종료하도록 수정했다. 기존 has_more=false 캐시를 재사용하지 않도록 검색 캐시 버전도 변경했다. 정렬이나 검색어 매칭 방식을 바꾸지는 않았다.

실제 재조회 결과: Final Fantasy 19→19→20개 페이지 모두 has_more=true, Cyberpunk 2077은 9개(true)→0개(false)였다. 중복 ID는 원본에서 여전히 반환되며 기존 화면의 provider/type/ID 중복 제거로 한 번만 표시한다. 공급자의 검색 offset/정렬 때문에 생길 수 있는 모든 누락까지 해결했다고 주장하지 않는다. 종료 확인을 위해 마지막 빈 페이지 요청이 한 번 추가될 수 있다.

회귀 사례에 19→19(중복 포함)→20→0개 흐름과, 짧은 페이지의 다음 커서가 캐시를 거쳐도 유지되는지 추가했다.

수정 후 전체 백엔드 246개, 프런트 17개 테스트 통과. 로컬 Docker backend/notifications 재빌드·반영과 health 정상 응답을 확인했다. AniList는 계속 별도 미검증 항목이다.

`docker compose run --rm --no-deps -T --entrypoint python -v /home/siwoo/Code/Plot/backend:/app backend manage.py shell < backend/scripts/audit_all_search_pages.py`

`docker compose run --rm --no-deps -T --entrypoint python -v /home/siwoo/Code/Plot/backend:/app backend manage.py shell < backend/scripts/audit_igdb_page_edges.py`

두 스크립트는 외부 API 쿼터를 사용한다. [발췌 JSON](provider-pagination-audit-2026-09-10.json)에 실제 페이지 입력, 공급자 페이지 메타데이터, ID 중복 및 종료 판단을 기록했다.
