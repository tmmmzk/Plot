# Plot

영화, TV 시리즈, 애니메이션, 만화, 게임, 도서를 한곳에서 검색하고 감상 기록을 관리하는 개인용 셀프 호스팅 미디어 트래커입니다.

## 주요 기능

- 작품 검색과 라이브러리 추가
- 라이브러리 밖 작품도 담고 직접 올린 표지나 기본 표지를 사용할 수 있는 사용자 리스트
- 상태, 진행도, 평점, 반복 횟수, 시작일·종료일, 메모 기록
- TV 시즌·에피소드별 감상 기록과 감상 시각 관리
- 추적 중인 작품의 방영·개봉·출시 캘린더와 사용자별 외부 알림
- 홈 화면 섹션 구성과 디더링 배경, 통계, 프로필 이미지와 표시 설정
- 시스템 설정에 맞춘 라이트·다크 테마와 계정별 테마 선택
- 사용자별 작품 포스터·배경 이미지 업로드와 기본 이미지 복원
- 사용자별 JSON 데이터 내보내기·불러오기
- 소유자·관리자·일반 사용자 역할과 사용자 관리
- 인증 앱(TOTP), 복구 코드, 패스키 지원
- 제공자별 활성화, 우선순위, 자격 증명, 연결 상태 관리
- 외부 이미지 요청을 숨기는 인증 이미지 프록시와 라이브러리 이미지 로컬 보관

## 빠른 시작

### 요구 사항

- Docker Engine
- Docker Compose 플러그인

### 실행

```bash
git clone https://github.com/tmmmzk/Plot.git
cd Plot
cp .env.example .env
```

`.env`의 다음 세 값을 각각 충분히 긴 임의 문자열로 교체합니다.

```dotenv
DJANGO_SECRET_KEY=replace-with-a-long-random-value
PLOT_CREDENTIAL_SECRET=replace-with-another-long-random-value
POSTGRES_PASSWORD=replace-with-a-strong-database-password
```

키가 필요하면 `openssl rand -hex 32`로 생성할 수 있습니다. `PLOT_CREDENTIAL_SECRET`은 저장된 제공자 자격 증명과 TOTP 비밀값을 복호화하는 데 사용되므로 설치 후 변경하지 말고 안전하게 백업해야 합니다.

이 저장소와 GitHub Container Registry 패키지가 private이므로, 처음 설치하는 서버에서 `read:packages` 권한이 있는 personal access token (classic)으로 한 번 로그인합니다. 토큰은 `.env`에 저장하지 마세요.

```bash
export CR_PAT=YOUR_GITHUB_TOKEN
echo "$CR_PAT" | docker login ghcr.io -u YOUR_GITHUB_USERNAME --password-stdin
unset CR_PAT
```

```bash
docker compose pull
docker compose up -d
```

브라우저에서 <http://localhost:8080>을 엽니다. 최초로 가입한 계정이 소유자가 되며, 그 뒤에는 기본적으로 공개 회원가입이 닫힙니다.

같은 네트워크의 다른 기기에서 접속하려면 서버의 고정 LAN 주소를 `.env`에 명시하고 컨테이너를 다시 생성합니다. IP가 바뀌면 이 값도 함께 갱신해야 합니다.

```dotenv
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,backend,192.168.1.100
DJANGO_CSRF_TRUSTED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080,http://192.168.1.100:8080
```

상태 확인:

```bash
curl http://localhost:8080/api/health
docker compose ps
```

## 사용자와 권한

| 역할 | 권한 |
| --- | --- |
| 소유자 | 모든 사용자 관리, 관리자 지정·해제, 전역 제공자 설정 관리 |
| 관리자 | 일반 사용자 생성·활성화·비밀번호 재설정, 전역 제공자 설정 관리 |
| 일반 사용자 | 자신의 라이브러리, 프로필, 표시 설정, 보안 수단 관리 |

소유자 계정은 다른 계정에서 수정할 수 없고, 관리자는 다른 관리자나 소유자를 변경할 수 없습니다. 사용자 생성, 역할·활성 상태 변경, 비밀번호 재설정에는 작업을 수행하는 관리자의 현재 비밀번호를 다시 확인합니다.

공개 가입이 필요한 경우에만 `.env`에 `PLOT_ALLOW_REGISTRATION=true`를 추가합니다.

## 제공자 설정

전역 제공자 설정은 `설정 > 제공자`에서 소유자와 관리자가 변경할 수 있습니다. 자격 증명은 암호화되어 저장되며 설정 화면이나 API 응답에 원문으로 다시 노출되지 않습니다.

| 제공자 | 미디어 | 필요한 자격 증명 |
| --- | --- | --- |
| TMDB | 영화, TV | API 키 또는 액세스 토큰 |
| AniList | 애니메이션, 만화 | 없음 |
| IGDB | 게임 | Client ID와 Client Secret 또는 액세스 토큰 |
| Kakao Books | 도서 | REST API 키 |
| YES24 | 도서 | API 키 |
| Open Library | 도서 | 없음 |
| 국립중앙도서관 | 도서 | 인증키 |

`설정 > 검색 소스`에서 만화 검색에 Kakao Books와 YES24의 도서 검색 결과를 포함할 수 있습니다.

제공자는 개별적으로 끄거나 우선순위를 변경할 수 있으며, 새로고침 버튼으로 현재 연결 상태를 확인할 수 있습니다.

TMDB를 활성화하고 자격 증명을 설정하면 `설정 > 일반 > 로그인 포스터`에서 영화·TV 포스터를 최대 30장까지 선택할 수 있습니다. TMDB 인기 순위에서 영화와 TV를 균형 있게 한 번에 채우거나 작품을 직접 검색할 수 있습니다. 저장할 때 서버가 이미지를 `image_data` 볼륨에 먼저 캐시하며, 로그인 화면은 원본 TMDB 서버가 아닌 Plot의 동일 출처 URL만 요청합니다. 선택을 비우거나 목록을 불러오지 못하면 외부 이미지가 없는 기본 배경을 사용합니다.

## 공개 일정과 알림

공개 일정은 홈의 다음 일정, 작품 상세, 캘린더와 알림이 함께 사용합니다. 캘린더에는 라이브러리에서 추적 중인 작품의 일정만 표시됩니다. AniList 애니메이션은 에피소드 방영 시각, TMDB는 지역별 영화 개봉일과 TV 에피소드 공개일, IGDB는 날짜가 확정된 플랫폼별 게임 출시일을 동기화합니다. 그 밖의 작품은 제공자가 완전한 `연-월-일` 일정을 제공한 경우에만 표시하며, 연도나 월만 있는 불완전한 날짜는 제외합니다.

TMDB·IGDB와 날짜만 제공하는 일정은 정확한 시각이 없으므로 캘린더에는 날짜만 표시합니다. 이런 일정의 날짜는 서버 `TZ` 기준이라 브라우저 시간대와 관계없이 같은 날짜로 보이고, 서버 `TZ`로 그날이 끝날 때까지 다음 일정에 남습니다. "오늘"과 "N일 후"는 브라우저의 날짜로 셉니다.

사용자는 `설정 > 알림`에서 Discord, Telegram, Slack, Google Chat, Mattermost, ntfy, Gotify, Pushover, Pushbullet, Apprise API, Bark, Chanify, Guilded, Home Assistant, IFTTT, Matrix, Rocket.Chat, Synology Chat, Webex 또는 SMTP 이메일을 받을 곳으로 추가할 수 있습니다. 받을 곳마다 일정 전 개별 알림이나 하루 일정 요약을 고르고, 특정 작품을 알림에서 제외할 수 있습니다. 정확한 시각이 없는 일정의 개별 알림은 해당 날짜 오전 9시에 발송하며, 개별 알림 시각과 하루 요약 시각은 서버 `TZ` 기준입니다.

연결 정보는 제공자 자격 증명과 같은 서버 키로 암호화되며 API 응답에 원문을 포함하지 않습니다. `worker` Compose 서비스가 달력 방문이나 알림 설정 여부와 관계없이 활성 사용자가 추적하는 작품의 일정을 갱신합니다. 사용자별 최신 감상 회차가 일시중지·중단인 작품은 대상에서 제외하며, 다른 사용자가 계속 추적 중이면 갱신합니다. 여러 사용자가 같은 작품을 추적해도 일정은 공유하며, 신규 일정과 마지막 갱신 후 24시간이 지난 일정만 수집합니다. 새로 추가한 작품은 다음 확인 주기(기본 60초)에 수집 대상이 되며, 캘린더의 수동 새로고침으로 바로 요청할 수도 있습니다.

같은 서비스가 알림 전송 실패를 재시도하며, 개별 알림은 같은 규칙과 일정 조합을 한 번만, 하루 요약은 같은 규칙과 발송일 조합을 한 번만 전송합니다.

## 데이터 백업과 복원

`설정 > 고급 > 데이터`에서 현재 사용자의 라이브러리, 리스트, 시즌·에피소드 기록, 활동 이력, 프로필 이미지와 표시 설정을 JSON 파일로 내보낼 수 있습니다. 불러오기는 같은 작품과 회차를 파일 내용으로 갱신하고, 파일에 없는 기존 기록은 유지합니다. 파일 크기는 25MB 이하만 지원합니다.

JSON 백업은 version 2로 내보내며 version 1과 2를 불러올 수 있습니다. 캐릭터·출연 정보는 제공처가 비활성 상태여도 검증한 백업에서 복원됩니다. 이미 등록된 공용 작품 정보는 다른 사용자의 백업으로 덮어쓰지 않습니다.

사용자 비밀번호, TOTP·패스키 같은 보안 설정, 제공자 자격 증명, 사용자가 업로드한 작품 이미지·리스트 표지·홈 배경은 JSON 백업에 포함되지 않습니다. 서버 전체를 복구하려면 PostgreSQL 데이터, `.env`, 라이브러리 이미지와 사용자 업로드를 보관하는 Compose `image_data` 볼륨도 별도로 백업해야 합니다. 이미지 볼륨이 없어도 데이터베이스에 저장된 제공자 원본 주소에서 다시 받을 수 있지만, 사용자 업로드와 원본에서 사라진 이미지는 복구할 수 없습니다.

PostgreSQL 덤프 예시:

```bash
docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > plot-db.sql
```

## HTTPS와 계정 보안

인터넷에 공개할 때는 HTTPS를 권장하며 `.env`의 허용 호스트와 CSRF 출처를 실제 주소에 맞춥니다.

```dotenv
DJANGO_ALLOWED_HOSTS=plot.example.com,localhost,127.0.0.1,backend
DJANGO_CSRF_TRUSTED_ORIGINS=https://plot.example.com
DJANGO_SESSION_COOKIE_SECURE=true
DJANGO_CSRF_COOKIE_SECURE=true
DJANGO_SECURE_SSL_REDIRECT=true
PLOT_WEBAUTHN_RP_ID=plot.example.com
PLOT_WEBAUTHN_ORIGIN=https://plot.example.com
```

`PLOT_WEBAUTHN_RP_ID`에는 스킴과 포트가 없는 호스트 이름을, `PLOT_WEBAUTHN_ORIGIN`에는 스킴과 비표준 포트를 포함한 전체 출처를 입력합니다. 패스키는 로컬 개발 환경의 `localhost`에서는 HTTPS 없이도 사용할 수 있습니다.

캘린더 구독 주소와 `.ics`의 작품 링크는 현재 요청의 호스트와 프로토콜로 자동 생성합니다. 리버스 프록시를 사용하는 경우 외부 `Host`를 유지하고, 앞단 프록시에서 `X-Forwarded-Proto`를 실제 접속 프로토콜로 덮어쓰세요. 내장 nginx는 전달받은 `http`·`https` 값을 유지하며, 헤더가 없거나 다른 값이면 직접 접속 프로토콜을 사용합니다. 프록시 뒤에 배포할 때는 내장 nginx 포트에 앞단 프록시만 접근하도록 제한하세요. 외부 캘린더 서비스가 구독하려면 해당 서비스 서버에서 URL에 접근할 수 있어야 하므로 localhost나 내부망 주소는 읽지 못할 수 있습니다. 외부에 HTTP로 공개하면 URL에 포함된 구독 토큰이 암호화되지 않으므로 HTTPS를 권장합니다. 캘린더 화면의 ‘외부 캘린더 연결’에서 주소 관리와 선택한 월의 파일 다운로드를 사용할 수 있습니다.

내장 nginx는 구독 피드 경로의 access log를 끕니다. 앞단 리버스 프록시, 로드 밸런서, 오류 수집 서비스의 요청 URL 로그에서도 `/api/calendar/feeds/<token>.ics`의 토큰을 마스킹하거나 해당 경로를 기록하지 않도록 설정하세요.

비밀번호는 10자 이상 128자 이하이며 Django의 사용자 정보 유사성, 흔한 비밀번호, 숫자로만 된 비밀번호 검사도 적용됩니다. 로그인과 보안 인증의 연속 실패에는 시도 제한이 적용됩니다. 2단계 인증과 패스키를 변경할 때는 현재 비밀번호와 인증 앱 또는 복구 코드를 함께 입력하거나 등록된 패스키로 본인을 확인합니다. 2단계 인증을 처음 설정할 때는 아직 2단계 인증 코드가 없으므로 비밀번호만 확인합니다. 인증 결과는 5분 동안 같은 세션에서 유지됩니다.

로그인 제한은 클라이언트 IP 전체와 IP·계정 식별자 조합에 각각 적용됩니다. 기본 Docker 구성은 내장 nginx 한 단계를 신뢰하므로 `PLOT_TRUSTED_PROXY_HOPS=1`을 사용합니다. 내장 nginx 앞에 신뢰하는 HTTPS 리버스 프록시를 하나 더 두면 실제 클라이언트 IP를 선택하도록 `PLOT_TRUSTED_PROXY_HOPS=2`로 설정합니다. 신뢰하지 않는 클라이언트가 백엔드에 직접 접근할 수 있는 구성에서는 전달 IP 헤더를 신뢰하지 마세요.

### 계정 복구

소유자 비밀번호와 추가 인증 수단을 모두 잃어 웹에서 복구할 수 없다면 서버에서 다음 명령을 실행합니다.

```bash
docker compose exec backend python manage.py recover_account <사용자 이름 또는 이메일>
```

복구 대상을 확인한 뒤 새 비밀번호를 숨김 입력으로 두 번 받습니다. 실행하면 TOTP, 복구 코드, 패스키가 모두 제거되고 기존 로그인 세션도 무효화됩니다. 계정 활성 상태, 역할, 사용자 데이터는 변경하지 않습니다.

## 운영

`backend`는 시작할 때 마이그레이션을 적용합니다. `worker`는 시작한 뒤 백그라운드에서 작품 요약 정보(목록·스마트 리스트 조건에 쓰는 분류·장르·제작자 등)를 한 번 다시 계산해 새 릴리스의 계산 규칙을 반영합니다. 또한 라이브러리 작품의 상세 정보를 공개 상태에 따라(공개 예정 6시간, 방영·연재 중과 끝난 지 30일 이내 1일, 완결 180일, 도서 등 1년) 한 번에 몇 개씩 다시 받습니다. 받지 못한 작품은 5분 뒤부터 실패할 때마다 간격을 두 배로 늘려 최대 하루 뒤에 다시 시도합니다. 계산이 끝날 때까지는 기존 작품에 이전 규칙의 값이 보일 수 있습니다. 직접 다시 계산하려면 `docker compose exec backend python manage.py sync_media_summary`를 실행합니다.

기존 `notifications` 서비스는 `worker`로 이름이 바뀌었습니다. 업데이트할 때 아래 `up -d --remove-orphans`를 사용하면 이전 서비스가 함께 실행되지 않도록 정리됩니다. 확인 간격은 `PLOT_WORKER_POLL_SECONDS`로 설정하며, 기존 `PLOT_NOTIFICATION_POLL_SECONDS`도 새 변수가 없으면 그대로 적용됩니다.

```bash
# 상태 확인
docker compose ps

# 로그 확인
docker compose logs -f backend frontend worker

# 최신 릴리스 반영
docker compose pull
docker compose up -d --remove-orphans

# 중지와 재시작
docker compose stop
docker compose start
```

백엔드 컨테이너가 시작될 때 데이터베이스 마이그레이션과 정적 파일 수집을 자동으로 수행합니다. `docker compose down -v`는 PostgreSQL 볼륨까지 삭제하므로 데이터를 지우려는 경우가 아니면 사용하지 마세요.

캐릭터·출연(`credits-1`), 원제(`titles-1`), 출판 정보(`publication-1`)는 투두 1–3번을 함께 첫 배포하며 backend 시작 시 데이터 마이그레이션으로 기존 작품을 이행합니다. 원제는 명시적인 제공처 원제 필드에서만 읽고, 기존 저자·플랫폼·판본 부제 등은 표시 부제와 `legacy.original_title`로 보존합니다. 출판 정보는 작품과 선택 판본을 구분한 `catalog.publication`에서 읽습니다. 판매 상태·물리 사양을 작품 상태·판사항과 섞지 않으며, 검색의 페이지 중앙값은 추정값으로만 표시합니다. 구 worker가 이행 중에 옛 형식을 쓰지 않도록 frontend·worker·backend를 멈추고 DB 스냅샷을 남긴 뒤 같은 태그의 세 서비스를 함께 교체합니다. 이행 결과는 `python manage.py backfill_credits --dry-run`, `python manage.py backfill_titles --dry-run`, `python manage.py backfill_publication --dry-run`이 모두 `current`인지로 확인합니다. 일반 업데이트 명령 전에 [점검·이행·복구 절차](docs/plans/catalog-contract-implementation-plan.md#각-기능-릴리스의-배포와-복구)를 확인하세요.

사용자 기록·분류 계약(`tracking-1`)은 새 데이터 마이그레이션 없이 기존 기록을 사용합니다. 현재 회차는 `playthrough`, 자동·지정·최종 분류는 `classification`, TV 기록의 시즌 범위는 `tracking_scope`로 제공합니다. 옛 `repeats`는 DB·이력·백업에 보존합니다. API 입력·응답이 함께 바뀌므로 frontend와 backend를 같은 버전으로 교체하고, 기존에 열어 둔 화면은 계약 불일치 안내에 따라 새로고침합니다. [기록·분류 구현 계획](docs/plans/tracking-classification-implementation-plan.md)에서 보존 규칙과 검증 결과를 확인할 수 있습니다.

사람·회사 역할(`contributors-1`)과 영상·게임 상세(`screen-1`, `game-1`)는 backend 시작 시 `0041`·`0042` 데이터 마이그레이션으로 기존 작품을 외부 조회 없이 이행합니다. 이 마이그레이션은 해당 도메인이 만드는 요약 컬럼(runtime·language)과 필터 값(creator·studio·publisher·platform·language)만 바꾸고 기록과 작품 수정 시각은 보존합니다. API 입력·응답이 함께 바뀌므로 frontend와 backend를 같은 버전으로 교체합니다. 이행 결과는 `python manage.py backfill_contributors --dry-run`, `python manage.py backfill_screen_game --dry-run`이 모두 `current`인지로 확인합니다. [사람·회사 역할과 영상·게임 상세 계획](docs/plans/contributors-details-implementation-plan.md)에서 규칙과 검증 결과를 확인할 수 있습니다.

연관 작품 관계 코드(`relations-1`)는 backend 시작 시 `0043` 데이터 마이그레이션이 저장된 작품 구성의 관계 문구를 코드로 바꿉니다. ISBN 없이 추가된 Kakao·국립중앙도서관 도서는 제공처 상세 조회가 ISBN만 받으므로 더 이상 자동 갱신·새로고침하지 않으며, worker가 시작할 때 다시 계산하는 요약 정보에서 갱신 예정 시각도 사라집니다. API 응답이 함께 바뀌므로 frontend와 backend를 같은 버전으로 교체합니다.

작품 설명·장르·평점·원작과 영상·게임의 형식·상태·방영 분기·화수·날짜, 만화 연재 상태는 backend 시작 시 `0044` 데이터 마이그레이션이 저장된 원본에서 `catalog.overview`·`screen`·`game`·`publication`으로 옮기고 요약 컬럼·필터 값을 다시 계산합니다. 외부 조회는 하지 않으며 기록과 작품 수정 시각은 보존합니다. 이행 결과는 `python manage.py backfill_screen_game --dry-run`, `python manage.py backfill_publication --dry-run`이 모두 `current`인지로 확인합니다.

PostgreSQL은 16 계열, Redis는 7.4 계열 태그를 사용하므로 `docker compose pull`시 각 계열의 최신 이미지를 받습니다. 서비스·볼륨·환경 변수 구성이 바뀐 릴리스에서만 먼저 `git pull --ff-only`로 Compose 파일을 갱신합니다. PostgreSQL·Redis의 상위 버전 계열 업그레이드는 백업 후 수동으로 진행합니다.

## 캐시 정책

외부 API 호출을 줄이기 위해 Redis에 검색 결과와 제공자 응답을 저장합니다.

| 데이터 | 기본 유지 시간 |
| --- | --- |
| 검색 결과 | 24시간 |
| 공개 예정 작품 | 1시간 |
| 방영·연재 중 작품 | 6시간 |
| 완결 작품 상세 정보 | 180일 |
| 완결 시즌 구조와 정적 카탈로그 | 1년 |
| 검색·카탈로그 이미지 임시 캐시 | 30일, 기본 최대 2GB |

외부 이미지는 클라이언트가 원본 서버에 직접 요청하지 않고 Plot의 `/images/` 경로를 거칩니다. 검색 이미지는 인증된 임시 캐시에 저장되고, 라이브러리나 리스트에 추가한 작품의 포스터와 배경은 처음 표시될 때 `image_data` 볼륨의 영구 영역으로 승격됩니다. 사용자가 작품별로 업로드한 포스터와 배경, 리스트 표지, 홈의 디더링 배경도 같은 볼륨의 사용자 전용 영역에 WebP로 저장하며 다른 사용자에게는 노출하지 않습니다. 커스텀 이미지를 기본값으로 복원해도 제공자 원본과 기존 영구 캐시는 유지됩니다. 관리자가 선택한 로그인 포스터도 영구 영역에 미리 저장되며, 내용 기반 URL과 1년 브라우저 캐시를 사용해 로그인 전에도 동일 출처에서 빠르게 전달됩니다. 직접 메타데이터를 새로고침하면 제공자 캐시를 우회하지만 사용자 커스텀 이미지는 유지합니다. `설정 > 고급 > 캐시`에서는 자신의 검색 캐시를 지우며, 서버의 공용 임시 이미지 캐시는 관리자 계정에서만 함께 삭제됩니다.

첫 이미지 요청은 여러 장을 동시에 처리하고 원본 서버 연결을 재사용합니다. 캐시에 저장된 파일은 Django가 접근 권한만 확인한 뒤 nginx가 `image_data` 볼륨에서 직접 전송합니다.

이미지 프록시는 내장 제공자의 고정된 HTTPS 이미지 호스트만 허용합니다. 리다이렉트·IP 주소·로컬 호스트·SVG·과도하게 큰 응답도 차단됩니다.

홈 배경은 2:1 비율로 잘라 최대 1600×800으로 저장하며, Rec.709 밝기를 5단계 Bayer 4×4로 디더링합니다. 2px 셀·강도 0.8을 사용하며 구현은 `backend/apps/media/home_luminance.py`에 있습니다. 처리 방식 변경은 원본 이미지를 다시 업로드해야 적용되고, 페이드와 글자 스타일 변경은 기존 배경에도 적용됩니다.

## 개발과 검사

배포용 `docker-compose.yml`은 GHCR에 게시된 릴리스 이미지를 사용합니다. 로컬 소스를 빌드하려면 `docker-compose.dev.yml`을 같이 지정합니다. 프론트엔드를 Vite 개발 서버로 실행할 때는 먼저 백엔드 스택을 실행한 뒤 다음 명령을 사용합니다.

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build --remove-orphans db redis backend worker
cd frontend
npm ci
npm run dev
```

검사 명령:

```bash
# 프론트엔드 타입 검사, 서드파티 고지 생성, 프로덕션 빌드
cd frontend
npm run build

# 백엔드 테스트
cd ..
docker compose exec -T backend python manage.py test --keepdb
```

## 의존성 업데이트

배포와 CI는 잠금 파일에 기록된 정확한 버전을 설치합니다. `package-lock.json`, `backend/requirements.txt`, `backend/requirements-license-tools.txt`, `backend/requirements-test.txt`는 직접 편집하지 않습니다.

프론트엔드 의존성을 허용된 버전 범위 안에서 갱신하려면 다음 명령을 실행합니다.

```bash
cd frontend
npm update
npm ci
npm run build
```

패키지를 추가하거나 버전 범위를 바꿀 때는 `npm install <패키지>@<버전>`으로 `package.json`과 `package-lock.json`을 함께 갱신합니다. Docker와 CI는 `npm ci`를 사용하므로 두 파일이 일치하지 않으면 빌드가 실패합니다.

백엔드의 직접 의존성 범위는 `backend/requirements.in`, `backend/requirements-license-tools.in`, `backend/requirements-test.in`에서 관리합니다. 테스트 전용 의존성은 CI의 병렬 테스트에 사용하며 배포 이미지에는 설치하지 않습니다. 범위를 수정하거나 현재 범위 안의 최신 버전으로 모두 갱신한 뒤 저장소 루트에서 다음 명령을 실행합니다.

```bash
./backend/scripts/update-requirements.sh --upgrade
docker compose -f docker-compose.yml -f docker-compose.dev.yml build backend
docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm --no-deps --entrypoint python backend manage.py test
```

업데이트 스크립트는 Python 3.12 컨테이너에서 직접·전이 의존성의 버전과 해시를 다시 잠그고, 백엔드 서드파티 고지도 함께 갱신합니다. 일부 의존성만 추가하거나 범위를 조정하면서 나머지 잠금 버전을 유지하려면 `--upgrade` 없이 실행합니다.

## 릴리스

`main` 대상 Pull Request에서는 AMD64 이미지만 빌드해 검증하고 게시하지 않습니다. 릴리스는 `main`에 포함된 커밋에 `vMAJOR.MINOR.PATCH` 형식의 태그를 붙여 만듭니다.

```bash
git switch main
git pull --ff-only
git tag -a v1.0.0 -m "v1.0.0"
git push origin v1.0.0
```

태그 워크플로는 AMD64·ARM64 이미지를 빌드해 GitHub Container Registry에 멀티 아키텍처 이미지로 게시하고 GitHub Release를 생성합니다. Compose는 기본적으로 `latest`를 사용하며, 특정 릴리스로 고정하려면 `.env`의 `PLOT_IMAGE_TAG`를 `0.5.2`처럼 설정합니다.

## 서드파티 고지

폰트의 저작권·라이선스 고지는 앱의 `설정 > 정보`에서 확인할 수 있습니다.

라이브러리 고지는 이미지를 빌드할 때 그때의 의존성에서 생성해 이미지에 넣습니다. 저장소에는 두지 않습니다.

- 프론트엔드: 배포된 앱의 `/licenses/THIRD-PARTY-NOTICES.txt`. 소스에서 만들려면 `frontend`에서 `npm run licenses`
- 백엔드: 백엔드 이미지의 `/app/licenses/THIRD-PARTY-NOTICES.txt`. 생성 스크립트는 `backend/scripts/generate-third-party-notices.py`
