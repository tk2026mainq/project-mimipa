// 공식 지원 자격과 무관한 탐색용 일치 개수입니다. 입력 배열은 변경하지 않습니다.
export function matchPositions(positions, conditions = {}) {
  const { major = '', certificates = [], interests = [], branch = '육군' } = conditions;
  const selectedCertificates = new Set(certificates);
  const selectedInterests = new Set(interests);
  const hasConditions = Boolean(major || selectedCertificates.size || selectedInterests.size);
  return positions
    .filter(position => position.군종 === branch)
    .map(position => {
      const reasons = [];
      if (major && position.관련전공.includes(major)) reasons.push(`전공 일치: ${major}`);
      for (const certificate of new Set(position.관련자격)) {
        if (selectedCertificates.has(certificate)) reasons.push(`자격·면허 일치: ${certificate}`);
      }
      if (selectedInterests.has(position.분야)) reasons.push(`관심 업무 일치: ${position.분야}`);
      return { position, score: reasons.length, reasons };
    })
    .filter(result => !hasConditions || result.score > 0)
    .sort((a, b) => b.score - a.score);
}

// E5의 코사인 유사도 참고 구간입니다. 검증된 정확도나 지원 확률이 아닙니다.
export function similarityBucket(similarity) {
  if (!Number.isFinite(similarity) || similarity < -1 || similarity > 1) return null;
  if (similarity >= 0.85) return '높음';
  if (similarity >= 0.75) return '보통';
  return '낮음';
}

// 규칙으로 추린 후보만 받습니다. AI 가산값은 0~0.5로 일치 개수 1개를 넘지 않습니다.
export function blendSimilarity(results, similarities = {}) {
  return results.map(result => {
    const similarity = similarities?.[result.position.id];
    const bucket = similarityBucket(similarity);
    if (!bucket) return result;
    return {
      ...result,
      rankingScore: result.score + (similarity + 1) / 4,
      reasons: [...result.reasons, `AI 설명 유사도: ${bucket}`]
    };
  }).sort((a, b) => (b.rankingScore ?? b.score) - (a.rankingScore ?? a.score));
}

export function cosineSimilarity(left, right) {
  if (!left?.length || left.length !== right?.length) return null;
  let dot = 0, leftSquared = 0, rightSquared = 0;
  for (let index = 0; index < left.length; index++) {
    const a = left[index], b = right[index];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    dot += a * b;
    leftSquared += a * a;
    rightSquared += b * b;
  }
  const norm = Math.sqrt(leftSquared) * Math.sqrt(rightSquared);
  if (!norm || !Number.isFinite(norm) || !Number.isFinite(dot)) return null;
  return Math.max(-1, Math.min(1, dot / norm));
}

export const COMPARE_LIMIT = 3;

export function normalizeCompare(ids, validIds) {
  if (!Array.isArray(ids)) return [];
  const valid = new Set(validIds);
  return [...new Set(ids)].filter(id => typeof id === 'string' && valid.has(id)).slice(0, COMPARE_LIMIT);
}

export function toggleCompare(ids, id, validIds) {
  const current = normalizeCompare(ids, validIds);
  if (!validIds.includes(id)) return { ids: current, status: 'invalid' };
  if (current.includes(id)) return { ids: current.filter(value => value !== id), status: 'removed' };
  if (current.length >= COMPARE_LIMIT) return { ids: current, status: 'full' };
  return { ids: [...current, id], status: 'added' };
}
