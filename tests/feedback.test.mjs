import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeedback, issueTarget, plainMarkdown, DEFAULT_REPO, feedbackText, clientContext, serverContext, PER_IP_PER_WINDOW, IP_WINDOW_MS } from '../relay/feedback.mjs';
import { pageName, errorMessage, deviceKind, browserName, collectContext } from '../js/feedback.js';

const TOKEN = 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz';
const ORIGIN = 'https://project-mimipa.vercel.app';
const DEPLOY = { VERCEL_GIT_COMMIT_SHA: 'abcdef1234567890abcdef1234567890abcdef12', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_ENV: 'production', VERCEL_GIT_REPO_OWNER: 'tk2026mainq', VERCEL_GIT_REPO_SLUG: 'project-mimipa' };
const env = (extra = {}) => ({ FEEDBACK_GITHUB_TOKEN: TOKEN, ALLOWED_ORIGINS: ORIGIN, CLIENT_IP: '1.2.3.4', ...DEPLOY, ...extra });
const post = (body, headers = {}) => new Request(`${ORIGIN}/api/feedback`, {
  method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const context = { route: '#/candidates', device: '휴대폰', viewport: '390x844', browser: 'Safari' };
const good = { message: '후보 목록 조건 줄이 헷갈려요', name: '친구', page: '후보 목록', context, website: '' };
function upstreamSpy(status = 201) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init }); return new Response(null, { status }); };
  return Object.assign(fn, { calls });
}

test('a fine-grained token enables the box; repo defaults to the private feedback repo', () => {
  assert.deepEqual(issueTarget({ FEEDBACK_GITHUB_TOKEN: ` ${TOKEN} ` }), { url: `https://api.github.com/repos/${DEFAULT_REPO}/issues`, token: TOKEN });
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: TOKEN, FEEDBACK_GITHUB_REPO: 'me/other' }).url, 'https://api.github.com/repos/me/other/issues');
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: TOKEN, FEEDBACK_GITHUB_REPO: '../../x' }), null);
  assert.equal(issueTarget({ FEEDBACK_GITHUB_TOKEN: 'nope' }), null);
  assert.equal(issueTarget({}), null);
});

test('GET reports whether the button should show, without leaking the address', async () => {
  const on = await createFeedback(upstreamSpy())(new Request(`${ORIGIN}/api/feedback`), env());
  assert.deepEqual(await on.json(), { enabled: true });
  const off = await createFeedback(upstreamSpy())(new Request(`${ORIGIN}/api/feedback`), env({ FEEDBACK_GITHUB_TOKEN: '' }));
  assert.deepEqual(await off.json(), { enabled: false });
});

test('feedback becomes an issue: escaped text, no mentions, sending state attached', async () => {
  const spy = upstreamSpy();
  const time = Date.parse('2026-12-12T10:23:00Z');
  const res = await createFeedback(spy, () => time)(post({ ...good, message: '@everyone 버튼이 *작아요*' }), env());
  assert.equal(res.status, 200);
  assert.equal(spy.calls.length, 1);
  assert.equal(spy.calls[0].url, `https://api.github.com/repos/${DEFAULT_REPO}/issues`);
  assert.equal(spy.calls[0].init.headers.authorization, `Bearer ${TOKEN}`);
  const body = JSON.parse(spy.calls[0].init.body);
  assert.equal(body.title, '[후보 목록] @\u200beveryone 버튼이 *작아요*');
  assert.equal(body.body, [
    '> @\u200beveryone 버튼이 \\*작아요\\*', '',
    '**보낸 사람**: 친구', '',
    '#### 보낸 때 상태(자동)',
    '- 화면: 후보 목록 (`#/candidates`)',
    '- 기기: 휴대폰 · 390×844 · Safari',
    `- 사이트 버전: [abcdef1 (main, 운영)](https://github.com/tk2026mainq/project-mimipa/commit/${DEPLOY.VERCEL_GIT_COMMIT_SHA})`,
    '- 받은 시각: 2026-12-12 19:23 (한국시간)',
  ].join('\n'));
  assert(!body.body.includes('1.2.3.4'), 'no IP in the issue');
  assert.equal(plainMarkdown('[a](b) <i>'), '\\[a\\]\\(b\\) \\<i\\>');
  const long = feedbackText({ message: '가'.repeat(60) });
  assert.equal(long.title, `[기타] ${'가'.repeat(40)}…`);
});

test('client context only accepts known shapes; deploy info degrades gracefully', () => {
  assert.deepEqual(clientContext({ route: 'javascript:alert(1)', device: '<b>', viewport: '1e9x1', browser: 'Netscape' }), { route: '', device: '', viewport: '', browser: '' });
  assert.deepEqual(clientContext(null), { route: '', device: '', viewport: '', browser: '' });
  assert.equal(feedbackText({ message: '다섯 글자 이상', context: 'x' }).text.includes('기기: 알 수 없음'), true);
  assert.equal(serverContext({}).version, '알 수 없음(로컬)');
  assert.equal(serverContext({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'feat/x' }).version, 'abcdef1 (feat/x, 미리보기)');
  assert.equal(serverContext({ VERCEL_GIT_COMMIT_SHA: 'zzz' }).commitUrl, '');
});

test('rejects other sites, wrong types, bad lengths; honeypot is silently dropped', async () => {
  const spy = upstreamSpy();
  const handle = createFeedback(spy);
  assert.equal((await handle(post(good, { Origin: 'https://evil.example' }), env())).status, 403);
  assert.equal((await handle(post(good, { 'Content-Type': 'text/plain' }), env())).status, 415);
  assert.equal((await handle(post({ ...good, message: '짧음' }), env({ CLIENT_IP: 'a' }))).status, 400);
  assert.equal((await handle(post({ ...good, message: '가'.repeat(501) }), env({ CLIENT_IP: 'b' }))).status, 400);
  assert.equal((await handle(post({ ...good, name: '가'.repeat(21) }), env({ CLIENT_IP: 'c' }))).status, 400);
  assert.equal((await handle(post('x'.repeat(5000)), env({ CLIENT_IP: 'd' }))).status, 413);
  assert.equal((await handle(post({ ...good, website: 'http://spam' }), env({ CLIENT_IP: 'e' }))).status, 200);
  assert.equal((await handle(post(good), env({ FEEDBACK_GITHUB_TOKEN: '' }))).status, 503);
  assert.equal(spy.calls.length, 0);
});

test('rate limit: a few per IP per ten minutes, then resets', async () => {
  let time = 1_000_000;
  const handle = createFeedback(upstreamSpy(), () => time);
  for (let i = 0; i < PER_IP_PER_WINDOW; i++) assert.equal((await handle(post(good), env())).status, 200);
  assert.equal((await handle(post(good), env())).status, 429);
  assert.equal((await handle(post(good), env({ CLIENT_IP: '5.6.7.8' }))).status, 200, 'other people are not blocked');
  time += IP_WINDOW_MS;
  assert.equal((await handle(post(good), env())).status, 200);
});

test('GitHub failure becomes 502; unknown page names become 기타', async () => {
  assert.equal((await createFeedback(upstreamSpy(500))(post(good), env())).status, 502);
  assert.equal(feedbackText({ message: '다섯 글자 이상', page: '<script>' }).page, '기타');
  assert.equal(feedbackText({ message: '  \n  ' }), null);
});

test('dialog helpers: page names, device, browser, collected context', () => {
  assert.equal(pageName(''), '시작 화면');
  assert.equal(pageName('#/candidates'), '후보 목록');
  assert.equal(pageName('#/position/army-1'), '군사특기 상세');
  assert.equal(pageName('#/compare', true), '미미에게 묻기');
  assert.equal(pageName('#/unknown'), '기타');
  assert.match(errorMessage(429), /10분/);
  assert.equal(deviceKind(1280, false), 'PC');
  assert.equal(deviceKind(390, true), '휴대폰');
  assert.equal(deviceKind(820, true), '태블릿');
  assert.equal(browserName('Mozilla/5.0 (iPhone) AppleWebKit Version/18 Mobile Safari/604.1 KAKAOTALK 10.0'), '카카오톡');
  assert.equal(browserName('Mozilla/5.0 (Windows) Chrome/130 Safari/537 Edg/130'), 'Edge');
  assert.equal(browserName('Mozilla/5.0 (iPhone) Version/18 Mobile Safari/604.1'), 'Safari');
  assert.equal(browserName('Mozilla/5.0 (Linux; Android) SamsungBrowser/25 Chrome/120 Safari'), 'Samsung Internet');
  const win = { location: { hash: '#/position/army-1' }, innerWidth: 390, innerHeight: 844, matchMedia: () => ({ matches: true }), navigator: { userAgent: 'CriOS/130 Safari' } };
  const c = collectContext(win);
  assert.deepEqual(c, { route: '#/position/army-1', device: '휴대폰', viewport: '390x844', browser: 'Chrome' });
  assert.deepEqual(clientContext(c), { ...c, viewport: '390×844' }, 'what the page collects passes the server check');
});
