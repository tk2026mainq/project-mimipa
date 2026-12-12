import { BRANCHES } from './logic.js';

export const PATTERNS = [
  { id: 'P01', label: '내 전공·자격으로 군사특기 찾기', examples: [
    '육군에서 컴퓨터공학 전공으로 어떤 군사특기에 지원할 수 있어?',
    '내 자격증이 연결되는 군사특기를 찾아줘.',
    '공군에서 전공이나 면허로 검토할 만한 보직을 알려줘.',
  ] },
  { id: 'P02', label: '군사특기의 전공·자격 목록', examples: [
    '공군 AI·데이터개발병에 연결된 전공과 자격증은 뭐야?',
    '이 군사특기에 인정되는 학과와 면허 목록을 보여줘.',
    '이 보직에 해당하는 자격증이나 전공이 어떤 게 있어?',
  ] },
  { id: 'P03', label: '군사특기의 신체조건', examples: [
    '공군 AI·데이터개발병의 신체조건을 보여줘.',
    '이 군사특기의 신장, 체중, 시력, 색각 조건이 궁금해.',
    '이 보직의 신체등급코드 원문은 뭐야?',
  ] },
  { id: 'P04', label: '두 군사특기 비교', examples: [
    '두 군사특기의 모집 조건과 자격증 연결을 비교해 줘.',
    '보직 두 개의 접수기간과 신체조건을 표로 비교해 줘.',
    '이 두 군사특기의 차이를 나란히 보고 싶어.',
  ] },
  { id: 'P05', label: '면접 여부', examples: [
    '공군 AI·데이터개발병은 면접을 보나요?',
    '이 군사특기에 면접 전형이 있어?',
    '이 보직 선발할 때 면접을 실시하는지 알려줘.',
  ] },
  { id: 'P06', label: '연간모집 여부', examples: [
    '공군 AI·데이터개발병은 연간모집이야?',
    '이 군사특기는 연중 모집인가요?',
    '이 보직의 연간모집여부 값이 궁금해.',
  ] },
  { id: 'P07', label: '모집 일정', examples: [
    '공군 AI·데이터개발병은 언제 접수해?',
    '이 군사특기의 최신 원서 접수 시작일과 마감일을 알려줘.',
    '이 보직 모집 일정과 입영 시기는 언제야?',
  ] },
  { id: 'P08', label: '접수현황·지원율', examples: [
    '지금 경쟁률이 몇 대 일이야?',
    '최근 접수현황과 지원율은 어디에서 봐?',
    '이번 회차에 지원한 사람이 몇 명이야?',
  ] },
  { id: 'P09', label: '군사특기 업무 설명', examples: [
    '이 군사특기에서는 무슨 일을 해?',
    '이 보직의 직무개요와 임무가 궁금해.',
    '군사특기의 업무 설명은 어디서 볼 수 있어?',
  ] },
  { id: 'P10', label: '제출서류', examples: [
    '이 군사특기에 지원할 때 어떤 서류가 필요해?',
    '제출서류 목록과 제출 방법을 알려줘.',
    '이 보직에 지원할 때 챙겨야 할 구비서류가 뭐야?',
  ] },
  { id: 'P11', label: '배점·지난회차 합격점수', examples: [
    '평가요소별 배점과 지난 회차 합격선은 어떻게 확인해?',
    '이 군사특기의 커트라인과 선발 점수 기준이 궁금해.',
    '예전 합격선보다 높으면 붙는 거야?',
  ] },
  { id: 'P12', label: '신체등급 판정기준', examples: [
    '병역판정검사 신체등급 기준은 어디서 볼 수 있어?',
    '신체검사 평가기준과 병역판정신체검사 규칙을 알려줘.',
    '개인 건강 상태에 따른 신체등급은 어디서 확인해?',
  ] },
];
export const PATTERN_EXAMPLES = PATTERNS.flatMap(({ id, examples }) => examples.map((text, index) => ({
  id: `${id}:${index}`, text,
})));

export function choosePattern(scores, { threshold = 0.80, margin = 0.015 } = {}) {
  const ranked = PATTERNS.flatMap(({ id, examples }) => {
    const similarities = examples.map((_, index) => scores?.[`${id}:${index}`])
      .filter(score => Number.isFinite(score) && score >= -1 && score <= 1);
    return similarities.length ? [{ id, score: Math.max(...similarities) }] : [];
  }).sort((a, b) => b.score - a.score);
  const [first, second] = ranked;
  return first?.score >= threshold && (!second || first.score - second.score >= margin) ? first.id : null;
}

export const findBranches = text => BRANCHES.filter(branch => text.includes(branch));
const normalize = text => text.trim().normalize('NFC').toLocaleLowerCase('ko');

// Keep distinct named spans and equally named choices. Ignore shorter names wholly inside an explicit longer name.
export function findNamedSlots(question, options, nameOf = option => option.name) {
  const text = normalize(question);
  const matches = [];
  for (const option of options) {
    const name = normalize(nameOf(option));
    if (!name) continue;
    let start = text.indexOf(name);
    while (start !== -1) {
      const end = start + name.length;
      if (name.length > 1 || !/[\p{L}\p{N}]/u.test((text[start - 1] ?? '') + (text[end] ?? ''))) {
        matches.push({ start, end, option });
      }
      start = text.indexOf(name, start + 1);
    }
  }
  // The question is at most 500 characters. At each start, keep the furthest containing span.
  const endAtStart = new Map();
  for (const { start, end } of matches) endAtStart.set(start, Math.max(end, endAtStart.get(start) ?? 0));
  const spans = [...endAtStart].sort(([left], [right]) => left - right);
  let furthest = 0;
  const visible = new Map();
  for (const [start, end] of spans) {
    if (end > furthest) visible.set(start, end);
    furthest = Math.max(furthest, end);
  }
  const ordered = matches.filter(({ start, end }) => visible.get(start) === end).sort((a, b) => a.start - b.start);
  return [...new Set(ordered.map(match => match.option))];
}

const identityKey = p => JSON.stringify([p.군, p.특기코드, p.특기명]);

export function adviceCatalog(d1, positions) {
  const d2 = positions.map(p => ({ ...p, eligibility: true }));
  const joined = new Set(d2.filter(p => p.specialty).map(p => p.id));
  const d1Only = d1.specialties.flatMap(specialty => {
    const { 군, 특기코드, 특기명, 모집구분 } = specialty;
    const id = JSON.stringify([군, 특기코드, 특기명, 모집구분]);
    return joined.has(id) ? [] : [{ id, 군, 특기코드, 특기명, 모집구분, specialty, eligibility: false }];
  });
  return [...d2, ...d1Only];
}

export function specialtyOptions(catalog, pattern, branches) {
  const pool = catalog.filter(p => !branches.length || branches.includes(p.군));
  if (pattern === 'P02') {
    // D2 supplies one list per branch/code/name, regardless of the D1 recruitment category.
    return [...new Map(pool.filter(p => p.eligibility).map(p => [identityKey(p), p])).values()];
  }
  if (pattern === 'P04') return pool;
  const withD1 = new Set(pool.filter(p => p.specialty).map(identityKey));
  return pool.filter(p => p.specialty || !withD1.has(identityKey(p)));
}

export function findSpecialties(question, catalog, pattern) {
  const options = specialtyOptions(catalog, pattern, findBranches(question));
  const matches = findNamedSlots(question, options, p => p.특기명);
  // Distinct rows of a single name remain ambiguous, including comparisons.
  const unique = matches.filter(p => matches.filter(other => normalize(other.특기명) === normalize(p.특기명)).length === 1);
  const expected = pattern === 'P04' ? 2 : 1;
  return { options, matches, selected: matches.length > expected ? [] : unique };
}

export const specialtyLabel = (p, includeRecruitment = true) =>
  `${p.군} · ${p.특기명} · ${p.특기코드}${includeRecruitment ? ` · ${p.모집구분 || '모집구분 확인 필요'}` : ''}`;

// 자동입력 제안용: 질문 속 공식 이름을 낱말 경계(앞은 글자가 아니고, 뒤는 공백·조사·'전공' 등)로만 찾는다.
const PARTICLE = /^(?:\s|$|[.,!?~)]|이|가|은|는|을|를|도|과|와|로|으로|이랑|랑|이고|인데|이에요|예요|이야|이라|라서|전공|학과|과정|자격증|자격|면허)/u;
export function mentionedNames(question, names) {
  const text = question.normalize('NFC');
  const found = [];
  for (const option of names) {
    if (option.name.length < 2) continue;
    let at = text.indexOf(option.name);
    while (at !== -1) {
      const before = text[at - 1] ?? '';
      const rest = text.slice(at + option.name.length);
      if (!/[\p{L}\p{N}]/u.test(before) && PARTICLE.test(rest)) { found.push(option); break; }
      at = text.indexOf(option.name, at + 1);
    }
  }
  // 더 긴 이름 안에 들어가는 짧은 이름은 뺀다(예: '전자공학' 안의 '공학').
  return found.filter(a => !found.some(b => b !== a && b.name.length > a.name.length && b.name.includes(a.name))).slice(0, 3);
}

// 빠른 길: 질문에 분명한 핵심어가 하나의 유형만 가리키면 모델 없이 바로 분류한다.
// 여러 유형이 걸리거나 아무것도 없으면 null을 돌려 기존 임베딩 분류로 넘긴다.
const KEYWORDS = [
  ['P12', /신체등급.*(기준|판정)|판정\s*기준/],
  ['P11', /배점|커트라인|합격\s*점수|컷\s*라인/],
  ['P10', /서류|제출/],
  ['P08', /경쟁률|지원율|(?:지원|접수)\s*현황|(?:모집|접수)\s*인원|몇\s*명.*지원/],
  ['P09', /무슨\s*일|하는\s*일|업무|임무|뭐\s*하는/],
  ['P07', /언제|일정|접수(?!\s*(?:현황|인원))|마감|입영\s*시기/],
  ['P06', /연간\s*모집|상시\s*모집|일\s*년\s*내내/],
  ['P05', /면접/],
  ['P04', /비교|차이|\bvs\b/i],
  ['P03', /신체\s*조건|신장|체중|몸무게|시력|색약|문신|키(?:가|는|\s)/],
  ['P02', /인정\s*(되는\s*)?(전공|자격|학과)|(필요한|되는|연결된|연결되는)\s*(전공|자격|학과|면허)|(어떤|무슨)\s*(전공|자격|학과).*(되|인정|필요)/],
  ['P01', /(전공|자격증?|면허|학과).*(특기|지원|갈\s*수|할\s*수|뭐|어디)|(갈|지원할|들어갈)\s*수\s*있는\s*(특기|보직)|지원\s*가능한\s*(특기|보직)|(특기|보직)\s*추천/],
];
export function keywordPattern(question) {
  const hits = KEYWORDS.filter(([, re]) => re.test(question)).map(([id]) => id);
  if (hits.length === 1) return hits[0];
  // '특기에 연결된 전공·자격' 같은 P02 표현은 구체적이라, 넓은 P01 규칙과 함께 걸리면 P02로 본다.
  if (hits.length === 2 && hits.includes('P01') && hits.includes('P02')) return 'P02';
  return null;
}
