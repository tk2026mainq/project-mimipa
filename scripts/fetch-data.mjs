// Node 18+, built-in modules only. Never persist request URLs or credentials.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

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
      b.names.get(name).edges.add(JSON.stringify([code, b.types.get(type)]));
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
      details: '자격면허전공명 → detailSets 인덱스', detailSets: '각 집합은 [특기코드, detailTypes 인덱스]의 배열',
      specialtyNames: '특기코드 → 원문 특기명 배열 (같은 코드의 복수 명칭 보존)',
    }, branches };
  }
}

export function joinReport(specialties, eligibility) {
  const all = specialties.specialties;
  const report = { sources: [specialties.meta, eligibility.meta], method: '군 원문 동일 + 코드/이름 원문 완전 일치. 분모는 D2의 고유 (군, 특기코드, 특기명). D1은 각 그룹의 최신 회차. 모집구분은 D2에 없어 자동 결합하지 않음.', branches: {} };
  for (const [branch, data] of Object.entries(eligibility.branches)) {
    const candidates = all.filter(item => item.군 === branch);
    const result = { d1Entries: candidates.length, d2Codes: Object.keys(data.specialtyNames).length, d2Pairs: 0, code: 0, name: 0, codeAndName: 0, either: 0, uniqueNameCandidate: 0, ambiguousName: 0, codeNameConflicts: [], unmatchedExamples: [] };
    for (const [code, names] of Object.entries(data.specialtyNames)) for (const name of names) {
      result.d2Pairs++;
      const codeMatches = candidates.filter(item => item.특기코드 === code);
      const nameMatches = candidates.filter(item => item.특기명 === name);
      if (codeMatches.length) result.code++;
      if (nameMatches.length) result.name++;
      if (codeMatches.some(item => item.특기명 === name)) result.codeAndName++;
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

export async function writeEligibility(output, redact, root = ROOT, limitBytes = 8_000_000) {
  const full = json(output), path = resolve(root, 'data/eligibility.json');
  if (Buffer.byteLength(full) <= limitBytes) {
    await atomicWrite(path, full, redact);
    console.log(`D2 압축 JSON: ${Buffer.byteLength(full)} bytes (단일 파일)`);
  } else {
    const files = dict();
    for (const [branch, data] of Object.entries(output.branches)) {
      assert(!/[\/\\.\x00-\x1f]/.test(branch), '군 이름에 파일 경로로 쓸 수 없는 문자');
      const relative = `eligibility/${branch}.json`;
      const body = json({ meta: output.meta, 군: branch, format: output.format, ...data });
      await atomicWrite(resolve(root, 'data', relative), body, redact);
      files[branch] = { path: relative, bytes: Buffer.byteLength(body), rowCount: data.rowCount };
    }
    await atomicWrite(path, json({ meta: output.meta, 군: output.군, format: output.format, split: true, files }), redact);
    console.log(`D2 ${Buffer.byteLength(full)} bytes → 군별 ${Object.keys(files).length}개 파일 분리`);
  }
}

export async function main(args = process.argv.slice(2)) {
  let only, maxMinutes = 25, delayMs = 150;
  for (const arg of args) {
    if (/^--only=d[12]$/.test(arg)) only = arg.slice(7);
    else if (/^--max-minutes=\d+(\.\d+)?$/.test(arg)) maxMinutes = Number(arg.split('=')[1]);
    else if (/^--delay-ms=\d+$/.test(arg)) delayMs = Number(arg.split('=')[1]);
    else if (arg === '--help') { console.log('node scripts/fetch-data.mjs [--only=d1|d2] [--max-minutes=25] [--delay-ms=150]'); return; }
    else throw new Error('알 수 없는 인수. --help를 확인하세요.');
  }
  assert(maxMinutes > 0 && maxMinutes <= 25 && delayMs >= 50, '시간 제한은 0 초과 25분 이하, 지연은 50ms 이상이어야 합니다');
  const env = await readFile(resolve(ROOT, '.env'), 'utf8');
  let key = env.match(/^DATA_GO_KR_KEY=(.*)$/m)?.[1].trim();
  if (key && ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'")))) key = key.slice(1, -1);
  assert(key, '.env에 DATA_GO_KR_KEY가 없습니다');
  const redact = makeRedactor(key);
  try {
    const options = { key, redact, maxMinutes, delayMs };
    let specialties;
    if (!only || only === 'd1') {
      const rows = [];
      const meta = await download('d1', options, page => rows.push(...page));
      specialties = buildSpecialties(rows, meta);
      await atomicWrite(resolve(ROOT, 'data/specialties.json'), json(specialties), redact);
      console.log(`D1 완료: 원본 ${meta.totalCount}행 → 최신 특기 ${specialties.specialties.length}개`);
    }
    if (!only || only === 'd2') {
      const index = new EligibilityIndex();
      const meta = await download('d2', options, page => index.add(page));
      const output = index.output(meta);
      await writeEligibility(output, redact);
      if (!specialties) {
        try { specialties = JSON.parse(await readFile(resolve(ROOT, 'data/specialties.json'), 'utf8')); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      if (specialties) {
        const report = joinReport(specialties, output);
        await atomicWrite(resolve(ROOT, 'data/join-report.json'), json(report), redact);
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
