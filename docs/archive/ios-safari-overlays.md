# iOS Safari 오버레이와 하단 바

작성일: 2026-09-27
상태: 보류. 조사와 실험만 하고 코드는 바꾸지 않았다. 하단 바 색과 토스트 그림자는 Safari 한계로 두고, 키보드가 열렸을 때 딤이 비는 문제는 깔끔한 해결법이 없어 나중에 다시 조사한다

## 증상

iOS 27 개발자 베타 2, 아이폰 17, Safari(Liquid Glass 하단 주소창)에서 확인했다.

1. 입력칸이 많은 다이얼로그(기록 편집 등)를 연 채 입력칸을 눌러 키보드를 띄우면, 키보드 위쪽 아래 부분에 딤 없이 페이지가 그대로 보인다.
2. 다이얼로그가 뜨면 하단 주소창 영역이 페이지가 비치지 않는 단색으로 바뀌어, 페이지가 바 위에서 뚝 끊겨 보인다.
3. 토스트가 뜨면 하단 주소창 영역의 색이 바뀌고, 토스트 그림자가 바 경계에서 잘린다.

입력형 다이얼로그의 제목·입력칸·버튼이 키보드에 가려지지는 않았다.

## Safari가 위아래 바를 칠하는 방식

WebKit의 `LocalFrameView::fixedContainerEdges`를 읽고 iOS 27.0 실기기에서 검증했다는 자료(joe-bell/skills #6)와 다른 글들을 종합했다.

- 각 가장자리의 가운데에서 4px 안쪽 한 점을 hit-test해, 그 점을 덮는 `position: fixed`·`sticky` 요소 중 화면 폭의 약 90% 이상인 것을 찾는다.
- 찾은 요소의 `background-color`로 바를 단색으로 칠한다. 그라디언트·이미지는 읽지 않는다. 알파가 0.75보다 낮으면 페이지 루트 배경색(`body`, 없으면 `html`) 위에 합성한 색을 쓴다.
- 해당하는 요소가 없으면 루트 배경색으로 칠한다.
- 화면 전체를 덮고 반투명하며 자식이 없는 레이어와 `<dialog>`·popover의 `::backdrop`은 "딤 레이어"로 따로 취급해 바를 어둡게 한다고 알려져 있다. 베타 2에서는 동작하지 않았다(아래 F·G).
- 하단 주소창 영역은 `viewport-fit=cover`일 때만 페이지 쪽 색을 받는다. Plot은 이미 쓰고 있다.
- `theme-color`는 Safari 26부터 읽지 않는다.
- `opacity: 0`인 고정 요소도 샘플링된다고 한다. 숨긴 오버레이는 `display: none`으로 빼야 한다.

WebKit 302272(대화상자·팝오버를 띄우면 위아래 바 색이 그 요소의 배경색으로 바뀜)에서 WebKit 엔지니어는 딤이 위아래 바 영역을 덮지 않는 것을 "Safari UI 디자인 문제"라고 답했다. 300965의 중복으로 닫혔다. MUI(#46953), shadcn/ui(#8471), fancyapps(#804), Mantine(#8326)에도 같은 계열의 이슈가 있고, 알려진 대응은 `viewport-fit=cover`와 루트 배경색 지정뿐이다.

## 키보드가 열렸을 때의 WebKit 동작

- WebKit 191204(2018년 등록, 2025년 6월 기준 미해결): 키보드가 열리면 layout viewport가 visual viewport보다 짧아지고, 문서가 키보드 높이만큼 스크롤할 수 있게 된다. 이 상태에서 `position: fixed` 요소는 화면에 붙어 있지 않고 문서 스크롤을 따라 움직인다.
- iOS는 포커스된 입력칸이 키보드 위에 보이도록 문서를 옮긴다. `body { overflow: hidden }`은 iOS에서 이 스크롤도, 터치 스크롤도 확실히 막지 못한다.
- iOS 26에는 키보드를 닫아도 `visualViewport.height`가 `innerHeight`로 돌아오지 않고 20px 남짓 짧게 남는 버그도 있다(Apple 포럼 800125, WebKit 297779). Apple DTS는 조사 중이라며 Feedback을 요청했다.
- `interactive-widget`(키보드가 뜰 때 layout viewport를 함께 줄이는 표준 viewport 옵션)는 2026년 8월 WebKit 소스에 들어갔지만 Safari와 Safari Technology Preview에는 아직 나오지 않았다. `VirtualKeyboard` API는 Chromium 전용이다.

## 실기기 비교

실험용 페이지는 [ios-safari-overlays/overlay-test.html](ios-safari-overlays/overlay-test.html)에 보관했다. `frontend/public/`에 복사하면 개발 서버에서 `/overlay-test.html`로 열 수 있다(폰은 같은 네트워크에서 `http://<PC 주소>:5173/overlay-test.html`). `public/`에 둔 채 커밋하면 배포되므로 쓰고 나면 지운다.

### 하단 바

| 방식 | 결과 |
| --- | --- |
| A. 지금 방식(`fixed; inset: 0`, 반투명 배경 안에 패널) | 하단 바가 "딤 + 루트 배경색" 단색. 페이지가 바 위에서 끊김. 상태바도 딤 색 |
| B. `min-height: 100lvh` | 딤이 바 위에서 끝나 바 뒤로 딤 없는 페이지가 보임. 상태바도 밝음 |
| C. 투명 부모 + 위아래로 늘린 `fixed` `::before` 딤 | A와 같음 |
| D. visualViewport 높이·위치에 맞춤 | B와 같음 |
| E. 투명 `fixed` 부모 + `absolute` 자식 딤 | 하단 바가 루트 배경색(흰색) |
| F. 자식 없는 반투명 딤 + 가장자리에서 5px 띄운 패널 레이어 | E와 같음 |
| G. 네이티브 `<dialog>.showModal()` + `::backdrop` | E와 같음 |

- 루트 배경을 빨강으로 바꾸면 A·C·E·F·G·H 모두 하단 바가 빨갛게 칠해졌고, B·D는 바가 투명하지만 딤이 없었다. 바 색은 딤이 아니라 루트 배경색에서 온다.
- 딤 알파 0.28(라이트)·0.62(다크)는 같은 결과였고, 0.8에서는 바가 검게 칠해졌다. 0.75 기준과 맞는다.
- 토스트는 폭 60%, 72px 위로 올리기, 투명 래퍼 안의 `absolute` 자식 모두 바 경계에서 그림자가 잘리거나 끊겨 보였다.

### 키보드가 열렸을 때 딤이 비는 문제

앞의 A~H는 입력칸이 두 개뿐인 짧은 패널이라 재현되지 않았다. Plot의 `.modalBackdrop`·`.dialogPanel` CSS를 옮기고 입력칸을 늘려 좁혔다. 모두 아래쪽 입력칸(노트)을 눌러 키보드를 띄워 확인했다.

| 방식 | 결과 |
| --- | --- |
| P1. Plot 그대로(입력칸 8개와 노트) | 재현 |
| P2. 배경 스크롤 제거 / P3. 패널 스크롤·높이 제한 제거 / P4. 애니메이션 제거 | 재현 |
| P5. P1에서 입력칸만 두 개 | 재현 안 됨 |
| `box-shadow: 0 0 0 100vh`로 딤을 화면 밖까지 늘림(P1에 포함) | 재현 |
| S·H·I·J·K(`box-shadow` 확장, 아래로 덧댄 `::after` 딤, `body` 고정 잠금, 배경에 스크롤 여유, 키보드 때만 보이는 영역에 맞춤) | 입력칸이 두 개라 판단 불가 |
| P6. 키보드가 열린 동안 패널을 보이는 높이로 제한 | 재현, 모달이 밀려남 |
| P7. 키보드가 열린 동안 배경·패널을 보이는 영역에 맞춤 | 재현, 모달이 좁아짐 |
| P8. `html`·`body`를 `position: fixed`로 잠금 | 재현 |
| P9. 문서 전체를 덮는 `absolute` 딤 + 보이는 영역에 맞춘 패널 | 해결, 키보드에 따라 모달 크기가 바뀌어 어색함 |
| P11·P12. 문서 전체를 덮는 `absolute` 딤 + 크기 그대로인 고정 패널 | 해결(하단 바는 여전히 어색함) |

- CSS 속성이 아니라, 키보드가 뜬 뒤 다이얼로그가 보이는 영역보다 큰지가 갈랐다. 넘치면 iOS가 입력칸을 보여 주려고 문서를 옮기고, WebKit 191204대로 고정된 딤이 따라오지 않는다.
- 같은 증상을 Discourse(iOS 26 modal backdrop issue when keyboard is visible, 미해결, 키보드가 열려 있는 동안 배경을 불투명하게 칠하자는 제안만 있음), vue-swipe-modal #134, HeroUI #6425·#3937에서 보고했다.
- Adobe React Spectrum #8888은 iOS 26에서 같은 이유로 딤을 문서 전체를 덮는 `position: absolute`(높이 `document.body.clientHeight`)로 바꾸고, 모달만 visual viewport 크기에 맞췄다. 대신 `usePreventScroll`을 크게 고쳐 터치 스크롤을 가로채고, 포커스를 옮길 때 `preventScroll`로 스크롤을 막고, `overscroll-behavior: contain`을 먼저 넣고, 키보드 애니메이션에 맞춰 크기를 갱신한다. Actual Budget #4427, PostHog #75243, Vuetify #22923도 딤과 보이는 영역 컨테이너를 나누는 비슷한 방식이다.

## 앱에 시도했다가 되돌린 수정

`fix/ios-dialog-keyboard-dim` 브랜치에서 차례로 시도했고 모두 되돌렸다.

1. `.modalBackdrop`에 `box-shadow: 0 0 0 100vh`로 같은 색의 딤을 화면 밖까지 이어 붙임. `box-shadow`는 스크롤 영역을 늘리지 않고 바 색을 정할 때 읽는 `background-color`도 바꾸지 않는다. 결과: 효과 없음(P1에 포함된 채 재현).
2. P12 방식. 딤을 `DialogDim`(`.dialogDim`, 확인창은 `.dialogConfirmDim`)으로 떼어 `position: absolute`로 문서 높이 + 화면 하나를 덮게 하고, `.modalBackdrop`은 배경색 없이 패널 배치와 배경 클릭만 맡김. 결과: 딤 빈틈은 사라졌지만, 늘어난 문서 높이 때문에 설명란에서 키보드를 열 때마다 페이지가 맨 아래로 스크롤되고, 키보드가 열린 동안 페이지가 스크롤되며, 키보드를 닫아도 맨 아래에 남았다.
3. 딤 높이를 문서 높이만큼으로 줄이고, 스크롤 잠금(`acquireBodyScrollLock`)이 풀릴 때 연 자리로 스크롤을 되돌림(주소가 바뀌었으면 두지 않음). 결과: 키보드를 열 때는 괜찮지만, 키보드를 닫으면 iOS가 옮겨 둔 스크롤이 문서 끝을 넘은 채 남아 아래 딤이 다시 빔.
4. 잠금이 걸린 동안 `visualViewport` 크기가 돌아오면(`innerHeight`와 차이 100px 미만) 스크롤을 연 자리로 되돌림. 결과: 동작은 하지만 키보드를 닫을 때 화면이 튀어 어색함.

한쪽을 막으면 다른 쪽이 샌다. 딤이 문서를 덮으려면 iOS가 키보드로 옮기는 범위까지 덮어야 하는데, 그 범위를 문서에 넣으면 스크롤할 공간이 생기고, 넣지 않으면 키보드를 닫은 뒤 그 범위가 드러난다.

## 결정

- 코드는 바꾸지 않는다. 하단 바 색과 토스트 그림자는 Safari가 정하는 부분이라 페이지에서 해결할 방법이 없다.
- 키보드가 열렸을 때 딤이 비는 문제는 모양 문제이고 입력과 저장에는 지장이 없다. 깔끔한 방법이 없어 보류한다.
- 다시 볼 때의 선택지
  - Safari가 `interactive-widget`를 지원하면 `resizes-content`로 layout viewport를 함께 줄이는 것이 표준 해결책이다. 안드로이드 Chrome에서는 키보드가 뜰 때 페이지 전체 크기가 바뀌므로 영향을 확인한다.
  - React Spectrum처럼 딤을 문서 콘텐츠로 두고, 스크롤 잠금을 터치 스크롤 가로채기·포커스 스크롤 막기까지 포함해 다시 만든다. 위 2~4번에서 본 스크롤 문제를 함께 풀어야 한다.
  - 모바일에서 입력형 다이얼로그를 전체 화면 시트로 바꿔 딤이 드러날 틈을 없앤다. 디자인 변경이 크고, Safari 26에는 불투명한 고정 레이어가 하단 바에서 잘리는 버그도 보고되어 있다.
- iOS 27 정식판에서 A·P1을 다시 확인한다. 26.x에서도 이 동작이 여러 번 바뀌었다(26.1에서 고정 컨테이너 아래 틈 수정, 26.2에서 전체 화면 dialog 배경이 주소창 아래로 내려가지 않던 문제 수정 등).

## 출처

- [joe-bell/skills #6: full-screen overlays that dim iOS Safari's bars](https://github.com/joe-bell/skills/pull/6)
- [parob/homecast-web #199: Safari's bars take their colour from a fixed container](https://github.com/parob/homecast-web/pull/199)
- [WebKit 302272: Scroll pocket tint changes when position: fixed elements are shown](https://bugs.webkit.org/show_bug.cgi?id=302272)
- [WebKit 191204: Viewport issues with iOS software keyboard](https://bugs.webkit.org/show_bug.cgi?id=191204)
- [WebKit 297779: Fixed elements move up and down when the scroll direction changes](https://bugs.webkit.org/show_bug.cgi?id=297779)
- [Apple Developer Forums 800125: visualViewport not reset after keyboard dismissal](https://developer.apple.com/forums/thread/800125)
- [Apple Developer Forums 801694: Analysis of issues on Safari with liquid glass](https://developer.apple.com/forums/thread/801694)
- [adobe/react-spectrum #8888: Improve behavior of modals on iOS 26](https://github.com/adobe/react-spectrum/pull/8888)
- [Discourse Meta: iOS 26 modal backdrop issue when keyboard is visible](https://meta.discourse.org/t/ios-26-modal-backdrop-issue-when-keyboard-is-visible/387228)
- [The iOS Safari keyboard scroll bug, fixed with one line of CSS](https://dev.to/deanliu/the-ios-safari-keyboard-scroll-bug-fixed-with-one-line-of-css-1353)
- [WebKit supports interactive-widget … and hopefully Safari will too?](https://www.bram.us/2026/09/11/webkit-supports-interactive-widget-and-hopefully-safari-will-too/)
- [How to correctly tint Safari's toolbar in iOS 26](https://jahir.dev/blog/safari-toolbar)
- [Safari 26 Liquid Glass: toolbar tinting, white bars, viewport bugs](https://1ar.io/updates/safari-26-liquid-glass-web/)
- [Safari 26 and the Strange Case of Fixed Overlays](https://www.edoardolunardi.dev/blog/safari-26-and-the-strange-case-of-fixed-overlays)
- [iOS26 Safari theme-color/tab-tinting with fixed position elements is a mess](https://benfrain.com/ios26-safari-theme-color-tab-tinting-with-fixed-position-elements/)
- [Locking body scroll for modals on iOS](https://www.jayfreestone.com/writing/locking-body-scroll-ios/)
- 같은 계열의 이슈: [MUI #46953](https://github.com/mui/material-ui/issues/46953), [shadcn/ui #8471](https://github.com/shadcn-ui/ui/issues/8471), [fancyapps #804](https://github.com/fancyapps/ui/issues/804), [Mantine #8326](https://github.com/mantinedev/mantine/issues/8326), [vue-swipe-modal #134](https://github.com/takuma-ru/vue-swipe-modal/issues/134), [HeroUI #6425](https://github.com/heroui-inc/heroui/issues/6425), [HeroUI #3937](https://github.com/heroui-inc/heroui/issues/3937), [vaul #619](https://github.com/emilkowalski/vaul/issues/619), [Actual Budget #4427](https://github.com/actualbudget/actual/pull/4427), [PostHog #75243](https://github.com/PostHog/posthog/pull/75243), [Vuetify #22923](https://github.com/vuetifyjs/vuetify/pull/22923)
