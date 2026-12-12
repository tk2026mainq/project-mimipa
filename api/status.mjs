// Vercel 서버리스 함수: GET /api/status
// 병무청_모집병 군지원 접수현황(D3)을 대신 불러와 10분 동안 캐시한다. DB에 저장하지 않는다.
// - 키(DATA_GO_KR_KEY)는 Vercel 환경 변수에만 둔다. 응답·로그에 키나 요청 주소를 넣지 않는다.
// - 원문 값만 넘긴다. 지원율을 계산하거나 합격 가능성으로 바꾸지 않는다.
import { parsePage, normalize, matchStatus, latestStatusRounds, FIELD_MAP, FIELDS_CONFIRMED, STATUS_SOURCE } from '../js/status.js';

export const D3_URL = 'https://apis.data.go.kr/1300000/MJBGJWJeopSuHH4/list';
const ROWS = 1000, MAX_PAGES = 30, CONCURRENCY = 4, TTL = 10 * 60_000;
// 2026-12-12 운영 확인: 공공데이터포털이 1,000행 한 페이지에 6초 넘게 걸려 모든 요청이 시간 초과(502)로 끝났다.
// 페이지당 20초, 전체 45초까지 기다린다. vercel.json의 maxDuration(60초)보다 짧아야 한다.
export const PAGE_TIMEOUT_MS = 20_000, OVERALL_TIMEOUT_MS = 45_000;

async function fetchAll(key, fetcher, timeoutSignal) {
  const overallSignal = timeoutSignal(OVERALL_TIMEOUT_MS);
  const controller = new AbortController();
  async function fetchPage(page) {
    const url = `${D3_URL}?serviceKey=${encodeURIComponent(key)}&pageNo=${page}&numOfRows=${ROWS}`;
    const signal = AbortSignal.any([timeoutSignal(PAGE_TIMEOUT_MS), overallSignal, controller.signal]);
    const res = await fetcher(url, { signal, redirect: 'error' });
    if (!res.ok) throw new Error('접수현황 요청 실패');
    return parsePage(await res.text());
  }

  const { totalCount, items: firstItems } = await fetchPage(1);
  if (totalCount === null) throw new Error('전체 행 수 누락');
  const pageCount = Math.max(1, Math.ceil(totalCount / ROWS));
  if (pageCount > MAX_PAGES) throw new Error('최대 조회 페이지 초과');
  const pages = [firstItems];
  let nextPage = 2;
  async function fetchRemaining() {
    while (!controller.signal.aborted && nextPage <= pageCount) {
      const pageNumber = nextPage++;
      try {
        const page = await fetchPage(pageNumber);
        if (page.totalCount !== totalCount) throw new Error('전체 행 수 변경');
        pages[pageNumber - 1] = page.items;
      } catch (error) {
        controller.abort();
        throw error;
      }
    }
  }
  const workers = Math.min(CONCURRENCY, pageCount - 1);
  await Promise.all(Array.from({ length: workers }, fetchRemaining));
  const items = pages.flat();
  if (items.length !== totalCount) throw new Error('전체 행 수 불일치');
  return items;
}

export function createStatusHandler({
  fetcher = fetch, now = Date.now, env = process.env, confirmed = FIELDS_CONFIRMED, fieldMap = FIELD_MAP,
  timeoutSignal = ms => AbortSignal.timeout(ms),
} = {}) {
  let cache = null;
  let inFlight = null;

  async function refresh(key) {
    const items = await fetchAll(key, fetcher, timeoutSignal);
    const at = now();
    cache = {
      expiresAt: at + TTL, fetchedAt: new Date(at).toISOString(),
      rows: items.map(item => normalize(item, fieldMap)),
    };
  }

  return async function handler(request) {
    const headers = { 'Cache-Control': 'no-store' };
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
    const params = new URL(request.url).searchParams;
    const position = Object.fromEntries(['군', '특기코드', '특기명'].map(name => [name, params.get(name)]));
    if (Object.values(position).some(value => !value?.trim() || value.length > 100)) {
      return Response.json({ ok: false, reason: 'bad-request' }, { status: 400, headers });
    }
    const key = env.DATA_GO_KR_KEY;
    if (!key) return Response.json({ ok: false, reason: 'not-configured' }, { status: 503, headers });
    try {
      if (!cache || now() >= cache.expiresAt) {
        inFlight ??= refresh(key).finally(() => { inFlight = null; });
        await inFlight;
      }
      const secondsLeft = Math.max(0, Math.floor((cache.expiresAt - now()) / 1000));
      return Response.json({
        ok: true, confirmed, source: STATUS_SOURCE, fetchedAt: cache.fetchedAt,
        rows: confirmed ? latestStatusRounds(matchStatus(cache.rows, position)) : [],
      }, { headers: {
        'Cache-Control': `public, max-age=0, s-maxage=${secondsLeft}`,
      } });
    } catch {
      // 새로 받아 오기에 실패해도 예전에 받아 둔 사본이 있으면 그 조회 시각과 함께 보여 준다(화면에 조회 시각이 표시됨).
      if (cache) return Response.json({
        ok: true, stale: true, confirmed, source: STATUS_SOURCE, fetchedAt: cache.fetchedAt,
        rows: confirmed ? latestStatusRounds(matchStatus(cache.rows, position)) : [],
      }, { headers });
      return Response.json({ ok: false, reason: 'upstream' }, { status: 502, headers });
    }
  };
}

const handler = createStatusHandler();
export const GET = handler;
export default { fetch: handler };
