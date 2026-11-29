import { BRANCHES, FALLBACK, createCatalog, matchPositions, filterCandidates, recruitmentGroups, searchNames, selectionKey, blendSimilarity, normalizeCompare, toggleCompare, COMPARE_LIMIT } from './logic.js';
import { createDataStore } from './data.js';
import { createSimilarityClient } from './ai.js';
import { escape, URLS, official, source, sourcesBox, sourceFootnote, raw, identity, recruitment, schedule, condition, conditionBadges, evidenceSummary, evidence, rawConditions } from './view.js';

const main = document.querySelector('#main');
const store = createDataStore();
const aiClient = createSimilarityClient();
const storageKey = 'mimipa.compare.v2';
const emptyConditions = () => ({ branch: '육군', selected: [], recruitment: '', joinedOnly: false, type: '전공', workText: '', aiEnabled: false });
let conditions = emptyConditions();
let d1, manifest, report, positions = [], compared = [], namesState, queryState, ai;
let suggestions = [], activeSuggestion = -1, unjoinedOpen = false;
const evidenceById = new Map();
const validIds = () => positions.map(p => p.id);
const queryKey = () => JSON.stringify([conditions.branch, conditions.selected]);
const aiKey = () => JSON.stringify([queryKey(), conditions.workText.trim(), conditions.aiEnabled]);
let announcementTimer;
function announce(message) {
  clearTimeout(announcementTimer);
  document.querySelector('#announcement').textContent = message;
  announcementTimer = setTimeout(() => { document.querySelector('#announcement').textContent = ''; }, 8000);
}
function storageWarning() {
  const node = document.querySelector('#storage-warning');
  node.hidden = false;
  node.textContent = '브라우저 저장소를 사용할 수 없습니다. 현재 비교함은 사용할 수 있지만 새로고침 후 유지되지 않을 수 있습니다.';
}
function readCompare() {
  try { return normalizeCompare(JSON.parse(localStorage.getItem(storageKey) || '[]'), validIds()); }
  catch { storageWarning(); return []; }
}
function saveCompare() {
  try { localStorage.setItem(storageKey, JSON.stringify(compared)); } catch { storageWarning(); }
}
function compareButton(p) {
  const selected = compared.includes(p.id);
  return `<button type="button" class="button secondary compare-toggle" data-compare="${escape(p.id)}" aria-pressed="${selected}" aria-label="${escape(p.특기명)} ${selected ? '비교에서 빼기' : '비교에 담기'}">${selected ? '비교에서 빼기' : '비교에 담기'}</button>`;
}
function updateCompare() {
  document.querySelector('#compare-count').textContent = compared.length;
  document.querySelectorAll('[data-compare]').forEach(button => {
    const p = positions.find(p => p.id === button.dataset.compare);
    const selected = compared.includes(p.id);
    button.textContent = selected ? '비교에서 빼기' : '비교에 담기';
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `${p.특기명} ${button.textContent}`);
  });
}
function clearAI() { const loading = ai?.status === 'loading'; ai = undefined; if (loading) aiClient.cancel(); }
function changedConditions() { clearAI(); queryState = undefined; evidenceById.clear(); unjoinedOpen = false; }
const caution = () => sourcesBox(d1.meta, manifest.meta);

function ensureNames() {
  const key = JSON.stringify([conditions.branch, conditions.type]);
  if (namesState?.key === key) return;
  const job = namesState = { key, status: 'loading', names: [] };
  store.names(manifest, conditions.branch, conditions.type).then(names => {
    if (namesState !== job) return;
    job.names = names; job.status = 'ready';
    if (isHome()) render(false);
  }).catch(() => { if (namesState === job) { job.status = 'failed'; if (isHome()) render(false); } });
}
function ensureQuery() {
  const key = queryKey();
  if (queryState?.key === key) return;
  const selected = structuredClone(conditions);
  const job = queryState = { key, status: 'loading', results: [] };
  Promise.all(selected.selected.map(s => store.lookup(manifest, selected.branch, s))).then(groups => {
    if (queryState !== job) return;
    job.results = matchPositions(positions, { ...selected, recruitment: '' }, groups.flat()); job.status = 'ready';
    for (const result of job.results) evidenceById.set(result.position.id, result.links);
    if (location.hash === '#/candidates') render(false);
  }).catch(() => { if (queryState === job) { job.status = 'failed'; if (location.hash === '#/candidates') render(false); } });
}
function ensureAI() {
  if (!conditions.aiEnabled || !conditions.workText.trim() || queryState?.status !== 'ready' || !queryState.results.length) return;
  const key = aiKey();
  if (ai?.key === key) return;
  const job = ai = { key, status: 'loading' };
  if (navigator.onLine === false) { job.status = 'failed'; return; }
  const inputs = queryState.results.map(({ position, links }) => ({ id: position.id, 특기명: position.특기명,
    모집구분: position.모집구분, linkedNames: [...new Set(links.map(r => r.name))].sort() }));
  aiClient.score(conditions.workText, inputs).then(scores => {
    if (ai !== job) return;
    job.status = 'ready'; job.scores = scores;
    if (location.hash === '#/candidates') render(false);
  }).catch(() => { if (ai === job) { job.status = 'failed'; if (location.hash === '#/candidates') render(false); } });
}
function aiStatus() {
  if (!conditions.aiEnabled || !conditions.workText.trim()) return '';
  const message = ai?.status === 'ready' ? 'AI 명칭 유사도를 반영했습니다. 모집 조건 연결 여부·직접/간접 관련·연결 이름 수가 같은 후보 안에서만 순서를 조정합니다.'
    : ai?.status === 'loading' ? '명칭 비교용 AI 모델을 준비하고 있습니다. 기본 후보를 먼저 보여드립니다.'
    : ai?.status === 'skipped' ? 'AI를 중단했습니다. 기본 후보 순서입니다.' : 'AI를 사용할 수 없거나 후보가 없어 기본 결과를 보여드립니다.';
  return `<aside class="panel ai-status"><strong>실험 기능 · 명칭 유사도</strong><p role="status">${message}</p><p class="hint">특기명·모집구분·선택한 연결 이름만 비교합니다. 업무 적합성이나 지원 자격을 판단하지 않습니다. AI 표시는 모델의 추정입니다.</p>${ai?.status === 'loading' ? '<button class="button secondary" data-ai-stop>AI 중단</button>' : '<button class="button secondary" data-ai-retry>AI 다시 시도</button>'}</aside>`;
}
function renderHome() {
  ensureNames();
  const recruitments = [...new Set(d1.specialties.filter(s => s.군 === conditions.branch).map(s => s.모집구분))].sort();
  const nameReady = namesState?.status === 'ready';
  return `<section class="hero"><div><span class="eyebrow">내 전공·자격에서 시작하기</span><h1>공식 자료에 연결된<br>군 특기를 비교해 보세요</h1><p class="hero-description">내 전공이나 자격을 골라 관련 특기를 찾고, 모집 조건과 일정을 비교해 보세요.</p></div><aside class="hero-note"><h2>선택 → 후보 → 비교</h2><p>육군·해군·공군·해병의 특기를 최대 3개까지 비교할 수 있습니다.</p></aside></section>${caution()}
    <form id="conditions-form"><div class="form-grid">
    <section class="panel"><label class="field-title" for="branch">군</label><select id="branch" name="branch">${BRANCHES.map(b => `<option ${b === conditions.branch ? 'selected' : ''}>${b}</option>`).join('')}</select>
    <label class="field-title" for="recruitment">모집구분 <span class="optional">선택</span></label><select id="recruitment" name="recruitment"><option value="">전체 · 조건 미연결 후보 포함</option>${recruitments.map(r => `<option ${r === conditions.recruitment ? 'selected' : ''}>${escape(r)}</option>`).join('')}</select><p class="hint">구분을 고르면 모집 조건 정보가 있는 해당 구분의 후보만 표시합니다.</p></section>
    <section class="panel"><label class="field-title" for="name-type">전공·자격·면허</label><select id="name-type" name="type">${Object.keys(manifest.branches[conditions.branch].nameFiles).map(t => `<option ${conditions.type === t ? 'selected' : ''}>${escape(t)}</option>`).join('')}</select>
      <label for="name-search">공식 이름 검색</label><input id="name-search" type="search" role="combobox" aria-label="공식 이름 검색" aria-autocomplete="list" aria-controls="name-suggestions" aria-describedby="name-status" aria-expanded="false" autocomplete="off" ${nameReady ? '' : 'disabled'} placeholder="이름 일부를 입력한 뒤 목록에서 선택">
      <p id="name-status" class="hint" role="status">${nameReady ? '목록에서 고른 공식 이름만 조건에 추가됩니다. 여러 개 선택할 수 있습니다.' : namesState?.status === 'failed' ? '이름 목록을 불러오지 못했습니다.' : '이름 목록을 불러오고 있습니다.'}</p>${namesState?.status === 'failed' ? '<button type="button" class="button secondary" data-names-retry>이름 목록 재시도</button>' : ''}
      <ul id="name-suggestions" class="suggestions" role="listbox" aria-label="공식 이름 검색 결과" hidden></ul>
      <div class="tags selected-names" aria-label="선택한 이름">${conditions.selected.map((s, i) => `<button type="button" class="tag chip" data-remove-name="${i}" aria-label="${escape(s.name)} (${escape(s.type)}) 선택 해제">${escape(s.name)} (${escape(s.type)}) ×</button>`).join('')}</div>
    </section>
    <details class="panel full-width experiment" ${conditions.aiEnabled || conditions.workText ? 'open' : ''}><summary>실험 기능 · AI 명칭 유사도</summary><p class="hint">업무 설명 데이터가 없어 특기명 + 모집구분 + 선택한 연결 이름만 비교합니다. 이름 유사도로 후보 순서만 보조합니다.</p><label class="choice"><input type="checkbox" name="aiEnabled" ${conditions.aiEnabled ? 'checked' : ''}>명칭 유사도로 정렬하기</label><label for="work-text">자유 입력 <span class="optional">선택 · 최대 500자</span></label><textarea id="work-text" name="workText" maxlength="500">${escape(conditions.workText)}</textarea><p class="hint">사용을 선택하고 후보 목록을 열 때만 외부 AI 모델을 내려받습니다. 문장은 브라우저 안에서 처리하고 저장·전송하지 않습니다. 개인정보는 입력하지 마세요.</p></details></div>
    <div class="form-bottom"><p>이름을 선택하지 않으면 해당 군의 특기 목록을 보여드립니다.<br>입력한 조건은 저장하지 않습니다. 비교함에 담은 후보만 이 브라우저에 저장합니다.</p><div class="actions"><button type="reset" class="button text-button">조건 초기화</button><button class="button primary" type="submit">후보 살펴보기</button></div></div></form>`;
}
function candidateCard({ position: p, links, aiLabel }) {
  return `<article class="candidate panel ${p.specialty ? '' : 'unjoined-card'}">
    <div class="card-top"><span class="${p.specialty ? 'tag' : 'meta'}">${p.specialty ? escape(p.모집구분 || FALLBACK.unknown) : '모집구분 확인 필요'}</span></div>
    <h2>${escape(p.특기명)}</h2>
    <div class="match-reasons">${evidenceSummary(links, !conditions.selected.length)}</div>
    ${p.specialty ? `<h3>자료 내 최신 접수기간</h3>${schedule(p, d1.meta, '접수', true, false)}${conditionBadges(p)}`
      : `<p class="hint">${FALLBACK.unjoined}</p>${official(URLS.requirements, '병무청 지원요건 검색')}`}
    ${aiLabel ? `<p class="hint">${escape(aiLabel)} · 모델 추정</p>` : ''}
    <div class="card-actions"><a class="button primary" href="#/position/${encodeURIComponent(p.id)}" aria-label="${escape(p.특기명)} 상세 보기">상세 보기</a>${compareButton(p)}</div>
    ${sourceFootnote()}</article>`;
}
function renderCandidates() {
  ensureQuery(); ensureAI();
  const results = ai?.status === 'ready' && ai.key === aiKey() ? blendSimilarity(queryState.results, ai.scores) : queryState.results;
  const visible = filterCandidates(results, conditions);
  const header = `<section class="page-heading"><h1>특기 후보 <span class="heading-count">${queryState.status === 'ready' ? `${visible.length}개` : ''}</span></h1><p>${conditions.selected.length ? '선택한 전공·자격 중 하나 이상이 연결된 후보입니다.' : '선택한 군의 특기 목록입니다. 전공·자격을 고르면 관련 후보를 찾을 수 있습니다.'}</p></section>
    <div class="filter-summary"><div class="tags"><span class="tag">${escape(conditions.branch)}</span>${conditions.selected.map(s => `<span class="tag">${escape(s.name)} (${escape(s.type)})</span>`).join('')}</div><a class="button secondary" href="#/">조건 수정</a></div>${caution()}`;
  if (queryState.status === 'loading') return header + '<p class="loading" role="status">선택한 이름의 연결 자료를 불러오고 있습니다.</p>';
  if (queryState.status === 'failed') return header + `<section class="empty panel" role="alert"><h2>연결 자료를 불러오지 못했습니다</h2><p>다시 시도해 주세요. 조회 실패로 지원 가능 여부를 판단할 수 없습니다.</p><button class="button primary" data-query-retry>다시 불러오기</button></section>`;
  if (!results.length) return header + `<section class="empty panel"><h2>확인된 연결 결과가 없습니다</h2><p>${FALLBACK.empty}</p>${official(URLS.search, '병무청 지원가능분야 검색')}<a class="button primary" href="#/">조건 수정</a></section>`;
  const groups = recruitmentGroups(results, conditions.joinedOnly);
  // Keep a selected chip available even when this search has zero candidates in that group.
  if (conditions.recruitment && !groups.some(([name]) => name === conditions.recruitment)) groups.push([conditions.recruitment, 0]);
  const allCount = filterCandidates(results, { joinedOnly: conditions.joinedOnly }).length;
  const filters = `<section class="list-filters panel" aria-label="후보 목록 필터"><fieldset><legend>모집구분</legend><div class="filter-chips">${[['', allCount], ...groups].map(([name, count]) => `<button type="button" class="chip filter-chip" data-recruitment="${escape(name)}" aria-pressed="${conditions.recruitment === name}">${escape(name || '전체')} <span>${count}개</span></button>`).join('')}</div></fieldset>
    <label class="choice joined-toggle"><input id="joined-only" type="checkbox" name="joinedOnly" ${conditions.joinedOnly ? 'checked' : ''}>조건 정보 있는 후보만</label>
    <p id="result-count" class="hint" role="status" aria-live="polite">전체 ${results.length}개 중 ${visible.length}개 · 모집 조건 정보와 연결된 후보 ${visible.filter(r => r.position.specialty).length}개</p>
    <p class="sort-note">모집 조건 정보가 있는 후보 → 직접 관련 → 간접 관련 → 연결 이름이 많은 순서입니다. 지원 우선순위나 공식 배점이 아닙니다.</p></section>`;
  if (!visible.length) return header + filters + `<section class="empty panel"><h2>이 필터에 해당하는 후보가 없습니다</h2><p>선택한 모집구분이나 조건 정보 필터를 바꾸면 다른 후보를 볼 수 있습니다.</p><button class="button secondary" data-clear-filters>목록 필터 초기화</button></section>`;
  const joined = visible.filter(r => r.position.specialty), unjoined = visible.filter(r => !r.position.specialty);
  return header + filters + aiStatus() + `${joined.length ? `<div class="candidate-grid">${joined.map(candidateCard).join('')}</div>` : ''}
    ${unjoined.length ? `<details class="unjoined-group" ${unjoinedOpen ? 'open' : ''}><summary>모집 조건 정보와 연결되지 않은 후보 ${unjoined.length}개 보기</summary><p class="hint">전공·자격 연결만 확인된 후보입니다. 지원 불가라는 뜻은 아닙니다.</p><div class="candidate-grid">${unjoined.map(candidateCard).join('')}</div></details>` : ''}`;
}
function renderDetail(id) {
  const p = positions.find(p => p.id === id);
  if (!p) return notFound();
  return `<a class="back-link" href="#/candidates">후보 목록으로 돌아가기</a><section class="page-heading"><span class="eyebrow">${escape(p.군)} · ${escape(p.모집구분 || '모집구분 확인 필요')}</span><h1>${escape(p.특기명)}</h1><div class="detail-identity">${identity(p, manifest.meta)}</div><div class="actions">${compareButton(p)}<a class="button primary" href="#/compare">비교함 보기</a></div></section>${caution()}
    <div class="detail-grid"><section class="panel detail-panel"><h2>모집구분</h2>${recruitment(p, d1.meta, manifest.meta)}<h2>선택한 전공·자격과의 관계</h2>${evidence(evidenceById.get(p.id), manifest.meta, p.군)}</section>
    <section class="panel detail-panel"><h2>모집일정 · 자료 내 최신 회차</h2><h3>접수기간 <span class="optional">한국시간</span></h3>${schedule(p, d1.meta, '접수', false)}<h3>입영시기 <span class="optional">자료 원문 월</span></h3>${schedule(p, d1.meta, '입영', false)}${official(URLS.plan, '현재 모집계획 확인')}</section>
    <section class="panel detail-panel full-width"><h2>모집 조건 원문</h2>${rawConditions(p, d1.meta)}</section>
    <section class="panel detail-panel full-width"><h2>업무 설명</h2><p>${FALLBACK.work}</p>${official(URLS.mma, '병무청 홈페이지 · 군별 모집안내에서 특기명 확인')}</section></div>`;
}
function renderCompare() {
  const selected = compared.map(id => positions.find(p => p.id === id));
  const fields = [
    ['모집구분', p => p.specialty ? raw(p.모집구분) : `${FALLBACK.unjoined}${official(URLS.requirements, '병무청 지원요건 검색')}`],
    ['접수기간 · 자료 내 최신', p => schedule(p, d1.meta, '접수', true, false)],
    ['입영시기 · 원문 월', p => schedule(p, d1.meta, '입영', true, false)],
    ...[['면접실시여부', '면접'], ['연간모집여부', '연간모집'], ['신체등급코드', '신체등급'], ['신장', '신장'], ['체중', '체중']].map(([name, label]) => [label + ' (원문)', p => condition(p, name, d1.meta, false)]),
    ['선택한 전공·자격과의 관계', p => evidenceSummary(evidenceById.get(p.id))],
  ];
  return `<section class="page-heading"><h1>내 비교함 <span class="heading-count">${selected.length} / ${COMPARE_LIMIT}</span></h1><p>모집 조건과 일정을 나란히 비교해 보세요. 항목별 출처와 전체 원문은 상세 보기에서 확인할 수 있습니다.</p></section>${caution()}${selected.length ? `<p class="hint">${FALLBACK.compare} 코드와 단위는 해석하지 않습니다. 새로고침 후에는 전공·자격을 다시 선택해 연결 근거를 확인해 주세요.</p><p class="scroll-hint" id="compare-scroll-help">← 표를 좌우로 넘겨 비교하세요. 키보드에서는 표에 초점을 맞추고 방향키를 사용하세요.</p>
    <div class="table-scroll compare-table" role="region" aria-label="특기 비교표" aria-describedby="compare-scroll-help" tabindex="0"><table><caption class="sr-only">공식 자료의 항목별 비교</caption><thead><tr><th scope="col">항목</th>${selected.map(p => `<th scope="col"><span class="meta">${escape(p.군)}</span><a class="table-title" href="#/position/${encodeURIComponent(p.id)}">${escape(p.특기명)}</a><p class="meta">특기코드 ${escape(p.특기코드)}</p><div class="compare-actions">${compareButton(p)}<a href="#/position/${encodeURIComponent(p.id)}">상세 보기</a>${sourceFootnote()}</div></th>`).join('')}</tr></thead><tbody>${fields.map(([label, value]) => `<tr><th scope="row">${label}</th>${selected.map(p => `<td>${value(p)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<section class="empty panel"><h2>아직 담은 후보가 없습니다</h2><a class="button primary" href="#/candidates">후보 살펴보기</a></section>'}`;
}
function notFound() { return '<section class="empty panel"><h1>페이지를 찾을 수 없습니다</h1><a href="#/">조건 입력으로 돌아가기</a></section>'; }
function isHome() { return !location.hash || location.hash === '#/' || location.hash === '#main'; }
function render(focus = true) {
  const previous = document.activeElement;
  const compareIndex = [...main.querySelectorAll('[data-compare]')].indexOf(previous);
  const focusSelector = previous?.id ? `#${CSS.escape(previous.id)}` : previous?.tagName === 'H1' ? 'h1' :
    previous?.matches('.unjoined-group > summary') ? '.unjoined-group > summary' :
    ['data-recruitment', 'data-compare', 'data-ai-stop', 'data-ai-retry'].filter(attr => previous?.hasAttribute(attr))
      .map(attr => `[${attr}="${CSS.escape(previous.getAttribute(attr))}"]`).join('');
  let active = 'candidates';
  if (isHome()) { main.innerHTML = renderHome(); active = 'home'; }
  else if (location.hash === '#/candidates') main.innerHTML = renderCandidates();
  else if (location.hash === '#/compare') { main.innerHTML = renderCompare(); active = 'compare'; }
  else if (location.hash.startsWith('#/position/')) {
    let id; try { id = decodeURIComponent(location.hash.slice('#/position/'.length)); } catch { /* invalid URL */ }
    main.innerHTML = renderDetail(id);
  } else main.innerHTML = notFound();
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === active ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  updateCompare();
  document.title = `${main.querySelector('h1')?.textContent || '군 보직 후보 비교'} | 미미파`;
  if (focus) { const h = main.querySelector('h1'); if (h) { h.tabIndex = -1; h.focus(); } window.scrollTo(0, 0); }
  else {
    let next = focusSelector ? main.querySelector(focusSelector) : null;
    if (!next && compareIndex >= 0) {
      const buttons = [...main.querySelectorAll('[data-compare]')];
      next = buttons[Math.min(compareIndex, buttons.length - 1)] || main.querySelector('h1');
    }
    if (next?.tagName === 'H1') next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  }
}
function updateSuggestions() {
  const input = document.querySelector('#name-search');
  suggestions = searchNames(namesState?.names ?? [], input.value, conditions.selected, conditions.type);
  activeSuggestion = -1;
  input.removeAttribute('aria-activedescendant');
  input.setAttribute('aria-expanded', String(suggestions.length > 0));
  const list = document.querySelector('#name-suggestions');
  list.hidden = !suggestions.length;
  list.innerHTML = suggestions.map((name, i) => `<li role="option" id="suggestion-${i}" aria-selected="false" data-add-name="${i}">${escape(name)}</li>`).join('');
  document.querySelector('#name-status').textContent = suggestions.length ? `공식 이름 ${suggestions.length}개 표시 · 목록에서 선택하세요. 더 구체적으로 입력하면 결과를 좁힐 수 있습니다.` : input.value.trim() ? '일치하는 이름이 없습니다. 임의 입력은 선택되지 않습니다.' : '이름 일부를 입력한 뒤 목록에서 선택하세요.';
}
function addName(index) {
  const name = suggestions[index];
  if (!name || !namesState?.names.includes(name)) return;
  const selection = { name, type: conditions.type };
  if (!conditions.selected.some(s => selectionKey(s) === selectionKey(selection))) conditions.selected.push(selection);
  changedConditions(); render(false); document.querySelector('#name-search').focus();
}
main.addEventListener('input', event => {
  if (event.target.id === 'name-search') updateSuggestions();
  if (event.target.name === 'workText') { conditions.workText = event.target.value.slice(0, 500); clearAI(); }
});
main.addEventListener('keydown', event => {
  if (event.target.id !== 'name-search') return;
  if (event.key === 'Enter') { event.preventDefault(); if (activeSuggestion >= 0) addName(activeSuggestion); }
  if (event.key === 'Escape') { document.querySelector('#name-suggestions').hidden = true; event.target.setAttribute('aria-expanded', 'false'); activeSuggestion = -1; event.target.removeAttribute('aria-activedescendant'); }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && suggestions.length) {
    event.preventDefault();
    activeSuggestion = activeSuggestion < 0 ? (event.key === 'ArrowDown' ? 0 : suggestions.length - 1)
      : (activeSuggestion + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    document.querySelector('#name-suggestions').hidden = false;
    event.target.setAttribute('aria-expanded', 'true'); event.target.setAttribute('aria-activedescendant', `suggestion-${activeSuggestion}`);
    document.querySelectorAll('[data-add-name]').forEach((node, i) => node.setAttribute('aria-selected', String(i === activeSuggestion)));
    document.querySelector(`#suggestion-${activeSuggestion}`).scrollIntoView({ block: 'nearest' });
  }
});
main.addEventListener('change', event => {
  const { name, value, checked } = event.target;
  if (name === 'branch' && BRANCHES.includes(value)) {
    conditions.branch = value; conditions.selected = []; conditions.recruitment = ''; conditions.joinedOnly = false; changedConditions(); render(false);
  } else if (name === 'type') { conditions.type = value; render(false); }
  else if (name === 'recruitment') { conditions.recruitment = value; }
  else if (name === 'joinedOnly') { conditions.joinedOnly = checked; render(false); announce(document.querySelector('#result-count').textContent); }
  else if (name === 'aiEnabled') { conditions.aiEnabled = checked; clearAI(); }
});
main.addEventListener('toggle', event => {
  if (event.target.matches('.unjoined-group')) unjoinedOpen = event.target.open;
}, true);
main.addEventListener('submit', event => { if (event.target.id === 'conditions-form') { event.preventDefault(); location.hash = '/candidates'; } });
main.addEventListener('reset', event => { event.preventDefault(); conditions = emptyConditions(); changedConditions(); render(false); document.querySelector('#branch')?.focus(); });
main.addEventListener('click', event => {
  if (event.target.closest('[data-source-link]')) {
    event.preventDefault();
    const target = document.querySelector('#data-sources');
    target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'start' });
    return;
  }
  const recruitmentChip = event.target.closest('[data-recruitment]');
  if (recruitmentChip || event.target.closest('[data-clear-filters]')) {
    conditions.recruitment = recruitmentChip?.dataset.recruitment ?? '';
    if (!recruitmentChip) conditions.joinedOnly = false;
    render(false);
    if (!recruitmentChip) document.querySelector('[data-recruitment]')?.focus();
    announce(document.querySelector('#result-count').textContent);
    return;
  }
  const add = event.target.closest('[data-add-name]'); if (add) addName(Number(add.dataset.addName));
  const remove = event.target.closest('[data-remove-name]'); if (remove) { conditions.selected.splice(Number(remove.dataset.removeName), 1); changedConditions(); render(false); document.querySelector('#name-search')?.focus(); }
  if (event.target.closest('[data-names-retry]')) { namesState = undefined; render(false); }
  if (event.target.closest('[data-query-retry]')) { queryState = undefined; render(false); }
  if (event.target.closest('[data-ai-stop]')) { clearAI(); ai = { key: aiKey(), status: 'skipped' }; render(false); }
  if (event.target.closest('[data-ai-retry]')) { clearAI(); render(false); }
  const button = event.target.closest('[data-compare]');
  if (button) {
    const result = toggleCompare(compared, button.dataset.compare, validIds());
    if (result.status === 'full') return announce('비교함에는 최대 3개까지 담을 수 있습니다.');
    if (result.status === 'invalid') return;
    compared = result.ids; saveCompare();
    if (location.hash === '#/compare') render(false); else updateCompare();
    announce(`비교함 ${compared.length}개 · ${result.status === 'added' ? '담았습니다.' : '뺐습니다.'}`);
  }
});
window.addEventListener('offline', () => { if (ai?.status === 'loading') aiClient.cancel(); });
document.querySelector('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); main.scrollIntoView(); });
async function start() {
  try {
    [d1, manifest, report] = await Promise.all(['specialties.json', 'eligibility/index.json', 'join-report.json'].map(store.get));
    if (d1.meta.complete !== true || manifest.meta.complete !== true || manifest.version !== 2) throw new Error('완성 사본 필요');
    positions = createCatalog(d1, manifest, report); compared = readCompare(); render(false);
    window.addEventListener('hashchange', () => render());
    window.addEventListener('storage', event => { if (event.key === storageKey || event.key === null) { compared = readCompare(); if (location.hash === '#/compare') render(false); else updateCompare(); } });
  } catch {
    main.innerHTML = `<section class="empty panel" role="alert"><h1>공식 자료를 불러오지 못했습니다</h1><p>정적 서버와 연결 상태를 확인한 뒤 다시 시도해 주세요. 지원 가능 여부를 판단할 수 없습니다.</p>${source({ source: URLS.d1 }, '조회 실패 · 확인 불가')}${source({ source: URLS.d2 }, '조회 실패 · 확인 불가')}<button class="button primary" data-reload>다시 불러오기</button></section>`;
    main.querySelector('[data-reload]').addEventListener('click', () => location.reload());
  }
}
start();
