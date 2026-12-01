// 생성형 답변 중계 서버 주소. 빈 문자열이면 기능이 꺼지고 정해진 답변만 보여 준다.
// 로컬(127.0.0.1·localhost)에서 열면 로컬 중계 서버(relay/dev-server.mjs)를 쓴다.
// 배포(Vercel)에서는 같은 사이트의 /api/answer 를 쓴다. 키가 없으면 함수가 503을 돌려주고 앱은 정해진 답변으로 전환된다.
const PUBLIC_RELAY_URL = "/api/answer"; // Vercel 배포: 같은 주소의 서버리스 함수(api/answer.mjs)
const isLocal = typeof location !== "undefined" && ["127.0.0.1", "localhost"].includes(location.hostname);
export const RELAY_URL = isLocal ? "http://127.0.0.1:8787/api/answer" : PUBLIC_RELAY_URL;
