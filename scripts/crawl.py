#!/usr/bin/env python3
"""스킬 저장소들을 얕게 clone 해서 SKILL.md 를 수집하고, 지난번 상태와 비교해 변경분을 기록한다.

출력
  data/catalog.json            전체 카탈로그 (프론트엔드가 읽음)
  data/state/<source>.json     소스별 스킬 해시 (다음 실행 때 비교용)
  data/history/<date>.json     이번 실행의 변경분
  data/history/latest.json     위와 동일 (프론트엔드용 고정 경로)
  data/history/index.json      히스토리 파일 목록

사용법: python scripts/crawl.py [--workdir /tmp/skill-src] [--date 2026-12-21]
"""
from __future__ import annotations

import argparse
import datetime as dt
import fnmatch
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DESC_MAX = 300


def load_yaml(path: Path):
    with path.open(encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def read_json(path: Path, default):
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def write_json(path: Path, obj, compact=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(obj, ensure_ascii=False, indent=2)
    path.write_text(text + "\n", encoding="utf-8")


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def git(*args, cwd=None) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


def clone(repo: str, dest: Path) -> Path:
    if dest.exists():
        shutil.rmtree(dest)
    url = f"https://github.com/{repo}.git"
    subprocess.run(["git", "clone", "-q", "--depth", "1", url, str(dest)], check=True)
    return dest


FM_RE = re.compile(r"^---\s*\n(.*?)\n---\s*(\n|$)", re.S)


def parse_skill_md(text: str) -> dict:
    m = FM_RE.match(text)
    meta = {}
    if m:
        try:
            meta = yaml.safe_load(m.group(1)) or {}
        except yaml.YAMLError:
            # 깨진 frontmatter: name/description 만 정규식으로 건진다
            for key in ("name", "description"):
                mm = re.search(rf"^{key}:\s*(.+)$", m.group(1), re.M)
                if mm:
                    meta[key] = mm.group(1).strip().strip("\"'")
    if not isinstance(meta, dict):
        meta = {}
    desc = str(meta.get("description") or "").strip()
    desc = re.sub(r"\s+", " ", desc)
    if len(desc) > DESC_MAX:
        desc = desc[: DESC_MAX - 1] + "…"
    return {"name": str(meta.get("name") or "").strip(), "description": desc}


NOT_SKILL_DIRS = {"test", "tests", "__tests__", "fixtures", "__fixtures__", "testdata"}
LOCALE_RE = re.compile(r"^[a-z]{2}([-_][A-Za-z]{2,4})?$")
TRANSLATION_DIRS = {"docs", "i18n", "translations", "locales", "l10n"}


def path_rank(folder: str) -> int:
    """같은 이름의 스킬이 여러 경로에 있을 때 원본을 고르는 순위 (작을수록 우선).
    0 = 일반 경로(skills/…), 1 = 숨김 폴더(.cursor/, .agents/ 등 도구별 복사본), 2 = 번역본(docs/ja-JP/…)"""
    parts = folder.split("/")
    for i, seg in enumerate(parts):
        if re.fullmatch(r"[a-z]{2}[-_][A-Z]{2}|zh[-_]Han[st]", seg):
            return 2
        if LOCALE_RE.match(seg) and i > 0 and parts[i - 1].lower() in TRANSLATION_DIRS:
            return 2
    return 1 if any(seg.startswith(".") for seg in parts) else 0


def scan(src_dir: Path, excludes: list[str]) -> tuple[list[dict], set[str]]:
    """반환: (스킬 목록, 규칙으로 제외된 스킬 이름들 — 테스트 폴더·설명 없음)"""
    skills, ignored = [], set()
    for p in sorted(src_dir.rglob("SKILL.md")):
        rel = p.relative_to(src_dir).as_posix()
        if rel.startswith(".git/"):
            continue
        if any(fnmatch.fnmatch(rel, pat) for pat in excludes):
            continue
        text = p.read_text(encoding="utf-8", errors="replace")
        meta = parse_skill_md(text)
        name = meta["name"] or p.parent.name
        # 테스트용·예제 고정 데이터(fixtures)는 실제 스킬이 아니므로 제외
        if NOT_SKILL_DIRS & set(rel.split("/")[:-1]):
            ignored.add(name)
            continue
        # 설명(description)은 스킬 규격의 필수 항목. 없으면 에이전트가 쓸 수 없는 스킬이라 제외
        if not meta["description"].strip():
            ignored.add(name)
            continue
        folder = p.parent.relative_to(src_dir).as_posix()
        skills.append({
            "name": name,
            "description": meta["description"],
            "path": folder,
            "hash": sha(text),
            "desc_hash": sha(meta["description"]),
        })
    # 같은 이름이 여러 경로에 있으면 원본 경로 하나만 (번역본·도구별 복사본보다 skills/ 우선)
    skills.sort(key=lambda s: (path_rank(s["path"]), s["path"]))
    seen, uniq = set(), []
    for s in skills:
        if s["name"] in seen:
            continue
        seen.add(s["name"])
        uniq.append(s)
    uniq.sort(key=lambda s: s["path"])
    return uniq, ignored - seen


def repo_meta(repo: str) -> dict:
    """스타 수 등. 토큰이 없거나 실패하면 빈 dict."""
    req = urllib.request.Request(f"https://api.github.com/repos/{repo}")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("User-Agent", "skill-board-crawler")
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            d = json.load(r)
        return {
            "stars": d.get("stargazers_count"),
            "forks": d.get("forks_count"),
            "pushed_at": d.get("pushed_at"),
            "description": d.get("description"),
        }
    except Exception as e:  # noqa: BLE001
        print(f"  ! repo meta 실패 {repo}: {e}", file=sys.stderr)
        return {}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workdir", default=os.environ.get("SKILL_WORKDIR", "/tmp/skill-board-src"))
    ap.add_argument("--date", default=dt.date.today().isoformat())
    ap.add_argument("--only", help="특정 source id만 (디버그용)")
    ap.add_argument("--no-history", action="store_true", help="변경 기록(history)을 쓰지 않음 (수동 보강 실행용)")
    args = ap.parse_args()

    cfg = load_yaml(ROOT / "config" / "sources.yaml")
    auto_path = ROOT / "config" / "auto-sources.json"
    if auto_path.exists():  # discover.py 가 자동으로 추가한 저장소
        manual_repos = {s["repo"].lower() for s in cfg["sources"]}
        cfg["sources"] += [s for s in json.loads(auto_path.read_text(encoding="utf-8")) if s["repo"].lower() not in manual_repos]
    workdir = Path(args.workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    today = args.date

    prev_catalog = read_json(DATA / "catalog.json", {"sources": []})
    prev_src = {s["id"]: s for s in prev_catalog.get("sources", [])}

    catalog_sources, catalog_skills, changes = [], [], []
    # discover.py 점검에서 아카이브·삭제로 나온 저장소는 수동 목록이라도 수집하지 않는다 (더 이상 관리 안 됨)
    report = read_json(DATA / "sources-report.json", {})
    dead = {h["repo"].lower() for h in report.get("health", []) if h.get("status") in ("archived", "gone")}

    for src in cfg["sources"]:
        sid, repo = src["id"], src["repo"]
        if args.only and sid not in args.only.split(","):
            # 다른 소스는 이전 결과 유지
            if sid in prev_src:
                catalog_sources.append(prev_src[sid])
                catalog_skills.extend(s for s in prev_catalog.get("skills", []) if s["source"] == sid)
            continue
        if repo.lower() in dead:
            print(f"[{sid}] {repo} — 아카이브/삭제된 저장소라 건너뜀")
            continue
        print(f"[{sid}] {repo}")
        try:
            d = clone(repo, workdir / sid)
        except subprocess.CalledProcessError as e:
            print(f"  ! clone 실패: {e}", file=sys.stderr)
            if sid in prev_src:
                catalog_sources.append({**prev_src[sid], "error": "clone failed"})
                catalog_skills.extend(s for s in prev_catalog.get("skills", []) if s["source"] == sid)
            continue

        branch = git("rev-parse", "--abbrev-ref", "HEAD", cwd=d)
        commit = git("rev-parse", "HEAD", cwd=d)
        skills, ignored = scan(d, src.get("exclude", []))
        print(f"  {len(skills)} skills @ {commit[:7]}")

        state_path = DATA / "state" / f"{sid}.json"
        state = read_json(state_path, None)
        baseline = state is None
        old = (state or {}).get("skills", {})

        added, updated, removed = [], [], []
        new_state = {}
        for s in skills:
            o = old.get(s["name"])
            first_seen = o["first_seen"] if o else today
            last_changed = o.get("last_changed", first_seen) if o else today
            if o is None:
                if not baseline:
                    added.append(s)
            elif o["hash"] != s["hash"]:
                last_changed = today
                s["desc_changed"] = o.get("desc_hash") != s["desc_hash"]
                updated.append(s)
            s["first_seen"], s["last_changed"] = first_seen, last_changed
            new_state[s["name"]] = {
                "hash": s["hash"], "desc_hash": s["desc_hash"],
                "first_seen": first_seen, "last_changed": last_changed,
            }
        excluded = []  # 저장소에서 지워진 게 아니라 우리 수집 규칙(테스트 폴더·설명 없음)으로 빠진 것
        for name, o in old.items():
            if name not in new_state:
                (excluded if name in ignored else removed).append({"name": name})

        write_json(state_path, {"repo": repo, "commit": commit, "updated": today, "skills": new_state}, compact=True)

        meta = repo_meta(repo) or {k: prev_src.get(sid, {}).get(k) for k in ("stars", "forks", "pushed_at")}
        prev_stars = prev_src.get(sid, {}).get("stars")

        def entry(s):
            return {
                "id": f"{sid}/{s['name']}",
                "name": s["name"],
                "source": sid,
                "description": s["description"],
                "url": f"https://github.com/{repo}" if s["path"] in (".", "") else f"https://github.com/{repo}/tree/{branch}/{s['path']}",
                "first_seen": s["first_seen"],
                "last_changed": s["last_changed"],
            }

        if src.get("index", "full") == "full":
            catalog_skills.extend(entry(s) for s in skills)

        catalog_sources.append({
            "id": sid, "repo": repo, "label": src.get("label", repo), "kind": src.get("kind", "community"),
            "index": src.get("index", "full"), "url": f"https://github.com/{repo}", "pinned": bool(src.get("pinned")),
            "skill_count": len(skills), "commit": commit, "branch": branch, **meta,
        })
        changes.append({
            "source": sid, "repo": repo, "kind": src.get("kind", "community"), "index": src.get("index", "full"),
            "baseline": baseline, "skill_count": len(skills),
            "stars": meta.get("stars"), "stars_delta": (meta.get("stars") - prev_stars)
            if isinstance(meta.get("stars"), int) and isinstance(prev_stars, int) else None,
            "added": [entry(s) for s in added],
            "updated": [{**entry(s), "desc_changed": s["desc_changed"]} for s in updated],
            "removed": [{"id": f"{sid}/{r['name']}", "name": r["name"]} for r in removed],
            "excluded": [{"id": f"{sid}/{r['name']}", "name": r["name"]} for r in excluded],
        })

    catalog = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "date": today,
        "sources": catalog_sources,
        "skills": sorted(catalog_skills, key=lambda s: s["id"]),
    }
    write_json(DATA / "catalog.json", catalog, compact=True)

    if args.no_history:
        print(f"done (no history): {len(catalog_skills)} indexed skills")
        return
    history = {"date": today, "sources": changes}
    write_json(DATA / "history" / f"{today}.json", history)
    write_json(DATA / "history" / "latest.json", history)
    files = sorted(p.stem for p in (DATA / "history").glob("????-??-??.json"))
    write_json(DATA / "history" / "index.json", {"dates": files[::-1]})

    n_add = sum(len(c["added"]) for c in changes)
    n_upd = sum(len(c["updated"]) for c in changes)
    print(f"done: {len(catalog_skills)} indexed skills, +{n_add} added, ~{n_upd} updated")


if __name__ == "__main__":
    main()
