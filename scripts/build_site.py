#!/usr/bin/env python3
"""GitHub Pages 용 정적 사이트를 _site/ 에 만든다.

- site/* 복사
- data/ (catalog, history) 복사  → useUpstreamData=false 일 때 사용
- digest/ 복사
- personal/*.yaml → _site/personal/*.json  (파일이 없으면 건너뜀 = 브라우저 저장소만 사용)
"""
import json
import os
import shutil
import time
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "_site"


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "site", OUT)
    for d in ("data/history", "data/detail", "data/embed", "digest"):
        if (ROOT / d).exists():
            shutil.copytree(ROOT / d, OUT / d)
    for f in ("data/catalog.json", "data/sources-report.json"):
        if (ROOT / f).exists():
            shutil.copy2(ROOT / f, OUT / f)
    (OUT / "personal").mkdir(exist_ok=True)
    # 내 스택/관심사는 공개하지 않는다 (방문자 각자 브라우저에 저장). mentions 만 선택적으로 공개.
    publish = ["mentions"]
    if os.environ.get("PUBLISH_MY_STACK") == "true":
        publish.append("my-stack")
    for name in publish:
        src = ROOT / "personal" / f"{name}.yaml"
        if src.exists():
            obj = yaml.safe_load(src.read_text(encoding="utf-8")) or {}
            (OUT / "personal" / f"{name}.json").write_text(
                json.dumps(obj, ensure_ascii=False, default=str), encoding="utf-8")
    # 캐시 무효화: 배포마다 정적 파일 URL에 버전 붙이기
    ver = os.environ.get("GITHUB_SHA", "")[:8] or str(int(time.time()))
    idx = OUT / "index.html"
    html = idx.read_text(encoding="utf-8")
    for f in ("style.css", "config.js", "app.js"):
        html = html.replace(f'"{f}"', f'"{f}?v={ver}"')
    idx.write_text(html, encoding="utf-8")
    (OUT / ".nojekyll").write_text("")
    print(f"built {OUT}")


if __name__ == "__main__":
    main()
