#!/usr/bin/env python3
"""catalog.json 의 각 스킬에 카테고리(cat)와 한국어 한 줄 요약(ko)을 붙인다.

1) data/enrich/ko.json 캐시에 있으면 그대로 사용 (설명이 바뀌면 다시 생성)
2) 없으면 키워드 규칙(config/categories.yaml)으로 카테고리 자동 분류
3) ANTHROPIC_API_KEY 가 있으면 Claude 로 한국어 한 줄 요약 + 상세 설명(무엇/언제/사용법/예시) + 카테고리를
   만들어 캐시에 저장. 상세 설명은 data/detail/<source>.json 으로 분리 (없으면 영어 원문 표시)

사용법: python scripts/enrich.py [--max 0]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "data" / "catalog.json"
CACHE = ROOT / "data" / "enrich" / "ko.json"
BATCH = 25
WORKERS = 6
MODEL = os.environ.get("SKILL_BOARD_MODEL") or "claude-opus-5-5"
DETAIL_DIR = ROOT / "data" / "detail"


def h(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]


def load_categories():
    cats = yaml.safe_load((ROOT / "config" / "categories.yaml").read_text(encoding="utf-8"))["categories"]
    compiled = []
    for c in cats:
        pats = [re.compile(r"(?<![a-z0-9])" + re.escape(k.lower()) + r"s?(?![a-z0-9])") for k in c.get("keywords", [])]
        compiled.append((c, pats))
    return cats, compiled


def classify(skill: dict, compiled, full: bool = False) -> str:
    name = skill["name"].lower().replace("-", " ").replace("_", " ")
    desc = skill.get("description", "").lower()
    desc = desc if full else desc[:240]
    best, best_score = "etc", 0
    for c, pats in compiled:
        score = 0
        for p in pats:
            if p.search(name):
                score += 3
            if c["id"] != "meta" and p.search(desc):  # meta(스킬/플러그인)는 설명에 흔해서 이름만 본다
                score += 1
        if score > best_score:
            best, best_score = c["id"], score
    if best == "etc" and not full:
        return classify(skill, compiled, full=True)
    return best


FALLBACK_MODELS = {"claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"}


def llm_enrich(items: list[dict], cats: list[dict]) -> dict:
    import anthropic

    client = anthropic.Anthropic()
    cat_lines = "\n".join(f"- {c['id']}: {c['label']}" for c in cats)
    schema = {
        "type": "object",
        "properties": {
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "ko": {"type": "string"},
                        "what": {"type": "string"},
                        "when": {"type": "string"},
                        "how": {"type": "string"},
                        "example": {"type": "string"},
                        "cat": {"type": "string", "enum": [c["id"] for c in cats]},
                    },
                    "required": ["id", "ko", "what", "when", "how", "example", "cat"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["items"],
        "additionalProperties": False,
    }
    payload = "\n".join(json.dumps({"id": s["id"], "name": s["name"], "description": s["description"]}, ensure_ascii=False) for s in items)
    kwargs = dict(
        model=MODEL,
        max_tokens=20000,
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        system=(
            "You write Korean explanations of AI agent skills (SKILL.md) for a public Korean skill directory. "
            "Readers are Korean developers and non-developers browsing for skills. For each skill return:\n"
            "- ko: one short, plain Korean sentence (max ~50 chars) saying what it does. No trailing period.\n"
            "- what: 1-2 Korean sentences: what this skill is and what it produces.\n"
            "- when: 1 Korean sentence: when / for what situation to use it.\n"
            "- how: 1-2 Korean sentences: how to use it after installing (what to ask the agent, needed inputs, tools/accounts it needs).\n"
            "- example: one realistic example request in Korean a user could type to the agent.\n"
            "- cat: the single best category id from this list:\n" + cat_lines + "\n"
            "Keep product and file-format names (BigQuery, Figma, Mermaid, .drawio) in English. "
            "Base everything only on the given description; do not invent features."
        ),
        messages=[{"role": "user", "content": payload}],
    )
    if MODEL in FALLBACK_MODELS:
        resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
    else:
        resp = client.messages.create(**kwargs)
    if resp.stop_reason in ("refusal", "max_tokens"):
        print(f"  ! {resp.stop_reason}, skipping batch", file=sys.stderr)
        return {}
    text = next((b.text for b in resp.content if b.type == "text"), "{}")
    return {it["id"]: it for it in json.loads(text).get("items", [])}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=0, help="이번 실행에서 LLM 으로 처리할 최대 스킬 수 (0 = 전부)")
    args = ap.parse_args()

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    cats, compiled = load_categories()
    valid = {c["id"] for c in cats}

    todo = []
    for s in catalog["skills"]:
        hh = h(s.get("description", ""))
        hit = cache.get(s["id"])
        rule = classify(s, compiled)
        if hit and (hit.get("ko") or hit.get("d")):
            # 한 번 만든 한글 설명은 다시 만들지 않는다. 원문 설명이 바뀌면 stale 표시만 남긴다.
            if hit.get("h") != hh:
                hit["stale"] = True
            s["ko"] = hit.get("ko") or None
            s["cat"] = hit.get("cat") if hit.get("cat") in valid else rule
            if rule == "diagram":  # 다이어그램류는 규칙 분류를 우선 (검색·탐색 편의)
                s["cat"] = "diagram"
            if not hit.get("d"):
                todo.append(s)  # 한 줄 요약만 있고 상세 설명이 없는 경우
        else:
            s["cat"] = rule
            s.pop("ko", None)
            todo.append(s)

    if todo and os.environ.get("ANTHROPIC_API_KEY"):
        from concurrent.futures import ThreadPoolExecutor, as_completed

        kind = {src["id"]: src["kind"] for src in catalog["sources"]}
        todo.sort(key=lambda s: (kind.get(s["source"]) != "official", -(s.get("installs") or 0), s["id"]))
        if args.max:
            todo = todo[: args.max]
        chunks = [todo[i : i + BATCH] for i in range(0, len(todo), BATCH)]
        print(f"LLM enrich: {len(todo)} skills, {len(chunks)} batches with {MODEL}")
        done = 0
        with ThreadPoolExecutor(WORKERS) as ex:
            futs = {ex.submit(llm_enrich, c, cats): c for c in chunks}
            for f in as_completed(futs):
                chunk = futs[f]
                try:
                    out = f.result()
                except Exception as e:  # noqa: BLE001
                    print(f"  ! batch failed: {e}", file=sys.stderr)
                    continue
                for s in chunk:
                    r = out.get(s["id"])
                    if not r:
                        continue
                    old = cache.get(s["id"]) or {}
                    keep_ko = old.get("h") == h(s.get("description", "")) and old.get("ko")
                    s["ko"] = keep_ko or r["ko"].strip()
                    if not keep_ko:
                        s["cat"] = r["cat"] if r["cat"] in valid else s["cat"]
                    cache[s["id"]] = {
                        "h": h(s.get("description", "")), "ko": s["ko"], "cat": s["cat"],
                        "d": {k: r[k].strip() for k in ("what", "when", "how", "example")},
                    }
                done += 1
                if done % 10 == 0 or done == len(chunks):
                    print(f"  {done}/{len(chunks)} batches")
                    save_cache(cache)  # 중간 저장 (작업이 끊겨도 진행분 보존)
    elif todo:
        print(f"{len(todo)} skills without Korean detail (set ANTHROPIC_API_KEY to generate)")

    catalog["categories"] = [{k: c[k] for k in ("id", "label", "emoji", "color")} for c in cats]
    save_cache(cache)
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    # 클릭 시 보여줄 상세 설명: 소스별 파일로 분리 (카탈로그를 가볍게 유지)
    DETAIL_DIR.mkdir(parents=True, exist_ok=True)
    per = {}
    for s in catalog["skills"]:
        d = (cache.get(s["id"]) or {}).get("d")
        if d:
            per.setdefault(s["source"], {})[s["id"]] = d
    for f in DETAIL_DIR.glob("*.json"):
        if f.stem not in per:
            f.unlink()
    for sid, m in per.items():
        (DETAIL_DIR / f"{sid}.json").write_text(json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    from collections import Counter
    print("categories:", dict(Counter(s["cat"] for s in catalog["skills"]).most_common()))
    print("with ko:", sum(1 for s in catalog["skills"] if s.get("ko")), "/ with detail:", sum(len(m) for m in per.values()))


def save_cache(cache: dict):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(dict(sorted(cache.items())), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
