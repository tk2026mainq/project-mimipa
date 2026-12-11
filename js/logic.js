export const BRANCHES = ['육군', '해군', '공군', '해병'];
export const FALLBACK = {
  unknown: '확인 필요',
  empty: '선택한 전공·자격과 일치하는 공식 연결을 확인하지 못했습니다. 지원 불가라는 뜻은 아닙니다. 병무청 지원가능분야 검색에서 확인해 주세요.',
  links: '이 특기의 인정 목록을 확인하지 못했습니다. 병무청 지원요건 검색에서 전공·자격을 확인해 주세요.',
  unjoined: '모집 조건 정보와 연결되지 않음',
  condition: '신체조건의 값·단위·적용 회차를 확인하지 못했습니다. 병무청의 해당 특기 안내를 확인해 주세요.',
  interview: '면접 여부를 확인할 공식 값을 확보하지 못했습니다. 면접이 없다고 안내할 수 없습니다.',
  annual: '연간 모집 여부와 현재 접수 가능 여부를 확인하지 못했습니다. 병무청 모집계획에서 접수기간을 확인해 주세요.',
  schedule: '최신 모집 일정을 확인하지 못했습니다. 날짜를 추정하지 않으며, 병무청 모집계획으로 안내합니다.',
  work: '확인된 업무 설명 데이터가 없어 업무 내용을 작성할 수 없습니다. 병무청 공식 설명으로 안내합니다.',
  compare: '두 특기를 같은 기준으로 비교할 자료가 부족합니다. 확인된 항목만 표시하며, 나머지는 공식 안내에서 확인해 주세요.',
  conflict: '공식 자료 사이에 차이가 있어 이 항목을 확정해 안내할 수 없습니다. 해당 회차 모집공고를 확인해 주세요.',
};

export const selectionKey = selection => JSON.stringify([selection.type, selection.name]);
const sameMeta = (a, b) => a?.complete === true && b?.complete === true &&
  ['source', 'fetchedAt', 'fetchStartedAt', 'totalCount'].every(key => a[key] === b[key]);

// Explicit report allowlist AND a live exact match. Never fall back to code-only or name-only.
export function createCatalog(d1, manifest, report) {
  const reportCurrent = sameMeta(d1.meta, report.sources?.[0]) && sameMeta(manifest.meta, report.sources?.[1]);
  return BRANCHES.flatMap(branch => (manifest.branches[branch]?.specialties ?? []).flatMap(([code, name]) => {
    const approved = reportCurrent && report.branches?.[branch]?.matches?.find(m => m.code === code && m.name === name);
    const matches = approved ? d1.specialties.filter(s => s.군 === branch && s.특기코드 === code && s.특기명 === name && approved.recruitments.includes(s.모집구분)) : [];
    return (matches.length ? matches : [null]).map(specialty => ({
      id: JSON.stringify([branch, code, name, specialty?.모집구분 ?? null]),
      군: branch, 특기코드: code, 특기명: name, 모집구분: specialty?.모집구분 ?? '', specialty,
    }));
  }));
}

export function matchPositions(positions, conditions = {}, rows = []) {
  const { branch = '육군', selected = [], recruitment = '' } = conditions;
  const keys = new Set(selected.map(selectionKey));
  return positions.filter(p => p.군 === branch && (!recruitment || p.모집구분 === recruitment)).map(position => {
    const links = rows.filter(row => row.branch === branch && row.code === position.특기코드 && row.specialty === position.특기명 && keys.has(selectionKey(row)));
    const unique = [...new Map(links.map(row => [JSON.stringify(row), row])).values()];
    return { position, links: unique, score: new Set(unique.map(selectionKey)).size };
  }).filter(result => !keys.size || result.score > 0).sort(compareCandidates);
}

const relationPriority = result => result.links.some(row => row.relation === '직접') ? 2
  : result.links.some(row => row.relation === '간접') ? 1 : 0;

// Candidate, detail and comparison views share the same exact matches for each branch.
export function createProfileQueries(positions, lookup, onSettled) {
  const byBranch = new Map();
  return {
    get(branch, selected) {
      const key = JSON.stringify(selected.map(selectionKey));
      const cached = byBranch.get(branch);
      if (cached?.key === key) return cached;

      const query = { key, status: 'loading', results: [] };
      byBranch.set(branch, query);
      const selections = selected.map(({ type, name }) => ({ type, name }));
      async function load() {
        try {
          const groups = await Promise.all(selections.map(item => lookup(branch, item)));
          if (byBranch.get(branch) !== query) return;
          query.results = matchPositions(positions, { branch, selected: selections }, groups.flat());
          query.status = 'ready';
        } catch {
          if (byBranch.get(branch) !== query) return;
          query.status = 'failed';
        }
        onSettled(branch, query);
      }
      load();
      return query;
    },
    retry(branch) { byBranch.delete(branch); },
  };
}

// Presentation order only: an exact approved join is never an eligibility judgment.
export function compareCandidates(a, b) {
  return Number(Boolean(b.position.specialty)) - Number(Boolean(a.position.specialty)) ||
    relationPriority(b) - relationPriority(a) || b.score - a.score ||
    (b.rankingScore ?? b.score) - (a.rankingScore ?? a.score);
}

export function filterCandidates(results, { recruitment = '', joinedOnly = false } = {}) {
  return results.filter(({ position }) => (!joinedOnly || position.specialty) &&
    (!recruitment || position.모집구분 === recruitment));
}

// Counts use the same name-matched pool; the toggle narrows that pool before chips count it.
export function recruitmentGroups(results, joinedOnly = false) {
  const counts = new Map();
  for (const { position } of filterCandidates(results, { joinedOnly })) {
    if (position.모집구분) counts.set(position.모집구분, (counts.get(position.모집구분) ?? 0) + 1);
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b, 'ko'));
}

export function searchNames(names, query, selected = [], type = '', limit = 30) {
  // Only autocomplete matching is relaxed; the selected value is always the exact official name.
  const needle = query.trim().toLocaleLowerCase('ko');
  if (!needle) return [];
  const chosen = new Set(selected.filter(s => s.type === type).map(s => s.name));
  const results = names.filter(name => !chosen.has(name) && name.toLocaleLowerCase('ko').includes(needle));
  return results.sort((a, b) => Number(b === query) - Number(a === query)).slice(0, limit);
}

// 목록에서 고르지 않고 Enter만 눌렀을 때 담을 후보: 입력과 똑같은 공식 이름, 아니면 후보가 하나뿐일 때 그 이름.
// 여러 후보 중 하나를 짐작해 고르지 않는다(공식 이름만 담는다는 원칙 유지).
export function enterSuggestion(suggestions, query) {
  const typed = query.trim();
  const exact = suggestions.indexOf(typed);
  if (exact >= 0) return exact;
  return suggestions.length === 1 ? 0 : -1;
}

export function latestSchedules(specialty) {
  const schedules = specialty?.모집일정 ?? [];
  if (!schedules.length) return [];
  const latest = [...schedules].sort((a, b) => (b.접수시작 || '').localeCompare(a.접수시작 || ''))[0].접수시작;
  return schedules.filter(s => s.접수시작 === latest);
}

// E5의 코사인 유사도 참고 구간입니다. 검증된 정확도나 지원 확률이 아닙니다.
export function similarityBucket(similarity) {
  if (!Number.isFinite(similarity) || similarity < -1 || similarity > 1) return null;
  if (similarity >= 0.85) return '높음';
  if (similarity >= 0.75) return '보통';
  return '낮음';
}

// AI breaks ties only after joined status, direct/indirect relation and linked-name count.
export function blendSimilarity(results, similarities = {}) {
  return results.map(result => {
    const similarity = similarities?.[result.position.id];
    const bucket = similarityBucket(similarity);
    if (!bucket) return result;
    return {
      ...result,
      rankingScore: result.score + (similarity + 1) / 4,
      aiLabel: `AI 명칭 유사도: ${bucket}`
    };
  }).sort(compareCandidates);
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
