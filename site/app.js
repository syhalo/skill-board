/* Skill Board — 정적 프론트엔드 (빌드 도구 없음) */
(() => {
  "use strict";
  const CFG = Object.assign(
    { upstream: "syhalo/skill-board", branch: "main", useUpstreamData: true, credit: null },
    window.SKILL_BOARD_CONFIG || {}
  );
  const LS_KEY = "skillboard.v1";
  const STATUS = { using: "사용중", interested: "관심", dropped: "안씀" };
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const upstreamOwner = CFG.upstream.split("/")[0].toLowerCase();
  const isUpstreamSite = location.hostname.toLowerCase() === `${upstreamOwner}.github.io`;
  const RAW = `https://raw.githubusercontent.com/${CFG.upstream}/${CFG.branch}/`;
  // 데이터 경로 후보: 원본 사이트면 로컬 우선, 포크면 upstream 우선(설정에 따라)
  const dataBases = (CFG.useUpstreamData && !isUpstreamSite) ? [RAW, "./"] : ["./", RAW];

  const state = {
    catalog: { skills: [], sources: [] },
    byId: new Map(),
    repoStack: [],
    mentions: [],
    local: loadLocal(),
    historyDates: [],
    history: null,
    stackFilter: "all",
    catLimit: 90,
    catSel: "",
    weekOpen: new Set(),
    srcMap: new Map(),
    health: new Map(),
    detailAll: null,
  };

  // ---------- fetch helpers ----------
  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  }
  async function getText(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.text();
  }
  async function fromData(path, asText = false) {
    let lastErr;
    for (const base of dataBases) {
      try { return { body: await (asText ? getText : getJSON)(base + path), base }; }
      catch (e) { lastErr = e; }
    }
    throw lastErr;
  }
  async function personal(name) {
    try { return await getJSON(`./personal/${name}.json`); } catch { return null; }
  }

  // ---------- local storage ----------
  function loadLocal() {
    try { return Object.assign({ items: {}, removed: [] }, JSON.parse(localStorage.getItem(LS_KEY) || "{}")); }
    catch { return { items: {}, removed: [] }; }
  }
  function saveLocal() { localStorage.setItem(LS_KEY, JSON.stringify(state.local)); }

  function mergedStack() {
    const map = new Map();
    for (const s of state.repoStack) map.set(s.id, { ...s, _origin: "repo" });
    for (const [id, s] of Object.entries(state.local.items)) map.set(id, { ...(map.get(id) || {}), ...s, id, _origin: map.has(id) ? "edited" : "local" });
    for (const id of state.local.removed) map.delete(id);
    return [...map.values()];
  }
  const stackIds = () => new Map(mergedStack().map((s) => [s.id, s]));

  // ---------- utils ----------
  function toast(msg) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 1600);
  }
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function isoWeek(dateStr) {
    const d = new Date(dateStr + "T00:00:00Z");
    const day = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - day + 3);
    const y = d.getUTCFullYear();
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const w = 1 + Math.round(((d - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
    return `${y}-W${String(w).padStart(2, "0")}`;
  }
  const today = () => new Date().toISOString().slice(0, 10);
  const srcLabel = (id) => (state.catalog.sources.find((s) => s.id === id) || {}).label || id;
  const srcKind = (id) => (state.catalog.sources.find((s) => s.id === id) || {}).kind || "";

  // ---------- tiny markdown ----------
  function inline(s) {
    s = esc(s);
    s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[\s·(])_([^_]+)_(?=[\s,.)]|$)/g, "$1<em>$2</em>");
    return s;
  }
  function md(text) {
    const out = []; let list = null; let table = null;
    const close = () => {
      if (list) { out.push(`</${list}>`); list = null; }
      if (table) { out.push("</table>"); table = null; }
    };
    for (const raw of text.split("\n")) {
      const line = raw.replace(/\s+$/, "");
      let m;
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
      else if ((m = line.match(/^(\s*)(\d+)\.\s+(.*)/)) || (m = line.match(/^(\s*)([-*])\s+(.*)/))) {
        const tag = /\d/.test(m[2]) ? "ol" : "ul";
        if (table) close();
        if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
        const pad = m[1].length ? ' style="margin-left:18px;list-style:circle"' : "";
        out.push(`<li${pad}>${inline(m[3])}</li>`);
      } else if (line.startsWith("|")) {
        if (list) close();
        const cells = line.slice(1, -1).split("|").map((c) => c.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
        if (!table) { out.push("<table>"); table = "th"; out.push("<tr>" + cells.map((c) => `<th>${inline(c)}</th>`).join("") + "</tr>"); table = "td"; }
        else out.push("<tr>" + cells.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>");
      } else if (!line.trim()) { close(); }
      else { close(); out.push(`<p>${inline(line)}</p>`); }
    }
    close();
    return out.join("\n");
  }

  // ---------- 내 스택 ----------
  // 내 스택의 설치 명령어를 한 번에 복사 (안씀 제외)
  function copyStackCmds() {
    const lines = mergedStack().filter((x) => x.status !== "dropped").map((x) => state.byId.get(x.id)).filter(Boolean).map(installCmd).filter(Boolean);
    if (!lines.length) { toast("복사할 스킬이 없어요"); return; }
    navigator.clipboard?.writeText(lines.join("\n")).then(() => toast(`설치 명령어 ${lines.length}개 복사됨`));
  }
  function renderStack() {
    const q = $("#stack-q").value.trim().toLowerCase();
    const all = mergedStack();
    const items = all
      .filter((s) => state.stackFilter === "all" || s.status === state.stackFilter)
      .filter((s) => !q || JSON.stringify(s).toLowerCase().includes(q))
      .sort((a, b) => ["using", "interested", "dropped"].indexOf(a.status) - ["using", "interested", "dropped"].indexOf(b.status) || String(a.id).localeCompare(b.id));
    const counts = { using: 0, interested: 0, dropped: 0 };
    all.forEach((s) => (counts[s.status] = (counts[s.status] || 0) + 1));
    const localN = Object.keys(state.local.items).length + state.local.removed.length;
    $("#stack-hint").innerHTML = `총 ${all.length}개 · 사용중 ${counts.using} · 관심 ${counts.interested} · 안씀 ${counts.dropped}` +
      (localN ? ` · <strong>브라우저에만 있는 수정 ${localN}건</strong> (YAML 내보내기 → <code>personal/my-stack.yaml</code>에 붙여넣으면 영구 저장)` : "");

    if (all.length && !renderStack._guided) { $("#stack-guide").open = false; }
    renderStack._guided = true;
    const box = $("#stack-list");
    if (!items.length) {
      box.innerHTML = `<div class="empty">${all.length ? "조건에 맞는 스킬이 없어요." : `아직 담은 스킬이 없어요.<br><br><button class="primary" data-goto="catalog">카탈로그에서 스킬 고르기 →</button>`}</div>`;
      return;
    }
    const recent = recentChangeIds();
    box.innerHTML = items.map((s) => {
      const c = state.byId.get(s.id);
      const name = s.name || c?.name || s.id;
      const desc = s.description || c?.description || "";
      const url = s.url || c?.url;
      const src = s.custom ? "custom" : s.id.split("/")[0];
      const chg = recent.get(s.id);
      const cc = catInfo(c?.cat || "etc");
      const ko = s.ko || c?.ko;
      // 카탈로그에 있는 스킬이면 카드를 눌러 사용법(상세)을 볼 수 있게
      return `<article class="card${c ? " clickable" : ""}" data-id="${esc(s.id)}"${c ? ` data-open="${esc(s.id)}" tabindex="0" title="눌러서 사용법 보기"` : ""} style="--c:${esc(cc.color)}">
        <h3>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name)}
          <span class="badge b-${esc(s.status)}">${STATUS[s.status] || esc(s.status)}</span>
          ${instBadge(c)}
          ${chg ? `<span class="badge b-changed" title="${esc(chg.date)}">${chg.kind === "removed" ? "원본 삭제됨" : "이번 주 변경"}</span>` : ""}
          ${!c && !s.custom && state.catalog.skills.length ? `<span class="badge b-dropped" title="카탈로그에서 찾을 수 없음">?</span>` : ""}
        </h3>
        <div class="row">${c ? catBadge(c.cat) : ""}<span class="tag">${esc(s.custom ? "직접 추가" : srcLabel(src))}</span>${(s.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>
        ${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}
        ${ko ? `<p class="desc">${esc(ko)}</p>` : desc ? `<p class="desc">${esc(desc.length > 180 ? desc.slice(0, 179) + "…" : desc)}</p>` : ""}
        ${(s.prompts || []).filter(Boolean).map((p) => `<div class="prompt" title="내가 저장한 프롬프트"><span>${esc(p)}</span><button data-copy="${esc(p)}">복사</button></div>`).join("")}
        ${heardHtml(s)}
        <div class="actions">${c ? `<button data-open-btn="${esc(s.id)}" class="ghost">사용법 보기</button>` : ""}<button data-edit="${esc(s.id)}">편집</button></div>
      </article>`;
    }).join("");
  }
  function heardHtml(s) {
    const fromMentions = state.mentions.filter((m) => (m.skills || []).includes(s.id));
    const parts = fromMentions.map((m) => `${esc(m.channel)} · ${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.source)}</a>` : esc(m.source)}`);
    if (s.heard_from_text) parts.push(esc(s.heard_from_text));
    return parts.length ? `<div class="tag">📍 들은 곳: ${parts.join(" / ")}</div>` : "";
  }

  // ---------- 편집 ----------
  function openEdit(id, preset) {
    const cur = mergedStack().find((s) => s.id === id) || preset;
    const c = state.byId.get(id);
    const f = $("#edit-form");
    $("#edit-title").textContent = cur?.name || c?.name || id;
    f.status.value = cur?.status || "interested";
    f.tags.value = (cur?.tags || []).join(", ");
    f.note.value = cur?.note || "";
    f.prompts.value = (cur?.prompts || []).join("\n");
    f.heard.value = cur?.heard_from_text || "";
    $("#edit-remove").hidden = !mergedStack().some((s) => s.id === id);
    const dlg = $("#edit-dlg");
    dlg.returnValue = "";
    dlg.onclose = () => {
      if (dlg.returnValue === "save") {
        const base = mergedStack().find((s) => s.id === id) || preset || { id };
        const { _origin, ...rest } = base;
        state.local.items[id] = {
          ...rest, id,
          status: f.status.value,
          tags: f.tags.value.split(",").map((t) => t.trim()).filter(Boolean),
          note: f.note.value.trim(),
          prompts: f.prompts.value.split("\n").map((t) => t.trim()).filter(Boolean),
          heard_from_text: f.heard.value.trim() || undefined,
          added: rest.added || today(),
        };
        state.local.removed = state.local.removed.filter((x) => x !== id);
        saveLocal(); toast("저장했어요 (이 브라우저)");
      } else if (dlg.returnValue === "remove") {
        delete state.local.items[id];
        if (state.repoStack.some((s) => s.id === id)) state.local.removed.push(id);
        saveLocal(); toast("스택에서 뺐어요");
      }
      renderStack(); renderCatalog(); renderWeekMine();
    };
    dlg.showModal();
  }

  // ---------- 내보내기 / 불러오기 ----------
  function yamlStr(v) {
    const s = String(v ?? "");
    return /^[\w\-./가-힣 ]*$/.test(s) && !/^\s|\s$|^(true|false|null|yes|no|\d.*)$/i.test(s) && s !== "" ? s : JSON.stringify(s);
  }
  function toYaml(list) {
    const lines = ["# Skill Board 에서 내보냄 — personal/my-stack.yaml 에 그대로 붙여넣으세요", "skills:"];
    for (const s of list) {
      lines.push(`  - id: ${yamlStr(s.id)}`);
      if (s.custom) { lines.push("    custom: true"); lines.push(`    name: ${yamlStr(s.name)}`); if (s.description) lines.push(`    description: ${yamlStr(s.description)}`); }
      lines.push(`    status: ${s.status}`);
      lines.push(`    tags: [${(s.tags || []).map(yamlStr).join(", ")}]`);
      if (s.note) lines.push(`    note: ${yamlStr(s.note)}`);
      if ((s.prompts || []).length) { lines.push("    prompts:"); s.prompts.forEach((p) => lines.push(`      - ${JSON.stringify(p)}`)); }
      else lines.push("    prompts: []");
      if (s.heard_from_text) lines.push(`    heard_from_text: ${yamlStr(s.heard_from_text)}`);
      if (s.added) lines.push(`    added: ${s.added}`);
      lines.push("");
    }
    return lines.join("\n");
  }
  const cleanList = () => mergedStack().map(({ _origin, ...s }) => s);

  // ---------- 카탈로그 ----------
  function baselineDate() {
    let min = null;
    for (const s of state.catalog.skills) if (!min || s.first_seen < min) min = s.first_seen;
    return min;
  }
  const fmtN = (n) => n == null ? "" : n >= 1e8 ? +(n / 1e8).toFixed(1) + "억" : n >= 1e4 ? +(n / 1e4).toFixed(n >= 1e5 ? 0 : 1) + "만" : n.toLocaleString();
  const SEC_URL = (s) => `https://skills.sh/${srcInfo(s.source).repo || ""}/${encodeURIComponent(s.name)}`;
  const secBadge = (s) => !s || !s.sec ? "" : s.sec === "risk"
    ? `<a class="badge b-risk" href="${esc(SEC_URL(s))}" target="_blank" rel="noopener" title="skills.sh 보안 검사(Gen·Socket·Snyk)에서 위험 판정. 설치 전에 내용을 꼭 확인하세요">⚠ 보안 경고</a>`
    : `<a class="badge b-warn" href="${esc(SEC_URL(s))}" target="_blank" rel="noopener" title="skills.sh 보안 검사에서 주의 판정 (외부 명령 실행·네트워크 접근 등). 내용을 확인하고 쓰세요">보안 주의</a>`;
  const instBadge = (s) => !s ? "" : s.installs != null
    ? `<span class="inst" title="skills.sh 누적 설치 ${s.installs.toLocaleString()}회${s.installs_delta ? ` · 지난 수집 대비 +${s.installs_delta.toLocaleString()}` : ""}">설치 ${fmtN(s.installs)}${s.installs_delta > 0 ? ` <b class="up">+${fmtN(s.installs_delta)}</b>` : ""}</span>`
    : `<span class="inst none" title="skills.sh에 이 스킬의 설치 집계가 없어요 (npx skills 로 설치된 기록이 없거나 skills.sh 목록에 아직 안 올라온 스킬)">설치 집계 없음</span>`;
  const catInfo = (id) => (state.catalog.categories || []).find((c) => c.id === id) || { id: "etc", label: "기타", emoji: "✨", color: "#94a3b8" };
  function catBadge(id) {
    const c = catInfo(id);
    return `<span class="cat-badge" style="--c:${esc(c.color)}">${esc(c.emoji)} ${esc(c.label)}</span>`;
  }
  // ---------- 추천 점수 (설치 수 · 공식 여부 · 저장소 인기/관리 상태) ----------
  const DAY = 864e5;
  function srcInfo(id) { return state.srcMap.get(id) || {}; }
  function srcAlive(id) {
    const src = srcInfo(id), hl = state.health.get(src.repo);
    if (hl && hl.status !== "ok") return false;
    if (src.pushed_at && (Date.now() - Date.parse(src.pushed_at)) / DAY > 180) return false;
    return true;
  }
  function quality(s) {
    if (s._q != null) return s._q;
    const src = srcInfo(s.source);
    let q = s.installs ? Math.log10(s.installs + 1) : 0;
    if (src.kind === "official") q += 1.5;
    if (src.stars) q += Math.log10(src.stars + 1) * 0.3;
    const days = src.pushed_at ? (Date.now() - Date.parse(src.pushed_at)) / DAY : 999;
    if (days <= 30) q += 0.5; else if (days > 180) q -= 1;
    if (!srcAlive(s.source)) q -= 1.5;
    if (s.ko) q += 0.3;
    return (s._q = q);
  }
  // 같은 스킬이 여러 저장소에 복사돼 있으면 점수가 가장 높은 것 하나만 보여준다.
  // 같은 스킬로 보는 기준: ① 이름이 같음 (하이픈·대소문자 차이 무시: huggingface-papers = hugging-face-papers)
  //                       ② 이름은 달라도 설명이 똑같음 (vercel-deploy = deploy-to-vercel)
  const nameKey = (s) => s.name.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");
  const descKey = (s) => {
    const d = (s.description || "").toLowerCase().replace(/[^a-z0-9가-힣]+/g, " ").trim();
    return d.length >= 40 ? d.slice(0, 200) : null; // 너무 짧은 설명은 우연히 같을 수 있어 기준에서 뺀다
  };
  function dedupe(list) {
    const seenN = new Set(), seenD = new Set(), keep = new Set();
    for (const s of [...list].sort((a, b) => quality(b) - quality(a))) {
      const n = nameKey(s), d = descKey(s);
      if (seenN.has(n) || (d && seenD.has(d))) continue;
      seenN.add(n); if (d) seenD.add(d); keep.add(s);
    }
    return list.filter((s) => keep.has(s));
  }

  // 검색 동의어: 한글 ↔ 영어, 도구 이름. 단어 하나가 이 중 무엇이든 맞으면 일치로 본다.
  const SYN_GROUPS = [
    ["다이어그램", "도식", "도표", "diagram", "diagramming", "mermaid", "머메이드", "excalidraw", "drawio", "draw.io", "plantuml", "flowchart", "uml", "graphviz", "whiteboard", "schematic", "infographic"],
    ["아키텍처", "구조도", "설계도", "architecture", "c4", "system design", "blueprint", "infrastructure"],
    ["그림", "그리기", "그려", "draw", "drawing", "diagram", "illustration", "image", "svg", "sketch", "isometric"],
    ["순서도", "플로우차트", "흐름도", "flowchart", "flow chart", "flow diagram", "swimlane"],
    ["시각화", "차트", "그래프", "visualization", "visualize", "chart", "graph", "plot", "dashboard", "infographic"],
    ["인포그래픽", "infographic", "card", "poster"],
    ["화이트보드", "whiteboard", "excalidraw", "tldraw", "canvas"],
    ["이미지", "사진", "image", "photo", "picture", "png"],
    ["영상", "동영상", "비디오", "video", "remotion", "animation", "movie"],
    ["애니메이션", "animation", "animate", "motion", "gsap", "lottie"],
    ["디자인", "design", "ui", "ux", "figma", "피그마"],
    ["문서", "document", "doc", "docs", "docx", "word", "markdown", "readme"],
    ["엑셀", "스프레드시트", "excel", "xlsx", "spreadsheet", "sheet", "csv"],
    ["슬라이드", "발표", "ppt", "피피티", "pptx", "slide", "presentation", "deck", "keynote"],
    ["pdf", "피디에프"],
    ["데이터", "data", "dataset", "etl", "pipeline"],
    ["데이터베이스", "디비", "db", "database", "sql", "postgres", "mysql", "sqlite"],
    ["분석", "analysis", "analytics", "analyze", "insight", "statistics", "통계"],
    ["프론트", "프론트엔드", "frontend", "react", "vue", "next", "css", "html", "ui"],
    ["백엔드", "서버", "backend", "server", "api", "fastapi", "node", "django"],
    ["배포", "deploy", "deployment", "release", "vercel", "docker", "kubernetes", "ci/cd", "ci"],
    ["테스트", "test", "testing", "qa", "e2e", "playwright", "jest", "pytest"],
    ["보안", "security", "vulnerability", "audit", "pentest", "secure"],
    ["리뷰", "코드리뷰", "review", "code review", "pr"],
    ["리팩터", "리팩토링", "refactor", "refactoring", "clean code"],
    ["디버그", "디버깅", "버그", "debug", "debugging", "bug", "fix"],
    ["검색", "search", "research", "리서치", "조사"],
    ["크롤링", "스크래핑", "crawl", "scrape", "scraping", "crawler"],
    ["번역", "translate", "translation", "i18n", "localization"],
    ["요약", "summary", "summarize", "summarise"],
    ["글쓰기", "작성", "writing", "write", "copywriting", "blog", "블로그"],
    ["마케팅", "marketing", "seo", "광고", "ads", "campaign"],
    ["이메일", "메일", "email", "gmail", "mail"],
    ["노션", "notion"], ["슬랙", "slack"], ["깃허브", "깃헙", "github", "git"], ["구글", "google"],
    ["일정", "캘린더", "calendar", "schedule"],
    ["회의", "미팅", "meeting", "회의록", "minutes"],
    ["재무", "금융", "회계", "finance", "financial", "accounting", "invoice"],
    ["법률", "계약", "legal", "contract", "law"],
    ["의료", "헬스", "건강", "health", "healthcare", "medical", "clinical"],
    ["게임", "game", "unity", "godot", "3d", "three.js"],
    ["모바일", "앱", "mobile", "ios", "android", "flutter", "react native", "swift"],
    ["자동화", "automation", "automate", "workflow", "n8n"],
    ["에이전트", "agent", "subagent", "multi-agent"],
    ["프롬프트", "prompt", "prompting"],
    ["클라우드", "cloud", "aws", "azure", "gcp"],
    ["음성", "오디오", "음악", "audio", "voice", "speech", "tts", "music"],
    ["한국", "한국어", "korea", "korean", "kakao", "카카오", "naver", "네이버"],
    ["결제", "payment", "payments", "stripe", "billing", "checkout", "subscription", "구독"],
    ["로그인", "인증", "auth", "authentication", "login", "oauth", "sso"],
    ["보내기", "발송", "전송", "send"],
    ["변환", "바꾸기", "convert", "conversion", "export", "import"],
    ["챗봇", "chatbot", "chat bot", "assistant"],
    ["주식", "투자", "stock", "stocks", "trading", "portfolio"],
    ["지도", "map", "maps", "geo", "gis", "location"],
    ["논문", "연구", "paper", "research", "arxiv", "academic", "scientific"],
    ["채용", "이력서", "resume", "cv", "hiring", "recruit", "interview"],
    ["웹사이트", "홈페이지", "랜딩", "website", "landing page", "site"],
    ["성능", "최적화", "performance", "optimize", "optimization", "speed"],
    ["로그", "모니터링", "log", "logs", "monitoring", "observability"],
    ["벡터", "임베딩", "rag", "vector", "embedding", "retrieval"],
    ["파인튜닝", "학습", "fine-tune", "fine-tuning", "training", "train"],
    ["스케치", "손그림", "와이어프레임", "목업", "시안", "sketch", "wireframe", "mockup", "mock-up", "hand-drawn", "napkin"],
    ["스크린샷", "캡처", "화면캡처", "screenshot", "screen capture", "capture"],
    ["프로토타입", "prototype", "prototyping"],
    ["화면", "screen", "ui", "page", "view", "interface"],
    ["구현", "implement", "implementation", "build"],
    ["모션그래픽", "모션", "motion graphics", "motion graphic", "motion design", "explainer", "익스플레이너", "hyperframes", "remotion", "manim"],
    ["숏츠", "쇼츠", "숏폼", "릴스", "틱톡", "shorts", "short-form", "short form", "reels", "tiktok", "vertical video"],
  ];
  // 목적 검색: 검색어에 두 묶음의 말이 함께 있으면, 그 목적에 맞는 스킬을 찾는 말을 보너스로 더한다.
  // 예) "그림 보고 UI 개발" = (그림/스케치/스크린샷…) + (UI/화면/코드/개발…) → 디자인·스크린샷을 코드로 만드는 스킬
  const INTENTS = [
    {
      when: [["그림", "스케치", "손그림", "이미지", "사진", "스크린샷", "캡처", "목업", "와이어프레임", "시안", "피그마", "figma", "디자인", "design", "sketch", "image", "screenshot", "mockup", "wireframe", "drawing"],
             ["ui", "화면", "페이지", "앱", "웹", "코드", "개발", "구현", "프론트", "code", "html", "react", "frontend", "page", "app"]],
      add: ["screenshot", "mockup", "wireframe", "sketch", "design image", "implement design", "design to code", "figma", "스크린샷", "목업", "와이어프레임", "피그마 디자인"],
      // 보너스는 '실제로 화면/코드를 만드는' 스킬에만 준다 (스크린샷 캡처·영상 타이틀 등 제외)
      need: ["implement", "implementing", "production code", "into code", "to code", "matching ui", "구현", "코드로", "실제 ui"],
    },
  ];
  // 검색어에서 빼는 말 (기능을 가리키지 않는 한국어 동사·조사)
  const STOP = new Set(["만들기", "만들어", "만들어줘", "만드는", "해줘", "하기", "하는", "하고", "스킬", "좀", "생성", "작성", "도와줘", "쓰는", "관련", "위한", "용", "에서", "으로", "를", "을",
    "보고", "보면서", "보고서를", "뭔가", "이런", "그런", "같은", "형태", "형태로", "기능", "찾고", "싶은", "싶어", "있나", "있어", "주는", "해주는", "걸", "그걸", "이걸", "로", "가", "이", "는", "은", "the", "a", "to", "for"]);
  const SYN = new Map();
  for (const g of SYN_GROUPS) for (const w of g) SYN.set(w, [...new Set([...(SYN.get(w) || []), ...g])]);
  function expand(t) {
    const out = new Set([t]);
    for (const [k, v] of SYN) if (k === t || (t.length >= 2 && /[가-힣]/.test(t) && (k.startsWith(t) || t.startsWith(k) && k.length >= 2))) v.forEach((x) => out.add(x));
    return [...out];
  }
  let hayCache = new WeakMap();
  // 검색을 시작하면 한글 상세 설명 전체를 한 번 불러와 검색 대상에 포함
  async function loadAllDetails() {
    if (state.detailLoading) return;
    state.detailLoading = true;
    const ids = [...new Set(state.catalog.skills.map((s) => s.source))];
    const parts = await Promise.all(ids.map((id) => loadDetail(id)));
    state.detailAll = Object.assign({}, ...parts);
    hayCache = new WeakMap();
    renderCatalog();
  }
  // 오타 허용: 영어 단어 하나 차이(편집거리 1)까지 이름 단어와 매치
  function near(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
    }
    return diff + (a.length - i) + (b.length - j) <= 1;
  }
  function hay(s) {
    let h = hayCache.get(s);
    if (!h) {
      h = {
        name: s.name.toLowerCase().replace(/[-_]/g, " "),
        ko: ((s.ko || "") + " " + catInfo(s.cat).label + " " + (state.detailAll?.[s.id] ? Object.values(state.detailAll[s.id]).join(" ") : "")).toLowerCase(),
        desc: (s.description || "").toLowerCase(),
      };
      hayCache.set(s, h);
    }
    return h;
  }
  // 영어 단어는 단어 단위로만 매치 (excel ≠ excellence, pr ≠ project). 복수형·-ing 등은 허용
  const reCache = new Map();
  function has(text, a) {
    if (!/^[a-z0-9.+#/ -]+$/.test(a)) return text.includes(a);
    let re = reCache.get(a);
    if (!re) { re = new RegExp(`(^|[^a-z0-9])${a.replace(/[.+#/]/g, "\\$&")}(s|es|d|ed|ing)?([^a-z0-9]|$)`); reCache.set(a, re); }
    return re.test(text);
  }
  function termScore(h, alts) {
    let best = 0;
    for (const a of alts) {
      if (has(h.name, a)) best = Math.max(best, a === alts[0] ? 8 : 6);
      else if (has(h.ko, a)) best = Math.max(best, 3);
      else if (has(h.desc, a)) best = Math.max(best, 2);
    }
    const t = alts[0];
    if (!best && t.length >= 4 && /^[a-z]+$/.test(t) && h.name.split(" ").some((w) => near(t, w))) best = 4;
    return best;
  }
  // ---------- 의미 검색 (하고 싶은 일을 문장으로 써도 찾기) ----------
  // 다국어 임베딩 모델을 브라우저에서 돌려 검색어를 벡터로 바꾸고, 미리 계산한 스킬 벡터(data/embed/)와 비교한다.
  // API 키 없음. 모델(약 120MB)은 처음 검색할 때만 받고 이후 브라우저에 저장된다. 실패하면 키워드 검색만 쓴다.
  // 모델·설정은 scripts/embed/common.mjs 와 같아야 한다.
  const SEM_LIB = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";
  const SEM_MODEL = "Xenova/multilingual-e5-small", SEM_DTYPE = "q8";
  const sem = { status: "idle", pct: 0, vecs: null, dim: 384, idx: null, ext: null, cache: new Map(), cur: null, timer: 0 };
  function semStatus() {
    const el = $("#sem-status"); if (!el) return;
    const t = { idle: "", loading: `🧠 의미 검색 준비 중${sem.pct ? ` ${sem.pct}%` : ""} (처음 한 번만)`, ready: "🧠 의미 검색 켜짐", off: "", error: "의미 검색을 못 불러와서 키워드로만 찾아요" }[sem.status];
    el.textContent = t; el.hidden = !t;
  }
  async function semLoad() {
    if (sem.status !== "idle") return;
    sem.status = "loading"; semStatus();
    try {
      const [{ pipeline, env }, meta, buf] = await Promise.all([
        import(SEM_LIB),
        fromData("data/embed/meta.json").then((r) => r.body),
        (async () => { for (const b of dataBases) { try { const r = await fetch(b + "data/embed/vectors.bin"); if (r.ok) return await r.arrayBuffer(); } catch {} } throw new Error("vectors"); })(),
      ]);
      if (meta.model !== SEM_MODEL) throw new Error("model mismatch");
      env.allowLocalModels = false;
      const files = new Map();
      sem.ext = await pipeline("feature-extraction", SEM_MODEL, {
        dtype: SEM_DTYPE,
        progress_callback: (p) => {
          if (p.status === "progress" && p.total) {
            files.set(p.file, [p.loaded, p.total]);
            let a = 0, b = 0; for (const [x, y] of files.values()) { a += x; b += y; }
            const pct = Math.floor((a / b) * 100);
            if (pct !== sem.pct) { sem.pct = pct; semStatus(); }
          }
        },
      });
      sem.dim = meta.dim; sem.vecs = new Int8Array(buf); sem.scale = meta.scale || 127;
      sem.idx = new Map(meta.ids.map((id, i) => [id, i]));
      sem.status = "ready"; semStatus();
      semQuery();
    } catch (e) {
      console.warn("semantic search unavailable", e);
      sem.status = "error"; semStatus();
    }
  }
  // 검색어가 바뀌면 잠깐 기다렸다가 벡터 계산 → 다시 그리기
  function semQuery() {
    clearTimeout(sem.timer);
    const q = $("#cat-q").value.trim();
    if (!q) { sem.cur = null; return; }
    if (sem.status === "idle" && !(navigator.connection && navigator.connection.saveData)) semLoad();
    if (sem.status !== "ready") return;
    if (sem.cache.has(q)) { if (sem.cur?.q !== q) sem.cur = { q, v: sem.cache.get(q) }; return; }
    sem.timer = setTimeout(async () => {
      const out = await sem.ext("query: " + q, { pooling: "mean", normalize: true });
      const v = out.data;
      sem.cache.set(q, v);
      if ($("#cat-q").value.trim() === q) { sem.cur = { q, v }; renderCatalog(); }
    }, 200);
  }
  function semScore(s) {
    const i = sem.idx.get(s.id); if (i == null) return 0;
    const c = sem.cur;
    if (!c.sc) c.sc = new Float32Array(sem.idx.size).fill(NaN);
    if (Number.isNaN(c.sc[i])) {
      const v = c.v, V = sem.vecs, d = sem.dim, o = i * d;
      let dot = 0; for (let k = 0; k < d; k++) dot += v[k] * V[o + k];
      c.sc[i] = dot / sem.scale;
    }
    return c.sc[i];
  }
  // 키워드 순위와 의미 순위를 합친다 (순위 기반 결합). 의미 쪽은 1등과 차이가 작은 것만 후보로 삼는다.
  const SEM_GAP = 0.06, SEM_MAX = 150, SEM_W = 1.0;
  function fuse(base, kw, qText, nTerms = 1) {
    if (!sem.cur || sem.cur.q !== qText) return null;
    const semList = base.map((s) => [s, semScore(s)]).sort((a, b) => b[1] - a[1]);
    const top = semList.length ? semList[0][1] : 0;
    const semRank = new Map();
    semList.slice(0, SEM_MAX).forEach(([s, sc], r) => { if (sc >= top - SEM_GAP) semRank.set(s, r); });
    const semW = Math.min(2, SEM_W + 0 * Math.max(0, nTerms - 2));
    const kwSorted = [...kw].sort((a, b) => b._score * (b._cov ?? 1) - a._score * (a._cov ?? 1));
    const kwRank = new Map(kwSorted.map((s, r) => [s, r]));
    const out = new Set([...kwRank.keys(), ...semRank.keys()]);
    for (const s of out) {
      // 일부 단어만 맞은 키워드 결과는 맞은 비율만큼만 반영. 문장이 길수록 의미 쪽 비중을 높인다.
      const a = kwRank.has(s) ? (s._cov ?? 1) / (1 + kwRank.get(s) / 15) : 0;
      const b = semRank.has(s) ? semW / (1 + semRank.get(s) / 15) : 0;
      s._score = 12 * (a + b);
    }
    return [...out];
  }
  function catalogFiltered(ignoreCat = false) {
    const q = $("#cat-q").value.trim().toLowerCase();
    const src = $("#cat-source").value, kind = $("#cat-kind").value;
    const words = q.replace(/[-_]/g, " ").split(/\s+/).filter(Boolean);
    const kept = words.filter((w) => !STOP.has(w));
    const terms = (kept.length ? kept : words).map(expand);
    const minInst = +$("#cat-min").value || 0, alive = $("#cat-alive").checked, safe = $("#cat-safe").checked;
    let base = state.catalog.skills.filter((s) =>
      (!src || s.source === src) && (!kind || srcKind(s.source) === kind) &&
      (ignoreCat || !state.catSel || s.cat === state.catSel) &&
      (!minInst || (s.installs || 0) >= minInst) && (!alive || srcAlive(s.source)) && (!safe || s.sec !== "risk"));
    if ($("#cat-dedup").checked) base = dedupe(base);
    if (q && !state.detailAll) loadAllDetails();
    state.partial = false;
    if (!terms.length) { base.forEach((s) => (s._score = 0)); return base; }
    // 목적 보너스: 검색어가 INTENTS 의 묶음을 모두 건드리면 그 목적의 말을 추가 점수로 쓴다
    const qset = new Set(words);
    const bonus = INTENTS.filter((it) => it.when.every((g) => g.some((w) => qset.has(w) || words.some((x) => /[가-힣]/.test(x) && x.startsWith(w)))))
      .map((it) => ({ add: it.add.map((w) => [w]), need: it.need.map((w) => [w]) }));
    // need 은 한 줄 한글 요약(+영어 설명)에서만 확인한다: 상세 설명까지 보면 너무 많이 걸린다
    const bonusScore = (s, h) => {
      const brief = { name: "", ko: (s.ko || "").toLowerCase(), desc: h.desc };
      return Math.max(0, ...bonus.map((it) =>
        it.need.some((alts) => termScore(brief, alts) > 0) ? Math.max(0, ...it.add.map((alts) => termScore(h, alts))) : 0));
    };
    const sc0 = base.map((s) => terms.map((alts) => termScore(hay(s), alts)));
    // 흔한 말(ui, 개발 등)보다 드문 말(와이어프레임, 스크린샷 등)이 순위를 더 좌우하도록 가중치(IDF)
    const N = base.length || 1;
    const w = terms.map((_, i) => Math.log(1 + N / (1 + sc0.reduce((n, r) => n + (r[i] > 0 ? 1 : 0), 0))));
    const scored = [];
    base.forEach((s, k) => {
      const sc = sc0[k];
      const h = hay(s);
      const b = bonus.length ? bonusScore(s, h) : 0;
      s._score = sc.reduce((a, x, i) => a + x * w[i], 0) / Math.max(1, Math.max(...w)) + b * 2;
      s._all = sc.every((x) => x > 0) || (b > 0 && sc.some((x) => x > 0));
      s._cov = s._all ? 1 : sc.filter((x) => x > 0).length / sc.length; // 검색어 단어 중 맞은 비율
      if (s._score > 0) scored.push(s);
    });
    const all = scored.filter((s) => s._all);
    let kw = all;
    if (!all.length && terms.length > 1) { kw = scored; state.partial = true; } // 모든 단어를 만족하는 게 없으면 일부만 맞는 것이라도
    const fused = fuse(base, kw, $("#cat-q").value.trim(), terms.length);
    if (fused) { state.partial = false; state.semOn = true; return fused; }
    state.semOn = false;
    return kw;
  }
  function sortList(list) {
    const sort = $("#cat-sort").value;
    const cmp = {
      name: (a, b) => a.name.localeCompare(b.name),
      best: (a, b) => quality(b) - quality(a) || a.name.localeCompare(b.name),
      pop: (a, b) => (b.installs ?? -1) - (a.installs ?? -1) || a.name.localeCompare(b.name),
      recent: (a, b) => (b.last_changed || "").localeCompare(a.last_changed || "") || a.name.localeCompare(b.name),
    }[sort];
    const q = $("#cat-q").value.trim();
    if (!q) return list.sort(cmp);
    const rel = (a, b) => (b._score + 0.5 * quality(b)) - (a._score + 0.5 * quality(a)) || cmp(a, b);
    list.sort(rel);
    if (sort === "best") return list; // 검색 중 추천순 = 관련도 + 추천 점수
    // 다른 정렬을 고르면: 검색어와 충분히 관련 있는 결과만 그 기준으로 다시 줄 세우고, 나머지는 뒤에 관련도순으로
    const top = list.length ? list[0]._score : 0;
    const head = list.filter((s) => s._score >= top * 0.35), tail = list.filter((s) => s._score < top * 0.35);
    return head.sort(cmp).concat(tail);
  }
  const SORT_LABEL = { best: "추천순", pop: "설치 많은 순", recent: "최근 변경순", name: "이름순" };
  function skCard(s, inStack, base) {
    const c = catInfo(s.cat);
    const isNew = base && s.first_seen > base;
    const changed = !isNew && base && s.last_changed > base;
    const mine = inStack.get(s.id);
    return `<article class="sk" data-open="${esc(s.id)}" tabindex="0" title="눌러서 자세히 보기" style="--c:${esc(c.color)}">
      <div class="top">${catBadge(s.cat)}${isNew ? '<span class="badge b-new">NEW</span>' : changed ? '<span class="badge b-changed">변경</span>' : ""}
        <span class="badge b-${esc(srcKind(s.source))}">${srcKind(s.source) === "official" ? "공식" : "커뮤니티"}</span>${instBadge(s)}${secBadge(s)}</div>
      <span class="nm">${esc(s.name)}</span>
      ${s.ko ? `<p class="ko">${esc(s.ko)}</p><p class="en">${esc(s.description)}</p>`
             : `<p class="ko en" style="-webkit-line-clamp:3">${esc(s.description)}</p>`}
      <div class="foot2"><span class="src">${esc(srcLabel(s.source))} · <u>자세히</u></span>
        ${mine ? `<button data-edit="${esc(s.id)}" class="instack">✓ ${STATUS[mine.status]}</button>` : `<button data-add="${esc(s.id)}">+ 내 스택</button>`}</div>
    </article>`;
  }
  function renderTiles() {
    const list = catalogFiltered(true);
    const counts = {};
    list.forEach((s) => (counts[s.cat] = (counts[s.cat] || 0) + 1));
    const tiles = [`<button class="tile${state.catSel ? "" : " on"}" data-cat="" style="--c:#1d1d1b"><span class="t-name">전체</span><span class="t-n">${list.length.toLocaleString()}개</span></button>`];
    for (const c of state.catalog.categories || []) {
      if (!counts[c.id]) continue;
      tiles.push(`<button class="tile${state.catSel === c.id ? " on" : ""}" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}">
        <span class="t-name">${esc(c.emoji)} ${esc(c.label)}</span><span class="t-n">${counts[c.id].toLocaleString()}개</span></button>`);
    }
    $("#cat-tiles").innerHTML = tiles.join("");
  }
  function renderCatalog() {
    renderTiles();
    const inStack = stackIds();
    const base = baselineDate();
    const list = sortList(catalogFiltered());
    const q = $("#cat-q").value.trim();
    $("#cat-count").textContent = `${list.length.toLocaleString()}개 스킬` + (state.catalog.date ? ` · ${state.catalog.date} 수집` : "") +
      (state.catSel ? ` · ${catInfo(state.catSel).label}` : "") +
      (q ? ($("#cat-sort").value === "best" ? (state.semOn ? " · 키워드+의미가 가까운 순" : " · 검색어와 관련 높은 순") : ` · 관련 결과를 ${SORT_LABEL[$("#cat-sort").value]}으로`)
          : (!state.catSel ? ` · 분야별 상위 6개를 ${SORT_LABEL[$("#cat-sort").value]}으로` : ` · ${SORT_LABEL[$("#cat-sort").value]}`)) + (state.partial ? " · 모든 단어가 맞는 스킬이 없어 일부만 맞는 결과를 보여줘요" : "");
    const box = $("#cat-list");
    if (!list.length) { box.innerHTML = `<div class="empty">검색 결과가 없어요.</div>`; return; }
    if (!state.catSel && !q) {
      // 카테고리별 묶음 보기
      const groups = new Map();
      for (const s of list) { if (!groups.has(s.cat)) groups.set(s.cat, []); groups.get(s.cat).push(s); }
      const order = (state.catalog.categories || []).map((c) => c.id);
      box.innerHTML = order.filter((id) => groups.has(id)).map((id) => {
        const c = catInfo(id), items = groups.get(id);
        return `<section class="group"><div class="group-h" style="--c:${esc(c.color)}"><h2>${esc(c.emoji)} ${esc(c.label)}</h2>
          <span class="n">${items.length.toLocaleString()}개</span><span class="spacer"></span>
          ${items.length > 6 ? `<button data-cat="${esc(id)}">모두 보기 →</button>` : ""}</div>
          <div class="skill-grid">${items.slice(0, 6).map((s) => skCard(s, inStack, base)).join("")}</div></section>`;
      }).join("");
      return;
    }
    const shown = list.slice(0, state.catLimit);
    box.innerHTML = `<div class="skill-grid">${shown.map((s) => skCard(s, inStack, base)).join("")}</div>` +
      (list.length > shown.length ? `<div class="more"><button id="cat-more">${(list.length - shown.length).toLocaleString()}개 더 보기</button></div>` : "");
  }


  // ---------- 스킬 상세 ----------
  const detailCache = new Map();
  async function loadDetail(source) {
    if (!detailCache.has(source)) {
      detailCache.set(source, fromData(`data/detail/${source}.json`).then((r) => r.body).catch(() => ({})));
    }
    return detailCache.get(source);
  }
  function installCmd(s) {
    const src = state.catalog.sources.find((x) => x.id === s.source);
    return src ? `npx skills add https://github.com/${src.repo} --skill ${s.name}` : "";
  }
  // 설치 방법 3가지: ① 명령어(Claude Code 등) ② 웹 Claude 채팅(부탁 문장) ③ ZIP 받아 업로드
  // 스킬 폴더 내용은 GitHub API로 확인한다 (로그인 없이 시간당 60회 제한 → 결과를 이 탭 동안 캐시)
  function ghParts(s) {
    const m = (s.url || "").match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/);
    return m ? { owner: m[1], repo: m[2], ref: m[3], path: m[4] } : null;
  }
  function skillMdUrl(s) { return s.url ? s.url.replace("/tree/", "/blob/") + "/SKILL.md" : ""; }
  const folderCache = new Map();
  // 폴더 안 모든 파일 목록 [{path, url}] (하위 폴더 포함). 실패하면 null
  function listSkillFiles(s) {
    if (folderCache.has(s.id)) return folderCache.get(s.id);
    const g = ghParts(s);
    const job = (async () => {
      if (!g) return null;
      const out = [];
      const walk = async (dir, depth) => {
        const r = await fetch(`https://api.github.com/repos/${g.owner}/${g.repo}/contents/${dir}?ref=${g.ref}`);
        if (!r.ok) throw new Error("github " + r.status);
        for (const f of await r.json()) {
          if (f.type === "file") out.push({ path: f.path.slice(g.path.length + 1), url: f.download_url, size: f.size });
          else if (f.type === "dir" && depth < 4) await walk(f.path, depth + 1);
        }
      };
      await walk(g.path, 0);
      return out;
    })().catch(() => null);
    folderCache.set(s.id, job);
    return job;
  }
  function installHtml(s, cmd, files) {
    const md = skillMdUrl(s);
    // 라이선스·README·숨김 파일은 스킬 동작과 무관하니 제외하고 센다
    const others = files ? files.filter((f) => f.path !== "SKILL.md" && !/(^|\/)(license|licence|readme|\.)[^/]*$/i.test(f.path)) : null;
    const ask = `이 스킬을 내 계정에 스킬로 추가해 줘: ${md}`;
    const tab = state.installTab || "code";
    const pane = {
      code: `<p>Claude Code · Codex · Cursor 같은 코딩 도구를 쓴다면 터미널에 붙여 넣으세요.</p>
        <div class="i-copy"><code>${esc(cmd)}</code><button data-copy="${esc(cmd)}" class="primary sm">복사</button></div>
        <p class="hint">설치 후에는 평소처럼 요청하면, 상황에 맞을 때 스킬이 자동으로 쓰여요.</p>`,
      chat: others === null && files === undefined ? `<p class="hint">스킬 폴더를 확인하는 중…</p>`
        : others && others.length ? `<p class="i-warn">⚠️ 이 스킬은 SKILL.md 말고도 파일이 ${others.length}개 더 있어요 (${esc(others.slice(0, 3).map((f) => f.path).join(", "))}${others.length > 3 ? " 등" : ""}).
            채팅으로 추가하면 SKILL.md만 저장돼서 이 파일들을 못 써요. <b>③ 파일 올리기</b>로 설치해 주세요.</p>`
        : `<p>claude.ai 채팅창에 아래 문장을 붙여 넣으면, Claude가 스킬 저장 카드를 보여줘요. <b>저장</b>을 누르면 끝.</p>
          <div class="i-copy"><span class="i-ask">${esc(ask)}</span><button data-copy="${esc(ask)}" class="primary sm">복사</button></div>
          ${others === null ? `<p class="hint">(폴더 내용을 확인하지 못했어요. 스크립트 등이 딸린 스킬이면 ③ 파일 올리기를 쓰세요.)</p>` : ""}`,
      zip: `<p>스킬 폴더를 ZIP으로 받아서 Claude 앱에 올리는 방법이에요. 파일이 여러 개인 스킬도 그대로 들어가요.</p>
        <ol class="i-steps"><li><button class="primary sm" data-zip="${esc(s.id)}">⬇ ${esc(s.name)}.zip 받기</button></li>
          <li>claude.ai → <b>설정 → 기능</b> → Skills에서 <b>스킬 업로드</b></li>
          <li>받은 ZIP 파일 선택 → 켜기</li></ol>`,
    }[tab];
    const g = ghParts(s);
    return `<section class="d-inst">
      <div class="i-head"><h4>설치</h4>
        <div class="i-tabs" role="tablist">
          <button data-itab="code" class="${tab === "code" ? "on" : ""}" title="Claude Code·Codex·Cursor 등">① 명령어</button>
          <button data-itab="chat" class="${tab === "chat" ? "on" : ""}" title="웹·앱 Claude">② 채팅으로 추가</button>
          <button data-itab="zip" class="${tab === "zip" ? "on" : ""}" title="ZIP 다운로드 후 업로드">③ 파일 올리기</button>
        </div></div>
      <div class="i-pane">${pane}</div>
      ${g ? `<details class="i-more"><summary>GitHub를 쓴다면: 저장소째 연결하기</summary>
        <p>Claude Code에서 <code>/plugin marketplace add ${esc(g.owner + "/" + g.repo)}</code> 로 저장소를 통째로 연결하면, 원본이 업데이트될 때 같이 받아요. (저장소가 플러그인 형식일 때만)</p>
      </details>` : ""}
    </section>`;
  }
  // ZIP 만들기: 파일을 raw 주소에서 받아 브라우저에서 묶는다 (fflate)
  async function downloadZip(id, btn) {
    const s = state.byId.get(id); if (!s) return;
    const old = btn.textContent; btn.disabled = true; btn.textContent = "파일 모으는 중…";
    try {
      const files = await listSkillFiles(s);
      if (!files || !files.length) throw new Error("list");
      const { zipSync } = await import(new URL("vendor/fflate.js", document.baseURI).href);
      const entries = {};
      await Promise.all(files.map(async (f) => {
        const r = await fetch(f.url); if (!r.ok) throw new Error("file");
        entries[`${s.name}/${f.path}`] = new Uint8Array(await r.arrayBuffer());
      }));
      const blob = new Blob([zipSync(entries)], { type: "application/zip" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `${s.name}.zip`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(`${s.name}.zip 받음 (파일 ${files.length}개)`);
    } catch (e) {
      console.warn(e);
      toast("ZIP을 만들지 못했어요. GitHub 원본에서 직접 받아 주세요.");
    } finally { btn.disabled = false; btn.textContent = old; }
  }
  async function openDetail(id) {
    const s = state.byId.get(id); if (!s) return;
    const dlg = $("#detail-dlg"), box = $("#detail-body");
    dlg.dataset.id = id;
    const c = catInfo(s.cat);
    const mine = stackIds().get(s.id);
    const cmd = installCmd(s);
    const render = (d) => {
      box.innerHTML = `
        <div class="d-top" style="--c:${esc(c.color)}">${catBadge(s.cat)}
          <span class="badge b-${esc(srcKind(s.source))}">${srcKind(s.source) === "official" ? "공식" : "커뮤니티"}</span>${instBadge(s)}${secBadge(s)}</div>
        <h3>${esc(s.name)}</h3>
        <p class="d-src">${esc(srcLabel(s.source))}</p>
        ${s.ko ? `<p class="d-ko">${esc(s.ko)}</p>` : ""}
        ${d ? `<dl class="d-sec">
            <dt>어떤 스킬?</dt><dd>${esc(d.what)}</dd>
            <dt>언제 쓰나요?</dt><dd>${esc(d.when)}</dd>
            <dt>어떻게 쓰나요?</dt><dd>${esc(d.how)}</dd>
            <dt>이렇게 말해보세요</dt><dd class="d-ex">“${esc(d.example)}” <button data-copy="${esc(d.example)}" class="ghost sm">복사</button></dd>
          </dl>`
          : d === null ? `<p class="hint">불러오는 중…</p>`
          : `<p class="hint">이 스킬의 한글 상세 설명은 아직 준비 중이에요. 아래 원문 설명을 참고하세요.</p>`}
        <details class="d-en"${d ? "" : " open"}><summary>원문 설명 (영어)</summary><p>${esc(s.description)}</p></details>
        ${installHtml(s, cmd, files)}
        <div class="dlg-actions">
          <a class="ghost btnlike" href="${esc(s.url)}" target="_blank" rel="noopener">GitHub 원본</a>
          ${s.skillsh_url ? `<a class="ghost btnlike" href="${esc(s.skillsh_url)}" target="_blank" rel="noopener">skills.sh</a>` : ""}
          <div class="spacer"></div>
          ${mine ? `<button data-edit="${esc(s.id)}" class="instack">✓ ${STATUS[mine.status]}</button>` : `<button data-add="${esc(s.id)}" class="primary">+ 내 스택</button>`}
          <button data-close="1" class="ghost">닫기</button>
        </div>`;
    };
    let files, det = null;
    render(det);
    if (!dlg.open) dlg.showModal();
    const fjob = listSkillFiles(s).then((f) => { files = f; if (dlg.dataset.id === id) render(det); });
    const all = await loadDetail(s.source);
    det = all[s.id] || undefined;
    if (dlg.dataset.id === id) render(det);
    await fjob;
  }

  // ---------- 이번 주 ----------
  function recentChangeIds() {
    const m = new Map();
    if (!state.history) return m;
    for (const c of state.history.sources || []) {
      for (const s of c.updated || []) m.set(s.id, { kind: "updated", date: state.history.date });
      for (const s of c.removed || []) m.set(s.id, { kind: "removed", date: state.history.date });
    }
    return m;
  }
  function renderWeekMine() {
    const box = $("#week-mine");
    const mine = stackIds();
    if (!state.history || !mine.size) { box.innerHTML = ""; return; }
    const hits = [];
    for (const c of state.history.sources || []) {
      for (const s of c.updated || []) if (mine.has(s.id)) hits.push(`✏️ <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a> 내용 변경${s.desc_changed ? " (설명도 바뀜)" : ""}`);
      for (const s of c.removed || []) if (mine.has(s.id)) hits.push(`🗑️ ${esc(s.name)} 원본에서 삭제됨`);
    }
    box.innerHTML = hits.length ? `<div class="mine-box"><h3>내가 담아둔 스킬 중 바뀐 것</h3><ul>${hits.map((h) => `<li>${h}</li>`).join("")}</ul></div>` : "";
  }
  function weekSection(key, title, sub, items, limit = 9) {
    if (!items.length) return "";
    const inStack = stackIds(), base = baselineDate();
    const open = state.weekOpen.has(key);
    const shown = open ? items : items.slice(0, limit);
    return `<section class="group"><div class="group-h" style="--c:#1d1d1b"><h2>${title}</h2><span class="n">${items.length.toLocaleString()}개${sub ? " · " + sub : ""}</span><span class="spacer"></span>
      ${items.length > limit ? `<button data-weekmore="${key}">${open ? "접기" : "모두 보기 →"}</button>` : ""}</div>
      <div class="skill-grid">${shown.map((s) => skCard(s, inStack, base)).join("")}</div></section>`;
  }
  async function renderWeek() {
    const h = state.history, box = $("#week-cards");
    if (!h) { box.innerHTML = `<p class="hint">이 주차 기록을 불러오지 못했어요.</p>`; return; }
    const srcs = h.sources || [];
    const pick = (arr) => arr.map((x) => state.byId.get(x.id)).filter(Boolean);
    const byPop = (a, b) => (srcKind(a.source) === "official" ? 0 : 1) - (srcKind(b.source) === "official" ? 0 : 1) || (b.installs ?? -1) - (a.installs ?? -1);
    const added = pick(srcs.filter((c) => !c.baseline).flatMap((c) => c.added || [])).sort(byPop);
    const descChanged = pick(srcs.flatMap((c) => (c.updated || []).filter((x) => x.desc_changed))).sort(byPop);
    const nUpd = srcs.reduce((n, c) => n + (c.updated || []).length, 0);
    const nRem = srcs.reduce((n, c) => n + (c.removed || []).length, 0);
    const rising = state.catalog.skills.filter((s) => (s.installs_delta || 0) > 0).sort((a, b) => b.installs_delta - a.installs_delta).slice(0, 9);
    const newSrc = srcs.filter((c) => c.baseline).length;
    let rep = null;
    try { rep = (await fromData("data/sources-report.json")).body; } catch { rep = null; }
    const stat = (n, label, color) => `<div class="stat" style="--c:${color}"><b>${Number(n).toLocaleString()}</b><span>${label}</span></div>`;
    let html = `<div class="stats">
      ${stat(added.length, "새로 생긴 스킬", "#16a34a")}
      ${stat(nUpd, "내용이 바뀐 스킬", "#2563eb")}
      ${stat(nRem, "삭제된 스킬", "#94a3b8")}
      ${stat(srcs.length, "모니터링 저장소" + (newSrc ? ` (새로 추가 ${newSrc})` : ""), "#e05d2b")}
    </div>`;
    html += weekSection("rising", "🔥 설치가 많이 늘어난 스킬", "skills.sh 지난 수집 대비", rising);
    html += weekSection("added", "🆕 새로 생긴 스킬", "공식 저장소 먼저", added);
    html += weekSection("desc", "✏️ 설명이 바뀐 스킬", "기능이 달라졌을 수 있어요", descChanged);
    if (rep) {
      const rows = [];
      (rep.auto_added || []).forEach((r) => rows.push(`<li>➕ <a href="https://github.com/${esc(r)}" target="_blank" rel="noopener">${esc(r)}</a> 모니터링에 새로 추가 (인기·관리 상태 기준 충족)</li>`));
      (rep.auto_dropped || []).forEach((r) => rows.push(`<li>➖ ${esc(r)} 모니터링에서 제외 (오래 업데이트 없음/보관됨)</li>`));
      (rep.health || []).filter((x) => x.status !== "ok").forEach((x) => rows.push(`<li>⚠️ <a href="https://github.com/${esc(x.repo)}" target="_blank" rel="noopener">${esc(x.repo)}</a> — ${esc(x.note)}</li>`));
      if (rows.length) html += `<section class="group"><div class="group-h" style="--c:#1d1d1b"><h2>🗂️ 저장소 변화</h2></div><ul class="plain">${rows.join("")}</ul></section>`;
    }
    if (!added.length && !descChanged.length && !rising.length) {
      html += `<div class="empty">이번 수집에서는 눈에 띄는 변경이 없었어요.${newSrc ? ` 새로 모니터링을 시작한 저장소 ${newSrc}곳은 다음 주부터 변경이 표시돼요.` : ""}</div>`;
    }
    box.innerHTML = html;
  }
  async function loadWeek(date) {
    try {
      state.history = (await fromData(`data/history/${date}.json`)).body;
    } catch { state.history = null; }
    state.weekOpen = new Set();
    renderWeekMine();
    renderWeek();
    const wk = isoWeek(date);
    const base = dataBases[0];
    $("#week-raw").href = base === "./" ? `digest/archive/${wk}.md` : `https://github.com/${CFG.upstream}/blob/${CFG.branch}/digest/archive/${wk}.md`;
    renderStack();
  }

  // ---------- 소스 ----------
  function renderSources() {
    const rows = state.catalog.sources.map((s) => `<tr>
      <td><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.repo)}</a><br><span class="tag">${esc(s.label)}</span></td>
      <td><span class="badge b-${esc(s.kind)}">${s.kind === "official" ? "공식" : "커뮤니티"}</span></td>
      <td class="num">${(s.skill_count ?? 0).toLocaleString()}${s.index === "summary" ? '<br><span class="tag">개수만 추적</span>' : ""}</td>
      <td class="num">${s.stars != null ? "⭐ " + s.stars.toLocaleString() : "–"}</td>
      <td class="num">${s.installs_total != null ? `<a href="${esc(s.skillsh_url)}" target="_blank" rel="noopener">설치 ${fmtN(s.installs_total)}</a>` : "–"}</td>
      <td>${s.pushed_at ? esc(s.pushed_at.slice(0, 10)) : "–"}</td>
      <td class="num">${s.sec ? `${s.sec.checked}/${(s.skill_count ?? 0).toLocaleString()}${s.sec.risk ? `<br><span class="badge b-risk">경고 ${s.sec.risk}</span>` : ""}${s.sec.warn ? `<br><span class="badge b-warn">주의 ${s.sec.warn}</span>` : ""}` : "–"}</td></tr>`).join("");
    $("#src-table").innerHTML = `<tr><th>저장소</th><th>종류</th><th class="num">스킬</th><th class="num">스타</th><th class="num">설치(skills.sh)</th><th>최근 푸시</th><th class="num" title="skills.sh 보안 검사된 스킬 수 / 전체">보안 검사</th></tr>${rows}`;
    $("#mention-wrap").hidden = !state.mentions.length;
    $("#mention-list").innerHTML = state.mentions.map((m) => `<div class="r">
      <div class="nm">${esc(m.source)}<small>${esc(m.channel)} · ${esc(m.date)}</small></div>
      <div class="d">${m.quote ? `“${esc(m.quote)}”<br>` : ""}${(m.skills || []).map((id) => `<code>${esc(id)}</code>`).join(" ")}</div>
      <div>${m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener">열기</a>` : ""}</div></div>`).join("");
  }

  // ---------- 탭 & 이벤트 ----------
  function showTab(name) {
    $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    $$(".tab").forEach((t) => (t.hidden = t.id !== `tab-${name}`));
    history.replaceState(null, "", `#${name}`);
  }
  function bind() {
    $$(".tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
    $("#stack-filter").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      state.stackFilter = b.dataset.status;
      $$("#stack-filter button").forEach((x) => x.classList.toggle("on", x === b));
      renderStack();
    });
    $("#stack-q").addEventListener("input", renderStack);
    ["#cat-q", "#cat-source", "#cat-kind", "#cat-sort", "#cat-min", "#cat-alive", "#cat-safe", "#cat-dedup"].forEach((s) =>
      // 검색창은 입력할 때마다, 선택 상자·체크박스는 값이 바뀔 때 (일부 브라우저는 select 에서 input 이벤트를 안 보냄)
      $(s).addEventListener(s === "#cat-q" ? "input" : "change", () => { state.catLimit = 90; if (s === "#cat-q") semQuery(); renderCatalog(); }));
    document.addEventListener("click", (e) => {
      const t = e.target.closest("button");
      if (!t) {
        const card = e.target.closest("[data-open]");
        if (card && !e.target.closest("a")) openDetail(card.dataset.open);
        return;
      }
      if (t.dataset.close) { $("#detail-dlg").close(); return; }
      if (t.dataset.weekmore) {
        const k = t.dataset.weekmore;
        state.weekOpen.has(k) ? state.weekOpen.delete(k) : state.weekOpen.add(k);
        renderWeek(); return;
      }
      if ((t.dataset.add || t.dataset.edit) && $("#detail-dlg").open) $("#detail-dlg").close();
      if (t.dataset.openBtn) { openDetail(t.dataset.openBtn); return; }
      if (t.dataset.zip) { downloadZip(t.dataset.zip, t); return; }
      if (t.dataset.stackcmds) { copyStackCmds(); return; }
      if (t.dataset.itab) { state.installTab = t.dataset.itab; const id = $("#detail-dlg").dataset.id; if (id) openDetail(id); return; }
      if (t.dataset.goto) { showTab(t.dataset.goto); }
      else if (t.dataset.copy) { navigator.clipboard?.writeText(t.dataset.copy).then(() => toast("프롬프트 복사됨")); }
      else if (t.dataset.edit) openEdit(t.dataset.edit);
      else if (t.dataset.add) {
        const c = state.byId.get(t.dataset.add);
        openEdit(t.dataset.add, { id: c.id, status: "interested", tags: [], note: "", prompts: [] });
      } else if (t.id === "cat-more") { state.catLimit += 150; renderCatalog(); }
      else if (t.dataset.cat !== undefined) {
        state.catSel = state.catSel === t.dataset.cat ? "" : t.dataset.cat; state.catLimit = 90; renderCatalog();
        $("#cat-tiles").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    $("#btn-export-yaml").addEventListener("click", () => download("my-stack.yaml", toYaml(cleanList()), "text/yaml"));
    $("#btn-export-json").addEventListener("click", () =>
      download(`skill-board-backup-${today()}.json`, JSON.stringify({ version: 1, exported_at: new Date().toISOString(), skills: cleanList() }, null, 2), "application/json"));
    $("#file-import").addEventListener("change", async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        const list = Array.isArray(data) ? data : data.skills;
        if (!Array.isArray(list)) throw new Error("skills 배열이 없어요");
        state.local.items = Object.fromEntries(list.filter((s) => s && s.id).map((s) => [s.id, s]));
        state.local.removed = state.repoStack.map((s) => s.id).filter((id) => !state.local.items[id]);
        saveLocal(); renderStack(); renderCatalog(); renderWeekMine();
        toast(`${list.length}개 불러왔어요`);
      } catch (err) { alert("불러오기 실패: " + err.message); }
      e.target.value = "";
    });
    $("#week-date").addEventListener("change", (e) => loadWeek(e.target.value));
    document.addEventListener("keydown", (e) => {
      const card = e.target.closest && e.target.closest("[data-open]");
      if (card && e.key === "Enter") openDetail(card.dataset.open);
    });
    $("#detail-dlg").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  }

  async function init() {
    bind();
    const c = CFG.credit;
    $("#credit").innerHTML = c ? `Original by <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a> · MIT` : "";
    const start = (location.hash || "#stack").slice(1);
    showTab(["stack", "week", "catalog", "sources"].includes(start) ? start : "stack");

    const [cat, stack, mentions] = await Promise.all([
      fromData("data/catalog.json").then((r) => r.body).catch(() => null),
      personal("my-stack"), personal("mentions"),
    ]);
    if (cat) {
      state.catalog = cat;
      cat.skills.forEach((s) => state.byId.set(s.id, s));
      cat.sources.forEach((x) => state.srcMap.set(x.id, x));
      try {
        const rep = (await fromData("data/sources-report.json")).body;
        (rep.health || []).forEach((x) => state.health.set(x.repo, x));
      } catch { /* 점검 보고서가 없으면 푸시 날짜만으로 판단 */ }
      const uniq = dedupe(cat.skills.filter((s) => srcAlive(s.source) && s.sec !== "risk")).length; // 카탈로그 기본 화면(관리 중 저장소 + 보안 경고 숨김 + 중복 숨김)과 같은 기준
      $("#meta").innerHTML = `<span title="저장소별 항목 ${cat.skills.length.toLocaleString()}개 중 같은 스킬은 하나로, 관리가 멈춘 저장소와 보안 경고 스킬은 빼고 센 수">${uniq.toLocaleString()}개 스킬</span> · ${cat.sources.length}개 소스<br>마지막 수집 ${esc(cat.date || "")}` +
        (cat.installs_source ? ` · 설치 수 <a href="https://skills.sh" target="_blank" rel="noopener">skills.sh</a>` : "");
      const sel = $("#cat-source");
      cat.sources.filter((s) => s.index !== "summary").forEach((s) => sel.insertAdjacentHTML("beforeend", `<option value="${esc(s.id)}">${esc(s.label)}</option>`));
    } else {
      $("#meta").textContent = "카탈로그를 불러오지 못했어요";
    }
    state.repoStack = (stack?.skills || []).map((s) => ({ ...s, added: s.added ? String(s.added) : undefined }));
    state.mentions = mentions?.mentions || [];

    renderStack(); renderCatalog(); renderSources();

    try {
      state.historyDates = (await fromData("data/history/index.json")).body.dates || [];
    } catch { state.historyDates = []; }
    $("#week-date").innerHTML = state.historyDates.map((d) => `<option value="${d}">${d} (${isoWeek(d)})</option>`).join("");
    if (state.historyDates.length) loadWeek(state.historyDates[0]);
    else $("#week-cards").innerHTML = `<p class="hint">아직 수집 기록이 없어요.</p>`;
  }
  init();
})();
