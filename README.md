# 서울 웹 스윙 🕷️

스파이더맨처럼 거미줄을 쏘고 빌딩 사이를 스윙하면서 서울시를 구경하는 3D 웹 게임.

## 실행 방법

```bash
npm install              # 의존성 설치 (최초 1회)
npm run dev              # 개발 서버 → http://localhost:5173
npm run build            # 배포용 빌드 (dist/)
npm run preview          # 빌드본 로컬 미리보기 → http://localhost:4173
```

## 외부 공개 (GitHub Pages)

**플레이 URL: https://izamaoi999-source.github.io/seoul-swing/**

- 저장소: https://github.com/izamaoi999-source/seoul-swing (public — 소스도 누구나 봄)
- `main` 브랜치 = 소스, `gh-pages` 브랜치 = 빌드 산출물(`dist/`)
- 변경 후 재배포:

```bash
npm run build
rm -rf /tmp/ghpages && mkdir -p /tmp/ghpages && cp -r dist/. /tmp/ghpages/
cd /tmp/ghpages && git init -b gh-pages -q && git add -A \
  && git commit -qm "deploy" \
  && git push -f https://github.com/izamaoi999-source/seoul-swing.git gh-pages
```

> 터널 서비스 경험 기록 (우회 시도 기록):
> - cloudflared 퀵터널 → DNS 레코드 미생성 버그로 unusable
> - bore.pub / pinggy → 이 네트워크에서 DNS 차단
> - localhost.run / tunnelmole → SSH 키 필요 (무료 익명 접속 거부)
> - serveo.net → 작동하지만 **무료 익명 터널은 10분 후 만료**
> - localtunnel → 작동하지만 방문자마다 중개 페이지에서 IP 입력 필요 → Pages로 교체

## 조작법

### 데스크톱 (키보드 + 마우스)

| 입력 | 동작 |
|---|---|
| 마우스 | 시점 이동 (포인터 락) |
| 좌클릭 홀드 | 거미줄 쏘기 — 조준선(십자선)이 가리키는 빌딩에 붙음 |
| 좌클릭 뗌 | 거미줄 놓기 (관성 유지 → 비행!) |
| WASD | 이동 / 공중 제어 |
| Space | 점프 |
| 마우스 휠 | 거미줄 길이 조절 (스윙 반경 조절) |
| R | 스폰 지점 리셋 |
| ESC | 일시정지 (포인터 해제) |

### 모바일 (터치)

| 입력 | 동작 |
|---|---|
| 왼쪽 화면 터치 후 드래그 | 조이스틱 이동 / 공중 제어 |
| 오른쪽 화면 드래그 | 시점 이동 |
| 🕸️ 줄 버튼 홀드 | 거미줄 쏘기 (뗐을 때 놓기) |
| 점프 버튼 | 점프 |
| 줄 +/− 버튼 | 거미줄 길이 조절 (홀드하면 반복) |
| ⟳ 버튼 | 리셋 |
| ⏸ 버튼 | 일시정지 |

## 스윙 팁

1. 빌딩보다 **위쪽을 조준**하고 거미줄을 쏘세요
2. 줄이 아래로 수직이 되는 지점에서 WASD로 발을 구르면 속도가 붙어요
3. 속도가 붙으면 FOV가 넓어지며 스피드감이 살아납니다
4. 줄이 너무 길면 다시 휠로 줄일 수 있어요

## 구성

```
src/
├── main.js    # 메인 루프: 씬/카메라/충돌해결/HUD
├── city.js    # 절차적 도시 생성 (빌딩, 남산타워, 한강, 다리)
├── player.js  # 캐릭터 메시 + 물리 상수
├── web.js     # 거미줄 스윙 (레이캐스트 + 진자 제약)
└── input.js   # 키보드/마우스/포인터 락
```

## 기술 스택

- **Three.js 0.187** — 3D 렌더링 (Lambert 머티리얼, 그림자, 포그, 스프라이트)
- **Vite 8** — 개발 서버 / 빌드
- 순한 절차적 생성: 시드 기반 빌딩 배치, 캔버스로 만든 파사드/도로/하늘 질감 (외부 에셋 없음)

## 다음에 추가하면 좋은 것

- Traffic/사람 등 NPC
- 스윙 콤보, 시간 기록 미션
- 야간/낮 시간대 토글
- 실제 지도 데이터 (OSM) 기반 buildings