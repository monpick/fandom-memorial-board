# 최애 기념관 · Fandom Memorial Board

최애의 **생일·데뷔 기념일을 D-Day로 세고**, 팬들의 **축하 포토카드**와 **타임라인**을
한 장의 기념관으로 모아 **링크로 공유**하는 1파일 웹앱입니다.

- 배포 주소(예정): <https://monpick.github.io/fandom-memorial-board/>
- 성격: **비사업자 개인이 운영하는 무료·비공식 팬 서비스** (특정 아티스트·소속사·IP와 무관)
- 문의: monpick.contact@gmail.com

---

## 1. 이 사이트가 다른 팬 보드와 다른 점

| 기능 | 설명 |
| --- | --- |
| **① 팬덤 태그 보드** | 카드마다 `#생일축하` `#입덕계기` `#레전드순간` `#응원한마디` 중 하나를 달고, 보드 상단 칩으로 그 태그의 카드만 모아 봅니다. 검색·정렬과 함께 조합됩니다. |
| **② 응원 하트 목표 게이지** | 보드마다 목표 하트 수(기본 1,004, 100~99,999)를 정합니다. 하트를 누를 때마다 게이지가 실시간으로 차오르고, 목표를 채우는 순간 **색종이 축하 연출 + ‘목표 달성’ 배지**가 뜹니다. |
| **③ 기념 포토티켓** | 마음에 든 카드를 티켓 모양으로 띄워 **1080×1440 PNG로 저장**하거나 **인쇄·PDF**로 남깁니다. SNS 자랑용으로 바로 쓰는 이미지입니다. |

그 외: 보드 꾸미기(4테마·대표 이모지·D-Day), 카드 하트/최신순·인기순 정렬/검색,
타임라인 기록, 브라우저 저장 + 공유 링크, 백업(JSON) 내려받기/불러오기,
개인정보처리방침, 면책 조항, 광고 자리.

---

## 2. 파일 구성

```
fandom-memorial-board/
├─ index.html          # 단일 파일 웹앱 (CSS·JS·SVG 인라인, 외부 라이브러리 0)
├─ preview-desktop.png # 1440px 전체 화면 미리보기
├─ preview-mobile.png  # 390px 전체 화면 미리보기
├─ og-cover.png        # 1200×630 공유 미리보기 이미지
├─ robots.txt
├─ sitemap.xml
├─ README.md
├─ .gitignore
├─ proxy/
│  └─ worker.js        # (선택) Cloudflare Worker + KV 공유 백엔드 골격 — 배포 안 함
└─ tests/
   ├─ core-tests.js    # 코어 로직 시나리오 (브라우저에서 실행)
   ├─ worker-tests.js  # Worker 엔드포인트 시나리오 (가짜 KV)
   ├─ logic.test.py    # python3 tests/logic.test.py  → 49개
   ├─ e2e.test.py      # python3 tests/e2e.test.py    → 90개 (5개 뷰포트 + 전 기능)
   ├─ worker.test.py   # python3 tests/worker.test.py → 28개
   └─ og-cover.html    # og-cover.png 를 다시 만들 때 쓰는 1200×630 원본
```

테스트를 실행하면 `tests/artifacts/` 에 스크린샷·티켓 PNG·인쇄 PDF가 생성됩니다.
저장소에는 올리지 않도록 `.gitignore`에 넣어 두었습니다.

빌드 도구가 필요 없습니다. `index.html` 하나만 열어도(file://) 동작하고,
GitHub Pages에 그대로 올리면 바로 서비스됩니다.

---

## 3. 로컬에서 확인

```bash
cd fandom-memorial-board
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000
```

> `file://`로 열면 브라우저 정책에 따라 자동 저장(localStorage)이 막힐 수 있습니다.
> 그때는 화면에 “저장 불가” 안내가 뜨고, 새로고침하면 내용이 사라집니다.

---

## 4. GitHub Pages 배포

1. 저장소 이름을 `fandom-memorial-board`로 만들고 이 폴더의 내용을 올립니다.
2. **Settings → Pages → Build and deployment**: Source `Deploy from a branch`, Branch `main` / `/ (root)`.
3. 잠시 뒤 `https://monpick.github.io/fandom-memorial-board/` 가 열립니다.
4. 저장소 이름을 바꿨다면 아래 4곳의 주소를 함께 바꿔 주세요.
   - `index.html`의 `<link rel="canonical">`, `og:url`, `og:image`, `twitter:image`
   - `robots.txt`의 `Sitemap:`
   - `sitemap.xml`의 `<loc>`
   - `proxy/worker.js`의 기본 `ALLOWED_ORIGINS`(아래 5번)

---

## 5. 공유 백엔드 연결 (선택) — 여러 팬이 함께 남기기

기본값은 **브라우저 저장 모드**입니다. 카드와 하트는 그 브라우저에만 저장되고
공유 링크에는 그 시점의 내용이 담깁니다. 여러 팬이 각자 접속해 **같은 보드에 실시간으로**
남기게 하려면 Cloudflare Worker + KV를 붙입니다. (이 저장소는 배포하지 않았습니다.)

### 5-1. Worker 배포

```bash
npm create cloudflare@latest memorial-board-api   # Worker(JavaScript) 템플릿
cd memorial-board-api
npx wrangler kv namespace create MEMORIAL_KV      # 출력된 id를 wrangler.toml에 넣기
```

`wrangler.toml`

```toml
name = "memorial-board-api"
main = "src/index.js"
compatibility_date = "2026-11-01"

[[kv_namespaces]]
binding = "MEMORIAL_KV"
id = "<위에서 발급된 KV NAMESPACE ID>"

[vars]
ALLOWED_ORIGINS = "https://monpick.github.io,http://localhost:8000"
```

`src/index.js`에 이 저장소의 `proxy/worker.js` 내용을 붙여 넣고 배포합니다.

```bash
npx wrangler deploy
# → https://memorial-board-api.<계정>.workers.dev
```

### 5-2. 사이트에 연결

`index.html` 안의 한 줄만 바꾸면 됩니다.

```js
var API_PROXY_URL = 'https://memorial-board-api.<계정>.workers.dev'; // 비우면 브라우저 저장 모드
```

그러면 화면의 모드 표시가 **“공유 서버 연결됨”**으로 바뀌고, 카드 등록·하트가 Worker를 거칩니다.
서버에 연결하지 못하면 자동으로 이 브라우저에 저장하고, 그 사실을 토스트로 알립니다.

### 5-3. API 요약

| 메서드 | 경로 | 설명 | 권한 |
| --- | --- | --- | --- |
| GET | `/api/health` | 상태 확인 | — |
| POST | `/api/boards` | 보드 생성(같은 id면 기존 보드 반환) | IP당 5회/시간 |
| GET | `/api/boards/:id?limit=200` | 보드 설정 + 카드 목록 | — |
| PUT | `/api/boards/:id` | 보드 설정 수정 | `X-Edit-Key` |
| POST | `/api/boards/:id/messages` | 카드 등록 | IP당 6회/10분, 같은 문구 60초 차단 |
| POST | `/api/boards/:id/messages/:mid/heart` | 하트 inc/dec | IP당 40회/분 |
| DELETE | `/api/boards/:id/messages/:mid` | 카드 삭제 | `X-Edit-Key` |

- 검증: 닉네임 12자·메시지 140자·줄바꿈 6줄·태그/배지 화이트리스트·HTML 문자는 저장 전 정리
  (화면 출력은 `textContent`라 스크립트가 실행되지 않습니다).
- CORS는 `ALLOWED_ORIGINS`에 있는 출처만 허용합니다.

### 5-4. 정직한 한계

- **KV는 eventually consistent**입니다. 짧은 순간 카드 순서가 흔들리거나 중복되어 보일 수 있습니다.
  엄격한 동시성이 필요하면 Durable Objects로 바꾸세요.
- **하트는 로그인 없는 공개 API**라 IP 레이트리밋만 겁니다. 악의적 반복 클릭을 완전히 막지는 못합니다.
- **카드 삭제는 보드 소유자(editKey)** 만 가능합니다. 작성자별 삭제 키는 두지 않았습니다.
- 공유 링크에는 카드 내용이 인코딩되어 들어가므로, 링크를 받은 사람은 내용을 볼 수 있습니다.
  실명·연락처 등 개인정보는 카드에 적지 마세요.

---

## 6. 수익화 · 법적 요건

- 상단·하단에 `AD` 예시 슬롯이 있습니다. AdSense 승인 후 `.ad-slot__inner` 안쪽을
  AdSense 스니펫으로 바꾸고, 루트에 `ads.txt`를 추가하세요.
  금융·투자 상품을 연상시키는 문구는 넣지 않았습니다.
- 푸터의 **개인정보처리방침** 모달: 서버 미전송 안내, 공유 URL 포함 주의, Google AdSense
  쿠키·맞춤 광고 안내(광고 설정 링크), 문의 이메일, 시행일.
- **서비스 소개 & 면책 조항**: 비사업자 개인 무료 팬 서비스, 특정 아티스트·소속사·IP와 무관한
  비공식 서비스, 입력 내용 책임, 저장 한계, 변경·중단 가능성.
- `<noscript>`에도 개인정보 요약을 넣었습니다.

---

## 7. 테스트

```bash
# Playwright(Chromium) 필요
python3 tests/logic.test.py     # 49개 시나리오
python3 tests/e2e.test.py       # 90개 검사 (1920/1440/768/390/360px)
python3 tests/worker.test.py    # 28개 (가짜 KV로 Worker 검증)
```

마지막 실행 결과 (2026-11-30)

| 구분 | 결과 |
| --- | --- |
| 코어 로직 | **49 / 49 통과** |
| E2E·시각 | **90 / 90 통과**, 콘솔 에러 0 · pageerror 0 · 외부 요청 0 |
| Worker | **28 / 28 통과** |

`tests/e2e.test.py`가 확인하는 것: 가로 오버플로우 0, 카드 작성(빈 값 거부 → 등록 → 새로고침 유지),
하트·목표 게이지·달성 연출(색종이 생성/정리), 태그 필터·검색·정렬, 보드 꾸미기(테마·D-Day·예시 카드 정리),
삭제 확인, 포토티켓 모달·PNG 다운로드·인쇄 PDF, 공유 링크 복사·열기·가져오기, 깨진 링크/저장소 복구,
개인정보처리방침 모달, 모바일 모달 폭.

> `LD_LIBRARY_PATH`가 필요한 환경이라면 스크립트가 기본값을 넣어 두었습니다.
> 다른 경로라면 실행 전에 지정하세요.

---

## 8. 데이터 구조 (참고)

```js
localStorage['memorial-board/v1'] = {
  v: 1,
  sample: false,
  board: { id, name, anniv, date: 'YYYY-MM-DD', intro, theme, emoji, goal },
  messages: [{ id, nick, text, badge, tag, hearts, createdAt, own? }],
  timeline: [{ id, date, title, body, kind, createdAt, own? }],
  hearted: { [messageId]: true },
  celebratedGoal: 1004,     // 이미 축하 연출을 보여 준 목표값
  updatedAt: 'ISO'
}

공유 링크: https://…/#s=<base64url(JSON)>
  { v:1, b:{n,a,d,i,t,e,g}, m:[[nick,text,badge,hearts,createdAt,tag]], tl:[[date,title,body,kind,createdAt]] }
```

- 깨진 저장 데이터를 만나면 원본을 `memorial-board/v1.broken-backup`에 보관한 뒤
  예시 보드로 복구하고 경고를 띄웁니다.
- 공유 링크로 열면 읽기 전용 스냅샷으로 보여 주고, **‘내 보드로 가져오기’**를 눌러야 저장됩니다.
  그 전까지 하트·카드 추가 같은 편집을 하면 자동으로 가져오기 처리됩니다.

---

## 9. 커스터마이징 포인트

| 바꾸고 싶은 것 | 위치 |
| --- | --- |
| 테마 색·이름 | `index.html`의 `html[data-theme="…"]` 토큰 블록 + JS `THEMES` |
| 태그 | JS `TAGS` + `proxy/worker.js`의 `TAGS` Set |
| 카드 배지(문구) | JS `BADGES` (`tone`은 CSS `--tone1~6`) |
| 대표 이모지 | JS `EMOJIS` |
| 목표 프리셋 | `#goalPresets` 버튼의 `data-goal` |
| 소개·면책·방침 문구 | `index.html`의 `#about`, `#dlgPrivacy` |
| 연락처 | `monpick.contact@gmail.com` (여러 곳) |

---

## 10. 브라우저 지원

최신 Chrome·Edge·Safari·Firefox 기준입니다. `:has()`, `color-mix()`, `<dialog>`,
`<input type="date">`를 사용하므로 아주 오래된 브라우저에서는 일부 스타일이 단순해질 수 있습니다.
`prefers-reduced-motion`에서는 축하 색종이 연출을 생략합니다.

---

## 11. 문의

오류 제보·삭제 요청·제안: **monpick.contact@gmail.com**

이 서비스는 팬이 개인적으로 만든 비공식 프로젝트이며, 어떤 아티스트·소속사·지식재산권자와도
제휴·후원·대리 관계가 없습니다.
