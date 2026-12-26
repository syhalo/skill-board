#!/usr/bin/env python3
"""저장소 목록을 고정해두지 않고 매주 다시 평가한다.

1) 추적 중인 저장소 건강 점검: GitHub 스타·최근 푸시·아카이브 여부, skills.sh 설치 수·주간 설치
2) 신규 후보 발굴: skills.sh 전체 순위 상위 스킬을 저장소 단위로 모아서, 아직 추적하지 않는 인기 저장소를 찾음
3) 규칙에 맞으면 자동 추가/자동 제외 (config/auto-sources.json). 수동 목록(config/sources.yaml)은 건드리지 않고 경고만.

자동 추가 규칙 (모두 만족) — "실무에 써도 되는가" 기준
  ① 출처: GitHub 저장소 · 포크 아님 · 아카이브 아님
  ② 라이선스: 오픈소스 라이선스가 명시돼 있음 (없으면 회사 업무에 쓰기 애매함)
  ③ 신뢰: 스타 ≥ MIN_STARS, 또는 skills.sh '공식' 표시(회사가 직접 만든 저장소 → 스타 조건 면제)
  ④ 이력: 저장소가 만들어진 지 MIN_AGE_DAYS 일 이상 (공식은 면제) — 급조된 저장소·설치 수 부풀리기 방지
  ⑤ 관리: 최근 푸시 ≤ 60일
  ⑥ 실사용: skills.sh 누적 설치 ≥ MIN_INSTALLS · 최근 주간 설치 ≥ MIN_WEEKLY
  ⑦ 이상 신호 없음: (공식 아님) 스타 1개당 설치 수 ≤ MAX_INSTALLS_PER_STAR — 설치 수만 비정상적으로 큰 복제 저장소 차단
  ⑧ 보안: skills.sh 보안 검사(Gen·Socket·Snyk)에서 '보안 경고' 스킬이 검사된 상위 스킬의 10% 이하
자동 제외 규칙: 자동 추가된 저장소가 180일 넘게 푸시 없음, 아카이브, 또는 삭제됨
수동 목록 저장소도 아카이브·삭제되면 crawl.py 가 카탈로그에서 뺀다 (sources.yaml 은 그대로).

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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audit import classify, fetch_audit  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
MANUAL = ROOT / "config" / "sources.yaml"
AUTO = ROOT / "config" / "auto-sources.json"
REPORT = ROOT / "data" / "sources-report.json"

PAGES = 25            # skills.sh 순위 상위 25쪽 (쪽당 200개 → 5,000개 스킬)
MIN_STARS = 1000
MIN_INSTALLS = 200_000
MIN_WEEKLY = 5_000
MIN_AGE_DAYS = 30
MAX_INSTALLS_PER_STAR = 5_000
MAX_RISK_SHARE = 0.10   # 검사된 상위 스킬 중 '보안 경고' 비율이 10% 넘으면 보류 (개별 경고 스킬은 사이트에서 숨김)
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
        "owner_type": (d.get("owner") or {}).get("type"), "created_at": d.get("created_at"),
        "license": ((d.get("license") or {}).get("spdx_id") or None),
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
            a = agg.setdefault(src, {"installs": 0, "weekly": 0, "count": 0, "official": False, "slugs": []})
            a["installs"] += s.get("installs") or 0
            a["weekly"] += (s.get("weeklyInstalls") or [0])[-1] or 0
            a["count"] += 1
            a["official"] = a["official"] or bool(s.get("isOfficial"))
            slug = s.get("skillId") or s.get("name") or s.get("slug")
            if slug and len(a["slugs"]) < 40:
                a["slugs"].append(str(slug))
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
        created = days_since(g.get("created_at"))
        stars = g.get("stars") or 0
        lic = g.get("license") if g.get("license") not in (None, "NOASSERTION") else None
        official = b["official"]
        per_star = b["installs"] / max(stars, 1)
        # 보안 검사는 다른 조건을 다 통과한 후보만 (요청 수 절약)
        pre = (not g.get("fork") and not g.get("archived") and lic and (stars >= MIN_STARS or official)
               and (official or (created or 0) >= MIN_AGE_DAYS) and age is not None and age <= 60
               and b["installs"] >= MIN_INSTALLS and b["weekly"] >= MIN_WEEKLY
               and (official or per_star <= MAX_INSTALLS_PER_STAR))
        sec = {"checked": 0, "warn": 0, "risk": 0}
        if pre and b.get("slugs"):
            res = fetch_audit(g.get("full_name") or src, b["slugs"])
            for slug in b["slugs"]:
                lvl = classify(res.get(slug))
                if lvl:
                    sec["checked"] += 1
                    if lvl in ("warn", "risk"):
                        sec[lvl] += 1
        risky = sec["risk"] > MAX_RISK_SHARE * max(sec["checked"], 1)
        ok = bool(pre and not risky)
        reasons = []
        if g.get("fork"):
            reasons.append("포크")
        if not lic:
            reasons.append("라이선스 없음")
        if stars < MIN_STARS and not official:
            reasons.append(f"스타 {g.get('stars')}")
        if not official and (created or 0) < MIN_AGE_DAYS:
            reasons.append(f"생긴 지 {created}일")
        if age is None or age > 60:
            reasons.append(f"{age}일 전 푸시")
        if b["weekly"] < MIN_WEEKLY:
            reasons.append(f"주간설치 {b['weekly']}")
        if not official and per_star > MAX_INSTALLS_PER_STAR:
            reasons.append(f"스타 대비 설치 과다({int(per_star):,}/스타)")
        if risky:
            reasons.append(f"보안 위험 스킬 {sec['risk']}/{sec['checked']}개")
        candidates.append({
            "repo": g.get("full_name") or src, "official": b["official"], "stars": g.get("stars"),
            "pushed_days": age, "skillsh_installs": b["installs"], "skillsh_weekly": b["weekly"],
            "skills_in_top": b["count"], "description": g.get("description"), "auto_ok": ok,
            "license": lic, "created_days": created, "sec": sec,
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
                                 "min_age_days": MIN_AGE_DAYS, "max_installs_per_star": MAX_INSTALLS_PER_STAR,
                                 "license_required": True, "official_star_exempt": True, "security_check": True,
                                 "stale_days": STALE_DAYS, "drop_days": DROP_DAYS},
        "health": health, "candidates": candidates, "auto_added": added, "auto_dropped": dropped,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"health: {sum(h['status'] != 'ok' for h in health)} warnings · candidates: {len(candidates)} · auto +{len(added)} -{len(dropped)}")


if __name__ == "__main__":
    main()
