// 스킬마다 "이름 + 한글 요약 + 상세(무엇/언제) + 영어 설명" 을 벡터로 바꿔 data/embed/ 에 저장한다.
// 바뀐 스킬만 다시 계산한다 (텍스트 해시 비교). 사용: node scripts/embed/embed.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MODEL, DTYPE, DIM, loadExtractor, embed } from "./common.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const D = (p) => path.join(ROOT, "data", p);
const OUT = D("embed");
fs.mkdirSync(OUT, { recursive: true });

const catalog = JSON.parse(fs.readFileSync(D("catalog.json"), "utf8"));
const detail = {};
for (const f of fs.readdirSync(D("detail"))) Object.assign(detail, JSON.parse(fs.readFileSync(D(`detail/${f}`), "utf8")));

export function docText(s, d) {
  const parts = [
    s.name.replace(/[-_]/g, " "),
    s.ko || "",
    d?.what || "",
    d?.when || "",
    (s.description || "").slice(0, 400),
  ];
  return "passage: " + parts.filter(Boolean).join(". ");
}

const ids = catalog.skills.map((s) => s.id);
const texts = catalog.skills.map((s) => docText(s, detail[s.id]));
const hashes = texts.map((t) => crypto.createHash("sha1").update(t).digest("hex").slice(0, 12));

// 이전 결과 재사용
const prev = new Map();
try {
  const meta = JSON.parse(fs.readFileSync(path.join(OUT, "meta.json"), "utf8"));
  if (meta.model === MODEL && meta.dtype === DTYPE && meta.dim === DIM) {
    const buf = fs.readFileSync(path.join(OUT, "vectors.bin"));
    const v = new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    meta.hashes.forEach((h, i) => prev.set(h, v.subarray(i * DIM, (i + 1) * DIM)));
  }
} catch { /* 처음 실행 */ }

const vec = new Int8Array(ids.length * DIM);
const todo = new Map(); // hash -> text (같은 텍스트는 한 번만 계산)
hashes.forEach((h, i) => { if (!prev.has(h)) todo.set(h, texts[i]); });
console.log(`skills ${ids.length}, reuse ${ids.length - [...hashes].filter((h) => todo.has(h)).length}, new texts ${todo.size}`);

const fresh = new Map();
if (todo.size) {
  const extractor = await loadExtractor();
  const items = [...todo.entries()];
  const B = 32;
  for (let i = 0; i < items.length; i += B) {
    const batch = items.slice(i, i + B);
    const out = await embed(extractor, batch.map(([, t]) => t));
    batch.forEach(([h], k) => fresh.set(h, Int8Array.from(out[k], (x) => Math.max(-127, Math.min(127, Math.round(x * 127))))));
    if ((i / B) % 20 === 0) console.log(`  ${Math.min(i + B, items.length)} / ${items.length}`);
  }
}
hashes.forEach((h, i) => vec.set(prev.get(h) || fresh.get(h), i * DIM));

fs.writeFileSync(path.join(OUT, "vectors.bin"), Buffer.from(vec.buffer));
fs.writeFileSync(path.join(OUT, "meta.json"), JSON.stringify({ model: MODEL, dtype: DTYPE, dim: DIM, scale: 127, count: ids.length, ids, hashes }));
console.log(`wrote data/embed (${(vec.byteLength / 1e6).toFixed(1)} MB)`);
