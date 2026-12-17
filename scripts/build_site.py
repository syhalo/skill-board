#!/usr/bin/env python3
"""GitHub Pages 용 정적 사이트를 _site/ 에 만든다.

- site/* 복사
- data/ (catalog, history) 복사  → useUpstreamData=false 일 때 사용
- digest/ 복사
- personal/*.yaml → _site/personal/*.json  (파일이 없으면 건너뜀 = 브라우저 저장소만 사용)
"""
import json
import shutil
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "site", OUT)
    for d in ("data/history", "digest"):
        if (ROOT / d).exists():
            shutil.copytree(ROOT / d, OUT / d)
    if (ROOT / "data/catalog.json").exists():
        shutil.copy2(ROOT / "data/catalog.json", OUT / "data/catalog.json")
    (OUT / "personal").mkdir(exist_ok=True)
    for name in ("my-stack", "mentions", "profile"):
        src = ROOT / "personal" / f"{name}.yaml"
        if src.exists():
            obj = yaml.safe_load(src.read_text(encoding="utf-8")) or {}
            (OUT / "personal" / f"{name}.json").write_text(
                json.dumps(obj, ensure_ascii=False, default=str), encoding="utf-8")
    (OUT / ".nojekyll").write_text("")
    print(f"built {OUT}")


if __name__ == "__main__":
    main()
