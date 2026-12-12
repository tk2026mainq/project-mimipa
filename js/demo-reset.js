// 기말 평가 행사 시연용 '처음 상태로 되돌리기' (한시 기능).
// - 평소에는 아무 일도 하지 않는다. 시연 기기에서 주소 끝에 ?demo=1 을 붙여 한 번 열면 그 브라우저에서 켜지고, ?demo=0 으로 끈다.
// - 켜져 있을 때: Alt+Shift+R(맥은 Option+Shift+R) 또는 왼쪽 위 미미파 로고를 3초 안에 5번 누르면
//   이 사이트가 브라우저에 저장한 것(프로필·비교함·대화창 상태 등)을 지우고 시작 화면으로 새로 연다.
// - 임베딩 모델 파일(Cache Storage)은 지우지 않는다. 지우면 다음 방문자가 AI 찾기를 켤 때 모델을 다시 받느라 느려진다.
// 행사 뒤 없애려면 이 파일과 index.html의 <script ... demo-reset.js> 한 줄만 지우면 된다.

export const DEMO_FLAG_KEY = 'mimipa.demo.v1';
export const RESET_NOTICE_KEY = 'mimipa.demo.didReset';
export const TAP_COUNT = 5;
export const TAP_WINDOW_MS = 3000;

// ?demo=1 → 'on', ?demo=0 → 'off', 그 밖 → null
export function demoParam(search) {
  const value = new URLSearchParams(search).get('demo');
  if (value === null) return null;
  return ['0', 'off', 'false'].includes(value.toLowerCase()) ? 'off' : 'on';
}

// 지울 localStorage 키: 시연 모드 표시만 남기고 전부.
export function keysToRemove(keys) { return keys.filter(key => key !== DEMO_FLAG_KEY); }

// 키보드 단축키: Alt(Option)+Shift+R. 맥에서 Option을 누르면 event.key가 다른 글자가 되므로 event.code로 본다.
export function isResetCombo(event) {
  return event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && (event.code === 'KeyR' || event.key?.toLowerCase() === 'r');
}

// 로고 연속 누르기 판정: 최근 TAP_WINDOW_MS 안에 TAP_COUNT번이면 true.
export function createTapCounter(count = TAP_COUNT, windowMs = TAP_WINDOW_MS) {
  let taps = [];
  return now => {
    taps = taps.filter(t => now - t < windowMs);
    taps.push(now);
    if (taps.length < count) return false;
    taps = [];
    return true;
  };
}

function listKeys(storage) {
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) keys.push(storage.key(i));
  return keys;
}

async function deleteDatabases(idb) {
  if (!idb?.databases) return;
  const all = await idb.databases();
  await Promise.all(all.filter(db => db.name).map(db => new Promise(resolve => {
    const request = idb.deleteDatabase(db.name);
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  })));
}

// 이 사이트의 브라우저 저장소를 비운다. 모델 캐시(Cache Storage)는 그대로 둔다.
export async function wipeSiteData({ local = globalThis.localStorage, session = globalThis.sessionStorage, idb = globalThis.indexedDB } = {}) {
  try { keysToRemove(listKeys(local)).forEach(key => local.removeItem(key)); } catch { /* 저장소를 못 쓰면 넘어간다 */ }
  try { session.clear(); } catch { /* ignore */ }
  try { await Promise.race([deleteDatabases(idb), new Promise(resolve => setTimeout(resolve, 1500))]); } catch { /* ignore */ }
}

function toast(message) {
  const node = document.querySelector('#announcement');
  if (!node) return;
  node.textContent = message;
  setTimeout(() => { if (node.textContent === message) node.textContent = ''; }, 5000);
}

export function setupDemoReset({ win = window, doc = document } = {}) {
  const local = win.localStorage;
  const param = demoParam(win.location.search);
  try {
    if (param === 'on') local.setItem(DEMO_FLAG_KEY, '1');
    if (param === 'off') local.removeItem(DEMO_FLAG_KEY);
  } catch { /* ignore */ }
  if (param) {
    // 주소창에서 ?demo=… 는 지워 둔다(방문자에게 보이지 않게).
    const url = new URL(win.location.href);
    url.searchParams.delete('demo');
    win.history.replaceState(win.history.state, '', url.pathname + url.search + url.hash);
  }
  let on = false;
  try { on = local.getItem(DEMO_FLAG_KEY) === '1'; } catch { /* ignore */ }
  if (!on) { if (param === 'off') toast('시연 모드를 껐어요.'); return; }

  let notice = '';
  try { notice = win.sessionStorage.getItem(RESET_NOTICE_KEY) || ''; win.sessionStorage.removeItem(RESET_NOTICE_KEY); } catch { /* ignore */ }
  if (notice) toast('처음 상태로 되돌렸어요.');
  else if (param === 'on') toast('시연 모드를 켰어요. Option(Alt)+Shift+R 또는 로고 5번 누르기로 처음 상태로 돌아가요.');

  let resetting = false;
  async function reset() {
    if (resetting) return;
    resetting = true;
    await wipeSiteData({ local, session: win.sessionStorage, idb: win.indexedDB });
    try { win.sessionStorage.setItem(RESET_NOTICE_KEY, '1'); } catch { /* ignore */ }
    // 주소의 ?feedback 같은 것도 떼고 시작 화면(#/)으로 새로 연다. 메모리에 있던 대화 기록·조건도 이때 사라진다.
    win.history.replaceState(null, '', win.location.pathname + '#/');
    win.location.reload();
  }

  win.addEventListener('keydown', event => {
    if (!isResetCombo(event)) return;
    event.preventDefault();
    reset();
  }, true);

  const tapped = createTapCounter();
  doc.addEventListener('click', event => {
    if (!event.target.closest?.('.brand')) return;
    if (tapped(Date.now())) { event.preventDefault(); reset(); }
  }, true);
  // 휴대폰·태블릿에서 빠르게 연달아 눌러도 확대되지 않게.
  const brand = doc.querySelector('.brand');
  if (brand) brand.style.touchAction = 'manipulation';
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') setupDemoReset();
