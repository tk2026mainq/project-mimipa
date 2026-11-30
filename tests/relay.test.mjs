import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { createRelay, SYSTEM_PROMPT } from '../relay/worker.mjs';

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
    { question: '가'.repeat(301) }, { question: ' ' }, { pattern: 'P13' }, { pattern: { toString: null } },
    { allowedLinks: 'bad' }, { facts: [payload.facts[0], payload.facts[0]] }]) {
    const res = await createRelay(unreachable)(request({ body: JSON.stringify({ ...payload, ...bad }) }), env);
    assert.equal(res.status, 400);
  }
  assert.equal((await createRelay(unreachable)(request({ body: '{invalid' }), env)).status, 400);
  assert.equal((await createRelay(unreachable)(request({ headers: { 'content-length': '32769' } }), env)).status, 413);
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(32000)); c.enqueue(new Uint8Array(769)); c.close(); } });
  assert.equal((await createRelay(unreachable)(request({ body: stream }), env)).status, 413);
});
test('relay forwards only selected fields and returns model JSON without credentials or thinking blocks', async () => {
  for (const model of [undefined, 'claude-haiku-4-5']) {
    const handle = createRelay(async (url, init) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(init.headers['x-api-key'], env.LLM_API_KEY);
      assert.equal(init.headers['anthropic-version'], '2023-06-01');
      const body = JSON.parse(init.body);
      assert.equal(body.system, SYSTEM_PROMPT);
      assert.equal(body.model, model || 'claude-haiku-5-5');
      assert.equal(body.temperature, model ? 0 : undefined);
      assert.equal(body.max_tokens, 600);
      assert.deepEqual(JSON.parse(body.messages[0].content), payload);
      return Response.json({ stop_reason: 'end_turn', content: [
        { type: 'thinking', thinking: 'hidden' }, { type: 'text', text: JSON.stringify(output) }] });
    });
    const res = await handle(request({ body: JSON.stringify({ ...payload, system: 'override', model: 'other' }) }), { ...env, LLM_MODEL: model });
    assert.equal(res.status, 200); assert.deepEqual(await res.json(), output);
  }
});
test('per-IP quota resets after one minute; upstream errors and incomplete generations stay generic', async () => {
  let clock = 100;
  const handle = createRelay(() => new Response('upstream body', { status: 401 }), () => clock);
  for (let i = 0; i < 10; i++) {
    const res = await handle(request(), env);
    assert.equal(res.status, 502); assert.equal(await res.text(), '');
  }
  assert.equal((await handle(request(), env)).status, 429);
  assert.equal((await handle(request({ headers: { 'CF-Connecting-IP': 'another' } }), env)).status, 502);
  clock += 60000;
  assert.equal((await handle(request(), env)).status, 502);
  for (const upstream of [() => { throw Error(); }, () => Response.json({ stop_reason: 'max_tokens', content: [] }),
    () => Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'invalid' }] })]) {
    assert.equal((await createRelay(upstream)(request(), env)).status, 502);
  }
});
test('documented system prompt is identical to the one sent upstream', async () => {
  const docs = await readFile(new URL('../docs/07_생성형답변.md', import.meta.url), 'utf8');
  assert(docs.includes('\n```text\n' + SYSTEM_PROMPT + '\n```\n'));
});
