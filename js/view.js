import { FALLBACK, latestSchedules } from './logic.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const URLS = {
  d1: 'https://www.data.go.kr/data/3066488/openapi.do', d2: 'https://www.data.go.kr/data/3066750/openapi.do',
  plan: 'https://www.mma.go.kr/contents.do?mc=mma0000743',
  search: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22040',
  requirements: 'https://mwpt.mma.go.kr/caisBMHS/index_mwps.jsp?menuNo=22221',
  mma: 'https://www.mma.go.kr',
};
export function link(url, label) {
  let safe = URLS.mma;
  try { const parsed = new URL(url); if (parsed.protocol === 'https:') safe = parsed.href; } catch { /* safe default */ }
  return `<a href="${escape(safe)}" target="_blank" rel="noopener noreferrer">${escape(label)} (새 창)</a>`;
}
export const official = (url = URLS.mma, label = '병무청 공식 안내') => `<p class="meta">${link(url, label)} · 링크 확인일: 확인 필요 · 내용의 최신성은 해당 공고에서 확인</p>`;
export function source(meta, scope = '확인 불가') {
  return `<small class="provenance">출처: ${link(meta?.source, meta?.source === URLS.d1 ? 'D1 군사특기 정보' : 'D2 지원가능 정보')} · 자료 확인일: <time>${escape(meta?.fetchedAt || FALLBACK.unknown)}</time> · 적용 범위: ${escape(scope)}</small>`;
}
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
  return fact(`${escape(position.군)} · 특기코드 ${escape(position.특기코드)}`, meta, `${position.군} · D2 연결 목록, 적용 회차 미제공`);
}
export function recruitment(position, d1, d2) {
  return position.specialty ? fact(escape(position.모집구분), d1, scope(position)) : unjoined(position, d1, d2);
}
export function unjoined(position, d1, d2) {
  return `${FALLBACK.unjoined}${source(d1, `${position.군} · 대응하는 모집구분·회차 확인 불가`)}${source(d2, `${position.군} · 적용 회차 미제공`)}${official()}`;
}
export function schedule(position, meta, kind = '접수', latest = true) {
  const schedules = latest ? latestSchedules(position.specialty) : position.specialty?.모집일정 ?? [];
  const fields = kind === '접수' ? ['접수시작', '접수종료'] : ['입영시작월', '입영종료월'];
  const values = schedules.map(s => `<div>${escape(s.년도)}년 ${escape(s.회차)}회차<br>${fields.map(f => `${f}: ${raw(s[f])}`).join('<br>')}</div>`);
  const hasValue = schedules.some(s => fields.every(f => s[f]?.trim()));
  return fact(values.join('') + (!hasValue ? `<p>${FALLBACK.schedule}</p>` : ''), meta, scope(position));
}
export function condition(position, name, meta) {
  const values = position.specialty?.조건?.[name];
  const fallback = name === '면접실시여부' ? FALLBACK.interview : name === '연간모집여부' ? FALLBACK.annual : FALLBACK.condition;
  const body = values ? `최저: ${raw(values.최저, name)}<br>최고: ${raw(values.최고, name)}` : fallback;
  return fact(body + (values && !values.최저?.trim() && !values.최고?.trim() ? `<p>${fallback}</p>` : ''), meta, scope(position));
}
export function evidence(rows, meta, branch) {
  if (!rows?.length) return fact(FALLBACK.links, meta, `${branch} · 현재 선택 이름의 연결 근거 없음`) + official(URLS.requirements, '병무청 지원요건 검색');
  // Summaries group identical name/type/relation/grade; expandable originals retain every guideline.
  const grouped = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.name, row.type, row.relation, row.grade]);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return `<ul class="evidence">${[...grouped.values()].map(group => {
    const r = group[0];
    const relation = r.relation === '직접' || r.relation === '간접' ? escape(r.relation) : raw(r.relation, '코드');
    return `<li>${escape(r.name)} (${escape(r.type)}) · ${relation} · 등급: ${raw(r.grade)}
      <details><summary>원문 지침 ${group.length}개</summary>${group.map(row => `<p>지침ID: ${raw(row.guidelineId, '코드')} · 지침명: ${row.guidelines.map(v => raw(v)).join(', ') || FALLBACK.unknown}</p>`).join('')}</details>
      ${source(meta, `${branch} · D2 연결, 적용 회차 미제공`)}</li>`;
  }).join('')}</ul>`;
}
export function rawConditions(position, meta) {
  const entries = Object.entries(position.specialty?.조건 ?? {});
  if (!entries.length) return fact(FALLBACK.condition, meta, scope(position)) + official();
  return `<p class="hint">API의 항목명·최저·최고 원문입니다. 코드, Y/N, 단위, 빈 값의 의미를 해석하거나 지원 자격을 판정하지 않습니다.</p>
    <div class="table-scroll" role="region" aria-label="조건 원문 표" tabindex="0"><table><caption class="sr-only">D1 조건 원문</caption><thead><tr><th>항목명</th><th>최저</th><th>최고</th></tr></thead><tbody>${entries.map(([name, values]) => `<tr><th scope="row">${escape(name)}</th>${['최저', '최고'].map(key => `<td>${fact(raw(values[key], name), meta, scope(position))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
