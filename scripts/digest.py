#!/usr/bin/env python3
"""data/history/latest.json + 내 스택/관심사 → 한국어 주간 다이제스트(markdown).

'눈에 띄는 변경'만 남긴다:
  2. 내 관심 키워드(personal/profile.yaml)에 걸리는 신규/변경 스킬
  3. 공식 저장소의 신규 스킬 / 설명이 바뀐 스킬
  4. 커뮤니티 저장소는 신규 개수 + 대표 몇 개, 스타 변화
숏츠/릴스 스크립트는 공개 다이제스트에 넣지 않는다 (개인 파이프라인에서 별도 생성).

출력: digest/weekly-digest.md (최신), digest/archive/<YYYY-Www>.md
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
MAX_LIST = 8


def load_yaml(p: Path):
    if not p.exists():
        return {}
    return yaml.safe_load(p.read_text(encoding="utf-8")) or {}


def matches(skill: dict, keywords: list[str]) -> list[str]:
    hay = f"{skill.get('name', '')} {skill.get('description', '')}".lower()
    return [k for k in keywords if k.lower() in hay]


def link(s: dict) -> str:
    return f"[`{s['name']}`]({s['url']})" if s.get("url") else f"`{s['name']}`"


def short(desc: str, n=110) -> str:
    return desc if len(desc) <= n else desc[: n - 1] + "…"


def main():
    hist = json.loads((ROOT / "data/history/latest.json").read_text(encoding="utf-8"))
    profile = load_yaml(ROOT / "personal/profile.yaml")
    stack = load_yaml(ROOT / "personal/my-stack.yaml").get("skills", []) or []
    keywords = profile.get("interests", []) or []
    my_ids = {s["id"]: s for s in stack if s.get("status") != "dropped"}
    cat_path = ROOT / "data/catalog.json"
    ko_map, rising = {}, []
    if cat_path.exists():
        cat_skills = json.loads(cat_path.read_text(encoding="utf-8"))["skills"]
        ko_map = {s["id"]: s.get("ko") for s in cat_skills if s.get("ko")}
        rising = sorted((s for s in cat_skills if (s.get("installs_delta") or 0) > 0), key=lambda s: -s["installs_delta"])[:5]
    for c in hist["sources"]:
        for key in ("added", "updated"):
            for s in c[key]:
                if ko_map.get(s["id"]):
                    s["description"] = ko_map[s["id"]]

    date = dt.date.fromisoformat(hist["date"])
    year, week, _ = date.isocalendar()
    week_label = f"{year}-W{week:02d}"

    srcs = hist["sources"]
    if all(c["baseline"] for c in srcs):
        body = [
            f"# 스킬 주간 다이제스트 · {week_label} ({date})",
            "",
            "첫 수집(기준선) 주간입니다. 다음 주부터 변경분이 표시됩니다.",
            "",
            "| 소스 | 종류 | 스킬 수 |",
            "|---|---|---:|",
        ]
        for c in srcs:
            body.append(f"| [{c['repo']}](https://github.com/{c['repo']}) | {c['kind']} | {c['skill_count']} |")
        write(week_label, "\n".join(body) + "\n")
        return

    mine, interest, official_new, official_desc, official_upd_count = [], [], [], [], 0
    community = []
    for c in srcs:
        if c["baseline"]:
            continue
        for s in c["updated"]:
            if s["id"] in my_ids:
                mine.append(("변경", s))
        for s in c["removed"]:
            if s["id"] in my_ids:
                mine.append(("삭제", s))
        for s in c["added"] + c["updated"]:
            hit = matches(s, keywords)
            if hit and s["id"] not in my_ids:
                interest.append((s, hit, s in c["added"]))
        if c["kind"] == "official":
            official_new += c["added"]
            official_desc += [s for s in c["updated"] if s.get("desc_changed")]
            official_upd_count += len(c["updated"])
        else:
            community.append(c)

    lines = [f"# 스킬 주간 다이제스트 · {week_label} ({date})", ""]

    # --- 요약 한 줄 ---
    n_new = sum(len(c["added"]) for c in srcs)
    n_upd = sum(len(c["updated"]) for c in srcs)
    lines += [f"> 이번 주 새 스킬 **{n_new}개** (공식 {len(official_new)}개), 내용이 바뀐 스킬 {n_upd}개.", ""]

    if interest:
        lines += ["## 🎯 데이터·분석 관련 주목 스킬", ""]
        for s, hit, is_new in interest[:MAX_LIST]:
            tag = "신규" if is_new else "변경"
            lines.append(f"- [{tag}] {link(s)} · {s['source']} · _{', '.join(hit[:3])}_ — {short(s['description'])}")
        if len(interest) > MAX_LIST:
            lines.append(f"- …외 {len(interest) - MAX_LIST}개")
        lines.append("")

    if rising:
        lines += ["## 🔥 설치 급상승 (skills.sh, 지난 수집 대비)", ""]
        for s in rising:
            lines.append(f"- {link(s)} · {s['source']} · +{s['installs_delta']:,} (누적 {s['installs']:,}) — {short(s.get('ko') or s.get('description', ''))}")
        lines.append("")

    rep_path = ROOT / "data/sources-report.json"
    if rep_path.exists():
        rep = json.loads(rep_path.read_text(encoding="utf-8"))
        warn = [h for h in rep.get("health", []) if h["status"] != "ok"]
        cands = [c for c in rep.get("candidates", []) if not c["auto_ok"]][:3]
        if rep.get("auto_added") or rep.get("auto_dropped") or warn or cands:
            lines += ["## 🗂️ 저장소 점검", ""]
            for r in rep.get("auto_added", []):
                lines.append(f"- ➕ 자동 추가: [{r}](https://github.com/{r}) (인기·관리 상태 기준 충족)")
            for r in rep.get("auto_dropped", []):
                lines.append(f"- ➖ 자동 제외: {r} (장기간 업데이트 없음/아카이브)")
            for h in warn:
                lines.append(f"- ⚠️ [{h['repo']}](https://github.com/{h['repo']}) — {h['note']}")
            for c in cands:
                lines.append(f"- 👀 후보: [{c['repo']}](https://github.com/{c['repo']}) · 설치 {c['skillsh_installs']:,} · ⭐{c['stars']} — 보류 이유: {c['why_not']}")
            lines.append("")

    if official_new or official_desc:
        lines += ["## 🏢 공식 저장소", ""]
        for s in official_new[:MAX_LIST]:
            lines.append(f"- 🆕 {link(s)} · {s['source']} — {short(s['description'])}")
        for s in official_desc[:MAX_LIST]:
            lines.append(f"- ✏️ {link(s)} · {s['source']} 설명 변경 — {short(s['description'])}")
        other = official_upd_count - len(official_desc)
        if other > 0:
            lines.append(f"- 그 외 본문만 수정된 공식 스킬 {other}개")
        lines.append("")

    comm_lines = []
    for c in community:
        bits = []
        if c["added"]:
            bits.append(f"신규 {len(c['added'])}")
        if c["removed"]:
            bits.append(f"삭제 {len(c['removed'])}")
        if c.get("stars_delta"):
            bits.append(f"⭐ {c['stars']:,} ({c['stars_delta']:+,})")
        if not bits:
            continue
        comm_lines.append(f"- [{c['repo']}](https://github.com/{c['repo']}) · {' · '.join(bits)}")
        for s in c["added"][:3]:
            comm_lines.append(f"  - {link(s)} — {short(s.get('description', ''), 80)}")
    if comm_lines:
        lines += ["## 🌐 커뮤니티", ""] + comm_lines + [""]

    if not (interest or official_new or official_desc or comm_lines):
        lines += ["이번 주는 눈에 띄는 변경이 없었습니다.", ""]

    write(week_label, "\n".join(lines))


def write(week_label: str, text: str):
    out = ROOT / "digest"
    (out / "archive").mkdir(parents=True, exist_ok=True)
    (out / "weekly-digest.md").write_text(text, encoding="utf-8")
    (out / "archive" / f"{week_label}.md").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
