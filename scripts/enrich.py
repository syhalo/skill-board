#!/usr/bin/env python3
"""catalog.json 의 각 스킬에 카테고리(cat)와 한국어 한 줄 요약(ko)을 붙인다.

1) data/enrich/ko.json 캐시에 있으면 그대로 사용 (설명이 바뀌면 다시 생성)
2) 없으면 키워드 규칙(config/categories.yaml)으로 카테고리 자동 분류
3) ANTHROPIC_API_KEY 가 있으면 Claude 로 한국어 요약 + 카테고리를 만들어 캐시에 저장
   (없으면 영어 설명 그대로 표시. 비용 상한: --max 개수)

사용법: python scripts/enrich.py [--max 1500]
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
BATCH = 40
MODEL = os.environ.get("SKILL_BOARD_MODEL", "claude-opus-5-5")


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
                        "cat": {"type": "string", "enum": [c["id"] for c in cats]},
                    },
                    "required": ["id", "ko", "cat"],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["items"],
        "additionalProperties": False,
    }
    payload = "\n".join(json.dumps({"id": s["id"], "name": s["name"], "description": s["description"]}, ensure_ascii=False) for s in items)
    resp = client.messages.create(
        model=MODEL,
        max_tokens=16000,
        output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        system=(
            "You label AI agent skills for a Korean developer's dashboard. For each skill return:\n"
            "- ko: one natural Korean sentence (max ~60 characters) saying what the skill does / when to use it. "
            "Keep product names (BigQuery, Figma, etc.) in English. No trailing period needed.\n"
            "- cat: the single best category id from this list:\n" + cat_lines
        ),
        messages=[{"role": "user", "content": payload}],
    )
    if resp.stop_reason == "refusal":
        print("  ! refusal, skipping batch", file=sys.stderr)
        return {}
    text = next((b.text for b in resp.content if b.type == "text"), "{}")
    return {it["id"]: it for it in json.loads(text).get("items", [])}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--max", type=int, default=1500, help="이번 실행에서 LLM 으로 처리할 최대 스킬 수")
    args = ap.parse_args()

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    cats, compiled = load_categories()
    valid = {c["id"] for c in cats}

    todo = []
    for s in catalog["skills"]:
        hh = h(s.get("description", ""))
        hit = cache.get(s["id"])
        if hit and hit.get("h") == hh:
            s["ko"] = hit.get("ko") or None
            s["cat"] = hit.get("cat") if hit.get("cat") in valid else classify(s, compiled)
        else:
            s["cat"] = classify(s, compiled)
            s.pop("ko", None)
            todo.append(s)

    if todo and os.environ.get("ANTHROPIC_API_KEY"):
        # 공식 저장소 먼저
        kind = {src["id"]: src["kind"] for src in catalog["sources"]}
        todo.sort(key=lambda s: (kind.get(s["source"]) != "official", s["id"]))
        todo = todo[: args.max]
        print(f"LLM enrich: {len(todo)} skills with {MODEL}")
        for i in range(0, len(todo), BATCH):
            chunk = todo[i : i + BATCH]
            try:
                out = llm_enrich(chunk, cats)
            except Exception as e:  # noqa: BLE001
                print(f"  ! batch {i}: {e}", file=sys.stderr)
                continue
            for s in chunk:
                r = out.get(s["id"])
                if not r:
                    continue
                s["ko"] = r["ko"].strip()
                s["cat"] = r["cat"] if r["cat"] in valid else s["cat"]
                cache[s["id"]] = {"h": h(s.get("description", "")), "ko": s["ko"], "cat": s["cat"]}
            print(f"  {min(i + BATCH, len(todo))}/{len(todo)}")
    elif todo:
        print(f"{len(todo)} skills without Korean summary (set ANTHROPIC_API_KEY to generate)")

    catalog["categories"] = [{k: c[k] for k in ("id", "label", "emoji", "color")} for c in cats]
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(dict(sorted(cache.items())), ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    from collections import Counter
    print("categories:", dict(Counter(s["cat"] for s in catalog["skills"]).most_common()))
    print("with ko:", sum(1 for s in catalog["skills"] if s.get("ko")))


if __name__ == "__main__":
    main()
