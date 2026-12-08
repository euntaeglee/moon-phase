# CLAUDE.md — moon-phase

지금 내가 있는 곳에서 보이는 달의 위상·위치를 보여주는 그래픽 중심 웹사이트.
**전체 계획은 `docs/PLAN.md`, 디자인은 `docs/DESIGN.md`. 작업 전에 둘 다 읽을 것.**

## 사용자
- 이은택 (HNINE Interaction실 실장). 한국어로 답하고, 결론 먼저·간결하게.
- 디자인 품질이 최우선. 기능이 돌아가도 화면이 평범하면 완료가 아님.

## 명령
```bash
npm install
npm run dev        # 로컬 개발
npm test           # vitest (src/**/*.test.ts)
npm run build      # tsc + vite build → dist/
```

## 작업 규칙
- 마일스톤 하나 = 브랜치 하나 = PR 하나 (`docs/PLAN.md` §7 표의 브랜치 이름 사용).
- 커밋/PR 전 반드시 `npm test && npm run build` 통과.
- PR 본문에: 한 일, 완료 기준 충족 여부, 스크린샷(가능하면), 남은 이슈.
- 끝나면 `docs/PLAN.md` 마일스톤 표에 ✅ 표시 + 결정된 사항은 §9에서 옮겨 적기.

## 아키텍처 규칙
- **천문 계산은 `src/astro/`에서만.** 컴포넌트는 `getMoonState()` 등 결과만 사용. 새 계산은 테스트와 함께 추가.
- 좌표: 로컬 씬은 x=동, y=위, -z=북, 1단위 = 1m. `horizonToVec()` 사용.
- 씬: `src/scenes/{Globe,Map,Descent,Ground}/`, HUD/UI: `src/ui/`, 셰이더: `src/shaders/`, 상태: `src/store/`.
- 외부 데이터는 **키 없는 소스만** (OpenFreeMap, AWS terrarium, Photon/Nominatim). 각 레이어는 실패해도 화면이 깨지지 않게 폴백.
- 디자인 토큰은 `src/styles/global.css` `:root` 변수 사용, 하드코딩 색 금지 (셰이더 상수는 `src/styles/tokens.ts`로 공유).
- 큰 정적 에셋(달 텍스처, 별 카탈로그)은 `public/assets/`에 최적화해서(KTX2/webp, 압축 JSON) 넣고 출처를 `public/assets/CREDITS.md`에 기록.
- 문자열은 i18n 사전(`src/i18n/{ko,en}.ts`)으로. 하드코딩 금지.

## 금지
- API 키·토큰·h,Lab 올리기 키를 코드·커밋·문서 어디에도 쓰지 말 것.
- 사용자 위치를 외부 서버로 저장/전송하지 말 것 (지오코딩 요청 제외).
- 저작권 있는 이미지·폰트 무단 사용 금지 (NASA/OSM 등 공개 데이터는 출처 표기).

## 배포
- h,Lab deploy → `<name>.interaction.hnine.com`. 방법은 `docs/PLAN.md` §8.
- 클라우드 환경에서는 `lab.interaction.hnine.com`이 네트워크 정책상 막혀 있을 수 있음 → 막히면 시도 반복하지 말고 사용자에게 알릴 것.
