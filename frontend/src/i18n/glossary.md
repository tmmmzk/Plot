# 번역 용어집 및 문체 기준

번역과 문구 정리를 할 때 함께 참고한다. 원문은 `ko/`이고, 다른 언어는 같은 키를 채운다. 화면마다 달리 옮기지 않도록 자주 나오는 낱말의 대응과 문장 규칙을 여기에 모은다.

## 용어 대응표

| 한국어 | English | 비고 |
| --- | --- | --- |
| 작품 | title | 영화·TV·애니메이션·만화·게임·도서를 아우르는 말. "work"나 "item"은 쓰지 않는다 |
| 분류 | category | 영화(`Movie`)·TV(`TV`)·애니메이션(`Anime`)·만화(`Manga`)·게임(`Game`)·도서(`Book`) |
| 기록 | entry | 작품 하나에 대한 감상 기록(`TrackingEntry`). 감상 기록 뜻으로는 "record"를 쓰지 않는다(`Edit entry`, `{count} titles · {records} entries`; Replay의 최고 기록 `Year in records`는 예외) |
| 기록하다 | log | 감상한 일을 남기는 동작. 버튼은 대상을 붙인다(`Log episode`) |
| 시청 기록 / 독서 기록 / 플레이 기록 | watch history / reading history / play history | 시간순으로 쌓인 기록 모음. 한 건은 단위로 부른다(에피소드 시청 한 번은 `watch`) |
| 라이브러리 | library | |
| 리스트 | list | 일반 리스트는 `Custom list`, 스마트 리스트는 `Smart list` |
| 둘러보기 | Discover | 메뉴·화면 이름 |
| 제공자 | provider | TMDB·AniList 같은 외부 데이터 출처. "공급자"·"제공처"·"소스"는 쓰지 않는다 |
| 시즌 | season | |
| 회차 (반복) | run / repeat | 게임 외 매체(영화·TV·애니·만화·도서)의 반복 감상 단위(`{n}회차` → `Run #{n}`, 에피소드 시청은 `Watch #{n}`) |
| 에피소드 / 화 | episode | TV·애니메이션 에피소드 단위 |
| 스페셜 | special | 시즌 0 |
| 계획됨 / 진행 중 / 완료 / 중단 / 그만둠 | Planned / In progress / Completed / Paused / Dropped | 기록 상태(`TrackingStatus`) |
| 내 평점 / 제공자 평점 | My rating / `{source}` rating | 수치 항목이나 조건은 `score`(`My score`, `Average score`) |
| 메모 | notes | 기록 메모. "노트"로 쓰지 않는다 |
| 활동 내역 / 활동 기록 | activity / activity history | 타임라인 및 기록 변경 이력 |
| 설정 | settings | |

## 한국어(`ko/`) 문체 기준

1. **종결 어투 (역할 분리)**
   - **일반 UI·설정·다이얼로그·토스트·오류·빈 상태**: 단정한 **하십시오체(`~습니다`, `~해 주세요`)**를 쓴다. 명령조(`~하세요`)는 쓰지 않고 `~해 주세요`로 통일한다.
   - **Replay(연말 결산) 스토리텔링·활동 내역 로그(`tracking.event`, `timeline.action`)**: 회고와 기록의 성격을 살려 **해요체(`~했어요`, `~예요`)**를 쓴다.
2. **설명문(Description) 어투**
   - `~하면 됩니다`, `~에 씁니다`, `~가 나옵니다`, `~들어갑니다` 같은 구어체 조언이나 영어 직역투(`~을 요구합니다`)를 쓰지 않는다.
   - 항목의 역할과 동작을 담백하게 서술하는 **`~사용합니다`, `~적용됩니다`, `~표시됩니다`, `~가져옵니다`** 형태를 쓴다.
3. **마침표(`.`) 규칙**
   - **생략**: 제목, 버튼, 라벨, 한 줄짜리 토스트·오류·로딩·빈 상태 문구
   - **사용**: 2문장 이상으로 이어지는 모든 안내·오류 문구, 다이얼로그 본문 및 설정 설명문(Description/Hint)
4. **진행 및 로딩 상태**
   - **버튼·짧은 상태**: 한자어 명사는 `[명사] 중`(`저장 중`, `삭제 중`, `확인 중`), 고유어 동사는 `[동사]는 중`(`불러오는 중`, `만드는 중`)으로 통일한다.
   - **화면·영역 로딩**: `~을(를) 불러오는 중입니다`로 통일한다.

## 영어(`en/`) 문체 기준

- **Sentence case**를 기본으로 쓴다(첫 글자와 고유명사 `Plot`, `Replay`, `TMDB`, `AniList`, `MyAnimeList`, `IGDB`, `YES24`, `Open Library` 등만 대문자).
- 실패·오류 문구는 간결한 능동태 또는 `"Could not [verb]..."` 형태를 기본으로 쓴다.
- 키 옆의 주석은 그 문구가 어디에 어떻게 보이는지 알려 준다. 번역할 때 문맥으로 쓴다.
- `{name}` 자리는 그대로 둔다. 순서는 언어에 맞게 바꿔도 된다.
- `{name:을}`처럼 조사가 붙은 자리는 한국어 문장에만 쓴다. 다른 언어에서는 `{name}`으로 쓴다.
- 수 뒤에 명사가 오면 `{count:title/titles}`처럼 단수/복수 형태를 함께 적는다. 수와 그 수에 맞는 형태가 같이 들어간다(`1 title`, `2 titles`). "ep", "min"처럼 형태가 하나인 줄임말은 그대로 둔다.
- 숫자 옆에 따로 붙는 단위 문구(`stats.units.work` 등)도 `title/titles`처럼 적고, 코드는 `countWord()`로 수에 맞는 형태를 고른다.
- 회차 문구(`common.librarySelectors.playthrough`의 `watch`·`read`·`play`, 회차 시청 창의 `tracking.watch.playthrough`)에는 `{playthrough}`(몇 번째 회차, 처음이 1) 대신 `{repeat}`(다시 본 번호, 회차−1)를 쓸 수 있다. 한국어는 "3회차", 영어는 "Rewatch #2"처럼 언어마다 맞는 쪽을 고른다. 회차 표시는 2회차부터만 나온다.
- 한국어 문구를 고치면 그 키의 다른 언어도 뜻이 맞는지 같이 본다.
