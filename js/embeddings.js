import { cosineSimilarity } from './logic.js';

// 모델은 Worker가 주입합니다. 테스트에서는 가짜 extractor를 사용해 네트워크 없이 확인합니다.
export function createNameScorer(extractor) {
  // 명칭 조합이 바뀌면 다시 계산합니다. 사용자 입력 문장은 캐시하지 않습니다.
  const positionEmbeddings = new Map();
  const embed = async text => {
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    return output.data;
  };

  return async (text, positions) => {
    const queryEmbedding = await embed(`query: ${text.trim()}`);
    const scores = {};
    for (const position of positions) {
      const passage = `passage: ${position.특기명}. ${position.모집구분}. ${(position.linkedNames ?? []).join(', ')}`;
      if (!positionEmbeddings.has(passage)) positionEmbeddings.set(passage, await embed(passage));
      const similarity = cosineSimilarity(queryEmbedding, positionEmbeddings.get(passage));
      if (similarity === null) throw new Error('유사도 계산 실패');
      scores[position.id] = similarity;
    }
    return scores;
  };
}
