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
├── main.js       # 메인 루프: 씬/카메라/충돌해결/HUD
├── city.js       # OSM 도시 생성 (빌딩 청크 메시, 한강, 다리, 남산타워)
├── player.js     # 캐릭터 메시 + 물리 상수
├── web.js        # 거미줄 스윙 (레이캐스트 + 진자 제약)
└── input.js      # 키보드/마우스/포인터 락
public/data/
└── seoul.json    # OSM 건물/한강/다리 데이터 (fetch-osm*.mjs로 생성)
tools/
├── fetch-osm.mjs     # Overpass 미러 → seoul.json
├── fetch-osm-pbf.mjs # Geofabrik PBF → seoul.json (대체 경로)
├── slim-seoul.mjs    # seoul.json 슬림화
└── smoke-city.mjs    # city.js Node 스모크 테스트 (브라우저 없이)
```

## 기술 스택

- **Three.js 0.187** — 3D 렌더링 (Lambert 머티리얼, 그림자, 포그, 스프라이트)
- **Vite 8** — 개발 서버 / 빌드
- 캔버스로 만든 파사드/하늘 질감 (외부 에셋 없음)

## 서울 지도 데이터 (OpenStreetMap)

건물/한강/다리의 실제 지오메트리는 OpenStreetMap에서 내려받은 정적 데이터다.

- 가져오기 (두 경로 중 하나):
  - `node tools/fetch-osm.mjs` — Overpass 미러에서 타일 단위 다운로드
  - `node tools/fetch-osm-pbf.mjs [pbf]` — Geofabrik 한국 PBF
    (https://download.geofabrik.de/asia/south-korea/south-korea-latest.osm.pbf,
    ~294MB)를 3패스 스트리밍 파싱 (한강은 multipolygon relation → way 체이닝으로 링 조립)
  - `node tools/slim-seoul.mjs` — 산출물 슬림화 (작은 건물 희소화,
    높이 없는 건물 8~32m 다양화, 좌표 1m 반올림)
  - 최종 산출물: `public/data/seoul.json` (런타임에 fetch — 번들 분리, 캐싱 유리)
- 렌더링: `src/city.js` — 건물 윤곽을 1km 청크로 병합, 파사드 질감을 UV 반복으로 입힘,
  한강은 polygon/선체 리본, 다리는 리본 메시, 남산타워/시청/강남은 실제 좌표에 배치
- 카메라 부옴 레이캐스트는 충돌체 AABB 그리드 slab 테스트로 가속 (매 프레임 저비용)
- 데이터: © OpenStreetMap contributors, ODbL 라이선스 (게임 내 크레딧 표기됨)

## 다음에 추가하면 좋은 것

- Traffic/사람 등 NPC
- 스윙 콤보, 시간 기록 미션
- 야간 모드 토글 (현재 낮 시간대)
- Buildings 레벨별 질감 variety 추가