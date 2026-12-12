// Vercel 서버리스 함수: 정적 앱과 같은 주소의 /api/answer 에서 Gemini 호출을 중계한다.
// - 키(LLM_API_KEY)는 Vercel 프로젝트 환경 변수에만 둔다. 코드·브라우저에는 노출되지 않는다.
// - 같은 사이트에서 온 요청만 받는다(배포 주소 자동 허용 + ALLOWED_ORIGINS 추가 허용).
// - 남용 방지: IP당 분당 10회(relay/worker.mjs) + 인스턴스 전체 분당 60회.
//   서버리스 인스턴스마다 따로 세는 '최선 노력' 제한이며, 최종 상한은 Gemini 무료 등급 한도다.
import { createRelay } from '../relay/worker.mjs';

const handle = createRelay();
let windowStart = 0, total = 0;
const GLOBAL_PER_MINUTE = 150; // 대화형 답변은 한 질문에 1~4번 부른다.

async function relay(request) {
  const self = new URL(request.url).origin;
  const env = {
    LLM_API_KEY: process.env.LLM_API_KEY,
    LLM_MODEL: process.env.LLM_MODEL,
    ALLOWED_ORIGINS: [self, process.env.ALLOWED_ORIGINS].filter(Boolean).join(','),
  };
  if (request.method === 'POST') {
    const now = Date.now();
    if (now - windowStart >= 60_000) { windowStart = now; total = 0; }
    if (++total > GLOBAL_PER_MINUTE) {
      return new Response(null, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    }
  }
  // 중계기는 CF-Connecting-IP로 IP를 센다. Vercel이 넣어 주는 x-real-ip / x-forwarded-for를 옮겨 준다.
  const headers = new Headers(request.headers);
  const ip = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  headers.set('CF-Connecting-IP', ip);
  const init = { method: request.method, headers };
  if (request.method === 'POST') Object.assign(init, { body: request.body, duplex: 'half' });
  return handle(new Request(request.url, init), env);
}

export const POST = relay;
export const OPTIONS = relay;
export const GET = relay;
