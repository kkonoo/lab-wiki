# AI 질문 · HaLab Library Worker

공개 위키의 두 기능은 이 Worker를 거친다. API 키·연구실 코드·드라이브 권한은 Worker에만 있고, 공개 저장소와 페이지에는 없다.

| 페이지 | 하는 일 | 연구실 코드 |
|---|---|---|
| 대문 검색창의 "AI 질문" 탭 (`index.html#ask`) | 위키 글에서 질문과 맞는 발췌를 골라 Claude가 그 글만 근거로 답한다. 문장마다 근거 문서 번호, 답 아래 관련 논문(Library PDF·DOI)과 "이어서 묻기" 칸(남은 횟수 표시). 옛 `ask/` 주소는 대문으로 넘긴다 | 필요 |
| `library/` HaLab Library | `sources/`의 논문을 제목·약칭·저널·DOI로 찾는다. DOI 링크는 누구나, PDF는 코드가 있어야 | PDF만 |

## 파일

- `halab-wiki.js`: Cloudflare Worker 코드. 모델, 하루 횟수, 시스템 프롬프트를 여기서 정한다. 리포 파일이 원본이고, 고치면 대시보드에 다시 붙여 넣는다.
- `../../assets/js/lab-access.js`: 페이지 쪽 설정. 맨 위 `WORKER_URL`에 Worker 주소를 넣는다. 비어 있으면 AI 질문창과 PDF 버튼이 "준비 중"으로 보인다(DOI 링크와 목록 검색은 그래도 된다).
- `../build-ai-index.js` → `assets/ai/`: AI가 읽는 발췌 색인. `node tools/build-search-index.js`가 끝에서 같이 만든다.
- `../build-library.js` → `library/catalog.json`: 논문 목록. `sources/`와 `wiki/papers.md`를 읽으므로 **`lab-wiki/wiki/site`에서** 실행한다(배포 저장소에는 `sources/`가 없다).

## 어떻게 도는가

**AI 질문**

1. 브라우저가 `assets/ai/index.json`(공개 사이트 본문 약 80만 자, 발췌 약 1,300개)을 받아 BM25로 질문과 맞는 발췌 8개를 고른다(`assets/js/ask-search.js`).
2. 질문과 **발췌 번호만** Worker로 보낸다.
3. Worker는 번호로 사이트의 `assets/ai/c/<문서>.json`을 읽어 글을 가져온다. 그래서 모델이 받는 글은 언제나 사이트에 배포된 글이고, 브라우저가 글을 바꿔 끼울 수 없다.
4. 발췌를 `search_result` 블록(인용 켬)으로 Claude API에 넣는다. 답의 문장마다 어느 발췌에서 왔는지 인용이 붙고, 페이지가 그것을 번호와 근거 문서 링크로 그린다.
5. 시스템 프롬프트: 발췌만 근거로, 없으면 "찾지 못했다", 수치는 그대로, 위키와 관계없는 요청(코드·글 대신 쓰기·잡담)은 거절.
6. **관련 논문**: 색인을 만들 때 발췌마다 본문에 "저자 연도"로 나온 논문(`r`)과 문서에 DOI로 걸린 논문(`docs`)을 Library 목록과 맞춰 둔다. 답이 인용한 발췌의 `r` → 그 문서의 `docs` 순으로 Library에 있는 논문 5편까지 PDF·DOI 버튼을 단다. Worker는 관여하지 않는다(PDF는 Library와 같은 `/pdf-link`).

**Library PDF**

1. 페이지가 논문의 `sources/` 기준 경로를 보내면, 코드를 확인한 Worker가 10분짜리 서명 링크를 준다.
2. 링크를 열면 Worker가 서비스 계정으로 드라이브 `sources/` 사본에서 같은 경로의 파일을 찾아 그대로 흘려 보낸다. **드라이브 파일은 비공개 그대로**이고, 학생은 드라이브 주소를 보지 못한다.
3. 서비스 계정이 볼 수 있는 폴더만 꺼낼 수 있다. 공유 범위(01·02·03·04)의 폴더만 서비스 계정에 공유한다. `sources/` 전체를 공유하지 않는다.

## 처음 배포하기

값(드라이브 폴더 ID 등)은 비공개 메모 `wiki/site-meta/lab-tools.md`에 있다. 이 README는 공개 저장소에 올라가므로 ID를 적지 않는다.

1. **Anthropic Console**: 위키 전용 키(`lab-wiki/claude API key_wiki.txt`)를 쓴다. 같은 Console에서 이 키가 속한 workspace의 **월 사용 한도**를 정한다. 비용을 막는 마지막 장치다.
2. **Cloudflare → Workers & Pages → Create → Worker**. 이름 `halab-wiki`. 코드 편집 화면에 `halab-wiki.js`를 모두 붙여 넣고 Deploy.
3. **KV**: Storage & Databases → KV → Create namespace(`halab-wiki-usage`). Worker → Settings → Bindings → Add → KV namespace, 변수 이름 **`USAGE`**.
4. **Google 서비스 계정** (console.cloud.google.com, 연구실 Google 계정)
   1. 새 프로젝트(`halab-wiki`) → APIs & Services → Library → **Google Drive API** 사용.
   2. IAM & Admin → Service Accounts → Create(`wiki-reader`). 역할은 주지 않는다.
   3. 만든 계정 → Keys → Add key → JSON. 받은 파일이 `GOOGLE_SA_KEY` 값이다. 받은 뒤 PC에서 지운다.
5. **드라이브 공유**: 드라이브 `sources/` 안의 `01_GWAS` · `02_omics_methods` · `03_integration` · `04_disease_domain` 네 폴더를 각각 서비스 계정 이메일(`wiki-reader@….iam.gserviceaccount.com`)에 **뷰어**로 공유한다. "알림 보내기"는 끈다.
6. **Worker → Settings → Variables and Secrets**

   | 이름 | 종류 | 값 |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | Secret | 1의 키 |
   | `LAB_CODE` | Secret | 학생에게 따로 알릴 연구실 코드. 8자 이상, 추측하기 어렵게 |
   | `GOOGLE_SA_KEY` | Secret | 4-3의 JSON 파일 내용 전체 |
   | `DRIVE_FOLDERS` | Text | `site-meta/lab-tools.md`의 JSON 한 줄 |

7. Worker 주소(`https://halab-wiki.<계정>.workers.dev`)를 `assets/js/lab-access.js`의 `WORKER_URL`에 넣고 사이트를 배포한다. GitHub Pages가 스크립트를 10분까지 캐시하므로, 배포 직후 "준비 중"이 보이면 잠시 뒤 새로 고친다.
8. 확인: `library/`에서 코드를 넣고 PDF 하나를 연다 → 대문 "AI 질문" 탭에서 질문 하나를 보낸다 → 답 아래 "오늘 남은 질문 99회"와 관련 논문.

## 정해 둔 값 (`halab-wiki.js` 맨 위)

| 값 | 지금 | 뜻 |
|---|---|---|
| `MODEL` · `EFFORT` | Opus 5.5 · low | 질문 하나에 약 $0.05. 이어 묻는 질문은 앞 발췌를 캐시로 읽어 더 싸다 |
| `DAILY_ASK_LIMIT` | 100 | 연구실 전체 합계. 한국 시간 자정에 새로 센다. 실패한 호출은 세지 않는다. 다 쓰면 하루 최대 약 $5 |
| `DAILY_PDF_LIMIT` | 300 | 코드를 아는 사람이 통째로 긁어 가는 것을 막는 선 |
| `MAX_QUESTIONS` | 5 | 한 대화에서 이어 물을 수 있는 수(`ask.js`의 `MAX_Q`와 같게) |
| `LINK_TTL` | 600초 | PDF 서명 링크 유효 시간 |

## 해마다 할 일

- **학기마다 `LAB_CODE`를 바꾼다.** 코드가 밖으로 퍼지면 그때 바로 바꾼다. 바꾸면 이미 발급된 PDF 링크도 무효가 된다.
- 다시 만들기와 배포 순서는 `wiki/CLAUDE.md` §11.4. Library 목록을 먼저, 그다음 검색·AI 색인.
- 드라이브 사본은 서버 `sources/`와 폴더 구조가 같아야 한다. 경로로 못 찾으면 파일 이름으로 한 번 더 찾지만, 이름까지 다르면 "찾지 못했다"가 뜬다.

## 이 Worker가 막는 것과 막지 않는 것

- 코드가 없거나 틀리면 Claude API도 드라이브도 부르지 않는다. 허용 출처는 `halab-wiki.knu.ac.kr`과 로컬 미리보기(`localhost:8000`)뿐이다.
- 페이지가 모델·답 길이·시스템 프롬프트·발췌 글을 보내도 쓰지 않는다. 받는 것은 질문 글과 발췌 **번호**뿐이다.
- 학생이 보낸 질문은 저장하지 않는다. 요청 본문을 로그로 남기는 코드를 넣지 않는다.
- IP마다 제한하지 않는다. 학교 와이파이에서는 여럿이 같은 IP를 쓴다.
- 코드를 아는 사람이 PDF를 받아 밖으로 옮기는 것은 막지 못한다. 하루 한도와 학기마다 코드 바꾸기로 줄인다.

## 로컬에서 시험하기

```
cd wiki/site && python3 -m http.server 8000
```

Worker를 로컬에서 돌리려면 `halab-wiki.js`를 `.mjs`로 복사해 Node 18+에서 `fetch(request, env, ctx)`를 직접 부르고, `env.SITE_BASE = "http://127.0.0.1:8000/"`로 발췌를 로컬 사이트에서 읽게 한다. `lab-access.js`의 `WORKER_URL`은 시험용 사본에서만 바꾼다.
