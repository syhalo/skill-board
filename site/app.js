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
    catLimit: 150,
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

    const box = $("#stack-list");
    if (!items.length) {
      box.innerHTML = `<div class="empty">${all.length ? "조건에 맞는 스킬이 없어요." : "아직 스택이 비어 있어요. <b>카탈로그</b> 탭에서 <b>+ 내 스택</b>을 눌러 추가해 보세요."}</div>`;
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
      return `<article class="card" data-id="${esc(s.id)}">
        <h3>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)}</a>` : esc(name)}
          <span class="badge b-${esc(s.status)}">${STATUS[s.status] || esc(s.status)}</span>
          ${chg ? `<span class="badge b-changed" title="${esc(chg.date)}">${chg.kind === "removed" ? "원본 삭제됨" : "이번 주 변경"}</span>` : ""}
          ${!c && !s.custom && state.catalog.skills.length ? `<span class="badge b-dropped" title="카탈로그에서 찾을 수 없음">?</span>` : ""}
        </h3>
        <div class="row"><span class="tag">${esc(s.custom ? "직접 추가" : srcLabel(src))}</span>${(s.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>
        ${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}
        ${desc ? `<p class="desc">${esc(desc.length > 180 ? desc.slice(0, 179) + "…" : desc)}</p>` : ""}
        ${(s.prompts || []).filter(Boolean).map((p) => `<div class="prompt"><span>${esc(p)}</span><button data-copy="${esc(p)}">복사</button></div>`).join("")}
        ${heardHtml(s)}
        <div class="actions"><button data-edit="${esc(s.id)}">편집</button></div>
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
  function renderCatalog() {
    const q = $("#cat-q").value.trim().toLowerCase();
    const src = $("#cat-source").value, kind = $("#cat-kind").value, sort = $("#cat-sort").value;
    const inStack = stackIds();
    const base = baselineDate();
    const terms = q.split(/\s+/).filter(Boolean);
    let list = state.catalog.skills.filter((s) =>
      (!src || s.source === src) && (!kind || srcKind(s.source) === kind) &&
      terms.every((t) => (s.name + " " + s.description).toLowerCase().includes(t)));
    list.sort(sort === "name" ? (a, b) => a.name.localeCompare(b.name)
      : (a, b) => (b.last_changed || "").localeCompare(a.last_changed || "") || a.name.localeCompare(b.name));
    $("#cat-count").textContent = `${list.length.toLocaleString()}개 스킬` + (state.catalog.date ? ` · ${state.catalog.date} 기준` : "");
    const shown = list.slice(0, state.catLimit);
    $("#cat-list").innerHTML = shown.map((s) => {
      const isNew = base && s.first_seen > base;
      const changed = !isNew && base && s.last_changed > base;
      const mine = inStack.get(s.id);
      return `<div class="r">
        <div class="nm"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>
          ${isNew ? '<span class="badge b-new">NEW</span>' : changed ? '<span class="badge b-changed">변경</span>' : ""}
          <small><span class="badge b-${esc(srcKind(s.source))}">${srcKind(s.source) === "official" ? "공식" : "커뮤니티"}</span> ${esc(srcLabel(s.source))}</small></div>
        <div class="d">${esc(s.description)}</div>
        <div>${mine ? `<button data-edit="${esc(s.id)}" class="instack">✓ ${STATUS[mine.status]}</button>` : `<button data-add="${esc(s.id)}">+ 내 스택</button>`}</div>
      </div>`;
    }).join("") + (list.length > shown.length ? `<div class="more"><button id="cat-more">${(list.length - shown.length).toLocaleString()}개 더 보기</button></div>` : "");
    if (!list.length) $("#cat-list").innerHTML = `<div class="empty">검색 결과가 없어요.</div>`;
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
    if (!state.history) { box.innerHTML = ""; return; }
    const mine = stackIds();
    const hits = [];
    for (const c of state.history.sources || []) {
      for (const s of c.updated || []) if (mine.has(s.id)) hits.push(`✏️ <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a> 내용 변경${s.desc_changed ? " (설명도 바뀜)" : ""}`);
      for (const s of c.removed || []) if (mine.has(s.id)) hits.push(`🗑️ ${esc(s.name)} 원본에서 삭제됨`);
    }
    box.innerHTML = `<div class="mine-box"><h3>내 스택 체크 (${esc(state.history.date)})</h3>${
      hits.length ? `<ul>${hits.map((h) => `<li>${h}</li>`).join("")}</ul>` : "이번 수집에서 내 스택 스킬은 바뀐 게 없어요."}</div>`;
  }
  async function loadWeek(date) {
    try {
      state.history = (await fromData(`data/history/${date}.json`)).body;
    } catch { state.history = null; }
    renderWeekMine();
    const wk = isoWeek(date);
    const art = $("#week-digest");
    try {
      const { body, base } = await fromData(`digest/archive/${wk}.md`, true);
      art.innerHTML = md(body);
      $("#week-raw").href = base === "./" ? `digest/archive/${wk}.md` : `https://github.com/${CFG.upstream}/blob/${CFG.branch}/digest/archive/${wk}.md`;
    } catch {
      art.innerHTML = `<p class="hint">${esc(wk)} 다이제스트를 불러오지 못했어요.</p>`;
    }
    renderStack();
  }

  // ---------- 소스 ----------
  function renderSources() {
    const rows = state.catalog.sources.map((s) => `<tr>
      <td><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.repo)}</a><br><span class="tag">${esc(s.label)}</span></td>
      <td><span class="badge b-${esc(s.kind)}">${s.kind === "official" ? "공식" : "커뮤니티"}</span></td>
      <td class="num">${(s.skill_count ?? 0).toLocaleString()}${s.index === "summary" ? '<br><span class="tag">개수만 추적</span>' : ""}</td>
      <td class="num">${s.stars != null ? "⭐ " + s.stars.toLocaleString() : "–"}</td>
      <td>${s.pushed_at ? esc(s.pushed_at.slice(0, 10)) : "–"}</td></tr>`).join("");
    $("#src-table").innerHTML = `<tr><th>저장소</th><th>종류</th><th class="num">스킬</th><th class="num">스타</th><th>최근 푸시</th></tr>${rows}`;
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
    ["#cat-q", "#cat-source", "#cat-kind", "#cat-sort"].forEach((s) =>
      $(s).addEventListener("input", () => { state.catLimit = 150; renderCatalog(); }));
    document.addEventListener("click", (e) => {
      const t = e.target.closest("button"); if (!t) return;
      if (t.dataset.copy) { navigator.clipboard?.writeText(t.dataset.copy).then(() => toast("프롬프트 복사됨")); }
      else if (t.dataset.edit) openEdit(t.dataset.edit);
      else if (t.dataset.add) {
        const c = state.byId.get(t.dataset.add);
        openEdit(t.dataset.add, { id: c.id, status: "interested", tags: [], note: "", prompts: [] });
      } else if (t.id === "cat-more") { state.catLimit += 300; renderCatalog(); }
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
      $("#meta").innerHTML = `${cat.skills.length.toLocaleString()}개 스킬 · ${cat.sources.length}개 소스<br>마지막 수집 ${esc(cat.date || "")}`;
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
    else $("#week-digest").innerHTML = `<p class="hint">아직 수집 기록이 없어요.</p>`;
  }
  init();
})();
