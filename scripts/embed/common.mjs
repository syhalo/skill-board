// 사이트(site/app.js)와 반드시 같은 모델·설정을 써야 검색어와 스킬 벡터를 비교할 수 있다.
export const MODEL = "Xenova/multilingual-e5-small";
export const DTYPE = "q8";
export const DIM = 384;

import { pipeline, env } from "@huggingface/transformers";
env.cacheDir = process.env.HF_CACHE || ".hf-cache";

export async function loadExtractor() {
  return pipeline("feature-extraction", MODEL, { dtype: DTYPE });
}
// e5 모델 규칙: 문서는 "passage: ", 검색어는 "query: " 로 시작
export async function embed(extractor, texts) {
  const out = await extractor(texts, { pooling: "mean", normalize: true });
  return out.tolist();
}
