import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSpecialties, download, EligibilityIndex, joinReport, makeRedactor, parseFields, parsePage, writeEligibility, readCache, main } from '../scripts/fetch-data.mjs';

function page(pageNo, totalCount, fields = '') {
  const count = Math.min(1000, totalCount - (pageNo - 1) * 1000);
  const items = Array.from({ length: count }, (_, i) => `<item><rnum>${(pageNo - 1) * 1000 + i + 1}</rnum>${fields}</item>`).join('');
  return `<response><header><resultCode>00</resultCode></header><body><items>${items}</items><numOfRows>1000</numOfRows><pageNo>${pageNo}</pageNo><totalCount>${totalCount}</totalCount></body></response>`;
}

test('XML preserves spaces, codes, CDATA, empty fields and decodes entities once', () => {
  assert.deepEqual({ ...parseFields('<grade> </grade><code>001.0</code><empty/><name>A&amp;B&#xAC00;&#44033;&amp;lt;</name><raw><![CDATA[<x>&amp;]]></raw>') },
    { grade: ' ', code: '001.0', empty: '', name: 'A&B가각&lt;', raw: '<x>&amp;' });
  assert.throws(() => parseFields('<a><nested>bad</nested></a>'), /중첩/);
  assert.throws(() => parseFields('<a>x</a><a>y</a>'), /중복/);
  assert.equal(parsePage(page(2, 1001), 2, 1001).rows.length, 1);
  assert.throws(() => parsePage(page(2, 1001), 1), /pageNo/);
  assert.throws(() => parsePage(page(2, 1001), 2, 1002), /totalCount 변경/);
  assert.throws(() => parsePage(page(1, 1).replace('<rnum>1</rnum>', '<rnum>2</rnum>'), 1), /rnum/);
  assert.throws(() => parsePage(page(1, 1).replace('<item><rnum>1</rnum></item>', ''), 1), /행 수/);
  assert.throws(() => parsePage(page(1, 1).replace('</response>', ''), 1), /잘렸/);
  assert.throws(() => parsePage(page(1, 1).replace('>00<', '>03<'), 1), /resultCode/);
});

test('D1 selects the latest numeric year/round within each branch/type/code and refuses conflicting conditions', () => {
  const base = { gunGbnm: '육군', mjgubNm: '기술행정병', gsteukgiCd: '001', gsteukgiNm: '특기', mojipYy: '2026', mojipTms: '2', gjhangmokNm: '신체등급코드', cjgijunVl: '04', cggijunVl: ' ', mjiljeongNo: 'A' };
  const rows = [base, { ...base, mojipTms: '10', cjgijunVl: '03' }, { ...base, mojipYy: '2025', mojipTms: '999' },
    { ...base, gunGbnm: '공군' }, { ...base, mjgubNm: '전문특기병' }];
  const output = buildSpecialties(rows, {});
  assert.equal(output.specialties.length, 3);
  const army = output.specialties.find(s => s.군 === '육군' && s.모집구분 === '기술행정병');
  assert.equal(army.모집일정[0].회차, '10');
  assert.deepEqual(army.조건.신체등급코드, { 최저: '03', 최고: ' ' });
  assert.equal(output.codeNotes, '코드값 의미 미확인');
  assert.throws(() => buildSpecialties([base, { ...base, cjgijunVl: '02' }], {}), /조건 충돌/);
});

test('D2 preserves branch boundaries, direct/indirect, grades and guideline variants; join is diagnostic only', () => {
  const index = new EligibilityIndex();
  const base = { gtcdNm1: '육군', gtcdNm2: '전기과', gsteukgiCd: '21', gsteukgiNm: '전기', gubun: '전공', jjganjeopGbcd: '직접', jgmyeonheoDg: ' ', gsjichimId: 'BJ1', gsjichimNm: '지침' };
  index.add([base, base, { ...base, jjganjeopGbcd: '간접', jgmyeonheoDg: '1', gsjichimId: 'BJ2' }, { ...base, gtcdNm1: '공군', gsteukgiNm: '다른특기' }]);
  const output = index.output({ totalCount: 4 });
  assert.deepEqual(output.branches.육군.byName.전기과, ['21']);
  const b = output.branches.육군;
  const edges = b.detailSets[b.details.전기과];
  assert.equal(edges.length, 2);
  assert.deepEqual(edges.map(([, type]) => b.detailTypes[type]), [['전공', '직접', ' ', 'BJ1'], ['전공', '간접', '1', 'BJ2']]);
  const d1 = { meta: {}, specialties: [
    { 군: '육군', 모집구분: 'A', 특기코드: '999', 특기명: '전기' },
    { 군: '육군', 모집구분: 'B', 특기코드: '999', 특기명: '전기' },
    { 군: '공군', 모집구분: 'C', 특기코드: '21', 특기명: '불일치' },
  ] };
  const report = joinReport(d1, output);
  assert.equal(report.total.d2Pairs, 2);
  assert.equal(report.total.code, 1);
  assert.equal(report.total.name, 1);
  assert.equal(report.total.codeAndName, 0);
  assert.equal(report.total.ambiguousName, 1);
  assert.equal(report.branches.공군.codeNameConflicts.length, 1);
  assert.deepEqual(output.branches.공군.specialtyNames['21'], ['다른특기']);
});

test('failed pagination keeps valid pages, retries three times, resumes without fetching cached pages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-fetch-test-'));
  const key = 'test-only-credential/+=';
  const redact = makeRedactor(key), logs = [], requests = [];
  const options = { root, key, redact, delayMs: 0, onProgress: message => logs.push(message) };
  try {
    await assert.rejects(download('d1', { ...options, fetchImpl: async url => {
      const n = Number(url.searchParams.get('pageNo')); requests.push(n);
      if (n === 2) throw new Error(`network failed serviceKey=${encodeURIComponent(key)}`);
      return new Response(page(n, 1001));
    } }, () => {}), error => /페이지 2/.test(error.message) && !error.message.includes(key) && !error.message.includes(encodeURIComponent(key)));
    assert.deepEqual(requests, [1, 2, 2, 2, 2]);
    const cached = JSON.parse(await readFile(join(root, 'data/raw/d1/manifest.json'), 'utf8'));
    assert.equal(cached.complete, false);
    assert.equal(Object.keys(cached.pages).length, 1);
    assert(!logs.join('\n').includes(key));
    assert(!logs.join('\n').includes(encodeURIComponent(key)));
    let seen = 0, resumedCalls = 0;
    const meta = await download('d1', { ...options, fetchImpl: async url => {
      resumedCalls++; assert.equal(url.searchParams.get('pageNo'), '2');
      return new Response(page(2, 1001));
    } }, rows => { seen += rows.length; });
    assert.equal(resumedCalls, 1);
    assert.equal(seen, 1001);
    assert.equal(meta.complete, true);
    await download('d1', { ...options, fetchImpl: () => { throw new Error('cache must avoid network'); } }, () => {});
    for (const name of await readdir(join(root, 'data/raw/d1'))) {
      const content = await readFile(join(root, 'data/raw/d1', name), 'utf8');
      assert(!content.includes(key) && !content.includes(encodeURIComponent(key)));
    }
    await writeFile(join(root, 'data/raw/d1/00001.xml'), 'damaged');
    await assert.rejects(download('d1', { ...options, fetchImpl: () => assert.fail('damaged cache must not be silently replaced') }, () => {}), /체크섬/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('HTTP failure, API failure and truncated XML each retry before accepting a valid page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-retry-test-'));
  const responses = [new Response('unavailable', { status: 503 }), new Response(page(1, 1).replace('>00<', '>22<')), new Response(page(1, 1).replace('</response>', '')), new Response(page(1, 1))];
  let calls = 0;
  try {
    const meta = await download('d1', { root, key: 'test-only', redact: makeRedactor('test-only'), delayMs: 0, onProgress: () => {}, fetchImpl: async () => responses[calls++] }, () => {});
    assert.equal(calls, 4);
    assert.equal(meta.totalCount, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a reflected credential is neither cached nor logged', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-secret-test-'));
  const key = 'test-only-secret/+=';
  const logs = [];
  try {
    await assert.rejects(download('d1', { root, key, redact: makeRedactor(key), delayMs: 0, onProgress: message => logs.push(message),
      fetchImpl: async () => new Response(page(1, 1, `<name>${encodeURIComponent(key)}</name>`)),
    }, () => assert.fail('secret response consumed')), /비밀값/);
    assert.deepEqual(await readdir(join(root, 'data/raw/d1')), []);
    assert(!logs.join('\n').includes(key) && !logs.join('\n').includes(encodeURIComponent(key)));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('eligibility is always chunked, preserves exact name/code associations and retires old outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-split-test-'));
  try {
    const index = new EligibilityIndex();
    index.add(['육군', '공군'].flatMap(branch => [
      { gtcdNm1: branch, gtcdNm2: '공학과', gsteukgiCd: '001', gsteukgiNm: '통신', gubun: '전공', jgmyeonheoDg: ' ', jjganjeopGbcd: '직접' },
      { gtcdNm1: branch, gtcdNm2: '공학과', gsteukgiCd: '001', gsteukgiNm: '다른명칭', gubun: '자격', jjganjeopGbcd: '간접' }
    ]));
    const output = index.output({ totalCount: 4, complete: true });
    const manifest = await writeEligibility(output, makeRedactor('test-only'), root, 1500);
    const { createDataStore } = await import('../js/data.js');
    const requests = [];
    const store = createDataStore(async path => { requests.push(path); return JSON.parse(await readFile(join(root, 'data', path), 'utf8')); });
    for (const branch of ['육군', '공군']) {
      assert.deepEqual(await store.names(manifest, branch, '전공'), ['공학과']);
      const rows = await store.lookup(manifest, branch, { name: '공학과', type: '전공' });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].specialty, '통신');
      assert.equal(rows[0].grade, ' ');
      const more = await store.lookup(manifest, branch, { name: '공학과', type: '자격' });
      assert.equal(more[0].specialty, '다른명칭');
      assert.equal(more[0].relation, '간접');
      assert.equal(requests.filter(p => p.startsWith(`eligibility/${branch}/`) && /\/\d+\.json$/.test(p)).length, 1);
    }
    await assert.rejects(readFile(join(root, 'data/eligibility.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(root, 'data/eligibility/육군.json')), { code: 'ENOENT' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('build-only uses complete cache without .env or network and preserves fetch times', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-build-test-'));
  try {
    const fields = '<gtcdNm1>육군</gtcdNm1><gtcdNm2>공학과</gtcdNm2><gsteukgiCd>001</gsteukgiCd><gsteukgiNm>통신</gsteukgiNm><gubun>전공</gubun>';
    const meta = await download('d2', { root, key: 'test-only', redact: makeRedactor('test-only'), delayMs: 0, onProgress: () => {}, fetchImpl: async () => new Response(page(1, 1, fields)) }, () => {});
    const manifestPath = join(root, 'data/raw/d2/manifest.json');
    const before = await readFile(manifestPath, 'utf8');
    await main(['--build-only', '--only=d2'], { root, fetchImpl: () => assert.fail('build-only network access') });
    const built = JSON.parse(await readFile(join(root, 'data/eligibility/index.json'), 'utf8'));
    assert.deepEqual(built.meta, meta);
    assert.equal(await readFile(manifestPath, 'utf8'), before);
    const partial = JSON.parse(before); partial.complete = false;
    await writeFile(manifestPath, JSON.stringify(partial));
    await assert.rejects(readCache('d2', () => {}, root), /완성 캐시/);
    partial.complete = true; partial.pages[1].rows = 2;
    await writeFile(manifestPath, JSON.stringify(partial));
    await assert.rejects(readCache('d2', () => {}, root), /행 수/);
    await writeFile(manifestPath, before);
    await writeFile(join(root, 'data/raw/d2/00001.xml'), 'broken');
    await assert.rejects(readCache('d2', () => {}, root), /체크섬/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('D2 time budget aborts an in-flight request and publishes no raw page', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mimipa-budget-test-'));
  try {
    await assert.rejects(download('d2', { root, key: 'test-only', redact: makeRedactor('test-only'), maxMinutes: 0.001, delayMs: 0, onProgress: () => {},
      fetchImpl: async (_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
    }, () => assert.fail('incomplete rows consumed')), /시간 제한/);
    assert.deepEqual(await readdir(join(root, 'data/raw/d2')), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
