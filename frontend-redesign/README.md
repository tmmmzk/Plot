# Trackit frontend redesign

기존 `frontend`와 분리된 UI 재설계 작업본입니다. 현재는 백엔드를 호출하지 않고 목업 저장소와 `localStorage`만 사용합니다.

```bash
npm install
npm run dev
```

## 백엔드 연결 지점

- `src/data/libraryRepository.ts`: 현재 목업 저장소 구현
- `src/hooks/useLibrary.ts`: 화면에서 사용하는 라이브러리 상태와 명령
- `src/types.ts`: API 응답과 맞출 프론트 도메인 타입

백엔드를 붙일 때 `LibraryRepository`의 API 구현을 추가하고 `useLibrary`에서 주입하면 화면 컴포넌트는 그대로 유지할 수 있습니다.
