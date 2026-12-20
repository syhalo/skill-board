# Skill Board · 내 에이전트 스킬 현황판

> 여기저기서 "이 스킬 좋다"는 얘기는 많은데, 지나고 나면 까먹고 다시 찾기도 어렵다.
> 그래서 만든 **개인용 에이전트 스킬 현황판**입니다.

- **매주 자동 모니터링** — Claude · Codex · Gemini 공식 스킬 저장소와 인기 커뮤니티 저장소를 매주 월요일 수집
- **눈에 띄는 변경만** — 내 스택 변경, 내 관심사(데이터 엔지니어링 등) 키워드에 걸린 신규 스킬, 공식 신규 스킬 위주의 한국어 주간 다이제스트
- **내 스택** — 방문자 각자 브라우저에 저장되는 개인 목록. 30~50개 정도의 "내가 실제로 쓰는/쓸" 스킬을 상태(사용중/관심/안씀), 메모, **예시 프롬프트**, **어디서 들었는지**와 함께 관리
- **포크해서 내 것으로** — 코드는 그대로, 개인 파일만 바꾸면 내 현황판. 카탈로그는 원본에서 매주 받아 쓰므로 크롤러를 돌릴 필요 없음

🔗 사이트: https://syhalo.github.io/skill-board/

## 구조

```
config/sources.yaml        모니터링할 저장소 목록 (공식/커뮤니티, full/summary)
data/catalog.json          전체 스킬 카탈로그 (자동 생성)
data/history/*.json        주간 변경분 (자동 생성)
data/state/*.json          비교용 해시 (자동 생성)
digest/weekly-digest.md    최신 주간 다이제스트 (자동 생성)
digest/archive/YYYY-Www.md 지난 다이제스트
personal/my-stack.yaml     ✏️ 내 스택
personal/profile.yaml      ✏️ 내 관심 키워드 (다이제스트 필터)
personal/mentions.yaml     ✏️ 어디서 들었나 기록
personal/youtube-channels.yaml  (로드맵) 유튜브 채널
scripts/crawl.py           저장소 clone → SKILL.md 수집 → 변경 비교
scripts/enrich.py          카테고리 분류 + 한글 요약 (선택: Claude API)
scripts/installs.py        skills.sh 설치 수 수집
scripts/digest.py          한국어 주간 다이제스트 생성
scripts/build_site.py      GitHub Pages 용 _site 빌드
site/                      정적 프론트엔드 (빌드 도구 없음)
```

## 모니터링 소스

| 저장소 | 종류 | 방식 |
|---|---|---|
| [anthropics/skills](https://github.com/anthropics/skills) | 공식 | 전체 색인 |
| [openai/skills](https://github.com/openai/skills) | 공식 | 전체 색인 |
| [google/skills](https://github.com/google/skills) | 공식 | 전체 색인 |
| [google-gemini/gemini-skills](https://github.com/google-gemini/gemini-skills) | 공식 | 전체 색인 |
| [ComposioHQ/awesome-claude-skills](https://github.com/ComposioHQ/awesome-claude-skills) | 커뮤니티 | 전체 색인 (앱 자동화 800여 개 제외) |
| [sickn33/agentic-awesome-skills](https://github.com/sickn33/agentic-awesome-skills) | 커뮤니티 | 전체 색인 (약 3,800개) |

`config/sources.yaml` 에 한 줄 추가하면 다른 저장소도 추적합니다.

## 카테고리 · 한글 요약

- 모든 스킬은 `config/categories.yaml` 의 17개 카테고리(데이터·분석, 프론트엔드, 백엔드·API, AI·에이전트, 디자인·이미지·영상, 문서·오피스, 인프라·배포, 보안, 게임·3D, 비즈니스·재무·법률, 생활·건강·교육 …) 중 하나로 자동 분류되고, 카테고리마다 색이 있습니다.
- 한글 한 줄 요약과 상세 설명(어떤 스킬 · 언제 · 어떻게 · 예시 요청)은 `data/enrich/ko.json` 에 캐시되고, 상세 설명은 `data/detail/<소스>.json` 으로 나뉘어 카드를 누를 때만 불러옵니다. 저장소 Secret 에 `ANTHROPIC_API_KEY` 를 넣으면 주간 수집 때 Claude 가 새 스킬·바뀐 스킬의 설명을 자동으로 채웁니다 (없으면 영어 원문 표시). 처음 한 번에 전부 채우려면 Actions → weekly-crawl → Run workflow → `enrich`. 모델은 저장소 Variable `SKILL_BOARD_MODEL` 로 바꿀 수 있어요 (기본 `claude-opus-5-5`).
- 검색은 이름 · 한글 요약 · 영어 설명을 함께 보고, 한글 ↔ 영어 동의어(예: 다이어그램 → diagram, mermaid, draw.io, excalidraw)를 자동으로 넓혀 찾습니다. 동의어 목록은 `site/app.js` 의 `SYN_GROUPS`.

## 검색

키워드(동의어·목적) 검색과 의미 검색(다국어 임베딩, 브라우저에서 실행, API 키 없음)을 합쳐 순위를 매깁니다. 구조와 다음 단계는 [docs/search-and-roadmap.md](docs/search-and-roadmap.md) 참고.

## 설치 수 (인기순)

[skills.sh](https://skills.sh) 의 공개 저장소 페이지에 표시된 스킬별 설치 수를 매주 가져와 `catalog.json` 에 붙입니다 (`scripts/installs.py`). 카탈로그 기본 정렬이 인기순이고, 지난 수집 대비 증가량으로 다이제스트에 "🔥 설치 급상승" 섹션이 생깁니다. 값은 화면 표기(1.3M 등)라 반올림돼 있습니다.

## 내 스택 관리

1. 사이트 **카탈로그** 탭에서 `+ 내 스택` → 상태/메모/예시 프롬프트/들은 곳 입력
2. 내 스택은 **그 브라우저에만** 저장됩니다 (다른 사람에게 보이지 않음)
3. 다른 기기로 옮기려면 **백업(JSON)** → **불러오기**. **YAML 내보내기**로 `personal/my-stack.yaml` 에 보관할 수도 있지만, 이 파일은 기본적으로 사이트에 공개되지 않습니다 (공개하려면 Pages 빌드에 `PUBLISH_MY_STACK=true`).

## 포크해서 내 현황판 만들기

1. 이 저장소를 **Fork**
2. `personal/` 안의 파일을 내 것으로 교체 (또는 비워두고 브라우저에서만 관리)
3. Settings → Pages → Source: **GitHub Actions**
4. Actions 탭에서 `pages` 워크플로 실행 → `https://<내아이디>.github.io/skill-board/`

- 카탈로그·주간 변경 데이터는 `site/config.js` 의 `upstream` (기본: syhalo/skill-board)에서 매주 받아옵니다.
- 크롤러를 직접 돌리고 싶으면: 저장소 변수 `RUN_CRAWLER=true` 설정 + `config.js` 의 `useUpstreamData: false`
- **개인 파일을 공개하고 싶지 않다면** `.gitignore` 의 `personal/` 주석을 해제하세요. 사이트는 브라우저 저장소만으로 동작하고, 백업(JSON)/불러오기로 기기 간 이동할 수 있습니다.
- 푸터의 "Original by syhalo" 표시는 남겨주시면 감사하겠습니다 🙏

## 로컬 실행

```bash
pip install -r requirements.txt
python scripts/crawl.py       # 첫 실행은 기준선(변경 없음)
python scripts/enrich.py
python scripts/digest.py
python scripts/build_site.py && python -m http.server -d _site 8000
```

## 로드맵

- [ ] 유튜브 정보성 채널 자동 수집 → 언급된 스킬을 `mentions.yaml` 에 추가
- [ ] 카카오톡 대화 내보내기(.txt) 파싱 → 언급 스킬 추출
- [x] skills.sh 설치 수 연동
- [ ] LLM 으로 다이제스트 한국어 요약 다듬기 (선택, API 키 있을 때만)

## License

MIT © [syhalo](https://github.com/syhalo)
