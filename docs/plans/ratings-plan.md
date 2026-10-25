# 평점 넓히기 계획

작성일: 2026-10-25

상태: 진행 중. 1~3단계(#223~#226)로 애니·만화 상세의 AniList 카드를 누르면 AniList와 MyAnimeList(MAL) 줄이 보인다. 4단계(MDBList)는 취소했다. 남은 일은 응답 정리, 시청 상태 분포, 게임, 책이다.

## 기준

**같은 작품(시즌이면 같은 시즌)을 직접 조회하는 출처만 쓴다.**

- 남이 모은 점수를 다시 받는 모음 서비스(MDBList·OMDb)는 쓰지 않는다. 값이 맞는지 대조할 수 없다.
- 시리즈 전체 점수를 시즌 작품에 붙이지 않는다. 애니는 AniList·MAL이 시즌마다 작품이 따로인데, IMDb·로튼토마토·메타크리틱은 시리즈 점수뿐이다.
- 2026-10-25 MDBList를 붙여 보고 취소했다. 시즌 칸(`seasons[].tomatofresh`)은 유명작 7편 모두 비어 있었고, 사이트마다 점수·인원·링크 말고는 주는 것이 없었다. 서울의 봄 로튼토마토 관객 98%는 7명의 값이었다.

넣지 않는 것: MDBList·OMDb(모음 서비스), Trakt(API 정책), Simkl(VIP 전용), Kitsu, Jikan(공개 API가 2026-10-01에 종료), Tenrai(비공식 베타), OpenCritic(유료 라이선스), IMDb·로튼토마토·메타크리틱·Letterboxd·왓챠피디아(공개 API 없음).

## 지금 구조

- 상세 응답의 `source.rating_sources`가 팝오버에 보일 사이트 키 목록이다(보여 줄 순서). 설정만 보고 정하므로 상세를 열 때 외부 호출이 없다. 작품의 제공처가 꺼졌거나, 출처가 꺼졌거나 키가 없으면 빠진다. 정하는 곳은 `providers/ratings/__init__.py`의 `_askable` 하나다.
- 팝오버가 열리면 클라이언트가 사이트마다 따로, 동시에 `GET /catalog/rating?source=…&provider_key=…&provider_id=…&media_type=…`을 부른다. 클라이언트는 작품 정보만 보내고, 다른 사이트의 ID는 서버가 잇는다.
- 사이트 하나가 줄 하나다. 응답은 그 줄이다.

```
source: "anilist"
score: { value: 84, scale: 100 }   // 사이트가 보여 주는 점수
mean: { value: 82, scale: 100 }    // 보여 주는 점수가 가중치를 둔 값일 때의 단순 평균
scored: 100                        // 점수를 매긴 사람 (AniList는 분포 합계)
listed: 15300
favourites: 420
distribution: [{ score: 70, count: 10 }, …]
rankings: [{ rank: 3, kind: "rated", format: "TV", year: 2024, season: "SPRING" }, …]
url: "https://anilist.co/anime/7"
```

### 링크 연결

`providers/ratings/links.py`의 `LINKS`가 (작품의 제공처, 출처)마다 잇는 방법을 둔다.

| 작품 | 출처 | 방법 |
| --- | --- | --- |
| AniList 애니·만화 | MAL | AniList 상세의 `idMal` |
| IGDB 게임 | Steam | IGDB `external_games` (6단계) |

- `idMal`은 AniList가 직접 관리하는 값이다. 상세 화면이 이미 읽어 캐시한 AniList 상세(`fetch_provider_detail`)에서 꺼내므로 AniList 호출이 늘지 않는다. ARM은 이 값을 모은 서비스라 걷어냈고, 만화도 이어진다.
- `idMal`이 없는 작품(새 작품·마이너 작품)은 MAL 줄이 빠진다.
- MAL이 검색·상세 제공처가 되면 MAL → AniList 연결은 AniList의 `Media(idMal: …)` 조회로 더한다.

### 캐시와 실패

- 점수는 "출처 + 출처의 ID" 기준으로 하루 캐시한다. 키에는 제공처 설정의 `updated_at`을 넣어, 키를 바꾸면 새로 묻는다. 응답 모양이 바뀌면 캐시 키 버전을 올린다.
- 출처가 작품을 모르면(404·빈 답) "없음"을 하루 캐시한다. 읽을 수 없는 답은 캐시하지 않고 실패로 둔다.
- 타임아웃·429·5xx는 캐시하지 않고, 그 출처에 "응답 없음"을 5분 둔다. 그동안 그 출처 요청은 바로 실패로 답한다.
- 대기 시간은 다른 제공처 요청처럼 요청마다 제공처 설정의 `timeout_seconds`를 따른다.
- 화면은 줄마다 불러오는 중·실패·없음을 따로 보인다. 실패한 줄은 "불러오지 못했어요"로 남기고, 없음은 줄을 뺀다.

## 단계

PR은 앞의 것이 합쳐진 뒤 하나씩 연다. 각 PR은 500줄 안팎이다.

4. **응답 정리와 idMal 연결**: 출처·사이트 구분과 `scope`를 걷어내고 응답을 사이트 한 줄로 바꾼다. 점수·인원을 이름 있는 칸으로 두고 인원은 서버가 계산한다. ARM을 빼고 AniList `idMal`로 MAL을 잇는다(만화 포함). 화면은 그대로다.
5. **시청 상태 분포**: AniList `stats.statusDistribution`(보는 중·계획·완료·하차·보류)과 MAL `statistics`(같은 다섯 상태)를 응답에 더하고, 펼친 줄에 상태 막대를 보인다.
6. **게임**: IGDB 평점 출처(유저 `rating`·`rating_count`, 평론가 `aggregated_rating`·`aggregated_rating_count`), `external_games`로 Steam 앱 ID를 얻어 Steam 유저 리뷰 줄.
7. **책**: 출처를 다시 조사한 뒤 정한다. 후보는 Open Library(키 없음, 1–5점 분포까지 줌, 2026-10-25 확인), 알라딘(TTBKey 필요). 연결은 ISBN인데, 판본과 작품이 갈리는 문제를 먼저 본다.

## 확인할 것

- **Steam 리뷰 요약**(`store.steampowered.com/appreviews/{앱 ID}?json=1`): 2026-10-25 조사 환경에서 응답이 없었다. 6단계 전에 운영 서버에서 확인한다.
- **IGDB `external_games`의 Steam 구분 값**: 공식 문서에서 확인한다.

## 나중에 볼 것

- **TV 시즌 화면**: 시즌 화면은 시리즈 작품의 `rating_sources`를 물려받는다. TMDB에 평점 출처를 붙인다면 시즌 화면에서는 TMDB 시즌 점수와 에피소드별 점수·인원(기존 키로 받음)을 써야 한다.
