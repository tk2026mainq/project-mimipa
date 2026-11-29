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
