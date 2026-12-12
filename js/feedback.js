// 지인 피드백: 사이트 맨 아래(푸터)의 작은 '의견 보내기' 버튼과 짧은 입력 창.
// 서버(api/feedback.mjs)가 받는 곳(비공개 GitHub 저장소)이 설정돼 있다고 답할 때만 버튼을 보여 준다.
// 미미가 걸어 다니는 오른쪽 아래와 겹치지 않도록 푸터 왼쪽에만 둔다.
export const FEEDBACK_URL = '/api/feedback';
export const MESSAGE_MAX = 500;
export const NAME_MAX = 20;

// 지금 보고 있는 화면 이름(피드백이 어느 화면 이야기인지 알 수 있게 함께 보낸다).
export function pageName(hash = '', chatOpen = false) {
  if (chatOpen) return '미미에게 묻기';
  if (!hash || hash === '#' || hash === '#/') return '시작 화면';
  if (hash.startsWith('#/position/')) return '군사특기 상세';
  return { '#/guide': '입대 안내', '#/profile': '내 프로필', '#/search': '군사특기 찾기', '#/candidates': '후보 목록', '#/compare': '비교함' }[hash] || '기타';
}

// 어떤 상태에서 보낸 피드백인지 함께 보내는 정보. 개인정보는 넣지 않는다(입력창에 한 줄로 알린다).
export function deviceKind(width, coarse) {
  if (!coarse) return 'PC';
  return width >= 768 ? '태블릿' : '휴대폰';
}
export function browserName(ua = '') {
  if (/KAKAOTALK/i.test(ua)) return '카카오톡';
  if (/NAVER\(inapp/i.test(ua)) return '네이버';
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox|FxiOS/.test(ua)) return 'Firefox';
  if (/Chrome|CriOS/.test(ua)) return 'Chrome';
  if (/Safari/.test(ua)) return 'Safari';
  return '기타';
}
export function collectContext(win = window) {
  const route = /^#\/[\w/.-]{0,80}$/.test(win.location.hash) ? win.location.hash : '';
  return {
    route,
    device: deviceKind(win.innerWidth, win.matchMedia?.('(pointer: coarse)').matches),
    viewport: `${win.innerWidth}x${win.innerHeight}`,
    browser: browserName(win.navigator.userAgent),
  };
}

export function errorMessage(status) {
  if (status === 429) return '조금 전에 이미 보내 주셨어요. 10분쯤 뒤에 다시 보내 주세요.';
  if (status === 400 || status === 413) return `5자 이상 ${MESSAGE_MAX}자 이하로 적어 주세요.`;
  return '지금은 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.';
}

const dialogMarkup = () => `
  <form method="dialog" class="feedback-form" novalidate>
    <div class="feedback-head">
      <h2 id="feedback-title">의견 보내기</h2>
      <button type="button" class="feedback-close" data-feedback-close aria-label="닫기">×</button>
    </div>
    <p class="feedback-lead">써 보면서 불편했던 점, 헷갈린 말, 있었으면 하는 기능을 짧게 남겨 주세요. 미미파를 만든 사람만 읽어요.</p>
    <label class="feedback-label" for="feedback-message">의견</label>
    <textarea id="feedback-message" name="message" rows="5" maxlength="${MESSAGE_MAX}" required placeholder="예: 후보 목록에서 조건 줄이 무슨 뜻인지 헷갈렸어요."></textarea>
    <div class="feedback-meta"><p class="feedback-privacy">이름·전화번호·학번 같은 개인정보는 적지 마세요.</p><span class="feedback-count" aria-live="polite"><span data-feedback-count>0</span>/${MESSAGE_MAX}</span></div>
    <label class="feedback-label" for="feedback-name">누구인지 <span class="optional">(선택, 별명만)</span></label>
    <input id="feedback-name" name="name" type="text" maxlength="${NAME_MAX}" autocomplete="off" placeholder="예: 같은 과 친구">
    <p class="feedback-auto">함께 보내는 정보: 보던 화면, 기기 종류·화면 크기, 브라우저, 사이트 버전, 보낸 시각</p>
    <div class="feedback-trap" aria-hidden="true"><label>웹사이트<input name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
    <p class="feedback-error" role="alert" hidden></p>
    <div class="feedback-actions">
      <button type="button" class="button secondary" data-feedback-close>취소</button>
      <button type="submit" class="button primary">보내기</button>
    </div>
  </form>
  <div class="feedback-done" hidden>
    <h2 tabindex="-1">고마워요!</h2>
    <p>의견이 잘 전달됐어요. 더 좋은 미미파를 만드는 데 쓸게요.</p>
    <div class="feedback-actions"><button type="button" class="button primary" data-feedback-close>닫기</button></div>
  </div>`;

export function setupFeedback({ footer = document.querySelector('.site-footer'), isChatOpen = () => false, request = fetch } = {}) {
  if (!footer || typeof HTMLDialogElement === 'undefined') return;
  request(FEEDBACK_URL, { headers: { Accept: 'application/json' } })
    .then(r => r.ok ? r.json() : null)
    .then(data => { if (data?.enabled === true) mount(footer, isChatOpen, request); })
    .catch(() => {});
}

function mount(footer, isChatOpen, request) {
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.className = 'feedback-open';
  opener.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>의견 보내기';
  opener.setAttribute('aria-haspopup', 'dialog');
  // 푸터 맨 아래 왼쪽 줄에 둔다. 미미(오른쪽 아래)와 미미 말풍선(미미 위쪽)을 피하는 자리다.
  const row = document.createElement('div');
  row.className = 'footer-feedback';
  row.append(opener);
  footer.append(row);

  const dialog = document.createElement('dialog');
  dialog.className = 'feedback-dialog';
  dialog.setAttribute('aria-labelledby', 'feedback-title');
  dialog.innerHTML = dialogMarkup();
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const done = dialog.querySelector('.feedback-done');
  const message = form.elements.message;
  const count = dialog.querySelector('[data-feedback-count]');
  const error = dialog.querySelector('.feedback-error');
  const submit = form.querySelector('[type=submit]');
  let page = '기타', context = {};

  const showError = text => { error.textContent = text; error.hidden = !text; };
  message.addEventListener('input', () => { count.textContent = [...message.value].length; showError(''); });
  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-feedback-close]') || event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => opener.focus());
  opener.addEventListener('click', () => {
    page = pageName(location.hash, isChatOpen());
    context = collectContext(); // 창을 연 순간의 상태
    if (!done.hidden) { form.reset(); count.textContent = '0'; }
    form.hidden = false; done.hidden = true; showError('');
    dialog.showModal();
    message.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = message.value.trim();
    if ([...text].length < 5) { showError('5자 이상 적어 주세요.'); message.focus(); return; }
    submit.disabled = true; submit.textContent = '보내는 중…';
    try {
      const response = await request(FEEDBACK_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ message: text, name: form.elements.name.value.trim(), page, context, website: form.elements.website.value }),
      });
      if (!response.ok) { showError(errorMessage(response.status)); return; }
      form.hidden = true; done.hidden = false;
      done.querySelector('h2').focus();
    } catch { showError(errorMessage(0)); }
    finally { submit.disabled = false; submit.textContent = '보내기'; }
  });
}
