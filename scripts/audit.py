#!/usr/bin/env python3
"""skills.sh 보안 검사 결과(Gen Agent Trust Hub · Socket · Snyk)를 스킬마다 붙인다.

`npx skills add` 가 설치 직전에 보여 주는 것과 같은 공개 결과를 쓴다 (참고용 · 검사 안 된 스킬은 표시 없음).
  risk : 치명적(critical) 판정이 있거나, 두 기관 이상이 high 이상  → 사이트 기본 화면에서 숨김 + '보안 경고'
  warn : 한 기관이라도 high 또는 medium                            → '보안 주의' 배지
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
RAW = ROOT / "data" / "audit.json"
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


def provider_level(a: dict) -> str:
    """검사 기관 한 곳의 판정을 safe / low / medium / high / critical 로 정리."""
    risk = str(a.get("risk") or a.get("riskLevel") or "").lower()
    status = str(a.get("status") or "").lower()
    if risk == "critical":
        return "critical"
    if risk == "high" or status == "fail":
        return "high"
    if risk == "medium" or status == "warn":
        return "medium"
    if risk == "low" or (a.get("alerts") or 0) > 0:
        return "low"
    return "safe"


def classify(providers: dict | None) -> str | None:
    """None = 검사 결과 없음, "ok", "warn", "risk".
    한 기관의 판정만으로 숨기면 공식 스킬도 절반이 걸릴 만큼 엄격해서(스크립트 실행·네트워크 접근만 있어도 high),
    risk 는 '치명적(critical) 판정' 또는 '두 곳 이상이 high 이상' 일 때만. 나머지 high/medium 은 warn."""
    if not providers:
        return None
    lv = [provider_level(a) for a in providers.values() if isinstance(a, dict)]
    if not lv:
        return None
    high = sum(x in ("high", "critical") for x in lv)
    if "critical" in lv or high >= 2:
        return "risk"
    if high or "medium" in lv:
        return "warn"
    return "ok"


def main():
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    raw: dict[str, dict] = {}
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
            prov = res.get(s["name"])
            lvl = classify(prov)
            s.pop("sec", None)
            if prov:
                raw[s["id"]] = {k: provider_level(v) for k, v in prov.items() if isinstance(v, dict)}
            if lvl is None:
                continue
            cnt["checked"] += 1
            if lvl in ("warn", "risk"):
                s["sec"] = lvl
                cnt[lvl] += 1
        src["sec"] = cnt
        print(f"[{src['id']}] audited {cnt['checked']}/{len(skills)} · warn {cnt['warn']} · risk {cnt['risk']}")
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    # 기관별 판정 원본 (기준 조정·검토용): {skill id: {ath, socket, snyk}}
    RAW.write_text(json.dumps(raw, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
