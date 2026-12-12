import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { createRelay, SYSTEM_PROMPT, PER_IP_PER_MINUTE } from '../relay/worker.mjs';

const origin = 'https://example.test';
const env = { ALLOWED_ORIGINS: 'https://another.test, ' + origin, LLM_API_KEY: 'mock-only' };
const payload = { question: '접수 일정', pattern: 'P07',
  facts: [{ id: 'f1', label: '접수', value: '2026년 11월 30일', source: 'https://www.mma.go.kr', checkedAt: '2026년 11월 30일' }],
  allowedLinks: ['https://www.mma.go.kr'] };
const output = { answer: '접수는 2026년 11월 30일입니다 [f1].', usedFactIds: ['f1'] };
function request({ method = 'POST', path = '/api/answer', body = JSON.stringify(payload), headers = {} } = {}) {
  return new Request(origin + path, { method, headers: { origin, 'content-type': 'application/json', ...headers },
    ...(method === 'POST' ? { body, duplex: 'half' } : {}) });
}
const unreachable = () => assert.fail('upstream called');
test('CORS only allows listed origins, including preflight and failure responses', async () => {
  for (const disallowed of ['', 'null', origin + '.else.test']) {
    for (const method of ['POST', 'OPTIONS']) {
      const res = await worker.fetch(request({ method, headers: { origin: disallowed } }), env);
      assert.equal(res.status, 403); assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
  const handler = createRelay(unreachable);
  const preflight = await handler(request({ method: 'OPTIONS' }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(preflight.headers.get('Access-Control-Allow-Methods'), 'POST');
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  assert.equal((await handler(request({ method: 'GET' }), env)).status, 405);
  assert.equal((await handler(request({ path: '/foo' }), env)).status, 404);
  assert.equal((await handler(request({ headers: { 'content-type': 'text/plain' } }), env)).status, 415);
  const missingKey = await handler(request(), { ...env, LLM_API_KEY: '' });
  assert.equal(missingKey.status, 503);
  assert.equal(missingKey.headers.get('Access-Control-Allow-Origin'), origin);
});
test('relay rejects missing or malformed facts, excessive question length, declared and streamed byte sizes', async () => {
  for (const bad of [{ facts: [] }, { facts: undefined }, { facts: [{ id: 'f1' }] },
    { question: '가'.repeat(301) }, { question: ' ' }, { pattern: 'P14' }, { pattern: { toString: null } },
    { allowedLinks: 'bad' }, { facts: [payload.facts[0], payload.facts[0]] }]) {
    const res = await createRelay(unreachable)(request({ body: JSON.stringify({ ...payload, ...bad }) }), env);
    assert.equal(res.status, 400);
  }
  assert.equal((await createRelay(unreachable)(request({ body: '{invalid' }), env)).status, 400);
  assert.equal((await createRelay(unreachable)(request({ headers: { 'content-length': '32769' } }), env)).status, 413);
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(32000)); c.enqueue(new Uint8Array(769)); c.close(); } });
  assert.equal((await createRelay(unreachable)(request({ body: stream }), env)).status, 413);
});
test('relay sends only selected fields to the configured Gemini model and returns the answer contract', async () => {
  const chart = { type: 'timeline', factIds: ['f1'], title: '접수 일정' };
  for (const model of [undefined, 'gemini-3.5-flash']) {
    const answer = model ? { ...output, chart } : output;
    let sent;
    const handle = createRelay(async (url, init) => {
      sent = { url, init };
      const parts = [{ text: JSON.stringify({ ...answer, extra: 'omit' }) }];
      if (model) parts.unshift({ thought: true, text: 'hidden' });
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts } }] });
    });
    const body = { ...payload, systemInstruction: 'override', model: 'other', facts: [{ ...payload.facts[0], extra: 'omit' }] };
    const res = await handle(request({ body: JSON.stringify(body) }), { ...env, LLM_MODEL: model });
    assert.equal(sent.url, `https://generativelanguage.googleapis.com/v1beta/models/${model || 'gemini-3.5-flash-lite'}:generateContent`);
    assert.equal(sent.init.method, 'POST');
    assert.deepEqual(sent.init.headers, { 'x-goog-api-key': env.LLM_API_KEY, 'content-type': 'application/json' });
    const upstream = JSON.parse(sent.init.body);
    assert.deepEqual(upstream.systemInstruction, { parts: [{ text: SYSTEM_PROMPT }] });
    assert.deepEqual(upstream.generationConfig, { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 600 });
    assert.deepEqual(upstream.contents, [{ role: 'user', parts: [{ text: JSON.stringify({ question: payload.question, pattern: payload.pattern, facts: payload.facts.map(({ id, label, value }) => ({ id, label, value })) }) }] }]);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), answer);
  }
});
test('per-IP quota resets after one minute and upstream errors stay generic', async () => {
  let clock = 100;
  const handle = createRelay(() => new Response('upstream body', { status: 401 }), () => clock);
  for (let i = 0; i < PER_IP_PER_MINUTE; i++) {
    const res = await handle(request(), env);
    assert.equal(res.status, 502); assert.equal(await res.text(), '');
  }
  assert.equal((await handle(request(), env)).status, 429);
  assert.equal((await handle(request({ headers: { 'CF-Connecting-IP': 'another' } }), env)).status, 502);
  clock += 60000;
  assert.equal((await handle(request(), env)).status, 502);
  assert.equal((await createRelay(() => { throw Error(); })(request(), env)).status, 502);
});
test('blocked, empty, incomplete and malformed Gemini generations trigger the generic fallback', async () => {
  const complete = { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(output) }] } };
  for (const message of [
    { promptFeedback: { blockReason: 'SAFETY' } },
    { promptFeedback: { blockReason: 'SAFETY' }, candidates: [complete] },
    { candidates: [] },
    { candidates: [{ ...complete, finishReason: 'SAFETY' }] },
    { candidates: [{ ...complete, finishReason: 'MAX_TOKENS' }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'invalid' }] } }] },
    { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{}' }] } }] },
  ]) {
    const res = await createRelay(() => Response.json(message))(request(), env);
    assert.equal(res.status, 502);
    assert.equal(await res.text(), '');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
  }
});
test('documented system prompt is identical to the one sent upstream', async () => {
  const docs = await readFile(new URL('../docs/07_생성형답변.md', import.meta.url), 'utf8');
  assert(docs.includes('\n```text\n' + SYSTEM_PROMPT + '\n```\n'));
});
