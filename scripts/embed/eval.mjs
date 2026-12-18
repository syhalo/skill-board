// 자연어 검색어 평가용: 검색어 벡터를 저장해 두면 사이트와 같은 결합 점수를 로컬에서 재현해 볼 수 있다.
// 사용: node scripts/embed/eval.mjs  → data/embed/eval-queries.json, data/embed/eval.md
import fs from "node:fs";
import path from "node:path";
import { DIM, loadExtractor, embed } from "./common.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const OUT = path.join(ROOT, "data", "embed");
const queries = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "queries.json"), "utf8"));
const meta = JSON.parse(fs.readFileSync(path.join(OUT, "meta.json"), "utf8"));
const buf = fs.readFileSync(path.join(OUT, "vectors.bin"));
const V = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "catalog.json"), "utf8"));
const byId = new Map(catalog.skills.map((s) => [s.id, s]));

const extractor = await loadExtractor();
const qv = await embed(extractor, queries.map((q) => "query: " + q));
const lines = ["# 의미 검색 평가 (임베딩만, 키워드 결합 전)", ""];
queries.forEach((q, qi) => {
  const scores = meta.ids.map((id, i) => {
    let dot = 0; for (let k = 0; k < DIM; k++) dot += qv[qi][k] * V[i * DIM + k];
    return [id, dot / 127];
  }).sort((a, b) => b[1] - a[1]).slice(0, 10);
  lines.push(`## ${q}`, ...scores.map(([id, sc]) => `- ${sc.toFixed(3)} ${id} — ${byId.get(id)?.ko || ""}`), "");
});
fs.writeFileSync(path.join(OUT, "eval.md"), lines.join("\n"));
fs.writeFileSync(path.join(OUT, "eval-queries.json"), JSON.stringify(Object.fromEntries(queries.map((q, i) => [q, qv[i].map((x) => +x.toFixed(4))]))));
console.log(lines.slice(0, 40).join("\n"));
