import { cosineSimilarity } from './logic.js';

// 사용자 질의는 캐시하지 않고, 비교 대상의 임베딩만 재사용합니다.
function createScorer(extractor) {
  const embeddings = new Map();
  const embed = async text => {
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return output.data;
  };

  return async (text, examples) => {
    const queryEmbedding = await embed(`query: ${text.trim()}`);
    const scores = {};
    for (const { id, input } of examples) {
      if (!embeddings.has(input)) embeddings.set(input, await embed(input));
      const similarity = cosineSimilarity(queryEmbedding, embeddings.get(input));
      if (similarity === null) throw new Error('유사도 계산 실패');
      scores[id] = similarity;
    }
    return scores;
  };
}

export function createNameScorer(extractor) {
  const score = createScorer(extractor);
  return (text, positions) => score(text, positions.map(position => ({
    id: position.id,
    input: `passage: ${position.특기명}. ${position.모집구분}. ${(position.linkedNames ?? []).join(', ')}`,
  })));
}

export function createExampleScorer(extractor) {
  const score = createScorer(extractor);
  return (text, examples) => score(text, examples.map(({ id, text }) => ({ id, input: `query: ${text}` })));
}
