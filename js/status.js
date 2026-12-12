// 병무청_모집병 군지원 접수현황(D3) 응답을 다루는 순수 함수. 서버 함수(api/status.mjs)·화면·테스트가 같이 쓴다.
// 원칙: 값은 원문 그대로 옮긴다. 지원율을 계산하거나 합격 가능성으로 해석하지 않는다.
export const STATUS_SOURCE = 'https://www.data.go.kr/data/15031295/openapi.do';
export const STATUS_PAGE = 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22041';

// 2026-12-09 병무청 D3 응답 9,555건에서 태그와 인원·지원율의 의미를 확인했다.
export const FIELDS_CONFIRMED = true;
export const FIELD_MAP = {
  군: ['gunGbnm'],
  특기코드: ['gsteukgiCd'],
  특기명: ['gsteukgiNm'],
  모집분야: ['mojipGbnm'],
  년도: ['mojipYy'],
  회차: ['mojipTms'],
  입영부대: ['iybudaeCdm'],
  입영월: ['ipyeongDe'],
  입영시작월: ['iyyjsijakYm'],
  입영종료월: ['iyyjjongryoYm'],
  접수시작: ['jeopsuSjdtm'],
  접수종료: ['jeopsuJrdtm'],
  모집인원: ['seonbalPcnt'], // 원문 태그는 선발인원
  접수인원: ['jeopsuPcnt'],
  과부족인원: ['extremes'],
  지원율: ['rate'],
};
export const COUNT_FIELDS = ['모집인원', '접수인원', '지원율'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const invalidPage = () => new Error('병무청 XML 응답 형식을 확인할 수 없습니다');

function decode(text) {
  if (text.includes('<')) throw invalidPage();
  return text.replace(/&(?:(amp|lt|gt|quot|apos);|#(\d+);|#x([\da-fA-F]+);)?/g, (_, name, dec, hex) => {
    if (name) return ENTITIES[name];
    if (hex || dec) return String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec));
    throw invalidPage();
  });
}

// 한 단계의 자식 요소만 읽는다. 해석할 수 없는 부분이 남으면 빈 목록으로 간주하지 않는다.
function elements(xml) {
  if (typeof xml !== 'string') throw invalidPage();
  const content = xml.trim(), entries = [];
  const element = /\s*<([\p{L}_][\p{L}\p{M}\p{N}_.:-]*)(?:\s+[^<>]*?)?\s*(?:\/>|>([\s\S]*?)<\/\1\s*>)/guy;
  while (element.lastIndex < content.length) {
    const match = element.exec(content);
    if (!match) throw invalidPage();
    entries.push([match[1], match[2] ?? '']);
  }
  return entries;
}

function fields(xml) {
  const entries = elements(xml), values = Object.fromEntries(entries);
  if (entries.length !== Object.keys(values).length) throw invalidPage();
  return values;
}

// 공공데이터포털 XML 한 페이지 → { resultCode, resultMsg, totalCount, items: [{태그: 값}] }
export function parsePage(xml) {
  if (typeof xml !== 'string') throw invalidPage();
  // CDATA의 태그·엔티티처럼 보이는 글자도 원문 그대로 보존한다.
  const content = xml.trimStart().replace(/^<\?xml\s+[^?]*\?>/, '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->/g, (_, value) =>
      value === undefined ? '' : value.replaceAll('&', '&amp;').replaceAll('<', '&lt;'));
  const roots = elements(content);
  if (roots.length !== 1 || roots[0][0] !== 'response') throw invalidPage();
  const response = fields(roots[0][1]);
  if (Object.hasOwn(response, 'cmmMsgHeader')) throw invalidPage();
  const header = fields(response.header);
  const resultCode = decode(header.resultCode ?? '').trim();
  if (resultCode !== '00') throw new Error('병무청 API 응답 오류');
  const body = fields(response.body);
  let totalCount = null;
  if (body.totalCount !== undefined) {
    const value = decode(body.totalCount).trim();
    totalCount = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(totalCount)) throw invalidPage();
  }
  if (body.items === undefined && totalCount !== 0) throw invalidPage();
  const items = elements(body.items ?? '').map(([name, item]) => {
    if (name !== 'item') throw invalidPage();
    return Object.fromEntries(Object.entries(fields(item)).map(([key, text]) => [key, decode(text)]));
  });
  return { resultCode, resultMsg: decode(header.resultMsg ?? ''), totalCount, items };
}

export function normalize(item, map = FIELD_MAP) {
  return Object.fromEntries(Object.entries(map).map(([name, keys]) => {
    const key = keys.find(k => typeof item[k] === 'string' && item[k] !== '');
    return [name, key ? item[key] : ''];
  }));
}

export function matchStatus(rows, position) {
  if (!Array.isArray(rows) || ![position?.군, position?.특기코드, position?.특기명]
    .every(value => typeof value === 'string' && value.trim())) return [];
  return rows.filter(row => row?.군 === position.군 &&
    row.특기코드 === position.특기코드 && row.특기명 === position.특기명);
}

// 연모집은 같은 회차에도 입영월별 행이 여러 개이므로 회차 단위로 정렬한다.
export function latestStatusRounds(rows) {
  const rounds = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.년도, row.회차, row.접수시작, row.접수종료]);
    if (!rounds.has(key)) rounds.set(key, []);
    rounds.get(key).push(row);
  }
  return [...rounds.values()].sort(([a], [b]) => {
    if (a.접수시작 !== b.접수시작) return a.접수시작 < b.접수시작 ? 1 : -1;
    return Number(b.년도) - Number(a.년도) || Number(b.회차) - Number(a.회차);
  }).slice(0, 3).flat();
}

const STATUS_DATE = /^(\d{4})(\d{2})(\d{2})$/;

// 20250205 → "2025년 2월 5일". 끝 날짜가 같은 해면 연도를 빼서(sameYearAs) "2월 11일"처럼 짧게 쓴다.
// 달력에 없는 날짜나 다른 형식은 원문 그대로 둔다.
export function formatStatusDate(value, sameYearAs = '') {
  if (!validStatusDate(value)) return value;
  const [, year, month, day] = value.match(STATUS_DATE);
  return `${sameYearAs && sameYearAs.slice(0, 4) === year ? '' : `${year}년 `}${Number(month)}월 ${Number(day)}일`;
}
// 202607 → "2026년 7월". '*' 같은 다른 값은 그대로 둔다.
export function formatStatusMonth(value) {
  const parts = typeof value === 'string' && /^(\d{4})(\d{2})$/.exec(value);
  return parts && Number(parts[2]) >= 1 && Number(parts[2]) <= 12 ? `${parts[1]}년 ${Number(parts[2])}월` : value;
}

function validStatusDate(value) {
  const parts = typeof value === 'string' && value.match(STATUS_DATE);
  if (!parts) return false;
  const [, year, month, day] = parts;
  const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
  return date.getUTCDate() === Number(day);
}

export function getStatusPhase(row, today) {
  const start = row?.접수시작, end = row?.접수종료;
  if (![start, end, today].every(validStatusDate) || start > end) return '';
  if (today < start) return '예정';
  if (today > end) return '마감';
  return '접수 중';
}
