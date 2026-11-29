import { matchPositions, blendSimilarity, normalizeCompare, toggleCompare, COMPARE_LIMIT } from './logic.js';
import { createSimilarityClient } from './ai.js';

const main = document.querySelector('#main');
const storageKey = 'mimipa.compare.v1';
let positions = [];
let options;
let compared = [];
const emptyConditions = () => ({ major: '', certificates: [], interests: [], branch: '육군', workText: '' });
let conditions = emptyConditions();
const aiClient = createSimilarityClient();
let ai;
const aiExplanation = 'AI 설명 유사도는 입력 문장과 보직 설명이 얼마나 비슷한지에 대한 AI 추정이며, 지원 자격을 뜻하지 않습니다.';
const aiProgressMessage = stage => stage === 'computing'
  ? 'AI가 입력 문장과 보직 설명을 비교하고 있어요. 현재는 기본 조건 결과를 보여드려요.'
  : 'AI 모델을 불러오고 있어요. 첫 사용에는 시간이 걸릴 수 있어요. 현재는 기본 조건 결과를 보여드려요.';
let announcementTimer;
let announcementHideTimer;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const validIds = () => positions.map(position => position.id);
const list = values => values.length ? values.map(escape).join(', ') : '확인 필요';
const badge = position => `<span class="badge ${position.검증상태 === '공식 확인' ? 'verified' : ''}">${escape(position.검증상태)}</span>`;
const source = position => {
  // 데이터에 다른 프로토콜이 들어와도 실행 가능한 링크를 만들지 않습니다.
  let url = 'https://www.mma.go.kr';
  try { const parsed = new URL(position.출처URL); if (parsed.protocol === 'https:') url = parsed.href; } catch { /* 공식 홈페이지로 대체 */ }
  return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">공식 출처 확인 <span class="small">(새 창)</span></a>`;
};
const caution = () => `<aside class="notice"><strong>먼저 확인해 주세요</strong><p>현재 ${positions.length}개 항목은 분야 탐색용 예시입니다. 명칭·모집구분·관련 전공·자격을 공식 공고와 대조하지 않았습니다. 일치 표시는 지원 가능 여부를 뜻하지 않습니다.</p></aside>`;

function announce(message) {
  clearTimeout(announcementTimer);
  clearTimeout(announcementHideTimer);
  const element = document.querySelector('#announcement');
  element.textContent = '';
  announcementTimer = setTimeout(() => {
    element.textContent = message;
    announcementHideTimer = setTimeout(() => { element.textContent = ''; }, 8000);
  }, 30);
}

function storageWarning(message) {
  const element = document.querySelector('#storage-warning');
  element.hidden = false;
  element.textContent = message;
}

function readCompare() {
  try {
    return normalizeCompare(JSON.parse(localStorage.getItem(storageKey) || '[]'), validIds());
  } catch {
    storageWarning('저장된 비교함을 불러올 수 없습니다. 현재 화면에서는 담기·빼기를 사용할 수 있지만 새로고침 후에는 유지되지 않을 수 있습니다.');
    return [];
  }
}

function persistCompare() {
  try { localStorage.setItem(storageKey, JSON.stringify(compared)); }
  catch { storageWarning('브라우저에 비교함을 저장하지 못했습니다. 현재 화면에서는 사용할 수 있지만 새로고침하면 변경 사항이 사라질 수 있습니다.'); }
}

function compareButton(position) {
  const selected = compared.includes(position.id);
  return `<button type="button" class="button secondary compare-toggle" data-compare="${escape(position.id)}" aria-pressed="${selected}" aria-label="${escape(position.특기명)} ${selected ? '비교에서 빼기' : '비교에 담기'}">${selected ? '비교에서 빼기' : '비교에 담기'}</button>`;
}

function updateCompareControls() {
  document.querySelector('#compare-count').textContent = compared.length;
  document.querySelectorAll('[data-compare]').forEach(button => {
    const position = positions.find(item => item.id === button.dataset.compare);
    const selected = compared.includes(position.id);
    button.textContent = selected ? '비교에서 빼기' : '비교에 담기';
    button.setAttribute('aria-pressed', selected);
    button.setAttribute('aria-label', `${position.특기명} ${button.textContent}`);
  });
}

function checkboxes(values, name, selected) {
  return values.map(value => `<label class="choice"><input type="checkbox" name="${name}" value="${escape(value)}" ${selected.includes(value) ? 'checked' : ''}><span>${escape(value)}</span></label>`).join('');
}

function clearAI() {
  const wasLoading = ai?.status === 'loading';
  ai = undefined;
  if (wasLoading) aiClient.cancel();
}

function ensureAI() {
  const text = conditions.workText.trim();
  if (!text || ai?.text === text || !matchPositions(positions, conditions).length) return;
  const job = ai = { text, status: 'loading', stage: 'loading', scores: null };
  if (navigator.onLine === false) { job.status = 'failed'; return; }
  aiClient.score(text, positions, stage => {
    if (ai !== job || job.status !== 'loading') return;
    job.stage = stage;
    const message = document.querySelector('#ai-status-message');
    if (message) message.textContent = aiProgressMessage(stage);
  }).then(scores => {
    if (ai !== job || job.status !== 'loading') return;
    job.status = 'ready';
    job.scores = scores;
    if (location.hash === '#/candidates') {
      render(false);
      announce('AI 설명 유사도를 반영했습니다. 조건 일치 개수가 같은 후보 안에서 순서를 조정했어요.');
    }
  }).catch(() => {
    if (ai !== job || job.status !== 'loading') return;
    job.status = 'failed';
    if (location.hash === '#/candidates') {
      render(false);
      announce('AI를 사용할 수 없어 기본 조건 결과를 보여드려요.');
    }
  });
}

function renderAIStatus(hasResults) {
  if (!conditions.workText.trim()) return '';
  let message;
  let action = '';
  if (!hasResults) message = '조건에 맞는 후보가 없어 AI 설명 비교를 실행하지 않았어요.';
  else if (ai?.status === 'loading') {
    message = aiProgressMessage(ai.stage);
    action = '<button type="button" class="button secondary" data-ai-skip>AI 중단하고 기본 결과 보기</button>';
  } else if (ai?.status === 'ready') message = 'AI 설명 유사도를 반영했어요. 조건 일치 개수가 같을 때 설명이 더 비슷한 후보를 먼저 보여드려요.';
  else {
    message = ai?.status === 'skipped'
      ? 'AI 비교를 중단했어요. 기본 조건 결과를 보여드려요.'
      : '연결 상태나 브라우저 환경 때문에 AI를 사용할 수 없어 기본 조건 결과를 보여드려요.';
    action = '<button type="button" class="button secondary" data-ai-retry>AI 다시 시도</button>';
  }
  return `<aside class="panel ai-status"><p id="ai-status-message" role="status">${message}</p><p class="hint">${aiExplanation} 높음·보통·낮음은 설명 비교용 참고 구간입니다.</p>${action}</aside>`;
}

function renderHome() {
  return `<section class="hero">
    <div><span class="eyebrow">입대 준비, 내 조건에서 시작하기</span><h1>나에게 맞는 업무,<br>어떤 보직이 있을까?</h1><p class="hero-description">전공과 자격, 관심 있는 일을 골라 보세요.<br>관련 보직 후보를 살펴보고, 최대 3개를 나란히 비교할 수 있어요.</p></div>
    <aside class="hero-note"><span class="eyebrow">미미파 이용 안내</span><h2>선택의 시작을<br>조금 더 명확하게.</h2><p>조건 입력 → 후보 탐색 → 보직 비교</p><div class="note-divider"></div><p>지금은 육군 기술행정병 분야를 살펴볼 수 있어요. 최종 지원 전에는 공식 공고를 확인해 주세요.</p></aside>
  </section>
  ${caution()}
  <form id="conditions-form">
    <div class="section-heading"><div><span class="eyebrow">내 조건</span><h2>어떤 경험과 관심이 있나요?</h2></div><p>모든 조건은 선택 사항입니다.</p></div>
    <div class="form-grid">
      <section class="panel"><label class="field-title" for="major">전공</label><p class="hint" id="major-hint">가장 가까운 전공을 선택해 주세요.</p><select id="major" name="major" aria-describedby="major-hint"><option value="">선택 안 함</option>${options.전공.map(value => `<option value="${escape(value)}" ${conditions.major === value ? 'selected' : ''}>${escape(value)}</option>`).join('')}</select>
      <fieldset class="branch-field"><legend>희망 군종</legend><div class="choices">${options.군종.map(branch => `<label class="choice ${branch.사용가능 ? '' : 'unavailable'}"><input type="radio" name="branch" value="${escape(branch.이름)}" ${branch.사용가능 ? 'checked' : 'disabled'}><span>${escape(branch.이름)}${branch.사용가능 ? '' : ' <small>준비 중</small>'}</span></label>`).join('')}</div></fieldset></section>
      <fieldset class="panel"><legend>관심 업무 분야 <span class="optional">복수 선택</span></legend><p class="hint">해 보고 싶은 업무를 골라 주세요.</p><div class="choices">${checkboxes(options.관심분야, 'interests', conditions.interests)}</div></fieldset>
      <fieldset class="panel full-width"><legend>자격·면허 <span class="optional">복수 선택</span></legend><p class="hint">보유한 항목을 선택해 주세요. 목록은 탐색용이며 공식 인정 자격 목록이 아닙니다.</p><div class="choices">${checkboxes(options.자격면허, 'certificates', conditions.certificates)}</div></fieldset>
      <section class="panel full-width"><label class="field-title" for="work-text">하고 싶은 일을 자유롭게 적어 주세요 <span class="optional">선택</span></label><p class="hint" id="work-text-hint">예: 컴퓨터로 문제를 해결하는 일 · 최대 500자<br>${aiExplanation}</p><textarea id="work-text" name="workText" rows="3" maxlength="500" placeholder="컴퓨터로 문제를 해결하는 일" aria-describedby="work-text-hint work-text-privacy">${escape(conditions.workText)}</textarea><p class="hint" id="work-text-privacy">문장을 적고 후보 목록을 열면 AI 모델을 내려받습니다. 처음에는 인터넷 연결과 다운로드 시간이 필요해요. 문장은 브라우저 안에서만 처리하며 저장하거나 전송하지 않습니다. 개인정보는 입력하지 마세요.</p></section>
    </div>
    <div class="form-bottom"><p>조건을 선택하지 않으면 전체 후보를 보여드려요.<br><span class="small">입력 조건은 저장하지 않으며, 비교함의 보직만 이 브라우저에 저장합니다.</span></p><div class="actions"><button type="reset" class="button text-button">조건 초기화</button><button type="submit" class="button primary">후보 살펴보기</button></div></div>
  </form>`;
}

function renderCandidates() {
  const ruleResults = matchPositions(positions, conditions);
  const results = ai?.status === 'ready' && ai.text === conditions.workText.trim()
    ? blendSimilarity(ruleResults, ai.scores) : ruleResults;
  const chosen = [conditions.major, ...conditions.certificates, ...conditions.interests].filter(Boolean);
  return `<section class="page-heading"><span class="eyebrow">조건으로 좁혀 보는 선택지</span><h1>검토해 볼 만한 후보 <span class="heading-count">${results.length}</span></h1><p>선택한 조건 중 하나 이상이 일치하는 후보를 보여드려요.<br>일치 항목이 많은 순서이며, 지원 자격이나 합격 가능성 순위가 아닙니다.</p></section>
    <div class="filter-summary"><div class="tags"><span class="tag">육군</span>${chosen.length ? chosen.map(value => `<span class="tag">${escape(value)}</span>`).join('') : '<span class="small">선택 조건 없음 · 전체 후보</span>'}${conditions.workText.trim() ? '<span class="tag">자유 입력 사용</span>' : ''}</div><a class="button secondary" href="#/">조건 수정</a></div>
    ${caution()}
    ${renderAIStatus(results.length > 0)}
    ${results.length ? `<div class="candidate-grid">${results.map(({ position, reasons }) => `<article class="candidate panel"><div class="card-top"><span class="eyebrow">${escape(position.분야)}</span>${badge(position)}</div><h2>${escape(position.특기명)}</h2><p class="meta">${escape(position.군종)} · ${escape(position.모집구분)} · 예시</p><p class="description">${escape(position.업무설명)}</p><div class="match-reasons"><h3>이 후보가 보이는 이유</h3>${reasons.length ? `<ul>${reasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>` : '<p>조건을 선택하지 않아 전체 후보를 보고 있어요.</p>'}</div><p class="small">정보 확인일: ${escape(position.확인일 || '확인 필요')}</p><div class="card-actions"><a class="button primary" href="#/position/${encodeURIComponent(position.id)}" aria-label="${escape(position.특기명)} 상세 보기">상세 보기</a>${compareButton(position)}</div></article>`).join('')}</div><div class="bottom-link"><a class="button primary" href="#/compare">비교함 열기</a></div>` : `<section class="empty panel"><span class="empty-symbol" aria-hidden="true">?</span><h2>일치하는 후보가 아직 없어요</h2><p>현재 등록된 예시 데이터에서는 일치 항목을 찾지 못했어요.<br>지원할 수 있는 보직이 없다는 뜻은 아닙니다. 관심 업무를 더 선택하거나 전체 후보를 살펴보세요.</p><div class="actions"><a class="button primary" href="#/">조건 수정하기</a><button class="button secondary" type="button" data-show-all>전체 후보 보기</button></div></section>`}`;
}

const detailFields = [
  ['업무 설명', position => escape(position.업무설명)],
  ['관련 전공', position => list(position.관련전공)],
  ['관련 자격·면허', position => list(position.관련자격)],
  ['지원 요건', position => escape(position.지원요건)],
  ['모집 시기', position => escape(position.모집시기)],
  ['출처 링크', source],
  ['확인일', position => escape(position.확인일 || '확인 필요')],
  ['검증 상태', badge],
  ['비고', position => escape(position.비고)]
];

function renderDetail(id) {
  const position = positions.find(item => item.id === id);
  if (!position) return renderNotFound();
  return `<a class="back-link" href="#/candidates">후보 목록으로 돌아가기</a><section class="page-heading detail-heading"><div><span class="eyebrow">${escape(position.군종)} · ${escape(position.모집구분)} · ${escape(position.분야)}</span><h1>${escape(position.특기명)}</h1><p>${badge(position)} <span class="small">분야 탐색용 예시 · 정보 확인일: ${escape(position.확인일 || '확인 필요')}</span></p></div><div class="actions">${compareButton(position)}<a class="button primary" href="#/compare">비교함 보기</a></div></section>${caution()}<section class="panel detail-panel"><h2>보직 정보</h2><dl>${detailFields.map(([label, value]) => `<div class="detail-row"><dt>${label}</dt><dd>${value(position)}</dd></div>`).join('')}</dl></section>`;
}

function renderCompare() {
  const selected = compared.map(id => positions.find(position => position.id === id));
  return `<section class="page-heading"><span class="eyebrow">나란히 놓고 살펴보기</span><h1>내 비교함 <span class="heading-count">${selected.length} / ${COMPARE_LIMIT}</span></h1><p>관심 있는 후보를 최대 3개까지 비교할 수 있어요.<br>비교함은 이 브라우저에 저장됩니다.</p></section>${caution()}
  ${selected.length ? `<div class="section-heading"><h2>항목별 비교</h2><a class="button secondary" href="#/candidates">후보 더 살펴보기</a></div><p class="hint" id="table-hint">작은 화면에서는 표를 좌우로 스크롤해 주세요. 키보드 방향키로도 이동할 수 있습니다.</p><div class="table-scroll" role="region" aria-label="보직 후보 비교표" aria-describedby="table-hint" tabindex="0"><table><caption class="sr-only">선택한 ${selected.length}개 보직의 업무와 지원 정보 비교</caption><thead><tr><th scope="col">비교 항목</th>${selected.map(position => `<th scope="col"><span class="eyebrow">${escape(position.분야)}</span><a class="table-title" href="#/position/${encodeURIComponent(position.id)}">${escape(position.특기명)}</a>${compareButton(position)}</th>`).join('')}</tr></thead><tbody>${[['군종·모집구분', position => `${escape(position.군종)} · ${escape(position.모집구분)}`], ...detailFields].map(([label, value]) => `<tr><th scope="row">${label}</th>${selected.map(position => `<td>${value(position)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<section class="empty panel"><span class="empty-symbol" aria-hidden="true">+</span><h2>아직 담은 후보가 없어요</h2><p>후보 목록이나 상세 화면에서 ‘비교에 담기’를 눌러 보세요.<br>최대 3개 보직의 업무와 관련 정보를 함께 살펴볼 수 있어요.</p><a class="button primary" href="#/candidates">후보 살펴보기</a></section>`}`;
}

function renderNotFound() {
  return '<section class="empty panel"><h1>페이지를 찾을 수 없어요</h1><p>주소가 바뀌었거나 등록되지 않은 보직입니다.</p><a class="button primary" href="#/">조건 입력으로 돌아가기</a></section>';
}

function render(focus = true) {
  const hash = location.hash || '#/';
  let active = '';
  if (hash === '#/' || hash === '#main') { main.innerHTML = renderHome(); active = 'home'; }
  else if (hash === '#/candidates') { ensureAI(); main.innerHTML = renderCandidates(); active = 'candidates'; }
  else if (hash === '#/compare') { main.innerHTML = renderCompare(); active = 'compare'; }
  else if (hash.startsWith('#/position/')) {
    let id = ''; try { id = decodeURIComponent(hash.slice('#/position/'.length)); } catch { /* 없는 페이지 */ }
    main.innerHTML = renderDetail(id); active = 'candidates';
  } else main.innerHTML = renderNotFound();
  document.querySelectorAll('[data-nav]').forEach(link => {
    if (link.dataset.nav === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.title = `${main.querySelector('h1')?.textContent || '군 보직 후보 비교'} | 미미파`;
  updateCompareControls();
  if (focus) { const heading = main.querySelector('h1'); heading.tabIndex = -1; heading.focus(); window.scrollTo(0, 0); }
}

function readForm(form) {
  const values = new FormData(form);
  const workText = String(values.get('workText') || '').slice(0, 500);
  if (workText.trim() !== conditions.workText.trim()) clearAI();
  conditions = { major: values.get('major') || '', certificates: values.getAll('certificates'), interests: values.getAll('interests'), branch: values.get('branch') || '육군', workText };
}

main.addEventListener('input', event => {
  if (event.target.name === 'workText') readForm(event.target.form);
});
main.addEventListener('change', event => {
  if (event.target.form?.id === 'conditions-form') readForm(event.target.form);
});
main.addEventListener('submit', event => {
  if (event.target.id !== 'conditions-form') return;
  event.preventDefault(); readForm(event.target); location.hash = '/candidates';
});
main.addEventListener('reset', event => {
  event.preventDefault();
  clearAI(); conditions = emptyConditions();
  render(false); document.querySelector('#major').focus(); announce('선택한 조건을 초기화했습니다.');
});
main.addEventListener('click', event => {
  if (event.target.closest('[data-ai-skip]')) {
    ai.status = 'skipped'; aiClient.cancel(); render(false);
    announce('AI 비교를 중단하고 기본 조건 결과를 보여드려요.');
  }
  if (event.target.closest('[data-ai-retry]')) { clearAI(); render(false); }
  const button = event.target.closest('[data-compare]');
  if (button) {
    const result = toggleCompare(compared, button.dataset.compare, validIds());
    if (result.status === 'full') { announce('비교함에는 최대 3개까지 담을 수 있어요. 기존 후보를 뺀 뒤 다시 담아 주세요.'); return; }
    if (result.status === 'invalid') return;
    const position = positions.find(item => item.id === button.dataset.compare);
    compared = result.ids; persistCompare();
    if (location.hash === '#/compare') { render(false); const next = main.querySelector('[data-compare]') || main.querySelector('h1'); next.tabIndex = 0; next.focus(); }
    else updateCompareControls();
    announce(`${position.특기명}${result.status === 'added' ? ' 후보를 비교함에 담았습니다.' : ' 후보를 비교함에서 뺐습니다.'} 현재 ${compared.length}개입니다.`);
  }
  if (event.target.closest('[data-show-all]')) { clearAI(); conditions = emptyConditions(); render(); }
});

window.addEventListener('offline', () => {
  if (ai?.status === 'loading') aiClient.cancel();
});

document.querySelector('.skip-link').addEventListener('click', event => { event.preventDefault(); main.focus(); main.scrollIntoView(); });

async function start() {
  try {
    const responses = await Promise.all(['positions', 'options'].map(name => fetch(new URL(`../data/${name}.json`, import.meta.url))));
    if (responses.some(response => !response.ok)) throw new Error('자료 요청 실패');
    [positions, options] = await Promise.all(responses.map(response => response.json()));
    compared = readCompare(); render(false);
    window.addEventListener('hashchange', () => render());
    window.addEventListener('storage', event => {
      if (event.key !== storageKey && event.key !== null) return;
      compared = readCompare();
      if (location.hash === '#/compare') render(); else updateCompareControls();
      announce('다른 탭에서 변경한 비교함을 반영했습니다.');
    });
  } catch {
    main.innerHTML = '<section class="empty panel" role="alert"><h1>정보를 불러오지 못했어요</h1><p>정적 서버로 접속했는지 확인해 주세요. 연결 상태를 확인한 뒤 다시 시도할 수 있습니다.</p><button type="button" class="button primary" id="retry">다시 불러오기</button></section>';
    document.querySelector('#retry').addEventListener('click', () => location.reload());
  }
}
start();
