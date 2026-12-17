#!/usr/bin/env python3
"""skills.sh 의 공개 저장소 페이지에서 스킬별 설치 수를 가져와 catalog.json 에 붙인다.

skills.sh 공식 API(/api/v1)는 Vercel OIDC 토큰이 필요해서, 누구나 볼 수 있는
저장소 페이지(https://skills.sh/{owner}/{repo})의 표를 읽는다. 값은 화면 표기라
반올림돼 있다 (예: 1.3M, 464.2K). 정렬·순위용으로는 충분하다.

출력: catalog.json 의 skills[].installs, sources[].installs_total
      data/installs/history.json  (주차별 스냅샷 → 급상승 계산용)
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "data" / "catalog.json"
HIST = ROOT / "data" / "installs" / "history.json"

ROW_RE = re.compile(
    r'<h3 class="font-semibold text-foreground truncate">([^<]+)</h3></div>'
    r'<div class="lg:col-span-3 text-right"><span class="font-mono text-sm text-foreground">([^<]+)</span>'
)
TOTAL_RE = re.compile(r"([\d.,]+[KMB]?)<!-- --> total installs")


def parse_num(s: str) -> int | None:
    s = s.strip().replace(",", "")
    m = re.fullmatch(r"([\d.]+)([KMB]?)", s)
    if not m:
        return None
    mult = {"": 1, "K": 1_000, "M": 1_000_000, "B": 1_000_000_000}[m.group(2)]
    return int(round(float(m.group(1)) * mult))


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "skill-board (+https://github.com/syhalo/skill-board)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", errors="replace")


def main():
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    today = catalog.get("date") or dt.date.today().isoformat()
    snapshot = {}
    for src in catalog["sources"]:
        url = f"https://skills.sh/{src['repo']}"
        try:
            page = fetch(url)
        except Exception as e:  # noqa: BLE001
            print(f"  ! {url}: {e}", file=sys.stderr)
            continue
        rows = {html.unescape(n).strip(): parse_num(v) for n, v in ROW_RE.findall(page)}
        tot = TOTAL_RE.search(page)
        src["installs_total"] = parse_num(tot.group(1)) if tot else None
        src["skillsh_url"] = url
        hit = 0
        for s in catalog["skills"]:
            if s["source"] != src["id"]:
                continue
            n = rows.get(s["name"])
            if n is None:
                n = rows.get(s["url"].rstrip("/").rsplit("/", 1)[-1])
            s["installs"] = n
            if n is not None:
                hit += 1
                snapshot[s["id"]] = n
        print(f"[{src['id']}] skills.sh rows={len(rows)} matched={hit} total={src['installs_total']}")
        time.sleep(1)

    if not snapshot:
        print("no install data fetched; catalog unchanged", file=sys.stderr)
        return

    # 주차별 스냅샷 (최근 12개만) → 지난 스냅샷 대비 증가량
    hist = json.loads(HIST.read_text(encoding="utf-8")) if HIST.exists() else {}
    prev_dates = sorted(d for d in hist if d < today)
    prev = hist[prev_dates[-1]] if prev_dates else {}
    for s in catalog["skills"]:
        if s.get("installs") is not None and s["id"] in prev:
            s["installs_delta"] = s["installs"] - prev[s["id"]]
        else:
            s.pop("installs_delta", None)
    hist[today] = snapshot
    hist = {d: hist[d] for d in sorted(hist)[-12:]}
    HIST.parent.mkdir(parents=True, exist_ok=True)
    HIST.write_text(json.dumps(hist, separators=(",", ":")) + "\n", encoding="utf-8")

    catalog["installs_source"] = {"name": "skills.sh", "url": "https://skills.sh", "date": today}
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
