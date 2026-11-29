import { FALLBACK, latestSchedules } from './logic.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const URLS = {
  d1: 'https://www.data.go.kr/data/3066488/openapi.do', d2: 'https://www.data.go.kr/data/3066750/openapi.do',
  plan: 'https://www.mma.go.kr/contents.do?mc=mma0000743',
  search: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22040',
  requirements: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22221',
  mma: 'https://www.mma.go.kr',
};
const datasetName = meta => meta?.source === URLS.d1 ? '병무청 군사특기 정보'
  : meta?.source === URLS.d2 ? '병무청 지원가능 분야 정보' : FALLBACK.unknown;

// Accept only explicit calendar dates or ISO instants with a zone. Never guess a zone
// for partial/unknown values, and reject dates that Date would silently roll forward.
export function formatKoreanDate(value, includeTime = false) {
  if (typeof value !== 'string') return FALLBACK.unknown;
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!parts || (includeTime && !parts[4])) return FALLBACK.unknown;
  const [, year, month, day, hour, minute, second, zone] = parts;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== `${year}-${month}-${day}` ||
      Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
      (zone && zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) return FALLBACK.unknown;
  const date = new Date(parts[4] ? value : `${value}T00:00:00+09:00`);
  if (!Number.isFinite(date.getTime())) return FALLBACK.unknown;
  const formatted = Object.fromEntries(new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric',
    ...(includeTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${formatted.year}년 ${formatted.month}월 ${formatted.day}일${includeTime ? ` ${formatted.hour}:${formatted.minute}` : ''}`;
}
export function dateMarkup(value, includeTime = false) {
  const formatted = formatKoreanDate(value, includeTime);
  return formatted === FALLBACK.unknown ? formatted : `<time datetime="${escape(value)}">${formatted}</time>`;
}
export function link(url, label) {
  let safe = URLS.mma;
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') safe = parsed.href; } catch { /* safe default */ }
  return `<a href="${escape(safe)}" target="_blank" rel="noopener noreferrer">${escape(label)} (새 창)</a>`;
}
export const official = (url = URLS.mma, label = '병무청 공식 안내') => `<p class="meta official-link">${link(url, label)}</p>`;
export function source(meta, scope = '확인 불가') {
  return `<small class="provenance">출처: ${link(meta?.source, datasetName(meta))} · 자료 확인일: ${dateMarkup(meta?.fetchedAt)} · 적용 범위: ${escape(scope)}</small>`;
}
export function sourcesBox(d1, d2) {
  return `<aside id="data-sources" class="source-box" tabindex="-1" aria-labelledby="sources-title">
    <h2 id="sources-title">자료 출처 <span class="optional">한국시간 기준</span></h2>
    <ul>${[d1, d2].map(meta => `<li>${link(meta?.source, datasetName(meta))}<span>자료 확인일: ${dateMarkup(meta?.fetchedAt)}</span></li>`).join('')}</ul>
    <p>전공·자격 연결과 모집 조건은 같은 회차에 적용되는지 확인되지 않았습니다. 일정은 자료 내 최신 회차이며, 현재 접수 중이라는 뜻은 아닙니다. 지원 자격·합격 가능성은 판정하지 않습니다. ${link(URLS.plan, '현재 모집계획 확인')}</p>
  </aside>`;
}
export const sourceFootnote = () => '<a class="source-footnote" href="#data-sources" data-source-link>출처</a>';
export function scope(position) {
  const rounds = [...new Set((position.specialty?.모집일정 ?? []).map(s => `${s.년도 || FALLBACK.unknown}년 ${s.회차 || FALLBACK.unknown}회차`))];
  return `${position.군} · ${position.모집구분 || '모집구분 확인 필요'} · ${rounds.join(', ') || '회차 확인 불가'}`;
}
export function raw(value, field = '') {
  if (typeof value !== 'string' || !value.trim()) return FALLBACK.unknown;
  return `<span class="raw">${escape(value)}</span>${/코드|여부/.test(field) ? ' <small>코드 의미 확인 필요</small>' : ''}`;
}
export const fact = (html, meta, context) => `${html}${source(meta, context)}`;
export function identity(position, meta) {
  return fact(`${escape(position.군)} · 특기코드 ${escape(position.특기코드)}`, meta, `${position.군} · 지원가능 분야 연결 목록, 적용 회차 미제공`);
}
export function recruitment(position, d1, d2) {
  return position.specialty ? fact(raw(position.모집구분), d1, scope(position)) : unjoined(position, d1, d2);
}
export function unjoined(position, d1, d2) {
  return `${FALLBACK.unjoined}${source(d1, `${position.군} · 대응하는 모집구분·회차 확인 불가`)}${source(d2, `${position.군} · 적용 회차 미제공`)}${official()}`;
}
export function schedule(position, meta, kind = '접수', latest = true, withSource = true) {
  const schedules = latest ? latestSchedules(position.specialty) : position.specialty?.모집일정 ?? [];
  const fields = kind === '접수' ? ['접수시작', '접수종료'] : ['입영시작월', '입영종료월'];
  const labels = kind === '접수' ? ['시작', '마감'] : ['시작월', '종료월'];
  const present = value => kind === '접수' ? dateMarkup(value, true) : raw(value);
  const values = schedules.map(s => `<div class="schedule-entry"><p class="meta">${escape(s.년도 || FALLBACK.unknown)}년 ${escape(s.회차 || FALLBACK.unknown)}회차</p>
    ${fields.map((f, i) => `<div class="schedule-date"><span>${labels[i]}</span><div>${withSource ? fact(present(s[f]), meta, `${position.군} · ${position.모집구분 || FALLBACK.unknown} · ${s.년도 || FALLBACK.unknown}년 ${s.회차 || FALLBACK.unknown}회차`) : present(s[f])}</div></div>`).join('')}
    ${fields.some(f => kind === '접수' ? formatKoreanDate(s[f], true) === FALLBACK.unknown : !s[f]?.trim()) ? `<p class="hint">${FALLBACK.schedule}</p>` : ''}</div>`);
  if (!values.length) return withSource ? fact(`<p class="hint">${FALLBACK.schedule}</p>`, meta, scope(position)) : `<p class="hint">${FALLBACK.schedule}</p>`;
  return values.join('');
}
export function condition(position, name, meta, withSource = true) {
  const values = position.specialty?.조건?.[name];
  const fallback = name === '면접실시여부' ? FALLBACK.interview : name === '연간모집여부' ? FALLBACK.annual : FALLBACK.condition;
  const body = values ? `최저: ${raw(values.최저, name)}<br>최고: ${raw(values.최고, name)}` : fallback;
  const html = body + (values && !values.최저?.trim() && !values.최고?.trim() ? `<p>${fallback}</p>` : '');
  return withSource ? fact(html, meta, scope(position)) : html;
}
export function conditionBadges(position) {
  if (!position.specialty) return '';
  const badges = [['면접실시여부', '면접'], ['연간모집여부', '연간모집']].map(([name, label]) => {
    const values = position.specialty.조건?.[name];
    // Show the exact original code and its field, never turn Y/N into a yes/no claim.
    const available = ['최저', '최고'].filter(key => values?.[key]?.trim());
    return `<span class="badge neutral">${label} 원문 · ${available.length ? available.map(key => `${key} ${escape(values[key])}`).join(' / ') : FALLBACK.unknown}</span>`;
  });
  return `<div class="condition-badges">${badges.join('')}</div><p class="code-note">코드 의미 확인 필요</p>`;
}
export function evidenceSummary(rows, noSelection = false) {
  if (!rows?.length) return `<p class="hint">${noSelection ? '전공·자격을 선택하지 않아 해당 군의 특기 목록을 표시합니다.' : FALLBACK.links}</p>`;
  const unique = [...new Map(rows.map(row => [JSON.stringify([row.name, row.type, row.relation]), row])).values()];
  const rank = relation => relation === '직접' ? 2 : relation === '간접' ? 1 : 0;
  unique.sort((a, b) => rank(b.relation) - rank(a.relation));
  return `<ul class="match-summary">${unique.map(row => `<li>${escape(row.name)} · ${['직접', '간접'].includes(row.relation) ? `${row.relation} 관련` : raw(row.relation, '코드')}</li>`).join('')}</ul>`;
}
export function evidence(rows, meta, branch) {
  if (!rows?.length) return fact(FALLBACK.links, meta, `${branch} · 현재 선택 이름의 연결 근거 없음`) + official(URLS.requirements, '병무청 지원요건 검색');
  const grouped = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.name, row.type, row.relation, row.grade]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return `<ul class="evidence">${[...grouped.values()].map(group => {
    const r = group[0];
    const relation = r.relation === '직접' || r.relation === '간접' ? `${r.relation} 관련` : raw(r.relation, '코드');
    return `<li>${escape(r.name)} (${escape(r.type)}) · ${relation} · 등급: ${raw(r.grade)}
      <details><summary>원문 지침 ${group.length}개</summary>${group.map(row => `<p>지침ID: ${raw(row.guidelineId, '코드')} · 지침명: ${row.guidelines.map(v => raw(v)).join(', ') || FALLBACK.unknown}</p>`).join('')}</details>
      ${source(meta, `${branch} · 지원가능 분야 연결, 적용 회차 미제공`)}</li>`;
  }).join('')}</ul>`;
}
export function rawConditions(position, meta) {
  const entries = Object.entries(position.specialty?.조건 ?? {});
  if (!entries.length) return fact(FALLBACK.condition, meta, scope(position)) + official();
  return `<p class="hint">자료의 항목명·최저·최고를 그대로 표시합니다. 코드, Y/N, 단위, 빈 값의 의미는 확인 필요이며 지원 자격을 판정하지 않습니다.</p>
    <dl class="raw-conditions">${entries.map(([name, values]) => `<div class="raw-condition"><dt>${escape(name)}</dt><dd>${['최저', '최고'].map(key => `<div><span class="meta">${key}</span> ${raw(values[key], name)}<details class="field-source"><summary>출처·확인일</summary>${source(meta, scope(position))}</details></div>`).join('')}</dd></div>`).join('')}</dl>`;
}
