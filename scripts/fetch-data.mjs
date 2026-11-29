// Node 18+, built-in modules only. Never persist request URLs or credentials.
import { readFile, writeFile, mkdir, rename, rm, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { nameHash, encodeNames } from '../js/data.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PAGE_SIZE = 1000;
const SOURCES = {
  d1: { endpoint: 'https://apis.data.go.kr/1300000/gsTgMastr/list/gsTgMastr/list', source: 'https://www.data.go.kr/data/3066488/openapi.do' },
  d2: { endpoint: 'https://apis.data.go.kr/1300000/mjbJiWon/list', source: 'https://www.data.go.kr/data/3066750/openapi.do' },
};
const sorted = values => [...values].sort();
const digest = text => createHash('sha256').update(text).digest('hex');
const json = value => JSON.stringify(value) + '\n';
const sleep = ms => new Promise(done => setTimeout(done, ms));
const dict = () => Object.create(null);
function assert(ok, message) { if (!ok) throw new Error(message); }

export function decodeXML(text) {
  return text.replace(/&(#x[\da-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity) => {
    if (entity[0] === '#') {
      const n = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      assert(n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff), 'XML 문자 참조 오류');
      return String.fromCodePoint(n);
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity];
  });
}

// Only flat API fields are supported; reject nested/unparsed data, rather than drop it.
export function parseFields(xml) {
  const fields = dict();
  const remainder = xml.replace(/<([A-Za-z][\w]*)\s*(?:\/>|>([\s\S]*?)<\/\1\s*>)/g, (_, name, body = '') => {
    assert(!Object.hasOwn(fields, name), 'XML 필드 중복');
    const parts = body.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g);
    fields[name] = parts.map(part => {
      if (part.startsWith('<![CDATA[')) return part.slice(9, -3);
      assert(!part.includes('<'), 'XML 중첩 필드 미지원');
      return decodeXML(part);
    }).join('');
    return '';
  });
  assert(!remainder.trim(), 'XML 필드 형식 오류');
  return fields;
}

export function parsePage(xml, pageNo, expectedTotal) {
  const code = xml.match(/<resultCode>([^<]*)<\/resultCode>/)?.[1];
  assert(code === '00', 'API resultCode가 00이 아님 (본문 생략)');
  const totalText = xml.match(/<totalCount>(\d+)<\/totalCount>/)?.[1];
  assert(totalText !== undefined, 'API totalCount 누락');
  const totalCount = Number(totalText);
  assert(Number.isSafeInteger(totalCount), 'API totalCount 형식 오류');
  if (expectedTotal !== undefined) assert(totalCount === expectedTotal, '수집 중 totalCount 변경: 해당 캐시를 별도 보관 후 새로 수집하세요');
  for (const [field, expected] of [['pageNo', pageNo], ['numOfRows', PAGE_SIZE]]) {
    const value = xml.match(new RegExp(`<${field}>(\\d+)</${field}>`))?.[1];
    if (value !== undefined) assert(Number(value) === expected, `API ${field} 불일치`);
  }
  assert(/<\/(?:response|OpenAPI_ServiceResponse)>\s*$/.test(xml), 'XML 응답이 잘렸거나 형식이 다름');
  const body = xml.match(/<items\s*>([\s\S]*?)<\/items>/)?.[1] ?? (/\<items\s*\/>/.test(xml) ? '' : undefined);
  assert(body !== undefined, 'API items 누락');
  const rows = [];
  const remainder = body.replace(/<item\s*>([\s\S]*?)<\/item>/g, (_, item) => { rows.push(parseFields(item)); return ''; });
  assert(!remainder.trim(), 'XML item 형식 오류');
  assert(rows.length === Math.min(PAGE_SIZE, Math.max(0, totalCount - (pageNo - 1) * PAGE_SIZE)), '페이지 행 수 불일치');
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].rnum !== undefined) assert(Number(rows[i].rnum) === (pageNo - 1) * PAGE_SIZE + i + 1, 'rnum 순서/중복 오류');
  }
  return { rows, totalCount };
}

export function makeRedactor(key) {
  let decoded = key;
  try { decoded = decodeURIComponent(key); } catch { /* literal key */ }
  const variants = [...new Set([key, decoded, encodeURIComponent(key), encodeURIComponent(decoded)])].filter(Boolean);
  return value => {
    let text = String(value);
    for (const variant of variants) text = text.split(variant).join('[REDACTED]');
    return text.replace(/(serviceKey\s*[=:]\s*)[^&\s<>"']+/gi, '$1[REDACTED]');
  };
}

async function atomicWrite(path, text, redact) {
  assert(redact(text) === text, '비밀값 감지: 파일 저장을 거부했습니다');
  await mkdir(resolve(path, '..'), { recursive: true });
  await writeFile(path + '.tmp', text, { mode: 0o600 });
  await rename(path + '.tmp', path);
}

class BudgetStop extends Error {}

export async function download(id, options, consume) {
  const { key, redact, root = ROOT, delayMs = 150, maxMinutes = 25, fetchImpl = fetch, onProgress = console.log } = options;
  const dir = resolve(root, 'data/raw', id);
  await mkdir(dir, { recursive: true });
  const manifestPath = resolve(dir, 'manifest.json');
  let manifest;
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw new Error('캐시 manifest 읽기 실패'); }
  manifest ??= { version: 1, endpoint: SOURCES[id].endpoint, pageSize: PAGE_SIZE, startedAt: new Date().toISOString(), pages: {} };
  assert(manifest.version === 1 && manifest.pageSize === PAGE_SIZE && manifest.endpoint === SOURCES[id].endpoint, '캐시 설정 불일치');
  const started = Date.now(), deadline = id === 'd2' ? started + maxMinutes * 60_000 : Infinity;
  let stopped = false, controller, requests = 0, cached = 0, rowCount = 0, pageCount = 1;
  const stop = () => { stopped = true; controller?.abort(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  function checkBudget() {
    if (stopped || Date.now() >= deadline) throw new BudgetStop('수집 시간 제한 또는 중단 요청');
  }
  try {
    for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
      checkBudget();
      const name = `${String(pageNo).padStart(5, '0')}.xml`;
      const path = resolve(dir, name);
      let page;
      if (manifest.pages[pageNo]) {
        const raw = await readFile(path, 'utf8');
        assert(digest(raw) === manifest.pages[pageNo].sha256, '캐시 체크섬 불일치: 손상된 캐시를 복원하세요');
        page = parsePage(raw, pageNo, manifest.totalCount);
        cached++;
      } else {
        let lastError;
        for (let attempt = 0; attempt <= 3; attempt++) {
          checkBudget();
          await sleep(Math.min(attempt ? 1000 * 2 ** (attempt - 1) : delayMs, Math.max(0, deadline - Date.now())));
          checkBudget();
          assert(requests < 10_000, '이번 실행의 10,000회 호출 한도 도달');
          controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), Math.min(30_000, deadline - Date.now()));
          try {
            const url = new URL(SOURCES[id].endpoint);
            url.searchParams.set('serviceKey', key);
            url.searchParams.set('pageNo', String(pageNo));
            url.searchParams.set('numOfRows', String(PAGE_SIZE));
            requests++;
            const response = await fetchImpl(url, { signal: controller.signal, redirect: 'error' });
            assert(response.ok, `HTTP ${response.status}`);
            const raw = await response.text();
            page = parsePage(raw, pageNo, manifest.totalCount);
            // Check body before any persistence; reflected secrets never reach disk.
            assert(redact(raw) === raw, '응답에 비밀값 감지: 저장 거부');
            await atomicWrite(path, raw, redact);
            manifest.totalCount = page.totalCount;
            manifest.pages[pageNo] = { fetchedAt: new Date().toISOString(), rows: page.rows.length, sha256: digest(raw) };
            manifest.complete = false;
            await atomicWrite(manifestPath, json(manifest), redact);
            lastError = undefined;
            break;
          } catch (e) {
            lastError = new Error(`${id} 페이지 ${pageNo}: ${redact(e.message)}`);
            checkBudget();
            if (attempt < 3) onProgress(`${id} 페이지 ${pageNo} 재시도 ${attempt + 1}/3: ${redact(e.message)}`);
          } finally { clearTimeout(timer); controller = undefined; }
        }
        if (lastError) throw lastError;
      }
      pageCount = Math.max(1, Math.ceil(page.totalCount / PAGE_SIZE));
      consume(page.rows);
      rowCount += page.rows.length;
      if (pageNo === 1 || pageNo % 25 === 0 || pageNo === pageCount) {
        onProgress(`${id}: ${pageNo}/${pageCount} 페이지, ${rowCount}/${page.totalCount}행, 요청 ${requests}, 캐시 ${cached}, ${((Date.now() - started) / 1000).toFixed(1)}초`);
      }
    }
    assert(rowCount === manifest.totalCount, '전량 행 수 불일치');
    manifest.complete = true;
    await atomicWrite(manifestPath, json(manifest), redact);
    const times = Object.values(manifest.pages).map(p => p.fetchedAt).sort();
    return { source: SOURCES[id].source, fetchedAt: times.at(-1), fetchStartedAt: times[0], totalCount: rowCount, complete: true, pageSize: PAGE_SIZE, pageCount };
  } catch (e) {
    const saved = Object.values(manifest.pages);
    onProgress(`${id} 중단: 캐시 ${saved.length}/${Math.ceil((manifest.totalCount ?? 0) / PAGE_SIZE)}페이지, ${saved.reduce((n, p) => n + p.rows, 0)}행. 같은 명령으로 이어받기 가능.`);
    throw e;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

function compareRound(a, b) {
  for (const field of ['mojipYy', 'mojipTms']) {
    assert(/^\d+$/.test(a[field]) && /^\d+$/.test(b[field]), 'D1 모집년도/회차가 숫자 문자열이 아님');
    const diff = Number(a[field]) - Number(b[field]);
    if (diff) return diff;
  }
  return 0;
}

export function buildSpecialties(rows, meta) {
  const groups = new Map();
  for (const row of rows) {
    for (const field of ['gunGbnm', 'mjgubNm', 'gsteukgiCd', 'gsteukgiNm', 'mojipYy', 'mojipTms', 'gjhangmokNm']) assert(Boolean(row[field]), `D1 필수 필드 누락: ${field}`);
    const key = JSON.stringify([row.gunGbnm, row.mjgubNm, row.gsteukgiCd]);
    let group = groups.get(key);
    const comparison = group ? compareRound(row, group[0]) : 1;
    compareRound(row, row);
    if (comparison > 0) groups.set(key, group = []);
    if (comparison >= 0) group.push(row);
  }
  const specialties = [];
  for (const key of sorted(groups.keys())) {
    const group = groups.get(key), first = group[0], schedules = new Map(), conditions = dict();
    for (const row of group) {
      assert(row.gsteukgiNm === first.gsteukgiNm, 'D1 동일 특기/회차의 명칭 충돌');
      const schedule = {
        년도: row.mojipYy, 회차: row.mojipTms, 접수시작: row.jeopsuSjdtm ?? '', 접수종료: row.jeopsuJrdtm ?? '',
        입영시작월: row.iyyjsijakYm ?? '', 입영종료월: row.iyyjjongryoYm ?? '', 모집일정번호: row.mjiljeongNo ?? '',
      };
      schedules.set(JSON.stringify(schedule), schedule);
      const value = { 최저: row.cjgijunVl ?? '', 최고: row.cggijunVl ?? '' };
      assert(!Object.hasOwn(conditions, row.gjhangmokNm) || JSON.stringify(conditions[row.gjhangmokNm]) === JSON.stringify(value), 'D1 동일 특기/회차의 조건 충돌: 원본 확인 필요');
      conditions[row.gjhangmokNm] = value;
    }
    specialties.push({ 군: first.gunGbnm, 모집구분: first.mjgubNm, 특기코드: first.gsteukgiCd, 특기명: first.gsteukgiNm,
      모집일정: sorted(schedules.keys()).map(key => schedules.get(key)), 조건: Object.fromEntries(sorted(Object.keys(conditions)).map(key => [key, conditions[key]])) });
  }
  return { meta, codeNotes: '코드값 의미 미확인', specialties };
}

export class EligibilityIndex {
  constructor() { this.branches = new Map(); }
  add(rows) {
    for (const row of rows) {
      for (const field of ['gtcdNm1', 'gtcdNm2', 'gsteukgiCd', 'gsteukgiNm', 'gubun']) assert(Boolean(row[field]), `D2 필수 필드 누락: ${field}`);
      const branch = row.gtcdNm1, name = row.gtcdNm2, code = row.gsteukgiCd;
      if (!this.branches.has(branch)) this.branches.set(branch, { rows: 0, names: new Map(), namesByType: new Map(), specialtyNames: new Map(), types: new Map(), guidelines: new Map() });
      const b = this.branches.get(branch);
      b.rows++;
      if (!b.namesByType.has(row.gubun)) b.namesByType.set(row.gubun, new Set());
      b.namesByType.get(row.gubun).add(name);
      if (!b.specialtyNames.has(code)) b.specialtyNames.set(code, new Set());
      b.specialtyNames.get(code).add(row.gsteukgiNm);
      const guideline = row.gsjichimId ?? '';
      if (!b.guidelines.has(guideline)) b.guidelines.set(guideline, new Set());
      b.guidelines.get(guideline).add(row.gsjichimNm ?? '');
      const type = JSON.stringify([row.gubun, row.jjganjeopGbcd ?? '', row.jgmyeonheoDg ?? '', guideline]);
      if (!b.types.has(type)) b.types.set(type, b.types.size);
      if (!b.names.has(name)) b.names.set(name, { codes: new Set(), edges: new Set() });
      b.names.get(name).codes.add(code);
      b.names.get(name).edges.add(JSON.stringify([code, b.types.get(type), row.gsteukgiNm]));
    }
  }
  output(meta) {
    const branches = dict();
    for (const branch of sorted(this.branches.keys())) {
      const b = this.branches.get(branch), byName = dict(), details = dict(), detailSets = [], sets = new Map();
      for (const name of sorted(b.names.keys())) {
        const entry = b.names.get(name);
        byName[name] = sorted(entry.codes);
        const edges = sorted(entry.edges).map(edge => JSON.parse(edge));
        const key = JSON.stringify(edges);
        if (!sets.has(key)) { sets.set(key, detailSets.length); detailSets.push(edges); }
        details[name] = sets.get(key);
      }
      branches[branch] = { rowCount: b.rows,
        namesByType: Object.fromEntries(sorted(b.namesByType.keys()).map(type => [type, sorted(b.namesByType.get(type))])),
        byName, specialtyNames: Object.fromEntries(sorted(b.specialtyNames.keys()).map(code => [code, sorted(b.specialtyNames.get(code))])),
        detailTypes: [...b.types.keys()].map(type => JSON.parse(type)), details, detailSets,
        guidelines: Object.fromEntries(sorted(b.guidelines.keys()).map(id => [id, sorted(b.guidelines.get(id))])),
      };
    }
    return { meta, 군: sorted(this.branches.keys()), format: {
      detailTypes: ['gubun', 'jjganjeopGbcd', 'jgmyeonheoDg', 'gsjichimId'],
      details: '자격면허전공명 → detailSets 인덱스', detailSets: '각 집합은 [특기코드, detailTypes 인덱스, 특기명]의 배열',
      specialtyNames: '특기코드 → 원문 특기명 배열 (같은 코드의 복수 명칭 보존)',
    }, branches };
  }
}

export function joinReport(specialties, eligibility) {
  const all = specialties.specialties;
  const report = { sources: [specialties.meta, eligibility.meta], method: '군 원문 동일 + 코드/이름 원문 완전 일치. 분모는 D2의 고유 (군, 특기코드, 특기명). D1은 각 그룹의 최신 회차. matches는 군·코드·이름 동시 일치만 허용. D1 모집구분별 조건을 분리해 열람하며 D2의 회차별 인정 여부는 미확인.', branches: {} };
  for (const [branch, data] of Object.entries(eligibility.branches)) {
    const candidates = all.filter(item => item.군 === branch);
    const result = { d1Entries: candidates.length, d2Codes: Object.keys(data.specialtyNames).length, d2Pairs: 0, code: 0, name: 0, codeAndName: 0, either: 0, uniqueNameCandidate: 0, ambiguousName: 0, matches: [], codeNameConflicts: [], unmatchedExamples: [] };
    for (const [code, names] of Object.entries(data.specialtyNames)) for (const name of names) {
      result.d2Pairs++;
      const codeMatches = candidates.filter(item => item.특기코드 === code);
      const nameMatches = candidates.filter(item => item.특기명 === name);
      if (codeMatches.length) result.code++;
      if (nameMatches.length) result.name++;
      const exact = codeMatches.filter(item => item.특기명 === name);
      if (exact.length) {
        result.codeAndName++;
        result.matches.push({ code, name, recruitments: sorted(new Set(exact.map(item => item.모집구분))) });
      }
      if (codeMatches.length || nameMatches.length) result.either++;
      if (nameMatches.length === 1) result.uniqueNameCandidate++;
      if (nameMatches.length > 1) result.ambiguousName++;
      if (codeMatches.length && !codeMatches.some(item => item.특기명 === name)) result.codeNameConflicts.push({ code, name, d1Names: sorted(new Set(codeMatches.map(item => item.특기명))) });
      if (!codeMatches.length && !nameMatches.length && result.unmatchedExamples.length < 10) result.unmatchedExamples.push({ code, name });
    }
    result.rates = Object.fromEntries(['code', 'name', 'codeAndName', 'either'].map(key => [key, result.d2Pairs ? Number((result[key] / result.d2Pairs * 100).toFixed(2)) : 0]));
    report.branches[branch] = result;
  }
  const sums = ['d2Pairs', 'code', 'name', 'codeAndName', 'either', 'uniqueNameCandidate', 'ambiguousName'];
  report.total = Object.fromEntries(sums.map(key => [key, Object.values(report.branches).reduce((n, b) => n + b[key], 0)]));
  report.total.rates = Object.fromEntries(['code', 'name', 'codeAndName', 'either'].map(key => [key, report.total.d2Pairs ? Number((report.total[key] / report.total.d2Pairs * 100).toFixed(2)) : 0]));
  return report;
}

// Read-only cache replay: no credential reads, no fetch, no manifest timestamp changes.
export async function readCache(id, consume, root = ROOT) {
  const dir = resolve(root, 'data/raw', id);
  const manifest = JSON.parse(await readFile(resolve(dir, 'manifest.json'), 'utf8'));
  assert(manifest.version === 1 && manifest.pageSize === PAGE_SIZE && manifest.endpoint === SOURCES[id].endpoint, '캐시 설정 불일치');
  assert(manifest.complete === true && Number.isSafeInteger(manifest.totalCount), '완성 캐시가 필요합니다');
  const pageCount = Math.max(1, Math.ceil(manifest.totalCount / PAGE_SIZE));
  assert(Object.keys(manifest.pages).length === pageCount, '캐시 페이지 수 불일치');
  const times = [];
  let rows = 0;
  for (let n = 1; n <= pageCount; n++) {
    const entry = manifest.pages[n];
    assert(entry && Number.isFinite(Date.parse(entry.fetchedAt)), '캐시 페이지 또는 수집 시각 누락');
    const raw = await readFile(resolve(dir, `${String(n).padStart(5, '0')}.xml`), 'utf8');
    assert(digest(raw) === entry.sha256, '캐시 체크섬 불일치');
    const page = parsePage(raw, n, manifest.totalCount);
    assert(page.rows.length === entry.rows, '캐시 행 수 불일치');
    consume(page.rows);
    rows += page.rows.length;
    times.push(entry.fetchedAt);
  }
  assert(rows === manifest.totalCount, '전량 행 수 불일치');
  times.sort();
  return { source: SOURCES[id].source, fetchedAt: times.at(-1), fetchStartedAt: times[0], totalCount: rows, complete: true, pageSize: PAGE_SIZE, pageCount };
}

function makeChunk(data, names, pairIds) {
  const details = dict(), detailSets = [], detailTypes = [], guidelines = dict();
  const sets = new Map(), types = new Map();
  for (const name of names) {
    const oldSet = data.details[name];
    if (!sets.has(oldSet)) {
      const edges = data.detailSets[oldSet].map(([code, oldType, specialty]) => {
        if (!types.has(oldType)) {
          types.set(oldType, detailTypes.length);
          const type = data.detailTypes[oldType];
          detailTypes.push(type);
          guidelines[type[3]] = data.guidelines[type[3]];
        }
        return [pairIds.get(JSON.stringify([code, specialty])), types.get(oldType)];
      });
      sets.set(oldSet, detailSets.length);
      detailSets.push(edges);
    }
    details[name] = sets.get(oldSet);
  }
  return { details, detailSets, detailTypes, guidelines };
}

export async function writeEligibility(output, redact, root = ROOT, limitBytes = 300_000) {
  const manifest = { version: 2, meta: output.meta, hash: 'fnv1a-utf16-mod', format: {
    names: 'prefix-utf16: [직전 이름과 같은 UTF-16 길이, 나머지 문자열]; 파일마다 초기화',
    details: '이름 → detailSets 인덱스', detailSets: '[군별 specialties 인덱스, 청크 detailTypes 인덱스]',
    detailTypes: ['gubun', 'jjganjeopGbcd', 'jgmyeonheoDg', 'gsjichimId'],
  }, branches: dict() };
  // Validate all partitions before replacing any published file.
  const files = new Map();
  for (const [branch, data] of Object.entries(output.branches)) {
    assert(!/[\/\\.\x00-\x1f]/.test(branch), '군 이름에 파일 경로로 쓸 수 없는 문자');
    const specialties = Object.entries(data.specialtyNames).flatMap(([code, names]) => names.map(name => [code, name]));
    const pairIds = new Map(specialties.map((pair, i) => [JSON.stringify(pair), i]));
    const names = Object.keys(data.details).sort();
    let bucketCount = 1, bodies;
    for (;;) {
      const buckets = Array.from({ length: bucketCount }, () => []);
      for (const name of names) buckets[nameHash(name) % bucketCount].push(name);
      bodies = buckets.map(bucket => json(makeChunk(data, bucket, pairIds)));
      if (bodies.every(body => Buffer.byteLength(body) <= limitBytes)) break;
      assert(bucketCount < 65536, '한 이름의 연결이 청크 상한을 넘습니다');
      bucketCount *= 2;
    }
    bodies.forEach((body, i) => files.set(`eligibility/${branch}/${i}.json`, body));
    const nameFiles = dict();
    for (const [type, allNames] of Object.entries(data.namesByType)) {
      assert(!/[\/\\.\x00-\x1f]/.test(type), '구분 경로 오류');
      // Front coding retains exact official names while reducing repeated Korean prefixes.
      const partitions = [allNames];
      for (let i = 0; i < partitions.length; i++) {
        const part = partitions[i];
        if (Buffer.byteLength(json({ names: encodeNames(part) })) > Math.min(100_000, limitBytes)) {
          assert(part.length > 1, '이름 색인 상한 초과');
          const middle = Math.ceil(part.length / 2);
          partitions.splice(i, 1, part.slice(0, middle), part.slice(middle));
          i--;
        }
      }
      nameFiles[type] = partitions.map((part, i) => {
        const path = `eligibility/${branch}/names-${type}-${i}.json`;
        const body = json({ names: encodeNames(part) });
        files.set(path, body);
        return { path, bytes: Buffer.byteLength(body), count: part.length };
      });
    }
    manifest.branches[branch] = { rowCount: data.rowCount, bucketCount, specialties, nameFiles };
  }
  for (const [path, body] of files) await atomicWrite(resolve(root, 'data', path), body, redact);
  await atomicWrite(resolve(root, 'data/eligibility/index.json'), json(manifest), redact);
  // Only retire known generated outputs; preserve unrelated user files.
  for (const branch of Object.keys(manifest.branches)) {
    await rm(resolve(root, `data/eligibility/${branch}.json`), { force: true });
    for (const name of await readdir(resolve(root, 'data/eligibility', branch))) {
      if (/^(?:\d+|names-.+-\d+)\.json$/.test(name) && !files.has(`eligibility/${branch}/${name}`)) {
        await rm(resolve(root, 'data/eligibility', branch, name));
      }
    }
  }
  await rm(resolve(root, 'data/eligibility.json'), { force: true });
  console.log(`D2: ${files.size}개 색인/청크, ${[...files.values()].reduce((n, v) => n + Buffer.byteLength(v), Buffer.byteLength(json(manifest)))} bytes, 최대 청크 ${Math.max(...[...files.entries()].filter(([p]) => /\/\d+\.json$/.test(p)).map(([,v]) => Buffer.byteLength(v)))} bytes`);
  return manifest;
}

export async function main(args = process.argv.slice(2), { root = ROOT, fetchImpl } = {}) {
  let only, buildOnly = false, maxMinutes = 25, delayMs = 150;
  for (const arg of args) {
    if (arg === '--build-only') buildOnly = true;
    else if (/^--only=d[12]$/.test(arg)) only = arg.slice(7);
    else if (/^--max-minutes=\d+(\.\d+)?$/.test(arg)) maxMinutes = Number(arg.split('=')[1]);
    else if (/^--delay-ms=\d+$/.test(arg)) delayMs = Number(arg.split('=')[1]);
    else if (arg === '--help') { console.log('node scripts/fetch-data.mjs [--build-only] [--only=d1|d2] [--max-minutes=25] [--delay-ms=150]'); return; }
    else throw new Error('알 수 없는 인수. --help를 확인하세요.');
  }
  assert(maxMinutes > 0 && maxMinutes <= 25 && delayMs >= 50, '시간 제한은 0 초과 25분 이하, 지연은 50ms 이상이어야 합니다');
  let key = '';
  if (!buildOnly) {
    const env = await readFile(resolve(root, '.env'), 'utf8');
    key = env.match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim();
    if (key && ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'")))) key = key.slice(1, -1);
    assert(key, '.env에 DATA_GO_KR_KEY가 없습니다');
  }
  const redact = makeRedactor(key);
  try {
    const options = { key, redact, root, fetchImpl, maxMinutes, delayMs };
    const collect = (id, consume) => buildOnly ? readCache(id, consume, root) : download(id, options, consume);
    let specialties;
    if (!only || only === 'd1') {
      const rows = [];
      const meta = await collect('d1', page => rows.push(...page));
      specialties = buildSpecialties(rows, meta);
      await atomicWrite(resolve(root, 'data/specialties.json'), json(specialties), redact);
      console.log(`D1 완료: 원본 ${meta.totalCount}행 → 최신 특기 ${specialties.specialties.length}개`);
    }
    if (!only || only === 'd2') {
      const index = new EligibilityIndex();
      const meta = await collect('d2', page => index.add(page));
      const output = index.output(meta);
      await writeEligibility(output, redact, root);
      if (!specialties) {
        try { specialties = JSON.parse(await readFile(resolve(root, 'data/specialties.json'), 'utf8')); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      if (specialties) {
        const report = joinReport(specialties, output);
        await atomicWrite(resolve(root, 'data/join-report.json'), json(report), redact);
        console.log(`D1/D2 매칭: ${JSON.stringify(report.total)}`);
      } else console.log('D1 사본이 없어 결합률 계산 생략. D1 수집 후 D2 캐시로 재실행하세요.');
      console.log(`D2 완료: ${meta.totalCount}행, ${output.군.length}개 군`);
    }
  } catch (e) {
    // Never print error objects, stacks, causes, or unredacted fetch URLs.
    console.error(redact(e.message));
    process.exitCode = e instanceof BudgetStop ? 2 : 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { console.error('실행 준비 실패: 인수와 .env 파일을 확인하세요 (상세 오류 생략)'); process.exitCode = 1; });
}
