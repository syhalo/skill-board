#!/usr/bin/env python3
"""저장소 목록을 고정해두지 않고 매주 다시 평가한다.

1) 추적 중인 저장소 건강 점검: GitHub 스타·최근 푸시·아카이브 여부, skills.sh 설치 수·주간 설치
2) 신규 후보 발굴: skills.sh 전체 순위 상위 스킬을 저장소 단위로 모아서, 아직 추적하지 않는 인기 저장소를 찾음
3) 규칙에 맞으면 자동 추가/자동 제외 (config/auto-sources.json). 수동 목록(config/sources.yaml)은 건드리지 않고 경고만.

자동 추가 규칙 (모두 만족):  GitHub 저장소 · 포크 아님 · 아카이브 아님 · 스타 ≥ MIN_STARS ·
                             최근 푸시 ≤ 60일 · skills.sh 누적 설치 ≥ MIN_INSTALLS · 최근 주간 설치 ≥ MIN_WEEKLY
자동 제외 규칙: 자동 추가된 저장소가 180일 넘게 푸시 없음, 아카이브, 또는 삭제됨

출력: data/sources-report.json (사이트 '소스' 탭과 다이제스트에서 사용), config/auto-sources.json
"""
from __future__ import annotations

import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
MANUAL = ROOT / "config" / "sources.yaml"
AUTO = ROOT / "config" / "auto-sources.json"
REPORT = ROOT / "data" / "sources-report.json"

PAGES = 25            # skills.sh 순위 상위 25쪽 (쪽당 200개 → 5,000개 스킬)
MIN_STARS = 1000
MIN_INSTALLS = 200_000
MIN_WEEKLY = 5_000
STALE_DAYS = 120      # 경고
DROP_DAYS = 180       # 자동 추가분 제외
MAX_AUTO_ADD = 5      # 한 주에 자동 추가 최대 개수 (폭주 방지)
UA = "skill-board (+https://github.com/syhalo/skill-board)"


def get_json(url: str, headers: dict | None = None):
    req = urllib.request.Request(url, headers={"User-Agent": UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def gh_repo(repo: str) -> dict | None:
    h = {"Accept": "application/vnd.github+json"}
    if os.environ.get("GITHUB_TOKEN"):
        h["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    try:
        d = get_json(f"https://api.github.com/repos/{repo}", h)
    except urllib.error.HTTPError as e:
        return {"missing": True} if e.code == 404 else None
    except Exception:  # noqa: BLE001
        return None
    return {
        "full_name": d.get("full_name"), "stars": d.get("stargazers_count"), "fork": d.get("fork"),
        "archived": d.get("archived"), "pushed_at": d.get("pushed_at"), "description": d.get("description"),
        "owner_type": (d.get("owner") or {}).get("type"),
    }


def days_since(iso: str | None) -> int | None:
    if not iso:
        return None
    t = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (dt.datetime.now(dt.timezone.utc) - t).days


def skills_sh_leaderboard() -> dict:
    """source(owner/repo) → {installs, weekly, count, official}"""
    agg: dict[str, dict] = {}
    for p in range(PAGES):
        try:
            j = get_json(f"https://skills.sh/api/skills/all-time/{p}")
        except Exception as e:  # noqa: BLE001
            print(f"  ! skills.sh page {p}: {e}", file=sys.stderr)
            break
        for s in j.get("skills", []):
            src = s.get("source") or ""
            a = agg.setdefault(src, {"installs": 0, "weekly": 0, "count": 0, "official": False})
            a["installs"] += s.get("installs") or 0
            a["weekly"] += (s.get("weeklyInstalls") or [0])[-1] or 0
            a["count"] += 1
            a["official"] = a["official"] or bool(s.get("isOfficial"))
        if not j.get("hasMore", True):
            break
        time.sleep(0.5)
    return agg


def main():
    manual = yaml.safe_load(MANUAL.read_text(encoding="utf-8"))["sources"]
    auto = json.loads(AUTO.read_text(encoding="utf-8")) if AUTO.exists() else []
    tracked = {s["repo"].lower(): ("manual", s) for s in manual}
    tracked.update({s["repo"].lower(): ("auto", s) for s in auto})

    board = skills_sh_leaderboard()
    board_l = {k.lower(): v for k, v in board.items()}
    print(f"skills.sh: {sum(v['count'] for v in board.values())} skills in {len(board)} sources")

    # 1) 건강 점검
    health = []
    for repo_l, (origin, s) in tracked.items():
        g = gh_repo(s["repo"]) or {}
        b = board_l.get(repo_l, {})
        age = days_since(g.get("pushed_at"))
        status, note = "ok", ""
        if g.get("missing"):
            status, note = "gone", "저장소가 사라졌어요"
        elif g.get("archived"):
            status, note = "archived", "아카이브(더 이상 관리 안 함)"
        elif age is not None and age > STALE_DAYS:
            status, note = "stale", f"{age}일째 업데이트 없음"
        health.append({
            "id": s["id"], "repo": s["repo"], "origin": origin, "kind": s.get("kind"),
            "stars": g.get("stars"), "pushed_days": age, "skillsh_installs": b.get("installs"),
            "skillsh_weekly": b.get("weekly"), "status": status, "note": note,
        })
        time.sleep(0.3)

    # 2) 후보 발굴
    candidates = []
    for src, b in sorted(board.items(), key=lambda kv: -kv[1]["installs"]):
        if src.lower() in tracked or src.count("/") != 1 or "." in src.split("/")[0]:
            continue  # 이미 추적 중이거나 GitHub 저장소가 아님(도메인 소스)
        if b["installs"] < MIN_INSTALLS / 2:
            continue
        g = gh_repo(src) or {}
        time.sleep(0.3)
        if not g or g.get("missing"):
            continue
        age = days_since(g.get("pushed_at"))
        ok = (not g.get("fork") and not g.get("archived") and (g.get("stars") or 0) >= MIN_STARS
              and age is not None and age <= 60 and b["installs"] >= MIN_INSTALLS and b["weekly"] >= MIN_WEEKLY)
        reasons = []
        if g.get("fork"):
            reasons.append("포크")
        if (g.get("stars") or 0) < MIN_STARS:
            reasons.append(f"스타 {g.get('stars')}")
        if age is None or age > 60:
            reasons.append(f"{age}일 전 푸시")
        if b["weekly"] < MIN_WEEKLY:
            reasons.append(f"주간설치 {b['weekly']}")
        candidates.append({
            "repo": g.get("full_name") or src, "official": b["official"], "stars": g.get("stars"),
            "pushed_days": age, "skillsh_installs": b["installs"], "skillsh_weekly": b["weekly"],
            "skills_in_top": b["count"], "description": g.get("description"), "auto_ok": ok,
            "why_not": ", ".join(reasons),
        })
        if len(candidates) >= 40:
            break

    # 3) 자동 추가/제외
    today = dt.date.today().isoformat()
    added, dropped = [], []
    for c in [c for c in candidates if c["auto_ok"]][:MAX_AUTO_ADD]:
        owner, name = c["repo"].split("/")
        sid = f"{owner}-{name}".lower().replace("_", "-")[:40]
        auto.append({"id": sid, "repo": c["repo"], "kind": "official" if c["official"] else "community",
                     "label": c["repo"], "index": "full", "auto": True, "added": today})
        added.append(c["repo"])
    keep = []
    for s in auto:
        h = next((x for x in health if x["repo"] == s["repo"]), None)
        if h and (h["status"] in ("gone", "archived") or (h["pushed_days"] or 0) > DROP_DAYS):
            dropped.append(s["repo"])
            continue
        keep.append(s)
    AUTO.write_text(json.dumps(keep, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps({
        "date": today, "rules": {"min_stars": MIN_STARS, "min_installs": MIN_INSTALLS, "min_weekly": MIN_WEEKLY,
                                 "stale_days": STALE_DAYS, "drop_days": DROP_DAYS},
        "health": health, "candidates": candidates, "auto_added": added, "auto_dropped": dropped,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"health: {sum(h['status'] != 'ok' for h in health)} warnings · candidates: {len(candidates)} · auto +{len(added)} -{len(dropped)}")


if __name__ == "__main__":
    main()
