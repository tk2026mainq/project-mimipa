import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  FIELD_MAP, FIELDS_CONFIRMED, STATUS_SOURCE, formatStatusDate, formatStatusMonth, getStatusPhase,
  latestStatusRounds, matchStatus, normalize, parsePage,
} from '../js/status.js';
import status, { createStatusHandler, GET } from '../api/status.mjs';

const sample = readFileSync(new URL('./fixtures/status-sample.xml', import.meta.url), 'utf8');
const navy = { 군: '해군', 특기코드: '36.01', 특기명: '문화홍보병' };
const army = { 군: '육군', 특기코드: '141.104', 특기명: '방공작전통제' };
const env = { DATA_GO_KR_KEY: 'synthetic-only' };
const request = (params = navy, method = 'GET') =>
  new Request('https://app.test/api/status?' + new URLSearchParams(params), { method });
const page = (items, total, code = '00') => `<response>
  <header><resultCode>${code}</resultCode><resultMsg>처리 완료</resultMsg></header>
  <body><items>${items}</items><totalCount>${total}</totalCount></body></response>`;
const navyItem = (round, start, month) => `<item><gunGbnm>해군</gunGbnm><gsteukgiCd>36.01</gsteukgiCd>
  <gsteukgiNm>문화홍보병</gsteukgiNm><mojipYy>2026</mojipYy><mojipTms>${round}</mojipTms>
  <jeopsuSjdtm>${start}</jeopsuSjdtm><jeopsuJrdtm>${start}</jeopsuJrdtm><ipyeongDe>${month}</ipyeongDe></item>`;

test('parsePage decodes XML text once, preserves literal CDATA and reads totalCount', () => {
  const xml = page('<item><label>통신 &amp; &lt;운용&gt; &quot;A&quot; &apos;B&apos; &#49; &#x32; &amp;amp;</label>' +
    '<unit><![CDATA[<본부> &amp; ]]>&amp; 본부</unit></item><item><quota>0</quota></item>', 23);
  assert.deepEqual(parsePage(xml), {
    resultCode: '00', resultMsg: '처리 완료', totalCount: 23,
    items: [{ label: '통신 & <운용> "A" \'B\' 1 2 &amp;', unit: '<본부> &amp; & 본부' }, { quota: '0' }],
  });
  assert.equal(parsePage(page('', 0)).totalCount, 0);
  assert.deepEqual(parsePage(page('', 0)).items, []);
});

test('the confirmed mapping normalizes the four sample items with all original values', () => {
  const { items, totalCount, resultMsg } = parsePage(sample);
  assert.equal(FIELDS_CONFIRMED, true);
  assert.equal(totalCount, 4);
  assert.equal(items.length, 4);
  assert.equal(resultMsg, 'NORMAL SERVICE.');
  assert(Object.values(FIELD_MAP).every(tags => tags.length === 1));
  const [first, second, third, fourth] = items.map(item => normalize(item));
  assert.deepEqual(first, {
    ...navy, 모집분야: '문화홍보병', 년도: '2025', 회차: '2', 입영부대: '해군교육사령부',
    입영월: '*', 입영시작월: '202505', 입영종료월: '202505', 접수시작: '20250205', 접수종료: '20250211',
    모집인원: '3', 접수인원: '28', 과부족인원: '25', 지원율: '9.3',
  });
  assert.equal(second.지원율, '17.8');
  assert.equal(third.과부족인원, '-270');
  assert.deepEqual([third.입영월, third.입영시작월, third.입영종료월], ['202607', '202601', '202612']);
  assert.deepEqual([fourth.회차, fourth.접수인원, fourth.지원율], ['992', '0', '0']);
  const padded = normalize({ seonbalPcnt: '008', rate: ' 12.50 ' });
  assert.deepEqual([padded.모집인원, padded.지원율, padded.접수인원], ['008', ' 12.50 ', '']);
});

test('matchStatus requires exact branch, code and name, including on incomplete rows', () => {
  const byCode = { 군: navy.군, 특기코드: navy.특기코드 };
  const byName = { 군: navy.군, 특기명: navy.특기명 };
  const rows = [navy, byCode, byName, { ...navy, 군: '육군' }, { ...navy, 특기코드: '36.1' },
    { ...navy, 특기명: '문화홍보' }, { ...navy, 특기명: '' }, { 특기명: navy.특기명 }];
  assert.deepEqual(matchStatus(rows, navy), [navy]);
  assert.deepEqual(matchStatus(rows, byCode), []);
  assert.deepEqual(matchStatus(rows, byName), []);
});

test('latest three rounds sort by start date then numeric year and round, keeping every month in original order', () => {
  const tenth = { 년도: '2026', 회차: '10', 접수시작: '20261001', 접수종료: '20261007', 입영월: '202603' };
  const second = { ...tenth, 회차: '2' };
  const olderYear = { ...tenth, 년도: '2025', 회차: '992' };
  const newest = { ...olderYear, 접수시작: '20261101', 접수종료: '20261107' };
  const nextMonth = { ...tenth, 입영월: '202601' };
  const rows = Object.freeze([second, tenth, olderYear, newest, nextMonth]);
  assert.deepEqual(latestStatusRounds(rows), [newest, tenth, nextMonth, second]);
  assert.deepEqual(latestStatusRounds([]), []);
});

test('the same year and round with different receipt windows counts as distinct rounds', () => {
  const base = { 년도: '2025', 회차: '1', 접수시작: '20250202', 접수종료: '20250208' };
  const differentEnd = { ...base, 접수종료: '20250209' };
  const differentStart = { ...base, 접수시작: '20250203' };
  const old = { ...base, 접수시작: '20250101' };
  const result = latestStatusRounds([base, differentStart, old, differentEnd]);
  assert.equal(result[0], differentStart);
  assert.deepEqual(new Set(result), new Set([base, differentStart, differentEnd]));
  assert.equal(result.length, 3);
});

test('receipt phase includes the start and end day and rejects invalid dates and reversed ranges', () => {
  const dates = { 접수시작: '20240228', 접수종료: '20240301' };
  for (const [today, phase] of [
    ['20240227', '예정'], ['20240228', '접수 중'], ['20240229', '접수 중'],
    ['20240301', '접수 중'], ['20240302', '마감'], ['20240230', ''], ['', ''],
  ]) assert.equal(getStatusPhase(dates, today), phase);
  assert.equal(getStatusPhase({ ...dates, 접수시작: '20230229' }, '20240229'), '');
  assert.equal(getStatusPhase({ ...dates, 접수종료: '2024.03.01' }, '20240229'), '');
  assert.equal(getStatusPhase({ ...dates, 접수종료: '20240226' }, '20240229'), '');
});

test('receipt date formatter spells out real calendar dates and keeps other raw strings', () => {
  assert.equal(formatStatusDate('20261103'), '2026년 11월 3일');
  assert.equal(formatStatusDate('20260205', '20260130'), '2월 5일', 'same year as the start date drops the year');
  assert.equal(formatStatusDate('20270105', '20261230'), '2027년 1월 5일');
  for (const raw of ['', '*', '202611', '20261A03', ' 20261103', '20260230']) assert.equal(formatStatusDate(raw), raw);
});

test('status month formatter spells out year-month values and keeps other raw strings', () => {
  assert.equal(formatStatusMonth('202607'), '2026년 7월');
  for (const raw of ['', '*', '202613', '20260701', '2026-07']) assert.equal(formatStatusMonth(raw), raw);
});

test('unsupported method returns 405 and missing configuration returns 503 before fetching', async () => {
  let calls = 0;
  const handle = createStatusHandler({ env: {}, fetcher: () => { calls++; } });
  const post = await handle(request({}, 'POST'));
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET');
  assert.strictEqual(status.fetch, GET);
  assert.equal((await GET(request({}, 'POST'))).status, 405);
  const get = await handle(request());
  assert.equal(get.status, 503);
  assert.equal((await get.json()).reason, 'not-configured');
  assert.equal(calls, 0);
});

test('missing, empty or overlong position fields return 400 before fetching', async () => {
  let calls = 0;
  const handle = createStatusHandler({ env, fetcher: () => { calls++; return new Response(sample); } });
  for (const name of Object.keys(navy)) {
    const missing = { ...navy };
    delete missing[name];
    for (const params of [missing, { ...navy, [name]: '' }, { ...navy, [name]: '가'.repeat(101) }]) {
      const response = await handle(request(params));
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { ok: false, reason: 'bad-request' });
    }
  }
  assert.equal(calls, 0);
  assert.equal((await handle(request({ ...navy, 특기명: '가'.repeat(100) }))).status, 200);
});

test('upstream failures return a generic 502, including HTTP 200 portal and service errors', async t => {
  const diagnostic = 'https://apis.data.go.kr/test?serviceKey=' + env.DATA_GO_KR_KEY;
  const envelope = `<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>${diagnostic}</errMsg>
    <returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode>
  </cmmMsgHeader></OpenAPI_ServiceResponse>`;
  const errors = [
    ['HTTP error', () => new Response(diagnostic, { status: 403 })],
    ['fetch exception', () => { throw new Error(diagnostic); }],
    ['HTTP 200 with portal error envelope', () => new Response(envelope)],
    ['HTTP 200 with service error', () => new Response(page('', 0, '30'))],
    ['HTTP 200 with unexpected resultCode', () => new Response(page('', 0, '000'))],
    ['HTTP 200 without a header', () => new Response('<response><body><items/></body></response>')],
    ['HTTP 200 with HTML', () => new Response('<html>페이지를 찾을 수 없습니다</html>')],
  ];
  for (const [name, fetcher] of errors) await t.test(name, async () => {
    const handle = createStatusHandler({ env, fetcher });
    const response = await handle(request());
    assert.equal(response.status, 502);
    const body = await response.text();
    assert(!body.includes(env.DATA_GO_KR_KEY));
    assert(!body.includes('apis.data.go.kr'));
    assert.equal(JSON.parse(body).reason, 'upstream');
  });
});

test('response contains only the requested position and returns an empty list for a different name', async () => {
  const handle = createStatusHandler({ env, fetcher: () => new Response(sample) });
  const response = await handle(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, {
    ok: true, confirmed: true, source: STATUS_SOURCE, fetchedAt: body.fetchedAt,
    rows: [normalize(parsePage(sample).items[0])],
  });
  const missed = await handle(request({ ...navy, 특기명: '같은 코드의 다른 이름' }));
  assert.deepEqual((await missed.json()).rows, []);
});

test('an unconfirmed mapping withholds matching rows', async () => {
  const handle = createStatusHandler({ env, confirmed: false, fetcher: () => new Response(sample) });
  const body = await (await handle(request())).json();
  assert.equal(body.confirmed, false);
  assert.deepEqual(body.rows, []);
});

test('handler limits a matching position to the three newest distinct rounds', async () => {
  const items = [
    navyItem(2, '20260201', '*'), navyItem(4, '20260401', '202607'), navyItem(1, '20260101', '*'),
    navyItem(4, '20260401', '202605'), navyItem(3, '20260301', '*'),
  ];
  const handle = createStatusHandler({ env, fetcher: () => new Response(page(items.join(''), items.length)) });
  const { rows } = await (await handle(request())).json();
  assert.deepEqual(rows.map(row => [row.회차, row.입영월]), [
    ['4', '202607'], ['4', '202605'], ['3', '*'], ['2', '*'],
  ]);
});

test('parallel pagination uses four requests at a time, independent signals and upstream page order', async () => {
  const pageNumbers = [], signals = new Set();
  let active = 0, peak = 0, firstFinished = false;
  const filler = '<item><gunGbnm>공군</gunGbnm></item>'.repeat(999);
  const handle = createStatusHandler({ env, fetcher: async (url, { signal }) => {
    const query = new URL(url).searchParams;
    assert.equal(query.get('numOfRows'), '1000');
    const number = Number(query.get('pageNo'));
    pageNumbers.push(number);
    assert(signal instanceof AbortSignal);
    signals.add(signal);
    if (number > 1) assert(firstFinished);
    active++;
    peak = Math.max(peak, active);
    await nextTurn();
    if (number === 2) await nextTurn();
    active--;
    if (number === 1) firstFinished = true;
    const row = navyItem(1, '20260701', '20270' + number);
    return new Response(page(number === 7 ? row : row + filler, 6001));
  } });
  const response = await handle(request());
  assert.equal(response.status, 200);
  assert.deepEqual(pageNumbers.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(peak, 4);
  assert.equal(signals.size, 7);
  assert.deepEqual((await response.json()).rows.map(row => row.입영월),
    ['202701', '202702', '202703', '202704', '202705', '202706', '202707']);
});

function waitForAbort(signal) {
  return new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

test('one overall deadline aborts a pending page and returns 502', { timeout: 1000 }, async () => {
  const deadline = new AbortController();
  const durations = [];
  let calls = 0;
  const handle = createStatusHandler({
    env,
    timeoutSignal: ms => {
      durations.push(ms);
      return ms === 45_000 ? deadline.signal : new AbortController().signal;
    },
    fetcher: (_url, { signal }) => {
      if (++calls === 1) return new Response(page('<item/>'.repeat(1000), 1001));
      return waitForAbort(signal);
    },
  });
  const pending = handle(request());
  await nextTurn();
  assert.equal(calls, 2);
  assert.deepEqual(durations, [45_000, 20_000, 20_000]);
  deadline.abort();
  const response = await pending;
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { ok: false, reason: 'upstream' });
});

test('a failed page aborts the other in-flight requests and skips queued pages', { timeout: 1000 }, async () => {
  const siblings = new Map();
  const handle = createStatusHandler({ env, fetcher: async (url, { signal }) => {
    const number = Number(new URL(url).searchParams.get('pageNo'));
    if (number === 1) return new Response(page('<item/>'.repeat(1000), 5001));
    if (number === 2) {
      await nextTurn();
      return new Response(null, { status: 503 });
    }
    siblings.set(number, signal);
    return waitForAbort(signal);
  } });
  const response = await handle(request());
  assert.equal(response.status, 502);
  assert.deepEqual([...siblings.keys()], [3, 4, 5]);
  for (const signal of siblings.values()) assert.equal(signal.aborted, true);
});

test('an archive over the thirty-page cap fails after the first page', async () => {
  let calls = 0;
  const handle = createStatusHandler({ env, fetcher: () => {
    calls++;
    return new Response(page('<item/>'.repeat(1000), 30001));
  } });
  const response = await handle(request());
  assert.equal(response.status, 502);
  assert.equal(calls, 1);
  assert.deepEqual(await response.json(), { ok: false, reason: 'upstream' });
});

test('incomplete archives and changing totals fail without publishing partial rows', async () => {
  for (const [tail, total] of [['', 1001], ['<item/>', 1002], ['<item/><item/>', 1001]]) {
    let calls = 0;
    const handle = createStatusHandler({ env, fetcher: () => new Response(++calls === 1
      ? page('<item/>'.repeat(1000), 1001) : page(tail, total)) });
    const response = await handle(request());
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { ok: false, reason: 'upstream' });
  }
});

test('a failed fetch is retried, then different positions share the full archive for ten minutes', async () => {
  let time = Date.UTC(2026, 11, 9), calls = 0;
  const handle = createStatusHandler({ env, now: () => time, fetcher: () => ++calls === 1
    ? new Response(null, { status: 504 }) : new Response(sample) });
  assert.equal((await handle(request())).status, 502);
  const first = await (await handle(request())).json();
  assert.equal(first.fetchedAt, new Date(time).toISOString());
  time += 600_000 - 1;
  const other = await (await handle(request(army))).json();
  assert.deepEqual(other.rows, [normalize(parsePage(sample).items[1])]);
  assert.equal(other.fetchedAt, first.fetchedAt);
  assert.deepEqual(await (await handle(request())).json(), first);
  assert.equal(calls, 2);
  time++;
  const fresh = await (await handle(request())).json();
  assert.equal(fresh.fetchedAt, new Date(time).toISOString());
  assert.equal(calls, 3);
});

test('a failed refresh keeps serving the previous copy with its fetch time', async () => {
  let at = 0, fail = false;
  const handle = createStatusHandler({ env, now: () => at, fetcher: async () => {
    if (fail) return new Response(null, { status: 503 });
    return new Response(page('', 0));
  } });
  const first = await (await handle(request())).json();
  assert.equal(first.ok, true);
  at = 11 * 60_000; fail = true;
  const response = await handle(request());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.stale, true);
  assert.equal(body.fetchedAt, first.fetchedAt);
});
