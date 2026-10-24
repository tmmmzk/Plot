# 평점 넓히기 계획

작성일: 2026-10-25

상태: 계획. 상세의 제공처 평점 카드를 누르면 AniList 평점 상세만 열리는 지금(v0.22.0, #216·#217)을 모든 항목으로 넓히고, 다른 평점 사이트의 점수를 함께 보여 준다. MyAnimeList(MAL)는 나중에 검색·상세 제공처로도 들어오므로, 이번에는 평점만 쓰지만 제공처로 등록한다.

## 목표

| 항목 | 기본 제공처 | 함께 보여 줄 사이트 |
| --- | --- | --- |
| 애니 | AniList | MAL, IMDb, 로튼토마토, TMDB |
| 만화 | AniList | MAL([미결정](#미결정-사항)) |
| 영화·드라마 | TMDB | IMDb, 로튼토마토, 메타크리틱, Letterboxd |
| 게임 | IGDB | IGDB 평론가 점수, Steam 유저 리뷰 |
| 책 | 각 책 제공처 | 6단계에서 다시 조사 |

넣지 않는 것: Kitsu(애니에서 빼기로 함), Jikan(공개 API가 2026-10-01에 종료, jikan-rest#613), Tenrai(Jikan 형식의 비공식 베타라 불안정. MAL 점수 분포·리뷰 추천 수를 주지만 공식 API만 쓰기로 함), Trakt·Simkl(API가 VIP 전용), OpenCritic(유료 라이선스), 왓챠피디아·Letterboxd 직접 조회(공개 API 없음. Letterboxd는 MDBList로만), OMDb(MDBList가 같은 점수를 더 많이 준다).

## 구조

### 호출 출처와 줄

- **출처(source)**: 서버가 부르는 외부 API 하나. `anilist`, `myanimelist`, `mdblist`, `igdb`, `steam`.
- **줄(site)**: 팝오버에 보이는 사이트 하나. 출처 하나가 줄 여러 개를 준다. MDBList 한 번에 IMDb·로튼토마토·메타크리틱·Letterboxd·TMDB 줄이 나온다.
- 상세 응답의 `source.supports_rating`을 `source.rating_sources`(출처 키 목록, 보여 줄 순서)로 바꾼다. 설정만 보고 정하는 값이라 상세를 열 때 외부 호출이 없다. 키가 없거나 꺼진 출처는 목록에서 빠지고, 목록이 비면 카드는 지금처럼 숫자만 보인다. 작품 하나를 줄 때만 만드는 값이라(라이브러리 목록 줄에는 없음) 제공처 설정을 그때 한 번 읽는다.

### 요청

- 팝오버가 열리면 클라이언트가 출처마다 따로, 동시에 요청한다(`GET /catalog/rating?source=…&provider_key=…&provider_id=…&media_type=…`). 도착한 출처부터 줄이 채워지고, 한 출처가 느리거나 실패해도 나머지는 보인다.
- 클라이언트는 작품 정보만 보낸다. 다른 사이트의 ID는 서버가 연결한다. 클라이언트가 보낸 임의의 ID로 인스턴스의 키 할당량을 쓰게 하지 않는다.
- 엔드포인트 하나는 링크 연결(캐시) 다음에 외부 호출 하나만 한다. 서버 안에서 병렬로 묻지 않는다.
- 줄 순서는 `rating_sources` 순서로 고정하고, 기다리는 줄은 자리를 잡아 둔다. 늦게 온 출처 때문에 팝오버가 흔들리지 않게 한다.

### 링크 연결

`providers/ratings/links.py`가 작품(제공처, ID, 종류)을 받아 출처별 ID를 돌려준다. 작품 자신의 제공처 ID도 링크 하나로 다룬다.

| 작품 | 얻는 링크 | 방법 |
| --- | --- | --- |
| AniList 애니 | MAL, TMDB(종류·시즌), IMDb, TVDB 시즌 | [ARM API](https://arm.haglund.dev/docs) `source=anilist` |
| MAL 애니(제공처가 된 뒤) | AniList, TMDB, IMDb | ARM `source=myanimelist` |
| TMDB 영화·드라마 | 없음 | MDBList가 TMDB ID를 그대로 받는다. `external_ids`는 붙이지 않는다 |
| IGDB 게임 | Steam 앱 ID | IGDB `external_games` |

- ARM은 키가 필요 없고 Fribb/anime-lists와 같은 원천을 쓴다. 2026-10-25 매핑 기준으로 AniList 작품의 MAL 연결은 93%(최근 등록작 89%), TV의 TMDB 연결은 72%, 극장판은 39%다. 연결이 없으면 그 출처의 줄만 빠진다.
- 링크는 30일 캐시한다. 연결이 없다는 답도 캐시한다. 매핑은 거의 바뀌지 않는다.
- ARM은 개인이 운영하는 서비스라 요청 제한이 문서에 없다. 30일 캐시로 작품당 한 달에 한 번만 묻는다. 동시에 두 출처가 링크 캐시를 놓치면 처음에 두 번 묻는 것은 그대로 둔다.

### 시즌 범위

AniList와 MAL은 시즌마다 작품이 따로이고, IMDb·TMDB(드라마)는 시리즈가 하나다. 시즌 번호도 사이트마다 다르다(엣지러너 2기: TVDB 2시즌, TMDB 별도 작품 / 프리렌 2기: TVDB 2시즌, TMDB 1시즌 28화부터).

- 줄마다 `scope`를 둔다. `work`(이 작품 그대로), `season`(이 작품에 해당하는 시즌), `series`(시리즈 전체).
- 애니가 TMDB 드라마에 연결되면 MDBList의 줄은 `series`로 보이고 "시리즈 전체"라고 표시한다. 숨기지 않는다. TMDB 영화에 연결되면 `work`다.
- 로튼토마토는 사이트에 시즌 점수가 따로 있다(`/tv/…/s02`). MDBList가 시즌 점수를 주는지 확인되면 그 줄만 `season`으로 바꾼다. IMDb는 시즌 점수가 없고 회차 평점뿐이어서, 회차 평균을 직접 계산하지는 않는다.

### 응답 모양

```
source: "mdblist"
sites: [
  {
    site: "rotten_tomatoes",
    scope: "series",
    scores: [
      { kind: "critics",  value: 90, scale: 100, unit: "percent", count: 26 },
      { kind: "audience", value: 62, scale: 100, unit: "percent", count: 250 }
    ],
    rankings: [],
    counts: [],
    distribution: [],
    url: "https://www.rottentomatoes.com/…"
  }
]
```

- `scores`는 목록이다. 로튼토마토는 평론가·관객, IGDB는 유저·평론가처럼 사이트 하나에 점수가 여럿이다. `kind`는 `average`·`critics`·`audience`·`positive`로 뜻을 나눈다.
- `scale`은 만점(`5`·`10`·`100`), `unit`은 점수의 뜻이다. `points`는 점수의 평균, `percent`는 긍정 비율(로튼토마토·Steam)이다. 화면은 이 둘로 표기를 정하고 사이트 이름으로 분기하지 않는다. 1단계는 AniList만 있어 `scale`(100)만 두고, `unit`은 퍼센트 점수가 들어오는 4단계에서 더한다. AniList는 지금처럼 10점으로 보이고, 나머지는 원래 형태로 보인다(IMDb 8.6/10, Letterboxd 4.2/5, 로튼토마토 90%, 메타크리틱 85/100).
- `distribution`·`rankings`·`counts`(목록에 담은 사람, 즐겨찾기 등)는 있는 사이트만 채운다. 지금 AniList 응답의 값은 모두 이 안으로 옮긴다.
- 사이트 이름은 표시용 제공처 이름처럼 한 곳(`getProviderName` 옆)에 둔다.

### 캐시와 실패

- 점수는 "출처 + 출처의 ID(+시즌)" 기준으로 하루 캐시한다. 작품이 아니라 출처 ID가 키라서, 같은 IMDb ID를 쓰는 진격의 거인 1·2·3기는 MDBList 결과 하나를 함께 쓴다. 키에는 지금처럼 제공처 설정의 `updated_at`을 넣어 키를 바꾸면 새로 묻는다.
- 출처가 그 작품을 모르면(404·빈 답) 지금처럼 "없음"을 하루 캐시한다.
- 타임아웃·429·5xx는 캐시하지 않고, 그 출처에 "응답 없음" 표시를 5분 둔다. 그동안 그 출처 요청은 바로 실패로 답한다. 죽은 출처를 계속 두드리지 않는다.
- 대기 시간은 다른 제공처 요청처럼 요청마다 따로 둔다. 출처 요청은 제공처 설정의 `timeout_seconds`, ARM은 자기 제한 시간(4초)이다. 링크와 출처 요청이 시간 하나를 나눠 쓰면 앞 요청이 늦을 때 뒤 사이트가 응답 없음으로 막힌다(#225 리뷰).
- 화면은 줄마다 불러오는 중·실패·없음을 따로 보인다. 실패한 줄은 "불러오지 못했어요"로 남기고, 없음은 줄을 뺀다.

## MyAnimeList 제공처

나중에 검색·상세 제공처가 될 것을 감안해, 처음부터 다른 제공처와 같은 자리에 둔다.

- `registry.py`에 `myanimelist`(표시 이름 MyAnimeList, 종류 `anime`·`manga`)를 더한다. 처음 능력은 `("rating",)`뿐이고, 검색·상세가 들어올 때 `search`·`details`·`progress_units`를 더한다. 등록 마이그레이션은 `0007_add_yes24`처럼 꺼진 상태(`enabled=False`)로 만든다.
- 어댑터는 `adapters/myanimelist.py` 하나에 둔다. HTTP 클라이언트, 응답 오류 해석(`anilist_payload` 같은 `mal_payload`), 평점 조회를 두고, 나중의 검색·상세도 같은 파일에 더한다.
- 자격 증명은 Client ID 하나(`client_id`, `X-MAL-CLIENT-ID` 헤더)다. 사용자 로그인 없이 읽기만 하니 Secret은 받지 않는다. `credentials.py`의 `missing_required_credentials`와 설정 화면의 `providerConfigurations`에 더하고, 발급 링크는 `https://myanimelist.net/apiconfig`다.
- `search_sources.py`는 이번에 건드리지 않는다. 검색 소스는 이 파일에 적힌 제공처만 쓰므로 MAL은 검색 설정에 나오지 않는다. 검색이 들어올 때 애니·만화 소스에 더한다.
- 설정 화면의 제공처 목록에 MAL이 보인다. 지금은 평점에만 쓴다는 것을 설명 한 줄로 밝힌다.
- 링크 연결은 처음부터 AniList ↔ MAL 양방향으로 만든다. MAL이 작품의 제공처가 되면 AniList가 "함께 보여 줄 사이트"가 되고, 평점 출처 코드는 바뀌지 않는다.
- 평점 응답에서 쓰는 값: `mean`, `num_scoring_users`, `rank`, `popularity`, `num_list_users`, `num_favorites`(있으면). 점수 분포는 공식 API가 주지 않는다.
- MAL의 요청 제한은 문서에 없다. 하루 캐시와 팝오버를 열 때만 묻는 원칙으로 충분하다고 보고, 429가 오면 위의 5분 규칙을 따른다.

## MDBList

- 평점 전용 서비스라 제공처 목록에 `mdblist`(종류 `movie`·`tv`·`anime`, 능력 `("rating",)`)로 등록한다. 키를 저장하고 끄고 켜는 자리가 이미 제공처 설정에 있기 때문이다.
- 키는 `api_key` 하나. 무료는 하루 1,000회이고, 팝오버를 열 때만 묻고 하루 캐시하므로 한 인스턴스가 넘기 어렵다.
- TMDB 작품이 제공처일 때 MDBList의 TMDB 줄은 빼고, 히어로 카드와 팝오버 첫 줄이 TMDB를 맡는다.
- 줄로 보일 사이트: IMDb, 로튼토마토(평론가·관객), 메타크리틱, Letterboxd, TMDB(애니일 때). Trakt·MAL 등 MDBList가 더 주는 값은 쓰지 않는다. MAL은 MAL 출처가 시즌 단위로 따로 준다.

## 단계

PR은 앞의 것이 합쳐진 뒤 하나씩 연다. 각 PR은 500줄 안팎이다.

1. **평점 구조 일반화**: `providers/ratings.py`를 `providers/ratings/` 패키지(진입점, `links.py`, `sources/`)로 나누고, 응답을 출처·줄 모양으로 바꾸고, `supports_rating`을 `rating_sources`로 바꾼다. 출처는 AniList 하나이고 화면에 보이는 것은 그대로다. `rating_sources`는 아직 출처 정의만 보고 정한다(지금 `supports_rating`과 같다).
2. **MAL 제공처와 ARM 링크**: 제공처 등록·자격 증명·설정 화면, `adapters/myanimelist.py` 평점 조회, `links.py`의 ARM 연결과 30일 캐시, 5분 응답 없음 규칙, 키가 없거나 꺼진 출처를 `rating_sources`에서 빼기. API만이고 화면은 3단계다.
3. **팝오버 사이트 목록**: 줄 공용 컴포넌트(사이트 이름·점수·참여 수·범위 표시·링크), 출처별 동시 요청, 줄마다의 상태. 애니 상세에서 AniList 아래에 MAL 줄이 보인다.
4. **MDBList**: 제공처 등록과 출처, 영화·드라마(TMDB) 팝오버를 켜고, 애니는 ARM의 TMDB 링크로 IMDb·로튼토마토·TMDB 줄을 붙인다. 시즌 범위 표시가 여기서 들어간다.
5. **게임**: IGDB 평점 출처(유저 `rating`·`rating_count`, 평론가 `aggregated_rating`·`aggregated_rating_count`), `external_games`로 Steam 앱 ID를 얻어 Steam 유저 리뷰 줄.
6. **책**: 출처를 다시 조사한 뒤 정한다. 후보는 Yes24 별점(이미 상세에 있음), Open Library(키 없음, 1–5점 분포까지 줌, 2026-10-25 확인), 알라딘(TTBKey 필요, `customerReviewRank`는 서드파티 코드에서만 봄). 연결은 ISBN이다.

## 확인할 것

- **MDBList**: 응답의 정확한 사이트 키, 시즌 점수를 주는지, 이용 약관(캐시·출처 표기). 공개 문서가 열리지 않아 키를 받아 직접 확인한다. 4단계 전에 한다.
- **MAL 공식 API**: 응답 필드와 오류 모양. 2단계에서 Client ID를 받아 확인한다.
- **Steam 리뷰 요약**(`store.steampowered.com/appreviews/{앱 ID}?json=1`): 2026-10-25 조사 환경에서 응답이 없었다. 5단계 전에 운영 서버에서 확인한다.
- **IGDB `external_games`의 Steam 구분 값**: 공식 문서에서 확인한다.

## 미결정 사항

- **만화의 MAL 연결**: ARM은 애니만 연결한다. 만화는 AniList의 `idMal`이 유일한 길인데, 팝오버의 MAL 요청은 AniList 응답을 기다리지 않으므로 AniList 상세 쿼리에 `idMal`을 더해 상세와 함께 저장할지, 만화는 MAL 줄을 빼둘지 정한다.
- **Letterboxd 점수 표기**: 5점 그대로 둘지, 다른 줄과 맞춰 10점으로 바꿀지.
