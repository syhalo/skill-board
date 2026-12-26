#!/usr/bin/env python3
"""skills.sh 보안 검사 결과(Gen Agent Trust Hub · Socket · Snyk)를 스킬마다 붙인다.

`npx skills add` 가 설치 직전에 보여 주는 것과 같은 공개 결과를 쓴다 (참고용 · 검사 안 된 스킬은 표시 없음).
  risk : 검사 중 하나라도 실패(fail) 또는 위험도 high/critical  → 사이트 기본 화면에서 숨김 + '보안 경고'
  warn : 경고(warn), 위험도 medium, 또는 알림이 있음              → '보안 주의' 배지
출력: catalog.json 의 skills[].sec ("risk"|"warn"), sources[].sec = {checked, warn, risk}
"""
from __future__ import annotations

import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "data" / "catalog.json"
AUDIT_URL = "https://www.skills.sh/tele/audit"
UA = "skill-board (+https://github.com/syhalo/skill-board)"
BATCH = 40


def fetch_audit(source: str, slugs: list[str]) -> dict:
    """{slug: {provider: {risk, status, alerts, ...}}}. 실패하면 빈 dict (검사 결과 없음으로 처리)."""
    out: dict = {}
    for i in range(0, len(slugs), BATCH):
        q = urllib.parse.urlencode({"source": source, "skills": ",".join(slugs[i:i + BATCH])})
        req = urllib.request.Request(f"{AUDIT_URL}?{q}", headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                out.update(json.load(r) or {})
        except Exception as e:  # noqa: BLE001
            print(f"  ! audit {source}: {e}", file=sys.stderr)
        time.sleep(0.3)
    return out


def classify(providers: dict | None) -> str | None:
    """None = 검사 결과 없음, "ok", "warn", "risk"."""
    if not providers:
        return None
    level = "ok"
    for a in providers.values():
        if not isinstance(a, dict):
            continue
        risk = str(a.get("risk") or a.get("riskLevel") or "").lower()
        status = str(a.get("status") or "").lower()
        if status == "fail" or risk in ("high", "critical"):
            return "risk"
        if status == "warn" or risk == "medium" or (a.get("alerts") or 0) > 0:
            level = "warn"
    return level


def main():
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    by_src: dict[str, list[dict]] = {}
    for s in catalog["skills"]:
        by_src.setdefault(s["source"], []).append(s)
    for src in catalog["sources"]:
        skills = by_src.get(src["id"], [])
        if not skills:
            continue
        res = fetch_audit(src["repo"], [s["name"] for s in skills])
        cnt = {"checked": 0, "warn": 0, "risk": 0}
        for s in skills:
            lvl = classify(res.get(s["name"]))
            s.pop("sec", None)
            if lvl is None:
                continue
            cnt["checked"] += 1
            if lvl in ("warn", "risk"):
                s["sec"] = lvl
                cnt[lvl] += 1
        src["sec"] = cnt
        print(f"[{src['id']}] audited {cnt['checked']}/{len(skills)} · warn {cnt['warn']} · risk {cnt['risk']}")
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
